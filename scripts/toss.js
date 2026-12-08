// @ts-check
// 토스 미니앱 빌드(2026-12-01, 작업 글 ~/.claude/plans/walkoff-toss-build.md): 웹 게임(index.html·js/)을 esbuild로 묶어 toss/dist/에 둔다. 그다음 toss/에서 ait build가 올릴 .ait를 만든다.
// 웹판과 다른 점: 모듈을 파일 몇 개로 묶고(토스 웹뷰가 모듈마다 따로 받지 않게), js/infra/toss.js(웹판 빈 다리)를 toss/adapter.js(토스 SDK)로 바꿔 끼우며,
// 옛 주소 옮기기 스크립트·modulepreload·js-<sha7> 폴더·keep-prev는 쓰지 않는다. 오른쪽 아래 판 번호는 toss-<sha7>이라 통계의 게임 버전으로 토스 판을 가른다(처리방침에 새 줄이 필요 없음).
// 이용 통계(stats.js)는 웹판처럼 게임보다 먼저 따로 돌고, 같이 쓰는 모듈은 나눈 조각(chunk)에 한 번만 든다.
// 사용: node scripts/toss.js [--fake] [--out <폴더>]   --fake는 SDK 대신 시험용 다리(toss/fake.js)를 묶어 SDK 설치 없이 시험이 돈다(기본 폴더 toss/dist-fake)
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { build } = require('esbuild');
const { OPTIONS } = require('./minify.js');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2), fake = args.includes('--fake'), at = args.indexOf('--out');
const OUT = path.resolve(at >= 0 ? args[at + 1] : path.join(ROOT, 'toss', fake ? 'dist-fake' : 'dist'));
const BRIDGE = path.join(ROOT, 'js', 'infra', 'toss.js'), ADAPTER = path.join(ROOT, 'toss', fake ? 'fake.js' : 'adapter.js');
const COPY = ['privacy.html', 'crowd.mp3'];   // 웹판 ci.yml cp 가운데 토스 앱 안에서 쓰는 것(og.png는 링크 미리보기용이라 뺌)

const sha = () => { try { return execSync('git rev-parse --short=7 HEAD', { cwd: ROOT }).toString().trim(); } catch { return 'local'; } };
// js/infra/toss.js를 가져오는 import만 다리 판으로 바꾼다
const swap = { name: 'toss-bridge', setup(b) {
  b.onResolve({ filter: /(^|\/)toss\.js$/ }, (a) => (path.resolve(a.resolveDir, a.path) === BRIDGE ? { path: ADAPTER } : undefined));
} };

// index.html: 옛 주소 옮기기와 modulepreload 줄을 빼고, 통계·게임 스크립트를 묶은 파일로, 판 번호를 toss-<sha7>로
function page(version) {
  const lines = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').split('\n')
    .filter((l) => !l.includes('src="js/infra/move.js"') && !l.includes('rel="modulepreload"'))
    .map((l) => l.replace('src="js/infra/stats.js"', 'src="js/stats.js"').replace('<div id="build">local</div>', `<div id="build">${version}</div>`));
  const html = lines.join('\n');
  for (const must of ['src="js/stats.js"', 'src="js/main.js"', `<div id="build">${version}</div>`]) if (!html.includes(must)) throw new Error(`index.html에 ${must}가 없다`);
  return html;
}

async function main() {
  const version = `toss-${sha()}`;
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'js'), { recursive: true });
  const { format, target, minify, legalComments, charset } = OPTIONS;
  const r = await build({ absWorkingDir: ROOT, entryPoints: { stats: 'js/infra/stats.js', main: 'js/main.js' }, outdir: path.join(OUT, 'js'),
    bundle: true, splitting: true, format, target, minify, legalComments, charset, plugins: [swap], metafile: true, logLevel: 'warning' });
  const inputs = Object.keys(r.metafile.inputs);
  if (!inputs.some((f) => path.resolve(ROOT, f) === ADAPTER) || inputs.some((f) => path.resolve(ROOT, f) === BRIDGE)) throw new Error('토스 다리가 바뀌어 끼워지지 않았다');
  fs.writeFileSync(path.join(OUT, 'index.html'), page(version));
  for (const f of COPY) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  // 처리방침의 '돌아가기'(href="./")는 폴더 주소라 올린 곳이 index.html을 주는지에 기대므로, 토스판은 index.html을 바로 가리킨다
  const privacy = fs.readFileSync(path.join(OUT, 'privacy.html'), 'utf8');
  if (!privacy.includes('href="./"')) throw new Error('privacy.html에 돌아가기 링크(href="./")가 없다');
  fs.writeFileSync(path.join(OUT, 'privacy.html'), privacy.replaceAll('href="./"', 'href="index.html"'));
  const files = fs.readdirSync(OUT, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(OUT, f)).isFile());
  const kib = Math.round(files.reduce((s, f) => s + fs.statSync(path.join(OUT, f)).size, 0) / 1024);
  console.log(`${path.relative(ROOT, OUT)}: ${version}${fake ? ' (시험 다리)' : ''}, 파일 ${files.length}개 ${kib} KiB`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
