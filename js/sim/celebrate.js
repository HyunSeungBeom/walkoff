// 홈런 세리머니(2026-11-23 사용자 '상점 아이템 더 추가', 작업 글 walkoff-shop-1123.md). 세리머니를 입고 홈런을 치면 스윙을 마친 타자가 타석에서
// CELEBRATE_AT초부터 세리머니를 하고 베이스를 돈다. 판정·점수와 결과가 뜨는 때는 그대로이고, 그동안 카메라가 타석에 머물렀다가 공을 따라간다(main.js).
// 뼈대는 타자 뼈대 좌표(우타 기준. 좌타 거울·폰 이동은 그릴 때 batterPoint가 한다)이고, 키 자세는 수비 자세 모양(fpose: 몸 앞 -z, 왼쪽 +x)에
// 배트 방향과 보는 쪽을 더한 것이다. 배트는 손에 쥐었다가 놓는 때(release)부터 던진 대로 돌며 날아가 땅에 눕는다. 무작위 없이 시간으로만 정한다
import { DEG, lerp } from '../core/math.js';
import { bendJoint, smooth, unit3, V } from './geom.js';
import { fielderSkeleton, fpose, makeTrack } from './pose.js';

export const CELEBRATE_AT = 0.3;   // 맞은 뒤 세리머니를 시작하는 때(초): 스윙 마무리가 끝난 때
const AT = [-0.97, 0.3], FACE = 100;   // 친 타자 자리(타자 뼈대 좌표, 발 사이)와 세리머니 앞쪽(타자 좌표 각, 도. 마무리 자세의 가슴 쪽)
const BAT = 0.86, MID = 0.55, G = 9.8;   // 배트 길이(main.js BAT_LEN), 도는 가운데(손잡이에서 길이의 몫), 중력
const TO_1B = 213;   // 1루 쪽(첫 주루 길)을 보는 몸 방향(키 각). 세리머니 끝 자세라 뛰기 시작할 때 이어진다

// 키 각 phi(270이 앞)로 선 자세: 발은 좌우 0.15m, 손은 허벅지 옆
const dirOf = (phi) => [Math.cos(phi * DEG), Math.sin(phi * DEG)];
function stand(phi, o = {}) {
  const f = dirOf(phi), l = dirOf(phi + 90), at = (side, w, fw, y) => [l[0] * side * w + f[0] * fw, y, l[1] * side * w + f[1] * fw];
  return { pel: [0, 0.92, 0], hip: phi, sh: phi, lean: 0.02, lf: at(1, 0.15, 0, 0.03), rf: at(-1, 0.15, 0, 0.03), gl: at(1, 0.26, 0.04, 0.92), bh: at(-1, 0.26, 0.04, 0.92), look: [f[0], 0, f[1]], ...o };
}
// 스윙 마무리와 같은 자세(앞발을 내딛고 뒷발은 발끝, 두 손이 왼쪽 어깨 위에서 배트를 쥐고 배트는 왼쪽 뒤로 넘어간다). 처음 0.15초에 진짜 마무리 자세에서 섞는다
const FINISH = { pel: [0, 0.88, 0.02], hip: 270, sh: 265, lean: 0.03, lf: [0.13, 0.03, -0.42], rf: [-0.14, 0.12, 0.32], gl: [0.04, 1.52, -0.14], bh: [0.0, 1.55, -0.12], bat: [0.62, 0.6, 0.04], look: [0, 0.2, -1] };
const ARMS_UP = (w = 0.32, y = 2.05) => ({ gl: [w, y, -0.04], bh: [-w, y, -0.04] });

// 세리머니마다: len 길이(초, 그 뒤 뛴다), hold 카메라가 타석에 머무는 길이, keys [시각, 자세], bat 배트(release 놓는 때, v 던지는 빠르기(키 좌표 m/s),
// spin 도는 바퀴(1초에), axis 도는 축(키 좌표)), carry면 배트를 오른 어깨에 멘 채 돈다, flip이면 공중제비(몸을 돌리는 각·높이), pop 머리 위 그림(하트)
const RAW = {
  // 빠던: 왼손을 놓고 오른손으로 배트를 옆으로 휙 던진다. 배트는 한 바퀴 반 돌며 1루 쪽 타석 옆에 떨어지고, 타자는 가슴을 펴고 공을 본다
  batflip: { len: 1.25, keys: [
    [0, FINISH],
    [0.16, { ...FINISH, lean: -0.02, gl: [0.16, 1.22, -0.1], bh: [-0.08, 1.5, -0.2], bat: [0.35, 0.85, 0.4], look: [0, 0.3, -1] }],
    [0.3, { pel: [0, 0.9, 0.02], hip: 268, sh: 255, lean: -0.06, lf: [0.13, 0.03, -0.38], rf: [-0.14, 0.06, 0.26], gl: [0.26, 0.98, -0.02], bh: [-0.56, 1.42, -0.12], bat: [-0.55, 0.8, -0.25], look: [0.1, 0.4, -1] }],
    [0.6, { pel: [0, 0.92, 0.02], hip: 268, sh: 262, lean: -0.07, lf: [0.14, 0.03, -0.3], rf: [-0.14, 0.03, 0.18], gl: [0.36, 1.02, 0.02], bh: [-0.42, 1.1, 0.02], look: [0, 0.45, -1] }],
    [0.95, stand(262, { lean: -0.04, gl: [0.32, 0.95, 0.02], bh: [-0.34, 0.95, 0.02], look: [0, 0.4, -1] })],
    [1.25, stand(TO_1B)],
  ], bat: { release: 0.3, v: [-2.1, 2.4, 0.4], spin: 1.6, axis: [0, 0, 1] } },
  // 하늘 빠던: 배트를 하늘 높이 던진다(화면 위로 나갔다가 빙글빙글 돌며 떨어진다). 타자는 두 팔을 벌리고 공을 본다
  skyflip: { len: 1.85, hold: 1.8, keys: [
    [0, FINISH],
    [0.14, { ...FINISH, pel: [0, 0.82, 0.02], lean: 0.08, gl: [0.12, 1.05, -0.2], bh: [-0.1, 1.08, -0.22], bat: [-0.2, 0.9, -0.3] }],
    [0.28, { pel: [0, 0.95, 0.02], hip: 268, sh: 266, lean: -0.08, lf: [0.13, 0.05, -0.38], rf: [-0.14, 0.1, 0.26], gl: [0.2, 1.3, -0.1], bh: [-0.12, 2.12, -0.12], bat: [0.1, 0.98, 0.1], look: [0, 0.6, -1] }],
    [0.6, { pel: [0, 0.9, 0.02], hip: 268, sh: 268, lean: -0.1, lf: [0.15, 0.03, -0.3], rf: [-0.15, 0.03, 0.16], gl: [0.6, 1.25, 0.02], bh: [-0.6, 1.25, 0.02], look: [0, 0.45, -1] }],
    [1.35, { pel: [0, 0.91, 0.02], hip: 268, sh: 268, lean: -0.08, lf: [0.15, 0.03, -0.3], rf: [-0.15, 0.03, 0.16], gl: [0.58, 1.2, 0.04], bh: [-0.58, 1.2, 0.04], look: [0, 0.4, -1] }],
    [1.85, stand(TO_1B)],
  ], bat: { release: 0.28, v: [-0.5, 5.4, 0.45], spin: 3, axis: [0.3, 0.2, 1] } },
  // 배트 메고 걷기: 배트를 오른 어깨에 메고 천천히 돈다(베이스를 도는 내내 멘다)
  shoulder: { len: 0.85, carry: true, keys: [
    [0, FINISH],
    [0.28, { ...FINISH, pel: [0, 0.9, 0.02], gl: [0.16, 1.25, -0.12], bh: [-0.12, 1.78, -0.18], bat: [-0.1, 0.95, 0.3], look: [0, 0.2, -1] }],
    [0.55, { pel: [0, 0.92, 0.02], hip: 266, sh: 262, lean: -0.05, lf: [0.13, 0.03, -0.3], rf: [-0.14, 0.03, 0.15], gl: [0.27, 0.94, 0.02], bh: [-0.2, 1.42, -0.17], bat: [-0.18, 0.55, 0.82], look: [0, 0.25, -1] }],
    [0.85, stand(TO_1B, { lean: -0.05, bh: [-0.24, 1.44, 0.05], bat: [0.61, 0.55, 0.57] })],   // 뛸 때 멘 자세(carryBat)와 같은 자리
  ] },
  // 만세: 배트를 놓고 두 팔을 번쩍 두 번 든다
  banzai: { len: 1.25, keys: [
    [0, FINISH],
    [0.12, { ...FINISH, gl: [0.2, 1.35, -0.15], bh: [-0.2, 1.35, -0.15] }],
    [0.3, { pel: [0, 0.96, 0.02], hip: 270, sh: 270, lean: -0.1, lf: [0.15, 0.04, -0.25], rf: [-0.15, 0.04, 0.12], ...ARMS_UP(), look: [0, 0.4, -1] }],
    [0.48, { pel: [0, 0.88, 0.02], hip: 270, sh: 270, lean: -0.04, lf: [0.15, 0.03, -0.25], rf: [-0.15, 0.03, 0.12], ...ARMS_UP(0.38, 1.68), look: [0, 0.3, -1] }],
    [0.66, { pel: [0, 0.97, 0.02], hip: 270, sh: 270, lean: -0.1, lf: [0.15, 0.05, -0.25], rf: [-0.15, 0.05, 0.12], ...ARMS_UP(), look: [0, 0.4, -1] }],
    [0.95, stand(262, { gl: [0.3, 1.1, 0], bh: [-0.3, 1.1, 0], look: [0, 0.3, -1] })],
    [1.25, stand(TO_1B)],
  ], bat: { release: 0.1, v: [-0.6, 0.6, 0.5], spin: 0.7, axis: [0, 0, 1] } },
  // 예고 홈런: 배트를 쥔 오른팔을 쭉 뻗어 담장 쪽을 가리키고 왼손은 허리에. 그 뒤 배트를 툭 놓는다
  point: { len: 1.3, keys: [
    [0, FINISH],
    [0.2, { ...FINISH, gl: [0.18, 1.2, -0.08], bh: [-0.2, 1.62, -0.25], bat: [-0.2, 0.9, -0.3] }],
    [0.4, { pel: [0, 0.9, 0.02], hip: 266, sh: 252, lean: -0.04, lf: [0.13, 0.03, -0.36], rf: [-0.14, 0.05, 0.22], gl: [0.24, 1.0, 0.06], bh: [-0.36, 1.74, -0.42], bat: [-0.32, 0.55, -0.77], look: [-0.3, 0.5, -0.8] }],
    [0.85, { pel: [0, 0.9, 0.02], hip: 266, sh: 252, lean: -0.05, lf: [0.13, 0.03, -0.36], rf: [-0.14, 0.05, 0.22], gl: [0.24, 1.0, 0.06], bh: [-0.37, 1.76, -0.43], bat: [-0.32, 0.56, -0.77], look: [-0.3, 0.5, -0.8] }],
    [1.05, { pel: [0, 0.91, 0.02], hip: 266, sh: 260, lean: -0.03, lf: [0.14, 0.03, -0.3], rf: [-0.14, 0.03, 0.16], gl: [0.26, 0.96, 0.03], bh: [-0.32, 1.15, -0.2], look: [0, 0.3, -1] }],
    [1.3, stand(TO_1B)],
  ], bat: { release: 0.92, v: [-0.4, 0.8, -0.6], spin: 0.9, axis: [1, 0, 0.3] } },
  // 손 하트: 배트를 놓고 두 팔로 머리 위에 큰 하트를 만든다(머리 위로 분홍 하트가 떠오른다)
  heart: { len: 1.3, pop: [0.32, 1.25], keys: [
    [0, FINISH],
    [0.12, { ...FINISH, gl: [0.2, 1.4, -0.12], bh: [-0.2, 1.4, -0.12] }],
    [0.32, { pel: [0, 0.92, 0.02], hip: 270, sh: 270, lean: -0.03, tilt: 0.06, lf: [0.15, 0.03, -0.22], rf: [-0.15, 0.03, 0.1], gl: [0.02, 1.85, -0.03], bh: [-0.02, 1.85, -0.03], look: [0, 0.15, -1] }],
    [0.62, { pel: [0, 0.92, 0.02], hip: 270, sh: 270, lean: -0.03, tilt: -0.06, lf: [0.15, 0.03, -0.22], rf: [-0.15, 0.03, 0.1], gl: [0.02, 1.85, -0.03], bh: [-0.02, 1.85, -0.03], look: [0, 0.15, -1] }],
    [0.9, { pel: [0, 0.92, 0.02], hip: 270, sh: 270, lean: -0.03, tilt: 0.04, lf: [0.15, 0.03, -0.22], rf: [-0.15, 0.03, 0.1], gl: [0.02, 1.85, -0.03], bh: [-0.02, 1.85, -0.03], look: [0, 0.15, -1] }],
    [1.3, stand(TO_1B)],
  ], bat: { release: 0.08, v: [-0.6, 0.6, 0.5], spin: 0.7, axis: [0, 0, 1] } },
  // 꾸벅 인사: 배트를 놓고 1루 쪽 관중석을 보고 허리를 굽혀 꾸벅 인사한다(옆모습)
  bow: { len: 1.45, keys: [
    [0, FINISH],
    [0.3, stand(175, { look: [1, 0, 0] })],
    [0.62, stand(175, { pel: [0.1, 0.88, 0], lean: 1.2, gl: [-0.3, 0.72, -0.12], bh: [-0.3, 0.72, 0.12], look: [-1, -1.6, 0] })],
    [0.9, stand(175, { pel: [0.1, 0.88, 0], lean: 1.2, gl: [-0.3, 0.72, -0.12], bh: [-0.3, 0.72, 0.12], look: [-1, -1.6, 0] })],
    [1.15, stand(185, { look: [1, 0, 0] })],
    [1.45, stand(TO_1B)],
  ], bat: { release: 0.08, v: [-0.6, 0.6, 0.5], spin: 0.7, axis: [0, 0, 1] } },
  // 춤: 배트를 놓고 디스코(오른팔로 위를 찍었다 아래를 찍었다, 엉덩이를 흔들고) 두 번, 마지막에 두 팔을 들고 뛴다
  dance: { len: 1.6, keys: [
    [0, FINISH],
    [0.12, { ...FINISH, gl: [0.2, 1.3, -0.1], bh: [-0.2, 1.35, -0.1] }],
    ...[0.3, 0.75].flatMap((t) => [
      [t, { pel: [0.07, 0.84, 0.02], hip: 278, sh: 262, lean: 0.02, tilt: 0.14, lf: [0.24, 0.03, -0.05], rf: [-0.22, 0.03, 0.05], gl: [0.22, 1.0, 0.1], bh: [-0.5, 2.0, -0.12], look: [-0.4, 0.5, -1] }],
      [t + 0.22, { pel: [-0.07, 0.86, 0.02], hip: 262, sh: 280, lean: 0.05, tilt: -0.14, lf: [0.24, 0.03, -0.05], rf: [-0.22, 0.03, 0.05], gl: [0.22, 1.0, 0.1], bh: [0.3, 0.8, -0.28], look: [0.3, -0.2, -1] }],
    ]),
    [1.2, { pel: [0, 1.0, 0.02], hip: 270, sh: 270, lean: -0.08, lf: [0.16, 0.12, -0.05], rf: [-0.16, 0.12, 0.05], ...ARMS_UP(0.36, 2.02), look: [0, 0.4, -1] }],
    [1.6, stand(TO_1B)],
  ], bat: { release: 0.08, v: [-0.6, 0.6, 0.5], spin: 0.7, axis: [0, 0, 1] } },
  // 공중제비(비싼 것 하나 더, 왼쪽 칸 제안): 배트를 놓고 웅크렸다가 뒤로 한 바퀴 돌아 내려선 뒤 두 팔을 든다
  flip: { len: 1.6, flip: [0.42, 0.98, 0.6], keys: [
    [0, FINISH],
    [0.3, { pel: [0, 0.64, 0.04], hip: 270, sh: 270, lean: 0.35, lf: [0.15, 0.03, -0.1], rf: [-0.15, 0.03, 0.08], gl: [0.24, 0.72, 0.3], bh: [-0.24, 0.72, 0.3], look: [0, -0.2, -1] }],
    [0.44, { pel: [0, 0.96, 0], hip: 270, sh: 270, lean: -0.05, lf: [0.15, 0.1, 0.02], rf: [-0.15, 0.1, 0.04], ...ARMS_UP(0.26, 2.02), look: [0, 0.5, -1] }],
    [0.6, { pel: [0, 0.92, 0], hip: 270, sh: 270, lean: 0.55, lf: [0.13, 0.62, -0.38], rf: [-0.13, 0.62, -0.38], gl: [0.2, 0.9, -0.42], bh: [-0.2, 0.9, -0.42], look: [0, -0.3, -1] }],
    [0.84, { pel: [0, 0.92, 0], hip: 270, sh: 270, lean: 0.5, lf: [0.13, 0.55, -0.36], rf: [-0.13, 0.55, -0.36], gl: [0.2, 0.92, -0.4], bh: [-0.2, 0.92, -0.4], look: [0, -0.3, -1] }],
    [1.0, { pel: [0, 0.7, 0.05], hip: 270, sh: 270, lean: 0.3, lf: [0.16, 0.03, -0.1], rf: [-0.16, 0.03, 0.06], gl: [0.4, 1.2, -0.2], bh: [-0.4, 1.2, -0.2], look: [0, 0.1, -1] }],
    [1.25, { pel: [0, 0.95, 0.02], hip: 270, sh: 270, lean: -0.08, lf: [0.16, 0.03, -0.1], rf: [-0.16, 0.03, 0.06], ...ARMS_UP(), look: [0, 0.4, -1] }],
    [1.6, stand(TO_1B)],
  ], bat: { release: 0.08, v: [-0.6, 0.6, 0.5], spin: 0.7, axis: [0, 0, 1] } },
};

const vec = (o) => [...fpose(o), ...(o.bat ?? [0, 1, 0]), ...(o.look ?? [0, 0, -1])];
// 상점 물건 id → 세리머니. track(u)는 키 값, len·hold는 초
export const CELEBRATIONS = Object.fromEntries(Object.entries(RAW).map(([name, c]) => [`celebrate-${name}`, {
  ...c, name, hold: c.hold ?? c.len - 0.1, track: makeTrack(c.keys.map(([t, o]) => [t, vec(o)])),
}]));
export const celebrationOf = (id) => CELEBRATIONS[id] ?? null;

// 키 좌표(몸 앞 -z, 왼쪽 +x) → 타자 뼈대 좌표의 방향
const rho = FACE * DEG - 1.5 * Math.PI, RC = Math.cos(rho), RS = Math.sin(rho);
const toBatter = (q) => [q[0] * RC - q[2] * RS, q[1], q[0] * RS + q[2] * RC];
const turnAbout = (p, o, axis, a) => {   // 점 p를 o를 지나는 축(단위 벡터) 둘레로 a만큼(로드리게스)
  const d = V.sub(p, o), c = Math.cos(a), s = Math.sin(a), cr = [axis[1] * d[2] - axis[2] * d[1], axis[2] * d[0] - axis[0] * d[2], axis[0] * d[1] - axis[1] * d[0]];
  return V.add(o, V.add(V.add(V.mul(d, c), V.mul(cr, s)), V.mul(axis, V.dot(axis, d) * (1 - c))));
};

// 세리머니 u초의 타자 뼈대(타자 뼈대 좌표). 배트를 쥐고 있으면 hand·tip(오른손에서 배트 끝)과 grip 1(한 손)을 단다
export function celebrateSkeleton(c, u) {
  const v = c.track(u), k = fielderSkeleton(AT, FACE * DEG, v.slice(0, 19));
  delete k.plain; delete k.cap; delete k.bare; delete k.mitt; delete k.side; delete k.front;
  k.world = false;
  const l = k.left(k.shTurn), f = k.facing(k.shTurn);
  for (const [s, sd] of [['l', 1], ['r', -1]]) {   // 팔꿈치: 손이 어깨 아래면 아래·바깥으로, 위로 들수록 바깥·조금 뒤로 굽힌다
    const up = smooth((k.hands[s][1] - k.shoulders[s][1] + 0.05) / 0.45);
    k.elbows[s] = bendJoint(k.shoulders[s], k.hands[s], 0.3, 0.29, V.add(V.add(V.mul(l, sd * lerp(0.35, 1, up)), [0, lerp(-1, 0.2, up), 0]), V.mul(f, -0.25 * up)));
  }
  const look = unit3(toBatter(v.slice(22, 25)));
  k.head = V.add(k.head, V.mul(look, 0.03));
  k.brim = V.add(k.head, V.add([0, -0.03, 0], V.mul(look, 0.12)));
  const bat = c.bat, held = c.carry || (bat && u < bat.release);
  if (held) Object.assign(k, { noBat: false, grip: 1, hand: k.hands.r, tip: V.add(k.hands.r, V.mul(unit3(toBatter(v.slice(19, 22))), BAT)) });
  if (c.flip) {   // 공중제비: 골반 높이 축(몸 왼쪽 방향) 둘레로 뒤로 한 바퀴, 뛰어오른 높이만큼 올린다
    const [t0, t1, hi] = c.flip, w = smooth((u - t0) / (t1 - t0)), a = 2 * Math.PI * w, lift = u > t0 && u < t1 ? 4 * hi * w * (1 - w) : 0;
    if (a) {
      const o = V.add(k.pelvis, [0, 0.1, 0]), move = (p) => V.add(turnAbout(p, o, l, a), [0, lift, 0]), LR = (q) => ({ l: move(q.l), r: move(q.r) });
      Object.assign(k, { pelvis: move(k.pelvis), chest: move(k.chest), head: move(k.head), brim: move(k.brim), hips: LR(k.hips), shoulders: LR(k.shoulders), knees: LR(k.knees), feet: LR(k.feet), elbows: LR(k.elbows), hands: LR(k.hands) });
      if (held) Object.assign(k, { hand: move(k.hand), tip: move(k.tip) });
      const spin = (q) => turnAbout(q, [0, 0, 0], l, a);
      k.axes = { lc: l, fc: spin(f), lp: l, fp: spin(k.facing(k.hipTurn)) };
    }
  }
  return k;
}

// 세리머니 u초에 손을 떠난 배트(타자 뼈대 좌표의 손잡이 a·끝 b). 아직 쥐고 있거나 배트 없는 세리머니(멘 채 돈다)면 null.
// 놓을 때 손·배트 방향에서 출발해, 도는 가운데(MID)는 포물선으로 날고 배트는 축 둘레로 돈다. 가운데가 땅에 닿으면 그 방향 그대로 눕는다
export function celebrateBat(c, u) {
  const bat = c.bat;
  if (!bat || c.carry || u < bat.release) return null;
  const k = celebrateSkeleton(c, bat.release - 1e-4), d0 = unit3(V.sub(k.tip, k.hand)), c0 = V.add(k.hand, V.mul(d0, BAT * MID));
  const vel = toBatter(bat.v), axis = unit3(toBatter(bat.axis)), w = 2 * Math.PI * bat.spin;
  const land = (vel[1] + Math.sqrt(vel[1] * vel[1] + 2 * G * Math.max(0, c0[1] - 0.05))) / G, tt = Math.min(u - bat.release, land);
  const at = [c0[0] + vel[0] * tt, Math.max(0.05, c0[1] + vel[1] * tt - 0.5 * G * tt * tt), c0[2] + vel[2] * tt];
  let d = turnAbout(d0, [0, 0, 0], axis, w * tt);
  const after = u - bat.release - land;
  if (after > 0) {   // 땅에 닿은 뒤 0.12초에 눕는다(살짝 튀었다 가라앉는다)
    const flat = unit3([d[0], 0, d[2]]), k2 = smooth(after / 0.12);
    d = unit3(V.add(V.mul(d, 1 - k2), V.mul(V.len([d[0], 0, d[2]]) > 0.05 ? flat : [1, 0, 0], k2)));
    at[1] = 0.05 + 0.06 * Math.sin(Math.PI * Math.min(1, after / 0.18)) * (1 - k2 * 0.5);
  }
  const a = V.sub(at, V.mul(d, BAT * MID)), b = V.add(at, V.mul(d, BAT * (1 - MID)));
  a[1] = Math.max(0.035, a[1]); b[1] = Math.max(0.035, b[1]);
  return { a, b };
}

// 배트를 멘 채 뛰는 주자(배트 메고 걷기): 뛰는 뼈대의 오른팔을 오른 어깨 앞에 붙이고, 배트는 어깨에 걸쳐 뒤 위로 눕힌다(세계 좌표)
export function carryBat(k) {
  const l = k.axes?.lc ?? k.left(k.shTurn), f = k.axes?.fc ?? k.facing(k.shTurn), up = unit3(V.sub(k.chest, k.pelvis));
  const sh = k.shoulders.r, hand = V.add(sh, V.add(V.add(V.mul(f, 0.17), V.mul(up, 0.02)), V.mul(l, 0.03)));
  const elbow = bendJoint(sh, hand, 0.3, 0.29, V.add(V.mul(l, -0.6), [0, -1, 0]));
  const tip = V.add(hand, V.mul(unit3(V.add(V.add(V.mul(f, -0.82), V.mul(up, 0.55)), V.mul(l, -0.15))), BAT));
  return { ...k, noBat: false, grip: 1, hand, tip, elbows: { ...k.elbows, r: elbow }, hands: { ...k.hands, r: hand } };
}
