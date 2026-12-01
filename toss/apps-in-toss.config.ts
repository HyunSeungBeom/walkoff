// 토스 미니앱 설정(2026-12-01). appName은 콘솔에 등록한 이름과 같아야 올라간다(11-30 사용자: 앱 이름 '끝내기 야구', appName walkoff).
// 게임은 화면 전체를 쓰고(체크리스트 29) 오른쪽 위 토스 닫기 단추는 그대로 둔다(6). 웹뷰가 당겨 새로고침·튕김·앞뒤 넘기기를 하지 않게 끈다
import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  appName: 'walkoff',
  brand: { primaryColor: '#1d4ed8' },
  permissions: [],
  navigationBar: { withBackButton: false, withHomeButton: false, withTitle: false, transparentBackground: true, theme: 'dark' },
  webView: { bounces: false, pullToRefreshEnabled: false, overScrollMode: 'never', allowsBackForwardNavigationGestures: false, mediaPlaybackRequiresUserAction: false },
  webBundleDir: 'dist',
});
