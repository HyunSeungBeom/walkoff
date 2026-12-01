// 이번 주 편 가르기(2026-11-30 사용자, 작업 글 ~/.claude/plans/walkoff-sides.md). 한 주(한국 시간 월~일)에 주제 하나·편 둘(a·b)이고, 로그인한 사람이
// 그 주 10구 랭킹 판 끝 화면에서 한 번 고른다(그 주에는 못 바꾼다). 편은 그 주 전체에 붙어서 고르기 전에 친 판도 그 주 최고 기록이면 든다.
// 편 점수는 고른 사람들의 그 주 최고 기록 평균(반올림)과 사람 수이고, 두 편 모두 SIDE_MIN명 이상일 때만 견준다. 주가 끝났을 때 앞선 편이 이긴 편이고
// 다음 주 랭킹에 트로피 표시만 받는다(코인 없음). 랭킹 서버(worker/src/sides.js)와 게임이 같은 규칙을 쓴다. 묻는 말·편 이름·색은 화면 쪽(view/text.js SIDE_TEXT)
import { dayNo } from './pitches.js';

// 고른 편은 새로 받고 남에게 보이는 값이라 처리방침에 알린 날 + 7일 뒤의 첫 월요일부터 연다(2026-11-23 사용자 '새로 보이는 값은 7일 뒤부터',
// 처리방침은 12-07까지 올린다). 그 전 주에는 주제도 편도 보이지 않는다
export const SIDES_FROM = '2026-12-14';
export const SIDE_MIN = 3;   // 한 편에 이만큼 모여야 평균을 견준다. 모자라면 '사람 모으는 중'
export const SIDES = ['a', 'b'];
// SIDES_FROM 주부터 이 순서로 돌고 16주 뒤 처음으로 돌아간다(2026-11-30 사용자가 시안에서 그대로 고름. 크리스마스 케이크는 12-21 주, 새해 첫 아침은 12-28 주,
// 설날 아침상은 설날(2027-02-07)이 든 2027-02-01 주)
export const SIDE_TOPICS = ['bungeoppang', 'cake', 'sunrise', 'jjajang', 'tangsuyuk', 'pet', 'snack', 'seollal', 'fruit', 'travel', 'mintchoco', 'chronotype', 'egg', 'vacation', 'batter', 'watch'];
export const isSide = (s) => typeof s === 'string' && SIDES.includes(s);

// 한국 시간 날짜(아무 요일이나)가 든 주의 주제 id. SIDES_FROM이 든 주보다 앞이면 null
export function topicOn(day) {
  const n = Math.floor((dayNo(day) - dayNo(SIDES_FROM)) / 7);
  return n < 0 ? null : SIDE_TOPICS[n % SIDE_TOPICS.length];
}

// 한 주의 편 점수. list는 그 주 사람마다 최고 기록({ id, best }, 랭킹과 같은 주간 요약이라 숨긴 계정은 없다), picks는 사람 ID → 고른 편(Map).
// 편을 골랐어도 그 주 기록이 없는 사람은 세지 않는다. 편마다 { avg: 평균(반올림, 아무도 없으면 null), players: 사람 수 },
// lead: 두 편 모두 SIDE_MIN명 이상일 때 평균이 높은 편(평균이 같으면 사람이 많은 편, 그것도 같으면 null. 모자라면 null, 주가 끝난 뒤의 lead가 이긴 편),
// mine: playerId가 고른 편(안 골랐으면 null)
export function sideSummary(list, picks, playerId = null) {
  const out = {};
  for (const s of SIDES) {
    const bests = list.filter((p) => picks.get(p.id) === s).map((p) => p.best);
    out[s] = { avg: bests.length ? Math.round(bests.reduce((sum, b) => sum + b, 0) / bests.length) : null, players: bests.length };
  }
  const { a, b } = out, cmp = a.players >= SIDE_MIN && b.players >= SIDE_MIN ? a.avg - b.avg || a.players - b.players : 0;
  return { ...out, lead: cmp > 0 ? 'a' : cmp < 0 ? 'b' : null, mine: (playerId && picks.get(playerId)) || null };
}
