// 토스 미니앱 로그인(/auth/toss, 2026-12-01, src/toss.js): 일회용 코드를 토스 서버(mTLS 바인딩 TOSS_MTLS)에서 익명 식별값으로 바꿔 계정을 찾거나 만든다.
// 토스 서버는 가짜 바인딩으로 답한다. 코드 → 식별값 표는 실제 토스처럼 같은 사람이면 다른 기기 코드도 같은 식별값이다
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { accountKey, tossAccountKey, verify } from '../src/auth.js';
import { TOSS_EXCHANGE } from '../src/toss.js';
import { memoryD1 } from './d1.js';

const ANON = { t1: 'anon-aaa', t2: 'anon-aaa', t3: 'anon-bbb' };   // t1·t2는 같은 사람이 두 기기에서 받은 코드
let env, asked;
const call = (body, raw) => worker.fetch(new Request('https://api.test/auth/toss', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body),
}), env);
const accounts = () => env.DB.prepare('SELECT kakao_key, player_id FROM accounts').all().then((r) => r.results);

beforeEach(() => {
  asked = [];
  env = { DB: memoryD1(), SESSION_SECRET: 'test-session-secret', ID_SALT: 'test-id-salt', TOSS_MTLS: { fetch: async (url, init) => {
    asked.push({ url: String(url), method: init.method, type: init.headers['content-type'], body: JSON.parse(init.body) });
    const { code } = JSON.parse(init.body);
    if (code === 'down') return new Response('bad gateway', { status: 502 });
    if (code === 'busy') return Response.json({ resultType: 'FAIL', success: null, error: { errorCode: '4095', reason: 'too many', data: { retryAfterSeconds: 30 } } });
    if (code in ANON) return Response.json({ resultType: 'SUCCESS', success: { anonKey: ANON[code] } });
    return Response.json({ resultType: 'FAIL', success: null, error: { errorCode: '4011', reason: 'invalid code' } });
  } } };
});

test('토스 로그인: 코드를 토스 서버에 mTLS로 보내 받은 식별값으로 계정을 만들고, 이 기기 ID를 이어 쓰며, 식별값 대신 비밀값으로 바꾼 열쇠만 남긴다', async () => {
  const r = await call({ code: 't1', pid: 'device-0001' });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.deepEqual({ ok: d.ok, playerId: d.playerId }, { ok: true, playerId: 'device-0001' });
  assert.equal((await verify(env.SESSION_SECRET, d.login, 's', Date.now()))?.p, 'device-0001');   // 카카오와 같은 로그인 표
  assert.deepEqual(asked, [{ url: TOSS_EXCHANGE, method: 'POST', type: 'application/json', body: { code: 't1' } }]);
  const rows = await accounts();
  assert.deepEqual(rows, [{ kakao_key: await tossAccountKey(env.ID_SALT, 'anon-aaa'), player_id: 'device-0001' }]);
  assert.ok(!JSON.stringify(rows).includes('anon-aaa'), '식별값을 그대로 두지 않는다');
  assert.notEqual(rows[0].kakao_key, await accountKey(env.ID_SALT, 'anon-aaa'), '같은 값이라도 카카오 열쇠와 겹치지 않는다');
});

test('토스 로그인: 같은 사람이 다른 기기에서 받은 코드는 같은 계정으로, 다른 사람은 새 계정으로 들어간다', async () => {
  const a = await (await call({ code: 't1', pid: 'device-0001' })).json();
  const b = await (await call({ code: 't2', pid: 'device-0002' })).json();
  const c = await (await call({ code: 't3', pid: 'device-0001' })).json();   // 이미 쓰인 기기 ID는 새 계정에 주지 않는다
  assert.equal(b.playerId, a.playerId);
  assert.notEqual(c.playerId, a.playerId);
  assert.equal((await accounts()).length, 2);
});

test('토스 로그인: 틀리거나 쓴 코드는 401, 토스가 막히거나(횟수 초과·서버 오류) 인증서가 없으면 502이고 어느 쪽도 계정을 만들지 않는다', async () => {
  const res = async (body) => { const r = await call(body); return [r.status, (await r.json()).error]; };
  assert.deepEqual(await res({ code: 'nope' }), [401, 'toss_code']);
  assert.deepEqual(await res({ code: 'busy' }), [502, 'toss']);
  assert.deepEqual(await res({ code: 'down' }), [502, 'toss']);
  delete env.TOSS_MTLS;
  assert.deepEqual(await res({ code: 't1' }), [502, 'toss']);
  assert.deepEqual(await accounts(), []);
});

test('토스 로그인: 코드가 없거나 너무 길거나 JSON이 아니면 토스에 묻지 않고 400, 모양이 이상한 기기 ID는 버리고 새 ID를 준다', async () => {
  for (const [body, raw] of [[{}], [{ code: 7 }], [{ code: 'x'.repeat(513) }], [null, 'not json']]) assert.equal((await call(body, raw)).status, 400);
  assert.deepEqual(asked, []);
  const d = await (await call({ code: 't1', pid: 'Bad ID!' })).json();
  assert.match(d.playerId, /^[0-9a-f-]{36}$/);
});
