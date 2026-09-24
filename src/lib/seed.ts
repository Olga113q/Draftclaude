/** Команды турнира, которые добавляются при первом запуске */
import { parseAccountId, refreshPlayers, savePlayer } from './loaders';
import { resolveSteam } from './stratz';
import { finishTask, getState, setState, startTask, updateTask } from './store';
import type { Team } from './types';

const TEAMS: { name: string; isMine: boolean; links: string[] }[] = [
  {
    name: 'BIG BLACK HOOK',
    isMine: true,
    links: [
      'https://steamcommunity.com/id/suchkamoya',
      'https://steamcommunity.com/id/yourfatheralex',
      'https://steamcommunity.com/id/2807199830051970',
      'https://steamcommunity.com/profiles/76561199825479279',
      'https://steamcommunity.com/id/altopoet48',
      'https://steamcommunity.com/profiles/76561198724851047',
    ],
  },
  {
    name: 'Orgasm Gods',
    isMine: false,
    links: [
      'https://steamcommunity.com/profiles/76561198891859302',
      'https://steamcommunity.com/profiles/76561198164672851',
      'https://steamcommunity.com/profiles/76561198990728406',
      'https://steamcommunity.com/profiles/76561198082526739',
      'https://steamcommunity.com/profiles/76561198087839446',
    ],
  },
];

const SEED_FLAG = 'cmdraft:seeded-v1';

export function shouldSeed(): boolean {
  try {
    return !localStorage.getItem(SEED_FLAG) && getState().teams.length === 0;
  } catch {
    return false;
  }
}

let running = false;
export async function seedTournamentTeams() {
  if (running) return;
  running = true;
  try {
    localStorage.setItem(SEED_FLAG, '1');
  } catch {
    /* ignore */
  }
  const total = TEAMS.reduce((a, t) => a + t.links.length, 0);
  const task = startTask('Добавление команд турнира', total);
  const errors: string[] = [];
  const allIds: number[] = [];
  let done = 0;
  for (const def of TEAMS) {
    const existing = getState().teams.find(t => t.name === def.name);
    const team: Team = existing ?? {
      id: Math.random().toString(36).slice(2, 10),
      name: def.name,
      isMine: def.isMine,
      playerIds: [],
      createdAt: Date.now() + (def.isMine ? 0 : 1),
    };
    if (!existing) setState(s => ({ teams: [...s.teams, team] }));
    for (const link of def.links) {
      updateTask(task, { message: `${def.name}: ${link.replace(/^https:\/\/steamcommunity\.com/, '')}` });
      try {
        const parsed = parseAccountId(link);
        let id: number;
        let name: string | undefined;
        let avatar: string | undefined;
        if (typeof parsed === 'number') id = parsed;
        else if (parsed && typeof parsed === 'object') {
          const sp = await resolveSteam({ vanity: parsed.vanity });
          id = sp.accountId;
          name = sp.name ?? undefined;
          avatar = sp.avatar ?? undefined;
        } else throw new Error('ссылка не распознана');
        const cur = getState().players[id];
        savePlayer({ ...(cur ?? { id, name: name ?? `Игрок ${id}` }), ...(avatar && !cur?.avatar ? { avatar } : {}) });
        setState(s => ({
          teams: s.teams.map(t => (t.name === def.name && !t.playerIds.includes(id) ? { ...t, playerIds: [...t.playerIds, id] } : t)),
        }));
        allIds.push(id);
      } catch (e) {
        errors.push(`${link}: ${(e as Error).message}`);
      }
      updateTask(task, { done: ++done });
    }
  }
  const mine = getState().teams.find(t => t.isMine);
  const enemy = getState().teams.find(t => !t.isMine);
  setState(s => ({
    draft: { ...s.draft, ourTeamId: s.draft.ourTeamId ?? mine?.id ?? null, enemyTeamId: s.draft.enemyTeamId ?? enemy?.id ?? null },
  }));
  finishTask(task, errors.length ? 'error' : 'ok', errors.length ? 'Не добавлены:\n' + errors.join('\n') : 'Команды добавлены');
  running = false;
  await refreshPlayers(allIds, 'Загрузка статистики игроков');
}
