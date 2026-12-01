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
