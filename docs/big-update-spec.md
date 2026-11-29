# 대폭 업데이트 구현 지시서 (2026-11-29)

정할 것·근거는 `docs/big-update-plan.md`. 이 문서는 구현자가 그대로 따르는 스펙이다. 가지 `feat/big-update`. **커밋·푸시·배포 금지**(사용자 승인 뒤 주 세션이 한다).
디자인 정본 = `docs/design/draft-A/`(시안 A 「불씨」: index.html + s1~s5.png). 화면은 이 그림과 같은 색·글꼴·모양·배치로 만든다.
사용자 지정 디자인 스킬: `/home/iron/.claude/skills/ui-ux-pro-max/SKILL.md`(+ references/pro-rules.md), `/home/iron/.claude/plugins/cache/taste-skill/taste-skill/1.0.0/skills/taste-skill/SKILL.md`(제품 화면에 맞는 규칙만). 저장소 규칙 = CLAUDE.md「디자인 규칙」(시험이 막음), 저장소 스킬 `.claude/skills/healthapp-feature/SKILL.md`, 완료 점검 `.claude/QA_CHECKLIST.md`.

## 공통 규칙 (모든 단계)
- 시험: `node --test $(ls tests/*.test.mjs)` 전부 통과가 완료 조건. 전역 함수를 더하거나 지우면 `node scripts/update-golden-symbols.mjs`(1단계가 만든다)로 `tests/golden-symbols.json` 을 다시 만들고, `git diff tests/golden-symbols.json` 에서 **빠진 이름이 전부 의도한 것**인지 확인해 보고에 적는다.
- 남이 맡은 파일은 고치지 않는다(아래 단계별 「맡은 파일」). 필요하면 보고에 「다른 단계에 넘길 것」으로 적는다.
- 글자: 해요체, 느낌표·이모지 없음, 한 문장 40자, 잔글씨 11px 이상, 앱이 자기 행동을 설명하지 않음, em-dash(—)·en-dash(–) 금지(범위는 `10~12`), 가운뎃점 한 줄 1개까지, 장식 색 점 금지.
- 누를 곳 44×44px 이상. 강조색은 화면마다 「지금 누를 단추 1개 + 지금 중요한 숫자 1개」.
- 실제 클릭 확인: 로컬 `HEALTH_SYNC_TOKEN=local-dev-token-123456789 CONNECTOR_STORE=memory PORT=<단계별 포트> node scripts/dev-server.mjs` + 캐시 크로미움 헤드리스(`ls ~/.cache/ms-playwright/` 의 chromium-*/chrome-linux64/chrome, 모듈 `createRequire("/home/iron/.npm/_npx/e41f203b7505f1fb/node_modules/")` 의 playwright-core, `--no-sandbox`, 390×844, isMobile·hasTouch, CDP `Network.setBypassServiceWorker`). 상태를 직접 넣지 말고 눌러서 간다. 끝나면 그 포트 PID 만 끈다. 그림은 `/tmp/claude-1000/-home-iron/2500969e-e85a-4053-b20c-861005945ca4/scratchpad/big-update/<단계>/`.
- 도구 호출 70회 안. 60회쯤이면 한 데까지 보고(남은 일 목록 포함).

## 1단계 (동시에 두 갈래)
### 1-가. 구조 나누기 + 죽은 코드 (맡은 파일: js/ 전부, css/, index.html, manifest.json, service-worker.js, tests/_harness.mjs, tests/golden-symbols.json, scripts/update-golden-symbols.mjs)
- **동작은 하나도 바꾸지 않는다.** 전역 이름 그대로, 파일만 옮긴다.
- `js/screens.js` → 화면별 파일: `ui-base.js`(공용 도우미·시트 애니메이션·탭바·render()·getTopLayer·navBack·뒤로가기 트랩·서비스워커 갱신 배너), `screen-home.js`, `screen-workout.js`(운동 탭·주간 카드·부위 카드·미리보기·루틴 만들기), `screen-session.js`(운동 중·세트 편집·휴식 타이머·탑세트·종목 편집/교체/추가 시트·완료 화면·finalizeSession), `screen-stats.js`(기록 탭·기록 상세), `screen-more.js`(더보기·1RM 목록·프로필·Claude 연결·백업·초기화), `screen-cardio.js`(러닝 탭·유산소 미리보기·진행·RPE), `screen-mobility.js`(웜업·스트레칭), 마지막 `boot.js`(이벤트 연결·init() 호출 꼬리). 경계는 코드에서 정하되 이 이름을 쓴다.
- `ICONS` 는 `js/icons.js` 로(data.js 앞에 로드). 로드 순서 = icons → data → core → domain → bodymap → ai → ui-base → screen-*(위 순서) → boot. index.html, `service-worker.js` CORE_ASSETS, `tests/_harness.mjs` JS_ORDER 를 같게.
- CSS: `css/styles.css` → `css/tokens.css`(:root), `css/base.css`(리셋·유틸·공용 부품·탭바·시트), `css/home.css`, `css/workout.css`, `css/session.css`, `css/stats.css`, `css/more.css`, `css/cardio.css`, `css/mobility.css`. 화면 전용이 아닌 규칙은 base. 시험(`디자인 규칙 —`)의 CSS 경로를 새 파일들로.
- 죽은 코드 삭제(코드 점검 [확인됨] 목록): `getKstHour`, `getRecommendedSession`, `getRecentVolumeSplitByPart`, `buildMuscleMapSvg`(bodymap 안에서 안 쓰이면), `buildMuscleLegendText`, `toggleSetting`, `toggleChartView`, `renderPlaceholder`, `KEYS.EXERCISES_CACHE`·`EXERCISES_VERSION`(백업 제외 목록 포함), 쓰이지 않는 CSS(`.food-*`, `.donut-*`, `.macro-*`, `.meal-*`, `.chat-bot/.chat-user`, `.food-analysis-card`, `.fab`, `.preset-*`, `.toggle-switch-sm`, `.input-field`, `.quick-btn` — 지우기 전 js·html 전체 grep 으로 0건 확인, 동적 조립 이름 `set-role-*`·`ex-slide-*`·`mm-*` 는 남김). `checkSetPlanInvariants` 는 시험이 쓰니 남김. 옛 코치 주석 정리.
- 문구: manifest.json·index.html 의 「AI 기반 피트니스 코치」 → 「운동 기록」, 새 버전 배너 이모지 제거.
- `scripts/update-golden-symbols.mjs`: 하네스로 앱을 읽어 지금 전역 함수·객체 목록과 개수를 golden 파일 모양 그대로 다시 쓴다.
- 완료: 시험 전부 통과(골든은 삭제분만 빠짐), 헤드리스로 5탭·운동 시작·휴식·완료·유산소 시작·웜업 화면이 전과 같이 뜨고 콘솔 오류 0(유산소의 기존 `cardioTypeIcon` 오류는 그대로 둠 — 2단계가 고침).

### 1-나. 서버 (맡은 파일: api/ 전부, vercel.json, tests/connector-*.test.mjs, 새 시험)
- 안내문 `api/_lib/guide.mjs`:
  - 무게 단위: 「기본은 덤벨 2kg, 그 밖 5kg. 사용자 기록에 더 작은 단위(예 62.5)가 있으면 그 단위로 적어도 된다. 앱은 적힌 무게를 반올림하지 않는다.」 (지금 「단위에 맞지 않는 값은 앱이 맞춘다」 문장 교체)
  - 원판 기구: 「해머 체스트 프레스·해머 인클라인 체스트 프레스·해머 로우·T바 로우·핵 스쿼트·레그 프레스·브이 스쿼트·리버스 브이 스쿼트·플레이트 랫 풀 다운의 무게는 양쪽 원판의 합이다. 한쪽 무게로 적지 않는다.」
  - 기존 세트 세는 법·바닥선 문장은 그대로.
- 서버 백업(복구 수단): `api/backup.mjs` — `POST`(Bearer 코드, JSON 4MB 이하, 앱 백업 파일 모양 `{app, version, ...}` 최소 검사) → Blob `fitness/backup/latest.json` 덮어쓰기 + 날짜별 `fitness/backup/<YYYY-MM-DD>.json`(KST) 하나씩, 가장 최근 8개만 남기고 오래된 날짜 파일 삭제. `GET` → latest 그대로(없으면 404). 응답 `Cache-Control: no-store`, 인증은 `_lib/auth.mjs` 재사용. MCP 도구 목록은 바꾸지 않는다(재연결 불필요).
- `scripts/dev-server.mjs` 가 `/api/backup` 도 처리(메모리 저장).
- 시험: 인증 실패 401, 4MB 초과 413, 모양 틀림 400, 저장·읽기 왕복, 9번째 날짜 저장 시 가장 오래된 날짜 삭제, guide 에 새 문장 포함. 기존 connector 시험 통과.

## 2단계 (1단계 뒤, 동시에 두 갈래)
### 2-가. 데이터·로직 (맡은 파일: js/data.js, js/domain.js, js/core.js, js/ai.js, 관련 시험)
- **무게 반올림**: 사용자가 손으로 정한 무게(세트 편집 직접 입력·± 단추, 탑세트 시트, 종목 편집 시트)와 Claude 계획 무게는 `snapWeightToEquipment` 를 거치지 않는다 → 새 함수 `roundUserWeight(n)` = 0 이상이면 `Math.round(n*100)/100`. 앱 엔진(기본 루틴 추천·워밍업·백오프·드롭)과 종목 교체 때 장비 단위 맞춤은 그대로. `applyClaudeSessionEdit` 의 사용자 편집 경로도 반올림 없음. 화면 쪽 호출 교체는 3단계가 하므로 2-가는 함수와 ai.js·domain.js 안 경로만.
- **표시 함수** `formatWeight(n)`: 끝자리 0 없이(62.5 → "62.5", 60 → "60"). 무게를 글자로 만드는 domain·ai 쪽 모든 자리(`formatSetsSummary` 등)에 쓴다.
- **원판 기구**: `GYM_EQUIPMENT` 에 `plateLoaded:true` — hammer_chest_press, hammer_incline_chest_press, hammer_row, t_bar_row, hack_squat, leg_press, v_squat, plate_lat_pulldown. 함수 `isPlateLoaded(exerciseName)`.
- **종목 이름 정리**(별칭 표 + 옛 기록 한 번 이전):
  - 별칭(옛 → 정본): 리스트컬·리스트 컬 → 바벨 리스트 컬 / 리버스 리스트 컬 → 리버스 바벨 리스트 컬 / 라잉 레그컬·머신 라잉 레그 컬·햄스트링 컬 → 라잉 레그 컬 / 케이블 푸시다운 → 케이블 푸시 다운 / 플레이트 랫 풀다운 → 플레이트 랫 풀 다운 / 원 암 레터럴 레이즈 머신 → 머신 원 암 레터럴 레이즈 / 케이블 페이스 풀 → 페이스 풀 / 스미스 벤치 프레스 → 스미스 머신 벤치 프레스 / 스미스 숄더 프레스 → 스미스 머신 오버헤드 프레스 / 스미스 업라이트 로우 → 업라이트 로우 / 바벨 리버스 컬 → 이지 바 리버스 컬 / 바벨 스티프 레그 데드리프트 → 스티프 데드리프트 / 힙 어브덕션 → 머신 힙 어브덕션 / 힙 쓰러스트 → 머신 힙 쓰러스트 / 루마니안 데드리프트 → 바벨 루마니안 데드리프트 / 덤벨 풀오버 → 풀오버. 기존 별칭은 유지.
  - 별칭이 된 독립 항목(머신 라잉 레그 컬·햄스트링 컬·힙 어브덕션·힙 쓰러스트·루마니안 데드리프트)은 종목표에서 빼고 별칭으로만 둔다 → Claude 목록에 한 이름만. 축 하중·클래스 덮어쓰기 표의 옛 이름도 정본으로.
  - 이전: `migrateExerciseNames()` — `init()` 에서 한 번(완료 표시 키 `fitness_name_migration_v1`). 바꾸기 전 전체 백업 JSON(내보내기와 같은 모양)을 `fitness_backup_before_rename` 키에 저장(60일 뒤 init 에서 지움). workoutLog 종목 이름, personalRecords·1RM 키(같은 정본으로 합칠 때 큰 값), 진행 중 세션·마법사·주간 손 편집본의 이름을 정본으로. 시험: 이전 전후 세트 수 같음, 두 번 돌려도 같음, 1RM 합치기.
- **종목 추가**(메타는 기존 규칙 따름): 케이블 Y 레이즈(shoulders_rear, traps 0.5, light_isolation, cable), 케이블 리어 델트 플라이(shoulders_rear, upper_back 0.5, light_isolation, cable), 체스트 서포티드 덤벨 리어 델트 레이즈(shoulders_rear, upper_back 0.5, light_isolation, dumbbell), 베이지안 컬(biceps, isolation, cable, stretched), 케이블 프리처 컬(biceps, isolation, cable), 케이블 크로스 바디 트라이셉스 익스텐션(triceps, isolation, cable, unilateral), 핵 스쿼트 카프 레이즈(calves, light_isolation, hack_squat, stretched, axial high), 브이 스쿼트 카프 레이즈(calves, light_isolation, v_squat, stretched, axial high), 스미스 스플릿 스쿼트(quads, glutes·hamstrings 0.5, smith, unilateral, axial high), 스미스 머신 루마니안 데드리프트(hamstrings, glutes 0.5, smith, compound_heavy, stretched, axial high), 싱글 레그 프레스(quads, glutes·hamstrings 0.5, leg_press, unilateral), 몬스터 워크(glutes_med, light_isolation, band). 인체도 매핑·`EXERCISES_BY_PRIMARY`·카탈로그에 자동 반영되는지 확인.
- **메타 고침**: 축 하중 표에 브이 스쿼트·리버스 브이 스쿼트(high), 불가리안 2종·덤벨 RDL(mid), 바벨 로우·바벨 힙 쓰러스트(mid). 이름 추측 규칙(`getExercisePart`)에서 `리어`·`카프`·`Y 레이즈` 판정을 `체스트`·`플라이`·`스쿼트` 보다 먼저. 덤벨 로우 부위 무게 = upper_back 1·lats 0.5(다른 로우와 같게, v2-exercise-selection 의 「근거 없는 비대칭」 해소). 노르딕 컬 class → compound_heavy(6~10회). 덤벨 로우·케이블 트라이셉스 킥백·컨센트레이션 컬에 unilateral. `GYM_EQUIPMENT` inferred 6개 → stated.
- **방치 세션**: 복원할 때 `startTime` 이 6시간보다 오래면 `state.staleSession` 에 두고 활성으로 올리지 않는다(3단계가 「이어서 하기 / 저장하고 끝내기 / 버리기」 시트를 그린다). `finalizeSession` 이 쓸 순수 함수 `sessionDurationMin(start, end)` = 최대 240분, 기록 `date`·`startTime` 은 세션 시작 시각 기준(KST), id 는 따로.
- **저장 안전**: `storage.set` 실패 시 `state.storageError=true` + 실패 키 기록, `init()` 에서 `navigator.storage.persist()` 요청(있을 때만).
- **기록 진행 계산**(3단계 기록 화면용 순수 함수): `getExerciseHistory(name, days)` → 날짜별 최고 세트·추정 1RM(Epley, 워밍업·드롭 제외, 정본 이름 기준) / `getWorkoutCalendar(year, month)` → 날짜별 운동 횟수 / `detectNewBest(name, set, log)` → 무게×횟수 최고 또는 추정 1RM 최고면 종류 반환 / `buildCsvExport(data)` → 세트 한 줄씩 CSV(날짜, 세션, 종목, 세트 번호, 종류(워밍업·본·드롭), 무게, 횟수) 엑셀 한글 깨짐 방지 BOM.
- **서버 백업 연결**: `uploadServerBackup({force})` — 코드 있을 때 운동·유산소 저장 뒤 하루 한 번(해시 같으면 건너뜀), `fetchServerBackup()` — 복구용. 실패는 조용히(지금 보내기 때만 토스트).
- **Claude 목록**: 별칭 정리 뒤 카탈로그에 같은 종목 두 이름이 없는지 시험.
- 완료: 위 시험 + 전부 통과, 함수 목록 보고.

### 2-나. 디자인 바탕 + 홈·더보기 (맡은 파일: css/tokens.css, css/base.css, css/home.css, css/more.css, js/icons.js, js/ui-base.js, js/screen-home.js, js/screen-more.js, index.html 글꼴 링크)
- 토큰(시안 A): 바탕 #111215, 면 #1A1C20, 면2 #23262B, 선 rgba(255,255,255,.07), 글자 #F3F3F1, 흐린 #A0A3A9, 더 흐린 #6E7178(글자엔 큰 숫자만), 강조 #FF5A1F(위 글자 #111215), warn·danger·success·purple 은 기존 이름 유지하되 어두운 바탕 대비 확인. 기존 변수 이름(--accent, --bg-0~4, --text-*)은 남겨 새 값으로 연결해 다른 화면이 깨지지 않게.
- 글꼴: 한글 Pretendard(jsdelivr variable dynamic subset v1.3.9), 숫자 Outfit 600·700(Google Fonts). 숫자 클래스 `.num`(Outfit, tabular-nums, -0.02em). Wanted Sans 링크 제거.
- 모양: 카드 20px, 단추 알약 999px, 안쪽 요소 12px. 그림자 대신 면 색 차이.
- 아이콘: Phosphor regular SVG(@phosphor-icons/core 2.1.1, MIT)를 `ICONS` 에 인라인으로 교체·추가(curl -4 로 받아 path 만). `icon(name, size)` 그대로. 이모지 금지 시험 유지.
- 탭바 4개: 홈·운동·기록·더보기(러닝 탭 삭제 — `state.currentTab==='running'` 이 들어오면 운동 탭으로, 유산소 진입은 3단계가 운동 탭에). 탭바는 시안 A 모양.
- 홈 = 시안 A s1: 날짜, 2/4 + 링, 「다음 세션」 + 주 단추(다음 추천 세션 시작 — 지금 운동 탭 정렬 규칙 재사용), 남은 세션, Claude 주간 메모(weekPlan.note, 접기), 이번 주 부위별 세트 7개 + 모두 보기(14개 펼침), 최근 최고 기록 한 줄(최근 7일 `detectNewBest` 결과 중 하나, 없으면 줄 없음), 계획 없을 때 화면(「이번 주 계획이 없어요」 + Claude 에게 부탁하는 한 줄 + 기본 루틴 단추), 다음 주 계획 줄 유지. 2-가의 함수가 아직 없으면 그 자리만 빈 값으로 두고 보고.
- 더보기: 시안 A 토큰으로 다시 그림. 백업 경고 중복 3번 → 1번. 「서버 백업에서 되살리기」(코드 있을 때, 확인 시트 뒤 `fetchServerBackup` → 기존 가져오기 경로), 「이름 정리 전 백업 내려받기」(그 키 있을 때), 「기록 CSV 내보내기」. 1RM 목록: 모든 등록 종목 중 기록 있는 것 전부 보이게(카테고리 밖 37종 포함), 시안 A 모양.
- 저장 실패(`state.storageError`)면 홈 맨 위 경고 줄 하나(warn 색 + info 아이콘, 「저장이 안 됐어요. 백업 파일을 내려받아 주세요」 + 단추).
- 완료: 시험(디자인 규칙 포함) 통과, 홈·더보기·1RM 목록·Claude 연결 시트 헤드리스 그림이 시안 A s1 과 같은 언어. 다른 화면은 새 토큰으로 색만 바뀌고 깨지지 않음(그림 첨부).

## 3단계 (2단계 뒤, 동시에 네 갈래)
### 3-가. 운동 탭·미리보기·유산소 (맡은 파일: js/screen-workout.js, js/screen-cardio.js, css/workout.css, css/cardio.css)
- 운동 탭 = 시안 A s2: 남은 세션 카드(종목 수·본 세트·예상 시간·주요 부위, 다음 추천 표시), 끝난 세션 줄, 「기본 루틴」 줄, 「유산소」 줄(누르면 지금 러닝 화면을 운동 탭 안 하위 화면으로 — 뒤로 가기로 돌아옴). 부위 카드 화면·미리보기도 시안 A 언어. 미리보기 맨 위에 세션 이름 + Claude 세션 메모 한 줄(접기). 미리보기 처방 줄 표기를 계획·기본 루틴 같게(`60kg × 8~10회 × 3세트 · 휴식 2분 30초`). 원판 기구는 무게 옆 「양쪽 합」.
- 유산소: `cardioTypeIcon` 오류 고침(아이콘 이름 반환 함수 복원 또는 호출 제거) → 진행 화면 남은 시간·다음 구간·진행 막대가 움직이는지 23초 뒤 그림으로 확인. 유산소 화면 전부 시안 A 토큰.
- 미리보기 종목 줄 코드의 「AI 가 고른 까닭(ex.note)은 화면에 적지 않는다」 주석 규칙(옛 `js/screens.js:535`, grep 「ex.note」)을 지우고 종목 메모를 보인다(사용자 결정 3).

### 3-나. 운동 중·휴식·세트 편집·완료 (맡은 파일: js/screen-session.js, css/session.css)
- 시안 A s3·s4 그대로: 머리(닫기·세션 이름·n/N 종목·흐르는 시간·설정), 종목 이름 + Claude 종목 메모 한 줄, 「지난 기록」「자극 부위」 작은 단추, 세트 목록(세트 / 무게 × 횟수 / 지난번 — 지난번은 같은 세트 번호의 지난 세션 값, 없으면 빈칸), 아래 「지금 세트」 면(무게 큰 숫자 + 「양쪽 합」, 목표 횟수, 횟수 −/+, 「N회 완료」 알약 단추). 세트 완료는 **한 번 누르기**. 무게 숫자를 누르면 직접 입력(`type=number inputmode=decimal step=any`, `roundUserWeight`), 세트 줄을 누르면 지금처럼 세트 편집 시트. 종목 편집 시트에도 무게 직접 입력칸. 모든 사용자 무게 경로에서 `snapWeightToEquipment` → `roundUserWeight`.
- 휴식: 큰 링 + 남은 시간, 「−10초」「+30초」「건너뛰기」, 「다음 N세트 무게 × 횟수 / 지난번」, 방금 한 세트 한 줄. 「다음 종목」을 가리지 않는다. 휴식 끝 진동 + 짧은 소리(WebAudio, mobility 의 소리 함수 재사용).
- 화면 꺼짐 방지: 웨이트 세션이 열려 있는 동안 Wake Lock(유산소·mobility 와 같은 방식, 돌아오면 다시 요청).
- 매초 `render()` 금지: 휴식 숫자·링·흐르는 시간만 id 로 갱신(유산소 `cardioPaintDynamic` 방식). 흐르는 시간은 휴식이 아닐 때도 1초마다.
- 최고 기록: 세트 완료 때 `detectNewBest` 가 참이면 지금 세트 면에 한 줄 「최고 기록」(축하 연출 1개까지).
- 방치 세션 시트(`state.staleSession`): 「어제 시작한 운동이 남아 있어요」 + 이어서 하기 / 저장하고 끝내기(시작 시각 기준·최대 240분) / 버리기.
- 완료 화면: 시안 A 토큰, 지난번과 비교 한 줄(같은 세션 이름 직전 기록 대비 본 세트 수), 최고 기록 목록, 강도·컨디션 단추는 그대로(사용자 결정 4). 저장 실패면 완료 화면에 경고 + 백업 내려받기.

### 3-다. 기록 탭 (맡은 파일: js/screen-stats.js, css/stats.css)
- 시안 A s5: 종목 칩 줄(최근 8주 많이 한 순), 추정 1RM 큰 숫자 + 8주 전 값, 선 그래프(점 위 값, 날짜 아래 최고 세트, 판정 문구 없음), 「최고 무게 × 횟수 · 날짜」, 운동 달력(월 넘기기, 2회는 작은 숫자). 그 아래 이번 주 부위별 세트(목표/실제), 최근 운동 목록. 체중 카드는 체중 기록이 있을 때만.
- 기록 상세 시트: 종목별 세트 전부(지금 비어 있는 결함 고침), 시간·본 세트 수, 삭제.

### 3-라. 웜업·스트레칭 (맡은 파일: js/screen-mobility.js, css/mobility.css)
- 시안 A 토큰·모양으로 다시 그림(구조·동작 그대로). 건너뛰기 단추 2개 → 1개. 강조 4곳 → 2곳.

## 4단계 (주 세션)
- 골든 심볼 최종 맞춤, `CACHE_VERSION` v74·`APP_VERSION` v74, CLAUDE.md(코드 지도·디자인 규칙 색 값·탭 4개·서버 백업·원판 양쪽 합·무게 반올림 규칙) 갱신.
- 적대적 검토(code-reviewer + verifier) → 고침 → 헤드리스 실제 클릭 전 흐름(QA_CHECKLIST) → judge 가 시안 A 그림과 실제 화면 대조 → 사용자 승인 → 커밋·PR·배포(healthapp-deploy).
