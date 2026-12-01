-- 이번 주 편 가르기(2026-11-30, src/sides.js, 2026-12-14부터 받는다): 주마다 그 주 고른 편을 한 줄(JSON)에 모아 두는 표를 더한다.
-- 새로 만드는 DB는 schema.sql에 이 표가 들어 있다. 서버를 배포하기 전에 먼저 실행한다(배포한 서버는 기록 지우기(DELETE /me)마다 이 표를 고쳐서,
-- 표가 없으면 12-14 전이라도 기록 지우기가 실패한다). 두 번 실행해도 바뀌는 것이 없다(IF NOT EXISTS)
-- 실행: worker 폴더에서 npx wrangler d1 execute walkoff --remote --command="$(grep -v '^--' migrations/0017_sides.sql)"
CREATE TABLE IF NOT EXISTS side_picks (
  week TEXT PRIMARY KEY,
  picks TEXT NOT NULL
);
