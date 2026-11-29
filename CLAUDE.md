# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

헬스앱 ("Health App") — a Korean-language, mobile-first **fitness PWA**. It tracks weight training, treadmill cardio (intervals / incline walking), and body metrics.

**The AI coach is Claude, not the app.** The user's phone Claude app (Opus) reads the training record through a remote MCP connector in this repo (`api/`) and saves **the week's weight plan** (3–5 sessions the user picks from day by day) and today's cardio plan; the app fetches those plans and runs them as written. **The app records and executes; it makes no AI calls** (no API key, no in-app model calls, no coaching screens). See **Claude 커넥터** below, `docs/claude-connector-plan.md`, and `docs/weekly-plan.md` (weekly plan — supersedes decision 6 of the connector plan).

The four tabs are **홈 · 운동 · 기록 · 더보기**. Cardio (유산소) lives inside the 운동 tab: its 「유산소」 row opens the cardio screen as a sub-screen (back returns to 운동; an old `running` tab id falls back to 운동). There is **no food/nutrition feature**.

The app is **plain static files, no build step** — a thin `index.html` shell plus nine `css/*.css` files and fifteen `js/*.js` files. No framework. The only server code is the connector (`api/*.mjs`, Vercel functions) with its own `package.json`; the app files never import it. Logic is guarded by a small zero-dependency test harness (see Running & testing).

## 개발 원칙 — 근성장(근비대) 근거 기반 (최우선)

이 앱의 **모든 개발 방향 제시·기능 추천·기본값 설정은 반드시 근성장(근비대) 연구 결과를 근거로 한다.** 운동 로직(1RM 추적, 진행/과부하, 사이클·주기화, 디로드, 볼륨/세트 권장, Claude 커넥터 지침 등)에 관한 결정을 내릴 때:

- 추측이나 일반 상식으로 정하지 말고, **근비대 과학(메타분석·리뷰: Schoenfeld, Helms, Israetel 등, Stronger By Science/MASS, Renaissance Periodization, NSCA)을 근거로** 제시한다.
- **지식이 부족하거나 불확실하면 먼저 웹 조사(WebSearch/WebFetch, 가능하면 다중 소스 교차검증)를 한 뒤** 제시한다. 근거 없는 단정 금지.
- 사용자에게 안을 제시할 때 **"왜 이게 근성장에 좋은지(근거)"를 함께** 설명한다. 출처를 남긴다.
- 단순함과 근거가 충돌하면, **근거가 뒷받침하는 가장 단순한 안**을 우선한다(1인 비선수 사용자 기준).

## Repository layout

- `index.html` — thin HTML shell: `<head>` (font links, boot splash), 9 stylesheet `<link>`s, `<div id="app">`, and 15 `<script src>` tags loaded in order.
- `css/*.css` — styles split by screen, loaded `tokens → base → home → workout → session → stats → more → cardio → mobility` (see **Code map**).
- `js/*.js` — app logic as plain (non-module) scripts sharing one global scope, loaded `icons → data → core → domain → bodymap → ai → ui-base → screen-home → screen-workout → screen-session → screen-stats → screen-more → screen-cardio → screen-mobility → boot` (see **Code map**). The same order is in `index.html`, `service-worker.js` `CORE_ASSETS` and `tests/_harness.mjs` `JS_ORDER`/`CSS_ORDER` — change all three together. ES5-style `var`/function declarations; each file starts with `'use strict'`.
- `service-worker.js` — offline caching (Network-First).
- `manifest.json` — PWA manifest (standalone, portrait, Korean); `icon-*.png` — PWA icons.
- `tests/` — zero-dependency tests (see Running & testing).
- `api/` — Claude connector (Vercel functions, `.mjs`): `api/mcp/[token].mjs` (MCP endpoint), `api/snapshot.mjs`, `api/plan.mjs`, `api/backup.mjs` (server backup), shared logic in `api/_lib/` (see **Claude 커넥터**).
- `package.json` — connector dependencies only (`mcp-handler`, `@modelcontextprotocol/server`, `zod`, `@vercel/blob`); `private`, no build script, no `"type"`. The static app does not use it.
- `scripts/dev-server.mjs` — local-only dev server (static files + `api/`, in-memory store). Never deployed.
- `node_modules/` — installed connector dependencies; git-ignored. Ignore it when searching or reading code.

## Running & testing

No build step. The app needs a real HTTP origin (service worker + PWA do not work from `file://`):

```
python3 -m http.server 8000   # then open http://localhost:8000
```

Logic regression is guarded by **zero-dependency tests**. The check command runs **every test file, named explicitly**:

```
node --test $(ls tests/*.test.mjs)
```

(the bare-directory `node --test tests/` form is unreliable in this environment — always pass the file names). The connector tests (`tests/connector-*.test.mjs`) and the app-side sync tests (`tests/claude-sync.test.mjs`) need no `node_modules` (`tests/connector-listen.test.mjs` drives the real MCP handler and is skipped without them). The harness (`tests/_harness.mjs`) loads the app's JS in a Node `vm` with a stub DOM, then golden-master-checks the pure functions (1RM, progressive overload, volume analysis, cardio plan summary) and asserts no global function/data table went missing (`tests/golden-symbols.json`). It loads `js/*.js` in `JS_ORDER`.

When you add or remove a global function or data table, regenerate the golden list and check that every name that disappeared was meant to go:

```
node scripts/update-golden-symbols.mjs
git diff tests/golden-symbols.json
```

**Local integration (connector + app):** run the dev server, then drive the MCP endpoint with the Inspector CLI.

```
HEALTH_SYNC_TOKEN=<code, 20+ chars> CONNECTOR_STORE=memory PORT=8765 node scripts/dev-server.mjs
npx -y @modelcontextprotocol/inspector --cli http://localhost:8765/api/mcp/<code> --transport http --method tools/list
npx -y @modelcontextprotocol/inspector --cli http://localhost:8765/api/mcp/<code> --transport http --method tools/call --tool-name get_saved_plans
```

(`tools/call` takes `--tool-arg key=value`; arrays and objects go in as JSON strings.) Open `http://localhost:8765`, put the same code in 더보기 > Claude 연결, and the app talks to the local `api/`.

Visual/behavioral QA still needs a real browser — **hard-reload** (or enable DevTools "Update on reload") so the service worker doesn't keep serving a stale cached `index.html`.

## Shipping changes — bump the service-worker cache

`service-worker.js` caches the app shell under `CACHE_VERSION` (check the constant in that file for the current value). Because it caches `index.html`/`css`/`js`, **clients keep running the old code until the cache name changes.** Whenever you change any app file (`index.html`, `css/*.css`, `js/*.js`), bump `CACHE_VERSION` (and `APP_VERSION` in `js/core.js` to the same number). If you add a new static file, also add it to `CORE_ASSETS`.

## Architecture

**Single global `state` object + full re-render.** All UI state lives in one `state` object (`js/core.js`). `render()` (`js/ui-base.js`) is the only thing that paints the screen: it builds an HTML string and assigns it to `#app`'s `innerHTML` — no virtual DOM, no diffing, the whole screen is replaced. After mutating `state`, call `render()`.

`render()` routing is **priority-ordered**: full-screen overlays are checked first (1RM list → stretch guide → completed session → warmup guide → active workout session → cardio RPE → cardio session); only if none are open does it switch on `state.currentTab` (`home`/`workout`/`stats`/`more`; `running` becomes `workout`, unknown ids fall back to `home`) and append the tab bar. Each screen has a `renderX()` function returning an HTML string. Event handlers are wired through inline `onclick="..."` attributes that call global functions.

**Persistence: `localStorage` via the `storage` wrapper.** `storage.get/set` (`js/core.js`) JSON-serialize to keys defined in the `KEYS` map (all prefixed `fitness_`). `init()` (defined in `js/core.js`, called at the tail of `js/boot.js`) loads everything into `state` on startup. First run stores the default profile and the default 1RM table (`INITIAL_1RM`, via `initializeOneRMData`) — no demo workouts, body weights or records. A saved active session older than 6 hours is not restored: it goes to `state.staleSession` and a sheet asks 이어서 하기 / 저장하고 끝내기 / 버리기. A failed `storage.set` sets `state.storageError` — except the pre-rename backup (`BACKUP_BEFORE_RENAME`) and the rename migration's own writes, which roll back and retry on the next start; keys a rollback wrote back are dropped from `state.storageErrorKeys` — (home and the completion screen show a warning with a backup download built from memory, `downloadSessionBackup`). The active workout session, rest timer, and routine-builder wizard are persisted separately (`saveActiveSession`, `saveRestTimer`, `saveWizard`) so they survive backgrounding/refresh.

The user's tracked data lives in `state.data`: `workoutLog`, `cardioLog`, `personalRecords`, `bodyLog`, `conditionLog`. (The app's own 5-week build/deload cycle was removed — Claude plans deloads.)

**Static data tables (`js/data.js`):**
- UI icons: `ICONS` in `js/icons.js` — 42 inline SVGs (Phosphor regular, @phosphor-icons/core 2.1.1, MIT). **UI must use these, never emoji** (see 디자인 규칙 below).
- Workout templates & body-part analysis: `SESSIONS`, `EXERCISE_BODY_PART_MAP`, `EXERCISES_BY_PRIMARY`, `BODY_PART_GROUPS`, `BODY_PART_KR`.
- Set schemes / rest / supersets: `SET_SCHEMES`, `SET_ROLE_KR`, `REST_*`, `SUPERSET_*`.
- Cardio & mobility: `WALK_PRESCRIPTION`, `MOBILITY_DRILLS`.

**Progressive-overload / 1RM engine:** `calculate1RM`, `get1RM` / `update1RM`, `getProgressiveRecommendation`, `suggestWorkingWeight`, `estimate1RMFromPart`, `initializeOneRMData`. This drives the weight recommendations for the **base template path** (부위 카드 → `SESSIONS`). Claude routines bypass it — their sets run exactly as saved.

**Dates are KST-based.** `getTodayStr` / `getDateStr` apply a +9h offset so the "day" rolls over at Korean midnight, not UTC. Use these helpers (not raw `new Date()`, which rolls the day over at UTC midnight) for anything day-bucketed — weekly counts, "today" filters, etc.

## Claude 커넥터

Design docs (source of truth): `docs/claude-connector-plan.md` + `docs/weekly-plan.md` (weekly plan; wins where they differ). Goal: zero API cost in the app — Opus in the user's phone Claude app does the judging; the app records and executes.

**Flow.** App → `POST /api/snapshot` (raw data) → Opus calls MCP tools on `/api/mcp/<code>` → saves the week plan / today's cardio → app `GET /api/plan` → 운동 탭 주간 세션 카드 · 홈 「다음 세션」 카드 / 유산소 화면(운동 탭 안) 「Claude 유산소」 줄.

**Server (`api/`, Vercel functions, `.mjs`).**
- `api/mcp/[token].mjs` — MCP endpoint (`mcp-handler@2.1.1` + `@modelcontextprotocol/server@2` + `zod@4`). The last path segment must equal the code, otherwise 404. Five tools: `get_training_context` (read), `save_week_plan`, `update_week_sessions`, `save_today_cardio` (write), `get_saved_plans` (read).
- `api/snapshot.mjs` — `POST`, `Authorization: Bearer <code>`, JSON up to 1MB, `schemaVersion:1` shape check.
- `api/plan.mjs` — `GET` → `{week, nextWeek, cardio}`: `week` = the plan for the KST week (Mon–Sun) containing today, `nextWeek` = next week's plan (saved on a Sunday), `cardio` = today's only; else `null`.
- `api/backup.mjs` — server backup (a recovery path, not a sync). `POST` (Bearer, app backup file shape `{app, version, data}`, up to 4MB) overwrites `fitness/backup/latest.json` and writes `fitness/backup/<KST YYYY-MM-DD>.json`, keeping the newest 8 day files. Overwrite guard: if latest has 5+ workouts and the incoming file has fewer than half as many (`data.fitness_workout_log` length), latest is kept and only the day file is written (`{ok, date, latestKept:true}`). `GET` returns `latest.json` (404 if none); `GET ?list=1` → `[{date, workouts, exportedAt, latest}]` newest first (latest matching no day file comes first as `date:'latest'`); `GET ?date=YYYY-MM-DD` → that day file. Not an MCP tool.
- `api/_lib/auth.mjs` (constant-time compare; rejects everything if the env var is missing or under 20 chars) · `store.mjs` (`getJSON`/`setJSON`; memory store never used on Vercel) · `kst.mjs` · `tools.mjs` (pure tool logic + snapshot → readable text) · `guide.mjs`.
- All responses `Cache-Control: no-store`.
- Keep `maxSubscriptions: 0` in `api/mcp/[token].mjs` and `maxDuration: 30` in `vercel.json`. Without them claude.ai's `subscriptions/listen` holds an SSE stream open until the 300 s timeout, all day, and fills the team's free Fluid Provisioned Memory (2026-10-21, PR #91) — every project in the team gets paused.

**Contracts.**
- Snapshot: `{schemaVersion:1, uploadedAt, todayKst, appVersion, profile:{age,heightCm,weightKg}, equipment[], workouts[] (last 56 days, newest first; plan sessions carry planWeek/planLabel/planType), olderLastPerformed[], cardio[] (56 days), body[] (56 days + last one before), catalog:{push,pull,legs,upper,free}, weekSets:{weekStart, byGroup}, muscleWeights:{name:{group:1|0.5}}}`. **Raw data only** — no recommended weight, 1RM, plateau, weak parts, target sets, or volume verdicts. The only counted values are `weekSets` (this week's working sets per group, the same number the app shows) and the per-exercise `muscleWeights` table they are counted with (`exerciseGroupWeights` / `getWeekGroupSets` in `js/domain.js` are the source of truth).
- `WeekPlan = {id, createdAt, updatedAt, weekStart(Monday), days(3|4|5), deload, note, targets:{group:sets}, sessions:[{label, type(full|upper|lower|push|pull), note, updatedAt, exercises:[{name, note, sets:[{weight, reps(string), warmup, restSec}]}]}]}` — one per week (Blob `fitness/week/<weekStart>.json`); sessions already done that week (per the latest snapshot) are kept by the server and cannot be changed. `CardioPlan = {id, createdAt, date, mode, title, note, segments:[{type, sec, speed, incline}]}` — saving overwrites.

**Guide text.** claude.ai ignores server `instructions`, so the coach guide is returned inside the `get_training_context` result. **Edit it only in `api/_lib/guide.mjs`** (policy: `docs/weekly-plan.md`).

**Changing tools.** After a deploy that adds/removes/renames MCP tools, claude.ai keeps the old tool list (even with `ttlMs` 0 and in new chats). Tell the user to disconnect and reconnect the connector in claude.ai Settings > Connectors (web). Changing only tool behavior or the guide text needs no reconnect.

**Config & storage.** Env var `HEALTH_SYNC_TOKEN` (the connector code, 20+ chars; same value in the MCP URL path and the app's Bearer header). Storage is **Vercel Blob, private** (`useCache:false`), keys `fitness/snapshot.json` · `fitness/week/<weekStart>.json` · `fitness/plan-cardio.json` · `fitness/backup/*`.

**App side (`js/ai.js`).** The file name stays; its content is connector sync only. `KEYS.SYNC_TOKEN` (the code), `KEYS.CLAUDE_SYNC` (`{lastUploadAt, lastUploadHash, lastImportedCardioId}`), `KEYS.WEEK_PLAN` (this week's plan), `KEYS.NEXT_WEEK_PLAN` (next week's, shown as one line on the home card) and `KEYS.WEEK_EDITS` (hand edits per session, dropped when Claude re-saves that session) are device-only and excluded from backups. `buildClaudeSnapshot` · `uploadClaudeSnapshot({force})` (skips when the hash is unchanged; failures are silent, only [지금 보내기] toasts) · `fetchClaudePlans` (this week's plan → `state.weekPlan`; today's cardio with an id not yet imported → `state.claudeCardio`). Timing: end of `init()`, `visibilitychange` (at most once per 60 s), and upload-only after saving a workout or cardio session. `uploadServerBackup({force})` sends the backup file to `/api/backup` after saving a workout or cardio session, at most once a day (skipped when the hash is unchanged, failures silent); `fetchServerBackup(opts)` reads it back (`{list:true}` → list, `{date}` → that day) for 더보기 「서버 백업에서 되살리기」 (list sheet → pick a date → the usual confirm-and-overwrite); [지금 보내기] also sends `uploadServerBackup({force:true})`. **No code → no requests.**
Picking a week session (운동 탭 cards, ordered so sessions not overlapping the last workout's muscles come first; done = a saved workout with that `planWeek`+`planLabel`) opens step 2 as `generatedRoutine={source:'claude', planWeek, planLabel, planType, …, exercises[{name, note, claudeSets}]}`; `startGeneratedRoutine` builds the sets exactly as saved (weight as written, `roundUserWeight` only — no `getSessionSetPlan`, set schemes, auto warm-up sets, or superset suggestions), and a session with `source:'claude'` turns off in-session auto-adjustments (top-set miss backoff deload, +30 s rest autoregulation). Manual edits still work. Claude cardio goes through `cardioNormalizePlan` into the preview.

## 디자인 규칙 (감사 후 확정 — docs/research/design-audit.md §5)

새 화면·문구를 쓸 때 이 규칙을 따른다. **대부분을 테스트가 실제로 막는다**(`디자인 규칙 —` 로 시작하는 테스트 — 이모지·하드코딩 색·11px 하한·해요체 통일·느낌표 금지·한 문장 40자).
규칙을 어기면 `node --test $(ls tests/*.test.mjs)` 가 위반 목록을 파일:줄 로 뱉는다.
검사 대상은 **화면 파일**(`js/ui-base.js`·`js/screen-*.js`·`js/boot.js` — `tests/_harness.mjs` 의 `SCREEN_FILES`)과 `core.js`·`bodymap.js`·`domain.js` 의 한글 문자열이다. `js/ai.js` 의 문구는 `tests/claude-sync.test.mjs` 의 `디자인 규칙 —` 시험이 같은 규칙으로 본다.

**이모지**
1. 기본 UI에 이모지를 쓰지 않는다. 아이콘이 필요하면 `ICONS` 42종(Phosphor 인라인, `js/icons.js`)에서 고른다 (`icon('trophy', 16)`). 아이콘만 있는 단추에는 `aria-label` 을 단다.
2. 아이콘 세트에 없으면 **아이콘 없이 글자만** 쓴다. 새 이모지를 넣지 않는다.
3. 경고·주의는 ⚠️ 대신 **`var(--warn)` 색 + `info` 아이콘**.
4. 축하 연출은 화면당 1개까지.

**정본 시안·토큰** — 디자인 정본은 `docs/design/draft-A/`(시안 A 「불씨」: index.html + s1~s5.png). 값은 `css/tokens.css` `:root` 한 곳.
- 색: 바탕 `--bg` #111215 · 면 `--surface` #1A1C20 · 면2 `--surface-2` #23262B · 선 rgba(255,255,255,.07) · 글자 `--text` #F3F3F1 · 흐린 `--text-muted` #A0A3A9 · 더 흐린 `--text-faint` #6E7178(큰 숫자에만) · 강조 `--accent` #FF5A1F(위 글자는 바탕색). 옛 이름(`--bg-0~4`·`--text-*`·`--stone-*`)은 새 값으로 이어 둔다.
- 글꼴: 한글 Pretendard, 숫자 Outfit(`.num` — tabular-nums).
- 모양: 카드 20px(`--r-card`) · 단추 알약 999px(`--r-pill`) · 안쪽 12px(`--r-inner`). 그림자 대신 면 색 차이.
- 부팅 화면·`<meta name="theme-color">`·`manifest.json` 색도 같은 값(바탕 #111215, 강조 #FF5A1F).

**색**
1. `--accent`(주황빨강) · `--warn`(앰버) · `--danger`(빨강) · `--success`(초록) · `--purple` 만 쓴다.
   JS·CSS에 `#RRGGBB` 를 직접 적지 않는다(`css/tokens.css` `:root` 정의만 예외).
2. 주황은 "지금 눌러야 할 버튼 1개 + 지금 중요한 숫자 1개"까지. 라벨·부연·목록 숫자에는 쓰지 않는다.
3. 목록 전체를 같은 색으로 칠하지 않는다.
4. 화면당 강조색 글자 6개 이하를 목표로 한다.

**클래스 (수제 유틸 — 조용히 무효가 된다)**
1. 이 저장소는 **Tailwind 를 쓰지 않는다.** `px-5`·`mt-4` 같은 이름은 `css/base.css` 에 손으로 적어 둔 것이다.
   **CSS 에 없는 이름을 쓰면 오류도 경고도 없이 아무 일도 안 일어난다.** 새 클래스를 쓰기 전에 정의가 있는지 본다.
2. **HTML 의 `class` 속성에는 백슬래시를 쓰지 않는다.** `class="mt-0.5"` 로 쓰고, CSS 쪽에서만 `.mt-0\.5` 로 이스케이프한다.
   `class="mt-0\.5"` 는 클래스 이름 자체가 `mt-0\.5` 라 `.mt-0\.5`(= 이름 `mt-0.5`)와 **영원히** 안 맞는다.
3. 화면 맨 위에서 시작하는 여백은 `calc(48px + env(safe-area-inset-top, 0px))` 을 쓴다.
   `viewport-fit=cover` 라 폰에서는 상태바가 화면 위에 겹쳐 온다 — 한쪽만 보정하면 화면을 오갈 때 상단이 튄다.
   (1·2·3 전부 `디자인 규칙 —` 테스트가 파일:줄 로 잡는다.)

**문구·크기**
1. **해요체로 통일.** "…합니다/…됩니다"를 섞지 않는다.
2. 한 문장 40자 이내, 안내는 카드당 1줄. 더 필요하면 `noteBlock(요약, 자세히)` 로 접는다(네이티브 `<details>` — 재렌더 없음).
3. 앱이 자기 행동을 설명하지 않는다("도와드릴게요", "표시합니다" 금지). 사용자가 할 일만 적는다.
4. 느낌표·칭찬 수식어를 쓰지 않는다. 칭찬은 사실로 대신한다("3세트 완료").
5. 예시는 본문에 쓰지 않는다. 퀵칩이나 입력칸 placeholder로 보여준다.
6. **잔글씨 하한은 11px**(`text-[11px]`). 탭바·단위 첨자만 10px.
7. 같은 사실을 두 화면·두 카드에서 반복하지 않는다.

## Conventions

- Commit subjects: short imperative, English, ending with the PR number — e.g. `Fix exercise GIF lookup with fuzzy token matching (#4)`. Changes land via PRs against `main`.
- User-facing copy is Korean; code identifiers and comments are mixed Korean/English.

## Agent skills

### Issue tracker

Issues and PRDs live as GitHub issues (`github.com/ironbro205/fitness-exercises`), managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles use their default label strings (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`); none are created in the repo yet. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` + `docs/adr/` at the repo root (not created yet — produced lazily by `/grill-with-docs`). See `docs/agents/domain.md`.

## Code map

Plain scripts loaded in this order (later files may call earlier ones; the tail of `boot.js` runs `init()`):

```
index.html          → HTML shell + font links + boot splash + 9 <link> + 15 <script src>
css/tokens.css      → :root design tokens (시안 A colors, radii, fonts, --tabbar-h)
css/base.css        → reset, hand-written utilities, shared parts, tab bar, sheets
css/home.css · workout.css · session.css · stats.css · more.css · cardio.css · mobility.css → per screen
js/icons.js         → ICONS (42 Phosphor inline SVGs)
js/data.js          → static tables: DEFAULT_PROFILE, INITIAL_1RM, EXERCISE_ALIASES_1RM, SESSIONS,
                      GYM_EQUIPMENT (plateLoaded), EXERCISE_BODY_PART_MAP, EXERCISES_BY_PRIMARY,
                      SET_SCHEMES, REST_*, SUPERSET_*, WALK_*, MOBILITY_*, BODY_PART_* maps
js/core.js          → KEYS, storage (+ storageError), state, save*/clearWizard, KST date utils,
                      migrateExerciseNames, helpers (icon/showToast/renderMarkdown), APP_VERSION, init()
js/domain.js        → pure logic: 1RM / progressive overload, set schemes, weight rules
                      (roundUserWeight · snapWeightToEquipment · formatWeight · isPlateLoaded), volume,
                      progress (getExerciseHistory · getWorkoutCalendar · detectNewBest · buildCsvExport),
                      stale session (isStaleSession · sessionDurationMin), cardio progression
js/bodymap.js       → 자극 근육 인체도: 앞/뒤 전신 SVG + 근육키→영역 매핑 (순수 함수) — docs/muscle-map-assets.md
js/ai.js            → Claude connector sync: snapshot upload, plan fetch, server backup
                      (uploadServerBackup · fetchServerBackup), Claude set summary · edit builders (no AI calls)
js/ui-base.js       → shared UI helpers, sheet animation, tab bar, render(), getTopLayer, navBack,
                      back-button trap, service-worker update banner
js/screen-home.js   → 홈 (다음 세션, 이번 주 링, 부위별 세트, 저장 실패 경고)
js/screen-workout.js→ 운동 탭 (주간 세션 카드, 부위 카드, 미리보기, 루틴 만들기, 유산소 줄)
js/screen-session.js→ 운동 중 · 지금 세트 면 · 세트 편집 · 휴식 · 탑세트 · 종목 편집/교체/추가 ·
                      방치 세션 시트 · 완료 화면 · finalizeSession
js/screen-stats.js  → 기록 탭 (종목 그래프, 달력, 부위별 세트, 기록 상세)
js/screen-more.js   → 더보기 (1RM 목록, 프로필, Claude 연결, 백업·CSV·되살리기, 초기화)
js/screen-cardio.js → 유산소 (운동 탭 안 하위 화면 · 미리보기 · 진행 · RPE)
js/screen-mobility.js → 웜업 · 정리 스트레칭
js/boot.js          → event wiring + the init() call (load tail)

api/mcp/[token].mjs → MCP endpoint (5 tools)      api/snapshot.mjs → POST snapshot
api/plan.mjs        → GET this week's plan + today's cardio      api/backup.mjs → server backup
api/_lib/           → auth · store · kst · guide · tools · http
scripts/dev-server.mjs → local dev server only (static + api/, memory store)
scripts/update-golden-symbols.mjs → rewrites tests/golden-symbols.json from the loaded app
```

Each `js/*.js` begins with `'use strict'` (preserve this). When adding a new static file, add it to `service-worker.js` `CORE_ASSETS` and bump `CACHE_VERSION`.

## 하네스: 헬스앱

**목표:** 비개발자가 헬스앱(개인용 피트니스 PWA)에 기능을 안전하게 계속 추가·배포하도록 돕는 작업 체계.

**트리거 (요청 → 스킬):**
- 새 기능·화면 추가, 기능 큰 변경, 리메이크 → `healthapp-feature`
- 커넥터 지침(api/_lib/guide.mjs) 수정 → `healthapp-ai-prompt`
- 배포·출시·"폰에 반영"·캐시 버전 올리기 → `healthapp-deploy`
- 모든 코드 작업의 완료 조건 → `.claude/QA_CHECKLIST.md`
- 단순 질문·설명·사소한 한 줄 수정은 스킬 없이 직접 응답.

**실행 원칙 (전역 규칙 우선):** 구현은 전역 규칙대로 역할 이름으로 맡긴다(주 Claude 는 설계·검산). 독립 작업은 `Workflow` 도구·서브에이전트로 병렬로 나눠도 된다. 추적되지 않는 background plain executor 를 직접 spawn 하는 것만 피한다(`Workflow`는 완료를 스스로 추적한다). 새 기능·다중 파일 수정·배포는 구현 → verifier 검증 → 검사(테스트) → 수동 QA → 사용자 승인 후 커밋 순서로 한다.

## 작업 규칙

### 주간 계획 (docs/weekly-plan.md)
- 웨이트는 Claude가 한 주(월~일, KST) 단위로 계획한다. 주 일수(3·4·5)는 사용자가 Claude 대화에서 말한다.
- 분할은 고정: 3일 전신 A·B·C / 4일 상체 A·하체 A·상체 B·하체 B / 5일 PUSH·PULL·하체 A·상체·하체 B. 바꾸려면 사용자 확인.
- 순서는 사용자가 날마다 고른다. 앱은 정렬로 권할 뿐 막지 않는다. 「기본 루틴」(부위 카드)은 늘 열 수 있다.
- 세트 기준은 바닥선만(부위당 주 10세트 이상·주 2회 이상, ACSM 2026). 그 위 목표는 Claude가 targets로 정한다.
- 세트 세기(본 세트만, 주동 1·보조 0.5)는 `exerciseGroupWeights`·`getWeekGroupSets` 한 곳. 앱 카드와 스냅샷이 같은 숫자를 쓴다.
- 앱 자체 사이클·주기화·주 목표 횟수는 없다. 되살리지 않는다(ACSM 2026: 볼륨이 같으면 주기화 차이 없음).
- 이유: 사용자가 주당 세트 수 기준의 한 주 계획을 원하고, 날마다 어느 세션을 할지는 스스로 고르고 싶어 한다.

### 무게·종목 이름·세션 (2026-11-29 대폭 업데이트)
- 사용자가 손으로 정한 무게(직접 입력·± 단추·탑세트·종목 편집)와 Claude 계획 무게는 반올림하지 않는다: `roundUserWeight`(소수 둘째 자리까지). 장비 단위 맞춤 `snapWeightToEquipment` 는 앱 엔진(기본 루틴 추천·워밍업·백오프·드롭)과 종목 교체 때만 쓴다. 표시는 `formatWeight`(62.5 → 「62.5」, 60 → 「60」).
- 원판 기구(`GYM_EQUIPMENT` 의 `plateLoaded`, `isPlateLoaded`) 무게는 양쪽 원판의 합이다. 화면은 무게 옆에 「양쪽 합」, 안내문(`api/_lib/guide.mjs`)도 같다.
- 종목 이름 정본은 별칭 표(`EXERCISE_ALIASES_1RM`)가 정한다. 옛 기록 이름은 `migrateExerciseNames` 가 `init()` 에서 한 번 바꾼다(완료 키 `fitness_name_migration_v1`). 바꾸기 전 전체 백업을 `fitness_backup_before_rename` 에 남기고 60일 뒤 지운다.
- 진행 중 세션은 시작한 지 6시간이 넘으면 복원하지 않고 묻는다. 기록 시간은 최대 240분(`sessionDurationMin`), 날짜·시작 시각은 세션 시작 기준.

### 브라우저마다 저장소가 따로
- 헬스앱 PWA는 브라우저마다 localStorage가 완전히 따로다. 삼성 인터넷과 Chrome은 데이터와 연결 코드를 공유하지 않는다.
- 안드로이드 뒤로가기: 앱은 history 트랩으로 뒤로가기를 가로채는데, 삼성 인터넷의 화면 옆 스와이프 제스처는 트랩을 무시하고 앱을 바로 닫는다. Chrome PWA에서는 같은 트랩이 정상 작동하므로 Chrome으로 홈에 추가해 쓰라고 안내한다.
- 브라우저를 바꾸면 새 저장소는 비어 있다. 이관은 옛 브라우저 앱의 더보기 > 데이터 내보내기 → 새 브라우저 앱의 더보기 > 데이터 가져오기로 한다.
- 연결 코드는 백업에서 빠지므로 새 브라우저에서 더보기 > Claude 연결에 다시 넣는다. 유산소·운동 기록은 백업에 들어간다. 이번 주 계획(`fitness_week_plan`)과 손 편집본은 기기 전용이라 빠지고, 연결 코드를 넣으면 다시 받아 온다.
