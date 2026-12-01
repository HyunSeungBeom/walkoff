// 이번 주 편 가르기(2026-11-30): 주 → 주제(js/core/sides.js topicOn), 편 점수(sideSummary), 주제 글(js/view/text.js SIDE_TEXT). 실행: node --test 'tests/core/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSide, SIDE_MIN, SIDE_TOPICS, SIDES, SIDES_FROM, sideSummary, topicOn } from '../../js/core/sides.js';
import { SIDE_TEXT, sideInk, sideLine } from '../../js/view/text.js';

test('주 → 주제: 2026-12-14(월) 주부터 16개를 차례로 돌고 16주 뒤 처음으로. 그 전 주는 없고, 한 주(월~일)는 어느 날이든 같은 주제다', () => {
  assert.equal(SIDES_FROM, '2026-12-14');
  assert.equal(new Date(`${SIDES_FROM}T00:00:00Z`).getUTCDay(), 1);   // 월요일
  assert.equal(SIDE_TOPICS.length, 16);
  assert.equal(new Set(SIDE_TOPICS).size, 16);
  assert.deepEqual(['2026-11-30', '2026-12-07', '2026-12-13'].map(topicOn), [null, null, null]);
  assert.deepEqual(['2026-12-14', '2026-12-20', '2026-12-21', '2026-12-25', '2026-12-28', '2027-01-01', '2027-02-01', '2027-02-07', '2027-03-29', '2027-04-05'].map(topicOn),
    ['bungeoppang', 'bungeoppang', 'cake', 'cake', 'sunrise', 'sunrise', 'seollal', 'seollal', 'watch', 'bungeoppang']);   // 크리스마스·새해·설날(2027-02-07)이 든 주
  // Date로 센 주와 같은지(core는 Date를 쓰지 않고 셈한다): 2026~2031년 하루도 빠짐없이, 윤년(2028) 포함
  const start = Date.parse(`${SIDES_FROM}T00:00:00Z`);
  for (let t = Date.parse('2026-01-01T00:00:00Z'); t <= Date.parse('2031-12-31T00:00:00Z'); t += 864e5) {
    const day = new Date(t).toISOString().slice(0, 10), n = Math.floor((t - start) / (7 * 864e5));
    assert.equal(topicOn(day), n < 0 ? null : SIDE_TOPICS[n % 16], day);
  }
});

test('편은 a·b 둘뿐이다(물려받은 이름이나 다른 값은 아니다)', () => {
  assert.deepEqual(SIDES, ['a', 'b']);
  assert.deepEqual(['a', 'b'].map(isSide), [true, true]);
  for (const bad of ['c', 'A', '', 'toString', 'length', null, undefined, 0, ['a'], { a: 1 }]) assert.equal(isSide(bad), false, String(bad));
});

test('주제 글: 주제마다 묻는 말과 두 편의 이름(1~3자, 서로 다름)·색(#rrggbb)이 있고, 색 위 글자는 밝은 편에 짙게', () => {
  assert.deepEqual(Object.keys(SIDE_TEXT).sort(), [...SIDE_TOPICS].sort());
  for (const id of SIDE_TOPICS) {
    const t = SIDE_TEXT[id];
    assert.ok(t.q.length > 0, id);
    for (const s of SIDES) {
      assert.ok(t[s].name.length >= 1 && t[s].name.length <= 3, `${id} ${t[s].name}`);
      assert.match(t[s].color, /^#[0-9a-f]{6}$/, id);
    }
    assert.notEqual(t.a.name, t.b.name, id);
  }
  assert.deepEqual([SIDE_TEXT.bungeoppang.a.name, SIDE_TEXT.bungeoppang.b.name], ['팥붕', '슈붕']);
  assert.deepEqual(['#e9c46a', '#f3ede4', '#7a2e2e', '#2c3170'].map(sideInk), ['#1d2330', '#1d2330', '#ffffff', '#ffffff']);
});

const board = (rows) => rows.map(([id, best]) => ({ id, best, team: 'lg', days: 1, last: '2026-12-15', nick: id }));
const picksOf = (obj) => new Map(Object.entries(obj));

test('편 점수: 고른 사람의 그 주 최고 기록 평균(반올림)과 사람 수. 그 주 기록이 없는 사람은 안 세고, 안 고른 사람도 안 센다', () => {
  const list = board([['p1', 1000], ['p2', 1001], ['p3', 3000], ['p4', 2000], ['p5', 9999]]);
  const r = sideSummary(list, picksOf({ p1: 'a', p2: 'a', p3: 'b', p4: 'b', p9: 'b' }), 'p9');   // p5는 안 고름, p9는 그 주 기록이 없음
  assert.deepEqual(r, { a: { avg: 1001, players: 2 }, b: { avg: 2500, players: 2 }, lead: null, mine: 'b' });   // 1000.5는 1001. 3명 안 되면 앞선 편이 없다
  assert.deepEqual(sideSummary([], new Map(), null), { a: { avg: null, players: 0 }, b: { avg: null, players: 0 }, lead: null, mine: null });
  assert.equal(sideSummary(list, picksOf({ p1: 'a' }), 'p5').mine, null);
});

test('앞선 편: 두 편 모두 3명 이상일 때 평균이 높은 편, 평균이 같으면 사람이 많은 편, 둘 다 같으면 없음(주가 끝났으면 승부 없음)', () => {
  assert.equal(SIDE_MIN, 3);
  const three = (side, scores, from = 0) => Object.fromEntries(scores.map((_, i) => [`${side}${from + i}`, side]));
  const rows = (side, scores, from = 0) => scores.map((s, i) => [`${side}${from + i}`, s]);
  const run = (a, b) => sideSummary(board([...rows('a', a), ...rows('b', b)]), picksOf({ ...three('a', a), ...three('b', b) }));
  assert.equal(run([1000, 1000, 1000], [999, 999, 999]).lead, 'a');
  assert.equal(run([1000, 1000, 1000], [2000, 2000, 2000]).lead, 'b');
  assert.equal(run([1000, 1000, 1000], [1000, 1000, 1000, 1000]).lead, 'b');   // 평균이 같으면 사람이 많은 편
  assert.equal(run([1000, 1000, 1000], [1000, 1000, 1000]).lead, null);
  assert.equal(run([1000, 1001, 1000], [1000, 1000, 1000]).lead, null);   // 1000.33은 반올림한 1000으로 견준다(보이는 평균이 같고 사람 수도 같다)
  assert.equal(run([1000, 1001, 1001], [1000, 1000, 1000]).lead, 'a');   // 1000.67은 1001
  assert.equal(run([9000, 9000], [100, 100, 100]).lead, null);   // a가 2명이면 평균이 높아도 승부가 없다
});

test('끝 화면 편 줄: 앞서면 평균 차, 지면 따라잡을 점수, 모자라면 모으는 중, 평균이 같으면 사람 수', () => {
  const s = (a, b, lead, mine) => ({ a: { avg: a[0], players: a[1] }, b: { avg: b[0], players: b[1] }, lead, mine });
  assert.equal(sideLine(s([1230, 23], [1284, 19], 'b', 'b')), '우리 편이 평균 54점 앞서요');
  assert.equal(sideLine(s([1230, 23], [1284, 19], 'b', 'a')), '평균 54점만 따라잡으면 돼요');
  assert.equal(sideLine(s([11230, 23], [9284, 19], 'a', 'a')), '우리 편이 평균 1,946점 앞서요');
  assert.equal(sideLine(s([1230, 2], [1284, 19], null, 'a')), '우리 편 사람 모으는 중 · 2명');
  assert.equal(sideLine(s([1230, 5], [1284, 1], null, 'a')), '상대 편 사람 모으는 중 · 1명');
  assert.equal(sideLine(s([1230, 1], [null, 0], null, 'a')), '두 편 모두 사람 모으는 중이에요');
  assert.equal(sideLine(s([1000, 4], [1000, 3], 'a', 'a')), '평균은 같고 우리 편 사람이 더 많아요');
  assert.equal(sideLine(s([1000, 4], [1000, 3], 'a', 'b')), '평균은 같고 상대 편 사람이 더 많아요');
  assert.equal(sideLine(s([1000, 3], [1000, 3], null, 'b')), '두 편 평균과 사람 수가 같아요');
});
