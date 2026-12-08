// 토스 미니앱 다리의 토스판(2026-12-01). scripts/toss.js가 js/infra/toss.js 대신 이 파일을 묶는다. 이름과 모양은 그 파일과 같다(tests/meta.spec.js)
// SDK(@apps-in-toss/web-framework, toss/package.json에 판 고정)는 실패하면 던지거나 거부하므로 여기서 받아 게임이 멈추지 않게 한다
import { User, SafeArea, Device, Share, graniteEvent, closeView } from '@apps-in-toss/web-framework';

const NONE = { top: 0, bottom: 0, left: 0, right: 0 };
export const TOSS = true;
export const safeArea = () => { try { return { ...NONE, ...SafeArea.get() }; } catch { return NONE; } };
export const onSafeArea = (fn) => { try { return SafeArea.subscribe({ onEvent: (v) => fn({ ...NONE, ...v }) }); } catch { return () => {}; } };
export const onBack = (fn) => { try { return graniteEvent.addEventListener('backEvent', { onEvent: fn, onError: () => {} }); } catch { return () => {}; } };
export const closeApp = () => { closeView().catch(() => {}); };
export const haptic = (type) => { Device.triggerHaptic({ type }).catch(() => {}); return true; };
export const shareMessage = (message) => Share.sendMessage({ message }).then(() => true, () => false);
export const shareLink = (path) => Share.createLink({ path }).catch(() => null);
export const anonAuthCode = () => User.createAnonymousKeyAuthCode().then((r) => r?.code ?? null, () => null);
