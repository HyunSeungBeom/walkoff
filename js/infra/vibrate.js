// 진동: 웹판은 안드로이드 브라우저(카톡 안 브라우저 포함)만 된다(navigator.vibrate). 아이폰은 웹 진동을 지원하지 않고, 숨긴 스위치로 진동을 내던
// 우회 방법도 iOS 26.5에서 막혀서 넣지 않았다(2026-10-29). 아이폰에는 메뉴의 진동 항목도 보이지 않는다.
// 토스판(2026-12-01)은 토스 진동(infra/toss.js haptic)이라 아이폰도 울리고 메뉴에 진동 항목이 보인다. 웹판 패턴(ms)을 가까운 토스 진동 종류로 바꾼다.
// 메뉴에서 진동을 끈 사람은 main이 거른다(2026-11-04 코드 나누기 3단계에서 main.js에서 옮김)
import { TOSS, haptic } from './toss.js';

export const canVibrate = TOSS || (typeof navigator.vibrate === 'function' && navigator.maxTouchPoints > 0);   // 데스크톱 크롬에도 함수는 있지만 울릴 게 없다
// 파울 15 → 약한 틱, 안타·켜짐 알림 30 → 탭, 정타 45 → 보통, 홈런(여러 번) → 축하
export const hapticOf = (pattern) => (Array.isArray(pattern) ? 'confetti' : pattern >= 45 ? 'basicMedium' : pattern >= 30 ? 'tap' : 'tickWeak');
export function vibrate(pattern) {
  if (TOSS) { haptic(hapticOf(pattern)); return; }
  if (!canVibrate) return;
  try { navigator.vibrate(pattern); } catch { /* 진동을 못 해도 경기는 그대로 */ }
}
