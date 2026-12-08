// 토스 미니앱 다리(2026-12-01, 작업 글 ~/.claude/plans/walkoff-toss-build.md). 웹판에서는 아무것도 안 하는 빈 판이다.
// 토스판 빌드(scripts/toss.js)가 이 파일을 toss/adapter.js(토스 SDK)로, 시험 빌드는 toss/fake.js로 바꿔 끼운다. 세 파일의 이름과 모양은 같아야 한다(tests/meta.spec.js)
// 게임은 TOSS로 갈라 토스에서만 다른 길(식별값 계정, 안전 영역, 뒤로 가기, 나가기, 공유, 진동)을 간다

export const TOSS = false;
// 화면 가장자리에서 비울 거리(CSS px). 웹판은 CSS env(safe-area-inset-*)로 따로 받는다
export const safeArea = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
// 안전 영역이 바뀔 때 fn(새 값). 돌려주는 함수를 부르면 그만 듣는다
export const onSafeArea = (fn) => () => {};
// 안드로이드 뒤로 가기(토스 앱이 웹뷰 대신 받음)를 fn으로. 돌려주는 함수를 부르면 그만 듣는다
export const onBack = (fn) => () => {};
// 미니앱을 닫는다(나가기 확인을 받은 뒤에만 부른다)
export const closeApp = () => {};
// 토스 진동. 웹판은 false라 navigator.vibrate로 간다
export const haptic = (type) => false;
// 토스 공유 시트로 글을 보낸다. 웹판은 false(보내지 않음)
export const shareMessage = async (message) => false;
// 토스 안에서 열리는 공유 링크(path는 intoss://walkoff..., 도전장은 ?vs=). 웹판은 null
export const shareLink = async (path) => null;
// 익명 식별값을 서버에서 바꿀 일회용 코드(300초). 만 14세 이상 단추를 누른 뒤에만 부른다. 웹판은 null
export const anonAuthCode = async () => null;
