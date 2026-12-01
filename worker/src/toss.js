// 토스 미니앱 로그인(2026-12-01, 작업 글 ~/.claude/plans/walkoff-toss-build.md): 게임이 '만 14세 이상' 단추를 누른 뒤 받은 일회용 코드(300초, 한 번만)를
// 토스 서버에서 익명 식별값(anonKey)으로 바꾼다. 토스 서버는 콘솔에서 받은 mTLS 인증서로만 받는다(wrangler mtls-certificate upload → wrangler.toml [[mtls_certificates]] TOSS_MTLS).
// 게임이 보낸 식별값은 믿지 않고 교환으로 받은 값만 쓴다. 실패도 HTTP 200에 resultType이 SUCCESS가 아니다(4011 잘못되거나 쓴 코드, 4095 횟수 초과).
// 식별값은 그대로 두지 않고 비밀값으로 바꾼 값만 계정 열쇠로 쓴다(auth.js tossAccountKey). 여기서는 로그를 찍지 않는다(던지면 index.js가 서버 오류로 남긴다)
export const TOSS_EXCHANGE = 'https://apps-in-toss-api.toss.im/api-partner/v1/apps-in-toss/users/anon-key/exchange';

// 성공하면 anonKey, 코드가 틀렸거나 이미 썼거나 지났으면 null. 인증서가 없거나 토스·망이 안 되면 던진다
export async function exchangeTossCode(env, code) {
  if (!env.TOSS_MTLS) throw new Error('토스 mTLS 인증서 바인딩(TOSS_MTLS)이 없다');
  const r = await env.TOSS_MTLS.fetch(TOSS_EXCHANGE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  if (!r.ok) throw new Error(`토스 식별값 교환 HTTP ${r.status}`);
  const j = await r.json();
  if (j?.resultType === 'SUCCESS' && typeof j.success?.anonKey === 'string' && j.success.anonKey) return j.success.anonKey;
  if (j?.resultType === 'FAIL' && String(j.error?.errorCode) === '4011') return null;
  throw new Error(`토스 식별값 교환 실패 ${j?.resultType} ${j?.error?.errorCode ?? ''}`.trim());
}
