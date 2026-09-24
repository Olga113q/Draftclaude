/* Самопроверка логики: npm test */
import assert from 'node:assert/strict';
import { DEFAULT_ORDER, assignPositions, emptyDraft, orderToText, textToOrder, viewDraft } from './draft.ts';
import { Analyzer, type TeamCtx } from './analysis.ts';
import { parseAccountId } from './steam.ts';
import type { Hero, PairTable, Pos } from './types.ts';

// Порядок CM
assert.equal(DEFAULT_ORDER.length, 24);
assert.equal(DEFAULT_ORDER.filter(s => s.type === 'ban').length, 14);
const cnt = (first: boolean, type: string) => DEFAULT_ORDER.filter(s => s.first === first && s.type === type).length;
assert.equal(cnt(true, 'ban'), 7);
assert.equal(cnt(false, 'ban'), 7);
assert.equal(cnt(true, 'pick'), 5);
assert.deepEqual(textToOrder(orderToText(DEFAULT_ORDER)), DEFAULT_ORDER);
assert.equal(textToOrder('Ab Bp'), null);

// Ход команд при первом пике соперника
const d = { ...emptyDraft(), weFirst: false, actions: [1, 2, 3] };
const v = viewDraft(d, DEFAULT_ORDER);
assert.equal(v.steps[0].team, 'theirs');
assert.deepEqual(v.enemyBans, [1, 2]);
assert.deepEqual(v.ourBans, [3]);
assert.equal(v.current?.index, 3);

// Позиции
const fit = (h: number, p: Pos) => (h === p ? 0.9 : 0.02);
const asg = assignPositions([3, 1, 5], {}, fit);
assert.deepEqual(asg, { 3: 3, 1: 1, 5: 5 });
const asg2 = assignPositions([3, 1], { 1: 3 }, fit);
assert.equal(asg2[1], 3);
assert.notEqual(asg2[3], 3);

// Steam ID
assert.equal(parseAccountId('https://steamcommunity.com/profiles/76561198047000000'), 86734272);
assert.equal(parseAccountId('76561198047000000'), 86734272);
assert.equal(parseAccountId('https://www.dotabuff.com/players/105248644'), 105248644);
assert.equal(parseAccountId('[U:1:12345]'), 12345);
assert.deepEqual(parseAccountId('https://steamcommunity.com/id/somebody/'), { vanity: 'somebody' });
assert.equal(parseAccountId('nickname'), null);

// Аналитика
const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const heroes: Hero[] = ids.map(id => ({ id, key: 'h' + id, name: 'H' + id, attr: 'str', roles: ['Carry'], attack: 'Melee', img: '' }));
// Все матчапы 50%, кроме H1 против H2 — 60%
const matchups: PairTable = {};
for (const x of ids) {
  matchups[x] = {};
  for (const y of ids) if (x !== y) matchups[x][y] = [1000, 500];
}
matchups[1][2] = [1000, 600];
matchups[2][1] = [1000, 400];
const a = new Analyzer({
  heroes, heroStats: null, matchups, synergy: null, lanes: null, positions: null, brackets: [8],
  weights: { meta: 1, position: 1, player: 1, counter: 1, lane: 1, synergy: 1, signature: 1 },
});
assert.ok(a.vs(1, 2)!.delta > 0.05);
assert.ok(a.vs(2, 1)!.delta < -0.05);
const empty: TeamCtx = { picks: [], pos: {}, lineup: {}, open: [1, 2, 3, 4, 5], name: '' };
const them: TeamCtx = { ...empty, picks: [2], pos: { 2: 1 }, open: [2, 3, 4, 5] };
const s1 = a.scorePick(1, empty, them, 1);
const s3 = a.scorePick(3, empty, them, 1);
assert.ok(s1.rating > s3.rating, 'контрпик должен иметь больший рейтинг');
assert.ok(s1.factors.some(f => f.key === 'counter'));
assert.equal(a.countersTo(2)[0].id, 1);
const ev = a.evaluate({ ...empty, picks: [1], pos: { 1: 1 }, open: [2, 3, 4, 5] }, them);
assert.ok(ev.prob > 0.5);

console.log('Все проверки пройдены');
