// 이번 주 편 가르기(2026-11-30 사용자, 규칙은 게임과 같은 js/core/sides.js). 로그인한 사람이 그 주 10구 끝 화면에서 고른 편을 주마다 한 줄(side_picks)에
// JSON { 사람 ID: [편, 고른 시각(ms)] }로 모은다(weekly_boards처럼 랭킹 한 번에 읽기 1줄). 한 주에 한 번만 고르고 바꿀 수 없다.
// 편 점수는 그 주 요약(board.js readBoard, 숨긴 판·계정은 빠짐)의 최고 기록에 고른 편을 붙여 core sideSummary로 그때그때 낸다. 따로 남기는 점수는 없다
import { isSide, SIDES_FROM } from '../../js/core/sides.js';
import { kstDay, weekStart } from './rules.js';

const pathOf = (playerId) => `$."${playerId}"`;   // 사람 ID는 [a-z0-9-]뿐이라(validateSubmission·세션) 그대로 JSON 경로에 넣는다(board.js와 같다)

// 그 주에 편 가르기가 열려 있는지. 처리방침에 알린 날 + 7일인 SIDES_FROM(한국 날짜) 전에는 어느 주도 아니고, 그 뒤에도 SIDES_FROM이 든 주보다 앞 주는 아니다
export const sidesOpen = (week, now) => kstDay(now) >= SIDES_FROM && week >= weekStart(SIDES_FROM);

// 한 주에 고른 편(사람 ID → 'a'|'b'). 아무도 안 골랐으면 빈 Map
export async function readPicks(db, week) {
  const row = await db.prepare('SELECT picks FROM side_picks WHERE week = ?').bind(week).first();
  return new Map(Object.entries(row ? JSON.parse(row.picks) : {}).map(([id, [side]]) => [id, side]));
}

// 게임이 보내는 값 { week: 그 판의 주(월요일), side: 'a'|'b' }. 지금 주가 아니면(일요일 밤에 끝낸 판의 끝 화면에서 월요일에 누름) 받지 않는다.
// 보이던 주제와 다른 주제의 편이 되지 않게
export function checkPick(body, now) {
  if (!isSide(body?.side)) return { ok: false, error: 'bad_side' };
  const week = weekStart(kstDay(now));
  if (body.week !== week) return { ok: false, error: 'week_over' };
  return { ok: true, value: { week, side: body.side } };
}

// 고른 편을 넣는다. 그 주에 이미 골랐으면 바꾸지 않는다(한 문장 안에서 보고 써서 같은 사람이 동시에 두 번 보내도 하나만 들어간다). 들어갔으면 true
export async function savePick(db, week, playerId, side, now) {
  const r = await db.prepare(`INSERT INTO side_picks (week, picks) VALUES (?, json_object(?, json_array(?, CAST(? AS INTEGER))))
    ON CONFLICT (week) DO UPDATE SET picks = json_set(picks, ?, json_array(?, CAST(? AS INTEGER))) WHERE json_type(side_picks.picks, ?) IS NULL`)
    .bind(week, playerId, side, now, pathOf(playerId), side, now, pathOf(playerId)).run();
  return r.meta.changes > 0;
}

// 기록을 지우면(DELETE /me) 모든 주에서 뺀다
export const removeFromPicks = (db, playerId) => db.prepare('UPDATE side_picks SET picks = json_remove(picks, ?) WHERE json_type(picks, ?) IS NOT NULL')
  .bind(pathOf(playerId), pathOf(playerId));
