// 토스 미니앱 다리의 시험판(2026-12-01). node scripts/toss.js --fake가 SDK 대신 이 파일을 묶어 토스판을 SDK 설치 없이 브라우저에서 돌린다(tests/toss.spec.js).
// 부른 것은 window.__toss.calls에 남기고, 시험은 window.__toss.back()으로 뒤로 가기를, window.__toss.setInsets()로 안전 영역 바뀜을 흉내 낸다
const NONE = { top: 0, bottom: 0, left: 0, right: 0 };
const fake = (window.__toss ??= { calls: [], insets: { ...NONE }, backs: [], areas: [] });
const call = (name, arg) => fake.calls.push(arg === undefined ? [name] : [name, arg]);
fake.back = () => fake.backs.forEach((f) => f());
fake.setInsets = (v) => { fake.insets = { ...NONE, ...v }; fake.areas.forEach((f) => f(fake.insets)); };

export const TOSS = true;
export const safeArea = () => ({ ...fake.insets });
export const onSafeArea = (fn) => { fake.areas.push(fn); return () => { fake.areas = fake.areas.filter((f) => f !== fn); }; };
export const onBack = (fn) => { fake.backs.push(fn); return () => { fake.backs = fake.backs.filter((f) => f !== fn); }; };
export const closeApp = () => { call('closeApp'); };
export const haptic = (type) => { call('haptic', type); return true; };
export const shareMessage = async (message) => { call('shareMessage', message); return true; };
export const shareLink = async (path) => { call('shareLink', path); return `https://toss.fake/share?path=${encodeURIComponent(path)}`; };
export const anonAuthCode = async () => { call('anonAuthCode'); return 'fake-code'; };
