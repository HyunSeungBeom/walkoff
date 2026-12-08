// walkoff 게임: 화면, 수비·주루 그림, 진행, 입력, 랭킹·상점. 판정 규칙은 js/core/, 장면 계산(수비 일정·주루·뼈대)은 js/sim/, 화면 글은 js/view/text.js, 판 상태는 js/game/state.js,
// 바깥 연결(저장소·랭킹 서버·로그인·시드·소리·공유·통계·진동)은 js/infra/에서 가져온다(2026-11-03 코드 나누기 2단계, 2026-11-04 3단계, 2026-11-06 4단계. 나머지도 차례로 나눈다)
// 주소 옮기기(infra/move.js)는 맨 먼저 가져온다: 옛 주소면 기록을 넘기고 새 주소로 가며 여기서 멈추고, 새 주소면 받은 기록을 다른 모듈이 저장소를 읽기 전에 넣는다
import { movedIn } from './infra/move.js';
import { shareSite } from './infra/site.js';
import { clamp, DEG, easeOut, lerp, mulberry32, pickWeighted, polar } from './core/math.js';
import { BALL_R, BASE1, BASE2, BASE3, FAIR_SPRAY, fenceDist, INFIELDERS, MOUND, OUTFIELDERS, RELEASE, ZONE } from './core/field.js';
import { ballPos, hardMatchup as hardMatchupIn, makePitch, makeSequence, PITCH_MIX, pitcherHand, PITCHES, REACH_M, STYLE_START, styleOn, zoneMiss } from './core/pitches.js';
import { CHANCES, hitStreakBefore as hitStreakIn, hitStreakBonus, hrStreakBefore as hrStreakIn, hrStreakBonus } from './core/score.js';
import { addStreak, lightCode, pitchGain } from './core/challenge.js';
import { groundPath, interceptGround, sprintTime } from './core/race.js';
import { AIM, FAIR_MS, FOUL_MS, judgeSwing as judgeSwingIn, judgeTake as judgeTakeIn, PERFECT_MS } from './core/judge.js';
import { applyScenario as applyScenarioIn, leadAt, makeScenario as makeScenarioIn, SCENARIOS, scenarioPitch, scenarioPoints } from './core/scenario.js';
import { carryOf, catchTime, flightDuration, flightPos } from './core/flight.js';
import { GIFT_MIN_GAMES, GIFTS_PER_DAY, ITEMS, SALES, SETS, setsOf, SLOTS, TEAM_IDS, TEAM_TOP, saleOn } from './core/catalog.js';
import { TITLES, TIERS, titleById, countsOf, addCounts, cleanCounts, titlesFor, topTitle } from './core/titles.js';
import { ALL_BONUS, advanceMissions, cleanMissionState, gameFacts, missionGain, missionsOn, TIER_COINS } from './core/missions.js';
import { isSide, SIDE_MIN, SIDES, SIDES_FROM, topicOn } from './core/sides.js';
import { checkNick } from './core/nick.js';
import { connect } from './sim/port.js';
import { bendJoint, smooth, unit3, V } from './sim/geom.js';
import { blendSkeleton, pitcherHandAt, pitcherSkeleton, WINDUP } from './sim/pose.js';
import { alongRoute, makeLeg, phaseIndex, routeState, SPRINT, standingRunner } from './sim/route.js';
import { batsOf, BATTER_X, BATTER_Z, runnerReach, runStartOf } from './sim/batter.js';
import { plantDist, runnerSkeleton, runStep } from './sim/runpose.js';
import { actorSkeleton, actorState, CATCHER_F, DEFENSE, FIELDERS, fieldersAt, fieldPlay, homeOf, PITCHER_F, pitcherFielding } from './sim/fielding.js';
import { baseRunnersAt, DUGOUT, runnerAt, scenarioRuns as scenarioRunsIn, walkoffTime as walkoffTimeIn } from './sim/runner.js';
import { faceMood, facesFor } from './sim/faces.js';
import { CELEBRATE_AT, celebrateBat, celebrateSkeleton, celebrationOf } from './sim/celebrate.js';
import { addTiming, labelSwing, labelTake, missionLine, missionName, missionShort, PITCH_COLORS, PITCH_NAMES, scenarioLabel, scenarioMessage, SIDE_TEXT, sideInk, sideLine, STYLE_NAMES, STYLE_TIPS, suggestCalib, timingOf, timingText, zoneOffText } from './view/text.js';
import { nextQuality, QUALITY, QUALITY_MIN_FRAMES, QUALITY_TOP, QUALITY_WINDOW_MS, qualityStart, qualityStats } from './view/quality.js';
import { game, settings } from './game/state.js';
import { cleanNick, duelCode, duelEntry, duelLog, parseDuel } from './game/duel.js';
import { parseRival, RIVAL_FROM, rivalOpen, rivalRecord, rivalText } from './game/rival.js';
import { api, auth, fetchRanking, fetchRival, loggedIn, postScenario, postScore, postSide, RANKING_API } from './infra/api.js';
import { goKakaoLogin, readLoginReturn, tossLogin } from './infra/auth.js';
import { TOSS, safeArea, onSafeArea, onBack, closeApp, shareMessage, shareLink } from './infra/toss.js';
import { onSeedExpired, prefetchSeed, SEED_WAIT_MS, seedTicket, takeSeedTicket, urlSeed, urlStyle } from './infra/seeds.js';
import { canShareFiles, canShareSheet, copyText, pngFile, shareSheet } from './infra/share.js';
import { Sound } from './infra/sound.js';
import { track, trackSwing } from './infra/stats.js';
import { ensurePlayerId, store } from './infra/store.js';
import { canVibrate, vibrate } from './infra/vibrate.js';
// 규칙은 게임 상태를 모르니 여기서 이어 준다. 판정 결과의 이름·이유 글은 view/text.js가 붙인다. 조준 판은 조준(aim)을 결과에 같이 남겨 이유 글·다시 보기에 쓴다
const judgeSwing = (p, dt, bats, aim = null) => labelSwing(Object.assign(judgeSwingIn(p, dt, bats, aim), aim ? { aim } : {}), p);
const judgeTake = (p, bats = settings.bats) => labelTake(judgeTakeIn(p), p, bats);
const hrStreakBefore = (i) => hrStreakIn(game.results, i);
const hitStreakBefore = (i) => hitStreakIn(game.results, i);
const hardMatchup = (p) => hardMatchupIn(p, settings.bats);
const zoneOff = (p, bats = settings.bats) => zoneOffText(p, bats);
// 장면 계산(sim)도 판 상태·카메라를 모르니 부를 때 읽을 값을 여기서 이어 준다(카메라 자리, 지금 공의 투수 손·투구 시계, 타석, 폰 그림 이동).
// 끝내기 누상 주자는 공이 맞기 전 상황판을 인자로 넘긴다
connect({ eye: () => cam, lefty: () => game.seq[game.i]?.lefty, pitchT: () => game.t, batSide: () => batSide(), batterShift: () => batterShift() });
const scenarioRuns = (r) => scenarioRunsIn(r, game.scnBefore ?? game.scn);
const walkoffTime = (r) => walkoffTimeIn(r, game.scnBefore);

// ===== 화면과 원근 =====
// 카메라는 홈플레이트 뒤 3.2m, 눈높이 1.4m에서 투수 쪽을 본다. 멀수록 f / 거리만큼 작게 그린다
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const view = { w: 0, h: 0, dpr: 1, f: 0, cx: 0, cy: 0, panX: 0, panY: 0, mobile: false, shake: 0, offX: 0, offY: 0 };   // offX·offY: 화면에서 캔버스까지(토스판만, resize)
const cam = { x: 0, y: 1.4, z: -3.2 };
// 홈런·큰 뜬공 때 공 뒤로 날아가는 카메라(2026-11-02 사용자 결정, 시안은 인프라 세션 walkoff-chasecam-proto). 방향은 늘 가운데 담장 쪽(회전 없음)이고
// 자리(cam)만 움직인다. project가 회전 없는 핀홀이라 3D로 그리는 것은 모두 따라온다. CAM_HOME은 타석 시점(처음 자리)
const CAM_HOME = { ...cam };
const camOffset = () => Math.max(cam.z - CAM_HOME.z, Math.abs(cam.x - CAM_HOME.x), Math.abs(cam.y - CAM_HOME.y));   // 타석 시점에서 움직인 거리(m, 가장 큰 축)
const camMoved = () => camOffset() > 0.3;
const FONT = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif";
const font = (size, weight = 700) => `${weight} ${Math.round(size)}px ${FONT}`;
// 토스판(2026-12-07)은 캔버스를 안전 영역(상태 막대·노치·홈 막대) 안쪽으로 줄이고, 위에 토스 닫기 단추 줄을 더 비운다.
// 닫기 단추는 안전 영역 안쪽 오른쪽 위(top + 5~10px)에 놓이고 게임 단추가 겹치면 심사에서 반려된다(토스 Safe Area 문서). 비운 곳은 페이지 바탕색이다
const TOSS_BAR = 56;
function resize() {
  view.dpr = Math.min(window.devicePixelRatio || 1, quality.q.dpr);   // 그리기 배율은 품질 단계(맨 위 2배)까지
  const a = TOSS ? safeArea() : null;
  view.offX = a ? a.left : 0; view.offY = a ? a.top + TOSS_BAR : 0;
  view.w = window.innerWidth - (a ? a.left + a.right : 0); view.h = window.innerHeight - view.offY - (a ? a.bottom : 0);
  if (a) Object.assign(canvas.style, { left: `${view.offX}px`, top: `${view.offY}px`, right: 'auto', bottom: 'auto', width: `${view.w}px`, height: `${view.h}px` });
  canvas.width = Math.round(view.w * view.dpr); canvas.height = Math.round(view.h * view.dpr);
  view.mobile = view.w < 640;
  view.f = Math.min(1.45 * view.h, (view.mobile ? MOBILE_FOV_W : 2.3) * view.w);
  view.cx = view.w / 2;
  view.cy = view.h * (view.mobile ? 0.31 : 0.34);
}

function project(x, y, z) {
  const d = z - cam.z;
  if (d < 0.1) return null;
  const s = view.f / d;
  return { x: view.cx + sceneShift() + view.panX + (x - cam.x) * s, y: view.cy + view.panY - (y - cam.y) * s, s };
}

// points: [x, z, y = 0] 목록. close면 닫힌 도형. 투영하기 전에 카메라 앞 0.1m 면(project가 null을 내는 곳)에서 자른다
// (닫힌 도형은 서덜랜드-호지먼, 선은 구간마다). 전에는 뒤로 넘어간 점을 건너뛰어, 따라가는 카메라가 지나친 땅 도형이 엉뚱한 모양이 됐다
function path3d(points, close = true) {
  ctx.beginPath();
  const near = cam.z + 0.1, P = points.map(([x, z, y = 0]) => [x, y, z]), n = P.length, inside = (p) => p[2] >= near;
  const cut = (a, b) => { const t = (near - a[2]) / (b[2] - a[2]); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, near + 1e-6]; };
  const runs = [];
  if (close) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[(i + 1) % n];
      if (inside(a)) { out.push(a); if (!inside(b)) out.push(cut(a, b)); } else if (inside(b)) out.push(cut(a, b));
    }
    runs.push(out);
  } else {
    let cur = [];
    for (let i = 0; i < n; i++) {
      const a = P[i], b = P[i + 1];
      if (inside(a)) cur.push(a);
      if (!b) break;
      if (inside(a) && !inside(b)) { cur.push(cut(a, b)); runs.push(cur); cur = []; } else if (!inside(a) && inside(b)) cur.push(cut(a, b));
    }
    if (cur.length) runs.push(cur);
  }
  for (const run of runs) {
    let first = true;
    for (const [x, y, z] of run) {
      const p = project(x, y, z);
      if (!p) continue;
      if (first) { ctx.moveTo(p.x, p.y); first = false; } else ctx.lineTo(p.x, p.y);
    }
  }
  if (close) ctx.closePath();
}

function fill3d(points, color) { path3d(points); ctx.fillStyle = color; ctx.fill(); }

function arcPoints(from, to, step, fn) {
  const out = [];
  const dir = from <= to ? 1 : -1;
  for (let a = from; dir > 0 ? a <= to : a >= to; a += step * dir) out.push(fn(a));
  return out;
}

function drawField() {
  const { w, h } = view;
  const horizon = view.cy + view.panY;
  const sky = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizon));
  sky.addColorStop(0, '#040912'); sky.addColorStop(1, '#16305a');
  ctx.fillStyle = sky; ctx.fillRect(-50, -50, w + 100, h + 100);
  ctx.fillStyle = '#145029'; ctx.fillRect(-50, horizon, w + 100, h - horizon + 100);

  // 관중석
  const stands = [
    ...arcPoints(-58, 58, 4, (a) => [...polar(a, fenceDist(a) + 2), 3]),
    ...arcPoints(58, -58, 4, (a) => [...polar(a, fenceDist(a) + 45), 24]),
  ];
  path3d(stands);
  const st = ctx.createLinearGradient(0, horizon - view.f * 0.2, 0, horizon);
  st.addColorStop(0, '#0a1222'); st.addColorStop(1, '#1f2c44');
  ctx.fillStyle = st; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
  for (let k = 1; k < 6; k++) {
    path3d(arcPoints(-58, 58, 4, (a) => [...polar(a, fenceDist(a) + 2 + 43 * k / 6), 3 + 21 * k / 6]), false);
    ctx.stroke();
  }
  // 투수 뒤 가운데는 관중 없이 어둡게(배터스 아이)
  fill3d([...arcPoints(-CROWD_EYE, CROWD_EYE, 1, (a) => [...polar(a, fenceDist(a) + 2), 3]), ...arcPoints(CROWD_EYE, -CROWD_EYE, 1, (a) => [...polar(a, fenceDist(a) + 45), 24])], '#07120d');
  drawCrowd();
  // 조명탑
  for (const a of [-42, -15, 15, 42]) {
    const [x, z] = polar(a, fenceDist(a) + 55);
    const p = project(x, 36, z);
    if (!p) continue;
    const R = view.f * 0.09;
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
    g.addColorStop(0, 'rgba(255,250,220,0.85)'); g.addColorStop(0.18, 'rgba(255,245,200,0.28)'); g.addColorStop(1, 'rgba(255,245,200,0)');
    ctx.fillStyle = g; ctx.fillRect(p.x - R, p.y - R, R * 2, R * 2);
    ctx.fillStyle = '#fffbe8'; ctx.fillRect(p.x - p.s * 3, p.y - p.s, p.s * 6, p.s * 2);
  }
  drawSetFx();   // 세트 홈런 연출(관중석 앞 하늘, 전광판·담장 뒤)
  drawScoreboard();   // 관중 다음에 그려 관중에 가리지 않는다

  // 담장과 경고 트랙
  const fenceBase = arcPoints(-45, 45, 3, (a) => [...polar(a, fenceDist(a)), 0]);
  const fenceTop = arcPoints(-45, 45, 3, (a) => [...polar(a, fenceDist(a)), 3]);
  fill3d([...fenceBase, ...fenceTop.slice().reverse()], '#0d3b2b');
  path3d(fenceTop, false); ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2; ctx.stroke();
  fill3d([...arcPoints(-45, 45, 3, (a) => polar(a, fenceDist(a))), ...arcPoints(45, -45, 3, (a) => polar(a, fenceDist(a) - 5))], '#6b4c34');

  // 외야 잔디 무늬
  for (let r = 34; r < 118; r += 10) {
    fill3d([
      ...arcPoints(-45, 45, 3, (a) => polar(a, Math.min(r, fenceDist(a) - 5))),
      ...arcPoints(45, -45, 3, (a) => polar(a, Math.min(r + 5, fenceDist(a) - 5))),
    ], 'rgba(255,255,255,0.045)');
  }
  // 파울 지역은 조금 어둡게
  for (const s of [-1, 1]) fill3d([[0, -3], polar(45 * s, 110), polar(80 * s, 110), [s * 30, -3]], 'rgba(0,0,0,0.2)');

  // 내야 흙과 잔디
  fill3d([[0, -1], polar(45, 38.9), ...arcPoints(71.8, -71.8, 6, (t) => [29 * Math.sin(t * DEG), MOUND + 29 * Math.cos(t * DEG)]), polar(-45, 38.9)], '#9a6b45');
  fill3d([[0, 2.2], [17.4, 19.4], [0, 36.6], [-17.4, 19.4]], '#1a6233');
  fill3d(arcPoints(0, 345, 15, (t) => [2.74 * Math.sin(t * DEG), MOUND + 2.74 * Math.cos(t * DEG)]), '#a7754c');
  fill3d([[-0.3, MOUND - 0.08], [0.3, MOUND - 0.08], [0.3, MOUND + 0.08], [-0.3, MOUND + 0.08]], '#eeeae0');
  fill3d(arcPoints(0, 345, 15, (t) => [4 * Math.sin(t * DEG), -0.2 + 4 * Math.cos(t * DEG)]), '#9a6b45');
  for (const [x, z] of [polar(45, 27.43), [0, 38.8], polar(-45, 27.43)]) {
    fill3d([[x - 0.25, z - 0.25], [x + 0.25, z - 0.25], [x + 0.25, z + 0.25], [x - 0.25, z + 0.25]], '#f4f1ea');
  }
  // 파울 라인과 폴
  for (const s of [-1, 1]) {
    const a = 45 * s, nx = Math.cos(a * DEG) * 0.05, nz = -Math.sin(a * DEG) * 0.05;
    const [x0, z0] = polar(a, 0.6), [x1, z1] = polar(a, 100);
    fill3d([[x0 - nx, z0 - nz], [x1 - nx, z1 - nz], [x1 + nx, z1 + nz], [x0 + nx, z0 + nz]], 'rgba(255,255,255,0.85)');
    const b = project(x1, 0, z1), t = project(x1, 25, z1);
    if (b && t) { ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(t.x, t.y); ctx.stroke(); }
  }
  // 타석과 홈플레이트
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = Math.max(1.5, view.f * 0.0016);
  for (const s of [-1, 1]) { path3d([[s * 0.36, -0.95], [s * 1.5, -0.95], [s * 1.5, 0.85], [s * 0.36, 0.85]]); ctx.stroke(); }
  fill3d([[-0.216, 0], [0.216, 0], [0.216, -0.216], [0, -0.43], [-0.216, -0.216]], '#f7f5ef');
}

// ===== 관중 =====
// 외야 관중석(담장 뒤 띠)을 사람으로 채운다(2026-10-29 사용자 요청). 1루 쪽(화면 오른쪽)은 내 팀, 3루 쪽은 상대 팀 색 옷이 많다.
// 투수 바로 뒤(가운데 ±CROWD_EYE도)는 실제 구장의 배터스 아이처럼 비운다. 공을 놓는 높이가 관중석과 겹쳐서 관중이 있으면 공이 묻힌다.
// 수천 명을 매 화면 그리면 폰이 버거워서, 앉은 모습과 일어나 손을 든 모습을 한 번씩 따로 그려 두고(화면 크기·팀이 바뀔 때만 다시) 붙인다.
// 안타·홈런·끝내기 때는 세로 띠마다 조금씩 다르게 일어났다 앉고, 홈런·끝내기에는 카메라 플래시가 터진다
const CROWD_ROWS = 22, CROWD_EYE = 4;   // 관중석 줄 수, 가운데 비우는 각도(±도). 공을 놓는 곳이 ±1.6도라 ±4도면 공이 관중에 묻히지 않는다(±6도는 폰에서 화면 폭의 40%가 검었다)
const crowd = { key: '', sit: null, stand: null, res: 1, x0: 0, y0: 0, people: [], builds: 0, at: 0, dur: 0, power: 0 };

function crowdPalette(teamId) {
  const t = teamById(teamId), plain = ['#eceef2', '#c9ced8', '#1c2130', '#2c3650', '#6f7b90'];   // 흰 옷, 회색, 검정·남색
  return t ? [t.main, t.main, t.main, t.main, t.accent, ...plain] : ['#c8504a', '#3a6db0', '#d9b44a', '#3d8b58', ...plain];
}

function buildCrowd(key) {
  const pan = [view.panX, view.panY];
  view.panX = view.panY = 0;   // 공을 따라가는 화면 이동은 붙일 때 더한다
  const rnd = mulberry32(20261029), home = crowdPalette(myTeam()), away = crowdPalette(game.opponent), people = [];
  for (let k = CROWD_ROWS - 1; k >= 0; k--) {   // 뒷줄(화면 위)부터 그려서 앞줄 머리가 뒷줄 몸을 가린다
    const t = (k + 0.5) / CROWD_ROWS, y = 3 + 21 * t;
    for (let a = -57; a <= 57;) {
      const d = fenceDist(a) + 2 + 43 * t, step = 0.9 / d / DEG;   // 자리 간격 0.9m
      if (Math.abs(a) >= CROWD_EYE && rnd() > 0.12) {   // 12%는 빈자리
        const [x, z] = polar(a + (rnd() - 0.5) * step * 0.4, d), p = project(x, y, z), pal = a > 0 ? home : away;
        if (p) people.push({ a, x: p.x, y: p.y, s: p.s, shirt: pal[Math.floor(rnd() * pal.length)], head: rnd() < 0.25 ? pal[0] : rnd() < 0.5 ? '#d6a57f' : '#b98a66' });
      }
      a += step;
    }
  }
  [view.panX, view.panY] = pan;
  Object.assign(crowd, { key, people, sit: null, stand: null, builds: crowd.builds + 1 });
  if (!people.length) return;
  const minX = Math.min(...people.map((q) => q.x - q.s)), maxX = Math.max(...people.map((q) => q.x + q.s));
  const minY = Math.min(...people.map((q) => q.y - 1.8 * q.s)), maxY = Math.max(...people.map((q) => q.y + 1));
  const res = Math.min(view.dpr, 1.5, 4096 / (maxX - minX));   // 사람이 1~2px이라 1.5배면 충분하다(폰 메모리를 아낀다)
  const paint = (standing) => {
    const c = document.createElement('canvas');
    c.width = Math.ceil((maxX - minX) * res); c.height = Math.ceil((maxY - minY) * res);
    const g = c.getContext('2d');
    g.setTransform(res, 0, 0, res, -minX * res, -minY * res);
    for (const q of people) {
      const bw = 0.46 * q.s, bh = 0.6 * q.s, hr = Math.max(0.5, 0.13 * q.s), top = q.y - bh - (standing ? 0.3 * q.s : 0);
      g.fillStyle = q.shirt; g.fillRect(q.x - bw / 2, top, bw, q.y - top);
      if (standing) {   // 손을 든 팔
        const aw = Math.max(0.5, 0.1 * q.s), al = 0.45 * q.s;
        g.fillRect(q.x - bw / 2 - aw * 0.3, top - al, aw, al); g.fillRect(q.x + bw / 2 - aw * 0.7, top - al, aw, al);
      }
      g.fillStyle = q.head; g.beginPath(); g.arc(q.x, top - hr * 0.9, hr, 0, Math.PI * 2); g.fill();
    }
    g.setTransform(1, 0, 0, 1, 0, 0);   // 밤 관중석이라 멀수록(위로 갈수록) 어둡게
    g.globalCompositeOperation = 'source-atop';
    const dark = g.createLinearGradient(0, 0, 0, c.height);
    dark.addColorStop(0, 'rgba(4,8,18,0.6)'); dark.addColorStop(1, 'rgba(4,8,18,0.22)');
    g.fillStyle = dark; g.fillRect(0, 0, c.width, c.height);
    return c;
  };
  Object.assign(crowd, { res, x0: minX, y0: minY, sit: paint(false), stand: paint(true) });
}

// power 1 안타, 2 홈런, 3 끝내기. delay초 뒤 일어나 dur초 동안 환호한다
function cheerCrowd(power, dur, delay = 0) { Object.assign(crowd, { at: performance.now() / 1000 + delay, dur, power }); }

function drawCrowd() {
  if (!view.w) return;
  const key = [view.w, view.h, view.dpr, sceneShift(), myTeam(), game.opponent].join('|');
  if (crowd.key !== key) { const at = { ...cam }; Object.assign(cam, CAM_HOME); buildCrowd(key); Object.assign(cam, at); }   // 굽기는 늘 타석 시점으로
  if (!crowd.sit) return;
  if (camMoved()) { drawCrowdChase(); return; }
  const now = performance.now() / 1000, u = (now - crowd.at) / crowd.dur, res = crowd.res;
  const ox = crowd.x0 + view.panX, oy = crowd.y0 + view.panY, H = crowd.sit.height / res;
  if (!(u >= 0 && u < 1)) { ctx.drawImage(crowd.sit, ox, oy, crowd.sit.width / res, H); return; }
  const env = Math.min(1, u * 6, (1 - u) * 3), N = 40, sw = crowd.sit.width / N;   // 빨리 일어나고 천천히 앉는다
  for (let i = 0; i < N; i++) {
    const lift = env * (0.5 + 0.5 * Math.sin(now * (7 + crowd.power) + i * 1.7 + (i % 3)));
    const img = lift > 0.2 ? crowd.stand : crowd.sit;
    ctx.drawImage(img, i * sw, 0, sw, img.height, ox + i * sw / res, oy - lift * (1 + crowd.power) * 1.6, sw / res + 0.5, H);
  }
  if (crowd.power >= 2) {   // 홈런·끝내기에는 카메라 플래시
    ctx.fillStyle = '#fffbe6';
    for (let n = 0; n < 6 * crowd.power; n++) {
      const q = crowd.people[Math.floor(Math.random() * crowd.people.length)];
      ctx.globalAlpha = env * (0.4 + 0.6 * Math.random());
      ctx.fillRect(q.x + view.panX - 1, q.y - 0.8 * q.s + view.panY - 1, 2, 2);
    }
    ctx.globalAlpha = 1;
  }
}

// 따라가는 카메라의 관중: 타석 시점으로 구운 그림을 세로 40 × 가로 4칸으로 나눠, 칸마다 사람들의 깊이(구울 때 크기 s에서 거꾸로 구함)로
// 타석 화면 → 지금 화면의 비(k)와 이동을 구해 붙인다. 회전이 없어서 한 깊이 안에서는 정확하다. 날아가는 동안 다시 굽지 않는다(폰이 버벅인다).
// 뒷줄(위 칸)부터 그리고, 칸마다 깊이가 달라 생기는 틈은 칸을 조금씩 겹쳐 덮는다
const CROWD_TN = 40, CROWD_TM = 4;
function drawCrowdChase() {
  const W = crowd.sit.width, H = crowd.sit.height, res = crowd.res, sw = W / CROWD_TN, sh = H / CROWD_TM;
  if (crowd.tileKey !== crowd.key) {
    const sums = [];
    for (const q of crowd.people) {
      const i = Math.floor((q.x - crowd.x0) * res / sw), j = Math.floor((q.y - 0.8 * q.s - crowd.y0) * res / sh);
      if (i >= 0 && i < CROWD_TN && j >= 0 && j < CROWD_TM) (sums[i * CROWD_TM + j] ??= []).push(view.f / q.s);   // 타석 시점에서 이 사람까지 깊이
    }
    crowd.tiles = sums.map((a) => (a ? a.sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0));
    crowd.tileKey = crowd.key;
  }
  const now = performance.now() / 1000, u = (now - crowd.at) / crowd.dur, cheering = u >= 0 && u < 1, env = cheering ? Math.min(1, u * 6, (1 - u) * 3) : 0;
  const cx0 = view.cx + sceneShift(), dz = cam.z - CAM_HOME.z, shift = (dc) => [view.panX - (cam.x - CAM_HOME.x) * view.f / dc, view.panY + (cam.y - CAM_HOME.y) * view.f / dc];
  const lifts = Array.from({ length: CROWD_TN }, (_, i) => env * (0.5 + 0.5 * Math.sin(now * (7 + crowd.power) + i * 1.7 + (i % 3))));
  for (let j = 0; j < CROWD_TM; j++) {
    for (let i = 0; i < CROWD_TN; i++) {
      const dh = crowd.tiles[i * CROWD_TM + j], dc = dh - dz;
      if (!dh || dc < 3) continue;
      const lift = lifts[i], img = lift > 0.2 ? crowd.stand : crowd.sit, k = dh / dc, [tx, ty] = shift(dc);
      const x = crowd.x0 + i * sw / res, y = crowd.y0 + j * sh / res - lift * (1 + crowd.power) * 1.6, w = k * sw / res, h = k * sh / res, ox = 0.5 + 0.03 * w, oy = 0.5 + 0.12 * h;
      ctx.drawImage(img, i * sw, j * sh, sw, sh, cx0 + k * (x - cx0) + tx - ox, view.cy + k * (y - view.cy) + ty - oy, w + 2 * ox, h + 2 * oy);
    }
  }
  if (cheering && crowd.power >= 2) {   // 카메라 플래시: 사람마다 자기 깊이로 옮긴다
    ctx.fillStyle = '#fffbe6';
    for (let n = 0; n < 6 * crowd.power; n++) {
      const q = crowd.people[Math.floor(Math.random() * crowd.people.length)], dh = view.f / q.s, dc = dh - dz;
      if (dc < 3) continue;
      const k = dh / dc, [tx, ty] = shift(dc);
      ctx.globalAlpha = env * (0.4 + 0.6 * Math.random()); ctx.fillRect(cx0 + k * (q.x - cx0) + tx - 1, view.cy + k * (q.y - 0.8 * q.s - view.cy) + ty - 1, 2, 2);
    }
    ctx.globalAlpha = 1;
  }
}

// ===== 가운데 큰 전광판(2026-11-03 사용자 '투수 뒤 검은 공간을 전광판으로') =====
// 투수 뒤 배터스 아이(관중을 비운 어두운 곳)를 전광판으로 쓴다. 담장 18m 뒤에 선 폭 19m·높이 7~22m 화면이라 배터스 아이 안에 들어가고,
// 그 아래 띠(공을 놓는 자리 뒤)는 공이 보이게 어둡게 남긴다(공은 놓은 뒤 화면 아래로만 가서 전광판을 지나지 않는다).
// 투구 중에는 움직이지 않는 투수판이다(2026-11-03 사용자 '실제 전광판의 요약본, 투수가 어떤 투수인지'. 전에는 '상대 / VS / 우리 팀'이라 위쪽 점수판과 겹쳤다).
// 상대 팀 색 머리줄에 팀·선발(끝내기 상황은 마무리)·좌완/우완, 첫 공은 등번호와 이번 판의 직구 최고 구속·주무기, 그 뒤는 큰 등번호·주무기·직전 공.
// 연습은 직전 공 구속만, 시작 화면·타이밍 보정은 WALKOFF. 이미 던진 공으로만 정해서 바뀌는 때는 다음 공의 와인드업이 시작될 때뿐이다.
// 안타·홈런이 나오면 우리 팀 색 바탕에 HIT·HOMERUN이 한 글자씩 튀어나오고(boardMoment), 그동안 결과 카드는 숨겼다가 끝나면 나온다
// (결과 카드가 같은 자리에 겹친다). 홈런·큰 뜬공 안타는 따라가는 카메라가 타석 시점으로 돌아온 뒤에. 그 밖의 결과 화면에서는 꺼 둔다
const SCOREBOARD = { w: 19, y0: 7, y1: 22, back: 18, moment: 1.2, hrMoment: 1.6 }, scoreboardCache = { key: '', canvas: null };
function scoreboardRect() {
  const z = fenceDist(0) + SCOREBOARD.back, a = project(-SCOREBOARD.w / 2, SCOREBOARD.y1, z), b = project(SCOREBOARD.w / 2, SCOREBOARD.y0, z);
  return a && b ? { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y, s: a.s, z } : null;
}
// 전광판이 HIT·HOMERUN을 띄우는 때(결과 화면 시간 resultT 기준): { word, t0, t1 }. 안타가 아니면 null
// 결과를 알리는 때(revealAt)에 띄운다. 카메라가 공 뒤로 날아가는 타구는 revealAt이 타석 시점으로 돌아올 때라서(revealOf) 폰에서도 전광판이
// 화면 안에 있고(2026-11-03 사용자 '전광판을 화면에 붙잡기'. 전에는 큰 뜬공 2루타가 카메라가 40m 앞에 있는 동안 HIT을 띄워 30%쯤만 보였다),
// 공이 날아가는 동안 눌러 건너뛰면(skipToBeat) 그 순간이 revealAt이다
function boardMoment() {
  const r = game.outcome;
  if (game.state !== 'result' || !r?.hit || game.replay != null) return null;
  const t0 = game.revealAt;
  return { word: r.kind === 'hr' ? 'HOMERUN' : 'HIT', t0, t1: t0 + (r.kind === 'hr' ? SCOREBOARD.hrMoment : SCOREBOARD.moment) };
}
// 결과 카드를 그려도 되는지(전광판이 HIT·HOMERUN을 띄우는 동안과 그 전에는 숨긴다)
const cardDetails = () => { const bm = boardMoment(); return !bm || game.resultT >= bm.t1; };
// 투수판에 쓰는 값. 등번호는 시드로 정하고 공 순서·투수 손·상대 팀과 다른 난수를 쓴다(pitcherHand·pickOpponent와 같은 방식). 선수 이름은 쓰지 않는다
const pitcherNo = (seed) => 1 + Math.floor(mulberry32((seed ^ 0x2c1b3c6d) >>> 0)() * 99);
// 그 판 공 순서 앞 16구(10구 도전의 평균 공 수)에서 직구 최고 구속과 가장 많이 나오는 변화구(같으면 먼저 나온 것). 10구 도전은 시작할 때
// 공 40개를 다 만들어 두므로 지어낸 말이 아니라 이번 판에 실제로 맞는 말이다. 끝내기 상황·연습은 공을 그때그때 만들어서 없다
const PROFILE_PITCHES = 16;
function pitcherProfile(seq) {
  const head = seq.slice(0, PROFILE_PITCHES), fast = head.filter((p) => p.type === 'fastball'), count = {};
  for (const p of head) if (p.type !== 'fastball') count[p.type] = (count[p.type] ?? 0) + 1;
  let main = null;
  for (const p of head) if (p.type !== 'fastball' && (main == null || count[p.type] > count[main])) main = p.type;
  return { top: fast.length ? Math.max(...fast.map((p) => p.kmh)) : null, main: main && PITCH_NAMES[main] };
}
// 투수판에 보이는 값. 투구수는 이미 던진 공 수(와인드업 중인 공은 빼고, 끝 화면은 마지막 공까지)다.
// 팀을 안 고른 사람도 투수는 상대 팀 옷을 입어서(pitcherColors) 상대 팀 이름을 그대로 쓴다
function pitcherCard() {
  const thrown = game.state === 'over' ? game.i + 1 : game.i, last = thrown > 0 ? game.seq[thrown - 1] : null, t = teamById(game.opponent);
  return {
    mode: game.mode, hand: (game.seq[game.i]?.lefty ?? game.throws === 'L') ? '좌완' : '우완', no: pitcherNo(game.seed), thrown,
    team: t && { short: t.short, main: t.main, accent: t.accent },
    last: last && { name: PITCH_NAMES[last.type], kmh: last.kmh },
    profile: game.mode === 'challenge' ? pitcherProfile(game.seq) : null,
    style: game.mode === 'challenge' ? STYLE_NAMES[game.style] : null,   // 이번 주 투수 유형(10구만)
  };
}
// 머리줄의 투수: 10구는 이번 주 투수 유형('LG 강속구형'), 끝내기 상황은 마무리, 그 밖은 선발
const pitcherRole = (c) => `${c.team ? c.team.short : '상대'} ${c.style ?? (c.mode === 'scenario' ? '마무리' : '선발')}`;
// 전광판 그림(g)에 글자를 쓴다. 폭(maxW)을 넘으면 글자를 줄인다
function boardText(g, str, x, y, maxW, size, color = '#fff', weight = 800, align = 'center') {
  g.font = font(size, weight);
  const fit = Math.min(1, maxW / g.measureText(str).width);
  g.font = font(size * fit, weight); g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(str, x, y);
}
// 머리줄: 상대 팀 색 띠와 아래 보조색 줄(상대 팀이 없거나 연습이면 남색). 높이를 돌려준다
function boardHeader(g, W, H, c, str) {
  const hh = H * 0.24, t = c.mode !== 'practice' && c.team;
  g.fillStyle = t ? t.main : '#24314a'; g.fillRect(0, 0, W, hh);
  g.fillStyle = t ? t.accent : '#f2c94c'; g.fillRect(0, hh * 0.86, W, hh * 0.14);
  boardText(g, str, W / 2, hh * 0.45, W * 0.9, hh * 0.56, '#fff', 900);
  return hh;
}
// 투수판(폭 W·높이 H의 전광판 그림 g). 폰(390폭)에서 판은 111×88px라 줄은 3~4개, 글자는 10px 이상이다
function drawPitcherBoard(g, W, H, c) {
  if (c.mode === 'practice') { drawPracticeBoard(g, W, H, c); return; }
  if (c.thrown === 0) {   // 첫 공: 어떤 투수인지. 폰은 첫 공에 마운드 위 '우완 투수' 알림(drawPitcherTag)이 판 아래 4분의 1을 가려서 위쪽에 담는다
    boardHeader(g, W, H, c, c.style ? `${pitcherRole(c)} · ${c.hand}` : `${pitcherRole(c)} ${c.no} · ${c.hand}`);   // 유형 이름이 길어 10구는 등번호를 둘째 공부터 크게만 보인다(폰 판 폭 111px)
    const size = Math.max(10, H * 0.15);
    if (c.profile) {
      boardText(g, `직구 최고 ${c.profile.top}`, W / 2, H * 0.41, W * 0.92, size, LED_AMBER);
      boardText(g, `주무기 ${c.profile.main}`, W / 2, H * 0.6, W * 0.92, size, LED_AMBER);
    } else boardText(g, '9회말 등판', W / 2, H * 0.5, W * 0.92, size * 1.1, LED_AMBER);
    return;
  }
  // 그 뒤: 큰 등번호(앞에 작은 No.), 주무기(끝내기 상황은 투구수), 직전 공
  const hh = boardHeader(g, W, H, c, `${pitcherRole(c)} · ${c.hand}`), line = Math.max(10, H * 0.135);
  const big = H * 0.28, ny = hh + (H * 0.58 - hh) / 2 + H * 0.03, ps = Math.max(10, big * 0.38), no = String(c.no);
  g.font = font(big, 900); const nw = g.measureText(no).width;
  g.font = font(ps, 800); const pw = g.measureText('No.').width, x0 = W / 2 - (nw + pw + 3) / 2;
  boardText(g, 'No.', x0, ny + big * 0.12, pw + 1, ps, 'rgba(255,255,255,0.6)', 800, 'left');
  g.save(); g.shadowColor = 'rgba(255,255,255,0.5)'; g.shadowBlur = big * 0.25; boardText(g, no, x0 + pw + 3, ny, W, big, '#fff', 900, 'left'); g.restore();
  if (c.profile) boardText(g, `주무기 ${c.profile.main}`, W / 2, H * 0.7, W * 0.94, line, LED_AMBER);
  else boardText(g, `투구수 ${c.thrown}`, W / 2, H * 0.7, W * 0.94, line);
  boardText(g, `직전 ${c.last.name} ${c.last.kmh}`, W / 2, H * 0.86, W * 0.94, line);
}
// 연습: 직전 공 구속(7세그먼트)과 구종
function drawPracticeBoard(g, W, H, c) {
  const hh = boardHeader(g, W, H, c, `연습 · ${c.hand}`), line = Math.max(10, H * 0.135);
  if (!c.last) { boardText(g, '구속이 여기 떠요', W / 2, H * 0.48, W * 0.9, line, 'rgba(255,255,255,0.75)'); return; }
  const y = hh + (H * 0.76 - hh) / 2;
  seg7(g, String(c.last.kmh), W * 0.7, y, H * 0.32, LED_AMBER, 'right');
  boardText(g, 'km/h', W * 0.73, y + H * 0.07, W * 0.26, Math.max(10, line * 0.8), 'rgba(255,255,255,0.6)', 700, 'left');
  boardText(g, `직전 ${c.last.name}`, W / 2, H * 0.87, W * 0.9, line);
}
// 타구 정보(2026-11-03 유저 피드백 '타구 날아갈 때 전광판이 비어 있다', 사용자 결정 '타구 정보'): 맞는 순간 실제 구장 전광판처럼
// 타구 속도·발사각을 띄우고, 공이 날아가는(구르는) 동안 비거리가 올라간다. 결과가 정해지기 전에는 이것만 보여 줘서 세이프·아웃이 미리 드러나지 않는다
// (1루 간발). 안타·홈런은 결과가 정해지면 HIT·HOMERUN으로 넘어갔다가 돌아오고, 아웃·파울도 마지막 타구 정보를 남긴다. 결과 카드가 나오면
// (전광판 자리에 겹쳐 그린다) 글자가 읽히게 어둡게 남긴다(dim). 헛스윙·지켜본 공은 타구가 없어 투수판 그대로다
function ballInfo(r = game.outcome) {
  const T = flightDuration(r), final = Math.round(carryOf(r));
  const dist = game.flightT >= T ? final : Math.min(final, Math.round(flightPos(r, game.flightT).s));
  return { ev: r.ev, la: r.la, dist, dim: game.resultT >= game.revealAt && cardDetails() };
}
// 가운데 전광판이 지금 보여 주는 것: 'moment'(HIT·HOMERUN), 'ball'(타구 정보), 'pitcher'(투수판, 시작 화면·보정은 WALK OFF), null(꺼짐)
function scoreboardShows() {
  const bm = boardMoment();
  if (bm && game.resultT >= bm.t0 && game.resultT < bm.t1) return 'moment';
  if (game.state === 'result' && hasBattedBall() && game.replay == null) return 'ball';
  return ['windup', 'pitch', 'result', 'title', 'over', 'calib'].includes(game.state) ? 'pitcher' : null;
}
// 공이 날아가는 동안 전광판이 화면 밖(반 넘게)이면 같은 타구 정보를 위 점수판 아래 빈자리(결과 제목 자리)에 LED 한 줄로 띄운다.
// 폰은 시야가 좁아 카메라가 당긴·민 타구를 따라가면 가운데 전광판이 화면 밖으로 나간다. 결과 제목이 뜨면 그 자리를 내준다
function drawBallInfoLine() {
  if (scoreboardShows() !== 'ball' || game.resultT >= beatAt()) return;
  const R = scoreboardRect();
  if (R && (Math.min(view.w, R.x + R.w) - Math.max(0, R.x)) / R.w >= 0.5) return;
  const b = ballInfo(), T = resultTitleBox(), size = Math.min(16, T.size * 0.6), str = `타구 ${b.ev}km/h · ${b.la}° · ${b.dist}m`;
  ctx.font = font(size, 800);
  const w = ctx.measureText(str).width + size * 1.4, h = size * 1.7;
  roundRect(view.w / 2 - w / 2, T.y - h / 2, w, h, h / 2); ctx.fillStyle = 'rgba(5,7,13,0.78)'; ctx.fill();
  text(str, view.w / 2, T.y + 0.5, { size, weight: 800, color: LED_AMBER });
}
// 전광판 그림(R 크기)을 비우고 그릴 준비를 한다(drawScoreboard, 미리 데우기 warmBallBoard)
function boardCanvas(c, R) {
  const dpr = Math.min(view.dpr || 1, 2), g = c.getContext('2d');
  c.width = Math.ceil(R.w * dpr); c.height = Math.ceil(R.h * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.textBaseline = 'middle'; g.textAlign = 'center';
  return g;
}
function drawBallBoard(g, W, H, b) {
  const hh = H * 0.24, line = Math.max(10, H * 0.135), y = hh + (H * 0.6 - hh) / 2;
  g.fillStyle = '#24314a'; g.fillRect(0, 0, W, hh);
  g.fillStyle = '#f2c94c'; g.fillRect(0, hh * 0.86, W, hh * 0.14);
  boardText(g, '타구 정보', W / 2, hh * 0.45, W * 0.9, hh * 0.56, '#fff', 900);
  seg7(g, String(b.ev), W * 0.66, y, H * 0.26, LED_AMBER, 'right');
  boardText(g, 'km/h', W * 0.69, y + H * 0.06, W * 0.29, Math.max(10, line * 0.8), 'rgba(255,255,255,0.6)', 700, 'left');
  boardText(g, `발사각 ${b.la}°`, W / 2, H * 0.73, W * 0.92, line);
  boardText(g, `비거리 ${b.dist}m`, W / 2, H * 0.88, W * 0.92, line, LED_AMBER);
}
function drawScoreboard() {
  const R = scoreboardRect();
  if (!R || R.w < 20) return;
  const pad = Math.max(1.5, R.w * 0.025);
  ctx.fillStyle = '#05070d'; ctx.fillRect(R.x - pad, R.y - pad, R.w + pad * 2, R.h + pad * 2);   // 틀
  ctx.fillStyle = '#0a101c'; ctx.fillRect(R.x, R.y, R.w, R.h);                                    // 화면
  ctx.strokeStyle = 'rgba(242,201,76,0.4)'; ctx.lineWidth = Math.max(1, pad * 0.4); ctx.strokeRect(R.x - pad * 0.5, R.y - pad * 0.5, R.w + pad, R.h + pad);
  const us = teamById(myTeam()), bm = boardMoment(), shows = scoreboardShows();
  if (shows === 'moment') {   // HIT·HOMERUN: 우리 팀 색 바탕에 한 글자씩
    const u = game.resultT - bm.t0, main = us?.main ?? '#c2410c', alt = us?.accent && us.accent !== '#ffffff' ? us.accent : '#f2c94c', hr = bm.word === 'HOMERUN';
    ctx.save(); ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = tint(main, hr ? 0.75 + 0.25 * Math.max(0, Math.sin(u * 10)) : 0.8); ctx.fillRect(R.x, R.y, R.w, R.h);
    const lines = hr ? ['HOME', 'RUN'] : ['HIT'], size = Math.min(R.h / (lines.length + 0.4), R.w / (Math.max(...lines.map((l) => l.length)) * 0.72));
    ctx.font = font(size, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let n = 0;
    lines.forEach((line, li) => {
      const step = size * 0.72, x0 = R.x + R.w / 2 - step * (line.length - 1) / 2, cy = R.y + R.h * (li + 0.5 + (lines.length === 1 ? 0 : 0.0)) / lines.length;
      [...line].forEach((ch, i) => {
        const k = clamp((u - n * 0.05) / 0.16, 0, 1), blink = Math.floor((u - n * 0.05) * 4) % 2 === 0; n++;   // 한 글자씩 튀어나와 깜빡인다
        if (k <= 0) return;
        const pop = 1 + 0.35 * Math.sin(k * Math.PI) * (1 - k);
        ctx.save(); ctx.translate(x0 + i * step, cy + Math.sin(u * 6 + n) * R.h * 0.02); ctx.scale(pop, pop);
        if (quality.q.glow) { ctx.shadowColor = alt; ctx.shadowBlur = size * 0.4; }
        ctx.fillStyle = hr && !blink ? alt : '#ffffff'; ctx.fillText(ch, 0, 0); ctx.restore();
      });
    });
    ctx.restore();
  } else if (shows) {   // 투수판(투구 중에는 움직이지 않는다)·타구 정보. 바뀔 때만 작은 캔버스에 그려 두고 붙인다(빛 번짐 그림자가 무거워서)
    const brand = shows === 'pitcher' && (game.state === 'title' || game.state === 'calib' || !game.seq.length), ball = shows === 'ball' ? ballInfo() : null, card = brand || ball ? null : pitcherCard();
    const key = [Math.round(R.w), Math.round(R.h), brand ? 'brand' : ball ? `ball|${ball.ev}|${ball.la}|${ball.dist}` : JSON.stringify(card)].join('|');
    if (scoreboardCache.key !== key) {
      const g = boardCanvas(scoreboardCache.canvas ??= document.createElement('canvas'), R);
      if (brand) {
        const size = Math.min(R.h * 0.22, R.w / 5.2);
        g.font = font(size, 900); g.shadowColor = '#f2c94c'; g.shadowBlur = size * 0.5; g.fillStyle = '#f2c94c';
        g.fillText('WALK', R.w / 2, R.h * 0.36); g.fillText('OFF', R.w / 2, R.h * 0.64);
      } else if (ball) drawBallBoard(g, R.w, R.h, ball);
      else drawPitcherBoard(g, R.w, R.h, card);
      scoreboardCache.key = key;
    }
    ctx.drawImage(scoreboardCache.canvas, R.x, R.y, R.w, R.h);
    if (ball?.dim) { ctx.fillStyle = 'rgba(5,7,13,0.68)'; ctx.fillRect(R.x, R.y, R.w, R.h); }   // 결과 카드 글자가 읽히게
  }
  ctx.fillStyle = 'rgba(0,0,0,0.2)';   // LED 가로줄 무늬
  for (let yy = R.y + 1; yy < R.y + R.h; yy += Math.max(2, R.h / 22)) ctx.fillRect(R.x, yy, R.w, Math.max(0.6, R.h / 70));
}

// ===== 사람 그리기 공통 =====
// 굵기가 wa에서 wb로 변하는 마디(화면 좌표). 같은 색끼리는 관절이 이음매 없이 붙는다
function segment(a, b, wa, wb, color) {
  if (!a || !b) return;
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(a.x + nx * wa / 2, a.y + ny * wa / 2); ctx.lineTo(b.x + nx * wb / 2, b.y + ny * wb / 2);
  ctx.lineTo(b.x - nx * wb / 2, b.y - ny * wb / 2); ctx.lineTo(a.x - nx * wa / 2, a.y - ny * wa / 2);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(a.x, a.y, wa / 2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(b.x, b.y, wb / 2, 0, Math.PI * 2); ctx.fill();
}

// 점들을 부드럽게 이은 닫힌 경로. 점이 모자라면 false
function smoothPath(pts) {
  pts = pts.filter(Boolean);
  if (pts.length < 3) return false;
  const n = pts.length, mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  const m0 = mid(pts[n - 1], pts[0]);
  ctx.beginPath(); ctx.moveTo(m0.x, m0.y);
  for (let i = 0; i < n; i++) { const m = mid(pts[i], pts[(i + 1) % n]); ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y); }
  ctx.closePath();
  return true;
}

// 점들을 부드럽게 이은 닫힌 도형

function ellipseAt(p, rx, ry, color) {
  if (!p) return;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(p.x, p.y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2); ctx.fill();
}

// 화면 점들을 감싸는 볼록 다각형. 돌아가는 몸통의 윤곽을 만든다
function hull(pts) {
  const p = pts.filter(Boolean).sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// ===== 투수 그리기(투구 동작과 뼈대는 sim/pose.js) =====
const PITCHER_COLOR = { jersey: '#f4f5f9', shade: '#c9cfdb', pants: '#e7e9ef', navy: '#1d2f5c', brim: '#15244a', skin: '#dcae88', glove: '#8a5a2b', pocket: '#6b4320', shoe: '#14161b' };

// 투수: 타자와 같은 3D 인형(drawBatterFigure)으로 그린다. 깊이대로 팔다리를 그려서 공 쥔 팔이 몸 뒤로 돌 때 몸에 가려진다.
// 흰 유니폼에 상대 팀 색 모자·언더셔츠·스타킹, 글러브 손에는 큰 글러브, 공 쥔 손은 맨손이고 공을 쥐고 있으면 공도 그린다
function drawPitcher(t, holdingBall, lefty, idle = null) {
  const k = pitcherSkeleton(t, lefty, idle), C = pitcherColors();
  const base = project(k.pelvis[0], 0.25, k.pelvis[2] + 0.1);
  if (base) ellipseAt(base, 0.6 * base.s, 0.13 * base.s, 'rgba(0,0,0,0.3)');
  const pal = { jersey: C.jersey, shade: C.shade, pants: C.pants, pantsShade: C.shade, accent: C.navy, helmet: C.navy, brim: C.brim, belt: C.navy,
    skin: C.skin, shoe: C.shoe, glove: C.glove, pocket: C.pocket, sleeve: C.navy };
  if (holdingBall) k.ball = k.ballHand;
  k.face = facesNow()[PITCHER_F.pos]; k.mood = pitcherMood();
  drawBatterFigure(k, (name) => pal[name], 0);
}
// 판의 얼굴(sim/faces.js facesFor). 시드나 투수 유형이 바뀔 때만 다시 고른다(시작 화면은 시드 0). 투수 얼굴은 판의 유형이고, 판 밖(시작 화면·메뉴 등)에서는
// 시작 화면이 알리는 투수다: 도전장이면 보낸 사람의 유형, 아니면 이번 주 투수('이번 주 투수' 줄). 링크 미리보기 그림은 주마다 바뀌지 않게 정통파
let faceCache = null;
const faceStyle = () => (['windup', 'pitch', 'result', 'over'].includes(game.state) ? game.style : game.duel ? game.duel.style ?? 'classic' : OG_SHOT ? 'classic' : styleOn(today()));
const facesNow = () => {
  const style = faceStyle();
  return (faceCache?.seed === game.seed && faceCache.style === style ? faceCache : (faceCache = { seed: game.seed, style, faces: facesFor(game.seed, style) })).faces;
};
// 투구 그림의 투수 표정: 친 공이면 수비 장면과 같고(faceMood), 삼진을 잡으면 웃는다(끝내기 상황은 k-looking·k-swinging, 10구·연습은
// 헛스윙과 루킹 스트라이크). 다시 보기 중에는 기본
function pitcherMood() {
  const r = game.state === 'result' && game.replay == null ? game.outcome : null;
  if (!r) return null;
  if (hasBattedBall()) return faceMood(r, fieldPlay(r), PITCHER_F.pos, game.flightT);
  return (game.mode === 'scenario' ? /^k-/.test(game.scnPlay ?? '') : r.kind === 'whiff' || r.kind === 'strike') ? 'grin' : null;
}

// 판의 첫 공이나 투수 손이 바뀐 공의 와인드업 동안 투수 머리 위에 던지는 손을 적는다
function drawPitcherTag(p) {
  const q = project(0, 2.55, MOUND);
  if (!q) return;
  const hard = hardMatchup(p);
  pill(`${p.lefty ? '좌완' : '우완'} 투수${hard ? ' · 좌타자에게는 공이 늦게 보여요' : ''}`, q.x, q.y,
    { size: view.mobile ? 11 : 13, bg: hard ? 'rgba(200,40,40,0.75)' : 'rgba(0,0,0,0.5)' });
}

// ===== 수비 그리기 =====
// 누가 언제 어디서 무엇을 하는지(수비 일정)와 그때 자세는 sim/fielding.js가 정한다
// 지금 공을 따라가는 수비. 공을 안 쳤거나(볼·헛스윙) 다시 보기 중이면 없음
const liveOutcome = () => (game.state === 'result' && hasBattedBall() && game.replay == null ? game.outcome : null);
const fieldersNow = () => fieldersAt(liveOutcome(), game.flightT);

// 수비수 그리기(투수가 수비에 끼면 투수도, 1.5m 넘게 간 주자도 같은 목록에서 먼 것부터). 수비수는 테두리 없이 한 번만 그린다(폰 성능)
function defenseColors() {
  const C = pitcherColors();
  return { jersey: C.jersey, shade: C.shade, pants: C.pants, pantsShade: C.shade, accent: C.navy, helmet: C.navy, brim: C.brim, belt: C.navy,
    skin: C.skin, shoe: C.shoe, glove: C.glove, pocket: C.pocket, sleeve: C.navy };
}
function drawDefense(time, runners, idlePitcher) {
  const r = liveOutcome(), play = r ? fieldPlay(r) : null, t = game.flightT, pal = defenseColors(), list = [];
  for (const f of DEFENSE) {
    if (f === PITCHER_F && !pitcherFielding(play, t)) { list.push({ z: MOUND, draw: idlePitcher }); continue; }
    const spot = play ? actorState(play, f, t).spot : homeOf(f);
    list.push({ z: spot[1], draw: () => {
      const k = actorSkeleton(play, f, t), base = project(spot[0], 0, spot[1]);
      if (base) ellipseAt(base, 0.32 * base.s, 0.07 * base.s, 'rgba(0,0,0,0.25)');
      k.face = facesNow()[f.pos]; k.mood = faceMood(r, play, f.pos, t);
      drawBatterFigure(k, (name) => pal[name], 0);
    } });
  }
  if (play?.acts[CATCHER_F.pos] && t > Math.max(0.8, (play.ev.arrive ?? 0) - 1.0)) {   // 끝내기 홈 승부의 포수: 공이 닿기 1초 전부터(카메라 바로 앞이라 일찍 나오면 화면을 가린다)
    const spot = actorState(play, CATCHER_F, t).spot;
    list.push({ z: spot[1], draw: () => {
      const k = actorSkeleton(play, CATCHER_F, t), base = project(spot[0], 0, spot[1]);
      if (base) ellipseAt(base, 0.32 * base.s, 0.07 * base.s, 'rgba(0,0,0,0.25)');
      k.face = facesNow()[CATCHER_F.pos]; k.mood = faceMood(r, play, CATCHER_F.pos, t);
      drawBatterFigure(k, (name) => pal[name], 0);
    } });
  }
  for (const run of runners) list.push({ z: run.z, draw: () => drawRunner(run) });
  list.sort((a, b) => b.z - a.z).forEach((q) => q.draw());
}

// ===== 스트라이크 존과 공 =====
// 판정한 자리(2026-10-30 사용자 제보 '커브·포크가 존에 걸치는데 볼'). 판정은 공이 홈플레이트 앞면을 지나는 순간인데, 떨어지는 공은
// 마지막 한 장면(약 0.02초)에 4~5cm씩 떨어져서 바로 앞 장면에서는 존 안에 보이다가 빠진다(존 밖 포크의 78%, 커브·체인지업의 65%쯤이
// 판정 직전 두 장면에서 존과 겹쳐 보였다). 공이 그 면을 지난 뒤로 그 자리에 공 크기 동그라미를 남기고, 존 밖이면 노랗게 칠하고 몇 cm 빠졌는지 적는다
function drawPitchMark(p) {
  if (camMoved()) return;   // 홈플레이트 위라 따라가는 카메라 뒤로 넘어간다
  const c = project(p.tx, p.ty, 0);
  if (!c) return;
  const r = BALL_R * c.s, out = zoneMiss(p) > 0;
  ctx.save();
  ctx.lineWidth = Math.max(2, r * 0.2);
  ctx.strokeStyle = out ? '#facc15' : 'rgba(255,255,255,0.9)';
  ctx.fillStyle = out ? 'rgba(250,204,21,0.2)' : 'rgba(255,255,255,0.15)';
  ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
  if (out) { const o = zoneOff(p); text(`${o.dir} ${o.cm}cm`, c.x + r + 6, c.y, { size: view.mobile ? 12 : 14, weight: 800, color: '#facc15', align: 'left', shadow: true }); }
}

function drawZone(alpha) {
  // 따라가는 카메라가 움직이기 시작하면 CHASE.zoneFade m에 걸쳐 흐려진다(홈플레이트 위라 카메라 뒤로 넘어간다). 전에는 0.3m에서 한 장면에 꺼졌다
  const fade = 1 - clamp(camOffset() / CHASE.zoneFade, 0, 1);
  if (fade <= 0) return;
  alpha *= fade;
  const tl = project(ZONE.left, ZONE.top, 0), br = project(ZONE.right, ZONE.bottom, 0);
  if (!tl || !br) return;
  const w = br.x - tl.x, h = br.y - tl.y;
  ctx.strokeStyle = `rgba(255,255,255,${0.55 * alpha})`; ctx.lineWidth = 2;
  ctx.strokeRect(tl.x, tl.y, w, h);
  ctx.strokeStyle = `rgba(255,255,255,${0.16 * alpha})`; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 3; i++) {
    ctx.moveTo(tl.x + w * i / 3, tl.y); ctx.lineTo(tl.x + w * i / 3, br.y);
    ctx.moveTo(tl.x, tl.y + h * i / 3); ctx.lineTo(br.x, tl.y + h * i / 3);
  }
  ctx.stroke();
}

// 공 회전(2026-10-30 유저 목소리 '커브가 무회전으로 온다'). 전에는 빨간 호 두 개를 화면 안에서 돌려서(바람개비) 커브의 앞회전으로
// 보이지 않았고, 폰에서는 공이 작아(반지름 3.5px 아래) 날아오는 처음 40%쯤 실밥이 안 보였다. 이제 실밥을 공 위의 3D 곡선으로 두고
// 구종마다 실제 회전축대로 돌린다. 축은 화면 기준(x 오른쪽, y 위, z 카메라 쪽, 우투수 기준)이고 w는 오른손 법칙 방향의 라디안/초다.
// 실제 회전(초당 200라디안 이상)은 60fps 화면에서 오히려 멈춰 보여서 한 장면에 0.25~0.4라디안쯤 돌게 줄였다
const SPIN = {
  fastball: { axis: [-0.94, -0.34, 0], w: 22 },   // 백스핀: 앞면이 위로, 조금 팔 쪽(화면 왼쪽)으로
  slider:   { axis: [0.3, -0.2, 0.93], w: 20 },   // 자이로: 축이 타자 쪽이라 가운데를 두고 돈다
  curve:    { axis: [0.97, 0.24, 0], w: 24 },     // 앞회전: 앞면이 아래로 굴러 떨어진다
  change:   { axis: [-0.8, -0.6, 0], w: 14 },     // 느린 백스핀, 팔 쪽으로 더 기울었다
  fork:     { axis: [1, 0.2, 0], w: 2.5 },        // 거의 안 돈다
};
// 야구공 실밥: 단위 구 위의 닫힌 곡선 (a cos t + b cos 3t, a sin t − b sin 3t, 2√(ab) sin 2t), a + b = 1이면 구 위에 놓인다
const SEAM = Array.from({ length: 64 }, (_, i) => {
  const t = i / 64 * Math.PI * 2, a = 0.7, b = 0.3;
  return [a * Math.cos(t) + b * Math.cos(3 * t), a * Math.sin(t) - b * Math.sin(3 * t), 2 * Math.sqrt(a * b) * Math.sin(2 * t)];
});
// v를 단위 축 k 둘레로 th만큼 돌린다(로드리게스 공식)
function rotateAbout(v, k, th) {
  const c = Math.cos(th), sn = Math.sin(th), d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const cr = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [0, 1, 2].map((i) => v[i] * c + cr[i] * sn + k[i] * d * (1 - c));
}
// 회전 상태 spin = { type, n, t, lefty }의 실밥 점들(화면 기준 단위 구). 공마다 처음 방향을 공 번호로 다르게 두고,
// 좌완은 거울로 뒤집는다(축의 x 성분과 회전 방향이 반대라 커브는 좌완도 앞회전이다). spin이 없으면(맞은 공·송구) 고정 방향
// 친 공의 회전(2026-11-02 사용자 '따라가는 공이 너무 정지해 있다'). 전에는 맞은 공을 실밥 고정으로 그렸다. 뜬공·홈런·직선타는 백스핀(윗면이 홈 쪽으로),
// 땅볼은 앞회전이고, 축은 날아가는 방향에 수평으로 직각이다(화면 기준 축, 투구처럼 60fps에서 읽히게 줄인 빠르기)
function battedSpin(r, t) {
  const a = clamp(r.spray ?? 0, -FAIR_SPRAY, FAIR_SPRAY) * DEG;
  return { axis: [Math.cos(a), 0, Math.sin(a)], w: r.type === 'ground' ? -18 : r.type === 'line' ? 16 : 22, t, n: game.i };
}
function seamPoints(spin, ahead = 0) {
  const def = spin ? (spin.axis ? spin : SPIN[spin.type] ?? SPIN.fastball) : null;
  const phase = spin ? ((spin.n ?? 0) * 2.399) % (Math.PI * 2) : 0.6;
  const pre = SEAM.map((v) => rotateAbout(v, [0.6, 0.8, 0], phase));   // 처음 방향
  if (!def) return pre;
  const len = Math.hypot(...def.axis), k = def.axis.map((x) => x / len), m = spin.lefty ? -1 : 1;
  const axis = [k[0] * m, k[1], k[2]], th = (def.w * spin.t + ahead) * m;
  return pre.map((v) => rotateAbout(v, axis, th));
}
// 실밥 그리기: 카메라 쪽(z > 0) 조각만, 가장자리로 갈수록 옅게
function drawSeam(c, r, pts, lw, alpha) {
  ctx.lineWidth = lw; ctx.lineCap = 'round';
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (a[2] <= 0 || b[2] <= 0) continue;
    ctx.strokeStyle = `rgba(210,59,59,${(alpha * (0.35 + 0.65 * (a[2] + b[2]) / 2)).toFixed(3)})`;
    ctx.beginPath(); ctx.moveTo(c.x + a[0] * r, c.y - a[1] * r); ctx.lineTo(c.x + b[0] * r, c.y - b[1] * r); ctx.stroke();
  }
}

function drawBall(pos, { alpha = 1, spin = null, scale = 1.5, shadow = true, glow = false } = {}) {
  const p = project(pos.x, pos.y, pos.z);
  if (!p) return;
  const chase = glow && camMoved();
  // 따라가는 카메라: 친 공을 실제 크기의 1.2배로, 멀어도 화면 높이의 0.6%보다는 크게 그리고 빛번짐도 줄인다(타석 시점처럼 2배로 그리면 공 뒤 8m에서
  // 지름이 20px을 넘어 너무 컸고, 실제 크기면 20m만 떨어져도 점이라 멀어 보였다)
  const r = chase ? Math.max(BALL_R * 1.2 * p.s, view.h * CHASE.ballMin) : Math.max(glow ? 2.5 : 1.6, BALL_R * scale * p.s), halo = chase ? 2.5 : 4;
  if (shadow && pos.y > 0.05) {
    const sp = project(pos.x, 0, pos.z);
    if (sp) {
      ctx.fillStyle = `rgba(0,0,0,${0.28 * alpha})`;
      ctx.beginPath(); ctx.ellipse(sp.x, sp.y, r * 1.1, r * 0.35, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  if (glow) {
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * halo);
    g.addColorStop(0, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r * halo, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#fbfaf5';
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  if (r > 2.2) {   // 둥글게 보이도록 위쪽은 밝고 가장자리는 조금 어둡게
    const g = ctx.createRadialGradient(p.x - r * 0.35, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dedad0'); ctx.fillStyle = g;
  }
  ctx.fill();
  if (r > 2.2) {   // 폰에서는 공이 작아서 전에는 3.5px부터라 처음 40%쯤 실밥이 안 보였다
    ctx.clip();
    const lw = Math.max(1, r * 0.13);
    if (spin) {   // 바로 앞 두 장면의 실밥을 옅게 겹쳐 빠르게 도는 느낌을 준다
      const step = (spin.w ?? SPIN[spin.type]?.w ?? 0) / 60;
      drawSeam(p, r, seamPoints(spin, -2 * step), lw, 0.18);
      drawSeam(p, r, seamPoints(spin, -step), lw, 0.32);
    }
    drawSeam(p, r, seamPoints(spin), lw, 1);
  }
  ctx.restore();
}

// 다시 보기: 점은 실제 궤적, 점선은 휘지 않았다면 갔을 길
function drawTrail(p, uEnd) {
  const def = PITCHES[p.type];
  const hs = p.lefty ? -1 : 1, a = project(RELEASE.x * hs, RELEASE.y, RELEASE.z), b = project(p.tx - def.brk.x * hs, p.ty - def.brk.y, 0);
  if (a && b && p.type !== 'fastball') {
    ctx.save(); ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore();
  }
  ctx.fillStyle = PITCH_COLORS[p.type];
  for (let u = 0.03; u <= uEnd + 1e-6; u += 0.035) {
    const q = ballPos(p, u), s = project(q.x, q.y, q.z);
    if (!s) continue;
    ctx.globalAlpha = 0.3 + 0.6 * u;
    ctx.beginPath(); ctx.arc(s.x, s.y, Math.max(1.4, BALL_R * 0.7 * s.s), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ===== 타자와 배트 =====
const BAT_LEN = 0.86, SWING_TIME = 0.28;
// 모바일(세로 화면)은 가로가 좁아 타자(홈플레이트에서 1m 옆)가 화면 밖으로 나갔다(2026-10-29, 390폭에서 거의 안 보임).
// 타자 그림만 홈플레이트 쪽으로 0.4m 당기고, 장면 전체를 타자 반대쪽으로 화면 폭의 5% 밀고, 조금 넓게 본다.
// 판정은 타이밍만 봐서 그림에만 영향이 있다. PC와 가로 화면은 그대로
const MOBILE_BATTER_SHIFT = 0.4, MOBILE_SCENE_SHIFT = 0.05, MOBILE_FOV_W = 2.15;
const batterShift = () => (view.mobile ? MOBILE_BATTER_SHIFT : 0);
const sceneShift = () => (view.mobile ? batSide() * view.w * MOBILE_SCENE_SHIFT : 0);
const batterPoint = (p) => project(batSide() * (p[0] + batterShift()), p[1], p[2]);   // 타자 뼈대의 한 점을 화면으로
function batterSpan() {   // 테스트용: 칠 준비 자세의 몸(머리·손·무릎·발)이 화면에서 차지하는 가로 범위
  const k = batterSkeleton(null), xs = [k.head, k.hand, k.knees.l, k.knees.r, k.feet.l, k.feet.r, k.chest].map((p) => batterPoint(p).x);
  return { min: Math.min(...xs), max: Math.max(...xs), w: view.w };
}

// 타자 자세는 키 값(몸·엉덩이 방향 sh·hip, 골반·가슴 자리, 앞어깨를 내린 길이 tilt, 두 발, 손, 배트 yaw·pitch, 팔꿈치 e, 고개 look·down)으로 정하고
// 뼈대로 조립한다(batterBuild). 자리는 타자 뼈대 좌표(x는 바깥쪽이 +, z는 투수 쪽이 +, 좌타는 그릴 때 거울)이고, 섞을 때는 키 값을 섞는다(mixBatKeys).
// tau: 스윙 뒤 지난 시간(초), null이면 준비 자세. 누른 순간을 맞는 순간으로 보여 준다
// yaw는 배트 끝 방향(도): -90 포수 쪽, 0 1루 쪽(플레이트 위), 90 투수 쪽. pitch는 손에서 배트 끝이 올라간 각(음수면 끝이 내려간다)
const batAt = (x, y, z) => [BATTER_X + x, y, BATTER_Z + z];

// 준비 자세(2026-11-02 사용자 요청 '타격을 더 부드럽고 자연스럽게', 2026-11-11 '딱딱하다'로 더함). pre: idle(화면 시계 초), load(0~1, 공을 놓으면 손을 당기고
// 앞발을 내디딘다), set(0~1, 투수가 다리를 들면 자리를 잡는다), n(공 번호, 판마다 조금씩 다른 박자를 정한다. 무작위 없이 hash01).
// 기다리는 동안 방망이를 까딱이고(1초에 0.6~0.8번, 세기가 조금씩 오르내린다) 숨을 쉬며 몸무게를 앞뒤로 옮긴다. 투수가 와인드업을 하면 까딱임과
// 흔들림이 잦아들고 배트 끝을 조금 세우며 몸무게를 뒷발에 싣는다. 폰에서도 보이게 실제보다 조금 크게 움직인다
function stanceKeys(pre) {
  const L = pre?.load ?? 0, S = pre?.set ?? 0, st = smooth(L), t = pre?.idle ?? 0, h = (j) => hash01((pre?.n ?? 0) * 7 + j);
  const calm = pre ? (1 - L) * (1 - S) : 0, amp = (1 - L) * (1 - 0.85 * S) * (0.75 + 0.25 * Math.sin(0.9 * t + 6.3 * h(1)));
  const om = 4.4 * (0.9 + 0.2 * h(2)), ph = 6.3 * h(3), w = pre ? amp * Math.sin(om * t + ph) : 0, w2 = pre ? amp * Math.sin(om * t + ph + 1.2) : 0;
  const breath = pre ? (1 - 0.7 * st) * Math.sin(1.9 * t + 6.3 * h(4)) : 0, sway = calm * Math.sin(2.2 * t + 6.3 * h(5)), sway2 = calm * Math.sin(2.2 * t + 6.3 * h(5) - 0.5);
  const back = S * (1 - st), sink = 0.03 * st;   // back: 다리를 드는 투수에 맞춰 몸무게를 뒷발로(공을 놓으면 앞으로 내디딘다)
  return {
    sh: -10 * st - 4 * back, hip: -6 * st - 3 * back,
    pel: batAt(-0.02, 0.86 - sink - 0.006 * Math.abs(sway), 0.03 * sway - 0.035 * back), chest: batAt(0.06, 1.38 - sink + 0.01 * breath, 0.022 * sway2 - 0.04 * back), tilt: 0,
    fl: batAt(0.03, 0.06 + 0.09 * Math.sin(Math.PI * st) + 0.025 * back, 0.4 + 0.12 * st), fr: batAt(-0.06, 0.06, -0.36),
    hand: [-0.84 + 0.006 * w, 1.48 + 0.04 * L + 0.01 * w2 + 0.006 * breath + 0.02 * back, 0.04 - 0.1 * L + 0.012 * w - 0.025 * back],
    yaw: -100 - 12 * L + 6 * w - 6 * back, pitch: 55 + 7 * L + 4 * w2 + 4 * back, e: 0, look: 0, down: 0,
  };
}

// 공 자리별 스윙(2026-11-11 패들렛 의견 '팔을 쭉 빼서 치는 모션, 가까이서 쳐도 몸쪽 스윙', 사용자 '모양+말로, 게이지 없이'). 전에는 공 자리와 상관없이
// 맞는 순간 배트가 늘 같은 자리(존 가운데 1m 높이)를 지났다. 이제 누른 순간 맞는 자리를 정해(swingAim) 배트 굵은 쪽이 그 자리를 지나게 손과 몸을 맞춘다.
// 바깥쪽은 팔을 뻗고 앞어깨를 숙여 끝 쪽에 맞히고, 몸쪽은 손을 몸 가까이 당기고 엉덩이를 먼저 열어 손잡이 쪽에 맞힌다. 높은 공은 배트가 평평하고,
// 낮은 공은 무릎을 굽히고 끝이 내려간다. 당겨 친 공(빠른 스윙)은 배트가 투수 쪽으로 더 돌아 앞에서, 밀어 친 공은 뒤에서 맞아 배트와 타구 방향이 맞는다.
// 10구·끝내기·연습은 공이 지나는 길에서 고른다. 조준 판(aim, 2026-11-11 사용자 'ㄱㄱ'으로 11-13 결정 전에 미리)은 화면의 배트 커서와 같은 자리를 지나게
// 겨눈 자리(aim.wx·aim.wy, 홈플레이트 앞면)를 맞는 깊이까지 카메라 쪽 선을 따라 옮기고(screenAt), 기울기는 커서와 같은 aim.t, 배트 방향은 덜 돈다.
// 판정은 그대로다. 그림의 친 공만 배트에서 공에 가장 가까운 자리(hit, 10구는 맞는 자리 그대로)에서 출발해 원래 길로 들어간다(launchAt).
// 닿지 않는 공(존에서 REACH_M 넘게)은 어느 판이든 공 자리로 모자라게 지나가고, 조준 판도 배트가 닿는 데(홈플레이트 앞면에서 존 ± REACH_M)까지만 간다
const SWEET = 0.64;   // 가운데 공이 배트에 맞는 자리(손잡이 끝에서 m, 배트는 0.86m)
// 화면 점 S(px)가 깊이 z에서 가리키는 마당 자리 [x, y]. 깊이가 같으면 project가 x·y에 거의 일차라 세 번 고치면 0.1px 안에 든다
function screenAt(S, z) {
  let x = 0, y = 1;
  for (let i = 0; i < 3; i++) {
    const a = project(x, y, z), b = project(x + 0.01, y, z), c = project(x, y + 0.01, z);
    if (!a || !b || !c) break;
    const j11 = (b.x - a.x) / 0.01, j21 = (b.y - a.y) / 0.01, j12 = (c.x - a.x) / 0.01, j22 = (c.y - a.y) / 0.01, det = j11 * j22 - j12 * j21, ex = S.x - a.x, ey = S.y - a.y;
    if (!det) break;
    x += (j22 * ex - j12 * ey) / det; y += (j11 * ey - j21 * ex) / det;
  }
  return [x, y];
}
function swingAim(p, r, aim = null) {
  const sd = batSide(), shift = batterShift(), far = zoneMiss(p) > REACH_M;
  const S = aim && !far ? project(clamp(aim.wx, ZONE.left - REACH_M, ZONE.right + REACH_M), clamp(aim.wy, ZONE.bottom - REACH_M, ZONE.top + REACH_M), 0) : null;   // 커서 자리(닿는 데까지)
  const lx = sd * (S ? aim.wx : p.tx);   // lx: 바깥쪽이 +(PC 기준 자리, 자세의 모양을 정한다). 조준 판은 겨눈 자리
  const pull = r.kind === 'whiff' ? clamp(-r.dt / FAIR_MS * 42 - lx * 40, -90, 90) : -sd * (r.spray ?? 0);   // 당긴 쪽이 +(헛스윙은 판정의 방향 식으로)
  // 몸: 바깥쪽(outP)은 앞어깨를 숙이며 판 쪽으로 기울고 어깨를 늦게 연다. 몸쪽(inP)은 엉덩이·어깨를 먼저 연다. 낮은 공(lo)은 무릎·허리를 굽힌다
  const out = clamp(lx / 0.25, -1.6, 1.6), outP = Math.max(0, out), inP = Math.max(0, -out);
  const shOf = (yaw) => 55 + 0.45 * (yaw - 5) + 8 * inP - 8 * outP, chestX = BATTER_X + 0.06, farOut = sd * p.tx > ZONE.right + REACH_M;
  let yaw = S ? clamp(5 + 0.3 * pull, -15, 25) : clamp(5 + 0.6 * pull, -28, 40), z = 0.45, x = 0, y = 1, pitch = -10, s = SWEET, hand = null, front = 0;   // 조준 판은 커서처럼 옆으로 눕게 덜 돈다
  for (;;) {   // 손이 가슴 앞(가슴이 보는 쪽)으로 8cm 못 나오면(몸에 붙은 공) 배트를 투수 쪽으로 8도씩 더 돌린다(많아야 60도)
    for (let it = 0; it < 3; it++) {   // 맞는 깊이 z에서 공이 지나는 자리 → 배트 기울기·맞는 자리 → 손이 몸 앞에 오는 깊이
      if (S) {   // 조준 판: 커서가 가리키는 화면 자리를 맞는 깊이에서(카메라가 위에서 보아 깊을수록 조금 낮다)
        const w = screenAt(S, z);
        x = sd * w[0]; y = Math.max(0.15, w[1]);
      } else {
        const q = ballPos(p, 1 - z / RELEASE.z);
        x = sd * q.x; y = q.y;
        // 닿지 않는 공: 바깥쪽은 배트 끝까지 존 가장자리 언저리에서 멈추고(공보다 10cm 넘게 모자란다), 몸쪽·낮은 공은 공 위로, 높은 공은 공 아래로 지나간다
        if (farOut) x = ZONE.right;
        else if (sd * p.tx < ZONE.left - REACH_M) y = q.y + 0.16;
        if (p.ty < ZONE.bottom - REACH_M) y = q.y + 0.18;
        else if (p.ty > ZONE.top + REACH_M) y = q.y - 0.18;
      }
      x -= shift;
      pitch = S ? clamp(-aim.t, -42, 2) : clamp(-10 + (y - 0.85) * 60, far ? -28 : -42, 2);
      // 맞는 자리: 바깥쪽일수록 끝 쪽. 폰은 타자를 판 쪽으로 당겨 그려서(MOBILE_BATTER_SHIFT) 바깥쪽 공도 손잡이 쪽에 맞혀 팔을 뻗는 것이 보이게 한다
      s = farOut ? BAT_LEN - 0.06 : clamp(SWEET + 0.3 * (x - chestX - 0.94) - (shift ? 0.08 * outP : 0), 0.42, 0.74);
      const c = s * Math.cos(pitch * DEG), sy = Math.sin(yaw * DEG);
      z = clamp(BATTER_Z + 0.08 + 0.15 * Math.max(0, sy) + c * sy, 0.05, 0.95);
    }
    const c = s * Math.cos(pitch * DEG), cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG);
    hand = [x - c * cy, y - s * Math.sin(pitch * DEG), z - c * sy];
    front = (hand[0] - chestX) * Math.cos(shOf(yaw) * DEG) + (hand[2] - BATTER_Z) * Math.sin(shOf(yaw) * DEG);
    if (front >= 0.08 || yaw >= 60) break;
    yaw = Math.min(60, yaw + 8);
  }
  const lo = clamp((0.78 - y) / 0.3, 0, 1.4), hi = clamp((y - 0.9) / 0.25, 0, 1.2);
  const bail = Math.max(0, Math.min(0.14, 0.08 - front));   // 그래도 몸에 붙은 공은 몸과 앞발을 판에서 조금 뺀다
  const A = { sh: shOf(yaw), hip: 65 + 0.3 * (yaw - 5) + 12 * inP - 5 * outP, tilt: Math.min(0.07, 0.04 * outP + 0.05 * lo),
    pel: batAt(-0.02 - bail, 0.86 - 0.09 * lo, 0), chest: batAt(0.06 + 0.06 * outP - bail, 1.38 - 0.04 * outP - 0.12 * lo + 0.02 * hi, 0), hand, yaw, pitch, s, x, y, z, lo, bail };
  for (let it = 0; it < 3; it++) {   // 두 팔(위팔 0.3 + 아래팔 0.29m)이 손에 닿게 가슴을 손 쪽으로 기울인다(많아야 0.16m)
    const k = batterBuild(swingKeys(0, A)), arm = ['l', 'r'].map((sdn) => V.sub(hand, k.shoulders[sdn])).reduce((a, b) => (V.len(a) > V.len(b) ? a : b)), d = V.len(arm);
    if (d <= 0.575) break;
    A.chest = V.add(A.chest, V.mul(arm, Math.min(0.16, d - 0.57) / d));
  }
  // 친 공이 출발하는 자리(마당 좌표): 10구는 맞는 자리 그대로, 조준 판은 배트(손 → 끝) 위에서 맞는 깊이의 공에 가장 가까운 곳. 빛·효과도 여기서 터진다
  let on = [x, y, z];
  if (S) {
    const q = ballPos(p, 1 - z / RELEASE.z), u = [Math.cos(pitch * DEG) * Math.cos(yaw * DEG), Math.sin(pitch * DEG), Math.cos(pitch * DEG) * Math.sin(yaw * DEG)];
    on = V.add(hand, V.mul(u, clamp(V.dot(V.sub([sd * q.x - shift, q.y, q.z], hand), u), 0, BAT_LEN)));
  }
  A.hit = [sd * (on[0] + shift), on[1], on[2]];
  return A;
}

// 스윙 키 값: 맞는 순간(aim, 없으면 전 스윙의 맞는 자세)에서 마무리 자세로. 휘두른 뒤 0.4초(f) 동안 힘을 빼며 마무리한다.
// 끝에는 손이 앞어깨(왼쪽) 위로 가고 방망이는 어깨 너머로 넘어간다. 낮은 공은 마무리도 조금 낮다
const SWING_DEFAULT = { sh: 55, hip: 65, pel: batAt(-0.02, 0.86, 0), chest: batAt(0.06, 1.38, 0), tilt: 0, hand: [-0.5, 1.02, 0.3], yaw: 5, pitch: -8, lo: 0, bail: 0 };
function swingKeys(tau, aim) {
  const A = aim ?? SWING_DEFAULT, e = easeOut(tau / SWING_TIME), f = smooth((tau - SWING_TIME) / 0.4), L3 = (a, b) => [lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)];
  return {
    sh: lerp(A.sh, 105, e), hip: lerp(A.hip, 88, e), pel: L3(A.pel, batAt(0.03, 0.86 - 0.04 * A.lo, 0)), chest: L3(A.chest, batAt(0.11, 1.38 - 0.05 * A.lo, 0)), tilt: lerp(A.tilt, 0, e),
    fl: batAt(0.03 - 0.8 * A.bail, 0.06, 0.52), fr: batAt(-0.06 + 0.08 * e, 0.06 + 0.1 * e, -0.36),   // 스윙하면 뒷발 뒤꿈치가 들린다
    hand: V.add(L3(A.hand, [-1.0, 1.62 - 0.06 * A.lo, 0.44]), [0, -0.07 * f, 0]), yaw: lerp(A.yaw, 195, e) + 10 * f, pitch: lerp(A.pitch, 45, e) - 6 * f, e, look: 0, down: 0,
  };
}

// 친 뒤 타석에 남은 타자(2026-11-11 '삼진 뒤 타석 반응', 친 뒤 동작 묶음에서 옮김). 헛스윙·파울은 마무리 뒤 배트를 내려 어깨에 기대고 몸을 조금 돌려
// 숨을 고르고, 헛스윙은 고개를 젓는다. 지켜본 스트라이크는 배트를 조금 내리고 고개를 살짝 젓는다. 끝내기 상황의 삼진(헛스윙·루킹)은 배트 끝을 땅으로
// 떨구고 고개를 숙인 채 더 오래 젓는다. 다음 공을 누르면 와인드업 앞 0.45초 동안 준비 자세로 돌아간다(batFrom). 다음 공까지 걸리는 시간은 그대로다
const AFTER_SWING = { sh: 38, hip: 30, pel: batAt(0, 0.88, 0), chest: batAt(0.05, 1.39, 0.02), tilt: 0, fl: batAt(0.03, 0.06, 0.52), fr: batAt(-0.04, 0.06, -0.36),
  hand: [-0.8, 1.16, 0.42], yaw: -150, pitch: 62, e: 0.8, look: 0, down: 0 };
const AFTER_K = { ...AFTER_SWING, chest: batAt(0.08, 1.35, 0.05), hand: [-0.8, 0.92, 0.36], yaw: -165, pitch: -58, down: 0.05 };
const SHAKE = { whiff: [0.75, 0.9, 30], k: [0.7, 1.35, 38], look: [0.3, 0.6, 22], klook: [0.35, 1.3, 38] };   // 고개 젓기 [시작(초), 길이, 크기(도)]
function reactKeys(P, react, n) {
  const { kind, t } = react, h = hash01(n * 11 + 3), took = react.took;
  if (kind === 'foul' || kind === 'whiff' || (kind === 'k' && !took)) P = mixBatKeys(P, kind === 'k' ? AFTER_K : AFTER_SWING, smooth((t - 0.62) / 0.55));
  else if (kind === 'look') P = mixBatKeys(P, { ...P, hand: [-0.84, 1.3, 0.12], yaw: -112, pitch: 30, sh: P.sh + 4 }, smooth((t - 0.25) / 0.5));
  else if (kind === 'k') P = mixBatKeys(P, { ...P, hand: [-0.86, 0.96, 0.26], yaw: -140, pitch: -50, chest: V.add(P.chest, [0.02, -0.03, 0.04]), down: 0.05 }, smooth((t - 0.3) / 0.6));
  const sk = SHAKE[kind === 'k' && took ? 'klook' : kind];
  if (sk) {
    const t0 = sk[0] + 0.12 * (h - 0.5), u = (t - t0) / sk[1];
    if (u > 0 && u < 1) P = { ...P, look: sk[2] * (0.85 + 0.3 * h) * Math.sin(Math.PI * u) * Math.sin(2 * Math.PI * 2.1 * (t - t0)) };
  }
  return P;
}
// 키 값 둘을 k(0~1)로 섞는다. 배트 방향(yaw)은 짧은 쪽으로 돈다(마무리 195도에서 준비 -100도로는 55도만 돈다)
function mixBatKeys(a, b, k) {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const L = (x, y) => lerp(x, y, k), L3 = (p, q) => [L(p[0], q[0]), L(p[1], q[1]), L(p[2], q[2])];
  return { sh: L(a.sh, b.sh), hip: L(a.hip, b.hip), pel: L3(a.pel, b.pel), chest: L3(a.chest, b.chest), tilt: L(a.tilt, b.tilt), fl: L3(a.fl, b.fl), fr: L3(a.fr, b.fr),
    hand: L3(a.hand, b.hand), yaw: a.yaw + k * ((((b.yaw - a.yaw) % 360) + 540) % 360 - 180), pitch: L(a.pitch, b.pitch), e: L(a.e, b.e), look: L(a.look, b.look), down: L(a.down, b.down) };
}

const BATTER_COLOR = {
  jersey: '#8b93a6', shade: '#6c7487', pants: '#a0a7b7', pantsShade: '#7f8696', accent: '#74182a', helmet: '#74182a', belt: '#1b1d24',
  skin: '#c18f69', shoe: '#121418', glove: '#e9e9ec', bat: '#c8955a', batEnd: '#8a5e32', sleeve: '#596173',
};

// ===== 팀 =====
// KBO 10개 구단(2026-10-28 사용자 결정). 구단 이름은 상표라서 로고·엠블럼은 쓰지 않고, 팀 고르기·랭킹 화면에
// "KBO·각 구단과 관계없는 비공식 팬 게임"이라고 적는다. 색은 공식 색상 코드가 아니라 대표 색에 가깝게 고른 값이다.
// id와 순서는 core/catalog.js의 TEAM_IDS(랭킹 서버와 같이 쓴다). main은 상의·헬멧(소매는 main을 어둡게), accent는 양말 색이다
const TEAM_LOOKS = {
  kia: { name: 'KIA 타이거즈', short: 'KIA', main: '#ea0029', accent: '#0b1c2c' },
  kt: { name: 'KT 위즈', short: 'KT', main: '#1b1b1b', accent: '#eb1c24' },
  lg: { name: 'LG 트윈스', short: 'LG', main: '#a50034', accent: '#1b1b1b' },
  nc: { name: 'NC 다이노스', short: 'NC', main: '#315288', accent: '#c7a079' },
  ssg: { name: 'SSG 랜더스', short: 'SSG', main: '#ce0e2d', accent: '#ffb81c' },
  doosan: { name: '두산 베어스', short: '두산', main: '#131230', accent: '#f4f5f9' },
  lotte: { name: '롯데 자이언츠', short: '롯데', main: '#041e42', accent: '#d00f31' },
  samsung: { name: '삼성 라이온즈', short: '삼성', main: '#074ca1', accent: '#f4f5f9' },
  kiwoom: { name: '키움 히어로즈', short: '키움', main: '#820024', accent: '#f4f5f9' },
  hanwha: { name: '한화 이글스', short: '한화', main: '#ff6600', accent: '#1b1b1b' },
};
const TEAMS = TEAM_IDS.map((id) => ({ id, ...TEAM_LOOKS[id] }));
const teamById = (id) => TEAMS.find((t) => t.id === id) ?? null;
// 판에 입는 내 팀: 고른 팀. 팀을 아직 안 고른 사람(처음 온 사람, 팀은 첫 판 끝 화면에서 고른다)은 도전장이면 보낸 사람 팀, 아니면 없음(중립 색).
// 대결 상대(모르는 사람)의 팀은 입지 않는다
const myTeam = () => settings.team ?? (game.duel?.rival ? null : game.duel?.team) ?? null;
// 랭킹에 오를 준비(팀)가 됐는지. 토스판은 KBO 팀 없이 같은 주간 랭킹에 오른다(2026-12-07 사용자 '팀 없이 같은 랭킹', 서버는 팀 ''을 받고 팀 순위에서 뺀다)
const teamReady = () => TOSS || !!settings.team;
// 토스판의 팀 대신: 이번 주 편 색(SIDE_TEXT). 편 가르기 전이거나 안 골랐으면 null(팀 없는 기본 옷). id에 색을 넣어 주가 바뀌면 옷 색 캐시도 바뀐다
function sideLook(side) {
  const c = side ? sideTopic(weekStartOf(today()))?.[side]?.color : null;
  return c ? { id: `side-${side}-${c}`, main: c, accent: tint(c, 0.6) } : null;
}
const otherSide = (side) => (side === 'a' ? 'b' : side === 'b' ? 'a' : null);

// 상대 팀은 내 팀이 아닌 팀 가운데서 판마다 고른다. 공 순서와 다른 난수를 써서 순서는 그대로 둔다
function pickOpponent(seed) {
  if (TOSS) return null;   // 토스판은 KBO 팀이 없다(전광판은 편 이름, 투수는 상대 편 색)
  const others = TEAMS.filter((t) => t.id !== myTeam());
  return others[Math.floor(mulberry32((seed ^ 0x51ed270b) >>> 0)() * others.length)].id;
}
// 끝내기 상황 점수판의 [원정, 홈] 이름. 팀을 안 골랐으면 원정·홈이라고 쓴다
const sideNames = () => {
  if (!TOSS) return [teamById(game.opponent)?.short ?? '원정', teamById(settings.team)?.short ?? '홈'];
  const topic = sideTopic(weekStartOf(today())), mine = mySide();   // 토스판: 고른 편이 있으면 상대 편 : 내 편
  return topic && mine ? [topic[otherSide(mine)].name, topic[mine].name] : ['원정', '홈'];
};

// '#rrggbb'의 밝기를 k배로(1보다 작으면 어둡게)
function tint(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  return `#${[16, 8, 0].map((s) => clamp(Math.round(((n >> s) & 255) * k), 0, 255).toString(16).padStart(2, '0')).join('')}`;
}
const hexAlpha = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };   // '#a50034' → 투명도 a

// 타자는 팀 색 유니폼을 입는다. 조명을 등지고 있어서 상의는 조금 어둡게 칠한다.
// 팀을 고르는 화면에서는 고르는 중인 팀을 미리 입혀 보여 준다
const paletteCache = {};
// 그 위에 상점에서 산 유니폼 스타일과 배트·헬멧·장갑·신발 색을 덮는다(상점에서 고르는 중이면 그 물건을 미리 입힌다)
function batterColors() {
  const t = TOSS && !lookOverride ? sideLook(mySide()) : teamById(lookOverride ? lookOverride.team : game.state === 'onboard' && game.onboard?.team ? game.onboard.team : myTeam()), look = currentLook();
  const key = `b-${t?.id ?? '-'}-${look.bat}-${look.helmet}-${look.glove}-${look.shoe}-${look.uniform}`;
  if (paletteCache[key]) return paletteCache[key];
  const base = t ? { ...BATTER_COLOR, jersey: tint(t.main, 0.9), shade: tint(t.main, 0.7), helmet: tint(t.main, 0.75), accent: t.accent, sleeve: tint(t.main, 0.6), pants: '#b4b9c4', pantsShade: '#8f949f' } : BATTER_COLOR;
  return (paletteCache[key] = lookPalette(base, t, look));
}

// 투수는 흰 유니폼에 상대 팀 색(모자, 소매, 스타킹, 번호)을 입는다
function pitcherColors() {
  const t = TOSS ? sideLook(otherSide(mySide())) : teamById(game.opponent);
  if (!t) return PITCHER_COLOR;
  return (paletteCache[`p-${t.id}`] ??= { ...PITCHER_COLOR, navy: tint(t.main, 0.85), brim: tint(t.main, 0.65) });
}

// 타자 뼈대(3D). 준비 자세에서는 어깨가 투수 쪽으로 닫혀 있고, 스윙하면 엉덩이가 먼저, 어깨가 뒤따라 돈다
// pre.load만큼 어깨·엉덩이를 포수 쪽으로 감고 앞발을 들었다 투수 쪽으로 12cm 내디딘다. 휘두를 때는 이미 내디딘 발이다.
// aim은 맞는 자리(swingAim, 없으면 전 스윙), react는 친 뒤 반응({ kind, t, took }, reactKeys)
function batterKeys(tau, pre = null, aim = null, react = null) {
  const P = tau != null ? swingKeys(tau, aim) : stanceKeys(pre);
  return react ? reactKeys(P, react, pre?.n ?? 0) : P;
}
function batterSkeleton(tau, pre = null, aim = null, react = null) { return batterBuild(batterKeys(tau, pre, aim, react)); }
function batterBuild(P) {
  const left = (deg) => [-Math.sin(deg * DEG), 0, Math.cos(deg * DEG)];    // 타자의 왼쪽(처음엔 투수 쪽)
  const facing = (deg) => [Math.cos(deg * DEG), 0, Math.sin(deg * DEG)];   // 가슴이 보는 쪽(처음엔 홈플레이트)
  const { pel: pelvis, chest, e } = P, sl = left(P.sh), ct = Math.sqrt(1 - (P.tilt / 0.2) ** 2);   // 앞어깨를 tilt만큼 내려도 어깨 폭은 0.4m
  const hips = { l: V.add(pelvis, V.mul(left(P.hip), 0.12)), r: V.add(pelvis, V.mul(left(P.hip), -0.12)) };
  const shoulders = { l: V.add(chest, [0.2 * ct * sl[0], -P.tilt, 0.2 * ct * sl[2]]), r: V.add(chest, [-0.2 * ct * sl[0], P.tilt, -0.2 * ct * sl[2]]) };
  const feet = { l: P.fl, r: P.fr };
  const knees = { l: bendJoint(hips.l, feet.l, 0.46, 0.45, [1, 0, 0]), r: bendJoint(hips.r, feet.r, 0.46, 0.45, [1, 0, 0]) };
  const hand = P.hand, c = Math.cos(P.pitch * DEG), tip = [hand[0] + BAT_LEN * c * Math.cos(P.yaw * DEG), hand[1] + BAT_LEN * Math.sin(P.pitch * DEG), hand[2] + BAT_LEN * c * Math.sin(P.yaw * DEG)];
  // 팔꿈치가 굽는 쪽. 준비·맞는 순간에는 뒷팔 팔꿈치가 아래·뒤(포수 쪽)이고, 팔로스루에서는 두 팔이 몸 앞으로 감겨 등 뒤에서는 가려진다.
  // 전에는 끝까지 뒤로 꺾여서 아래팔이 등을 가로질러 보였다(2026-10-29 사용자 제보)
  const pole = (a, b) => V.add(V.mul(a, 1 - e), V.mul(b, e));
  const elbows = { r: bendJoint(shoulders.r, hand, 0.3, 0.29, pole([-0.3, -0.7, -0.6], [0.3, -0.5, 1])), l: bendJoint(shoulders.l, hand, 0.3, 0.29, pole([0.3, -1, 0.3], [-0.9, 0.4, 0.5])) };
  // 머리는 준비 자세보다 몸통이 기운 만큼 따라 기울고, 고개를 숙이면(down) 조금 앞으로 나온다. 고개를 저으면(look, 도) 챙이 좌우로 돈다
  const lean = V.sub(V.sub(chest, pelvis), [0.08, 0.52, 0]), head = V.add(chest, [0.04 + 0.45 * lean[0], 0.24 + 0.45 * lean[1] - 0.6 * P.down, 0.02 + 0.45 * lean[2] + 0.4 * P.down]);
  const la = P.look * DEG, b0 = [0.03, -0.04 - P.down, 0.12 - 0.4 * P.down];
  const brim = P.look || P.down ? V.add(head, [b0[0] * Math.cos(la) + b0[2] * Math.sin(la), b0[1], -b0[0] * Math.sin(la) + b0[2] * Math.cos(la)]) : undefined;
  return { e, shTurn: P.sh, hipTurn: P.hip, pelvis, chest, hips, shoulders, feet, knees, elbows, hand, tip, yaw: P.yaw, left, facing, head, brim };
}

// ===== 상점 물건의 모양과 효과 =====
// 색만 바꾸는 물건은 팔레트(lookPalette)로 칠하고, fx가 있는 물건(2026-10-30 더함: 불꽃 배트, 동물 헬멧·신발 등)은 여기서 모양과 효과를 그린다.
// 타자는 빛 테두리 색으로 한 번, 제 색으로 한 번 그리므로 테두리 차례(detail false)에는 윤곽만 그리고 무늬·효과는 건너뛴다.
// 상점 칸의 견본 그림도 같은 함수로 그린다
const fxOf = (id) => shopItem(id)?.fx ?? null;
const fxTime = () => performance.now() / 1000;
function gradientAlong(a, b, stops) {
  const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);   // 두 점이 같으면 아무것도 칠하지 않아서 부르는 쪽이 길이를 본다
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
}
function drawSparkle(p, r, color) {   // 네 갈래 반짝임
  ctx.fillStyle = color; ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, rr = i % 2 ? r * 0.28 : r; ctx[i ? 'lineTo' : 'moveTo'](p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
function drawStar(x, y, r, rot, color) {
  ctx.fillStyle = color; ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = rot + i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
function drawHeart(x, y, r, color) {
  ctx.fillStyle = color; ctx.beginPath();
  ctx.moveTo(x, y + r * 0.9);
  ctx.bezierCurveTo(x - r * 1.3, y - r * 0.1, x - r * 0.7, y - r * 1.1, x, y - r * 0.4);
  ctx.bezierCurveTo(x + r * 0.7, y - r * 1.1, x + r * 1.3, y - r * 0.1, x, y + r * 0.9);
  ctx.fill();
}

// 불꽃: 배트 둘레로 혀 모양 불길이 양옆으로 번갈아 흔들리며 솟고(불은 늘 위로 탄다), 불티가 날린다.
// 처음에는 곧장 위로만 솟게 했더니 배트를 세운 준비 자세에서 불길이 배트를 따라 겹쳐 톱니처럼 보였다
function drawFlames(a, b, wa, wb, t) {
  const n = 9, at = (u) => ({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), w: lerp(wa, wb, u) });
  segment(at(0.25), b, wa * 2.6, wb * 2.8, 'rgba(255,110,30,0.16)');   // 달아오른 빛
  for (const [color, hk, wk] of [['rgba(255,70,20,0.85)', 1, 1], ['rgba(255,160,40,0.92)', 0.68, 0.66], ['rgba(255,240,170,0.95)', 0.38, 0.38]]) {
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) {
      const p = at(0.25 + 0.75 * (i + 0.5) / n), fl = 0.75 + 0.2 * Math.sin(t * 17 + i * 2.1) + 0.1 * Math.sin(t * 31 + i * 5.3);
      const lean = (i % 2 ? 0.6 : -0.6) + 0.15 * Math.sin(t * 7 + i), vl = Math.hypot(lean, 1), v = { x: lean / vl, y: -1 / vl }, q = { x: -v.y, y: v.x };   // 솟는 쪽과 그 옆
      const h = p.w * (2 + 0.5 * (i % 3)) * fl * hk, bw = p.w * 0.6 * wk, sway = Math.sin(t * 9 + i * 1.7) * p.w * 0.35;
      const tip = { x: p.x + v.x * h + q.x * sway, y: p.y + v.y * h + q.y * sway };
      ctx.beginPath(); ctx.moveTo(p.x - q.x * bw, p.y - q.y * bw);
      ctx.quadraticCurveTo(p.x - q.x * bw * 0.9 + v.x * h * 0.55, p.y - q.y * bw * 0.9 + v.y * h * 0.55, tip.x, tip.y);
      ctx.quadraticCurveTo(p.x + q.x * bw * 0.9 + v.x * h * 0.55, p.y + q.y * bw * 0.9 + v.y * h * 0.55, p.x + q.x * bw, p.y + q.y * bw);
      ctx.closePath(); ctx.fill();
    }
  }
  for (let i = 0; i < 4; i++) {   // 불티: 위로 날아가며 사라진다
    const u = (t * 0.9 + i * 0.27) % 1, p = at(0.4 + 0.15 * i);
    ellipseAt({ x: p.x + Math.sin(t * 5 + i) * p.w * 0.6, y: p.y - p.w * (1.2 + 3 * u) }, p.w * 0.1 * (1 - u) + 0.6, p.w * 0.1 * (1 - u) + 0.6, `rgba(255,200,90,${(0.9 * (1 - u)).toFixed(2)})`);
  }
}
// 번개: 몸통 둘레로 지지직 튀는 전기. 0.07초마다 모양이 바뀐다
function drawSparks(a, b, w, t) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len }, rnd = mulberry32(Math.floor(t * 14) + 101);
  const at = (u, off) => ({ x: lerp(a.x, b.x, u) + n.x * off, y: lerp(a.y, b.y, u) + n.y * off });
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let k = 0; k < 3; k++) {
    const u0 = 0.3 + rnd() * 0.55, span = 0.12 + rnd() * 0.15, pts = [];
    for (let i = 0; i <= 4; i++) pts.push(at(Math.min(1, u0 + span * i / 4), (rnd() - 0.5) * w * 2.2));
    for (const [lw, c] of [[Math.max(2, w * 0.22), 'rgba(120,200,255,0.85)'], [Math.max(1, w * 0.08), '#ffffff']]) {
      ctx.strokeStyle = c; ctx.lineWidth = lw;
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    }
  }
  ctx.restore();
}

// a에서 b로 반지름이 ra에서 rb로 변하는 캡슐 경로. 한 경로라 반투명·더하기 합성으로 칠해도 이음매가 겹쳐 진해지지 않는다(segment는 원 두 개를 따로 칠한다)
function capsulePath(a, b, ra, rb) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x), q = Math.PI / 2;
  ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(0.3, rb), ang - q, ang + q); ctx.arc(a.x, a.y, Math.max(0.3, ra), ang + q, ang + 3 * q); ctx.closePath();
}
// 고가 배트 둘(2026-11-03 사용자 '고가로 퀄리티 있게')은 굵기를 미터로 정하고 손(sa)·끝(sb) 자리의 원근대로 바꾼다(1m가 몇 px인지는 wa·wb에서 거꾸로 구한다).
// up은 배트에 수직인 두 방향 중 화면 위쪽(빛이 오는 쪽)
function batFrame(a, b, wa, wb) {
  const len = Math.hypot(b.x - a.x, b.y - a.y), d = len > 0.5 ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 0, y: -1 };
  const up = d.x >= 0 ? { x: d.y, y: -d.x } : { x: -d.y, y: d.x }, sa = wa / 0.034, sb = wb / 0.068;
  return { d, up, sa, sb, at: (u, off = 0) => { const s = lerp(sa, sb, u); return { x: lerp(a.x, b.x, u) + up.x * off * s, y: lerp(a.y, b.y, u) + up.y * off * s, s }; } };
}
// e에서 b까지 빛 막대의 부드러운 번짐. stops는 [가장자리(0)에서 가운데(1)로, 밝기] 목록. 몸통은 가로 그러데이션 사각형, 두 끝은 같은 번짐의 반원이라
// 이음매가 없다. 반투명 캡슐을 여러 겹 쌓으면 겹의 경계가 계단처럼 보여서 이렇게 칠한다
function glowRod(e, b, R, rgb, peak, stops) {
  const len = Math.hypot(b.x - e.x, b.y - e.y) || 1, d = { x: (b.x - e.x) / len, y: (b.y - e.y) / len }, n = { x: -d.y * R, y: d.x * R };
  const c = (k) => `rgba(${rgb},${Math.min(1, peak * k).toFixed(3)})`;
  const g = ctx.createLinearGradient(e.x + n.x, e.y + n.y, e.x - n.x, e.y - n.y);
  for (const [o, k] of stops) { g.addColorStop(o / 2, c(k)); g.addColorStop(1 - o / 2, c(k)); }
  ctx.fillStyle = g; ctx.beginPath();
  ctx.moveTo(e.x + n.x, e.y + n.y); ctx.lineTo(b.x + n.x, b.y + n.y); ctx.lineTo(b.x - n.x, b.y - n.y); ctx.lineTo(e.x - n.x, e.y - n.y); ctx.closePath(); ctx.fill();
  for (const [p, k] of [[b, 1], [e, -1]]) {
    const rg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, R), ang = Math.atan2(d.y * k, d.x * k);
    for (const [o, v] of stops) rg.addColorStop(1 - o, c(v));
    ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(p.x, p.y, R, ang - Math.PI / 2, ang + Math.PI / 2); ctx.closePath(); ctx.fill();
  }
}
// 광선 배트(5,000코인): 손 쪽 25%는 고리 홈이 파인 어두운 금속 손잡이, 그 위는 하얗게 달아오른 심과 청록 빛 번짐.
// 빛 번짐은 더하기 합성(lighter)이라 어두운 관중석·잔디 위에서 빛처럼 보이고, 심 굵기가 길이를 따라 물결쳐 미세하게 일렁이며 빛 알갱이가 끝으로 흐른다.
// 번짐 모양은 넓고 옅은 번짐(반지름 12cm)과 좁고 진한 번짐(4.5cm)을 더한 것이고 한 번에 칠한다
const BEAM_RGB = '56,200,255', BEAM_GLOW = [[0, 0], [0.35, 0.04], [0.65, 0.16], [0.75, 0.31], [0.86, 0.59], [0.93, 0.95], [1, 1]];
function drawBeamBat(a, b, wa, wb, col, detail, t) {
  const { d, up, sa, sb, at } = batFrame(a, b, wa, wb), H = 0.25, e = at(H), tip = at(1.015), glow = col('batEnd');
  if (!detail) { segment(e, b, 0.03 * e.s, 0.03 * tip.s, glow); segment(a, e, 0.044 * sa, 0.046 * e.s, '#3a414c'); return; }
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const fl = 0.9 + 0.06 * Math.sin(t * 47) + 0.04 * Math.sin(t * 83);   // 빛이 아주 조금 떨린다
  glowRod(e, tip, 0.12 * (e.s + tip.s) / 2, BEAM_RGB, fl, BEAM_GLOW);
  ctx.globalCompositeOperation = 'source-over';
  // 심: 굵기가 물결치는 흰 막대(끝은 둥글게)
  const w = (u) => 0.0125 * (1 + 0.16 * Math.sin(u * 22 - t * 26) + 0.08 * Math.sin(u * 51 + t * 41)), N = 12, ang = Math.atan2(d.y, d.x);
  ctx.beginPath();
  for (let i = 0; i <= N; i++) { const u = lerp(H, 1, i / N), p = at(u, w(u)); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); }
  const r1 = w(1) * sb, upSide = Math.atan2(up.y, up.x);
  ctx.arc(b.x, b.y, r1, upSide, upSide + (Math.sin(ang - upSide) > 0 ? 1 : -1) * Math.PI, Math.sin(ang - upSide) < 0);
  for (let i = N; i >= 0; i--) { const u = lerp(H, 1, i / N), p = at(u, -w(u)); ctx.lineTo(p.x, p.y); }
  ctx.closePath(); ctx.fillStyle = col('bat'); ctx.fill();
  // 손잡이: 금속 원통(가로 그러데이션), 고리 홈 넷, 빛이 나오는 은색 목, 작은 불빛 단추
  const m = at(H / 2), hr = 0.023 * m.s, g = ctx.createLinearGradient(m.x + up.x * hr, m.y + up.y * hr, m.x - up.x * hr, m.y - up.y * hr);
  [[0, '#2a3038'], [0.22, '#8d98a8'], [0.4, '#c9d2de'], [0.62, '#4a525e'], [1, '#111419']].forEach(([o, c]) => g.addColorStop(o, c));
  capsulePath(a, at(H - 0.02), 0.022 * sa, 0.023 * e.s); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(8,10,14,0.85)'; ctx.lineWidth = Math.max(0.8, 0.005 * sa); ctx.beginPath();
  for (const u of [0.05, 0.09, 0.13, 0.17]) { const p = at(u, 0.023), q = at(u, -0.023); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
  ctx.stroke();
  const c0 = at(H - 0.035), c1 = at(H), gc = ctx.createLinearGradient(c1.x + up.x * hr * 1.2, c1.y + up.y * hr * 1.2, c1.x - up.x * hr * 1.2, c1.y - up.y * hr * 1.2);
  [[0, '#5d6673'], [0.3, '#f4f8ff'], [0.65, '#8792a3'], [1, '#2b3139']].forEach(([o, c]) => gc.addColorStop(o, c));
  capsulePath(c0, c1, 0.027 * c0.s, 0.029 * c1.s); ctx.fillStyle = gc; ctx.fill();
  ellipseAt(at(0.205, 0.012), Math.max(0.7, 0.0065 * sa), Math.max(0.7, 0.0065 * sa), '#7dfff0');
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {   // 빛 알갱이: 손잡이에서 끝으로 흐른다
    const u = H + (1 - H) * ((t * 0.8 + i / 3) % 1), p = at(u, (i % 2 ? 1 : -1) * (0.022 + 0.006 * Math.sin(t * 9 + i * 2))), r = Math.max(0.6, 0.008 * p.s);
    ellipseAt(p, r, r, 'rgba(190,255,255,0.8)');
  }
  ctx.restore();
}
// 다이아몬드 배트(4,000코인): 깎은 결정. 손잡이는 가늘고 통은 굵은 배트 모양을 칸마다 지그재그 능선으로 나눠 삼각형 면을 만들고,
// 빛을 받는 위쪽 면은 밝게·아래쪽 면은 어둡게 번갈아 칠한다(같은 밝기 면은 한 경로로 모아 한 번에). 면 둘은 돌아가며 무지개빛(분산)으로 물들고,
// 반짝임 셋과 빛줄기 하나가 배트를 따라 흐른다. 가장자리는 옅은 얼음빛 테두리, 끝은 결정처럼 뾰족하게 깎았다
const DIAMOND_U = [0, 0.12, 0.24, 0.35, 0.45, 0.54, 0.62, 0.7, 0.78, 0.86, 0.93, 1];
function drawDiamondBat(a, b, wa, wb, col, detail, t) {
  const { d, sa, at } = batFrame(a, b, wa, wb), half = (u) => 0.017 * (u < 0.3 ? 1 : lerp(1, 2, smooth((u - 0.3) / 0.45)));
  const U = DIAMOND_U, n = U.length - 1, T = U.map((u) => at(u, half(u))), B = U.map((u) => at(u, -half(u))), M = U.map((u, i) => at(u, half(u) * (i % 2 ? 0.3 : -0.12)));
  const tipP = { x: b.x + d.x * half(1) * 0.75 * T[n].s, y: b.y + d.y * half(1) * 0.75 * T[n].s };
  const outline = () => { ctx.beginPath(); T.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.lineTo(tipP.x, tipP.y); for (let i = n; i >= 0; i--) ctx.lineTo(B[i].x, B[i].y); ctx.closePath(); };
  if (!detail) { outline(); ctx.fillStyle = col('bat'); ctx.fill(); return; }
  ctx.save(); ctx.lineJoin = 'round';
  outline(); ctx.strokeStyle = 'rgba(170,230,255,0.3)'; ctx.lineWidth = Math.max(1.5, 0.022 * sa); ctx.stroke();   // 얼음빛 번짐
  ctx.fillStyle = '#9fd6f2'; ctx.fill();   // 면 사이 이음매로 뒤가 비치지 않게 바탕을 먼저
  const tri = (p, q, r) => { ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.lineTo(r.x, r.y); ctx.closePath(); };
  const facet = (i, f) => (f === 0 ? tri(T[i], T[i + 1], M[i]) : f === 1 ? tri(T[i + 1], M[i + 1], M[i]) : f === 2 ? tri(M[i], M[i + 1], B[i]) : tri(M[i + 1], B[i + 1], B[i]));
  ['#f4fcff', '#c6ecfc', '#86c8ea', '#558fc4'].forEach((tone, k) => {   // 위 두 줄은 밝게, 아래 두 줄은 어둡게. 칸마다 밝기가 엇갈린다
    ctx.beginPath();
    for (let i = 0; i < n; i++) for (let f = 0; f < 4; f++) if ((f < 2 ? (f + i) % 2 : 2 + (f + i) % 2) === k) facet(i, f);
    if (k === 0) tri(T[n], tipP, M[n]);
    if (k === 3) tri(M[n], tipP, B[n]);
    ctx.fillStyle = tone; ctx.fill();
  });
  for (let j = 0; j < 2; j++) {   // 무지개빛(분산): 면 하나가 물들었다 사라지고 다음 면으로 옮겨 간다
    const ph = t * 1.8 + j * 0.5, i = 2 + (Math.floor(ph) * 5 + j * 3) % (n - 2), al = Math.sin(Math.PI * (ph % 1));
    ctx.beginPath(); facet(i, j ? 2 : 1); ctx.fillStyle = `hsla(${Math.round(t * 80 + j * 160) % 360},100%,72%,${(0.55 * al).toFixed(2)})`; ctx.fill();
  }
  ctx.beginPath();   // 면 모서리(능선과 가로 금)
  M.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.lineTo(tipP.x, tipP.y);
  for (let i = 1; i < n; i++) { ctx.moveTo(T[i].x, T[i].y); ctx.lineTo(M[i].x, M[i].y); ctx.lineTo(B[i].x, B[i].y); }
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = Math.max(0.5, 0.0035 * sa); ctx.stroke();
  outline(); ctx.strokeStyle = 'rgba(240,252,255,0.95)'; ctx.lineWidth = Math.max(0.7, 0.005 * sa); ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  const g = (t * 0.55) % 1.5 - 0.2;   // 빛줄기: 2.7초마다 손잡이에서 끝으로 비스듬히 지나간다
  if (g > 0 && g < 0.97) {
    const p1 = at(g + 0.04, half(g + 0.04)), p2 = at(g + 0.09, half(g + 0.09)), p3 = at(g + 0.03, -half(g + 0.03)), p4 = at(Math.max(0, g - 0.02), -half(Math.max(0, g - 0.02)));
    ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.lineTo(p4.x, p4.y); ctx.closePath();
    ctx.fillStyle = `rgba(255,255,255,${(0.6 * Math.sin(Math.PI * g)).toFixed(2)})`; ctx.fill();
  }
  for (let i = 0; i < 3; i++) {   // 반짝임 셋이 배트를 따라 흐르며 깜빡인다
    const u = 0.3 + 0.68 * ((t * 0.27 + i * 0.37) % 1), tw = Math.sin(t * 4.3 + i * 2.4);
    if (tw > 0.1) drawSparkle(at(u, half(u) * 0.35), half(u) * at(u).s * (0.9 + 1.6 * tw), `rgba(255,255,255,${(0.95 * tw).toFixed(2)})`);
  }
  ctx.restore();
}

// 배트: a는 손, b는 끝(화면), wa·wb는 손잡이·끝 굵기(px), s는 끝 자리에서 1m가 몇 px인지
// ===== 2026-11-10 더한 배트: 바게트(600)·무지개(1,500)·불사조(8,000) =====
// 바게트: 손잡이부터 끝까지 굵기가 거의 같은 빵(지름 6cm 안팎, 끝은 둥글다). 비스듬한 칼집 다섯(갈라진 틈의 밝은 속살과 그 아래 그늘)과 밀가루 점
function drawBaguetteBat(a, b, wa, wb, col, detail) {
  const F = batFrame(a, b, wa, wb), w0 = 0.056 * F.sa, w1 = 0.062 * F.sb, len = Math.hypot(b.x - a.x, b.y - a.y);
  segment(a, b, w0, w1, detail && len > 0.5 ? gradientAlong(a, b, [[0, '#c4843c'], [0.15, col('bat')], [0.75, col('bat')], [1, col('batEnd')]]) : col('bat'));
  if (!detail || len < 0.5) return;
  const ang = Math.atan2(F.d.y, F.d.x);
  for (let i = 0; i < 5; i++) {
    const u = 0.2 + i * 0.165, p = F.at(u), w = lerp(w0, w1, u), sl = Math.min(len * 0.065, w * 0.9);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang + 0.5);
    ctx.fillStyle = '#9a5520'; ctx.beginPath(); ctx.ellipse(0, w * 0.05, sl, w * 0.15, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5d99c'; ctx.beginPath(); ctx.ellipse(0, -w * 0.02, sl * 0.86, w * 0.09, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  for (const [u, o] of [[0.28, 0.24], [0.44, -0.22], [0.6, 0.28], [0.74, -0.14], [0.9, 0.2]]) { const p = F.at(u, o * 0.06), r = Math.max(0.5, lerp(w0, w1, u) * 0.05); ellipseAt(p, r, r, 'rgba(255,255,255,0.75)'); }
}
// 무지개 배트: 손잡이는 흰 그립, 그 위는 빨강에서 보라까지 일곱 빛 띠(배트를 따라 칠한다). 위쪽에 윤기 줄, 밝은 빛 한 줄기가 2초마다 끝까지 훑는다
const RAINBOW = ['#ff4b4b', '#ff9a1f', '#ffe03a', '#3fd06a', '#2f8cff', '#5b4bff', '#b04bff'];
function drawRainbowBat(a, b, wa, wb, col, detail, t) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!detail || len < 0.5) { segment(a, b, wa, wb, col('bat')); ellipseAt(b, wb / 2, wb / 2, col('batEnd')); return; }
  const F = batFrame(a, b, wa, wb);
  segment(a, b, wa, wb, gradientAlong(a, b, [[0, '#f2f2f5'], [0.2, '#f2f2f5'], ...RAINBOW.map((c, i) => [0.25 + 0.75 * i / 6, c])]));
  ellipseAt(b, wb / 2, wb / 2, RAINBOW[6]);
  segment(F.at(0.27, 0.011), F.at(0.97, 0.02), wa * 0.2, wb * 0.18, 'rgba(255,255,255,0.42)');
  const u = (t / 2 % 1) * 1.4 - 0.2;
  if (u > 0.24 && u < 0.96) segment(F.at(u - 0.035), F.at(u + 0.035), lerp(wa, wb, u) * 0.92, lerp(wa, wb, u) * 0.92, 'rgba(255,255,255,0.4)');
}
// 불사조 배트(8,000코인): 손잡이는 검붉고 끝으로 갈수록 붉게 달아올라 끝은 금빛이다. 몸통 둘레에 주황 빛이 숨 쉬듯 번지고(더하기 합성),
// 위쪽(빛이 오는 쪽)으로 손잡이 쪽으로 젖힌 불꽃 깃털 여섯이 물결치며, 금빛 불씨가 떠오른다. 맞는 순간에는 불꽃 날개가 펼쳐진다(BAT_BURSTS.phoenix)
const PHOENIX = [['rgba(225,40,14,0.9)', 1, 1], ['rgba(255,140,30,0.92)', 0.74, 0.62], ['rgba(255,226,140,0.95)', 0.46, 0.32]];
function drawPhoenixBat(a, b, wa, wb, col, detail, t) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!detail || len < 0.5) { segment(a, b, wa, wb, col('bat')); ellipseAt(b, wb / 2, wb / 2, col('batEnd')); return; }
  const F = batFrame(a, b, wa, wb);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  glowRod(F.at(0.3), b, Math.max(3, 0.1 * F.sb), '255,110,30', 0.4 + 0.12 * Math.sin(t * 3.2), [[0, 0], [0.5, 0.18], [0.82, 0.55], [1, 1]]);
  ctx.restore();
  for (const [color, hk, wk] of PHOENIX) {   // 깃털: 밑동은 배트에 숨고 끝은 손잡이 쪽으로 휜다. 세 겹(빨강 → 주황 → 금빛 속)을 겹쳐 칠한다
    ctx.fillStyle = color;
    for (let i = 0; i < 6; i++) {
      const u = 0.4 + 0.11 * i, p = F.at(u, 0.012), s = p.s, th = 0.8 + 0.14 * Math.sin(t * 4.3 + i * 1.3);
      const v = { x: F.up.x * Math.cos(th) - F.d.x * Math.sin(th), y: F.up.y * Math.cos(th) - F.d.y * Math.sin(th) }, q = { x: -v.y, y: v.x };
      const L = s * (0.12 + 0.035 * (i % 2) + 0.02 * i / 5) * (0.92 + 0.08 * Math.sin(t * 7 + i * 2.2)) * hk, bw = s * 0.02 * wk;
      const tip = { x: p.x + v.x * L - F.d.x * L * 0.22, y: p.y + v.y * L - F.d.y * L * 0.22 }, m = { x: p.x + v.x * L * 0.5, y: p.y + v.y * L * 0.5 };
      ctx.beginPath(); ctx.moveTo(p.x - q.x * bw, p.y - q.y * bw);
      ctx.quadraticCurveTo(m.x - q.x * bw * 1.25, m.y - q.y * bw * 1.25, tip.x, tip.y);
      ctx.quadraticCurveTo(m.x + q.x * bw * 1.25, m.y + q.y * bw * 1.25, p.x + q.x * bw, p.y + q.y * bw);
      ctx.closePath(); ctx.fill();
    }
  }
  segment(a, b, wa, wb, gradientAlong(a, b, [[0, '#260603'], [0.3, col('bat')], [0.62, '#b3240b'], [0.86, '#ff7a1c'], [1, col('batEnd')]]));
  ellipseAt(b, wb / 2, wb / 2, '#ffd982');
  segment(F.at(0.45, 0.01), F.at(0.98, 0.016), wa * 0.16, wb * 0.16, 'rgba(255,230,160,0.55)');   // 달아오른 심
  for (let i = 0; i < 4; i++) {   // 불씨: 위로 떠오르며 사라진다
    const k = (t * 0.8 + i * 0.25) % 1, p = F.at(0.5 + 0.13 * i), r = p.s * 0.008 * (1 - k) + 0.6;
    ellipseAt({ x: p.x + Math.sin(t * 4 + i * 1.7) * p.s * 0.02, y: p.y - p.s * (0.05 + 0.16 * k) }, r, r, `rgba(255,214,110,${(0.9 * (1 - k)).toFixed(2)})`);
  }
}
// ===== 2026-11-12 더한 배트: 초코 막대(600) =====
// 초콜릿을 입힌 과자 막대. 손잡이 쪽 3할은 구운 과자(굵기 3.8cm, 손잡이 끝이 조금 더 구운 색, 작은 구멍 점), 그 위는 초콜릿(4.6~5cm, 끝은 둥글다).
// 초콜릿 경계에는 과자 쪽으로 흘러내린 방울 셋, 위쪽(빛 쪽)에 윤기 줄, 아래쪽에 그늘 줄. 상표 이름은 쓰지 않는다
const CHOCO = { biscuit: '#e8c07e', toast: '#c98f48', hole: 'rgba(150,95,40,0.55)', choco: '#5b3421', tipShade: '#4a2918', gloss: 'rgba(255,232,205,0.42)', shade: 'rgba(25,10,4,0.35)' };
function drawChocoBat(a, b, wa, wb, col, detail) {
  const F = batFrame(a, b, wa, wb), len = Math.hypot(b.x - a.x, b.y - a.y), H = 0.3, m = F.at(H);
  const w0 = 0.038 * F.sa, wm = 0.038 * m.s, c0 = 0.046 * m.s, c1 = 0.05 * F.sb;
  if (!detail || len < 0.5) { segment(a, m, w0, wm, CHOCO.biscuit); segment(m, b, c0, c1, col('bat')); return; }
  segment(a, m, w0, wm, gradientAlong(a, m, [[0, CHOCO.toast], [0.3, CHOCO.biscuit], [1, CHOCO.biscuit]]));
  for (const [u, o] of [[0.07, 0.3], [0.13, -0.32], [0.19, 0.24], [0.24, -0.12]]) { const r = Math.max(0.5, wm * 0.06); ellipseAt(F.at(u, o * 0.038), r, r, CHOCO.hole); }
  segment(m, b, c0, c1, gradientAlong(m, b, [[0, CHOCO.choco], [0.72, CHOCO.choco], [1, CHOCO.tipShade]]));
  const ang = Math.atan2(F.d.y, F.d.x);
  ctx.fillStyle = CHOCO.choco;
  for (const [o, L] of [[0.5, 0.022], [-0.05, 0.034], [-0.55, 0.018]]) {   // 방울: 경계에서 손잡이 쪽으로 L(m)만큼 흘러내렸다
    const lp = L * m.s, p = F.at(H - lp / len / 2, o * 0.02);
    ctx.beginPath(); ctx.ellipse(p.x, p.y, Math.max(0.6, lp / 2 + 0.006 * m.s), Math.max(0.6, 0.0085 * m.s), ang, 0, Math.PI * 2); ctx.fill();
  }
  segment(F.at(H + 0.05, 0.013), F.at(0.96, 0.017), c0 * 0.16, c1 * 0.16, CHOCO.gloss);
  segment(F.at(H + 0.04, -0.015), F.at(0.95, -0.019), c0 * 0.14, c1 * 0.14, CHOCO.shade);
}
// ===== 2026-11-23 더한 배트: 효자손(600)·고등어(600)·우산(500)·기타(1,500), 겨울 한정 붕어빵(600) =====
// 배트 모양 윤곽: u0~u1을 n칸으로 나눠 위쪽 가장자리(반폭 w(u), m)와 아래쪽 가장자리(wd(u))를 잇는 닫힌 경로. F는 batFrame
function batOutline(F, u0, u1, n, w, wd = w) {
  ctx.beginPath();
  for (let i = 0; i <= n; i++) { const u = lerp(u0, u1, i / n), p = F.at(u, w(u)); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); }
  for (let i = n; i >= 0; i--) { const u = lerp(u0, u1, i / n), p = F.at(u, -wd(u)); ctx.lineTo(p.x, p.y); }
  ctx.closePath();
}
// 배트 끝 자리 p에서 돌린 좌표로 그린다: +x는 배트 끝 쪽, +y는 위쪽(빛 쪽). f(s)의 s는 그 자리에서 1m가 몇 px인지
function atBatLocal(F, p, f) {
  const uy = F.up.x * -F.d.y + F.up.y * F.d.x;   // 위쪽이 돌린 좌표의 +y(1)인지 -y(-1)인지
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(F.d.y, F.d.x)); ctx.scale(1, uy);
  f(p.s);
  ctx.restore();
}
// 효자손: 대나무 막대(굵기 2.4cm, 마디 셋)의 끝에 손가락 넷을 오므린 작은 손이 위쪽으로 휜다
const SCRATCHER = { node: '#9c7040', groove: 'rgba(110,72,36,0.85)', shine: 'rgba(255,244,214,0.55)' };
function drawScratcherBat(a, b, wa, wb, col, detail) {
  const F = batFrame(a, b, wa, wb), len = Math.hypot(b.x - a.x, b.y - a.y), m = F.at(0.9);
  segment(a, m, 0.026 * F.sa, 0.023 * m.s, col('bat'));
  atBatLocal(F, F.at(0.955, 0.012), (s) => {
    ctx.fillStyle = col('bat'); ctx.beginPath(); ctx.ellipse(0, 0, 0.05 * s, 0.026 * s, 0.35, 0, Math.PI * 2); ctx.fill();
    if (!detail || len < 0.5) return;
    ctx.fillStyle = col('batEnd');   // 오므린 손가락 끝 넷
    for (const k of [-0.75, -0.25, 0.25, 0.75]) { ctx.beginPath(); ctx.ellipse(0.042 * s + Math.abs(k) * -0.008 * s, 0.017 * s + k * 0.016 * s, 0.009 * s, 0.0075 * s, 0.35, 0, Math.PI * 2); ctx.fill(); }
    ctx.strokeStyle = SCRATCHER.groove; ctx.lineWidth = Math.max(0.6, 0.0035 * s);
    for (const k of [-0.5, 0, 0.5]) { ctx.beginPath(); ctx.moveTo(0.012 * s, 0.006 * s + k * 0.014 * s); ctx.lineTo(0.04 * s, 0.016 * s + k * 0.017 * s); ctx.stroke(); }
  });
  if (!detail || len < 0.5) return;
  for (const u of [0.24, 0.48, 0.72]) { const p = F.at(u); ellipseAt(p, 0.008 * p.s, 0.008 * p.s, SCRATCHER.node); segment(F.at(u, 0.012), F.at(u, -0.012), 0.005 * p.s, 0.005 * p.s, SCRATCHER.node); }
  segment(F.at(0.05, 0.006), F.at(0.88, 0.006), 0.005 * F.sa, 0.005 * m.s, SCRATCHER.shine);
}
// 물고기 배트(고등어·붕어빵): 손잡이 쪽이 꼬리지느러미(손이 꼬리를 쥔다)이고 끝이 머리다. 반폭은 꼬리 자루에서 6할쯤까지 굵어지고 머리 끝으로 둥글게 준다
const FISH = {
  mackerel: { w: 0.052, fin: '#5b7f96', back: '#2f5f7e', belly: '#e3e9ec', stripe: '#13283a', line: 'rgba(255,255,255,0.5)' },
  bungeo: { w: 0.068, fin: '#c98535', crust: '#d9963f', dark: '#9a5a1c', light: 'rgba(250,214,150,0.6)', scale: 'rgba(140,78,24,0.55)' },
};
const fishHalf = (u, w) => { const t = (u - 0.13) / 0.87; return t <= 0 ? w * 0.2 : w * (t < 0.6 ? 0.2 + 0.8 * Math.sin(Math.PI / 2 * t / 0.6) : Math.sqrt(Math.max(0, 1 - ((t - 0.6) / 0.4) ** 2))); };
function drawFishBat(a, b, wa, wb, col, detail, kind) {
  const F = batFrame(a, b, wa, wb), len = Math.hypot(b.x - a.x, b.y - a.y), K = FISH[kind], W = K.w, h = (u) => fishHalf(u, W);
  const poly = (pts, color) => { ctx.fillStyle = color; ctx.beginPath(); pts.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](q.x, q.y)); ctx.closePath(); ctx.fill(); };
  poly([F.at(0.16, W * 0.2), F.at(0, W * 1.05), F.at(0.06, 0), F.at(0, -W * 1.05), F.at(0.16, -W * 0.2)], K.fin);   // 꼬리지느러미
  if (detail && len > 0.5) for (const [u, hk] of [[0.4, 0.034], [0.55, 0.028]]) poly([F.at(u - 0.05, h(u - 0.05) * 0.9), F.at(u - 0.01, h(u) + hk), F.at(u + 0.04, h(u + 0.04) * 0.9)], K.fin);   // 등지느러미
  batOutline(F, 0.13, 1, 20, h);
  ctx.fillStyle = kind === 'bungeo' ? K.crust : K.belly; ctx.fill();
  if (!detail || len < 0.5) return;
  ctx.save(); batOutline(F, 0.13, 1, 20, h); ctx.clip();
  if (kind === 'mackerel') {   // 등은 푸른 바탕에 검은 물결 줄, 배는 은빛, 옆줄 하나
    batOutline(F, 0.1, 1.02, 20, (u) => h(u) * 1.1, (u) => h(u) * -0.12); ctx.fillStyle = K.back; ctx.fill();
    ctx.strokeStyle = K.stripe; ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const u = 0.24 + i * 0.068, p0 = F.at(u, h(u) * 1.0), c1 = F.at(u - 0.025, h(u) * 0.6), p1 = F.at(u + 0.02, h(u) * 0.18);
      ctx.lineWidth = Math.max(0.8, 0.006 * p0.s); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(c1.x, c1.y, p1.x, p1.y); ctx.stroke();
    }
    segment(F.at(0.2, -W * 0.06), F.at(0.86, -W * 0.08), 0.003 * F.sa, 0.003 * F.sb, K.line);
  } else {   // 붕어빵: 가운데가 밝게 구워진 빵, 비늘 줄, 가장자리는 조금 탄 색
    batOutline(F, 0.2, 0.96, 16, (u) => h(u) * 0.62); ctx.fillStyle = K.light; ctx.fill();
    ctx.strokeStyle = K.scale; ctx.lineWidth = Math.max(0.6, 0.0035 * F.sb);
    const ang = Math.atan2(F.d.y, F.d.x);
    for (let u = 0.3; u < 0.76; u += 0.065) for (const o of [-0.55, -0.18, 0.2, 0.56]) { const p = F.at(u, h(u) * o), r = 0.012 * p.s; ctx.beginPath(); ctx.arc(p.x, p.y, r, ang + Math.PI * 0.55, ang + Math.PI * 1.45); ctx.stroke(); }
  }
  ctx.restore();
  const g = F.at(0.8);   // 아가미 선, 눈, 입
  ctx.strokeStyle = kind === 'bungeo' ? K.dark : 'rgba(20,40,55,0.6)'; ctx.lineWidth = Math.max(0.7, 0.004 * g.s);
  const g0 = F.at(0.8, h(0.8) * 0.8), g1 = F.at(0.8, -h(0.8) * 0.8), gc = F.at(0.845, 0);
  ctx.beginPath(); ctx.moveTo(g0.x, g0.y); ctx.quadraticCurveTo(gc.x, gc.y, g1.x, g1.y); ctx.stroke();
  const e = F.at(0.9, h(0.9) * 0.28), er = 0.011 * e.s;
  if (kind === 'bungeo') { ctx.beginPath(); ctx.arc(e.x, e.y, er * 1.15, 0, Math.PI * 2); ctx.stroke(); ellipseAt(e, er * 0.45, er * 0.45, K.dark); }
  else { ellipseAt(e, er, er, '#f4f1e6'); ellipseAt(e, er * 0.6, er * 0.6, '#111317'); ellipseAt({ x: e.x - er * 0.25, y: e.y - er * 0.3 }, er * 0.22, er * 0.22, '#ffffff'); }
  const m0 = F.at(0.99, -W * 0.06), m1 = F.at(0.955, -W * 0.14);
  ctx.beginPath(); ctx.moveTo(m0.x, m0.y); ctx.lineTo(m1.x, m1.y); ctx.stroke();
  if (kind === 'bungeo') { batOutline(F, 0.13, 1, 20, h); ctx.strokeStyle = K.dark; ctx.lineWidth = Math.max(0.8, 0.006 * F.sb); ctx.stroke(); }
}
// 우산: 접힌 빨간 장우산. 손잡이는 손 뒤로 내려 굽은 J, 천은 주름 셋과 흰 끈·단추, 끝에 쇠 꼭지
const UMBRELLA = { crease: 'rgba(120,20,16,0.55)', strap: '#f4f1ea', metal: '#9aa1ab', shine: 'rgba(255,210,200,0.45)' };
const umbrellaHalf = (u) => (u < 0.16 ? 0.006 : u < 0.3 ? lerp(0.008, 0.036, smooth((u - 0.16) / 0.14)) : lerp(0.036, 0.007, (u - 0.3) / 0.64));
function drawUmbrellaBat(a, b, wa, wb, col, detail) {
  const F = batFrame(a, b, wa, wb), len = Math.hypot(b.x - a.x, b.y - a.y), s0 = F.sa;
  const H = (x, y) => ({ x: a.x + (F.d.x * x + F.up.x * y) * s0, y: a.y + (F.d.y * x + F.up.y * y) * s0 });   // 손 자리에서 m(x는 끝 쪽, y는 위쪽)
  const hook = [H(0.03, 0)];
  for (let i = 0; i <= 10; i++) { const th = i / 10 * Math.PI; hook.push(H(-0.05 - 0.036 * Math.sin(th), -0.036 + 0.036 * Math.cos(th))); }
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  strokePoly(hook, 0.024 * s0, col('batEnd'));
  if (detail && len > 0.5) strokePoly(hook.slice(0, 7), 0.007 * s0, 'rgba(255,230,200,0.35)');
  ctx.restore();
  segment(F.at(0.9), b, 0.008 * F.at(0.9).s, 0.006 * F.sb, UMBRELLA.metal);
  segment(a, F.at(0.2), 0.012 * F.sa, 0.012 * F.at(0.2).s, UMBRELLA.metal);
  batOutline(F, 0.15, 0.94, 14, umbrellaHalf);
  ctx.fillStyle = col('bat'); ctx.fill();
  if (!detail || len < 0.5) return;
  ctx.strokeStyle = UMBRELLA.crease; ctx.lineWidth = Math.max(0.6, 0.003 * F.sb);
  for (const [k0, k1] of [[0.55, -0.15], [0.05, -0.65], [-0.45, 0.35]]) {   // 접힌 주름이 조금 꼬여 끝으로 모인다
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) { const u = lerp(0.3, 0.92, i / 8), p = F.at(u, umbrellaHalf(u) * lerp(k0, k1, i / 8)); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); }
    ctx.stroke();
  }
  segment(F.at(0.32, 0.6 * umbrellaHalf(0.32)), F.at(0.88, 0.5 * umbrellaHalf(0.88)), 0.004 * F.sa, 0.003 * F.sb, UMBRELLA.shine);
  const sp = F.at(0.52), sw = umbrellaHalf(0.52);
  segment(F.at(0.52, sw * 1.08), F.at(0.53, -sw * 1.08), 0.011 * sp.s, 0.011 * sp.s, UMBRELLA.strap);
  ellipseAt(F.at(0.525, sw * 0.35), 0.006 * sp.s, 0.006 * sp.s, '#c9c3b8');
}
// 기타: 손이 목(헤드 바로 아래)을 쥐고 휘두른다. 헤드(줄감개 여섯), 지판(프렛·줄), 위가 좁고 아래가 넓은 8자 몸통(가장자리가 짙은 선버스트), 울림구멍, 브리지.
// 맞는 순간에는 음표가 사방으로 튄다(BAT_BURSTS.guitar)
const GUITAR = { head: '#2b1a10', board: '#22160d', peg: '#d6d6d0', fret: 'rgba(225,222,210,0.7)', mid: '#f2b45c', edge: '#6b3410', bind: '#3a1d0a', hole: '#1a0f08', ring: '#f2d6a0', bridge: '#2a170c', string: 'rgba(248,244,230,0.85)' };
const bout = (u, c, ru, rw) => (Math.abs(u - c) < ru ? rw * Math.sqrt(1 - ((u - c) / ru) ** 2) : 0);
const guitarHalf = (u) => Math.max(bout(u, 0.6, 0.12, 0.085), bout(u, 0.83, 0.17, 0.115), 0.001);
function drawGuitarBat(a, b, wa, wb, col, detail) {
  const F = batFrame(a, b, wa, wb), len = Math.hypot(b.x - a.x, b.y - a.y), n5 = F.at(0.5);
  batOutline(F, -0.03, 0.08, 2, () => 0.027); ctx.fillStyle = GUITAR.head; ctx.fill();   // 헤드
  segment(F.at(0.07), n5, 0.03 * F.sa, 0.033 * n5.s, col('bat'));   // 목
  batOutline(F, 0.48, 1, 24, guitarHalf);
  const mid = F.at(0.78);
  if (detail && len > 0.5) {
    const g = ctx.createRadialGradient(mid.x, mid.y, 0, mid.x, mid.y, 0.16 * mid.s);
    [[0, GUITAR.mid], [0.55, col('batEnd')], [1, GUITAR.edge]].forEach(([o, c]) => g.addColorStop(o, c));
    ctx.fillStyle = g;
  } else ctx.fillStyle = col('batEnd');
  ctx.fill();
  if (!detail || len < 0.5) return;
  ctx.strokeStyle = GUITAR.bind; ctx.lineWidth = Math.max(0.8, 0.005 * mid.s); ctx.stroke();
  for (const u of [-0.005, 0.025, 0.055]) for (const e of [-1, 1]) { const p = F.at(u, e * 0.03); ellipseAt(p, 0.0065 * p.s, 0.0065 * p.s, GUITAR.peg); }
  const hole = F.at(0.64);
  ctx.strokeStyle = GUITAR.ring; ctx.lineWidth = Math.max(0.8, 0.005 * hole.s); ctx.beginPath(); ctx.arc(hole.x, hole.y, 0.04 * hole.s, 0, Math.PI * 2); ctx.stroke();
  ellipseAt(hole, 0.032 * hole.s, 0.032 * hole.s, GUITAR.hole);
  segment(F.at(0.08, 0.012), F.at(0.47, 0.012), 0.002 * F.sa, 0.002 * n5.s, GUITAR.fret);   // 지판 가장자리
  for (let i = 0; i < 7; i++) { const u = 0.1 + 0.38 * (1 - Math.pow(0.86, i + 1)) / (1 - Math.pow(0.86, 7)); segment(F.at(u, 0.014), F.at(u, -0.014), 0.0022 * F.at(u).s, 0.0022 * F.at(u).s, GUITAR.fret); }   // 프렛(헤드 쪽이 넓다)
  const br = F.at(0.885);
  segment(F.at(0.885, 0.04), F.at(0.885, -0.04), 0.013 * br.s, 0.013 * br.s, GUITAR.bridge);
  ctx.strokeStyle = GUITAR.string; ctx.lineWidth = Math.max(0.5, 0.0014 * F.sb);
  for (const o of [-0.009, -0.003, 0.003, 0.009]) { const p0 = F.at(0.04, o * 0.8), p1 = F.at(0.885, o); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); }
}
function drawBat(a, b, wa, wb, s, col, fx, detail) {
  if (fx === 'scratcher') { drawScratcherBat(a, b, wa, wb, col, detail); return; }
  if (fx === 'mackerel' || fx === 'bungeo') { drawFishBat(a, b, wa, wb, col, detail, fx); return; }
  if (fx === 'umbrella') { drawUmbrellaBat(a, b, wa, wb, col, detail); return; }
  if (fx === 'guitar') { drawGuitarBat(a, b, wa, wb, col, detail); return; }
  if (fx === 'beam') { drawBeamBat(a, b, wa, wb, col, detail, fxTime()); return; }
  if (fx === 'diamond') { drawDiamondBat(a, b, wa, wb, col, detail, fxTime()); return; }
  if (fx === 'baguette') { drawBaguetteBat(a, b, wa, wb, col, detail); return; }
  if (fx === 'choco') { drawChocoBat(a, b, wa, wb, col, detail); return; }
  if (fx === 'rainbow') { drawRainbowBat(a, b, wa, wb, col, detail, fxTime()); return; }
  if (fx === 'phoenix') { drawPhoenixBat(a, b, wa, wb, col, detail, fxTime()); return; }
  const len = Math.hypot(b.x - a.x, b.y - a.y), d = len > 0.5 ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 0, y: -1 }, n = { x: -d.y, y: d.x };
  const along = (stops) => (detail && len > 0.5 ? gradientAlong(a, b, stops) : col('bat'));
  if (fx === 'hammer') {   // 뿅망치: 노란 손잡이 끝에 배트와 직각인 빨간 머리통, 양 끝은 노란 마개, 몸통은 주름
    const c = { x: b.x - d.x * 0.03 * s, y: b.y - d.y * 0.03 * s }, hl = 0.15 * s, hr = 0.075 * s;
    segment(a, c, wa, wa * 1.15, col('bat'));
    const end = (e) => ({ x: c.x + n.x * hl * e, y: c.y + n.y * hl * e });
    segment(end(-1), end(1), hr * 2, hr * 2, col('batEnd'));
    if (!detail) return;
    ctx.strokeStyle = 'rgba(120,10,20,0.55)'; ctx.lineWidth = Math.max(1, hr * 0.16);
    for (const e of [-0.45, -0.15, 0.15, 0.45]) { const p = end(e); ctx.beginPath(); ctx.moveTo(p.x - d.x * hr * 0.9, p.y - d.y * hr * 0.9); ctx.lineTo(p.x + d.x * hr * 0.9, p.y + d.y * hr * 0.9); ctx.stroke(); }
    ctx.fillStyle = '#f7d84a';
    for (const e of [-1, 1]) { const p = end(e * 0.97); ctx.beginPath(); ctx.ellipse(p.x, p.y, hr, hr * 0.42, Math.atan2(d.y, d.x), 0, Math.PI * 2); ctx.fill(); }
    return;
  }
  if (fx === 'leek') {   // 대파: 손잡이 쪽은 흰 줄기, 끝으로 갈수록 초록, 끝에서 잎이 갈라지고 손잡이 밑으로 뿌리가 나온다
    for (const [ang, l] of [[-0.3, 0.2], [0.06, 0.25], [0.34, 0.18]]) {
      const cs = Math.cos(ang), sn = Math.sin(ang), e = { x: b.x + (d.x * cs - d.y * sn) * l * s, y: b.y + (d.x * sn + d.y * cs) * l * s };
      segment(b, e, wb * 0.85, wb * 0.2, detail ? (ang > 0 ? '#2f8a2c' : '#46a83c') : col('bat'));
    }
    segment(a, b, wa * 1.1, wb, along([[0, '#f4f1e2'], [0.42, '#eceecb'], [0.62, '#a9d46c'], [1, col('batEnd')]]));
    if (!detail) return;
    ctx.strokeStyle = '#e3d7b0'; ctx.lineWidth = Math.max(1, wa * 0.09);
    for (let i = 0; i < 6; i++) {
      const ang = Math.PI + (i - 2.5) * 0.22, cs = Math.cos(ang), sn = Math.sin(ang), r0 = wa * 0.5, r1 = wa * 0.5 + 0.05 * s * (0.7 + 0.3 * (i % 2));
      ctx.beginPath(); ctx.moveTo(a.x + (d.x * cs - d.y * sn) * r0, a.y + (d.x * sn + d.y * cs) * r0); ctx.lineTo(a.x + (d.x * cs - d.y * sn) * r1, a.y + (d.x * sn + d.y * cs) * r1); ctx.stroke();
    }
    return;
  }
  if (detail && fx === 'lightning') segment(a, b, wa * 2.4, wb * 2.4, 'rgba(110,190,255,0.22)');   // 푸른 빛
  if (detail && fx === 'ice') segment(a, b, wa * 1.8, wb * 1.8, 'rgba(190,235,255,0.25)');   // 찬 기운
  const body = fx === 'fire' ? along([[0, '#2a1610'], [0.5, col('bat')], [1, col('batEnd')]]) : fx ? along([[0, col('bat')], [1, col('batEnd')]]) : col('bat');
  segment(a, b, wa, wb, body);
  ellipseAt(b, wb / 2, wb / 2, fx && detail ? col('batEnd') : fx ? col('bat') : col('batEnd'));
  if (!detail) return;
  const t = fxTime();
  if (fx === 'fire') drawFlames(a, b, wa, wb, t);
  else if (fx === 'lightning') drawSparks(a, b, wb, t);
  else if (fx === 'ice') {   // 한쪽에 흰 결, 반짝임 셋
    const off = (u, k) => ({ x: lerp(a.x, b.x, u) + n.x * lerp(wa, wb, u) * k, y: lerp(a.y, b.y, u) + n.y * lerp(wa, wb, u) * k });
    segment(off(0.25, 0.22), off(0.95, 0.22), wa * 0.16, wb * 0.16, 'rgba(255,255,255,0.8)');
    [0.45, 0.7, 0.92].forEach((u, i) => drawSparkle(off(u, -0.15), lerp(wa, wb, u) * (0.35 + 0.45 * Math.abs(Math.sin(t * 3 + i * 2.1))), '#ffffff'));
  }
}

// 왕관(4,000코인): 헬멧은 팀 색 그대로이고 정수리에 금 왕관을 얹는다. 둥근 띠라 앞쪽 꼭짓점 다섯 중 양 끝은 비스듬해 좁게 보이고,
// 그 사이로 뒤쪽 꼭짓점이 어둡게 보인다. 꼭짓점마다 진주, 띠에는 빨강(가운데)·파랑·초록 보석. 반짝임이 띠를 따라 지나가고 보석이 번갈아 빛난다.
// (cx, cy)·rx·ry는 헬멧 돔. 작게 보이면(돔 반폭 7px 아래: 먼 주자, 상점 칸) 금 윤곽과 빨간 보석만 그린다
function drawCrown(cx, cy, rx, ry, detail, side = 1, t = fxTime()) {
  const W = rx * 0.86, yb = cy - ry * 0.64, hb = ry * 0.28, sag = ry * 0.06;   // 띠 반폭, 띠 가운데 높이, 띠 두께, 띠가 양옆으로 내려오는 정도
  const top = (x) => yb - hb / 2 - sag * (1 - (x / W) ** 2), bot = (x) => top(x) + hb, mid = (x) => top(x) + hb / 2;
  const X = [-0.93, -0.56, 0, 0.56, 0.93].map((k) => k * W), Hk = [0.52, 0.66, 0.86, 0.66, 0.52].map((k) => k * ry), small = !detail || rx < 7;
  const tipY = (j) => top(X[j]) - Hk[j];
  const gold = (y0, y1) => {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    [[0, '#fff6c8'], [0.32, '#f8d452'], [0.68, '#dc9f1f'], [1, '#93600a']].forEach(([o, c]) => g.addColorStop(o, c));
    return g;
  };
  const pearl = (x, y, r, dim) => {
    ellipseAt({ x, y }, r, r, dim ? '#cfc6b6' : '#fbf7ee');
    if (!small) { ellipseAt({ x: x + r * 0.18, y: y + r * 0.22 }, r * 0.72, r * 0.6, dim ? 'rgba(90,70,40,0.25)' : 'rgba(150,130,100,0.35)'); ellipseAt({ x: x - r * 0.32 * side, y: y - r * 0.34 }, r * 0.34, r * 0.3, '#ffffff'); }
  };
  ctx.save(); ctx.lineJoin = 'round';
  if (!small) for (const k of [-0.79, -0.3, 0.3, 0.79]) {   // 뒤쪽 꼭짓점(앞 띠에 밑동이 가린다)
    const x = k * W * 0.92, X0 = cx + x, w = W * 0.15 * Math.sqrt(1 - k * k * 0.6), y = top(x) - ry * (Math.abs(k) > 0.5 ? 0.4 : 0.52), cy1 = top(x) - (top(x) - y) * 0.45;
    ctx.beginPath(); ctx.moveTo(X0 - w, mid(x)); ctx.quadraticCurveTo(X0 - w * 0.2, cy1, X0, y); ctx.quadraticCurveTo(X0 + w * 0.2, cy1, X0 + w, mid(x)); ctx.closePath();
    ctx.fillStyle = '#b58419'; ctx.fill();
    pearl(X0, y - ry * 0.035, ry * 0.055, true);
  }
  // 앞 윤곽: 왼쪽 띠 끝 → 꼭짓점·골짜기 → 오른쪽 띠 끝 → 아래 가장자리
  ctx.beginPath(); ctx.moveTo(-W + cx, bot(-W)); ctx.lineTo(-W + cx, top(-W));
  for (let j = 0; j < 5; j++) {
    const v0 = j ? (X[j - 1] + X[j]) / 2 : -W, v1 = j < 4 ? (X[j] + X[j + 1]) / 2 : W, tx = X[j], ty = tipY(j);
    ctx.quadraticCurveTo(cx + lerp(v0, tx, 0.72), lerp(top(v0), ty, 0.3), cx + tx, ty);
    ctx.quadraticCurveTo(cx + lerp(v1, tx, 0.72), lerp(top(v1), ty, 0.3), cx + v1, top(v1));
  }
  ctx.lineTo(cx + W, bot(W)); ctx.quadraticCurveTo(cx, bot(0) - sag, cx - W, bot(-W)); ctx.closePath();
  ctx.fillStyle = small ? '#f2c230' : gold(tipY(2), bot(0)); ctx.fill();
  if (!small) { ctx.strokeStyle = 'rgba(88,52,4,0.85)'; ctx.lineWidth = Math.max(0.6, rx * 0.03); ctx.stroke(); }
  if (small) { ellipseAt({ x: cx, y: mid(0) }, hb * 0.4, hb * 0.34, '#e0283a'); ctx.restore(); return; }
  // 띠: 위 가장자리 빛, 아래 반은 그늘
  ctx.beginPath(); ctx.moveTo(cx - W, mid(-W)); ctx.quadraticCurveTo(cx, mid(0) - sag, cx + W, mid(W)); ctx.lineTo(cx + W, bot(W)); ctx.quadraticCurveTo(cx, bot(0) - sag, cx - W, bot(-W)); ctx.closePath();
  ctx.fillStyle = 'rgba(110,62,0,0.28)'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(cx - W * 0.97, top(-W) + hb * 0.14); ctx.quadraticCurveTo(cx, top(0) - sag + hb * 0.14, cx + W * 0.97, top(W) + hb * 0.14);
  ctx.strokeStyle = 'rgba(255,248,205,0.85)'; ctx.lineWidth = Math.max(0.6, hb * 0.1); ctx.stroke();
  for (let j = 0; j < 5; j++) pearl(cx + X[j], tipY(j) - ry * 0.045, ry * (j === 2 ? 0.085 : 0.068));
  // 보석: 가운데 빨강(마름모), 양옆 파랑·초록. 둥근 띠라 옆 보석은 가로로 좁다. 하이라이트가 번갈아 반짝인다
  [[0, '#e0283a', '#8e0d1c', 0.46], [-0.52 * side, '#2f6cf0', '#132f86', 0.34], [0.52 * side, '#27b85a', '#0d5a2a', 0.34]].forEach(([k, c, dk, r], i) => {
    const x = cx + k * W, y = mid(k * W), rw = hb * r * Math.sqrt(1 - k * k), rh = hb * r, glint = Math.max(0, Math.sin(t * 2.6 + i * 2.1));
    ctx.beginPath();
    if (i === 0) { ctx.moveTo(x, y - rh * 1.15); ctx.lineTo(x + rw, y); ctx.lineTo(x, y + rh * 1.15); ctx.lineTo(x - rw, y); ctx.closePath(); } else ctx.ellipse(x, y, rw, rh, 0, 0, Math.PI * 2);
    ctx.fillStyle = c; ctx.fill(); ctx.strokeStyle = dk; ctx.lineWidth = Math.max(0.5, rh * 0.18); ctx.stroke();
    ellipseAt({ x: x - rw * 0.3 * side, y: y - rh * 0.35 }, rw * 0.32, rh * 0.26, `rgba(255,255,255,${(0.55 + 0.45 * glint).toFixed(2)})`);
    if (glint > 0.92) drawSparkle({ x: x - rw * 0.3 * side, y: y - rh * 0.35 }, rh * 1.6 * (glint - 0.9) * 10, 'rgba(255,255,255,0.9)');
  });
  const u = (t * 0.42) % 1.5;   // 반짝임이 띠 위를 왼쪽에서 오른쪽으로 지나간다(3.6초마다)
  if (u < 1) { const x = lerp(-W * 0.85, W * 0.85, u); drawSparkle({ x: cx + x, y: top(x) + hb * 0.2 }, hb * 1.3 * Math.sin(Math.PI * u), 'rgba(255,255,255,0.95)'); }
  ctx.restore();
}

// 우주인 헬멧(3,000코인): 보통 헬멧보다 큰 둥근 흰 돔(위에서 빛, 아래 그늘), 얼굴 쪽 금빛 반사 바이저, 양옆 조명 상자, 목의 금속 고리, 정수리 안테나 끝 불빛이 깜빡인다.
// 바이저는 돔 위의 큰 타원 영역(가로 ±88도·세로 ±40도)을 얼굴 방향으로 돌려 그리고, 돔 뒤로 넘어간 부분은 돔 가장자리에 붙인다.
// 그래서 뒤에서 보는 타자는 얼굴이 돌아간 쪽 가장자리에 금빛 초승달로 보이고, 앞에서 보면(상점 칸, 홈으로 들어오는 주자) 바이저가 다 보인다.
// face는 얼굴이 카메라를 보는 정도(1 정면, -1 뒤), fd는 얼굴이 화면 어느 쪽(±1)으로 돌았는지. 작게 보이면 돔·바이저·불빛만
function drawAstroHelmet(h, s, face, fd, detail, side, t) {
  const R = 0.17 * s, cx = h.x, cy = h.y - 0.015 * s, lw = Math.max(0.6, 0.012 * s), small = !detail || R < 8;
  const phi = Math.acos(clamp(face, -1, 1)), lx = -side * 0.3;   // 빛은 위·타석 반대쪽에서
  const onDome = (th, el) => ({ x: cx + fd * R * Math.cos(el) * Math.sin(clamp(th, -Math.PI / 2, Math.PI / 2)), y: cy - R * Math.sin(el) });
  const region = (ah, av, ec, n = small ? 12 : 22) => {   // 얼굴 방향 둘레의 타원 영역(뒤로 넘어간 점은 돔 가장자리로)
    ctx.beginPath();
    for (let i = 0; i <= n; i++) { const ps = i / n * Math.PI * 2, p = onDome(phi + ah * Math.cos(ps), ec + av * Math.sin(ps)); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); }
    ctx.closePath();
  };
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (!small) {
    const g = ctx.createLinearGradient(cx - R * 0.62, 0, cx + R * 0.62, 0);   // 목 고리(위 반은 돔에 가린다)
    [[0, '#39414d'], [0.32, '#c7cfda'], [0.55, '#7a8494'], [1, '#2c323b']].forEach(([o, c]) => g.addColorStop(o, c));
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy + R * 0.86, R * 0.62, R * 0.17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
  }
  const ab = { x: cx + fd * 0.34 * R, y: cy - 0.93 * R }, at = { x: ab.x + fd * 0.14 * R, y: ab.y - 0.5 * R };   // 안테나: 정수리에서 얼굴 쪽(준비 자세의 배트가 반대쪽 위를 가린다)
  ctx.strokeStyle = '#8d96a6'; ctx.lineWidth = Math.max(0.8, 0.035 * R); ctx.beginPath(); ctx.moveTo(ab.x, ab.y + 0.1 * R); ctx.lineTo(at.x, at.y); ctx.stroke();
  if (!small) for (const e of [-1, 1]) {   // 관자놀이의 조명 상자: 돔 양옆으로 튀어나와(안쪽 반은 돔에 가린다) 뒤에서도 우주복 헬멧 윤곽이 된다
    const x = cx + e * R * 0.97, y = cy - 0.06 * R;
    roundRect(x - 0.11 * R, y - 0.15 * R, 0.22 * R, 0.3 * R, 0.06 * R); ctx.fillStyle = '#aab3c0'; ctx.fill(); ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
    if (e === fd) ellipseAt({ x: x + e * 0.03 * R, y: y - 0.04 * R }, 0.05 * R, 0.05 * R, '#ffe9a8');   // 얼굴 쪽 상자 앞의 등
  }
  const dg = ctx.createRadialGradient(cx + lx * R, cy - 0.45 * R, 0.05 * R, cx, cy, R * 1.05);   // 돔
  [[0, '#ffffff'], [0.45, '#eef1f6'], [0.8, '#c3cbd7'], [1, '#97a1b1']].forEach(([o, c]) => dg.addColorStop(o, c));
  ctx.fillStyle = small ? '#eef1f6' : dg; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
  const AH = 88 * DEG, AV = 40 * DEG, E0 = -0.12;
  if (!small && Math.cos(phi + Math.PI) > 0.05) {   // 뒤에서 보이면 돔 뒤 가운데 세로 이음선과 작은 장치(둥근 공으로 읽히고 앞뒤가 보인다)
    const thb = phi - Math.PI, sq = Math.cos(thb);
    ctx.beginPath();
    for (let i = 0; i <= 10; i++) { const p = onDome(thb, lerp(-0.85, 1.35, i / 10)); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); }
    ctx.strokeStyle = 'rgba(110,122,142,0.5)'; ctx.lineWidth = lw; ctx.stroke();
    const p = onDome(thb, 0.2), bw = 0.16 * R * sq, bh = 0.1 * R;
    roundRect(p.x - bw, p.y - bh, bw * 2, bh * 2, bh * 0.5); ctx.fillStyle = '#4c5666'; ctx.fill();
    ellipseAt({ x: p.x + bw * 0.45, y: p.y }, 0.03 * R, 0.03 * R, Math.sin(t * 3) > 0 ? '#5dff9a' : '#1f6b3f');
  }
  if (!small) { region(AH + 0.13, AV + 0.13, E0); ctx.fillStyle = '#d7dce4'; ctx.fill(); ctx.strokeStyle = 'rgba(70,80,96,0.55)'; ctx.lineWidth = lw; ctx.stroke(); }   // 바이저 테
  const vg = ctx.createLinearGradient(0, cy - R * 0.62, 0, cy + R * 0.55);   // 금빛 바이저
  [[0, '#fff1b5'], [0.28, '#f2c24c'], [0.55, '#c9871c'], [0.8, '#8a5310'], [1, '#583306']].forEach(([o, c]) => vg.addColorStop(o, c));
  region(AH, AV, E0); ctx.fillStyle = small ? '#e0a62c' : vg; ctx.fill();
  if (!small) {
    region(AH * 0.86, AV * 0.3, E0 + AV * 0.5); ctx.fillStyle = 'rgba(255,252,230,0.4)'; ctx.fill();   // 위쪽에 비친 하늘·조명
    ctx.beginPath();   // 둥근 반사 줄
    for (let i = 0; i <= 6; i++) { const p = onDome(phi - AH * lerp(0.75, 0.15, i / 6), E0 + AV * lerp(0.35, 0.62, Math.sin(Math.PI * i / 6))); ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y); }
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = Math.max(0.8, 0.045 * R); ctx.stroke();
    ellipseAt({ x: cx + lx * R * 1.1, y: cy - 0.62 * R }, 0.24 * R, 0.11 * R, 'rgba(255,255,255,0.85)');   // 돔 위 하이라이트
  }
  const blink = Math.max(0, 1 - (t % 1.2) / 0.3);   // 안테나 불빛: 1.2초마다 번쩍
  if (!small) {
    ctx.globalCompositeOperation = 'lighter';
    const hg = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, 0.2 * R);
    hg.addColorStop(0, `rgba(255,90,80,${(0.8 * blink).toFixed(2)})`); hg.addColorStop(1, 'rgba(255,40,40,0)');
    ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(at.x, at.y, 0.2 * R, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }
  ellipseAt(at, Math.max(0.8, 0.055 * R), Math.max(0.8, 0.055 * R), blink > 0.05 ? `rgb(255,${Math.round(90 + 140 * blink)},${Math.round(80 + 140 * blink)})` : '#9b1c1c');
  ctx.restore();
}

// 헬멧: h는 머리 가운데(화면), s는 머리 자리에서 1m가 몇 px인지, brim은 챙(없으면 안 그림). 타자는 투수 쪽을 봐서 뒤통수가 보인다.
// 동물 헬멧은 귀·갈기·가시를 헬멧보다 먼저(뒤에) 그리고, 무늬는 헬멧 위에 그린다. side는 좌타면 -1(빛 받는 쪽만 뒤집힌다).
// face는 얼굴이 카메라를 보는 정도(1 정면, -1 뒤. 우주인 헬멧의 바이저만 쓴다). 상점 칸은 정면(1)
function drawHelmet(h, s, brim, col, fx, detail, side = 1, face = 1) {
  if (fx === 'astro') { drawAstroHelmet(h, s, face, brim ? Math.sign(brim.x - h.x) || side : side, detail, side, fxTime()); return; }
  if (fx === 'santa') { drawSantaHat(h, s, col('helmet'), detail, side); return; }
  const c = col('helmet'), rx = 0.13 * s, ry = 0.125 * s, deco = (color) => (detail ? color : c);
  if (fx === 'rabbit') for (const e of [-1, 1]) {   // 긴 귀
    ctx.save(); ctx.translate(h.x + e * 0.06 * s, h.y - 0.19 * s); ctx.rotate(e * 0.2);
    ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, 0.036 * s, 0.11 * s, 0, 0, Math.PI * 2); ctx.fill();
    if (detail) { ctx.fillStyle = '#f2a6b8'; ctx.beginPath(); ctx.ellipse(0, 0.01 * s, 0.017 * s, 0.075 * s, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  if (fx === 'lion') for (let i = 0; i < 16; i++) {   // 갈기
    const a = i / 16 * Math.PI * 2;
    ellipseAt({ x: h.x + Math.cos(a) * rx * 1.05, y: h.y + Math.sin(a) * ry * 1.05 }, 0.05 * s, 0.05 * s, deco(i % 2 ? '#b8692a' : '#cf8a3a'));
  }
  if (fx === 'bear' || fx === 'tiger' || fx === 'lion' || fx === 'panda') for (const e of [-1, 1]) {   // 둥근 귀(판다는 검정)
    const p = { x: h.x + e * 0.095 * s, y: h.y - 0.088 * s }, r = (fx === 'lion' ? 0.036 : fx === 'tiger' ? 0.044 : fx === 'panda' ? 0.046 : 0.05) * s;
    ellipseAt(p, r, r, fx === 'panda' ? deco('#1c1c21') : c);
    if (detail && fx === 'bear') ellipseAt({ x: p.x - e * 0.008 * s, y: p.y + 0.006 * s }, r * 0.5, r * 0.5, '#a8744a');
    if (detail && fx === 'tiger') {   // 호랑이 귀 뒤에는 흰 점이 있다
      ctx.lineWidth = Math.max(1, 0.008 * s); ctx.strokeStyle = '#1d1410'; ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.9, 0, Math.PI * 2); ctx.stroke();
      ellipseAt({ x: p.x, y: p.y + 0.004 * s }, r * 0.42, r * 0.42, '#ffffff');
    }
  }
  if (fx === 'cat') for (const e of [-1, 1]) {   // 고양이: 바깥으로 조금 기운 뾰족한 귀(안쪽은 분홍)
    const b1 = { x: h.x + e * 0.058 * s, y: h.y - 0.112 * s }, b2 = { x: h.x + e * 0.122 * s, y: h.y - 0.046 * s }, tip = { x: h.x + e * 0.122 * s, y: h.y - 0.19 * s };
    const tri = (k, dy, color) => {
      const m = { x: (b1.x + b2.x + tip.x) / 3, y: (b1.y + b2.y + tip.y) / 3 + dy }, at = (p) => ({ x: m.x + (p.x - m.x) * k, y: m.y + (p.y - m.y) * k });
      const [p1, p2, p3] = [b1, tip, b2].map(at);
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y); ctx.closePath(); ctx.fill();
    };
    tri(1, 0, c);
    if (detail) tri(0.52, 0.012 * s, '#f2a0ae');
  }
  if (fx === 'dino') for (let i = 0; i < 5; i++) {   // 머리 위 가시
    const a = (-150 + i * 30) * DEG, ca = Math.cos(a), sa = Math.sin(a), bw = 0.032 * s;
    const base = { x: h.x + ca * rx * 0.88, y: h.y + sa * ry * 0.88 }, tip = { x: h.x + ca * (rx + 0.075 * s), y: h.y + sa * (ry + 0.075 * s) };
    ctx.fillStyle = deco('#f0a830'); ctx.beginPath();
    ctx.moveTo(base.x + sa * bw, base.y - ca * bw); ctx.lineTo(tip.x, tip.y); ctx.lineTo(base.x - sa * bw, base.y + ca * bw);
    ctx.closePath(); ctx.fill();
  }
  if (brim) ellipseAt(brim, 0.1 * brim.s, 0.035 * brim.s, c);
  ellipseAt(h, rx, ry, c);
  if (!detail) return;
  if (fx === 'tiger' || fx === 'turtle' || fx === 'dino' || fx === 'cat') {
    ctx.save(); ctx.beginPath(); ctx.ellipse(h.x, h.y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
    if (fx === 'tiger') {   // 양옆에서 들어오는 줄무늬와 정수리 줄무늬
      for (const e of [-1, 1]) for (const yo of [-0.06, 0, 0.06]) segment({ x: h.x + e * rx, y: h.y + yo * s }, { x: h.x + e * rx * 0.42, y: h.y + (yo + 0.012) * s }, 0.026 * s, 0.004 * s, '#1d1410');
      for (const e of [-1, 1]) segment({ x: h.x + e * 0.03 * s, y: h.y - ry }, { x: h.x + e * 0.018 * s, y: h.y - ry * 0.5 }, 0.022 * s, 0.004 * s, '#1d1410');
    } else if (fx === 'cat') {   // 고양이(치즈 태비): 정수리 줄 셋과 양옆 짧은 줄 둘. 호랑이보다 적고 옅은 주황 갈색
      for (const xo of [-0.036, 0, 0.036]) segment({ x: h.x + xo * s, y: h.y - ry }, { x: h.x + xo * 0.75 * s, y: h.y - ry * (xo ? 0.52 : 0.42) }, 0.019 * s, 0.004 * s, '#c56b22');
      for (const e of [-1, 1]) for (const yo of [-0.015, 0.04]) segment({ x: h.x + e * rx, y: h.y + yo * s }, { x: h.x + e * rx * 0.6, y: h.y + (yo + 0.01) * s }, 0.018 * s, 0.004 * s, '#c56b22');
    } else if (fx === 'turtle') {   // 등딱지: 가운데 육각형과 바깥으로 뻗는 금
      const cx = h.x, cy = h.y - 0.01 * s, R = 0.055 * s, vs = Array.from({ length: 6 }, (_, i) => ({ x: cx + Math.cos((i * 60 + 30) * DEG) * R, y: cy + Math.sin((i * 60 + 30) * DEG) * R }));
      ctx.lineWidth = Math.max(1, 0.012 * s); ctx.strokeStyle = '#24502a';
      ctx.beginPath(); vs.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y))); ctx.closePath();
      ctx.fillStyle = '#76b65f'; ctx.fill(); ctx.stroke();
      for (const v of vs) { ctx.beginPath(); ctx.moveTo(v.x, v.y); ctx.lineTo(cx + (v.x - cx) * 4, cy + (v.y - cy) * 4); ctx.stroke(); }
    } else {   // 공룡: 밝은 점무늬
      for (const [x, y, r] of [[-0.05, 0.02, 0.022], [0.045, -0.03, 0.018], [0.02, 0.06, 0.015]]) ellipseAt({ x: h.x + x * s, y: h.y + y * s }, r * s, r * s, '#8fd27a');
    }
    ctx.restore();
  }
  ellipseAt({ x: h.x - side * 0.04 * s, y: h.y - 0.06 * s }, 0.045 * s, 0.025 * s, 'rgba(255,255,255,0.28)');
  if (fx === 'panda') {   // 판다 눈 둘레: 얼굴 쪽(챙 쪽) 아래의 비스듬한 검은 타원 둘. face대로 머리를 돌려 옆에서는 하나만, 뒤에서는 안 보인다
    const fd = brim ? Math.sign(brim.x - h.x) || side : side, phi = fd * Math.acos(clamp(face, -1, 1));
    for (const e of [-1, 1]) {
      const a = phi + e * 0.45, see = Math.cos(a);
      if (see < 0.12) continue;
      const p = { x: h.x + Math.sin(a) * rx * 0.86, y: h.y + 0.04 * s };
      ctx.fillStyle = '#1c1c21'; ctx.beginPath(); ctx.ellipse(p.x, p.y, 0.03 * s * see, 0.024 * s, -e * 0.5 * see, 0, Math.PI * 2); ctx.fill();
      ellipseAt({ x: p.x + Math.sin(a) * 0.004 * s, y: p.y - 0.003 * s }, 0.009 * s * see, 0.009 * s, '#ffffff');
    }
  }
  if (fx === 'penguin') drawPenguinFace(h, s, rx, ry, brim ? Math.sign(brim.x - h.x) || side : side, face);
  if (fx === 'crown') drawCrown(h.x, h.y, rx, ry, detail, side);
  else if (fx === 'halo') drawHalo(h.x, h.y, rx, ry, detail);
  else if (fx === 'rudolph') drawAntlers(h.x, h.y, rx, ry, detail, face);
}
// ===== 2026-11-23 더한 헬멧(겨울 한정): 산타 모자(800)·루돌프 뿔(800) =====
// 산타 모자: 천 모자라 챙과 광택이 없다. 빨간 고깔이 정수리에서 타석 반대쪽으로 접혀 내려오고 끝에 흰 방울, 아래 둘레에 흰 털. 작게 보이면 바탕·고깔·방울만.
// FUR(흰 털 색)는 산타 옷의 밑단·소매 끝·깃도 같이 쓴다
const FUR = { fur: '#f6f4ee', furShade: 'rgba(150,145,140,0.35)', fold: 'rgba(70,0,10,0.24)' };
function furArc(cx, cy, rx, ry, w, detail) {   // 아래로 처진 흰 털 띠(타원 아래 호), 크게 보이면 둘레를 보송한 알갱이로
  ctx.save(); ctx.lineCap = 'round';
  ctx.strokeStyle = FUR.fur; ctx.lineWidth = w; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
  if (detail && w > 4) for (let i = 0; i <= 10; i++) {
    const a = lerp(0.1, 0.9, i / 10) * Math.PI, e = i % 2 ? 1 : -1, p = { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry + e * w * 0.38 };
    ellipseAt(p, w * 0.24, w * 0.22, i % 3 ? FUR.fur : '#e9e6df');
  }
  ctx.restore();
}
function drawSantaHat(h, s, c, detail, side) {
  const rx = 0.13 * s, ry = 0.125 * s, fl = -side, X = (k) => h.x + fl * k * rx, Y = (k) => h.y - k * ry;
  ellipseAt(h, rx, ry, c);
  ctx.fillStyle = c; ctx.beginPath();
  ctx.moveTo(X(-0.95), Y(0.1)); ctx.quadraticCurveTo(X(-0.75), Y(1.35), X(0.15), Y(1.62));
  ctx.quadraticCurveTo(X(0.95), Y(1.8), X(1.28), Y(0.95)); ctx.quadraticCurveTo(X(0.75), Y(1.05), X(0.95), Y(0.1));
  ctx.closePath(); ctx.fill();
  if (detail) { ctx.fillStyle = FUR.fold; ctx.beginPath(); ctx.moveTo(X(0.15), Y(1.62)); ctx.quadraticCurveTo(X(0.95), Y(1.8), X(1.28), Y(0.95)); ctx.quadraticCurveTo(X(0.72), Y(1.28), X(0.15), Y(1.62)); ctx.fill(); }
  furArc(h.x, h.y + ry * 0.32, rx * 1.0, ry * 0.62, 0.06 * s, detail);
  const pp = { x: X(1.28), y: Y(0.95) }, pr = 0.045 * s;
  ellipseAt(pp, pr, pr, FUR.fur);
  if (detail) { ellipseAt({ x: pp.x + pr * 0.25, y: pp.y + pr * 0.3 }, pr * 0.6, pr * 0.45, FUR.furShade); ellipseAt({ x: pp.x - pr * 0.3, y: pp.y - pr * 0.3 }, pr * 0.35, pr * 0.3, '#ffffff'); }
}
// 루돌프 뿔: 팀 색 헬멧은 그대로 두고 위로 갈색 뿔 둘(굵은 줄기에서 가지 셋)과 옆으로 누운 귀. 얼굴이 보이면(상점 칸, 앞에서 본 주자) 빨간 코가 숨 쉬듯 빛난다.
// (cx, cy)·rx·ry는 헬멧 돔. 작게 보이면 줄기만
const ANTLER = { horn: '#7b4d27', light: 'rgba(214,160,104,0.7)', ear: '#8a5a32', earIn: '#e8b48c', nose: '#e8232e' };
function drawAntlers(cx, cy, rx, ry, detail, face = -1, t = fxTime()) {
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const w = Math.max(1, rx * 0.15);
  for (const e of [-1, 1]) {
    const P = (u, v) => ({ x: cx + e * u * rx, y: cy - v * ry }), p0 = P(0.4, 0.78), p1 = P(0.5, 1.6), p2 = P(1.0, 2.05);
    const B = (k) => ({ x: (1 - k) ** 2 * p0.x + 2 * (1 - k) * k * p1.x + k * k * p2.x, y: (1 - k) ** 2 * p0.y + 2 * (1 - k) * k * p1.y + k * k * p2.y });
    if (detail) {   // 귀: 뿔 밑에서 옆으로 눕는다
      ctx.save(); ctx.translate(cx + e * rx * 0.98, cy - ry * 0.4); ctx.rotate(-e * 0.45);
      ctx.fillStyle = ANTLER.ear; ctx.beginPath(); ctx.ellipse(e * rx * 0.12, 0, rx * 0.3, ry * 0.13, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = ANTLER.earIn; ctx.beginPath(); ctx.ellipse(e * rx * 0.14, 0, rx * 0.18, ry * 0.06, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = ANTLER.horn; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y); ctx.stroke();
    if (!detail) continue;
    for (const [k, u, v, kw] of [[0.22, 0.95, 1.18, 0.75], [0.48, 0.25, 1.9, 0.8], [0.76, 0.62, 2.25, 0.7]]) { const q = B(k), tip = P(u, v); ctx.lineWidth = w * kw; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(tip.x, tip.y); ctx.stroke(); }
    ctx.strokeStyle = ANTLER.light; ctx.lineWidth = Math.max(0.6, w * 0.3);
    ctx.beginPath(); ctx.moveTo(p0.x - e * w * 0.2, p0.y); ctx.quadraticCurveTo(p1.x - e * w * 0.2, p1.y, p2.x - e * w * 0.1, p2.y); ctx.stroke();
  }
  if (face > 0.35) {   // 빨간 코
    const n = { x: cx, y: cy + ry * 0.92 }, r = rx * 0.17, glow = 0.5 + 0.5 * Math.sin(t * 3);
    ctx.globalCompositeOperation = 'lighter';
    radialGlow(n, r * 2.6, [[0, `rgba(255,70,60,${(0.35 + 0.3 * glow).toFixed(3)})`], [1, 'rgba(255,30,30,0)']]);
    ctx.globalCompositeOperation = 'source-over';
    ellipseAt(n, r, r, ANTLER.nose);
    if (detail) ellipseAt({ x: n.x - r * 0.35, y: n.y - r * 0.35 }, r * 0.3, r * 0.25, 'rgba(255,255,255,0.85)');
  }
  ctx.restore();
}
// 천사 헬멧(7,000코인, 2026-11-10): 헬멧은 팀 색 그대로이고 머리 위에 금빛 후광 고리가 떠서 천천히 위아래로 흔들린다(왕관처럼 헬멧 위에 얹는다).
// 고리는 조금 내려다본 납작한 타원이고, 둘레에 은은한 빛(더하기 합성)과 위 가장자리 밝은 줄, 빛 한 점이 고리를 따라 돈다. 작게 보이면(돔 반폭 7px 아래) 금 고리만
function drawHalo(cx, cy, rx, ry, detail, t = fxTime()) {
  const y = cy - ry * 1.5 + ry * 0.07 * Math.sin(t * 2.2), RX = rx * 0.82, RY = ry * 0.22, w = Math.max(1, ry * 0.12), fine = detail && rx >= 7;
  const ring = (dy, a0 = 0, a1 = Math.PI * 2) => { ctx.beginPath(); ctx.ellipse(cx, y + dy, RX, RY, 0, a0, a1); ctx.stroke(); };
  ctx.save();
  if (fine) { ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = `rgba(255,214,110,${(0.22 + 0.08 * Math.sin(t * 3)).toFixed(3)})`; ctx.lineWidth = w * 3.2; ring(0); ctx.globalCompositeOperation = 'source-over'; }
  ctx.strokeStyle = '#e8b52c'; ctx.lineWidth = w; ring(0);
  if (fine) {
    ctx.strokeStyle = '#fff3bf'; ctx.lineWidth = Math.max(0.6, w * 0.35); ring(-w * 0.15, Math.PI * 1.08, Math.PI * 1.92);
    const a = t * 1.7;
    drawSparkle({ x: cx + Math.cos(a) * RX, y: y + Math.sin(a) * RY }, w * (1.6 + 0.6 * Math.sin(t * 5)), 'rgba(255,255,240,0.95)');
  }
  ctx.restore();
}
// 펭귄 헬멧(500코인, 2026-11-12): 까만 머리 아래쪽에 흰 얼굴(볼 둘이 이어져 가운데 위가 조금 파인 모양), 까만 눈 둘, 노란 부리.
// 판다처럼 face대로 머리를 돌려(fd는 얼굴 쪽) 옆에서는 한쪽 볼·눈과 옆으로 내민 부리만, 뒤에서는 안 보인다. 흰 얼굴은 헬멧 돔 안으로 자르고 부리는 밖으로 나와도 된다
function drawPenguinFace(h, s, rx, ry, fd, face) {
  const phi = fd * Math.acos(clamp(face, -1, 1)), sp = Math.sin(phi), see = Math.cos(phi);
  if (see < -0.2) return;
  ctx.save(); ctx.beginPath(); ctx.ellipse(h.x, h.y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#f6f6f1'; ctx.beginPath();
  for (const e of [-1, 1]) {
    const a = phi + e * 0.5, c = Math.cos(a), x = h.x + Math.sin(a) * rx * 0.62, y = h.y + 0.035 * s, w = 0.062 * s * c;
    if (c < 0.05) continue;
    ctx.moveTo(x + w, y); ctx.ellipse(x, y, w, 0.07 * s, 0, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();
  for (const e of [-1, 1]) {
    const a = phi + e * 0.38, c = Math.cos(a);
    if (c < 0.15) continue;
    const p = { x: h.x + Math.sin(a) * rx * 0.8, y: h.y + 0.012 * s };
    ellipseAt(p, 0.016 * s * c, 0.02 * s, '#16171b');
    ellipseAt({ x: p.x - 0.004 * s * c, y: p.y - 0.006 * s }, 0.0055 * s * c, 0.0055 * s, '#ffffff');
  }
  if (see < -0.1) return;
  const b = { x: h.x + sp * rx * 0.66, y: h.y + 0.05 * s }, d = n2(sp, 0.35 + 0.65 * Math.max(0, see)), L = (0.03 + 0.04 * Math.abs(sp)) * s, w = 0.02 * s;
  ctx.fillStyle = '#f5b31c'; ctx.beginPath();
  ctx.moveTo(b.x - d.y * w, b.y + d.x * w); ctx.lineTo(b.x + d.x * L, b.y + d.y * L); ctx.lineTo(b.x + d.y * w, b.y - d.x * w); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#c07a0c'; ctx.lineWidth = Math.max(0.6, 0.004 * s);
  ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x + d.x * L * 0.8, b.y + d.y * L * 0.8); ctx.stroke();
}

// 신발: f는 발(화면), s는 발 자리에서 1m가 몇 px인지, front는 발끝 쪽(+1이면 화면 오른쪽).
// act는 뛸 때 효과가 나는 신발(로켓 부츠·번개 운동화)만 받는다: { v 빠르기(m/s), age 이 발을 디딘 뒤 초, n 걸음 번호, back 화면에서 발 뒤쪽(단위),
// fore 그 뒤쪽이 화면에 누운 정도(0이면 카메라 쪽), up 정강이 쪽(단위), seed 왼발 0·오른발 1 }
function drawShoe(f, s, front, col, fx, detail, act = null) {
  const c = col('shoe'), x = f.x + front * 0.05 * s, y = f.y;
  if (!fx) { ellipseAt({ x, y }, 0.12 * s, 0.045 * s, c); return; }
  if (fx === 'rocket') { drawRocketBoot(f, s, front, c, detail, act); return; }
  if (fx === 'bolt') { drawBoltShoe(f, s, front, c, detail, act); return; }
  if (fx === 'duck') {   // 오리발: 발끝으로 넓어지는 긴 물갈퀴, 끝은 물결 모양
    const hx = x - front * 0.07 * s, tx = x + front * 0.16 * s;
    ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(hx, y - 0.035 * s);
    ctx.quadraticCurveTo(x, y - 0.045 * s, tx, y - 0.05 * s);
    for (let i = 0; i < 3; i++) { const y0 = y - 0.05 * s + i * 0.033 * s; ctx.quadraticCurveTo(tx + front * 0.028 * s, y0 + 0.0165 * s, tx, y0 + 0.033 * s); }
    ctx.quadraticCurveTo(x, y + 0.05 * s, hx, y + 0.035 * s);
    ctx.quadraticCurveTo(hx - front * 0.03 * s, y, hx, y - 0.035 * s);
    ctx.closePath(); ctx.fill();
    if (detail) {
      ctx.strokeStyle = '#c9700f'; ctx.lineWidth = Math.max(1, 0.008 * s);
      for (const yo of [-0.017, 0.016]) { ctx.beginPath(); ctx.moveTo(x - front * 0.02 * s, y); ctx.lineTo(tx - front * 0.005 * s, y + yo * s); ctx.stroke(); }
    }
    return;
  }
  if (fx === 'furboot') {   // 털부츠(2026-11-23, 겨울 한정): 발목을 덮는 갈색 부츠, 위 둘레에 흰 털, 짙은 고무창. 작게 보이면 몸통과 털 띠만
    const bx = x - front * 0.05 * s, top = y - 0.135 * s, bw = 0.12 * s;
    ellipseAt({ x, y: y + 0.022 * s }, 0.128 * s, 0.04 * s, '#3a2a1e');
    roundRect(bx - bw / 2, top, bw, 0.13 * s, 0.03 * s); ctx.fillStyle = c; ctx.fill();
    ellipseAt({ x, y }, 0.125 * s, 0.05 * s, c);
    if (detail) {
      segment({ x: bx - bw * 0.42, y: top + 0.08 * s }, { x: x + front * 0.1 * s, y: y - 0.01 * s }, 0.012 * s, 0.006 * s, 'rgba(255,235,205,0.22)');
      ctx.strokeStyle = 'rgba(70,45,25,0.5)'; ctx.lineWidth = Math.max(0.6, 0.004 * s); ctx.setLineDash([0.008 * s, 0.006 * s]);
      ctx.beginPath(); ctx.ellipse(x + front * 0.07 * s, y - 0.004 * s, 0.045 * s, 0.03 * s, 0, front > 0 ? -Math.PI / 2 : Math.PI / 2, front > 0 ? Math.PI / 2 : Math.PI * 1.5); ctx.stroke(); ctx.setLineDash([]);
    }
    for (let i = 0; i < 4; i++) ellipseAt({ x: bx - bw * 0.42 + i * bw * 0.28, y: top + 0.004 * s + (i % 2) * 0.006 * s }, 0.028 * s, 0.024 * s, i % 2 ? '#efebe3' : '#f8f6f1');
    return;
  }
  const rx = 0.13 * s, ry = (fx === 'rabbit' ? 0.06 : 0.055) * s;
  if (fx === 'rabbit') for (const [xo, tilt] of [[0.025, -0.15], [0.065, 0.25]]) {   // 발등에 선 작은 귀
    ctx.save(); ctx.translate(x + front * xo * s, y - ry * 1.2); ctx.rotate(front * tilt);
    ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(0, 0, 0.016 * s, 0.042 * s, 0, 0, Math.PI * 2); ctx.fill();
    if (detail) { ctx.fillStyle = '#f2a6b8'; ctx.beginPath(); ctx.ellipse(0, 0.004 * s, 0.007 * s, 0.028 * s, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  if (fx === 'dino' && detail) for (const yo of [-0.03, 0, 0.03]) {   // 하얀 발톱 셋
    const bx = x + front * rx * 0.85, by = y + yo * s;
    ctx.fillStyle = '#f4f1e6'; ctx.beginPath(); ctx.moveTo(bx, by - 0.012 * s); ctx.lineTo(bx + front * 0.045 * s, by); ctx.lineTo(bx, by + 0.012 * s); ctx.closePath(); ctx.fill();
  }
  if (fx === 'cat') for (const xo of [-0.012, 0.045]) {   // 고양이(2026-11-12): 발등에 선 뾰족한 귀 둘(안쪽은 분홍). 밑동은 신발에 가린다
    const bx = x + front * xo * s, by = y - ry * 0.55, hw = 0.022 * s, h = 0.075 * s, tip = { x: bx + front * 0.008 * s, y: by - h };
    ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(bx - hw, by); ctx.lineTo(tip.x, tip.y); ctx.lineTo(bx + hw, by); ctx.closePath(); ctx.fill();
    if (detail) { ctx.fillStyle = '#f2a0ae'; ctx.beginPath(); ctx.moveTo(bx - hw * 0.5, by - h * 0.25); ctx.lineTo(tip.x - front * 0.002 * s, tip.y + h * 0.3); ctx.lineTo(bx + hw * 0.5, by - h * 0.25); ctx.closePath(); ctx.fill(); }
  }
  if (fx === 'panda') for (const xo of [-0.02, 0.05]) ellipseAt({ x: x + front * xo * s, y: y - ry * 0.95 }, 0.024 * s, 0.024 * s, detail ? '#1c1c21' : c);   // 판다(2026-11-12): 발등 위 까만 귀 둘
  ellipseAt({ x, y }, rx, ry, c);
  if (!detail) return;
  if (fx === 'bear' || fx === 'tiger') {   // 발끝 위쪽의 발가락 셋
    for (const a of [-62, -32, -2]) ellipseAt({ x: x + front * Math.cos(a * DEG) * rx * 0.8, y: y + Math.sin(a * DEG) * ry * 0.75 }, 0.021 * s, 0.021 * s, fx === 'bear' ? '#a3714a' : '#f6efe4');
    if (fx === 'tiger') for (const xo of [-0.06, -0.015]) segment({ x: x + front * xo * s, y: y - ry * 0.95 }, { x: x + front * (xo - 0.006) * s, y: y + ry * 0.1 }, 0.018 * s, 0.004 * s, '#1d1410');
  } else if (fx === 'rabbit') ellipseAt({ x: x + front * rx * 0.9, y: y - 0.006 * s }, 0.013 * s, 0.011 * s, '#f28aa3');   // 분홍 코
  else if (fx === 'cat') {   // 고양이: 발등 줄무늬 둘(치즈 태비), 눈, 분홍 코와 발끝 쪽으로 뻗은 수염 셋
    for (const xo of [-0.075, -0.045]) segment({ x: x + front * xo * s, y: y - ry * 0.95 }, { x: x + front * (xo - 0.004) * s, y: y - ry * 0.2 }, 0.014 * s, 0.004 * s, '#c56b22');
    ellipseAt({ x: x + front * rx * 0.52, y: y - ry * 0.3 }, 0.011 * s, 0.014 * s, '#3a2414');
    const nx = x + front * rx * 0.93, ny = y - 0.004 * s;
    ellipseAt({ x: nx, y: ny }, 0.011 * s, 0.009 * s, '#f28aa3');
    ctx.strokeStyle = 'rgba(70,40,18,0.85)'; ctx.lineWidth = Math.max(0.8, 0.0045 * s); ctx.beginPath();
    for (const k of [-1, 0, 1]) { ctx.moveTo(nx - front * 0.012 * s, ny + (0.012 + k * 0.009) * s); ctx.lineTo(nx + front * 0.04 * s, ny + (0.012 + k * 0.022) * s); }
    ctx.stroke();
  } else if (fx === 'panda') {   // 판다: 발끝 쪽의 비스듬한 까만 눈 둘레(흰 눈동자 점)와 발끝 까만 코
    const ex = x + front * rx * 0.5, ey = y - ry * 0.28;
    ctx.fillStyle = '#1c1c21'; ctx.beginPath(); ctx.ellipse(ex, ey, 0.026 * s, 0.018 * s, front * 0.5, 0, Math.PI * 2); ctx.fill();
    ellipseAt({ x: ex + front * 0.006 * s, y: ey - 0.003 * s }, 0.007 * s, 0.007 * s, '#ffffff');
    ellipseAt({ x: x + front * rx * 0.93, y: y - 0.006 * s }, 0.012 * s, 0.01 * s, '#1c1c21');
  } else if (fx === 'penguin') {   // 펭귄(2026-11-23): 까만 신발 옆에 흰 배, 발끝 쪽 위에 눈, 발끝에 노란 부리
    ellipseAt({ x: x - front * 0.012 * s, y: y + ry * 0.2 }, rx * 0.66, ry * 0.58, '#f6f6f1');
    const ex = x + front * rx * 0.55, ey = y - ry * 0.42;
    ellipseAt({ x: ex, y: ey }, 0.012 * s, 0.012 * s, '#ffffff'); ellipseAt({ x: ex + front * 0.003 * s, y: ey }, 0.0065 * s, 0.0065 * s, '#16171b');
    ctx.fillStyle = '#f5b31c'; ctx.beginPath(); ctx.moveTo(x + front * rx * 0.86, y - 0.016 * s); ctx.lineTo(x + front * (rx + 0.042 * s), y - 0.002 * s); ctx.lineTo(x + front * rx * 0.86, y + 0.014 * s); ctx.closePath(); ctx.fill();
  }
}

// ===== 뛸 때 효과가 나는 고가 신발(2026-11-03 로켓 부츠 3,000·번개 운동화 2,500) =====
// 신발 모양은 다른 상점 신발처럼 옆모습 그림이고(발 기준 m: dx는 발끝 쪽, dy는 아래), 효과는 친 타자가 뛸 때(runnerSkeleton의 stride) 난다.
// 서 있을 때(타석, 상점·랭킹 미리 보기)는 작게만 움직인다. 작게 보이면(먼 주자, 상점 칸 견본) 몸통 하나와 효과만 그린다
const shoeAt = (f, s, F) => (dx, dy) => ({ x: f.x + F * dx * s, y: f.y + dy * s });
// 빛 번짐: 가운데에서 바깥으로 옅어지는 타원을 더하기(lighter)로 칠해 둘레가 밝아진다(shadowBlur는 폰에서 느리다). ang은 긴 축 방향
function softGlow(c, rx, ry, ang, rgb, a) {
  if (rx < 0.5 || ry < 0.5) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(c.x, c.y); ctx.rotate(ang); ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  g.addColorStop(0, `rgba(${rgb},${a.toFixed(3)})`); g.addColorStop(0.45, `rgba(${rgb},${(a * 0.45).toFixed(3)})`); g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
const glowDot = (p, r, rgb, a) => softGlow(p, r * 2.6, r * 2.6, 0, rgb, a * 0.5);
// 로켓 부츠: 크롬 금속 부츠(위가 밝고 가운데에 하늘이 비친 선), 뒤꿈치 위 빨간 날개, 뒤꿈치 노즐. 뛰면 노즐에서 빠르기에 비례해
// 불꽃이 뿜어지고(노즐 쪽부터 파란 심 → 노랑 → 주황, 불티가 뒤로 날린다), 서 있으면 노즐에 작은 불씨만 깜빡인다.
// 불꽃이 카메라 쪽으로 나가면(뒤에서 보는 주자) 짧게 눕고 노즐이 둥글게 빛난다(분사구를 들여다보는 모습)
function drawRocketBoot(f, s, F, c, detail, act) {
  const t = fxTime(), at = shoeAt(f, s, F), seed = act?.seed ?? 0, v = clamp((act?.v ?? 0) / SPRINT.top, 0, 1);
  const noz = at(-0.142, 0.006);   // 노즐 끝
  if (!detail || s < 45) {   // 작게: 은색 몸통, 노즐 불빛
    ellipseAt(at(0.04, 0.005), 0.135 * s, 0.05 * s, c);
    ellipseAt(at(0.04, 0.03), 0.12 * s, 0.022 * s, '#3a4150');
    if (v > 0.03) rocketFlame(noz, s, act, v, t, seed, false);
    else glowDot(noz, Math.max(0.8, 0.016 * s), '255,150,60', 0.8 + 0.2 * Math.sin(t * 9 + seed * 2));
    return;
  }
  const up = act?.up ?? { x: 0, y: -1 }, sh = (dx, h) => { const p = at(dx, -0.065); return { x: p.x + up.x * h * s, y: p.y + up.y * h * s }; };   // 목은 정강이를 따라 선다
  const body = [at(0.195, 0.03), at(0.19, -0.012), at(0.13, -0.048), at(0.05, -0.066), sh(0.035, 0.075), sh(-0.075, 0.08), at(-0.105, -0.04), at(-0.112, 0.03), at(-0.09, 0.056), at(0.16, 0.056)];
  const top = Math.min(...body.map((p) => p.y)), bot = f.y + 0.056 * s, lw = Math.max(0.6, 0.006 * s);
  // 날개: 뒤꿈치 위에서 뒤로 뻗은 빨간 지느러미(부츠보다 먼저 그려 뿌리가 부츠에 묻힌다)
  const fin = [sh(-0.07, 0.045), at(-0.152, -0.078), at(-0.14, -0.052), at(-0.1, -0.036)];
  ctx.fillStyle = '#c62f27'; ctx.beginPath(); fin.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y));
  ctx.closePath(); ctx.fill(); ctx.strokeStyle = 'rgba(60,8,4,0.75)'; ctx.lineWidth = lw; ctx.stroke();
  segment(fin[0], fin[1], lw * 1.4, lw * 0.8, '#ff7a62');   // 앞 가장자리 빛
  // 노즐: 뒤꿈치에서 뒤로 벌어지는 짙은 금속 통
  const nz = [at(-0.1, -0.022), at(-0.142, -0.034), at(-0.142, 0.046), at(-0.1, 0.034)];
  ctx.fillStyle = gradientAlong(nz[1], nz[2], [[0, '#9aa3b4'], [0.45, '#4b5262'], [1, '#2a2f3a']]); ctx.beginPath();
  nz.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.closePath(); ctx.fill(); ctx.strokeStyle = 'rgba(14,16,22,0.8)'; ctx.stroke();
  // 몸통: 크롬(위 밝게, 가운데에 비친 하늘 띠, 아래 어둡게)
  if (smoothPath(body)) {
    const g = ctx.createLinearGradient(0, top, 0, bot);
    [[0, '#ffffff'], [0.3, '#d3d9e3'], [0.52, '#8c96a8'], [0.55, '#f1f4f8'], [0.78, '#b6bfcc'], [1, '#6a7385']].forEach(([o, col]) => g.addColorStop(o, col));
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(18,22,32,0.75)'; ctx.lineWidth = lw; ctx.stroke();
  }
  // 밑창(짙은 고무)과 그 위 파란 동력 선(1초에 한 번 숨 쉰다), 발목 띠
  const sole = [at(-0.09, 0.056), at(0.16, 0.056), at(0.195, 0.03), at(0.192, 0.022), at(-0.11, 0.022)];
  ctx.fillStyle = '#2b313d'; ctx.beginPath(); sole.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.closePath(); ctx.fill();
  const pw = 0.6 + 0.4 * Math.sin(t * 6.3 + seed);
  segment(at(-0.098, 0.022), at(0.182, 0.022), 0.012 * s, 0.012 * s, `rgba(90,200,255,${(0.25 * pw).toFixed(3)})`);
  segment(at(-0.098, 0.022), at(0.182, 0.022), 0.004 * s, 0.004 * s, `rgba(200,240,255,${(0.6 + 0.4 * pw).toFixed(3)})`);
  segment(sh(0.03, 0.058), sh(-0.07, 0.062), 0.02 * s, 0.02 * s, '#3b4352');
  segment(sh(0.03, 0.058), sh(-0.07, 0.062), 0.005 * s, 0.005 * s, `rgba(150,225,255,${(0.6 + 0.4 * pw).toFixed(3)})`);
  // 금속 판 이음선과 발끝 반사광
  ctx.strokeStyle = 'rgba(40,46,60,0.45)'; ctx.lineWidth = lw * 0.8;
  const a = at(0.1, -0.056), b = at(0.07, 0.018), m = at(0.055, -0.02);
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(m.x, m.y, b.x, b.y); ctx.stroke();
  const hl = at(0.135, -0.03);
  ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.ellipse(hl.x, hl.y, 0.035 * s, 0.007 * s, F * -0.45, 0, Math.PI * 2); ctx.fill();
  // 노즐 끝(안쪽은 늘 달아올라 있다)
  ctx.fillStyle = '#161a22'; ctx.beginPath(); ctx.ellipse(noz.x, noz.y, 0.009 * s, 0.038 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = `rgba(255,${Math.round(150 + 60 * v)},70,${(0.55 + 0.45 * Math.max(v, 0.5 + 0.5 * Math.sin(t * 7 + seed))).toFixed(3)})`;
  ctx.beginPath(); ctx.ellipse(noz.x, noz.y, 0.0055 * s, 0.026 * s, 0, 0, Math.PI * 2); ctx.fill();
  // 뒤로 차올린 발은 밑창 대신 노즐이 카메라를 향해 둥글게 빛난다(rocketFlame의 fore). 옅은 밑창 타원은 부츠 위에 유령처럼 보였다
  if (v > 0.03) rocketFlame(noz, s, act, v, t, seed, true);
  else {   // 서 있으면 노즐에 불씨만: 깜빡이고 가끔 불티 하나가 올라간다
    const r = 0.013 * s * (1 + 0.25 * Math.sin(t * 9 + seed * 2) + 0.15 * Math.sin(t * 23 + seed));
    glowDot(noz, r, '255,140,50', 1);
    ellipseAt(noz, r, r, 'rgba(255,190,90,0.95)');
    ellipseAt(noz, r * 0.45, r * 0.45, 'rgba(200,235,255,0.95)');
    const u = (t * 0.7 + seed * 0.5) % 1;
    ellipseAt({ x: noz.x - F * u * 0.03 * s, y: noz.y - u * 0.09 * s }, 0.004 * s * (1 - u) + 0.4, 0.004 * s * (1 - u) + 0.4, `rgba(255,200,110,${(0.9 * (1 - u)).toFixed(2)})`);
  }
}
// 로켓 불꽃: 노즐 p에서 act.back 쪽으로. 길이는 빠르기에 비례하고 화면에 누운 만큼(fore) 길다. 혀 모양 네 겹이 흔들리고 불티 넷이 뒤로 날린다
function rocketFlame(p, s, act, v, t, seed, detail) {
  const B = act?.back ?? { x: -1, y: 0 }, fore = act?.fore ?? 1, q = { x: -B.y, y: B.x };
  const flick = 0.86 + 0.1 * Math.sin(t * 37 + seed * 2.3) + 0.06 * Math.sin(t * 61 + seed * 5.1);
  const L = s * (0.09 + 0.36 * v) * flick * (0.25 + 0.75 * fore), hw = s * (0.022 + 0.014 * v);
  const ang = Math.atan2(B.y, B.x), mid = { x: p.x + B.x * L * 0.4, y: p.y + B.y * L * 0.4 };
  softGlow(mid, L * 0.85 + hw * 2, hw * 3.2, ang, '255,120,40', 0.32 + 0.2 * v);   // 불빛 번짐
  const layers = detail ? [['rgba(255,92,22,0.9)', 1, 1], ['rgba(255,196,64,0.95)', 0.7, 0.7], ['rgba(130,205,255,0.95)', 0.36, 0.5], ['rgba(238,250,255,0.95)', 0.17, 0.3]] : [['rgba(255,110,30,0.9)', 1, 1], ['rgba(255,220,120,0.95)', 0.5, 0.55]];
  layers.forEach(([color, lk, wk], i) => {
    const l = L * lk, w = hw * wk, sway = Math.sin(t * 29 + i * 1.7 + seed) * hw * 0.35;
    const tip = { x: p.x + B.x * l + q.x * sway, y: p.y + B.y * l + q.y * sway };
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(p.x + q.x * w, p.y + q.y * w);
    ctx.quadraticCurveTo(p.x + B.x * l * 0.5 + q.x * w * 1.05, p.y + B.y * l * 0.5 + q.y * w * 1.05, tip.x, tip.y);
    ctx.quadraticCurveTo(p.x + B.x * l * 0.5 - q.x * w * 1.05, p.y + B.y * l * 0.5 - q.y * w * 1.05, p.x - q.x * w, p.y - q.y * w);
    ctx.closePath(); ctx.fill();
  });
  if (fore < 0.6) {   // 카메라 쪽으로 뿜으면 분사구가 둥글게 빛난다
    const r = hw * (0.8 + 0.8 * (1 - fore));
    glowDot(p, r, '255,140,50', 0.9);
    ellipseAt(p, r, r, 'rgba(255,205,110,0.9)');
    ellipseAt(p, r * 0.5, r * 0.5, 'rgba(205,238,255,0.95)');
  }
  if (!detail) return;
  for (let i = 0; i < 4; i++) {   // 불티
    const u = (t * 2.6 + i * 0.25 + seed * 0.13) % 1, side = Math.sin(i * 7.3 + seed * 3 + Math.floor(t * 2.6 + i * 0.25) * 2.1);
    const d = L * (0.55 + 0.9 * u), r = Math.max(0.6, 0.007 * s * (1 - u));
    ellipseAt({ x: p.x + B.x * d + q.x * side * hw * 1.3, y: p.y + B.y * d + q.y * side * hw * 1.3 }, r, r, `rgba(255,${Math.round(220 - 90 * u)},90,${(0.95 * (1 - u)).toFixed(2)})`);
  }
}
// 번개 운동화: 어두운 운동화에 흰 밑창, 옆에 형광 노랑 번개 줄(1초에 한 번 숨 쉬듯 빛난다). 뛰면 발을 디딜 때마다 발밑에서 작은 번개가 0.15초 터지고
// (걸음 번호로 모양이 정해지고 1초에 30번 지지직 바뀐다), 서 있으면 2초쯤에 한 번 번개 줄 끝에서 작은 불꽃이 튄다
const BOLT_SHAPE = [[0, 0.05], [0.55, -0.35], [0.55, -0.05], [1, -0.25], [0.4, 0.35], [0.4, 0.05], [0, 0.3]];   // 발끝 쪽을 가리키는 번개(가로 0~1, 세로 -0.35~0.35)
function drawBoltShoe(f, s, F, c, detail, act) {
  const t = fxTime(), at = shoeAt(f, s, F), seed = act?.seed ?? 0, small = !detail || s < 45;
  const plant = act && act.v > 1 && act.age != null && act.age < 0.15 ? 1 - act.age / 0.15 : 0;
  const idle = !act || act.v < 0.5 ? (t + seed * 0.83 + 0.4) % 1.9 : 9, spark = idle < 0.14 ? 1 - idle / 0.14 : 0;
  const pulse = 0.65 + 0.35 * Math.sin(t * 6.3 + seed * 1.7), boltPts = BOLT_SHAPE.map(([X, Y]) => at(-0.082 + 0.225 * X, -0.014 + 0.052 * Y));
  if (small) {
    ellipseAt(at(0.035, 0.004), 0.13 * s, 0.05 * s, c);
    segment(at(-0.06, 0.005), at(0.11, -0.012), 0.022 * s, 0.012 * s, '#e6ff3a');
  } else {
    const lw = Math.max(0.6, 0.006 * s);
    const upper = [at(0.172, 0.03), at(0.178, -0.004), at(0.125, -0.036), at(0.045, -0.05), at(-0.005, -0.07), at(-0.072, -0.076), at(-0.104, -0.048), at(-0.112, 0.004), at(-0.106, 0.03)];
    if (smoothPath(upper)) {
      ctx.fillStyle = gradientAlong(at(0, -0.075), at(0, 0.03), [[0, tint(c, 1.45)], [0.45, c], [1, tint(c, 0.75)]]);
      ctx.fill(); ctx.strokeStyle = 'rgba(8,10,18,0.8)'; ctx.lineWidth = lw; ctx.stroke();
    }
    ellipseAt(at(-0.04, -0.07), 0.034 * s, 0.008 * s, '#10131c');   // 발목 구멍
    segment(at(-0.098, -0.066), at(-0.106, -0.04), 0.014 * s, 0.012 * s, '#e6ff3a');   // 뒤꿈치 고리
    ctx.strokeStyle = 'rgba(220,226,240,0.75)'; ctx.lineWidth = Math.max(0.6, 0.005 * s);   // 끈
    for (let i = 0; i < 3; i++) { const p = at(0.012 + i * 0.03, -0.054 + i * 0.006), q = at(0.032 + i * 0.03, -0.044 + i * 0.006); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); }
    const sole = [at(-0.108, 0.026), at(0.176, 0.026), at(0.196, 0.04), at(0.176, 0.058), at(-0.094, 0.058), at(-0.116, 0.044)];
    ctx.fillStyle = '#eef0f5'; ctx.beginPath(); sole.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(8,10,18,0.8)'; ctx.lineWidth = lw; ctx.stroke();
    segment(at(-0.1, 0.051), at(0.17, 0.051), 0.008 * s, 0.008 * s, '#1b2030');   // 바닥 고무
    segment(at(-0.1, 0.029), at(0.172, 0.029), 0.0035 * s, 0.0035 * s, `rgba(230,255,60,${(0.55 + 0.45 * pulse).toFixed(3)})`);
    // 번개 줄: 옅게 번진 테두리 위에 형광 노랑, 가장자리는 흰빛
    ctx.lineJoin = 'round'; ctx.beginPath(); boltPts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)); ctx.closePath();
    ctx.strokeStyle = `rgba(225,255,60,${(0.22 * pulse + 0.25 * plant).toFixed(3)})`; ctx.lineWidth = 0.016 * s; ctx.stroke();
    ctx.fillStyle = '#e8ff3c'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,230,0.9)'; ctx.lineWidth = Math.max(0.5, 0.0025 * s); ctx.stroke();
  }
  if (plant > 0) boltBurst(at(0.035, 0.058), s, plant, ((act.n ?? 0) * 977 + seed * 131 + Math.floor(t * 30) * 7) >>> 0, small ? 4 : 6, 1);
  if (spark > 0) boltBurst(boltPts[3], s, spark, (Math.floor((t + seed * 0.83 + 0.4) / 1.9) * 53 + seed * 17 + Math.floor(t * 30)) >>> 0, 2, 0.45);
}
// 작은 번개 무더기: o에서 n줄이 지그재그로 뻗는다(k가 줄어들수록 길어지며 옅어진다). size가 1(발 디딤)이면 땅을 따라 양옆으로 낮게 뻗고
// 발밑 땅이 번쩍이며 고리(충격파)가 퍼진다(위로 솟으면 신발에 겹쳐 묻혔다). 작으면(서 있을 때 불꽃) 위쪽 반원으로 튄다.
// 빛은 더하기(lighter)로 칠해 잔디·흙 위에서도 튄다. 멀리 뛰는 주자(1루 근처 폰에서 1m가 80px 아래)도 보이게 작을수록 덜 줄인다(제곱근).
// 그냥 아래 한계를 두면 홈런 주루처럼 먼 주자는 번개가 몸보다 크게 퍼졌다
function boltBurst(o, s, k, seed, n, size) {
  const rnd = mulberry32(seed), grow = 0.8 + 0.4 * (1 - k), S = (s < 80 ? 80 * Math.sqrt(s / 80) : s) * size, low = size >= 1;
  if (low) {
    softGlow(o, 0.28 * S * grow, 0.085 * S * grow, 0, '215,255,80', 0.85 * k);
    ctx.strokeStyle = `rgba(225,255,110,${(0.75 * k).toFixed(3)})`; ctx.lineWidth = Math.max(1, 0.008 * S);
    ctx.beginPath(); ctx.ellipse(o.x, o.y, 0.22 * S * (1.25 - k), 0.06 * S * (1.25 - k), 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const paths = [];
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1, lift = 0.05 + 0.28 * (i / n) + 0.1 * rnd();   // 땅에서 들린 각(반원의 몫): 양옆 번갈아, 뒤로 갈수록 조금 높게
    const a = low ? (side > 0 ? -Math.PI * lift : -Math.PI * (1 - lift)) : -Math.PI * (0.06 + 0.88 * (i + 0.2 + 0.6 * rnd()) / n);
    const len = S * (low ? 0.14 + 0.14 * rnd() : 0.08 + 0.09 * rnd()) * grow, ca = Math.cos(a), sa = Math.sin(a), pts = [o];
    for (let j = 1; j <= 4; j++) { const d = len * j / 4, off = (rnd() - 0.5) * len * 0.42 * (j < 4 ? 1 : 0.3); pts.push({ x: o.x + ca * d - sa * off, y: o.y + sa * d + ca * off }); }
    paths.push(pts);
  }
  for (const [w, color] of [[Math.max(2.5, 0.022 * S), `rgba(200,255,40,${(0.42 * k).toFixed(3)})`], [Math.max(0.8, 0.005 * S), `rgba(255,255,220,${k.toFixed(3)})`]]) {
    ctx.strokeStyle = color; ctx.lineWidth = w;
    for (const pts of paths) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke(); }
  }
  for (const pts of paths) { const e = pts[pts.length - 1]; ellipseAt(e, 0.006 * S * k + 0.5, 0.006 * S * k + 0.5, `rgba(255,255,200,${k.toFixed(3)})`); }   // 끝에 튀는 불티
  ctx.restore();
}

// ===== 고가 유니폼(2026-11-03 금장 'legend' 5,000·네온 'neon' 4,000) =====
// 내 모습을 입는 사람(타자, 친 뒤 뛰는 주자, 상점·랭킹 미리 보기)만 입는다(drawBatterFigure의 look이 투수·수비수는 비어 있다).
// 소매(언더셔츠)·스타킹 바탕은 팀 색 그대로다(팀 대항 랭킹이라). 무늬는 몸 윤곽 안에만 둔다: 금 줄무늬는 몸통 단면에서 카메라를 보는 면에만 긋고
// (옆으로 돌아가면 옅어져 사라진다), 네온 이음선과 파이핑은 윤곽에서 안쪽으로 들인다. 자르기(ctx.clip)·shadowBlur는 폰에서 느려서 쓰지 않고, 빛 번짐은 굵고 옅은 선을 겹친다
const GOLD = { edge: 'rgba(30,18,2,0.82)', mid: '#d8ad36', light: '#ffe896', glint: 'rgba(255,252,232,0.95)', deep: '#8c6416' };
const NEON = { cyan: [40, 238, 255], pink: [255, 62, 212] };
const neonBreath = (lag = 0) => 0.5 + 0.5 * Math.sin((fxTime() - lag) * Math.PI * 0.8);   // 2.5초마다 숨 쉬듯 밝아졌다 어두워진다
function strokePoly(pts, w, color) {
  if (pts.length < 2) return;
  ctx.strokeStyle = color; ctx.lineWidth = w;
  ctx.beginPath(); pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
}
// 꺾은선에서 길이 비율 u0~u1 부분(겹치는 데가 없으면 빈 배열)
function polyPart(pts, u0, u1) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  const a = clamp(u0, 0, 1) * total, b = clamp(u1, 0, 1) * total, out = [];
  if (b <= a || total <= 0) return out;
  for (let i = 1, acc = 0; i < pts.length && acc <= b; i++) {
    const p = pts[i - 1], q = pts[i], d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d > 0 && acc + d >= a) {
      const t0 = clamp((a - acc) / d, 0, 1), t1 = clamp((b - acc) / d, 0, 1);
      if (!out.length) out.push({ x: lerp(p.x, q.x, t0), y: lerp(p.y, q.y, t0) });
      out.push({ x: lerp(p.x, q.x, t1), y: lerp(p.y, q.y, t1) });
    }
    acc += d;
  }
  return out;
}
// 네온관: 옅고 굵은 번짐 두 겹 위에 하얗게 빛나는 심. pts는 꺾은선 하나나 여럿(같은 색은 한 번에 긋는다), k는 밝기(0~1).
// flow가 있으면 밝은 빛 한 점이 1.6초에 한 번 선을 따라 흐른다(flow는 시작 시각 어긋남). fine이 아니면(작게 보이는 주자) 번짐을 한 겹으로 합친다
function neonLine(pts, [r, g, b], w, k, flow = null, fine = true) {
  const lines = (Array.isArray(pts[0]) ? pts : [pts]).filter((l) => l.length > 1);
  if (!lines.length) return;
  const cap = ctx.lineCap, join = ctx.lineJoin, op = ctx.globalCompositeOperation;
  const pass = (lw, color) => { ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath(); for (const l of lines) l.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';   // 번짐은 더해서 둘레 천이 빛을 받은 것처럼
  if (fine) { pass(w * 3.4, `rgba(${r},${g},${b},${(0.04 + 0.16 * k).toFixed(3)})`); pass(w * 1.8, `rgba(${r},${g},${b},${(0.16 + 0.42 * k).toFixed(3)})`); }
  else pass(w * 2.4, `rgba(${r},${g},${b},${(0.12 + 0.34 * k).toFixed(3)})`);
  ctx.globalCompositeOperation = op;
  pass(w * 0.75, `rgba(${Math.round(lerp(r, 255, 0.72))},${Math.round(lerp(g, 255, 0.72))},${Math.round(lerp(b, 255, 0.72))},${(0.62 + 0.38 * k).toFixed(3)})`);
  if (flow != null) lines.forEach((l, i) => {
    const u = ((fxTime() + flow + i * 0.8) / 1.6 % 1) * 1.3 - 0.15;
    strokePoly(polyPart(l, u - 0.06, u + 0.06), w * 1.15, 'rgba(255,255,255,0.9)');
  });
  ctx.lineCap = cap; ctx.lineJoin = join;
}
// 금 파이핑: 어두운 테두리(검은 천에서 떠 보이게) 위에 금. fancy(크게 보일 때)면 금빛 번짐과 가운데 밝은 줄을 더하고, 빛이 줄을 따라 지나가고(2.6초마다)
// 가끔 별처럼 반짝인다(2.3초마다 한 번, 자리는 그때마다 다르다). 작게 보이는 주자는 줄이 1~2px라 테두리와 금만 긋는다. phase로 줄마다 때를 어긋낸다
function goldCord(pts, w, phase = 0, fancy = false) {
  if (pts.length < 2) return;
  const cap = ctx.lineCap, join = ctx.lineJoin, op = ctx.globalCompositeOperation, t = fxTime() + phase;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (fancy) { ctx.globalCompositeOperation = 'lighter'; strokePoly(pts, w * 2.8, 'rgba(255,190,70,0.12)'); ctx.globalCompositeOperation = op; }   // 은은한 금빛 번짐
  strokePoly(pts, w * 1.55, GOLD.edge);
  strokePoly(pts, w, GOLD.mid);
  if (fancy) {
    strokePoly(pts, w * 0.38, GOLD.light);
    const u = (t / 2.6 % 1) * 1.5 - 0.25;
    strokePoly(polyPart(pts, u - 0.07, u + 0.07), w * 0.85, GOLD.glint);
    const c = t / 2.3, sp = c % 1;
    if (sp < 0.3) {
      const h = Math.sin(Math.floor(c) * 12.9898 + phase * 78.233) * 43758.5453, at = polyPart(pts, 0, 0.1 + 0.8 * (h - Math.floor(h)));
      if (at.length) drawSparkle(at[at.length - 1], w * 2.6 * Math.sin(Math.PI * sp / 0.3), GOLD.glint);
    }
  }
  ctx.lineCap = cap; ctx.lineJoin = join;
}

// ===== 2026-11-10 더한 장갑·유니폼 =====
// 호피 장갑: 황갈색 바탕에 검은 테가 끊긴 반점(가운데는 조금 짙은 갈색). (x, y)는 손 가운데, rx·ry는 손 반지름(손을 돌린 좌표에서 부른다). 작으면 테만
const LEOPARD_SPOTS = [[-0.48, -0.34, 0.2], [0.22, -0.5, 0.17], [0.52, 0.12, 0.19], [-0.12, 0.38, 0.18], [0.02, -0.04, 0.15], [-0.6, 0.18, 0.13]];
function leopardSpots(x, y, rx, ry, fine) {
  ctx.strokeStyle = '#2e1b0e';
  for (const [u, v, r] of LEOPARD_SPOTS) {
    const p = { x: x + u * rx, y: y + v * ry }, rr = r * rx;
    if (fine) ellipseAt(p, rr, rr * 0.85, '#b26a24');
    ctx.lineWidth = Math.max(0.6, rr * 0.45); ctx.beginPath(); ctx.ellipse(p.x, p.y, rr, rr * 0.85, 0, 0.3, Math.PI * 1.7); ctx.stroke();
  }
}
// 고양이 발·곰 발바닥 장갑(2026-11-12): 손 가운데 아래쪽에 큰 발바닥 하나, 그 위로 둥글게 놓인 발가락 젤리 넷(작으면 셋). 호피 무늬처럼 손을 돌린 좌표에서 부른다.
// 같은 그림에 발바닥 색만 다르다(고양이는 분홍 젤리, 곰은 밝은 갈색)
const PAW_PADS = { catpaw: '#ff9fb6', bearpaw: '#e7bd8f', pandapaw: '#24242a', rabbitpaw: '#f7a3b7' };   // 판다 발·토끼 발은 2026-11-23
function pawPads(x, y, rx, ry, pad, fine) {
  const n = fine ? 4 : 3, gap = fine ? 0.62 : 0.8;
  ctx.fillStyle = pad; ctx.beginPath();
  ctx.ellipse(x, y + ry * 0.26, rx * 0.4, ry * 0.32, 0, 0, Math.PI * 2);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i - (n - 1) / 2) * gap, px = x + Math.cos(a) * rx * 0.6, py = y + ry * 0.04 + Math.sin(a) * ry * 0.58;
    ctx.moveTo(px + rx * 0.16, py); ctx.ellipse(px, py, rx * 0.16, ry * 0.19, 0, 0, Math.PI * 2);
  }
  ctx.fill();
}
// 장갑 무늬(손을 돌린 좌표에서 부른다, fine은 크게 보일 때): 호피·발바닥 젤리, 2026-11-23 더한 호랑이 발(양옆에서 들어오는 검은 줄)·공룡 발톱(밝은 점과 흰 발톱 셋),
// 겨울 한정 벙어리장갑(빨간 바탕에 흰 띠와 흰 손목 단, 띠 위 빨간 마름모)
function gloveMarks(fx, x, y, rx, ry, fine) {
  if (fx === 'leopard') leopardSpots(x, y, rx, ry, fine);
  else if (PAW_PADS[fx]) pawPads(x, y, rx, ry, PAW_PADS[fx], fine);
  else if (fx === 'tigerpaw') { for (const e of [-1, 1]) for (const v of fine ? [-0.45, 0, 0.45] : [-0.28, 0.32]) segment({ x: x + e * rx * 0.98, y: y + v * ry }, { x: x + e * rx * 0.36, y: y + (v + 0.1) * ry }, 0.26 * rx, 0.05 * rx, '#1d1410'); }
  else if (fx === 'dinoclaw') {
    if (fine) for (const [u, v, r] of [[-0.35, 0.28, 0.2], [0.32, 0.42, 0.16], [0.08, -0.02, 0.13]]) ellipseAt({ x: x + u * rx, y: y + v * ry }, r * rx, r * rx, '#8fd27a');
    ctx.fillStyle = '#f4f1e6'; ctx.beginPath();
    for (const u of [-0.5, 0, 0.5]) { const bx = x + u * rx, by = y - ry * 0.7; ctx.moveTo(bx - rx * 0.14, by + ry * 0.12); ctx.lineTo(bx + u * rx * 0.12, by - ry * 0.42); ctx.lineTo(bx + rx * 0.14, by + ry * 0.12); ctx.closePath(); }
    ctx.fill();
  } else if (fx === 'mitten') {
    ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#f6f2ea'; ctx.fillRect(x - rx, y + ry * 0.55, rx * 2, ry * 0.6); ctx.fillRect(x - rx, y - ry * 0.22, rx * 2, ry * 0.36);
    if (fine) { ctx.fillStyle = '#c8242f'; for (const u of [-0.6, -0.2, 0.2, 0.6]) { const cx = x + u * rx, cy = y - ry * 0.04, w = rx * 0.11, hh = ry * 0.13; ctx.beginPath(); ctx.moveTo(cx, cy - hh); ctx.lineTo(cx + w, cy); ctx.lineTo(cx, cy + hh); ctx.lineTo(cx - w, cy); ctx.closePath(); ctx.fill(); } }
    ctx.restore();
  }
}
// 불꽃 장갑: 손 둘레가 숨 쉬듯 주황으로 빛나고(더하기 합성) 손등 위로 작은 불길 둘이 흔들린다. 폰을 생각해 번짐 하나와 손마다 불길 둘만 그린다
function gloveGlow(p, R, t) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  radialGlow(p, R, [[0, `rgba(255,150,50,${(0.38 + 0.12 * Math.sin(t * 3.4)).toFixed(3)})`], [0.55, 'rgba(255,90,20,0.14)'], [1, 'rgba(255,60,0,0)']]);
  ctx.restore();
}
function gloveFlames(p, s, t, i) {   // p에서 화면 위로 솟는 불길 둘(s는 1m가 몇 px, i는 손마다 흔들림을 어긋낸다)
  for (const [color, hk] of [['rgba(255,96,24,0.85)', 1], ['rgba(255,214,110,0.95)', 0.55]]) {
    ctx.fillStyle = color; ctx.beginPath();
    for (const e of [-1, 1]) {
      const x = p.x + e * 0.018 * s, h = s * (0.05 + 0.012 * e) * (0.75 + 0.25 * Math.sin(t * 13 + i * 2.3 + e)) * hk, w = s * 0.012 * hk, sway = Math.sin(t * 8 + i + e) * s * 0.008;
      ctx.moveTo(x - w, p.y); ctx.quadraticCurveTo(x - w * 0.8, p.y - h * 0.55, x + sway, p.y - h); ctx.quadraticCurveTo(x + w * 0.8, p.y - h * 0.55, x + w, p.y); ctx.closePath();
    }
    ctx.fill();
  }
}
// 무지개 유니폼(8,000코인): 상의·바지를 몸에 비스듬히 놓은 일곱 빛 그러데이션으로 칠하고, 그 색이 12초에 한 바퀴 천천히 돈다.
// 그러데이션은 화면 좌표라 소매·바지까지 이어지고, 그늘은 그리던 대로 위에 얹는다. 먼 쪽 소매·다리(shade)는 같은 색을 어둡게. c는 가슴(화면)
function rainbowColors(col, c, t) {
  const s = c.s, a = { x: c.x - 0.45 * s, y: c.y - 0.5 * s }, b = { x: c.x + 0.45 * s, y: c.y + 1.1 * s }, h0 = (t * 30) % 360;
  const grad = (l) => gradientAlong(a, b, Array.from({ length: 7 }, (_, i) => [i / 6, `hsl(${Math.round(h0 + i * 45) % 360},80%,${l}%)`]));
  const light = grad(60), dark = grad(46);
  return (name) => (name === 'jersey' || name === 'pants' ? light : name === 'shade' || name === 'pantsShade' ? dark : col(name));
}
// ===== 2026-11-12 더한 유니폼: 체크(700)·꽃무늬(800)·은하수(7,000). 무늬는 drawBatterFigure 안 checkPattern·flowerPrint·galaxyStars =====
// 체크: 띠 색(rgb)과 진하기 3단계, 가로띠 높이(세로띠 간격 7cm쯤에 맞춤), 세로띠를 긋는 단면 [높이, 반폭, 반두께](금장 줄무늬와 같다)
const CHECK = { ink: '22,10,14', al: [0.3, 0.42, 0.55], rows: [0.27, 0.42, 0.57, 0.72, 0.87],
  lv: [[0.2, 0.155, 0.108], [0.42, 0.147, 0.104], [0.66, 0.167, 0.116], [0.86, 0.18, 0.124], [1.0, 0.184, 0.121], [1.07, 0.155, 0.097]] };
// 꽃무늬: 몸통 높이 넷 × 둘레 다섯 자리의 [높이, 둘레 각, 반지름(m), 색 번호, 돌림]. 줄마다 반 칸씩 엇갈린다
const FLOWER = { leaf: '#2f9e5b', petal: ['#ff5a6e', '#ffd34a', '#ffffff', '#ff8fb0'], heart: ['#ffd34a', '#e8572a', '#ffc83a', '#fff3a8'] };
const FLOWERS = [0.25, 0.47, 0.69, 0.91].flatMap((v, row) => [0, 1, 2, 3, 4].map((j) => [v + (j % 2 ? 0.035 : -0.025), (j + (row % 2) * 0.5) * Math.PI * 0.4 + 0.3, [0.05, 0.04, 0.046][(j + row) % 3], (j + row * 2) % 4, j * 1.7 + row * 0.9]));
// 은하수: 짙은 남색 바탕을 비스듬히 가로지르는 은하수 띠(보라빛 구름 속 밝은 심)가 20초에 한 번 천천히 오르내리고, 별이 저마다 박자로 반짝이며,
// 4.5초마다 별똥별 하나가 앞섶을 지나간다. 띠는 무지개 유니폼처럼 화면 좌표 그러데이션이라 소매·바지까지 이어지고, 먼 쪽 소매·다리(shade)는 어둡게
const GALAXY = { star: ['#ffffff', '#fff1cf', '#cfe0ff'], glint: 'rgba(255,255,255,0.9)', every: 4.5, pass: 0.7,
  band: [[-0.5, [9, 13, 40]], [-0.2, [14, 20, 58]], [-0.1, [36, 32, 100]], [-0.04, [82, 66, 152]], [0, [132, 116, 200]], [0.035, [92, 64, 146]], [0.1, [38, 28, 92]], [0.2, [14, 20, 58]], [0.5, [8, 11, 34]]] };
function galaxyColors(col, c, t) {
  const s = c.s, a = { x: c.x - 0.5 * s, y: c.y - 0.55 * s }, b = { x: c.x + 0.4 * s, y: c.y + 1.0 * s }, m = 0.5 + 0.05 * Math.sin(t * 0.314);
  const grad = (k) => gradientAlong(a, b, GALAXY.band.map(([o, rgb]) => [clamp(m + o, 0, 1), `rgb(${rgb.map((v) => Math.round(v * k)).join(',')})`]));
  const light = grad(1), dark = grad(0.68);
  return (name) => (name === 'jersey' || name === 'pants' ? light : name === 'shade' || name === 'pantsShade' ? dark : col(name));
}
// 별 자리: 몸통 26개(높이 0.1~1을 고르게 나누고 둘레는 황금각으로 돌려 뭉치지 않게)·바지 8개. 무작위 없이 hash01로 처음 한 번 만든다
let galaxyStarTable = null;
function galaxyStarList() {
  if (galaxyStarTable) return galaxyStarTable;
  galaxyStarTable = Array.from({ length: 34 }, (_, i) => {
    const pants = i >= 26, j = pants ? i - 26 : i, u = (j + 0.2 + 0.6 * hash01(i * 3 + 1)) / (pants ? 8 : 26);
    return { pants, v: pants ? -0.13 + 0.33 * u : 0.1 + 0.9 * u, th: j * 2.39996 + hash01(i * 3 + 2) * 0.6, size: hash01(i * 3 + 3), rate: 1.3 + 2.2 * hash01(i * 7 + 5),
      ph: hash01(i * 11 + 9) * Math.PI * 2, big: !pants && j % 6 === 2, tone: Math.floor(hash01(i * 13 + 7) * 3) };
  });
  return galaxyStarTable;
}
const rgbOf = (hex) => { const n = parseInt(hex.slice(1), 16); return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`; };

// 한 번은 빛 테두리 색으로 조금 위에, 한 번은 제 색으로 그려서 조명을 등진 윤곽을 만든다
// 사람 몸 그리기(2026-11-02 사용자 결정 '캐릭터가 목탁 같다' → 시안 A '깔끔한 두 톤 명암 + 얇은 윤곽선', 시안은 인프라 세션이 만듦).
// 뼈대·동작(batterSkeleton, pitcherSkeleton, fielderSkeleton, runnerSkeleton, assembleFigure, bendJoint)은 그대로 두고 그 위에 입히는 몸만 그린다.
// - 팔다리: 관절 동그라미 없이 이어진 윤곽 하나(허벅지 앞·종아리 뒤 볼록, 끝으로 갈수록 가늘게)
// - 몸통: 높이마다 단면(타원)을 돌려 척추 양옆으로 가장 바깥 점을 잇는다(볼록 껍질이 아니라 허리가 들어가고 어깨가 생긴다)
// - 명암: 화면 위쪽(경기장 가운데 쪽)에서 빛이 온다고 보고 반대쪽 가장자리에 경계가 분명한 그늘 띠, 얇은 윤곽선. 자르기(ctx.clip)는 폰에서 느려서 쓰지 않는다
// 전에는 마디 양 끝에 원을 그려 관절이 모두 공 모양이었고, 몸통을 볼록 껍질로 감싸 허리·어깨선이 없고, 머리가 커서 목각 인형처럼 보였다
const FIG_SHADE = 'rgba(8,12,30,0.27)', FIG_LINE = 'rgba(10,12,22,0.62)', FIG_HAIR = '#211a16';
const n2 = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
const dot2 = (a, b) => a.x * b.x + a.y * b.y;
// 투수·수비수 얼굴(2026-11-16 사용자 '눈코입이 생겼으면, 다 다르게'). 부품은 판의 시드로(sim/faces.js facesFor), 표정은 장면으로(faceMood) 정한다.
// 크기마다 그리는 것(얼굴 폭 0.148m가 몇 px인지): eyes 아래는 없음, mouth 아래는 눈과 덤(수염·눈 밑 칠·선글라스), full 아래는 입까지, 그 위는 눈썹·코까지.
// 옆을 볼수록 챙 쪽으로 옮기고 좁힌다. 점은 지름 1px, 선은 굵기 1px 아래로 줄이지 않는다(번짐 없음). capHead가 그늘 위, 모자 밑에 그린다
const FACE_PX = { eyes: 3, mouth: 5, full: 9 };
const FACE_INK = '#211a16', FACE_LIP = '#6e2a1f', FACE_OPEN = '#4a1812', FACE_NOSE = 'rgba(110,52,26,0.5)', FACE_SHADES = '#14161c';
const BEARD_A = Math.asin((0.074 - 0.005) / 0.098);   // 턱수염: 얼굴 타원(가운데 +0.005m, 세로 반지름 0.098m)의 +0.074m 아래 조각
const MOUTH_LINE = { flat: [-0.017, 0.062, 0, 0.062, 0.017, 0.062], smile: [-0.02, 0.058, 0, 0.072, 0.02, 0.058], smirk: [-0.016, 0.064, 0.008, 0.068, 0.022, 0.054], sad: [-0.02, 0.07, 0, 0.052, 0.02, 0.07] };   // 시작·조절점·끝(m)
const EYE_DOT = { dot: [0.0105, 0.0105, 0.5], wide: [0.015, 0.0085, 0.75], sleepy: [0.014, 0.009, 0.65], stare: [0.013, 0.013, 0.65] };   // 가로·세로 반지름(m), 가장 작은 가로 반지름(px)
const BROW_TILT = { flat: [0, 0], up: [0.004, -0.005], sad: [-0.005, 0.003] };   // 안쪽·바깥쪽 끝을 내리는 만큼(m)
function drawFace(h, s, b, front, face, mood) {
  const fw = 0.148 * s;
  if (fw < FACE_PX.eyes || front < 0.2) return;
  const full = fw >= FACE_PX.full, sq = Math.min(1, front), turn = b ? clamp((b.x - h.x) / (0.12 * s), -1, 1) : 0, cx = h.x + turn * 0.055 * s;
  const X = (o) => cx + o * s * sq, Y = (o) => h.y + o * s, ex = Math.max(0.03 * s * sq, 1), ey = Y(0.006);   // 두 눈은 1px 넘게 띄운다(작은 얼굴에서 붙지 않게)
  const blobs = (list, color) => {   // [x, y, 가로, 세로 반지름, 아래 반만] 여럿을 한 번에 칠한다
    ctx.fillStyle = color; ctx.beginPath();
    for (const [x, y, rx, ry, half] of list) { const a = Math.max(0.5, rx); ctx.moveTo(x + a, y); ctx.ellipse(x, y, a, Math.max(0.5, ry), 0, 0, half ? Math.PI : Math.PI * 2); ctx.closePath(); }
    ctx.fill();
  };
  const strokes = (list, color, w) => {   // [x0, y0, 조절점 x, y, x1, y1] 굽은 선 여럿
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, w * s); ctx.beginPath();
    for (const [x0, y0, qx, qy, x1, y1] of list) { ctx.moveTo(x0, y0); ctx.quadraticCurveTo(qx, qy, x1, y1); }
    ctx.stroke();
  };
  const cap = ctx.lineCap;
  ctx.lineCap = 'round';
  if (face.extra === 'beard') { ctx.fillStyle = 'rgba(33,26,22,0.88)'; ctx.beginPath(); ctx.ellipse(h.x, h.y + 0.005 * s, 0.074 * s, 0.098 * s, 0, BEARD_A, Math.PI - BEARD_A); ctx.closePath(); ctx.fill(); }
  if (face.extra === 'eyeBlack') blobs([-1, 1].map((e) => [cx + e * ex, ey + Math.max(0.017 * s, 1.2), 0.015 * s * sq, 0.0045 * s]), '#121212');
  const big = mood === 'wow' ? 1.3 : 1, eye = mood === 'wow' && face.eye === 'sleepy' ? 'dot' : face.eye;   // 놀라면 눈이 커지고 졸린 눈도 뜬다
  if (face.shades) {
    if (full) { blobs([-1, 1].map((e) => [cx + e * ex, ey, 0.021 * s * sq, 0.0135 * s]), FACE_SHADES); strokes([[cx - ex, ey - 0.004 * s, cx, ey - 0.006 * s, cx + ex, ey - 0.004 * s]], FACE_SHADES, 0.004); }
    else blobs([[cx, ey, ex + 0.016 * s * sq, 0.011 * s]], FACE_SHADES);   // 작으면 두 알이 이어진 검은 띠
  } else if (eye === 'stare' && full && 0.016 * s * sq >= 1.2) {   // 부릅뜬 눈: 흰자가 보일 만큼 크면 흰자와 눈동자
    blobs([-1, 1].map((e) => [cx + e * ex, ey, 0.016 * s * sq * big, 0.014 * s * big]), '#f6f2ea');
    blobs([-1, 1].map((e) => [cx + e * ex + turn * 0.004 * s, ey, 0.0075 * s * big, 0.0075 * s * big]), FACE_INK);
  } else {
    const [rx, ry, min] = EYE_DOT[eye], half = eye === 'sleepy' && full;   // 졸린 눈은 위가 평평한 반달(작으면 가로 막대)
    blobs([-1, 1].map((e) => [cx + e * ex, ey + (half ? 0.002 * s : 0), Math.max(rx * s * sq * big, min), ry * s * big, half]), FACE_INK);
  }
  if (full) {
    const brow = mood === 'sad' ? 'sad' : face.brow, by = Y(mood === 'wow' ? -0.017 : -0.011);   // 아쉬우면 눈썹 안쪽이 올라가고(눈썹 없는 얼굴도), 놀라면 눈썹이 뜬다
    if (brow !== 'none') { const [inner, outer] = BROW_TILT[brow]; strokes([-1, 1].map((e) => [X(e * 0.013), by + inner * s, X(e * 0.029), by + (inner + outer) / 2 * s, X(e * 0.045), by + outer * s]), FACE_INK, 0.006); }
    if (face.nose === 'dot') blobs([[X(0.002), Y(0.036), 0.0065 * s * sq, 0.0055 * s]], FACE_NOSE);
    else if (face.nose === 'line') strokes([[X(0.003), Y(0.02), X(-0.006), Y(0.04), X(0.006), Y(0.041)]], FACE_NOSE, 0.005);
  }
  if (face.extra === 'mustache') blobs([-1, 1].map((e) => [X(e * 0.014), Y(0.049), 0.017 * s * sq, 0.0085 * s]), FACE_INK);
  if (fw >= FACE_PX.mouth) {
    const m = mood ?? face.mouth;
    if (m === 'wow') blobs([[X(0), Y(0.066), 0.011 * s * sq, 0.015 * s]], FACE_OPEN);   // 놀람: 크게 벌린 o
    else if (m === 'grin') blobs([[X(0), Y(0.057), 0.022 * s * sq, 0.014 * s, true]], FACE_OPEN);   // 웃음: 벌린 입(아래 반달)
    else if (m === 'o') blobs([[X(0), Y(0.063), 0.008 * s * sq, 0.009 * s]], FACE_LIP);
    else { const L = MOUTH_LINE[m]; strokes([[X(L[0]), Y(L[1]), X(L[2]), Y(L[3]), X(L[4]), Y(L[5])]], FACE_LIP, 0.006); }
  }
  ctx.lineCap = cap;
}
function drawBatterFigure(k, col, dy = 0) {
  if (camMoved() && k.world && k.chest[2] - cam.z < 1.5) return;   // 따라가는 카메라 곁을 지나는 사람은 그리지 않는다(뒤로 넘어간 점이 버려져 모양이 깨진다)
  const P = (p) => { const q = k.world ? project(p[0], p[1], p[2]) : batterPoint(p); return q ? { x: q.x, y: q.y + dy, s: q.s } : null; };
  const c0 = P(k.chest), p0 = P(k.pelvis);
  if (!c0 || !p0) return;
  const lod = c0.s > 150 ? 2 : c0.s > 30 ? 1 : 0;   // 크기별 자세함: 2 타자(전부), 1 투수·주자·가까운 수비, 0 먼 수비(단순, 팔다리 12% 굵게)
  const look = k.plain ? {} : currentLook();   // 투수·수비수(plain)에게는 상점 물건을 입히지 않는다
  const ufx = fxOf(look.uniform), gfx = fxOf(look.glove);   // 유니폼 무늬(금장·네온·줄무늬·올드·무지개·체크·꽃무늬·은하수), 장갑 효과(호피·불꽃·고양이 발·곰 발바닥)
  const fancyU = ufx === 'legend' || ufx === 'neon';   // 깃·소매 끝에 금 파이핑이나 네온관을 두르는 고가 유니폼
  if (ufx === 'rainbow') col = rainbowColors(col, c0, fxTime());
  else if (ufx === 'galaxy') col = galaxyColors(col, c0, fxTime());
  const ax = k.axes ?? { lc: k.left(k.shTurn), fc: k.facing(k.shTurn), lp: k.left(k.hipTurn), fp: k.facing(k.hipTurn) };
  const Ls = n2(c0.x < view.w / 2 ? 0.35 : -0.35, -1);   // 화면에서 빛이 오는 쪽(위, 경기장 가운데 쪽)
  const lw = Math.max(0.5, Math.min(2.4, 0.011 * c0.s));
  const nB = [2, 3, 5][lod];   // 뼈 하나를 몇 칸으로 나눠 윤곽을 만들지

  const stroke = (pts) => {
    if (!smoothPath(pts)) return;
    ctx.lineJoin = 'round'; ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
  };
  const fill = (pts, color, line = true) => {
    if (!smoothPath(pts)) return false;
    ctx.fillStyle = color; ctx.fill();
    if (line) stroke(pts);
    return true;
  };
  // 3D 두 점 사이를 n칸으로 나눈 화면 점과 반지름(px). prof(t)는 { r, fr(앞쪽 볼록), bk(뒤쪽 볼록) } 미터.
  // 아주 작게 보이는 사람(먼 수비수)은 실제 굵기면 젓가락처럼 보여서 12% 굵게 그린다
  const thick = lod === 0 ? 1.12 : 1;
  const samples = (a, b, n, prof, from = 0, to = 1, skipFirst = false) => {
    const out = [];
    for (let i = skipFirst ? 1 : 0; i <= n; i++) {
      const t = lerp(from, to, i / n), q = P(V.add(a, V.mul(V.sub(b, a), t)));
      if (!q) continue;
      const pr = prof(i / n), m = q.s * thick;
      out.push({ x: q.x, y: q.y, r: pr.r * m, fr: (pr.fr ?? 0) * m, bk: (pr.bk ?? 0) * m });
    }
    return out;
  };
  // 3D 방향 d가 화면에서 어느 쪽인지(길이는 화면에 누운 정도, 카메라 쪽을 보면 0에 가깝다)
  const screenDir = (p, d) => {
    const a = P(p), b = P(V.add(p, V.mul(d, 0.1)));
    if (!a || !b) return null;
    const m = Math.min(1, Math.hypot(b.x - a.x, b.y - a.y) / (0.1 * a.s)), u = n2(b.x - a.x, b.y - a.y);
    return { x: u.x * m, y: u.y * m };
  };

  // 이어진 팔다리 윤곽. 왼쪽(L)·오른쪽(R) 가장자리, 가운데 줄(C), 닫힌 윤곽을 돌려준다. caps는 시작·끝을 둥글게 내미는 정도
  function limb(pts, front, caps = [0.8, 0.8]) {
    const L = [], R = [], C = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], d = n2(b.x - a.x, b.y - a.y), n = { x: -d.y, y: d.x };
      const q = pts[i], f = front ? dot2(n, front) : 0;
      const rl = q.r + (f > 0 ? q.fr * f : q.bk * -f), rr = q.r + (f > 0 ? q.bk * f : q.fr * -f);
      L.push({ x: q.x + n.x * rl, y: q.y + n.y * rl }); R.push({ x: q.x - n.x * rr, y: q.y - n.y * rr }); C.push({ x: q.x, y: q.y, n, rl, rr });
    }
    const e = pts[pts.length - 1], e2 = pts[pts.length - 2] ?? e, de = n2(e.x - e2.x, e.y - e2.y);
    const s0 = pts[0], s1 = pts[1] ?? s0, ds = n2(s0.x - s1.x, s0.y - s1.y);
    const outline = [...L, { x: e.x + de.x * e.r * caps[1], y: e.y + de.y * e.r * caps[1] }, ...R.slice().reverse(), { x: s0.x + ds.x * s0.r * caps[0], y: s0.y + ds.y * s0.r * caps[0] }];
    return { L, R, C, outline };
  }
  // 빛 반대쪽 가장자리에 그늘 띠(가운데를 조금 넘는 데까지)
  function shadeLimb(m) {
    if (m.C.length < 2) return;
    const mid = m.C[Math.floor(m.C.length / 2)], leftLit = dot2(mid.n, Ls) > 0, sgn = leftLit ? -1 : 1;
    const outer = leftLit ? m.R : m.L;
    const inner = m.C.map((c) => { const r = (leftLit ? c.rr : c.rl) * 0.12; return { x: c.x + sgn * c.n.x * r, y: c.y + sgn * c.n.y * r }; });
    if (smoothPath([...outer, ...inner.reverse()])) { ctx.fillStyle = FIG_SHADE; ctx.fill(); }
  }

  function drawLeg(side, far) {
    const hipIn = V.add(k.pelvis, V.add(V.mul(V.sub(k.hips[side], k.pelvis), 0.78), [0, -0.03, 0]));   // 다리 윤곽은 엉덩이 관절보다 조금 안쪽·아래에서 시작(엉덩이가 넓어 보이지 않게)
    const knee = k.knees[side], foot = k.feet[side], front = screenDir(knee, ax.fp);
    const pts = [
      ...samples(hipIn, knee, nB, (t) => ({ r: lerp(0.088, 0.06, t), fr: 0.013 * Math.sin(Math.PI * t), bk: 0.005 * Math.sin(Math.PI * t) })),
      ...samples(knee, foot, nB, (t) => ({ r: lerp(0.06, 0.054, t) + (t > 0.85 ? 0.004 : 0), bk: 0.012 * Math.sin(Math.PI * Math.min(1, t * 1.25)) }), 0, 0.64, true),   // 바지는 정강이 64%까지
    ];
    const sock = samples(knee, foot, Math.max(2, nB - 1), (t) => ({ r: lerp(0.045, 0.036, t), bk: 0.006 * (1 - t) }), 0.6, 0.93);
    if (sock.length > 1) { const m = limb(sock, front); fill(m.outline, col('accent')); shadeLimb(m); }
    const m = limb(pts, front);
    fill(m.outline, col(far ? 'pantsShade' : 'pants'), false);
    shadeLimb(m);
    if ((lod >= 1 || fancyU) && m.C.length > 2) {   // 바지 바깥 옆줄(보조색): 골반에서 더 먼 쪽 가장자리를 따라간다. 금장·네온은 작게 보여도 그린다
      const mid = Math.floor(m.C.length / 2), off = (q) => Math.abs(dot2({ x: q.x - p0.x, y: q.y - p0.y }, perp));
      const outerL = off(m.L[mid]) > off(m.R[mid]), sgn = outerL ? 1 : -1;
      const edge = (u) => m.C.map((c) => { const r = (outerL ? c.rl : c.rr) * u; return { x: c.x + sgn * c.n.x * r, y: c.y + sgn * c.n.y * r }; });
      if (ufx === 'legend') {   // 은은한 금 줄무늬 셋(한 번에 긋는다)과 바깥 옆 금 파이핑
        if (c0.s > 70) {
          ctx.strokeStyle = 'rgba(226,186,80,0.24)'; ctx.lineWidth = Math.max(0.5, 0.0045 * c0.s); ctx.beginPath();
          for (const u of [-0.58, -0.16, 0.26]) m.C.forEach((c, i) => { const r = (c.rl + c.rr) / 2 * u, x = c.x + sgn * c.n.x * r, y = c.y + sgn * c.n.y * r; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
          ctx.stroke();
        }
        goldCord(edge(0.7), Math.max(0.8, 0.011 * c0.s), side === 'l' ? 0.4 : 1.3, lod === 2);
      } else if (ufx === 'neon') neonLine(edge(0.48), NEON.cyan, Math.max(0.8, 0.009 * c0.s), neonBreath(), lod === 2 ? (side === 'l' ? 0 : 0.8) : null, lod === 2);   // 안쪽으로 들여 번짐도 바지 안
      else {
        if (ufx === 'stripe' && c0.s > 70) {   // 줄무늬: 팀 색 세로 줄 다섯(금장의 금 줄과 같은 자리 셈)
          ctx.strokeStyle = hexAlpha(col('accent'), 0.5); ctx.lineWidth = Math.max(0.5, 0.0045 * c0.s); ctx.beginPath();
          for (const u of [-0.64, -0.32, 0, 0.32, 0.64]) m.C.forEach((c, i) => { const r = (c.rl + c.rr) / 2 * u, x = c.x + sgn * c.n.x * r, y = c.y + sgn * c.n.y * r; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
          ctx.stroke();
        }
        const line = edge(0.8);
        ctx.strokeStyle = col('accent'); ctx.lineWidth = Math.max(0.6, 0.009 * c0.s); ctx.lineJoin = 'round';
        ctx.beginPath(); line.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      }
    }
    if (ufx === 'galaxy' && c0.s > 70 && m.C.length > 2) legStars(m, side);
    stroke(m.outline);
    drawShoe2(side);
  }
  // 신발: 엉덩이가 보는 쪽(조금 바깥)으로 놓인 0.27m 스파이크를 3D로 그린다. 상점 신발(fx)은 지금 그림 그대로
  function drawShoe2(side) {
    const f = P(k.feet[side]);
    if (!f) return;
    const fx = fxOf(look.shoe), kicked = (fx || !k.feetDir) && k.soles?.[side] > 0.05;   // 뒤로 차올린 발은 발끝이 아래로 서서 땅에 누운 신발 모양이 맞지 않는다
    const act = fx === 'rocket' || fx === 'bolt' ? shoeAct(side, f) : null;   // 뛸 때 효과가 나는 신발은 빠르기·디딘 때·뒤쪽을 넘긴다(차올린 발도 밑창 대신 효과로 보인다)
    if (fx) drawShoe(f, f.s, k.front ?? batSide(), col, fx, true, act);
    else if (kicked) ellipseAt(f, 0.06 * f.s, 0.12 * f.s, col('shoe'));
    else if (k.feetDir) drawShoeTilt(side);
    else {
      const F = k.feet[side], out = side === 'l' ? ax.lp : V.mul(ax.lp, -1);
      const d = unit3([ax.fp[0] + out[0] * 0.25, 0, ax.fp[2] + out[2] * 0.25]), w = unit3([out[0], 0, out[2]]), y0 = F[1] - 0.05;
      const at = (fwd, lat, up) => P([F[0] + d[0] * fwd + w[0] * lat, y0 + up, F[2] + d[2] * fwd + w[2] * lat]);
      const sole = [at(-0.07, 0.032, 0), at(0.03, 0.046, 0), at(0.14, 0.042, 0), at(0.185, 0.012, 0.012), at(0.185, -0.012, 0.012), at(0.14, -0.042, 0), at(0.03, -0.046, 0), at(-0.07, -0.032, 0), at(-0.085, 0, 0.006)];
      const top = [at(-0.07, 0.03, 0.13), at(0.0, 0.036, 0.12), at(0.09, 0.03, 0.06), at(0.09, -0.03, 0.06), at(0.0, -0.036, 0.12), at(-0.07, -0.03, 0.13)];
      fill(hull([...sole, ...top]), col('shoe'));
      if (lod >= 1) {   // 밑창: 아래 가장자리에 옅은 띠
        const lowS = sole.filter(Boolean), lowT = lowS.map((p) => ({ x: p.x, y: p.y - 0.012 * f.s }));
        if (smoothPath([...lowS, ...lowT.reverse()])) { ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill(); }
      }
    }
    if (kicked && !act) ellipseAt({ x: f.x, y: f.y - 0.03 * f.s }, 0.05 * f.s, 0.1 * f.s, `rgba(232,228,218,${(0.95 * k.soles[side]).toFixed(2)})`);   // 차올린 발의 밑창
  }
  // 뛰는 사람의 신발: 발목 각(k.feetDir)대로 기운다. 뗄 때 발끝이 내려가고, 차올린 발은 밑창이 뒤를 본다(카메라 쪽이면 밑창을 칠한다)
  function drawShoeTilt(side) {
    const F = k.feet[side], fd = k.feetDir[side], out = side === 'l' ? ax.lp : V.mul(ax.lp, -1), fs = P(F)?.s ?? 0;
    const h = unit3([ax.fp[0] + out[0] * 0.25, 0, ax.fp[2] + out[2] * 0.25]), w = unit3([out[0], 0, out[2]]);
    const p = Math.atan2(fd[1], Math.hypot(fd[0], fd[2]) * (V.dot(fd, ax.fp) < 0 ? -1 : 1)), d = V.add(V.mul(h, Math.cos(p)), [0, Math.sin(p), 0]), u = V.add(V.mul(h, -Math.sin(p)), [0, Math.cos(p), 0]);
    const at = (fwd, lat, up) => P(V.add(F, V.add(V.add(V.mul(d, fwd), V.mul(w, lat)), V.mul(u, up - 0.05))));
    const sole = [at(-0.07, 0.032, 0), at(0.03, 0.046, 0), at(0.14, 0.042, 0), at(0.185, 0.012, 0.012), at(0.185, -0.012, 0.012), at(0.14, -0.042, 0), at(0.03, -0.046, 0), at(-0.07, -0.032, 0), at(-0.085, 0, 0.006)];
    const top = [at(-0.07, 0.03, 0.13), at(0.0, 0.036, 0.12), at(0.09, 0.03, 0.06), at(0.09, -0.03, 0.06), at(0.0, -0.036, 0.12), at(-0.07, -0.03, 0.13)];
    fill(hull([...sole, ...top]), col('shoe'));
    if (lod < 1) return;
    const face = -V.dot(u, unit3(V.sub([cam.x, cam.y, cam.z], F)));
    if (face > 0.2) { if (smoothPath(sole)) { ctx.fillStyle = `rgba(232,228,218,${(0.9 * clamp((face - 0.2) / 0.4, 0, 1)).toFixed(2)})`; ctx.fill(); } }
    else if (Math.abs(p) < 0.35) {
      const lowS = sole.filter(Boolean), lowT = lowS.map((q) => ({ x: q.x, y: q.y - 0.012 * fs }));
      if (smoothPath([...lowS, ...lowT.reverse()])) { ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill(); }
    }
  }
  // 뛰는 주자(stride)면 빠르기, 이 발을 디딘 뒤 시간, 발 뒤쪽이 화면에서 어느 쪽인지(0.3m 뒤 점을 비춰 본다). 서 있으면 빠르기 0
  function shoeAct(side, f) {
    const st = k.stride, kn = P(k.knees[side]), up = kn ? n2(kn.x - f.x, kn.y - f.y) : { x: 0, y: -1 }, seed = side === 'l' ? 0 : 1;
    if (!st) return { v: 0, up, seed };
    const b = P(V.sub(k.feet[side], V.mul(st.fwd, 0.3))), d = b ? Math.hypot(b.x - f.x, b.y - f.y) : 0;
    return { v: st.v, age: st[side].age, n: st[side].n, back: d > 0.01 ? { x: (b.x - f.x) / d, y: (b.y - f.y) / d } : { x: -(k.front ?? 1), y: 0 }, fore: Math.min(1, d / (0.3 * f.s)), up, seed };
  }

  function drawArm(side, far) {
    const sh = V.add(k.chest, V.mul(V.sub(k.shoulders[side], k.chest), 0.92)), el = k.elbows[side];
    let hand = k.hands?.[side] ?? k.hand;
    if (!k.hands && !k.noBat && side === 'r') hand = V.add(k.hand, V.mul(V.sub(k.tip, k.hand), 0.1));   // 타자 오른손(위 손)은 왼손보다 배트 끝 쪽
    const wrist = V.add(el, V.mul(V.sub(hand, el), 0.88));
    const upper = (t) => ({ r: lerp(0.058, 0.041, t) });   // 어깨(삼각근)에서 팔꿈치로 가늘어진다
    const pts = [
      ...samples(sh, el, nB, upper),
      ...samples(el, wrist, nB, (t) => ({ r: t < 0.3 ? lerp(0.041, 0.046, t / 0.3) : lerp(0.046, 0.029, (t - 0.3) / 0.7) }), 0, 1, true),   // 아래팔은 팔꿈치 아래가 볼록
    ];
    const arm = limb(pts, null);
    fill(arm.outline, col('sleeve'), false);
    shadeLimb(arm);
    stroke(arm.outline);
    // 상의 반소매: 팔과 같은 굵기(조금 헐렁하게)로 어깨에서 위팔 55%까지, 끝은 평평하게. 팔 윤곽으로 잘라(clip) 칠하면 폰에서 장면 수가 10%쯤 줄었다
    const slv = samples(sh, el, Math.max(2, nB - 1), (t) => ({ r: upper(t * 0.55).r + 0.004 }), 0, 0.55);
    if (slv.length > 1) {
      const m = limb(slv, null, [0.8, 0]);
      fill(m.outline, col(far ? 'shade' : 'jersey'), false);
      shadeLimb(m);
      // 윤곽선은 소매 옆선에만. 어깨 쪽 둥근 끝까지 그으면 위팔이 카메라 쪽을 볼 때(타자 준비 자세) 어깨에 공 두 개가 붙은 것처럼 보였다
      for (const edge of [m.L, m.R]) {
        ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.lineJoin = 'round';
        ctx.beginPath(); edge.slice(1).forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      }
      // 소매 끝 단(보조색 줄)은 소매가 옆으로 누워 보일 때만. 끝에서 본 소매를 가로지르면 끈처럼 보였다
      const e = m.L.length - 1, s0 = slv[0], s1 = slv[slv.length - 1];
      if (lod >= 1 && e > 0 && Math.hypot(s1.x - s0.x, s1.y - s0.y) > 1.6 * s1.r) {
        if (fancyU) {   // 고가 유니폼 소매 끝: 금 파이핑·분홍 네온. 끝을 들이고 굵기만큼 소매 쪽으로 옮겨 소매 밖으로 안 나가게
          const d = n2(s0.x - s1.x, s0.y - s1.y), w = Math.max(0.8, 0.009 * c0.s), cut = ufx === 'neon' ? 0.22 : 0.14;
          const cuff = [cut, 1 - cut].map((u) => ({ x: lerp(m.L[e].x, m.R[e].x, u) + d.x * w * 0.8, y: lerp(m.L[e].y, m.R[e].y, u) + d.y * w * 0.8 }));
          if (ufx === 'legend') goldCord(cuff, w, side === 'l' ? 2.1 : 0.9, lod === 2); else neonLine(cuff, NEON.pink, w * 0.85, neonBreath(0.6), null, lod === 2);
        } else if (ufx === 'santa') {   // 산타 옷 소매 끝: 흰 털 단
          const cap = ctx.lineCap; ctx.lineCap = 'round';
          ctx.strokeStyle = FUR.fur; ctx.lineWidth = Math.max(1, 0.028 * c0.s);
          ctx.beginPath(); ctx.moveTo(m.L[e].x, m.L[e].y); ctx.lineTo(m.R[e].x, m.R[e].y); ctx.stroke(); ctx.lineCap = cap;
        } else {
          ctx.strokeStyle = col('accent'); ctx.lineWidth = Math.max(0.6, 0.008 * c0.s);
          ctx.beginPath(); ctx.moveTo(m.L[e].x, m.L[e].y); ctx.lineTo(m.R[e].x, m.R[e].y); ctx.stroke();
        }
      }
    }
    const hp = k.hands && !(k.grip === 2 || (k.grip === 1 && side === 'r')) ? P(hand) : null;   // 타자 손은 배트와 함께 그린다(세리머니는 쥔 손만)
    if (!hp) return;
    if (k.mitt === side) {   // 투수·수비수 글러브: 손목에서 손 쪽으로 누운 타원과 주머니
      const wp = P(wrist), ang = wp ? Math.atan2(hp.y - wp.y, hp.x - wp.x) : 0;
      ctx.save(); ctx.translate(hp.x, hp.y); ctx.rotate(ang);
      ctx.fillStyle = col('glove'); ctx.beginPath(); ctx.ellipse(0.02 * hp.s, 0, 0.11 * hp.s, 0.095 * hp.s, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
      ctx.fillStyle = col('pocket'); ctx.beginPath(); ctx.ellipse(0.03 * hp.s, 0.01 * hp.s, 0.055 * hp.s, 0.05 * hp.s, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    } else {
      if (gfx === 'fire' && !k.bare && lod >= 1) gloveGlow(hp, 0.08 * hp.s, fxTime());   // 친 뒤 뛰는 주자의 불꽃 장갑은 번짐만
      ellipseAt(hp, 0.036 * hp.s, 0.04 * hp.s, col(k.bare ? 'skin' : 'glove'));
      if (!k.bare && lod >= 1) gloveMarks(gfx, hp.x, hp.y, 0.036 * hp.s, 0.04 * hp.s, false);
      if (k.ball === side) ellipseAt({ x: hp.x, y: hp.y - 0.03 * hp.s }, 0.037 * hp.s, 0.037 * hp.s, '#ffffff');
    }
  }

  // 몸통 단면: 골반(v=0)에서 가슴(v=1, 어깨 높이)까지 축을 섞어 돌리고, 화면에서 척추에 수직인 방향으로 가장 바깥 두 점을 고른다.
  // extra는 그 높이에서 윤곽에 넣을 3D 점과 반지름(어깨 관절의 삼각근)
  const spine = unit3(V.sub(k.chest, k.pelvis)), spineLen = V.len(V.sub(k.chest, k.pelvis));
  const sp = n2(c0.x - p0.x, c0.y - p0.y), perp = { x: -sp.y, y: sp.x }, N = [8, 10, 14][lod];
  const level = (v, w, d, extra = []) => {
    const t = clamp(v, 0, 1), a = unit3(V.add(V.mul(ax.lp, 1 - t), V.mul(ax.lc, t))), f = unit3(V.add(V.mul(ax.fp, 1 - t), V.mul(ax.fc, t)));
    const c = V.add(k.pelvis, V.mul(spine, spineLen * v));
    let lo = null, hi = null, lv = Infinity, hv = -Infinity;
    const take = (q) => { const pr = dot2(q, perp); if (pr < lv) { lv = pr; lo = q; } if (pr > hv) { hv = pr; hi = q; } };
    for (let i = 0; i < N; i++) {
      const ang = i / N * Math.PI * 2, q = P(V.add(c, V.add(V.mul(a, w * Math.cos(ang)), V.mul(f, d * Math.sin(ang)))));
      if (q) take(q);
    }
    for (const [p3, r] of extra) {
      const q = P(p3);
      if (q) for (const e of [-1, 1]) take({ x: q.x + perp.x * r * q.s * e, y: q.y + perp.y * r * q.s * e, s: q.s });
    }
    return { lo, hi, f };
  };
  const outlineOf = (lvls) => [...lvls.map((l) => l.hi), ...lvls.slice().reverse().map((l) => l.lo)];
  const frontLine = (lvls, sgn) => lvls.map(([v, d]) => P(V.add(V.add(k.pelvis, V.mul(spine, spineLen * v)), V.mul(level(v, 0.01, d).f, sgn * d)))).filter(Boolean);   // 앞(+1)·뒤(-1) 가운데 줄
  function shadeTorso(lvls) {   // 빛 반대쪽 30%에 그늘
    const hiLit = dot2(perp, Ls) > 0, outer = lvls.map((l) => (hiLit ? l.lo : l.hi)), other = lvls.map((l) => (hiLit ? l.hi : l.lo));
    const inner = outer.map((p, i) => (p && other[i] ? { x: lerp(p.x, other[i].x, 0.3), y: lerp(p.y, other[i].y, 0.3) } : null));
    if (smoothPath([...outer, ...inner.reverse()])) { ctx.fillStyle = FIG_SHADE; ctx.fill(); }
  }
  function backDetail() {   // 등이 보이면(타자처럼 크게 보일 때만) 척추 골과 바지 위로 접힌 셔츠 주름
    const camL = k.world ? [cam.x, cam.y, cam.z] : [-batterShift(), cam.y, cam.z];   // 타자 뼈대 좌표에서 본 카메라
    const vis = V.dot(V.mul(ax.fc, -1), unit3(V.sub(camL, k.chest)));
    if (vis < 0.15) return;
    const a = Math.min(1, (vis - 0.15) / 0.3), line = frontLine([[1.04, 0.1], [0.86, 0.128], [0.66, 0.12], [0.42, 0.108], [0.26, 0.112]], -1);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = `rgba(0,0,0,${(0.2 * a).toFixed(3)})`;
    if (line.length > 2) { ctx.lineWidth = 0.012 * c0.s; ctx.beginPath(); line.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke(); }
    ctx.lineWidth = 0.007 * c0.s;
    for (const [v, u0, u1, sag] of [[0.3, 0.22, 0.62, 0.012], [0.34, 0.45, 0.85, 0.01], [0.27, 0.55, 0.78, 0.008]]) {
      const l = level(v, 0.155, 0.11);
      if (!l.lo || !l.hi) continue;
      const A = { x: lerp(l.lo.x, l.hi.x, u0), y: lerp(l.lo.y, l.hi.y, u0) }, B = { x: lerp(l.lo.x, l.hi.x, u1), y: lerp(l.lo.y, l.hi.y, u1) };
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.quadraticCurveTo((A.x + B.x) / 2 + sp.x * sag * c0.s, (A.y + B.y) / 2 + sp.y * sag * c0.s, B.x, B.y); ctx.stroke();
    }
  }
  function drawTorso() {
    const delt = (up, r) => ['l', 'r'].map((side) => [V.add(V.add(k.chest, V.mul(V.sub(k.shoulders[side], k.chest), 0.92)), V.mul(spine, up)), r]);   // 어깨 관절(삼각근)
    // [v, 단면 반폭, 반두께, 더할 점]. 허리(0.42)가 가슴(0.86)보다 좁고, 1.07~1.16은 어깨에서 목으로 내려오는 승모근 비탈
    const J = (lod === 0 ? [[0.2, 0.158, 0.11], [0.6, 0.168, 0.118], [1.0, 0.19, 0.125, delt(0, 0.05)], [1.16, 0.075, 0.06]]
      : [[0.2, 0.16, 0.112], [0.42, 0.152, 0.108], [0.66, 0.172, 0.12], [0.86, 0.186, 0.128], [1.0, 0.19, 0.125, delt(0, 0.055)], [1.07, 0.16, 0.1, delt(0.03, 0.04)], [1.16, 0.075, 0.06]])
      .map(([v, w, d, ex]) => level(v, w, d, ex));
    const Pn = [[-0.16, 0.15, 0.11], [-0.04, 0.172, 0.125], [0.1, 0.168, 0.118], [0.24, 0.162, 0.114]].map(([v, w, d]) => level(v, w, d));
    const jersey = outlineOf(J);
    fill(jersey, col('jersey'), false);
    shadeTorso(J);
    if (lod === 2) backDetail();
    const ink = ufx === 'stripe' ? [rgbOf(col('accent')), [0.22, 0.38, 0.55]] : [];   // 줄무늬 유니폼은 팀 색 줄을 금장보다 진하게
    if ((ufx === 'legend' || ufx === 'stripe') && c0.s > 70) pinstripes([[0.2, 0.155, 0.108], [0.42, 0.147, 0.104], [0.66, 0.167, 0.116], [0.86, 0.18, 0.124], [1.0, 0.184, 0.121], [1.07, 0.155, 0.097]], ...ink);
    if (c0.s > 70) {   // 2026-11-12 더한 유니폼 무늬(작게 보이는 주자는 바탕색만)
      if (ufx === 'check') checkPattern();
      else if (ufx === 'flower') flowerPrint();
      else if (ufx === 'galaxy') { galaxyStars(false); shootingStar(); }
    }
    stroke(jersey);
    if (ufx === 'neon') neonSeams(J, lod === 0 ? 2 : 4);
    fill(outlineOf(Pn), col('pants'));
    shadeTorso(Pn);
    if ((ufx === 'legend' || ufx === 'stripe') && lod === 2) pinstripes([[-0.16, 0.145, 0.106], [-0.04, 0.166, 0.121], [0.1, 0.163, 0.114], [0.24, 0.157, 0.11]], ...ink);
    if (ufx === 'galaxy' && lod === 2) galaxyStars(true);
    const b1 = level(0.17, 0.168, 0.12), b2 = level(0.235, 0.166, 0.118);   // 벨트
    if (b1.lo && b1.hi && b2.lo && b2.hi) {
      ctx.fillStyle = col('belt'); ctx.beginPath(); ctx.moveTo(b1.lo.x, b1.lo.y); ctx.lineTo(b1.hi.x, b1.hi.y); ctx.lineTo(b2.hi.x, b2.hi.y); ctx.lineTo(b2.lo.x, b2.lo.y); ctx.closePath(); ctx.fill();
      if (ufx === 'neon') neonLine([0.16, 0.84].map((u) => ({ x: lerp(lerp(b1.lo.x, b2.lo.x, 0.5), lerp(b1.hi.x, b2.hi.x, 0.5), u), y: lerp(lerp(b1.lo.y, b2.lo.y, 0.5), lerp(b1.hi.y, b2.hi.y, 0.5), u) })), NEON.pink, Math.max(0.7, 0.007 * c0.s), neonBreath(0.6), null, lod === 2);   // 빛나는 허리띠
    }
    if (ufx === 'santa' && lod >= 1) santaHem();
    if (!k.plain && lod >= 1) drawBackNumber(k, P, col, jersey);   // 등번호는 새 상의 윤곽 안으로 자른다
    if (k.world && lod >= 1 && V.dot(ax.fc, unit3(V.sub([cam.x, cam.y, cam.z], k.chest))) > 0.25) {   // 앞이 보이면 단추선(보조색). 높이마다 그 높이의 앞면을 따라가서 몸이 꼬이면 같이 휜다
      const line = frontLine([[1.1, 0.09], [0.86, 0.128], [0.66, 0.12], [0.42, 0.108], [0.24, 0.114]], 1);
      if (line.length > 2 && ufx === 'legend') {   // 금장: 금 파이핑 단추선에 금 단추 넷
        goldCord(line, Math.max(0.8, 0.01 * c0.s), 1.7, lod === 2);
        for (const u of [0.18, 0.4, 0.62, 0.84]) { const b = polyPart(line, 0, u).pop(); if (b) ellipseAt(b, 0.011 * c0.s, 0.011 * c0.s, GOLD.light); }
      } else if (line.length > 2 && ufx === 'neon') neonLine(line, NEON.cyan, Math.max(0.8, 0.008 * c0.s), neonBreath(), lod === 2 ? 0.5 : null, lod === 2);
      else if (line.length > 2 && ufx === 'santa') {   // 산타 옷 앞: 흰 털 여밈과 벨트의 금 버클
        const cap = ctx.lineCap; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        strokePoly(line.slice(0, -1), Math.max(1, 0.03 * c0.s), FUR.fur); ctx.lineCap = cap;
        const bk = line[line.length - 1], r = 0.022 * c0.s;
        ctx.strokeStyle = GOLD.mid; ctx.lineWidth = Math.max(0.8, 0.008 * c0.s); ctx.strokeRect(bk.x - r, bk.y - r * 0.8, r * 2, r * 1.6);
      } else if (line.length > 2) {
        ctx.strokeStyle = col('accent'); ctx.lineWidth = Math.max(0.6, 0.012 * c0.s); ctx.lineJoin = 'round';
        ctx.beginPath(); line.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.stroke();
      }
    }
  }
  // ----- 고가 유니폼 무늬(위 '고가 유니폼' 참고) -----
  const camSk = k.world ? [cam.x, cam.y, cam.z] : [-batterShift(), cam.y, cam.z];   // 뼈대 좌표에서 본 카메라(backDetail과 같다)
  const frameAt = (v) => { const t = clamp(v, 0, 1); return { a: unit3(V.add(V.mul(ax.lp, 1 - t), V.mul(ax.lc, t))), f: unit3(V.add(V.mul(ax.fp, 1 - t), V.mul(ax.fc, t))), c: V.add(k.pelvis, V.mul(spine, spineLen * v)) }; };   // level과 같은 단면 축
  // 금장 세로 줄무늬: 단면(반폭 w·반두께 d, 몸통보다 조금 작게) 둘레 18곳을 높이마다 이어 긋고, 그 면이 카메라를 보는 만큼만 진하게 긋는다.
  // 옆으로 돌아간 줄은 옅어지다 사라져서 윤곽 밖으로 안 나가고, 몸이 돌면 줄도 같이 돈다. 진하기 3단계로 묶어 단계마다 한 번에 긋는다(그리기 호출을 줄인다).
  // 뒤쪽 반은 가운데 높이에서 먼저 걸러 점을 만들지 않고, 작게 보이는 주자는 12줄만 긋는다. 체크 유니폼은 굵은 띠(lw)를 12줄(n) 긋는다
  // 단면 F({ a, f, c, w, d }) 둘레 (cs, sn) 자리의 3D 점(surfAt)과 그 면이 카메라를 보는 정도(surfSee, -1~1). 체크·꽃무늬·은하수 별도 같은 셈으로 놓는다
  const surfSee = ({ a, f, w, d }, cs, sn, p) => {
    const nx = a[0] * cs / w + f[0] * sn / d, ny = a[1] * cs / w + f[1] * sn / d, nz = a[2] * cs / w + f[2] * sn / d, tx = camSk[0] - p[0], ty = camSk[1] - p[1], tz = camSk[2] - p[2];
    return (nx * tx + ny * ty + nz * tz) / (Math.hypot(nx, ny, nz) * Math.hypot(tx, ty, tz) || 1);
  };
  const surfAt = ({ a, f, c, w, d }, cs, sn) => [c[0] + a[0] * w * cs + f[0] * d * sn, c[1] + a[1] * w * cs + f[1] * d * sn, c[2] + a[2] * w * cs + f[2] * d * sn];
  function pinstripes(lv, rgb = '226,186,80', al = [0.1, 0.2, 0.3], lw = 0.0045, n = lod === 2 ? 18 : 12) {
    const F = lv.map(([v, w, d]) => ({ ...frameAt(v), w, d })), tiers = [[], [], []], M = F[F.length >> 1], see = surfSee, at = surfAt;
    for (let j = 0; j < n; j++) {
      const th = (j + 0.5) / n * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th), pts = [];
      if (see(M, cs, sn, at(M, cs, sn)) <= 0.3) continue;
      let vis = 1;
      for (const L of F) {
        const p = at(L, cs, sn), q = P(p);
        vis = Math.min(vis, see(L, cs, sn, p));
        if (q) pts.push(q);
      }
      if (vis > 0.3 && pts.length > 1) tiers[vis > 0.6 ? 2 : vis > 0.45 ? 1 : 0].push(pts);
    }
    strokeTiers(tiers, rgb, al, Math.max(0.5, lw * c0.s));
  }
  function strokeTiers(tiers, rgb, al, w) {   // 진하기 단계마다 선들을 한 경로로 모아 한 번에 긋는다(한 경로 안에서는 겹쳐도 더 진해지지 않는다)
    ctx.lineWidth = w;
    tiers.forEach((list, i) => {
      if (!list.length) return;
      ctx.strokeStyle = `rgba(${rgb},${al[i]})`; ctx.beginPath();
      for (const pts of list) pts.forEach((q, j) => (j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.stroke();
    });
  }
  // 체크(700코인, 2026-11-12): 빨강 바탕에 검은 세로띠(금장 줄무늬와 같은 셈, 3cm 굵기 12줄)와 같은 간격의 가로띠를 반투명으로 겹쳐
  // 띠가 겹친 칸이 더 검은 버펄로 체크가 된다. 가로띠는 높이마다 단면 둘레를 잇고, 세로띠처럼 옆으로 돌아간 만큼 옅어지다 사라진다
  function checkPattern() {
    pinstripes(CHECK.lv, CHECK.ink, CHECK.al, 0.03, 12);
    const tiers = [[], [], []], n = 20;
    for (const v of CHECK.rows) {
      const i = CHECK.lv.findIndex((l) => l[0] >= v), [v0, w0, d0] = CHECK.lv[i - 1], [v1, w1, d1] = CHECK.lv[i], u = (v - v0) / (v1 - v0);
      const F = { ...frameAt(v), w: lerp(w0, w1, u), d: lerp(d0, d1, u) }, ring = [];
      for (let j = 0; j < n; j++) { const th = j / n * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th), p = surfAt(F, cs, sn); ring.push({ q: P(p), vis: surfSee(F, cs, sn, p) }); }
      ring.forEach((a, j) => {
        const b = ring[(j + 1) % n], vis = Math.min(a.vis, b.vis);
        if (vis > 0.3 && a.q && b.q) tiers[vis > 0.6 ? 2 : vis > 0.45 ? 1 : 0].push([a.q, b.q]);
      });
    }
    const cap = ctx.lineCap;
    ctx.lineCap = 'round';   // 마디 사이가 벌어지지 않게(한 경로라 겹친 끝이 더 검어지지는 않는다)
    strokeTiers(tiers, CHECK.ink, CHECK.al, Math.max(0.5, 0.03 * c0.s));
    ctx.lineCap = cap;
  }
  // 몸통 높이 v를 두르는 고리를 보이는 정도 3단계로 나눠 out에 담는다(체크 가로띠와 같은 셈). lv는 [높이, 반폭, 반두께] 단면 목록, grow는 단면을 키우는 m
  function ringTiers(v, out, lv, grow) {
    const n = 20, i = Math.max(1, lv.findIndex((l) => l[0] >= v)), [v0, w0, d0] = lv[i - 1], [v1, w1, d1] = lv[i], u = clamp((v - v0) / (v1 - v0), 0, 1);
    const F = { ...frameAt(v), w: lerp(w0, w1, u) + grow, d: lerp(d0, d1, u) + grow }, ring = [];
    for (let j = 0; j < n; j++) { const th = j / n * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th), p = surfAt(F, cs, sn); ring.push({ q: P(p), vis: surfSee(F, cs, sn, p) }); }
    ring.forEach((a, j) => { const b = ring[(j + 1) % n], vis = Math.min(a.vis, b.vis); if (vis > 0.3 && a.q && b.q) out[vis > 0.6 ? 2 : vis > 0.45 ? 1 : 0].push([a.q, b.q]); });
    return ring;
  }
  // 산타 옷(2026-11-23, 겨울 한정): 벨트 아래로 내려온 웃옷 밑단의 흰 털(바지 위, 단면을 조금 키워 몸 둘레에 얹는다)
  const SANTA_PANTS = [[-0.16, 0.15, 0.11], [-0.04, 0.172, 0.125], [0.1, 0.168, 0.118], [0.24, 0.162, 0.114]];
  function santaHem() {
    const fur = [[], [], []], ring = ringTiers(0.1, fur, SANTA_PANTS, 0.006), cap = ctx.lineCap;
    ctx.lineCap = 'round';
    strokeTiers(fur, '246,244,238', [0.75, 0.9, 1], Math.max(0.8, 0.055 * c0.s));
    if (lod === 2) ring.forEach((a, j) => { if (a.q && a.vis > 0.45) ellipseAt({ x: a.q.x, y: a.q.y + (j % 2 ? 1 : -1) * 0.022 * c0.s }, 0.016 * c0.s, 0.013 * c0.s, j % 3 ? FUR.fur : '#e9e6df'); });
    ctx.lineCap = cap;
  }
  // 꽃무늬(800코인, 2026-11-12): 하와이 셔츠처럼 청록 바탕에 큰 꽃(다섯 잎, 빨강·노랑·흰색·분홍)과 초록 잎 둘. 몸통 둘레 정해 둔 자리(FLOWERS)에 놓고
  // 그 면이 카메라를 보는 만큼 보인다(옆으로 돌아간 꽃은 작고 옅게). 천 무늬라 움직이지 않는다
  function flowerPrint() {
    for (const [v, th, size, ci, rot] of FLOWERS) {
      const F = { ...frameAt(v), w: 0.13, d: 0.092 }, cs = Math.cos(th), sn = Math.sin(th), p = surfAt(F, cs, sn), vis = surfSee(F, cs, sn, p);
      if (vis <= 0.4) continue;
      const q = P(p);
      if (!q) continue;
      const r = size * q.s * (0.6 + 0.4 * vis);
      ctx.globalAlpha = Math.min(1, (vis - 0.4) / 0.2);
      ctx.fillStyle = FLOWER.leaf; ctx.beginPath(); petalPath(q.x, q.y, r * 1.35, rot + 2.3, 0.5); petalPath(q.x, q.y, r * 1.2, rot - 2.0, 0.45); ctx.fill();
      ctx.fillStyle = FLOWER.petal[ci]; ctx.beginPath();
      for (let j = 0; j < 5; j++) petalPath(q.x, q.y, r, rot + j * Math.PI * 0.4, 0.95);
      ctx.fill();
      ellipseAt(q, r * 0.22, r * 0.22, FLOWER.heart[ci]);
    }
    ctx.globalAlpha = 1;
  }
  // 은하수 별(galaxyColors 참고): 몸통(pants면 바지) 둘레 정해 둔 자리의 별이 저마다 박자로 숨 쉬듯 반짝이고, 큰 별은 밝을 때 네 갈래로 빛난다.
  // 단면을 몸보다 조금 작게 잡고 카메라를 보는 쪽만 그려서 윤곽 밖으로 안 나간다
  function galaxyStars(pants) {
    const t = fxTime();
    for (const st of galaxyStarList()) {
      if (st.pants !== pants) continue;
      const F = { ...frameAt(st.v), w: 0.14, d: 0.098 }, cs = Math.cos(st.th), sn = Math.sin(st.th), p = surfAt(F, cs, sn), vis = surfSee(F, cs, sn, p);
      if (vis <= 0.3) continue;
      const q = P(p);
      if (!q) continue;
      const tw = 0.5 + 0.5 * Math.sin(t * st.rate + st.ph), r = Math.max(0.5, (0.0035 + 0.0035 * st.size) * q.s * (0.7 + 0.3 * tw));
      ctx.globalAlpha = Math.min(1, (vis - 0.3) / 0.25) * (0.35 + 0.65 * tw);
      ellipseAt(q, r, r, GALAXY.star[st.tone]);
      if (st.big && tw > 0.6) drawSparkle(q, r * (2.5 + 5 * (tw - 0.6)), GALAXY.glint);
    }
    ctx.globalAlpha = 1;
  }
  // 별똥별: 4.5초마다 0.7초 동안 앞섶(카메라를 보는 쪽)을 어깨에서 허리로 비스듬히 지나간다. 머리는 반짝이고 꼬리는 옅어진다
  function shootingStar() {
    const u = (fxTime() % GALAXY.every) / GALAXY.pass;
    if (u >= 1) return;
    const F0 = frameAt(0.6), cam0 = unit3(V.sub(camSk, F0.c)), th0 = Math.atan2(V.dot(cam0, F0.f) * 0.098, V.dot(cam0, F0.a) * 0.14);
    const at = (w) => { const th = th0 + lerp(-0.75, 0.75, w), F = { ...frameAt(lerp(0.95, 0.3, w)), w: 0.14, d: 0.098 }; return P(surfAt(F, Math.cos(th), Math.sin(th))); };
    const head = at(u), tail = at(Math.max(0, u - 0.3)), al = Math.sin(Math.PI * u);
    if (!head || !tail || Math.hypot(head.x - tail.x, head.y - tail.y) < 1) return;
    const cap = ctx.lineCap;
    ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.8, 0.006 * c0.s);
    ctx.strokeStyle = gradientAlong(tail, head, [[0, 'rgba(200,220,255,0)'], [1, `rgba(235,242,255,${(0.85 * al).toFixed(3)})`]]);
    ctx.beginPath(); ctx.moveTo(tail.x, tail.y); ctx.lineTo(head.x, head.y); ctx.stroke();
    ctx.lineCap = cap;
    drawSparkle(head, Math.max(1, 0.02 * c0.s * al), `rgba(255,255,255,${(0.95 * al).toFixed(3)})`);
  }
  // 다리 별: 바지 다리 가운데 줄(m.C)의 정해 둔 자리에서 옆으로 조금씩 비켜 넷(다리는 늘 카메라 쪽 면이 보인다)
  function legStars(m, side) {
    const t = fxTime(), n = m.C.length;
    for (let j = 0; j < 4; j++) {
      const id = j * 7 + (side === 'l' ? 3 : 11), c = m.C[Math.min(n - 1, Math.floor((j + 0.25 + 0.5 * hash01(id + 101)) / 4 * n))];
      if (!c) continue;
      const off = (hash01(id + 202) - 0.5) * 1.1, rr = off > 0 ? c.rl : c.rr, q = { x: c.x + c.n.x * rr * off, y: c.y + c.n.y * rr * off };
      const tw = 0.5 + 0.5 * Math.sin(t * (1.4 + 2 * hash01(id + 303)) + hash01(id + 404) * 6.283), r = Math.max(0.5, 0.005 * c0.s * (0.7 + 0.3 * tw));
      ctx.globalAlpha = 0.35 + 0.65 * tw;
      ellipseAt(q, r, r, GALAXY.star[j % 3]);
    }
    ctx.globalAlpha = 1;
  }
  // 네온 이음선: 몸통 윤곽을 가운데로 14% 들인 선(번짐까지 몸 안). 허리에서 옆구리를 따라 어깨 끝(J[sh])까지 청록, 어깨 위에서 목까지 분홍
  function neonSeams(J, sh) {
    const all = J.flatMap((l) => [l.lo, l.hi]).filter(Boolean);
    if (all.length < 4) return;
    const cx = all.reduce((a, p) => a + p.x, 0) / all.length, cy = all.reduce((a, p) => a + p.y, 0) / all.length, w = Math.max(0.8, 0.0095 * c0.s);
    const ins = (p) => p && { x: lerp(p.x, cx, 0.14), y: lerp(p.y, cy, 0.14) }, chains = ['lo', 'hi'].map((e) => J.map((l) => ins(l[e])));
    neonLine(chains.map((ch) => ch.slice(0, sh + 1).filter(Boolean)), NEON.cyan, w, neonBreath(), lod === 2 ? 0.3 : null, lod === 2);
    neonLine(chains.map((ch) => ch.slice(sh).filter(Boolean)), NEON.pink, w, neonBreath(0.6), null, lod === 2);
  }
  // 깃: 목 밑동(v 1.12)을 두르는 고리에서 카메라를 넉넉히 보는 쪽만 잇는다(목을 그린 뒤라 그 반만 목 위에 보인다).
  // 옆으로 비스듬한 양 끝(0.2 아래)은 빼서 번짐이 몸통 윤곽 밖으로 안 나간다
  function collar() {
    const { a, f, c } = frameAt(1.12), n = 20, vis = [], pts = [];
    for (let i = 0; i < n; i++) {
      const th = i / n * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th), p = V.add(c, V.add(V.mul(a, 0.07 * cs), V.mul(f, 0.058 * sn)));
      vis.push(V.dot(unit3(V.add(V.mul(a, cs / 0.07), V.mul(f, sn / 0.058))), unit3(V.sub(camSk, p))) - 0.2); pts.push(p);
    }
    let s = vis.findIndex((x, i) => x > 0 && vis[(i + n - 1) % n] <= 0);
    if (s < 0) { if (vis[0] <= 0) return; s = 0; }
    const ring = [];
    for (let j = 0; j <= n; j++) { const i = (s + j) % n; if (vis[i] <= 0) break; const q = P(pts[i]); if (q) ring.push(q); }
    if (ufx === 'legend') goldCord(ring, Math.max(0.8, 0.012 * c0.s), 0.2, lod === 2);
    else if (ufx === 'neon') neonLine(ring, NEON.pink, Math.max(0.8, 0.009 * c0.s), neonBreath(0.6), null, lod === 2);
    else { const cap = ctx.lineCap; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; strokePoly(ring, Math.max(0.8, (ufx === 'santa' ? 0.03 : 0.014) * c0.s), ufx === 'santa' ? FUR.fur : col('accent')); ctx.lineCap = cap; }   // 올드: 팀 색 깃, 산타 옷: 흰 털 깃
  }

  function drawNeckHead() {
    const up = unit3(V.sub(k.head, k.chest));
    const neck = limb(samples(V.add(k.chest, V.mul(up, 0.1)), V.add(k.head, V.mul(up, -0.07)), 2, (t) => ({ r: lerp(0.06, 0.053, t) })), null);
    fill(neck.outline, col('skin'));
    shadeLimb(neck);
    if (fancyU || ufx === 'retro' || ufx === 'santa') collar();
    if (k.cap) capHead(); else helmet();
  }
  // 투수·수비수: 얼굴(폭 0.15m), 야구 모자, 이마 높이의 챙. 얼굴이 카메라 반대쪽이면 챙을 먼저, 뒷머리를 그린다
  function capHead() {
    const h = P(k.head);
    if (!h) return;
    const s = h.s, b = k.brim ? P(k.brim) : null;
    const front = k.brim ? V.dot(unit3(V.sub(k.brim, k.head)), unit3(V.sub([cam.x, cam.y, cam.z], k.head))) : 1;
    const brim = () => {   // 챙은 이마 높이(챙 점은 머리 가운데보다 낮아서 그 높이를 쓰면 눈을 가렸다)
      if (b) ellipseAt({ x: lerp(h.x, b.x, 0.8), y: h.y - 0.045 * s }, lerp(0.05, 0.088, Math.abs(front)) * s, 0.022 * s, col('brim'));
    };
    if (front < 0) brim();
    ellipseAt({ x: h.x, y: h.y + 0.005 * s }, 0.074 * s, 0.098 * s, col('skin'));
    if (lod >= 1) {
      if (front < -0.15) ellipseAt({ x: h.x, y: h.y + 0.02 * s }, 0.07 * s, 0.07 * s, FIG_HAIR);
      else {
        if (front > 0.3) for (const e of [-1, 1]) ellipseAt({ x: h.x + e * 0.074 * s, y: h.y + 0.012 * s }, 0.013 * s, 0.022 * s, col('skin'));   // 귀
        ctx.fillStyle = 'rgba(40,20,10,0.14)';   // 챙 바로 밑 그늘(진하면 선글라스처럼 보였다)
        ctx.beginPath(); ctx.ellipse(h.x + (b ? (b.x - h.x) * 0.3 : 0), h.y - 0.04 * s, 0.07 * s, 0.024 * s, 0, 0, Math.PI); ctx.fill();
      }
    }
    if (k.face) drawFace(h, s, b, front, k.face, k.mood);
    ctx.fillStyle = col('helmet'); ctx.beginPath(); ctx.ellipse(h.x, h.y - 0.035 * s, 0.082 * s, 0.072 * s, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
    if (front >= 0) brim();
  }
  // 타자·주자 헬멧(폭 0.21m): 투수 쪽(챙 쪽) 귀 덮개, 반대쪽 귀와 헬멧 아래 뒷머리, 아래쪽 반달 그늘과 위쪽 광택. 동물 헬멧(fx)은 지금 그림을 0.86배로
  function helmet() {
    const h = P(k.head);
    if (!h) return;
    const s = h.s, side = k.side ?? batSide(), brim3 = k.brim ?? V.add(k.head, [0.03, -0.04, 0.12]), b = P(brim3), fx = fxOf(look.helmet);
    // 우주인 바이저·판다 눈 둘레·펭귄 얼굴 쪽을 정하려고 얼굴이 카메라를 보는 정도를 3D로 잰다(타자는 타자 뼈대 좌표의 카메라)
    const face = () => { const camL = k.world ? [cam.x, cam.y, cam.z] : [-batterShift(), cam.y, cam.z]; return V.dot(unit3(V.sub(brim3, k.head)), unit3(V.sub(camL, k.head))); };
    if (fx === 'astro') { drawHelmet(h, s * 0.86, b, col, fx, lod >= 1, side, face()); return; }
    if (fx && fx !== 'crown' && fx !== 'halo' && fx !== 'rudolph') { drawHelmet(h, s * 0.86, b, col, fx, true, side, fx === 'panda' || fx === 'penguin' ? face() : 1); return; }   // 왕관·천사·루돌프 뿔은 타격 헬멧 그대로 그리고 위에 얹는다
    const c = col('helmet'), bd = b ? Math.sign(b.x - h.x) || side : side, rx = 0.106 * s, ry = 0.112 * s, cy = h.y - 0.012 * s;
    if (lod >= 1) {
      ellipseAt({ x: h.x - bd * 0.012 * s, y: h.y + 0.08 * s }, 0.062 * s, 0.032 * s, FIG_HAIR);
      ellipseAt({ x: h.x - bd * 0.083 * s, y: h.y + 0.04 * s }, 0.017 * s, 0.03 * s, col('skin'));
    }
    ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(h.x + bd * 0.056 * s, h.y + 0.045 * s, 0.05 * s, 0.07 * s, bd * 0.3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
    if (b) ellipseAt(b, 0.085 * b.s, 0.03 * b.s, c);
    ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(h.x, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = FIG_SHADE; ctx.beginPath();   // 반달 그늘: 아래 반 바깥 테두리를 돌고 안쪽 호로 돌아온다(자르기 없이 헬멧 안에만)
    ctx.ellipse(h.x, cy, rx, ry, 0, 0, Math.PI);
    ctx.ellipse(h.x, cy + ry * 0.12, rx * 0.98, ry * 0.5, 0, Math.PI, 0, true);
    ctx.fill();
    ellipseAt({ x: h.x + Ls.x * rx * 0.4, y: cy - ry * 0.5 }, rx * 0.38, ry * 0.2, 'rgba(255,255,255,0.35)');
    if (fx === 'crown') drawCrown(h.x, cy, rx, ry, lod >= 1, side);
    else if (fx === 'halo') drawHalo(h.x, cy, rx, ry, lod >= 1);
    else if (fx === 'rudolph') drawAntlers(h.x, cy, rx, ry, lod >= 1, face());
  }

  const parts = [];
  for (const side of ['l', 'r']) {   // 깊이(카메라에서 먼 것부터): 다리는 무릎, 팔은 팔꿈치, 몸통은 가슴
    const other = side === 'l' ? 'r' : 'l', far = k.world ? k.shoulders[side][2] > k.shoulders[other][2] : side === 'l';
    parts.push({ depth: k.knees[side][2], draw: () => drawLeg(side, far) });
    parts.push({ depth: k.elbows[side][2], draw: () => drawArm(side, far) });
  }
  parts.push({ depth: k.chest[2], draw: () => { drawTorso(); drawNeckHead(); } });
  if (!k.noBat) parts.push({ depth: Math.min(k.hand[2], k.tip[2]) - 0.01, draw: () => {
    const hp = P(k.hand), tp = P(k.tip), h2 = P(V.add(k.hand, V.mul(V.sub(k.tip, k.hand), 0.1)));
    if (!hp || !tp) return;
    drawBat(hp, tp, 0.034 * hp.s, 0.068 * tp.s, tp.s, col, fxOf(look.bat), true);
    const ang = Math.atan2(tp.y - hp.y, tp.x - hp.x);
    if (gfx === 'fire') gloveGlow(h2 ? { x: (hp.x + h2.x) / 2, y: (hp.y + h2.y) / 2 } : hp, 0.13 * hp.s, fxTime());
    for (const q of k.grip === 1 ? [hp] : [hp, h2]) {   // 장갑 낀 두 손이 배트를 감싸 쥔다(손가락 마디 두 줄). 세리머니에서 한 손으로 쥐면 하나
      if (!q) continue;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(ang);
      ctx.fillStyle = col('glove'); ctx.beginPath(); ctx.ellipse(0, 0, 0.047 * q.s, 0.042 * q.s, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = FIG_LINE; ctx.lineWidth = lw; ctx.stroke();
      if (lod >= 1) gloveMarks(gfx, 0, 0, 0.047 * q.s, 0.042 * q.s, lod === 2);
      if (lod === 2) { ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.lineWidth = Math.max(1, 0.005 * q.s); for (const o of [-0.015, 0.015]) { ctx.beginPath(); ctx.moveTo(o * q.s, -0.035 * q.s); ctx.lineTo(o * q.s, 0.035 * q.s); ctx.stroke(); } }
      ctx.restore();
    }
    if (gfx === 'fire' && lod >= 1) [hp, h2].forEach((q, i) => q && gloveFlames({ x: q.x, y: q.y - 0.03 * q.s }, q.s, fxTime(), i));
  } });
  parts.sort((a, b) => b.depth - a.depth).forEach((p) => p.draw());
}
// 타자·주자 발밑 그림자: 골반 아래와 두 발 아래(뜬 발은 옅게). 전에는 몸을 빛 테두리 색으로 한 번 더 그렸다
function drawFigureShadow(k) {
  const G = (p) => (k.world ? project(p[0], 0, p[2]) : batterPoint([p[0], 0, p[2]]));
  for (const [p, rx, ry] of [[k.pelvis, 0.34, 0.06], [k.feet.l, 0.15, 0.05], [k.feet.r, 0.15, 0.05]]) {
    const g = G(p), lift = Math.max(0, p[1] - (p === k.pelvis ? 0.9 : 0.1)), a = 0.16 * Math.max(0, 1 - lift * 2);
    if (g && a > 0.01) ellipseAt(g, rx * g.s, ry * g.s, `rgba(0,0,0,${a.toFixed(3)})`);
  }
}

const SWING_GLOW = { fire: '255,140,50', lightning: '120,200,255', ice: '200,240,255', beam: '0,196,212', phoenix: '255,120,30' };
// 다음 공 와인드업이 시작되면(startPitch) 직전에 그린 자세(batFrom: 마무리·반응 중이던 자세)에서 0.45초 동안 준비 자세로 돌아간다.
// 전에는 누르는 순간 한 장면에 준비 자세로 바뀌었다. 친 타자가 뛰어 나간 뒤에는 새로 타석에 서는 것이라 섞지 않는다(lastBatKeys를 비운다)
let lastBatKeys = null;
function drawBatter(tau, pre = null, aim = null, react = null) {
  let P = batterKeys(tau, pre, aim, react);
  if (game.state === 'windup' && game.batFrom && game.t < 0) P = mixBatKeys(game.batFrom, P, smooth((game.t + 0.5) / 0.45));
  lastBatKeys = P;
  const k = batterBuild(P);
  // 스윙 잔상: 누른 순간을 맞는 순간으로 보여 줘서 방망이가 한 장면 만에 맞는 자리로 간다. 당긴 자리(-110도)부터 지금까지 지나간 자국을
  // 진하게 남겨 휘두른 것처럼 보이게 한다(2026-11-02 전에는 -80도부터 옅게 그렸다). 맞는 자리(aim)가 있으면 그 높이와 배트 기울기로 그린다
  if (tau != null && tau < 0.18) {
    const m = batSide(), hx = k.hand[0] + batterShift(), fx = fxOf(currentLook().bat), fade = 1 - tau / 0.18, tilt = aim ? Math.sin(aim.pitch * DEG) : 0;
    const band = (r0, r1) => {   // 손에서 r0(바깥)~r1(안쪽) 사이 띠. 전 스윙은 바깥 높이 0.98m, 안쪽 0.3m는 1m
      const y = (r) => (aim ? aim.y + (r - aim.s) * tilt : lerp(0.98, 1.0, (BAT_LEN - r) / (BAT_LEN - 0.3))), out = [];
      for (let a = -110; a <= k.yaw; a += 8) out.push([m * (hx + r0 * Math.cos(a * DEG)), k.hand[2] + r0 * Math.sin(a * DEG), y(r0)]);
      for (let a = k.yaw; a >= -110; a -= 8) out.push([m * (hx + r1 * Math.cos(a * DEG)), k.hand[2] + r1 * Math.sin(a * DEG), y(r1)]);
      return out;
    };
    if (fx === 'diamond' || fx === 'rainbow') {   // 다이아몬드·무지개는 프리즘처럼 바깥 빨강에서 안쪽 보라까지 여섯 줄 무지개
      for (let j = 0; j < 6; j++) fill3d(band(lerp(BAT_LEN, 0.3, j / 6), lerp(BAT_LEN, 0.3, (j + 1) / 6)), `hsla(${j * 52},95%,62%,${(0.44 * fade).toFixed(3)})`);
    } else {
      const rgb = SWING_GLOW[fx];   // 불꽃·번개·얼음·광선·불사조 배트는 잔상도 그 색으로 남는다
      fill3d(band(BAT_LEN, 0.3), `rgba(${rgb ?? '255,255,255'},${(rgb ? 0.48 : 0.34) * fade})`);
      if (fx === 'beam') { ctx.save(); ctx.globalCompositeOperation = 'lighter'; fill3d(band(BAT_LEN, 0.6), `rgba(120,255,250,${(0.42 * fade).toFixed(3)})`); ctx.restore(); }   // 빛 막대가 지나간 바깥쪽은 빛처럼 밝게
      if (fx === 'phoenix') { ctx.save(); ctx.globalCompositeOperation = 'lighter'; fill3d(band(BAT_LEN, 0.58), `rgba(255,205,90,${(0.4 * fade).toFixed(3)})`); ctx.restore(); }   // 불사조는 바깥쪽이 금빛으로 달아오른다
    }
  }
  drawFigureShadow(k);
  const C = batterColors();
  drawBatterFigure(k, (name) => C[name], 0);
}

// ===== 효과 배트로 맞힌 순간 =====
// 효과가 있는 배트로 공을 맞히면(파울 포함) 맞은 자리에서 0.5초 동안 그 배트의 효과가 터진다(2026-11-03 사용자 '불 방망이면 불 나오고 얼음 방망이면
// 얼음 나오고'). 판정·점수·소리는 그대로이고 그림만 더한다. 조각은 저장하지 않고 맞을 때 정한 씨앗(seed)으로 장면마다 같은 난수를 다시 뽑아 시간으로
// 자리를 계산한다(장면마다 배열을 만들지 않게). 조각마다 난수를 다 뽑은 뒤 건너뛰어야 다음 조각의 난수가 밀리지 않는다.
// 크기는 맞은 자리의 원근(c.s, 1m가 몇 px)으로 정해 PC·폰이 같은 비율이다. 조각은 공기 저항(tau초)으로 느려지고 g(m/s²)로 떨어진다(음수면 떠오른다)
const BURST_T = 0.5;
const HIT_SPOT = { x: 0, y: 1, z: 0.3 };   // 전 스윙에서 배트가 공을 맞히던 자리(판정의 친 공은 여기서 출발한다, core flightPos). 상점 미리 보기의 효과 자리
// 그림의 친 공(2026-11-11 공 자리별 스윙): 배트가 맞힌 자리(game.swingAim.hit)에서 출발해 LAUNCH_T초 동안 판정의 길(flightPos)로 들어간다.
// 수비·카메라는 판정의 길 그대로다(그림의 공만 처음 0.15초가 다르다). 땅볼은 땅에서 출발하던 공이 배트에서 땅으로 내리꽂힌다
const LAUNCH_T = 0.15;
function launchAt(r, t, q) {
  const A = game.swingAim;
  if (!A || r !== game.outcome || t >= LAUNCH_T) return q;
  const s = flightPos(r, 0), k = 1 - smooth(Math.max(0, t) / LAUNCH_T);
  return { ...q, x: q.x + (A.hit[0] - s.x) * k, y: q.y + (A.hit[1] - s.y) * k, z: q.z + (A.hit[2] - s.z) * k };
}
const drawnFlight = (r, t) => launchAt(r, t, flightPos(r, t));
const flightDrawn = (r) => { const fp = fieldPlay(r).ball(game.flightT); return fp.trail ? launchAt(r, game.flightT, fp) : fp; };   // 지금 그릴 공(친 공이면 맞는 자리에서)
const flyAt = (c, ang, v, a, tau, g) => { const d = v * tau * (1 - Math.exp(-a / tau)); return { x: c.x + Math.cos(ang) * d * c.s, y: c.y + Math.sin(ang) * d * c.s + 0.5 * g * a * a * c.s }; };
function radialGlow(c, R, stops) {   // 가운데에서 바깥으로 [위치, 색] 번짐 원
  const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, R, 0, Math.PI * 2); ctx.fill();
}
const BAT_BURSTS = {
  // 불: 하얗게 달아오른 불덩이가 부풀고, 불길 열 갈래가 사방으로 뻗었다가 위로 휘며 사그라들고, 불티가 떠오르며 흩어진다
  fire(c, a, k, seed) {
    const U = c.s, al = (1 - k) ** 1.2;
    ctx.globalCompositeOperation = 'lighter';
    radialGlow(c, U * (0.09 + 0.27 * easeOut(Math.min(1, k * 1.6))), [[0, `rgba(255,246,200,${al})`], [0.35, `rgba(255,170,50,${0.85 * al})`], [0.7, `rgba(255,70,20,${0.4 * al})`], [1, 'rgba(255,40,0,0)']]);
    ctx.globalCompositeOperation = 'source-over';
    const grow = Math.sin(Math.PI * Math.min(1, k * 1.25)) ** 0.7;
    for (const [rgb, sc] of [['255,84,24', 1], ['255,200,70', 0.56], ['255,248,210', 0.25]]) {
      const r = mulberry32(seed + 11);
      ctx.fillStyle = `rgba(${rgb},${(0.95 * (1 - k) ** 0.7).toFixed(3)})`;
      for (let i = 0; i < 10; i++) {
        const ang = i / 10 * Math.PI * 2 + r() * 0.5, dx = Math.cos(ang), dy = Math.sin(ang), fl = 0.85 + 0.15 * Math.sin(a * 42 + i * 2.3);   // 불은 위로 타서 위쪽 불길이 길다
        const L = U * (0.17 + 0.13 * r()) * grow * (0.45 + 0.55 * sc) * (0.75 - 0.35 * dy) * fl, bw = U * 0.055 * (1 - 0.5 * k) * sc;   // 안쪽 불길일수록 짧고 가늘다
        const tip = { x: c.x + dx * L, y: c.y + dy * L - U * 0.28 * k * k }, mx = c.x + dx * L * 0.5, my = c.y + dy * L * 0.5 - U * 0.08 * k * k;
        ctx.beginPath(); ctx.moveTo(c.x - dy * bw, c.y + dx * bw);
        ctx.quadraticCurveTo(mx - dy * bw * 0.9, my + dx * bw * 0.9, tip.x, tip.y);
        ctx.quadraticCurveTo(mx + dy * bw * 0.9, my - dx * bw * 0.9, c.x + dy * bw, c.y - dx * bw);
        ctx.closePath(); ctx.fill();
      }
    }
    const r = mulberry32(seed + 3);
    ctx.lineWidth = Math.max(1.2, U * 0.009);
    for (let i = 0; i < 18; i++) {
      const ang = r() * Math.PI * 2, v = 2.5 + 3.2 * r(), life = 0.55 + 0.45 * r(), gg = 90 + Math.round(120 * r()), kk = k / life;
      if (kk >= 1) continue;
      const p = flyAt(c, ang, v, a, 0.22, -2.4), q = flyAt(c, ang, v, Math.max(0, a - 0.04), 0.22, -2.4);
      ctx.strokeStyle = `rgba(255,${gg + 100},${gg - 40},${(1 - kk).toFixed(3)})`;
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
  },
  // 얼음: 서리 안개가 퍼지고 찬 고리가 번지며, 얼음 조각이 돌며 튀어 떨어지고 눈송이가 천천히 흩날린다
  ice(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 5);
    radialGlow(c, U * (0.12 + 0.34 * easeOut(k)), [[0, `rgba(236,250,255,${0.6 * (1 - k)})`], [0.55, `rgba(200,236,255,${0.32 * (1 - k)})`], [1, 'rgba(190,230,255,0)']]);
    const kr = Math.min(1, k * 2.2);
    if (kr < 1) { ctx.strokeStyle = `rgba(235,250,255,${(0.9 * (1 - kr)).toFixed(3)})`; ctx.lineWidth = Math.max(1, U * 0.016 * (1 - kr)); ctx.beginPath(); ctx.arc(c.x, c.y, U * 0.44 * easeOut(kr), 0, Math.PI * 2); ctx.stroke(); }
    if (k < 0.45) {   // 얼음 가시: 가운데에서 결정이 순식간에 솟았다가 깨져 사라진다
      const L = U * 0.2 * easeOut(Math.min(1, k / 0.12)) * (1 - Math.max(0, (k - 0.25) / 0.2)), w = U * 0.028;
      for (let i = 0; i < 8; i++) {
        const an = i / 8 * Math.PI * 2 + 0.2, dx = Math.cos(an), dy = Math.sin(an), l = L * (i % 2 ? 0.65 : 1);
        const tip = { x: c.x + dx * l, y: c.y + dy * l };
        ctx.fillStyle = 'rgba(200,238,255,0.92)'; ctx.beginPath(); ctx.moveTo(c.x - dy * w, c.y + dx * w); ctx.lineTo(tip.x, tip.y); ctx.lineTo(c.x, c.y); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(110,185,235,0.92)'; ctx.beginPath(); ctx.moveTo(c.x + dy * w, c.y - dx * w); ctx.lineTo(tip.x, tip.y); ctx.lineTo(c.x, c.y); ctx.closePath(); ctx.fill();
      }
    }
    const fade = 1 - Math.max(0, (k - 0.6) / 0.4);
    for (let i = 0; i < 13; i++) {   // 길쭉한 마름모 조각: 한쪽 면은 밝게, 한쪽은 푸르게
      const ang = r() * Math.PI * 2, v = 2.2 + 2.8 * r(), rot = r() * Math.PI + (r() - 0.5) * 14 * a, l = U * (0.03 + 0.045 * r());
      const p = flyAt(c, ang, v, a, 0.3, 4.5), ca = Math.cos(rot), sa = Math.sin(rot), w = l * 0.34;
      const t1 = { x: p.x + ca * l, y: p.y + sa * l }, t2 = { x: p.x - ca * l * 0.6, y: p.y - sa * l * 0.6 };
      ctx.fillStyle = `rgba(244,253,255,${fade.toFixed(3)})`; ctx.beginPath(); ctx.moveTo(t1.x, t1.y); ctx.lineTo(p.x - sa * w, p.y + ca * w); ctx.lineTo(t2.x, t2.y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = `rgba(120,196,240,${fade.toFixed(3)})`; ctx.beginPath(); ctx.moveTo(t1.x, t1.y); ctx.lineTo(p.x + sa * w, p.y - ca * w); ctx.lineTo(t2.x, t2.y); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = `rgba(255,255,255,${(1 - k).toFixed(3)})`;
    for (let i = 0; i < 7; i++) {   // 눈송이: 여섯 갈래
      const ang = r() * Math.PI * 2, v = 0.8 + 1.4 * r(), rot = r() * Math.PI + a * 2.5, sz = U * (0.016 + 0.012 * r()), p = flyAt(c, ang, v, a, 0.5, 0.7);
      ctx.lineWidth = Math.max(0.8, sz * 0.2); ctx.beginPath();
      for (let j = 0; j < 3; j++) { const an = rot + j * Math.PI / 3, dx = Math.cos(an) * sz, dy = Math.sin(an) * sz; ctx.moveTo(p.x - dx, p.y - dy); ctx.lineTo(p.x + dx, p.y + dy); }
      ctx.stroke();
    }
  },
  // 번개: 푸른 번쩍임과 함께 가운데에서 사방으로 지그재그 전기가 뻗고(0.05초마다 모양이 바뀐다), 작은 불꽃이 튄다
  lightning(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 7), rj = mulberry32(seed + 1000 + Math.floor(a * 20) * 37), grow = Math.min(1, a / 0.06), al = (1 - k) * (0.75 + 0.25 * rj());
    ctx.globalCompositeOperation = 'lighter';
    radialGlow(c, U * (0.2 + 0.12 * k), [[0, `rgba(235,245,255,${(1 - k) ** 2})`], [0.35, `rgba(120,190,255,${0.5 * (1 - k) ** 2})`], [1, 'rgba(80,150,255,0)']]);
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const ang = i / 7 * Math.PI * 2 + r() * 0.6, L = U * (0.3 + 0.26 * r()) * grow, dx = Math.cos(ang), dy = Math.sin(ang);
      let br = null;
      ctx.moveTo(c.x, c.y);
      for (let j = 1; j <= 6; j++) {
        const d = L * j / 6, off = (rj() - 0.5) * U * 0.075 * (j < 6 ? 1 : 0.4), x = c.x + dx * d - dy * off, y = c.y + dy * d + dx * off;
        ctx.lineTo(x, y);
        if (j === 3) br = { x, y };
      }
      const ba = ang + (rj() > 0.5 ? 0.7 : -0.7), bl = L * 0.35;   // 가지 하나
      ctx.moveTo(br.x, br.y); ctx.lineTo(br.x + Math.cos(ba) * bl * 0.5 + (rj() - 0.5) * U * 0.04, br.y + Math.sin(ba) * bl * 0.5 + (rj() - 0.5) * U * 0.04); ctx.lineTo(br.x + Math.cos(ba) * bl, br.y + Math.sin(ba) * bl);
    }
    ctx.strokeStyle = `rgba(110,190,255,${(0.6 * al).toFixed(3)})`; ctx.lineWidth = Math.max(2.5, U * 0.022); ctx.stroke();
    ctx.strokeStyle = `rgba(255,255,255,${al.toFixed(3)})`; ctx.lineWidth = Math.max(1, U * 0.007); ctx.stroke();
    for (let i = 0; i < 9; i++) {
      const ang = r() * Math.PI * 2, v = 3.5 + 3 * r(), p = flyAt(c, ang, v, a, 0.15, 2), rr = Math.max(0.8, U * 0.008);
      ellipseAt(p, rr, rr, `rgba(200,235,255,${(1 - k).toFixed(3)})`);
    }
  },
  // 뿅망치: 만화처럼 노란 톱니 별이 튀어나왔다가(살짝 넘쳤다 돌아온다) 끝에 줄며 사라지고, 가운데에 '뿅!', 색색의 작은 별이 돌며 튄다
  hammer(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 9), al = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
    const pop = k < 0.14 ? easeOut(k / 0.14) * 1.2 : k < 0.28 ? lerp(1.2, 1, (k - 0.14) / 0.14) : k > 0.7 ? 1 - 0.45 * (k - 0.7) / 0.3 : 1, R = U * 0.17 * pop, rot = 0.15 + 0.3 * k;
    ctx.globalAlpha = al;
    if (k < 0.4) {   // 튀어 나가는 선
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.2, U * 0.01); ctx.beginPath();
      for (let i = 0; i < 10; i++) { const an = i / 10 * Math.PI * 2 + 0.3, r0 = R * 1.15 + U * 0.25 * k, r1 = r0 + U * 0.08 * (1 - k / 0.4); ctx.moveTo(c.x + Math.cos(an) * r0, c.y + Math.sin(an) * r0); ctx.lineTo(c.x + Math.cos(an) * r1, c.y + Math.sin(an) * r1); }
      ctx.stroke();
    }
    const star = (sc) => { ctx.beginPath(); for (let i = 0; i < 14; i++) { const an = rot + i / 14 * Math.PI * 2, rr = R * sc * (i % 2 ? 0.58 : 1 - 0.12 * ((i * 7) % 3) / 2); ctx[i ? 'lineTo' : 'moveTo'](c.x + Math.cos(an) * rr, c.y + Math.sin(an) * rr); } ctx.closePath(); };
    star(1); ctx.fillStyle = '#ffe14d'; ctx.fill(); ctx.strokeStyle = '#e0393e'; ctx.lineWidth = Math.max(1.5, U * 0.012); ctx.stroke();
    star(0.6); ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fill();
    ctx.font = font(R * 0.62, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, R * 0.08); ctx.strokeStyle = '#ffffff'; ctx.strokeText('뿅!', c.x, c.y + R * 0.04); ctx.fillStyle = '#e0393e'; ctx.fillText('뿅!', c.x, c.y + R * 0.04);
    const cols = ['#ffd23f', '#ff6fa8', '#5fd3ff', '#ffffff', '#8cf06a'];
    for (let i = 0; i < 9; i++) {
      const ang = r() * Math.PI * 2, v = 2.4 + 2.4 * r(), spin = (r() - 0.5) * 12, sz = U * (0.024 + 0.02 * r()), p = flyAt(c, ang, v, a, 0.25, 1.5);
      drawStar(p.x, p.y, sz * (1 - 0.3 * k), spin * a, cols[i % cols.length]);
    }
    ctx.globalAlpha = 1;
  },
  // 대파: 초록 즙이 튀고, 길쭉한 파잎 조각이 팔랑이며 날아가 떨어지고, 흰 줄기 토막이 굴러 떨어진다
  leek(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 13);
    radialGlow(c, U * (0.1 + 0.2 * easeOut(k)), [[0, `rgba(205,240,150,${0.55 * (1 - k) ** 2})`], [1, 'rgba(120,200,80,0)']]);   // 초록 즙 번짐
    if (k < 0.35) {
      const kk = k / 0.35;
      ctx.strokeStyle = `rgba(170,230,110,${(1 - kk).toFixed(3)})`; ctx.lineWidth = Math.max(1.2, U * 0.012); ctx.beginPath();
      for (let i = 0; i < 10; i++) { const an = i / 10 * Math.PI * 2 + 0.2, r0 = U * (0.05 + 0.2 * easeOut(kk)), r1 = r0 + U * 0.07 * (1 - kk); ctx.moveTo(c.x + Math.cos(an) * r0, c.y + Math.sin(an) * r0); ctx.lineTo(c.x + Math.cos(an) * r1, c.y + Math.sin(an) * r1); }
      ctx.stroke();
    }
    const fade = 1 - Math.max(0, (k - 0.65) / 0.35), greens = ['#46a83c', '#2f8a2c', '#7cc95a'];
    for (let i = 0; i < 14; i++) {
      const ang = -Math.PI / 2 + (r() - 0.5) * Math.PI * 1.7, v = 2 + 2.8 * r(), rot = r() * Math.PI + (r() - 0.5) * 16 * a + 0.5 * Math.sin(a * 18 + i), len = U * (0.07 + 0.07 * r());
      const p = flyAt(c, ang, v, a, 0.35, 5), ca = Math.cos(rot) * len / 2, sa = Math.sin(rot) * len / 2, w = 0.3;
      ctx.globalAlpha = fade; ctx.fillStyle = greens[i % 3];
      ctx.beginPath(); ctx.moveTo(p.x - ca, p.y - sa); ctx.quadraticCurveTo(p.x - sa * w * 2, p.y + ca * w * 2, p.x + ca, p.y + sa); ctx.quadraticCurveTo(p.x + sa * w * 2, p.y - ca * w * 2, p.x - ca, p.y - sa); ctx.fill();
      ctx.strokeStyle = 'rgba(220,245,190,0.8)'; ctx.lineWidth = Math.max(0.6, len * 0.05); ctx.beginPath(); ctx.moveTo(p.x - ca * 0.8, p.y - sa * 0.8); ctx.lineTo(p.x + ca * 0.8, p.y + sa * 0.8); ctx.stroke();
    }
    for (let i = 0; i < 4; i++) {
      const ang = -Math.PI / 2 + (r() - 0.5) * Math.PI * 1.4, v = 1.6 + 1.6 * r(), rot = r() * Math.PI + (r() - 0.5) * 10 * a, p = flyAt(c, ang, v, a, 0.4, 7), l = U * 0.03;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(rot); roundRect(-l, -l * 0.45, l * 2, l * 0.9, l * 0.4); ctx.fillStyle = '#f3f1e0'; ctx.fill(); ctx.strokeStyle = '#b9cf8c'; ctx.lineWidth = Math.max(0.6, l * 0.12); ctx.stroke(); ctx.restore();
    }
    ctx.globalAlpha = 1;
  },
  // 광선: 하얀 번쩍임과 청록 빛 고리 두 개가 퍼지고, 가로로 긴 빛줄기(렌즈 플레어)가 지나가며 빛 알갱이가 빠르게 튄다
  beam(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 15);
    ctx.globalCompositeOperation = 'lighter';
    radialGlow(c, U * 0.24 * (1 + 0.5 * k), [[0, `rgba(255,255,255,${(1 - k) ** 2})`], [0.3, `rgba(${BEAM_RGB},${0.65 * (1 - k) ** 2})`], [1, `rgba(${BEAM_RGB},0)`]]);
    for (const j of [0, 1]) {
      const kk = (a - j * 0.08) / 0.36;
      if (kk <= 0 || kk >= 1) continue;
      const rr = U * (0.05 + 0.52 * easeOut(kk));
      ctx.beginPath(); ctx.arc(c.x, c.y, rr, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${BEAM_RGB},${(0.5 * (1 - kk)).toFixed(3)})`; ctx.lineWidth = U * 0.045 * (1 - kk) + 1; ctx.stroke();
      ctx.strokeStyle = `rgba(230,255,255,${(1 - kk).toFixed(3)})`; ctx.lineWidth = Math.max(0.8, U * 0.01 * (1 - kk)); ctx.stroke();
    }
    const fl = (1 - k) ** 1.5, hl = U * 0.8 * easeOut(Math.min(1, k * 3)), th = Math.max(0.8, U * 0.014 * (1 - k));
    for (const [w, h] of [[hl, th], [th, hl * 0.32]]) {   // 가로 빛줄기와 짧은 세로 빛줄기
      const g = w > h ? ctx.createLinearGradient(c.x - w, 0, c.x + w, 0) : ctx.createLinearGradient(0, c.y - h, 0, c.y + h);
      g.addColorStop(0, `rgba(${BEAM_RGB},0)`); g.addColorStop(0.5, `rgba(235,255,255,${fl.toFixed(3)})`); g.addColorStop(1, `rgba(${BEAM_RGB},0)`);
      ctx.fillStyle = g; ctx.fillRect(c.x - w, c.y - h, w * 2, h * 2);
    }
    ctx.lineWidth = Math.max(1, U * 0.008);
    for (let i = 0; i < 10; i++) {
      const ang = r() * Math.PI * 2, v = 4 + 4.5 * r(), p = flyAt(c, ang, v, a, 0.14, 0), q = flyAt(c, ang, v, Math.max(0, a - 0.03), 0.14, 0);
      ctx.strokeStyle = `rgba(150,250,255,${(1 - k).toFixed(3)})`; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
  },
  // 다이아몬드: 가운데 큰 네 갈래 반짝임, 반지름이 조금씩 다른 다섯 색 고리(분산)가 퍼지고, 무지개빛 반짝이와 작은 결정 조각이 흩어지며 깜빡인다
  diamond(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 17);
    ctx.globalCompositeOperation = 'lighter';
    const s1 = U * 0.22 * (k < 0.08 ? k / 0.08 : (1 - k) ** 1.1);
    radialGlow(c, s1 * 0.8, [[0, `rgba(255,255,255,${0.8 * (1 - k)})`], [1, 'rgba(200,235,255,0)']]);
    drawSparkle(c, s1, 'rgba(255,255,255,0.95)');
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(Math.PI / 4); drawSparkle({ x: 0, y: 0 }, s1 * 0.55, 'rgba(210,240,255,0.85)'); ctx.restore();
    const kr = Math.min(1, k * 1.6), rr = U * (0.06 + 0.44 * easeOut(kr));
    ctx.lineWidth = Math.max(0.8, U * 0.008);
    if (kr < 1) for (let j = 0; j < 5; j++) { ctx.strokeStyle = `hsla(${j * 65},100%,65%,${(0.85 * (1 - kr)).toFixed(3)})`; ctx.beginPath(); ctx.arc(c.x, c.y, rr * (1 + j * 0.05), 0, Math.PI * 2); ctx.stroke(); }
    for (let i = 0; i < 14; i++) {
      const ang = r() * Math.PI * 2, v = 1.4 + 2.4 * r(), hue = Math.floor(r() * 360), ph = r() * 6, p = flyAt(c, ang, v, a, 0.35, 0.6);
      const tw = 0.55 + 0.45 * Math.sin(a * 28 + ph);
      drawSparkle(p, U * 0.034 * tw * (1 - 0.4 * k), `hsla(${hue},100%,78%,${(1 - k).toFixed(3)})`);
    }
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 6; i++) {
      const ang = r() * Math.PI * 2, v = 2 + 2 * r(), rot = r() * Math.PI + a * 8, p = flyAt(c, ang, v, a, 0.3, 3), l = U * 0.022, ca = Math.cos(rot) * l, sa = Math.sin(rot) * l;
      ctx.fillStyle = `rgba(215,244,255,${(1 - k).toFixed(3)})`; ctx.beginPath(); ctx.moveTo(p.x + ca, p.y + sa); ctx.lineTo(p.x - sa * 0.55, p.y + ca * 0.55); ctx.lineTo(p.x - ca, p.y - sa); ctx.lineTo(p.x + sa * 0.55, p.y - ca * 0.55); ctx.closePath(); ctx.fill();
    }
  },
  // 바게트(2026-11-10): 밀가루가 하얗게 퍼지고 '빵!' 글자가 튀어나오며(빵이 터지는 소리와 빵), 빵 부스러기(갈색 껍질·노란 속살)가 돌며 튀어 떨어진다
  baguette(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 19), al = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
    radialGlow(c, U * (0.1 + 0.3 * easeOut(k)), [[0, `rgba(255,252,242,${(0.75 * (1 - k) ** 1.5).toFixed(3)})`], [0.6, `rgba(248,238,215,${(0.35 * (1 - k) ** 1.5).toFixed(3)})`], [1, 'rgba(248,238,215,0)']]);
    ctx.globalAlpha = al;
    for (let i = 0; i < 14; i++) {
      const ang = -Math.PI / 2 + (r() - 0.5) * Math.PI * 1.8, v = 1.8 + 2.6 * r(), rot = r() * 6 + (r() - 0.5) * 14 * a, sz = U * (0.012 + 0.016 * r()), crust = r() < 0.55;
      const p = flyAt(c, ang, v, a, 0.32, 6), ca = Math.cos(rot) * sz, sa = Math.sin(rot) * sz;
      ctx.fillStyle = crust ? '#c07a32' : '#f3d79c'; ctx.beginPath();
      ctx.moveTo(p.x - ca + sa * 0.5, p.y - sa - ca * 0.5); ctx.lineTo(p.x + ca * 0.8 + sa * 0.7, p.y + sa * 0.8 - ca * 0.7); ctx.lineTo(p.x + ca - sa * 0.4, p.y + sa + ca * 0.4); ctx.lineTo(p.x - ca * 0.4 - sa * 0.8, p.y - sa * 0.4 + ca * 0.8);
      ctx.closePath(); ctx.fill();
    }
    const pop = k < 0.14 ? easeOut(k / 0.14) * 1.15 : k < 0.28 ? lerp(1.15, 1, (k - 0.14) / 0.14) : 1, R = U * 0.14 * pop, y = c.y - U * (0.06 + 0.08 * k);
    ctx.font = font(R * 0.8, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, R * 0.14); ctx.strokeStyle = '#ffffff'; ctx.strokeText('빵!', c.x, y); ctx.fillStyle = '#a8621f'; ctx.fillText('빵!', c.x, y);
    ctx.globalAlpha = 1;
  },
  // 무지개(2026-11-10): 맞은 자리에서 일곱 빛 반원 띠가 위로 피어나 퍼지며 옅어지고, 일곱 빛 반짝이가 흩어진다
  rainbow(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 23), R = U * (0.1 + 0.3 * easeOut(Math.min(1, k * 1.5))), bw = U * 0.02;
    ctx.lineWidth = bw; ctx.lineCap = 'butt'; ctx.globalAlpha = 0.85 * (1 - k) ** 1.3;
    RAINBOW.forEach((col, i) => {   // 막 터질 때는 안쪽 띠 반지름이 0보다 작아서 건너뛴다(arc는 음수 반지름이면 오류를 낸다)
      const rr = R - i * bw * 0.95;
      if (rr > 0.5) { ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(c.x, c.y, rr, Math.PI * 1.06, Math.PI * 1.94); ctx.stroke(); }
    });
    ctx.globalAlpha = 1 - k;
    for (let i = 0; i < 12; i++) {
      const ang = r() * Math.PI * 2, v = 1.6 + 2.6 * r(), ph = r() * 6, p = flyAt(c, ang, v, a, 0.3, 1.5);
      drawSparkle(p, U * 0.03 * (0.6 + 0.4 * Math.sin(a * 26 + ph)) * (1 - 0.4 * k), RAINBOW[i % 7]);
    }
    ctx.globalAlpha = 1;
  },
  // 불사조(2026-11-10, 8,000코인): 하얗게 달아오른 불덩이에서 불꽃 날개 한 쌍이 0.15초 만에 양옆 위로 활짝 펼쳐지며 떠오르고, 위로 솟는 몸통 불꽃과
  // 아래로 흘러내리는 꼬리 깃 셋이 있으며, 금빛 불씨가 떠오르다 사라진다. 날개는 어깨에서 바깥 위로 휘는 앞 가장자리(팔)를 따라 깃 일곱 장이 붙고,
  // 안쪽 깃은 아래로 처지고 바깥 깃일수록 길게 위로 뻗는다(한 점에서 사방으로 퍼지게 했더니 별처럼 보였다). 모두 더하는 빛(lighter)이고, 겹마다 색을 한 번만 만든다
  phoenix(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 29), open = easeOut(Math.min(1, k / 0.3)), al = k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45, o = { x: c.x, y: c.y - U * 0.1 * easeOut(k) };
    ctx.globalCompositeOperation = 'lighter';
    radialGlow(o, U * (0.08 + 0.16 * open), [[0, `rgba(255,250,215,${al.toFixed(3)})`], [0.35, `rgba(255,190,70,${(0.8 * al).toFixed(3)})`], [1, 'rgba(255,80,20,0)']]);
    const leaf = (p, v, L, bw) => {   // p에서 v 쪽으로 길이 L, 가운데 반폭 bw인 깃 하나(끝은 조금 바깥으로 휜다)
      const q = { x: -v.y, y: v.x }, m = { x: p.x + v.x * L * 0.5, y: p.y + v.y * L * 0.5 };
      ctx.moveTo(p.x - q.x * bw * 0.4, p.y - q.y * bw * 0.4);
      ctx.quadraticCurveTo(m.x - q.x * bw * 1.3, m.y - q.y * bw * 1.3, p.x + v.x * L + q.x * bw * 0.3, p.y + v.y * L + q.y * bw * 0.3);
      ctx.quadraticCurveTo(m.x + q.x * bw * 1.3, m.y + q.y * bw * 1.3, p.x + q.x * bw * 0.4, p.y + q.y * bw * 0.4);
      ctx.closePath();
    };
    PHOENIX.forEach(([color, hk, wk]) => {
      ctx.fillStyle = color; ctx.globalAlpha = al; ctx.beginPath();
      for (const side of [-1, 1]) for (let j = 0; j < 7; j++) {   // fr 0 어깨 ~ 1 날개 끝. 접혀 있을 때(open 0)는 깃이 모두 아래를 본다
        const fr = j / 6, base = { x: o.x + side * U * 0.25 * fr * open, y: o.y - U * (0.12 * fr + 0.1 * fr * fr) * open };
        const ang = lerp(1.35, lerp(1.05, -0.75, fr), open) + 0.06 * Math.sin(a * 24 + j);
        leaf(base, { x: side * Math.cos(ang), y: Math.sin(ang) }, U * (0.11 + 0.19 * fr) * (0.4 + 0.6 * open) * hk, U * 0.03 * (1 - 0.3 * fr) * wk);
      }
      leaf({ x: o.x, y: o.y + U * 0.04 }, { x: 0, y: -1 }, U * 0.16 * (0.5 + 0.5 * open) * hk, U * 0.034 * wk);   // 몸통: 위로 솟는 불꽃
      for (let i = 0; i < 3; i++) { const ang = Math.PI / 2 + (i - 1) * 0.32 + 0.08 * Math.sin(a * 18 + i * 2); leaf(o, { x: Math.cos(ang), y: Math.sin(ang) }, U * (i === 1 ? 0.26 : 0.19) * open * hk, U * 0.02 * wk); }   // 꼬리 깃
      ctx.fill();
    });
    ctx.globalAlpha = 1; ctx.lineWidth = Math.max(1.2, U * 0.009);
    for (let i = 0; i < 16; i++) {
      const ang = -Math.PI / 2 + (r() - 0.5) * Math.PI * 1.6, v = 1.5 + 2.5 * r(), life = 0.5 + 0.5 * r(), kk = k / life;
      if (kk >= 1) continue;
      const p = flyAt(c, ang, v, a, 0.25, -2), q = flyAt(c, ang, v, Math.max(0, a - 0.035), 0.25, -2);
      ctx.strokeStyle = `rgba(255,215,110,${(1 - kk).toFixed(3)})`; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
  },
  // 기타(2026-11-23): '쾅' 울리는 고리 하나가 번지고, 음표 여덟이 사방으로 튀어 흔들리며 떠올라 사라진다
  guitar(c, a, k, seed) {
    const U = c.s, r = mulberry32(seed + 9), kr = Math.min(1, k * 2);
    if (kr < 1) { ctx.strokeStyle = `rgba(255,228,170,${(0.8 * (1 - kr)).toFixed(3)})`; ctx.lineWidth = Math.max(1, U * 0.014 * (1 - kr)); ctx.beginPath(); ctx.arc(c.x, c.y, U * 0.36 * easeOut(kr), 0, Math.PI * 2); ctx.stroke(); }
    for (let i = 0; i < 8; i++) {
      const ang = i / 8 * Math.PI * 2 + r() * 0.5, v = 1.6 + 1.4 * r(), p = flyAt(c, ang, v, a, 0.3, -1.2), R = U * (0.045 + 0.02 * r()), col = NOTE_COLORS[i % 3], x = p.x + Math.sin(a * 14 + i) * R * 0.3, y = p.y - R * 0.2;
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x - R * 0.32, y + R * 0.55, R * 0.42, R * 0.3, -0.45, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, R * 0.16);
      ctx.beginPath(); ctx.moveTo(x + R * 0.06, y + R * 0.5); ctx.lineTo(x + R * 0.06, y - R * 0.9); ctx.quadraticCurveTo(x + R * 0.8, y - R * 0.55, x + R * 0.62, y - R * 0.05); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  },
};
// 효과 하나: b는 { fx, t, seed }, c는 맞은 자리(화면), a는 맞은 뒤 지난 초
function drawBatBurst(b, c, a) {
  const f = BAT_BURSTS[b.fx];
  if (!f || a < 0 || a >= BURST_T) return;
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  f(c, a, a / BURST_T, b.seed);
  ctx.restore();
}

// 타자의 준비 동작(2026-11-02): 투수가 공을 놓으면(공 시각 0) 공이 반쯤 올 때까지 손을 당기고 앞발을 내디딘다.
// 공을 그냥 보내면 0.35초 동안 풀어 준다. 기다리는 동안은 방망이를 까딱인다(idle은 화면 시계).
// set(2026-11-11): 투수가 다리를 들 때(와인드업 0.1~0.7초) 자리를 잡고, 공을 보낸 뒤 0.2초부터 0.6초 동안 다시 푼다. n은 공 번호(판마다 다른 박자)
function batterPre(tb, p, time) {
  const n = p?.n ?? 0;
  if (!p || tb < 0) return { idle: time, load: 0, set: p ? smooth((tb + WINDUP - 0.1) / 0.6) : 0, n };
  if (tb <= p.T) return { idle: time, load: smooth(tb / (p.T * 0.5)), set: 1, n };
  return { idle: time, load: 1 - smooth((tb - p.T) / 0.35), set: 1 - smooth((tb - p.T - 0.2) / 0.6), n };
}
// 타석에 남은 타자의 반응(reactKeys): 헛스윙·파울은 휘두른 뒤 시간(tau), 지켜본 스트라이크는 공이 지나간 뒤 시간. 끝내기 상황의 삼진은 'k'.
// 다시 보기 동안에는 반응하지 않는다(다시 휘두른다)
function batterReact(tb, tau) {
  const r = game.state === 'result' && game.replay == null ? game.outcome : null, p = game.seq[game.i];
  if (!r || !p) return null;
  const k = game.mode === 'scenario' && /^k-/.test(game.scnPlay ?? '');
  if (tau != null && (r.kind === 'whiff' || r.kind === 'foul')) return { kind: k ? 'k' : r.kind, t: tau };
  if (r.kind === 'strike') return { kind: k ? 'k' : 'look', t: tb - p.T, took: true };
  return null;
}

// ===== 주자 그리기 =====
// 친 타자 주루 계획은 sim/batter.js, 지금 자리는 sim/runner.js, 뛰는 자세는 sim/runpose.js
// 지금 그릴 누상 주자들. 공을 던지는 동안은 리드한 자리에 서 있고, 결과가 나오면 계획대로 뛴다
function scenarioRunners() {
  if (game.mode !== 'scenario' || !game.scn || !['windup', 'pitch', 'result'].includes(game.state)) return [];
  const r = game.state === 'result' ? game.outcome : null;
  if (!r || game.replay != null) return game.scn.bases.flatMap((on, b) => (on ? [standingRunner(leadAt(b))] : []));
  return baseRunnersAt(scenarioRuns(r), game.flightT);
}
// 발을 찰 때 남는 흙(전력 질주만). 먼지는 0.45초 동안 뒤로 퍼지며 옅어지고, 흙덩이 셋이 뒤(카메라 쪽)로 튀어 떨어진다.
// 뒤에서 볼 때 빠르게 달리는 것이 보이는 신호다
function runDust(run) {
  const G = run.gait ?? SPRINT, tr = run.track, out = [];
  if (run.slide) {
    const { rest, down } = run.slide, k = run.speed > 0.1 ? clamp(run.speed / 6, 0.3, 1) * down : Math.max(0, 1 - rest / 0.7), grow = 1 + 1.5 * clamp(rest / 0.7, 0, 1);
    if (k <= 0) return out;
    for (const [a, b, r0] of [[0.9, 0.15, 0.22], [0.55, -0.2, 0.28], [0.1, 0.25, 0.3], [-0.3, -0.1, 0.26]]) {   // 몸을 따라 앞(발)에서 뒤(어깨)까지
      out.push({ x: run.x + run.dir[0] * a - run.dir[1] * b, y: 0.12 + 0.1 * grow, z: run.z + run.dir[1] * a + run.dir[0] * b, r: r0 * grow, alpha: 0.42 * k });
    }
    return out;
  }
  if (run.dive) {   // 머리부터 슬라이딩: 배가 땅에 닿으면(진행 0.6부터) 몸을 따라 흙먼지가 일고, 멈춘 뒤 0.7초에 걸쳐 퍼지며 가라앉는다
    const { u, rest } = run.dive, k = rest > 0 ? Math.max(0, 1 - rest / 0.7) : clamp(run.speed / 6, 0.3, 1) * smooth((u - 0.6) / 0.25), grow = 1 + 1.5 * clamp(rest / 0.7, 0, 1);
    if (k <= 0) return out;
    for (const [a, b, r0] of [[1.0, 0.1, 0.22], [0.5, -0.18, 0.28], [-0.05, 0.2, 0.3], [-0.6, -0.08, 0.26]]) {   // 몸을 따라 앞(손)에서 뒤(발)까지
      out.push({ x: run.x + run.dir[0] * a - run.dir[1] * b, y: 0.12 + 0.1 * grow, z: run.z + run.dir[1] * a + run.dir[0] * b, r: r0 * grow, alpha: 0.42 * k });
    }
    return out;
  }
  if (!G.dust || run.t == null) return out;
  const l = [-run.dir[1], run.dir[0]];
  for (const [off, side] of [[0, 1], [0.5, -1]]) {
    const n0 = Math.floor(run.ph + off);
    for (let n = n0; n > n0 - 3; n--) {
      const st = runStep(tr, G, n, off), i = phaseIndex(tr, n - off + st.D), age = run.t - tr.T[i], v0 = tr.V[i];   // 그 발을 뗀 때
      if (age < 0 || age > 0.45 || v0 < 3) continue;
      const p = alongRoute(run.route, plantDist(tr, n, off, st)), x0 = p[0] + l[0] * side * 0.1, z0 = p[1] + l[1] * side * 0.1, back = 0.1 + 0.8 * age, strong = clamp((v0 - 3) / 3, 0, 1);
      out.push({ x: x0 - run.dir[0] * back, y: 0.05 + 0.25 * age, z: z0 - run.dir[1] * back, r: 0.07 + 0.4 * age, alpha: 0.36 * (1 - age / 0.45) * strong });
      if (age > 0.35) continue;
      for (let j = 0; j < 3; j++) {   // 흙덩이: 걸음마다 같은 모양(걸음 번호로 정한 난수)
        const rnd = (m) => { const x = Math.sin((n * 7.13 + off * 3.7 + j * 1.91 + m * 0.37) * 12.9898) * 43758.5453; return x - Math.floor(x); };
        const sp = 1.6 + 0.9 * rnd(1), up = 1.3 + 0.9 * rnd(2), lat = (rnd(3) - 0.5) * 0.7;
        const y = 0.04 + up * age - 4.9 * age * age;
        if (y < 0) continue;
        out.push({ clod: true, x: x0 - run.dir[0] * sp * age + l[0] * lat * age, y, z: z0 - run.dir[1] * sp * age + l[1] * lat * age, r: 0.022, alpha: 0.85 * (1 - age / 0.35) * strong });
      }
    }
  }
  return out;
}
function drawDust(d) {
  const p = project(d.x, d.y, d.z);
  if (!p) return;
  if (d.clod) { ellipseAt(p, Math.max(0.8, d.r * p.s), Math.max(0.8, d.r * p.s), `rgba(120,86,56,${d.alpha.toFixed(3)})`); return; }
  ellipseAt(p, d.r * p.s, 0.55 * d.r * p.s, `rgba(201,163,120,${d.alpha.toFixed(3)})`);
  ellipseAt({ x: p.x, y: p.y - 0.3 * d.r * p.s }, 0.6 * d.r * p.s, 0.4 * d.r * p.s, `rgba(216,186,150,${(0.7 * d.alpha).toFixed(3)})`);
}
// 뼈대 전체를 x로 dx만큼 옮긴다(폰 그림 이동)
function shiftSkeleton(k, dx) {
  if (!dx) return k;
  const m = (q) => [q[0] + dx, q[1], q[2]], LR = (q) => ({ l: m(q.l), r: m(q.r) });
  return { ...k, pelvis: m(k.pelvis), chest: m(k.chest), head: m(k.head), brim: m(k.brim), hand: m(k.hand), tip: m(k.tip),
    hips: LR(k.hips), shoulders: LR(k.shoulders), knees: LR(k.knees), feet: LR(k.feet), elbows: LR(k.elbows), hands: LR(k.hands) };
}
function drawRunner(run) {
  const k = shiftSkeleton(runnerSkeleton(run), run.drawShift), C = batterColors(), dust = runDust(run);
  dust.filter((d) => d.z > run.z).forEach(drawDust);   // 주자보다 먼 먼지는 주자 뒤에
  drawFigureShadow(k);
  drawBatterFigure(k, (name) => C[name], 0);
  dust.filter((d) => d.z <= run.z).forEach(drawDust);
}
// 놓은 방망이: 스윙을 마친 손 높이에서 0.3초 동안 돌며 떨어져 타석 옆 땅에 눕는다
function drawDroppedBat(t) {
  const sd = batSide(), x0 = sd * (BATTER_X + batterShift() + 0.35), k = smooth((t - runStartOf(batsOf(game.outcome))) / 0.3);
  const a0 = [sd * (BATTER_X + batterShift() - 0.1), 1.45, 0.45], b0 = [sd * (BATTER_X + batterShift() - 0.5), 1.9, 0.9];   // 놓을 때 방망이(손 → 끝)
  const a1 = [x0, 0.04, 0.1], b1 = [x0 + sd * 0.6, 0.04, -0.45];
  const A = [0, 1, 2].map((i) => lerp(a0[i], a1[i], k)), B = [0, 1, 2].map((i) => lerp(b0[i], b1[i], k));
  const a = project(A[0], A[1], A[2]), b = project(B[0], B[1], B[2]);
  if (!a || !b) return;
  const C = batterColors();
  drawBat(a, b, 0.034 * a.s, 0.068 * b.s, b.s, (n) => C[n], fxOf(currentLook().bat), true);
}

// ===== 홈런 세리머니(2026-11-23, 몸짓·배트는 sim/celebrate.js) =====
// 맞은 뒤 CELEBRATE_AT초부터 len초 동안 타석에서 세리머니를 한다. 처음 CEL_BLEND초는 스윙 마무리 자세(두 손으로 쥔 배트)에서 섞는다
const CEL_BLEND = 0.15;
function celebratingNow() {
  const r = liveOutcome(), c = r && r.kind === 'hr' ? celebrationOf(r.cel) : null, u = c ? game.flightT - CELEBRATE_AT : -1;
  return u >= 0 && u < c.len ? { c, u } : null;
}
function drawCelebration({ c, u }, tau) {
  lastBatKeys = null;
  drawCelebrationFigure(c, u, celebrationPose(c, u, tau, game.swingAim));
}
// 세리머니 u초의 뼈대. 처음 CEL_BLEND초는 스윙 마무리(tau초) 자세에서 섞는다
function celebrationPose(c, u, tau, aim = null) {
  const k = celebrateSkeleton(c, Math.min(u, c.len - 1e-3));
  if (u >= CEL_BLEND) return k;
  const a = batterSkeleton(tau, null, aim), w = smooth(u / CEL_BLEND), L3 = (p, q) => [0, 1, 2].map((i) => lerp(p[i], q[i], w));
  a.hands = { l: a.hand, r: V.add(a.hand, V.mul(V.sub(a.tip, a.hand), 0.1)) };
  a.brim ??= V.add(a.head, [0.03, -0.04, 0.12]);
  return { ...blendSkeleton(a, k, w), noBat: false, grip: 2, hand: L3(a.hand, k.hand ?? a.hand), tip: L3(a.tip, k.tip ?? a.tip), world: false };
}
// 세리머니하는 타자와 손을 떠난 배트(타자보다 멀면 먼저), 손 하트의 분홍 하트. 상점 미리 보기도 이것으로 그린다
function drawCelebrationFigure(c, u, k) {
  const bat = celebrateBat(c, u), behind = bat && (bat.a[2] + bat.b[2]) / 2 > k.chest[2];
  if (behind) drawThrownBat(bat);
  drawFigureShadow(k);
  const C = batterColors();
  drawBatterFigure(k, (name) => C[name], 0);
  if (bat && !behind) drawThrownBat(bat);
  if (c.pop && u >= c.pop[0] && u < c.pop[1]) {   // 손 하트: 머리 위로 분홍 하트가 커지며 떠오르다 사라진다
    const w = (u - c.pop[0]) / (c.pop[1] - c.pop[0]), q = batterPoint(V.add(k.head, [0, 0.3 + 0.14 * w, 0]));
    if (q) { ctx.save(); ctx.globalAlpha = Math.min(1, (1 - w) / 0.25); drawHeart(q.x, q.y, q.s * (0.05 + 0.05 * easeOut(Math.min(1, w * 3))), '#ff5c93'); ctx.restore(); }
  }
}
function drawThrownBat(q) {   // q: celebrateBat의 손잡이 a·끝 b(타자 뼈대 좌표)
  const a = batterPoint(q.a), b = batterPoint(q.b);
  if (!a || !b) return;
  const C = batterColors();
  drawBat(a, b, 0.034 * a.s, 0.068 * b.s, b.s, (n) => C[n], fxOf(currentLook().bat), true);
}
// 상점 세리머니 칸 미리 보기: 준비 자세 → 스윙 → 세리머니 → 잠깐 멈춤을 되풀이한다(고르면 처음부터, sh.demo)
const CEL_DEMO = { swing: 0.6, rest: 0.8 };
function celebrateDemoAt(sh) {
  const c = celebrationOf(currentLook().celebrate), tau = ((performance.now() - sh.demo) / 1000) % ((c ? CELEBRATE_AT + c.len : 0.6) + CEL_DEMO.swing + CEL_DEMO.rest) - CEL_DEMO.swing;
  if (!c || tau < 0) return { k: batterSkeleton(null) };
  if (tau < CELEBRATE_AT) return { k: batterSkeleton(tau) };
  const u = tau - CELEBRATE_AT;
  return { k: celebrationPose(c, u, tau), c, u };
}
// 세리머니가 끝나고 뛰는 동안에도 손을 떠난 배트를 누운 자리(아직 날면 나는 자리)에 그린다
function drawCelebrateBat(t) {
  const c = celebrationOf(game.outcome?.cel), q = c && celebrateBat(c, t - CELEBRATE_AT);
  if (q) drawThrownBat(q);
}

// ===== 세트 홈런 연출(2026-11-23, 세트 목록은 core/catalog.js SETS) =====
// 세트를 다 입고 홈런을 치면 공이 관중석에 떨어지기 SET_LEAD초 전부터 SET_T초 동안 관중석 앞 하늘에 연출이 나온다. 공을 따라간 카메라와 돌아온
// 타석 카메라 둘 다에서 보이게 높이 9~28m에 둔다(PC 타석 화면은 그보다 높으면 위 점수 띠에 가린다). 세리머니(타자 동작)와 겹치지 않게 배경에만 그리고,
// 전광판·담장이 그 앞을 가린다. 무작위 없이 hash01과 시간으로 정한다
const SET_LEAD = 0.45, SET_T = 3.6;
const SET_FX = {
  cat: { name: '고양이', fx: 'paw', colors: ['#ffa63d', '#ff8fb1', '#ffe2bd'] },
  gold: { name: '금', fx: 'gold', colors: ['#ffd54a', '#fff3b0', '#ffb020'] },
  lightning: { name: '번개', fx: 'lightning' },
  fire: { name: '불', fx: 'flame', colors: ['#ff5a1f', '#ffb02e', '#ff2d2d'] },
  rainbow: { name: '무지개', fx: 'rainbow' },
  space: { name: '우주', fx: 'meteor' },
  neon: { name: '네온', fx: 'neon' },
  bear: { name: '곰', fx: 'paw', colors: ['#c07a3e', '#ffcf6a', '#f2e2c4'] },
  panda: { name: '판다', fx: 'paw', colors: ['#ffffff', '#3a3d46', '#d9dde6'] },
  rabbit: { name: '토끼', fx: 'paw', colors: ['#ffb3d1', '#ffffff', '#ff7aa8'] },
  dino: { name: '공룡', fx: 'paw', colors: ['#6fdc5a', '#f4e04d', '#b8f5a8'] },
  tiger: { name: '호랑이', fx: 'paw', colors: ['#ff9a2e', '#2a2320', '#ffd9a0'] },
  penguin: { name: '펭귄', fx: 'aurora' },
  winter: { name: '겨울', fx: 'snow' },
};
function setClock() {
  const r = liveOutcome();
  if (!r || r.kind !== 'hr' || !r.sets?.length) return null;
  const e = game.flightT - (chaseLand(r) - SET_LEAD);
  return e >= 0 && e < SET_T ? { r, e } : null;
}
function drawSetFx() {
  const s = setClock();
  if (!s) return;
  playSetSounds(s);
  ctx.save();
  for (const id of s.r.sets) { const f = SET_FX[id]; if (f) SET_DRAW[f.fx](s.e, f, s.r); }
  ctx.restore();
}
// 번개가 칠 때 화면 전체가 번쩍인다(사람·공 위, 점수 띠 아래)
function drawSetFlash() {
  const s = setClock();
  if (!s || !s.r.sets.some((id) => SET_FX[id]?.fx === 'lightning')) return;
  const age = Math.min(...LIGHTNING_T.map((t) => (s.e >= t ? s.e - t : 9)));
  if (age > 0.14) return;
  ctx.save(); ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.fillStyle = `rgba(215,230,255,${(0.32 * (1 - age / 0.14)).toFixed(3)})`; ctx.fillRect(0, 0, view.w, view.h);
  ctx.restore();
}
// 폭죽 자리: 첫 발은 공이 떨어진 쪽, 나머지는 좌우로 번갈아(전광판 가운데 8도는 비운다). [터지는 때, 각, 높이 m]
const BURSTS = [[0, null, 14], [0.3, -26, 17], [0.55, 21, 12], [0.9, -38, 15], [1.2, 33, 18], [1.55, -12, 13], [1.85, 12, 16], [2.2, -30, 12]];
function burstSpot(r, i) {
  const [t0, da, h] = BURSTS[i];
  let a = da ?? clamp(r.spray ?? 0, -40, 40);
  if (Math.abs(a) < 8) a = 8 * (Math.sign(a) || 1);
  const [x, z] = polar(a, fenceDist(a) + 6);
  return { t0, x, y: h, z };
}
// 모양: 공(사방으로 퍼짐)은 방향과 빠르기, 발자국은 큰 볼록살 하나와 발가락 넷의 테두리 점(화면에 늘 정면으로)
const BURST_BALL = Array.from({ length: 34 }, (_, i) => { const a = (i / 34) * Math.PI * 2 + 0.2 * ((i * 0.618) % 1), v = 0.65 + 0.35 * ((i * 0.381 + 0.17) % 1); return [Math.cos(a) * v, Math.sin(a) * v]; });   // hash01은 아래에서 정의돼 모듈을 읽을 때 못 쓴다(황금비로 고르게 섞는다)
const BURST_PAW = [
  ...Array.from({ length: 14 }, (_, i) => { const a = (i / 14) * Math.PI * 2; return [0.46 * Math.cos(a), -0.28 + 0.36 * Math.sin(a)]; }),
  ...[[-0.62, 0.32], [-0.23, 0.68], [0.23, 0.68], [0.62, 0.32]].flatMap(([cx, cy]) => Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * Math.PI * 2; return [cx + 0.17 * Math.cos(a), cy + 0.2 * Math.sin(a)]; })),
];
function drawBurst(b, e, cols, shape, glitter = false) {
  const a = e - b.t0, p = project(b.x, b.y, b.z), lite = !quality.q.glow;   // 품질 0단계는 번짐 점을 뺀다
  if (!p || a < -0.4 || a > 1.7) return;
  if (a < 0) {   // 쏘아 올린 불씨가 0.4초 동안 올라온다
    const q = project(b.x, b.y - 9 * (-a / 0.4), b.z);
    if (q) { ctx.globalAlpha = 0.9; ctx.fillStyle = cols[1]; ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(2, 0.3 * q.s), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
    return;
  }
  const R = 11 * p.s, grow = (t) => 1 - Math.exp(-Math.max(0, t) / 0.2), fall = (t) => (glitter ? 1.1 : 1.8) * t * t * p.s, fade = clamp(1 - (a - (glitter ? 0.8 : 0.55)) / 0.9, 0, 1);
  const dot = Math.max(2.5, 0.4 * p.s * (1 - 0.35 * Math.min(1, a))), lw = Math.max(1.2, 0.16 * p.s), cx = p.x, cy = p.y + fall(a), g0 = grow(a);
  ctx.globalCompositeOperation = 'lighter';
  if (a < 0.16) {   // 터지는 순간 빛
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.8);
    g.addColorStop(0, `rgba(255,255,240,${(0.8 * (1 - a / 0.16)).toFixed(3)})`); g.addColorStop(1, 'rgba(255,255,240,0)');
    ctx.fillStyle = g; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  }
  if (shape === BURST_PAW) {   // 발자국: 큰 볼록살과 발가락 넷을 채워 그린다(점보다 멀리서도 모양이 읽힌다)
    ctx.globalAlpha = 0.55 * fade; ctx.fillStyle = cols[0];
    for (const [x, y, rx, ry] of [[0, -0.28, 0.46, 0.36], [-0.62, 0.32, 0.17, 0.2], [-0.23, 0.68, 0.17, 0.2], [0.23, 0.68, 0.17, 0.2], [0.62, 0.32, 0.17, 0.2]]) {
      ctx.beginPath(); ctx.ellipse(cx + x * R * g0, cy - y * R * g0, rx * R * g0, ry * R * g0, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
  shape.forEach(([ux, uy], i) => {
    const x = cx + ux * R * g0, y = cy - uy * R * g0;
    const tw = glitter ? 0.45 + 0.55 * Math.abs(Math.sin(a * 21 + i * 2.3)) : 1;
    ctx.strokeStyle = ctx.fillStyle = cols[i % cols.length];
    if (shape === BURST_BALL) {   // 지나온 자리에 꼬리
      const t1 = Math.max(0, a - 0.14), g1 = grow(t1), f1 = fall(t1) - fall(a);
      ctx.globalAlpha = 0.8 * fade * tw; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(cx + ux * R * g1, cy - uy * R * g1 + f1); ctx.lineTo(x, y); ctx.stroke();
    }
    if (!lite) { ctx.globalAlpha = 0.28 * fade * tw; ctx.beginPath(); ctx.arc(x, y, dot * 2.4, 0, Math.PI * 2); ctx.fill(); }   // 번짐
    ctx.globalAlpha = fade * tw; ctx.beginPath(); ctx.arc(x, y, dot, 0, Math.PI * 2); ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}
const LIGHTNING_T = [0.05, 0.45, 0.85, 1.4, 1.95, 2.5], LIGHTNING_A = [null, 18, -22, 30, -10, 8];   // 첫 줄기는 공이 떨어진 쪽
function drawLightningFx(e, f, r) {
  LIGHTNING_T.forEach((t0, i) => {
    const age = e - t0;
    if (age < 0 || age > 0.32) return;
    const a = LIGHTNING_A[i] ?? clamp(r.spray ?? 0, -40, 40), [x0, z0] = polar(a + 6, fenceDist(a) + 90), [x1, z1] = polar(a, fenceDist(a) + 10), P0 = project(x0, 70, z0), P1 = project(x1, 9, z1);
    if (!P0 || !P1) return;
    const n = 9, L = Math.hypot(P1.x - P0.x, P1.y - P0.y), pts = [];
    for (let j = 0; j <= n; j++) { const t = j / n, off = j && j < n ? (hash01(i * 31 + j * 7) - 0.5) * 0.22 * L : 0; pts.push([lerp(P0.x, P1.x, t) + off, lerp(P0.y, P1.y, t)]); }
    const br = pts[4], tip = [br[0] + (hash01(i * 13) - 0.3) * 0.35 * L, br[1] + 0.3 * L];   // 가운데에서 갈라진 가지 하나
    const k = age < 0.08 ? 1 : 0.5 + 0.5 * Math.sin(age * 90);
    const line = (w, c) => { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath(); pts.forEach(([x, y], j) => ctx[j ? 'lineTo' : 'moveTo'](x, y)); ctx.stroke(); ctx.beginPath(); ctx.moveTo(br[0], br[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke(); };
    ctx.lineJoin = 'round'; ctx.globalAlpha = clamp(1 - (age - 0.2) / 0.12, 0, 1) * k;
    if (quality.q.glow) line(Math.max(9, 0.03 * L), 'rgba(140,190,255,0.35)');   // 번짐(품질 0단계는 뺀다)
    line(Math.max(3, 0.009 * L), '#ffffff');
  });
  ctx.globalAlpha = 1;
}
const FLAME_A = [-40, -27, -14, 14, 27, 40], FLAME_T = [0, 0.55, 1.1, 1.65, 2.2];
function drawFlameFx(e, f, r) {
  FLAME_A.forEach((a, i) => {
    const [x, z] = polar(a, fenceDist(a) - 0.4), p = project(x, 3, z);
    if (!p) return;
    FLAME_T.forEach((t0, j) => {
      const age = e - t0 - (i % 2) * 0.12;
      if (age < 0 || age > 0.5) return;
      const h = 8 * Math.pow(Math.sin(Math.PI * age / 0.5), 0.6) * p.s, w = 1.3 * p.s, fl = Math.sin(e * 40 + i * 2 + j) * 0.12 * w;
      ctx.globalCompositeOperation = 'lighter';
      for (const [k, c] of [[1, 'rgba(255,80,20,0.75)'], [0.7, 'rgba(255,170,40,0.85)'], [0.38, 'rgba(255,245,190,0.9)']]) {
        ctx.fillStyle = c; ctx.beginPath();
        ctx.moveTo(p.x - w * 0.5 * k, p.y);
        ctx.quadraticCurveTo(p.x - w * 0.62 * k, p.y - h * 0.55 * k, p.x + fl, p.y - h * k);
        ctx.quadraticCurveTo(p.x + w * 0.62 * k, p.y - h * 0.55 * k, p.x + w * 0.5 * k, p.y);
        ctx.closePath(); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    });
  });
  [0.35, 1.0, 1.7].forEach((t0, i) => drawBurst({ ...burstSpot(r, [0, 2, 5][i]), t0 }, e, f.colors, BURST_BALL));
}
const RAINBOW_BANDS = ['#ff3b3b', '#ff9f2e', '#ffe53b', '#4fe36b', '#3bb4ff', '#4a5cff', '#a04bff'];
function drawRainbowFx(e) {
  const k = Math.min(smooth(e / 0.7), 1 - smooth((e - SET_T + 0.8) / 0.8));
  if (k <= 0) return;
  ctx.lineCap = 'round';
  RAINBOW_BANDS.forEach((c, j) => {
    const pts = [];
    for (let a = -54; a <= 54; a += 3) { const [x, z] = polar(a, fenceDist(clamp(a, -45, 45)) + 36), q = project(x, 28 * Math.pow(Math.cos((a / 54) * Math.PI / 2), 0.7) - j * 1.5, z); if (q) pts.push(q); }
    if (pts.length < 2) return;
    ctx.globalAlpha = 0.5 * k; ctx.strokeStyle = c; ctx.lineWidth = Math.max(2, 1.6 * pts[pts.length >> 1].s);
    ctx.beginPath(); pts.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](q.x, q.y)); ctx.stroke();
  });
  ctx.globalAlpha = 1;
}
function drawMeteorFx(e) {   // 위 하늘을 비스듬히 긋는 별똥별(화면 기준)
  const W = view.w, H = Math.max(60, view.cy + view.panY), sp = Math.hypot(W, H) * 1.1;
  ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
  for (let i = 0; i < 18; i++) {
    const age = e - (i * 0.17 + hash01(i * 7.1) * 0.15);
    if (age < 0 || age > 0.6) continue;
    const x0 = W * (0.2 + 0.9 * hash01(i * 3.3)), y0 = H * (0.02 + 0.45 * hash01(i * 5.9)), hx = x0 - 0.86 * sp * age, hy = y0 + 0.5 * sp * age, tl = Math.min(age, 0.16) * sp;
    let g = 'rgba(220,232,255,0.8)';   // 품질 0단계는 그라데이션 없이 한 색
    if (quality.q.glow) { g = ctx.createLinearGradient(hx + 0.86 * tl, hy - 0.5 * tl, hx, hy); g.addColorStop(0, 'rgba(120,170,255,0)'); g.addColorStop(1, 'rgba(230,240,255,0.95)'); }
    ctx.globalAlpha = clamp(1 - (age - 0.45) / 0.15, 0, 1); ctx.strokeStyle = g; ctx.lineWidth = Math.max(2, W * 0.003);
    ctx.beginPath(); ctx.moveTo(hx + 0.86 * tl, hy - 0.5 * tl); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(hx, hy, Math.max(2, W * 0.003), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}
const NEON_RGB = ['255,61,240', '61,252,255', '120,255,80', '160,100,255'];
function drawNeonFx(e) {   // 관중석 앞에서 하늘로 쏘는 네온 빛줄기 넷이 좌우로 훑는다
  const k = Math.min(smooth(e / 0.3), 1 - smooth((e - SET_T + 0.5) / 0.5));
  ctx.globalCompositeOperation = 'lighter';
  [-38, -14, 14, 38].forEach((a, i) => {
    const [x, z] = polar(a, fenceDist(a) + 4), p = project(x, 4, z);
    if (!p) return;
    const ang = -Math.PI / 2 + 0.6 * Math.sin(e * 2.4 + i * 1.7) + (a > 0 ? 0.15 : -0.15), L = view.h * 0.9, w = 0.06 * L;
    const ex = p.x + Math.cos(ang) * L, ey = p.y + Math.sin(ang) * L, nx = -Math.sin(ang), ny = Math.cos(ang);
    const g = ctx.createLinearGradient(p.x, p.y, ex, ey);
    g.addColorStop(0, `rgba(${NEON_RGB[i]},${(0.7 * k).toFixed(3)})`); g.addColorStop(1, `rgba(${NEON_RGB[i]},0)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(p.x - nx * 2, p.y - ny * 2); ctx.lineTo(ex - nx * w, ey - ny * w); ctx.lineTo(ex + nx * w, ey + ny * w); ctx.lineTo(p.x + nx * 2, p.y + ny * 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = `rgba(${NEON_RGB[i]},${(0.9 * k).toFixed(3)})`; ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(3, 0.5 * p.s), 0, Math.PI * 2); ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over';
}
function drawSnowFx(e) {   // 화면 전체에 눈이 내린다
  const k = Math.min(smooth(e / 0.5), 1 - smooth((e - SET_T + 0.6) / 0.6)), W = view.w, H = view.h;
  ctx.fillStyle = '#ffffff';
  for (let i = 0, n = quality.q.glow ? 80 : 40; i < n; i++) {   // 품질 0단계는 눈송이 반
    const sp = 0.16 + 0.12 * hash01(i * 2.7), y = ((hash01(i * 9.1) * 1.2 + e * sp) % 1.2) * H - 0.1 * H, x = (hash01(i * 4.3) * W + Math.sin(e * 1.6 + i) * 14 + W) % W;
    ctx.globalAlpha = k * (0.55 + 0.4 * hash01(i * 5.5)); ctx.beginPath(); ctx.arc(x, y, (1.4 + 2.2 * hash01(i * 1.9)) * Math.max(1, W / 900), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawAuroraFx(e) {   // 하늘에 초록·보라 오로라 커튼이 일렁인다(화면 위쪽)
  const k = Math.min(smooth(e / 0.8), 1 - smooth((e - SET_T + 0.8) / 0.8)), W = view.w, H = Math.max(60, view.cy + view.panY), step = quality.q.glow ? 6 : 14;   // 품질 0단계는 기둥을 넓혀 그라데이션 수를 줄인다
  ctx.globalCompositeOperation = 'lighter';
  [['80,255,170', 0.3, 0], ['150,110,255', 0.46, 2.1]].forEach(([c, y0, ph]) => {   // PC 타석 화면은 하늘이 위 점수 띠에 가려 관중석 윗부분까지 내린다
    for (let x = 0; x < W; x += step) {
      const yy = H * (y0 + 0.08 * Math.sin(x / W * 7 + e * 1.3 + ph)), hh = H * (0.34 + 0.1 * Math.sin(x / W * 13 + e * 2 + ph));
      const g = ctx.createLinearGradient(0, yy, 0, yy + hh);
      g.addColorStop(0, `rgba(${c},0)`); g.addColorStop(0.35, `rgba(${c},${(0.5 * k).toFixed(3)})`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g; ctx.fillRect(x, yy, step, hh);
    }
  });
  ctx.globalCompositeOperation = 'source-over';
}
const SET_DRAW = {
  paw: (e, f, r) => BURSTS.forEach((_, i) => drawBurst(burstSpot(r, i), e, f.colors, i % 2 ? BURST_BALL : BURST_PAW)),
  gold: (e, f, r) => BURSTS.forEach((_, i) => drawBurst(burstSpot(r, i), e, f.colors, BURST_BALL, true)),
  lightning: drawLightningFx, flame: drawFlameFx, rainbow: drawRainbowFx, meteor: drawMeteorFx, neon: drawNeonFx, snow: drawSnowFx, aurora: drawAuroraFx,
};
// 세트 연출 소리(2026-12-07 사용자 '세트 14개 모두'): 폭죽 '팡'(금은 반짝이는 잔소리), 고양이는 관중석 '냥' 합창, 번개는 천둥 셋, 불은 불기둥 '훅', 겨울은 방울.
// 무지개·우주·네온·펭귄은 그림만. 연출 시계가 정한 때를 지나는 장면에서 하나씩 내서, 장면이 끝나거나 건너뛰면(setClock이 null) 남은 소리는 안 난다.
// 0.25초 넘게 지난 때는 건너뛴다(다른 탭에 다녀오면 한꺼번에 울리지 않게). 소리를 끈 사람은 Sound가 바로 돌아간다
const setSoundCache = {};
function setSoundsOf(id) {   // [연출 시계 초, 소리] 목록
  if (setSoundCache[id]) return setSoundCache[id];
  const fx = SET_FX[id]?.fx, ev = [];
  if (fx === 'paw' || fx === 'gold') BURSTS.forEach(([t0]) => ev.push([t0, () => Sound.firework(0.8, fx === 'gold')]));
  if (fx === 'flame') { FLAME_T.forEach((t) => ev.push([t, () => Sound.flame()])); [0.35, 1.0, 1.7].forEach((t) => ev.push([t, () => Sound.firework(0.7)])); }
  if (fx === 'lightning') [[0.05, 1], [0.85, 0.4], [1.95, 0.7]].forEach(([t, k]) => ev.push([t, () => Sound.storm(k)]));
  if (fx === 'snow') [0.3, 1.8].forEach((t) => ev.push([t, () => Sound.bells()]));
  if (id === 'cat') ev.push([0.15, () => Sound.meowChorus()]);
  return (setSoundCache[id] = ev);
}
let setSoundAt = null;   // { r, e }: 이 판 결과의 소리를 연출 시계 어디까지 냈는지
function playSetSounds(s) {
  const from = setSoundAt?.r === s.r ? setSoundAt.e : -Infinity;
  if (s.e <= from) return;
  setSoundAt = { r: s.r, e: s.e };
  for (const id of s.r.sets) for (const [t, play] of setSoundsOf(id)) if (t > from && t <= s.e && t > s.e - 0.25) play();
}

// ===== 맞은 공 =====

// 공이 화면 밖으로 나가지 않게 카메라를 따라 돌린다(전체를 평행 이동)
// 화면이 따라갈 점: 공(송구 때는 받는 사람). 안타·홈런은 공 처리가 끝나면 친 타자를 따라가서 1루·2루에 닿거나 베이스를 도는 모습이 보인다(2026-11-02)
// 주자를 따라갈 때는 주자 몸이 아니라 가는 베이스 쪽을 앞서 잡아서, 주자가 화면 안을 달려 베이스로 들어가는 모습이 보이게 한다.
// 몸을 잡으면 화면 끝에 붙은 채 제자리에서 뛰는 것처럼 보였다(2026-11-02 사용자 '뒤에서 보니 안 달리는 느낌'). 앞서 잡는 거리는 화면 폭의 22%까지
function cameraFocus(r, t) {
  if (r.kind === 'hr' && celebrationOf(r.cel) && t < chaseFrom(r)) return { x: batSide() * (BATTER_X + batterShift()), y: 1.2, z: BATTER_Z };   // 세리머니 동안은 타자를 잡는다(공을 따라 화면을 밀지 않는다)
  const play = fieldPlay(r), run = r.hit && t > play.end + 0.3 ? runnerAt(r, t) : null;
  if (!run) return play.focus(t);
  const goal = (run.goals.find((q) => q.at > run.dist + 0.3) ?? run.goals[run.goals.length - 1]).p, dx = goal[0] - run.x, dz = goal[1] - run.z, d = Math.hypot(dx, dz);
  const lead = d < 0.01 ? 0 : Math.min(0.5 * d, 0.22 * view.w * Math.max(1, run.z - cam.z) / view.f) / d;
  return { x: run.x + dx * lead, y: 1.2, z: run.z + dz * lead };
}
// 따라갈 타구: 홈런, 또는 페어 지역의 뜬공·직선타 중 비거리 70m 이상. 땅볼·파울·1루 승부·다시 보기는 타석 시점 그대로
const CHASE = { start: 0.25, rise: 0.5, backStart: 18, minBack: 8, lift: 0.8, k: 3.5, maxZ: 40, pace: 0.5, hrStop: 28, flyStop: 14, hold: 0.35, minDist: 70, ballMin: 0.006, zoneFade: 1.2 };
const chaseable = (r) => !!r && !r.took && r.kind !== 'whiff' && r.kind !== 'foul' && Math.abs(r.spray ?? 99) <= 45
  && (r.kind === 'hr' || ((r.type === 'fly' || r.type === 'line') && r.dist >= CHASE.minDist));
// 카메라가 갈 자리. 맞은 뒤 0.25초는 타석 시점(스윙·맞는 순간)이고, 그 뒤 타석 카메라에서 공이 떨어질 곳으로 가는 수평 직선 위를 나아간다
// (떨어질 곳은 타석에서 볼 때와 같은 쪽 화면에 남고, 좌우 나머지는 화면 밀기가 맞춘다). 공 뒤 거리는 처음 18m에서 떨어질 곳에 가까워질수록 8m까지
// 줄이고(높이 뜬 공에 너무 붙으면 방향이 고정이라 공이 위 시야 밖으로 나간다), 높이는 공 높이의 0.8배만큼 올린다. 홈런은 담장 28m 앞,
// 뜬공은 떨어질 곳 14m 앞이 마지막 자리이고 z 40m를 넘지 않는다(60m에서는 흐린 관중이 화면을 채웠다). 공이 떨어지면(잡히면, 홈런은 관중석에 들어가면)
// 0.35초 뒤 돌아오는 장면 없이 끊는다(2026-11-02 사용자 '공 떨어지는 것까지만, 돌아오는 것은 안 보여 줘도'). null이면 바로 타석 시점.
// 다듬기(2026-11-05 사용자 결정): 마지막 자리까지는 공이 떨어질 때 닿게 나눠 간다(공이 떨어질 때까지 지난 시간 비율 u의 CHASE.pace제곱만큼.
// 전에는 2초쯤 z 40m에 닿아 공이 떨어질 때까지 1.4~3초 같은 화면이었다). 높이는 처음 CHASE.rise초에 걸쳐 따라붙는다(전에는 앞으로 가기 전에
// 0.1초 사이 2m를 솟아 타자가 화면 아래로 휙 빠졌다)
// 공이 떨어지는 때(맞은 뒤 초): 잡히거나, 홈런은 관중석에 들어가 감춰지거나, 땅에 닿을 때
function chaseLand(r) {
  if (r.chaseLand !== undefined) return r.chaseLand;
  const T = flightDuration(r), play = fieldPlay(r);
  let land = r.kind === 'out' ? catchTime(r) : T;
  if (r.kind === 'hr') for (let t = 0; t < T; t += 1 / 60) if (play.ball(t).hidden) { land = t; break; }
  return (r.chaseLand = land);
}
function chaseEnd(r) { return chaseLand(r) + CHASE.hold; }
// 따라가기 시작하는 때. 홈런 세리머니를 입었으면 세리머니가 끝날 때까지 타석에 머문다(공이 떨어지는 때·결과가 뜨는 때는 그대로라 따라가는 길이만 준다)
// 낮게 빨리 넘어간 홈런도 공을 따라가는 길이는 1.2초 남긴다(그러면 세리머니 끝은 안 보인다)
function chaseFrom(r) { const c = r.kind === 'hr' ? celebrationOf(r.cel) : null; return c ? clamp(chaseLand(r) - 1.2, CHASE.start, CELEBRATE_AT + c.hold) : CHASE.start; }
// 결과를 알리는 때(resultT): 함성·결과 제목·HIT·HOMERUN·아래 카드·위 점수판 불과 점수. 수비가 정하는 때(fieldPlay의 reveal, 2.6초 상한)이고,
// 카메라가 공 뒤로 날아가는 타구는 공이 떨어지고 타석 시점으로 돌아올 때(chaseEnd)까지 기다린다(2026-11-05 사용자 결정. 전에는 2.6초에
// 아래 카드·위 점수·함성이 공이 아직 날아가는 중에 먼저 나오고 HOMERUN·제목은 돌아온 뒤라 결과가 두 번에 나뉘었다). 이때 안타 함성만은
// 0.35초 앞, 공이 떨어질 때 낸다(update. 2026-11-03 결정 '공이 관중석에 들어가거나 떨어질 때 함성, 돌아오면 HOMERUN과 제목')
function revealOf(r) {
  const play = fieldPlay(r);
  return chaseable(r) ? Math.max(play.revealReal, play.realTime(chaseEnd(r))) : play.revealReal;
}
function chaseTarget() {
  const g = game, r = g.outcome;
  if (g.state !== 'result' || g.replayed || g.replay != null || g.skipAt != null || !chaseable(r) || g.flightT > chaseEnd(r)) return null;   // 건너뛰면 타석 시점으로 끊는다
  const start = chaseFrom(r);
  if (g.flightT < start) return CAM_HOME;
  const T = flightDuration(r);
  const b = flightPos(r, Math.min(g.flightT, T)), land = flightPos(r, T);
  const lx = land.x - CAM_HOME.x, lz = land.z - CAM_HOME.z, L = Math.hypot(lx, lz) || 1, dx = lx / L, dz = lz / L;
  const along = (p) => (p[0] - CAM_HOME.x) * dx + (p[1] - CAM_HOME.z) * dz;
  const stop = r.kind === 'hr' ? along(polar(r.spray, fenceDist(r.spray) - CHASE.hrStop)) : L - CHASE.flyStop;
  const far = Math.min(stop, dz > 0.05 ? (CHASE.maxZ - CAM_HOME.z) / dz : 0), u = (g.flightT - start) / Math.max(0.1, chaseLand(r) - start);
  const y = CAM_HOME.y + CHASE.lift * Math.max(0, b.y - CAM_HOME.y) * smooth((g.flightT - start) / CHASE.rise), ab = along([b.x, b.z]), back = lerp(CHASE.backStart, CHASE.minBack, smooth(ab / L));
  const s = Math.max(0, Math.min(ab - back, far * Math.pow(clamp(u, 0, 1), CHASE.pace)));
  return { x: CAM_HOME.x + dx * s, y, z: CAM_HOME.z + dz * s };
}
// 카메라를 한 장면만큼 옮긴다(목표로 지수 감쇠). 끊을 때는 화면 밀기도 한 번에 타석 시점 값으로 맞춘다. 홈런 흔들림은 카메라가 움직이기 시작하면 멈춘다
function chaseStep(dt) {
  const t = chaseTarget();
  if (!t) {
    const cut = camMoved() && game.state === 'result' && hasBattedBall() && !game.replayed;
    Object.assign(cam, CAM_HOME);
    if (cut) followBall(cameraFocus(game.outcome, game.flightT), 1);
    return;
  }
  const k = Math.min(1, dt * CHASE.k);
  cam.x += (t.x - cam.x) * k; cam.y += (t.y - cam.y) * k; cam.z += (t.z - cam.z) * k;
  if (camMoved()) view.shake = 0;
}
// 가운데 전광판이 HIT·HOMERUN을 띄우는 동안(그 0.6초 전부터)은 화면 밀기를 전광판이 화면 안에 남는 범위로 붙잡고, 주자는 그 뒤에 따라간다
// (2026-11-03 사용자 '전광판을 화면에 붙잡기'). 폰은 시야가 좁아 공·주자를 따라 화면이 밀리면 전광판이 밖으로 나가, 홈런 글자가 뜨는 동안
// 평균 절반만 보이고 끝에는 0%였다. 0.6초 전부터 돌아오면 폰 390폭의 안타 2,775개 모두 글자가 뜨는 동안 94% 넘게 보인다(0.4초는 좌익수 쪽
// 안타에서 75%까지 잘렸다). 따라가는 카메라가 공 뒤로 날아가 있는 동안은 붙잡지 않는다. 돌려주는 값은 panX의 [최소, 최대]
// 간발 판정(세이프·아웃 표시)이 뜨는 동안과 그 뒤 call초까지는 그 베이스도 화면 안(가장자리 base몫 안쪽)에 두고, 전광판과 함께 못 두면(폰) 베이스를 둔다
// (2026-11-05 사용자 결정 '폰에서 간발 세이프일 때 1루가 화면 밖'. 내야 안타는 HIT를 붙잡느라 판정 0.2초 앞에 카메라가 전광판 쪽으로 끌려가,
// 머리부터 슬라이딩과 세이프가 화면 밖이었다). 그 뒤 HIT 쪽으로 돌아온다. PC는 둘 다 들어가서 그대로다
const BOARD_HOLD = { lead: 0.6, margin: 4, call: 0.6, base: 0.1 };
const callNow = () => (hasBattedBall() ? fieldPlay(game.outcome).calls.find((c) => game.flightT < c.t + BOARD_HOLD.call) : null);
function boardHold() {
  const bm = boardMoment(), R = bm && !camMoved() && game.resultT >= bm.t0 - BOARD_HOLD.lead && game.resultT < bm.t1 ? scoreboardRect() : null;
  if (!R) return null;
  const x0 = R.x - view.panX, lo = BOARD_HOLD.margin - x0, hi = view.w - BOARD_HOLD.margin - (x0 + R.w);   // x0: 화면을 안 밀었을 때 전광판 왼쪽
  const hold = lo <= hi ? [lo, hi] : [(lo + hi) / 2, (lo + hi) / 2], c = callNow(), q = c && project(c.at[0], 0, c.at[1]);
  if (!q) return hold;
  const bx = q.x - view.panX, m = view.w * BOARD_HOLD.base, a = Math.max(hold[0], m - bx), b = Math.min(hold[1], view.w - m - bx);
  return a <= b ? [a, b] : null;
}
function followBall(pos, dt) {
  const p = project(pos.x, pos.y, pos.z);
  let tx = 0, ty = 0;
  if (p) {
    const bx = p.x - view.panX, by = p.y - view.panY;
    const mx = view.w * 0.18, my = view.h * 0.2;
    if (bx < mx) tx = mx - bx; else if (bx > view.w - mx) tx = view.w - mx - bx;
    if (by < my) ty = my - by;
  }
  const hold = boardHold();
  if (hold) tx = clamp(tx, hold[0], hold[1]);
  const k = Math.min(1, dt * 5);
  view.panX += clamp((tx - view.panX) * k, -panCap(dt), panCap(dt));
  view.panY += (ty - view.panY) * k;
}
// 화면을 좌우로 미는 빠르기 상한: 초당 시야(view.f)의 PAN_SPEED배(1이면 초당 57도쯤). 목표가 한 번에 바뀔 때(공이 떨어진 뒤 주자로 넘어갈 때,
// 전광판 붙잡기를 풀 때, 다음 공으로 타석 시점에 돌아갈 때) 화면이 휙 넘어갔다(2026-11-05 사용자 결정. 폰에서 HOMERUN이 끝나는 순간 1초에
// 폰 폭의 6배, PC는 홈런 뒤 화면 폭의 2배). 따라가는 카메라를 끊을 때(dt 1)는 한 번에 맞춘다
const PAN_SPEED = 1.0;
const panCap = (dt) => (dt < 0.5 ? PAN_SPEED * view.f * dt : Infinity);

// ===== 화면 위 정보 =====
const KIND_COLOR = { hr: '#ff6b4a', triple: '#4ade80', double: '#4ade80', single: '#4ade80', ball: '#facc15', out: '#9aa3b2', whiff: '#9aa3b2', foul: '#9aa3b2', strike: '#9aa3b2' };
// 10구 전광판 불: 안타(2루타 포함)는 초록, 참아서 골라낸 볼은 노랑, 나머지는 빨강. 홈런은 초록 별(2026-11-05 유저 피드백 '점수판에서 홈런은 다르게(별?)'.
// 처음에는 금색 별이었는데 사용자가 '볼과 같은 색이라 더 헷갈린다'고 해서 안타와 같은 초록에 모양만 별로 가른다).
// 공마다 코드 하나: S 단타·D 2루타·T 3루타·H 홈런·Y 볼·R 그 밖. G는 예전 판과 끝내기 상황 타석의 '어떤 안타'다
const LIGHT = { hit: '#3ddc6e', ball: '#facc15', miss: '#ff4d4d' };
const STAR_K = 1.2;   // 별은 불 반지름의 1.2배
const LIGHT_BY_CODE = { S: LIGHT.hit, D: LIGHT.hit, T: LIGHT.hit, G: LIGHT.hit, Y: LIGHT.ball, R: LIGHT.miss };

function drawLight(x, y, radius, color) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = quality.q.glow ? radius * 1.8 : 0;
  ctx.fill();
  ctx.shadowBlur = 0;
}
// 다섯 꼭짓점 별(위가 꼭짓점). 꼭짓점 끝을 둥글게 하려고 같은 색 테두리를 두르고, 위아래 폭의 가운데가 y에 오게 조금 내린다
function starPath(g, x, y, R) {
  const cy = y + R * 0.1;
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? R * 0.5 : R; g.lineTo(x + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
  g.closePath();
}
// 불 하나: 홈런(H)은 꽉 찬 초록 별에 약한 빛, 나머지는 색 동그라미(drawLight)
function drawMark(x, y, radius, code) {
  if (code !== 'H') { drawLight(x, y, radius, LIGHT_BY_CODE[code]); return; }
  const R = radius * STAR_K;
  ctx.save();
  starPath(ctx, x, y, R);
  ctx.fillStyle = LIGHT.hit; ctx.shadowColor = LIGHT.hit; ctx.shadowBlur = quality.q.glow ? R * 0.9 : 0; ctx.fill();
  ctx.shadowBlur = 0; ctx.lineJoin = 'round'; ctx.lineWidth = R * 0.16; ctx.strokeStyle = LIGHT.hit; ctx.stroke();
  ctx.restore();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(str, x, y, { size = 16, weight = 700, color = '#fff', align = 'center', shadow = false } = {}) {
  ctx.font = font(size, weight); ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  if (shadow && quality.q.glow) { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 10; }
  ctx.fillText(str, x, y);
  ctx.shadowBlur = 0;
}

function pill(str, x, y, { size = 14, bg = 'rgba(0,0,0,0.45)', color = '#fff' } = {}) {
  ctx.font = font(size, 700);
  const w = ctx.measureText(str).width + 22, h = size + 12;
  roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fillStyle = bg; ctx.fill();
  text(str, x, y + 1, { size, color });
}

function panel(r) { roundRect(r.x, r.y, r.w, r.h, 12); ctx.fillStyle = 'rgba(6,14,28,0.72)'; ctx.fill(); }

function hudLayout() {
  const m = view.mobile, pad = m ? 12 : 22;
  const cardW = m ? (view.w - pad * 3) / 2 : 236, cardH = m ? 132 : 150;
  const cardY = view.h - pad - cardH;
  // 결과 화면 아래 버튼 줄. 10구 도전은 [처음부터 | 다시 보기 | 다음 공]이고, 처음부터는 다음 공과 가장 먼 왼쪽 끝에 둔다
  const n = game.mode === 'challenge' ? 3 : 2, gap = m ? pad : 16;
  const btnW = m ? (view.w - pad * (n + 1)) / n : 150, btnY = m ? cardY - 56 : view.h - pad - 50;
  const rowX = m ? pad : view.w / 2 - (n * btnW + (n - 1) * gap) / 2;
  const slot = (i) => ({ x: rowX + i * (btnW + gap), y: btnY, w: btnW, h: 46 });
  return {
    pad, cardY,
    info: { x: pad, y: cardY, w: cardW, h: cardH },
    map: { x: view.w - pad - cardW, y: cardY, w: cardW, h: cardH },
    restart: n === 3 ? slot(0) : null, replay: slot(n - 2), next: slot(n - 1),
  };
}

// [바탕색, 글자색]. kakao는 카카오 로그인 버튼 색이다
const BUTTON_COLORS = {
  primary: ['#f2c94c', '#1b1405'], kakao: ['#fee500', '#191919'], danger: ['#e5484d', '#fff'], secondary: ['rgba(255,255,255,0.14)', '#fff'],
  dark: ['rgba(6,14,28,0.62)', '#fff'],   // 흰 홈플레이트 위에서도 글자가 보이게(결과 화면 아래 줄)
};
function button(r, label, style) {
  const [bg, fg] = BUTTON_COLORS[style] ?? BUTTON_COLORS.secondary;
  roundRect(r.x, r.y, r.w, r.h, 23);
  ctx.fillStyle = bg; ctx.fill();
  text(label, r.x + r.w / 2, r.y + r.h / 2 + 1, { size: 16, color: fg });
}

const inRect = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

// ===== 전광판 =====
// 위쪽 줄을 야구장 LED 전광판처럼 그린다(2026-11-02 사용자 '전광판도 꾸며 줘' → 시안 A). 어두운 패널 안에 왼쪽 로고·모드, 가운데 지난 공·남은 기회
// 전구 불(아래 번호, 마지막 칸 '끝'), 오른쪽 7세그먼트 숫자(남은 기회 초록·점수 노랑). 끝내기 상황은 팀 점수·9회말·B·S·O·누상, 연습은 구종과 정타 수를
// 같은 패널에 둔다. 끝내기 찬스·끝내기 상황 안내는 패널 아래 깜빡이는 LED 띠다. 전에는 하늘 위에 동그라미와 글자만 떠 있었다.
// 패널·불·숫자는 보이는 값(boardView)이 바뀔 때만 따로 그려 두고(board.canvas) 붙인다. 매 화면에는 지금 공 불의 깜빡이는 테두리와 LED 띠만 그린다(폰 성능)
const LED_AMBER = '#ffb52e', LED_GREEN = '#7ef0a0', LED_OFF = 'rgba(255,181,46,0.09)', BOARD_M = 16;   // BOARD_M: 그려 둔 그림의 빛 번짐 여백(px)
const SEG7 = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
const board = { key: '', canvas: null, ring: null, renders: 0 };
// 전광판에 보이는 값. 결과 글자가 뜨기 전에는 이번 공의 불·점수·끝내기 상황판을 공이 맞기 전 그대로 둔다(1루 간발의 결과가 미리 보이지 않게)
// 끝내기 주루 플레이(홈 승부·태그업·병살)는 결과 글자 뒤에 정해져서, 정해질 때(ev.decide)까지 상황판·알림을 공이 맞기 전 그대로 둔다
const scnDecided = () => game.mode !== 'scenario' || !game.outcome?.scnPlay || game.flightT >= (fieldPlay(game.outcome).ev.decide ?? 0);
function boardView() {
  const early = game.state === 'result' && (game.resultT <= game.revealAt || !scnDecided()), playing = game.state !== 'over' && game.state !== 'title';
  const mode = game.mode === 'scenario' && game.scn ? 'scenario' : game.mode === 'practice' && game.practice ? 'practice' : 'challenge';
  const v = { mode, label: game.aim ? '조준 실험' : { challenge: '10구 도전', scenario: '끝내기 상황', practice: '연습' }[game.mode] ?? '', now: playing ? game.i : -1 };
  if (mode === 'scenario') {
    const s = early && game.scnBefore ? game.scnBefore : game.scn, [away, home] = sideNames(), first = game.i === 0 && (game.state === 'windup' || game.state === 'pitch');
    return { ...v, away, home, sa: s.away, sh: s.home, b: s.count.b, s: s.count.s, o: s.outs, bases: s.bases.map(Boolean), note: first ? `${s.label}. 역전하면 끝내기!` : '' };
  }
  if (mode === 'practice') {
    const pr = game.practice;
    return { ...v, type: `${typeName(pr.type)}${pr.slow ? ' · 느리게' : ''}`, stat: `정타 ${pr.perfect} / 스윙 ${pr.swings}`, avg: `평균 오차 ${pr.swings ? `${Math.round(pr.sumAbs / pr.swings)}ms` : '-'}` };
  }
  const lamps = [];   // 칸 수 = 지난 공 + 남은 기회(볼을 골라내면 한 칸 늘어난다)
  for (let i = 0; i < game.results.length + game.left; i++) { const res = early && i === game.i ? null : game.results[i]; lamps.push(res ? lightCode(res) : null); }
  return { ...v, score: game.score - (early ? game.gained : 0), left: game.left, lamps,
    note: game.lastChance && playing && game.state !== 'result' ? '9회말 2아웃 · 끝내기 찬스 · 점수 2배' : '' };   // 결과 화면에서는 결과 글자와 겹쳐서 뺀다
}
function boardLayout() {
  const m = view.mobile, pw = m ? view.w - 12 : Math.min(940, view.w - 240), ph = m ? 54 : 64;
  return { m, pw, ph, px: (view.w - pw) / 2, py: m ? 6 : 10, pad: m ? 12 : 18, leftW: m ? 66 : 120 };
}
// 그려 둔 그림은 그림에 들어가는 값이 바뀔 때만 다시 그린다. note는 그림 밖에 따로 쓰고, 폰은 남은 기회 숫자를 그리지 않아서 뺀다
// (2026-11-16 성능 묶음: 폰은 맞는 순간 남은 기회만 줄어 빛 번짐이 많은 점수판을 다시 그렸다)
function drawTopBar() {
  const v = boardView(), L = boardLayout(), key = JSON.stringify([view.w, view.h, view.dpr, { ...v, note: undefined, left: L.m ? undefined : v.left }]);
  if (board.key !== key) { renderBoard(v, L); board.key = key; }
  ctx.drawImage(board.canvas, L.px - BOARD_M, L.py - BOARD_M, L.pw + 2 * BOARD_M, L.ph + 2 * BOARD_M);
  const q = board.ring;   // 지금 공 자리: 아직 불이 안 켜졌으면 흰 테두리가 깜빡인다
  if (q) { ctx.strokeStyle = `rgba(255,255,255,${0.65 + 0.35 * Math.sin(performance.now() / 180)})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(q.x, q.y, q.r + 3, 0, Math.PI * 2); ctx.stroke(); }
  const strip = game.duelTry > 0 && game.duel ? drawDuelStrip(game.duel, L) : 0;
  if (v.note) ledNote(v.note, L.py + L.ph + (L.m ? 20 : 24) + strip);
}
// 도전장 판: 전광판 아래 띠에 보낸 사람 이름·그 판 불·점수. 지금 공 자리의 불에 테두리를 둘러 같은 공끼리 견주게 하고, 내 점수가 넘으면 초록 '넘음'.
// 매 화면 그려서 빛 번짐 없이 칠한다(폰 성능). 차지한 높이를 돌려준다(그 아래 끝내기 찬스 띠를 내린다)
function drawDuelStrip(d, L) {
  const m = L.m, h = m ? 22 : 26, w = m ? L.pw : Math.min(L.pw, 620), x = view.w / 2 - w / 2, y = L.py + L.ph + (m ? 6 : 8), cy = y + h / 2, size = m ? 11 : 13;
  roundRect(x, y, w, h, h / 2); ctx.fillStyle = 'rgba(8,11,19,0.82)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke();
  const nameW = m ? 60 : 110, scoreW = m ? 74 : 100;
  ctx.font = font(size, 800);
  const full = duelName(d);
  let name = full;
  while ([...name].length > 1 && ctx.measureText(name).width > nameW) name = [...name].slice(0, -1).join('');
  text(name === full ? name : `${name}…`, x + 12, cy + 0.5, { size, weight: 800, align: 'left', color: 'rgba(255,255,255,0.85)' });
  const passed = game.score > d.score;
  text(`${d.score.toLocaleString()}${passed ? ' 넘음' : '점'}`, x + w - 12, cy + 0.5, { size, weight: 800, align: 'right', color: passed ? LIGHT.hit : LED_AMBER });
  const codes = d.lights.split(''), n = codes.length, c0 = x + 12 + nameW + 10, c1 = x + w - 12 - scoreW;
  const gap = n > 1 ? Math.min((c1 - c0) / (n - 1), m ? 14 : 18) : 0, r = Math.min(m ? 4 : 5, gap * 0.34 || 5), x0 = (c0 + c1) / 2 - gap * (n - 1) / 2;
  const now = game.state === 'over' ? -1 : game.i;
  codes.forEach((c, i) => {
    const lx = x0 + i * gap;
    if (c === 'H') starPath(ctx, lx, cy, r * STAR_K); else { ctx.beginPath(); ctx.arc(lx, cy, r, 0, Math.PI * 2); }
    ctx.fillStyle = LIGHT_BY_CODE[c]; ctx.fill();
    if (i === now) { ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(lx, cy, r + 3, 0, Math.PI * 2); ctx.stroke(); }
  });
  return h + (m ? 6 : 8);
}
// 보이는 값 v를 board.canvas에 그린다. 패널 왼쪽 위가 (BOARD_M, BOARD_M)이다
function renderBoard(v, L) {
  const W = L.pw + 2 * BOARD_M, H = L.ph + 2 * BOARD_M, d = view.dpr;
  board.canvas ??= document.createElement('canvas');
  const c = board.canvas;
  if (c.width !== Math.round(W * d) || c.height !== Math.round(H * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
  const g = c.getContext('2d'), M = BOARD_M, { m, pw, ph, pad, leftW } = L, cy = M + ph / 2;
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
  board.renders++; board.ring = null;
  const tx = (str, x, y, size, color = '#fff', align = 'center', weight = 800) => { g.font = font(size, weight); g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(str, x, y); };
  // 패널: 그림자, 위가 조금 밝은 검은 판, 바깥 테두리와 안쪽 홈
  g.save(); g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 14; g.shadowOffsetY = 3;
  ledPath(g, M, M, pw, ph, 10);
  const bg = g.createLinearGradient(0, M, 0, M + ph); bg.addColorStop(0, '#161d2e'); bg.addColorStop(1, '#080b13');
  g.fillStyle = bg; g.fill(); g.restore();
  ledPath(g, M + 0.5, M + 0.5, pw - 1, ph - 1, 10); g.strokeStyle = 'rgba(255,255,255,0.14)'; g.lineWidth = 1; g.stroke();
  ledPath(g, M + 3.5, M + 3.5, pw - 7, ph - 7, 7); g.strokeStyle = 'rgba(0,0,0,0.5)'; g.stroke();
  // 왼쪽: 로고와 모드
  const lx = M + pad;
  tx('walkoff', lx, cy - (m ? 6 : 7), m ? 15 : 19, '#fff', 'left', 900);
  tx(v.label, lx, cy + (m ? 11 : 13), m ? 9 : 11, LED_AMBER, 'left');
  const rx = M + pw - pad;
  if (v.mode === 'scenario') {   // 가운데 팀 점수와 9회말, 오른쪽 B·S·O와 누상
    const cx = M + pw / 2, h = m ? 20 : 26;
    seg7(g, String(v.sa), cx - (m ? 12 : 16), cy - 3, h, LED_AMBER, 'right');
    seg7(g, String(v.sh), cx + (m ? 12 : 16), cy - 3, h, LED_AMBER, 'left');
    tx(':', cx, cy - 3, m ? 16 : 20, 'rgba(255,255,255,0.5)');
    tx(v.away, cx - (m ? 34 : 50), cy - 3, m ? 11 : 14, '#fff', 'right');
    tx(v.home, cx + (m ? 34 : 50), cy - 3, m ? 11 : 14, '#fff', 'left');
    tx('9회말', cx, cy + (m ? 17 : 21), m ? 9 : 10, LED_AMBER);
    const dd = m ? 8 : 11, dx = rx - dd * 1.4;
    const base = (x, y, on) => {
      g.save(); g.translate(x, y); g.rotate(Math.PI / 4); g.fillStyle = on ? LED_AMBER : '#1b2232'; g.shadowColor = LED_AMBER; g.shadowBlur = on ? 8 : 0;
      g.fillRect(-dd / 2, -dd / 2, dd, dd); g.shadowBlur = 0; g.strokeStyle = 'rgba(255,255,255,0.15)'; g.lineWidth = 1; g.strokeRect(-dd / 2, -dd / 2, dd, dd); g.restore();
    };
    base(dx + dd, cy + 1, v.bases[0]); base(dx, cy + 1 - dd, v.bases[1]); base(dx - dd, cy + 1, v.bases[2]);
    const bx = dx - dd * 2 - (m ? 40 : 58), r = m ? 3.6 : 4.8, step = m ? 10 : 13, rs = m ? 13 : 15;
    [['B', v.b, 3, LIGHT.hit, cy - rs], ['S', v.s, 2, LIGHT.ball, cy], ['O', v.o, 2, LIGHT.miss, cy + rs]].forEach(([lab, n, max, color, y]) => {
      tx(lab, bx, y + 1, m ? 9 : 10, 'rgba(255,255,255,0.6)', 'left');
      for (let i = 0; i < max; i++) ledLamp(g, bx + (m ? 12 : 15) + i * step, y, r, i < n ? color : null);
    });
    return;
  }
  if (v.mode === 'practice') {   // 가운데 구종, 오른쪽 정타 수와 평균 오차
    tx(v.type, M + pw / 2, cy, m ? 15 : 19, '#fff', 'center', 900);
    tx(v.stat, rx, cy - (m ? 6 : 7), m ? 12 : 15, LED_AMBER, 'right');
    tx(v.avg, rx, cy + (m ? 11 : 13), m ? 9 : 11, 'rgba(255,255,255,0.5)', 'right', 700);
    return;
  }
  // 10구 도전: 오른쪽 점수(7세그먼트), PC는 남은 기회도
  seg7(g, v.score.toLocaleString(), rx, cy - (m ? 3 : 4), m ? 19 : 26, LED_AMBER);
  tx('점수', rx, cy + (m ? 17 : 21), m ? 8 : 10, 'rgba(255,255,255,0.45)', 'right', 700);
  const rightW = m ? 78 : 150;
  if (!m) {
    const bx = M + pw - rightW - 70;
    seg7(g, String(v.left).padStart(2, '0'), bx + 48, cy - 4, 22, LED_GREEN);
    tx('남은 기회', bx + 30, cy + 21, 10, 'rgba(255,255,255,0.45)', 'center', 700);
  }
  // 가운데: 지난 공·남은 기회 불과 번호. 마지막 칸(끝내기 찬스)은 노란 테두리와 '끝'
  const c0 = M + leftW + (m ? 14 : 30), c1 = M + pw - rightW - (m ? 14 : 110), n = v.lamps.length, y = cy - (m ? 4 : 5);
  const gap = n > 1 ? Math.min((c1 - c0) / (n - 1), (m ? 6 : 8) * 3.4) : 0, r = Math.min(m ? 6 : 8, gap * 0.36 || 8), x0 = (c0 + c1) / 2 - gap * (n - 1) / 2;
  v.lamps.forEach((code, i) => {
    const x = x0 + i * gap, last = i === n - 1;
    if (code === 'H') ledStar(g, x, y, r); else ledLamp(g, x, y, r, code && LIGHT_BY_CODE[code]);
    if (last && !code && i !== v.now) { g.strokeStyle = 'rgba(255,181,46,0.9)'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, r + 3, 0, Math.PI * 2); g.stroke(); }
    tx(last && !code ? '끝' : String(i + 1), x, y + r + 10, 9, last && !code ? LED_AMBER : 'rgba(255,255,255,0.38)', 'center', 700);
    if (i === v.now && !code) board.ring = { x: L.px - M + x, y: L.py - M + y, r };   // 화면 좌표(매 화면 깜빡이는 테두리)
  });
}
// 홈런 불: 꺼진 유리알 자리에 꽉 찬 초록 별(불 반지름의 STAR_K배). 위가 밝은 초록이고 빛은 불보다 약하게 번진다
function ledStar(g, x, y, r) {
  const R = r * STAR_K, gr = g.createLinearGradient(0, y - R, 0, y + R);
  gr.addColorStop(0, '#d8ffe4'); gr.addColorStop(0.45, LIGHT.hit); gr.addColorStop(1, '#1e9a48');
  g.save();
  starPath(g, x, y, R);
  g.shadowColor = LIGHT.hit; g.shadowBlur = R * 1.1; g.fillStyle = gr; g.fill();
  g.shadowBlur = 0; g.lineJoin = 'round'; g.lineWidth = R * 0.16; g.strokeStyle = gr; g.stroke();
  g.restore();
}
function ledPath(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
// 전구 불: 켜지면 가운데가 밝고 빛이 번진다. 꺼진 불도 유리알과 반사가 보인다
function ledLamp(g, x, y, r, color) {
  g.save();
  const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  if (color) { g.shadowColor = color; g.shadowBlur = r * 2.2; gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.35, color); gr.addColorStop(1, color); }
  else { gr.addColorStop(0, '#2a3346'); gr.addColorStop(1, '#121825'); }
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.shadowBlur = 0; g.strokeStyle = color ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.1)'; g.lineWidth = 1; g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.ellipse(x - r * 0.32, y - r * 0.4, r * 0.28, r * 0.17, -0.5, 0, Math.PI * 2); g.fill();
  g.restore();
}
// 7세그먼트 숫자(야구장 전광판처럼 살짝 기울임). 켜진 칸은 빛이 번지고 꺼진 칸은 옅게 보인다. 쉼표는 점에 꼬리를 달아 소수점으로 읽히지 않게. x·y는 기준점(글자 가운데 높이)
function seg7(g, str, x, y, h, color, align = 'right') {
  const w = h * 0.52, t = Math.max(1.6, h * 0.13), gap = h * 0.18, comma = h * 0.22, chars = String(str).split('');
  const widths = chars.map((c) => (c === ',' ? comma : w + gap)), total = widths.reduce((a, b) => a + b, 0) - gap, skew = h * 0.08;
  let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
  const bar = (x0, y0, x1, y1, on) => {   // 끝이 뾰족한 막대 한 칸
    const L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L, nx = -uy * t / 2, ny = ux * t / 2, sh = t * 0.5;
    g.beginPath(); g.moveTo(x0 + ux * 0.6, y0 + uy * 0.6);
    g.lineTo(x0 + ux * sh + nx, y0 + uy * sh + ny); g.lineTo(x1 - ux * sh + nx, y1 - uy * sh + ny); g.lineTo(x1 - ux * 0.6, y1 - uy * 0.6);
    g.lineTo(x1 - ux * sh - nx, y1 - uy * sh - ny); g.lineTo(x0 + ux * sh - nx, y0 + uy * sh - ny); g.closePath();
    g.shadowBlur = on ? h * 0.35 : 0; g.fillStyle = on ? color : LED_OFF; g.fill();
  };
  g.save(); g.shadowColor = color;
  chars.forEach((c, i) => {
    if (c === ',') {
      const px = cx + comma * 0.25, py = y + h / 2 - t * 0.2;
      g.fillStyle = color; g.shadowBlur = h * 0.3;
      g.beginPath(); g.arc(px, py, t * 0.55, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.moveTo(px + t * 0.5, py); g.lineTo(px - t * 0.5, py + t * 1.5); g.lineTo(px - t * 0.1, py + t * 0.2); g.closePath(); g.fill();
    } else {
      const on = SEG7[c] ?? '', Lx = cx, Rx = cx + w, T = y - h / 2, B = y + h / 2, k = (yy) => (y - yy) / h * skew;
      for (const [sg, a, b] of [['a', [Lx, T], [Rx, T]], ['b', [Rx, T], [Rx, y]], ['c', [Rx, y], [Rx, B]], ['d', [Lx, B], [Rx, B]], ['e', [Lx, y], [Lx, B]], ['f', [Lx, T], [Lx, y]], ['g', [Lx, y], [Rx, y]]]) bar(a[0] + k(a[1]), a[1], b[0] + k(b[1]), b[1], on.includes(sg));
    }
    cx += widths[i];
  });
  g.restore();
  return total;
}
// 끝내기 찬스·끝내기 상황 안내: 패널 아래 깜빡이는 LED 띠
function ledNote(str, cy) {
  const m = view.mobile, size = m ? 12 : 14;
  ctx.font = font(size, 800);
  const w = ctx.measureText(str).width + (m ? 34 : 46), h = m ? 24 : 28, blink = 0.7 + 0.3 * Math.sin(performance.now() / 260);
  ctx.save();
  roundRect(view.w / 2 - w / 2, cy - h / 2, w, h, 6); ctx.fillStyle = '#12060a'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,70,60,0.75)'; ctx.lineWidth = 1.5; ctx.stroke();
  for (const e of [-1, 1]) { ctx.fillStyle = `rgba(255,70,60,${blink})`; ctx.beginPath(); ctx.arc(view.w / 2 + e * (w / 2 - 12), cy, 3, 0, Math.PI * 2); ctx.fill(); }
  if (quality.q.glow) { ctx.shadowColor = '#ff5a3c'; ctx.shadowBlur = 8; }
  text(str, view.w / 2, cy + 1, { size, weight: 800, color: `rgba(255,214,120,${0.85 + 0.15 * blink})` });
  ctx.restore();
}

// 타이밍 막대: 가운데 금색이 정타, 초록이 앞으로 가는 타구, 회색이 파울
function drawTimingBar(x, y, w, dt) {
  const toX = (ms) => x + (clamp(ms, -FOUL_MS, FOUL_MS) + FOUL_MS) / (2 * FOUL_MS) * w;
  const seg = (a, b, c) => { ctx.fillStyle = c; ctx.fillRect(toX(a), y - 3, toX(b) - toX(a), 6); };
  seg(-FOUL_MS, -FAIR_MS, 'rgba(255,255,255,0.25)'); seg(-FAIR_MS, FAIR_MS, 'rgba(74,222,128,0.6)');
  seg(-PERFECT_MS, PERFECT_MS, '#f2c94c'); seg(FAIR_MS, FOUL_MS, 'rgba(255,255,255,0.25)');
  const mx = toX(dt);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(mx, y - 4); ctx.lineTo(mx - 6, y - 13); ctx.lineTo(mx + 6, y - 13); ctx.closePath(); ctx.fill();
  text('빠름', x - 8, y + 1, { size: 11, weight: 600, color: 'rgba(255,255,255,0.65)', align: 'right', shadow: true });
  text('늦음', x + w + 8, y + 1, { size: 11, weight: 600, color: 'rgba(255,255,255,0.65)', align: 'left', shadow: true });
}

function pillRow(items, y, size) {
  ctx.font = font(size, 700);
  const widths = items.map(([s]) => ctx.measureText(s).width + 22), gap = 8;
  let x = view.w / 2 - (widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1)) / 2;
  items.forEach(([s, bg, color], i) => { pill(s, x + widths[i] / 2, y, { size, bg, color }); x += widths[i] + gap; });
}

// 결과 제목 한 줄이 서는 자리: 위 점수판 패널 아래와 가운데 전광판 위 끝(타석 시점) 사이 빈자리 가운데. 글자 크기는 빈자리 높이의 0.95배까지
// (한글은 글자 높이가 크기의 0.9배쯤이라 패널·전광판을 가리지 않는다. 처음 0.72배는 아이폰 사파리(390×664, 빈자리 25px)에서 18px로 너무 작았다).
// 빈자리: 폰 390×844 60~141px, 390×664 60~85, 360×640 60~87, PC 1440×900 74~118, 1920×1080 74~142
function resultTitleBox(r = game.outcome) {
  const m = view.mobile, L = boardLayout(), top = L.py + L.ph, z = fenceDist(0) + SCOREBOARD.back;
  const bottom = view.cy - (SCOREBOARD.y1 - CAM_HOME.y) * view.f / (z - CAM_HOME.z);
  const size = Math.max(16, Math.min((m ? 32 : 44) * (r && r.kind === 'hr' ? 1.3 : 1), (bottom - top) * 0.95));
  return { y: Math.max(top + size / 2, (top + bottom) / 2), size, top, bottom };
}
const resultTitle = (r) => (r.kind !== 'hr' ? r.name : r.streak >= 3 ? `${r.streak}연속 홈런!` : r.streak === 2 ? '백투백 홈런!' : '홈런!');
function drawResultCard() {
  const r = game.outcome;
  if (!r || game.resultT < game.revealAt) return;
  // 제목 한 줄(제목과 얻은 점수)은 결과를 알리는 순간(안타·홈런은 전광판이 HIT·HOMERUN을 띄우는 때)에 함성과 함께 튀어나와 그 자리에 그대로 있는다
  // (2026-11-03 유저 피드백 '환호성 → 전광판 HIT → 결과 순서로 하나씩 나와 어색하다', 사용자 결정 '한 박자로 모으기'). 전에는 결과 카드가 전광판 자리를
  // 가려서 HIT·HOMERUN이 끝난 뒤(안타 1.2초·홈런 1.6초 뒤) 제목부터 통째로 나왔다. 홈런·큰 뜬공의 함성은 공이 관중석에 들어가거나 떨어질 때(카메라가 돌아오기 0.35초 앞, 두 박자)
  const bm = boardMoment(), beat = bm ? bm.t0 : game.revealAt;
  if (game.resultT < beat) return;
  const m = view.mobile, cx = view.w / 2, hr = r.kind === 'hr', T = resultTitleBox(r), title = resultTitle(r);
  const pts = game.gained > 0 ? `+${game.gained.toLocaleString()}${game.lastChance ? ' (2배)' : ''}` : '';
  const kt = easeOut((game.resultT - beat) / 0.2), sc = 1 + 0.15 * (1 - kt), small = T.size * 0.62;
  ctx.save(); ctx.globalAlpha = kt; ctx.translate(cx, T.y); ctx.scale(sc, sc);
  ctx.font = font(T.size, 900); const w1 = ctx.measureText(title).width;
  ctx.font = font(small, 900); const gap = pts ? T.size * 0.3 : 0, x0 = -(w1 + gap + (pts ? ctx.measureText(pts).width : 0)) / 2;
  text(title, x0, 0, { size: T.size, weight: 900, color: KIND_COLOR[r.kind], align: 'left', shadow: true });
  if (pts) text(pts, x0 + w1 + gap, 0, { size: small, weight: 900, color: '#f2c94c', align: 'left', shadow: true });
  ctx.restore();
  // 자세한 카드(비거리·칩·타이밍 막대·타구·이유)는 전광판이 HIT·HOMERUN을 다 띄운 뒤에 제목 아래로 나온다(전광판 자리를 가린다). 투수 머리 위까지만 쓴다
  if (!cardDetails()) return;
  const shownAt = bm ? bm.t1 : game.revealAt, k = easeOut((game.resultT - shownAt) / 0.25);
  // 자세한 줄은 [줄 높이, 너비, 그리기(y)]로 모아 너비·높이를 잰 뒤, 그 뒤에 반투명 어두운 판을 깔고 그린다(2026-11-10 패들렛 의견 '정타 게이지랑
  // 메시지가 겹쳐서 식별이 잘 안 돼요'. 카메라가 공을 안 따라간 타구는 이 줄들이 바탕 없이 뒤의 전광판 글자 위에 겹쳤다)
  const rows = [], widthOf = (s, size, weight = 700) => { ctx.font = font(size, weight); return ctx.measureText(s).width; };
  if (hr) { const s = `${r.name} · ${Math.round(carryOf(r))}m`; rows.push([m ? 28 : 30, widthOf(s, m ? 15 : 18), (y) => text(s, cx, y, { size: m ? 15 : 18, shadow: true })]); }
  const chips = [];
  if (!r.took) {
    // 정타가 아닌데 ±15ms 안이면 존 밖 공이다. 그냥 '타이밍 정확'이라 쓰면 정타로 읽혀서, 잡혔을 때 '정타인데 아웃'으로 들렸다
    // 조준 판은 과녁을 벗어나도 정타가 아니다(그때 '존 밖 공'이라 쓰면 틀린 말이다)
    const why = r.aimZone === 'miss' ? '과녁 밖' : r.aimZone === 'edge' ? '과녁 가장자리' : '존 밖 공';
    const label = r.perfect ? '정타!' : Math.abs(r.dt) <= PERFECT_MS ? `타이밍 정확 · ${why}` : `${Math.abs(r.dt)}ms ${r.dt < 0 ? '빠름' : '늦음'}`;
    chips.push(r.perfect ? [label, '#f2c94c', '#1b1405'] : [label, 'rgba(0,0,0,0.5)', '#fff']);
  }
  if (r.streakBonus) chips.push([`연속 홈런 +${r.streakBonus.toLocaleString()}`, 'rgba(255,90,40,0.85)', '#ffffff']);
  if (r.hitBonus) chips.push([`${r.hitStreak}연속 안타 +${r.hitBonus}`, 'rgba(61,220,110,0.85)', '#0b1424']);
  if (r.bonus) chips.push(['기회 +1', 'rgba(61,220,110,0.22)', '#8ef0a8']);   // 얻은 점수는 제목 줄에 있다
  if (game.mode === 'scenario' && game.scnEvent && scnDecided()) {
    const end = game.scn.end;
    chips.push([game.scnEvent, end === 'win' ? '#f2c94c' : 'rgba(0,0,0,0.55)', end === 'win' ? '#1b1405' : end ? '#ff9a9a' : '#ffffff']);
  }
  if (chips.length) { const size = m ? 13 : 14; rows.push([m ? 30 : 32, chips.reduce((a, [s]) => a + widthOf(s, size) + 22, 0) + 8 * (chips.length - 1), (y) => pillRow(chips, y, size)]); }
  if (!r.took) { const bw = m ? 180 : 240; rows.push([m ? 22 : 24, bw + 2 * (8 + widthOf('늦음', 11, 600)), (y) => drawTimingBar(cx - bw / 2, y, bw, r.dt)]); }
  if (r.ev) { const s = `타구 ${r.ev}km/h · 발사각 ${r.la}° · ${Math.round(carryOf(r))}m`; rows.push([m ? 20 : 21, widthOf(s, m ? 12 : 14, 600), (y) => text(s, cx, y, { size: m ? 12 : 14, weight: 600, shadow: true })]); }
  rows.push([m ? 20 : 21, widthOf(r.reason, m ? 12 : 14, 600), (y) => text(r.reason, cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.82)', shadow: true })]);
  let y = T.y + T.size / 2 + (m ? 16 : 20) + (1 - k) * 10;
  const padX = m ? 14 : 18, w = Math.min(view.w - 16, Math.max(...rows.map((row) => row[1])) + padX * 2), top = y - rows[0][0] / 2 - (m ? 4 : 6);
  const h = rows.reduce((a, row) => a + row[0], 0) - rows[rows.length - 1][0] / 2 + rows[0][0] / 2 + (m ? 8 : 12);
  ctx.globalAlpha = k;
  roundRect(cx - w / 2, top, w, h, 12); ctx.fillStyle = 'rgba(6,12,24,0.62)'; ctx.fill();
  for (const [rh, , draw] of rows) { draw(y); y += rh; }
  ctx.globalAlpha = 1;
}

function drawPitchInfo(rect) {
  const p = game.seq[game.i], def = PITCHES[p.type];
  panel(rect);
  const m = view.mobile, pad = 12;
  text(`${p.n}구 · ${PITCH_NAMES[p.type]}`, rect.x + pad, rect.y + 20, { size: m ? 14 : 16, align: 'left', color: PITCH_COLORS[p.type] });
  text(`${p.kmh}km/h`, rect.x + rect.w - pad, rect.y + 20, { size: m ? 13 : 15, align: 'right' });
  // 작은 존: 가로 -0.6~0.6m, 세로 0~1.5m
  const box = { x: rect.x + pad, y: rect.y + 38, w: m ? 64 : 76, h: rect.h - 50 };
  const sx = (x) => box.x + (x + 0.6) / 1.2 * box.w, sy = (y) => box.y + box.h - y / 1.5 * box.h;
  ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.5;
  ctx.strokeRect(sx(ZONE.left), sy(ZONE.top), sx(ZONE.right) - sx(ZONE.left), sy(ZONE.bottom) - sy(ZONE.top));
  ctx.fillStyle = PITCH_COLORS[p.type]; ctx.beginPath(); ctx.arc(sx(clamp(p.tx, -0.58, 0.58)), sy(clamp(p.ty, 0.03, 1.47)), 5, 0, Math.PI * 2); ctx.fill();
  const tx = box.x + box.w + 12, inZone = zoneMiss(p) === 0;
  const off = inZone ? null : zoneOff(p);
  text(inZone ? '스트라이크 존' : `존 밖 · ${off.dir} ${off.cm}cm`, tx, box.y + 10, { size: 13, align: 'left', color: inZone ? '#fff' : '#facc15' });
  const cm = (v) => Math.round(Math.abs(v) * 100);
  const lines = [];
  if (cm(def.brk.x) >= 5) lines.push(`${def.brk.x * (p.lefty ? -1 : 1) > 0 ? '→' : '←'}${cm(def.brk.x)}cm`);
  if (cm(def.brk.y) >= 5) lines.push(`${def.brk.y > 0 ? '↑' : '↓'}${cm(def.brk.y)}cm`);
  text('휜 정도', tx, box.y + 34, { size: 12, weight: 600, align: 'left', color: 'rgba(255,255,255,0.6)' });
  text(lines.join(' ') || '거의 안 휨', tx, box.y + 54, { size: m ? 12 : 13, align: 'left' });
  text(`도착 ${Math.round(p.T * 1000)}ms`, tx, box.y + 76, { size: 12, weight: 600, align: 'left', color: 'rgba(255,255,255,0.6)' });
}

function drawMiniMap(rect) {
  panel(rect);
  const r = game.outcome, ox = rect.x + rect.w / 2, oy = rect.y + rect.h - 12;
  const k = (rect.h - 30) / 125;
  const P = (a, d) => ({ x: ox + d * Math.sin(a * DEG) * k, y: oy - d * Math.cos(a * DEG) * k });
  ctx.beginPath(); ctx.moveTo(ox, oy);
  for (let a = -45; a <= 45; a += 5) { const q = P(a, fenceDist(a)); ctx.lineTo(q.x, q.y); }
  ctx.closePath(); ctx.fillStyle = '#1d6b3a'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(ox, oy);
  for (let a = -45; a <= 45; a += 9) { const q = P(a, 36); ctx.lineTo(q.x, q.y); }
  ctx.closePath(); ctx.fillStyle = '#9a6b45'; ctx.fill();
  const fielders = [...INFIELDERS, ...OUTFIELDERS];
  const fl = r && !r.took ? flightPos(r, game.flightT) : null;
  for (const f of fielders) {
    let q = P(f.a, f.d);
    if (fl && r.fielder === f) { const b = P(r.spray, fl.s); q = { x: lerp(q.x, b.x, fl.tau), y: lerp(q.y, b.y, fl.tau) }; }
    ctx.fillStyle = r && r.fielder === f ? '#ff6b4a' : 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(q.x, q.y, 3, 0, Math.PI * 2); ctx.fill();
  }
  if (fl && r.kind !== 'whiff') {
    const end = P(r.spray, fl.s);
    ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(end.x, end.y); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(end.x, end.y, 4, 0, Math.PI * 2); ctx.fill();
  }
  text('타구 방향', rect.x + 12, rect.y + 16, { size: 12, weight: 600, align: 'left', color: 'rgba(255,255,255,0.6)' });
}

function dim(alpha) { ctx.fillStyle = `rgba(4,9,18,${alpha})`; ctx.fillRect(0, 0, view.w, view.h); }

// ===== 버튼 =====
// 화면을 그리면서 버튼을 모아 두고, 누른 자리에 있는 버튼을 실행한다. 매 프레임 새로 모은다
const ui = { buttons: [] };

function addButton(r, label, style, onTap) {
  if (style === 'chip' || style === 'chipOn') {
    roundRect(r.x, r.y, r.w, r.h, r.h / 2);
    ctx.fillStyle = style === 'chipOn' ? '#ffffff' : 'rgba(255,255,255,0.12)'; ctx.fill();
    ctx.font = font(15);
    const size = Math.min(15, Math.floor(15 * (r.w - 8) / Math.max(1, ctx.measureText(label).width)));   // 좁은 칸(폰 상점 탭 '세리머니')은 칸에 맞게 줄인다
    text(label, r.x + r.w / 2, r.y + r.h / 2 + 1, { size, color: style === 'chipOn' ? '#0b1424' : 'rgba(255,255,255,0.8)' });
  } else if (style === 'link') {
    text(label, r.x + r.w / 2, r.y + r.h / 2, { size: 14, weight: 600, color: 'rgba(255,255,255,0.72)' });
    ctx.font = font(14, 600);
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(r.x + r.w / 2 - tw / 2, r.y + r.h / 2 + 10, tw, 1);
  } else if (style === 'none') {   // 그리지 않고 누르는 자리만(랭킹 줄)
  } else button(r, label, style);
  const b = { r, onTap, label };   // 모은 단추를 돌려준다(공유 단추에 gesture 표시를 달 때)
  ui.buttons.push(b);
  return b;
}

// 가로 totalW를 n칸으로 고르게 나눈 버튼 자리
function rowRects(cx, y, totalW, h, n, gap = 10) {
  const w = (totalW - gap * (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => ({ x: cx - totalW / 2 + i * (w + gap), y, w, h }));
}

// ===== 설정: 좌타/우타 =====
// 이 브라우저에 남긴 설정을 넣는다(객체와 기본값은 game/state.js, 저장소와 랭킹 ID는 infra/store.js)
const defaultNick = () => `타자${Math.floor(1000 + Math.random() * 9000)}`;
Object.assign(settings, {
  bats: store.get('bats', 'R') === 'L' ? 'L' : 'R',
  offset: clamp(Number(store.get('offset', 0)) || 0, -150, 250),   // 타이밍 보정(ms). 판정할 때 이만큼 뺀다
  team: teamById(String(store.get('team', ''))) ? String(store.get('team', '')) : null,   // 처음 시작할 때 고른다
  nick: String(store.get('nick', '')).trim().slice(0, 10),
  playerId: ensurePlayerId(),
  vibrate: store.get('vibrate', true) !== false,   // 진동(안드로이드만). 메뉴에서 끈다
  sound: store.get('sound', true) !== false,   // 소리. 메뉴에서 끈다(2026-11-12)
});
Sound.setOn(settings.sound);
function setBats(b) { settings.bats = b; store.set('bats', b); }
function saveTeamAndNick(team, nick) {
  Object.assign(settings, { team, nick });
  store.set('team', team); store.set('nick', nick);
}
// 닉네임 규칙(core/nick.js, 2026-11-19 공개 화면 지키기). 서버도 같은 규칙으로 거절하고, 어느 낱말에 걸렸는지는 알리지 않는다
const NICK_WHY = { long: '닉네임은 10자까지 써요', chars: '한글·영문·숫자만 쓸 수 있어요', word: '쓸 수 없는 닉네임이에요 · 다른 이름을 써 주세요' };
// 쓸 수 없는 닉네임(규칙이 생기기 전에 정했거나, 서버 목록이 이 게임보다 새것)을 기본 닉네임으로 바꾸고 알린다. 메뉴 '팀·닉네임'에서 다시 고친다
function renameToDefault() {
  const nick = defaultNick();
  settings.nick = nick; store.set('nick', nick);
  toast(`쓸 수 없는 닉네임이라 바꿨어요 · 새 닉네임 ${nick}`);
  return nick;
}
// 서버·도전장에 실을 닉네임. 아직 정하지 않았으면 조용히 기본 닉네임을 정해 두고(보낼 때마다 바뀌지 않게), 규칙에 안 맞으면 바꾸고 알린다
function sendableNick() {
  const nick = cleanNick(settings.nick);
  if (nick) return nick;
  if (settings.nick) return renameToDefault();
  settings.nick = defaultNick(); store.set('nick', settings.nick);
  return settings.nick;
}
const batSide = () => (settings.bats === 'L' ? -1 : 1);

// ===== 진동 =====
// 진동을 내는 일은 infra/vibrate.js(안드로이드만 된다). 메뉴에서 끈 사람은 울리지 않는다
function buzz(pattern) {
  if (settings.vibrate) vibrate(pattern);
}
function toggleVibrate() {
  settings.vibrate = !settings.vibrate;
  store.set('vibrate', settings.vibrate);
  buzz(30);   // 켰으면 한 번 울려서 알려 준다
}   // 좌타는 홈플레이트 오른쪽에 서서 화면 좌우가 뒤집힌다

// ===== 소리 켜기/끄기(2026-11-12 사용자 승인) =====
// 10구 스윙의 96%가 폰이고 일하는 사이·밤에 많이 치는데 소리를 끌 수 없었다. 메뉴 '설정'의 '소리' 줄(walkoff.sound)이고, 소리를 내는 일은 infra/sound.js
function toggleSound() {
  settings.sound = !settings.sound;
  store.set('sound', settings.sound);
  Sound.setOn(settings.sound);
  if (settings.sound) { Sound.init(); Sound.tick(); }   // 켰으면 한 번 울려서 알려 준다(누른 손길 안이라 아직 안 만들었어도 여기서 만든다)
  toast(settings.sound ? '소리 켜짐' : '소리 꺼짐');
}

// ===== 타이밍 보정 =====
// 기기마다 화면과 터치가 늦게 반응하는 정도가 달라서, 공이 링에 닿을 때 8번 눌러 평소 어긋남을 잰다.
// 앞 2번은 손 풀기로 버리고 나머지의 중앙값을 쓴다. 박자 소리는 없다(게임은 눈으로 보고 친다)
const CALIB = { taps: 8, warmup: 2, period: 1.0, approach: 0.7, lead: 1.2 };
const fmtMs = (ms) => `${ms > 0 ? '+' : ''}${Math.round(ms)}ms`;

function startCalib() { Object.assign(game, { state: 'calib', calib: { start: performance.now(), taps: [], result: null } }); }
const calibBeat = (k) => game.calib.start + (CALIB.lead + k * CALIB.period) * 1000;

function calibTap(eventTime) {
  const c = game.calib;
  if (c.result != null) return;
  const k = Math.max(0, Math.round((eventTime - calibBeat(0)) / (CALIB.period * 1000)));
  const off = eventTime - calibBeat(k);
  if (Math.abs(off) > 350) return;   // 박자와 상관없이 누른 것은 버린다
  c.taps.push(off);
  Sound.tick();
  if (c.taps.length < CALIB.taps) return;
  const used = c.taps.slice(CALIB.warmup).sort((a, b) => a - b), mid = used.length / 2;
  c.result = clamp(Math.round(used.length % 2 ? used[Math.floor(mid)] : (used[mid - 1] + used[mid]) / 2), -150, 250);
}

function saveCalib(v) {
  settings.offset = v; store.set('offset', v);
  store.remove('timingLog');   // 끝 화면 타이밍 습관(noteTiming)은 새 보정으로 다시 모은다
  toast(v ? `타이밍 보정 ${fmtMs(v)}을 저장했어요` : '타이밍 보정을 껐어요');
  goTitle();
}

function drawCalib() {
  dim(0.78);
  const m = view.mobile, cx = view.w / 2, c = game.calib, ty = view.h * 0.56, ring = m ? 34 : 40;
  let y = view.h * 0.14;
  text('타이밍 보정', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 34 : 42;
  if (c.result == null) {
    text('공이 링에 닿는 순간 누르세요', cx, y, { size: m ? 14 : 17, weight: 500, color: 'rgba(255,255,255,0.85)' });
    for (let i = 0; i < CALIB.taps; i++) {
      ctx.beginPath(); ctx.arc(cx + (i - (CALIB.taps - 1) / 2) * 22, y + 34, 6, 0, Math.PI * 2);
      ctx.fillStyle = i < c.taps.length ? '#f2c94c' : 'rgba(255,255,255,0.2)'; ctx.fill();
    }
    const now = performance.now(), kNow = Math.floor((now - calibBeat(0)) / (CALIB.period * 1000));
    const lastBeat = calibBeat(Math.max(0, kNow));
    const glow = now >= calibBeat(0) && now - lastBeat < 120;
    ctx.strokeStyle = glow ? '#f2c94c' : 'rgba(255,255,255,0.8)'; ctx.lineWidth = glow ? 5 : 3;
    ctx.beginPath(); ctx.arc(cx, ty, ring, 0, Math.PI * 2); ctx.stroke();
    for (let k = Math.max(0, kNow - 1); k <= kNow + 2; k++) {
      const u = 1 - (calibBeat(k) - now) / (CALIB.approach * 1000);
      if (u < 0 || u > 1.12) continue;
      const v = Math.min(u, 1);
      ctx.globalAlpha = u > 1 ? 1 - (u - 1) / 0.12 : 1;
      ctx.fillStyle = '#fbfaf5';
      ctx.beginPath(); ctx.arc(cx, lerp(view.h * 0.26, ty, v), lerp(3, ring * 0.5, v * v), 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    addButton({ x: cx - 70, y: view.h - (m ? 70 : 80), w: 140, h: 36 }, '그만두기', 'link', goTitle);
  } else {
    const r = c.result;
    text(r === 0 ? '딱 맞춰 눌렀어요' : `평소 ${Math.abs(r)}ms ${r > 0 ? '늦게' : '빠르게'} 눌러요`, cx, y + 40, { size: m ? 24 : 30, weight: 800, color: '#f2c94c' });
    text(r === 0 ? '보정 없이 판정해요' : `판정할 때 ${Math.abs(r)}ms를 ${r > 0 ? '빼고' : '더해'} 계산해요`, cx, y + (m ? 80 : 88), { size: m ? 14 : 17, weight: 500, color: 'rgba(255,255,255,0.85)' });
    const bw = m ? view.w - 48 : 340, [a, b] = rowRects(cx, y + (m ? 120 : 132), bw, 48, 2);
    addButton(a, '이 값으로 저장', 'primary', () => saveCalib(r));
    addButton(b, '다시 재기', 'secondary', startCalib);
    addButton({ x: cx - 90, y: y + (m ? 184 : 200), w: 180, h: 36 }, '보정 끄기 (0ms)', 'link', () => saveCalib(0));
  }
}

// ===== 하루 기록 =====
// 오늘의 10구(날짜마다 같은 공, 하루 첫 판만 기록)는 2026-10-30 사용자 결정으로 없앴다. 사람들은 그냥 마음껏 치고 싶어 했다.
// 서버는 예전 탭에서 오는 오늘의 10구 점수도 그날 공 순서로 검사해 받는다(worker/src/rules.js)
const SHARE_URL = shareSite(location.href);   // 공유 글·도전장·카드에 적는 게임 주소: 지금 열린 주소(옛 주소면 옛 주소, infra/site.js)
const today = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
// 10구 도전을 끝까지 친 날(played.날짜)과 예전 오늘의 10구 기록(daily.날짜). 이 브라우저 기록이라 기기를 바꾸면 처음부터다
const playedDays = () => new Set(['played.', 'daily.'].flatMap((pre) => store.keys(pre).map((k) => k.slice(pre.length))));
// 며칠 이어서 쳤는지(2026-10-29 사용자 결정. 2026-10-30부터는 오늘의 10구 대신 10구 도전을 끝까지 친 날로 센다).
// 오늘 아직 안 쳤으면 어제까지 이어진 날 수(오늘 치면 이어진다)이고, 하루라도 빠지면 끊긴다
function playStreak(day = today()) {
  const played = playedDays();
  let n = 0;
  for (let d = played.has(day) ? day : addDay(day, -1); played.has(d); d = addDay(d, -1)) n++;
  return n;
}

const SHARE_EMOJI = { S: '🟢', D: '🟢', T: '🟢', G: '🟢', H: '⭐', Y: '🟡', R: '🔴' };
const rankOf = (score) => (score >= 4000 ? '끝내기 영웅' : score >= 2500 ? '클러치 히터' : score >= 1200 ? '주전 타자' : '내일 다시 도전');

function gameSummary() {
  const rs = game.results, c = (k) => rs.filter((r) => r.kind === k).length;
  const far = Math.max(0, ...rs.filter((r) => r.hit).map((r) => Math.round(r.dist || 0)));
  return { score: game.score, hr: c('hr'), hits: c('single') + c('double') + c('triple'), balls: c('ball'), far, lights: rs.map(lightCode).join('') };
}

const scenarioEndText = (end) => (end === 'win' ? '끝내기 승리!' : end === 'tie' ? '동점으로 끝' : '아쉬운 패배');
const emojiLine = (codes) => codes.split('').map((c) => SHARE_EMOJI[c]).join('');

// 공유 글. 첫 줄에 모드를 적고, 마지막 줄은 늘 게임 주소다. 10구 끝 화면 공유는 도전장(dare, dareOf)이라 그 공을 칠 수 있는 주소가 마지막 줄이고,
// 도전장 판의 되갚기는 받은 도전장 점수와 견준 줄을 더한다(2026-11-16). 도전장 글에는 공마다 결과(이모지 줄)를 싣지 않는다: 같은 공 40개를 받는 사람이
// 몇 번째 공이 볼이고 몇 번째가 칠 만한지 미리 알게 된다(2026-11-18 사용자). 받은 사람의 게임 안 도전장 줄(drawDuelCard·drawDuelStrip)은 그대로
// url은 도전장이 아닐 때 적는 게임 주소(토스판은 토스 안에서 열리는 링크, shareResult)
function shareText(s, mode = 'challenge', dare = null, url = SHARE_URL) {
  const bats = s.bats === 'L' ? '좌타' : '우타';
  if (mode === 'scenario') {
    return [
      `walkoff 끝내기 상황 (${bats})`,
      `${scenarioEndText(s.end)} 원정 ${s.away} : ${s.home} 홈`,
      emojiLine(s.pa),
      `처음 상황: ${s.label}`,
      url,
    ].filter(Boolean).join('\n');
  }
  const line = `${s.score.toLocaleString()}점${dare?.n >= 2 ? `(${dare.n}번째 도전)` : ''}${s.newBest ? ' · 새 최고 기록' : ''} · 홈런 ${s.hr}${s.far ? ` · 최장 ${s.far}m` : ''}`;
  if (!dare) return [`walkoff 10구 도전 (${bats})`, emojiLine(s.lights), line, url].filter(Boolean).join('\n');
  const vs = dare.vs;
  return [
    `walkoff 10구 도전장${vs ? ' 되갚기' : ''} (${bats})`,
    `${dare.nick}님 ${line}`,
    vs && duelGap(s.score, vs),
    vs ? '같은 공 40개로 다시 넘겨 보세요' : '같은 공 40개로 이 점수를 넘겨 보세요',
    dare.url,
  ].filter(Boolean).join('\n');
}
// 받은 도전장의 보낸 사람. 닉네임이 규칙에 안 맞으면(game/duel.js가 null로 준다: 욕·투명 글자 등) '친구'로 보인다(2026-11-19 공개 화면 지키기).
// 대결 상대(d.rival, 서버가 규칙에 맞는 닉네임만 준다)는 '상대'
const duelName = (d) => d.nick ?? (d.rival ? '상대' : '친구');
const duelWho = (d) => (d.nick ? `${d.nick}님` : duelName(d));
const duelWith = (d) => (d.nick ? `${d.nick}님과` : `${duelName(d)}와`);   // '명은님과'·'친구와'·'상대와'
// 받은 도전장(d) 점수와 견준 한 줄: "명은님 12,300점보다 800점 더 쳤어요"
const duelGap = (score, d) => {
  const diff = score - d.score, at = `${duelWho(d)} ${d.score.toLocaleString()}점`;
  return diff > 0 ? `${at}보다 ${diff.toLocaleString()}점 더 쳤어요` : diff < 0 ? `${at}에 ${(-diff).toLocaleString()}점 모자라요` : `${duelWith(d)} 같은 점수예요`;
};

// ===== 친구 도전장(2026-11-16 사용자 '추천 순서대로') =====
// 10구 끝 화면 '결과 공유하기'가 그 판의 공 순서(시드)·점수·전광판 불·팀·타석·닉네임을 주소 ?vs=에 실어 보낸다(game/duel.js). 받은 사람은 같은 공으로 겨룬다.
// 받은 사람의 첫 판만 승부이고 다시 치면 'N번째 도전'이다(이 브라우저 기록 walkoff.duels). 도전장 판은 랭킹·코인·칭호·연속·최고 기록에 안 들어간다
const DUELS_KEY = 'duels';
const duelLogged = () => store.get(DUELS_KEY, []);
// 공유할 도전장. 보내는 사람의 이 판도 그 공으로 친 판이라 기록에 남긴다(되갚기 주소를 열면 이 점수와 견주고, 다시 치면 2번째 도전이다)
// 대결 판(모르는 상대)은 상대를 공유 글에 싣지 않고 내 점수로 새 도전장을 보낸다(상대 닉네임·점수가 게임 밖으로 나가지 않게)
function dareOf() {
  const s = game.summary, vs = game.duelTry > 0 && !game.duel?.rival ? game.duel : null;
  const nick = sendableNick();   // 닉네임을 정하기 전이면 지금 정해 둔다(보낼 때마다 바뀌지 않게)
  if (!vs && !duelEntry(duelLogged(), game.seed)) store.set(DUELS_KEY, duelLog(duelLogged(), game.seed, { start: true, score: s.score }));
  const n = Math.min(999, vs ? game.duelTry : duelEntry(duelLogged(), game.seed)?.tries ?? 1);
  const code = duelCode({ seed: game.seed, score: s.score, lights: s.lights, team: settings.team, bats: s.bats, n, nick, style: game.style });
  return { url: `${SHARE_URL}?vs=${code}`, code, nick, n, vs };
}
// 주소의 도전장을 연다(열 때 한 번). 잘못된 주소면 도전장 없이 시작 화면을 열고 알린다
function openDuelLink() {
  const code = new URLSearchParams(location.search).get('vs');
  if (code == null) return;
  const d = parseDuel(code);
  if (!d) { toast('도전장 주소가 잘못됐어요'); return; }
  game.duel = d;
  settings.bats = d.bats;   // 보낸 사람 타석을 기본으로 고른다(바꾸면 그때 저장한다). 도전장을 나가면 저장한 타석으로 돌린다
}
// 도전장을 나간다. 주소의 ?vs=도 지워서 새로고침해도 다시 열리지 않는다
function leaveDuel() {
  Object.assign(game, { duel: null, duelTry: 0 });
  settings.bats = store.get('bats', 'R') === 'L' ? 'L' : 'R';
  try { const u = new URL(location.href); u.searchParams.delete('vs'); history.replaceState(null, '', u); } catch { /* 주소를 못 바꿔도 이번 판은 된다 */ }
}
// 도전장 판을 시작한다: 그 공으로 몇 번째 친 판인지 하나 올려 돌려준다
function startDuelTry(seed) {
  const log = duelLog(duelLogged(), seed, { start: true });
  store.set(DUELS_KEY, log);
  return log[0].tries;
}

// ===== 모르는 사람과 대결(2026-11-23 사용자 '모르는 사람과 대결') =====
// 메뉴 '놀기' 맨 위 '대결'·10구 끝 화면 '비슷한 사람과 대결 ›'·대결 끝 화면 '다른 상대'(스페이스바)가 연다. 서버(worker/src/rival.js)가 다른 사람이 최근 7일 동안 친
// 하루 최고 판 가운데 내 최근 최고 점수(이번 주, 없으면 역대. 로그인했으면 계정 기록)와 가까운 판을 하나 골라 주고, 그 공·그 타석으로 도전장 판처럼 친다
// (game.duel에 rival 표시). 이 기기가 이미 친 공(walkoff.duels의 시드)은 빼고 받는다. 상대와 처음 친 판만 전적(walkoff.rivals { w, l, d })에 세고,
// 랭킹·코인·칭호·연속·최고 기록에는 안 들어간다. 로그인 없이 한다(사용자 '로그인 없이도'). RIVAL_FROM(처리방침에 알린 날 + 7일) 전에는 여는 날만 알린다
const RIVALS_KEY = 'rivals';
const rivalTarget = () => weekBest() ?? (allTimeBest() || null);
const rivalDay = () => `${Number(RIVAL_FROM.slice(5, 7))}/${Number(RIVAL_FROM.slice(8))}`;   // '12/1'
const rivalAsk = { busy: false };
async function openRival() {
  if (!rivalOpen(today())) { toast(`대결은 ${rivalDay()}부터 열려요`); return; }
  if (rivalAsk.busy) return;
  rivalAsk.busy = true;
  const from = game.state, slow = setTimeout(() => toast('상대를 찾는 중…'), 400);
  let found = null, why = '지금은 새 상대가 없어요';
  try {
    const log = duelLogged(), seen = (Array.isArray(log) ? log : []).map((r) => r?.seed).filter(Number.isInteger);   // 망가진 기록은 건너뛴다
    const { status, data } = await fetchRival({ score: rivalTarget(), seen, playerId: settings.playerId });
    if (status === 429) why = '잠시 뒤 다시 눌러 주세요';
    else if (status === 403 && data?.error === 'not_yet') why = `대결은 ${rivalDay()}부터 열려요`;   // 기기 시계가 서버보다 빠를 때
    else if (status !== 200) why = '상대를 불러오지 못했어요';
    else found = parseRival(data?.rival);   // 상대가 없거나(null) 검사에 걸리면 없는 것으로
  } catch { why = '상대를 불러오지 못했어요'; }
  clearTimeout(slow);
  rivalAsk.busy = false;
  if (game.toast?.text === '상대를 찾는 중…') game.toast = null;
  if (game.state !== from) return;   // 기다리는 동안 다른 화면으로 갔으면 그대로 둔다
  if (!found) { toast(why); return; }
  leaveDuel();
  game.duel = found;
  settings.bats = found.bats;   // 상대 타석을 기본으로 고른다(도전장과 같다). 나가면 저장한 타석으로 돌린다
  goTitle();
}
// 메뉴 '대결' 줄 오른쪽 값: 열기 전에는 여는 날, 친 판이 있으면 전적, 없으면 한 줄 설명
const rivalMenuValue = () => (!rivalOpen(today()) ? `${rivalDay()}부터 열려요` : rivalText(store.get(RIVALS_KEY, null)) || '비슷한 점수와 같은 공');

// 결과 그림 카드(1080x1080). 끝 화면의 큰 줄을 옮겨 그리고 맨 아래에 주소를 새긴다.
// 2026-10-29 카톡 시험(share-test.html)에서 그림과 공유 글을 함께 보내면 둘 다 갔다(사용자 확인)
function drawShareCard(s, mode) {
  const c = document.createElement('canvas');
  c.width = c.height = 1080;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 1080);
  sky.addColorStop(0, '#07111f'); sky.addColorStop(1, '#16304f');
  g.fillStyle = sky; g.fillRect(0, 0, 1080, 1080);
  const t = (str, y, size, weight, color) => {
    g.font = font(size, weight); g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(str, 540, y, 1000);   // 너무 길면 가로로 줄여 카드 안에 넣는다
  };
  const scn = mode === 'scenario', bats = s.bats === 'L' ? '좌타' : '우타';
  t('끝내기', 110, 40, 700, '#f2c94c');
  t('walkoff', 195, 112, 900, '#fff');
  t(`${scn ? '끝내기 상황' : '10구 도전'} · ${bats}`, 320, 44, 600, 'rgba(255,255,255,0.75)');
  if (scn) {
    const [away, home] = sideNames();
    t(scenarioEndText(s.end), 455, 150, 900, s.end === 'win' ? '#f2c94c' : '#fff');
    t(`${away} ${s.away} : ${s.home} ${home} · 9회말`, 605, 52, 700, '#fff');
  } else {
    const streak = playStreak();   // 며칠 이어서 쳤는지(2일부터)
    t(s.score.toLocaleString(), 465, 200, 900, '#f2c94c');
    t(`${s.newBest ? '새 최고 기록!' : rankOf(s.score)}${streak >= 2 ? ` · ${streak}일 연속` : ''}`, 605, 52, 700, '#fff');
  }
  // 10구 카드는 도전장 글과 같이 가서 공마다 불을 그리지 않는다(shareText와 같은 까닭, 2026-11-18 사용자). 아래 셈 줄을 그 자리로 올린다
  const codes = (scn ? s.pa : s.lights).split(''), gap = Math.min(72, 900 / Math.max(1, codes.length - 1));
  if (scn) codes.forEach((ch, i) => {
    const x = 540 + (i - (codes.length - 1) / 2) * gap, r = Math.min(24, gap * 0.36);
    if (ch === 'H') {   // 홈런은 초록 별(끝 화면과 같은 모양)
      starPath(g, x, 715, r * STAR_K);
      g.fillStyle = LIGHT.hit; g.fill(); g.lineJoin = 'round'; g.lineWidth = r * STAR_K * 0.16; g.strokeStyle = LIGHT.hit; g.stroke();
      return;
    }
    g.beginPath(); g.arc(x, 715, r, 0, Math.PI * 2);
    g.fillStyle = LIGHT_BY_CODE[ch]; g.fill();
  });
  const cnt = (ch) => codes.filter((x) => x === ch).length;
  t(scn ? `타석 ${codes.length} · 안타 ${cnt('G')} · 볼넷 ${cnt('Y')} · 투구 ${s.pitches}개` : `홈런 ${s.hr} · 안타 ${s.hits} · 볼 ${s.balls}${s.far ? ` · 가장 멀리 ${s.far}m` : ''}`,
    scn ? 810 : 740, 40, 600, 'rgba(255,255,255,0.88)');
  t(SITE_LABEL, 980, 36, 600, 'rgba(255,255,255,0.6)');
  return c;
}

// 끝 화면이 뜰 때 카드 그림을 미리 만들어 둔다. 아이폰은 누른 그 순간에 공유를 불러야 해서 누른 뒤에 만들면 늦다.
// 그림 공유를 쓰는 곳(폰·태블릿의 공유 창, touchFirst)에서만 만든다
// 서버 답으로 '새 최고 기록'이 바뀌어 다시 그릴 때(settleBest)는 새 그림이 다 될 때까지 같은 판의 앞 그림을 쓴다
function prepareShareCard() {
  const old = game.shareCard?.summary === game.summary ? game.shareCard.file : null;
  game.shareCard = null;
  if (!touchFirst() || !canShareFiles() || !game.summary || !['challenge', 'scenario'].includes(game.mode)) return;
  const card = { file: old, summary: game.summary };
  game.shareCard = card;
  try {
    pngFile(drawShareCard(game.summary, game.mode), 'walkoff.png', (file) => { card.file = file; });
  } catch { /* 그림을 못 만들면 글만 보낸다 */ }
}

// 폰·태블릿은 공유 창을 띄우고(그림 공유가 되면 카드 그림과 글을 함께), 안 되면 클립보드에 복사한다. 아이패드는 폭이 넓어 PC 배치지만 공유 창을 쓴다
// (2026-11-18 여러 기기 점검). 터치로 누르면 뗄 때 불린다(drawRetryShareButtons의 gesture, linkAt): 공유 창은 브라우저가 '사람이 누름'으로 친 때만 뜬다
async function shareResult() {
  if (game.sharing) return;   // 공유 창이 떠 있는 동안 또 누르면 무시한다(안드로이드 크롬은 InvalidStateError를 낸다)
  const dare = game.mode === 'challenge' && !game.aim ? dareOf() : null;   // 10구는 도전장으로 보낸다
  if (dare) track('start', 'invite');   // 도전장을 보낸 수(통계, 판 수에는 안 든다)
  if (TOSS) {   // 토스판(2026-12-07): 주소는 토스 안에서 열리는 링크(도전장은 ?vs=)로 바꿔 토스 공유 창으로 보낸다. 웹 주소는 싣지 않는다(체크리스트 12·21)
    game.sharing = true;
    try {
      const link = (await shareLink(`intoss://walkoff${dare ? `?vs=${dare.code}` : ''}`)) ?? '';
      if (dare) dare.url = link;
      if (await shareMessage(shareText(game.summary, game.mode, dare, link))) return;
    } finally { game.sharing = false; }
    toast('공유하지 못했어요');
    return;
  }
  const text = shareText(game.summary, game.mode, dare);
  if (canShareSheet() && touchFirst()) {   // 공유 창을 보냈거나 닫았으면 끝, 공유 창이 안 되면 복사한다
    game.sharing = true;
    try { if (await shareSheet(text, game.shareCard?.file)) return; } finally { game.sharing = false; }
  }
  toast(await copyText(text) ? '복사했어요. 단톡방에 붙여 넣으세요' : '복사하지 못했어요');
}

function toast(msg) { game.toast = { text: msg, until: performance.now() + 2200 }; }
function drawToast() {
  if (game.toast && performance.now() < game.toast.until) pill(game.toast.text, view.w / 2, view.h - (view.mobile ? 36 : 44), { size: 15, bg: 'rgba(0,0,0,0.8)' });
}

// ===== 끝내기 상황 =====
// 규칙(상황 목록, 볼카운트·진루·득점·끝)은 core/scenario.js, 화면 글은 view/text.js
function makeScenario(rnd) {
  const scn = makeScenarioIn(rnd);
  scn.label = scenarioLabel(scn);
  return scn;
}
// 시험·영상용: 지금 판의 상황을 SCENARIOS[k]로 바꾼다(공을 던지기 전에)
function useScenario(k) {
  const base = SCENARIOS[k];
  game.scn = { ...base, bases: [...base.bases], count: { b: 0, s: 0 }, pa: [], end: null };
  game.scn.label = scenarioLabel(game.scn);
}

// 다음 공(core scenarioPitch: 3볼이면 존 안에, 2스트라이크면 유인구를 더). 서버도 같은 시드로 같은 공을 다시 만든다
const nextScenarioPitch = () => scenarioPitch(game.rnd, game.scn.count, game.seq.length + 1, game.throws === 'L');

// 공 하나의 결과를 상황에 반영하고 화면에 띄울 한 줄을 돌려준다. 볼·스트라이크만 늘면 빈 줄이다
function applyScenario(s, r) { return scenarioMessage(s, applyScenarioIn(s, r)); }

function finishScenario() {
  const s = game.scn;
  Object.assign(game, { state: 'over', t: 0, resultT: 0, outcome: null, swingAt: null, replay: null });
  game.summary = { end: s.end, away: s.away, home: s.home, pa: s.pa.join(''), pitches: game.seq.length, label: s.label, bats: settings.bats, score: game.score };
  submitScenario();
  const ss = store.get('scnStats', { plays: 0, wins: 0 });
  store.set('scnStats', { plays: ss.plays + 1, wins: ss.wins + (s.end === 'win' ? 1 : 0) });
  prepareShareCard();
  track('end', game.mode);
}

// 상단: 점수, 볼·스트라이크·아웃 불(실제 전광판처럼 초록·노랑·빨강), 주자 마름모
function drawScenarioOver() {
  const m = view.mobile, cx = view.w / 2, s = game.summary;
  let y = view.h * 0.19;
  text('끝내기 상황', cx, y, { size: m ? 17 : 21, color: 'rgba(255,255,255,0.75)' });
  y += m ? 54 : 68;
  text(scenarioEndText(s.end), cx, y,
    { size: m ? 44 : 64, weight: 900, color: s.end === 'win' ? '#f2c94c' : '#fff', shadow: true });
  y += m ? 48 : 60;
  const [away, home] = sideNames();
  text(`${away} ${s.away} : ${s.home} ${home} · 9회말`, cx, y, { size: m ? 18 : 22 });
  y += m ? 38 : 48;
  const pa = s.pa.split('');
  pa.forEach((c, i) => drawLight(cx + (i - (pa.length - 1) / 2) * (m ? 30 : 36), y, m ? 10 : 12, LIGHT_BY_CODE[c]));
  y += m ? 34 : 42;
  const cnt = (c) => pa.filter((x) => x === c).length;
  text(`타석 ${pa.length} · 안타 ${cnt('G')} · 볼넷 ${cnt('Y')} · 투구 ${s.pitches}개`, cx, y, { size: m ? 14 : 17, weight: 600, color: 'rgba(255,255,255,0.85)' });
  y += m ? 24 : 28;
  text(`처음 상황: ${s.label}`, cx, y, { size: m ? 12 : 14, weight: 500, color: 'rgba(255,255,255,0.6)' });
  y += m ? 26 : 30;
  // 점수와 받은 코인. 로그인 안 했으면 로그인하라는 줄(누르면 카카오 로그인)
  const c = game.scnCoin, coin = !loggedIn() ? `${LOGIN.cta} 코인을 받아요 ›` : c?.status === 'ok' ? `+${c.earned.toLocaleString()}코인${c.bonus > 0 ? ` (승리 보너스 ${c.bonus})` : ''}` : c?.status === 'sending' ? '코인 받는 중…' : c?.status === 'error' ? '연결하지 못해 다음에 열 때 보낼게요' : c ? '이 판은 코인을 받지 못했어요' : '';
  const line = `점수 ${(s.score ?? 0).toLocaleString()}${coin ? ` · ${coin}` : ''}`;
  text(line, cx, y, { size: m ? 14 : 16, weight: 700, color: c?.status === 'ok' ? '#f2c94c' : 'rgba(255,255,255,0.85)' });
  if (!loggedIn()) addButton({ x: cx - 160, y: y - 16, w: 320, h: 32 }, '끝내기 로그인 줄', 'none', startKakaoLogin);
  y += m ? 30 : 36;
  drawBatsToggle(y + 19);
  y += 38 + 18;
  drawRetryShareButtons(y, m ? view.w - 48 : 340, () => startGame('scenario'));
}

// 10구 도전·끝내기 상황 끝 화면: [결과 공유하기 | 다시 하기] 아래에 처음으로(10구는 대결이 열렸으면 그 옆에 '비슷한 사람과 대결 ›'). 스페이스바가 다시 하기라서
// 그쪽을 강조한다. 도전장 판은 [되갚기(같은 공, 내 점수로 보내기) | 다시 하기] 아래에 도전장을 나가 랭킹 판을 치는 '10구 도전 하기'.
// 대결 판(2026-11-23 사용자)은 [결과 공유하기(내 점수로 새 도전장) | 다른 상대] 아래에 '같은 상대 다시 · 10구 도전 하기'이고 스페이스바는 다른 상대다.
// 공유 단추는 터치·펜이면 뗄 때 누른다(gesture, linkAt). k: 낮은 화면에서 줄인 줄 간격 배율(drawGameOver)
function drawRetryShareButtons(y, bw, retry, duel = false, k = 1) {
  const cx = view.w / 2, [a, b] = rowRects(cx, y, bw, 48, 2), rival = duel && !!game.duel?.rival, ly = y + 48 + 10 * k;
  const leave = () => { leaveDuel(); startDefault(); };
  addButton(a, duel && !rival ? '되갚기' : '결과 공유하기', 'secondary', shareResult).gesture = true;
  addButton(b, rival ? '다른 상대' : '다시 하기', 'primary', rival ? openRival : retry);
  if (rival) linkRow(ly, [['같은 상대 다시', retry], ['10구 도전 하기', leave]]);
  else if (duel) addButton({ x: cx - 80, y: ly, w: 160, h: 36 }, '10구 도전 하기', 'link', leave);
  else if (game.mode === 'challenge' && rivalOpen(today())) linkRow(ly, [['처음으로', goTitle], ['비슷한 사람과 대결 ›', openRival]]);
  else addButton({ x: cx - 70, y: ly, w: 140, h: 36 }, '처음으로', 'link', goTitle);
}
// 링크 단추 여럿을 한 줄 가운데에 '·'로 잇는다(누르는 자리는 글자 폭 + 양쪽 12px)
function linkRow(y, links) {
  ctx.font = font(14, 600);
  const ws = links.map(([label]) => ctx.measureText(label).width + 24), dot = 12;
  let x = view.w / 2 - (ws.reduce((s, w) => s + w, 0) + dot * (links.length - 1)) / 2;
  links.forEach(([label, onTap], i) => {
    if (i) { text('·', x + dot / 2, y + 18, { size: 14, weight: 600, color: 'rgba(255,255,255,0.45)' }); x += dot; }
    addButton({ x, y, w: ws[i], h: 36 }, label, 'link', onTap);
    x += ws[i];
  });
}

// 끝 화면을 캡처해서 보내도 주소가 함께 가도록 아래쪽에 새긴다
const SITE_LABEL = `walkoff · ${SHARE_URL.replace(/^https:\/\//, '').replace(/\/$/, '')}`;
function drawSiteMark() {
  text(SITE_LABEL, view.w / 2, view.h - (view.mobile ? 40 : 34), { size: view.mobile ? 12 : 13, weight: 600, color: 'rgba(255,255,255,0.5)' });
}

// ===== 연습 =====
// 구종과 빠르기를 골라 끝없이 친다. 점수와 기록은 남기지 않는다
const PRACTICE_TYPES = ['fastball', 'slider', 'curve', 'change', 'fork', 'mix'];
const typeName = (t) => (t === 'mix' ? '섞어서' : PITCH_NAMES[t]);

function nextPracticePitch() {
  const pr = game.practice, rnd = game.rnd;
  const p = makePitch(rnd, pr.type === 'mix' ? pickWeighted(rnd, PITCH_MIX) : pr.type, 0.75, { n: game.seq.length + 1, lefty: pr.throws === 'L' });
  if (pr.slow) p.T *= 1.35;   // 느리게: 같은 공이 35% 늦게 들어온다
  return p;
}

function setPractice(patch) {
  Object.assign(game.practice, patch);
  game.throws = game.practice.throws;   // 다음 공부터 바뀐 손으로 던진다
  store.set('practice', { type: game.practice.type, slow: game.practice.slow, throws: game.practice.throws });
}

// 공과 공 사이에만 보인다. 공이 날아올 때 누르면 스윙이라서
function drawPracticeControls(L) {
  const m = view.mobile, pr = game.practice;
  const [a, b, c, d] = rowRects(view.w / 2, L.replay.y - 50, m ? view.w - 24 : 520, 38, 4, 8);
  addButton(a, `${typeName(pr.type)} ▸`, 'chipOn', () => setPractice({ type: PRACTICE_TYPES[(PRACTICE_TYPES.indexOf(pr.type) + 1) % PRACTICE_TYPES.length] }));
  addButton(b, pr.slow ? '느리게 켬' : '느리게 끔', pr.slow ? 'chipOn' : 'chip', () => setPractice({ slow: !pr.slow }));
  addButton(c, pr.throws === 'L' ? '좌완 ▸' : '우완 ▸', 'chip', () => setPractice({ throws: pr.throws === 'L' ? 'R' : 'L' }));
  addButton(d, '연습 끝', 'chip', goTitle);
  if (!m) text('1~6: 구종 · S: 느리게 · L: 좌완/우완', view.w / 2, L.replay.y - 64, { size: 12, weight: 500, color: 'rgba(255,255,255,0.55)' });
}

// ===== 기록 =====
// 연습을 뺀 모든 판에서 구종별로 쌓는다
function recordPitch(p, r) {
  const st = store.get('stats', {});
  const s = st[p.type] || (st[p.type] = { seen: 0, swings: 0, hits: 0, perfect: 0, sumAbs: 0 });
  s.seen++;
  if (!r.took) {
    s.swings++; s.sumAbs += Math.min(Math.abs(r.dt), 300);
    if (r.hit) s.hits++;
    if (r.perfect) s.perfect++;
  }
  store.set('stats', st);
}

function drawRecords() {
  dim(0.84);
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 40 : 480, x0 = cx - w / 2;
  let y = view.h * 0.11;
  text('기록', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 44 : 54;
  const ss = store.get('scnStats', { plays: 0, wins: 0 });
  const rows = [
    ['10구 도전 최고', allTimeBest() ? `${allTimeBest().toLocaleString()}점` : '아직 없음'],   // 로그인했으면 계정 역대 최고
    ['끝내기 상황', ss.plays ? `${ss.wins}승 / ${ss.plays}판` : '아직 없음'],
  ];
  for (const [k, v] of rows) {
    text(k, x0, y, { size: m ? 14 : 16, weight: 600, color: 'rgba(255,255,255,0.7)', align: 'left' });
    text(v, x0 + w, y, { size: m ? 14 : 16, weight: 700, align: 'right' });
    y += m ? 30 : 34;
  }
  y += m ? 18 : 22;
  text('구종별 (연습 제외)', x0, y, { size: m ? 13 : 14, weight: 600, color: 'rgba(255,255,255,0.6)', align: 'left' });
  y += m ? 28 : 32;
  const colX = [0, 0.4, 0.55, 0.7, 0.85, 1].map((f) => x0 + w * f);
  const row = (cells, color) => cells.forEach((c, i) => text(c, colX[i], y, { size: m ? 13 : 15, weight: i ? 700 : 600, color, align: i ? 'right' : 'left' }));
  row(['구종', '본 공', '스윙', '안타', '정타', '평균 오차'], 'rgba(255,255,255,0.55)');
  const st = store.get('stats', {});
  for (const t of Object.keys(PITCHES)) {
    y += m ? 28 : 32;
    const s = st[t];
    row([PITCH_NAMES[t], ...(s ? [s.seen, s.swings, s.hits, s.perfect, s.swings ? `${Math.round(s.sumAbs / s.swings)}ms` : '-'] : ['-', '-', '-', '-', '-']).map(String)], '#fff');
  }
  y += m ? 48 : 56;
  addButton({ x: cx - 90, y, w: 180, h: 48 }, '처음으로', 'primary', goTitle);
}

// ===== 칭호·업적(2026-11-05 유저 피드백, 규칙은 core/titles.js) =====
// 10구 도전(조준 판 빼고)을 끝내면 그 판으로 칭호 수를 쌓고(2026-11-06부터 쌓아서 받는다) 정한 수에 닿으면 칭호를 준다. 로그인했으면 서버(/scores)가 쌓아
// 계정에 남기고, 답의 newTitles(이 판으로 처음 받은 것)·titles(받은 것 모두)·counts(쌓은 수)를 쓴다(게임이 '받았다'고 알리는 방식은 꾸미기 쉬워서).
// 로그인 안 했으면 이 기기에서 쌓아 이 브라우저에 남기고(walkoff.titleCounts·titles) 칭호 화면에만 보인다. 랭킹에는 계정 칭호만 나온다(메뉴 '역대'와 같은 계정 기준).
// 계정 칭호와 쌓은 수는 /me와 /scores 답으로 남겨 둔다(walkoff.accountTitles·accountCounts)
const myTitles = () => (loggedIn() ? store.get('accountTitles', []) : store.get('titles', []));
// 대표 칭호(2026-11-10 패들렛 의견 '받은 칭호를 골라서 낄 수 있으면'): 로그인했으면 칭호 화면에서 고른 것(서버 /title, /me의 title을 walkoff.accountTitle에 둔다),
// 안 골랐거나 이 기기면 받은 칭호 가운데 가장 높은 것. 메뉴 카드·랭킹 내 줄 배지가 같은 칭호를 쓴다(남의 줄은 서버가 같은 규칙으로 정해 준다)
const pickedTitle = () => { const id = loggedIn() ? store.get('accountTitle', null) : null; return myTitles().includes(id) ? id : null; };
const myTitle = () => pickedTitle() ?? topTitle(myTitles());
const myCounts = () => cleanCounts(loggedIn() ? store.get('accountCounts', {}) : store.get('titleCounts', {}));
const titleNames = (ids) => ids.map((id) => titleById(id)?.name).filter(Boolean);
// 쌓아서 받는 칭호로 바꾸며(2026-11-06 사용자 결정) 이 기기에서 한 판으로 받은 칭호를 지운다. 규칙이 그대로인 첫 홈런만 남긴다(서버는 worker/migrations/0009)
if (Number(store.get('titleRules', 0)) < 2) {
  const old = store.get('titles', []);
  store.set('titles', Array.isArray(old) && old.includes('firsthr') ? ['firsthr'] : []);
  store.remove('accountTitles');   // 계정 칭호는 /me로 다시 받는다
  store.set('titleRules', 2);
}
function startTitles() {   // recordGame. 로그인했으면 서버 답(settleTitles)을 기다린다
  game.newTitles = [];
  if (loggedIn()) return;
  const s = game.summary, counts = addCounts(store.get('titleCounts', {}), countsOf(s.lights, game.seq, game.throws === 'L', s.score));
  store.set('titleCounts', counts);
  const have = store.get('titles', []), got = titlesFor(counts).filter((id) => !have.includes(id));
  if (!got.length) return;
  store.set('titles', TITLES.map((t) => t.id).filter((id) => have.includes(id) || got.includes(id)));
  game.newTitles = got;
}
// 칭호 등급 색(2026-11-06 사용자 '야구의신만 칭호색을 다르게, 어려운 것들은 칭호색을 다르게'): 보통 은색·희귀 파랑·전설 금색·웃음 연두이고,
// ⭐야구의신⭐만 무지개가 천천히 흐른다. 랭킹 줄·메뉴 카드 배지, 칭호 화면, 끝 화면 '새 칭호' 띠가 같은 색을 쓴다
const TIER_COLOR = { legend: '#f2c94c', rare: '#5ab0ff', normal: '#d9dde3', fun: '#8bd450' };
function titleInk(t, x = 0, w = 100) {   // 칭호 t의 색. 야구의신은 x에서 폭 w에 걸친 무지개
  if (t?.id !== 'god') return TIER_COLOR[t?.tier] ?? TIER_COLOR.legend;
  const g = ctx.createLinearGradient(x, 0, x + w, 0), shift = (performance.now() / 2400) % 1;
  for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${Math.round(((i / 6 + shift) % 1) * 360)}, 95%, 68%)`);
  return g;
}
const tintOf = (t, a) => (t?.id === 'god' ? `rgba(255,255,255,${a})` : hexAlpha(titleInk(t), a));   // 등급 색 바탕(야구의신은 흰빛)
// 칭호 배지: 등급 색 테두리 알약(왼쪽 끝 x, 가운데 높이 y, t는 TITLES 한 줄). 메뉴 카드의 닉네임 옆·랭킹 줄에 쓴다. 폭을 돌려준다
function titleBadge(x, y, t, size) {
  ctx.font = font(size, 800);
  const w = ctx.measureText(t.short).width + 14, h = size + 8, ink = titleInk(t, x, w), god = t.id === 'god';
  roundRect(x, y - h / 2, w, h, h / 2); ctx.fillStyle = tintOf(t, god ? 0.12 : 0.16); ctx.fill();
  ctx.strokeStyle = god ? ink : tintOf(t, 0.8); ctx.lineWidth = god ? 1.5 : 1; ctx.stroke();
  text(t.short, x + w / 2, y + 0.5, { size, weight: 800, color: ink });
  return w;
}
const titleBadgeW = (label, size) => { ctx.font = font(size, 800); return ctx.measureText(label).width + 14; };
// 칭호 화면에서 받은 칭호를 누르면 대표로 단다(서버 /title). 이미 단 칭호를 다시 누르면 자동(가장 높은 것)으로 돌린다
let titleBusy = false;
async function pickTitle(t) {
  if (titleBusy) return;
  const next = pickedTitle() === t.id ? null : t.id;
  titleBusy = true;
  try {
    const res = await api('/title', { method: 'POST', body: { title: next } }), data = await res.json().catch(() => null);
    if (res.status === 401) { logout('expired'); return; }
    if (!res.ok || !data?.ok) { toast('대표 칭호를 바꾸지 못했어요. 잠시 뒤 다시 해 주세요'); return; }
    store.set('accountTitle', data.title ?? null);
    toast(next ? `대표 칭호 · ${t.name}` : `대표 칭호를 자동으로 돌렸어요 · ${titleById(myTitle())?.name ?? ''}`);
  } catch { toast('대표 칭호를 바꾸지 못했어요. 잠시 뒤 다시 해 주세요'); } finally { titleBusy = false; }
}
function settleTitles(s, data) {   // /scores·/me 답(옛 서버는 칭호가 없어 그대로)
  if (Array.isArray(data?.titles)) store.set('accountTitles', data.titles.filter((id) => titleById(id)));
  if (data && 'title' in data) store.set('accountTitle', titleById(data.title) ? data.title : null);   // /me만 준다(고른 대표 칭호, 없으면 자동)
  if (data?.counts && typeof data.counts === 'object') store.set('accountCounts', cleanCounts(data.counts));
  if (s && game.summary === s && Array.isArray(data?.newTitles)) game.newTitles = data.newTitles.filter((id) => titleById(id));
}

// ===== 오늘의 미션(2026-11-23 사용자 '오늘의 미션', 작업 글 ~/.claude/plans/walkoff-missions.md, 규칙은 core/missions.js) =====
// 한국 시간 날마다 모두 같은 세 개(쉬움·보통·어려움). 로그인했으면 서버(/scores)가 다시 돌린 판으로 세어 코인을 주고, 그 답과 /me의 그날 진행을
// walkoff.accountMissions에 남긴다. 로그인 안 했으면 이 기기에서 같은 함수로 세어 walkoff.missions에 남기고 보이기만 한다(보상 없음. 로그인하면 서버의
// 그날 진행으로 바뀐다). 10구 랭킹 판(조준·도전장·연습·끝내기 상황·?seed= 판 빼고)만 센다
const missionState = (day = today()) => cleanMissionState(store.get(loggedIn() ? 'accountMissions' : 'missions', null), day);
function startMissions() {   // recordGame. 로그인했으면 이 판으로 오른 수만 적어 두고 서버 답(settleMissions)을 기다린다
  game.missionNote = null; game.missionGain = null;
  if (game.fixedSeed) return;
  const day = today(), list = missionsOn(day), gain = missionGain(list, gameFacts(game.results, game.seq, game.score));
  if (loggedIn()) { game.missionGain = { day, gain }; return; }
  const r = advanceMissions(store.get('missions', null), day, gain);
  store.set('missions', r.state);
  game.missionNote = { list, state: r.state, gain, done: r.done, earned: r.coins, bonus: r.bonus };
}
function settleMissions(s, data) {   // /scores·/me 답. 옛 서버는 missions가 없어 그대로
  const m = data?.missions;
  if (!m || typeof m !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(String(m.day))) return;
  const state = cleanMissionState(m, m.day), list = missionsOn(state.day), int = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
  store.set('accountMissions', state);
  if (!s || game.summary !== s) return;
  const gain = game.missionGain?.day === state.day ? game.missionGain.gain : list.map(() => 0);
  game.missionNote = { list, state, gain, done: Array.isArray(m.done) ? m.done.filter((i) => Number.isInteger(i) && i >= 0 && i < list.length) : [], earned: int(m.earned), bonus: int(m.bonus) };
}
// 자리(2026-11-23 사용자가 시안 C를 고르고, 폰 메뉴에 카드가 안 들어가 '메뉴는 한 줄 띠, 누르면 카드 화면'으로 바꿈): 시작 화면 한 줄과
// 메뉴 맨 위 띠(missionSummary)를 누르면 오늘의 미션 화면(drawMissions)에 카드가 뜬다
const MISSION_TIER = ['쉬움', '보통', '어려움'], MISSION_MAX = TIER_COINS.reduce((s, x) => s + x, 0) + ALL_BONUS;
const missionCardH = () => (view.mobile ? 20 + 24 + 3 * 24 : 24 + 28 + 3 * 28);
const missionCard = { r: null };   // 마지막으로 그린 카드 자리(테스트·비교 그림이 본다)
// 오늘의 미션 카드: 머리(오늘의 미션 · 받은 코인 또는 로그인 안내)와 미션 세 줄(칸, 이름, 진행 n/목표나 완료, 칸 코인). 높이를 돌려준다
function drawMissionCard(x, y, w) {
  const m = view.mobile, day = today(), list = missionsOn(day), st = missionState(day), gold = '#f2c94c', pad = m ? 10 : 12, head = m ? 24 : 28, row = m ? 24 : 28, h = missionCardH();
  missionCard.r = { x, y, w, h };
  roundRect(x, y, w, h, 14); ctx.fillStyle = 'rgba(10,16,28,0.84)'; ctx.fill(); ctx.strokeStyle = 'rgba(242,201,76,0.4)'; ctx.lineWidth = 1; ctx.stroke();
  const got = list.reduce((sum, mm, i) => sum + (st.paid & (1 << i) ? TIER_COINS[mm.tier] : 0), 0) + (st.paid & 8 ? ALL_BONUS : 0);
  let ly = y + pad + head / 2;
  text('오늘의 미션', x + pad + 2, ly, { size: m ? 14 : 16, weight: 800, color: gold, align: 'left' });
  text(loggedIn() ? `받은 코인 ${got} / ${MISSION_MAX}` : '로그인하면 코인 보상', x + w - pad - 2, ly, { size: m ? 11 : 13, weight: 600, color: 'rgba(255,255,255,0.7)', align: 'right' });
  ly += head / 2 + row / 2;
  list.forEach((mm, i) => {
    const done = st.n[i] >= mm.need, chipW = m ? 38 : 44, nx = x + pad + chipW + 8, right = x + w - pad - 2;
    roundRect(x + pad, ly - (m ? 9 : 10), chipW, m ? 18 : 20, 9); ctx.fillStyle = done ? 'rgba(242,201,76,0.22)' : 'rgba(255,255,255,0.08)'; ctx.fill();
    text(MISSION_TIER[mm.tier], x + pad + chipW / 2, ly + 0.5, { size: m ? 10 : 11, weight: 700, color: done ? gold : 'rgba(255,255,255,0.7)' });
    const coin = `+${TIER_COINS[mm.tier]}`, prog = done ? '완료' : `${st.n[i]}/${mm.need}`;
    ctx.font = font(m ? 12 : 14, 800);
    const coinW = ctx.measureText('+120').width, progW = ctx.measureText('10/10').width;
    text(coin, right, ly, { size: m ? 12 : 14, weight: 800, color: done ? gold : 'rgba(242,201,76,0.55)', align: 'right' });
    text(prog, right - coinW - 10, ly, { size: m ? 12 : 14, weight: 800, color: done ? gold : '#ffffff', align: 'right' });
    ctx.font = font(m ? 13 : 15, 600);
    text(fitText(missionName(mm), right - coinW - 10 - progW - 10 - nx), nx, ly, { size: m ? 13 : 15, weight: 600, color: done ? 'rgba(255,255,255,0.6)' : '#ffffff', align: 'left' });
    ly += row;
  });
  return h;
}
// 한 줄 요약: ['1/3', 안 채운 첫 미션의 진행('홈런 2/3', 한 판 미션은 이름) 또는 '다 했어요']. 시작 화면은 '오늘의 미션 1/3 · 홈런 2/3 ›', 메뉴 띠는 그 뒤 두 칸
function missionBrief() {
  const day = today(), list = missionsOn(day), st = missionState(day), left = list.findIndex((mm, i) => st.n[i] < mm.need);
  return [`${st.n.filter((n, i) => n >= list[i].need).length}/${list.length}`, left < 0 ? '다 했어요' : list[left].need > 1 ? `${missionShort(list[left])} ${st.n[left]}/${list[left].need}` : missionName(list[left])];
}
const missionSummary = () => `오늘의 미션 ${missionBrief().join(' · ')}`;
// 오늘의 미션 화면: 날짜, 카드, 세는 판 안내, 로그인 안 했으면 로그인 안내(내 계정 화면, 14세 안내가 있다). 메뉴 띠에서 왔으면 메뉴로, 시작 화면에서 왔으면 시작 화면으로
function openMissions(from = 'title') { game.state = 'missions'; game.missionsFrom = from; }
const closeMissions = () => (game.missionsFrom === 'menu' ? openMenu() : goTitle());
function drawMissions() {
  dim(0.88);
  const m = view.mobile, cx = view.w / 2, w = Math.min(view.w - 32, 480), top = view.h * (m ? 0.1 : 0.14), [, mo, d] = today().split('-').map(Number), lh = m ? 19 : 22;
  text('오늘의 미션', cx, top, { size: m ? 22 : 28, weight: 800 });
  text(`${mo}월 ${d}일 · 한국 시간 0시에 새 미션으로 바뀌어요`, cx, top + (m ? 30 : 38), { size: m ? 12 : 14, weight: 500, color: 'rgba(255,255,255,0.7)' });
  let y = top + (m ? 50 : 62);
  y += drawMissionCard(cx - w / 2, y, w) + (m ? 22 : 28);
  ctx.font = font(m ? 12 : 14, 500);
  const notes = ['10구 랭킹 판으로 세요. 연습·끝내기 상황·조준 타격·도전장·주소로 정한 공은 안 세요.', `셋 다 하면 ${ALL_BONUS}코인을 더 받아요.`];
  for (const ln of notes.flatMap((l) => wrapWords(l, w))) { text(ln, cx, y, { size: m ? 12 : 14, weight: 500, color: 'rgba(255,255,255,0.72)' }); y += lh; }
  if (!loggedIn()) {
    const label = `${LOGIN.cta} 미션마다 코인을 받아요 ›`;
    ctx.font = font(m ? 13 : 15, 700);
    const lw = Math.min(view.w - 32, ctx.measureText(label).width + 28);
    addButton({ x: cx - lw / 2, y: y + 4, w: lw, h: 30 }, label, 'link', openAccount);
    y += 40;
  }
  addButton({ x: cx - 80, y: Math.max(y + 12, view.h - (m ? 96 : 104)), w: 160, h: 46 }, game.missionsFrom === 'menu' ? '메뉴로' : '닫기', 'primary', closeMissions);
}
// 칭호 화면(메뉴 '기록' 묶음): 등급(전설·희귀·보통·웃음)마다 칭호와 조건, 쌓은 수(12 / 30)를 보이고 받은 것은 등급 색이다. 50개라 넘치면 끌어 넘긴다(titleList)
function drawTitles() {
  dim(0.84);
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 40 : 520, x0 = cx - w / 2, have = myTitles(), counts = myCounts();
  let y = view.h * (m ? 0.07 : 0.09);
  text('칭호', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 30 : 38;
  const shown = loggedIn() ? myTitle() : null, picked = pickedTitle();
  text(`${have.length} / ${TITLES.length} · ${loggedIn() ? '받은 칭호를 누르면 랭킹에 보이는 대표로 달아요' : '로그인하면 칭호가 랭킹에 보여요'}`, cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.6)' });
  const rowH = m ? 52 : 56, headH = m ? 34 : 38, ds = m ? 11 : 12;
  y = beginScroll(titleList, 'titles', y + (m ? 16 : 20), view.h - (m ? 110 : 120));
  for (const [tier, label] of TIERS) {
    const list = TITLES.filter((t) => t.tier === tier);
    text(`${label} · ${list.filter((t) => have.includes(t.id)).length} / ${list.length}`, x0 + 4, y + headH * 0.6, { size: m ? 13 : 14, weight: 800, color: TIER_COLOR[tier], align: 'left' });
    y += headH;
    for (const t of list) {
      const got = have.includes(t.id), n = Math.min(counts[t.key] ?? 0, t.need), ink = titleInk(t, x0, w);
      roundRect(x0, y + 3, w, rowH - 6, 12); ctx.fillStyle = got ? tintOf(t, 0.14) : 'rgba(255,255,255,0.05)'; ctx.fill();
      if (got) { ctx.strokeStyle = t.id === 'god' ? ink : tintOf(t, 0.55); ctx.lineWidth = t.id === 'god' ? 1.5 : 1; ctx.stroke(); }
      ctx.beginPath(); ctx.arc(x0 + 20, y + rowH / 2, m ? 7 : 8, 0, Math.PI * 2);
      if (got) { ctx.fillStyle = ink; ctx.fill(); } else { ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5; ctx.stroke(); }
      text(t.name, x0 + 38, y + rowH * 0.36, { size: m ? 15 : 16, weight: 800, color: got ? ink : 'rgba(255,255,255,0.85)', align: 'left' });
      const state = t.id === shown ? (picked ? '대표' : '대표 · 자동') : '받음';   // 대표로 단 칭호(안 골랐으면 가장 높은 것이 자동으로 대표)
      text(got ? state : `${n.toLocaleString()} / ${t.need.toLocaleString()}`, x0 + w - 14, y + rowH * 0.36, { size: m ? 12 : 13, weight: t.id === shown ? 900 : 700, color: got ? ink : 'rgba(255,255,255,0.6)', align: 'right' });
      if (got && loggedIn()) scrollButton(titleList, { x: x0, y: y + 3, w, h: rowH - 6 }, `칭호 ${t.name}`, () => pickTitle(t));
      ctx.font = font(ds, 600);   // 작은 폰에서 긴 조건은 끝을 줄인다
      text(fitText(t.desc, w - 52), x0 + 38, y + rowH * 0.7, { size: ds, weight: 600, color: got ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.5)', align: 'left' });
      y += rowH;
    }
  }
  endScroll(titleList, y, x0 + w + 8);
  addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, '처음으로', 'primary', goTitle);
}

// ===== 팀 고르기 =====
// 처음 온 사람은 열자마자 팀과 닉네임을 고른다(2026-10-28 사용자 결정). 카카오로 시작하면 랭킹에 오르고,
// 로그인 없이도 할 수 있다. 메뉴에서 다시 바꿀 수 있다.
// 닉네임은 한글 입력기 때문에 캔버스로 받을 수 없어서 이 화면에서만 HTML 입력칸을 캔버스 위에 띄운다
const nickInput = document.createElement('input');
Object.assign(nickInput, { type: 'text', maxLength: 10, autocomplete: 'off', spellcheck: false, placeholder: '닉네임' });
nickInput.setAttribute('aria-label', '닉네임');
Object.assign(nickInput.style, {
  position: 'fixed', display: 'none', boxSizing: 'border-box', padding: '0 12px', zIndex: '2', outline: 'none',
  border: '2px solid rgba(255,255,255,0.35)', borderRadius: '12px', background: 'rgba(8,16,30,0.85)', color: '#fff',
  font: `700 16px ${FONT}`, textAlign: 'center',   // 16px보다 작으면 아이폰이 입력할 때 화면을 확대한다
});
document.body.appendChild(nickInput);
nickInput.addEventListener('input', () => { if (game.onboard) game.onboard.nickError = null; });

// next: 'over'(팀을 안 고른 사람이 끝 화면에서 고르기, 고르면 그 끝 화면으로) | 'menu'(메뉴에서 바꾸기).
// 처음 온 사람은 팀을 고르지 않고 바로 치고 첫 판 끝 화면에서 고른다(2026-11-16. 전에는 열자마자 이 화면이었다)
function openOnboard(next) {
  game.onboard = { next, team: settings.team };
  nickInput.value = settings.nick || defaultNick();
  game.state = 'onboard';
}
// 팀 고르기를 닫는다. 끝 화면에서 열었으면 그 끝 화면으로 돌아간다
function closeOnboard() {
  nickInput.blur();
  if (game.onboard?.next === 'over' && game.summary) game.state = 'over';
  else goTitle();
}

// how: 'kakao'(카카오로 시작) | 'local'(로그인 없이 하기, 메뉴에서는 저장)
function confirmOnboard(how = 'local') {
  const ob = game.onboard;
  if (TOSS) {   // 토스판은 메뉴의 닉네임 바꾸기만 있다(drawNickOnly). 팀은 비운다
    const typed = checkNick(nickInput.value), nick = typed.ok ? typed.nick : typed.why === 'empty' ? defaultNick() : null;
    if (!nick) { ob.nickError = NICK_WHY[typed.why]; nickInput.focus(); return; }
    saveTeamAndNick(null, nick);
    nickInput.blur();
    pushProfile();
    goTitle(); toast(`저장했어요 · ${nick}`);
    return;
  }
  if (!ob.team) { toast('팀을 골라 주세요'); return; }
  const typed = checkNick(nickInput.value), nick = typed.ok ? typed.nick : typed.why === 'empty' ? defaultNick() : null;
  if (!nick) { ob.nickError = NICK_WHY[typed.why]; nickInput.focus(); return; }   // 입력 칸 위 줄에 띄우고, 고쳐 적으면 지운다
  saveTeamAndNick(ob.team, nick);
  nickInput.blur();
  pushProfile();
  if (how === 'local' && ob.next === 'over') skipLogin();   // 처음 고르면서 "나중에 로그인하기"를 골랐으면 그날은 다시 묻지 않는다
  if (how === 'kakao') startKakaoLogin();
  else if (ob.next === 'menu') { goTitle(); toast(`저장했어요 · ${teamById(ob.team).short} ${nick}`); }
  else { closeOnboard(); submitTeamless(); }
}
// 로그인했는데 팀 없이 친 10구 판(서버 시드로 쳤다)은 끝 화면에서 팀을 고르면 그때 보낸다(점수는 팀과 같이 남는다)
function submitTeamless() {
  if (loggedIn() && game.mode === 'challenge' && !game.aim && !game.duelTry && game.recorded && !game.rankInfo && game.summary) submitScore(game.summary, 'challenge');
}

const UNOFFICIAL = TOSS ? '' : 'KBO·각 구단과 관계없는 비공식 팬 게임이에요';   // 토스판은 KBO 팀 이름을 쓰지 않아 안내도 없다
// 개인정보 처리방침(2026-11-18 사용자, 게임과 같은 곳의 privacy.html): 내 계정과 카카오 로그인 단추 근처(팀 고르기·로그인 권유)에서 새 탭으로 연다.
// 카카오 회원번호를 바꾼 값은 계정 열쇠라서 랭킹 말고도 코인·물건·칭호·선물·다른 기기에서 이어 하기에 쓴다(전에는 '랭킹에만 써요').
// 카카오 로그인은 만 14세 이상만 한다(처리방침 9절). 팀 고르기는 남는 높이가 없어 앞 문장만 둔다(바로 아래가 '나중에 로그인하기')
const PRIVACY_URL = 'privacy.html';
// 토스판(2026-12-07, infra/toss.js)에는 카카오 로그인이 없다. '만 14세 이상' 단추를 누르면 토스 익명 식별값으로 로그인한다(infra/auth.js tossLogin, 처리방침 1·9절).
// 로그인 글은 여기서 고른다. 토스판은 단추가 14세 확인을 겸해서 단추 글에 만 14세를 넣는다
const LOGIN = TOSS
  ? { name: '로그인', cta: '로그인하면', ask: '로그인할까요?', button: '만 14세 이상이에요 · 로그인', style: 'primary', done: '로그인했어요', on: '로그인돼 있어요', menu: '로그인됨', from: '토스에서는 익명 식별값만 받아요' }
  : { name: '카카오 로그인', cta: '카카오로 로그인하면', ask: '카카오로 로그인할까요?', button: '카카오로 로그인', style: 'kakao', done: '카카오로 로그인했어요', on: '카카오로 로그인돼 있어요', menu: '카카오 로그인됨', from: '카카오에서는 회원번호만 받아요' };
const KAKAO_NOTE = `${LOGIN.from} · 내 기록을 잇는 데만 써요`;
const AGE_NOTE = ['만 14세 이상만 로그인할 수 있어요.', '14세 미만은 로그인 없이 칠 수 있어요(랭킹 없음)'];
// 처리방침 링크(바깥 화살표, 터치는 손을 뗄 때 연다: linkAt)를 칸(cell) 가운데에 둔다. 칸보다 넓으면 글을 11px까지 줄이고, 누르는 자리도 칸 밖으로
// 넘기지 않는다(글꼴이 넓은 기기에서 옆 단추와 누르는 자리가 겹쳤다, 2026-11-19 CI 리눅스 글꼴. drawOutLink 폭은 글 + 5 + 화살표 size + 2)
const POLICY_LABEL = '개인정보 처리방침';
function privacyLink(cell, size) {
  ctx.font = font(size, 700);
  while (size > 11 && ctx.measureText(POLICY_LABEL).width + 7 + size > cell.w - 8) ctx.font = font(--size, 700);
  const r = drawOutLink(POLICY_LABEL, cell.x + cell.w / 2, cell.y + cell.h / 2, size), x = Math.max(r.x, cell.x);
  ui.buttons.push({ r: { x, y: r.y, w: Math.min(r.x + r.w, cell.x + cell.w) - x, h: r.h }, label: POLICY_LABEL, href: PRIVACY_URL });
}
// 랭킹 기록은 친 날의 팀으로 남는다. 팀을 바꿨는데 랭킹의 팀이 그대로라는 제보가 있어 알린다(2026-10-30)
const TEAM_NOTE = '이미 친 기록은 그날 팀으로 남아요 · 새 팀은 다음 판부터';
function drawTeamChip(r, t, on) {
  roundRect(r.x, r.y, r.w, r.h, 12);
  ctx.fillStyle = on ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)'; ctx.fill();
  if (on) { ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2.5; ctx.stroke(); }
  const d = r.h * 0.5, x = r.x + 12 + d / 2, y = r.y + r.h / 2;
  ctx.beginPath(); ctx.arc(x, y, d / 2, 0, Math.PI * 2);   // 유니폼 견본: 상의 색에 소매 색 테두리
  ctx.fillStyle = t.main; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = t.accent; ctx.stroke();
  text(t.name, x + d / 2 + 10, y + 1, { size: view.mobile ? 13 : r.w >= 150 ? 15 : 14, align: 'left' });   // 5칸을 화면 폭에 맞춰 좁힌 아이패드 세로(810)는 한 단계 작게
}

// 토스판 닉네임 바꾸기(2026-12-07): KBO 팀 단추 없이 닉네임 칸과 저장·취소만
function drawNickOnly() {
  dim(0.62);
  const m = view.mobile, cx = view.w / 2, ob = game.onboard, bw = m ? view.w - 64 : 300;
  let y = view.h * (m ? 0.16 : 0.2);
  text('닉네임 바꾸기', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 40 : 48;
  text(ob.nickError ?? '닉네임 · 랭킹에 보여요(10자까지)', cx, y, { size: m ? 12 : 14, weight: 600, color: ob.nickError ? LIGHT.miss : 'rgba(255,255,255,0.7)' });
  y += m ? 12 : 18;
  Object.assign(nickInput.style, { display: 'block', left: `${view.offX + cx - bw / 2}px`, top: `${view.offY + y}px`, width: `${bw}px`, height: '44px' });
  y += 44 + (m ? 16 : 24);
  addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, '저장', 'primary', () => confirmOnboard('local'));
  addButton({ x: cx - 70, y: y + 58, w: 140, h: 36 }, '취소', 'link', closeOnboard);
}
function drawOnboard() {
  if (TOSS) { drawNickOnly(); return; }
  dim(0.62);
  const m = view.mobile, cx = view.w / 2, ob = game.onboard, first = ob.next !== 'menu', guest = first && !loggedIn();
  // 팀 단추: 폰은 2칸, PC 배치는 5칸 두 줄(900px). 900보다 좁은 PC 배치(아이패드 세로 810)는 5칸을 화면 폭에 맞추고, 800보다 좁으면(폴드 안쪽 화면 690)
  // 폰처럼 2칸이다(2026-11-18 여러 기기 점검: 아이패드 세로에서 양 끝 팀이 45px씩 잘렸다)
  const cols = m || view.w < 800 ? 2 : 5, gap = m ? 8 : 10, w = m ? view.w - 32 : cols === 2 ? Math.min(view.w - 64, 600) : Math.min(900, view.w - 32);
  const cw = (w - gap * (cols - 1)) / cols, rows = Math.ceil(TEAMS.length / cols);
  // 낮은 화면(아이폰 SE 1세대 사파리 320×460)은 맨 아래 단추까지 화면에 들어가게 팀 단추를 폰 34·PC 44px까지 낮추고, 그래도 넘치면 줄 간격을 0.7배까지 줄인다
  // (같은 점검: '나중에 로그인하기'가 화면 밖이었다). 글자·입력 칸·단추 높이는 그대로. air: 줄일 수 있는 간격의 합, room: 입력 칸·단추·링크를 뺀 높이.
  // 로그인 안 한 사람은 카카오 단추 아래 두 줄(회원번호·14세, 줄 간격은 안 줄임)이 있어, 그래도 모자라면 폰 팀 단추를 30px까지 낮춘다(2026-11-19 처리방침)
  const air = view.h * (m ? 0.08 : 0.12) + (m ? 28 + 24 + 10 + 24 + 12 + 16 : 36 + 34 + 16 + 32 + 18 + 24) + rows * gap + (ob.next === 'menu' ? (m ? 18 : 22) : 0) + (guest ? (m ? 16 : 20) + 10 : 10);
  const room = view.h - 8 - air - 44 - 48 - 36 - (guest ? (m ? 14 : 18) : 0);
  let ch = m ? 40 : 52;
  if (rows * ch > room) ch = Math.max(m ? (guest ? 30 : 34) : 44, room / rows);
  const k = clamp((room - rows * ch + air) / air, 0.7, 1);
  let y = view.h * (m ? 0.08 : 0.12) * k;
  text(first ? '내 팀을 고르세요' : '팀·닉네임 바꾸기', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += (m ? 28 : 36) * k;
  text('팀 색으로 유니폼이 바뀌고, 주간 랭킹에서 팀끼리 겨뤄요', cx, y, { size: m ? 12 : 15, weight: 500, color: 'rgba(255,255,255,0.75)' });
  y += (m ? 24 : 34) * k;
  TEAMS.forEach((t, i) => {
    const r = { x: cx - w / 2 + (i % cols) * (cw + gap), y: y + Math.floor(i / cols) * (ch + gap * k), w: cw, h: ch };
    drawTeamChip(r, t, ob.team === t.id);
    ui.buttons.push({ r, label: t.name, onTap: () => { ob.team = t.id; } });
  });
  y += rows * (ch + gap * k) + (m ? 10 : 16) * k;
  if (ob.next === 'menu') {   // 메뉴에서 팀을 바꿀 때만(처음 온 사람은 기록이 없다)
    text(TEAM_NOTE, cx, y, { size: m ? 11 : 12, weight: 600, color: 'rgba(242,201,76,0.85)' });
    y += (m ? 18 : 22) * k;
  }
  text(UNOFFICIAL, cx, y, { size: m ? 11 : 12, weight: 500, color: 'rgba(255,255,255,0.55)' });   // 구단 이름은 상표라서 공식 게임이 아니라고 밝힌다
  y += (m ? 24 : 32) * k;
  text(ob.nickError ?? '닉네임 · 랭킹에 보여요(10자까지)', cx, y, { size: m ? 12 : 14, weight: 600, color: ob.nickError ? LIGHT.miss : 'rgba(255,255,255,0.7)' });
  y += (m ? 12 : 18) * k;
  const iw = m ? view.w - 64 : 300;
  Object.assign(nickInput.style, { display: 'block', left: `${view.offX + cx - iw / 2}px`, top: `${view.offY + y}px`, width: `${iw}px`, height: '44px' });
  y += 44 + (m ? 16 : 24) * k;
  const bw = m ? view.w - 64 : 300;
  if (guest) {
    addButton({ x: 8, y: 8, w: 76, h: 36 }, '‹ 뒤로', 'link', closeOnboard);   // 끝 화면으로(아래는 작은 폰에서 자리가 없다)
    addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, '카카오로 시작', 'kakao', () => confirmOnboard('kakao'));
    y += 48 + (m ? 16 : 20) * k;
    const sub = { size: m ? 11 : 12, weight: 500, color: 'rgba(255,255,255,0.55)' };
    text(KAKAO_NOTE, cx, y, sub);
    y += m ? 14 : 18;
    text(AGE_NOTE[0], cx, y, sub);
    const [later, policy] = rowRects(cx, y + 10 * k, Math.min(bw, 300), 36, 2);   // '나중에 로그인하기'와 처리방침 링크를 한 줄에(낮은 폰에 줄이 남지 않는다)
    addButton(later, '나중에 로그인하기', 'link', () => confirmOnboard('local'));
    privacyLink(policy, m ? 13 : 14);
  } else {
    addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, first ? '이 팀으로 하기' : '저장', 'primary', () => confirmOnboard('local'));
    addButton({ x: cx - 70, y: y + 48 + 10 * k, w: 140, h: 36 }, first ? '뒤로' : '취소', 'link', closeOnboard);
  }
}

// ===== 주간 랭킹 =====
// 서버는 worker/(Cloudflare Workers + D1). 10구 도전 점수로 이번 주 최고 기록을 모아 한국 시간 월요일 0시에 새로 시작하는
// 주간 순위를 매긴다. 서버 주소·로그인 표·요청은 infra/api.js
const addDay = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// worker/src/rules.js의 weekStart와 같은 규칙이다(테스트로 맞춰 본다)
function weekStartOf(day) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();   // 0 일요일 … 6 토요일
  return addDay(day, -((dow + 6) % 7));
}
// 이번 주 투수(2026-11-16 사용자): 시작 화면의 두 줄(유형과 짧은 말). 유형이 돌기 전 주(2026-11-22까지)에는 첫 주 투수를 미리 알린다
function weekPitcherLines(day = today()) {
  if (day < STYLE_START) return [`다음 주(${Number(STYLE_START.slice(5, 7))}/${Number(STYLE_START.slice(8, 10))}) 투수 · ${STYLE_NAMES[styleOn(STYLE_START)]}`, '월요일마다 상대 투수가 바뀌어요'];
  const style = styleOn(day);
  return [`이번 주 투수 · ${STYLE_NAMES[style]}`, STYLE_TIPS[style]];
}
// 이번 주 최고 기록(메뉴 칩, 2026-11-05 사용자 결정 '이번 주와 역대 둘 다'. 메뉴 '최고'가 이번 주 랭킹의 내 기록과 달라 보였다).
// 이 기기에 주(한국 시간 월요일)마다 { week, best }. 로그인했으면 점수를 보내고 받은 서버의 이번 주 최고(다른 기기 포함, 랭킹과 같은 숫자),
// 아니면 이 기기에서 이번 주에 끝낸 10구 판의 최고(?seed= 판·조준 판은 빼고). 주가 바뀌면 없는 것으로 본다
function weekBest() {
  const w = loggedIn() ? store.get('accountBest', null) : store.get('weekBest', null);
  return w?.week === weekStartOf(today()) && w.best > 0 ? w.best : null;
}
// 로그인했으면 메뉴·기록 화면의 이번 주·역대 최고는 계정 기록(서버)만 보인다(2026-11-05 사용자 '역대는 계정으로 친 점수 중 역대급으로 잘 친 기록이어야
// 한다. 지난주든 한 달 전이든. 기기별로 말고'. 다른 기기에서 친 17,600점이 메뉴에 15,000점으로 보였다). 이 기기에 { week, best, allTime }으로 남겨 두고
// 메뉴를 열 때(1분에 한 번까지)와 랭킹 화면은 /rankings?player=, 판을 끝내면 /scores 답으로 고친다. 실패·429면 남겨 둔 값 그대로, 받은 적이 없으면
// 칩을 감춘다(기기 값을 잠깐 보였다가 바뀌지 않게). 로그인 전에 이 기기에서 친 판은 계정에 옮기지 않는다(서버가 확인할 수 없다). 로그아웃하면 이 기기 값
const allTimeBest = () => Number(loggedIn() ? store.get('accountBest', null)?.allTime : store.get('best', 0)) || 0;
function setAccountBest(week, best, allTime) {   // allTime이 없으면(옛 서버) 남겨 둔 값 그대로
  const cur = store.get('accountBest', null);
  store.set('accountBest', { week, best: best ?? null, allTime: allTime === undefined ? cur?.allTime ?? null : allTime });
}
const ACCOUNT_BEST_EVERY_MS = 60_000;
let accountBestAt = 0;
async function refreshAccountBest() {
  if (!loggedIn() || Date.now() - accountBestAt < ACCOUNT_BEST_EVERY_MS) return;
  accountBestAt = Date.now();
  try { const d = await fetchRanking(settings.playerId); if (loggedIn()) setAccountBest(d.week, d.me?.best, d.allTime); } catch { /* 남겨 둔 값 그대로 */ }
}
function setWeekBest(week, best, keepMax = true) {
  const cur = store.get('weekBest', null);
  store.set('weekBest', { week, best: keepMax && cur?.week === week ? Math.max(cur.best, best) : best });
}
const fmtMD = (day) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일`;
function untilNextWeek(week) {
  const ms = Date.parse(`${addDay(week, 7)}T00:00:00+09:00`) - Date.now();
  return ms > 864e5 ? `새 주까지 ${Math.ceil(ms / 864e5)}일` : `새 주까지 ${Math.max(1, Math.ceil(ms / 3600e3))}시간`;
}

// 10구 도전이 끝나면 점수를 보낸다. 주간 랭킹은 이번 주 최고 기록이라(2026-10-29 사용자 결정) 칠 때마다 보내고,
// 서버는 그날 가장 높은 판만 남긴다. 로그인하고 친 판만 보낸다(2026-10-30 사용자 결정: 로그인 전 판은 연습으로만 남는다).
// 서버가 내준 시드로 친 판은 보내기 전에 이 브라우저에 남겨 두고(아직 못 보낸 판 중 가장 높은 판 하나), 네트워크·서버 오류면
// 다음에 열 때 보낸다. 서버가 거절한 판(날짜가 지났거나 이미 쓴 시드 등)은 버린다
function keepPending(body) {
  if (!body.token) return;
  const old = store.get('pending', null);
  const stale = !old || typeof old !== 'object' || !old.token || !(old.score >= 0) || old.day < addDay(today(), -2);   // 서버는 이틀 전 기록까지 받는다
  if (stale || body.score > old.score) store.set('pending', body);
}

// 점수를 보낸다. 서버가 닉네임을 거절하면(서버 목록이 이 게임보다 새것) 기본 닉네임으로 바꿔 한 번 더 보낸다.
// 거절된 판의 표는 아직 쓰지 않은 것이라 같은 표로 다시 받는다(2026-11-19 공개 화면 지키기)
async function postScoreNick(body) {
  const res = await postScore(body);
  if (res.status !== 400 || res.data?.error !== 'bad_nick') return res;
  body.nick = renameToDefault();
  const kept = store.get('pending', null);
  if (kept?.token === body.token) store.set('pending', { ...kept, nick: body.nick });   // 다시 보내다 끊겨도 다음에는 바꾼 닉네임으로
  return postScore(body);
}

// 남겨 둔 판을 보낸다. 받은 응답(내 순위)을 돌려준다. 서버 시드가 없는 판(예전 게임이 남긴 로그인 전 판)은 버린다
async function sendPending() {
  const body = store.get('pending', null);
  if (!body || typeof body !== 'object' || !loggedIn()) return null;
  if (!body.token) { store.remove('pending'); return null; }
  try {
    const { status, data } = await postScoreNick(body);
    if (status === 401) { logout('expired'); return null; }
    if (status < 500) store.remove('pending');
    return status === 200 && data.ok ? data : null;
  } catch { return null; }
}

async function submitScore(s, mode) {
  if (!teamReady()) return;
  if (!settings.nick) saveTeamAndNick(settings.team, defaultNick());
  if (!loggedIn()) return;   // 끝 화면에는 로그인하라는 줄이 나온다
  if (game.fixedSeed) { game.rankInfo = { status: 'unranked' }; return; }   // 주소에 ?seed=를 붙여 공 순서를 정한 판
  // 서버는 자기가 내준 시드(token)로 공 순서를 다시 만들고, 공마다 휘두른 때(moves, judgeSwing에 넣은 ms, 그냥 보낸 공 null)와 타석(bats)으로
  // 판을 처음부터 다시 돌려 그 점수·전광판을 랭킹에 올린다(2026-11-19 랭킹 점수 검사 강화, core/challenge.js). 시드를 못 받은 판은 token 없이 가서 거절된다.
  // score·lights는 서버가 다시 돌린 값과 어긋나는지 볼 때만 쓴다. seed는 시드를 내주기 전의 서버가 보던 값이다
  const body = { nick: sendableNick(), team: settings.team, day: s.date, score: s.score, lights: s.lights, mode, seed: game.seed, moves: game.moves.slice(), bats: s.bats, ...(game.ticket ? { token: game.ticket.token } : {}) };
  keepPending(body);
  game.rankInfo = { status: 'sending' };
  let res;
  try { res = await postScoreNick(body); } catch { res = { status: 0, data: {} }; }
  const { status, data } = res;
  if (status === 401) { logout('expired'); settleBest(s, null); return; }   // 남겨 둔 판은 다시 로그인하면 보낸다
  if (status > 0 && status < 500 && store.get('pending', null)?.token === body.token) store.remove('pending');
  if (status === 200 && data.ok) {
    setWallet({ coins: data.coins });
    setAccountBest(weekStartOf(s.date), data.me?.best, data.allTime);   // 메뉴 '이번 주'·'역대'를 계정 기록으로(랭킹과 같은 숫자)
    game.rankInfo = { status: 'ok', me: data.me, myTeam: data.myTeam, newBest: data.accepted && data.me?.best === s.score, earned: data.earned ?? 0,
      near: data.near ?? null, counts: data.counts ?? null, titles: data.titles ?? null,   // near·셈: 끝 화면 '한 판 더' 줄(goalLine)
      week: data.week, sides: cleanSides(data.sides) };   // 편 가르기가 열린 주의 편 점수와 내 편(끝 화면 편 줄, sideRow)
    settleBest(s, data);   // 끝 화면 '최고 기록'도 계정 역대 최고로
    settleTitles(s, data);   // 이 판으로 처음 받은 칭호(서버가 정한다)
    settleMissions(s, data);   // 이 판으로 오른 오늘의 미션과 받은 코인(서버가 정한다)
    settleSides(s, data);   // 내 편(안 골랐으면 고르기 카드를 띄울 때를 잡는다)
  } else { game.rankInfo = { status: status === 400 ? 'rejected' : 'error', error: data.error }; settleBest(s, null); }
}

// 끝내기 상황 코인(2026-11-04 사용자 결정 '이기면 코인, 서버 검증'): 로그인하고 서버 시드로 친 판이 끝나면 공마다 휘두른 때(moves)를 보낸다.
// 서버가 같은 core로 판을 다시 돌려 점수의 1/100 + 이기면 상황별 보너스를 준다(응답 earned는 이번에 받은 코인, coins는 지갑 합계).
// 네트워크·서버 오류면 이 브라우저에 남겨 두고 다음에 열 때 다시 보낸다(서버 표는 사흘 간다). 서버가 거절한 판(400)은 버린다
async function submitScenario() {
  if (!loggedIn() || !game.ticket) return;
  const body = { token: game.ticket.token, bats: settings.bats, moves: game.moves };
  store.set('scnPending', body);
  game.scnCoin = { status: 'sending' };
  let res;
  try { res = await postScenario(body); } catch { res = { status: 0, data: {} }; }
  const { status, data } = res;
  if (status === 401) { logout('expired'); return; }   // 남겨 둔 판은 다시 로그인하면 보낸다
  if (status > 0 && status < 500 && store.get('scnPending', null)?.token === body.token) store.remove('scnPending');
  if (status === 200 && data.ok) {
    setWallet({ coins: data.coins });
    game.scnCoin = { status: 'ok', earned: data.earned ?? 0, bonus: data.bonus ?? 0 };
  } else game.scnCoin = { status: status === 400 ? 'rejected' : 'error', error: data.error };
}
async function resendScenario() {
  const body = store.get('scnPending', null);
  if (!body || typeof body !== 'object' || !body.token || !loggedIn()) return;
  try {
    const { status, data } = await postScenario(body);
    if (status === 401) return;
    if (status < 500) store.remove('scnPending');
    if (status === 200 && data.ok) { setWallet({ coins: data.coins }); if (data.earned > 0) toast(`끝내기 상황 코인 +${data.earned}`); }
  } catch { /* 다음에 열 때 다시 */ }
}

// 로그인하거나 다시 열었을 때 남겨 둔 판을 보낸다
async function resendPending() {
  const d = await sendPending();
  if (d?.accepted) toast('기록을 랭킹에 올렸어요');
}

function openRanking(back) {
  Object.assign(game, { state: 'ranking', rankBack: back, rankView: null, rankTeam: null, rankSide: null });
  rankList.key = '';   // 목록을 처음부터
  loadRanking();
}
async function loadRanking() {
  game.ranking = { status: 'loading' };
  try {
    game.ranking = { status: 'ok', data: await fetchRanking(settings.playerId) };
    const d = game.ranking.data;
    if (loggedIn()) setAccountBest(d.week, d.me?.best, d.allTime);
    if (loggedIn() && d.sides) store.set('side', { week: d.week, side: isSide(d.sides.mine) ? d.sides.mine : null });   // 다른 기기에서 고른 편
  } catch (e) { game.ranking = { status: 'error', busy: e?.status === 429 }; }
}
function closeRanking() {
  if (game.rankView) { game.rankView = null; return; }   // 사람 모습을 보고 있으면 팀 창·편 창이나 목록으로
  if (game.rankTeam) { game.rankTeam = null; return; }   // 팀 창이면 팀 탭으로
  if (game.rankSide) { game.rankSide = null; return; }   // 편 창이면 편 탭으로
  if (game.rankBack === 'over') game.state = 'over'; else if (game.rankBack === 'gift' && game.gift) game.state = 'gift'; else goTitle();   // gift: 선물 찾기의 '랭킹에서 고르기'
}
// 다른 사람 옷 보기(2026-11-03 사용자 결정, 랭킹 서버가 줄마다 그 사람이 입은 물건(look)을 보낸다). 계정이 없는 예전 기록은 null이라 기본 모습이다.
// 2026-11-10부터 #번호(tag)를 닉네임 뒤에 보이고, 로그인했으면 남(번호가 있는 계정)에게 [선물하기]
function openRankLook(row) {
  game.rankView = { nick: row.nick, team: row.team, rank: row.rank, best: row.best ?? row.total ?? 0, look: cleanLook(row.look), title: titleById(row.title)?.name ?? null, titleId: row.title ?? null,
    tag: Number.isInteger(row.tag) ? row.tag : null, me: !!row.me };
}
// 그 사람의 타자 모습(팀 색 + 입은 물건)을 상점 미리 보기처럼 크게, 3초마다 한 번 휘두른다(등번호는 휘두르면 보인다). 아래에 입은 물건 이름
function drawRankLook() {
  dim(0.86);
  rankList.max = 0;   // 넘기지 않는 화면(돌아가면 팀 창·목록은 넘기던 자리 그대로)
  const m = view.mobile, cx = view.w / 2, v = game.rankView, t = TOSS ? null : teamById(v.team);   // 토스판은 KBO 팀 이름을 보이지 않는다
  let y = view.h * (m ? 0.07 : 0.08);
  drawNickTag(v.nick, v.tag, cx, y, m ? 22 : 28, 'center');
  y += m ? 26 : 32;
  text([v.title, t?.name, `이번 주 ${v.rank}위`, `${v.best.toLocaleString()}점`].filter(Boolean).join(' · '), cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.7)' });   // 대표 칭호가 있으면 맨 앞
  y += m ? 18 : 22;
  const bw = m ? view.w - 40 : 420, bh = Math.min(m ? 360 : 420, view.h - y - (m ? 190 : 200)), box = { x: cx - bw / 2, y, w: bw, h: bh };
  drawLookFigure(box, v.look, v.team);
  y += bh + (m ? 22 : 26);
  const names = SHOP_SLOTS.map(([slot, label]) => [label, shopItem(v.look[slot])]).filter(([, it]) => it && it.price > 0).map(([label, it]) => (it.id === 'number-on' ? `등번호 ${v.look.no}` : `${label} ${it.name}`));   // 기본이 아닌 물건만, 종류 이름을 붙여서
  const lines = [''];   // 화면 폭에 맞춰 줄을 나눈다
  ctx.font = font(m ? 12 : 14, 600);
  for (const nm of names) { const cur = lines[lines.length - 1], next = cur ? `${cur} · ${nm}` : nm; if (cur && ctx.measureText(next).width > bw) lines.push(nm); else lines[lines.length - 1] = next; }
  lines.forEach((ln, i) => text(i === 0 && !names.length ? '기본 모습' : ln, cx, y + i * (m ? 18 : 20), { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.8)' }));
  const back = game.rankTeam ? '‹ 팀으로' : game.rankSide ? '‹ 편으로' : '‹ 랭킹으로', pick = game.rankBack === 'gift' && !!game.gift;   // pick: 선물 찾기에서 랭킹으로 왔다
  if (loggedIn() && v.tag != null && !v.me) {
    rowRects(cx, view.h - (m ? 96 : 104), m ? view.w - 48 : 400, 48, 2, 10).forEach((r, i) => addButton(r, i ? (pick ? '이 사람 고르기' : '선물하기') : back, i === (pick ? 1 : 0) ? 'primary' : 'secondary', i ? () => giftFromRank(v) : closeRanking));
  } else addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, back, 'primary', closeRanking);
}
function drawLookFigure(box, look, team) {
  roundRect(box.x, box.y, box.w, box.h, 14);
  const g = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  g.addColorStop(0, 'rgba(20,40,70,0.9)'); g.addColorStop(0.62, 'rgba(26,74,48,0.9)'); g.addColorStop(1, 'rgba(120,86,52,0.9)');
  ctx.fillStyle = g; ctx.fill();
  lookOverride = { look, team };
  try {
    const u = (performance.now() / 1000) % 3, k = batterSkeleton(u < 1.4 ? null : Math.min(u - 1.4, SWING_TIME * 2));
    // 크기는 준비 자세와 휘두른 자세를 함께 담는 틀로 정해서 휘둘러도 그림이 커졌다 작아졌다 하지 않는다
    const pts = [batterSkeleton(null), batterSkeleton(SWING_TIME * 2)].flatMap((q) => [q.head, q.tip, q.hand, q.feet.l, q.feet.r, q.knees.l, q.knees.r]).map(batterPoint).filter(Boolean);
    if (pts.length < 2) return;
    const minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x)), minY = Math.min(...pts.map((p) => p.y)) - 20, maxY = Math.max(...pts.map((p) => p.y)) + 12;
    const sc = Math.min((box.w * 0.8) / (maxX - minX), (box.h * 0.9) / (maxY - minY));
    ctx.save();
    roundRect(box.x, box.y, box.w, box.h, 14); ctx.clip();
    ctx.translate(box.x + box.w / 2, box.y + box.h * 0.05); ctx.scale(sc, sc); ctx.translate(-(minX + maxX) / 2, -minY);
    drawFigureShadow(k);
    const C = batterColors();
    drawBatterFigure(k, (name) => C[name], 0);
    ctx.restore();
  } finally { lookOverride = null; }
}

// 끝 화면 점수 아래 줄 끝에 붙이는 받은 코인: " · +64코인"
const coinNote = () => { const ri = game.rankInfo; return loggedIn() && ri?.earned > 0 ? ` · +${ri.earned}코인` : ''; };

// 끝 화면 한 줄: "이번 주 최고 기록! 3위 · 랭킹 보기 ›" 또는 "이번 주 최고 4,200점 · 3위 · 랭킹 보기 ›".
// 로그인하지 않았으면 로그인하라는 줄, 랭킹에 안 올라간 판이면 그 까닭
function rankLine() {
  if (game.duelTry) return `도전장 판은 랭킹에 안 올라가요 · ${loggedIn() ? '랭킹 보기' : LOGIN.name} ›`;
  if (!loggedIn()) return `${LOGIN.cta} 다음 판부터 랭킹에 올라가요 ›`;
  const ri = game.rankInfo;
  if (ri?.status === 'unranked') return '주소로 정한 공은 랭킹에 안 올라가요 · 랭킹 보기 ›';
  if (!ri || ri.status === 'sending') return '이번 주 랭킹을 불러오는 중…';
  if (ri.status === 'rejected') return ri.error === 'seed_required' ? '랭킹 서버에 연결하지 못해 안 올라갔어요 · 랭킹 보기 ›'
    : ri.error === 'hidden' ? '랭킹에서 숨긴 계정이라 안 올라가요 · 랭킹 보기 ›' : '이 판은 랭킹에 올리지 못했어요 · 랭킹 보기 ›';   // hidden: 운영 명령으로 숨긴 계정(2026-11-19)
  if (ri.status === 'error') return '랭킹 서버에 연결하지 못했어요 · 랭킹 보기 ›';
  if (!ri.me) return '이번 주 랭킹 보기 ›';
  return ri.newBest ? `이번 주 최고 기록! ${ri.me.rank}위 · 랭킹 보기 ›` : `이번 주 최고 ${(ri.me.best ?? ri.me.total ?? 0).toLocaleString()}점 · ${ri.me.rank}위 · 랭킹 보기 ›`;
}

// 10구 끝 화면 '한 판 더' 줄(2026-11-16 작업 글 walkoff-onemore.md): 다음 순위까지 몇 점(1위면 바로 아래와 몇 점 차)과 다음 칭호까지 얼마 가운데
// 더 가까운 쪽 하나. 가까움은 남은 몫(점수 차 ÷ 위 사람 기록, 남은 수 ÷ 칭호에 필요한 수)으로 견주고, 칭호는 80% 넘게 채운 것만, 1위면 남은 몫 10% 안일 때만.
// 로그인 안 했거나 랭킹에 안 올라간 판·서버 오류·옛 서버(near 없음)면 없다
function goalLine() {
  const ri = game.rankInfo;
  if (!loggedIn() || ri?.status !== 'ok' || !ri.me || !ri.near) return null;
  const { above, below } = ri.near, best = ri.me.best ?? 0;
  const rank = above ? { text: `${above.rank}위까지 ${(above.best - best).toLocaleString()}점`, frac: (above.best - best) / above.best }
    : below ? { text: `${below.rank}위와 ${(best - below.best).toLocaleString()}점 차`, frac: 0.1 } : null;
  const title = nextTitle(ri.counts, ri.titles);
  return title && title.frac <= 0.2 && (!rank || title.frac < rank.frac) ? title.text : rank?.text ?? null;
}
// 10구 끝 화면 '우리 팀 지금 3위'(2026-11-23 팀 대항전): 랭킹 판에 서버가 답한 팀 순위(myTeam). 그 순위는 이번 주 최고 기록을 낸 팀 것이라
// 이번 주에 팀을 바꿔서 지금 팀과 다르면 뺀다. 한 판 더 줄(goalLine) 자리에 ' · '로 이어 붙이고, 줄이 넘치면 '지금'을 빼고, 그래도 넘치면 한 판 더 줄만
function teamLine() {
  const t = game.rankInfo?.status === 'ok' ? game.rankInfo.myTeam : null;
  return t && t.team === settings.team ? `우리 팀 지금 ${t.rank}위` : null;
}
function withTeamLine(goal, size) {
  const team = teamLine();
  if (!team || !goal) return goal || team;
  ctx.font = font(size, 700);
  const fits = (s) => ctx.measureText(s).width <= Math.min(view.w - 32, 420);
  return [`${goal} · ${team}`, `${goal} · ${team.replace('지금 ', '')}`].find(fits) ?? goal;
}

// ===== 이번 주 편 가르기(2026-11-30 사용자, 작업 글 ~/.claude/plans/walkoff-sides.md, 규칙은 core/sides.js, 서버 worker/src/sides.js) =====
// 주마다 주제 하나·편 둘. 로그인한 사람이 그 주 랭킹 판 끝 화면에서 한 번 고르고(그 주에는 못 바꾼다) 편마다 그 주 최고 기록 평균으로 겨룬다.
// /scores 답의 sides(편 점수와 내 편 mine)로 끝 화면 줄을 쓰고, 안 골랐으면 점수를 본 뒤 고르기 카드를 한 번 띄운다(11-30 사용자 '카드가 한 번 뜸'.
// '나중에'면 끝 화면에 '이번 주 편 고르기' 줄이 남고 그 주에는 이 기기에서 카드가 다시 안 뜬다, walkoff.sideAsked). 고른 편은 walkoff.side({ week, side },
// 토스판 유니폼 색이 쓴다. 계정을 바꾸거나 로그아웃·기록 지우기 때 지운다). 랭킹 화면 '편' 탭은 /rankings의 sides·줄마다 side·lastWeek.sides로 그린다
const SIDE_CARD_DELAY_MS = 1000;
const monthDay = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
// 그 주(월요일)의 주제 글({ q, sub?, a, b }). 편 가르기가 열리기 전(SIDES_FROM, 이 기기 날짜)이면 null
const sideTopic = (week) => (today() >= SIDES_FROM ? SIDE_TEXT[topicOn(week)] ?? null : null);
// 이번 주에 고른 내 편('a'|'b', 이 기기에 남긴 서버 값). 토스판 유니폼(내 편 색, 투수는 상대 편 색)이 쓴다
function mySide(week = weekStartOf(today())) {
  const v = store.get('side', null);
  return v?.week === week && isSide(v.side) ? v.side : null;
}
const cleanSidePart = (v) => ({ avg: Number.isFinite(v?.avg) ? v.avg : null, players: Number.isInteger(v?.players) && v.players > 0 ? v.players : 0 });
// 서버가 준 편 점수({ a, b: { avg, players }, lead, mine }). 없으면(편 가르기가 열리기 전 주, 옛 서버) null
function cleanSides(v) {
  if (!v || typeof v !== 'object') return null;
  return { a: cleanSidePart(v.a), b: cleanSidePart(v.b), lead: isSide(v.lead) ? v.lead : null, mine: isSide(v.mine) ? v.mine : null };
}
// /scores 답(sides·week): 내 편을 남기고, 안 골랐고 이 기기에서 그 주에 카드를 안 띄웠으면 점수를 본 뒤 카드를 띄울 때를 잡는다(drawGameOver가 띄운다)
function settleSides(s, data) {
  const sides = cleanSides(data?.sides), week = String(data?.week ?? '');
  if (!sides || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return;
  store.set('side', { week, side: sides.mine });
  if (!sides.mine && game.summary === s && store.get('sideAsked', '') !== week) game.sideAsk = { at: null, week, s };
}
// /me 답의 side({ week, side }): 다른 기기에서 고른 편을 맞춘다
function settleMySide(data) {
  const v = data?.side;
  if (v && typeof v === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(v.week))) store.set('side', { week: v.week, side: isSide(v.side) ? v.side : null });
}
function openSidePick(week) {
  store.set('sideAsked', week);
  Object.assign(game, { state: 'sidePick', sidePick: { week, sending: null } });
}
const closeSidePick = () => { game.state = 'over'; };
// 카드의 편 단추. 서버가 받으면 끝 화면 줄을 그 답으로 바꾼다. 이미 골랐으면(다른 기기) 그 편으로 맞추고, 주가 바뀌었으면 알리기만 하고 닫는다.
// 연결·서버 오류면 카드를 그대로 두어 다시 누르게 한다
async function pickSide(side) {
  const p = game.sidePick;
  if (!p || p.sending) return;
  p.sending = side;
  let res;
  try { res = await postSide({ week: p.week, side }); } catch { res = { status: 0, data: {} }; }
  p.sending = null;
  const { status, data } = res, sides = cleanSides(data.sides), name = (x) => sideTopic(p.week)?.[x]?.name ?? '';
  if (status === 401) { logout('expired'); if (game.state === 'sidePick') closeSidePick(); return; }
  if (sides && data.week === p.week) {
    store.set('side', { week: p.week, side: sides.mine });
    if (game.rankInfo?.status === 'ok' && game.rankInfo.week === p.week) game.rankInfo.sides = sides;
  }
  if (status === 200 && data.ok) toast(`${name(side)} 편이 됐어요`);
  else if (data.error === 'already_picked' && sides?.mine) toast(`이번 주는 이미 ${name(sides.mine)} 편이에요`);
  else if (data.error === 'week_over') toast('이번 주 편 가르기는 끝났어요');
  else { toast('편을 고르지 못했어요. 잠시 뒤 다시 해 주세요'); return; }
  if (game.state === 'sidePick') closeSidePick();
}
// 끝 화면 편 줄: null(줄 없음) | { kind: 'wait' }(서버 답을 기다리거나 오류라 자리만) | 'status'(고른 편과 sideLine) | 'pick'(누르면 카드) | 'guest'(로그인 안내).
// 줄이 있는지는 그 판을 친 날의 주(이 기기 날짜)로 정한다(서버 답이 와도, 오류여도 단추가 같은 자리). 주제는 서버가 편 점수를 준 주(답의 week) 것이고,
// 서버가 편 점수를 안 주면(열리기 전 주, 옛 서버) 자리만 남는다
function sideRow(s) {
  const own = sideTopic(weekStartOf(s.date));
  if (!own) return null;
  if (!loggedIn()) return { kind: 'guest', text: `이번 주는 ${own.a.name} vs ${own.b.name} · 로그인하면 편에 보탤 수 있어요` };
  const ri = game.rankInfo, sides = ri?.status === 'ok' ? ri.sides : null, week = ri?.week, topic = sides && week ? sideTopic(week) : null;
  if (!topic) return { kind: 'wait' };
  if (!sides.mine) return { kind: 'pick', week, text: `이번 주 편 고르기 · ${topic.q} ›` };
  return { kind: 'status', side: topic[sides.mine], text: sideLine(sides) };
}
// 편 배지(둥근 칩): 왼쪽 끝 x·세로 가운데 y. 폭을 돌려준다
function sideChipW(name, size) { ctx.font = font(size, 800); return ctx.measureText(name).width + size; }
function drawSideChip(x, y, side, size) {
  const w = sideChipW(side.name, size), h = size + 8;
  roundRect(x, y - h / 2, w, h, h / 2); ctx.fillStyle = side.color; ctx.fill();
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.stroke();   // 어두운 편 색(짜장 등)도 배경과 갈리게
  text(side.name, x + w / 2, y + 1, { size, weight: 800, color: sideInk(side.color) });
  return w;
}
// 편 고르기 카드(시안 첫 화면): 그 주 날짜, 묻는 말(타자 주제는 그 아래 한 줄), 두 편 단추(편 색), 안내, 나중에. 보내는 동안 누른 편은 '고르는 중…'
function drawSidePick() {
  const p = game.sidePick, topic = p && sideTopic(p.week);
  if (!topic) { closeSidePick(); return; }
  dim(0.86);
  const m = view.mobile, cx = view.w / 2, bw = m ? view.w - 64 : 340, bh = m ? 56 : 60;
  let y = view.h * (m ? 0.24 : 0.26);
  text(`이번 주 편 가르기 · ${monthDay(p.week)}~${monthDay(addDay(p.week, 6))}`, cx, y, { size: m ? 13 : 15, weight: 600, color: 'rgba(255,255,255,0.65)' });
  y += m ? 44 : 54;
  text(topic.q, cx, y, { size: m ? 26 : 32, weight: 800 });
  if (topic.sub) { y += m ? 30 : 36; text(topic.sub, cx, y, { size: m ? 14 : 16, weight: 600, color: 'rgba(255,255,255,0.75)' }); }
  y += m ? 34 : 42;
  rowRects(cx, y, bw, bh, 2, 12).forEach((r, i) => {
    const side = SIDES[i], { name, color } = topic[side];
    ctx.save(); if (p.sending && p.sending !== side) ctx.globalAlpha = 0.4;
    roundRect(r.x, r.y, r.w, r.h, 14); ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.stroke();   // 어두운 편 색(짜장 등)도 배경과 갈리게
    text(p.sending === side ? '고르는 중…' : name, r.x + r.w / 2, r.y + r.h / 2 + 1, { size: p.sending === side ? (m ? 15 : 16) : (m ? 20 : 22), weight: 900, color: sideInk(color) });
    ctx.restore();
    addButton(r, name, 'none', () => pickSide(side));
  });
  y += bh + (m ? 32 : 38);
  ctx.font = font(m ? 13 : 14, 500);
  for (const ln of wrapWords('한 번 고르면 이번 주엔 못 바꿔요. 이번 주 최고 기록이 고른 편 평균에 들어가요.', bw)) {
    text(ln, cx, y, { size: m ? 13 : 14, weight: 500, color: 'rgba(255,255,255,0.72)' });
    y += m ? 20 : 22;
  }
  addButton({ x: cx - 70, y: y + 6, w: 140, h: 36 }, '나중에', 'link', closeSidePick);
}
// 아직 못 받은 칭호 가운데 남은 몫이 가장 작은 것. 판으로 세는 칭호(g_)는 'N판', 개수로 세는 칭호는 설명의 말로 '홈런왕까지 홈런 3개'
function nextTitle(counts, have) {
  if (!counts || !have) return null;
  let best = null;
  for (const t of TITLES) {
    const left = t.need - (counts[t.key] ?? 0);
    if (have.includes(t.id) || left <= 0 || (best && left / t.need >= best.frac)) continue;
    best = { t, left, frac: left / t.need };
  }
  if (!best) return null;
  const { t, left } = best, m = /^(.*?)\s*[\d,]+\s*(개|번|판)/.exec(t.desc);
  const what = t.key.startsWith('g_') || !m ? `${left.toLocaleString()}판` : `${m[1].replace(/\(.*?\)/g, '').trim()} ${left.toLocaleString()}${m[2]}`;
  return { text: `${t.name}까지 ${what}`, frac: best.frac };
}

// 지난주 1등 팀 표시(트로피, 2026-11-23 팀 대항전): 가운데 x·y, 높이 s. 랭킹 줄의 이름 뒤와 지난주 1위 줄에 쓴다
function drawTrophy(x, y, s) {
  const top = y - s / 2;
  ctx.fillStyle = '#f2c94c'; ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = Math.max(1, s * 0.11);
  ctx.beginPath();   // 잔
  ctx.moveTo(x - 0.34 * s, top); ctx.lineTo(x + 0.34 * s, top);
  ctx.quadraticCurveTo(x + 0.34 * s, top + 0.6 * s, x, top + 0.62 * s); ctx.quadraticCurveTo(x - 0.34 * s, top + 0.6 * s, x - 0.34 * s, top);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.arc(x - 0.34 * s, top + 0.22 * s, 0.15 * s, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();   // 손잡이
  ctx.beginPath(); ctx.arc(x + 0.34 * s, top + 0.22 * s, 0.15 * s, -Math.PI * 0.5, Math.PI * 0.5); ctx.stroke();
  ctx.fillRect(x - 0.07 * s, top + 0.6 * s, 0.14 * s, 0.2 * s);   // 기둥과 받침
  ctx.fillRect(x - 0.26 * s, top + 0.8 * s, 0.52 * s, 0.18 * s);
}

// team은 팀 id(팀 색 점), 편 줄은 { main, accent }(편 색 점, 2026-11-30 편 가르기)
function drawRankRow(y, x0, w, cells, highlight) {
  const m = view.mobile, h = 32;
  if (highlight) { roundRect(x0 - 8, y - h / 2, w + 16, h, 8); ctx.fillStyle = 'rgba(242,201,76,0.2)'; ctx.fill(); }
  // 토스판은 KBO 팀 배지·지난주 1등 팀 트로피를 그리지 않는다(편 창의 편 배지처럼 모양을 넘긴 것만 그린다)
  const [rank, team, name, sub, total, badge, champ] = cells, t = team && typeof team === 'object' ? team : TOSS ? null : teamById(team), subX = x0 + w * (m ? 0.66 : 0.64);
  text(rank, x0 + 18, y, { size: m ? 13 : 15, weight: 800, color: '#f2c94c' });
  if (t) { ctx.beginPath(); ctx.arc(x0 + 46, y, 6, 0, Math.PI * 2); ctx.fillStyle = t.main; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = t.accent; ctx.stroke(); }
  text(name, x0 + 60, y, { size: m ? 13 : 15, weight: 700, align: 'left' });
  // 이름 뒤 표시는 들어갈 자리가 있을 때만(폰은 줄이 좁다): 지난주 1등 팀 트로피(champ)가 먼저, 그다음 대표 칭호 배지(2~4글자, 등급 색. badge는 TITLES 한 줄)
  ctx.font = font(m ? 13 : 15, 700);
  let bx = x0 + 60 + ctx.measureText(name).width + 6;
  ctx.font = font(m ? 11 : 13, 600);
  const room = subX - ctx.measureText(sub).width / 2 - 6, ts = m ? 12 : 13, bs = m ? 10 : 11;
  if (champ && !TOSS && bx + ts <= room) { drawTrophy(bx + ts / 2, y, ts); bx += ts + 5; }
  if (badge && bx + titleBadgeW(badge.short, bs) <= room) titleBadge(bx, y, badge, bs);
  text(sub, subX, y, { size: m ? 11 : 13, weight: 600, color: 'rgba(255,255,255,0.6)' });
  text(total, x0 + w, y, { size: m ? 13 : 15, weight: 800, align: 'right' });
}

// 랭킹 목록·팀 창·칭호 화면이 화면보다 길면(작은 폰, 낮은 PC 창) 위아래를 잘라 그리고 끌어 올리기·휠로 넘긴다. 넘칠 때는 메뉴처럼 뗄 때 누르고
// (끌다가 손가락 밑의 줄이 눌리지 않게), 더 있는 쪽 가장자리를 흐리게 하고 오른쪽에 위치 막대를 둔다. 탭이나 팀이 바뀌면(key) 처음부터
const rankList = { scroll: 0, max: 0, drag: null, key: '', top: 0, bottom: 0 }, titleList = { scroll: 0, max: 0, drag: null, key: '', top: 0, bottom: 0 };
const shopList = { scroll: 0, max: 0, drag: null, key: '', top: 0, bottom: 0 };   // 상점 물건 칸(물건이 많은 탭이 키가 작은 화면에 넘칠 때)
const RANK_FADE = 28;   // 흐리게 하는 가장자리 높이(px)
function beginScroll(L, key, top, bottom) {
  if (L.key !== key) Object.assign(L, { key, scroll: 0 });
  Object.assign(L, { top, bottom });
  ctx.save(); ctx.beginPath(); ctx.rect(0, top, view.w, bottom - top); ctx.clip();
  return top - L.scroll;   // 첫 줄 위 끝
}
function endScroll(L, endY, barX) {   // endY: 넘긴 만큼 올라간 목록의 아래 끝
  const room = L.bottom - L.top;
  L.max = Math.max(0, endY + L.scroll - L.top - room);
  L.scroll = clamp(L.scroll, 0, L.max);
  for (const [on, y0, y1] of [[L.scroll > 0.5, L.top, L.top + RANK_FADE], [L.scroll < L.max - 0.5, L.bottom, L.bottom - RANK_FADE]]) {
    if (!on) continue;
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(4,9,18,0.95)'); g.addColorStop(1, 'rgba(4,9,18,0)');
    ctx.fillStyle = g; ctx.fillRect(0, Math.min(y0, y1), view.w, RANK_FADE);
  }
  ctx.restore();
  if (L.max > 0) {
    const barH = Math.max(24, room * room / (room + L.max)), barY = L.top + (room - barH) * (L.scroll / L.max);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(barX, L.top, 3, room);
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillRect(barX, barY, 3, barH);
  }
}
// 넘기는 목록의 줄을 누르는 자리는 보이는 부분만(목록 밖 글자·단추와 겹치지 않게). 반도 안 보이는 줄은 누르지 않는다
function scrollButton(L, r, label, onTap) {
  const y0 = Math.max(r.y, L.top), y1 = Math.min(r.y + r.h, L.bottom);
  if (y1 - y0 >= r.h / 2) addButton({ x: r.x, y: y0, w: r.w, h: y1 - y0 }, label, 'none', onTap);
}

// 랭킹 탭: 개인·팀, 편 가르기가 열린 주(서버가 sides를 준 주)는 편(2026-11-30). 다시 불러오는 동안에는 보던 탭을 그대로 둔다
const RANK_TABS = { players: '개인', teams: '팀', sides: '편' };
function rankTabs() {
  const rk = game.ranking, sides = rk?.status === 'ok' ? !!rk.data.sides : game.rankTab === 'sides';
  return ['players', ...(TOSS ? [] : ['teams']), ...(sides ? ['sides'] : [])];   // 토스판은 팀 대항전이 없다
}
const RANK_NOTES = { players: '이번 주 최고 기록 순위예요 · 누르면 입은 모습', teams: `팀원 위 ${TEAM_TOP}명의 최고 기록을 더한 순위예요 · 누르면 팀원`, sides: '편을 고른 사람의 이번 주 최고 기록 평균이에요 · 누르면 그 편' };
function drawRanking() {
  rankList.max = 0;   // 넘기는 목록을 그리면 endScroll이 다시 잰다
  if (game.rankView) { drawRankLook(); return; }
  if (game.rankTeam && drawRankTeam()) return;
  if (game.rankSide && drawRankSide()) return;
  dim(0.86);
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 40 : 560, x0 = cx - w / 2, rk = game.ranking ?? { status: 'loading' }, d = rk.data;
  let y = view.h * (m ? 0.08 : 0.1);
  text('이번 주 랭킹', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 28 : 34;
  const week = d?.week ?? weekStartOf(today());
  text(`${fmtMD(week)}(월) ~ ${fmtMD(addDay(week, 6))}(일) · ${untilNextWeek(week)}`, cx, y, { size: m ? 12 : 14, weight: 500, color: 'rgba(255,255,255,0.65)' });
  y += m ? 20 : 24;
  text(`이번 주 투수 ${STYLE_NAMES[styleOn(week)]} · 다음 주 ${STYLE_NAMES[styleOn(addDay(week, 7))]}`, cx, y, { size: m ? 12 : 14, weight: 700, color: '#f2c94c' });
  y += m ? 30 : 36;
  const tabs = rankTabs();
  if (!tabs.includes(game.rankTab)) game.rankTab = 'players';   // 편 탭을 보다가 편이 없는 답이 오면(편 가르기가 없는 주) 개인으로
  rowRects(cx, y, tabs.length > 2 ? (m ? 264 : 330) : (m ? 220 : 260), 36, tabs.length, 8).forEach((r, i) => {
    const tab = tabs[i];
    addButton(r, RANK_TABS[tab], game.rankTab === tab ? 'chipOn' : 'chip', () => { game.rankTab = tab; });
  });
  y += 36 + (m ? 18 : 22);
  text(RANK_NOTES[game.rankTab], cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  y += m ? 16 : 20;
  const topic = game.rankTab === 'sides' ? SIDE_TEXT[topicOn(week)] : null;   // 편 탭 둘째 줄은 이번 주 주제
  if (topic) text(`이번 주 주제 · ${topic.q}${topic.sub ? ` ${topic.sub}` : ''}`, cx, y, { size: m ? 11 : 13, weight: 700, color: '#f2c94c' });
  else text(TEAM_NOTE, cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  y += m ? 26 : 32;
  const note = (s) => text(s, cx, y + 20, { size: m ? 13 : 15, weight: 500, color: 'rgba(255,255,255,0.75)' });
  if (rk.status === 'loading') note('불러오는 중…');
  else if (rk.status === 'error') {
    note(rk.busy ? '요청이 많아요. 잠시 뒤 다시 해 주세요' : '랭킹을 불러오지 못했어요');   // busy: 서버 횟수 제한(429)
    addButton({ x: cx - 80, y: y + 44, w: 160, h: 42 }, '다시 시도', 'secondary', loadRanking);
  } else if (topic) drawSideTab(d, topic, y);
  else {
    const players = game.rankTab === 'players', ranked = players ? d.players : d.teams, lp = d.lastWeek?.player, lt = d.lastWeek?.team, champs = d.lastWeek?.champs ?? [];
    // 지난주 1위 줄. 지난주 1등 팀 표시가 있는 주(champs, 서버가 2026-12-01부터 준다, core CHAMP_FROM)는 '팀 1위' 앞에 같은 트로피를 그려 무슨 표시인지 알린다
    const lastWeek = () => {
      const head = `지난주 1위 ${lp ? `${lp.nick}${TOSS ? '' : `(${teamById(lp.team)?.short ?? ''})`} ${(lp.best ?? lp.total ?? 0).toLocaleString()}점` : '-'} · `, tail = `팀 1위 ${lt ? teamById(lt.team)?.short ?? lt.team : '-'}`;
      const st = { size: m ? 11 : 13, weight: 600, color: 'rgba(255,255,255,0.6)' };
      if (TOSS) { text(head.slice(0, -3), cx, y, st); return; }   // 토스판은 팀 1위·트로피 없이 사람 1위만
      if (!champs.length) { text(head + tail, cx, y, st); return; }
      ctx.font = font(st.size, st.weight);
      const ts = m ? 11 : 12, hw = ctx.measureText(head).width, lx = cx - (hw + ts + 3 + ctx.measureText(tail).width) / 2;
      text(head, lx, y, { ...st, align: 'left' });
      drawTrophy(lx + hw + ts / 2, y, ts);
      text(tail, lx + hw + ts + 3, y, { ...st, align: 'left' });
    };
    if (!ranked.length) {
      note('아직 이번 주 기록이 없어요. 한 판 쳐서 첫 줄에 올라 보세요');
      if (lp || lt) { y += m ? 52 : 58; lastWeek(); }   // 새 주 첫날에도 안내 글 아래에
    } else {
      // 팀 탭은 이번 주에 아무도 안 친 팀도 아래에 '참가 없음'으로 둔다(2026-11-23 팀 대항전, 팀 고르기 순서). 누르는 줄이 아니다
      const rows = players ? ranked : [...ranked, ...TEAM_IDS.filter((id) => !ranked.some((t) => t.team === id)).map((team) => ({ team, absent: true }))];
      const shown = rows.slice(0, 10), mine = players ? rows.find((p) => p.me) : rows.find((t) => t.team === d.myTeam?.team);
      if (mine && !shown.includes(mine)) shown.push(null, mine);   // 10위 밖이면 … 아래에 내 줄
      // 줄 사이 전체가 누르는 자리다(폰 36px. 전에는 28px라 빠듯했다). 로그인 안내가 있으면 그 위까지
      const step = m ? 36 : 34;
      y = beginScroll(rankList, game.rankTab, y - step / 2, view.h - (loggedIn() ? (m ? 124 : 134) : (m ? 158 : 168))) + step / 2;
      for (const row of shown) {
        if (!row) { text('…', cx, y, { size: 14, color: 'rgba(255,255,255,0.5)' }); y += step; continue; }
        const total = `${((players ? row.best : null) ?? row.total ?? 0).toLocaleString()}점`, r = { x: x0 - 8, y: y - step / 2, w: w + 16, h: step };   // 서버가 바뀌기 전이면 사람 점수도 total로 온다
        if (players) {
          drawRankRow(y, x0, w, [String(row.rank), row.team, row.nick, `${row.days}일`, total, titleById(row.title), row.champ], row.me);
          scrollButton(rankList, r, `랭킹 줄 ${row.rank}`, () => openRankLook(row));
        } else if (row.absent) {
          ctx.save(); ctx.globalAlpha = 0.45;
          drawRankRow(y, x0, w, ['-', row.team, teamById(row.team)?.name ?? row.team, '참가 없음', ''], false);
          ctx.restore();
        } else {
          drawRankRow(y, x0, w, [String(row.rank), row.team, teamById(row.team)?.name ?? row.team, `${row.players}명`, total, null, champs.includes(row.team)], row === mine);
          scrollButton(rankList, r, `팀 줄 ${row.team}`, () => { game.rankTeam = row.team; });
        }
        y += step;
      }
      let end = y - step / 2;
      if (lp || lt) { y += m ? 8 : 12; lastWeek(); end = y + 12; }
      endScroll(rankList, end, x0 + w + 12);
    }
  }
  if (!loggedIn()) addButton({ x: cx - 150, y: view.h - (m ? 152 : 162), w: 300, h: 30 }, topic ? `${LOGIN.cta} 편에 보탤 수 있어요 ›` : `${LOGIN.cta} 나도 올라가요 ›`, 'link', startKakaoLogin);
  text(UNOFFICIAL, cx, view.h - (m ? 112 : 122), { size: m ? 11 : 12, weight: 500, color: 'rgba(255,255,255,0.5)' });
  addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, '닫기', 'primary', closeRanking);
}

// 랭킹 '편' 탭(2026-11-30 편 가르기): 두 편 줄(앞선 편이 위. 편 색 점·이름·사람 수·평균, 3명이 안 되면 '모으는 중'), 승부 한 줄, 지난주 이긴 편(트로피).
// 편 줄을 누르면 편 창(drawRankSide). 내 편 줄은 금색
function drawSideTab(d, topic, y) {
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 40 : 560, x0 = cx - w / 2, sd = d.sides, step = m ? 40 : 38;
  const ready = sd.a.players >= SIDE_MIN && sd.b.players >= SIDE_MIN, sub = { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.7)' };
  y += step / 2;
  for (const side of sd.lead === 'b' ? ['b', 'a'] : ['a', 'b']) {
    const v = sd[side], s = topic[side], rank = !ready ? '-' : !sd.lead || sd.lead === side ? '1' : '2';
    drawRankRow(y, x0, w, [rank, { main: s.color, accent: 'rgba(255,255,255,0.45)' }, s.name, `${v.players}명`, v.players >= SIDE_MIN ? `평균 ${v.avg.toLocaleString()}점` : '모으는 중'], sd.mine === side);
    addButton({ x: x0 - 8, y: y - step / 2, w: w + 16, h: step }, `편 줄 ${side}`, 'none', () => { game.rankSide = side; });
    y += step;
  }
  const gap = ready && sd.lead ? Math.abs(sd.a.avg - sd.b.avg) : 0;
  const state = !ready ? `두 편 모두 ${SIDE_MIN}명 이상 모이면 승부가 나요` : !sd.lead ? '두 편 평균과 사람 수가 같아요'
    : gap ? `${topic[sd.lead].name} 편이 평균 ${gap.toLocaleString()}점 앞서는 중이에요` : `평균은 같고 ${topic[sd.lead].name} 편 사람이 더 많아요`;
  y += m ? 6 : 8;
  text(state, cx, y, { size: m ? 13 : 15, weight: 700 });
  y += m ? 28 : 32;
  // 지난주 이긴 편(서버 lastWeek.sides). 편 가르기 첫 주는 지난주가 없다
  const last = d.lastWeek?.sides, lastTopic = SIDE_TEXT[topicOn(addDay(d.week, -7))];
  if (!last || !lastTopic) { text('지난주 이긴 편 · 첫 주라 없어요', cx, y, sub); return; }
  if (!last.winner) { text(`지난주 ${lastTopic.q} · 승부가 안 났어요`, cx, y, sub); return; }
  const head = '지난주 이긴 편 ', tail = `${lastTopic[last.winner].name} · ${lastTopic.q}`, ts = m ? 12 : 13;
  ctx.font = font(sub.size, sub.weight);
  const hw = ctx.measureText(head).width, lx = cx - (hw + ts + 4 + ctx.measureText(tail).width) / 2;
  text(head, lx, y, { ...sub, align: 'left' });
  drawTrophy(lx + hw + ts / 2, y, ts);
  text(tail, lx + hw + ts + 4, y, { ...sub, align: 'left' });
}

// ===== 팀 창 =====
// 2026-11-06 사용자 '랭킹에서 팀 누르면 누구누구 속해 있는지 모달 띄워서 보여 주는 건 어때?': 팀 탭에서 팀 줄을 누르면 뜬다. 팀 점수는
// 팀원 최고 기록(2026-11-23부터 위 5명, 그 밖 줄은 흐리게)의 합이라서 누가 몇 점 보탰는지 보이게 한다. 위는 팀 색 띠(배지·이름·팀 순위·합계·인원), 아래는 개인 탭과 같은 팀원 줄(팀 안 순위·
// 닉네임·대표 칭호·친 날·이번 주 최고 기록)이고 내 줄은 금색이다. 팀원을 누르면 입은 모습, 뒤로 가면 팀 창 → 팀 탭.
// 처음에는 팀 점수에 보탠 몫을 막대·%로 그렸는데 뺐다(같은 날 사용자 '사람이 많아지면 1%·0.1%가 될 텐데 굳이').
// 팀원은 랭킹 서버가 보내는 상위 50명에서 골라서 서버는 그대로다. 그 밖 팀원은 이름을 몰라 '외 N명'으로 묶는다(팀 점수가 위 5명 합이 된 2026-11-23부터는
// 점수 합을 안 붙인다. 50위 밖 팀원이 위 5명에 드는 것은 50위 안 팀원이 5명이 안 될 때뿐이다)
// 내가 50위 밖이면 d.me로 내 줄을 붙인다(닉네임·모습·칭호는 이 기기 것). 다른 50위 밖 팀원이 있으면 팀 안 순위를 몰라 비운다(teamRank null)
function teamBoard(d, team) {
  const t = d.teams.find((x) => x.team === team);
  if (!t) return null;
  const pts = (p) => p.best ?? p.total ?? 0;   // 서버가 바뀌기 전이면 사람 점수도 total로 온다
  const list = d.players.filter((p) => p.team === team);
  if (d.me?.team === team && !list.some((p) => p.me)) list.push({ rank: d.me.rank, nick: settings.nick || '-', team, best: pts(d.me), days: d.me.days, me: true, look: wallet.look, title: myTitle(), tag: myTag(), outside: true });
  const rest = Math.max(0, t.players - list.length);
  let rank = 0;
  const rows = list.map((p, i) => {
    rank = i && pts(p) === pts(list[i - 1]) ? rank : i + 1;   // 같은 점수는 같은 순위
    return { ...p, pts: pts(p), teamRank: p.outside && rest ? null : rank };
  });
  return { t, rows, rest };
}
// 팀 창을 그린다. 그 팀이 랭킹에 없으면(다시 불러와 바뀌었으면) 팀 탭으로 돌아가고 false
function drawRankTeam() {
  const tb = game.ranking?.status === 'ok' ? teamBoard(game.ranking.data, game.rankTeam) : null;
  if (!tb) { game.rankTeam = null; return false; }
  dim(0.86);
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 40 : 560, x0 = cx - w / 2, { t, rows, rest } = tb, tm = teamById(t.team), main = tm?.main ?? '#24314a';
  // 팀 색 띠: 메뉴 내 정보 카드처럼 왼쪽이 팀 색이고, 팀 배지는 상의 색에 아래 소매 색 띠
  const band = { x: x0 - 8, y: view.h * (m ? 0.05 : 0.08), w: w + 16, h: m ? 72 : 84 }, bg = ctx.createLinearGradient(band.x, 0, band.x + band.w, 0);
  bg.addColorStop(0, hexAlpha(main, 0.7)); bg.addColorStop(0.6, 'rgba(20,26,40,0.9)'); bg.addColorStop(1, 'rgba(20,26,40,0.9)');
  roundRect(band.x, band.y, band.w, band.h, 16); ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke();
  const bs = m ? 44 : 52, bx = band.x + (m ? 12 : 16), by = band.y + (band.h - bs) / 2, tx = bx + bs + (m ? 12 : 16);
  ctx.save(); roundRect(bx, by, bs, bs, 12); ctx.fillStyle = main; ctx.fill(); ctx.clip();
  ctx.fillStyle = tm?.accent ?? '#f2c94c'; ctx.fillRect(bx, by + bs - 5, bs, 5); ctx.restore();
  text(tm?.short ?? '?', bx + bs / 2, by + bs / 2 - 1, { size: m ? 16 : 18, weight: 900 });
  text(tm?.name ?? t.team, tx, band.y + band.h * 0.37, { size: m ? 18 : 22, weight: 800, align: 'left' });
  text(`이번 주 ${t.rank}위 · ${t.total.toLocaleString()}점 · ${t.players}명`, tx, band.y + band.h * 0.67, { size: m ? 12 : 14, weight: 700, color: 'rgba(255,255,255,0.82)', align: 'left' });
  let y = band.y + band.h + (m ? 20 : 26);
  text(`팀원 위 ${TEAM_TOP}명의 최고 기록 합이 팀 점수예요 · 누르면 입은 모습`, cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  const step = m ? 44 : 40;   // 폰 줄은 44px(누르는 자리)
  y = beginScroll(rankList, `team:${t.team}`, y + (m ? 14 : 18), view.h - (m ? 124 : 134)) + step / 2;
  rows.forEach((p, i) => {   // 팀 점수에 안 든 6번째부터는 흐리게(누르면 입은 모습은 그대로)
    ctx.save(); if (i >= TEAM_TOP) ctx.globalAlpha = 0.5;
    drawRankRow(y, x0, w, [p.teamRank == null ? '-' : String(p.teamRank), p.team, p.nick, `${p.days}일`, `${p.pts.toLocaleString()}점`, titleById(p.title), p.champ], p.me);
    ctx.restore();
    scrollButton(rankList, { x: x0 - 8, y: y - step / 2, w: w + 16, h: step }, `팀원 줄 ${i + 1}`, () => openRankLook(p));
    y += step;
  });
  if (rest) { text(`외 ${rest}명`, cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.55)' }); y += step; }
  endScroll(rankList, y - step / 2, x0 + w + 12);
  text(UNOFFICIAL, cx, view.h - (m ? 112 : 122), { size: m ? 11 : 12, weight: 500, color: 'rgba(255,255,255,0.5)' });
  addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, '‹ 랭킹으로', 'primary', closeRanking);
  return true;
}

// ===== 편 창(2026-11-30 편 가르기) =====
// 랭킹 '편' 탭에서 편 줄을 누르면 뜬다. 위는 편 색 띠(배지·이름·평균·사람 수), 아래는 그 편을 고른 사람(서버가 보내는 위 50명 가운데. 편 안 순위·닉네임·
// 대표 칭호·친 날·이번 주 최고 기록)이고 내 줄은 금색이다. 편 점수는 고른 사람 모두의 평균이라 흐린 줄이 없다. 50위 밖 사람은 '외 N명'(팀 창과 같다).
// 내가 50위 밖이면 d.me로 내 줄을 붙인다. 사람을 누르면 입은 모습, 뒤로 가면 편 창 → 편 탭
function sideBoard(d, side) {
  const v = d.sides?.[side];
  if (!v) return null;
  const pts = (p) => p.best ?? p.total ?? 0;
  const list = d.players.filter((p) => p.side === side);
  if (d.sides.mine === side && d.me && !list.some((p) => p.me)) list.push({ rank: d.me.rank, nick: settings.nick || '-', team: d.me.team, best: pts(d.me), days: d.me.days, me: true, look: wallet.look, title: myTitle(), tag: myTag(), outside: true });
  const rest = Math.max(0, v.players - list.length);
  let rank = 0;
  const rows = list.map((p, i) => {
    rank = i && pts(p) === pts(list[i - 1]) ? rank : i + 1;   // 같은 점수는 같은 순위
    return { ...p, pts: pts(p), sideRank: p.outside && rest ? null : rank };
  });
  return { v, rows, rest };
}
// 편 창을 그린다. 그 편이 랭킹에 없으면(다시 불러와 편 가르기가 없는 주가 됐으면) 편 탭으로 돌아가고 false
function drawRankSide() {
  const d = game.ranking?.status === 'ok' ? game.ranking.data : null, topic = d && SIDE_TEXT[topicOn(d.week)], sb = topic ? sideBoard(d, game.rankSide) : null;
  if (!sb) { game.rankSide = null; return false; }
  dim(0.86);
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 40 : 560, x0 = cx - w / 2, { v, rows, rest } = sb, st = topic[game.rankSide], sd = d.sides;
  // 편 색 띠: 팀 창처럼 왼쪽이 편 색이고, 배지는 편 색에 편 이름
  const band = { x: x0 - 8, y: view.h * (m ? 0.05 : 0.08), w: w + 16, h: m ? 72 : 84 }, bg = ctx.createLinearGradient(band.x, 0, band.x + band.w, 0);
  bg.addColorStop(0, hexAlpha(st.color, 0.7)); bg.addColorStop(0.6, 'rgba(20,26,40,0.9)'); bg.addColorStop(1, 'rgba(20,26,40,0.9)');
  roundRect(band.x, band.y, band.w, band.h, 16); ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke();
  const bs = m ? 44 : 52, bx = band.x + (m ? 12 : 16), by = band.y + (band.h - bs) / 2, tx = bx + bs + (m ? 12 : 16);
  roundRect(bx, by, bs, bs, 12); ctx.fillStyle = st.color; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.stroke();
  text(st.name, bx + bs / 2, by + bs / 2 - 1, { size: st.name.length >= 3 ? (m ? 13 : 15) : (m ? 16 : 18), weight: 900, color: sideInk(st.color) });   // 3자는 44px 배지에 들어가게 작게
  text(`${st.name} 편`, tx, band.y + band.h * 0.37, { size: m ? 18 : 22, weight: 800, align: 'left' });
  const ready = sd.a.players >= SIDE_MIN && sd.b.players >= SIDE_MIN;
  text(v.players >= SIDE_MIN ? `평균 ${v.avg.toLocaleString()}점 · ${v.players}명${ready && sd.lead === game.rankSide ? ' · 앞서는 중' : ''}` : `사람 모으는 중 · ${v.players}명`, tx, band.y + band.h * 0.67, { size: m ? 12 : 14, weight: 700, color: 'rgba(255,255,255,0.82)', align: 'left' });
  let y = band.y + band.h + (m ? 20 : 26);
  text('고른 사람의 이번 주 최고 기록이에요 · 누르면 입은 모습', cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  const step = m ? 44 : 40;   // 폰 줄은 44px(누르는 자리)
  y = beginScroll(rankList, `side:${game.rankSide}`, y + (m ? 14 : 18), view.h - (m ? 124 : 134)) + step / 2;
  rows.forEach((p, i) => {
    drawRankRow(y, x0, w, [p.sideRank == null ? '-' : String(p.sideRank), p.team, p.nick, `${p.days}일`, `${p.pts.toLocaleString()}점`, titleById(p.title), p.champ], p.me);
    scrollButton(rankList, { x: x0 - 8, y: y - step / 2, w: w + 16, h: step }, `편 사람 줄 ${i + 1}`, () => openRankLook(p));
    y += step;
  });
  if (!rows.length) { text('아직 이번 주 기록이 있는 사람이 없어요', cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.55)' }); y += step; }
  if (rest) { text(`외 ${rest}명`, cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.55)' }); y += step; }
  endScroll(rankList, y - step / 2, x0 + w + 12);
  text(UNOFFICIAL, cx, view.h - (m ? 112 : 122), { size: m ? 11 : 12, weight: 500, color: 'rgba(255,255,255,0.5)' });
  addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, '‹ 랭킹으로', 'primary', closeRanking);
  return true;
}

// ===== 카카오 로그인 =====
// 로그인한 사람만 주간 랭킹에 오른다(2026-10-28 사용자 결정). 카카오 로그인 화면으로 가고 돌아오는 일은 infra/auth.js,
// 로그인 표와 서버 요청은 infra/api.js, 10구 도전 시드는 infra/seeds.js
// 토스판은 화면을 떠나지 않고 토스 익명 식별값으로 로그인한다(누른 단추가 만 14세 확인이다). 되면 계정을 맞추고 첫 판 시드를 받으며,
// 10구 앞 로그인 권유에서 눌렀으면 바로 그 판을 시작한다(카카오는 돌아오면 새로 연다)
function startKakaoLogin() {
  if (!TOSS) { goKakaoLogin(settings.playerId); return; }
  if (game.tossLogin) return;   // 기다리는 동안 또 누른 것
  game.tossLogin = true;
  tossLogin(settings.playerId).then(async (r) => {
    game.tossLogin = false;
    if (r !== 'ok') { toast(`${LOGIN.name}을 하지 못했어요. 잠시 뒤 다시 해 주세요`); return; }
    await syncAccount();
    prefetchSeed();
    if (game.state === 'loginPrompt') startDefault();
  });
}

// 카카오 로그인에서 돌아왔으면 로그인 표를 받고(infra/auth.js), 못 했으면 알린다
function loginReturned() {
  const back = readLoginReturn();
  if (back === 'canceled') toast('카카오 로그인을 취소했어요');
  else if (back === 'failed') toast(`${LOGIN.name}을 하지 못했어요. 잠시 뒤 다시 해 주세요`);
}

// 로그인 표로 계정을 확인하고 팀·닉네임을 맞춘다. 다른 기기에서 쓰던 계정이면 그 팀·닉네임으로 이어 가고,
// 새 계정이면 이 브라우저에서 고른 팀·닉네임을 올린다. 그다음 아직 못 올린 기록을 보낸다
async function syncAccount() {
  if (!auth.token) return;
  try {
    const res = await api('/me');
    if (res.status === 401) { logout('expired'); return; }
    if (!res.ok) return;
    const acct = await res.json();
    if (settings.playerId !== acct.playerId) { store.remove('accountBest'); store.remove('accountTitles'); store.remove('accountTitle'); store.remove('accountCounts'); store.remove('accountTag'); store.remove('accountMissions'); store.remove('giftRecent'); store.remove('side'); store.remove('sideAsked'); resetGiftInfo(); accountBestAt = 0; }   // 다른 계정의 값을 보이지 않게
    settings.playerId = acct.playerId; store.set('playerId', acct.playerId);
    setWallet(acct);
    setGiftInfo(acct);
    settleTitles(null, acct);
    settleMissions(null, acct);
    settleMySide(acct);
    let msg = LOGIN.done;
    if (store.get('profileDirty', 0) && teamById(settings.team)) await pushProfile();   // 지난번에 바꾼 팀을 못 적었으면 서버의 옛 팀으로 덮지 않고 다시 보낸다
    else if (teamById(acct.team)) {
      const nick = cleanNick(acct.nick);   // 규칙에 안 맞는 계정 닉네임(규칙이 생기기 전에 정한 것)은 받지 않고 이 브라우저 닉네임으로 고쳐 적는다
      if (acct.team !== settings.team || (nick && nick !== settings.nick)) msg = `이어서 해요 · ${teamById(acct.team).short} ${nick || settings.nick}`;
      saveTeamAndNick(acct.team, nick || settings.nick || defaultNick());
      if (acct.nick && !nick) await pushProfile();
      if (game.state === 'onboard' && game.onboard.next === 'over') closeOnboard();   // 끝 화면에서 팀을 고르는 중에 계정 팀을 받았다
    } else await pushProfile();
    if (auth.fresh) toast(msg);
    auth.fresh = false;
    await resendPending();
    await resendScenario();
  } catch { /* 네트워크 오류면 다음에 열 때 다시 맞춘다 */ }
}

// 팀·닉네임을 계정에도 적는다. 다른 기기에서 이어 가고, 랭킹의 이름이 바로 바뀐다
// 저장하지 못하면(네트워크·서버 오류) 알리고 이 브라우저에 표시해 둔다. 다음에 열 때 syncAccount가 서버의 옛 팀으로 덮지 않고 다시 보낸다.
// 전에는 조용히 넘어가서, 다음에 열면 팀이 옛 팀으로 돌아갔다(2026-10-30 '팀이 안 바뀐다' 제보)
async function pushProfile() {
  if (!auth.token || !teamReady()) return true;
  try {
    let res = await api('/me', { method: 'PUT', body: { nick: sendableNick(), team: settings.team } });
    if (res.status === 400 && (await res.json().catch(() => ({}))).error === 'bad_nick') res = await api('/me', { method: 'PUT', body: { nick: renameToDefault(), team: settings.team } });   // 서버 목록이 더 새것
    if (res.status === 401) { logout('expired'); return false; }
    if (!res.ok) throw new Error(`profile ${res.status}`);
    store.remove('profileDirty');
    return true;
  } catch {
    store.set('profileDirty', 1);
    toast('팀·닉네임을 서버에 저장하지 못했어요. 다음에 열 때 다시 저장할게요');
    return false;
  }
}

function logout(reason) {
  Object.assign(auth, { token: null, fresh: false });
  seedTicket.ready = null;   // 받아 둔 시드는 그 계정 것이다
  store.remove('session'); store.remove('accountBest'); store.remove('accountTitles'); store.remove('accountTitle'); store.remove('accountCounts'); store.remove('accountTag'); store.remove('accountMissions'); store.remove('giftRecent'); store.remove('side'); accountBestAt = 0;   // 메뉴 최고 기록·칭호는 다시 이 기기 값으로
  resetGiftInfo();
  resetWallet();   // 코인과 꾸미기는 계정에 남는다. 이 브라우저는 기본 모습으로
  toast(reason === 'expired' ? '로그인이 풀렸어요. 메뉴에서 다시 로그인해 주세요' : '로그아웃했어요');
}
onSeedExpired(() => logout('expired'));   // 시드를 받다가 로그인이 풀렸을 때(infra/seeds.js)

// 랭킹 기록 지우기: 서버의 점수와 계정을 지우고, 이 브라우저는 새 ID로 시작한다
async function deleteAccount() {
  try {
    const res = await api('/me', { method: 'DELETE' });
    if (!res.ok && res.status !== 401) throw new Error(`delete ${res.status}`);
    Object.assign(auth, { token: null, fresh: false });
    seedTicket.ready = null;
    ['session', 'pending', 'playerId', 'accountBest', 'accountTitles', 'accountTitle', 'accountCounts', 'accountTag', 'accountMissions', 'giftRecent', 'side', 'sideAsked'].forEach((k) => store.remove(k));
    resetWallet(); resetGiftInfo();
    settings.playerId = ensurePlayerId();
    goTitle();
    toast('랭킹 기록과 계정을 지웠어요');
  } catch { toast('지우지 못했어요. 잠시 뒤 다시 해 주세요'); }
}

// 로그인 안 한 사람이 시작 화면에서 10구 판을 시작하려고 하면 하루 한 번 카카오 로그인을 권한다(2026-10-29 사용자 요청).
// "나중에 하기"를 누르면 바로 시작하고 그날은 다시 묻지 않는다. 로그인하기 전에 친 판은 랭킹에 올리지 않는다(2026-10-30 사용자 결정)
const askLoginToday = () => !loggedIn() && store.get('loginLater', '') !== today();
const skipLogin = () => store.set('loginLater', today());
function drawLoginPrompt() {
  dim(0.82);
  const m = view.mobile, cx = view.w / 2, bw = m ? view.w - 64 : 320, sub = { size: m ? 11 : 12, weight: 500, color: 'rgba(255,255,255,0.55)' };
  let y = view.h * (m ? 0.26 : 0.28);
  text(LOGIN.ask, cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 38 : 46;
  ['로그인하면 이번 주 최고 기록이 주간 랭킹에 올라가요.', '다른 폰이나 브라우저에서도 이어서 해요.'].forEach((l) => {
    text(l, cx, y, { size: m ? 14 : 16, weight: 600, color: 'rgba(255,255,255,0.85)' });
    y += m ? 22 : 26;
  });
  y += m ? 16 : 20;
  addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, LOGIN.button, LOGIN.style, startKakaoLogin);
  y += 48 + (m ? 16 : 20);
  [KAKAO_NOTE, ...AGE_NOTE].forEach((l, i) => text(l, cx, y + i * (m ? 16 : 18), sub));
  y += 2 * (m ? 16 : 18);
  addButton({ x: cx - 80, y: y + 10, w: 160, h: 36 }, '나중에 하기', 'link', () => { skipLogin(); startDefault(); });
  text('로그인하기 전에 친 판은 랭킹에 안 올라가요', cx, y + 64, sub);
  privacyLink({ x: cx - bw / 2, y: y + 83, w: bw, h: 30 }, m ? 13 : 14);
}

// 내 계정(로그인했을 때) 또는 카카오 로그인 안내(안 했을 때). 개인정보 안내도 여기 둔다
// (2026-11-17 사용자: 선물 찾기, 이용 통계(worker/src/stats.js), 도전장 주소(game/duel.js)에 실리는 값을 더했다. 2026-11-18 사용자: 오류 종류를 세고,
// 처리방침(privacy.html)에 맞춰 1줄(회원번호를 바꾼 값)과 5줄(복구용 기록 7일)을 고쳤다. 로그인 안 했으면 카카오 단추 아래에 14세 안내를 먼저 둔다.
// 2026-11-23 사용자: 첫 주 숫자(infra/stats.js, 11-30부터)를 3줄에, 모르는 사람과 대결(12-01부터)을 2줄에 '대결' 한 낱말로 더했다(날짜까지 넣으면 글꼴이 넓은 320×460 폰에서 한 줄 더 꺾여 처리방침 링크가 밀렸다, 2026-11-24 CI). 다 적은 목록은 아래 처리방침 링크에 있고,
// 줄이 늘면 320×460에서 닫기가 밀린다). 2026-11-30 사용자: 편 가르기(12-14부터)에서 고른 편을 2줄에 '편' 한 낱말로 더했다(토스판의 1줄은 토스 빌드에서 바꾼다)
const PRIVACY = [
  `${TOSS ? '토스에서는 익명 식별값만' : '카카오에서는 회원번호만'} 받아 비밀 키로 바꾼 값만 저장해요.`,
  '닉네임·팀·편·점수는 랭킹·대결·선물 찾기와 칭호·코인·미션에만 써요.',
  '판 수·스윙 수, 오류 종류, 처음 온 날 들어온 길과 어디까지 쳤는지(11월 30일부터) 같은 이용 통계는 기기에 만든 무작위 번호로만 보내고, 계정이나 닉네임과는 잇지 않아요.',
  '도전장 주소에는 보낸 사람의 닉네임·팀·점수가 실려요.',
  '랭킹 기록 지우기를 누르면 서버의 계정과 기록을 바로 지워요. 복구용 기록은 7일 뒤 사라져요.',
];
function openAccount() { Object.assign(game, { state: 'account', account: { confirm: false } }); }
function drawAccount() {
  dim(0.86);
  const m = view.mobile, cx = view.w / 2, bw = m ? view.w - 64 : 320, ac = game.account, t = teamById(settings.team);
  const lines = (loggedIn() ? [LOGIN.on, t ? `${t.name} · ${settings.nick}` : ''] : ['로그인하면 이번 주 랭킹에 올라가고,', '다른 폰이나 브라우저에서도 이어서 해요']).filter(Boolean);
  ctx.font = font(m ? 11 : 13, 500);   // 화면보다 긴 문장은 띄어쓰기 자리에서 나눈다(wrapWords는 지금 글꼴로 잰다)
  const notes = [...(loggedIn() ? [] : AGE_NOTE), ...PRIVACY].flatMap((l) => wrapWords(l, m ? view.w - 40 : 520));
  const block = !loggedIn() ? 60 : !ac.confirm ? 120 : (m ? 24 : 28) + 60;
  // 제목 가운데부터 맨 아래 줄(처리방침·닫기) 끝까지. 낮은 폰(아이폰 SE 1세대 사파리 320×460)은 제목을 올려 닫기까지 화면에 넣고, 그래도 모자라면
  // (글꼴이 넓어 안내가 더 여러 줄로 나뉜 기기) 안내 줄 간격을 14px까지 좁힌다
  const fixed = (m ? 36 : 44) + lines.length * (m ? 22 : 26) + (m ? 12 : 16) + block + (m ? 8 : 12) + 44, top = m ? 26 : 32;
  const lh = clamp((view.h - 8 - top - fixed) / Math.max(1, notes.length), m ? 14 : 17, m ? 18 : 21), tall = fixed + notes.length * lh;
  let y = Math.max(top, Math.min(view.h * (m ? 0.16 : 0.2), view.h - 8 - tall));
  text(loggedIn() ? '내 계정' : LOGIN.name, cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 36 : 44;
  lines.forEach((l) => { text(l, cx, y, { size: m ? 14 : 16, weight: 600, color: 'rgba(255,255,255,0.85)' }); y += m ? 22 : 26; });
  y += m ? 12 : 16;
  if (!loggedIn()) {
    addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, LOGIN.button, LOGIN.style, startKakaoLogin);
    y += 60;
  } else if (!ac.confirm) {
    addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, '로그아웃', 'secondary', () => { logout(); goTitle(); });
    addButton({ x: cx - bw / 2, y: y + 60, w: bw, h: 48 }, '랭킹 기록 지우기', 'secondary', () => { ac.confirm = true; });
    y += 120;
  } else {
    text('이번 주와 지난 기록, 계정을 모두 지워요. 되돌릴 수 없어요.', cx, y + 4, { size: m ? 12 : 14, weight: 600, color: '#ffb4b4' });
    const [a, b] = rowRects(cx, y + (m ? 24 : 28), bw, 48, 2);
    addButton(a, '지우기', 'danger', deleteAccount);
    addButton(b, '취소', 'secondary', () => { ac.confirm = false; });
    y += (m ? 24 : 28) + 60;
  }
  y += m ? 8 : 12;
  notes.forEach((l) => { text(l, cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' }); y += lh; });
  const [policy, close] = rowRects(cx, y + 8, Math.min(bw, 300), 36, 2);   // 처리방침 링크와 닫기를 한 줄에
  privacyLink(policy, m ? 13 : 14);
  addButton(close, '닫기', 'link', goTitle);
}

// ===== 상점과 내 물건 =====
// 판마다 점수의 1/100을 코인으로 받아 배트·헬멧·장갑·신발·유니폼·등번호·공 꼬리·타격음을 꾸민다(오늘의 10구 첫 판 2배는 오늘의 10구와 함께 없앴다)
// (2026-10-29 사용자 결정). 코인과 물건은 로그인한 사람만 서버에 남고, 가격은 서버(worker/src/shop.js)가 정한다.
// 물건 id·종류·가격은 core/catalog.js(랭킹 서버와 같이 쓴다)에 있고, 여기는 이름과 색·모양이다. 가격 0은 처음부터 가진 기본 물건이다
const SLOT_NAMES = { bat: '배트', helmet: '헬멧', glove: '장갑', shoe: '신발', uniform: '유니폼', number: '등번호', trail: '공 꼬리', sound: '타격음', celebrate: '세리머니' };
const SHOP_SLOTS = SLOTS.map((slot) => [slot, SLOT_NAMES[slot]]);
const ITEM_LOOKS = {
  'bat-wood': { name: '원목', colors: { bat: '#c8955a', batEnd: '#8a5e32' } },
  'bat-maple': { name: '메이플', colors: { bat: '#e6c590', batEnd: '#b38952' } },
  'bat-black': { name: '검정', colors: { bat: '#2a2c33', batEnd: '#121317' } },
  'bat-red': { name: '빨강', colors: { bat: '#c8202c', batEnd: '#7d0f17' } },
  'bat-blue': { name: '파랑', colors: { bat: '#2457c5', batEnd: '#142f6e' } },
  'bat-silver': { name: '알루미늄', colors: { bat: '#cfd4dc', batEnd: '#8d939d' } },
  'bat-gold': { name: '금색', colors: { bat: '#eebf2c', batEnd: '#a67c0d' } },
  // 2026-10-30 사용자 요청으로 더한 물건. fx는 색만 바꾸는 물건과 달리 따로 그리는 모양·효과(drawBat·drawHelmet·drawShoe)
  'bat-fire': { name: '불꽃', colors: { bat: '#3a1a10', batEnd: '#b8401a' }, fx: 'fire' },
  'bat-lightning': { name: '번개', colors: { bat: '#262a66', batEnd: '#4b56c9' }, fx: 'lightning' },
  'bat-ice': { name: '얼음', colors: { bat: '#e4f6fc', batEnd: '#86cde9' }, fx: 'ice' },
  'bat-hammer': { name: '뿅망치', colors: { bat: '#f2c94c', batEnd: '#e0393e' }, fx: 'hammer' },
  'bat-leek': { name: '대파', colors: { bat: '#f1efdc', batEnd: '#3f9b3a' }, fx: 'leek' },
  // 2026-11-03 사용자 요청 '고가로 퀄리티 있게'로 더한 고가 물건(1,500~6,000코인). 움직이는 효과를 따로 그린다
  'bat-beam': { name: '광선', colors: { bat: '#eafcff', batEnd: '#38c8ff' }, fx: 'beam' },
  'bat-diamond': { name: '다이아몬드', colors: { bat: '#e4f7ff', batEnd: '#9edcf6' }, fx: 'diamond' },
  // 2026-11-10 사용자 요청 '상점 아이템 추가'로 더한 물건(보통 값 12개·비싼 것 4개, 가격은 오른쪽 칸 제안)
  'bat-baguette': { name: '바게트', colors: { bat: '#e7ae62', batEnd: '#b8722c' }, fx: 'baguette' },
  'bat-rainbow': { name: '무지개', colors: { bat: '#ff5d5d', batEnd: '#7b5cff' }, fx: 'rainbow' },
  'bat-phoenix': { name: '불사조', colors: { bat: '#4a0d06', batEnd: '#ff9a2a' }, fx: 'phoenix' },
  // 2026-11-12 더한 물건(13개, 사용자가 왼쪽 칸 후보에서 모두 고름. 값도 후보 그대로)
  'bat-choco': { name: '초코 막대', colors: { bat: '#5b3421', batEnd: '#3b2114' }, fx: 'choco' },
  'helmet-team': { name: '팀 색' },
  'helmet-black': { name: '검정 무광', colors: { helmet: '#202227' } },
  'helmet-white': { name: '흰색', colors: { helmet: '#eceef2' } },
  'helmet-chrome': { name: '크롬 은색', colors: { helmet: '#bfc7d3' } },
  'helmet-gold': { name: '금색', colors: { helmet: '#e3b322' } },
  'helmet-turtle': { name: '거북이', colors: { helmet: '#3f8a4a' }, fx: 'turtle' },
  'helmet-rabbit': { name: '토끼', colors: { helmet: '#f3f0f2' }, fx: 'rabbit' },
  'helmet-bear': { name: '곰', colors: { helmet: '#7a4e2d' }, fx: 'bear' },
  'helmet-tiger': { name: '호랑이', colors: { helmet: '#e8892b' }, fx: 'tiger' },
  'helmet-lion': { name: '사자', colors: { helmet: '#e2b04c' }, fx: 'lion' },
  'helmet-dino': { name: '공룡', colors: { helmet: '#5fae4e' }, fx: 'dino' },
  'helmet-crown': { name: '왕관', fx: 'crown' },
  'helmet-astro': { name: '우주인', colors: { helmet: '#f2f4f8' }, fx: 'astro' },
  'helmet-panda': { name: '판다', colors: { helmet: '#f3f2ee' }, fx: 'panda' },
  'helmet-cat': { name: '고양이', colors: { helmet: '#f1b465' }, fx: 'cat' },
  'helmet-halo': { name: '천사', fx: 'halo' },
  'helmet-penguin': { name: '펭귄', colors: { helmet: '#23262d' }, fx: 'penguin' },
  'glove-white': { name: '흰색', colors: { glove: '#e9e9ec' } },
  'glove-black': { name: '검정', colors: { glove: '#25272d' } },
  'glove-red': { name: '빨강', colors: { glove: '#d3232f' } },
  'glove-blue': { name: '파랑', colors: { glove: '#2a5bd0' } },
  'glove-neon': { name: '형광 노랑', colors: { glove: '#d8f53a' } },
  'glove-gold': { name: '금색', colors: { glove: '#e3b322' } },
  'glove-leopard': { name: '호피', colors: { glove: '#dca24c' }, fx: 'leopard' },
  'glove-fire': { name: '불꽃', colors: { glove: '#c8361c' }, fx: 'fire' },
  'glove-catpaw': { name: '고양이 발', colors: { glove: '#f0a24a' }, fx: 'catpaw' },
  'glove-bearpaw': { name: '곰 발바닥', colors: { glove: '#7a4e2d' }, fx: 'bearpaw' },
  'glove-silver': { name: '은빛', colors: { glove: '#bcc3cd' } },
  'shoe-black': { name: '검정', colors: { shoe: '#121418' } },
  'shoe-white': { name: '흰색', colors: { shoe: '#eef0f3' } },
  'shoe-red': { name: '빨강', colors: { shoe: '#c81e2b' } },
  'shoe-neon': { name: '형광 초록', colors: { shoe: '#3be86c' } },
  'shoe-gold': { name: '금색', colors: { shoe: '#e3b322' } },
  'shoe-bear': { name: '곰 발', colors: { shoe: '#7a4e2d' }, fx: 'bear' },
  'shoe-tiger': { name: '호랑이 발', colors: { shoe: '#e8892b' }, fx: 'tiger' },
  'shoe-rabbit': { name: '토끼 슬리퍼', colors: { shoe: '#f3f0f2' }, fx: 'rabbit' },
  'shoe-dino': { name: '공룡 발', colors: { shoe: '#5fae4e' }, fx: 'dino' },
  'shoe-duck': { name: '오리발', colors: { shoe: '#f39a1e' }, fx: 'duck' },
  'shoe-rocket': { name: '로켓 부츠', colors: { shoe: '#dfe3ea' }, fx: 'rocket' },
  'shoe-bolt': { name: '번개 운동화', colors: { shoe: '#27304a' }, fx: 'bolt' },
  'shoe-cat': { name: '고양이', colors: { shoe: '#f1b465' }, fx: 'cat' },
  'shoe-panda': { name: '판다', colors: { shoe: '#f3f2ee' }, fx: 'panda' },
  'uniform-team': { name: '팀 색' },   // 유니폼 스타일을 바꿔도 소매·스타킹은 팀 색(팀 대항 랭킹이라)
  'uniform-home': { name: '홈(흰색)', colors: { jersey: '#eceef2', shade: '#c4c9d3', pants: '#eceef2', pantsShade: '#c4c9d3' } },
  'uniform-away': { name: '원정(회색)', colors: { jersey: '#9097a4', shade: '#717885', pants: '#9aa1ad', pantsShade: '#7b828e' } },
  'uniform-alt': { name: '얼터(검정)', colors: { jersey: '#1d2026', shade: '#121418', pants: '#dcdfe5', pantsShade: '#b4b9c2' } },
  'uniform-legend': { name: '금장', colors: { jersey: '#17191f', shade: '#0d0e12', pants: '#17191f', pantsShade: '#0d0e12' }, fx: 'legend' },
  'uniform-neon': { name: '네온', colors: { jersey: '#111628', shade: '#090c18', pants: '#111628', pantsShade: '#090c18' }, fx: 'neon' },
  'uniform-stripe': { name: '줄무늬', colors: { jersey: '#eff1f4', shade: '#c5c9d2', pants: '#eff1f4', pantsShade: '#c5c9d2' }, fx: 'stripe' },
  'uniform-retro': { name: '올드', colors: { jersey: '#ece0c2', shade: '#c6b894', pants: '#ece0c2', pantsShade: '#c6b894' }, fx: 'retro' },
  'uniform-rainbow': { name: '무지개', colors: { jersey: '#f2f2f6', shade: '#c8c9d2', pants: '#f2f2f6', pantsShade: '#c8c9d2' }, fx: 'rainbow' },
  'uniform-check': { name: '체크', colors: { jersey: '#c4262f', shade: '#941b23', pants: '#202227', pantsShade: '#131418' }, fx: 'check' },   // 체크 상의에 검정 바지
  'uniform-flower': { name: '꽃무늬', colors: { jersey: '#1e94b9', shade: '#16708e', pants: '#eee9dd', pantsShade: '#cbc4b3' }, fx: 'flower' },   // 하와이 셔츠에 밝은 바지
  'uniform-galaxy': { name: '은하수', colors: { jersey: '#10163a', shade: '#0a0e27', pants: '#10163a', pantsShade: '#0a0e27' }, fx: 'galaxy' },
  'number-none': { name: '없음' },
  'number-on': { name: '등번호 달기' },
  'trail-none': { name: '없음' },
  'trail-fire': { name: '불꽃' },
  'trail-rainbow': { name: '무지개' },
  'trail-lightning': { name: '번개' },
  'trail-heart': { name: '하트' },
  'trail-star': { name: '별' },
  'trail-comet': { name: '혜성' },
  'trail-dragon': { name: '용' },
  'trail-note': { name: '음표' },
  'trail-blossom': { name: '벚꽃' },
  'trail-golddragon': { name: '황금 용' },
  'trail-maple': { name: '단풍' },
  'trail-snow': { name: '눈송이' },
  'sound-wood': { name: "나무 '딱'" },
  'sound-metal': { name: "알루미늄 '깡'" },
  'sound-toy': { name: "장난감 '뿅'" },
  'sound-bomb': { name: "폭탄 '쾅'" },
  'sound-laser': { name: "레이저 '퓽'" },
  'sound-bell': { name: "종 '댕'" },
  'sound-drum': { name: "북 '둥'" },
  'sound-thunder': { name: "천둥 '콰광'" },
  'sound-8bit': { name: "8비트 '띠링'" },
  'sound-duck': { name: "오리 '꽥'" },
  'sound-cat': { name: "고양이 '냥'" },
  // 2026-11-23 더한 물건(사용자가 F 칸 시안에서 고름): 잘 팔리는 종류 보강·세트 채우기·겨울 한정(산타 썰매는 겨울 레전드)
  'bat-scratcher': { name: '효자손', colors: { bat: '#d8b27a', batEnd: '#b08446' }, fx: 'scratcher' },
  'bat-mackerel': { name: '고등어', colors: { bat: '#2f5f7e', batEnd: '#dfe6ea' }, fx: 'mackerel' },
  'bat-umbrella': { name: '우산', colors: { bat: '#e8443a', batEnd: '#3a2a20' }, fx: 'umbrella' },
  'bat-guitar': { name: '기타', colors: { bat: '#2a1a10', batEnd: '#e0913c' }, fx: 'guitar' },
  'trail-paw': { name: '고양이 발자국' },
  'trail-coin': { name: '코인 비' },
  'trail-bubble': { name: '비눗방울' },
  'trail-plane': { name: '종이비행기' },
  'sound-dog': { name: "강아지 '멍'" },
  'sound-frog': { name: "개구리 '개굴'" },
  'sound-gong': { name: "징 '지잉'" },
  'sound-clap': { name: "박수 '짝짝'" },
  'glove-pandapaw': { name: '판다 발', colors: { glove: '#f3f2ee' }, fx: 'pandapaw' },
  'glove-rabbitpaw': { name: '토끼 발', colors: { glove: '#f6eef0' }, fx: 'rabbitpaw' },
  'glove-dinoclaw': { name: '공룡 발톱', colors: { glove: '#5fae4e' }, fx: 'dinoclaw' },
  'glove-tigerpaw': { name: '호랑이 발', colors: { glove: '#e8892b' }, fx: 'tigerpaw' },
  'shoe-penguin': { name: '펭귄', colors: { shoe: '#23262d' }, fx: 'penguin' },
  'helmet-santa': { name: '산타 모자', colors: { helmet: '#d42a32' }, fx: 'santa' },
  'helmet-rudolph': { name: '루돌프 뿔', fx: 'rudolph' },
  'bat-bungeo': { name: '붕어빵', colors: { bat: '#d9963f', batEnd: '#b86f24' }, fx: 'bungeo' },
  'glove-mitten': { name: '벙어리장갑', colors: { glove: '#c8242f' }, fx: 'mitten' },
  'shoe-furboot': { name: '털부츠', colors: { shoe: '#b98a5a' }, fx: 'furboot' },
  'uniform-santa': { name: '산타 옷', colors: { jersey: '#cf2430', shade: '#951820', pants: '#cf2430', pantsShade: '#951820', belt: '#17181c' }, fx: 'santa' },
  'trail-gift': { name: '선물 상자' },
  'sound-jingle': { name: "징글벨 '찰랑'" },
  'trail-sleigh': { name: '산타 썰매' },
  // 2026-11-23 홈런 세리머니(sim/celebrate.js). 홈런을 치면 타석에서 하고 베이스를 돈다
  'celebrate-none': { name: '없음' },
  'celebrate-batflip': { name: '빠던' },
  'celebrate-skyflip': { name: '하늘 빠던' },
  'celebrate-shoulder': { name: '배트 메고 걷기' },
  'celebrate-banzai': { name: '만세' },
  'celebrate-point': { name: '예고 홈런' },
  'celebrate-heart': { name: '손 하트' },
  'celebrate-bow': { name: '꾸벅 인사' },
  'celebrate-dance': { name: '춤' },
  'celebrate-flip': { name: '공중제비' },
};
const SHOP_ITEMS = ITEMS.map((it) => ({ ...it, ...ITEM_LOOKS[it.id] }));
const shopItem = (id) => SHOP_ITEMS.find((i) => i.id === id) ?? null;
const DEFAULT_LOOK = Object.fromEntries(SHOP_SLOTS.map(([slot]) => [slot, SHOP_ITEMS.find((i) => i.slot === slot && i.price === 0).id]));

// 착용 상태를 정리한다(서버의 lookOf와 같은 규칙). 이 브라우저에도 남겨서 다음에 열 때 서버 답이 오기 전에도 그 모습으로 그린다
function cleanLook(v) {
  const look = { ...DEFAULT_LOOK };
  for (const [slot] of SHOP_SLOTS) { const it = shopItem(v?.[slot]); if (it && it.slot === slot) look[slot] = it.id; }
  if (look.number === 'number-on' && Number.isInteger(v?.no) && v.no >= 0 && v.no <= 99) look.no = v.no;
  else look.number = 'number-none';
  return look;
}
const wallet = { coins: null, owned: [], look: cleanLook(store.get('look', null)) };   // coins가 null이면 모른다(로그인 안 함)
function setWallet(w) {
  if (typeof w?.coins === 'number') wallet.coins = w.coins;
  if (Array.isArray(w?.owned)) wallet.owned = w.owned;
  if (w?.look) { wallet.look = cleanLook(w.look); store.set('look', wallet.look); }
}
function resetWallet() { Object.assign(wallet, { coins: null, owned: [], look: { ...DEFAULT_LOOK } }); store.remove('look'); }
const owns = (id) => shopItem(id)?.price === 0 || wallet.owned.includes(id);
const wearing = (it) => wallet.look[it.slot] === it.id;

// 지금 그릴 모습. 상점에서 고르는 중이면 그 물건을 미리 입힌다
// 다른 사람 모습을 그리는 동안만 { look, team }(랭킹에서 사람을 누를 때). 타자 그리기가 모두 currentLook()·batterColors()를 거쳐서 이것만 바꾸면 된다
let lookOverride = null;
function currentLook() {
  if (lookOverride) return lookOverride.look;
  const sh = game.shop, it = game.state === 'shop' && sh?.sel ? shopItem(sh.sel) : null;
  if (!it) return wallet.look;
  const look = { ...wallet.look, [it.slot]: it.id };
  if (it.id === 'number-on') look.no = sh.no;
  return look;
}

// 팀 색 바탕 위에 유니폼 스타일과 배트·헬멧·장갑·신발 색을 덮는다. 유니폼 스타일은 소매·스타킹을 팀 색으로 둔다
function lookPalette(base, t, look) {
  const c = { ...base }, u = shopItem(look.uniform)?.colors;
  if (u) Object.assign(c, u, t ? { accent: t.main, sleeve: t.main } : {});   // 상점 유니폼도 소매·양말은 팀 색
  for (const slot of ['bat', 'helmet', 'glove', 'shoe']) Object.assign(c, shopItem(look[slot])?.colors ?? {});
  return c;
}

// 등번호: 몸통 등 쪽 점에 그리고, 등이 카메라를 향한 만큼만 보인다. 칠 준비 자세에서는 등이 3루 쪽이라 안 보이고,
// 스윙하면 몸이 돌아 보인다. 등 쪽으로 기울어진 만큼 가로로 줄여서 몸에 붙은 것처럼 보이게 한다
const isLight = (hex) => { const n = parseInt(String(hex).slice(1), 16); return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) > 160; };
// 등번호 자리와 크기. 등 가운데 아래(팔에 덜 가린다)에 키 0.26m로 두고, 숫자 폭이 그 높이의 등 폭(몸이 돌면 좁아 보인다)의
// 78%(한 자리는 50%)를 넘지 않게 가로로 줄인다. 전에는 키 0.3m에 폭을 안 봐서 두 자리면 등 밖으로 넘쳤다(2026-10-29 사용자 제보)
function backNumberFit(k, P, str) {
  const fc = k.facing(k.shTurn), lc = k.left(k.shTurn), at = V.add(k.chest, [-fc[0] * 0.14, -0.2, -fc[2] * 0.14]), q = P(at);
  if (!q) return null;
  const sd = k.world ? 1 : batSide(), wx = k.world ? at[0] : sd * (at[0] + batterShift()), d = [cam.x - wx, cam.y - at[1], cam.z - at[2]], len = V.len(d);
  const vis = (sd * -fc[0] * d[0] - fc[2] * d[2]) / len;   // 등 방향과 카메라 방향이 얼마나 같은지(0~1). 주자(화면 기준 좌표)는 뒤집지 않는다
  if (vis <= 0.2) return null;
  const a = P(V.add(at, V.mul(lc, 0.17))), b = P(V.add(at, V.mul(lc, -0.17)));   // 그 높이의 등 양 끝(상의 폭 0.34m, drawBatterFigure의 몸통 단면)
  if (!a || !b) return null;
  const size = Math.max(10, 0.26 * q.s), backW = Math.abs(a.x - b.x);
  ctx.font = font(size, 900);
  const textW = ctx.measureText(str).width;
  return { x: (a.x + b.x) / 2, y: q.y, s: q.s, size, backW, textW, sx: Math.min(vis, backW * (str.length > 1 ? 0.78 : 0.5) / textW) };
}

// 테스트용: 스윙 뒤 tau초 자세에서 등번호 no가 차지하는 자리와 등 폭
const backNumberBox = (no, tau) => backNumberFit(batterSkeleton(tau), batterPoint, String(no));

function drawBackNumber(k, P, col, jersey) {
  const look = currentLook();
  if (look.number !== 'number-on' || !Number.isInteger(look.no)) return;
  const str = String(look.no), fit = backNumberFit(k, P, str);
  if (!fit) return;
  const ufx = fxOf(look.uniform), light = ufx !== 'rainbow' && ufx !== 'galaxy' && isLight(col('jersey')), t = teamById(settings.team);   // 무지개·은하수 상의는 그러데이션이라 흰 글자
  ctx.save();
  if (jersey && smoothPath(jersey)) ctx.clip();   // 상의 밖으로는 그리지 않는다
  ctx.translate(fit.x, fit.y); ctx.scale(fit.sx, 1);
  ctx.font = font(fit.size, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, 0.022 * fit.s);
  const h = fit.size / 2;
  if (ufx === 'legend') {   // 금장: 짙은 테두리 위에 위가 밝은 금(가운데에 비친 띠). 2.6초마다 빛 한 줄기가 비스듬히 훑고 지나간다(글자 모양에만 칠해진다)
    ctx.strokeStyle = GOLD.edge; ctx.strokeText(str, 0, 0);
    ctx.fillStyle = gradientAlong({ x: 0, y: -h }, { x: 0, y: h }, [[0, GOLD.light], [0.48, GOLD.mid], [0.52, GOLD.deep], [1, GOLD.mid]]); ctx.fillText(str, 0, 0);
    const u = (fxTime() / 2.6 % 1) * 1.6 - 0.3, wd = fit.textW / 2;
    if (u > 0.12 && u < 0.88) { ctx.fillStyle = gradientAlong({ x: -wd, y: -h }, { x: wd, y: h }, [[u - 0.12, 'rgba(255,250,225,0)'], [u, 'rgba(255,250,225,0.85)'], [u + 0.12, 'rgba(255,250,225,0)']]); ctx.fillText(str, 0, 0); }
  } else if (ufx === 'neon') {   // 네온: 청록 번짐 테두리 위에 하얀 글자, 유니폼과 같이 숨 쉰다
    const k = neonBreath(), [r, g, b] = NEON.cyan;
    ctx.lineWidth = Math.max(4, 0.05 * fit.s); ctx.strokeStyle = `rgba(${r},${g},${b},${(0.12 + 0.14 * k).toFixed(3)})`; ctx.strokeText(str, 0, 0);
    ctx.lineWidth = Math.max(2, 0.02 * fit.s); ctx.strokeStyle = `rgba(${r},${g},${b},${(0.6 + 0.4 * k).toFixed(3)})`; ctx.strokeText(str, 0, 0);
    ctx.fillStyle = '#f2feff'; ctx.fillText(str, 0, 0);
  } else {
    ctx.strokeStyle = light ? '#ffffff' : 'rgba(0,0,0,0.55)'; ctx.strokeText(str, 0, 0);
    ctx.fillStyle = light ? (t ? t.main : '#1b1d24') : '#ffffff'; ctx.fillText(str, 0, 0);
  }
  ctx.restore();
}

// 공 꼬리: 날아가는 공의 지난 0.26초 자리를 점으로 잇는다. flightPos는 시간만으로 자리를 정해서 따로 기록할 필요가 없다.
// 하트·별은 하나 건너 하나씩 그려야 모양이 겹치지 않고, 번개는 그 자리들을 지그재그로 잇는다
function drawTrailDots(pts, kind, radiusOf) {
  if (fancyTrail(kind)) { drawFancyIcon(pts, kind, radiusOf); return; }   // 상점 칸의 견본(혜성·용)
  if (camMoved()) {   // 따라가는 카메라: 카메라 2m 안의 점은 빼고 크기에 상한을 둔다(바로 뒤에서 보면 100px 넘는 덩어리가 됐다)
    const cap = Math.max(6, view.h * 0.012), minS = view.f / 2, r0 = radiusOf;
    pts = pts.filter((q) => !(q.s >= minS)); radiusOf = (q) => Math.min(cap, r0(q));
  }
  if (kind === 'trail-lightning') { drawBoltTrail(pts, radiusOf); return; }
  const t = fxTime();
  if (PRETTY_TRAILS.includes(kind)) { drawPrettyTrail(pts, kind, radiusOf, t); return; }
  pts.forEach((q, i) => {
    const k = 1 - i / pts.length;   // 공에 가까울수록 크고 진하다
    if (kind === 'trail-heart' || kind === 'trail-star') {
      if (i % 2) return;
      const r = radiusOf(q) * (0.35 + 0.65 * k);
      if (kind === 'trail-heart') drawHeart(q.x, q.y, r * 1.2, `rgba(255,${i % 4 ? 120 : 70},${i % 4 ? 170 : 120},${(0.9 * k).toFixed(2)})`);
      else drawStar(q.x, q.y, r * 1.5, t * 3 + i, i % 4 ? `rgba(255,255,255,${(0.9 * k).toFixed(2)})` : `rgba(255,214,70,${(0.95 * k).toFixed(2)})`);
      return;
    }
    ctx.beginPath(); ctx.arc(q.x, q.y, radiusOf(q) * (0.35 + 0.65 * k), 0, Math.PI * 2);
    ctx.fillStyle = kind === 'trail-rainbow'
      ? `hsla(${Math.round(i * 30 + performance.now() / 5) % 360}, 95%, 62%, ${(0.8 * k).toFixed(2)})`
      : `rgba(255, ${Math.round(70 + 160 * k)}, ${Math.round(40 * k)}, ${(0.85 * k).toFixed(2)})`;
    ctx.fill();
  });
}
// 음표·벚꽃 꼬리(2026-11-10): 음표는 ♪ 모양(기운 머리·기둥·깃발)이 하나 건너 하나씩 흰빛·노랑·하늘색으로 흔들리며 남는다.
// 벚꽃은 셋에 하나는 다섯 잎 꽃이 돌며 남고, 나머지는 잎 하나가 뒤집히듯 팔랑이며 옆으로 흩어지고 뒤로 떨어진다(오래된 자리일수록 멀리)
const NOTE_COLORS = ['#ffffff', '#ffe36b', '#8fe3ff'], BLOSSOM = { petal: ['#ffc4d6', '#ff9fbf'], flower: '#ffb3ca', heart: '#fff0f4' };
function petalPath(x, y, r, rot, w = 1) {   // 끝이 살짝 파인 둥근 꽃잎 하나를 지금 경로에 더한다(rot 쪽으로 r만큼, w는 폭 비율)
  const c = Math.cos(rot), s = Math.sin(rot), P = (u, v) => [x + u * c - v * w * s, y + u * s + v * w * c];
  ctx.moveTo(...P(0, 0));
  ctx.bezierCurveTo(...P(r * 0.35, -r * 0.62), ...P(r * 1.05, -r * 0.5), ...P(r, -r * 0.1));
  ctx.lineTo(...P(r * 0.82, 0)); ctx.lineTo(...P(r, r * 0.1));
  ctx.bezierCurveTo(...P(r * 1.05, r * 0.5), ...P(r * 0.35, r * 0.62), ...P(0, 0));
}
// 단풍·눈송이 꼬리(2026-11-12): 단풍은 빨강·주황·노랑 잎(다섯 갈래와 꼭지)이 둘에 하나는 돌며 남고, 나머지는 벚꽃 잎처럼 뒤집히듯 팔랑이며 흩어져 떨어진다.
// 눈송이는 둘에 하나는 여섯 갈래 눈송이(크게 보이면 갈래마다 잔가지)가 천천히 돌며 남고, 나머지는 작은 눈가루가 흔들리며 내린다
// 2026-11-23 더한 꼬리: 고양이 발자국(분홍·흰 발자국이 좌우로 번갈아 공을 따라 찍힌다), 코인 비(금화가 뒤집히며 떨어지고 가끔 반짝), 비눗방울(무지갯빛 테두리가 흔들리며 떠오른다),
// 종이비행기(흰 종이비행기가 공을 따라 출렁이며 난다), 겨울 한정 선물 상자(리본을 맨 상자가 돌며 떨어진다)
const SHAPE_TRAILS = ['trail-paw', 'trail-coin', 'trail-bubble', 'trail-plane', 'trail-gift'];
const PRETTY_TRAILS = ['trail-note', 'trail-blossom', 'trail-maple', 'trail-snow', ...SHAPE_TRAILS];
const PAW_PRINT = ['#ff9fb6', '#ffffff'], GIFT_BOX = [['#e0283a', '#ffd34a'], ['#2f9e5b', '#f6f2ea'], ['#2f6cf0', '#ffd34a'], ['#f2c230', '#e0283a']];
const trailDir = (pts, i) => { const p = pts[i ? i - 1 : 0], q = pts[i ? i : 1] ?? p; return n2(p.x - q.x, p.y - q.y); };   // i번째 자리에서 공 쪽
function drawShapeTrail(kind, pts, i, q, r0, t) {
  if (kind === 'trail-paw') {
    if (i % 2) return;
    const d = trailDir(pts, i), e = (i / 2) % 2 ? 1 : -1, r = r0 * 0.95, c = { x: q.x - d.y * e * r * 0.9, y: q.y + d.x * e * r * 0.9 };
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(Math.atan2(d.y, d.x));
    ctx.fillStyle = PAW_PRINT[(i / 2) % 2]; ctx.beginPath(); ctx.ellipse(-r * 0.25, 0, r * 0.5, r * 0.58, 0, 0, Math.PI * 2);
    for (const [u, v] of [[0.42, -0.62], [0.66, -0.22], [0.66, 0.22], [0.42, 0.62]]) { ctx.moveTo(u * r + r * 0.22, v * r); ctx.ellipse(u * r, v * r, r * 0.22, r * 0.25, 0, 0, Math.PI * 2); }
    ctx.fill(); ctx.restore();
    return;
  }
  if (kind === 'trail-coin') {
    const r = r0 * 0.9, flip = Math.abs(Math.cos(t * 6 + i * 1.3)), x = q.x + Math.sin(i * 2.1) * r0 * 0.5, y = q.y + i * r0 * 0.32 + i * i * r0 * 0.02;
    ctx.fillStyle = '#b8860b'; ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.6, r * flip), r, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f5c842'; ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.4, r * 0.76 * flip), r * 0.76, 0, 0, Math.PI * 2); ctx.fill();
    if (flip > 0.45 && r > 3) ellipseAt({ x: x - r * 0.25 * flip, y: y - r * 0.3 }, r * 0.22 * flip, r * 0.16, '#fff3b0');
    if (i % 4 === 1 && flip > 0.85) drawSparkle({ x: x + r * 0.6, y: y - r * 0.6 }, r * 0.9, '#fffbe0');
    return;
  }
  if (kind === 'trail-bubble') {
    if (i % 2) return;
    const r = r0 * (0.75 + 0.6 * hash01(i * 3.7)), x = q.x + Math.sin(t * 3 + i) * r0 * 0.6, y = q.y - i * r0 * 0.14;
    ctx.fillStyle = 'rgba(190,235,255,0.14)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `hsla(${Math.round(t * 60 + i * 40) % 360},90%,80%,0.85)`; ctx.lineWidth = Math.max(0.8, r * 0.12); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.ellipse(x - r * 0.35, y - r * 0.38, r * 0.22, r * 0.13, -0.6, 0, Math.PI * 2); ctx.fill();
    return;
  }
  if (kind === 'trail-plane') {
    if (i % 4) return;
    const d = trailDir(pts, i), r = r0 * 1.5, bob = Math.sin(t * 5 + i * 0.9) * r0 * 0.5;
    ctx.save(); ctx.translate(q.x - d.y * bob, q.y + d.x * bob); ctx.rotate(Math.atan2(d.y, d.x) + Math.sin(t * 4 + i) * 0.15);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(r, 0); ctx.lineTo(-r * 0.75, -r * 0.62); ctx.lineTo(-r * 0.45, 0); ctx.lineTo(-r * 0.75, r * 0.62); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c3d2e4'; ctx.beginPath(); ctx.moveTo(r, 0); ctx.lineTo(-r * 0.45, 0); ctx.lineTo(-r * 0.62, r * 0.22); ctx.closePath(); ctx.fill();
    ctx.restore();
    return;
  }
  if (i % 2) return;   // 선물 상자
  const [box, rib] = GIFT_BOX[(i / 2) % 4], r = r0 * 0.95;
  ctx.save(); ctx.translate(q.x + Math.sin(i * 1.7 + t * 2) * r0 * 0.4, q.y + i * r0 * 0.18); ctx.rotate(t * 2.4 + i * 0.8);
  ctx.fillStyle = box; ctx.fillRect(-r, -r, 2 * r, 2 * r);
  ctx.fillStyle = rib; ctx.fillRect(-r * 0.2, -r, r * 0.4, 2 * r); ctx.fillRect(-r, -r * 0.2, 2 * r, r * 0.4);
  for (const e of [-1, 1]) { ctx.beginPath(); ctx.ellipse(e * r * 0.3, -r * 1.12, r * 0.32, r * 0.2, e * 0.5, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
const MAPLE = ['#e8432c', '#f37a24', '#f5b52a', '#d1302a'], SNOW = ['#ffffff', '#d7f0ff'];
const MAPLE_TIPS = [[180, 0.52], [170, 0.2], [118, 0.64], [95, 0.34], [58, 0.94], [32, 0.42], [0, 1], [-32, 0.42], [-58, 0.94], [-95, 0.34], [-118, 0.64], [-170, 0.2]].map(([a, k]) => [a * DEG, k]);   // [잎끝에서 잰 각, 반지름 비율]. 180도는 꼭지
function maplePath(x, y, r, rot, w = 1) {   // 단풍잎 하나를 지금 경로에 더한다(잎끝이 rot 쪽, w는 폭 비율)
  const c = Math.cos(rot), s = Math.sin(rot);
  MAPLE_TIPS.forEach(([a, k], i) => { const u = Math.cos(a) * k * r, v = Math.sin(a) * k * r * w; ctx[i ? 'lineTo' : 'moveTo'](x + u * c - v * s, y + u * s + v * c); });
  ctx.closePath();
}
function snowPath(x, y, r, rot, fine) {   // 여섯 갈래 눈송이를 지금 경로에 더한다(fine이면 갈래 가운데에 V 잔가지)
  for (let j = 0; j < 6; j++) {
    const a = rot + j * Math.PI / 3, c = Math.cos(a), s = Math.sin(a), bx = x + c * r * 0.55, by = y + s * r * 0.55;
    ctx.moveTo(x, y); ctx.lineTo(x + c * r, y + s * r);
    if (fine) for (const e of [-1, 1]) { const b = a + e * 0.75; ctx.moveTo(bx, by); ctx.lineTo(bx + Math.cos(b) * r * 0.32, by + Math.sin(b) * r * 0.32); }
  }
}
function drawPrettyTrail(pts, kind, radiusOf, t) {
  const cap = ctx.lineCap;
  ctx.lineCap = 'round';
  pts.forEach((q, i) => {
    const k = 1 - i / pts.length, r0 = radiusOf(q) * (0.4 + 0.6 * k);
    ctx.globalAlpha = 0.95 * k;
    if (SHAPE_TRAILS.includes(kind)) { drawShapeTrail(kind, pts, i, q, r0, t); return; }
    if (kind === 'trail-maple') {
      if (i % 2 === 0) { ctx.fillStyle = MAPLE[(i / 2) % 4]; ctx.beginPath(); maplePath(q.x, q.y, r0 * 1.2, t * 2.2 + i * 0.9); ctx.fill(); return; }
      const x = q.x + Math.sin(i * 1.7 + t * 2.2) * r0 * (0.4 + i * 0.12), y = q.y + i * r0 * 0.22;
      ctx.fillStyle = MAPLE[(i + 1) % 4]; ctx.beginPath(); maplePath(x, y, r0 * 1.05, t * 2.6 + i * 1.3, 0.3 + 0.7 * Math.abs(Math.cos(t * 4 + i))); ctx.fill();
      return;
    }
    if (kind === 'trail-snow') {
      if (i % 2 === 0) { ctx.strokeStyle = SNOW[(i / 2) % 2]; ctx.lineWidth = Math.max(1, r0 * 0.22); ctx.beginPath(); snowPath(q.x, q.y, r0 * 1.25, t * 0.9 + i * 0.5, r0 > 3.5); ctx.stroke(); return; }
      ellipseAt({ x: q.x + Math.sin(i * 2.3 + t * 1.6) * r0 * (0.3 + i * 0.1), y: q.y + i * r0 * 0.16 }, r0 * 0.4, r0 * 0.4, SNOW[1]);
      return;
    }
    if (kind === 'trail-note') {
      if (i % 2) return;
      const r = r0 * 1.35, x = q.x + Math.sin(t * 7 + i) * r * 0.35, y = q.y - r * 0.2, col = NOTE_COLORS[(i / 2) % 3];
      ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x - r * 0.32, y + r * 0.55, r * 0.42, r * 0.3, -0.45, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, r * 0.16);
      ctx.beginPath(); ctx.moveTo(x + r * 0.06, y + r * 0.5); ctx.lineTo(x + r * 0.06, y - r * 0.9); ctx.quadraticCurveTo(x + r * 0.8, y - r * 0.55, x + r * 0.62, y - r * 0.05); ctx.stroke();
      return;
    }
    if (i % 3 === 0) {   // 다섯 잎 꽃
      const rot = t * 2 + i;
      ctx.fillStyle = BLOSSOM.flower; ctx.beginPath();
      for (let j = 0; j < 5; j++) petalPath(q.x, q.y, r0 * 1.15, rot + j * Math.PI * 0.4, 0.85);
      ctx.fill();
      ellipseAt(q, r0 * 0.3, r0 * 0.3, BLOSSOM.heart);
      return;
    }
    const x = q.x + Math.sin(i * 1.9 + t * 2.5) * r0 * (0.4 + i * 0.12), y = q.y + i * r0 * 0.18;
    ctx.fillStyle = BLOSSOM.petal[i % 2]; ctx.beginPath(); petalPath(x, y, r0 * 1.1, t * 3 + i * 1.3, 0.35 + 0.65 * Math.abs(Math.cos(t * 5 + i))); ctx.fill();
  });
  ctx.globalAlpha = 1; ctx.lineCap = cap;
}
function drawBoltTrail(pts, radiusOf) {
  if (pts.length < 2) return;
  const rnd = mulberry32(Math.floor(fxTime() * 16) + 7), r0 = radiusOf(pts[0]);
  const path = pts.map((q, i) => { const j = radiusOf(q) * (i ? 1.4 : 0.3); return { x: q.x + (rnd() - 0.5) * j, y: q.y + (rnd() - 0.5) * j }; });
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const [w, color] of [[1.2, 'rgba(110,190,255,0.3)'], [0.55, 'rgba(150,220,255,0.9)'], [0.22, '#ffffff']]) {
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, r0 * w);
    ctx.beginPath(); path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
  }
  ctx.restore();
}
function drawBallTrail(r, t) {
  const kind = currentLook().trail;
  if (kind === 'trail-none') return;
  if (fancyTrail(kind)) { drawFancyBallTrail(r, t, kind); return; }
  const pts = [];
  for (let i = 1; i <= 12; i++) {
    const tt = t - i * 0.022;
    if (tt <= 0) break;
    const f = drawnFlight(r, tt), q = project(f.x, f.y, f.z);
    if (q) pts.push(q);
  }
  drawTrailDots(pts, kind, (q) => Math.max(2, BALL_R * 2.2 * q.s));
}

// ===== 고급 공 꼬리: 혜성(4,000코인)·용(6,000코인) =====
// 2026-11-03 사용자 요청 '고가로 퀄리티 있게'. 점을 찍는 꼬리와 달리 지난 길을 띠 하나로 잇고 빛·심·가루를 겹친다.
// 지난 자리는 화면에서 꼬리 길이(FANCY.len × 화면 높이)가 될 때까지 거슬러 모은다(최대 1.6초). 따라가는 카메라는 공을 바로 뒤에서 봐서
// 0.26초 자리가 공 둘레 몇 px에 몰렸다. 카메라 FANCY.near m 안의 자리는 쓰지 않는다(바로 앞을 지나는 큰 덩어리가 되지 않게)
const FANCY = { dt: 1 / 45, win: 1.6, len: 0.26, near: 2.5, maxPts: 80 };
const fancyTrail = (kind) => kind === 'trail-comet' || kind === 'trail-dragon' || kind === 'trail-golddragon' || kind === 'trail-sleigh';   // 산타 썰매는 2026-11-23 겨울 레전드
const dragonPal = (kind) => (kind === 'trail-dragon' ? DRAGON : kind === 'trail-golddragon' ? GOLD_DRAGON : null);   // 용 꼬리의 색(황금 용은 더 길다)
const hash01 = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };   // 0~1 고정 난수(가루마다 늘 같은 값)

// at(tt)는 그 시각 공의 화면 자리({x, y, s}). 지금 공에서 거슬러 모으며 공에서 잰 화면 길이 d를 붙인다. 친 순간(0초)보다 앞으로는 가지 않는다
function trailPath(at, t, len, win) {
  const out = [], near = view.f / FANCY.near;
  for (let k = 0, d = 0; k * FANCY.dt <= win; k++) {
    const tt = Math.max(0, t - k * FANCY.dt), q = at(tt), p = out[out.length - 1];
    if (!q || (p && q.s > near)) break;
    if (p) d += Math.hypot(q.x - p.x, q.y - p.y);
    out.push({ x: q.x, y: q.y, s: q.s ?? 1, d });
    if (d >= len || tt === 0) break;
  }
  return out;
}
// 공에서 잰 길이로 step px마다 다시 찍는다(많아야 FANCY.maxPts개). 원근 배율 k(공 자리보다 가까우면 커진다, kMax배까지)와 꼬리 쪽 비율 u(공 0 ~ 끝 1)를 붙인다
function resampleTrail(src, step, kMax = 2) {
  const L = src.length > 1 ? src[src.length - 1].d : 0, out = [];
  if (L < 0.5) return out;
  const n = clamp(Math.ceil(L / step) + 1, 3, FANCY.maxPts);
  for (let i = 0, j = 0; i < n; i++) {
    const d = L * i / (n - 1);
    while (j < src.length - 2 && src[j + 1].d < d) j++;
    const a = src[j], b = src[j + 1], w = b.d > a.d ? clamp((d - a.d) / (b.d - a.d), 0, 1) : 0;
    out.push({ x: lerp(a.x, b.x, w), y: lerp(a.y, b.y, w), k: clamp(lerp(a.s, b.s, w) / src[0].s, 1, kMax), d, u: i / (n - 1), nx: 0, ny: -1 });
  }
  trailNormals(out);
  return out;
}
function trailNormals(P) {   // 진행 방향(꼬리 → 공)의 왼쪽 법선(화면). 겹친 자리는 앞 자리 법선을 쓴다
  for (let i = 0, nx = 0, ny = -1; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], fx = a.x - b.x, fy = a.y - b.y, l = Math.hypot(fx, fy);
    if (l > 0.05) { nx = fy / l; ny = -fx / l; }
    P[i].nx = nx; P[i].ny = ny;
  }
}
function trailAt(P, d) {   // 공에서 d px 떨어진 자리(고르게 찍은 P 위)
  const L = P[P.length - 1].d, x = clamp(d / (L || 1), 0, 1) * (P.length - 1), i = Math.min(P.length - 2, Math.floor(x));
  return { x: lerp(P[i].x, P[i + 1].x, x - i), y: lerp(P[i].y, P[i + 1].y, x - i) };
}
const trailReach = (P, c) => P.reduce((m, p) => Math.max(m, Math.hypot(p.x - c.x, p.y - c.y)), 0);
// 띠: 자리마다 법선 쪽으로 off(p)만큼 민 곳을 가운데로 w(p)만큼 양옆으로 벌린 닫힌 경로
function ribbonPath(P, w, off = null) {
  ctx.beginPath();
  for (let i = 0; i < P.length; i++) { const p = P[i], o = off ? off(p) : 0, h = w(p); ctx.lineTo(p.x + p.nx * (o + h), p.y + p.ny * (o + h)); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i], o = off ? off(p) : 0, h = w(p); ctx.lineTo(p.x + p.nx * (o - h), p.y + p.ny * (o - h)); }
  ctx.closePath();
}
function radialFrom(c, R, stops) {   // c에서 R까지 퍼지는 원형 그러데이션. 꼬리는 공에서 멀수록 흐려지게 이것으로 칠한다
  const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, Math.max(1, R));
  for (const [o, col] of stops) g.addColorStop(o, col);
  return g;
}
// 가루: 날아간 길의 정해진 시각(step초마다, 넷에 하나는 거른다)에 떨어져 퍼지며 제 수명 안에 사라진다. 떨어진 시각으로 정해서 공을 따라 미끄러지지 않는다.
// place(ts, age, k)가 그 가루의 지금 화면 자리({x, y, k})를 주면 each(q, 남은 비율, h)로 그린다
function trailDust(t, life, step, place, each) {
  for (let k = Math.floor(t / step); k >= 0 && t - k * step < life; k--) {
    const age = t - k * step, L = life * (0.5 + 0.5 * hash01(k + 0.5));
    if (hash01(k) < 0.25 || age > L) continue;
    const q = place(k * step, age, k);
    if (q) each(q, 1 - age / L, hash01(k + 0.25));
  }
}

// 경기 화면: 공 크기(drawBall과 같은 셈, 폰에서도 보이게 최소 3px)를 단위로 그린다. 가루는 날아간 길(3D)에 떨어뜨려 원근대로 퍼지고,
// 따라가는 카메라가 그 사이를 지나가면 화면 밖으로 흩어진다
function drawFancyBallTrail(r, t, kind) {
  const at = (tt) => { const f = drawnFlight(r, tt); return project(f.x, f.y, f.z); }, c = at(t);
  if (!c) return;
  const ball = camMoved() ? Math.max(BALL_R * 1.2 * c.s, view.h * CHASE.ballMin) : Math.max(2.5, BALL_R * 2 * c.s);
  const pal = dragonPal(kind), dragon = !!pal, sleigh = kind === 'trail-sleigh', U = Math.max(ball, view.mobile ? 3 : 3.5) * (dragon ? 1.15 : sleigh ? 1.4 : 1);   // 썰매 행렬은 조금 크게
  const P = resampleTrail(trailPath(at, t, view.h * FANCY.len * (pal?.len ?? (sleigh ? SLEIGH.len : 1)), FANCY.win), Math.max(2.2, U * 0.7), dragon || sleigh ? 1.5 : 2);   // 용은 덜 굵어진다(뒤에서 볼 때 가까운 몸이 머리를 덮었다)
  const place = (ts, age, k) => {   // 0.8~3m/s로 아무 쪽으로나 퍼지고 조금씩 가라앉는다
    const f = drawnFlight(r, ts), sp = (0.8 + 2.2 * hash01(k + 0.75)) * age, a = hash01(k + 0.125) * Math.PI * 2, b = hash01(k + 0.375) * 2 - 1, cb = Math.sqrt(1 - b * b);
    const q = project(f.x + Math.cos(a) * cb * sp, Math.max(0.03, f.y + b * sp - 1.2 * age * age), f.z + Math.sin(a) * cb * sp);
    return q && q.s < view.f / FANCY.near ? { x: q.x, y: q.y, k: clamp(q.s / c.s, 1, 2) } : null;
  };
  const dust = (each) => trailDust(t, dragon ? 0.7 : sleigh ? 0.8 : 0.9, dragon ? 0.04 : sleigh ? 0.03 : 0.018, place, each);
  if (dragon) drawDragon(P, c, U, t, dust, r, pal); else if (sleigh) drawSleigh(P, c, U, t, dust, r); else drawComet(P, c, U, t, dust);
}

// 혜성: 공 둘레의 밝은 머리(빛 무리와 천천히 도는 네 갈래 빛살), 길게 가늘어지는 꼬리(흰빛 → 푸른빛 → 투명, 겹친 띠 둘)와 옆으로 갈라지는 금빛 먼지 꼬리, 꼬리를 따라 흘러가는
// 가는 빛줄기, 흩어지며 반짝이다 사라지는 별가루. 모두 더하는 빛('lighter')이라 밤하늘에서 빛나 보인다
function drawComet(P, c, U, t, dust) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  if (P.length > 2) {
    const R = Math.max(U * 3, trailReach(P, c));
    ribbonPath(P, (p) => U * (0.5 + 1.1 * p.u) * p.k, (p) => U * 2.2 * Math.pow(p.u, 1.4) * p.k);   // 금빛 먼지 꼬리: 푸른 꼬리에서 한쪽으로 휘며 퍼진다(진짜 혜성처럼 두 갈래)
    ctx.fillStyle = radialFrom(c, R, [[0, 'rgba(255,220,160,0.2)'], [0.6, 'rgba(255,190,120,0.1)'], [1, 'rgba(255,170,100,0)']]); ctx.fill();
    ribbonPath(P, (p) => U * 2.4 * Math.pow(1 - p.u, 0.75) * p.k);
    ctx.fillStyle = radialFrom(c, R, [[0, 'rgba(110,180,255,0.4)'], [0.5, 'rgba(60,120,255,0.16)'], [1, 'rgba(40,80,255,0)']]); ctx.fill();
    ribbonPath(P, (p) => U * 1.1 * Math.pow(1 - p.u, 1.15) * p.k);
    ctx.fillStyle = radialFrom(c, R, [[0, 'rgba(255,255,255,0.95)'], [0.2, 'rgba(200,235,255,0.8)'], [0.55, 'rgba(100,165,255,0.38)'], [1, 'rgba(50,90,255,0)']]); ctx.fill();
    ctx.strokeStyle = radialFrom(c, R, [[0, 'rgba(240,250,255,0.75)'], [0.65, 'rgba(150,200,255,0.25)'], [1, 'rgba(120,170,255,0)']]);
    ctx.lineWidth = Math.max(0.7, U * 0.16); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let j = 0; j < 3; j++) {   // 꼬리 속 빛줄기: 꼬리를 따라 흘러가며 흔들린다
      ctx.beginPath();
      for (let i = 0; i < P.length; i += 2) { const p = P[i], o = U * (0.15 + 0.9 * p.u) * p.k * Math.sin(p.u * 8 - t * 7 + j * 2.1); ctx.lineTo(p.x + p.nx * o, p.y + p.ny * o); }
      ctx.stroke();
    }
  }
  // 별가루: 흰빛·물빛, 열에 하나는 금빛. 사라지며 작아지고, 큰 것은 네 갈래로 반짝인다. 색은 정해 두고 globalAlpha만 바꾼다
  // (가루마다 rgba 문자열을 만들어 칠했더니 그것이 꼬리 그리기에서 가장 오래 걸렸다, 폰 CPU 4배 느리게)
  dust((q, f, h) => {
    const r = Math.max(0.6, U * (0.2 + 0.45 * h) * q.k * (0.45 + 0.55 * f)), col = h > 0.9 ? '#ffe196' : h > 0.5 ? '#96d7ff' : '#ebf5ff';
    ctx.globalAlpha = f * (0.6 + 0.4 * Math.sin(t * 22 + h * 40));
    if (r > 1.2 && h > 0.72) drawSparkle(q, r * 2, col); else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill(); }
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = radialFrom(c, U * 4.5, [[0, 'rgba(255,255,255,0.9)'], [0.2, 'rgba(210,238,255,0.7)'], [0.5, 'rgba(110,180,255,0.25)'], [1, 'rgba(60,120,255,0)']]);
  ctx.beginPath(); ctx.arc(c.x, c.y, U * 4.5, 0, Math.PI * 2); ctx.fill();
  const pulse = 1 + 0.1 * Math.sin(t * 6);
  ctx.fillStyle = 'rgba(225,242,255,0.55)';
  for (const [a, l, w] of [[t * 0.6, 7, 0.2], [t * 0.6 + Math.PI / 2, 4.2, 0.16]]) {   // 빛살: 가늘고 긴 마름모 둘이 십자로 천천히 돈다
    const dx = Math.cos(a), dy = Math.sin(a), ll = l * U * pulse, ww = w * U;
    ctx.beginPath(); ctx.moveTo(c.x + dx * ll, c.y + dy * ll); ctx.lineTo(c.x - dy * ww, c.y + dx * ww); ctx.lineTo(c.x - dx * ll, c.y - dy * ll); ctx.lineTo(c.x + dy * ww, c.y - dx * ww);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

// 용: 공(여의주)을 쫓는 붉은 용. 지난 길을 따라 꿈틀거리는 몸(빨강 비늘 줄이 번갈아 칠해지고 금빛 비늘 테, 금빛 배, 등 가시)이
// 끝으로 갈수록 가늘어지며 흐려진다. 공 쪽 머리에는 뿔·수염·갈기가 있고 눈이 빛나며, 공 둘레에는 금빛 기운과 불씨가 돈다.
// 등(가시·뿔) 쪽은 화면 위쪽이 되게 고르고, 거의 곧게 오르내릴 때는 고른 쪽을 지킨다(뿔이 깜빡이며 뒤집히지 않게)
const DRAGON = { red: '#cf1d26', row: '#a8121c', gold: '#f2b632', belly: '#f7da8c', horn: '#ffe7a8', line: '#4e050a', a: (k) => `rgba(207,29,38,${k})`,
  rowA: 'rgba(168,18,28,0)', bellyA: 'rgba(247,218,140,0)', goldA: 'rgba(242,182,50,0)', lineA: 'rgba(78,5,10,0)', edge: 'rgba(78,5,10,0.85)', plate: ['rgba(176,110,30,0.8)', 'rgba(176,110,30,0)'],
  sheen: ['rgba(255,170,140,0.55)', 'rgba(255,170,140,0)'], fin: ['rgba(255,205,90,0.7)', 'rgba(255,120,40,0.62)'], mane: ['rgba(255,205,80,0.75)', 'rgba(255,150,40,0.75)'],
  aura: ['rgba(255,240,200,0.55)', 'rgba(255,180,70,0.32)', 'rgba(255,110,30,0)'], ember: 'rgba(255,200,90,0.75)', dust: ['#ffe9a0', '#ffaa46'],
  backHorn: '#c99a52', jaw: '#f3c35a', eyeGlow: ['rgba(255,240,150,0.9)', 'rgba(255,200,60,0)'], eye: '#fff6c2', pupil: '#3a0306', whisker: '#ffd36b', glitter: false };
// 황금 용(10,000코인, 2026-11-10): 같은 용을 금빛으로 칠하고(비늘 테·가시는 흰 금, 윤곽은 짙은 청동, 눈은 붉게 빛난다) 몸이 1.35배 길며,
// 몸을 따라 반짝임 다섯이 번갈아 빛나고 불티 대신 금가루가 반짝이며 흩어진다
const GOLD_DRAGON = { ...DRAGON, red: '#efbd43', row: '#cf9420', gold: '#fff1b4', belly: '#fff7da', horn: '#fffbea', line: '#5a3905', a: (k) => `rgba(239,189,67,${k})`,
  rowA: 'rgba(207,148,32,0)', bellyA: 'rgba(255,247,218,0)', goldA: 'rgba(255,241,180,0)', lineA: 'rgba(90,57,5,0)', edge: 'rgba(90,57,5,0.85)', plate: ['rgba(150,96,10,0.7)', 'rgba(150,96,10,0)'],
  sheen: ['rgba(255,250,225,0.7)', 'rgba(255,250,225,0)'], fin: ['rgba(255,250,215,0.75)', 'rgba(255,200,70,0.65)'], mane: ['rgba(255,248,200,0.8)', 'rgba(255,200,70,0.75)'],
  aura: ['rgba(255,252,225,0.6)', 'rgba(255,215,110,0.34)', 'rgba(255,170,40,0)'], ember: 'rgba(255,240,170,0.8)', dust: ['#fffbe6', '#ffd54a'],
  backHorn: '#e8cf8a', jaw: '#ffe49a', eyeGlow: ['rgba(255,110,70,0.95)', 'rgba(255,60,30,0)'], eye: '#ffe2d2', pupil: '#5c0000', whisker: '#fff3c4', glitter: true, len: 1.35 };
const dragonState = { owner: null, side: 0, dir: { x: 0, y: -1 } };
function drawDragon(P, c, U, t, dust, owner, pal = DRAGON) {
  const W = U * 1.15, H = U * 5.2, gap = U * 1.35, L = P.length > 1 ? P[P.length - 1].d : 0, st = dragonState;
  if (st.owner !== owner) Object.assign(st, { owner, side: 0, dir: { x: 0, y: -1 } });
  // 머리와 목은 곧게: 머리 방향은 조금 먼 몸(gap + 1.8H)에서 공 쪽으로 잡고, 목까지는 그 방향 직선이다가 몸에서 지난 길로 넘어간다.
  // 따라가는 카메라가 꼭대기 근처 공을 뒤에서 보면 공 바로 뒤 길이 짧게 꺾여서, 그 길을 따르면 머리가 공을 거꾸로 물었다
  if (L > gap + 2) { const b = trailAt(P, gap + H * 1.8), dx = c.x - b.x, dy = c.y - b.y, dl = Math.hypot(dx, dy); if (dl > 2) st.dir = { x: dx / dl, y: dy / dl }; }
  const f = st.dir, nL = { x: f.y, y: -f.x };
  for (const p of P) { const w = smooth((p.d - gap - H * 0.9) / (H * 1.1)); p.x = lerp(c.x - f.x * p.d, p.x, w); p.y = lerp(c.y - f.y * p.d, p.y, w); }
  trailNormals(P);
  if (!st.side || Math.abs(nL.y) > 0.3) st.side = nL.y <= 0 ? 1 : -1;
  const side = st.side, v = { x: nL.x * side, y: nL.y * side };
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = radialFrom(c, U * 3.4, [[0, pal.aura[0]], [0.35, pal.aura[1]], [1, pal.aura[2]]]);   // 여의주 기운
  ctx.beginPath(); ctx.arc(c.x, c.y, U * 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = pal.ember; ctx.beginPath();
  for (let i = 0; i < 3; i++) {   // 여의주 둘레를 도는 불씨
    const a = t * 3.2 + i * 2.094, x = c.x + Math.cos(a) * U * 1.7, y = c.y + Math.sin(a) * U * 1.7;
    ctx.moveTo(x + U * 0.32, y); ctx.arc(x, y, U * 0.32, 0, Math.PI * 2);
  }
  ctx.fill();
  dust((q, fr, h) => {   // 불티: 작고 밝은 노란 알갱이가 주황으로 식으며 사라진다(별가루처럼 색은 정해 두고 globalAlpha만 바꾼다)
    const r = Math.max(0.6, U * (0.1 + 0.16 * h) * q.k * (0.5 + 0.5 * fr));
    ctx.globalAlpha = Math.min(1, 1.3 * fr); ctx.fillStyle = fr > 0.5 ? pal.dust[0] : pal.dust[1];
    if (pal.glitter && h > 0.7 && r > 1) drawSparkle(q, r * 2.6 * (0.6 + 0.4 * Math.sin(t * 24 + h * 40)), pal.dust[0]); else { ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill(); }
  });
  ctx.globalAlpha = 1;
  ctx.restore();
  const neck = gap + H * 0.78, bodyLen = L - neck;
  if (bodyLen > U * 2) drawDragonBody(P, c, U, W, neck, bodyLen, side, t, pal);
  drawDragonHead({ x: c.x - f.x * gap, y: c.y - f.y * gap }, f, v, H, t, pal);
}
function drawDragonBody(P, c, U, W, neck, bodyLen, side, t, pal) {
  const lam = clamp(bodyLen * 0.5, U * 9, U * 24), amp = W * 0.95, B = [];
  for (const p of P) {   // 몸의 물결: 머리에서 꼬리로 흘러간다(목은 곧게)
    if (p.d < neck) continue;
    const s = p.d - neck, u = s / bodyLen, o = amp * p.k * Math.sin(Math.PI * 2 * s / lam - t * 5) * smooth(s / (lam * 0.45));
    B.push({ x: p.x + p.nx * o, y: p.y + p.ny * o, k: p.k, u, d: s, nx: 0, ny: -1, w: W * p.k * (0.62 + 0.38 * smooth(u / 0.2)) * (1 - 0.86 * smooth((u - 0.38) / 0.62)) });
  }
  if (B.length < 3) return;
  trailNormals(B);
  const wOf = (p) => p.w;
  const R = Math.max(U * 4, trailReach(B, c)), fade = (col, a) => radialFrom(c, R, [[0, col], [0.7, col], [1, a]]);
  // 비늘 줄: 원근 배율을 넣은 일정한 간격(rl)마다 줄을 나누어 하나 건너 하나는 어두운 빨강으로 칠하고, 줄 경계에 꼬리 쪽으로 뾰족한 금빛 비늘 테를 긋는다
  const rows = new Path2D(), rims = new Path2D(), spikes = new Path2D(), plates = new Path2D(), rl = W * 1.35;
  let ph = 0;
  for (let i = 1; i < B.length; i++) {
    const a = B[i - 1], b = B[i], w = wOf(b), seg = Math.hypot(b.x - a.x, b.y - a.y), next = ph + seg / (rl * b.k);
    if (Math.floor(ph) % 2) {
      const wa = wOf(a) * 0.96, wb = w * 0.96;
      rows.moveTo(a.x + a.nx * wa, a.y + a.ny * wa); rows.lineTo(b.x + b.nx * wb, b.y + b.ny * wb); rows.lineTo(b.x - b.nx * wb, b.y - b.ny * wb); rows.lineTo(a.x - a.nx * wa, a.y - a.ny * wa); rows.closePath();
    }
    if (Math.floor(next) > Math.floor(ph)) {   // 줄 경계: 비늘 테(V), 배 마디, 두 줄에 하나는 등 가시
      const fx = -b.ny, fy = b.nx, tip = rl * b.k * 0.55, m = Math.floor(next);
      rims.moveTo(b.x + b.nx * w * 0.95, b.y + b.ny * w * 0.95); rims.lineTo(b.x - fx * tip, b.y - fy * tip); rims.lineTo(b.x - b.nx * w * 0.95, b.y - b.ny * w * 0.95);
      plates.moveTo(b.x - b.nx * side * w * 0.3, b.y - b.ny * side * w * 0.3); plates.lineTo(b.x - b.nx * side * w * 0.92, b.y - b.ny * side * w * 0.92);
      const sh = W * b.k * 0.95 * smooth(b.u / 0.08) * (1 - smooth((b.u - 0.45) / 0.45));
      if (m % 2 === 0 && sh > 0.6) {
        const tx = b.x + b.nx * side * w * 0.8, ty = b.y + b.ny * side * w * 0.8, bl = rl * b.k * 0.5;
        spikes.moveTo(tx + fx * bl * 0.4, ty + fy * bl * 0.4); spikes.lineTo(tx + b.nx * side * sh - fx * sh * 0.7, ty + b.ny * side * sh - fy * sh * 0.7); spikes.lineTo(tx - fx * bl, ty - fy * bl); spikes.closePath();
      }
    }
    ph = next;
  }
  for (const [u0, ph0] of [[0.17, 0], [0.5, 2.4]]) {   // 다리 둘(앞·뒤): 배 쪽으로 내밀어 헤엄치듯 젓고, 발끝에 금빛 발톱 셋
    const b = B[Math.round((B.length - 1) * u0)], w = b.w, fx = -b.ny, fy = b.nx, dn = { x: -b.nx * side, y: -b.ny * side }, sw = Math.sin(t * 6 + ph0);
    const hip = { x: b.x + dn.x * w * 0.5, y: b.y + dn.y * w * 0.5 }, knee = { x: hip.x + dn.x * w * 1.1 + fx * w * (0.5 + 0.4 * sw), y: hip.y + dn.y * w * 1.1 + fy * w * (0.5 + 0.4 * sw) };
    const foot = { x: knee.x + dn.x * w * 0.7 - fx * w * (0.45 - 0.3 * sw), y: knee.y + dn.y * w * 0.7 - fy * w * (0.45 - 0.3 * sw) };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = pal.line; ctx.lineWidth = w * 0.95 + 1;
    ctx.beginPath(); ctx.moveTo(hip.x, hip.y); ctx.lineTo(knee.x, knee.y); ctx.lineTo(foot.x, foot.y); ctx.stroke();
    ctx.strokeStyle = pal.red; ctx.lineWidth = w * 0.95; ctx.stroke();
    ctx.strokeStyle = pal.gold; ctx.lineWidth = Math.max(0.7, w * 0.22); ctx.beginPath();
    for (const a of [-0.6, 0, 0.6]) { const cs = Math.cos(a), sn = Math.sin(a), dx = fx * cs - fy * sn, dy = fx * sn + fy * cs; ctx.moveTo(foot.x, foot.y); ctx.lineTo(foot.x + (dx * 0.8 + dn.x * 0.4) * w * 0.8, foot.y + (dy * 0.8 + dn.y * 0.4) * w * 0.8); }
    ctx.stroke();
  }
  ribbonPath(B, wOf);   // 몸(다리 위로)
  ctx.fillStyle = fade(pal.red, pal.a(0)); ctx.fill();
  ctx.fillStyle = fade(pal.row, pal.rowA); ctx.fill(rows);
  ribbonPath(B, (p) => wOf(p) * 0.3, (p) => -side * wOf(p) * 0.58);   // 금빛 배
  ctx.fillStyle = fade(pal.belly, pal.bellyA); ctx.fill();
  const lw = (k) => Math.max(0.7, W * k);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = fade(pal.gold, pal.goldA); ctx.lineWidth = lw(0.24); ctx.stroke(rims);
  if (W > 3.5) { ctx.strokeStyle = fade(pal.plate[0], pal.plate[1]); ctx.lineWidth = lw(0.1); ctx.stroke(plates); }
  ctx.beginPath();   // 등 쪽 윤기: 몸이 둥글어 보이게
  for (const p of B) { const o = side * wOf(p) * 0.5; ctx.lineTo(p.x + p.nx * o, p.y + p.ny * o); }
  ctx.strokeStyle = fade(pal.sheen[0], pal.sheen[1]); ctx.lineWidth = lw(0.16); ctx.stroke();
  ctx.fillStyle = fade(pal.gold, pal.goldA); ctx.fill(spikes);
  ctx.strokeStyle = fade(pal.line, pal.lineA); ctx.lineWidth = lw(0.08); ctx.stroke(spikes);
  ribbonPath(B, wOf);   // 윤곽
  ctx.strokeStyle = fade(pal.edge, pal.lineA); ctx.lineWidth = lw(0.09); ctx.stroke();
  const e = B[Math.round((B.length - 1) * 0.86)], bx = e.ny, by = -e.nx;   // 꼬리 끝 불꽃 지느러미(bx, by는 꼬리 쪽)
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 3; i++) {
    const ang = (i - 1) * 0.55 + 0.15 * Math.sin(t * 8 + i * 2), cs = Math.cos(ang), sn = Math.sin(ang), dx = bx * cs - by * sn, dy = bx * sn + by * cs;
    const len = W * e.k * (2.6 - 0.6 * Math.abs(i - 1)) * (0.85 + 0.15 * Math.sin(t * 11 + i)), wb = W * e.k * 0.32;
    const tip = { x: e.x + dx * len, y: e.y + dy * len }, mid = { x: e.x + dx * len * 0.45 - dy * wb, y: e.y + dy * len * 0.45 + dx * wb };
    ctx.fillStyle = i === 1 ? pal.fin[0] : pal.fin[1];
    ctx.beginPath(); ctx.moveTo(e.x + e.nx * wb, e.y + e.ny * wb); ctx.quadraticCurveTo(mid.x, mid.y, tip.x, tip.y); ctx.quadraticCurveTo(mid.x + dy * wb * 2, mid.y - dx * wb * 2, e.x - e.nx * wb, e.y - e.ny * wb); ctx.closePath(); ctx.fill();
  }
  if (pal.glitter) for (let j = 0; j < 5; j++) {   // 황금 용: 몸을 따라 다섯 자리가 번갈아 반짝인다
    const tw = Math.sin(t * 5 + j * 2.4), p = B[Math.round((B.length - 1) * (0.08 + 0.17 * j))];
    if (tw > 0.55) drawSparkle({ x: p.x + p.nx * side * p.w * 0.45, y: p.y + p.ny * side * p.w * 0.45 }, W * p.k * 1.7 * (tw - 0.55) / 0.45, 'rgba(255,255,235,0.95)');
  }
  ctx.globalCompositeOperation = 'source-over';
}
// 머리: o는 코끝, f는 앞(공 쪽), v는 머리 위(등 쪽), H는 머리 길이(px). (a, b)는 코끝에서 앞으로 a·위로 b(머리 길이 단위)
function drawDragonHead(o, f, v, H, t, pal) {
  const P = (a, b) => ({ x: o.x + (f.x * a + v.x * b) * H, y: o.y + (f.y * a + v.y * b) * H });
  const shape = (pts, fill, line) => { if (smoothPath(pts.map(([a, b]) => P(a, b)))) { ctx.fillStyle = fill; ctx.fill(); if (line) { ctx.strokeStyle = line; ctx.lineWidth = Math.max(0.6, H * 0.025); ctx.stroke(); } } };
  const curve = (pts, w, color) => {
    const [a, b, e] = pts.map(([x, y]) => P(x, y));
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(0.7, w * H); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(b.x, b.y, e.x, e.y); ctx.stroke();
  };
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  curve([[-0.8, 0.22], [-1.12, 0.5], [-1.5, 0.44]], 0.08, pal.backHorn);   // 뒤쪽 뿔
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {   // 갈기: 머리 뒤로 흔들리는 불꽃 다발
    const a = -0.82 - i * 0.16, len = 0.5 + 0.12 * Math.sin(t * 9 + i * 1.7), up = 0.12 + 0.05 * i;
    const base1 = P(a + 0.08, up), base2 = P(a - 0.08, up - 0.12), tip = P(a - len, up + 0.18 + 0.06 * Math.sin(t * 7 + i)), mid = P(a - len * 0.45, up + 0.22);
    ctx.fillStyle = pal.mane[i % 2];
    ctx.beginPath(); ctx.moveTo(base1.x, base1.y); ctx.quadraticCurveTo(mid.x, mid.y, tip.x, tip.y); ctx.quadraticCurveTo(mid.x, mid.y, base2.x, base2.y); ctx.closePath(); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const [a, b, c2, d2] of [[-0.86, -0.06, -1.3, -0.3], [-0.94, 0.04, -1.42, -0.12]]) {   // 볼 지느러미
    const p0 = P(a, b - 0.05), p1 = P(c2, d2), p2 = P(a, b + 0.07); ctx.fillStyle = pal.gold; ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.closePath(); ctx.fill();
  }
  shape([[-0.1, -0.13], [-0.5, -0.12], [-0.86, -0.12], [-0.7, -0.3], [-0.22, -0.31], [-0.05, -0.21]], pal.jaw, pal.line);   // 아래턱(입을 벌렸다)
  shape([[-0.1, -0.03], [-0.52, -0.07], [-0.5, -0.13], [-0.12, -0.14]], '#5a0a10');   // 입 안
  if (H > 18) for (const [a, b, d] of [[-0.15, -0.04, -1], [-0.13, -0.19, 1]]) {   // 송곳니
    const p0 = P(a, b), p1 = P(a - 0.03, b + d * 0.09), p2 = P(a - 0.07, b); ctx.fillStyle = '#fffaf0'; ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.closePath(); ctx.fill();
  }
  shape([[0, 0.04], [-0.05, 0.16], [-0.28, 0.15], [-0.5, 0.3], [-0.7, 0.33], [-0.95, 0.22], [-1.04, 0.0], [-0.88, -0.13], [-0.5, -0.06], [-0.14, -0.04]], pal.red, pal.line);   // 머리
  shape([[-0.06, 0.1], [-0.28, 0.15], [-0.46, 0.21], [-0.32, 0.08]], pal.gold);   // 콧등 금빛 판
  const eye = P(-0.58, 0.14);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = radialFrom(eye, H * 0.22, [[0, pal.eyeGlow[0]], [1, pal.eyeGlow[1]]]); ctx.beginPath(); ctx.arc(eye.x, eye.y, H * 0.22, 0, Math.PI * 2); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  ellipseAt(eye, H * 0.075, H * 0.075, pal.eye);
  if (H > 16) ellipseAt(eye, H * 0.022, H * 0.022, pal.pupil);
  curve([[-0.46, 0.22], [-0.6, 0.32], [-0.74, 0.25]], 0.05, pal.gold);   // 눈썹
  curve([[-0.68, 0.26], [-1.02, 0.66], [-1.58, 0.6]], 0.1, pal.horn);   // 앞쪽 뿔과 곁가지
  curve([[-1.0, 0.56], [-1.08, 0.7], [-1.04, 0.84]], 0.06, pal.horn);
  const wv = Math.sin(t * 4), wv2 = Math.sin(t * 3.3 + 1);
  curve([[-0.1, -0.02], [-0.6, -0.5 + 0.12 * wv], [-1.75, -0.32 + 0.28 * wv2]], 0.045, pal.whisker);   // 수염 둘
  curve([[-0.12, 0.08], [-0.55, 0.55 + 0.1 * wv2], [-1.6, 0.3 + 0.25 * wv]], 0.04, pal.whisker);
  curve([[-0.42, -0.27], [-0.55, -0.42], [-0.72, -0.46]], 0.05, pal.whisker);   // 턱수염
  ctx.restore();
}

// ===== 겨울 레전드: 산타 썰매 꼬리(10,000코인, 겨울 한정. 2026-11-23 사용자 '레전드 상품 하나') =====
// 친 공이 루돌프의 빨간 코가 된다: 공 둘레가 빨갛게 숨 쉬고, 루돌프가 코끝에 공을 달고 달린다. 그 뒤로 순록 한 쌍, 금빛 고삐로 이은
// 빨간 썰매(금 썰매날·산타·선물 자루)가 따라오고, 썰매 뒤로 금빛 빛 띠와 별가루가 남는다. 지난 길(P)에서 공으로부터 정해 둔 거리마다 놓고,
// 길이 짧게 보이면(따라가는 카메라가 뒤에서 볼 때) 간격을 줄인다. 그림은 진행 방향을 +x, 아래를 +y로 둔 U 단위 좌표에서 그리고(sleighAxes),
// 왼쪽으로 날면 좌우를 뒤집어 늘 바로 선다. 작게 보이면(상점 칸) 몸통·뿔·썰매 윤곽만
const SLEIGH = { len: 1.3, fur: '#8a5a32', far: '#6a4224', belly: '#d8b48a', antler: '#d2aa72', red: '#d0202c', redDark: '#8e1219', gold: '#f2c14e', beard: '#f6f4ee', skin: '#f2c29b', sack: '#7a5230' };
const sleighState = { owner: null, face: 1, dir: { x: 1, y: 0 } };
const sleighAxes = (f, face) => ({ x: f, y: face > 0 ? { x: -f.y, y: f.x } : { x: f.y, y: -f.x } });   // 그림 좌표의 +x·+y가 화면에서 가리키는 쪽
const oval = (x, y, rx, ry, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); };   // 그림 좌표용(ellipseAt은 px로 0.5 아래를 막는다)
function inSleighFrame(o, ax, s, draw) {   // o(화면)를 원점으로, ax 축, 1단위 s px
  ctx.save(); ctx.transform(ax.x.x * s, ax.x.y * s, ax.y.x * s, ax.y.y * s, o.x, o.y);
  draw();
  ctx.restore();
}
function drawReindeer(t, phase, body, small) {   // 순록 한 마리(코끝 (2.35, -0.88)). body는 털빛(먼 쪽은 어둡게)
  ctx.lineCap = 'round';
  const leg = (x, ph, col) => { const sw = Math.sin(t * 14 + phase + ph) * 0.42; segment({ x, y: 0.3 }, { x: x + sw, y: 1.4 }, 0.26, 0.16, col); };
  if (!small) { leg(0.75, 1.6, SLEIGH.far); leg(-1.05, 0, SLEIGH.far); }
  oval(0, 0, 1.5, 0.62, body);
  if (!small) { leg(1.0, 0.4, body); leg(-0.8, 2.8, body); oval(0.1, 0.28, 1.05, 0.26, SLEIGH.belly); oval(-1.52, -0.28, 0.24, 0.18, SLEIGH.beard); }
  segment({ x: 1.0, y: -0.15 }, { x: 1.62, y: -0.88 }, 0.62, 0.42, body);   // 목
  ctx.save(); ctx.translate(1.92, -0.98); ctx.rotate(0.35); ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(0, 0, 0.52, 0.3, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.strokeStyle = SLEIGH.antler; ctx.lineWidth = small ? 0.22 : 0.14;   // 뿔: 줄기 둘에 가지
  ctx.beginPath();
  for (const [bx, tx] of [[1.62, 1.2], [1.86, 1.62]]) {
    ctx.moveTo(bx, -1.18); ctx.quadraticCurveTo(bx - 0.1, -1.9, tx, -2.25);
    if (!small) { ctx.moveTo(bx - 0.06, -1.6); ctx.lineTo(bx + 0.3, -1.95); ctx.moveTo(bx - 0.14, -1.9); ctx.lineTo(bx - 0.5, -2.05); }
  }
  ctx.stroke();
  if (small) return;
  oval(1.55, -1.12, 0.2, 0.11, SLEIGH.far);   // 귀
  oval(2.02, -1.1, 0.07, 0.07, '#1a1210');   // 눈
  segment({ x: 0.55, y: -0.6 }, { x: 0.62, y: 0.58 }, 0.24, 0.24, SLEIGH.red);   // 붉은 가슴띠와 금방울
  oval(0.68, 0.62, 0.17, 0.17, SLEIGH.gold);
}
function drawSantaSleigh(small) {   // 썰매(앞이 +x): 금 썰매날, 빨간 몸통과 금 테, 산타, 선물 자루
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (!small) {
    ctx.fillStyle = SLEIGH.sack; ctx.beginPath(); ctx.ellipse(-1.05, -0.75, 0.62, 0.55, -0.2, 0, Math.PI * 2); ctx.fill();   // 선물 자루와 삐져나온 상자
    [['#2f9e5b', -1.35, -1.35], ['#2f6cf0', -0.95, -1.42]].forEach(([c, x, y]) => { ctx.fillStyle = c; ctx.fillRect(x - 0.2, y - 0.2, 0.4, 0.4); ctx.fillStyle = SLEIGH.gold; ctx.fillRect(x - 0.05, y - 0.2, 0.1, 0.4); });
    oval(0.05, -0.7, 0.58, 0.62, SLEIGH.red);   // 산타: 몸, 흰 털 띠, 얼굴, 수염, 고깔과 방울, 고삐 쥔 팔
    oval(0.05, -0.22, 0.6, 0.14, SLEIGH.beard);
    oval(0.2, -1.42, 0.27, 0.27, SLEIGH.skin);
    oval(0.3, -1.2, 0.3, 0.24, SLEIGH.beard);
    ctx.fillStyle = SLEIGH.red; ctx.beginPath(); ctx.moveTo(-0.08, -1.55); ctx.lineTo(0.48, -1.55); ctx.quadraticCurveTo(0.1, -2.2, -0.42, -1.95); ctx.closePath(); ctx.fill();
    oval(-0.45, -1.95, 0.14, 0.14, SLEIGH.beard);
    segment({ x: 0.1, y: -1.56 }, { x: 0.46, y: -1.56 }, 0.14, 0.14, SLEIGH.beard);
    segment({ x: 0.3, y: -0.82 }, { x: 0.95, y: -0.62 }, 0.26, 0.24, SLEIGH.redDark);
    oval(0.98, -0.6, 0.13, 0.13, '#1c1c21');
  }
  ctx.fillStyle = SLEIGH.red; ctx.beginPath();   // 몸통: 뒤가 높고 앞이 말려 올라간다
  ctx.moveTo(-1.75, -0.95); ctx.lineTo(-1.6, 0.55); ctx.quadraticCurveTo(0.2, 0.75, 1.35, 0.45); ctx.quadraticCurveTo(1.95, -0.1, 1.7, -0.62);
  ctx.quadraticCurveTo(1.35, -0.2, 0.9, -0.25); ctx.lineTo(-1.2, -0.25); ctx.quadraticCurveTo(-1.35, -0.85, -1.75, -0.95); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = SLEIGH.gold; ctx.lineWidth = small ? 0.2 : 0.12;
  ctx.beginPath(); ctx.moveTo(-1.6, 0.25); ctx.quadraticCurveTo(0.2, 0.45, 1.45, 0.15); ctx.stroke();   // 금 테
  ctx.lineWidth = small ? 0.22 : 0.15; ctx.beginPath();   // 썰매날: 앞에서 말려 올라간다
  ctx.moveTo(-1.85, 1.05); ctx.lineTo(1.5, 1.05); ctx.quadraticCurveTo(2.25, 0.95, 2.15, 0.35); ctx.quadraticCurveTo(2.05, 0.1, 1.85, 0.3);
  if (!small) for (const x of [-1.1, 0.9]) { ctx.moveTo(x, 0.6); ctx.lineTo(x, 1.05); }
  ctx.stroke();
}
function drawSleigh(P, c, U, t, dust, owner) {
  const st = sleighState, L = P.length > 1 ? P[P.length - 1].d : 0, small = U < 3;
  if (st.owner !== owner) Object.assign(st, { owner, face: 1, dir: { x: 1, y: 0 } });
  if (L > U * 2) { const b = trailAt(P, Math.min(L, U * 4)), dx = c.x - b.x, dy = c.y - b.y, dl = Math.hypot(dx, dy); if (dl > 1.5) st.dir = { x: dx / dl, y: dy / dl }; }   // 공 바로 앞 방향은 조금 먼 자리에서
  if (Math.abs(st.dir.x) > 0.2) st.face = Math.sign(st.dir.x);
  // 행렬은 공의 진행 방향으로 곧게 늘어서되 기울기는 ±43°까지(따라가는 카메라에서 공이 화면 위로 곧게 오를 때 세로로 쌓이지 않게)
  const ang = clamp(Math.atan2(st.dir.y, st.dir.x * st.face), -0.75, 0.75), f = { x: Math.cos(ang) * st.face, y: Math.sin(ang) }, ax = sleighAxes(f, st.face);
  const s = U * (P.length ? P[Math.min(P.length - 1, 2)].k : 1);
  const at = (back) => ({ x: c.x + (-f.x * back + ax.y.x * 0.88) * s, y: c.y + (-f.y * back + ax.y.y * 0.88) * s });   // 공에서 back단위 뒤, 루돌프 코 높이에 맞춘 자리
  const leadO = at(2.35 + 1.05), pairO = at(3.4 + 3.6), sledO = at(3.4 + 3.6 + 4.3);   // 루돌프 코끝은 공 가장자리(1.05단위 앞)에 닿는다
  const local = (o, x, y) => ({ x: o.x + (ax.x.x * x + ax.y.x * y) * s, y: o.y + (ax.x.y * x + ax.y.y * y) * s });
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const r0 = local(sledO, -1.6, 0), r1 = local(sledO, -10, 0.4), g = ctx.createLinearGradient(r0.x, r0.y, r1.x, r1.y);   // 썰매 뒤 금빛 빛 띠
  g.addColorStop(0, 'rgba(255,214,110,0.5)'); g.addColorStop(0.5, 'rgba(255,190,80,0.2)'); g.addColorStop(1, 'rgba(255,170,60,0)');
  ctx.fillStyle = g; ctx.beginPath();
  for (const [x, y] of [[-1.6, -0.75], [-10, 0.25], [-10, 0.55], [-1.6, 0.95]]) { const q = local(sledO, x, y); ctx.lineTo(q.x, q.y); }
  ctx.closePath(); ctx.fill();
  dust((q, fr, h) => {   // 공이 지나온 길의 금빛 별가루
    const r = Math.max(0.6, U * (0.12 + 0.18 * h) * q.k * (0.5 + 0.5 * fr));
    ctx.globalAlpha = Math.min(1, 1.3 * fr);
    if (h > 0.6 && r > 1) drawSparkle(q, r * 2.4 * (0.6 + 0.4 * Math.sin(t * 20 + h * 40)), '#fff2c0'); else { ctx.fillStyle = h > 0.3 ? '#ffd76a' : '#fff6d8'; ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill(); }
  });
  ctx.globalAlpha = 1;
  ctx.restore();
  if (!small) {   // 금빛 고삐: 썰매 앞 → 한 쌍의 가슴 → 루돌프 가슴(조금 처진다)
    ctx.save(); ctx.strokeStyle = SLEIGH.gold; ctx.lineWidth = Math.max(0.8, s * 0.1); ctx.lineCap = 'round';
    for (const [a, b] of [[local(sledO, 1.0, -0.65), local(pairO, 0.6, 0)], [local(pairO, 1.3, -0.2), local(leadO, 0.6, 0)]]) {
      const m = { x: (a.x + b.x) / 2 + ax.y.x * s * 0.6, y: (a.y + b.y) / 2 + ax.y.y * s * 0.6 };
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(m.x, m.y, b.x, b.y); ctx.stroke();
    }
    ctx.restore();
  }
  inSleighFrame(sledO, ax, s, () => drawSantaSleigh(small));
  if (!small) inSleighFrame(local(pairO, 0.35, -0.55), ax, s, () => drawReindeer(t, 1.1, SLEIGH.far, small));   // 한 쌍의 먼 쪽(조금 위·앞, 어둡게)
  inSleighFrame(pairO, ax, s, () => drawReindeer(t, 0, SLEIGH.fur, small));
  inSleighFrame(leadO, ax, s, () => drawReindeer(t, 2.2, SLEIGH.fur, small));
  ctx.save(); ctx.globalCompositeOperation = 'lighter';   // 루돌프 코(공): 빨갛게 숨 쉬는 빛
  ctx.fillStyle = radialFrom(c, U * 3, [[0, `rgba(255,60,50,${(0.7 + 0.25 * Math.sin(t * 6)).toFixed(3)})`], [0.4, 'rgba(255,40,40,0.32)'], [1, 'rgba(255,20,20,0)']]);
  ctx.beginPath(); ctx.arc(c.x, c.y, U * 3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// 상점 칸 견본: 칸의 네 점(공 → 꼬리)을 지난 길로 쓴다. 칸이 작아서 단위를 줄인다
function drawFancyIcon(pts, kind, radiusOf) {
  const c = pts[0], e = pts[pts.length - 1], sw = radiusOf(c) / 0.55, L = Math.hypot(e.x - c.x, e.y - c.y), t = fxTime();
  const P = resampleTrail([{ x: c.x, y: c.y, s: 1, d: 0 }, { x: e.x, y: e.y, s: 1, d: L }], 1.5), none = () => {};
  if (dragonPal(kind)) drawDragon(P, c, sw * 0.16, t, none, 'icon', dragonPal(kind)); else if (kind === 'trail-sleigh') drawSleigh(P, c, sw * 0.12, t, none, 'icon'); else drawComet(P, c, sw * 0.24, t, none);
  ellipseAt(c, sw * 0.13, sw * 0.13, '#ffffff');
}
// 상점 큰 미리 보기: 공이 at(0~1)을 따라 날아간다(u초, 1.1초에 끝). 가루는 화면에서 퍼진다
function drawFancyPreview(kind, at, u, ballR, box) {
  const path = (tt) => at(tt / 1.1), c = path(u), t = fxTime(), pal = dragonPal(kind), dragon = !!pal, sleigh = kind === 'trail-sleigh', U = ballR * (dragon ? 1.1 : sleigh ? 1.15 : 1);
  const P = resampleTrail(trailPath(path, u, box.w * (dragon ? 0.55 * (pal.len ?? 1) : sleigh ? 0.6 : 0.5), 0.8), U * 0.6);
  const place = (ts, age, k) => {
    const q = path(ts), sp = (25 + 45 * hash01(k + 0.75)) * age, a = hash01(k + 0.125) * Math.PI * 2;
    return { x: q.x + Math.cos(a) * sp, y: q.y + Math.sin(a) * sp + 30 * age * age, k: 1 };
  };
  const dust = (each) => trailDust(u, dragon ? 0.7 : 0.9, dragon ? 0.04 : 0.018, place, each);
  if (dragon) drawDragon(P, c, U, t, dust, 'preview', pal); else if (sleigh) drawSleigh(P, c, U, t, dust, 'preview'); else drawComet(P, c, U, t, dust);
}

// 상점 화면(state 'shop'). view: 'shop'(파는 것 전부) | 'inventory'(내 물건: 가진 것만, 입기·기본으로 되돌리기)
// 등번호는 닉네임처럼 HTML 입력칸을 캔버스 위에 띄워 받는다
const noInput = document.createElement('input');
Object.assign(noInput, { type: 'text', inputMode: 'numeric', maxLength: 2, autocomplete: 'off', placeholder: '0~99' });
noInput.setAttribute('aria-label', '등번호');
Object.assign(noInput.style, { position: 'fixed', display: 'none', boxSizing: 'border-box', padding: '0 8px', zIndex: '2', outline: 'none',
  border: '2px solid rgba(255,255,255,0.35)', borderRadius: '12px', background: 'rgba(8,16,30,0.85)', color: '#fff', font: `800 16px ${FONT}`, textAlign: 'center' });
document.body.appendChild(noInput);
noInput.addEventListener('input', () => {
  noInput.value = noInput.value.replace(/\D/g, '').slice(0, 2);
  if (game.shop && noInput.value !== '') game.shop.no = Number(noInput.value);
});

async function refreshWallet() {
  if (!loggedIn()) return;
  try { const res = await api('/me'); if (res.ok) { const d = await res.json(); setWallet(d); setGiftInfo(d); settleMissions(null, d); settleMySide(d); } else if (res.status === 401) logout('expired'); } catch { /* 이 브라우저에 남은 값으로 그린다 */ }
}
function openShop(view = 'shop') {
  game.shop = { view, tab: game.shop?.tab ?? 'bat', sel: null, no: Number.isInteger(wallet.look.no) ? wallet.look.no : 7, demo: performance.now(), busy: false };
  noInput.value = String(game.shop.no);
  game.state = 'shop';
  refreshWallet();
}
function selectItem(it) {
  const sh = game.shop;
  sh.sel = it.id; sh.demo = performance.now();
  if (it.slot === 'sound') {   // 고르면 소리를 들려준다. 소리를 꺼 두었으면 알려만 준다
    if (settings.sound) { Sound.init(); Sound.crack(0.8, it.id); } else toast('소리가 꺼져 있어요');
  }
}

async function shopRequest(path, body) {
  const res = await api(path, { method: 'POST', body });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) logout('expired');
  else setWallet(data);
  return { ok: res.ok, data };
}
async function equipItem(it, number, quiet = false) {
  try {
    const { ok, data } = await shopRequest('/shop/equip', number == null ? { item: it.id } : { item: it.id, number });
    if (!ok) { toast(data.error === 'bad_number' ? '0~99 사이 번호를 골라 주세요' : '입지 못했어요. 잠시 뒤 다시 해 주세요'); return false; }
    if (!quiet) toast(it.id === 'number-on' ? `등번호 ${number}번을 달았어요` : `${it.name} 입었어요`);
    return true;
  } catch { toast('입지 못했어요. 잠시 뒤 다시 해 주세요'); return false; }
}
async function buyItem(it) {
  const sh = game.shop;
  if (sh.busy) return;
  sh.busy = true;
  try {
    const { ok, data } = await shopRequest('/shop/buy', { item: it.id });
    if (!ok) { toast(data.error === 'not_enough_coins' ? '코인이 모자라요' : data.error === 'already_owned' ? '이미 가진 물건이에요' : data.error === 'not_on_sale' ? '지금은 살 수 없는 물건이에요' : '사지 못했어요. 잠시 뒤 다시 해 주세요'); return; }
    if (it.id === 'number-on') { toast('샀어요. 번호를 골라 달아 주세요'); return; }   // 등번호는 번호를 고른 뒤에 단다
    if (await equipItem(it, null, true)) toast(`샀어요 · ${it.name} 바로 입었어요`);
  } catch { toast('사지 못했어요. 잠시 뒤 다시 해 주세요'); } finally { sh.busy = false; }
}

// 코인 표시: 노란 동전 + 숫자. align 'right'면 x가 오른쪽 끝
function drawCoinPill(x, cy, coins, align = 'left') {
  const m = view.mobile, label = coins.toLocaleString(), h = m ? 26 : 30;
  ctx.font = font(m ? 13 : 15, 800);
  const w = ctx.measureText(label).width + (m ? 34 : 40), x0 = align === 'right' ? x - w : x;
  roundRect(x0, cy - h / 2, w, h, h / 2); ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fill();
  const r = h * 0.3, ccx = x0 + h / 2;
  ctx.beginPath(); ctx.arc(ccx, cy, r, 0, Math.PI * 2); ctx.fillStyle = '#f2c94c'; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = '#a67c0d'; ctx.stroke();
  text(label, ccx + r + 6, cy + 1, { size: m ? 13 : 15, weight: 800, align: 'left' });
  return { x: x0, y: cy - h / 2, w, h };
}

// 물건 칸 하나: 견본 그림, 이름, 가격이나 상태. 배트·헬멧·신발은 타자에게 입히는 것과 같은 함수로 작게 그린다.
// gift는 랭킹에서 고른 받는 사람(선물할 물건을 고르는 중): 상태는 내 것이 아니라 값과 그 사람이 입고 있는지
function drawItemCard(r, it, on, gift = null) {
  const m = view.mobile, t = teamById(settings.team), sw = r.h * (m ? 0.27 : 0.3), sx = r.x + (m ? 7 : 10) + sw, sy = r.y + r.h / 2;
  roundRect(r.x, r.y, r.w, r.h, 12);
  ctx.fillStyle = on ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)'; ctx.fill();
  if (on) { ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2.5; ctx.stroke(); }
  const dot = (fill, ring) => { ctx.beginPath(); ctx.arc(sx, sy, sw, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); if (ring) { ctx.lineWidth = 3; ctx.strokeStyle = ring; ctx.stroke(); } };
  const c = it.colors ?? {}, col = (name) => c[name] ?? BATTER_COLOR[name];
  if (it.slot === 'bat') { dot('rgba(255,255,255,0.1)'); drawBat({ x: sx - sw * 0.6, y: sy + sw * 0.6 }, { x: sx + sw * 0.5, y: sy - sw * 0.5 }, sw * 0.16, sw * 0.3, sw * 3, col, it.fx, true); }
  else if (it.slot === 'helmet') {
    const hc = c.helmet ?? (t ? tint(t.main, 0.75) : BATTER_COLOR.helmet);
    dot('rgba(255,255,255,0.1)'); drawHelmet({ x: sx, y: sy + sw * 0.22 }, sw * 0.52 / 0.13, null, () => hc, it.fx, true);
  } else if (it.slot === 'glove') {   // 호피는 반점, 고양이 발·곰 발바닥은 발바닥, 불꽃은 둘레 빛과 위로 솟는 불길(손 반지름 4.7cm를 칸 동그라미로 본다)
    if (it.fx === 'fire') gloveGlow({ x: sx, y: sy }, sw * 1.6, fxTime());
    dot(c.glove, 'rgba(0,0,0,0.25)');
    gloveMarks(it.fx, sx, sy, sw * 0.9, sw * 0.9, true);
    if (it.fx === 'fire') gloveFlames({ x: sx, y: sy - sw * 0.45 }, sw / 0.047 * 0.7, fxTime(), 0);
  } else if (it.slot === 'shoe') {   // 로켓 부츠 견본은 아래로 짧게 뿜고(칸 밖으로 안 나가게), 번개 운동화는 가끔 불꽃이 튄다
    dot('rgba(255,255,255,0.1)');
    const rocket = it.fx === 'rocket', act = rocket ? { v: 2.5, back: { x: -0.3, y: 0.95 }, fore: 1, seed: 0 } : it.fx === 'bolt' ? { v: 0, seed: 1 } : null;
    drawShoe({ x: sx - sw * (rocket ? 0.1 : 0.33), y: sy + sw * (rocket ? -0.05 : 0.1) }, sw * 5.5, 1, col, it.fx, true, act);
  } else if (it.slot === 'uniform') {
    const ring = it.fx === 'legend' ? GOLD.mid : it.fx === 'neon' ? 'rgba(40,238,255,0.95)' : it.fx === 'rainbow' ? '#ffffff' : it.fx === 'galaxy' ? '#a99bff' : it.fx === 'santa' ? FUR.fur : t ? (c.jersey ? t.main : t.accent) : BATTER_COLOR.accent;
    const fill = it.fx === 'rainbow' ? rainbowColors(() => null, { x: sx - sw * 0.2, y: sy - sw * 0.45, s: sw * 1.1 }, fxTime())('jersey')
      : it.fx === 'galaxy' ? galaxyColors(() => null, { x: sx + sw * 0.04, y: sy - sw * 0.18, s: sw * 0.8 }, fxTime())('jersey') : c.jersey ?? (t ? t.main : BATTER_COLOR.jersey);   // 은하수 띠가 칸 가운데를 지나게
    dot(fill, ring);
    if (it.fx === 'stripe') for (const u of [-0.6, -0.3, 0, 0.3, 0.6]) { const h = Math.sqrt(1 - u * u) * sw * 0.9; segment({ x: sx + u * sw, y: sy - h }, { x: sx + u * sw, y: sy + h }, 1.2, 1.2, hexAlpha(t ? t.main : BATTER_COLOR.accent, 0.6)); }   // 팀 색 세로 줄
    if (it.fx === 'check') {   // 검은 세로·가로 띠 셋씩(겹친 칸은 더 검다). 띠 끝이 칸 동그라미 밖으로 안 나가게 자른다
      const w = sw * 0.24;
      ctx.fillStyle = `rgba(${CHECK.ink},0.45)`;
      for (const u of [-0.5, 0, 0.5]) { const h = Math.sqrt(1 - ((Math.abs(u) * sw + w / 2) / sw) ** 2) * sw * 0.96; ctx.fillRect(sx + u * sw - w / 2, sy - h, w, 2 * h); }
      for (const u of [-0.5, 0, 0.5]) { const h = Math.sqrt(1 - ((Math.abs(u) * sw + w / 2) / sw) ** 2) * sw * 0.96; ctx.fillRect(sx - h, sy + u * sw - w / 2, 2 * h, w); }
    }
    if (it.fx === 'flower') for (const [u, v, k, ci, rot] of [[-0.12, -0.08, 0.5, 0, 0.3], [0.5, 0.48, 0.26, 1, 1.2], [-0.55, 0.52, 0.2, 2, 2]]) {   // 큰 꽃 하나와 작은 꽃 둘
      const p = { x: sx + u * sw, y: sy + v * sw }, r = k * sw;
      ctx.fillStyle = FLOWER.leaf; ctx.beginPath(); petalPath(p.x, p.y, r * 1.35, rot + 2.3, 0.5); ctx.fill();
      ctx.fillStyle = FLOWER.petal[ci]; ctx.beginPath();
      for (let j = 0; j < 5; j++) petalPath(p.x, p.y, r, rot + j * Math.PI * 0.4, 0.95);
      ctx.fill();
      ellipseAt(p, r * 0.22, r * 0.22, FLOWER.heart[ci]);
    }
    if (it.fx === 'galaxy') {   // 은하수 띠 위로 별 여섯이 반짝이고, 가운데 별은 밝을 때 네 갈래로 빛난다
      const tt = fxTime();
      [[-0.5, -0.35, 1], [0.35, -0.55, 0.7], [0.55, 0.2, 0.9], [-0.15, 0.55, 0.6], [-0.6, 0.25, 0.5], [0.1, 0.02, 1.2]].forEach(([u, v, k], i) => {
        const tw = 0.5 + 0.5 * Math.sin(tt * (1.6 + i * 0.4) + i * 1.9), p = { x: sx + u * sw, y: sy + v * sw }, r = Math.max(0.7, sw * 0.06 * k * (0.7 + 0.3 * tw));
        ctx.globalAlpha = 0.4 + 0.6 * tw; ellipseAt(p, r, r, GALAXY.star[i % 3]);
        if (i === 5 && tw > 0.55) drawSparkle(p, r * (3 + 6 * (tw - 0.55)), GALAXY.glint);
      });
      ctx.globalAlpha = 1;
    }
    if (it.fx === 'santa') {   // 산타 옷(2026-11-23): 검은 벨트·금 버클과 아래 흰 털
      ctx.save(); ctx.beginPath(); ctx.arc(sx, sy, sw * 0.96, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#17181c'; ctx.fillRect(sx - sw, sy + sw * 0.02, sw * 2, sw * 0.28);
      ctx.strokeStyle = GOLD.mid; ctx.lineWidth = Math.max(1, sw * 0.07); ctx.strokeRect(sx - sw * 0.17, sy + sw * 0.03, sw * 0.34, sw * 0.26);
      ctx.fillStyle = FUR.fur; ctx.fillRect(sx - sw, sy + sw * 0.5, sw * 2, sw * 0.3);
      ctx.restore();
    }
    if (it.fx === 'legend') {   // 금 줄무늬와 가끔 반짝임
      for (const u of [-0.56, -0.19, 0.19, 0.56]) { const h = Math.sqrt(1 - u * u) * sw * 0.84; segment({ x: sx + u * sw, y: sy - h }, { x: sx + u * sw, y: sy + h }, 1.2, 1.2, 'rgba(226,186,80,0.5)'); }
      const sp = (fxTime() / 2.3) % 1;
      if (sp < 0.3) drawSparkle({ x: sx + sw * 0.62, y: sy - sw * 0.62 }, sw * 0.45 * Math.sin(Math.PI * sp / 0.3), GOLD.glint);
    } else if (it.fx === 'neon') {   // 숨 쉬는 분홍 안쪽 고리
      ctx.strokeStyle = `rgba(255,62,212,${(0.45 + 0.5 * neonBreath(0.6)).toFixed(3)})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, sw * 0.55, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = `rgba(40,238,255,${(0.15 + 0.25 * neonBreath()).toFixed(3)})`; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(sx, sy, sw, 0, Math.PI * 2); ctx.stroke();
    }
  }
  else if (it.slot === 'trail') {
    if (it.id === 'trail-none') dot('rgba(255,255,255,0.1)');
    else { const note = it.id === 'trail-note'; drawTrailDots([0, 1, 2, 3].map((i) => ({ x: sx + sw * (note ? 0.55 : 0.9) - i * sw * 0.55, y: sy + i * sw * 0.25 })), it.id, () => sw * (note ? 0.42 : 0.55)); }   // 음표는 깃발이 이름 쪽으로 넘치지 않게 작게
  } else {
    dot('rgba(255,255,255,0.12)');
    text(it.slot === 'number' ? (it.id === 'number-on' ? (Number.isInteger(wallet.look.no) ? String(wallet.look.no) : '#') : '-') : '♪', sx, sy + 1, { size: m ? 13 : 15, weight: 800 });
  }
  const tx = sx + sw + (m ? 7 : 10), size = m ? 13 : 15;
  ctx.font = font(size, 700);
  const fit = Math.min(1, (r.x + r.w - 5 - tx) / ctx.measureText(it.name).width);   // 폰은 한 줄에 셋이라 긴 이름('토끼 슬리퍼')은 글자를 줄인다
  text(it.name, tx, sy - (m ? 8 : 9), { size: size * fit, weight: 700, align: 'left' });
  const soon = saleNow(it) === 'soon' ? [saleFrom(it), '#a8dcff'] : null;   // 겨울 한정: 기간 전에는 값 대신 여는 날
  const status = gift ? (gift.look[it.slot] === it.id ? ['입고 있음', 'rgba(255,255,255,0.6)'] : soon ?? (it.price ? [`${it.price.toLocaleString()}코인`, '#f2c94c'] : ['기본', 'rgba(255,255,255,0.6)']))
    : wearing(it) ? ['착용 중', '#8ef0a8'] : owns(it.id) ? [it.price ? '보유' : '기본', 'rgba(255,255,255,0.6)'] : soon ?? [`${it.price.toLocaleString()}코인`, '#f2c94c'];
  text(status[0], tx, sy + (m ? 10 : 12), { size: m ? 11 : 13, weight: 700, color: status[1], align: 'left' });
  if (it.sale) { ctx.strokeStyle = '#bfe6ff'; ctx.lineWidth = 1.2; ctx.beginPath(); snowPath(r.x + r.w - (m ? 8 : 10), r.y + (m ? 8 : 10), m ? 4 : 5, 0, false); ctx.stroke(); }   // 기간 한정 표시(눈송이)
}
// 기간 한정 물건(core catalog SALES): 오늘(한국 시간) 살 수 있는지, 여는 날·마지막 날 글('12월 1일부터'·'12월 31일까지')
const saleNow = (it) => saleOn(it, today());
const saleDay = (day) => { const [, m, d] = day.split('-').map(Number); return `${m}월 ${d}일`; };
const saleFrom = (it) => `${saleDay(SALES[it.sale].from)}부터`, saleUntil = (it) => `${saleDay(SALES[it.sale].to)}까지`;

// 미리 보기 칸: 같은 타자 그림을 칸에 맞춰 줄여 그린다(모바일에서는 뒤의 타자가 화면 끝에 걸려 잘 안 보여서).
// 등번호를 고를 때는 스윙을 마친 자세로 등을 보여 주고, 공 꼬리를 고를 때는 공 하나가 꼬리를 달고 날아간다.
// 헬멧·신발을 고를 때는 머리·발을 크게 당겨 보여 준다(2026-10-30 동물 헬멧·신발을 더하면서. 몸 전체로는 폰에서 머리가 손톱만 했다).
// 배트는 머리 위로 세운 배트와 가슴 위를 담는다(2026-11-03 고가 배트를 더하면서. 몸 전체로는 배트가 가는 줄이라 광선·결정이 안 보였다)
const PREVIEW_ZOOM = {
  bat: (k) => [k.hand, V.add(k.tip, [-0.12, 0.1, 0]), V.add(k.tip, [0.12, 0.1, 0]), V.add(k.head, [-0.3, 0.2, 0]), V.add(k.chest, [0.3, -0.15, 0])],
  helmet: (k) => [V.add(k.head, [-0.3, 0.38, 0]), V.add(k.head, [0.3, -0.3, 0])],
  glove: (k) => [V.add(k.hand, [-0.3, -0.28, 0]), V.add(k.hand, [0.3, 0.3, 0])],   // 장갑은 배트를 쥔 두 손 둘레(2026-11-10 호피 무늬·불꽃 장갑을 보이려고 더함)
  shoe: (k) => [V.add(k.feet.l, [-0.25, 0.2, 0]), V.add(k.feet.l, [0.3, -0.1, 0]), V.add(k.feet.r, [-0.25, 0.2, 0]), V.add(k.feet.r, [0.3, -0.1, 0])],
  // 유니폼은 헬멧부터 발까지(위로 솟은 방망이 끝은 빼서 몸이 크게 보인다. 2026-11-03 금장·네온 무늬를 보이려고 더함)
  uniform: (k) => [V.add(k.head, [0, 0.2, 0]), k.hand, V.add(k.feet.l, [0, -0.08, 0]), V.add(k.feet.r, [0, -0.08, 0]), V.add(k.knees.l, [-0.15, 0, 0]), V.add(k.knees.r, [0.15, 0, 0])],
  // 세리머니는 두 팔을 든 높이부터 발까지, 옆으로는 빠던 배트가 떨어지는 1루 쪽까지(2026-11-23)
  celebrate: (k) => [V.add(k.head, [-0.8, 0.75, 0]), V.add(k.head, [3.1, 0.75, 0]), V.add(k.feet.l, [0, -0.06, 0]), V.add(k.feet.r, [0, -0.06, 0])],
};
// 로켓 부츠·번개 운동화는 뛸 때 효과가 나서 신발 탭 미리 보기는 옆에서 본 제자리 전력 질주(허리 아래를 크게)로 보여 준다.
// 오른쪽으로 곧게 뛰는 길을 한 번 만들어 두고, 최고 빠르기에서 두 걸음 주기를 되풀이하며 몸을 늘 같은 자리로 옮겨 그린다
const RUN_SHOE_FX = ['rocket', 'bolt'];
let demoLeg = null;
function demoRunSkeleton() {
  demoLeg ??= makeLeg(0, [[0, 0], [120, 0]], SPRINT);
  const cad = SPRINT.cad[0] + SPRINT.cad[1] * SPRINT.top, tt = 6 + fxTime() % (2 / cad);
  const run = { ...routeState(demoLeg.route, demoLeg.track, SPRINT, tt), drawShift: 0, lookFoul: false, top: SPRINT.top };
  return { ...shiftSkeleton(runnerSkeleton(run), -run.x), soles: { l: 0, r: 0 } };   // 밑창은 길 위 실제 자리로 카메라를 재서 옮기기 전 값이 틀린다(옆에서 보면 안 보인다)
}
// 배트 탭 미리 보기는 저절로 되풀이한다(2026-11-03 유저 피드백 '상점에 배트 효과도 보이면 좋겠다', 사용자 결정 '저절로 되풀이'):
// BAT_DEMO.cycle초마다 공이 와서 타자가 치고, 효과 배트면 맞는 순간 효과(drawBatBurst)가 터진다. 효과 없는 배트는 스윙만. 배트를 고르면 처음부터(sh.demo)
const BAT_DEMO = { cycle: 2.5, hit: 1.0, come: 0.35, fly: 0.4 };
function batDemoAt(sh) {   // 기다리는 동안은 배트를 세운 준비 자세(손을 당기는 준비 동작은 배트가 카메라 쪽으로 누워 안 보여서 뺀다)
  const u = ((performance.now() - sh.demo) / 1000) % BAT_DEMO.cycle;
  return { u, tau: u >= BAT_DEMO.hit ? u - BAT_DEMO.hit : null };
}
function drawBatDemoBall(d) {   // 미리 보기 상자 안(타자와 같은 변환)에서 공이 오고, 맞으면 날아간다
  const H = [HIT_SPOT.x, HIT_SPOT.y, HIT_SPOT.z], from = [H[0] + 0.15, H[1] + 0.35, H[2] + 7], to = [H[0] - 2.5, H[1] + 2.2, H[2] + 5];
  let q = null;
  if (d.tau == null && d.u > BAT_DEMO.hit - BAT_DEMO.come) { const k = (d.u - (BAT_DEMO.hit - BAT_DEMO.come)) / BAT_DEMO.come; q = from.map((v, i) => lerp(v, H[i], k)); }
  else if (d.tau != null && d.tau < BAT_DEMO.fly) { const k = easeOut(d.tau / BAT_DEMO.fly); q = H.map((v, i) => lerp(v, to[i], k)); }
  const p = q && project(q[0], q[1], q[2]);
  if (!p) return;
  ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(2, BALL_R * p.s), 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
}
function drawShopPreview(box) {
  const sh = game.shop, runDemo = sh.tab === 'shoe' && RUN_SHOE_FX.includes(fxOf(currentLook().shoe)), demo = sh.tab === 'bat' ? batDemoAt(sh) : null, cel = sh.tab === 'celebrate' ? celebrateDemoAt(sh) : null;
  const k = runDemo ? demoRunSkeleton() : cel ? cel.k : batterSkeleton(sh.tab === 'number' ? SWING_TIME * 2 : demo?.tau ?? null);
  const frameK = demo || cel ? batterSkeleton(null) : k, zoom = runDemo ? null : PREVIEW_ZOOM[sh.tab];   // 배트·세리머니 칸 틀은 준비 자세로 잰다(움직이는 동안 틀이 흔들리지 않게)
  roundRect(box.x, box.y, box.w, box.h, 14);
  const g = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  g.addColorStop(0, 'rgba(20,40,70,0.9)'); g.addColorStop(0.62, 'rgba(26,74,48,0.9)'); g.addColorStop(1, 'rgba(120,86,52,0.9)');
  ctx.fillStyle = g; ctx.fill();
  if (runDemo) {   // 허리(1m)부터 땅까지, 몸 뒤 0.8m(불꽃)부터 앞 0.65m까지 담는 틀(신발이 크게 보이게). 발 따라 틀이 흔들리지 않게 고정된 자리로 잰다
    const back = project(-0.8, 0, 0), front = project(0.65, 0, 0), ground = project(0, 0, 0), top = project(0, 1.0, 0);
    if (!back || !front || !ground || !top) return;   // 따라가는 카메라가 아직 안 돌아왔다
    const sc = Math.min((box.w * 0.92) / (front.x - back.x), (box.h * 0.86) / (ground.y - top.y));
    ctx.save();
    roundRect(box.x, box.y, box.w, box.h, 14); ctx.clip();
    ctx.translate(box.x + box.w / 2, box.y + box.h * 0.93); ctx.scale(sc, sc); ctx.translate(-(back.x + front.x) / 2, -ground.y);
    drawFigureShadow(k);
    const C = batterColors();
    drawBatterFigure(k, (name) => C[name], 0);
    ctx.restore();
    return;
  }
  const pts = (zoom ? zoom(frameK) : [k.head, k.tip, k.hand, k.feet.l, k.feet.r, k.knees.l, k.knees.r]).map(batterPoint).filter(Boolean);
  if (demo) for (const [dx, dy] of [[-0.45, -0.3], [0.45, -0.3], [0, 0.35]]) { const p = project(HIT_SPOT.x + dx, HIT_SPOT.y + dy, HIT_SPOT.z); if (p) pts.push(p); }   // 맞는 자리 둘레(효과가 터지는 곳)도 담는다
  if (pts.length < 2) return;
  const minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y)) - (zoom ? 0 : 20), maxY = Math.max(...pts.map((p) => p.y)) + (zoom ? 0 : 12);
  const sc = Math.min((box.w * (zoom ? 0.9 : 0.8)) / (maxX - minX), (box.h * 0.9) / (maxY - minY));
  ctx.save();
  roundRect(box.x, box.y, box.w, box.h, 14); ctx.clip();
  if (zoom) { ctx.translate(box.x + box.w / 2, box.y + box.h / 2); ctx.scale(sc, sc); ctx.translate(-(minX + maxX) / 2, -(minY + maxY) / 2); }
  else { ctx.translate(box.x + box.w * (sh.tab === 'trail' ? 0.3 : 0.5), box.y + box.h * 0.05); ctx.scale(sc, sc); ctx.translate(-(minX + maxX) / 2, -minY); }
  const C = batterColors();
  if (cel?.c) drawCelebrationFigure(cel.c, cel.u, k);
  else { drawFigureShadow(k); if (demo) drawBatDemoBall(demo); drawBatterFigure(k, (name) => C[name], 0); }
  if (demo && demo.tau != null) {   // 효과 배트로 맞힌 순간 효과(게임과 같은 자리·같은 함수)
    const fx = fxOf(currentLook().bat), c = project(HIT_SPOT.x, HIT_SPOT.y, HIT_SPOT.z);
    if (c && BAT_BURSTS[fx]) drawBatBurst({ fx, t: demo.tau, seed: 7 }, c, demo.tau);
  }
  ctx.restore();
  const trail = currentLook().trail;
  if (sh.tab === 'trail' && trail !== 'trail-none') {   // 공이 왼쪽 아래에서 오른쪽 위로 날아간다(1.4초마다 다시)
    const u = ((performance.now() - sh.demo) / 1000) % 1.4;
    const at = (v) => ({ x: box.x + box.w * (0.38 + 0.55 * v), y: box.y + box.h * (0.62 - 0.5 * Math.sin(Math.min(1, v) * Math.PI * 0.75)) });
    const trailPts = [];
    for (let i = 1; i <= 12; i++) if (u - i * 0.025 > 0) trailPts.push(at((u - i * 0.025) / 1.1));
    if (u < 1.1) {
      if (fancyTrail(trail)) drawFancyPreview(trail, at, u, view.mobile ? 6 : 8, box);
      else drawTrailDots(trailPts, trail, () => (view.mobile ? 6 : 8));
      const b = at(u / 1.1);
      ctx.beginPath(); ctx.arc(b.x, b.y, view.mobile ? 6 : 8, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
    }
  }
}
// 세트 진행(2026-12-07 사용자 '세트 14개 모두'): 고른 물건이 든 세트를 아래 안내 줄 끝에 '고양이 세트 3/4'(가진 수)로, 다 입었으면 '완성'으로 붙인다.
// 물건이 세트 둘에 들면 많이 가진 쪽. 미리 보기 위에 띠로 얹으면 확대한 헬멧·무늬를 가려서 줄에 둔다
function setProgress(it) {
  const s = it && SETS.filter((x) => x.items.includes(it.id)).map((x) => ({ set: x, have: x.items.filter(owns).length })).sort((a, b) => b.have - a.have)[0];
  return s ? { ...s, name: SET_FX[s.set.id]?.name ?? '', done: setsOf(wallet.look).some((x) => x.id === s.set.id) } : null;
}
const setTail = (it) => { const p = setProgress(it); return !p ? '' : p.done ? ` · ${p.name} 세트 완성` : ` · ${p.name} 세트 ${p.have}/${p.set.items.length}`; };

function drawShop() {
  dim(0.86);
  const m = view.mobile, cx = view.w / 2, sh = game.shop, W = m ? view.w - 24 : 760, x0 = cx - W / 2, to = sh.giftTo;
  let y = m ? 16 : 24;
  if (to) sh.view = 'shop';
  const coinR = wallet.coins != null ? drawCoinPill(x0 + W, y + 17, wallet.coins, 'right') : null;
  if (to) {   // 랭킹에서 고른 사람에게 보낼 물건(선물하기): [상점 | 내 물건] 대신 받는 사람
    ctx.font = font(m ? 15 : 17, 800);
    text(fitText(`${to.nick}${tagText(to.tag)}에게 보낼 물건`, (coinR ? coinR.x - 10 : x0 + W) - x0 - 4), x0 + 4, y + 17, { size: m ? 15 : 17, weight: 800, align: 'left' });
  } else rowRects(cx, y, m ? 190 : 240, 34, 2, 6).forEach((r, i) => {   // [상점 | 내 물건]
    const v = i ? 'inventory' : 'shop';
    addButton(r, i ? '내 물건' : '상점', sh.view === v ? 'chipOn' : 'chip', () => { sh.view = v; sh.sel = null; });
  });
  y += 34 + (m ? 10 : 14);
  const tcols = m ? 5 : 9, tw = (W - (tcols - 1) * 6) / tcols, th = m ? 30 : 34;   // 종류 9개(2026-11-23 세리머니)가 PC 한 줄·폰 두 줄에 든다
  // 폰은 물건 칸이 한 줄에 셋(2026-10-30 물건이 늘어 가장 많은 배트가 12개). 미리 보기 칸 높이는 물건이 가장 많은 탭도
  // 닫기 버튼까지 화면에 들어가게 남는 높이로 정한다(탭마다 칸 높이가 바뀌지 않게). 키가 작은 폰(640px)에서도 들어간다
  // 2026-11-10 배트·헬멧이 17·16개가 되어 폰에서 여섯째 줄이 생겼다. 미리 보기 높이는 전처럼 다섯 줄(PC 넷)로 잡고, 그보다 많은 탭이 화면에 다 안 들어가면
  // 그 탭의 물건 칸만 랭킹처럼 끌어 넘긴다(shopList. 칸 높이 44px는 줄이지 않는다)
  const icols = m ? 3 : 4, gap = m ? 6 : 8, iw = (W - (icols - 1) * gap) / icols, ih = m ? 44 : 54;
  const maxRows = Math.min(m ? 5 : 4, Math.ceil(Math.max(...SHOP_SLOTS.map(([s]) => SHOP_ITEMS.filter((i) => i.slot === s).length)) / icols));
  const below = (m ? 10 : 14) + Math.ceil(SHOP_SLOTS.length / tcols) * (th + 6) + (m ? 6 : 10) + maxRows * (ih + 8) + (m ? 6 : 10) + 114 + 8;
  const pv = { x: x0, y, w: W, h: clamp(Math.min(view.h * 0.27, view.h - y - below), 110, 300) };
  if (to) {   // 미리 보기는 받는 사람이 고른 물건을 입은 모습
    lookOverride = { look: giftPreviewLook(to.look, shopItem(sh.sel)), team: to.team };
    try { drawShopPreview(pv); } finally { lookOverride = null; }
  } else drawShopPreview(pv);
  y += pv.h + (m ? 10 : 14);
  SHOP_SLOTS.forEach(([slot, label], i) => {
    const r = { x: x0 + (i % tcols) * (tw + 6), y: y + Math.floor(i / tcols) * (th + 6), w: tw, h: th };
    addButton(r, label, sh.tab === slot ? 'chipOn' : 'chip', () => { sh.tab = slot; sh.sel = null; sh.demo = performance.now(); });
  });
  y += Math.ceil(SHOP_SLOTS.length / tcols) * (th + 6) + (m ? 6 : 10);
  const list = SHOP_ITEMS.filter((it) => it.slot === sh.tab && (owns(it.id) || (sh.view === 'shop' && saleNow(it) !== 'over')));   // 기간이 끝난 한정 물건은 가진 사람에게만
  const full = Math.ceil(list.length / icols) * (ih + 8), room = Math.max(ih + 8, view.h - y - (m ? 6 : 10) - 114 - 8), scroll = full - 8 > room;
  const y0 = scroll ? beginScroll(shopList, `${sh.view}-${sh.tab}`, y, y + room) : y;
  if (!scroll) shopList.max = 0;
  list.forEach((it, i) => {
    const r = { x: x0 + (i % icols) * (iw + gap), y: y0 + Math.floor(i / icols) * (ih + 8), w: iw, h: ih };
    drawItemCard(r, it, sh.sel === it.id, to);
    if (scroll) scrollButton(shopList, r, it.name, () => selectItem(it)); else ui.buttons.push({ r, label: it.name, onTap: () => selectItem(it) });
  });
  if (scroll) endScroll(shopList, y0 + full - 8, x0 + W + (m ? 4 : 6));
  y += (scroll ? room : full) + (m ? 6 : 10);
  drawShopAction(y);
}

// 아래 버튼: 고른 물건에 따라 로그인 / 사기 / 착용하기 / 착용 중 / 등번호 달기. 상점 탭에서 기본이 아닌 물건을 고르면 오른쪽에 [선물하기](2026-11-10).
// 랭킹에서 고른 사람에게 보낼 물건을 고르는 중이면(sh.giftTo) [선물하기 · 값]과 취소(입은 모습 창으로)
function drawShopAction(y) {
  const m = view.mobile, cx = view.w / 2, sh = game.shop, sel = shopItem(sh.sel), bw = m ? view.w - 64 : 320, note = (s) => { const b = m ? 12 : 14; ctx.font = font(b, 600); text(s, cx, y + 10, { size: Math.min(b, Math.floor(b * (view.w - 24) / Math.max(1, ctx.measureText(s).width))), weight: 600, color: 'rgba(255,255,255,0.7)' }); };   // 폭을 넘으면 줄인다(세트 진행을 붙인 긴 줄)
  const btn = { x: cx - bw / 2, y: y + 24, w: bw, h: 46 }, to = sh.giftTo;
  const canGift = !to && loggedIn() && sh.view === 'shop' && giftable(sel) && saleNow(sel) === 'on', gw = m ? 100 : 110, main = canGift ? { ...btn, w: bw - gw - 8 } : btn;
  let showNo = false;
  if (to) {
    if (!sel) note('보낼 물건을 골라요 · 위는 받는 사람 모습이에요');
    else if (!giftable(sel)) note('기본 물건은 선물할 수 없어요');
    else if (saleNow(sel) !== 'on') note(saleNow(sel) === 'soon' ? `${sel.name} · 겨울 한정 · ${saleFrom(sel)} 보낼 수 있어요` : `${sel.name} · 판매가 끝났어요`);
    else if (to.look[sel.slot] === sel.id) { note(`${sel.name} · 이미 입고 있어요`); addButton(btn, '이미 가진 물건이에요', 'secondary', () => toast('이미 가진 물건이에요')); }
    else { note(`${sel.name} · ${sel.price.toLocaleString()}코인`); addButton(btn, `선물하기 · ${sel.price.toLocaleString()}코인`, 'primary', () => giftPicked(sel)); }
  } else if (!loggedIn()) {
    note(`${LOGIN.cta} 코인을 모아 꾸밀 수 있어요`);
    addButton(btn, LOGIN.button, LOGIN.style, startKakaoLogin);
  } else if (!sel) note(sh.view === 'shop' ? '고르면 위에서 미리 입어 봐요 · 코인은 점수의 1/100' : '가진 물건을 골라 입어요');
  else if (!owns(sel.id) && saleNow(sel) !== 'on') {   // 겨울 한정: 기간 전에는 미리 입어 보기만 한다
    const soon = saleNow(sel) === 'soon';
    note(soon ? `${sel.name} · 겨울 한정 · ${saleUntil(sel)}${setTail(sel)}` : `${sel.name} · 판매가 끝났어요`);
    addButton(main, soon ? `${saleFrom(sel)} 살 수 있어요` : '판매가 끝났어요', 'secondary', () => toast(soon ? `${saleFrom(sel)} 살 수 있어요` : '판매가 끝났어요'));
  } else if (!owns(sel.id)) {
    const can = (wallet.coins ?? 0) >= sel.price;
    note((can ? `${sel.name} · ${sel.price.toLocaleString()}코인${sel.sale ? ` · ${saleUntil(sel)}` : ''}` : `코인이 ${(sel.price - (wallet.coins ?? 0)).toLocaleString()}개 모자라요`) + setTail(sel));
    addButton(main, can ? `사기 · ${sel.price.toLocaleString()}코인` : '코인이 모자라요', can ? 'primary' : 'secondary', () => (can ? buyItem(sel) : toast('판을 더 쳐서 코인을 모아 보세요')));
  } else if (sel.id === 'number-on') {   // 번호 입력칸 + 달기
    showNo = true;
    note('0~99 사이 번호를 넣고 달기를 눌러요');
    const iw = m ? 90 : 100;
    Object.assign(noInput.style, { display: 'block', left: `${main.x}px`, top: `${main.y}px`, width: `${iw}px`, height: '46px' });
    addButton({ x: main.x + iw + 10, y: main.y, w: main.w - iw - 10, h: 46 }, '달기', 'primary', () => {
      const n = Number(noInput.value);
      if (noInput.value === '' || !Number.isInteger(n) || n < 0 || n > 99) { toast('0~99 사이 번호를 골라 주세요'); return; }
      noInput.blur(); equipItem(sel, n);
    });
  } else if (wearing(sel)) { note(`${sel.name} · 착용 중${setTail(sel)}`); addButton(main, '착용 중', 'secondary', () => {}); }
  else { note((sel.price ? `${sel.name} · 보유` : `${sel.name} · 기본`) + setTail(sel)); addButton(main, '착용하기', 'primary', () => equipItem(sel)); }
  if (canGift) addButton({ x: btn.x + bw - gw, y: btn.y, w: gw, h: 46 }, '선물하기', 'secondary', () => startGift(sel));
  if (!showNo && noInput.style.display !== 'none') noInput.style.display = 'none';
  addButton({ x: cx - 70, y: btn.y + 54, w: 140, h: 36 }, to ? '취소' : '닫기', 'link', () => { noInput.blur(); if (to) closeGiftShop(); else goTitle(); });
}

// ===== 선물하기 =====
// 2026-11-10 패들렛 의견 '아이템 선물하기 기능? 돈이 남아요', 사용자 결정. 친구 기능 없이 닉네임을 적어 보내고, 닉네임이 겹치면 계정마다 바뀌지 않는
// #번호(서버 tag, '골든#4821')로 고른다. 번호는 내 정보 카드·입은 모습 창·선물 찾기에만 보인다(랭킹 줄은 그대로).
// 상점 물건만 보내고(코인은 주고받지 않는다) 보낸 사람 코인에서 상점 값이 빠진다. 하루 GIFTS_PER_DAY번, 10구 랭킹 판을 GIFT_MIN_GAMES판 넘게 친 계정만이고 정하는 것은 서버다(worker/src/gifts.js).
// 길: 상점에서 물건을 고르고 [선물하기] → 받는 사람 찾기(닉네임 적기·최근 보낸 사람·랭킹, step 'find') → 확인(받는 사람 모습과 #번호, step 'confirm') → 보냄.
// 랭킹·팀원 창에서 사람을 누른 입은 모습 창의 [선물하기]는 그 사람에게 보낼 물건을 상점에서 고른다(game.shop.giftTo, 미리 보기도 그 사람 모습).
// 받는 쪽은 메뉴에 '선물이 왔어요' 띠(안 본 선물만, /me의 gifts)가 뜨고, 누르면 내 물건에서 그 물건을 보여 준다. 입는 것은 직접 한다(거절은 없다)
const tagText = (tag) => (Number.isInteger(tag) ? `#${String(tag).padStart(4, '0')}` : '');
const myTag = () => { const t = loggedIn() ? store.get('accountTag', null) : null; return Number.isInteger(t) ? t : null; };
const giftable = (it) => !!it && it.price > 0;
// /me 답에서 받은 것: 안 본 받은 선물(inbox), 랭킹 판 수(games), 오늘 더 보낼 수 있는 수(left). 모르면 null.
// seen은 이번에 띠를 눌러 본 선물(본 것으로 적는 요청보다 /me 답이 먼저 와도 띠를 다시 안 띄운다)
const giftBox = { inbox: [], games: null, left: null, seen: new Set() };
function setGiftInfo(d) {
  if (Number.isInteger(d?.tag)) store.set('accountTag', d.tag);
  if (Array.isArray(d?.gifts)) giftBox.inbox = d.gifts.filter((g) => shopItem(g?.item) && !giftBox.seen.has(g.id));
  if (Number.isInteger(d?.games)) giftBox.games = d.games;
  if (Number.isInteger(d?.giftsLeft)) giftBox.left = d.giftsLeft;
}
function resetGiftInfo() { Object.assign(giftBox, { inbox: [], games: null, left: null }); giftBox.seen.clear(); }
// 받는 사람 한 명: 찾기 결과·랭킹 줄·최근 보낸 사람을 같은 모양으로 { nick, tag, team, title(칭호 id), look }
const giftPerson = (p) => ({ nick: String(p.nick ?? ''), tag: p.tag, team: p.team ?? null, title: p.title ?? null, look: cleanLook(p.look) });
// 최근 보낸 사람(이 기기, 친구 목록 대신 GIFT_RECENT명, 보낸 차례)
const GIFT_RECENT = 5;
function giftRecent() {
  const v = loggedIn() ? store.get('giftRecent', []) : [];
  return (Array.isArray(v) ? v : []).filter((p) => Number.isInteger(p?.tag) && typeof p.nick === 'string').slice(0, GIFT_RECENT).map(giftPerson);
}
const rememberGiftTo = (p) => store.set('giftRecent', [p, ...giftRecent().filter((x) => x.tag !== p.tag)].slice(0, GIFT_RECENT));
// 서버가 거절한 까닭(worker/src/gifts.js의 오류 이름)을 사람 말로
const GIFT_ERRORS = {
  not_enough_coins: () => '코인이 모자라요',
  already_owned: () => '이미 가진 물건이에요',
  daily_limit: () => `오늘은 ${GIFTS_PER_DAY}번 다 보냈어요 · 내일 다시 보낼 수 있어요`,
  not_enough_games: (d) => `10구 랭킹 판을 ${GIFT_MIN_GAMES}판 넘게 치면 선물할 수 있어요${Number.isInteger(d?.games) ? ` · 지금 ${d.games}판` : ''}`,
  self: () => '나에게는 보낼 수 없어요',
  no_player: () => '찾는 사람이 없어요',
  free_item: () => '기본 물건은 선물할 수 없어요',
  hidden: () => '랭킹에서 숨긴 계정은 선물할 수 없어요',   // 운영 명령으로 숨긴 계정(2026-11-19)
  not_on_sale: () => '지금은 보낼 수 없는 물건이에요',   // 겨울 한정 같은 기간 한정 물건(2026-11-23)
};
// 보내기 전에 막히는 까닭(알고 있는 값으로만, 서버가 다시 본다). 없으면 null
function giftBlock(it) {
  if (!loggedIn()) return `${LOGIN.cta} 선물할 수 있어요`;
  if (giftBox.games != null && giftBox.games <= GIFT_MIN_GAMES) return GIFT_ERRORS.not_enough_games({ games: giftBox.games });
  if (giftBox.left === 0) return GIFT_ERRORS.daily_limit();
  if (saleNow(it) !== 'on') return GIFT_ERRORS.not_on_sale();
  if ((wallet.coins ?? 0) < it.price) return `코인이 ${(it.price - (wallet.coins ?? 0)).toLocaleString()}개 모자라요`;
  return null;
}
// 받는 사람이 고른 물건을 입은 모습(랭킹에서 고른 사람에게 보낼 물건을 고를 때 미리 보기). 등번호는 그 사람 번호, 없으면 7
function giftPreviewLook(look, it) {
  if (!it) return look;
  const out = { ...look, [it.slot]: it.id };
  if (it.id === 'number-on') out.no = Number.isInteger(look.no) ? look.no : 7;
  return out;
}

// 상점에서 고른 물건으로 받는 사람 찾기를 연다
function startGift(it) {
  const why = giftBlock(it);
  if (why) { toast(why); return; }
  game.gift = { step: 'find', item: it.id, to: null, from: 'shop', find: { status: 'idle', players: [] }, busy: false };
  giftInput.value = ''; giftList.key = '';
  game.state = 'gift';
}
// 입은 모습 창의 [선물하기]. 선물 찾기에서 랭킹으로 왔으면 그 물건으로 확인, 아니면 그 사람에게 보낼 물건을 상점에서 고른다
function giftFromRank(v) {
  const to = giftPerson({ ...v, title: v.titleId });
  if (game.rankBack === 'gift' && game.gift?.item) { Object.assign(game.gift, { to, step: 'confirm' }); game.state = 'gift'; return; }
  openShop('shop');
  game.shop.giftTo = to;
}
function giftPicked(it) {   // 랭킹에서 고른 사람에게 보낼 물건을 상점에서 골랐다
  const why = giftBlock(it);
  if (why) { toast(why); return; }
  game.gift = { step: 'confirm', item: it.id, to: game.shop.giftTo, from: 'rank', busy: false };
  game.state = 'gift';
}
function closeGiftShop() { game.shop.giftTo = null; game.state = 'ranking'; }   // 입은 모습 창으로(rankView 그대로)
function giftBack() {   // 확인 → 찾기(상점에서 왔으면) 또는 상점, 찾기 → 상점(고르던 물건 그대로)
  const g = game.gift;
  giftInput.blur();
  if (g.step === 'confirm' && g.from === 'shop') { g.step = 'find'; return; }
  game.state = 'shop';
}
function pickGiftTo(p) {
  const g = game.gift;
  Object.assign(g, { to: p, step: 'confirm' });
  giftInput.blur();
  if (g.find.status === 'idle') refreshGiftTo(p);   // 최근 보낸 사람: 남겨 둔 모습으로 먼저 보이고 지금 모습·칭호로 바꾼다
}
async function refreshGiftTo(p) {
  try {
    const res = await api(`/players?nick=${encodeURIComponent(`${p.nick}${tagText(p.tag)}`)}`);
    const now = res.ok ? (await res.json()).players?.find((x) => x.tag === p.tag) : null;
    if (now && game.gift?.to?.tag === p.tag) game.gift.to = giftPerson(now);
  } catch { /* 남겨 둔 모습으로 보인다(서버는 번호로 보낸다) */ }
}

// 받는 사람 찾기: 적은 닉네임(앞뒤 빈칸 뺌)과 정확히 같은 사람(나는 빼고), '닉네임#번호'면 그 한 명
async function findGiftTo() {
  const g = game.gift, q = giftInput.value.trim();
  if (!q) { toast('닉네임을 적어 주세요'); return; }
  if (g.find.status === 'loading') return;
  giftInput.blur();   // 폰 키보드를 닫아 찾은 줄이 보이게
  g.find = { status: 'loading', players: [], q };
  try {
    const res = await api(`/players?nick=${encodeURIComponent(q)}`);
    if (res.status === 401) { logout('expired'); game.state = 'shop'; return; }
    const d = await res.json().catch(() => ({}));
    if (game.gift !== g) return;   // 그 사이 나갔다
    if (!res.ok) { g.find = { status: res.status === 400 ? 'none' : 'error', players: [], q, busy: res.status === 429 }; return; }
    const players = (d.players ?? []).filter((x) => Number.isInteger(x.tag)).map(giftPerson);
    g.find = { status: players.length ? 'ok' : 'none', players, q };
  } catch { if (game.gift === g) g.find = { status: 'error', players: [], q }; }
}

async function sendGift() {
  const g = game.gift, it = shopItem(g.item), to = g.to;
  if (g.busy) return;
  g.busy = true;
  try {
    const res = await api('/shop/gift', { method: 'POST', body: { to: to.tag, item: it.id } });
    const d = await res.json().catch(() => ({}));
    if (res.status === 401) { logout('expired'); game.state = 'shop'; return; }
    setWallet(d);
    if (Number.isInteger(d.giftsLeft)) giftBox.left = d.giftsLeft;
    if (Number.isInteger(d.games)) giftBox.games = d.games;
    if (!res.ok) {
      if (d.error === 'daily_limit') giftBox.left = 0;
      toast(GIFT_ERRORS[d.error]?.(d) ?? '보내지 못했어요. 잠시 뒤 다시 해 주세요');
      return;
    }
    const sent = { ...to, nick: d.to?.nick ?? to.nick };   // 그 사이 닉네임을 바꿨으면 지금 닉네임
    rememberGiftTo(sent);
    toast(`보냈어요 · ${sent.nick}${tagText(sent.tag)}에게 ${it.name}`);
    if (g.from === 'rank') closeGiftShop(); else game.state = 'shop';
  } catch { toast('보내지 못했어요. 잠시 뒤 다시 해 주세요'); } finally { g.busy = false; }
}

// 메뉴 '선물이 왔어요' 띠를 누르면: 본 것으로 적고(못 적으면 다음에 다시 뜬다) 내 물건에서 맨 위 선물을 고른 채로 연다
function openGiftInbox() {
  const list = giftBox.inbox, g0 = list[0], it = shopItem(g0?.item);
  list.forEach((g) => giftBox.seen.add(g.id));
  giftBox.inbox = [];
  api('/gifts/seen', { method: 'POST', body: { ids: list.map((g) => g.id) } }).catch(() => {});
  openShop('inventory');
  if (!it) return;
  Object.assign(game.shop, { tab: it.slot, sel: it.id, demo: performance.now() });
  toast(`${it.name} · ${g0.from?.nick ? `${g0.from.nick}${tagText(g0.from.tag)}님이 보냈어요` : '선물로 받았어요'} · 착용하기로 입어요`);
}

// 받는 사람 닉네임 칸(닉네임 칸처럼 캔버스 위에 띄운다). 닉네임 10자 + ' #' + 번호 5자리
const giftInput = document.createElement('input');
Object.assign(giftInput, { type: 'text', maxLength: 17, autocomplete: 'off', spellcheck: false, placeholder: '닉네임 또는 닉네임#1234', enterKeyHint: 'search' });
giftInput.setAttribute('aria-label', '받는 사람 닉네임');
Object.assign(giftInput.style, {
  position: 'fixed', display: 'none', boxSizing: 'border-box', padding: '0 12px', zIndex: '2', outline: 'none',
  border: '2px solid rgba(255,255,255,0.35)', borderRadius: '12px', background: 'rgba(8,16,30,0.85)', color: '#fff',
  font: `700 16px ${FONT}`, textAlign: 'center',   // 16px보다 작으면 아이폰이 입력할 때 화면을 확대한다
});
document.body.appendChild(giftInput);
const giftList = { scroll: 0, max: 0, drag: null, key: '', top: 0, bottom: 0 };   // 찾은 사람·최근 보낸 사람 줄(넘치면 끌어 넘긴다)

// 닉네임 뒤에 흐린 #번호. align 'center'면 x가 둘을 합친 가운데. 합친 폭을 돌려준다
function drawNickTag(nick, tag, x, cy, size, align = 'left') {
  const label = tagText(tag), ts = Math.round(size * 0.8);
  ctx.font = font(size, 800);
  const nw = ctx.measureText(nick).width;
  ctx.font = font(ts, 700);
  const tw = label ? ctx.measureText(label).width + 4 : 0, x0 = align === 'center' ? x - (nw + tw) / 2 : x;
  text(nick, x0, cy, { size, weight: 800, align: 'left' });
  if (label) text(label, x0 + nw + 4, cy + 1, { size: ts, weight: 700, color: 'rgba(255,255,255,0.45)', align: 'left' });
  return nw + tw;
}
// 받는 사람 한 줄: 팀 색 점, 닉네임#번호, 대표 칭호 배지, 오른쪽 팀 이름과 ›
function drawGiftRow(r, p) {
  const m = view.mobile, t = TOSS ? null : teamById(p.team), cy = r.y + r.h / 2, size = m ? 15 : 16, badge = titleById(p.title), bs = m ? 10 : 11;
  roundRect(r.x, r.y, r.w, r.h, 12); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
  if (t) { ctx.beginPath(); ctx.arc(r.x + 22, cy, 8, 0, Math.PI * 2); ctx.fillStyle = t.main; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = t.accent; ctx.stroke(); }
  text('›', r.x + r.w - 14, cy, { size: size + 6, weight: 700, color: 'rgba(255,255,255,0.5)', align: 'right' });
  const right = r.x + r.w - 30;
  if (t) text(t.short, right, cy, { size: m ? 12 : 13, weight: 700, color: 'rgba(255,255,255,0.6)', align: 'right' });
  ctx.font = font(m ? 12 : 13, 700);
  const end = right - (t ? ctx.measureText(t.short).width + 10 : 0), x = r.x + 40 + drawNickTag(p.nick, p.tag, r.x + 40, cy, size) + 8;
  if (badge && x + titleBadgeW(badge.short, bs) <= end) titleBadge(x, cy, badge, bs);
}

function drawGift() {
  dim(0.86);
  giftList.max = 0;
  if (game.gift.step === 'confirm') drawGiftConfirm(); else drawGiftFind();
}
function drawGiftFind() {
  const m = view.mobile, cx = view.w / 2, g = game.gift, it = shopItem(g.item), W = m ? view.w - 32 : 460, x0 = cx - W / 2, f = g.find, soft = 'rgba(255,255,255,0.6)';
  let y = view.h * (m ? 0.06 : 0.08);
  text('누구에게 보낼까요?', cx, y, { size: m ? 22 : 28, weight: 800 });
  y += m ? 28 : 34;
  text(`${it.name} · ${it.price.toLocaleString()}코인`, cx, y, { size: m ? 13 : 15, weight: 700, color: '#f2c94c' });
  y += m ? 20 : 26;
  const bw = m ? 72 : 84, iw = W - bw - 8;
  Object.assign(giftInput.style, { display: 'block', left: `${x0}px`, top: `${y}px`, width: `${iw}px`, height: '44px' });
  addButton({ x: x0 + iw + 8, y, w: bw, h: 44 }, '찾기', 'primary', findGiftTo);
  y += 44 + (m ? 16 : 20);
  text('같은 닉네임이 여럿이면 #번호로 골라요', cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  y += m ? 26 : 32;
  const rows = f.status === 'ok' ? f.players : f.status === 'idle' ? giftRecent() : [];
  const head = f.status === 'ok' ? (rows.length > 1 ? `같은 닉네임이 ${rows.length}명이에요 · #번호로 골라요` : '찾은 사람') : rows.length ? '최근 보낸 사람' : '';
  const say = { loading: '찾는 중…', none: '찾는 사람이 없어요', error: f.busy ? '요청이 많아요. 잠시 뒤 다시 해 주세요' : '찾지 못했어요. 잠시 뒤 다시 해 주세요' }[f.status];
  if (say) text(say, cx, y + 10, { size: m ? 14 : 16, weight: 600, color: 'rgba(255,255,255,0.8)' });
  if (head) { text(head, x0 + 4, y, { size: m ? 12 : 13, weight: 800, color: f.status === 'ok' ? '#f2c94c' : soft, align: 'left' }); y += m ? 16 : 20; }
  if (rows.length) {
    const step = m ? 52 : 50;
    let ry = beginScroll(giftList, `${f.status}:${f.q ?? ''}`, y, view.h - (m ? 152 : 162));
    for (const p of rows) {
      const r = { x: x0, y: ry, w: W, h: step - 6 };
      drawGiftRow(r, p);
      scrollButton(giftList, r, `받는 사람 ${p.nick}${tagText(p.tag)}`, () => pickGiftTo(p));
      ry += step;
    }
    endScroll(giftList, ry - 6, x0 + W + 6);
  }
  addButton({ x: cx - 110, y: view.h - (m ? 144 : 154), w: 220, h: 36 }, '랭킹에서 고르기 ›', 'link', () => { giftInput.blur(); openRanking('gift'); });
  addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, '‹ 상점으로', 'secondary', giftBack);
}
// 확인: 받는 사람 모습(입은 모습 창과 같은 그림)과 닉네임#번호, 보낼 물건과 보낸 뒤 내 코인. 그 사람이 입고 있는 물건이면 못 보낸다(가진 물건)
function drawGiftConfirm() {
  const m = view.mobile, cx = view.w / 2, g = game.gift, it = shopItem(g.item), to = g.to, t = TOSS ? null : teamById(to.team), title = titleById(to.title);
  let y = view.h * (m ? 0.06 : 0.08);
  text('선물 보내기', cx, y, { size: m ? 15 : 17, weight: 800, color: '#f2c94c' });
  y += m ? 30 : 38;
  drawNickTag(to.nick, to.tag, cx, y, m ? 22 : 28, 'center');
  y += m ? 26 : 32;
  text(`${title ? `${title.name} · ` : ''}${t?.name ?? ''}`, cx, y, { size: m ? 12 : 14, weight: 600, color: 'rgba(255,255,255,0.7)' });
  y += m ? 18 : 22;
  const bw = m ? view.w - 40 : 420, bh = Math.max(120, Math.min(m ? 300 : 340, view.h - y - (m ? 230 : 240)));
  drawLookFigure({ x: cx - bw / 2, y, w: bw, h: bh }, to.look, to.team);
  y += bh + (m ? 22 : 26);
  const have = to.look[it.slot] === it.id, coins = wallet.coins ?? 0, left = giftBox.left;
  text(`보낼 물건 · ${it.name} · ${it.price.toLocaleString()}코인`, cx, y, { size: m ? 14 : 16, weight: 800 });
  y += m ? 22 : 26;
  text(have ? '이미 입고 있는 물건이라 보낼 수 없어요' : `보내면 내 코인 ${Math.max(0, coins - it.price).toLocaleString()}${left != null ? ` · 오늘 ${Math.max(0, left - 1)}번 더 보낼 수 있어요` : ''}`, cx, y, { size: m ? 12 : 14, weight: 600, color: have ? '#ff8a8a' : 'rgba(255,255,255,0.75)' });
  y += m ? 20 : 24;
  text('받으면 바로 그 사람 물건이 돼요', cx, y, { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  const sw = m ? view.w - 64 : 320, label = have ? '이미 가진 물건이에요' : g.busy ? '보내는 중…' : `보내기 · ${it.price.toLocaleString()}코인`;
  addButton({ x: cx - sw / 2, y: view.h - (m ? 150 : 160), w: sw, h: 48 }, label, have || g.busy ? 'secondary' : 'primary', () => (have ? toast('이미 가진 물건이에요') : sendGift()));
  addButton({ x: cx - 90, y: view.h - (m ? 96 : 104), w: 180, h: 48 }, '‹ 다시 고르기', 'link', giftBack);
}

// ===== 시작 화면과 끝 화면 =====
// 시작 화면에는 "탭해서 시작"과 [좌타 | 우타]만 둔다(2026-10-28 사용자 피드백). 빈 곳 어디를 눌러도 시작한다.
// 다른 모드와 설정은 오른쪽 위 메뉴에 있다. 누르면 늘 10구 도전(매번 다른 공)이다(2026-10-30 오늘의 10구를 없앰)
// 로그인 안 한 사람이 10구 판을 시작하면 먼저 카카오 로그인을 권한다(아래 drawLoginPrompt).
// 도전장을 열었으면 그 공으로 친다(랭킹이 없어 로그인을 묻지 않는다). 팀을 아직 안 고른 사람(처음 온 사람)은 팀 고르기·로그인 권유 없이 바로 첫 공이다
// (2026-11-16 사용자 '추천 순서대로': 전에는 열자마자 팀 고르기, 시작 화면, 탭으로 세 번 눌러야 첫 공이었다. 팀은 첫 판 끝 화면에서 고른다)
function startDefault() {
  if (game.duel) { startGame('challenge', false, { duel: true }); return; }
  if (TOSS ? !hasPlayed() : !settings.team) { startGame('challenge'); return; }   // 처음 온 사람은 바로 친다(토스판은 팀이 없어 친 적이 있는지로)
  if (askLoginToday()) game.state = 'loginPrompt';
  else startGame('challenge');
}

const OG_SHOT = new URLSearchParams(location.search).has('og');
function drawTitle(time) {
  dim(0.6);
  const m = view.mobile, cx = view.w / 2, cy = view.h * 0.38;
  // 폰은 타자를 화면 안으로 당겨 그려서(MOBILE_BATTER_SHIFT) 글자 뒤에 겹친다. 글자 뒤에 위아래가 부드러운 어두운 띠를 깐다(2026-11-05 사용자가 시안 A로 고름)
  if (m) {
    const y0 = cy - 140, h = 280, g = ctx.createLinearGradient(0, y0, 0, y0 + h);
    g.addColorStop(0, 'rgba(4,9,18,0)'); g.addColorStop(0.22, 'rgba(4,9,18,0.72)'); g.addColorStop(0.78, 'rgba(4,9,18,0.72)'); g.addColorStop(1, 'rgba(4,9,18,0)');
    ctx.fillStyle = g; ctx.fillRect(0, y0, view.w, h);
  }
  text('끝내기', cx, cy - (m ? 70 : 92), { size: m ? 16 : 20, weight: 700, color: '#f2c94c' });
  text('walkoff', cx, cy - (m ? 30 : 40), { size: m ? 52 : 76, weight: 900, shadow: true });
  const duel = game.duel;
  if (duel) drawDuelCard(duel, cx, cy + (m ? 28 : 36));   // 주소로 연 도전장은 규칙 세 줄 자리에
  else {
    const lines = ['기회 10번, 타이밍만 맞춰 쳐 내세요.', '존 밖 공을 골라내면 기회가 1번 늘어요.', '마지막 기회는 9회말 끝내기 찬스, 점수 2배예요.'];
    lines.forEach((l, i) => text(l, cx, cy + (m ? 28 : 36) + i * (m ? 24 : 30), { size: m ? 13 : 17, weight: 500, color: 'rgba(255,255,255,0.85)' }));
  }
  drawBatsToggle(cy + (m ? 112 : 134));
  if (!touchFirst()) text('← → 키로도 바꿀 수 있어요', cx, cy + 168, { size: 13, weight: 500, color: 'rgba(255,255,255,0.55)' });
  ctx.globalAlpha = 0.6 + 0.4 * Math.sin(time * 4);
  pill(`${touchFirst() ? '탭해서' : '스페이스바 · 빈 곳 클릭으로'} ${duel ? '도전' : '시작'}`, cx, cy + (m ? 164 : 214), { size: m ? 16 : 18, bg: '#f2c94c', color: '#1b1405' });
  ctx.globalAlpha = 1;
  if (duel) {   // 도전장을 나가 랭킹 판으로(연속 기록 줄 자리). 도전장 공은 보낸 사람이 친 주의 투수라서 이번 주 투수 줄은 넣지 않는다
    const label = '10구 도전 하기';
    ctx.font = font(14, 600);
    const lw = ctx.measureText(label).width + 40;
    addButton({ x: cx - lw / 2, y: cy + (m ? 196 : 250) - 15, w: lw, h: 30 }, label, 'link', () => { leaveDuel(); startDefault(); });
  } else {
    // 이번 주 투수 두 줄. 링크 미리보기 그림(scripts/og-image.js, ?og=1)에는 주마다 바뀌는 줄을 넣지 않고 아래 줄도 옛 자리에 둔다
    const week = OG_SHOT ? null : weekPitcherLines(), below = week ? (m ? 50 : 58) : 0;
    if (week) {
      text(week[0], cx, cy + (m ? 200 : 254), { size: m ? 12 : 15, weight: 700, color: '#f2c94c' });
      text(week[1], cx, cy + (m ? 218 : 276), { size: m ? 11 : 13, weight: 500, color: 'rgba(255,255,255,0.7)' });
    }
    const streak = playStreak(), hot = !playedDays().has(today()) && streak >= 1;   // 이어 친 날이 있는데 오늘 아직 안 쳤으면 노랗게 보여 오늘도 치게 한다
    const line = hot ? (streak >= 2 ? `${streak}일 연속 중 · 오늘 치면 ${streak + 1}일` : '오늘 치면 2일 연속')
      : `${streak >= 2 ? `${streak}일 연속 · ` : ''}주간 랭킹은 이번 주 최고 기록이에요`;
    text(line, cx, cy + (m ? 196 : 250) + below, { size: m ? 11 : 13, weight: hot ? 600 : 500, color: hot ? 'rgba(242,201,76,0.9)' : 'rgba(255,255,255,0.6)' });
    if (!OG_SHOT) {   // 오늘의 미션 한 줄(2026-11-23). 누르면 오늘의 미션 화면. 링크 미리보기 그림에는 날마다 바뀌는 것을 넣지 않는다
      const my = cy + (m ? 196 : 250) + below + (m ? 22 : 28), label = `${missionSummary()} ›`;
      ctx.font = font(m ? 12 : 14, 700);
      const lw = Math.min(view.w - 32, ctx.measureText(label).width + 28);
      addButton({ x: cx - lw / 2, y: my - 14, w: lw, h: 28 }, label, 'link', () => openMissions('title'));
    }
  }
  const mb = menuButtonRect();   // 오른쪽 위 '≡ 메뉴'(안 읽은 새 소식이나 안 본 받은 선물은 NEW), 메뉴를 한 번도 안 연 사람에게는 아래 말풍선
  drawMenuButton(mb, newsUnread() || (loggedIn() && giftBox.inbox.length > 0));
  ui.buttons.push({ r: mb.hit, label: '메뉴', onTap: openMenu });
  if (hasPlayed() && !store.get('menuSeen', false)) ui.buttons.push({ r: drawMenuBubble(mb), label: '메뉴 안내', onTap: openMenu });
  if (loggedIn() && wallet.coins != null) {   // 메뉴 옆 코인. 누르면 상점
    const r = drawCoinPill(mb.x - 8, mb.y + mb.h / 2, wallet.coins, 'right');
    ui.buttons.push({ r, label: '코인', onTap: () => openShop('shop') });
  }
}

// 시작 화면의 도전장·대결 상대: 보낸 사람(상대)과 점수, 그 판 전광판 불, 아래 한 줄(이 브라우저가 이미 그 공을 쳤으면 내 첫 판 점수와 승부).
// 대결은 내 점수를 아는 사람(rivalTarget)에게만 '점수가 비슷한 상대'라고 쓴다(처음 온 사람은 서버가 가운데 점수로 골라 준다)
const duelVerdict = (diff) => (diff > 0 ? '이겼어요' : diff < 0 ? '졌어요' : '비겼어요');
const duelHead = (d) => (d.rival ? `${duelWith(d)} 대결` : `${duelWho(d)}의 도전장`);   // '골든님과 대결'·'명은님의 도전장'
function drawDuelCard(d, cx, y) {
  const m = view.mobile, mine = duelEntry(duelLogged(), d.seed), codes = d.lights.split('');
  text(`${duelHead(d)} · ${d.score.toLocaleString()}점`, cx, y, { size: m ? 17 : 21, weight: 800, color: '#f2c94c', shadow: true });
  const lg = Math.min(m ? 22 : 26, (m ? view.w - 80 : 480) / Math.max(1, codes.length - 1));
  codes.forEach((c, i) => drawMark(cx + (i - (codes.length - 1) / 2) * lg, y + (m ? 26 : 32), Math.min(m ? 7 : 8, lg * 0.34), c));
  const note = !mine?.tries ? (d.rival && rivalTarget() != null ? '점수가 비슷한 상대예요 · 같은 공으로 넘겨 보세요'
    : d.n >= 2 ? `${d.n}번째 도전 점수 · 같은 공으로 넘겨 보세요` : '같은 공으로 넘겨 보세요 · 랭킹 없음')
    : mine.first != null ? `이미 친 공 · 내 첫 판 ${mine.first.toLocaleString()}점 · ${duelVerdict(mine.first - d.score)}` : `이미 본 공 · 다음 판은 ${mine.tries + 1}번째 도전`;
  text(note, cx, y + (m ? 52 : 64), { size: m ? 12 : 15, weight: 600, color: 'rgba(255,255,255,0.78)' });
}

// ===== 새 소식(2026-11-04 사용자 결정, 문구는 사용자가 확인) =====
// 메뉴(≡)의 '새 소식'에 화면이 바뀐 업데이트를 하루 한 항목(2~3줄, 만든 사람 1인칭 해요체, 2026-11-06 사용자 결정)으로 최근 NEWS_MAX개만 둔다. 안 읽은 소식이 있으면 시작 화면 '≡ 메뉴' 단추와 메뉴의
// 새 소식 띠에 NEW(2026-11-05 전에는 빨간 점. 시작 화면은 그대로, 창을 띄우지 않는다). 읽은 기록은 이 브라우저에 마지막으로 본 소식 id(walkoff.newsSeen).
// 처음 온 사람(이 기기에 친 기록이 없음)은 열 때 모두 읽은 것으로 적어 점을 띄우지 않는다. 쳐 본 사람은 첫 소식부터 점이 뜬다
const NEWS = [   // id는 시간 순으로 커지는 글자(같은 날 줄을 더하면 끝 글자를 올려 읽은 사람에게도 NEW를 다시 띄운다), label은 화면 머리
  { id: '2026-12-08', label: '12/8', items: [
    '홈런 세리머니가 생겼어요. 상점 새 칸에서 빠던, 하늘 빠던, 손 하트, 공중제비까지 아홉 가지 가운데 하나를 입고 홈런을 치면, 공이 날아가는 동안 타석에서 세리머니를 하고 베이스를 돌아요. 카메라가 세리머니를 끝까지 보여 주지만 HOMERUN이 뜨는 때는 그대로라 기다리는 시간은 늘지 않아요.',
    '같은 결의 물건을 다 갖춰 입고 홈런을 치면 관중석 하늘에 세트 연출이 나와요. 고양이 세트는 발자국 폭죽에 관중석 \'냥\' 합창까지 들리고, 번개 세트는 천둥이 치고, 겨울 세트는 눈이 내려요. 상점에서 물건을 고르면 \'고양이 세트 3/4\'처럼 몇 개가 남았는지 보여 드려요.',
  ] },
  { id: '2026-11-30b', label: '11/30', items: [
    '서버 기록을 맡긴 Cloudflare가 12월 1일부터 기록을 7일 동안 두기로 해서, 개인정보 처리방침에 적은 서버 로그 보관 기간도 3일에서 7일로 고쳤어요. 남기는 건 지금처럼 오류와 점수가 어긋난 판뿐이에요.',
    '12월 14일 월요일부터 이번 주 편 가르기를 해요. 주마다 팥붕 vs 슈붕 같은 주제가 하나씩 나오고, 고른 편끼리 10구 점수 평균으로 겨뤄요. 고른 편은 새로 받는 정보라 개인정보 처리방침에 미리 적어 뒀어요.',
    '토스 앱에서도 칠 수 있게 준비하고 있어요. 토스에서 오신 분을 알아보는 방법도 처리방침에 먼저 적어 뒀고, 이름이나 전화번호는 받지 않아요.',
  ] },
  { id: '2026-11-24c', label: '11/24', items: [
    '팀 대항전이 생겼어요. 팀 점수는 팀원 가운데 잘 친 다섯 명의 합이라 같은 팀 친구를 데려올수록 올라가고, 로그인하고 10구를 마치면 우리 팀이 지금 몇 위인지 알려 드려요. 12월 1일부터는 지난주 1등 팀에서 친 분이 이번 주에도 그 팀이면 이름 옆에 트로피가 붙고, 이건 개인정보 처리방침에도 미리 적어 뒀어요.',
    '매일 밤 12시에 오늘의 미션 세 개가 바뀌어요. 쉬운 것도 있고 이번 주 투수의 주무기를 안타로 만드는 것도 있어요. 로그인하고 셋 다 깨면 덤까지 하루 350코인을 받고, 진행은 계정에 남겨 두지만 새로 받는 정보는 없어요.',
    "12월 1일부터 메뉴 '놀기'에서 대결이 열려요. 점수가 비슷한 분이 최근에 친 판과 같은 공으로 겨루니, 로그인을 안 해도, 새벽에 혼자 쳐도 상대가 있어요. 그날부터 로그인한 분의 하루 최고 판은 휘두른 타이밍만 빼고 7일 동안 대결 상대로 보이고, 이것도 처리방침에 미리 적어 뒀어요.",
  ] },
  { id: '2026-11-23c', label: '11/23', items: [
    '치는 손맛을 살렸어요. 정타가 나오면 화면이 한순간 멈추고 맞은 자리만 환해지면서 공이 날아가는 쪽으로 쿵 울려요. 맞는 소리도 더 또렷해졌고 홈런엔 경기장 메아리가 따라오니, 회사에서는 소리를 조금 줄여 주세요.',
    '처음 오신 분이 어디서 막히는지 알아보려고, 11월 30일부터 이용 통계를 몇 가지 더 세요. 무엇을 세는지는 개인정보 처리방침에 미리 적어 뒀고, 계정이나 닉네임과는 잇지 않아요.',
    '상점에 새 물건 26개가 들어왔어요. 효자손 배트와 강아지 멍 타격음은 지금 살 수 있고, 겨울 물건 9개는 12월 한 달만 팔아요. 루돌프가 공을 코에 달고 날아가는 산타 썰매 꼬리는 1만 코인이니 지금부터 모아 두세요.',
  ] },
  { id: '2026-11-20b', label: '11/20', items: [
    'walkoff.kr로 이사했어요. 예전 주소로 들어와도 연속 기록과 설정, 로그인까지 챙겨서 새 주소로 데려다 드려요. 주소가 짧아져서 친구에게 불러 주기도 쉬워요.',
    '개인정보 처리방침을 만들었어요. 로그인 안내와 내 계정에서 열어 볼 수 있어요.',
    '로그인은 만 14세 이상만 할 수 있어요. 카카오에서는 회원번호만 받아요.',
  ] },
  { id: '2026-11-19a', label: '11/19', items: [
    '바뀌는 투수마다 얼굴도 정해져 있어요. 첫 주 강속구형은 눈 밑을 까맣게 칠하고 나오고, 포크볼러는 턱수염을 기르고 평소엔 표정이 없어서 다음 공이 더 안 읽혀요.',
  ] },
  { id: '2026-11-18a', label: '11/18', items: [
    "폰에서 '결과 공유하기'를 누르면 이제 늘 공유 창이 떠요. 도전장 글과 카드 그림에서는 공마다 결과를 뺐어요.",
    '작은 폰과 아이패드에서도 단추가 화면 안에 다 들어와요. 폰을 가로로 돌리면 세로로 돌려 달라고 알려 드리고, 던지던 공은 그 자리에서 기다려요.',
  ] },
  { id: '2026-11-17b', label: '11/17', items: [
    '11월 23일부터 10구 상대 투수가 월요일마다 바뀌어요. 그 주에는 모두 같은 투수를 상대해서 랭킹은 공정하고, 첫 주는 158km까지 던지는 강속구형이니 배트를 미리 데워 두세요.',
    '10구가 끝나면 다음 순위나 칭호까지 얼마 남았는지 알려 드려요. 한 판만 더 치면 될 것 같은 느낌, 맞아요.',
  ] },
  { id: '2026-11-16d', label: '11/16', items: [
    "친구에게 도전장을 보낼 수 있어요. '결과 공유하기'로 보낸 주소를 연 친구는 같은 공 40개로 겨루고, 끝나면 되갚기로 다시 보낼 수 있어요. 단톡방이 좀 시끄러워질 수 있어요.",
    '상대 팀 투수와 수비수에게 얼굴이 생겼어요. 생김새는 판마다 새로 섞이고, 투수는 홈런을 맞으면 입을 떡 벌리고 스트라이크를 잡으면 씩 웃어요. 약이 올라도 참으세요.',
    '메뉴 설정에서 소리를 끌 수 있고, 공이 날아오는 중에 다른 앱에 다녀와도 공이 그 자리에서 기다려 줘요. 10구가 끝나면 보통 몇 ms 늦게 혹은 빠르게 쳤는지도 알려 드려요.',
  ] },
  { id: '2026-11-12a', label: '11/12', items: [
    '상점에 새 물건 13개가 들어왔어요. 고양이 발 장갑에 고양이 신발, 펭귄 헬멧까지 갖추면 타석이 동물원이 돼요.',
    '초코 막대 배트로 치면 공 뒤로 단풍잎이나 눈송이가 흩날리고, 칠 때마다 냥 하고 우는 타격음도 있어요.',
    '7,000코인짜리 은하수 유니폼은 별이 반짝이다가 가끔 별똥별이 지나가요. 소원은 홈런으로 빌어 주세요.',
  ] },
  { id: '2026-11-11c', label: '11/11', items: [
    '패들렛에 올라온 의견대로 공 자리마다 스윙이 달라요. 바깥쪽 공은 팔을 쭉 뻗어 밀어 치고, 몸쪽 공은 몸을 열어 돌려 쳐요. 조준 타격에서도 배트가 겨눈 자리로 지나가요.',
    '타자는 숨을 고르며 배트를 까딱이고, 투수는 사인에 고개를 끄덕인 뒤 던져요. 헛스윙이나 스트라이크엔 고개를 젓고, 끝내기 삼진엔 배트를 떨구며 풀이 죽어요.',
    '3루수와 1루수도 몸을 날리고, 아웃을 잡으면 글러브를 탁 치고 공을 돌려요. 홈런이 나오면 다 같이 올려다봐요. 할 수 있는 게 그것뿐이니까요.',
  ] },
  { id: '2026-11-10e', label: '11/10', items: [
    '수비수들이 드디어 숨을 쉬고, 유격수와 2루수는 머리 위로 날아가는 공에 뛰어오르고 앞에 떨어지는 공엔 몸을 날려요. 멍하니 구경하던 시절은 끝났어요.',
    '상점에 바게트 배트부터 만 코인짜리 황금 용 꼬리까지 새 물건 16개가 들어왔고, 코인이 남는다는 의견대로 친구에게 닉네임으로 찾아 물건을 선물할 수도 있어요.',
    '패들렛에 올라온 의견대로 칭호를 골라 달 수 있고, 홈런 뒤에는 화면이 돌아온 다음에 공이 날아오며, 결과 글자도 또렷해졌어요.',
  ] },
  { id: '2026-11-06c', label: '11/6', items: [
    '랭킹에서 팀을 누르면 팀원마다 팀 점수를 얼마나 보탰는지 나와요. 우리 팀 에이스가 누군지 이제 숨길 수 없어요.',
    '칭호를 50개로 늘리고, 한 판에 받던 것을 여러 판 쌓아야 받게 바꿨어요. 그래서 전에 받은 칭호는 첫 홈런만 남았어요.',
    "어려운 칭호일수록 배지 색이 달라요. 기회 10번을 모두 홈런으로 치면 무지개빛 '야구의신'이에요.",
  ] },
  { id: '2026-11-05f', label: '11/5', items: [   // 11/5에 네 번(a·c·d·f) 낸 소식을 한 항목으로 합치며 가장 늦은 id를 뒀다(읽은 사람에게 NEW를 다시 띄우지 않는다)
    "메뉴를 새로 꾸미고 '조준 타격(실험)'을 넣었어요. 배트로 공이 올 자리를 겨눠 치는 모드예요.",
    '홈런은 초록 별로 보이고, 1루에서 아슬아슬하면 주자가 머리부터 슬라이딩해요. 카메라도 날아가는 공을 끝까지 따라가요.',
    "조준 타격은 아직 실험이라 랭킹엔 안 올라가요. 쳐 보고 어땠는지 '의견 보내기'로 알려 주세요.",
  ] },
  { id: '2026-11-04c', label: '11/4', items: [
    '수비가 사람 같아졌어요. 외야수는 닿는 공을 끝까지 쫓아가 잡고, 잡은 공은 내야수에게 던져 줘요.',
    '끝내기 상황에서는 주자가 홈 승부, 태그업, 병살까지 해요. 로그인했다면 이길 때 코인도 받아요.',
    '홈런을 맞은 투수는 무릎을 짚고 고개를 숙여요. 미안하지만 보는 맛이 있어요.',
  ] },
  { id: '2026-11-03c', label: '11/3', items: [
    '상점에 비싼 물건 12가지를 들였어요. 불꽃 배트로 치면 진짜 불꽃이 터져요.',
    '공이 날아가는 동안 화면을 누르면 바로 결과로 넘어가요. 기다리기 지루하다는 의견이 있었거든요.',
    '3루타가 생겼고, 이제 당겨 쳐도 밀어 쳐도 홈런이 나와요. 뛰는 폼도 새로 만들었어요.',
  ] },
];
// 토스판(2026-12-07)은 KBO 팀·팀 대항전, 웹 로그인(카카오), 웹 주소(walkoff.kr·주소 이사), 토스판 준비 얘기를 뺀 줄만 보인다(체크리스트 12). 줄이 다 빠진 날은 통째로 뺀다
if (TOSS) NEWS.splice(0, NEWS.length, ...NEWS.map((n) => ({ ...n, items: n.items.filter((i) => !/팀|KBO|구단|카카오|walkoff\.kr|주소|토스 앱/.test(i)) })).filter((n) => n.items.length));
const NEWS_MAX = 5;
const hasPlayed = () => store.get('best', 0) > 0 || !!store.get('stats', null) || !!store.get('scnStats', null);
function initNews() {
  if (NEWS.length && !store.get('newsSeen', null) && !hasPlayed()) store.set('newsSeen', NEWS[0].id);
}
const newsUnread = () => NEWS.length > 0 && hasPlayed() && String(store.get('newsSeen', '')) < NEWS[0].id;
function openNews() {
  game.state = 'news';
  news.scroll = 0;
  if (NEWS.length) store.set('newsSeen', NEWS[0].id);
}
// 폭 w(px)에 맞춰 띄어쓰기 자리에서 줄을 나눈다(지금 ctx.font 기준)
function wrapWords(str, w) {
  const lines = [''];
  for (const word of str.split(' ')) { const cur = lines[lines.length - 1], next = cur ? `${cur} ${word}` : word; if (cur && ctx.measureText(next).width > w) lines.push(word); else lines[lines.length - 1] = next; }
  return lines;
}
// 소식이 화면보다 길면 휠·끌어 올리기로 넘긴다(game.newsScroll px). 위아래 끝을 잘라 그리고 오른쪽에 위치 막대를 둔다
const news = { scroll: 0, max: 0, drag: null };
function drawNews() {
  dim(0.88);
  const m = view.mobile, cx = view.w / 2, w = m ? view.w - 44 : 520, x0 = cx - w / 2, size = m ? 14 : 16, lh = m ? 21 : 24, bottom = view.h - (m ? 110 : 120);
  const top = view.h * (m ? 0.09 : 0.11);
  text('새 소식', cx, top, { size: m ? 22 : 28, weight: 800 });
  const y0 = top + (m ? 42 : 54), clipTop = y0 - size - 4;
  let y = y0 - news.scroll;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, clipTop, view.w, bottom - clipTop); ctx.clip();
  for (const n of NEWS.slice(0, NEWS_MAX)) {
    text(n.label, x0, y, { size: size + 1, weight: 800, color: '#f2c94c', align: 'left' });
    y += lh + 4;
    for (const it of n.items) {
      ctx.font = font(size, 500);
      wrapWords(it, w - 18).forEach((ln, i) => {
        if (i === 0) text('·', x0 + 2, y, { size, weight: 800, color: 'rgba(255,255,255,0.75)', align: 'left' });
        text(ln, x0 + 16, y, { size, weight: 500, color: 'rgba(255,255,255,0.88)', align: 'left' });
        y += lh;
      });
    }
    y += m ? 14 : 18;
  }
  ctx.restore();
  const contentH = y + news.scroll - y0, room = bottom - clipTop;
  news.max = Math.max(0, contentH - room + lh);
  news.scroll = clamp(news.scroll, 0, news.max);
  if (news.max > 0) {   // 위치 막대
    const barH = Math.max(30, room * room / (room + news.max)), barY = clipTop + (room - barH) * (news.scroll / news.max);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(x0 + w + 8, clipTop, 3, room);
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillRect(x0 + w + 8, barY, 3, barH);
  }
  addButton({ x: cx - 80, y: view.h - (m ? 96 : 104), w: 160, h: 46 }, '메뉴로', 'primary', openMenu);
}

// ===== 메뉴(2026-11-05 사용자 '햄버거 메뉴가 잘 안 보이는 사람도 있다, 가독성 좋게, 꾸며 줬으면' → 오른쪽 세션 시안 A·말풍선) =====
// 시작 화면 오른쪽 위는 '≡ 메뉴' 알약 단추이고(전에는 배경 없는 흰 줄 셋) 안 읽은 새 소식이 있으면 오른쪽 위에 NEW를 단다.
// 메뉴를 한 번도 안 연 사람에게는 단추 아래 말풍선을 띄운다(walkoff.menuSeen. 새 소식 점처럼 처음 온 사람은 빼고 쳐 본 사람만).
// 메뉴는 내 정보 카드(팀 배지·닉네임·칩·닫기) + 새 소식 띠 + 의견 보내기 띠 + 놀기·기록·내 것·설정 묶음(금색 선 아이콘·이름·오른쪽 값)이고 PC는 780px 두 칸,
// 폰은 한 칸이다. 낮은 화면은 줄을 줄이고(MENU_SIZE.compact), 그래도 넘치면 끌어 넘긴다(그때는 줄을 뗄 때 누른다). 이모지는 쓰지 않는다
const menu = { scroll: 0, max: 0, drag: null, fade: { top: false, bottom: false } };
const MENU_FADE = 40;   // 넘칠 때 흐리게 하는 가장자리 높이(px)
// 의견 보내기(2026-11-05 사용자 '유저 보이스를 넣을 수 있게 링크를 게임 안에 넣자. 출시 전이니 피드백을 받아 더 재밌게 만들자'): 메뉴 '의견 보내기' 줄과
// 조준 판 끝 화면 링크가 패들렛을 새 탭으로 연다. 바깥 사이트라서 바깥 화살표(MENU_ICONS.out)를 단다. 이런 단추는 ui.buttons에 href를 둔다
const FEEDBACK_URL = 'https://padlet.com/ghtgrz4s5s/walkoff-s02561vkamvtbvubw2oe';
// 만든 사람 한마디(2026-11-06 사용자 결정): 메뉴 의견 띠의 설명 자리에 둔다. 폰은 한 줄에 안 들어가서 문장마다 한 줄씩 작은 글씨로 그린다
// (띠 높이는 그대로라 작은 폰에서 메뉴가 더 넘치지 않는다)
const FEEDBACK_NOTE = ['만든 사람이 의견을 하나하나 읽고 고쳐요.', '패들렛에 남겨 주세요!'];
// 새 탭이 막히면(새 창을 못 여는 앱 안 브라우저) 이 탭에서 연다. noopener를 주면 막혔는지 알 수 없어서 연 뒤에 opener를 끊는다
// 토스판(2026-12-07)은 토스 밖으로 나가거나 새 창을 띄우지 않는다(체크리스트 21). 처리방침은 묶음 안에 있어 이 창에서 열고 '돌아가기'로 게임에 온다
function openOutside(url) {
  if (TOSS) { if (url === PRIVACY_URL) location.href = url; return; }
  const w = window.open(url, '_blank');
  if (!w) { location.href = url; return; }
  try { w.opener = null; } catch { /* 벌써 다른 사이트로 넘어갔으면 못 끊는다 */ }
}
// 터치·펜이면 뗄 때 실행하는 단추: 바깥 링크(href)와 공유 단추(gesture, 2026-11-18 여러 기기 점검: 끝 화면을 5초 넘게 보고 누르면 공유 창 대신 복사로 넘어갔다)
const linkAt = (x, y) => ui.buttons.find((b) => (b.href || b.gesture) && inRect(b.r, x, y));
let giftsAt = 0;   // 메뉴를 열 때 받은 선물을 다시 본 때(performance.now). 처음은 syncAccount가 본다
function openMenu() {
  game.state = 'menu'; menu.scroll = 0;
  if (!store.get('menuSeen', false)) store.set('menuSeen', 1);   // 말풍선은 메뉴를 한 번 열면 다시 안 띄운다
  refreshAccountBest();   // 로그인했으면 이번 주·역대 최고를 계정 기록으로(1분에 한 번까지)
  if (loggedIn() && performance.now() - giftsAt > 60e3) { giftsAt = performance.now(); refreshWallet(); }   // 그 사이 온 선물(1분에 한 번까지)
}
// 아이콘: 24칸 SVG 경로(시안 mock.html, 원·둥근 네모도 경로로 바꿨다)를 금색 2px 선으로 그린다
const circlePath = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const MENU_ICONS = Object.fromEntries(Object.entries({
  rival: 'M5 19L15 9M13 7l4 4M19 19L9 9M11 7l-4 4',   // 엇갈린 배트 둘(대결)
  scn: 'M6 5h12v8l-6 6-6-6z',
  practice: `M5 19L16 8M14 6l4 4${circlePath(18.5, 17.5, 2.5)}`,
  aim: `${circlePath(12, 12, 7)}M12 2v5M12 17v5M2 12h5M17 12h5`,
  rec: 'M8 4h8v5a4 4 0 0 1-8 0zM12 13v4M8 20h8M16 6h3a3 3 0 0 1-3 3M8 6H5a3 3 0 0 0 3 3',
  rank: 'M4 20v-6h5v6M9 20V9h6v11M15 20v-8h5v8',
  titles: `M8 3l3.5 7M16 3l-3.5 7${circlePath(12, 15, 5)}`,   // 메달
  team: 'M8 4l-5 3 2 4 3-1v10h8V10l3 1 2-4-5-3a4 4 0 0 1-8 0z',
  shop: circlePath(12, 12, 8) + circlePath(12, 12, 4.5),
  mission: 'M6 21V4M6 4h11l-2.5 4 2.5 4H6',   // 깃발(오늘의 미션 띠)
  me: `${circlePath(12, 8, 4)}M4 21a8 8 0 0 1 16 0`,
  calib: `${circlePath(12, 13, 7)}M12 13V9M10 3h4M18 6l1.5-1.5`,
  vib: 'M10 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM4 9v6M20 9v6',
  sound: 'M4 9h3l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',   // 스피커와 소리 물결
  mute: 'M4 9h3l5-4v14l-5-4H4zM16 9.5l5 5M21 9.5l-5 5',   // 꺼 두었을 때
  voice: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
  out: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',   // 바깥 사이트로 나가는 화살표
  close: 'M6 6l12 12M18 6L6 18',
  gift: 'M4 11h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM3 7h18v4H3zM12 7v14M12 7C10 3 6 3 6.5 5.5S10 7 12 7M12 7c2-4 6-4 5.5-1.5S14 7 12 7',   // 선물 상자(받은 선물 띠)
}).map(([k, d]) => [k, new Path2D(d)]));
function menuIcon(name, x, y, size, color = '#f2c94c') {   // (x, y)가 왼쪽 위인 size px 칸에
  ctx.save(); ctx.translate(x, y); ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(MENU_ICONS[name]);
  ctx.restore();
}
// 지금 ctx.font로 폭 w를 넘으면 끝을 '…'로 줄인다
function fitText(str, w) {
  if (ctx.measureText(str).width <= w) return str;
  let s = str;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > w) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}
// 빨간 NEW 배지. x는 왼쪽 끝(right면 오른쪽 끝), cy는 세로 가운데. 폭을 돌려준다
function drawNewBadge(x, cy, align = 'left') {
  ctx.font = font(10, 800);
  const w = ctx.measureText('NEW').width + 12, h = 16, x0 = align === 'right' ? x - w : x;
  roundRect(x0, cy - h / 2, w, h, 8); ctx.fillStyle = '#ff4d4d'; ctx.fill();
  text('NEW', x0 + w / 2, cy + 0.5, { size: 10, weight: 800 });
  return w;
}
// 시작 화면 '≡ 메뉴' 단추: 그리는 알약(PC 44·폰 40px)과 누르는 자리 hit(위아래로 넓혀 48px)
function menuButtonRect() {
  const m = view.mobile, h = m ? 40 : 44, y = m ? 10 : 12;
  ctx.font = font(m ? 15 : 16, 800);
  const w = 13 + 18 + 9 + ctx.measureText('메뉴').width + 16, x = view.w - (m ? 10 : 14) - w;
  return { x, y, w, h, hit: { x, y: y - (48 - h) / 2, w, h: 48 } };
}
function drawMenuButton(b, unread) {
  const cy = b.y + b.h / 2;
  ctx.save(); if (quality.q.glow) { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2; }
  roundRect(b.x, b.y, b.w, b.h, b.h / 2); ctx.fillStyle = 'rgba(6,14,28,0.85)'; ctx.fill(); ctx.restore();
  roundRect(b.x, b.y, b.w, b.h, b.h / 2); ctx.strokeStyle = 'rgba(242,201,76,0.9)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#f2c94c';
  for (let i = 0; i < 3; i++) { roundRect(b.x + 13, cy - 7.25 + i * 6, 18, 2.5, 1.25); ctx.fill(); }   // 줄 셋
  text('메뉴', b.x + 40, cy + 1, { size: view.mobile ? 15 : 16, weight: 800, align: 'left' });
  if (unread) drawNewBadge(b.x + b.w + 6, b.y, 'right');   // 안 읽은 새 소식
}
// 메뉴를 한 번도 안 연 사람에게 단추 아래 흰 말풍선(꼭지는 단추 가운데를 가리킨다). 누르는 자리(꼭지는 빼고, 단추 누르는 자리와 안 겹치게)를 돌려준다
function drawMenuBubble(b) {
  const m = view.mobile, size = m ? 13 : 14, str = '끝내기 상황·연습·랭킹은 여기 있어요';
  ctx.font = font(size, 700);
  const w = ctx.measureText(str).width + 26, h = size + 18, x = view.w - (m ? 8 : 12) - w, y = b.y + b.h + (m ? 10 : 12), ax = clamp(b.x + b.w / 2, x + 16, x + w - 16);
  ctx.save(); if (quality.q.glow) { ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4; }
  roundRect(x, y, w, h, 10); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.moveTo(ax - 7, y + 0.5); ctx.lineTo(ax, y - 7); ctx.lineTo(ax + 7, y + 0.5); ctx.closePath(); ctx.fill();
  text(str, x + w / 2, y + h / 2 + 0.5, { size, weight: 700, color: '#141414' });
  return { x, y, w, h };
}
// 크기(시안 mock.html). 낮은 화면은 compact를 덮어쓴다. minRow는 줄을 줄여도 지킬 높이(그보다 낮아야 들어가면 끌어 넘긴다, 폰은 늘 44px)
const MENU_SIZE = {
  pc: { w: 780, top: 64, bottom: 24, side: 16, colGap: 14, headPad: 14, headPadX: 16, badge: 52, badgeFont: 18, nick: 20, chip: 12, newsGap: 10, newsH: 40, newsFont: 14,
    h3Top: 14, h3Bottom: 6, h3Font: 12, row: 54, gap: 6, rowPad: 14, icon: 34, label: 16, value: 13, foot: 28, footFont: 12, minRow: 40 },
  mo: { w: Infinity, top: 12, bottom: 12, side: 12, colGap: 0, headPad: 10, headPadX: 12, badge: 44, badgeFont: 16, nick: 17, chip: 11, newsGap: 8, newsH: 34, newsFont: 13,
    h3Top: 9, h3Bottom: 5, h3Font: 11, row: 44, gap: 5, rowPad: 12, icon: 30, label: 15, value: 12, foot: 24, footFont: 11, minRow: 44 },
  compact: { top: 8, bottom: 8, headPad: 8, badge: 40, badgeFont: 15, nick: 16, newsGap: 6, newsH: 30, h3Top: 6, h3Bottom: 3, gap: 4, foot: 20, minRow: 34 },
  // 더 좁게(2026-11-23 오늘의 미션 띠를 더하며): 좁게로도 줄 높이를 못 지키면 위아래 여백·띠 사이·묶음 제목 위·줄 사이를 몇 px 더 줄이고, 그래도 넘치면
  // 끌어 넘긴다. 진동 줄까지 12줄인 안드로이드 384×832·390×844가 전처럼 한 화면에 들고, 360×780은 띠가 늘기 전과 비슷하게(40 → 42px) 넘긴다
  tight: { top: 4, bottom: 4, newsGap: 4, h3Top: 4, gap: 3 },
};
// 메뉴 자리: 묶음을 PC는 두 칸(놀기·기록 | 내 것·설정), 폰은 한 칸에 놓고 줄 높이를 남는 높이에 맞춘다. max는 넘쳐서 끌어 넘길 길이.
// bands는 카드 아래 띠 수(새 소식·의견 보내기, 받은 선물이 있으면 '선물이 왔어요'까지 셋)
function menuLayout(groups, bands = 2) {
  const m = view.mobile, cols = m ? [groups] : [groups.slice(0, 2), groups.slice(2)];
  const heads = Math.max(...cols.map((c) => c.length)), rows = Math.max(...cols.map((c) => c.reduce((n, g) => n + g[1].length, 0)));
  const size = (level) => {   // 0 보통, 1 좁게(compact), 2 더 좁게(compact + tight)
    const c = { ...MENU_SIZE[m ? 'mo' : 'pc'], ...(level >= 1 ? MENU_SIZE.compact : {}), ...(level >= 2 ? MENU_SIZE.tight : {}) };
    if (m) c.minRow = c.row;   // 폰은 줄을 44px 아래로 줄이지 않는다(카드·제목 여백만 줄이고 넘치면 끌어 넘긴다, 2026-11-05 사용자 결정)
    if (!m && !level) c.top = clamp(view.h * 0.07, 12, c.top);
    const fixed = c.top + c.headPad * 2 + c.badge + bands * (c.newsGap + c.newsH) + heads * (c.h3Top + c.h3Font + c.h3Bottom) + c.foot + c.bottom;
    return { c, fixed, rowH: clamp((view.h - fixed) / rows - c.gap, c.minRow, c.row) };
  };
  const fits = (l) => (view.h - l.fixed) / rows - l.c.gap >= l.c.minRow;
  let L = size(0);
  if (!fits(L)) L = size(1);   // 보통 크기로는 minRow를 못 지키면
  if (!fits(L)) L = size(2);
  const W = Math.min(L.c.w, view.w - 2 * L.c.side), height = L.fixed + rows * (L.rowH + L.c.gap);
  return { ...L, cols, W, x0: (view.w - W) / 2, max: Math.max(0, height - view.h) };
}
// 메뉴 한 줄: 아이콘 칸 + 이름(+ 파란 꼬리표 tag) + 오른쪽 값(넘치면 …)
function drawMenuRow(r, icon, name, value, c, tag = '') {
  roundRect(r.x, r.y, r.w, r.h, 12); ctx.fillStyle = 'rgba(10,16,28,0.8)'; ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.065)'; ctx.fill();   // 뒤의 경기장이 줄 글자 밑으로 비치지 않게 어두운 바탕부터
  ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1; ctx.stroke();
  const is = Math.min(c.icon, r.h - 8), ix = r.x + c.rowPad, iy = r.y + (r.h - is) / 2, lx = ix + is + (view.mobile ? 10 : 12), mid = r.y + r.h / 2 + 0.5;
  roundRect(ix, iy, is, is, is * 0.3); ctx.fillStyle = 'rgba(242,201,76,0.14)'; ctx.fill();
  menuIcon(icon, ix + is * 0.2, iy + is * 0.2, is * 0.6);   // 34px 칸에 20px 아이콘
  text(name, lx, mid, { size: c.label, weight: 800, align: 'left' });
  let lw = ctx.measureText(name).width;
  if (tag) {   // 꼬리표('실험')
    ctx.font = font(11, 800);
    const tw = ctx.measureText(tag).width + 12, tx = lx + lw + 8;
    roundRect(tx, mid - 9, tw, 18, 6); ctx.fillStyle = 'rgba(80,170,255,0.2)'; ctx.fill();
    text(tag, tx + tw / 2, mid, { size: 11, weight: 800, color: '#8cc8ff' });
    lw += 8 + tw;
  }
  ctx.font = font(c.value, 500);
  text(fitText(value, r.x + r.w - c.rowPad - (lx + lw + 12)), r.x + r.w - c.rowPad, mid, { size: c.value, weight: 500, color: 'rgba(255,255,255,0.58)', align: 'right' });
}
// 내 정보 카드의 칩. parts는 [글자, 색] 조각들(숫자는 금색). 폭을 돌려준다
function drawMenuChip(x, cy, parts, size) {
  ctx.font = font(size, 700);
  const padX = size > 11 ? 9 : 7, w = parts.reduce((s, [str]) => s + ctx.measureText(str).width, 0) + padX * 2, h = size + 8;
  roundRect(x, cy - h / 2, w, h, h / 2); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
  let px = x + padX;
  for (const [str, color] of parts) { text(str, px, cy + 0.5, { size, weight: 700, color, align: 'left' }); px += ctx.measureText(str).width; }
  return w;
}
function drawMenu() {
  dim(0.9);   // 시안은 뒤를 흐리게 깔았다. 캔버스 흐림은 사파리에서 무거워서 더 어둡게만
  const m = view.mobile, best = allTimeBest(), streak = playStreak(), coins = loggedIn() ? wallet.coins : null, t = teamById(settings.team), gold = '#f2c94c';
  // 묶음: [제목, 줄들]. 줄은 [아이콘, 이름, 오른쪽 값, 누르면, 단추 이름(없으면 이름. 테스트가 이 이름으로 누른다), 꼬리표]
  const groups = [
    ['놀기', [['rival', '대결', rivalMenuValue(), openRival], ['scn', '끝내기 상황', '9회말 역전 승부', () => startGame('scenario')], ['practice', '연습', '구종 골라 치기', () => startGame('practice')],
      ['aim', '조준 타격', '공을 겨눠 치기', () => startGame('challenge', false, { aim: true }), '조준 타격(실험)', '실험']]],
    ['기록', [['rec', '기록', best > 0 ? `역대 최고 ${best.toLocaleString()}` : '아직 없음', () => { game.state = 'records'; }],
      ['titles', '칭호', `${myTitles().length} / ${TITLES.length}`, () => { game.state = 'titles'; titleList.key = ''; }, '칭호'], ['rank', '이번 주 랭킹', '내 순위 보기', () => openRanking('title')]]],
    ['내 것', [TOSS ? ['team', '닉네임', settings.nick || '-', () => openOnboard('menu')] : ['team', '팀·닉네임', `${t ? t.short : '팀 없음'} · ${settings.nick || '-'}`, () => openOnboard('menu')],
      ['shop', '상점 · 내 물건', coins != null ? `코인 ${coins.toLocaleString()}` : '물건 구경', () => openShop('shop')],
      loggedIn() ? ['me', '내 계정', LOGIN.menu, openAccount] : ['me', LOGIN.name, '랭킹에 이름 올리기', openAccount]]],
    ['설정', [['calib', '타이밍 보정', fmtMs(settings.offset), startCalib, `타이밍 보정 ${fmtMs(settings.offset)}`],
      [settings.sound ? 'sound' : 'mute', '소리', settings.sound ? '켜짐' : '꺼짐', toggleSound, settings.sound ? '소리 켜짐' : '소리 꺼짐'],
      ...(canVibrate ? [['vib', '진동', settings.vibrate ? '켜짐' : '꺼짐', toggleVibrate, settings.vibrate ? '진동 켜짐' : '진동 꺼짐']] : [])]],
  ];
  const gifts = loggedIn() ? giftBox.inbox : [], L = menuLayout(groups, (gifts.length ? 4 : 3) - (TOSS ? 1 : 0)), c = L.c, { x0, W } = L;   // 띠: 미션·(선물)·새 소식·의견(토스판은 의견 없음)
  menu.max = L.max; menu.scroll = clamp(menu.scroll, 0, menu.max);
  let y = c.top - menu.scroll;
  // 내 정보 카드: 팀 배지(팀 색), 닉네임, 칩(최고 기록·연속 기록 2일부터·코인), 오른쪽 닫기
  const hh = c.headPad * 2 + c.badge, team = t ? t.main : '#24314a', bg = ctx.createLinearGradient(x0, y, x0 + W, y + hh * 0.4);
  bg.addColorStop(0, hexAlpha(team, 0.55)); bg.addColorStop(0.55, 'rgba(20,26,40,0.9)'); bg.addColorStop(1, 'rgba(20,26,40,0.9)');
  roundRect(x0, y, W, hh, 16); ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1; ctx.stroke();
  const bx = x0 + c.headPadX, by = y + c.headPad, xs = 40, close = { x: x0 + W - c.headPadX - xs, y: y + hh / 2 - xs / 2, w: xs, h: xs };
  ctx.save(); roundRect(bx, by, c.badge, c.badge, 12); ctx.fillStyle = team; ctx.fill(); ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(bx, by + c.badge - 4, c.badge, 4); ctx.restore();   // 배지 아래쪽 그늘
  text(t ? t.short : '?', bx + c.badge / 2, by + c.badge / 2 + 1, { size: c.badgeFont, weight: 900 });
  const tx = bx + c.badge + (m ? 11 : 14), soft = 'rgba(255,255,255,0.85)', chips = [];
  const wb = weekBest();   // 이번 주(랭킹과 같은 숫자)와 역대(이 기기) 최고를 둘 다
  if (wb != null) chips.push([['이번 주 ', soft], [wb.toLocaleString(), gold]]);
  if (best > 0) chips.push([['역대 ', soft], [best.toLocaleString(), gold]]);
  if (streak >= 2) chips.push([[String(streak), gold], ['일 연속', soft]]);
  if (coins != null) chips.push([['코인 ', soft], [coins.toLocaleString(), gold]]);
  const top = titleById(myTitle()), bw = top ? titleBadgeW(top.short, c.chip) + 8 : 0;   // 대표 칭호는 닉네임 옆 등급 색 배지(닉네임이 길면 줄인다)
  const tag = tagText(myTag()), ts = c.nick - 4;   // 닉네임 뒤 흐린 #번호(로그인했을 때, 2026-11-10 선물하기)
  ctx.font = font(ts, 700);
  const tagW = tag ? ctx.measureText(tag).width + 5 : 0;
  ctx.font = font(c.nick, 800);
  const nick = fitText(settings.nick || '-', close.x - 10 - tx - bw - tagW), nickY = chips.length ? by + c.badge * 0.3 : by + c.badge / 2;
  text(nick, tx, nickY, { size: c.nick, weight: 800, align: 'left' });
  ctx.font = font(c.nick, 800);
  const nickW = ctx.measureText(nick).width;
  if (tag) text(tag, tx + nickW + 5, nickY + 1, { size: ts, weight: 700, color: 'rgba(255,255,255,0.45)', align: 'left' });
  if (top) titleBadge(tx + nickW + tagW + 8, nickY, top, c.chip);
  ctx.font = font(c.chip, 700);
  const chipW = (parts) => parts.reduce((s, [str]) => s + ctx.measureText(str).width, 0) + (c.chip > 11 ? 18 : 14) + 6;
  const si = chips.findIndex((x) => x[1][0] === '일 연속');
  if (si >= 0 && chips.reduce((s, x) => s + chipW(x), tx) > close.x - 2) chips.splice(si, 1);   // 한 줄을 넘치면 연속 기록 칩부터 뺀다
  let chipX = tx;
  for (const parts of chips) {   // 닫기 단추 앞까지만
    ctx.font = font(c.chip, 700);
    if (chipX + chipW(parts) > close.x - 2) break;
    chipX += drawMenuChip(chipX, by + c.badge * 0.75, parts, c.chip) + 6;
  }
  ctx.beginPath(); ctx.arc(close.x + xs / 2, close.y + xs / 2, xs / 2, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
  menuIcon('close', close.x + 10, close.y + 10, 20, '#ffffff');
  ui.buttons.push({ r: close, label: '닫기', onTap: goTitle });
  y += hh + c.newsGap;
  {   // 오늘의 미션 띠(2026-11-23): 깃발·이름·채운 수와 안 채운 첫 미션의 진행. 누르면 오늘의 미션 화면
    const mr = { x: x0, y, w: W, h: c.newsH }, my = mr.y + mr.h / 2, mx0 = mr.x + (m ? 12 : 14), mEnd = mr.x + mr.w - (m ? 12 : 14), mis = c.newsFont + 4, mg = ctx.createLinearGradient(mr.x, 0, mr.x + mr.w, 0);
    mg.addColorStop(0, 'rgba(98,210,140,0.26)'); mg.addColorStop(1, 'rgba(98,210,140,0.05)');
    roundRect(mr.x, mr.y, mr.w, mr.h, 12); ctx.fillStyle = mg; ctx.fill(); ctx.strokeStyle = 'rgba(120,220,160,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    menuIcon('mission', mx0, my - mis / 2, mis, '#8fe3b0');
    let mx = mx0 + mis + 8;
    text('오늘의 미션', mx, my + 0.5, { size: c.newsFont, weight: 800, align: 'left' });
    mx += ctx.measureText('오늘의 미션').width + 10;
    text('›', mEnd, my, { size: c.newsFont + 6, weight: 700, color: 'rgba(255,255,255,0.5)', align: 'right' });
    ctx.font = font(c.newsFont, 500);
    text(fitText(missionBrief().join(' · '), mEnd - 16 - mx), mx, my + 0.5, { size: c.newsFont, weight: 500, color: 'rgba(255,255,255,0.78)', align: 'left' });
    ui.buttons.push({ r: mr, label: '오늘의 미션', onTap: () => openMissions('menu') });
    y += mr.h + c.newsGap;
  }
  if (gifts.length) {   // '선물이 왔어요' 띠(안 본 선물만): 맨 위 선물의 보낸 사람·물건, 여럿이면 외 N개. 누르면 내 물건에서 그 물건
    const gr = { x: x0, y, w: W, h: c.newsH }, gy = gr.y + gr.h / 2, gx0 = gr.x + (m ? 12 : 14), gEnd = gr.x + gr.w - (m ? 12 : 14), gis = c.newsFont + 4, gg = ctx.createLinearGradient(gr.x, 0, gr.x + gr.w, 0);
    gg.addColorStop(0, 'rgba(242,201,76,0.3)'); gg.addColorStop(1, 'rgba(242,201,76,0.06)');
    roundRect(gr.x, gr.y, gr.w, gr.h, 12); ctx.fillStyle = gg; ctx.fill(); ctx.strokeStyle = 'rgba(242,201,76,0.6)'; ctx.lineWidth = 1; ctx.stroke();
    menuIcon('gift', gx0, gy - gis / 2, gis, gold);
    let gx = gx0 + gis + 8;
    text('선물이 왔어요', gx, gy + 0.5, { size: c.newsFont, weight: 800, align: 'left' });
    gx += ctx.measureText('선물이 왔어요').width + 10;
    text('›', gEnd, gy, { size: c.newsFont + 6, weight: 700, color: 'rgba(255,255,255,0.5)', align: 'right' });
    const g0 = gifts[0], from = g0.from?.nick ? `${g0.from.nick}${tagText(g0.from.tag)}님 · ` : '';
    ctx.font = font(c.newsFont, 500);
    text(fitText(`${from}${shopItem(g0.item).name}${gifts.length > 1 ? ` 외 ${gifts.length - 1}개` : ''}`, gEnd - 16 - gx), gx, gy + 0.5, { size: c.newsFont, weight: 500, color: 'rgba(255,255,255,0.78)', align: 'left' });
    ui.buttons.push({ r: gr, label: '선물이 왔어요', onTap: openGiftInbox });
    y += gr.h + c.newsGap;
  }
  // 새 소식 띠: 맨 위 소식의 날짜와 첫 줄(넘치면 …), 안 읽었으면 NEW. 누르면 새 소식
  const nr = { x: x0, y, w: W, h: c.newsH }, nx0 = nr.x + (m ? 12 : 14), ny = nr.y + nr.h / 2, arrowX = nr.x + nr.w - (m ? 12 : 14), ng = ctx.createLinearGradient(nr.x, 0, nr.x + nr.w, 0);
  ng.addColorStop(0, 'rgba(255,77,77,0.24)'); ng.addColorStop(1, 'rgba(255,77,77,0.05)');
  roundRect(nr.x, nr.y, nr.w, nr.h, 12); ctx.fillStyle = ng; ctx.fill(); ctx.strokeStyle = 'rgba(255,77,77,0.5)'; ctx.stroke();
  let nx = nx0 + (newsUnread() ? drawNewBadge(nx0, ny) + 10 : 0);
  text('새 소식', nx, ny + 0.5, { size: c.newsFont, weight: 800, align: 'left' });
  nx += ctx.measureText('새 소식').width + 10;
  text('›', arrowX, ny, { size: c.newsFont + 6, weight: 700, color: 'rgba(255,255,255,0.5)', align: 'right' });
  if (NEWS.length) { ctx.font = font(c.newsFont, 500); text(fitText(`${NEWS[0].label} · ${NEWS[0].items[0]}`, arrowX - 16 - nx), nx, ny + 0.5, { size: c.newsFont, weight: 500, color: 'rgba(255,255,255,0.7)', align: 'left' }); }
  ui.buttons.push({ r: nr, label: '새 소식', onTap: openNews });
  y += nr.h + c.newsGap;
  // 의견 보내기 띠: 새 소식 띠 바로 아래(2026-11-05 사용자 결정 '의견을 많이 받는 것이 목적이라 위쪽에'. 메뉴 맨 아래 줄은 작은 폰에서 끌어야 보였다).
  // 말풍선 아이콘·이름·만든 사람 한마디(FEEDBACK_NOTE), 오른쪽 끝은 바깥 화살표. 누르면 패들렛을 새 탭으로
  if (!TOSS) {   // 토스판은 바깥 사이트(패들렛)로 나가지 않아서 의견 띠가 없다(체크리스트 12·21, 위 menuLayout 띠 수도 하나 적게)
    const fr = { x: x0, y, w: W, h: c.newsH }, fy = fr.y + fr.h / 2, fis = c.newsFont + 4, fgr = ctx.createLinearGradient(fr.x, 0, fr.x + fr.w, 0);
    fgr.addColorStop(0, 'rgba(80,170,255,0.24)'); fgr.addColorStop(1, 'rgba(80,170,255,0.05)');
    roundRect(fr.x, fr.y, fr.w, fr.h, 12); ctx.fillStyle = fgr; ctx.fill(); ctx.strokeStyle = 'rgba(120,190,255,0.5)'; ctx.stroke();
    menuIcon('voice', nx0, fy - fis / 2, fis, '#8cc8ff');
    let fx = nx0 + fis + 8;
    text('의견 보내기', fx, fy + 0.5, { size: c.newsFont, weight: 800, align: 'left' });
    fx += ctx.measureText('의견 보내기').width + 10;
    menuIcon('out', arrowX - fis + 2, fy - fis / 2 + 1, fis - 2, '#8cc8ff');
    const noteW = arrowX - fis - 8 - fx, note = FEEDBACK_NOTE.join(' '), noteColor = 'rgba(255,255,255,0.7)';
    ctx.font = font(c.newsFont, 500);
    if (ctx.measureText(note).width <= noteW) text(note, fx, fy + 0.5, { size: c.newsFont, weight: 500, color: noteColor, align: 'left' });
    else {   // 폰: 두 줄(낮은 띠 30px에도 위아래 3px씩 남는다). 문장마다 한 줄이고, 그래도 넘치면(폴드 덮개 화면 344px) 낱말로 나눈다
      const ns = c.newsFont - 2, lh = ns + 2;
      ctx.font = font(ns, 500);
      let lines = FEEDBACK_NOTE;
      if (lines.some((ln) => ctx.measureText(ln).width > noteW)) { const ws = wrapWords(note, noteW); lines = [ws[0], ws.slice(1).join(' ')]; }
      lines.forEach((ln, i) => text(fitText(ln, noteW), fx, fy + 0.5 + (i - 0.5) * lh, { size: ns, weight: 500, color: noteColor, align: 'left' }));
    }
    ui.buttons.push({ r: fr, label: '의견 보내기', href: FEEDBACK_URL });
    y += fr.h;
  }
  // 묶음: 금색 제목과 줄들
  const colW = (W - c.colGap * (L.cols.length - 1)) / L.cols.length;
  let bottom = y;
  L.cols.forEach((col, ci) => {
    const cx = x0 + ci * (colW + c.colGap);
    let cy = y;
    for (const [title, rows] of col) {
      cy += c.h3Top;
      text(title, cx + 4, cy + c.h3Font / 2, { size: c.h3Font, weight: 800, color: gold, align: 'left' });
      cy += c.h3Font + c.h3Bottom;
      for (const [icon, name, value, onTap, label = name, tag] of rows) {
        const r = { x: cx, y: cy, w: colW, h: L.rowH };
        drawMenuRow(r, icon, name, value, c, tag);
        ui.buttons.push({ r, label, onTap });
        cy += L.rowH + c.gap;
      }
    }
    bottom = Math.max(bottom, cy);
  });
  text('이용 통계는 무작위 번호로만 세고, 이름·계정은 보내지 않아요', view.w / 2, bottom + c.foot / 2, { size: c.footFont, weight: 500, color: 'rgba(255,255,255,0.42)' });   // 이용 통계(track) 안내. 세는 것을 하나하나 적지 않는다(늘어도 안 틀리게). 같은 번호가 여러 날 남아 '익명'은 센 말이라 바꿨다(2026-11-18 사용자)
  // 넘치면 아래에 더 있을 때 아래 가장자리를, 위로 넘겼을 때 위 가장자리를 흐리게 한다(끝까지 넘기면 사라진다)
  menu.fade = { top: menu.max > 0 && menu.scroll > 0.5, bottom: menu.max > 0 && menu.scroll < menu.max - 0.5 };
  for (const [on, y0, y1] of [[menu.fade.top, 0, MENU_FADE], [menu.fade.bottom, view.h, view.h - MENU_FADE]]) {
    if (!on) continue;
    const fg = ctx.createLinearGradient(0, y0, 0, y1);
    fg.addColorStop(0, 'rgba(4,9,18,0.95)'); fg.addColorStop(1, 'rgba(4,9,18,0)');
    ctx.fillStyle = fg; ctx.fillRect(0, Math.min(y0, y1), view.w, MENU_FADE);
  }
  if (menu.max > 0) {   // 넘치면 오른쪽에 위치 막대
    const barH = Math.max(30, view.h * view.h / (view.h + menu.max)), barY = (view.h - barH) * (menu.scroll / menu.max);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(view.w - 5, 0, 3, view.h);
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fillRect(view.w - 5, barY, 3, barH);
  }
}

// 바깥 사이트 링크 한 줄(파란 글자·밑줄 + 바깥 화살표, 가운데 cx). 누르는 자리(높이 30px)를 돌려준다
function drawOutLink(label, cx, cy, size) {
  ctx.font = font(size, 700);
  const tw = ctx.measureText(label).width, is = size + 2, w = tw + 5 + is, x = cx - w / 2, color = '#8cc8ff';
  text(label, x, cy, { size, weight: 700, color, align: 'left' });
  ctx.fillStyle = 'rgba(140,200,255,0.45)'; ctx.fillRect(x, cy + size * 0.75, tw, 1);
  menuIcon('out', x + tw + 5, cy - is / 2 - 1, is, color);
  return { x: x - 10, y: cy - 15, w: w + 20, h: 30 };
}

// [좌타 | 우타] 고르기. cy는 버튼 세로 가운데
function drawBatsToggle(cy) {
  const w = view.mobile ? 84 : 96, h = 38;
  rowRects(view.w / 2, cy - h / 2, w * 2 + 6, h, 2, 6).forEach((r, i) => {
    const b = i === 0 ? 'L' : 'R';
    addButton(r, b === 'L' ? '좌타' : '우타', settings.bats === b ? 'chipOn' : 'chip', () => setBats(b));
  });
}

// 끝 화면의 '새 칭호' 띠: 위 전광판 바로 아래에 띄워 끝 화면 줄들을 밀지 않는다(로그인했으면 서버 답 뒤에 떠서, 줄을 끼우면 아래 단추가 늦게 밀렸다.
// 작은 폰은 끝 화면 아래가 주소와 6px뿐이라 줄을 더할 자리도 없다)
function drawNewTitles() {
  const names = titleNames(game.newTitles ?? []);
  if (!names.length) return;
  // 폰은 작은 화면(375×548)에서 끝 화면 머리 글자와 닿지 않게 조금 작게, 전광판에 붙여 둔다
  const m = view.mobile, L = boardLayout(), y = L.py + L.ph + (m ? 18 : 28), str = `새 칭호: ${names.join(' · ')}!`, size = m ? 13 : 17;
  ctx.font = font(size, 800);
  const w = Math.min(view.w - 24, ctx.measureText(str).width + 30), h = size + (m ? 11 : 14), top = titleById(game.newTitles[0]), ink = titleInk(top, view.w / 2 - w / 2, w);   // 가장 높은 새 칭호의 등급 색
  roundRect(view.w / 2 - w / 2, y - h / 2, w, h, h / 2); ctx.fillStyle = 'rgba(14,16,24,0.9)'; ctx.fill();
  ctx.strokeStyle = ink; ctx.lineWidth = 1.5; ctx.stroke();
  text(str, view.w / 2, y + 1, { size, weight: 800, color: ink });
}
function drawGameOver() {
  dim(0.72);
  drawSiteMark();
  if (game.mode === 'scenario') { drawScenarioOver(); return; }
  if (!game.aim) drawNewTitles();
  // 랭킹 줄 자리: 10구는 이번 주 랭킹(도전장 판은 랭킹이 없다는 안내), 팀을 안 고른 사람(처음 온 사람)은 팀 고르기
  const m = view.mobile, cx = view.w / 2, s = game.summary, duel = game.duelTry > 0 ? game.duel : null, rankRow = !game.aim && game.mode === 'challenge', tmStep = m ? 22 : 28, goalStep = m ? 20 : 24;
  // 한 판 더 줄(goalLine)은 팀을 고르고 로그인한 랭킹 판(도전장 판 빼고)이면 서버 답을 기다리는 동안에도 자리를 잡아 둔다(답이 온 뒤 단추가 밀려 잘못 누르지 않게).
  // 답에 줄이 없으면 빈 자리
  let y = view.h * 0.19, tm = game.aim || duel ? null : game.timing, goal = rankRow && !duel && teamReady() && loggedIn() && !game.fixedSeed ? goalLine() ?? '' : null;
  // 오늘의 미션 줄(2026-11-23): 로그인한 랭킹 판은 서버 답을 기다리는 동안에도 한 판 더 줄처럼 자리를 잡아 두고, 로그인 안 했으면 이 기기에서 센 진행을 쓴다.
  // 좁아서 둘 다 못 넣으면 미션을 채운 판(win)은 한 판 더 줄을, 아니면 미션 줄을 먼저 뺀다
  const ml = rankRow && !duel && !game.fixedSeed ? missionLine(game.missionNote, loggedIn()) : null;
  let mission = ml ? ml.text : rankRow && !duel && teamReady() && loggedIn() && !game.fixedSeed ? '' : null;
  // 이번 주 편 가르기 줄(2026-11-30, sideRow): 편 가르기가 열린 주의 10구 랭킹 판. 로그인한 판은 서버 답을 기다리는 동안에도 자리를 잡아 둔다.
  // 좁으면 이 줄을 먼저 뺀다(랭킹 화면 '편' 탭에도 있고, 안 골랐으면 고르기 카드가 따로 뜬다)
  let side = rankRow && !duel && !game.fixedSeed && teamReady() ? sideRow(s) : null;
  const lines = () => (goal != null ? 1 : 0) + (mission != null ? 1 : 0) + (side ? 1 : 0);
  // 조준 판은 의견 보내기 줄만큼 길어서, 낮은 화면(사파리 375×548)에서는 '처음으로' 밑줄이 아래 주소(drawSiteMark)와 8px 떨어지게 30px까지 당겨 올린다
  if (game.aim) y -= clamp(y + (m ? 466 : 529) - view.h, 0, 30);
  // 10구의 타이밍 습관 줄·한 판 더 줄도 그 줄만큼까지 당겨 올린다(제목부터 '처음으로'까지 폰 398·PC 462px, 랭킹 줄이 없으면 30·36px 짧다).
  // 새 칭호 띠(drawNewTitles)가 제목 바로 위에 떠 있으면 올릴 자리가 없어서 그 판은 줄을 뺀다(한 판 더 줄 먼저). 한 판 더 줄은 8px 더(사파리 375×548은
  // 기본 배치가 이미 끝에 닿아 있다)까지 올려 보고 그래도 안 들어가면 뺀다
  else {
    const over = () => y + (m ? 444 : 503) - (rankRow ? 0 : m ? 30 : 36) + (tm ? tmStep : 0) + lines() * goalStep - view.h, banner = titleNames(game.newTitles ?? []).length > 0;
    const lift = () => (tm ? tmStep : 0) + lines() * (goalStep + 8);
    for (const key of ['side', ...(ml?.win ? ['goal', 'mission'] : ['mission', 'goal'])]) {
      if (over() <= (banner ? 0 : lift())) break;
      if (key === 'side') side = null; else if (key === 'goal') goal = null; else mission = null;
    }
    if (tm && over() > 0 && banner) tm = null;
    y -= clamp(over(), 0, lift());
  }
  // 그래도 넘치는 낮은 화면(아이폰 SE 1세대 사파리 320×460)은 줄 사이를 0.75배까지 줄여 '처음으로'를 아래 주소(drawSiteMark) 위에 넣는다(2026-11-18 여러 기기
  // 점검: 단추가 아래 주소와 겹치고 '처음으로'가 화면 밖이었다). 글자·단추 크기는 그대로다. need: 머리 줄부터 화면 아래까지, tail: '처음으로' 가운데부터 아래까지,
  // 86: 좌타·우타(38)와 공유·다시 하기(48) 높이
  const need = game.aim ? (m ? 466 : 529) : (m ? 444 : 503) - (rankRow ? 0 : m ? 30 : 36) + (tm ? tmStep : 0) + lines() * goalStep, tail = 28 + (m ? 54 : 49);
  const k = y + need - view.h > 1 ? clamp((view.h - y - tail - 86) / (need - tail - 86), 0.75, 1) : 1;
  const streak = playStreak();   // 며칠 이어서 쳤는지(2일부터). 점수 줄은 코인까지 붙어 길어서 제목 옆에 둔다
  const head = duel ? `${duelHead(duel)} · ${game.duelTry >= 2 ? `${game.duelTry}번째 도전` : `${duel.score.toLocaleString()}점`}` : `10구 도전${streak >= 2 ? ` · ${streak}일 연속` : ''}`;
  text(game.aim ? '조준 타격(실험)' : head, cx, y, { size: m ? 17 : 21, color: 'rgba(255,255,255,0.75)' });
  y += (m ? 54 : 70) * k;
  text(s.score.toLocaleString(), cx, y, { size: m ? 56 : 80, weight: 900, color: '#f2c94c', shadow: true });
  y += (m ? 50 : 64) * k;
  // 조준 판은 이 기기 조준 최고 기록(walkoff.aimBest). 10구는 로그인했으면 계정 역대 최고, 서버 답을 기다리면 '확인 중'(startBest)
  const best = game.mode === 'challenge', kind = game.aim ? '조준 최고 기록' : '최고 기록';
  const bestText = game.newBest ? `새 ${kind}!` : game.best != null ? `${kind} ${game.best.toLocaleString()}점` : game.bestWait ? `${kind} 확인 중…` : rankOf(s.score);
  // 도전장 판은 최고 기록 대신 승부: 첫 판이면 이김·짐(점수 차), 다시 친 판은 받은 점수와 견준 차만(외워서 친 판이라 승부가 아니다)
  const diff = duel ? s.score - duel.score : 0, won = duel && game.duelTry === 1 && diff > 0;
  const duelLine = duel && (game.duelTry >= 2 ? duelGap(s.score, duel) : diff > 0 ? `이겼어요! ${diff.toLocaleString()}점 더 쳤어요` : diff < 0 ? `졌어요 · ${(-diff).toLocaleString()}점 모자라요` : '비겼어요 · 같은 점수예요');
  text(duel ? duelLine : (best ? bestText : rankOf(s.score)) + coinNote(), cx, y,
    { size: m ? 18 : 22, color: won || (!duel && best && game.newBest) ? '#f2c94c' : '#fff' });
  y += (m ? 40 : 50) * k;
  const lights = s.lights.split(''), lg = Math.min(m ? 30 : 36, (m ? view.w - 70 : 520) / Math.max(1, lights.length - 1));
  lights.forEach((c, i) => drawMark(cx + (i - (lights.length - 1) / 2) * lg, y, Math.min(m ? 10 : 12, lg * 0.36), c));
  y += (m ? 36 : 44) * k;
  text(`홈런 ${s.hr} · 안타 ${s.hits} · 볼 ${s.balls}${s.far ? ` · 가장 멀리 ${s.far}m` : ''}`, cx, y, { size: m ? 14 : 17, weight: 600, color: 'rgba(255,255,255,0.85)' });
  if (tm) {   // 타이밍 습관 한 줄. 최근 판들이 한쪽으로 치우쳤으면 줄을 눌러 타이밍 보정으로 간다
    y += tmStep * k;
    const line = timingText(tm.ms), lw = Math.min(view.w - 32, 420);
    if (tm.calib) addButton({ x: cx - lw / 2, y: y - 13, w: lw, h: 26 }, `${line} · 타이밍 보정 해 보기 ›`, 'link', startCalib);
    else text(line, cx, y, { size: 14, weight: 600, color: 'rgba(255,255,255,0.6)' });
  }
  y += (m ? 38 : 48) * k;
  const bw = m ? view.w - 48 : 340;
  if (game.aim) {   // 실험판 안내와 의견 보내기 링크(패들렛, 새 탭)
    text('실험판이라 랭킹·코인·연속 기록에는 안 올라가요', cx, y, { size: m ? 13 : 15, weight: 600, color: 'rgba(255,255,255,0.6)' });
    y += (m ? 24 : 28) * k;
    if (!TOSS) {   // 토스판은 바깥 사이트(패들렛)로 나가지 않는다(체크리스트 12·21)
      const label = '조준 타격 어땠나요? 의견 보내기';
      ui.buttons.push({ r: drawOutLink(label, cx, y, m ? 14 : 16), label, href: FEEDBACK_URL });
      y += (m ? 28 : 34) * k;
    }
  } else if (rankRow) {   // 이번 주 최고 기록 한 줄. 누르면 랭킹 화면(로그인 안 했으면 카카오 로그인). 팀이 없으면 팀 고르기(랭킹·팀 랭킹에 팀이 있어야 해서 로그인 안내보다 먼저)
    const lw = Math.min(view.w - 32, 420), r = { x: cx - lw / 2, y: y - 14, w: lw, h: 30 };
    if (!teamReady()) addButton(r, '팀을 고르고 주간 랭킹에 올라가요 ›', 'link', () => openOnboard('over'));
    else if (duel?.rival) text(`대결 전적 ${rivalText(store.get(RIVALS_KEY, null)) || '0승 0패'} · 랭킹에는 안 올라가요`, cx, r.y + r.h / 2, { size: 14, weight: 600, color: 'rgba(255,255,255,0.72)' });   // 대결 판은 누르는 줄이 아니다
    else addButton(r, rankLine(), 'link', () => (loggedIn() ? openRanking('over') : startKakaoLogin()));
    y += (m ? 30 : 36) * k;
    if (goal != null) {   // 한 판 더: '2위까지 1,200점'·'홈런왕까지 홈런 3개'와 '우리 팀 지금 3위'(teamLine)를 한 줄에
      const line = withTeamLine(goal, m ? 13 : 15);
      if (line) text(line, cx, y - (m ? 8 : 10), { size: m ? 13 : 15, weight: 700, color: '#f2c94c' });
      y += goalStep * k;
    }
    if (mission != null) {   // 오늘의 미션: '미션 완료! 홈런 3개 +80코인'·'미션 · 홈런 2/3'·'오늘의 미션 1/3 완료'
      if (mission) { ctx.font = font(m ? 13 : 15, 700); text(fitText(mission, view.w - 32), cx, y - (m ? 8 : 10), { size: m ? 13 : 15, weight: 700, color: ml?.win ? '#f2c94c' : 'rgba(255,255,255,0.72)' }); }
      y += goalStep * k;
    }
    if (side) {   // 이번 주 편 가르기: '[슈붕] 우리 편이 평균 54점 앞서요'·'이번 주 편 고르기 · 붕어빵 속은? ›'(누르면 카드)·로그인 안내. 기다리는 중이면 빈 자리
      const sy = y - (m ? 8 : 10), size = m ? 13 : 15, maxW = Math.min(view.w - 32, 420);
      if (side.kind === 'status') {
        const cs = m ? 12 : 13, cw = sideChipW(side.side.name, cs);
        ctx.font = font(size, 700);
        const line = fitText(side.text, maxW - cw - 6), x0 = cx - (cw + 6 + ctx.measureText(line).width) / 2;
        drawSideChip(x0, sy, side.side, cs);
        text(line, x0 + cw + 6, sy, { size, weight: 700, align: 'left' });
      } else if (side.kind === 'pick') {
        ctx.font = font(14, 600);
        addButton({ x: cx - maxW / 2, y: sy - 13, w: maxW, h: 26 }, fitText(side.text, maxW), 'link', () => openSidePick(side.week));
      } else if (side.kind === 'guest') { ctx.font = font(size, 600); text(fitText(side.text, maxW), cx, sy, { size, weight: 600, color: 'rgba(255,255,255,0.72)' }); }
      y += goalStep * k;
    }
  }
  drawBatsToggle(y + 19);
  y += 38 + 18 * k;
  if (game.aim) {   // 조준 판은 공유하지 않는다
    addButton({ x: cx - bw / 2, y, w: bw, h: 48 }, '다시 하기', 'primary', restartGame);
    addButton({ x: cx - 70, y: y + 48 + 10 * k, w: 140, h: 36 }, '처음으로', 'link', goTitle);
  } else drawRetryShareButtons(y, bw, restartGame, !!duel, k);
  // 편을 안 고른 사람의 고르기 카드(settleSides가 잡는다): 서버 답이 온 뒤 이 판의 끝 화면이 점수를 SIDE_CARD_DELAY_MS 보인 다음 한 번
  // (답은 마지막 공 결과를 보이는 동안 와서, 답부터 세면 끝 화면이 뜨자마자 카드가 덮었다)
  const ask = game.sideAsk?.s === s ? game.sideAsk : null;
  if (ask) ask.at ??= performance.now() + SIDE_CARD_DELAY_MS;
  if (ask && performance.now() >= ask.at) { game.sideAsk = null; openSidePick(ask.week); }
}

// ===== 게임 진행 =====
// 판 상태(game)는 game/state.js. title → windup(투수 와인드업) → pitch(공이 날아옴) → result → 다음 공 … → over

// 주소 끝 ?seed=숫자(infra/seeds.js의 urlSeed)가 있으면 그 시드, 없으면 지금 시각으로
const seedFromUrl = () => urlSeed() ?? (Date.now() % 2147483647);

// mode: 'challenge'(10구 도전, 매번 다른 공) | 'scenario'(끝내기 상황) | 'practice'(연습). opts.aim이면 10구 규칙의 조준 타격(실험),
// opts.duel이면 주소로 연 도전장(game.duel)의 공으로 치는 10구 판(랭킹 없음)
// 로그인한 10구 도전은 서버가 내준 시드로 친다. 받아 둔 것이 없으면(막 열었을 때) 받을 때까지 잠깐 기다리고, 그동안 누른 것은 받지 않는다
function startGame(mode, waited = false, opts = {}) {
  const aim = mode === 'challenge' && !!opts.aim;   // 조준 판은 랭킹에 안 올라가서 서버 시드가 필요 없다
  const duel = mode === 'challenge' && !aim && opts.duel ? game.duel : null;
  const ranked = (mode === 'challenge' || mode === 'scenario') && loggedIn() && urlSeed() == null && !aim && !duel;   // 끝내기 상황도 서버 시드로 쳐야 코인을 받는다(2026-11-04)
  if (ranked && !waited && prefetchSeed() && !seedTicket.ready) {   // prefetchSeed는 받아 둔 것이 없거나 오래됐으면 새로 받기 시작한다
    const from = game.state, slow = setTimeout(() => toast('공을 받는 중…'), 400);
    game.waitingSeed = true;
    Promise.race([seedTicket.loading, new Promise((done) => setTimeout(done, SEED_WAIT_MS))]).then(() => {
      clearTimeout(slow);
      game.waitingSeed = false;
      if (game.toast?.text === '공을 받는 중…') game.toast = null;
      if (game.state === from) startGame(mode, true, opts);   // 기다리는 동안 다른 화면으로 갔으면 시작하지 않는다
    });
    return;
  }
  game.mode = mode;
  game.aim = aim; game.aims = [];
  game.sideAsk = null;   // 앞 판 끝 화면에서 아직 안 뜬 편 고르기 카드는 버린다(다음 랭킹 판 답이 다시 잡는다)
  game.ticket = ranked ? takeSeedTicket() : null;
  game.fixedSeed = mode === 'challenge' && urlSeed() != null;
  game.seed = duel ? duel.seed : game.ticket?.seed ?? seedFromUrl();
  game.duelTry = duel ? startDuelTry(duel.seed) : 0;   // 시작할 때 센다(중간에 처음부터 다시 해도 본 공이다)
  // 이번 주 투수(core styleOn): 도전장은 주소에 실린 유형, 서버 시드 판은 서버가 표와 같이 준 유형, ?seed= 판은 ?pitcher=(없으면 정통파),
  // 그 밖의 10구는 오늘이 든 주의 유형. 끝내기 상황·연습·조준 판(실험)은 정통파 그대로다
  game.style = mode !== 'challenge' || aim ? 'classic' : duel ? duel.style ?? 'classic' : game.ticket ? game.ticket.style ?? 'classic' : game.fixedSeed ? urlStyle() ?? 'classic' : styleOn(today());
  Object.assign(game, { i: 0, score: 0, results: [], summary: null, newBest: false, scn: null, scnEvent: '', left: mode === 'challenge' ? CHANCES : 0, extra: 0, recorded: false, moves: [], scnCoin: null, timing: null, away: null });
  game.throws = pitcherHand(game.seed);
  game.opponent = pickOpponent(game.seed);
  game.rankInfo = null;
  game.skipHint = takeSkipHint();
  game.aimHint = aim && takeAimHint();
  if (mode === 'scenario') {
    game.rnd = mulberry32(game.seed);
    game.scn = makeScenario(game.rnd);
    game.seq = [];
    game.seq.push(nextScenarioPitch());
  } else if (mode === 'practice') {
    game.rnd = mulberry32(game.seed);
    const saved = store.get('practice', {});
    game.practice = { type: PRACTICE_TYPES.includes(saved.type) ? saved.type : 'fastball', slow: !!saved.slow, throws: saved.throws === 'L' ? 'L' : 'R', swings: 0, perfect: 0, sumAbs: 0 };
    game.throws = game.practice.throws;
    game.seq = [];
    game.seq.push(nextPracticePitch());
  } else game.seq = makeSequence(game.seed, game.throws === 'L', game.style);
  startPitch();
  track('start', game.aim ? 'aim' : duel?.rival ? 'rival' : duel ? 'duel' : game.mode);
}
// 지금 판과 같은 모드로 처음부터(조준 판이면 조준 판으로, 도전장 판이면 그 도전장으로)
const restartGame = () => startGame(game.mode, false, { aim: game.aim, duel: game.duelTry > 0 });

const WINDUP_HOLD = 3;
const screenHome = () => Math.abs(view.panX) < view.w * 0.02 && Math.abs(view.panY) < view.h * 0.02 && !camMoved();   // 화면 밀기·카메라가 타석 시점 가까이(2% 안)
function startPitch() {
  Object.assign(game, { state: 'windup', t: -0.5, held: 0, swingAt: null, swingAim: null, batFrom: lastBatKeys, outcome: null, gained: 0, resultT: 0, flightT: 0, contactPos: null, burst: null, impact: null, mittDone: false, replay: null, replayed: false });
  game.lastChance = game.mode !== 'scenario' && game.left === 1;
}

function goTitle() { Object.assign(game, { state: 'title', t: 0, resultT: 0, outcome: null, swingAt: null, replay: null }); }

const ballTime = () => game.t - WINDUP;

// ===== 조준 타격(실험, 2026-11-05 사용자 아이디어·결정, 계획 ~/.claude/plans/piped-bouncing-bird.md) =====
// 메뉴 '조준 타격(실험)'은 10구 도전과 같은 규칙인데(game.mode 'challenge', game.aim) 타이밍과 함께 공이 지나는 자리를 겨눠야 한다.
// PC는 마우스로 겨누고 클릭(스페이스바는 마지막 마우스 자리, 움직인 적이 없으면 맞는 자리가 존 가운데)으로, 폰은 끌어 맞춘 뒤 떼는 순간 친다(손가락 하나만,
// 와인드업 중에 떼면 아무 일도 없고, 안 떼면 지켜본 공). PC·폰 모두 누른 자리가 배트 손잡이 끝이다(AIM_BAT). 과녁은 배트 축을 따라 잰 타원(m, 판정은 core AIM).
// 랭킹·서버 시드·연속 기록·최고 기록·코인·공유에는 넣지 않고 이 기기 조준 최고 기록(walkoff.aimBest)만 남긴다. 통계는 모드 'aim'으로 센다
// 과녁(m): 배트 축을 따라 x, 축에 수직으로 y. 마우스·터치를 따로 맞출 수 있게 나눠 둔다(처음엔 같다).
// 세로는 2026-11-05 사용자 '아직 너무 어렵다' → 1.5배(0.06 → 0.09)
// 2026-11-05 저녁 사용자 '조준 타격은 절대 못 친다, 너무 어렵다, 배트를 더 굵게' → 가로 1.5배·세로 2배(0.10·0.09 → 0.15·0.18). 그날 조준 판은
// 폰 117번 휘둘러 안타 8%(과녁 밖 83%), 마우스 29번에 17%였다(그냥 10구는 폰 78%·마우스 50%). 가운데 몫(core AIM.sweet)은 그대로
const AIM_RADIUS = { mouse: { x: 0.15, y: 0.18 }, touch: { x: 0.15, y: 0.18 } };
// 배트 커서(2026-11-05 사용자가 쳐 보고 '원 말고 배트 모양으로'. 그린 공은 쳐야 할 때보다 0.1초쯤 먼저 네모에 닿아서 네모를 신호로 치면 늦었다).
// 칠 자리 깊이(홈플레이트 앞면)에 그린다. 2026-11-05 저녁 사용자 결정('폰은 그전 배트 모양, 칠 자리에 비스듬히 누운 진짜 배트가 훨씬 좋았다. 지금은 위로
// 치우쳐 있다. PC도 마우스가 배트 잡는 곳에 가야'): PC·폰 모두 누른 자리(마우스·손가락)가 손잡이 끝이고, 배트는 손잡이에서 타자 반대쪽(우타 오른쪽, 좌타 왼쪽)으로
// 거의 옆으로 눕는다. 맞는 자리(굵은 쪽)가 낮을수록 굵은 쪽이 내려간다(존 위끝 위로는 high도, 존 아래끝에서 0.1m 아래부터는 low도. 진짜 스윙처럼).
// 손잡이에서 맞는 자리까지는 칠 자리 깊이의 reach m(폰 390 폭 100px쯤, PC 1440 폭 155px쯤, 실제 배트 0.70m의 반쯤)이고 맞는 자리 너머로 tip m 더 그린다.
// 굵기(wa 손잡이, wb 굵은 쪽)는 줄인 길이에 맞추되 작은 화면에서 보이게 실제 비율보다 조금 굵다.
// 실제 크기면 폰에서 존 왼쪽 공을 칠 때 손가락이 화면 밖으로 나갔다(360 폭에서도 존 네 모서리 공을 손가락이 화면 안인 채로 친다, 테스트가 본다).
// 전에는 PC는 맞는 자리가 마우스인 실제 크기 배트(15도), 폰은 손가락에서 위로 45도 100px였다
const AIM_BAT = { reach: 0.38, tip: 0.09, wa: 0.022, wb: 0.044, high: 2, low: 25 }, AIM_ZONE_ALPHA = 0.45;   // 조준 판의 존(네모)은 흐리게(볼·스트라이크는 보일 만큼)
// 칠 자리 깊이의 축척(1m가 몇 px인지)과 화면 y의 높이(m)
const aimScale = () => project(0, 0.8, 0);
const aimHeight = (y) => { const z = aimScale(); return z ? 0.8 + (z.y - y) / z.s : 0.8; };
// 맞는 자리 높이 h(m)에서 굵은 쪽이 수평에서 내려간 각(도)
const aimTilt = (h) => lerp(AIM_BAT.high, AIM_BAT.low, clamp((ZONE.top - h) / (ZONE.top - ZONE.bottom + 0.1), 0, 1));
// 배트 축(맞는 자리 → 손잡이, 단위 벡터, 위가 +)과 축에 수직인 위쪽. t는 굵은 쪽이 내려간 각(도)
function aimAxes(t = AIM_BAT.high) {
  const sd = batSide(), a = t * DEG;
  return { d: { x: -sd * Math.cos(a), y: Math.sin(a) }, n: { x: sd * Math.sin(a), y: Math.cos(a) } };
}
// 배트 커서의 손잡이 끝·배트 끝(화면 px). at은 맞는 자리({ x, y, kind, t }, t가 없으면 그 높이로 정한다), s는 그 깊이에서 1m가 몇 px인지
function aimBatPoints(at) {
  const z = aimScale(), s = z ? z.s : 0, { d } = aimAxes(at.t ?? aimTilt(aimHeight(at.y))), k = AIM_BAT.reach * s;
  return { knob: { x: at.x + d.x * k, y: at.y - d.y * k, s }, tip: { x: at.x - d.x * AIM_BAT.tip * s, y: at.y + d.y * AIM_BAT.tip * s, s }, s };
}
// 누른 자리(손잡이 끝, 화면 px)에서 맞는 자리와 기울기. 기울기가 맞는 자리 높이로 정해져서 몇 번 고쳐 맞춘다(한 번에 오차가 5분의 1 아래로 준다)
function gripSpot(x, y, kind = 'touch') {
  const L = AIM_BAT.reach * (aimScale()?.s ?? 0);
  let t = AIM_BAT.high, at = { x, y };
  for (let i = 0; i < 6; i++) { const { d } = aimAxes(t); at = { x: x - d.x * L, y: y + d.y * L }; t = aimTilt(aimHeight(at.y)); }
  return { ...at, kind, t };
}
// 맞는 자리(화면 px)를 치려면 누를 자리(손잡이 끝). 테스트가 쓴다
const aimGripFor = (x, y) => aimBatPoints({ x, y }).knob;
const aimPointer = { x: 0, y: 0, moved: false, touch: null };   // 마우스가 있는 자리, 누르고 있는 손가락 { id, x, y }
// 지금 커서(맞는 자리, 화면 px)와 과녁 종류(touch면 터치 과녁)
function aimCursor() {
  if (aimPointer.touch) return gripSpot(aimPointer.touch.x, aimPointer.touch.y, 'touch');
  if (aimPointer.moved) return gripSpot(aimPointer.x, aimPointer.y, 'mouse');
  const c = project(0, (ZONE.top + ZONE.bottom) / 2, 0);
  return { x: c.x, y: c.y, kind: 'mouse', t: aimTilt((ZONE.top + ZONE.bottom) / 2) };
}
// 커서(배트 맞는 자리)와 공이 지나는 자리(홈플레이트 앞면의 p.tx·p.ty, 지금 화면 밀기 그대로)의 차이를 그 깊이의 m로 바꿔, 배트 축을 따라 R.x·
// 축에 수직으로 R.y인 기운 타원으로 나눈다. x·y는 판정에 넘길 과녁 비율(y는 축에 수직인 위쪽 +, 발사각에 쓴다), dx·dy는 화면 쪽 m(오른쪽·위 +, 이유 글),
// wx·wy는 겨눈 자리, t는 그때 배트 기울기(다시 보기·결과 화면에 같은 배트를 그린다)
function aimFrom(at, p) {
  const c = project(p.tx, p.ty, 0), R = AIM_RADIUS[at.kind === 'touch' ? 'touch' : 'mouse'], t = at.t ?? aimTilt(aimHeight(at.y));
  const dx = (at.x - c.x) / c.s, dy = (c.y - at.y) / c.s, { d, n } = aimAxes(t);
  return { x: (dx * d.x + dy * d.y) / R.x, y: (dx * n.x + dy * n.y) / R.y, dx, dy, wx: p.tx + dx, wy: p.ty + dy, kind: at.kind, t };
}

// 배트 그림자 모양(손잡이 끝 a → 배트 끝 b, 굵기 wa → wb): 둥근 손잡이 끝, 가는 손잡이가 굵은 쪽으로 굵어지고 끝은 둥글다.
// 한 바퀴 선 하나라서 반투명으로 칠해도 겹친 데가 진해지지 않는다
function batShadowPath(a, b, wa, wb) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, ang = Math.atan2(uy, ux);
  // 손잡이 끝에서 배트 끝까지의 비율과 굵기: 0.38까지 손잡이, 0.72까지 부드럽게 굵어진다
  const prof = [[0, wa], ...Array.from({ length: 7 }, (_, i) => { const k = i / 6; return [0.38 + 0.34 * k, wa + (wb - wa) * k * k * (3 - 2 * k)]; }), [1, wb]];
  const pt = (u, w, side) => [a.x + ux * len * u - uy * w / 2 * side, a.y + uy * len * u + ux * w / 2 * side];
  const path = new Path2D();
  prof.forEach(([u, w], i) => (i ? path.lineTo(...pt(u, w, 1)) : path.moveTo(...pt(u, w, 1))));
  path.arc(b.x, b.y, wb / 2, ang + Math.PI / 2, ang - Math.PI / 2, true);
  for (let i = prof.length - 2; i >= 0; i--) path.lineTo(...pt(prof[i][0], prof[i][1], -1));
  path.arc(a.x, a.y, wa / 2, ang - Math.PI / 2, ang + Math.PI / 2, true);
  path.closePath();
  return path;
}
// 배트 커서(2026-11-05 사용자 '배트 그림자만 떠야 한다. 다 그려지니 어지럽다'): 한 색 반투명 그림자이고 맞는 자리 둘레(배트 축으로 과녁 rx만큼)만
// 조금 밝다. 상점 배트 무늬·효과는 쓰지 않는다(PC·폰 같다)
// 맞는 범위(2026-11-05 저녁 사용자 결정 '맞는 범위를 흐린 띠로'): 판정 타원(배트 축으로 rx, 수직으로 ry, aimFrom과 같은 크기)을 맞는 자리를 가운데로
// 반투명하게 깔고, 그 안의 가운데 몫(AIM.sweet, 정타가 나는 곳)은 조금 더 밝게 한 뒤 배트 그림자를 위에 그린다. 그림자 흐림(shadowBlur)은 쓰지 않는다(사파리에서 무겁다)
function aimBand(at, s, ang) {
  const R = AIM_RADIUS[at.kind === 'touch' ? 'touch' : 'mouse'];
  ctx.beginPath(); ctx.ellipse(at.x, at.y, R.x * s, R.y * s, ang, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(225,235,250,0.14)'; ctx.fill();
  ctx.strokeStyle = 'rgba(225,235,250,0.32)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.beginPath(); ctx.ellipse(at.x, at.y, R.x * s * AIM.sweet, R.y * s * AIM.sweet, ang, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fill();
}
function drawAimBat(at, alpha = 1) {
  const { knob, tip, s } = aimBatPoints(at);
  if (!s) return;
  const path = batShadowPath(knob, tip, AIM_BAT.wa * s, AIM_BAT.wb * s), len = Math.hypot(tip.x - knob.x, tip.y - knob.y) || 1, ux = (tip.x - knob.x) / len, uy = (tip.y - knob.y) / len;
  const r = AIM_RADIUS[at.kind === 'touch' ? 'touch' : 'mouse'].x * s, glow = ctx.createLinearGradient(at.x - ux * r, at.y - uy * r, at.x + ux * r, at.y + uy * r);
  glow.addColorStop(0, 'rgba(255,255,255,0)'); glow.addColorStop(0.5, 'rgba(255,255,255,0.42)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.save(); ctx.globalAlpha = alpha;
  aimBand(at, s, Math.atan2(uy, ux));
  ctx.fillStyle = 'rgba(225,235,250,0.4)'; ctx.fill(path);
  ctx.clip(path);
  ctx.fillStyle = glow; ctx.fillRect(Math.min(knob.x, tip.x) - s, Math.min(knob.y, tip.y) - s, Math.abs(tip.x - knob.x) + 2 * s, Math.abs(tip.y - knob.y) + 2 * s);
  ctx.restore();
}
// 조준 판: 투구 중에는 배트 커서(PC는 마우스 자리, 폰은 누르고 있을 때만), 결과·다시 보기에서는 겨눈 배트와 공이 지난 자리를 점선으로 잇는다
const finePointer = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
// 폰 배치이거나 손가락이 먼저인 기기(아이패드처럼 폭이 넓은 터치 기기 포함): 안내 글은 '탭', 결과는 공유 창으로 보낸다(2026-11-18 여러 기기 점검:
// 폭 640 이상은 PC 배치라 아이패드에 '스페이스바 · 클릭' 안내가 나오고 공유 창 대신 복사했다)
const touchFirst = () => view.mobile || !finePointer;
function drawAimLayer(p) {
  if (camMoved() || !p) return;
  if (game.state === 'windup' || game.state === 'pitch') { if (aimPointer.touch || finePointer) drawAimBat(aimCursor()); return; }
  const a = game.aims[game.i], at = a && game.state === 'result' ? project(a.wx, a.wy, 0) : null, c = at && project(p.tx, p.ty, 0);
  if (!c) return;
  ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(c.x, c.y); ctx.stroke(); ctx.restore();
  drawAimBat({ x: at.x, y: at.y, kind: a.kind, t: a.t }, 0.8);
  ctx.beginPath(); ctx.arc(c.x, c.y, Math.max(3, BALL_R * c.s), 0, Math.PI * 2); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();   // 공이 지난 자리
}

// 맞는 순간 세기(2026-11-23 사용자 '타격감 보강'): 멈춤(초)·떨림(px, 없으면 타구 속도로)·빛 크기·집중(흰 심과 주변 어둡게, drawImpactFx)·확대·메아리·진동(안드로이드).
// 전에는 정타도 보통 타구와 같았고 홈런만 컸다. 정타는 더 오래 멈추고 크게 떨리며 날카로운 정타 '딱'(sound.js sweet)을 낸다. 메아리는 홈런만(사용자가 견본에서 고름).
// 정타는 늘 안타라(core throughGap) 맞는 순간 안타인 게 드러난다(홈런은 전부터 그랬다). 함성은 그대로 결과 글자와 함께(celebrate)
const IMPACT = {
  foul: { stop: 0.09, shake: 3, flash: 1, focus: false, zoom: 0, echo: 0, buzz: 15 },
  hit: { stop: 0.09, flash: 1, focus: false, zoom: 0, echo: 0, buzz: 30 },
  perfect: { stop: 0.13, shake: 8, flash: 1.4, focus: true, zoom: 0.03, echo: 0, buzz: 45 },
  hr: { stop: 0.14, shake: 12, flash: 1.4, focus: true, zoom: 0.04, echo: 1.4, buzz: [50, 40, 110] },
};
const impactOf = (r) => (r.kind === 'hr' ? 'hr' : r.kind === 'foul' ? 'foul' : r.perfect ? 'perfect' : 'hit');
// 떨림 방향: 맞은 자리에서 타구가 나가는 쪽(화면에서 1m 앞 자리로 잰다). 투영이 안 되면 위아래
function shakeDir(r, c) {
  const a = r.spray * DEG, la = r.la * DEG, p0 = project(c.x, c.y, c.z);
  const p1 = project(c.x + Math.sin(a) * Math.cos(la), c.y + Math.sin(la), c.z + Math.cos(a) * Math.cos(la));
  const dx = p0 && p1 ? p1.x - p0.x : 0, dy = p0 && p1 ? p1.y - p0.y : -1, l = Math.hypot(dx, dy) || 1;
  return { x: dx / l, y: dy / l };
}

// input: 무엇으로 쳤는지('mouse'·'touch'·'key', 스윙 통계). at: 조준 판에서 휘두른 자리(화면 px, 없으면 지금 커서)
function swing(eventTime, input = 'key', at = null) {
  const t0 = fpsMeter && performance.now();   // ?fps=1: 맞는 순간 스윙 처리 시간
  const p = game.seq[game.i];
  const bt = ballTime() + Math.max(0, (eventTime - game.clockAt) / 1000);
  game.swingAt = bt;
  const dtMs = Math.round((bt - p.T) * 1000 - settings.offset);
  if (game.mode === 'scenario' || game.mode === 'challenge') game.moves[game.i] = dtMs;   // 서버가 이 타이밍으로 판을 다시 돌린다
  const aim = game.aim ? aimFrom(at ?? aimCursor(), p) : null;
  if (aim) game.aims[game.i] = aim;
  const r = judgeSwing(p, dtMs, settings.bats, aim);
  if (r.kind === 'hr' && celebrationOf(currentLook().celebrate)) r.cel = currentLook().celebrate;   // 홈런 세리머니(주루 계획·카메라·그림이 읽는다)
  if (r.kind === 'hr') { const sets = setsOf(currentLook()).map((x) => x.id); if (sets.length) r.sets = sets; }   // 다 갖춘 세트의 홈런 연출(drawSetFx)
  trackSwing(game.aim ? 'aim' : game.mode, input, r);   // 스윙 결과 수는 10구(지금 조작의 기준선)·조준만, 다른 모드는 처음 온 기기의 첫 스윙만 센다(infra/stats.js)
  if (game.mode === 'challenge') addStreak(game.results, game.i, r);   // 연속 홈런·연속 안타 보너스 중 큰 쪽 하나(서버 다시 돌리기와 같은 core 함수)
  game.swingAim = swingAim(p, r, aim);   // 그림에서 배트가 지나는 자리(판정은 그대로, 조준 판은 겨눈 자리)
  if (r.kind === 'whiff') Sound.whoosh();
  else {
    const h = game.swingAim?.hit, tier = impactOf(r), im = IMPACT[tier];
    game.contactPos = h ? { x: h[0], y: h[1], z: h[2] } : ballPos(p, bt / p.T);   // 맞는 순간 빛: 배트가 공을 맞힌 자리
    game.hitstop = im.stop;
    game.flash = 1;
    game.impact = { tier, t: 0, dir: shakeDir(r, game.contactPos) };
    const bfx = fxOf(currentLook().bat);
    game.burst = BAT_BURSTS[bfx] ? { fx: bfx, t: 0, seed: (game.seed * 31 + game.i * 7919) >>> 0 } : null;
    view.shake = im.shake ?? 3 + r.ev / 45;
    if (r.kind === 'foul') Sound.foul(); else Sound.crack(clamp((r.ev - 80) / 100, 0, 1), currentLook().sound, { sweet: r.perfect, echo: im.echo });
    buzz(im.buzz);
  }
  finish(r);
  if (fpsMeter && r.kind !== 'whiff') fpsMeter.swing(performance.now() - t0);
}

// 관중 함성·환호는 결과 글자가 뜨는 순간에 한 번(2026-11-02 사용자 결정 '결과 글자와 함께'). 전에는 맞은 0.3초 뒤에 나서 1루 간발도 결과가 미리 들렸다.
// 연속 홈런과 끝내기 승리는 끝내기만큼 크게
function celebrate(r) {
  const win = game.mode === 'scenario' && game.scn?.end === 'win';
  if (r.kind === 'hr' || win) { const big = win || r.streak >= 2; Sound.roar(big ? 3 : 2); cheerCrowd(big ? 3 : 2, big ? 3.5 : 3, 0); }
  else if (r.hit) { Sound.roar(1); cheerCrowd(1, 1.6, 0); }
}

function finish(r) {
  if (game.mode !== 'practice' && !game.aim) recordPitch(game.seq[game.i], r);   // 조준 판(실험)은 기록 화면의 구종별 기록에 섞지 않는다
  if (game.mode === 'practice') {
    game.gained = 0;
    const pr = game.practice;
    if (!r.took) { pr.swings++; pr.sumAbs += Math.min(Math.abs(r.dt), 300); if (r.perfect) pr.perfect++; }
  } else if (game.mode === 'scenario') {
    game.gained = scenarioPoints(r);   // 10구와 같은 점수(볼·연속 보너스·2배는 없다, core scenarioPoints)
    game.score += game.gained;
    game.scnBefore = JSON.parse(JSON.stringify(game.scn));   // 결과 글자 전까지는 공이 맞기 전 상황판을 그린다
    r.onBase = game.scnBefore.bases.some(Boolean);   // 누상에 주자가 있으면 아웃 뒤 공을 돌리지 않는다(수비 일정 fieldPlay를 만들기 전에)
    const ev = applyScenarioIn(game.scn, r);
    game.scnEvent = scenarioMessage(game.scn, ev);
    game.scnPlay = ev.play;   // 타석 반응이 본다(삼진 k-looking·k-swinging)
    game.scnWinT = game.scn.end === 'win' ? walkoffTime(r) : null;   // 끝내기 승리면 이긴 점수가 홈을 밟을 때 끝 화면으로(update)
  } else {
    game.gained = pitchGain(r, game.lastChance);
    game.score += game.gained;
    game.left -= 1;
    if (r.kind === 'ball') {
      game.extra++; game.left++; r.bonus = true; r.reason = '잘 골라냈어요 · 기회 +1';
    }
  }
  game.results[game.i] = r;
  game.outcome = r;
  game.state = 'result';
  game.resultT = 0; game.flightT = 0;
  game.revealAt = r.took ? 0.15 : r.kind === 'whiff' ? 0.3 : revealOf(r);   // 아웃은 잡거나 1루에 닿을 때, 안타는 떨어질 때(느린 화면이면 그만큼 늦게), 따라가는 타구는 카메라가 돌아올 때
  game.cheered = false;   // 안타 환호는 결과 글자와 함께(update)
  game.skipAt = null;
  if (r.kind === 'ball') setTimeout(() => Sound.ding(), 150);
  if (game.mode === 'challenge' && challengeOver()) recordGame();   // 마지막 기회를 쓰면 '결과 보기'를 누르기 전에 기록한다
}

// 10구 도전이 끝났는지: 기회를 다 썼거나 미리 만든 공을 다 썼다
const challengeOver = () => game.left <= 0 || game.i + 1 >= game.seq.length;

function next() {
  if (game.mode === 'practice') {
    game.i++;
    game.seq.push(nextPracticePitch());
    startPitch();
    return;
  }
  if (game.mode === 'scenario') {
    if (game.scn.end) { finishScenario(); return; }
    game.i++;
    game.seq.push(nextScenarioPitch());
    startPitch();
    return;
  }
  if (challengeOver()) { finishGame(); return; }
  game.i++;
  startPitch();
}

// 판을 기록한다: 요약, 연속 기록, 최고 기록, 랭킹 점수(코인은 서버가 준다), 통계 끝 신호. 한 판에 한 번만.
// 마지막 기회를 쓰는 순간 finish에서 부른다(2026-10-30 사용자 결정 '10구 다 치면 코인'). 전에는 '결과 보기'를 눌러야 기록돼서,
// 마지막 결과 화면에서 처음부터·Esc·창 닫기로 나가면 기회를 다 쓴 판의 점수·코인·연속 기록이 빠졌다
function recordGame() {
  if (game.recorded) return;
  game.recorded = true;
  game.summary = { ...gameSummary(), bats: settings.bats, date: today() };
  if (game.aim) {   // 조준 타격(실험): 연속 기록·최고 기록·랭킹·코인에 넣지 않고 이 기기 조준 최고 기록만
    const best = store.get('aimBest', 0);
    game.newBest = game.score > best;
    game.best = Math.max(best, game.score);
    if (game.newBest) store.set('aimBest', game.score);
  } else if (game.duelTry) {   // 도전장 판: 랭킹·코인·칭호·연속·최고 기록에 넣지 않고, 그 공으로 처음 끝까지 친 점수만 이 브라우저에 남긴다
    store.set(DUELS_KEY, duelLog(duelLogged(), game.seed, { score: game.score }));
    if (game.duel?.rival && game.duelTry === 1) store.set(RIVALS_KEY, rivalRecord(store.get(RIVALS_KEY, null), game.score - game.duel.score));   // 대결은 상대와 처음 친 판만 전적에
    Object.assign(game, { newBest: false, best: null, bestWait: false, newTitles: [] });
  } else if (game.mode === 'challenge') {
    store.set('played.' + today(), 1);   // 끝까지 친 날(연속 기록)
    const best = store.get('best', 0);   // 이 기기 최고(로그아웃했을 때 메뉴·끝 화면이 쓴다)
    if (game.score > best) store.set('best', game.score);
    startBest(best);
    startTitles();
    startMissions();
    if (!loggedIn() && !game.fixedSeed) setWeekBest(weekStartOf(game.summary.date), game.score);   // 로그인했으면 서버 답으로(submitScore)
    noteTiming();
    submitScore(game.summary, 'challenge');   // 10구 도전도 주간 최고 기록에 들어간다(매번 다른 공이라 외워서 칠 수 없다)
  }
  track('end', game.aim ? 'aim' : game.duelTry ? (game.duel?.rival ? 'rival' : 'duel') : game.mode);
}
// 끝 화면 타이밍 습관(view/text.js timingOf): 이번 판 값을 최근 판들(walkoff.timingLog)에 더하고 타이밍 보정을 권할지 본다.
// 휘두른 공이 모자라면 줄도 기록도 없다. 보정을 저장하면 기록을 비운다(saveCalib)
function noteTiming() {
  const ms = timingOf(game.results);
  if (ms == null) { game.timing = null; return; }
  const log = addTiming(store.get('timingLog', []), ms);
  store.set('timingLog', log);
  game.timing = { ms, calib: suggestCalib(log) };
}
// 끝 화면 '최고 기록 N점'·'새 최고 기록!'과 공유 글·카드의 '새 최고 기록'(2026-11-05 사용자 결정 '계정 기준으로, 다음 push에 같이').
// 로그인했으면 메뉴 '역대'와 같은 계정 역대 최고(남겨 둔 accountBest.allTime)와 견주고, 판을 보낸 뒤 /scores 답의 allTime(이 판까지 넣은 값)으로
// 고친다. 다른 기기에서 더 높게 친 사람에게 '새 최고 기록!'이 뜨지 않게 하려는 것이다. 남겨 둔 값을 넘었거나 아직 모르면 서버 답까지
// '최고 기록 확인 중…'이고, 서버에 안 올라간 판(?seed=·거절·연결 실패)은 새 기록이라 하지 않는다. 로그인 안 했으면 이 기기 최고(walkoff.best)
function startBest(deviceBest) {
  const s = game.summary;
  if (!loggedIn()) {
    Object.assign(game, { newBest: s.score > deviceBest, best: Math.max(deviceBest, s.score), bestWait: false });
    s.newBest = game.newBest;
    return;
  }
  const prev = store.get('accountBest', null)?.allTime ?? null, below = prev != null && s.score <= prev;   // 남겨 둔 값 아래면 서버 답을 기다리지 않아도 새 기록이 아니다
  Object.assign(game, { prevBest: prev, newBest: false, best: below ? prev : null, bestWait: !below && !game.fixedSeed && teamReady() });
  s.newBest = false;
}
// 서버 답으로 고친다. data는 받아들인 /scores 답이고, 거절·연결 실패·로그인 풀림이면 null(남겨 둔 값 그대로, 새 기록 아님)
function settleBest(s, data) {
  if (game.summary !== s) return;   // 그사이 새 판을 시작했다
  const prev = game.prevBest, was = s.newBest;
  if (data && data.allTime != null) Object.assign(game, { newBest: !!data.accepted && data.allTime === s.score && (prev == null || s.score > prev), best: data.allTime });
  game.bestWait = false;
  s.newBest = game.newBest;
  if (s.newBest !== was) prepareShareCard();   // 공유 카드의 '새 최고 기록!'도 고친다
}

function finishGame() {
  recordGame();
  Object.assign(game, { state: 'over', t: 0, resultT: 0, outcome: null, swingAt: null, replay: null });
  if (!game.aim) prepareShareCard();   // 조준 판은 공유하지 않는다
}

// 다시 보기는 타석 시점에서 본다. 전에는 파울공을 따라 돌아간 화면 그대로 재생해서 공이 안 보였다(2026-10-29 사용자 제보).
// 한 번 다시 보면 그 타구는 다시 따라가지 않는다
function startReplay() { if (game.outcome) { game.replay = 0; game.replayed = true; view.panX = view.panY = 0; } }

function hasBattedBall() { const r = game.outcome; return r && !r.took && r.kind !== 'whiff'; }

function update(dt) {
  const now = performance.now();
  view.shake = Math.max(0, view.shake - dt * 45);
  game.flash = Math.max(0, game.flash - dt * 8);
  if (game.burst) game.burst.t += dt;   // 효과 배트의 효과는 맞는 순간 멈춤 동안에도 터진다
  if (game.impact) game.impact.t += dt;   // 떨림·확대·집중도 멈춤 동안 흐른다
  if (game.hitstop > 0) { game.hitstop -= dt; game.clockAt = now; return; }
  game.t += dt; game.clockAt = now;
  const p = game.seq[game.i];

  // 홈런 주자를 따라 멀리 민 화면이 돌아오는 동안은 와인드업을 시작하지 않는다(2026-11-10 패들렛 의견 '카메라가 다 가기 전에 이미 던지고 있어요').
  // 화면은 초당 시야 1배로만 돌아와서(PAN_SPEED) 홈을 밟고 더그아웃 쪽으로 간 주자를 따라간 뒤에는 폰은 화면 폭 1.4배를 0.7초쯤 되돌아오는데,
  // 와인드업은 누르고 0.5초에 시작했다. 화면이 거의 제자리에 올 때까지 시계를 와인드업 시작(0초)에 붙잡는다(많아야 WINDUP_HOLD초). 이미 제자리면 그대로다
  if (game.state === 'windup' && game.t > 0 && game.held < WINDUP_HOLD && !screenHome()) { game.held += Math.min(dt, game.t); game.t = 0; }
  if (game.state === 'windup' && ballTime() >= 0) { game.state = 'pitch'; Sound.release(); }
  if (game.state === 'pitch' && game.swingAt == null && ballTime() > p.T + FOUL_MS / 1000) { if (game.mode === 'scenario' || game.mode === 'challenge') game.moves[game.i] = null; finish(judgeTake(p)); }
  if ((game.state === 'pitch' || game.state === 'result') && !hasBattedBall() && !game.mittDone && ballTime() > p.T * 1.05) {
    game.mittDone = true; Sound.mitt();
  }
  if (game.state === 'result') {
    game.resultT += dt;
    game.flightT += dt * (hasBattedBall() && game.replay == null ? fieldPlay(game.outcome).rate(game.flightT) : 1);   // 1루 간발은 느리게
    // 함성은 결과를 알릴 때. 카메라가 공 뒤로 날아가는 안타는 공이 떨어질 때(홈런은 관중석에 들어갈 때) 먼저 낸다(revealOf)
    const landCheer = game.replay == null && game.outcome?.hit && chaseable(game.outcome) && game.flightT >= chaseLand(game.outcome);
    if (!game.cheered && hasBattedBall() && (game.resultT > game.revealAt || landCheer)) { game.cheered = true; celebrate(game.outcome); }
    if (game.replay != null) {
      const was = game.replay;
      game.replay += dt * 0.5;
      // 다시 보기에서 배트가 공에 닿는 순간 효과를 다시 터뜨린다. 다시 보기는 맞은 직후 끝나서 효과는 제 빠르기로 끝까지 보여 준다
      if (game.burst && was < game.swingAt && game.replay >= game.swingAt) game.burst.t = 0;
      if (game.replay > p.T * 1.08) game.replay = null;
    }
    // 끝내기 승리는 이긴 점수가 홈을 밟는 순간 경기가 끝난다(2026-11-02 사용자 '끝내기 승리인데 안 끝난다'. 전에는 '결과 보기'를 눌러야 했다).
    // HIT·HOMERUN은 다 띄운 뒤에 끝낸다(2026-11-05. 전에는 끝내기 홈런이 공이 날아가는 중에 끝 화면이 돼서 HOMERUN이 안 나왔다)
    if (game.mode === 'scenario' && game.scnWinT != null && game.replay == null && game.flightT >= game.scnWinT && game.resultT > game.revealAt + 0.8
      && game.resultT >= (boardMoment()?.t1 ?? 0)) { finishScenario(); return; }
  }
  if (game.state === 'over' || game.state === 'title') game.resultT += dt;

  if (game.state === 'result' && hasBattedBall() && !game.replayed) followBall(cameraFocus(game.outcome, game.flightT), dt);   // 송구 때는 받는 사람 쪽으로 먼저 간다
  else { const k = Math.min(1, dt * 4); view.panX -= clamp(view.panX * k, -panCap(dt), panCap(dt)); view.panY -= view.panY * k; }
  chaseStep(dt);   // 홈런·큰 뜬공은 카메라가 공 뒤로 날아간다
}

// ===== 다른 앱 다녀오기(2026-11-12 사용자 승인) =====
// 메시지를 보러 나갔다 오면 멈춰 있던 공이 돌아오는 순간 바로 날아와서(frame의 dt 0.05초 제한뿐이었다) 기회를 잃기 쉬웠다.
// 화면이 숨으면 소리를 멈추고, 와인드업·투구 중이면 공을 멈춘다(game.away, 그동안 frame이 update를 건너뛴다). 돌아오면 공을 감추고 '멈췄어요'를 띄우며,
// 첫 탭·스페이스바는 스윙이 아니라 이어 가기만 한다. AWAY_READY초 '준비'를 보여 준 뒤 멈춘 자리에서 그대로 잇는다. 같은 공을 처음부터 다시 던지지 않는 것은
// 구종을 보고 나갔다 와서 다시 받는 것을 막으려는 것이다. 결과·메뉴 화면은 소리만 멈췄다 잇고, 타이밍 보정은 박자를 performance.now로 재서 처음부터 다시 한다
const AWAY_READY = 0.6;
const pitching = () => game.state === 'windup' || game.state === 'pitch';
const awayPaused = () => !!game.away && pitching();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    Sound.suspend();
    aimPointer.touch = null;   // 누른 채 나간 손가락은 돌아와서 떼도 치지 않는다
    if (pitching()) game.away = { ready: null };
  } else {
    Sound.resume();
    if (game.state === 'calib' && game.calib.result == null) startCalib();
  }
});
// 첫 누름은 '준비'만 시작한다. 아이폰은 사람이 누를 때만 소리를 이어서 여기서도 잇는다. '준비' 동안 누른 것은 받지 않는다
function resumeAway() {
  Sound.init();
  game.away.ready ??= performance.now();
}
// 화면마다(frame): '준비'가 끝났거나 다른 화면으로 갔으면(Esc 등) 멈춤을 푼다. 시계(clockAt)를 지금으로 맞춰야
// swing()이 eventTime - clockAt으로 공 시각을 잴 때 멈춘 시간만큼 늦게 친 것이 되지 않는다
function settleAway() {
  const a = game.away;
  if (!a || (pitching() && (a.ready == null || performance.now() - a.ready < AWAY_READY * 1000))) return;
  game.away = null;
  game.clockAt = performance.now();
}
// 멈춘 공 화면: 어둡게 덮고(공은 감춘다) 누르기를 기다린다. 누르면 AWAY_READY초 동안 밝아지며 '준비'.
// 글자는 공이 날아오는 길(투수 손이 화면 높이의 29~32%) 위에 둔다. '준비' 동안 다시 보이는 공을 가리지 않게
// ===== 가로로 돌린 폰(2026-11-18 사용자, 여러 기기 점검) =====
// 폰을 가로로 두면 폭 640 이상이라 PC 배치가 되는데 높이가 300~390px라 끝 화면·팀 고르기·로그인 권유 단추가 화면 아래로 나갔다. 손가락이 먼저인 기기가
// 가로이고 높이가 500px보다 낮으면 '세로로 돌려 주세요'로 덮고 누르기를 받지 않는다. 와인드업·투구 중에 돌리면 다른 앱에 다녀올 때처럼 공을 멈춘다(game.away,
// 세로로 돌아오면 '멈췄어요'). 방향은 창 모양과 기기 방향(screen.orientation)을 같이 본다. 안드로이드 앱 안 브라우저는 키보드가 올라오면 창이 가로로
// 납작해져서, 입력 칸에 쓰는 중에는 덮지 않는다
function sideways() {
  if (finePointer || view.h >= 500 || view.w <= view.h || document.activeElement?.tagName === 'INPUT') return false;
  const o = screen.orientation?.type;
  return o ? o.startsWith('landscape') : typeof window.orientation === 'number' ? Math.abs(window.orientation) === 90 : true;
}
function drawSideways() {
  dim(0.94);
  const cx = view.w / 2, cy = view.h / 2;
  roundRect(cx - 13, cy - 64, 26, 44, 5); ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2.5; ctx.stroke();   // 세로로 선 폰
  ctx.fillStyle = '#f2c94c'; ctx.fillRect(cx - 4, cy - 27, 8, 2);
  text('세로로 돌려 주세요', cx, cy + 6, { size: 20, weight: 800 });
  text('세로 화면에서 칠 수 있어요', cx, cy + 34, { size: 13, weight: 600, color: 'rgba(255,255,255,0.7)' });
}
function drawAway() {
  const m = view.mobile, cx = view.w / 2, cy = view.h * 0.2, a = game.away;
  if (a.ready == null) {
    dim(0.78);
    text('멈췄어요', cx, cy, { size: m ? 28 : 34, weight: 900 });
    text(touchFirst() ? '탭하면 이어서' : '스페이스바 · 클릭하면 이어서', cx, cy + (m ? 38 : 46), { size: m ? 16 : 19, weight: 600, color: 'rgba(255,255,255,0.8)' });
    return;
  }
  dim(0.78 * (1 - clamp((performance.now() - a.ready) / (AWAY_READY * 1000), 0, 1)));
  text('준비', cx, cy, { size: m ? 34 : 42, weight: 900, color: '#f2c94c' });
}

// ===== 입력: 스페이스바, 클릭, 탭 =====
// 공이 날아가는 동안 누르면 결과가 나오는 순간(한 박자: 함성·HIT·결과 제목)으로 건너뛴다(2026-11-03 유저 보이스 '치고 날아가는 모션 스킵은 없나요,
// 떨어질 때까지 기다리기 힘들다', 사용자 결정 '탭하면 바로 결과'). 맞은 뒤 SKIP_GUARD초 동안은 받지 않는다(치면서 두 번 누르는 실수).
// 공·수비·주자는 모두 flightT로 그려서 flightT를 결과가 정해지는 때로 옮기면 그 자리로 간다. 놓친 장면은 '다시 보기'로 본다
// 결과가 나온 뒤(revealAt 뒤)에 누르면 전처럼 다음 공으로 간다. 카메라가 공 뒤로 날아가는 타구는 돌아온 뒤가 revealAt이라(revealOf),
// 따라가는 동안 누르면 결과부터 나온다(2026-11-05. 전에는 2.6초가 지나면 따라가는 중에도 한 번에 다음 공으로 가서 HOMERUN을 못 봤다)
const SKIP_GUARD = 0.4;
const beatAt = () => boardMoment()?.t0 ?? game.revealAt;   // 결과를 알리는 순간(안타·홈런은 전광판이 HIT·HOMERUN을 띄우는 때로 revealAt과 같다)
const canSkip = () => game.state === 'result' && hasBattedBall() && game.replay == null && game.resultT >= SKIP_GUARD && game.resultT < game.revealAt;
function skipToBeat() {
  game.resultT = Math.max(game.resultT, game.revealAt);
  game.flightT = Math.max(game.flightT, fieldPlay(game.outcome).reveal);   // 1루 간발 느린 화면도 건너뛴다
  game.skipAt = game.resultT;   // 따라가는 카메라는 타석 시점으로 끊고(chaseTarget), 전광판은 지금 띄운다(boardMoment)
}
// 이 기기에서 처음 세 판만 공이 날아가는 동안 '탭하면 바로 결과'를 작게 띄운다(2026-11-03 사용자 결정 '처음 몇 번만 작게').
// 판을 시작할 때 센다(walkoff.skipHint, 보여 준 판 수). 저장소를 못 쓰면 띄우지 않는다(매번 처음이 되므로)
const SKIP_HINT_GAMES = 3;
function takeSkipHint(key = 'skipHint') {
  const n = Number(store.get(key, 0)) || 0;
  if (n >= SKIP_HINT_GAMES) return false;
  store.set(key, n + 1);
  return Number(store.get(key, 0)) === n + 1;
}
// 조준 판도 처음 세 판만 '공이 배트에 닿을 때 치세요'를 띄운다(2026-11-05 사용자 결정, walkoff.aimHint). 네모에 닿을 때 치면 늦어서
const takeAimHint = () => takeSkipHint('aimHint');
// 버튼 위를 누르면 그 버튼, 아니면 화면마다 정한 기본 동작(시작, 스윙, 다음 공)을 한다
function primaryAction(eventTime, x, y, kind = 'mouse') {   // kind: 누른 것(pointerType). x가 없으면 키
  Sound.init();
  if (awayPaused()) { resumeAway(); return; }   // 다른 앱에 다녀와 멈춘 공: 스윙이 아니라 이어 가기만
  if (game.waitingSeed) return;   // 서버 시드를 받는 중(startGame)
  if (x != null && game.state !== 'pitch' && game.state !== 'windup') {
    const b = ui.buttons.find((btn) => inRect(btn.r, x, y));
    if (b) { if (b.href) openOutside(b.href); else b.onTap(); return; }
  }
  if (game.exitAsk) return;   // 나가기 확인(토스판)은 두 단추로만 닫는다
  if (game.state === 'title') startDefault();   // 버튼이 아닌 빈 곳을 누르면 시작
  else if (game.state === 'pitch' && game.swingAt == null) swing(eventTime, x == null ? 'key' : kind, game.aim && x != null ? gripSpot(x, y, 'mouse') : null);   // 조준 판의 클릭은 그 자리를 손잡이로
  else if (game.state === 'calib') calibTap(eventTime);
  else if ((game.state === 'records' || game.state === 'titles') && x == null) goTitle();
  else if (game.state === 'news' && x == null) openMenu();
  else if (game.state === 'missions' && x == null) closeMissions();
  else if (game.state === 'sidePick' && x == null) closeSidePick();   // 편 고르기 카드에서 스페이스·엔터는 '나중에'(다시 하기를 누르려다 편이 골라지지 않게)
  else if (game.state === 'ranking' && x == null) closeRanking();
  else if (canSkip()) skipToBeat();   // 건너뛰게 한 탭은 다음 공으로 넘어가지 않는다
  else if (game.state === 'result' && game.resultT > Math.max(0.35, game.revealAt)) next();
  else if (game.state === 'over' && game.resultT > 0.6 && x == null) {
    if (game.duelTry > 0 && game.duel?.rival) openRival();   // 대결 판은 강조한 단추(다른 상대)
    else restartGame();
  }
}

let linkPress = null;   // 바깥 링크·공유 단추를 누른 손가락(pointerId)
// 끄는 손가락을 화면 밖까지 붙잡는다. 이미 뗀 손가락이나 꾸민 신호(시험)면 브라우저가 던져서 넘긴다
const capturePointer = (id) => { try { canvas.setPointerCapture?.(id); } catch { /* 이미 뗀 손가락 */ } };
const dragList = () => ({ menu, ranking: rankList, titles: titleList, shop: shopList, gift: giftList })[game.state] ?? null;   // 끌어 넘기는 화면(넘치면 뗄 때 누른다)
// 캔버스 안 좌표. 토스판은 캔버스를 안전 영역 안쪽으로 옮겨서(resize) 화면 좌표에서 그만큼 뺀다. 웹판은 0이라 그대로다
const px = (e) => e.clientX - view.offX, py = (e) => e.clientY - view.offY;
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (sideways()) return;   // 가로로 돌린 폰은 덮개만 보인다(누르기를 받지 않는다)
  if (awayPaused()) { resumeAway(); return; }   // 다른 앱에 다녀와 멈춘 공(조준 판 손가락도 잡기 전에)
  if (game.state === 'news') { news.drag = { y: py(e), s: news.scroll }; capturePointer(e.pointerId); }   // 화면 밖으로 끌어도 따라간다
  // 넘치는 메뉴·랭킹(낮은 화면)은 뗄 때 누른다. 끌어 넘기다 손가락 밑의 줄이 눌리지 않게
  const L = dragList();
  if (L && L.max > 0) { L.drag = { x: px(e), y: py(e), s: L.scroll, t: e.timeStamp, moved: false }; capturePointer(e.pointerId); return; }
  // 조준 판(폰·펜): 와인드업·투구 중에 누르면 손가락 위에 커서를 띄우고 뗄 때 친다(손가락 하나만)
  if (game.aim && e.pointerType !== 'mouse' && (game.state === 'windup' || game.state === 'pitch')) {
    Sound.init();
    if (!aimPointer.touch) { aimPointer.touch = { id: e.pointerId, x: px(e), y: py(e) }; try { canvas.setPointerCapture(e.pointerId); } catch { /* 이미 뗀 손가락 */ } }
    return;
  }
  // 바깥 링크(의견 보내기)와 공유 단추는 터치·펜이면 뗄 때 연다. 브라우저는 터치를 뗄 때만 사람이 누른 것으로 쳐서 누를 때 연 새 탭·공유 창은 막는다
  if (e.pointerType !== 'mouse' && game.state !== 'pitch' && game.state !== 'windup' && linkAt(px(e), py(e))) { linkPress = e.pointerId; return; }
  primaryAction(e.timeStamp, px(e), py(e), e.pointerType || 'mouse');
});
// 새 소식·메뉴·랭킹 넘기기: 끌어 올리기와 휠
canvas.addEventListener('pointermove', (e) => {
  if (game.state === 'news' && news.drag) news.scroll = clamp(news.drag.s - (py(e) - news.drag.y), 0, news.max);
  const L = dragList(), d = L?.drag;
  if (d) { d.moved ||= Math.abs(py(e) - d.y) > 8; L.scroll = clamp(d.s - (py(e) - d.y), 0, L.max); }
  if (e.pointerType === 'mouse') Object.assign(aimPointer, { x: px(e), y: py(e), moved: true });   // 조준 판(PC) 커서
  const t = aimPointer.touch;
  if (t && e.pointerId === t.id) { t.x = px(e); t.y = py(e); }
});
addEventListener('pointerup', (e) => {
  news.drag = null;
  const d = dragList()?.drag;
  menu.drag = rankList.drag = titleList.drag = shopList.drag = giftList.drag = null;
  if (d && !d.moved) primaryAction(d.t, d.x, d.y);
  if (linkPress != null && e.pointerId === linkPress) {   // 링크·공유 단추 위에서 뗐을 때만 연다
    linkPress = null;
    const b = linkAt(px(e), py(e));
    if (b?.href) openOutside(b.href);
    else if (b) { Sound.init(); b.onTap(); }   // 공유 단추(gesture)
  }
  const t = aimPointer.touch;
  if (t && e.pointerId === t.id) {   // 조준 판(폰): 떼는 순간 친다. 와인드업 중이거나 지켜본 공 판정이 났으면 아무 일도 없다
    aimPointer.touch = null;
    if (game.aim && game.state === 'pitch' && game.swingAt == null && !game.away) swing(e.timeStamp, 'touch', gripSpot(px(e), py(e), 'touch'));
  }
});
addEventListener('pointercancel', (e) => {
  if (aimPointer.touch?.id === e.pointerId) aimPointer.touch = null;
  if (linkPress === e.pointerId) linkPress = null;
});
canvas.addEventListener('wheel', (e) => {
  const L = dragList();
  if (game.state === 'news') { e.preventDefault(); news.scroll = clamp(news.scroll + e.deltaY, 0, news.max); }
  else if (L && L.max > 0) { e.preventDefault(); L.scroll = clamp(L.scroll + e.deltaY, 0, L.max); }
}, { passive: false });
// 한 화면 뒤로(Esc, 토스판은 안드로이드 뒤로 가기도). 시작 화면이면 아무것도 안 하고 false(토스판은 나가기 확인을 띄운다)
function goBack() {
  if (game.state === 'ranking' && (game.rankView || game.rankTeam || game.rankSide)) closeRanking();   // 사람 모습·팀 창·편 창은 한 단계 뒤로
  else if (game.state === 'sidePick') closeSidePick();
  else if (game.state === 'gift') giftBack();   // 선물하기도 한 단계씩
  else if (game.state === 'shop' && game.shop?.giftTo) closeGiftShop();
  else if (game.state === 'onboard') closeOnboard();
  else if (game.state === 'missions') closeMissions();
  else if (game.state !== 'title') goTitle();
  else return false;
  return true;
}
// 토스판 안드로이드 뒤로 가기(2026-12-07, 체크리스트 28·38): 글을 적는 중이면 Esc와 같게, 나가기 확인 중이면 계속하기, 아니면 한 화면 뒤로,
// 시작 화면이면 나가기 확인을 띄운다(나가기를 누르면 미니앱을 닫는다). 웹판은 onBack이 아무것도 안 한다
onBack(() => {
  const el = document.activeElement;
  if (el === noInput || el === giftInput || el === nickInput) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  else if (game.exitAsk) game.exitAsk = false;
  else if (!goBack()) game.exitAsk = true;
});
function drawExitAsk() {
  ui.buttons.length = 0;   // 뒤의 시작 화면 단추는 눌리지 않는다
  dim(0.78);
  const m = view.mobile, cx = view.w / 2, bw = m ? view.w - 64 : 320;
  let y = view.h * 0.4;
  text('끝내기 야구를 나갈까요?', cx, y, { size: m ? 20 : 24, weight: 800 });
  y += m ? 34 : 40;
  const [stay, out] = rowRects(cx, y, bw, 48, 2);
  addButton(stay, '계속하기', 'primary', () => { game.exitAsk = false; });
  addButton(out, '나가기', 'secondary', () => { game.exitAsk = false; closeApp(); });
}
window.addEventListener('keydown', (e) => {
  if (e.target === noInput) {   // 등번호를 입력하는 중에도 게임 키를 쓰지 않는다. 엔터는 달기
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ui.buttons.find((b) => b.label === '달기')?.onTap(); }
    else if (e.key === 'Escape') { noInput.blur(); goTitle(); }
    return;
  }
  if (e.target === giftInput) {   // 받는 사람 닉네임을 적는 중에도 게임 키를 쓰지 않는다. 엔터는 찾기
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); findGiftTo(); }
    else if (e.key === 'Escape') giftBack();
    return;
  }
  if (e.target === nickInput) {   // 닉네임을 입력하는 중에는 게임 키를 쓰지 않는다
    // 엔터는 메뉴에서 바꿀 때만 저장한다. 처음 화면에서는 키보드만 닫는다(폰 키보드의 완료 키로 카카오 로그인이 열리지 않게)
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (game.onboard?.next === 'menu') confirmOnboard(); else nickInput.blur(); }
    else if (e.key === 'Escape') closeOnboard();
    return;
  }
  if (game.state === 'ranking' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {   // 탭 바꾸기는 목록에서만(팀 창·편 창·사람 모습 뒤에서 몰래 바뀌지 않게)
    const tabs = rankTabs(), i = Math.max(0, tabs.indexOf(game.rankTab));
    if (!game.rankView && !game.rankTeam && !game.rankSide) game.rankTab = tabs[clamp(i + (e.code === 'ArrowLeft' ? -1 : 1), 0, tabs.length - 1)];
    return;
  }
  if (e.code === 'Space' || e.code === 'Enter') {
    e.preventDefault();
    if (!e.repeat) primaryAction(e.timeStamp);
  } else if (e.code === 'KeyR' && game.state === 'result') startReplay();
  else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && (game.state === 'title' || game.state === 'over')) setBats(e.code === 'ArrowLeft' ? 'L' : 'R');
  else if (e.code === 'Escape') goBack();
  else if (game.mode === 'practice' && game.practice && !['title', 'over', 'records', 'titles', 'news', 'calib'].includes(game.state)) {
    if (/^Digit[1-6]$/.test(e.code)) setPractice({ type: PRACTICE_TYPES[Number(e.code.slice(5)) - 1] });
    else if (e.code === 'KeyS') setPractice({ slow: !game.practice.slow });
    else if (e.code === 'KeyL') setPractice({ throws: game.practice.throws === 'L' ? 'R' : 'L' });
  }
});
window.addEventListener('resize', resize);
onSafeArea(resize);   // 토스판: 안전 영역이 바뀌면(회전·키보드 등) 캔버스 자리를 다시 잡는다. 웹판은 아무 일도 없다

// ===== 그리기 =====
// 화면 하나를 그린다. 가로로 돌린 폰(sideways)은 어느 화면이든 마지막에 덮고 누르기를 받지 않는다(입력 칸도 숨긴다)
function render(time) {
  drawScreen(time);
  if (!sideways()) return;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0); ctx.globalAlpha = 1;
  drawSideways();
  ui.buttons = [];
  for (const el of [nickInput, noInput, giftInput]) if (el.style.display !== 'none') el.style.display = 'none';
}
// 맞는 순간 떨림(2026-11-23): 크기는 view.shake(줄이는 것은 update), 방향은 타구가 나가는 쪽이다. 그쪽으로 '쿵' 밀렸다가 2~3번 잦아든다
// (전에는 장면마다 무작위로 튀어서 가벼웠다). 정타·홈런은 맞은 자리를 가운데로 잠깐 확대했다 돌아온다. 움직임 줄이기를 켠 기기는 떨림 30%·확대 없음
const CALM = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const SHAKE_HZ = 11, ZOOM_T = 0.12;
function shakeScreen() {
  const im = game.impact;
  if (!im) return;
  const t = im.t, k = view.shake * (CALM ? 0.3 : 1), w = Math.cos(2 * Math.PI * SHAKE_HZ * t), side = 0.25 * Math.sin(2 * Math.PI * SHAKE_HZ * 1.6 * t);
  if (k > 0) ctx.translate(k * (im.dir.x * w - im.dir.y * side), k * (im.dir.y * w + im.dir.x * side));
  const z = CALM || camMoved() ? 0 : IMPACT[im.tier].zoom * Math.max(0, 1 - t / ZOOM_T) ** 2, c = z > 0 && game.contactPos ? project(game.contactPos.x, game.contactPos.y, game.contactPos.z) : null;
  if (c) { ctx.translate(c.x, c.y); ctx.scale(1 + z, 1 + z); ctx.translate(-c.x, -c.y); }
}
// 정타·홈런의 맞은 자리(2026-11-23): 가운데 작고 단단한 흰 심이 0.12초에 사라지고, 멈춘 동안 주변이 살짝 어두워져 맞은 자리만 밝다(멈춤이 끝나면 0.15초에 돌아온다).
// 사용자가 견본 셋(빛만·한 번 번쩍·집중) 가운데 '집중'을 골랐다. 처음 넣은 고리·빛줄기는 '촌스럽다'로 뺐다.
// 크기는 맞은 자리 원근(c.s, 1m가 몇 px)이라 PC·폰이 같은 비율이다. 시간은 멈춤 동안에도 흐른다(update). 점수판·단추는 이 뒤에 그려서 어두워지지 않는다
const FOCUS_T = 0.3;
function drawImpactFx(c, t) {
  const u = Math.min(1, t / 0.12);
  if (u < 1) {
    const r = c.s * 0.11 * (1 - 0.5 * u), g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    g.addColorStop(0, `rgba(255,255,255,${(0.95 * (1 - u)).toFixed(3)})`); g.addColorStop(0.55, `rgba(255,255,250,${(0.8 * (1 - u)).toFixed(3)})`); g.addColorStop(1, 'rgba(255,255,250,0)');
    ctx.fillStyle = g; ctx.fillRect(c.x - r, c.y - r, r * 2, r * 2);
  }
  const stop = IMPACT[game.impact.tier].stop, k = t < 0.03 ? t / 0.03 : t < stop ? 1 : Math.max(0, 1 - (t - stop) / 0.15);
  if (k > 0) {
    ctx.save(); ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);   // 떨림·확대와 상관없이 화면 전체에
    const g = ctx.createRadialGradient(c.x, c.y, c.s * 0.45, c.x, c.y, Math.hypot(view.w, view.h));
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${(0.42 * k).toFixed(3)})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, view.w, view.h);
    ctx.restore();
  }
}
function drawScreen(time) {
  ui.buttons = [];
  if (game.state !== 'onboard' && nickInput.style.display !== 'none') nickInput.style.display = 'none';
  if (game.state !== 'shop' && noInput.style.display !== 'none') noInput.style.display = 'none';
  if (!(game.state === 'gift' && game.gift?.step === 'find') && giftInput.style.display !== 'none') giftInput.style.display = 'none';
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.save();
  shakeScreen();
  drawField();
  const playing = game.state === 'windup' || game.state === 'pitch' || game.state === 'result';
  const p = game.seq[game.i], r = game.outcome;
  const bt = ballTime();
  // 수비수·투수·1.5m 넘게 간 주자를 먼 것부터 그린다(1루수 뒤를 지나는 주자가 가려지게). 투수는 수비에 끼기 전까지 투구 그림
  const run = liveOutcome() ? runnerAt(game.outcome, game.flightT) : null, farRun = run && run.z > 1.5 ? run : null;
  drawDefense(time, [...(farRun ? [farRun] : []), ...scenarioRunners()], () => drawPitcher(playing ? game.t : 0, playing && game.t > 0.35 && bt < 0, playing && p ? !!p.lefty : game.throws === 'L', time));
  if (game.state === 'windup' && p && (game.i === 0 || !!game.seq[game.i - 1].lefty !== !!p.lefty)) drawPitcherTag(p);

  if (hasBattedBall() && game.replay == null) {   // 다시 보기 동안 날아간 타구는 감춘다
    const fp = flightDrawn(r);   // 친 공 → 글러브에 든 공 → 던진 공. 꼬리는 친 공에만
    if (fp.z > MOUND && !fp.hidden) { if (fp.trail) drawBallTrail(r, game.flightT); drawBall(fp, { glow: fp.trail, scale: 2, spin: fp.trail ? battedSpin(r, game.flightT) : null }); }
  }
  drawZone((game.state === 'result' ? 0.6 : 0.9) * (game.aim ? AIM_ZONE_ALPHA : 1));
  if (game.state === 'result' && game.resultT > game.revealAt) drawTrail(p, game.replay != null ? game.replay / p.T : 1.0);
  if (playing && bt >= 0) {
    const u = (game.replay != null ? game.replay : bt) / p.T;
    const hidden = (hasBattedBall() && game.replay == null) || (!!game.away && game.away.ready == null);   // 친 공은 따로 그린다. 다른 앱에 다녀와 멈춘 동안은 감춘다
    const seen = game.replay == null && hardMatchup(p) ? clamp((u - 0.12) / 0.05, 0, 1) : 1;   // 좌타 대 좌완이면 처음 12%는 안 보인다
    if (!hidden && u <= 1.06 && seen > 0) drawBall(ballPos(p, u), { spin: { type: p.type, n: p.n, t: game.replay ?? bt, lefty: !!p.lefty }, alpha: seen });
    if (!hidden && u >= 1) drawPitchMark(p);   // 홈플레이트 앞면을 지난 뒤로 판정한 자리를 남긴다
  }
  if (hasBattedBall() && game.replay == null) {
    const fp = flightDrawn(r);
    if (fp.z <= MOUND && !fp.hidden) { if (fp.trail) drawBallTrail(r, game.flightT); drawBall(fp, { glow: fp.trail, scale: 2, spin: fp.trail ? battedSpin(r, game.flightT) : null }); }
  }
  // 다시 보기 동안에는 타자도 공에 맞춰 다시 휘두른다(휘두르기 전에는 준비 자세)
  const tb = game.replay ?? bt;
  const tau = game.swingAt != null && playing && (game.replay == null || tb >= game.swingAt) ? Math.max(0, tb - game.swingAt) : null;
  // 친 타자는 방망이를 내려놓고 뛴다(타석을 비우니 뒤의 수비도 보인다. 전에는 타자를 흐리게 했다). 아니면 준비 동작과 함께 타석에
  const cel = celebratingNow();
  if (cel) drawCelebration(cel, tau);
  else if (run) { if (game.outcome.cel) drawCelebrateBat(game.flightT); else drawDroppedBat(game.flightT); if (!farRun) drawRunner(run); lastBatKeys = null; }
  else drawBatter(tau, playing ? batterPre(tb, p, time) : { idle: time, load: 0 }, tau != null ? game.swingAim : null, playing ? batterReact(tb, tau) : null);
  // 1루 간발: 판정한 순간부터 1.4초 동안 베이스 위에 세이프/아웃
  if (hasBattedBall() && game.replay == null) for (const c of fieldPlay(r).calls) {
    const u = game.flightT - c.t, q = u >= 0 && u < 1.4 ? project(c.at[0], 2.7, c.at[1]) : null;
    if (q) { ctx.save(); ctx.globalAlpha = clamp(Math.min(u / 0.12, (1.4 - u) / 0.3), 0, 1); pill(c.text, q.x, q.y, { size: view.mobile ? 15 : 20, bg: c.text === '세이프' ? 'rgba(22,130,70,0.9)' : 'rgba(190,40,40,0.9)' }); ctx.restore(); }
  }
  if (game.aim) drawAimLayer(p);
  if (game.flash > 0 && game.contactPos) {
    const c = project(game.contactPos.x, game.contactPos.y, game.contactPos.z);
    if (c) {
      // 크기는 맞은 자리 원근(1m가 몇 px)으로: 폰은 전(120·flash+30px)과 같고 PC도 같은 비율이 된다(전에는 PC에서 폰의 절반쯤). 정타·홈런은 1.4배
      const R = c.s * (0.125 + 0.5 * game.flash) * (IMPACT[game.impact?.tier]?.flash ?? 1);
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R);
      g.addColorStop(0, `rgba(255,255,240,${0.9 * game.flash})`); g.addColorStop(1, 'rgba(255,255,240,0)');
      ctx.fillStyle = g; ctx.fillRect(c.x - R, c.y - R, R * 2, R * 2);
    }
  }
  if (game.impact && IMPACT[game.impact.tier].focus && game.impact.t < FOCUS_T && game.contactPos && !camMoved()) {   // 정타·홈런: 흰 심과 집중
    const c = project(game.contactPos.x, game.contactPos.y, game.contactPos.z);
    if (c) drawImpactFx(c, game.impact.t);
  }
  if (game.burst && game.burst.t < BURST_T && !camMoved()) {   // 효과 배트로 맞힌 자리에서 터지는 효과
    const h = game.swingAim?.hit ?? [HIT_SPOT.x, HIT_SPOT.y, HIT_SPOT.z], c = project(h[0], h[1], h[2]);
    if (c) drawBatBurst(game.burst, c, game.burst.t);
  }
  drawSetFlash();
  ctx.restore();

  if (game.state === 'title') { drawTitle(time); if (game.exitAsk) drawExitAsk(); drawToast(); return; }
  if (game.state === 'calib') { drawCalib(); drawToast(); return; }
  if (game.state === 'records') { drawRecords(); drawToast(); return; }
  if (game.state === 'titles') { drawTitles(); drawToast(); return; }
  if (game.state === 'news') { drawNews(); drawToast(); return; }
  if (game.state === 'missions') { drawMissions(); drawToast(); return; }
  if (game.state === 'onboard') { drawOnboard(); drawToast(); return; }
  if (game.state === 'ranking') { drawRanking(); drawToast(); return; }
  if (game.state === 'account') { drawAccount(); drawToast(); return; }
  if (game.state === 'shop') { drawShop(); drawToast(); return; }
  if (game.state === 'gift') { drawGift(); drawToast(); return; }
  if (game.state === 'loginPrompt') { drawLoginPrompt(); drawToast(); return; }
  if (game.state === 'sidePick') { drawSidePick(); drawToast(); return; }
  if (game.state === 'menu') { drawMenu(); drawToast(); return; }
  if (game.state === 'over') { drawGameOver(); drawTopBar(); drawToast(); return; }
  drawTopBar();
  const L = hudLayout();
  if (game.aim && game.aimHint && (game.state === 'windup' || game.state === 'pitch')) {   // 처음 세 판: 존을 가리지 않게 아래쪽, 첫 공 안내 위
    text(finePointer ? '공이 배트에 닿을 때 치세요 · 클릭' : '공이 배트에 닿을 때 치세요 · 손 떼기', view.w / 2, view.h - L.pad - (game.i === 0 ? 48 : 20), { size: view.mobile ? 15 : 17, weight: 800, color: '#7fe3ff', shadow: true });
  }
  if (game.i === 0 && game.state !== 'result') {
    text(game.aim ? (finePointer ? '마우스로 겨누고 클릭 · 랭킹에는 안 올라가요' : '끌어서 겨누고 떼면 스윙 · 랭킹에는 안 올라가요') : touchFirst() ? '공이 존에 올 때 탭' : '공이 존에 올 때 스페이스바 · 클릭', view.w / 2, view.h - L.pad - 20, { size: view.mobile ? 15 : 17, color: 'rgba(255,255,255,0.75)', shadow: true });
  }
  if (game.state === 'result') {
    drawResultCard();
    drawBallInfoLine();
    if (game.skipHint && canSkip()) text(touchFirst() ? '탭하면 바로 결과' : '스페이스바 · 클릭하면 바로 결과', view.w / 2, view.h - L.pad - 20, { size: view.mobile ? 14 : 16, color: 'rgba(255,255,255,0.7)', shadow: true });
    if (game.resultT > game.revealAt) {
      drawPitchInfo(L.info);
      if (hasBattedBall()) drawMiniMap(L.map);
      const keys = !touchFirst();   // 키 안내((R)·(Space))는 키보드가 먼저인 기기만(아이패드는 폭이 넓어도 손가락)
      addButton(L.replay, keys ? '다시 보기 (R)' : '다시 보기', 'dark', startReplay);
      const last = game.mode === 'scenario' ? !!game.scn.end : game.mode !== 'practice' && challengeOver();
      addButton(L.next, last ? '결과 보기' : keys ? '다음 공 (Space)' : '다음 공', 'primary', next);
      // 10구 도전은 공을 보고 마음에 안 들면 처음부터 다시 한다(2026-10-29 사용자 피드백). 판마다 공이 달라 새 판과 같고,
      // 끝내지 않은 판은 랭킹에 보내지 않는다. 마지막 기회 뒤에는 판이 이미 기록돼서(recordGame) '다시 하기'다(2026-10-30 사용자 결정)
      if (L.restart) addButton(L.restart, last ? '다시 하기' : '처음부터', 'dark', restartGame);
      if (game.mode === 'practice') drawPracticeControls(L);
    }
  }
  if (game.away) drawAway();
  drawToast();
}

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000)), gap = now - lastFrame;
  lastFrame = now;
  if (!window.walkoff?.paused) {   // 영상 찍기 도구는 멈춰 두고 walkoff.update·render를 직접 부른다
    if (quality.want != null && qualityMayChange()) setQuality(quality.want);   // 새 단계는 그리기 전에 바꾼다(그린 뒤에 캔버스 크기를 바꾸면 빈 장면이 한 번 보인다)
    const t0 = fpsMeter || quality.auto ? performance.now() : null;
    settleAway();
    if (!game.away && pitching() && sideways()) game.away = { ready: null };   // 가로로 돌리면 공을 멈춘다(세로로 돌아오면 '멈췄어요')
    if (!game.away) update(dt);   // 다른 앱에 다녀와 멈춘 공은 시간이 가지 않는다
    render(now / 1000);
    if (t0 != null) {
      const work = performance.now() - t0;
      fpsMeter?.frame(now, gap, work);
      if (quality.auto) sampleQuality(work, gap);
    }
  }
  requestAnimationFrame(frame);
}

// ===== 장면 시간 재기(?fps=1, 2026-11-16 성능 묶음, 작업 글 ~/.claude/plans/walkoff-perf.md) =====
// 실제 폰에서 재 보려는 것이다. 주소에 ?fps=1이 있으면 왼쪽 아래에 최근 2초의 그리기 시간(update + render의 가운데·느린 쪽 5%·가장 느린 것,
// 16.7ms를 넘은 장면 수)과 장면 간격(가운데, 가운데의 1.5배를 넘어 끊긴 수), 맞는 순간(스윙 처리 + 맞은 뒤 첫 장면, 처음·최근·가장 느린 것)을 띄운다.
// 인자가 없으면 아무것도 재지 않는다. 랭킹·저장과 상관없다
const fpsMeter = new URLSearchParams(location.search).get('fps') === '1' ? makeFpsMeter() : null;
function makeFpsMeter() {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:6px;bottom:max(6px,env(safe-area-inset-bottom));z-index:5;pointer-events:none;font:10px/1.4 ui-monospace,Menlo,monospace;color:#fff;background:rgba(0,0,0,0.62);padding:3px 6px;border-radius:5px;white-space:pre';
  document.body.appendChild(el);
  const rows = [], hits = { first: null, last: null, worst: null };   // rows: [시각, 간격, 그리기] 최근 2초
  let pending = null, shownAt = 0;   // pending: 맞힌 뒤 첫 장면을 기다리는 맞는 순간 { swing, frame }
  const q = (xs, p) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0), ms = (x) => x.toFixed(1);
  const hitText = (h) => (h ? `${ms(h.swing)}+${ms(h.frame)}` : '-');
  return {
    swing(t) { pending = { swing: t, frame: 0 }; },
    frame(now, gap, work) {
      if (pending) {
        pending.frame = work;
        hits.first ??= pending; hits.last = pending;
        if (!hits.worst || pending.swing + pending.frame > hits.worst.swing + hits.worst.frame) hits.worst = pending;
        pending = null;
      }
      rows.push([now, gap, work]);
      while (rows[0][0] < now - 2000) rows.shift();
      if (now - shownAt < 500) return;
      shownAt = now;
      const w = rows.map((r) => r[2]).sort((a, b) => a - b), g = rows.map((r) => r[1]).sort((a, b) => a - b), mid = q(g, 0.5);
      el.textContent = `그리기 가운데 ${ms(q(w, 0.5))} · 95% ${ms(q(w, 0.95))}\n최대 ${ms(w[w.length - 1])}ms · 16.7 넘음 ${w.filter((x) => x > 16.7).length}\n`
        + `간격 ${ms(mid)}ms · 끊김 ${g.filter((x) => x > mid * 1.5).length}/${g.length}\n`
        + `맞는 순간 처음 ${hitText(hits.first)}\n최근 ${hitText(hits.last)} · 최대 ${hitText(hits.worst)}\n`   // 맞는 순간: 스윙 처리+첫 장면(ms)
        + `품질 ${quality.level}/${QUALITY_TOP} ${quality.auto ? '자동' : '고정'} · 배율 ${view.dpr}`
        + (quality.last ? `\n잰 간격 ${ms(quality.last.gapMid)} · 95% ${ms(quality.last.gap95)} · 일 95% ${ms(quality.last.work95)}` : '');   // 마지막으로 정할 때 모은 치기 전 장면
    },
  };
}

// ===== 그리기 품질(2026-11-17 느린 폰 자동 품질, 작업 글 ~/.claude/plans/walkoff-quality.md) =====
// 단계(view/quality.js QUALITY)는 그리기만 바꾼다. 치기 전 장면(시작 화면·와인드업)의 장면 간격과 일한 시간을 3초쯤 모아 nextQuality로 정하고,
// 바뀌면 이 기기에 적어 두었다가(walkoff.quality) 다음에 열 때 그 단계로 시작해 다시 잰다. 공이 날아오는 중이나 맞은 뒤에는 재지도 바꾸지도 않는다
// (화면이 갑자기 바뀌지 않게). 정한 단계는 시작 화면이나 와인드업에서 투수가 움직이기 전(game.t < 0, 0.5초)에 바꾼다.
// 연 직후 1.5초와 장면이 바뀐 직후 몇 장면은 그림을 새로 굽는 장면(관중·전광판)과 처음 도는 코드가 끼어서 건너뛴다.
// 주소 ?quality=0~2는 그 단계로 고정(재지도 적지도 않는다). 자동 브라우저(테스트·골든 기록, navigator.webdriver)는 맨 위 단계로 고정하고
// ?quality=auto면 잰다. fake는 테스트가 기기 흉내를 낼 때 쓴다: 단계를 받아 그 단계의 { gap, work }(ms)를 돌려주면 잰 값 대신 쓴다
const QUALITY_BOOT_MS = 1500, QUALITY_SETTLE = 10;   // 건너뛰기: 연 직후(치기 전 장면 시간), 장면·단계·화면 크기가 바뀐 직후(장면 수)
const quality = makeQuality();
function makeQuality() {
  const arg = new URLSearchParams(location.search).get('quality'), fixed = /^\d$/.test(arg ?? '') ? Math.min(Number(arg), QUALITY_TOP) : null;
  const auto = fixed == null && (arg === 'auto' || !navigator.webdriver);
  const s = auto ? qualityStart(store.get('quality', null), today()) : { ...qualityStart(null, ''), level: fixed ?? QUALITY_TOP };
  return { ...s, q: QUALITY[s.level], auto, gaps: [], works: [], spent: 0, rounds: 0, skip: QUALITY_SETTLE, boot: QUALITY_BOOT_MS, state: null, last: null, want: null, fake: null };
}
const qualityMayChange = () => !game.away && (game.state === 'title' || (game.state === 'windup' && game.t < 0));
function sampleQuality(work, gap) {
  const st = game.state;
  if ((st !== 'title' && st !== 'windup') || game.away || quality.want != null) { quality.state = null; return; }   // 바꿀 단계를 기다리는 동안은 재지 않는다
  if (st !== quality.state || gap > 250) { quality.state = st; quality.skip = Math.max(quality.skip, QUALITY_SETTLE); }   // 다른 앱에 다녀온 첫 장면도
  if (quality.skip > 0) { quality.skip--; return; }
  if (quality.boot > 0) { quality.boot -= gap; return; }
  const f = quality.fake?.(quality.level);
  quality.gaps.push(f ? f.gap : gap); quality.works.push(f ? f.work : work); quality.spent += f ? f.gap : gap;
  if (quality.spent < QUALITY_WINDOW_MS || quality.gaps.length < QUALITY_MIN_FRAMES) return;
  const m = qualityStats(quality.gaps, quality.works), { level, failed, ...next } = nextQuality(quality, m);
  Object.assign(quality, next, { gaps: [], works: [], spent: 0, last: m, rounds: quality.rounds + 1 });
  if (level !== quality.level) quality.want = level;   // 되돌린 것(failed)도 단계가 바뀌어 그때 적는다
}
function setQuality(level) {
  Object.assign(quality, { level, q: QUALITY[level], want: null, skip: QUALITY_SETTLE });
  if (quality.auto) store.set('quality', { level, ...(quality.noDown ? { noDown: today() } : {}), ...(quality.noUp ? { noUp: today() } : {}) });
  resize();
}

// ===== 처음 맞히는 공 미리 데우기(2026-11-16 성능 묶음) =====
// 처음 맞힌 공은 수비 일정(fieldPlay)·수비수 자세를 처음 계산하고 전광판·결과 글자를 그 굵기·크기로 처음 재느라, 폰(CPU 4배 느리게)에서
// 스윙 처리가 17ms, 맞은 뒤 첫 장면이 18ms, 결과 글자 장면이 15ms 걸렸다(두 번째 공부터는 2ms·6ms·6ms). 열고 나서 시험 타구 몇 개로
// 같은 계산을 한 번씩 하고 글자를 한 번씩 재 둔다. 계산한 것은 버리고(시험 타구와 버릴 그림에만 남는다) 판 상태·화면·무작위는 건드리지 않는다.
// 일 하나가 폰에서 많아야 15ms쯤이 되게 잘게 나눠 30ms마다 하나씩 하고(0.8초쯤에 끝난다), 공이 날아오는 동안은 건너뛴다.
// requestIdleCallback은 쓰지 않는다(아이폰 사파리에 없고, 120Hz 화면은 한가한 틈이 장면마다 3~6ms뿐이라 기다리기만 했다)
const WARM_HITS = [[0, -25], [0, -85], [0, 20], [2, -90], [3, -35], [3, -90], [0, -140]];   // 시드 1 공 순서에서 홈런·뜬공 아웃·2루타·땅볼 아웃·땅볼 안타·내야 안타·파울이 나오는 [공, dt]. core가 바뀌어 다른 결과가 나와도 괜찮다
const WARM_TEXT = '홈런! 안타 아웃 파울 정타 타이밍 정확 늦음 빠름 다시 보기 다음 공 처음부터 타구 정보 발사각 비거리 휜 정도 도착 존 밖 0123456789 km/h ms → ← ↑ ↓ · ° + ( )';
function warmUp() {
  const seq = makeSequence(1), jobs = [];
  for (const weight of [600, 700, 800, 900]) for (const from of [9, 15]) jobs.push(() => warmFonts(weight, from));
  jobs.push(warmBallBoard);
  for (const [i, dt] of WARM_HITS) {
    let r = null;
    jobs.push(() => { r = judgeSwing(seq[i], dt, settings.bats); if (r.kind !== 'whiff') { swingAim(seq[i], r); revealOf(r); } });
    jobs.push(() => {   // 맞은 뒤 화면이 부르는 수비수 자세(drawDefense)와 친 타자 주루(drawRunner)
      if (r.kind === 'whiff') return;
      const play = fieldPlay(r);
      for (const t of [0, 0.4, 1.2]) for (const f of DEFENSE) { actorState(play, f, t); actorSkeleton(play, f, t); }
      for (const t of [0.5, 1.5]) { const run = runnerAt(r, t); if (run) runnerSkeleton(run); }
    });
  }
  const step = () => {
    if (game.state !== 'pitch') jobs.shift()();
    if (jobs.length) setTimeout(step, 30);
  };
  setTimeout(step, 30);
}
// 글자는 굵기·크기마다 처음 잴 때 느리다(폰에서 하나에 1~3ms). from부터 크기 여섯과, 900이면 결과 제목 크기도 잰다
function warmFonts(weight, from) {
  const g = document.createElement('canvas').getContext('2d'), sizes = Array.from({ length: 6 }, (_, i) => from + i);
  if (weight === 900 && from === 15) for (const kind of ['hr', 'single']) { const T = resultTitleBox({ kind }); sizes.push(T.size, T.size * 0.62); }
  for (const size of sizes) { g.font = font(size, weight); g.measureText(WARM_TEXT); }
}
// 맞는 순간 전광판에 처음 그리는 타구 정보는 그 크기의 글자를 처음 재느라 4ms쯤 더 걸려서, 같은 크기로 버릴 그림에 한 번 그려 둔다(숫자 0~9가 다 나오게)
function warmBallBoard() {
  const R = scoreboardRect();
  if (!R || R.w < 20) return;
  const g = boardCanvas(document.createElement('canvas'), R);
  for (const [ev, la, dist] of [[158, 38, 0], [134, 27, 169], [120, 45, 0]]) drawBallBoard(g, R.w, R.h, { ev, la, dist });
}

initNews();
resize();
loginReturned();
openDuelLink();   // 처음 온 사람도 팀 고르기 없이 시작 화면부터(팀은 첫 판 끝 화면에서 고른다, 2026-11-16)
if (movedIn) track('start', 'move');   // 옛 주소에서 기록을 가져온 기기 수(통계, 판 수에는 안 든다)
requestAnimationFrame(frame);
syncAccount();
prefetchSeed();   // 첫 판을 바로 시작할 수 있게 계정 확인과 함께 받는다
warmUp();

// 확인용: 브라우저 콘솔이나 자동 테스트에서 쓴다
window.walkoff = { game, settings, setBats, store, ui, boardLayout, leaveDuel, openRival, judgeSwing, judgeTake, makeSequence, styleOn, weekPitcherLines, ballTime, startGame, goTitle, today, playStreak, shareText, startCalib, applyScenario, makeScenario, ballPos, pitcherHand, PITCHES, TEAMS, teamById, batterColors, pitcherColors, weekStartOf, openOnboard, confirmOnboard, openRanking, saveTeamAndNick, RANKING_API, auth, loggedIn, openAccount, keepPending, seedTicket, prefetchSeed, SHOP_ITEMS, SHOP_SLOTS, wallet, setWallet, currentLook, openShop, coinNote, batterSpan, drawShareCard, backNumberBox, view, batterSkeleton, swingAim, batterReact, batterKeysNow: () => lastBatKeys, drawnFlight, pitcherSkeleton, pitcherHandAt, crowd, fieldPlay, fieldersAt, fieldersNow, FIELDERS, BASE1, BASE2, flightPos, flightDuration, project, startReplay, Sound, hrStreakBonus, hrStreakBefore, hitStreakBonus, hitStreakBefore, zoneOff, seamPoints, runnerAt, BASE3, batterPre, cameraFocus, runnerSkeleton, actorState, actorSkeleton, DEFENSE, groundPath, interceptGround, catchTime, sprintTime, boardView, board, runnerReach, scenarioRunners, scenarioRuns, walkoffTime, cam, CAM_HOME, chaseable, chaseEnd, battedSpin, cleanLook, scoreboardRect, boardMoment, pitcherCard, scoreboardCache, BOARD_HOLD, DUGOUT, SCENARIOS, useScenario, NEWS, news, newsUnread, openNews, menu, openMenu, menuButtonRect, aimPointer, aimCursor, AIM_RADIUS, AIM_BAT, aimAxes, aimBatPoints, aimTilt, aimHeight, gripSpot, aimGripFor, drawAimBat, weekBest, allTimeBest, resultTitleBox, canSkip, beatAt, scoreboardShows, ballInfo,
  update, render, swing, followBall, CHASE, teamBoard, rankList, titleList, myTitle, pickedTitle, shopList, countsOf, giftBox, giftList, tagText, myTag, tap: primaryAction,
  FACE_PX, facesNow, pitcherMood, drawBatterFigure, defenseColors, quality, missionCard, missionsOn, openMissions, mySide, openSidePick, sideBoard, SIDE_TEXT, paused: false };
