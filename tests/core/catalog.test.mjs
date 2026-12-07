// 기간 한정 물건(js/core/catalog.js SALES·saleOn, 2026-11-23 사용자 '겨울 한정')을 브라우저 없이 본다. 서버(사기·선물)와 게임(상점에 보일지·살 수 있는지)이 같은 함수를 쓴다.
// 실행: node --test 'tests/core/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, SALES, SETS, SLOTS, saleOn, setsOf } from '../../js/core/catalog.js';

test('겨울 한정은 한국 시간 2026-12-01부터 12-31까지만 판다: 그 전은 soon, 그 뒤는 over', () => {
  assert.deepEqual(SALES.winter, { from: '2026-12-01', to: '2026-12-31' });
  const it = { id: 'x', slot: 'helmet', price: 800, sale: 'winter' };
  assert.equal(saleOn(it, '2026-11-23'), 'soon');
  assert.equal(saleOn(it, '2026-11-30'), 'soon');
  assert.equal(saleOn(it, '2026-12-01'), 'on');
  assert.equal(saleOn(it, '2026-12-31'), 'on');
  assert.equal(saleOn(it, '2027-01-01'), 'over');
});

test('기간이 없는 물건과 모르는 기간 이름은 늘 판다(on)', () => {
  assert.equal(saleOn({ id: 'bat-red', slot: 'bat', price: 150 }, '2026-12-15'), 'on');
  assert.equal(saleOn({ id: 'y', slot: 'bat', price: 1, sale: 'nope' }, '2026-12-15'), 'on');
  assert.equal(saleOn(null, '2026-12-15'), 'on');
});

test('한정 물건은 모두 있는 기간 이름을 달고, 기본 물건(값 0)은 한정이 아니며, id는 겹치지 않는다', () => {
  for (const it of ITEMS.filter((i) => i.sale)) { assert.ok(SALES[it.sale], it.id); assert.ok(it.price > 0, it.id); assert.ok(SLOTS.includes(it.slot), it.id); }
  assert.equal(new Set(ITEMS.map((i) => i.id)).size, ITEMS.length);
});

test('홈런 세리머니(2026-12-07 사용자가 시안 9개 모두, 값 그대로): 종류 celebrate에 기본 없음(0)과 9개', () => {
  assert.ok(SLOTS.includes('celebrate'));
  const cel = Object.fromEntries(ITEMS.filter((it) => it.slot === 'celebrate').map((it) => [it.id.replace('celebrate-', ''), it.price]));
  assert.deepEqual(cel, { none: 0, batflip: 800, skyflip: 1500, shoulder: 600, banzai: 300, point: 1200, heart: 500, bow: 300, dance: 2000, flip: 5000 });
});

test('세트(2026-12-07 14개): 물건은 모두 상점에 있고 한 세트 안에서 종류가 겹치지 않으며, 다 입으면 그 세트만, 하나라도 빠지면 없다', () => {
  const slot = Object.fromEntries(ITEMS.map((it) => [it.id, it.slot]));
  assert.equal(SETS.length, 14);
  for (const s of SETS) {
    assert.ok(s.items.every((id) => slot[id]), `${s.id}: 상점에 없는 물건`);
    assert.equal(new Set(s.items.map((id) => slot[id])).size, s.items.length, `${s.id}: 같은 종류 둘이면 다 입을 수 없다`);
    const look = Object.fromEntries(s.items.map((id) => [slot[id], id]));
    assert.deepEqual(setsOf(look).map((x) => x.id), [s.id]);
    for (const id of s.items) assert.deepEqual(setsOf({ ...look, [slot[id]]: 'none' }), [], `${s.id}: ${id}가 빠짐`);
  }
  assert.deepEqual([setsOf(null), setsOf({})], [[], []]);
  // 종류가 겹치지 않는 두 세트는 같이 입을 수 있다(무지개: 배트·꼬리·유니폼, 고양이: 헬멧·장갑·신발·타격음)
  const both = Object.fromEntries(['rainbow', 'cat'].flatMap((id) => SETS.find((s) => s.id === id).items).map((id) => [slot[id], id]));
  assert.deepEqual(setsOf(both).map((x) => x.id).sort(), ['cat', 'rainbow']);
});
