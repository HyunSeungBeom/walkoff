// 화면 글: 판정 결과 이름('좌중간 2루타')과 이유 문장, 존 밖 문구, 조사, 구종 이름·색, 타이밍 습관, 끝내기 상황 글.
// 판정 규칙(core)은 결과 코드만 돌려주고 글은 여기서 붙인다. 문구를 바꿔도 서버와 같이 쓰는 규칙 파일은 그대로다(2026-11-03 코드 나누기 2단계)
import { REACH_M, zoneMiss, zoneOff } from '../core/pitches.js';
import { AIM, PERFECT_MS } from '../core/judge.js';
import { hrExtra } from '../core/flight.js';
import { LONG_HR_M } from '../core/missions.js';
import { SIDE_MIN } from '../core/sides.js';

export const PITCH_NAMES = { fastball: '직구', slider: '슬라이더', curve: '커브', change: '체인지업', fork: '포크' };
export const PITCH_COLORS = { fastball: '#ffffff', slider: '#7fd1ff', curve: '#c49bff', change: '#8ef0a8', fork: '#ffb86b' };
// 이번 주 투수 유형(core PITCHER_STYLES)의 이름과 시작 화면의 짧은 말. 말은 그 유형의 숫자에 맞춘다(강속구형 직구 50%·151~158km, 기교파 빠지는 공 45%, 포크볼러 포크 45%)
export const STYLE_NAMES = { classic: '정통파', power: '강속구형', finesse: '기교파', forkball: '포크볼러' };
export const STYLE_TIPS = {
  classic: '직구와 변화구를 고루 던져요',
  power: '150km 넘는 직구가 절반, 체인지업이 함정이에요',
  finesse: '느린 변화구에 빠지는 공도 많아요. 잘 골라내세요',
  forkball: '뚝 떨어지는 포크가 많아요. 낮은 볼은 참으세요',
};

export function hasBatchim(word) {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  return c >= 0 && c <= 11171 && c % 28 !== 0;
}
export const eun = (word) => word + (hasBatchim(word) ? '은' : '는');

// 존에서 빠진 쪽(core zoneOff의 side)과 거리를 글로. '존 아래로 8cm'
const OFF_TEXT = { low: '아래', high: '위', in: '몸쪽', out: '바깥쪽' };
export const zoneOffText = (p, bats) => { const o = zoneOff(p, bats); return { dir: OFF_TEXT[o.side], cm: o.cm }; };
export const offText = (p, bats) => { const o = zoneOffText(p, bats); return `존 ${o.dir}${/[래위]$/.test(o.dir) ? '로' : '으로'} ${o.cm}cm`; };
// 조준 타격(실험): 커서가 공에서 벗어난 쪽과 거리. aim.dx·dy는 m(오른쪽·위가 +, main.js aimFrom). '공 아래 4cm'
const aimSide = (a) => (Math.abs(a.dy) >= Math.abs(a.dx) ? (a.dy > 0 ? '위' : '아래') : a.dx > 0 ? '오른쪽' : '왼쪽');
export const aimText = (a) => `공 ${aimSide(a)} ${Math.round(Math.hypot(a.dx, a.dy) * 100)}cm`;

export function fieldArea(spray) {
  if (spray < -20) return '좌';
  if (spray < -8) return '좌중';
  if (spray <= 8) return '중';
  if (spray <= 20) return '우중';
  return '우';
}

// 결과 이름. 안타·홈런은 방향(spray)으로, 아웃은 잡은 수비수와 타구 종류로, 내야 안타는 공을 잡은 수비수로
const alongName = (s, what) => (s < -35 ? `좌익선상 ${what}` : s < -8 ? `좌중간 ${what}` : s <= 8 ? `중월 ${what}` : s <= 35 ? `우중간 ${what}` : `우익선상 ${what}`);
const OUT_NAME = { ground: '땅볼', line: '직선타', fly: '뜬공', pop: '뜬공' };
export function resultName(r) {
  const area = fieldArea(r.spray);
  if (r.kind === 'whiff') return '헛스윙';
  if (r.kind === 'foul') return '파울';
  if (r.kind === 'out') return `${r.fielder.pos} ${OUT_NAME[r.type]}`;
  if (r.kind === 'hr') return `${area}월 홈런`;
  if (r.kind === 'triple') return alongName(r.spray, '3루타');
  if (r.kind === 'double') return alongName(r.spray, '2루타');
  if (r.infield) return `${r.fielder.pos} 내야 안타`;
  return area.startsWith('좌') ? '좌전 안타' : area.startsWith('우') ? '우전 안타' : '중전 안타';
}

// 앞으로 간 타구의 이유 한 줄. 여러 까닭 가운데 먼저 맞는 것 하나를 보여 준다
export function reasonFor(r, p, miss) {
  if (r.kind === 'hr') return r.perfect ? '완벽한 타이밍이에요' : `${Math.round(r.dist + hrExtra(r.ev))}m 날아갔어요`;
  if (r.split) return '정타라 수비 사이로 빠졌어요';
  if (r.aim && r.aimZone === 'edge') {   // 조준 타격: 과녁 가장자리
    if (r.aim.y > AIM.sweet && r.type === 'ground') return '공 위를 쳐 땅볼이 됐어요';
    if (r.aim.y < -AIM.sweet && (r.type === 'fly' || r.type === 'pop')) return '공 아래를 쳐 떴어요';
    return `${aimText(r.aim)} 가장자리에 맞아 약했어요`;
  }
  if (miss > 0) return `${offText(p, r.bats)} 빠진 공이라 힘이 덜 실렸어요`;
  if (p.type === 'fork' && r.type === 'ground') return '포크는 끝에서 떨어져서 공 윗부분을 치기 쉬워요';
  if (r.kind === 'triple') return '담장을 맞고 외야수 사이로 빠졌어요';
  if (r.wall) return '조금만 더 갔으면 홈런이었어요';
  if (p.ty > 1.0 && (r.type === 'fly' || r.type === 'pop')) return '높은 공은 뜨기 쉬워요';
  if (p.ty < 0.65 && r.type === 'ground') return '낮은 공은 땅볼이 되기 쉬워요';
  if (r.gap) return `${r.gap}을 빠져나갔어요`;
  if (Math.abs(r.dt) <= PERFECT_MS) return '타이밍은 완벽했어요';
  // 공 자리대로 친 안타(2026-11-11 패들렛 의견 '팔을 쭉 빼서 치는 모션, 몸쪽 스윙', 그림은 main.js swingAim). 바깥쪽·몸쪽은 존 가운데에서 7cm 넘게,
  // 민 쪽·당긴 쪽은 가운데 ±8도 밖(fieldArea의 중). 우타는 바깥쪽이 +x이고 1루 쪽(+)으로 밀어 친다
  const lx = (r.bats === 'L' ? -1 : 1) * p.tx, pull = (r.bats === 'L' ? 1 : -1) * r.spray;
  if (r.hit && lx > 0.07 && pull < -8) return '바깥쪽 공을 팔을 뻗어 밀어 쳤어요';
  if (r.hit && lx < -0.07 && pull > 8) return '몸쪽 공을 몸을 열어 돌려 쳤어요';
  return r.dt > 0 ? '늦어서 밀어친 타구예요' : '빨라서 당겨친 타구예요';
}

// 스윙 결과의 이유. 헛스윙·파울은 공과 타이밍으로, 1루 경주로 정해진 땅볼은 1루에 닿은 차이로, 나머지는 reasonFor
export function swingReason(r, p) {
  const miss = zoneMiss(p), slow = p.type === 'curve' || p.type === 'change', name = PITCH_NAMES[p.type];
  if (r.kind === 'whiff') {
    if (r.aimMiss && r.aim) return `${aimText(r.aim)}로 헛스윙`;   // 조준 타격: 타이밍은 맞았는데 과녁 밖
    if (miss > REACH_M) return `${offText(p, r.bats)} 빠진 공이었어요`;
    return r.dt < 0 ? (slow ? `${eun(name)} 느려요. 더 기다렸다 치세요` : '너무 빨리 휘둘렀어요') : '너무 늦게 휘둘렀어요';
  }
  if (r.kind === 'foul') return r.dt < 0 ? (slow ? `${eun(name)} 느려요. 조금 더 기다리세요` : '빨라서 당겨친 파울') : '늦어서 밀린 파울';
  const race = r.race;
  if (r.infield) return !race.arrive ? '느린 타구라 던질 틈이 없었어요' : `${race.how === 'dive' ? '몸을 날려 잡았지만 ' : ''}1루에 ${(-race.margin).toFixed(2)}초 먼저 닿았어요`;
  if (race && race.margin < 0.15) return `간발의 차로 아웃 · ${race.margin.toFixed(2)}초`;
  return reasonFor(r, p, miss);
}

// 판정 결과에 이름(name)과 이유(reason)를 붙인다. 게임은 판정 바로 뒤에 부른다
export function labelSwing(r, p) {
  r.name = resultName(r);
  r.reason = swingReason(r, p);
  return r;
}
export function labelTake(r, p, bats) {
  r.name = r.kind === 'strike' ? '루킹 스트라이크' : '볼';
  r.reason = r.kind === 'strike' ? '존에 들어온 공이었어요' : `${offText(p, bats)} 빠졌어요 · 선구안 보너스`;
  return r;
}

// ===== 타이밍 습관(2026-11-12 사용자 승인, 10구 끝 화면) =====
// 휘두른 공의 빠름·늦음(r.dt, ms, 보정을 뺀 값, +가 늦음)의 가운데값을 한 줄로 알려 준다. 300ms 넘게 벗어난 헛스윙은 공을 잘못 본 것이라 빼고,
// 남은 스윙이 3번 아래면 내지 않는다(null). 판마다 그 값을 최근 5판까지 남겨(main이 walkoff.timingLog에) 최근 3판이 모두 같은 쪽으로 40ms를 넘으면
// 타이밍 보정을 권한다. 기기마다 화면·터치가 늦는 정도가 달라서 보정 화면이 있는데, 언제 해야 하는지 알려 주지 않았다
export const TIMING = { wild: 300, min: 3, keep: 5, streak: 3, off: 40 };
export function timingOf(results) {
  const dts = results.filter((r) => r && !r.took && Number.isFinite(r.dt) && !(r.kind === 'whiff' && Math.abs(r.dt) > TIMING.wild)).map((r) => r.dt).sort((a, b) => a - b);
  if (dts.length < TIMING.min) return null;
  const mid = dts.length / 2;
  return Math.round(dts.length % 2 ? dts[Math.floor(mid)] : (dts[mid - 1] + dts[mid]) / 2);
}
export const timingText = (ms) => (Math.abs(ms) <= PERFECT_MS ? '타이밍 잘 맞았어요' : `보통 ${Math.abs(ms)}ms ${ms > 0 ? '늦게' : '빠르게'} 쳤어요`);
// 지난 기록(저장소에서 읽은 그대로라 망가졌을 수 있다)에 이번 판을 더해 최근 TIMING.keep판만
export const addTiming = (log, ms) => [...(Array.isArray(log) ? log.filter(Number.isFinite) : []), ms].slice(-TIMING.keep);
export function suggestCalib(log) {
  const last = log.slice(-TIMING.streak);
  return last.length === TIMING.streak && (last.every((v) => v > TIMING.off) || last.every((v) => v < -TIMING.off));
}

// ===== 끝내기 상황 =====
export function basesLabel(bases) {
  const on = [1, 2, 3].filter((n) => bases[n - 1]);
  return on.length === 3 ? '만루' : on.length ? `${on.join('·')}루` : '주자 없음';
}
export const scenarioLabel = (s) => `9회말 ${s.outs ? `${s.outs}아웃` : '무사'} ${basesLabel(s.bases)} · ${s.away - s.home}점 차`;

// 공 하나를 반영한 결과(core/scenario.js의 applyScenario)를 화면에 띄울 한 줄로. 볼·스트라이크만 늘면 빈 줄이다
const PLAY_TEXT = { 'k-looking': '루킹 삼진', 'k-swinging': '헛스윙 삼진', 'sac-fly': '희생플라이', 'tag-up': '태그업 진루', 'hold': '3루에서 멈춤' };
const OUT_PLAY = { dp: '병살', fc: '야수 선택', 'out-home': '홈에서 아웃' };   // 아웃이 나는 주루 플레이(2026-11-04)
export function scenarioMessage(s, { runs, pa, play }) {
  const msg = play === 'walk' ? (runs ? '밀어내기 볼넷' : '볼넷') : play === 'out' ? `${s.outs}아웃` : OUT_PLAY[play] ? `${OUT_PLAY[play]} · ${s.outs}아웃` : PLAY_TEXT[play] ?? '';
  if (s.home > s.away) return `끝내기! ${s.home}-${s.away} 승리`;
  if (s.outs >= 3) return `${OUT_PLAY[play] ? `${OUT_PLAY[play]} · ` : ''}${s.home === s.away ? '3아웃 · 동점으로 끝' : '3아웃 · 경기 끝'}`;
  if (runs) return `${msg ? `${msg} · ` : ''}${runs}점! ${s.home === s.away ? '동점' : `${s.away - s.home}점 차`}`;
  if (play === 'fc') return `${msg} · ${basesLabel(s.bases)}`;
  if (OUT_PLAY[play]) return msg;
  if (pa === 'G') return `${play === 'hold' ? '3루에서 멈춤' : '출루'} · ${basesLabel(s.bases)}`;
  return msg;
}

// ===== 오늘의 미션(2026-11-23 사용자 '오늘의 미션', 규칙은 core/missions.js) =====
// 미션 이름. 카드에는 목표까지 쓴 이름('홈런 3개'), 끝 화면 진행에는 목표를 뺀 이름('홈런' → '홈런 2/3')을 쓴다. 한 판 미션(목표 1)은 진행 없이 이름만
const ro = (word) => word + (hasBatchim(word) && (word.charCodeAt(word.length - 1) - 0xac00) % 28 !== 8 ? '으로' : '로');
const MISSION_TEXT = {
  play2: (m) => ['10구 끝까지 치기', `10구 ${m.need}판 끝까지 치기`],
  hit10: (m) => ['안타', `안타 ${m.need}개`],
  perfect3: (m) => ['정타', `정타 ${m.need}개`],
  run3: () => [null, '한 판에 3연속 안타'],
  clutch: () => [null, '끝내기 찬스에서 안타'],
  ball4: (m) => ['볼 골라내기', `볼 ${m.need}개 골라내기`],
  oppo2: (m) => ['밀어 친 안타', `밀어 친 안타 ${m.need}개`],
  hr3: (m) => ['홈런', `홈런 ${m.need}개`],
  main: (m) => [`${ro(PITCH_NAMES[m.pitch])} 안타`, `${ro(PITCH_NAMES[m.pitch])} 안타 ${m.need}개`],
  score6k: () => [null, '한 판에 6,000점 이상'],
  perfect5: (m) => ['정타', `정타 ${m.need}개`],
  longHr2: (m) => [`비거리 ${LONG_HR_M}m 홈런`, `비거리 ${LONG_HR_M}m 이상 홈런 ${m.need}개`],
  breakHr: () => [null, '변화구로 홈런'],
  score8k: () => [null, '한 판에 8,000점 이상'],
  run5: () => [null, '한 판에 5연속 안타'],
};
export const missionName = (m) => MISSION_TEXT[m.id](m)[1];
export const missionShort = (m) => MISSION_TEXT[m.id](m)[0] ?? missionName(m);
// 끝 화면 미션 줄. note는 이 판의 미션 { list: 그날 미션, state: 그날 진행, gain: 이 판으로 오른 수, done: 이 판으로 채운 미션 차례, earned: 받은(로그인 안 했으면
// 받을 수 있던) 코인, bonus: 셋 다 채운 보너스 }(main.js startMissions·settleMissions). 이 판으로 채운 미션이 있으면 그것과 코인, 없으면 이 판으로 오른 진행
// 두 개까지, 그것도 없으면 그날 몇 개 했는지. win은 채운 미션이 있는지(끝 화면이 금색으로 쓰고 좁으면 '한 판 더' 줄보다 남긴다)
export function missionLine(note, loggedIn) {
  if (!note) return null;
  const { list, state, gain = [], done = [], earned = 0, bonus = 0 } = note;
  const coins = earned > 0 ? (loggedIn ? ` +${earned.toLocaleString()}코인` : ` · 로그인하면 +${earned.toLocaleString()}코인`) : '';
  if (bonus > 0) return { text: `오늘의 미션 셋 다 완료!${coins}`, win: true };
  if (done.length) return { text: `${done.length > 1 ? `미션 ${done.length}개 완료!` : `미션 완료! ${missionName(list[done[0]])}`}${coins}`, win: true };
  const up = list.map((m, i) => ({ m, n: state.n[i], g: gain[i] ?? 0 })).filter(({ m, n, g }) => g > 0 && m.need > 1 && n < m.need);
  if (up.length) return { text: `미션 · ${up.slice(0, 2).map(({ m, n }) => `${missionShort(m)} ${n}/${m.need}`).join(' · ')}`, win: false };
  return { text: `오늘의 미션 ${state.n.filter((n, i) => n >= list[i].need).length}/${list.length} 완료`, win: false };
}

// 이번 주 편 가르기(core/sides.js SIDE_TOPICS, 2026-11-30 사용자가 시안에서 그대로 고름): 주마다 묻는 말(q, sub는 그 아래 한 줄)과 편 a·b의 이름·색.
// 색은 편 배지와 유니폼 상의 색(토스판은 KBO 팀 대신 내 편 색을 입는다). 이름은 랭킹 편 창 네모 배지(폰 44px)에 들어가게 1~3자
export const SIDE_TEXT = {
  bungeoppang: { q: '붕어빵 속은?', a: { name: '팥붕', color: '#7a2e2e' }, b: { name: '슈붕', color: '#e9c46a' } },
  cake: { q: '크리스마스 케이크는?', a: { name: '생크림', color: '#f3ede4' }, b: { name: '초코', color: '#5b3a29' } },
  sunrise: { q: '새해 첫 아침은?', a: { name: '해돋이', color: '#f2862e' }, b: { name: '이불', color: '#5b6fd6' } },
  jjajang: { q: '중국집에서 하나만', a: { name: '짜장', color: '#3b2a20' }, b: { name: '짬뽕', color: '#d6392b' } },
  tangsuyuk: { q: '탕수육 소스는?', a: { name: '부먹', color: '#e0782a' }, b: { name: '찍먹', color: '#9c6b30' } },
  pet: { q: '같이 살고 싶은 쪽은?', a: { name: '강아지', color: '#c8894b' }, b: { name: '고양이', color: '#5e6673' } },
  snack: { q: '겨울 간식은?', a: { name: '고구마', color: '#8e3a5f' }, b: { name: '감자', color: '#d8b36a' } },
  seollal: { q: '설날 아침상은?', a: { name: '떡국', color: '#ece6da' }, b: { name: '만둣국', color: '#b98f5a' } },
  fruit: { q: '겨울 과일은?', a: { name: '귤', color: '#f39c22' }, b: { name: '딸기', color: '#e0384f' } },
  travel: { q: '여행 갈 때 나는?', a: { name: '계획파', color: '#2f5aa8' }, b: { name: '즉흥파', color: '#ee5d5d' } },
  mintchoco: { q: '민트초코는?', a: { name: '민초', color: '#6fcfb4' }, b: { name: '반민초', color: '#4a3426' } },
  chronotype: { q: '나는?', a: { name: '아침형', color: '#f5c443' }, b: { name: '저녁형', color: '#2c3170' } },
  egg: { q: '계란프라이는?', a: { name: '반숙', color: '#f6b021' }, b: { name: '완숙', color: '#f4efe2' } },
  vacation: { q: '휴가는?', a: { name: '산', color: '#3e7c3a' }, b: { name: '바다', color: '#2a6faf' } },
  batter: { q: '타자라면?', sub: '홈런 한 방 vs 안타 다섯 개', a: { name: '한방', color: '#e04b3c' }, b: { name: '꾸준', color: '#3a8fd8' } },
  watch: { q: '야구는 어디서?', a: { name: '직관', color: '#1f8a4c' }, b: { name: '집관', color: '#8a4fb0' } },
};
// 편 색 위에 쓰는 글자 색: 밝은 색(슈붕·생크림·떡국·완숙 등)에는 짙은 글자, 나머지는 흰 글자(시안과 같은 밝기 기준)
export function sideInk(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) > 150 ? '#1d2330' : '#ffffff';
}
// 끝 화면 편 줄(편을 고른 뒤, 내 편 배지 뒤에 이어 쓴다). s는 서버 답의 편 점수({ a, b: { avg, players }, lead, mine }, core sideSummary).
// 두 편 모두 SIDE_MIN명 이상이면 평균 차이(평균이 같으면 사람 수), 아니면 모으는 중인 편
export function sideLine(s) {
  const mine = s[s.mine], other = s[s.mine === 'a' ? 'b' : 'a'];
  if (mine.players < SIDE_MIN && other.players < SIDE_MIN) return '두 편 모두 사람 모으는 중이에요';
  if (mine.players < SIDE_MIN) return `우리 편 사람 모으는 중 · ${mine.players}명`;
  if (other.players < SIDE_MIN) return `상대 편 사람 모으는 중 · ${other.players}명`;
  if (!s.lead) return '두 편 평균과 사람 수가 같아요';
  if (mine.avg === other.avg) return s.lead === s.mine ? '평균은 같고 우리 편 사람이 더 많아요' : '평균은 같고 상대 편 사람이 더 많아요';
  const gap = Math.abs(mine.avg - other.avg).toLocaleString();
  return s.lead === s.mine ? `우리 편이 평균 ${gap}점 앞서요` : `평균 ${gap}점만 따라잡으면 돼요`;
}
