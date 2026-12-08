// @ts-check
// 토스 미니앱판(2026-12-01, scripts/toss.js·js/infra/toss.js, 작업 글 ~/.claude/plans/walkoff-toss-build.md)을 시험 다리(toss/fake.js)로 묶어 실제 브라우저로 본다.
// SDK 없이 돌고, 다리가 부른 것은 window.__toss.calls에 남는다. 일꾼마다 따로 묶어(두 일꾼이 같은 폴더를 지우고 쓰지 않게) webServer(레포 폴더)가 그대로 내준다
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const LOCAL = `http://127.0.0.1:${process.env.WALKOFF_PORT || 4173}/`;
const API = 'https://walkoff-api.walkoff-api.workers.dev';
let dir = '';

test.skip(() => !!process.env.WALKOFF_ROOT, '토스판은 레포 소스를 묶어 보므로 줄인 사본(@min)으로 도는 차례에서는 건너뛴다');
test.beforeAll(({}, info) => {
  dir = `toss/dist-fake-w${info.workerIndex}`;
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'toss.js'), '--fake', '--out', path.join(ROOT, dir)], { cwd: ROOT, stdio: 'pipe' });
});
test.beforeEach(async ({ page }) => {
  await page.route(`${API}/**`, (route) => route.abort());   // 서버 없이 뜬다(랭킹·시드는 못 받은 채로)
});

test('토스판 묶음: 판 번호는 toss-<커밋>이고, 옛 주소 옮기기와 모듈 미리 받기 없이 묶은 파일만 받으며, 처리방침과 관중 소리를 같이 싣는다', async ({ page }) => {
  const asked = [], errors = [];
  page.on('request', (r) => { if (r.url().startsWith(LOCAL)) asked.push(new URL(r.url()).pathname.slice(dir.length + 2)); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${LOCAL}${dir}/index.html?seed=42`);
  await page.waitForFunction(() => !!window.walkoff);
  await expect(page.locator('#build')).toHaveText(/^toss-([0-9a-f]{7}|local)$/);
  expect(asked.filter((p) => p.endsWith('.js')).every((p) => /^js\/(main|stats|chunk-[\w-]+)\.js$/.test(p)), asked.join(' ')).toBe(true);
  expect(asked).not.toContain('js/infra/move.js');
  const html = fs.readFileSync(path.join(ROOT, dir, 'index.html'), 'utf8');
  expect(html).not.toContain('modulepreload');
  for (const f of ['privacy.html', 'crowd.mp3']) expect(fs.existsSync(path.join(ROOT, dir, f)), f).toBe(true);
  expect(errors).toEqual([]);
});

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS' };
// 토스판을 연다. insets는 토스 안전 영역(시험 다리가 돌려줌), 닉네임·팀을 정해 둔 쳐 본 사람
async function openToss(page, { insets = {}, values = {} } = {}) {
  await page.addInitScript(({ insets, values }) => {
    window.__toss = { calls: [], insets: { top: 0, bottom: 0, left: 0, right: 0, ...insets }, backs: [], areas: [] };
    for (const [k, v] of Object.entries({ menuSeen: '1', nick: '토스타자', played: '1', ...values })) localStorage.setItem(`walkoff.${k}`, v);
  }, { insets, values });
  await page.goto(`${LOCAL}${dir}/index.html?seed=42`);
  await page.waitForFunction(() => !!window.walkoff);
}
const tap = (page, label) => page.evaluate((label) => walkoff.ui.buttons.find((b) => b.label === label).onTap(), label);
const labels = (page) => page.evaluate(() => walkoff.ui.buttons.map((b) => b.label));

test('토스판 로그인: 카카오 대신 만 14세 단추가 있고, 누르기 전에는 토스 코드를 부르지 않으며, 누르면 화면을 떠나지 않고 /auth/toss로 로그인 표를 받는다', async ({ page }) => {
  const sent = [];
  await page.route(`${API}/auth/toss`, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ ok: true, login: 'toss-session', playerId: 'toss-player-0001' }) });
  });
  await openToss(page, { values: { playerId: 'device-0001x' } });
  await page.evaluate(() => walkoff.openAccount());
  await expect.poll(() => labels(page)).toContain('만 14세 이상이에요 · 로그인');
  expect(await labels(page)).not.toContain('카카오로 로그인');
  expect(await page.evaluate(() => window.__toss.calls)).toEqual([]);   // 계정 화면을 열기만 해서는 식별값을 받지 않는다(처리방침 9절)
  const url = page.url();
  await tap(page, '만 14세 이상이에요 · 로그인');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('walkoff.session'))).toBe('toss-session');
  expect(await page.evaluate(() => ({ calls: window.__toss.calls, in: walkoff.loggedIn() }))).toEqual({ calls: [['anonAuthCode']], in: true });
  expect(sent).toEqual([{ code: 'fake-code', pid: 'device-0001x' }]);
  expect(page.url()).toBe(url);   // 카카오 로그인 화면으로 가지 않는다
});

test('토스판 화면 가장자리: 캔버스는 안전 영역과 위쪽 토스 닫기 단추 줄(56px) 안쪽에 있고, 누른 자리는 그만큼 옮겨 맞는 단추가 눌린다', async ({ page }) => {
  await openToss(page, { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
  const box = await page.locator('#game').boundingBox(), size = page.viewportSize();
  expect(box).toEqual({ x: 0, y: 103, width: size.width, height: size.height - 103 - 34 });
  expect(await page.evaluate(() => [walkoff.view.w, walkoff.view.h])).toEqual([box.width, box.height]);
  await page.evaluate(() => walkoff.openMenu());
  await expect.poll(() => labels(page)).toContain('새 소식');
  const r = await page.evaluate(() => walkoff.ui.buttons.find((b) => b.label === '새 소식').r);
  await page.mouse.click(r.x + r.w / 2, box.y + r.y + r.h / 2);
  await expect.poll(() => page.evaluate(() => walkoff.game.state)).toBe('news');
  await page.evaluate(() => window.__toss.setInsets({ top: 20, bottom: 0 }));   // 안전 영역이 바뀌면 다시 잡는다
  expect((await page.locator('#game').boundingBox()).y).toBe(76);
});

test('토스판 뒤로 가기: 한 화면씩 뒤로 가고, 시작 화면에서는 나가기 확인을 띄워 계속하기면 남고 나가기면 미니앱을 닫는다', async ({ page }) => {
  await openToss(page);
  await page.evaluate(() => walkoff.openMenu());
  await page.evaluate(() => window.__toss.back());
  expect(await page.evaluate(() => walkoff.game.state)).toBe('title');
  await page.evaluate(() => window.__toss.back());
  await expect.poll(() => labels(page)).toEqual(['계속하기', '나가기']);   // 뒤의 시작 화면 단추는 눌리지 않는다
  await page.mouse.click(5, 5);   // 빈 곳을 눌러도 판이 시작되지 않는다
  expect(await page.evaluate(() => walkoff.game.state)).toBe('title');
  await tap(page, '계속하기');
  await expect.poll(() => labels(page)).not.toContain('나가기');
  await page.evaluate(() => window.__toss.back());
  await expect.poll(() => labels(page)).toContain('나가기');
  await tap(page, '나가기');
  expect(await page.evaluate(() => window.__toss.calls)).toEqual([['closeApp']]);
});

test('토스판 바깥 링크: 메뉴에 패들렛 의견 띠가 없고, 처리방침은 새 창 없이 묶음 안 privacy.html로 가서 돌아오기 링크가 게임을 연다', async ({ page, context }) => {
  await openToss(page);
  await page.evaluate(() => walkoff.openMenu());
  await expect.poll(() => labels(page)).toContain('새 소식');
  expect(await labels(page)).not.toContain('의견 보내기');
  expect(await page.evaluate(() => walkoff.ui.buttons.some((b) => b.href && !b.href.startsWith('privacy.html')))).toBe(false);
  await page.evaluate(() => walkoff.openAccount());
  await expect.poll(() => page.evaluate(() => walkoff.ui.buttons.some((b) => b.href === 'privacy.html'))).toBe(true);
  const pages = context.pages().length;
  const r = await page.evaluate(() => walkoff.ui.buttons.find((b) => b.href === 'privacy.html').r), box = await page.locator('#game').boundingBox();
  await page.mouse.click(box.x + r.x + r.w / 2, box.y + r.y + r.h / 2);
  await page.waitForURL(`${LOCAL}${dir}/privacy.html`);
  expect(context.pages().length).toBe(pages);
  await page.getByText('walkoff로 돌아가기').click();
  await page.waitForFunction(() => !!window.walkoff);
  expect(new URL(page.url()).pathname).toBe(`/${dir}/index.html`);
});

test("토스판 팀 빼기(2026-12-07 사용자 '팀 없이 같은 랭킹'): 랭킹에 팀 탭이 없고, 메뉴 '닉네임'은 팀 단추 없이 닉네임만 바꾸며, 새 소식에 팀·카카오·웹 주소 얘기가 없다", async ({ page }) => {
  const EMPTY = { week: '2026-12-07', nextWeek: '2026-12-14', players: [{ rank: 1, nick: '웹타자', team: 'lg', best: 9000, days: 1 }], teams: [{ team: 'lg', rank: 1, total: 9000, players: 1 }], count: 1, me: null, myTeam: null, lastWeek: { player: null, team: null, champs: [] } };
  await page.route(`${API}/rankings**`, (route) => route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(EMPTY) }));
  await openToss(page);
  expect(await page.evaluate(() => walkoff.NEWS.flatMap((n) => n.items).filter((i) => /팀|KBO|구단|카카오|walkoff\.kr/.test(i)))).toEqual([]);
  await page.evaluate(() => walkoff.openRanking());
  await expect.poll(() => labels(page)).toContain('개인');
  expect(await labels(page)).not.toContain('팀');
  await page.evaluate(() => walkoff.openMenu());
  await expect.poll(() => labels(page)).toContain('닉네임');
  expect(await labels(page)).not.toContain('팀·닉네임');
  await tap(page, '닉네임');
  await expect.poll(() => labels(page)).toContain('저장');
  expect(await page.evaluate(() => walkoff.ui.buttons.filter((b) => /트윈스|타이거즈|이글스/.test(b.label)).length)).toBe(0);
  await page.locator('input[aria-label="닉네임"]').fill('편가르기왕');
  await tap(page, '저장');
  expect(await page.evaluate(() => [walkoff.game.state, walkoff.settings.nick, walkoff.settings.team, localStorage.getItem('walkoff.nick')])).toEqual(['title', '편가르기왕', null, '편가르기왕']);
});

test('토스판 옷 색: 편 가르기 주에 편을 골랐으면 타자는 내 편 색, 투수는 상대 편 색을 입고, 안 골랐으면 팀 없는 기본 옷이다', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+09:00'));   // 첫 주제(붕어빵: 팥붕 #7a2e2e · 슈붕 #e9c46a) 주
  await openToss(page);
  const plain = await page.evaluate(() => [walkoff.batterColors().jersey, walkoff.pitcherColors().navy]);
  await page.evaluate(() => localStorage.setItem('walkoff.side', JSON.stringify({ week: '2026-12-14', side: 'a' })));
  const picked = await page.evaluate(() => [walkoff.batterColors().jersey, walkoff.pitcherColors().navy]);
  expect(picked[0]).not.toBe(plain[0]);
  expect(picked[1]).not.toBe(plain[1]);
  await page.evaluate(() => localStorage.setItem('walkoff.side', JSON.stringify({ week: '2026-12-14', side: 'b' })));
  const swapped = await page.evaluate(() => [walkoff.batterColors().jersey, walkoff.pitcherColors().navy]);
  expect(swapped).not.toEqual(picked);   // 슈붕을 고르면 타자·투수 색이 서로 바뀐다
});

test('토스판 진동: 웹판 PC·아이폰에서 숨긴 메뉴 진동 줄이 토스판에는 늘 보이고, 켜면 navigator.vibrate 대신 토스 진동(탭)을 부른다', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('walkoff.vibrate', 'false'); localStorage.setItem('walkoff.menuSeen', '1'); });
  await page.goto(`${LOCAL}${dir}/index.html?seed=42`);
  await page.waitForFunction(() => !!window.walkoff);
  await page.evaluate(() => { window.__webVibrate = 0; navigator.vibrate = () => { window.__webVibrate++; return true; }; walkoff.openMenu(); });
  await expect.poll(() => page.evaluate(() => walkoff.ui.buttons.some((b) => b.label === '진동 꺼짐'))).toBe(true);
  await page.evaluate(() => walkoff.ui.buttons.find((b) => b.label === '진동 꺼짐').onTap());
  expect(await page.evaluate(() => ({ calls: window.__toss.calls, web: window.__webVibrate, saved: localStorage.getItem('walkoff.vibrate') })))
    .toEqual({ calls: [['haptic', 'tap']], web: 0, saved: 'true' });
});
