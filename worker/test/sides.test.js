// 이번 주 편 가르기(2026-11-30, src/sides.js): 로그인한 사람이 한 주에 한 번 편(a·b)을 고르고, 랭킹·점수 답에 편마다 그 주 최고 기록 평균과 사람 수,
// 지난주 이긴 편이 붙는다. 처리방침에 알린 날 + 7일(SIDES_FROM, 2026-12-14) 전에는 받지도 보이지도 않는다. 실행: node --test 'worker/test/*.test.js'
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { kstDay, styleAt } from '../src/rules.js';
import { signSeed } from '../src/seeds.js';
import { readPicks, savePick } from '../src/sides.js';
import { hidePlayer } from '../scripts/mod-sql.js';
import { SIDES_FROM } from '../../js/core/sides.js';
import { makeSequence, pitcherHand, zoneMiss } from '../../js/core/pitches.js';
import { playChallenge } from '../../js/core/challenge.js';
import { memoryD1 } from './d1.js';

// 시계: 실제 날짜와 상관없이 한국 시간 2026-12-15(화) 12시부터(clockTo로 옮긴다). 편 가르기 첫 주(12-14 주)다
const realClock = Date.now;
let clockShift = 0;
Date.now = () => realClock() + clockShift;
const clockTo = (iso) => { clockShift = Date.parse(iso) - realClock(); };

const SITE = 'https://walkoff.kr/', N = 'nonce-0123456789', KAKAO = { c1: 111, c2: 222 };
const realFetch = globalThis.fetch;
let env;
beforeEach(() => {
  clockTo('2026-12-15T03:00:00Z');
  env = { DB: memoryD1(), SESSION_SECRET: 'test-session-secret', ID_SALT: 'test-id-salt', KAKAO_REST_KEY: 'rest-key', KAKAO_CLIENT_SECRET: 'client-secret' };
  globalThis.fetch = async (input, init = {}) => {   // 가짜 카카오
    const url = String(input);
    if (url === 'https://kauth.kakao.com/oauth/token') return Response.json({ access_token: `at-${new URLSearchParams(init.body).get('code')}` });
    if (url === 'https://kapi.kakao.com/v2/user/me') return Response.json({ id: KAKAO[init.headers.authorization.slice('Bearer at-'.length)] });
    throw new Error(`예상하지 못한 요청 ${url}`);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const call = (method, path, { token, body } = {}) => worker.fetch(new Request(`https://api.test${path}`, {
  method,
  headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}), env);
async function login(code, pid) {   // 게임이 하는 대로 start → (카카오) → callback, 돌아온 주소 # 뒤의 로그인 표
  const kakao = new URL((await call('GET', `/auth/kakao/start?${new URLSearchParams({ n: N, return: SITE, pid })}`)).headers.get('location'));
  const cb = await call('GET', `/auth/kakao/callback?${new URLSearchParams({ code, state: kakao.searchParams.get('state') })}`);
  return new URLSearchParams(new URL(cb.headers.get('location')).hash.slice(1)).get('login');
}
const pick = async (token, body) => { const res = await call('POST', '/sides', { token, body }); return { status: res.status, ...(await res.json()) }; };
const ranking = async (query = '') => (await call('GET', `/rankings${query}`)).json();
const put = (id, day, week, score) => env.DB.prepare('INSERT INTO daily_scores (player_id, day, week, nick, team, score, lights) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .bind(id, day, week, id, 'lg', score, 'SSSSSSSSSS').run();
// 그 주에 친 사람들(id·점수)과 고른 편을 한 번에 넣는다. side가 null이면 안 고른 사람
async function fill(week, day, rows) {
  for (const [id, score, side] of rows) {
    await put(id, day, week, score);
    if (side) await savePick(env.DB, week, id, side, Date.now());
  }
}
// 10분 전에 받은 표로 친 10구 판(존 안 공은 정타 범위 안에서 조금씩 다른 타이밍, 존 밖 공은 보냄)
async function played(playerId, seed = 42) {
  const at = Date.now() - 600000, t = { token: await signSeed(env.SESSION_SECRET, playerId, seed, at), seed, style: styleAt(at) };
  const seq = makeSequence(seed, pitcherHand(seed) === 'L', t.style), moves = [], PERFECT = [0, 6, -6, 12, -12, 3, -3, 9, -9, 1];
  let left = 10;
  for (const p of seq) {
    if (!left) break;
    const out = zoneMiss(p) > 0;
    moves.push(out ? null : PERFECT[(10 - left) % PERFECT.length]);
    if (!out) left -= 1;
  }
  const game = playChallenge(seq, moves, 'R');
  return { nick: '민성', team: 'lg', day: kstDay(Date.now()), mode: 'challenge', token: t.token, seed, moves, bats: 'R', lights: game.lights, score: game.score };
}

test('편 고르기: 로그인 안 하면 401, SIDES_FROM(12-14 월 0시) 전에는 403이고 랭킹·점수·내 계정 답에도 편이 없다', async () => {
  assert.equal(SIDES_FROM, '2026-12-14');
  assert.equal((await pick(null, { week: '2026-12-14', side: 'a' })).status, 401);
  clockTo('2026-12-13T14:59:59Z');   // 한국 시간 12-13(일) 23:59:59
  const token = await login('c1', 'p-device-0001');
  assert.deepEqual(await pick(token, { week: '2026-12-07', side: 'a' }), { status: 403, ok: false, error: 'not_yet', from: '2026-12-14' });
  const score = await (await call('POST', '/scores', { token, body: await played('p-device-0001') })).json();
  assert.equal(score.ok, true);
  assert.ok(!('sides' in score));
  const r = await ranking('?player=p-device-0001');
  assert.ok(!('sides' in r) && !('side' in r.players[0]) && !('sides' in r.lastWeek));
  assert.ok(!('side' in await (await call('GET', '/me', { token })).json()));
  assert.ok(!('sides' in await ranking('?week=2026-12-21')));   // 열리기 전에는 앞으로 올 주를 물어도 없다
  clockTo('2026-12-13T15:00:00Z');   // 한국 시간 12-14(월) 0시
  assert.equal((await pick(token, { week: '2026-12-14', side: 'a' })).status, 200);
});

test('편 고르기: 한 주에 한 번이고 바꿀 수 없다(동시에 두 번 보내도 하나). a·b가 아닌 값과 지난주 값은 거절하고, 다음 주에는 새로 고른다', async () => {
  const token = await login('c1', 'p-device-0001');
  for (const body of [{ week: '2026-12-14', side: 'c' }, { week: '2026-12-14' }, { week: '2026-12-14', side: 'toString' }, null]) {
    assert.deepEqual(await pick(token, body), { status: 400, ok: false, error: 'bad_side' }, JSON.stringify(body));
  }
  assert.deepEqual(await pick(token, { week: '2026-12-07', side: 'a' }), { status: 400, ok: false, error: 'week_over' });   // 일요일 밤 판의 끝 화면에서 월요일에 누름
  const both = await Promise.all([pick(token, { week: '2026-12-14', side: 'a' }), pick(token, { week: '2026-12-14', side: 'b' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  const won = both.find((r) => r.status === 200).side, lost = both.find((r) => r.status === 400);
  assert.deepEqual([lost.error, lost.side, lost.sides.mine], ['already_picked', won, won]);   // 이미 고른 편을 알려 준다(다른 기기에서 고른 것을 맞춘다)
  assert.equal((await pick(token, { week: '2026-12-14', side: won })).error, 'already_picked');
  assert.deepEqual((await readPicks(env.DB, '2026-12-14')), new Map([['p-device-0001', won]]));
  assert.deepEqual((await (await call('GET', '/me', { token })).json()).side, { week: '2026-12-14', side: won });
  clockTo('2026-12-21T03:00:00Z');   // 다음 주
  assert.deepEqual((await (await call('GET', '/me', { token })).json()).side, { week: '2026-12-21', side: null });
  const next = await pick(token, { week: '2026-12-21', side: won === 'a' ? 'b' : 'a' });
  assert.deepEqual([next.status, next.week, next.side], [200, '2026-12-21', won === 'a' ? 'b' : 'a']);
});

test('편 점수: 고른 사람의 이번 주 최고 기록 평균(반올림)·사람 수. 편은 그 주 전체에 붙고(고르기 전 판도 든다), 안 고른 사람·숨긴 계정은 빠진다', async () => {
  const WEEK = '2026-12-14';
  await fill(WEEK, '2026-12-14', [['p-a1-0001', 1000, 'a'], ['p-a2-0001', 1001, 'a'], ['p-a3-0001', 3000, 'a'], ['p-b1-0001', 2000, 'b'], ['p-b2-0001', 2000, 'b'], ['p-b3-0001', 2001, 'b'], ['p-n1-0001', 9000, null]]);
  await put('p-a1-0001', '2026-12-15', WEEK, 5000);   // 고른 뒤에 친 더 높은 판
  let r = await ranking('?player=p-a1-0001');
  assert.deepEqual(r.sides, { a: { avg: 3000, players: 3 }, b: { avg: 2000, players: 3 }, lead: 'a', mine: 'a' });   // (5000+1001+3000)/3 = 3000.33
  assert.deepEqual(r.players.map((p) => [p.nick, p.side]), [['p-n1-0001', null], ['p-a1-0001', 'a'], ['p-a3-0001', 'a'], ['p-b3-0001', 'b'], ['p-b1-0001', 'b'], ['p-b2-0001', 'b'], ['p-a2-0001', 'a']]);
  assert.equal((await ranking()).sides.mine, null);
  await env.DB.batch(hidePlayer({ playerId: 'p-a3-0001', now: Date.now() }).map(({ sql, args }) => env.DB.prepare(sql).bind(...args)));   // 운영 명령(npm run mod)과 같은 문장
  r = await ranking();
  assert.deepEqual([r.sides.a, r.sides.lead], [{ avg: 3001, players: 2 }, null]);   // 2명이면 평균이 높아도 모으는 중
});

test('/scores 답에 이번 주 편 점수와 내 편(안 골랐으면 null)이 붙고, 고른 뒤 판은 그 편으로 센다', async () => {
  const token = await login('c1', 'p-device-0001');
  const first = await (await call('POST', '/scores', { token, body: await played('p-device-0001', 42) })).json();
  assert.deepEqual([first.ok, first.week, first.sides], [true, '2026-12-14', { a: { avg: null, players: 0 }, b: { avg: null, players: 0 }, lead: null, mine: null }]);
  const picked = await pick(token, { week: first.week, side: 'b' });
  assert.deepEqual([picked.status, picked.sides], [200, { a: { avg: null, players: 0 }, b: { avg: first.me.best, players: 1 }, lead: null, mine: 'b' }]);
  const again = await (await call('POST', '/scores', { token, body: await played('p-device-0001', 43) })).json();
  assert.deepEqual([again.sides.mine, again.sides.b.players], ['b', 1]);
});

test('지난주 이긴 편: 지난주 두 편 모두 3명 이상일 때만 winner(평균, 같으면 사람 수, 그것도 같으면 null). 편 가르기 첫 주의 지난주는 없다', async () => {
  const WEEK = '2026-12-14', rows = (side, scores) => scores.map((s, i) => [`p-${side}${i}-0001`, s, side]);
  await fill(WEEK, '2026-12-16', [...rows('a', [1000, 1000, 1000]), ...rows('b', [1000, 1000, 1000, 1000])]);
  assert.ok(!('sides' in (await ranking()).lastWeek));   // 12-07 주는 열리기 전
  clockTo('2026-12-21T03:00:00Z');
  let r = await ranking();
  assert.deepEqual([r.week, r.lastWeek.sides], ['2026-12-21', { a: { avg: 1000, players: 3 }, b: { avg: 1000, players: 4 }, winner: 'b' }]);
  assert.deepEqual(r.sides, { a: { avg: null, players: 0 }, b: { avg: null, players: 0 }, lead: null, mine: null });   // 새 주는 처음부터
  await fill('2026-12-21', '2026-12-22', rows('a', [5000, 5000]));
  clockTo('2026-12-28T03:00:00Z');
  r = await ranking();
  assert.deepEqual(r.lastWeek.sides, { a: { avg: 5000, players: 2 }, b: { avg: null, players: 0 }, winner: null });   // 한 편이 3명이 안 되면 승부 없음
  assert.equal((await ranking('?week=2026-12-21')).lastWeek.sides.winner, 'b');   // 지난주를 물으면 그 앞 주
});

test('기록을 지우면 고른 편도 모든 주에서 지워진다', async () => {
  const token = await login('c1', 'p-device-0001');
  await savePick(env.DB, '2026-12-14', 'p-other-0001', 'a', Date.now());
  assert.equal((await pick(token, { week: '2026-12-14', side: 'b' })).status, 200);
  assert.equal((await call('DELETE', '/me', { token })).status, 200);
  assert.deepEqual(await readPicks(env.DB, '2026-12-14'), new Map([['p-other-0001', 'a']]));
  assert.deepEqual(env.DB.rows('SELECT week FROM side_picks'), [{ week: '2026-12-14' }]);
});
