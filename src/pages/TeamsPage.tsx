import { useGuest } from '../lib/access';
import { useMemo, useState } from 'react';
import { teamSignatures, type TeamSigHero } from '../lib/signature';
import { wrClass } from '../components/HeroIcon';
import { parseAccountId, refreshPlayers, savePlayer, searchPlayers, fetchPlayer } from '../lib/loaders';
import { resolveSteam } from '../lib/stratz';
import { seedTournamentTeams } from '../lib/seed';
import { getState, setState, useStore } from '../lib/store';
import { useAnalyzer } from '../lib/hooks';
import { pct, rankName } from '../lib/analysis';
import { openPlayer, openHero } from '../lib/ui';
import { HeroImg } from '../components/HeroIcon';
import { TeamDots, TeamTournament } from '../components/TeamTournament';
import { LeagueTeams } from '../components/LeagueTeams';
import { teamMatches } from '../lib/tournament';
import { POSITIONS, POS_NAMES, type Player, type Pos, type Team } from '../lib/types';

const MAX_PLAYERS = 7;

export function TeamsPage() {
  const teams = useStore(s => s.teams);
  const guest = useGuest();
  const [name, setName] = useState('');
  const [mine, setMine] = useState(!teams.some(t => t.isMine));
  const [openId, setOpenId] = useState<string | null>(teams[0]?.id ?? null);
  const [adding, setAdding] = useState(false);

  const create = () => {
    if (!name.trim()) return;
    const t: Team = {
      id: Math.random().toString(36).slice(2, 10),
      name: name.trim(),
      isMine: mine,
      playerIds: [],
      createdAt: Date.now(),
    };
    setState(s => ({ teams: [...s.teams.map(x => (mine ? { ...x, isMine: false } : x)), t] }));
    if (mine) setState(s => ({ draft: { ...s.draft, ourTeamId: s.draft.ourTeamId ?? t.id } }));
    setName('');
    setMine(false);
    setAdding(false);
    setOpenId(t.id);
  };

  const sorted = [...teams].sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.createdAt - b.createdAt);

  return (
    <div className="teams-page">
      <section className="card">
        <div className="row between wrap">
          <h2>Команды</h2>
          {!guest && <div className="row gap">
            {teams.length > 0 && (
              <button
                className="btn sm"
                title="Обновить статистику всех игроков"
                onClick={() => refreshPlayers(teams.flatMap(t => t.playerIds), 'Обновление всех игроков')}
              >
                ⟳ Обновить всех
              </button>
            )}
            <button className={`btn sm ${adding ? '' : 'primary'}`} onClick={() => setAdding(!adding)}>
              {adding ? 'Отмена' : '+ Новая команда'}
            </button>
          </div>}
        </div>
        {adding && (
          <div className="row gap wrap">
            <input
              autoFocus
              placeholder="Название команды"
              value={name}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && create()}
            />
            <label className="check">
              <input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} /> это моя команда
            </label>
            <button className="btn primary" onClick={create} disabled={!name.trim()}>
              Создать
            </button>
          </div>
        )}
      </section>
      {!guest && <LeagueTeams />}
      {!teams.length && (
        <div className="card">
          <p className="muted">Создайте свою команду и команды соперников по турниру.</p>
          <button className="btn" onClick={() => seedTournamentTeams()}>
            Добавить BIG BLACK HOOK и Orgasm Gods
          </button>
        </div>
      )}
      {sorted.map(t => (
        <TeamCard key={t.id} team={t} open={openId === t.id} onToggle={() => setOpenId(openId === t.id ? null : t.id)} />
      ))}
    </div>
  );
}

/** Рейтинг для сортировки: место в таблице лидеров выше любого ранга, дальше — ранг */
const rating = (p: Player) => (p.leaderboard ? 100_000 - p.leaderboard : (p.rankTier ?? 0));

function TeamCard({ team, open, onToggle }: { team: Team; open: boolean; onToggle: () => void }) {
  const players = useStore(s => s.players);
  const tournaments = useStore(s => s.tournaments);
  const allTeams = useStore(s => s.teams);
  const a = useAnalyzer();
  // Игры за команду на турнире: игравшие — сверху по рейтингу, остальные — серые в конце
  const tourGames = useMemo(() => {
    const m = new Map<number, number>();
    for (const tm of teamMatches(team, tournaments, undefined, allTeams)) for (const p of tm.ours) m.set(p.a, (m.get(p.a) ?? 0) + 1);
    return m;
  }, [team, tournaments, allTeams]);
  const roster = useMemo(
    () =>
      team.playerIds
        .map(id => players[id])
        .filter((p): p is Player => !!p)
        .sort((x, y) => Number(tourGames.has(y.id)) - Number(tourGames.has(x.id)) || rating(y) - rating(x)),
    [team.playerIds, players, tourGames],
  );
  const benched = (p: Player) => tourGames.size > 0 && !tourGames.has(p.id);

  const update = (patch: Partial<Team>) =>
    setState(s => ({
      teams: s.teams.map(t =>
        t.id === team.id ? { ...t, ...patch } : patch.isMine ? { ...t, isMine: false } : t,
      ),
    }));

  const remove = () => {
    if (!confirm(`Удалить команду «${team.name}»?`)) return;
    setState(s => ({
      teams: s.teams.filter(t => t.id !== team.id),
      draft: {
        ...s.draft,
        ourTeamId: s.draft.ourTeamId === team.id ? null : s.draft.ourTeamId,
        enemyTeamId: s.draft.enemyTeamId === team.id ? null : s.draft.enemyTeamId,
      },
    }));
  };

  const removePlayer = (id: number) => update({ playerIds: team.playerIds.filter(x => x !== id) });

  // Сигнатурки команды: у кого из игроков и почему (турнир, 60 дней, всё время)
  const sigList = useMemo(() => teamSignatures(team, roster, tournaments, allTeams).slice(0, 16), [team, roster, tournaments, allTeams]);
  const [sigOpen, setSigOpen] = useState<number | null>(null);
  const [tab, setTab] = useState<'roster' | 'tour'>('roster');
  // Состав меняется только в режиме редактирования — чтобы ничего не нажать случайно
  const [edit, setEdit] = useState(false);
  const guest = useGuest();

  return (
    <section className={`card team-card ${team.isMine ? 'mine' : ''}`}>
      <div className="row between wrap clickable" onClick={onToggle}>
        <h3>
          {team.isMine && <span className="star">★</span>} {team.name}{' '}
          <span className="muted small">
            {roster.length}/{MAX_PLAYERS} игроков
          </span>
        </h3>
        <TeamDots team={team} />
        <div className="avatars">
          {roster.slice(0, 7).map(p =>
            p.avatar ? <img key={p.id} src={p.avatar} alt="" title={p.name} /> : <span key={p.id} className="av-empty">{p.name[0]}</span>,
          )}
        </div>
      </div>
      {open && (
        <div className="row between team-bar">
          <div className="tabs small-tabs team-tabs">
            <button className={tab === 'roster' ? 'on' : ''} onClick={() => setTab('roster')}>
              Состав
            </button>
            <button className={tab === 'tour' ? 'on' : ''} onClick={() => setTab('tour')}>
              Турнир
            </button>
          </div>
          {tab === 'roster' && !guest && (
            <button className={`btn sm ${edit ? 'primary' : ''}`} onClick={() => setEdit(!edit)}>
              {edit ? '✓ Готово' : '✎ Редактировать'}
            </button>
          )}
        </div>
      )}
      {open && tab === 'tour' && <TeamTournament team={team} />}
      {open && tab === 'roster' && edit && !guest && (
        <>
          <div className="row gap wrap">
            <input value={team.name} onChange={e => update({ name: e.target.value })} />
            <label className="check">
              <input type="checkbox" checked={team.isMine} onChange={e => update({ isMine: e.target.checked })} /> моя команда
            </label>
            <button className="btn" onClick={() => refreshPlayers(team.playerIds, `Обновление «${team.name}»`)} disabled={!roster.length}>
              ⟳ Обновить статистику
            </button>
            <button className="btn danger" onClick={remove}>
              Удалить команду
            </button>
          </div>
          <div className="player-list">
            {roster.map(p => (
              <PlayerEditRow key={p.id} p={p} onRemove={() => removePlayer(p.id)} />
            ))}
          </div>
          {roster.length < MAX_PLAYERS ? (
            <AddPlayer team={team} />
          ) : (
            <p className="muted small">В команде максимум {MAX_PLAYERS} игроков.</p>
          )}
          <textarea
            className="notes"
            placeholder="Заметки о команде: стиль, любимые стратегии, баны против нас…"
            value={team.notes ?? ''}
            onChange={e => update({ notes: e.target.value })}
          />
        </>
      )}
      {open && tab === 'roster' && (!edit || guest) && (
        <>
          {roster.length ? (
            <div className="player-list">
              {roster.map(p => (
                <PlayerRow key={p.id} p={p} games={tourGames.get(p.id)} benched={benched(p)} />
              ))}
            </div>
          ) : (
            <p className="muted small">В команде пока нет игроков — нажмите «✎ Редактировать», чтобы добавить.</p>
          )}
          {sigList.length > 0 && (
            <>
              <h4>Сигнатурные герои команды</h4>
              <div className="sig-heroes wrap">
                {sigList.map(x => {
                  const h = a.hero(x.id);
                  if (!h) return null;
                  const onTour = x.lines.some(l => l.tour);
                  return (
                    <div
                      key={x.id}
                      className={`sig-hero big ${sigOpen === x.id ? 'on' : ''} ${onTour ? 'tour' : ''}`}
                      title={h.name}
                      onClick={() => setSigOpen(sigOpen === x.id ? null : x.id)}
                    >
                      <HeroImg hero={h} />
                      <span>{x.lines.length > 1 ? `×${x.lines.length}` : x.lines[0].player.name}</span>
                    </div>
                  );
                })}
              </div>
              {sigOpen != null && sigList.find(x => x.id === sigOpen) && (
                <SigDetail a={a} hero={sigList.find(x => x.id === sigOpen)!} />
              )}
            </>
          )}
          {team.notes && <p className="team-notes">{team.notes}</p>}
        </>
      )}
    </section>
  );
}

/** Кто из игроков играет сигнатурного героя: турнир, 60 дней, всё время */
function SigDetail({ a, hero }: { a: ReturnType<typeof useAnalyzer>; hero: TeamSigHero }) {
  const gw = (x: { g: number; w: number }) => (
    <>
      {x.g} игр · <b className={wrClass(x.w / x.g)}>{pct(x.w / x.g, 0)}</b>
    </>
  );
  return (
    <div className="sig-detail">
      <div className="sig-detail-head">
        <span className="link" onClick={() => openHero(hero.id)}>
          {a.heroName(hero.id)}
        </span>
      </div>
      {hero.lines.map(l => (
        <div key={l.player.id} className="sig-line">
          <span className="link sig-player" onClick={() => openPlayer(l.player.id)}>
            {l.player.name}
          </span>
          <span className="sig-parts">
            {l.tour && <span className="sig-part tour">турнир: {gw(l.tour)}</span>}
            {l.recent && <span className="sig-part">60 дней: топ {l.recent.rank}, {gw(l.recent)}</span>}
            {l.all && <span className="sig-part">всё время: топ {l.all.rank}, {gw(l.all)}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

function PlayerInfo({ p, games: tour }: { p: Player; games?: number }) {
  const games = p.wl ? p.wl.w + p.wl.l : 0;
  return (
    <div className="clickable row gap" onClick={() => openPlayer(p.id)}>
      {p.avatar ? <img className="avatar" src={p.avatar} alt="" /> : <div className="avatar av-empty">{p.name[0]}</div>}
      <div>
        <div className="player-name">{p.name}</div>
        <div className="small muted">
          {rankName(p.rankTier, p.leaderboard)}
          {tour != null && ` · турнир: ${tour} игр`}
          {games > 0 && ` · ${games} матчей · ${pct(p.wl!.w / games)}`}
          {p.error && <span className="bad"> · {p.error}</span>}
          {!p.updatedAt && p.id > 0 && !p.error && ' · не загружен'}
        </div>
      </div>
    </div>
  );
}

/** Самая частая позиция игрока по матчам STRATZ */
function topPos(p: Player): Pos | null {
  const list = POSITIONS.map(x => ({ x, g: (p.posStats?.[x]?.w ?? 0) + (p.posStats?.[x]?.l ?? 0) })).sort((a, b) => b.g - a.g);
  return list[0]?.g ? list[0].x : null;
}

/** Игрок в режиме просмотра — без кнопок */
function PlayerRow({ p, games, benched }: { p: Player; games?: number; benched?: boolean }) {
  return (
    <div className={`player-row view ${benched ? 'benched' : ''}`} title={benched ? 'Не играл за команду на турнире' : undefined}>
      <PlayerInfo p={p} games={games} />
      <span className={`pos-tag ${p.mainPos ? '' : 'muted'}`} title={p.mainPos ? '' : 'Самая частая позиция по матчам STRATZ'}>
        {p.mainPos ? POS_NAMES[p.mainPos] : topPos(p) ? `${POS_NAMES[topPos(p)!]} · STRATZ` : 'позиция не указана'}
      </span>
    </div>
  );
}

function PlayerEditRow({ p, onRemove }: { p: Player; onRemove: () => void }) {
  const set = (patch: Partial<Player>) => savePlayer({ ...getState().players[p.id], ...patch });
  const tp = topPos(p);
  return (
    <div className="player-row">
      <PlayerInfo p={p} />
      <select value={p.mainPos ?? ''} onChange={e => set({ mainPos: e.target.value ? (Number(e.target.value) as Pos) : undefined })}>
        <option value="">{tp ? `позиция… (по STRATZ ${tp})` : 'позиция…'}</option>
        {POSITIONS.map(x => (
          <option key={x} value={x}>
            {POS_NAMES[x]}
          </option>
        ))}
      </select>
      <div className="row gap">
        {p.id > 0 && (
          <button className="icon-btn" title="Обновить" onClick={() => refreshPlayers([p.id], `Обновление ${p.name}`)}>
            ⟳
          </button>
        )}
        <button className="icon-btn" title="Убрать из команды" onClick={() => confirm(`Убрать ${p.name} из команды?`) && onRemove()}>
          ✕
        </button>
      </div>
    </div>
  );
}

function AddPlayer({ team }: { team: Team }) {
  const [input, setInput] = useState('');
  const [pos, setPos] = useState<Pos | ''>('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [results, setResults] = useState<{ account_id: number; personaname: string; avatarfull: string }[]>([]);

  const addById = async (id: number, nameHint?: string) => {
    if (team.playerIds.includes(id)) {
      setErr('Игрок уже в команде');
      return;
    }
    setBusy(true);
    setErr('');
    const existing = getState().players[id];
    const base: Player = existing ?? { id, name: nameHint ?? `Игрок ${id}` };
    if (pos) base.mainPos = pos;
    savePlayer(base);
    setState(s => ({ teams: s.teams.map(t => (t.id === team.id ? { ...t, playerIds: [...t.playerIds, id] } : t)) }));
    setInput('');
    setResults([]);
    setPos('');
    try {
      const fresh = await fetchPlayer(base);
      savePlayer({ ...fresh, mainPos: getState().players[id]?.mainPos ?? fresh.mainPos });
    } catch (e) {
      savePlayer({ ...getState().players[id], error: (e as Error).message });
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  const submit = async () => {
    setErr('');
    const parsed = parseAccountId(input);
    if (typeof parsed === 'number') return addById(parsed);
    // Короткая ссылка steamcommunity.com/id/имя → Steam через сервер сайта
    if (parsed && typeof parsed === 'object') {
      setBusy(true);
      try {
        const sp = await resolveSteam({ vanity: parsed.vanity });
        setBusy(false);
        return addById(sp.accountId, sp.name ?? undefined);
      } catch {
        /* пробуем поиск по OpenDota */
      }
      setBusy(false);
    }
    // Ник → поиск по OpenDota
    const q = parsed && typeof parsed === 'object' ? parsed.vanity : input.trim();
    if (!q) return;
    setBusy(true);
    try {
      const r = await searchPlayers(q);
      setResults(r.slice(0, 10));
      if (!r.length) {
        setErr(
          parsed
            ? 'Не удалось распознать короткую ссылку Steam. Вставьте ссылку вида steamcommunity.com/profiles/…, Dotabuff или Friend ID.'
            : 'Никого не найдено',
        );
      }
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  const addManual = () => {
    const nm = input.trim();
    if (!nm) return;
    const id = -Date.now();
    savePlayer({ id, name: nm, mainPos: pos || undefined });
    setState(s => ({ teams: s.teams.map(t => (t.id === team.id ? { ...t, playerIds: [...t.playerIds, id] } : t)) }));
    setInput('');
  };

  return (
    <div className="add-player">
      <div className="row gap wrap">
        <input
          className="grow"
          placeholder="Steam-профиль, Friend ID, ссылка Dotabuff/OpenDota или ник"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && submit()}
        />
        <select value={pos} onChange={e => setPos(e.target.value ? (Number(e.target.value) as Pos) : '')}>
          <option value="">позиция…</option>
          {POSITIONS.map(x => (
            <option key={x} value={x}>
              {POS_NAMES[x]}
            </option>
          ))}
        </select>
        <button className="btn primary" onClick={submit} disabled={busy || !input.trim()}>
          {busy ? 'Загрузка…' : 'Добавить'}
        </button>
        <button className="btn" onClick={addManual} disabled={!input.trim()} title="Без статистики, только ник">
          Без Steam
        </button>
      </div>
      {err && <p className="bad small">{err}</p>}
      {results.length > 0 && (
        <div className="search-results">
          <div className="small muted">Результаты поиска OpenDota — выберите игрока:</div>
          {results.map(r => (
            <div key={r.account_id} className="search-item" onClick={() => addById(r.account_id, r.personaname)}>
              <img src={r.avatarfull} alt="" className="avatar sm" />
              <span>{r.personaname}</span>
              <span className="muted small">ID {r.account_id}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
