// walkoff 랭킹 서버(Cloudflare Workers + D1). 10구 도전 점수를 받아 이번 주(한국 시간 월~일) 최고 기록으로 개인·팀 순위를 돌려준다.
// 점수는 카카오로 로그인한 사람만 낼 수 있고(2026-10-28 사용자 결정), 서버가 판마다 내준 시드로 친 판만 받는다(2026-10-30, seeds.js).
// 로그인 표는 쿠키가 아니라 Authorization 머리글로 받는다(게임과 서버 주소가 달라서 쿠키는 브라우저가 막는다).
// 끝내기 상황은 랭킹 없이 코인만 준다(2026-11-04, scenario.js: 서버가 같은 시드로 판을 다시 돌려 확인한다)
import { kstDay, weekStart, addDays, validateSubmission, validateProfile, rankSummary, styleAt } from './rules.js';
import { allowedReturn, authorizeUrl, kakaoUserId, accountKey, tossAccountKey, newSession, newState, verify, sessionPlayer, SITES } from './auth.js';
import { exchangeTossCode } from './toss.js';
import { itemById, coinsFor, COIN_GAP_MS, ownedOf, lookOf, saleOn } from './shop.js';
import { validateEvent, recordEvent } from './stats.js';
import { issueSeed, findSeed, useSeed, dropOldSeeds } from './seeds.js';
import { checkScenario } from './scenario.js';
import { readBoard, saveDaily, updateBoard, renameInBoards, removeFromBoards } from './board.js';
import { grantTitles, titlesIn, countsIn, gameCounts, titleOf, pickedTitle, shownTitle, withTitle } from './titles.js';
import { TITLE_IDS } from '../../js/core/titles.js';
import { CHAMP_FROM } from '../../js/core/catalog.js';
import { giveTag, parseFind, findPlayers, sendGift, giftsLeft, inboxOf, markSeen } from './gifts.js';
import { missionsIn, grantMissions } from './missions.js';
import { RIVAL_FROM, parseRivalQuery, findRival } from './rival.js';
import { SIDES_FROM, sideSummary } from '../../js/core/sides.js';
import { sidesOpen, readPicks, checkPick, savePick, removeFromPicks } from './sides.js';

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
  // 브라우저가 로그인한 요청 전에 미리 묻는 요청(OPTIONS)의 답을 2시간 들고 있게 한다(크롬 상한). 없으면 5초라 로그인한 요청마다
  // OPTIONS가 하나 더 와서 하루 요청 한도를 두 배로 썼다(2026-11-18 홍보 전 서버 지키기)
  'access-control-max-age': '7200',
  'cache-control': 'no-store',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: HEADERS });

// 로그인 없이 받는 경로의 횟수 제한(wrangler.toml [[ratelimits]], 무료). IP마다 센다. 바인딩이 없으면(서버 테스트) 세지 않는다(wrangler dev는 흉내 내서 센다).
// 넘으면 429: 게임은 통계를 sendBeacon으로 보내 답을 안 보고, 랭킹 화면은 '잠시 뒤 다시'를 띄운다.
// 선물 받는 사람 찾기(/players, 2026-11-10)와 시드 표(/seeds, 2026-11-18 서명한 표)는 로그인한 사람만 쓰고 계정마다 센다(key).
// Cloudflare 위치마다 따로 세서, 무료 플랜에서 한국 요청이 미국 두 곳(LAX·SJC)으로 나뉘면 실제로는 정한 수의 두 배쯤에서 걸린다(2026-11-18 실서버 129번 중 127번째부터 429).
// 대결 상대 고르기(/rival, 2026-11-23)는 로그인 없이 받아 IP마다 센다
// 토스 로그인(/auth/toss, 2026-12-01)은 부를 때마다 토스 서버에 묻고 토스가 앱마다 1분 3,000번까지 받아서, 아무 코드나 마구 보내 그 한도를 써 버리는 장난을 IP마다 막는다
const LIMITERS = { '/events': 'EVENTS_LIMIT', '/rankings': 'RANKINGS_LIMIT', '/players': 'PLAYERS_LIMIT', '/seeds': 'SEEDS_LIMIT', '/rival': 'RIVAL_LIMIT', '/auth/toss': 'TOSS_AUTH_LIMIT' };
async function limited(request, env, path, key = request.headers.get('cf-connecting-ip') ?? 'unknown') {
  const limiter = env[LIMITERS[path]];
  if (!limiter) return false;
  const { success } = await limiter.limit({ key });
  return !success;
}
const tooMany = () => new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), { status: 429, headers: { ...HEADERS, 'retry-after': '60' } });
const SITE = SITES[1];   // 로그인 시간이 지났을 때 '게임으로 돌아가기': 새 주소 walkoff.kr(auth.js SITES는 옛·새 순서, 2026-11-20 옛 주소 넘기기를 켬)

// 합계 방식이던 예전 게임(fa4649a까지)은 사람 점수를 total로 읽는다. 열어 둔 탭까지 다 바뀔 때까지 같은 값을 total로도 보낸다
const withTotal = (p) => (p ? { ...p, total: p.best } : null);

// 목록의 사람마다 입은 물건(2026-11-02 유저 피드백 '다른 사람이 무엇을 입었는지 보고 싶다')과 대표 칭호(2026-11-05, 받은 칭호 가운데 가장 높은 것.
// 2026-11-10부터는 고른 칭호가 있으면 그것, shownTitle).
// 산 물건만 입은 것으로 본다(lookOf). 계정이 없는 예전 기록은 없어서 게임이 기본 모습·칭호 없음으로 그린다. player_id는 UNIQUE라 목록 수(최대 50)만큼만 읽는다.
// 2026-11-10부터 #번호(tag)도 붙인다(입은 모습 창에 보이고 거기서 선물을 보낸다. 랭킹 줄에는 안 보인다)
async function looksOf(db, ids) {
  if (!ids.length) return new Map();
  const { results } = await db.prepare(`SELECT player_id, owned, equipped, titles, tag FROM accounts WHERE player_id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all();
  return new Map(results.map((a) => [a.player_id, { look: lookOf(a.equipped, ownedOf(a.owned)), title: shownTitle(a.equipped, titlesIn(a.titles)), tag: a.tag ?? null }]));
}

// 이번 주 순위와 지난주 1등(사람, 팀). 주마다 모아 둔 요약(board.js)으로 매긴다.
// looks면 이번 주 목록에 입은 물건(look)을 붙이고(/rankings만), lastWeek가 아니면 지난주는 읽지 않는다(/scores는 내 순위만 쓴다)
// 그 사람의 역대 최고(지난주·한 달 전 포함, 계정으로 친 10구 점수 전체). 기본 키(player_id, day)로 그 사람 줄만 읽는다.
// 메뉴 '역대'를 기기마다가 아니라 계정 기록으로 보이게(2026-11-05 사용자 '역대는 계정으로 친 점수 중 역대급으로 잘 친 기록이어야 한다'). 숨긴 판은 빼고 본다
async function allTimeBest(db, playerId) {
  const row = await db.prepare('SELECT MAX(score) AS best FROM daily_scores WHERE player_id = ? AND hidden = 0').bind(playerId).first();
  return row?.best ?? null;
}

// 지난주 1등 팀(점수·인원이 같으면 여럿, champs)에서 친 사람이 이번 주에도 그 팀으로 쳤으면 목록의 그 줄에 champ(이름 옆 1등 팀 표시, 2026-11-23 팀 대항전).
// 이미 읽은 지난주 요약으로 정해서 더 읽는 줄도, 따로 남기는 값도 없다. 처리방침에 적은 날 + 7일인 CHAMP_FROM(한국 날짜)부터, 그날이 든 주부터의 목록에 준다
// (12-01 화요일부터 11-30 주 목록에 11-23 주 1등 팀 표시. 그 앞 주는 나중에 물어도 없다)
// 편 가르기(2026-11-30, sides.js)가 열린 주(SIDES_FROM부터)는 그 주 고른 편(한 줄)을 더 읽어 sides(편마다 평균·사람 수, 앞선 편, 내 편)를 주고, 목록 줄마다
// 고른 편(side, /rankings만), 지난주에도 열렸으면 lastWeek.sides(편마다 평균·사람 수와 이긴 편 winner, 없으면 null)를 준다
async function rankings(db, week, playerId, now, { looks = false, lastWeek = true } = {}) {
  const prev = addDays(week, -7), sidesOn = sidesOpen(week, now), lastSidesOn = lastWeek && sidesOpen(prev, now);
  const [list, lastList, allTime, picks, lastPicks] = await Promise.all([readBoard(db, week, now), lastWeek ? readBoard(db, prev, now) : null, playerId ? allTimeBest(db, playerId) : null,
    sidesOn ? readPicks(db, week) : null, lastSidesOn ? readPicks(db, prev) : null]);
  const { ids, ...cur } = rankSummary(list, playerId, { withIds: looks });   // ids는 응답에 넣지 않는다
  const lookById = looks ? await looksOf(db, ids) : null, last = lastList && rankSummary(lastList, null);
  const champs = last && kstDay(now) >= CHAMP_FROM && week >= weekStart(CHAMP_FROM) ? last.teams.filter((t) => t.rank === 1).map((t) => t.team) : null;
  const champOf = champs?.length ? new Map(lastList.filter((p) => champs.includes(p.team)).map((p) => [p.id, p.team])) : null;
  const sideOf = (i) => (picks ? { side: picks.get(ids[i]) ?? null } : {});
  const lastSides = lastPicks ? (({ lead, mine, ...rest }) => ({ ...rest, winner: lead }))(sideSummary(lastList, lastPicks)) : null;
  return {
    week, nextWeek: addDays(week, 7), ...cur, ...(playerId ? { allTime } : {}),   // allTime: 그 사람이 이번 주에 친 판이 없어도(me가 null) 준다
    players: cur.players.map((p, i) => (lookById ? { ...withTotal(p), look: lookById.get(ids[i])?.look ?? null, title: lookById.get(ids[i])?.title ?? null, tag: lookById.get(ids[i])?.tag ?? null, champ: champOf?.get(ids[i]) === p.team, ...sideOf(i) } : withTotal(p))), me: withTotal(cur.me),
    ...(picks ? { sides: sideSummary(list, picks, playerId) } : {}),
    ...(last ? { lastWeek: { player: withTotal(last.players[0]), team: last.teams[0] ?? null, ...(champs ? { champs } : {}), ...(lastSides ? { sides: lastSides } : {}) } } : {}),
  };
}

// ===== 카카오 로그인 =====
// 게임 → /auth/kakao/start → 카카오 로그인 → /auth/kakao/callback → 게임 주소#login=표&n=확인값.
// 확인값(n)은 게임이 만들어 이 브라우저에 적어 두고, 돌아왔을 때 같은지 본다(남이 만든 로그인 주소를 막는다)
const callbackUrl = (url) => `${url.origin}/auth/kakao/callback`;
const backTo = (url, params) => Response.redirect(`${url}#${new URLSearchParams(params)}`, 302);

async function loginStart(url, env, now) {
  const n = url.searchParams.get('n') ?? '', pid = url.searchParams.get('pid') ?? '';
  const back = allowedReturn(url.searchParams.get('return') ?? '');
  if (!back || !/^[A-Za-z0-9_-]{8,64}$/.test(n)) return json({ ok: false, error: 'bad_login_request' }, 400);
  if (!env.KAKAO_REST_KEY || !env.SESSION_SECRET || !env.ID_SALT) return backTo(back, { login_error: 'not_ready', n });
  const state = await newState(env, { n, r: back, pid: /^[a-z0-9-]{8,40}$/.test(pid) ? pid : '' }, now);
  return Response.redirect(authorizeUrl(env, callbackUrl(url), state), 302);
}

// 돌아갈 주소를 모를 때(오래 머물렀거나 주소가 망가짐) 보여 주는 안내
function expiredPage() {
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>walkoff</title>
<body style="margin:0;padding:48px 24px;font:16px/1.6 system-ui,sans-serif;text-align:center;background:#0b1424;color:#fff">
<p>로그인 시간이 지났어요.<br>게임으로 돌아가서 다시 눌러 주세요.</p><p><a style="color:#f2c94c" href="${SITE}">게임으로 돌아가기</a></p>`;
  return new Response(html, { status: 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

// 처음 로그인하면 계정을 만든다. 이 브라우저가 쓰던 ID가 다른 계정에 묶여 있지 않으면 그대로 이어 써서
// 로그인 전 기록이 이어진다. 다른 기기에서 로그인하면 이미 있는 계정의 ID를 돌려준다
async function findOrCreateAccount(db, key, pid) {
  const find = () => db.prepare('SELECT player_id FROM accounts WHERE kakao_key = ?').bind(key).first();
  const found = await find();
  if (found) return found.player_id;
  const taken = !pid || await db.prepare('SELECT 1 AS x FROM accounts WHERE player_id = ?').bind(pid).first();
  await db.prepare('INSERT OR IGNORE INTO accounts (kakao_key, player_id) VALUES (?, ?)').bind(key, taken ? crypto.randomUUID() : pid).run();
  const playerId = (await find()).player_id;   // 두 번 눌러 동시에 들어와도 계정은 하나
  await giveTag(db, playerId);   // #번호(gifts.js)
  return playerId;
}

async function loginCallback(url, env, now) {
  const st = await verify(env.SESSION_SECRET, url.searchParams.get('state') ?? '', 'st', now);
  if (!st) return expiredPage();
  const code = url.searchParams.get('code');
  if (!code) return backTo(st.r, { login_error: url.searchParams.get('error') === 'access_denied' ? 'canceled' : 'kakao', n: st.n });
  let kakaoId;
  try { kakaoId = await kakaoUserId(env, callbackUrl(url), code); } catch (e) {
    console.error(e);
    return backTo(st.r, { login_error: 'kakao', n: st.n });
  }
  // DB가 막힌 날(무료 한도)에도 카카오 동의를 마친 사람이 날 JSON 페이지에 남지 않고 게임으로 돌아가 '로그인하지 못했어요'를 보게 한다(2026-11-18)
  let playerId;
  try { playerId = await findOrCreateAccount(env.DB, await accountKey(env.ID_SALT, kakaoId), st.pid); } catch (e) {
    console.error(e);
    return backTo(st.r, { login_error: 'server', n: st.n });
  }
  return backTo(st.r, { login: await newSession(env, playerId, now), n: st.n });
}

// 토스 미니앱 로그인(2026-12-01, toss.js): 일회용 코드를 익명 식별값으로 바꿔 계정을 찾거나 만들고 카카오와 같은 로그인 표를 준다.
// 돌아갈 주소 없이 JSON으로 답한다(토스판은 토스 밖 화면으로 나가지 않는다). pid는 이 기기가 쓰던 ID로, 카카오처럼 로그인 전 기록을 잇는다
async function tossLogin(request, env, now) {
  const body = await request.json().catch(() => null);
  const code = typeof body?.code === 'string' && body.code.length <= 512 ? body.code : '';
  const pid = typeof body?.pid === 'string' && /^[a-z0-9-]{8,40}$/.test(body.pid) ? body.pid : '';
  if (!code) return json({ ok: false, error: 'bad_request' }, 400);
  let anonKey;
  try { anonKey = await exchangeTossCode(env, code); } catch (e) {
    console.error(e);
    return json({ ok: false, error: 'toss' }, 502);
  }
  if (!anonKey) return json({ ok: false, error: 'toss_code' }, 401);
  const playerId = await findOrCreateAccount(env.DB, await tossAccountKey(env.ID_SALT, anonKey), pid);
  return json({ ok: true, login: await newSession(env, playerId, now), playerId });
}

// 로그인 표의 계정. 기록을 지운 계정의 표는 받지 않는다. 번호가 없으면(마이그레이션 0010 뒤 옛 서버가 만든 계정) 이때 준다.
// hidden_at은 랭킹에서 숨긴 계정(2026-11-19 공개 화면 지키기, scripts/mod.mjs)이다. 점수와 선물을 받지 않는다
const ACCOUNT_COLS = 'player_id, nick, team, coins, owned, equipped, titles, counts, tag, games, hidden_at, missions';
const accountById = (db, pid) => db.prepare(`SELECT ${ACCOUNT_COLS} FROM accounts WHERE player_id = ?`).bind(pid).first();
async function account(request, env, now) {
  const pid = await sessionPlayer(env, request, now);
  const a = pid ? await accountById(env.DB, pid) : null;
  if (a && a.tag == null) a.tag = await giveTag(env.DB, a.player_id);
  return a;
}
// 게임에 돌려주는 지갑: 코인, 산 물건, 착용(look)
const wallet = (a) => { const owned = ownedOf(a.owned); return { coins: a.coins, owned, look: lookOf(a.equipped, owned) }; };

// 판마다 코인을 준다(10구 도전은 점수의 1/100, 끝내기 상황은 scenario.js). 20초 안에 또 오면 주지 않는다(두 모드를 같이 센다).
// 조건을 UPDATE 안에 넣어서 같은 판을 두 번 보내도(네트워크 오류 뒤 다시 보내기 등) 한 번만 준다
async function giveCoins(db, playerId, earned, now) {
  if (earned <= 0) return 0;
  const r = await db.prepare('UPDATE accounts SET coins = coins + ?, coin_at = ? WHERE player_id = ? AND coin_at <= ?').bind(earned, now, playerId, now - COIN_GAP_MS).run();
  return r.meta.changes > 0 ? earned : 0;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: HEADERS });
    const url = new URL(request.url), now = Date.now(), method = request.method;
    try {
      if (url.pathname === '/rankings' && method === 'GET') {
        if (await limited(request, env, '/rankings')) return tooMany();
        const asked = url.searchParams.get('week') ?? '';
        const week = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? weekStart(asked) : weekStart(kstDay(now));
        return json(await rankings(env.DB, week, url.searchParams.get('player'), now, { looks: true }));
      }
      // 모르는 사람과 대결(rival.js): 다른 사람의 최근 하루 최고 판 하나(타이밍 없이). 처리방침에 알린 날 + 7일(RIVAL_FROM) 전에는 내주지 않는다
      if (url.pathname === '/rival' && method === 'GET') {
        if (await limited(request, env, '/rival')) return tooMany();
        if (kstDay(now) < RIVAL_FROM) return json({ ok: false, error: 'not_yet', from: RIVAL_FROM }, 403);
        const q = parseRivalQuery(url.searchParams);
        if (!q.ok) return json({ ok: false, error: q.error }, 400);
        return json({ ok: true, rival: await findRival(env.DB, q.value, now) });
      }
      if (url.pathname === '/auth/kakao/start' && method === 'GET') return await loginStart(url, env, now);
      if (url.pathname === '/auth/kakao/callback' && method === 'GET') return await loginCallback(url, env, now);
      if (url.pathname === '/auth/toss' && method === 'POST') return (await limited(request, env, '/auth/toss')) ? tooMany() : await tossLogin(request, env, now);
      // 이용 통계(stats.js). 게임은 sendBeacon으로 보내서 본문이 text/plain으로 온다. 로그인은 보지 않는다
      if (url.pathname === '/events' && method === 'POST') {
        if (await limited(request, env, '/events')) return tooMany();
        const checked = validateEvent(await request.text().then((t) => JSON.parse(t)).catch(() => null), kstDay(now));
        if (!checked.ok) return json({ ok: false, error: checked.error }, 400);
        await recordEvent(env.DB, checked.value);
        return new Response(null, { status: 204, headers: HEADERS });
      }

      const acct = ['/seeds', '/scores', '/sides', '/scenario', '/me', '/shop/buy', '/shop/equip', '/title', '/players', '/shop/gift', '/gifts/seen'].includes(url.pathname) ? await account(request, env, now) : null;
      // 10구 도전 한 판의 시드와 일회용 표(seeds.js), 그 표로 상대할 이번 주 투수 유형(style). 게임은 기다리지 않고 시작하려고 다음 판 표를 미리 받아 둔다
      if (url.pathname === '/seeds' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        if (await limited(request, env, '/seeds', acct.player_id)) return json({ ok: false, error: 'too_many_seeds' }, 429);
        return json({ ...(await issueSeed(env.SESSION_SECRET, acct.player_id, now)), style: styleAt(now) });
      }
      if (url.pathname === '/scores' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        if (acct.hidden_at != null) return json({ ok: false, error: 'hidden' }, 400);   // 숨긴 계정(게임은 끝 화면에 '랭킹에서 숨긴 계정이라 안 올라가요'를 띄운다)
        const body = await request.json().catch(() => null);
        const ticket = body?.mode === 'challenge' ? await findSeed(env.DB, env.SESSION_SECRET, body.token) : null;
        const checked = validateSubmission(body, now, acct.player_id, ticket);
        if (!checked.ok) return json({ ok: false, error: checked.error }, 400);
        const s = checked.value;
        // 게임이 보낸 점수·전광판이 서버가 다시 돌린 판과 다르면 서버 값으로 올리고 로그(npx wrangler tail)에만 남긴다(rules.js validateSubmission)
        if (s.mismatch) console.log(JSON.stringify({ event: 'score_mismatch', player: s.playerId, day: s.day, sent: s.mismatch, server: { score: s.score, lights: s.lights } }));
        // 같은 사람·같은 날은 그날 가장 높은 판만 남기고(saveDaily), 그 주 요약의 내 몫을 다시 계산한다(updateBoard). accepted는 그날 기록이 새로 생기거나 올랐다는 뜻.
        // 계정에는 마지막으로 쓴 닉네임·팀과 랭킹 판 수(선물 조건, gifts.js)를 적어 둔다. 10구 도전의 표는 같은 묶음에서 쓴 것으로 적는다(점수가 못 들어가면 표도 남는다).
        // 같은 표로 동시에 두 번 보내면 둘 다 들어갈 수 있지만, 같은 공 순서라 그날 가장 높은 점수 하나만 남고 코인은 20초 간격으로 한 번이다
        const [res, , , used] = await env.DB.batch([
          saveDaily(env.DB, s),
          updateBoard(env.DB, s.week, s.playerId),
          env.DB.prepare('UPDATE accounts SET nick = ?, team = ?, games = games + 1 WHERE player_id = ?').bind(s.nick, s.team, s.playerId),
          ...(ticket ? [useSeed(env.DB, ticket, now)] : []),
          ...(ticket?.signed ? [dropOldSeeds(env.DB, now)] : []),
        ]);
        const earned = await giveCoins(env.DB, s.playerId, coinsFor(s.score), now);
        // 오늘의 미션(2026-11-23, missions.js): 이 요청이 표를 처음 쓴 판만 센다(같은 표로 동시에 두 번 와도 한 번). 다시 돌린 판(results)이 없는 옛 길은 세지 않는다
        const mission = used?.meta.changes > 0 && s.results ? await grantMissions(env.DB, s.playerId, acct.missions, kstDay(now), s) : null;
        // 칭호 수는 그날 최고 기록이 아닌 판도 쌓는다(그 판에서 해낸 일이라서). newTitles는 이 판으로 처음 받은 것, titles는 받은 칭호 모두, counts는 쌓은 수
        const got = await grantTitles(env.DB, s.playerId, gameCounts(s));
        const [r, after] = await Promise.all([rankings(env.DB, s.week, s.playerId, now, { lastWeek: false }), accountById(env.DB, s.playerId)]);
        // missions: 그날 진행(day·n·paid)과 이 판으로 채운 미션 차례(done)·받은 미션 코인(earned, 셋 다 채운 보너스 bonus 포함). 세지 않은 판은 그날 진행만
        const missions = mission ? { ...mission.state, done: mission.done, earned: mission.coins, bonus: mission.bonus } : { ...missionsIn(after.missions, kstDay(now)), done: [], earned: 0, bonus: 0 };
        // sides: 편 가르기가 열린 주면 그 주 편 점수와 내 편(mine이 null이면 게임이 끝 화면에서 고르게 한다, 2026-11-30)
        return json({ ok: true, accepted: res.meta.changes > 0, week: s.week, me: r.me, myTeam: r.myTeam, near: r.near, count: r.count, allTime: r.allTime, coins: after.coins, earned, newTitles: got.added, titles: got.titles, counts: got.counts, missions,
          ...(r.sides ? { sides: r.sides } : {}) });
      }
      // 이번 주 편 가르기 고르기(sides.js): { week, side }. 한 주에 한 번만 고르고 바꿀 수 없다. 처리방침에 알린 날 + 7일(SIDES_FROM) 전에는 받지 않는다.
      // 답은 고른 편과 그 주 편 점수(sides). 이미 골랐으면 400 already_picked와 그때 고른 편(다른 기기에서 고른 것을 게임이 맞춘다)
      if (url.pathname === '/sides' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        if (!sidesOpen(weekStart(kstDay(now)), now)) return json({ ok: false, error: 'not_yet', from: SIDES_FROM }, 403);
        if (acct.hidden_at != null) return json({ ok: false, error: 'hidden' }, 400);   // 숨긴 계정은 점수처럼 편도 받지 않는다(어차피 편 점수에서 빠진다)
        const checked = checkPick(await request.json().catch(() => null), now);
        if (!checked.ok) return json({ ok: false, error: checked.error }, 400);
        const { week, side } = checked.value, saved = await savePick(env.DB, week, acct.player_id, side, now);
        const [list, picks] = await Promise.all([readBoard(env.DB, week, now), readPicks(env.DB, week)]);
        const sides = sideSummary(list, picks, acct.player_id);
        return saved ? json({ ok: true, week, side, sides }) : json({ ok: false, error: 'already_picked', week, side: sides.mine, sides }, 400);
      }
      // 끝내기 상황 한 판의 코인(scenario.js). 표는 10구 도전과 같은 /seeds 표이고, 서버가 그 시드로 판을 다시 돌려 끝·점수를 낸다.
      // 표를 먼저 쓴 것으로 적고 적은 요청만 코인을 준다(같은 표로 동시에 와도 한 번). 랭킹에는 올리지 않는다
      if (url.pathname === '/scenario' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        const body = await request.json().catch(() => null), ticket = await findSeed(env.DB, env.SESSION_SECRET, body?.token);
        const checked = checkScenario(body, now, acct.player_id, ticket);
        if (!checked.ok) return json({ ok: false, error: checked.error }, 400);
        const { end, points, bonus, coins } = checked.value;
        const [used] = await env.DB.batch([useSeed(env.DB, ticket, now), ...(ticket.signed ? [dropOldSeeds(env.DB, now)] : [])]);
        if (!used.meta.changes) return json({ ok: false, error: 'seed_used' }, 400);
        const earned = await giveCoins(env.DB, acct.player_id, coins, now);
        const after = await accountById(env.DB, acct.player_id);
        return json({ ok: true, end, points, earned, bonus: earned ? bonus : 0, coins: after.coins });
      }
      if (url.pathname === '/me') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        if (method === 'GET') {   // tag·games·giftsLeft·gifts는 선물하기(2026-11-10): 내 번호, 랭킹 판 수, 오늘 더 보낼 수 있는 수, 안 본 받은 선물. missions는 오늘(한국 시간) 미션 진행
          // side: 편 가르기가 열린 주면 이번 주에 고른 편(안 골랐으면 null. 다른 기기에서 고른 편을 맞추고 토스판 유니폼 색에 쓴다, 2026-11-30)
          const week = weekStart(kstDay(now));
          const [left, gifts, picks] = await Promise.all([giftsLeft(env.DB, acct.player_id, now), inboxOf(env.DB, acct.player_id), sidesOpen(week, now) ? readPicks(env.DB, week) : null]);
          return json({ ok: true, playerId: acct.player_id, nick: acct.nick, team: acct.team, ...wallet(acct), titles: titlesIn(acct.titles), counts: countsIn(acct.counts), title: pickedTitle(acct.equipped, titlesIn(acct.titles)),
            tag: acct.tag, games: acct.games, giftsLeft: left, gifts, missions: missionsIn(acct.missions, kstDay(now)), ...(picks ? { side: { week, side: picks.get(acct.player_id) ?? null } } : {}) });
        }
        if (method === 'PUT') {   // 팀·닉네임 바꾸기. 닉네임은 랭킹에 바로 보이게 지난 기록에도 고쳐 쓴다(팀은 그날 팀 그대로)
          const checked = validateProfile(await request.json().catch(() => null));
          if (!checked.ok) return json({ ok: false, error: checked.error }, 400);
          const { nick, team } = checked.value;
          await env.DB.batch([
            env.DB.prepare('UPDATE accounts SET nick = ?, team = ? WHERE player_id = ?').bind(nick, team, acct.player_id),
            env.DB.prepare('UPDATE daily_scores SET nick = ? WHERE player_id = ?').bind(nick, acct.player_id),
            renameInBoards(env.DB, acct.player_id, nick),
          ]);
          return json({ ok: true });
        }
        if (method === 'DELETE') {   // 기록 지우기: 점수와 계정을 모두 지운다(주고받은 선물 기록과 고른 편도. 받은 사람이 가진 물건은 그대로)
          await env.DB.batch([
            env.DB.prepare('DELETE FROM daily_scores WHERE player_id = ?').bind(acct.player_id),
            env.DB.prepare('DELETE FROM gifts WHERE sender = ? OR receiver = ?').bind(acct.player_id, acct.player_id),
            removeFromBoards(env.DB, acct.player_id),
            removeFromPicks(env.DB, acct.player_id),
            env.DB.prepare('DELETE FROM seed_tokens WHERE player_id = ?').bind(acct.player_id),
            env.DB.prepare('DELETE FROM accounts WHERE player_id = ?').bind(acct.player_id),
          ]);
          return json({ ok: true });
        }
      }
      // ===== 상점 =====
      if (url.pathname === '/shop/buy' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        const it = itemById((await request.json().catch(() => null))?.item);
        if (!it) return json({ ok: false, error: 'unknown_item' }, 400);
        if (it.price === 0) return json({ ok: false, error: 'free_item' }, 400);
        if (saleOn(it, kstDay(now)) !== 'on') return json({ ok: false, error: 'not_on_sale', ...wallet(acct) }, 400);   // 기간 한정 물건은 그 기간(한국 시간)에만 산다
        // 코인이 넉넉하고 아직 안 가진 물건일 때만 한 문장으로 코인을 빼고 물건을 넣는다(두 번 눌러도 한 번만 산다)
        const r = await env.DB.prepare(`UPDATE accounts SET coins = coins - ?, owned = json_insert(owned, '$[#]', ?)
          WHERE player_id = ? AND coins >= ? AND NOT EXISTS (SELECT 1 FROM json_each(accounts.owned) WHERE json_each.value = ?)`)
          .bind(it.price, it.id, acct.player_id, it.price, it.id).run();
        const after = await accountById(env.DB, acct.player_id);
        if (r.meta.changes === 0) return json({ ok: false, error: ownedOf(after.owned).includes(it.id) ? 'already_owned' : 'not_enough_coins', ...wallet(after) }, 400);
        return json({ ok: true, ...wallet(after) });
      }
      if (url.pathname === '/shop/equip' && method === 'POST') {   // 기본 물건이나 산 물건만 입는다. 등번호는 0~99
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        const b = await request.json().catch(() => null), it = itemById(b?.item), owned = ownedOf(acct.owned);
        if (!it) return json({ ok: false, error: 'unknown_item' }, 400);
        if (it.price > 0 && !owned.includes(it.id)) return json({ ok: false, error: 'not_owned' }, 400);
        const look = lookOf(acct.equipped, owned);
        look[it.slot] = it.id;
        if (it.id === 'number-on') {
          if (!Number.isInteger(b.number) || b.number < 0 || b.number > 99) return json({ ok: false, error: 'bad_number' }, 400);
          look.no = b.number;
        } else if (it.slot === 'number') delete look.no;
        await env.DB.prepare('UPDATE accounts SET equipped = ? WHERE player_id = ?').bind(JSON.stringify(withTitle(look, titleOf(acct.equipped))), acct.player_id).run();   // 고른 칭호는 그대로 둔다
        return json({ ok: true, ...wallet({ ...acct, equipped: JSON.stringify(look) }) });
      }
      if (url.pathname === '/title' && method === 'POST') {   // 대표 칭호 고르기(2026-11-10): 받은 칭호만 달고, null이면 자동(받은 칭호 가운데 가장 높은 것)으로 돌린다
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        const id = (await request.json().catch(() => null))?.title ?? null, have = titlesIn(acct.titles);
        if (id !== null && !TITLE_IDS.includes(id)) return json({ ok: false, error: 'unknown_title' }, 400);
        if (id !== null && !have.includes(id)) return json({ ok: false, error: 'not_earned' }, 400);
        const equipped = JSON.stringify(withTitle(lookOf(acct.equipped, ownedOf(acct.owned)), id));
        await env.DB.prepare('UPDATE accounts SET equipped = ? WHERE player_id = ?').bind(equipped, acct.player_id).run();
        return json({ ok: true, title: id, shown: shownTitle(equipped, have) });
      }
      // ===== 선물하기(gifts.js) =====
      // 받는 사람 찾기: ?nick=골든(그 닉네임 모두) 또는 ?nick=골든%234821(그 한 명). 로그인한 사람만, 계정마다 횟수를 센다
      if (url.pathname === '/players' && method === 'GET') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        if (await limited(request, env, '/players', acct.player_id)) return tooMany();
        const q = parseFind(url.searchParams.get('nick'));
        if (!q) return json({ ok: false, error: 'bad_nick' }, 400);
        return json({ ok: true, players: await findPlayers(env.DB, q, acct.player_id) });
      }
      // 선물 보내기: { to: 받는 사람 번호, item: 물건 id }. 답은 보낸 사람 지갑과 오늘 남은 수
      if (url.pathname === '/shop/gift' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        if (acct.hidden_at != null) return json({ ok: false, error: 'hidden', ...wallet(acct) }, 400);
        const b = await request.json().catch(() => null), it = itemById(b?.item);
        if (!it) return json({ ok: false, error: 'unknown_item' }, 400);
        if (it.price === 0) return json({ ok: false, error: 'free_item' }, 400);
        if (saleOn(it, kstDay(now)) !== 'on') return json({ ok: false, error: 'not_on_sale', ...wallet(acct) }, 400);   // 기간 한정 물건은 그 기간에만 보낸다
        const sent = await sendGift(env.DB, acct, b.to, it, now);
        const after = await accountById(env.DB, acct.player_id);
        if (sent.error) return json({ ok: false, error: sent.error, games: sent.games, ...wallet(after) }, sent.error === 'no_player' ? 404 : 400);
        return json({ ok: true, to: sent.to, giftsLeft: sent.left, ...wallet(after) });
      }
      // 받은 선물을 본 것으로(메뉴 띠를 눌렀을 때): { ids: [선물 id] }
      if (url.pathname === '/gifts/seen' && method === 'POST') {
        if (!acct) return json({ ok: false, error: 'login_required' }, 401);
        return json({ ok: true, seen: await markSeen(env.DB, acct.player_id, (await request.json().catch(() => null))?.ids) });
      }
      return json({ ok: false, error: 'not_found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: 'server_error' }, 500);
    }
  },
};
