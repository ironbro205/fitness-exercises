// Claude 커넥터 — 앱 쪽 (js/ai.js · 화면 연결) 시험.
// 설계서: docs/claude-connector-plan.md 「앱 쪽」「화면」.
// 스냅샷 모양은 서버의 검사기(api/snapshot.mjs validateSnapshot)로 교차 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadApp, readAppCss, readScreensSource, SCREEN_FILES } from './_harness.mjs';
import { validateSnapshot } from '../api/snapshot.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const plain = (v) => JSON.parse(JSON.stringify(v));

// 오늘 기준 n일 전 KST 날짜
function kstDaysAgo(app, n) {
  return app.claudeShiftDateStr(app.getTodayStr(), -n);
}

// fetch 가짜 — 부른 기록을 남기고, 경로별 응답을 돌려준다.
function fakeFetch(app, routes) {
  const calls = [];
  app.fetch = (url, init) => {
    calls.push({ url, init });
    const handler = routes && routes[url];
    const body = handler ? handler(init) : { ok: true };
    const status = (body && body.__status) || 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    });
  };
  return calls;
}

function withToken(app, token) {
  app.storage.set(app.KEYS.SYNC_TOKEN, token || 'qa-token-0123456789abcdef');
}

function sampleData(app) {
  const d = (n) => kstDaysAgo(app, n);
  app.state.profile = { age: 37, height: 170, weight: 77.5, workoutFreq: 4, currentCycle: 1, currentWeek: 2, cyclePhase: '빌드', weekSessionsDone: 1 };
  app.state.data.workoutLog = [
    { id: 'w_recent', startTime: 3, date: d(1), session: 'push', sessionType: 'push', sessionName: 'PUSH', duration: 62,
      exercises: [
        { name: '머신 체스트 프레스', setsDetail: [
          { weight: 60, reps: 8, isWarmup: false, completed: true, role: 'top' },
          { weight: 55, reps: 10, isWarmup: false, completed: true, role: 'backoff' }] },
        { name: '어시스트 풀업', setsDetail: [{ weight: 30, reps: 8, isWarmup: false, completed: true }] }] },
    { id: 'w_edge_in', startTime: 2, date: d(55), sessionType: 'legs', sessionName: 'LEGS', duration: 50,
      exercises: [{ name: '레그 프레스', weights: [120, 120], reps: [10, 10] }] },
    { id: 'w_edge_out', startTime: 1, date: d(56), sessionType: 'pull', sessionName: 'PULL', duration: 40,
      exercises: [
        { name: '바벨 컬', setsDetail: [{ weight: 30, reps: 10, isWarmup: false }] },
        { name: '머신 체스트 프레스', setsDetail: [{ weight: 50, reps: 12, isWarmup: false }] }] },
    { id: 'w_old', startTime: 0, date: d(90), sessionType: 'pull', sessionName: 'PULL', duration: 40,
      exercises: [{ name: '바벨 컬', setsDetail: [{ weight: 25, reps: 12, isWarmup: false }] }] },
  ];
  app.state.data.conditionLog = [{ id: 'cd_1', date: d(1), workoutId: 'w_recent', rpe: 8, condition: 4 }];
  app.state.data.cardioLog = [
    { id: 'c_old', date: d(60), mode: 'walk', totalSec: 1800, rpe: 5, segments: [{ type: 'walk', sec: 1800, targetSpeed: 5, actualSpeed: 5, incline: 8 }] },
    { id: 'c_new', date: d(2), mode: 'interval', totalSec: 600, rpe: null, completed: true,
      segments: [{ type: 'warmup', sec: 300, targetSpeed: 5, actualSpeed: 5.2, incline: 0 }, { type: 'run', sec: 300, targetSpeed: 8, actualSpeed: 8, incline: 0 }] },
  ];
  app.state.data.bodyLog = [
    { date: d(100), weight: 80, bodyFat: null },
    { date: d(70), weight: 79, bodyFat: 18 },
    { date: d(10), weight: 78, bodyFat: null },
    { date: d(0), weight: 77.5, bodyFat: 17.5 },
  ];
  app._lastSetsCache = null;
}

// ═══ 1. 스냅샷 ═══
test('스냅샷 — 서버 계약 검사를 통과하고 키가 계약 그대로다', () => {
  const app = loadApp();
  sampleData(app);
  const snap = plain(app.buildClaudeSnapshot());
  assert.equal(validateSnapshot(snap), null, '서버 모양 검사 통과');
  assert.deepEqual(Object.keys(snap).sort(), ['appVersion', 'body', 'cardio', 'catalog', 'equipment', 'muscleWeights', 'olderLastPerformed',
    'profile', 'schemaVersion', 'todayKst', 'uploadedAt', 'weekSets', 'workouts'].sort());
  assert.equal(snap.schemaVersion, 1);
  assert.equal(snap.todayKst, app.getTodayStr());
  assert.equal(snap.appVersion, 'health-app-' + app.APP_VERSION);
  assert.deepEqual(snap.profile, { age: 37, heightCm: 170, weightKg: 77.5 });
  assert.deepEqual(Object.keys(snap.workouts[0]).sort(), ['condition', 'date', 'durationMin', 'exercises', 'rpe', 'session', 'sessionName'].sort());
  assert.deepEqual(Object.keys(snap.workouts[0].exercises[0]).sort(), ['assist', 'name', 'sets']);
  assert.deepEqual(Object.keys(snap.workouts[0].exercises[0].sets[0]).sort(), ['reps', 'warmup', 'weight']);
  assert.deepEqual(Object.keys(snap.cardio[0]).sort(), ['date', 'mode', 'rpe', 'segments', 'totalSec']);
  assert.deepEqual(Object.keys(snap.cardio[0].segments[0]).sort(), ['incline', 'sec', 'speed', 'type']);
  assert.deepEqual(Object.keys(snap.body[0]).sort(), ['bodyFatPct', 'date', 'weightKg']);
  assert.deepEqual(Object.keys(snap.catalog).sort(), ['free', 'legs', 'pull', 'push', 'upper']);
});

test('스냅샷 — 계산값(추천·1RM·정체·부족 부위·목표 세트·볼륨·사이클)이 없다', () => {
  const app = loadApp();
  sampleData(app);
  const snap = plain(app.buildClaudeSnapshot());
  const BANNED = /1rm|onerm|e1rm|recommend|suggest|plateau|stall|weak|target|volume|cycle|phase|week|prog|deload|freq|goal/i;
  // 허용 예외(계약 5절 · docs/weekly-plan.md): 이번 주 실제 세트(weekSets)와 그것을 센 무게표(muscleWeights)는
  // 통째로, 운동 기록의 planWeek(끝난 세션 판정용 원자료)는 키 하나만. 그 밖의 금지는 그대로 막는다.
  const ALLOWED_SUBTREES = new Set(['weekSets', 'muscleWeights']);
  const ALLOWED_KEYS = new Set(['planWeek']);
  const keys = [];
  (function walk(v) {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === 'object') Object.keys(v).forEach((k) => {
      if (ALLOWED_SUBTREES.has(k)) return;
      if (!ALLOWED_KEYS.has(k)) keys.push(k);
      walk(v[k]);
    });
  })(snap);
  assert.deepEqual(keys.filter((k) => BANNED.test(k)), [], '계산값 키가 들어갔다');
  const text = JSON.stringify(snap);
  assert.ok(!/빌드|디로드|주차/.test(text), '사이클 정보가 새지 않는다');
});

test('스냅샷 — 56일 경계: 오늘-55일은 창 안, 오늘-56일은 창 밖', () => {
  const app = loadApp();
  sampleData(app);
  const snap = plain(app.buildClaudeSnapshot());
  const dates = snap.workouts.map((w) => w.date);
  assert.deepEqual(dates, [kstDaysAgo(app, 1), kstDaysAgo(app, 55)], '최신순 · 경계 안쪽만');
  assert.deepEqual(snap.cardio.map((c) => c.date), [kstDaysAgo(app, 2)]);
  // 체중: 창 안 전부 + 그 이전 마지막 1건
  assert.deepEqual(snap.body.map((b) => b.date), [kstDaysAgo(app, 0), kstDaysAgo(app, 10), kstDaysAgo(app, 70)]);
  assert.deepEqual(snap.body[0], { date: kstDaysAgo(app, 0), weightKg: 77.5, bodyFatPct: 17.5 });
});

test('스냅샷 — 원자료: 세트 전부·세션 RPE/컨디션·어시스트 표시·구형 기록', () => {
  const app = loadApp();
  sampleData(app);
  const snap = plain(app.buildClaudeSnapshot());
  const w = snap.workouts[0];
  assert.equal(w.session, 'push');
  assert.equal(w.sessionName, 'PUSH');
  assert.equal(w.durationMin, 62);
  assert.equal(w.rpe, 8);
  assert.equal(w.condition, 4);
  assert.deepEqual(w.exercises[0].sets, [{ weight: 60, reps: 8, warmup: false }, { weight: 55, reps: 10, warmup: false }]);
  assert.equal(w.exercises[0].assist, false);
  assert.equal(w.exercises[1].assist, true, '어시스트 종목 표시');
  // weights[]/reps[] 구형 기록도 세트로 되살린다
  assert.deepEqual(snap.workouts[1].exercises[0].sets, [{ weight: 120, reps: 10, warmup: false }, { weight: 120, reps: 10, warmup: false }]);
  assert.equal(snap.workouts[1].rpe, null, '컨디션 기록이 없으면 null');
  // 유산소 구간: 실제 속력 · 인터벌 경사 0
  assert.deepEqual(snap.cardio[0], { date: kstDaysAgo(app, 2), mode: 'interval', totalSec: 600, rpe: null,
    segments: [{ type: 'warmup', sec: 300, speed: 5.2, incline: 0 }, { type: 'run', sec: 300, speed: 8, incline: 0 }] });
});

test('스냅샷 — olderLastPerformed: 56일 안에 없는 종목만, 마지막 1회', () => {
  const app = loadApp();
  sampleData(app);
  const snap = plain(app.buildClaudeSnapshot());
  assert.deepEqual(snap.olderLastPerformed, [
    { name: '바벨 컬', date: kstDaysAgo(app, 56), assist: false, sets: [{ weight: 30, reps: 10, warmup: false }] },
  ], '머신 체스트 프레스는 창 안에 있어 빠지고, 바벨 컬은 가장 최근(56일 전) 1회만');
});

test('스냅샷 — 보유 장비·종목 목록: 별칭 제외·보유 장비 기준·세션 묶음', () => {
  const app = loadApp();
  const snap = plain(app.buildClaudeSnapshot());
  assert.ok(snap.equipment.includes('덤벨') && snap.equipment.includes('바벨'));
  assert.ok(!snap.equipment.includes('맨몸'), '맨몸은 장비가 아니다');
  assert.ok(!snap.equipment.includes('전용 카프 레이즈 머신'), '미보유 장비 제외');
  const c = snap.catalog;
  assert.ok(c.push.includes('머신 체스트 프레스') && !c.push.includes('체스트 프레스 머신'), '별칭 표기 제외');
  assert.ok(!c.free.includes('시티드 카프 레이즈'), '미보유 장비 종목 제외');
  assert.ok(c.pull.includes('어시스트 풀업') && !c.push.includes('어시스트 풀업'));
  assert.ok(c.legs.includes('레그 프레스'));
  c.upper.forEach((n) => assert.ok(c.push.includes(n) || c.pull.includes(n), 'UPPER = PUSH + PULL: ' + n));
  ['push', 'pull', 'legs', 'upper'].forEach((s) => c[s].forEach((n) => assert.ok(c.free.includes(n), 'FREE = 전체: ' + n)));
});

// ═══ 2. 백업 제외 ═══
test('백업 — 연결 코드·동기화 상태는 파일에 안 담기고, 복원해도 이 기기 값이 남는다', () => {
  const app = loadApp();
  app.localStorage.clear();
  app.storage.set(app.KEYS.SYNC_TOKEN, 'qa-token-0123456789abcdef');
  app.storage.set(app.KEYS.CLAUDE_SYNC, { lastUploadAt: '2026-09-27T00:00:00.000Z', lastUploadHash: 'abcd1234', lastImportedRoutineId: 'r1', lastImportedCardioId: null });
  app.storage.set(app.KEYS.WORKOUT_LOG, [{ id: 'w1', date: '2026-09-01' }]);
  const backup = app.buildBackupObject();
  assert.equal(backup.data.fitness_sync_token, undefined, '연결 코드가 백업에 들어갔다');
  assert.equal(backup.data.fitness_claude_sync, undefined, '동기화 상태가 백업에 들어갔다');

  // 다른 기기에서 만든 파일에 두 키를 억지로 넣어도 복원하지 않는다
  const evil = JSON.parse(JSON.stringify(backup));
  evil.data.fitness_sync_token = 'other-device-token-xxxxxxxx';
  evil.data.fitness_claude_sync = { lastUploadHash: 'zzz' };
  assert.equal(app.restoreFromBackup(JSON.stringify(evil)).ok, true);
  assert.equal(app.storage.get(app.KEYS.SYNC_TOKEN), 'qa-token-0123456789abcdef');
  assert.equal(app.storage.get(app.KEYS.CLAUDE_SYNC).lastUploadHash, 'abcd1234');
});

test('백업 — 삭제된 키(API 키·기억 노트·주간 리뷰)가 든 옛 백업도 복원된다', () => {
  const app = loadApp();
  app.localStorage.clear();
  const old = { app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z', data: {
    fitness_profile: { age: 40, height: 175, weight: 80, workoutFreq: 4 },
    fitness_workout_log: [{ id: 'a', date: '2026-07-30' }],
    fitness_api_key: 'sk-ant-old', fitness_coach_memory: [{ id: 'm', text: '메모' }],
    fitness_weekly_review: { weekId: '2026-W31' }, fitness_chat_signals: [{ x: 1 }],
  } };
  const res = app.restoreFromBackup(JSON.stringify(old));
  assert.equal(res.ok, true);
  assert.equal(res.summary.workouts, 1);
  ['fitness_api_key', 'fitness_coach_memory', 'fitness_weekly_review', 'fitness_chat_signals'].forEach((k) => {
    assert.equal(app.localStorage.getItem(k), null, k + ' 가 되살아났다');
  });
});

// ═══ 3. 전송 ═══
test('전송 — 연결 코드가 없으면 어떤 요청도 하지 않는다 (init 포함)', async () => {
  const app = loadApp();
  app.localStorage.removeItem('fitness_sync_token');
  const calls = fakeFetch(app, {});
  await app.uploadClaudeSnapshot();
  await app.uploadClaudeSnapshot({ force: true });
  await app.fetchClaudePlans();
  await app.runClaudeSync();
  app.init();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 0, 'fetch 가 불렸다: ' + calls.map((c) => c.url).join(', '));
});

test('전송 — fetch 가 없는 환경에서도 던지지 않는다', async () => {
  const app = loadApp();
  withToken(app);
  app.fetch = undefined;
  const r1 = await app.uploadClaudeSnapshot({ force: true });
  const r2 = await app.fetchClaudePlans();
  assert.equal(r1.ok, false);
  assert.equal(r2.ok, false);
});

test('전송 — Bearer 로 POST 하고, 내용이 같으면(uploadedAt 제외) 다시 보내지 않는다', async () => {
  const app = loadApp();
  sampleData(app);
  withToken(app);
  const calls = fakeFetch(app, { '/api/snapshot': () => ({ ok: true }) });

  const r1 = await app.uploadClaudeSnapshot();
  assert.equal(r1.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer qa-token-0123456789abcdef');
  assert.equal(validateSnapshot(JSON.parse(calls[0].init.body)), null);
  const st = app.getClaudeSyncState();
  assert.ok(st.lastUploadAt && st.lastUploadHash, '전송 시각·해시 기록');

  const r2 = await app.uploadClaudeSnapshot();
  assert.equal(r2.skipped, 'unchanged');
  assert.equal(calls.length, 1, '같은 내용인데 또 보냈다');

  const r3 = await app.uploadClaudeSnapshot({ force: true });
  assert.equal(r3.ok, true);
  assert.equal(calls.length, 2, '[지금 보내기](force)는 해시가 같아도 보낸다');

  app.state.data.bodyLog.push({ date: app.getTodayStr(), weight: 77.0, bodyFat: null });
  await app.uploadClaudeSnapshot();
  assert.equal(calls.length, 3, '기록이 바뀌면 보낸다');
});

test('전송 — 실패는 조용히: 401 이면 해시를 남기지 않는다', async () => {
  const app = loadApp();
  withToken(app);
  const calls = fakeFetch(app, { '/api/snapshot': () => ({ __status: 401, error: 'unauthorized' }) });
  const r = await app.uploadClaudeSnapshot();
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
  assert.equal(app.getClaudeSyncState().lastUploadHash, null);
  await app.uploadClaudeSnapshot();
  assert.equal(calls.length, 2, '실패한 뒤에는 다음 기회에 다시 보낸다');
});

test('전송 — 다시 보일 때(visibilitychange)는 60초에 한 번만', async () => {
  const app = loadApp();
  withToken(app);
  const calls = fakeFetch(app, { '/api/plan': () => ({ week: null, cardio: null }) });
  app.document.visibilityState = 'visible';
  const doc = { visibilityState: 'visible' };
  app.document = doc;
  await app.runClaudeSync();
  const after = calls.length;
  app.claudeSyncOnVisible();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, after, '60초 안에 다시 동기화했다');
});

// ═══ 4. 계획 받기 ═══
function routinePlan(app, over) {
  return Object.assign({
    id: 'r-1', createdAt: new Date().toISOString(), date: app.getTodayStr(), session: 'push', title: '가슴 상부 위주', note: '',
    exercises: [
      { name: '머신 체스트 프레스', note: '', sets: [
        { weight: 30, reps: '8', warmup: true, restSec: 60 },
        { weight: 45, reps: '5', warmup: true, restSec: 90 },
        { weight: 60, reps: '8', warmup: false, restSec: 150 },
        { weight: 55, reps: '10', warmup: false, restSec: 120 },
        { weight: 55, reps: '10', warmup: false, restSec: 120 }] },
      { name: '덤벨 벤치 프레스', note: '', sets: [
        { weight: 21, reps: '8-10', warmup: false, restSec: 90 },
        { weight: 21, reps: '8-10', warmup: false, restSec: null }] },
      { name: '어시스트 풀업', note: '', sets: [{ weight: 30, reps: '8', warmup: false, restSec: 0 }] },
    ],
  }, over || {});
}

function cardioPlan(app, over) {
  return Object.assign({
    id: 'c-1', createdAt: new Date().toISOString(), date: app.getTodayStr(), mode: 'walk', title: '경사 걷기', note: '',
    segments: [
      { type: 'warmup', sec: 300, speed: 4.5, incline: 0 },
      { type: 'walk', sec: 1380, speed: 5, incline: 8.3 },
      { type: 'cooldown', sec: 120, speed: 4.5, incline: 0 }],
  }, over || {});
}

test('계획 받기 — 유산소는 오늘 것이고 가져온 적 없는 id 만 state 에 둔다', async () => {
  const app = loadApp();
  withToken(app);
  let plans = { week: null, cardio: cardioPlan(app) };
  const calls = fakeFetch(app, { '/api/plan': () => plans });
  await app.fetchClaudePlans();
  assert.equal(calls[0].init.headers.Authorization, 'Bearer qa-token-0123456789abcdef');
  assert.equal(app.state.claudeCardio.id, 'c-1');

  // 오늘 날짜가 아니면 무시
  plans = { week: null, cardio: cardioPlan(app, { date: kstDaysAgo(app, 1) }) };
  await app.fetchClaudePlans();
  assert.equal(app.state.claudeCardio, null);

  // 이미 가져온 id 면 무시
  app.setClaudeSyncState({ lastImportedCardioId: 'c-1' });
  plans = { week: null, cardio: cardioPlan(app) };
  await app.fetchClaudePlans();
  assert.equal(app.state.claudeCardio, null);

  // 새 id 면 다시 뜬다
  plans = { week: null, cardio: cardioPlan(app, { id: 'c-2' }) };
  await app.fetchClaudePlans();
  assert.equal(app.state.claudeCardio.id, 'c-2');
});

// ═══ 5. 주간 세션 가져오기 · 2단계 ═══
// 옛 '오늘 루틴'(routinePlan) 모양의 종목을 이번 주 계획의 세션 하나('PUSH')로 싣는다.
const SESSION_REV = '2026-09-21T00:00:00.000Z';
function weekFromRoutine(app, plan, over) {
  const r = plan || routinePlan(app);
  return Object.assign({
    id: 'wk-1', createdAt: SESSION_REV, updatedAt: SESSION_REV,
    weekStart: app.getWeekStartStr(app.getTodayStr()), days: 3, deload: false, note: '', targets: {},
    sessions: [{ label: 'PUSH', type: 'push', note: r.note, updatedAt: SESSION_REV, exercises: r.exercises }],
  }, over || {});
}
function importRoutine(app, plan) {
  app.applyClaudePlans({ week: weekFromRoutine(app, plan), cardio: null });
  app.state.currentTab = 'workout';
  app.state.workoutWizardStep = 1;
}

test('주간 세션 가져오기 — 카드 → 2단계(받은 세트 그대로), 마법사 저장', () => {
  const app = loadApp();
  app.state.currentTab = 'workout';
  app.state.workoutWizardStep = 1;
  assert.ok(!app.renderWorkout().includes('openWeekSession('), '계획이 없으면 주간 화면이 없다');

  importRoutine(app);
  const step1 = app.renderWorkout();
  assert.ok(step1.includes('openWeekSession(state.weekPlan.sessions[0].label)'), '세션 카드');
  assert.ok(step1.includes('<span class="num">3</span>종목') && step1.includes('본 세트<span class="num">6</span>'), '카드 숫자 줄: 종목 수 · 워밍업 뺀 세트 수');
  assert.ok(!step1.includes('body-part-grid'), '계획이 있으면 부위 카드는 기본 루틴 뒤로');

  app.openWeekSession('PUSH');
  assert.equal(app.state.workoutWizardStep, 2);
  assert.equal(app.state.selectedBodyPart, 'push');
  const r = plain(app.state.generatedRoutine);
  assert.equal(r.source, 'claude');
  assert.equal(r.bodyPart, 'push');
  assert.equal(r.headline, 'PUSH');
  assert.equal(r.planWeek, app.getWeekStartStr(app.getTodayStr()));
  assert.equal(r.planLabel, 'PUSH');
  assert.equal(r.planType, 'push');
  assert.deepEqual(r.exercises[0].claudeSets[2], { weight: 60, reps: '8', warmup: false, restSec: 150 });
  assert.equal(app.storage.get(app.KEYS.WORKOUT_WIZARD).generatedRoutine.source, 'claude', '마법사 저장');
  assert.ok(app.state.weekPlan, '열어도 계획은 그대로 남는다(한 주 동안 쓴다)');
});

test('2단계 — Claude 종목 줄은 이름 + 세트 요약, 헤더 합계는 작업 세트에서', () => {
  const app = loadApp();
  importRoutine(app);
  app.openWeekSession('PUSH');
  const html = app.renderWorkoutStep2();
  assert.ok(html.includes('60kg × 8회 × 1세트, 55kg × 10회 × 2세트'), '처방 줄(연속 같은 값은 묶어 N세트)');
  assert.ok(html.includes('워밍업 2세트 · 휴식 2분 30초'), '워밍업이 있으면 휴식은 둘째 줄');
  // 2026-11-29 사용자 결정 6: Claude 계획 무게는 장비 단위로 맞추지 않는다(옛 기대 21 → 22)
  assert.ok(html.includes('21kg × 8~10회 × 2세트 · 휴식 1분 30초'), '범위 반복은 물결로 · 무게는 Claude 가 적은 그대로(21) · 휴식은 같은 줄');
  assert.ok(html.includes('보조 30kg × 8회'), '어시스트는 보조');
  assert.ok(html.includes('<span class="num">3</span>종목') && html.includes('본 세트<span class="num">6</span>'), '헤더: 3종목 · 작업 세트 6');
  assert.ok(!html.includes('undefined'), '없는 값(예상 시간)을 적지 않는다');
  assert.ok(html.includes("openExerciseEdit('preview', 0)"));
});

test('편집 시트 — Claude 종목: 무게(작업 세트 일괄·장비 단위)·반복·세트 수·빼기·바꾸기', () => {
  const app = loadApp();
  importRoutine(app);
  app.openWeekSession('PUSH');
  const ex = () => app.state.generatedRoutine.exercises[0];
  app.openExerciseEdit('preview', 0);
  let sheet = app.buildExerciseEditSheetHtml();
  assert.ok(sheet.includes('목표 반복') && sheet.includes('세트'));
  assert.ok(!sheet.includes('쉬는시간'), 'Claude 종목은 세트별 휴식이라 한 값 스테퍼가 없다');

  // 무게 +5: 작업 세트 전부 같은 폭, 워밍업 그대로
  app.adjustExerciseEdit('weight', 5);
  assert.deepEqual(ex().claudeSets.map((s) => s.weight), [30, 45, 65, 60, 60]);
  // 반복 +1: 작업 세트 전부
  app.adjustExerciseEdit('reps', 1);
  assert.deepEqual(ex().claudeSets.map((s) => s.reps), ['8', '5', '9', '11', '11']);
  // 세트 +1: 마지막 작업 세트 복제
  app.adjustExerciseEdit('sets', 1);
  assert.equal(ex().claudeSets.length, 6);
  assert.deepEqual(plain(ex().claudeSets[5]), { weight: 60, reps: '11', warmup: false, restSec: 120 });
  // 세트 −1 을 여러 번: 최소 1 작업 세트
  for (let i = 0; i < 6; i++) app.adjustExerciseEdit('sets', -1);
  assert.equal(ex().claudeSets.filter((s) => !s.warmup).length, 1);
  assert.equal(ex().claudeSets.filter((s) => s.warmup).length, 2, '워밍업은 세트 수 조절에서 빠진다');
  // 요약·헤더가 편집을 따라온다
  const html = app.renderWorkoutStep2();
  assert.ok(html.includes('65kg × 9회 × 1세트') && html.includes('워밍업 2세트'), '처방이 편집을 따라온다');
  assert.ok(html.includes('본 세트<span class="num">4</span>'), '헤더 합계가 편집을 따라온다');
  assert.equal(app.storage.get(app.KEYS.WORKOUT_WIZARD).generatedRoutine.exercises[0].claudeSets.length, 3, '편집이 저장된다');

  // 덤벨은 2kg 단위, 범위 반복은 폭을 지킨 채 이동
  app.state.exerciseEdit = null;
  app.openExerciseEdit('preview', 1);
  app.adjustExerciseEdit('weight', 2);
  // 2026-11-29 사용자 결정 6: 손 편집 ± 는 정확히 더한다(옛 기대 23 → 24 스냅)
  assert.deepEqual(app.state.generatedRoutine.exercises[1].claudeSets.map((s) => s.weight), [23, 23], '21+2=23 그대로');
  app.adjustExerciseEdit('reps', -1);
  assert.deepEqual(app.state.generatedRoutine.exercises[1].claudeSets.map((s) => s.reps), ['7-9', '7-9']);

  // 바꾸기: 세트는 그대로, 이름만
  const before = plain(app.state.generatedRoutine.exercises[1].claudeSets);
  app.exerciseEditSwap();
  app.swapCurrentExercise('덤벨 인클라인 벤치 프레스');
  assert.equal(app.state.generatedRoutine.exercises[1].name, '덤벨 인클라인 벤치 프레스');
  assert.deepEqual(plain(app.state.generatedRoutine.exercises[1].claudeSets), before);

  // 빼기
  app.showConfirm = (m, ok) => ok();
  app.openExerciseEdit('preview', 2);
  app.exerciseEditRemove();
  assert.equal(app.state.generatedRoutine.exercises.length, 2);
});

// ═══ 6. 실행 ═══
test('Claude 세트 그대로 실행 — 무게는 장비 단위 스냅만, 반복·워밍업·세트별 휴식 그대로', () => {
  const app = loadApp();
  importRoutine(app);
  app.openWeekSession('PUSH');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  assert.equal(s.source, 'claude');
  const ex0 = s.exercises[0];
  assert.deepEqual(plain(ex0.sets.map((st) => [st.weight, st.reps, st.isWarmup, st.rest])),
    [[30, 8, true, 60], [45, 5, true, 90], [60, 8, false, 150], [55, 10, false, 120], [55, 10, false, 120]]);
  assert.equal(ex0.scheme, 'straight');
  const ex1 = s.exercises[1];
  // 2026-11-29 사용자 결정 6: Claude 계획 무게는 반올림하지 않는다(옛 기대 21 → 22)
  assert.deepEqual(plain(ex1.sets.map((st) => [st.weight, st.reps, st.repsMin, st.repsMax])), [[21, 8, 8, 10], [21, 8, 8, 10]], '21kg 덤벨 그대로');
  assert.equal(ex1.targetReps, '8-10');
  assert.equal(ex1.sets[1].rest, undefined, 'restSec null 은 비워 둔다');
  assert.equal(s.exercises[2].sets[0].weight, 30, '어시스트 보조 무게 그대로');
  assert.ok(s.exercises.every((e) => e.supersetWith === undefined), '슈퍼세트 자동 제안 없음');
  // 세션 화면: 범위 목표를 그대로 적는다
  app.state.activeSession.warmup = null;
  app.state.activeSession.currentExerciseIdx = 1;
  assert.ok(app.renderWorkoutSession().includes('8~10'));
});

test('Claude 세션 — 자동 조정 꺼짐: 탑세트 미달 백오프 감량 없음 · 미달 +30초 없음 · 휴식은 세트 값', () => {
  const app = loadApp();
  importRoutine(app);
  app.openWeekSession('PUSH');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  s.warmup = null;
  const ex = s.exercises[0];
  // 목표 8회 작업 세트를 3회로 끝냄 → 휴식은 세트에 적힌 150초 그대로 (+30 없음)
  app.state.editingSet = { exerciseIdx: 0, setIdx: 2 };
  ex.sets[2].reps = 3;
  app.completeSet();
  assert.equal(app.state.restTimer.duration, 150);
  app.state.restTimer = null;

  // 손으로 탑+백오프 모양을 만들어도 Claude 세션에서는 백오프를 자동으로 깎지 않는다
  ex.scheme = 'top_backoff';
  ex.sets[3].role = 'top'; ex.sets[3].repsTarget = 10;
  ex.sets[4].role = 'backoff';
  const backoffBefore = ex.sets[4].weight;
  app.state.editingSet = { exerciseIdx: 0, setIdx: 3 };
  ex.sets[3].reps = 4;
  app.completeSet();
  assert.equal(ex.sets[4].weight, backoffBefore, 'Claude 세션에서 백오프가 자동으로 깎였다');
  assert.equal(app.state.restTimer.duration, 120);

  // 대조군: 같은 조작을 기본 세션에서 하면 +30초가 붙는다(자가조절이 살아 있음)
  const b = loadApp();
  b.selectBodyPart('push');
  b.startGeneratedRoutine();
  const bs = b.state.activeSession;
  bs.warmup = null;
  const bex = bs.exercises.find((e) => e.sets.some((st) => !st.isWarmup && st.role !== 'top' && st.role !== 'drop'));
  const bi = bs.exercises.indexOf(bex);
  const si = bex.sets.findIndex((st) => !st.isWarmup && st.role !== 'top' && st.role !== 'drop');
  const base = b.baseRestSec(bex, bex.sets[si]);
  b.state.editingSet = { exerciseIdx: bi, setIdx: si };
  bex.sets[si].reps = 1;
  b.completeSet();
  assert.equal(b.state.restTimer.duration, Math.min(b.REST_MAX_SEC, base + b.REST_AUTOREG_BONUS_SEC), '대조군: 기본 세션은 +30초');
});

test('기본 틀 경로 — claudeSets 가 없으면 예전과 같은 세션을 만든다 (source 없음 · 엔진 세트 · 슈퍼세트 제안)', () => {
  const app = loadApp();
  app.selectBodyPart('pull');
  const routine = plain(app.state.generatedRoutine);
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  assert.equal('source' in s, false, '기본 틀 세션에 source 가 붙었다');
  // 기대값: 같은 엔진 호출로 직접 만든 세트
  const expected = routine.exercises.map((ex) => {
    const plan = app.getSessionSetPlan(ex.name, ex.weight, ex.reps || '8-12', app.routinePlanOpts(ex, { warmup: !!ex.isMain }));
    return { name: ex.name, sets: plain(plan.sets), scheme: plan.scheme, targetReps: app.repRangeToStr(plan.repRange) };
  });
  const expectedEx = expected.map((e) => ({ name: e.name, sets: e.sets, scheme: e.scheme, targetReps: e.targetReps }));
  app.applySupersetSuggestions(expectedEx);
  assert.deepEqual(plain(s.exercises.map((e) => ({ name: e.name, sets: e.sets, scheme: e.scheme, targetReps: e.targetReps, supersetWith: e.supersetWith }))),
    plain(expectedEx.map((e) => ({ name: e.name, sets: e.sets, scheme: e.scheme, targetReps: e.targetReps, supersetWith: e.supersetWith }))));
  assert.equal(s.isGenerated, true);
});

// ═══ 7. 유산소 가져오기 ═══
test('유산소 가져오기 — 러닝 탭 한 줄 → 모양만 맞춰 미리보기', () => {
  const app = loadApp();
  app.state.currentTab = 'running';
  assert.ok(!app.renderRunning().includes('openClaudeCardio()'));
  app.applyClaudePlans({ week: null, cardio: cardioPlan(app) });
  const html = app.renderRunning();
  assert.ok(html.includes('Claude 유산소 · 경사 걷기 30분'), '줄 글자: 모드·총 분');
  app.openClaudeCardio();
  const c = app.state.cardio;
  assert.equal(c.mode, 'walk');
  assert.equal(c.phase, 'preview');
  assert.equal(app.state.claudeCardio, null);
  assert.equal(app.getClaudeSyncState().lastImportedCardioId, 'c-1');
  assert.deepEqual(plain(c.plan.segments.map((s) => [s.type, s.startSec, s.endSec, s.speed, s.incline])),
    [['warmup', 0, 300, 4.5, 0], ['walk', 300, 1680, 5, 8.5], ['cooldown', 1680, 1800, 4.5, 0]], '경사는 0.5 격자로만 정리');
  assert.equal(c.plan.totalSec, 1800);
  assert.ok(app.renderRunning().includes('startCardio()'), '이후 시작 흐름은 기존 그대로');

  // 인터벌은 경사 없이
  const b = loadApp();
  b.applyClaudePlans({ week: null, cardio: cardioPlan(b, { id: 'c-2', mode: 'interval', segments: [
    { type: 'warmup', sec: 300, speed: 5, incline: 0 }, { type: 'run', sec: 60, speed: 8, incline: 0 }, { type: 'walk', sec: 120, speed: 5.5, incline: 0 }] }) });
  b.openClaudeCardio();
  assert.equal(b.state.cardio.mode, 'interval');
  assert.equal(b.state.cardio.plan.segments[1].incline, undefined);
  assert.equal(b.state.cardio.plan.totalSec, 480);
});

// ═══ 8. 더보기 > Claude 연결 ═══
test('연결 코드 — 커넥터 주소 전체를 붙여도 /api/mcp/ 뒤 조각만', () => {
  const app = loadApp();
  assert.equal(app.extractSyncToken('https://fitness.vercel.app/api/mcp/abcDEF0123456789xyz'), 'abcDEF0123456789xyz');
  assert.equal(app.extractSyncToken('  https://x.app/api/mcp/tok_123/?a=1#f  '), 'tok_123');
  assert.equal(app.extractSyncToken('qa-token-0123456789abcdef'), 'qa-token-0123456789abcdef');
  assert.equal(app.extractSyncToken('  qa-token  '), 'qa-token');
  assert.equal(app.extractSyncToken(''), '');

  app.openClaudeSyncSheet();
  app.updateClaudeSyncInput('https://fitness.vercel.app/api/mcp/abcDEF0123456789xyz');
  app.saveClaudeSyncToken();
  assert.equal(app.storage.get(app.KEYS.SYNC_TOKEN), 'abcDEF0123456789xyz');
});

test('Claude 연결 시트 — 더보기 줄 · 가림 입력 · 저장·지금 보내기 · 마지막 전송 한 줄 · 등록 6곳', () => {
  const app = loadApp();
  app.state.currentTab = 'more';
  const more = app.renderMore();
  assert.ok(more.includes('Claude 연결') && more.includes('openClaudeSyncSheet()'));
  assert.ok(!more.includes('API 키'), '옛 API 키 줄이 남아 있다');

  app.openClaudeSyncSheet();
  const sheet = app.renderClaudeSyncSheet();
  assert.ok(/<input type="password"[^>]*id="claude-sync-input"/.test(sheet), '코드 칸은 가려진다');
  assert.ok(sheet.includes('saveClaudeSyncToken()') && sheet.includes('sendClaudeSnapshotNow()'));
  assert.ok(sheet.includes('아직 보낸 적 없어요'));
  app.setClaudeSyncState({ lastUploadAt: '2026-09-27T03:05:00.000Z' });
  assert.ok(app.renderClaudeSyncSheet().includes('마지막 전송 · 2026.09.27 12:05'), 'KST 로 적는다');

  // 속성 탈출 불가
  app.state.claudeSyncInput = '" autofocus onfocus=eeek() x="';
  assert.ok(!app.renderClaudeSyncSheet().includes('" autofocus'), '입력값이 속성을 탈출한다');

  // 등록: getTopLayer · navBack · 스와이프 가드 · 세션 종료 정리 · render 꼬리
  assert.equal(app.getTopLayer(), 'claudeSync');
  app.setTimeout = (fn) => { fn(); return 0; };
  app.navBack();
  assert.equal(app.state.claudeSyncSheetOpen, false, '뒤로가기가 시트를 닫는다');
  const src = readScreensSource();
  const handler = src.slice(src.indexOf("document.addEventListener('touchend'"));
  assert.ok(handler.slice(0, handler.indexOf('var touch = e.changedTouches[0]')).includes('if (state.claudeSyncSheetOpen) return;'), '스와이프 가드');
  const renderSrc = src.slice(src.indexOf('function render()'), src.indexOf('function renderResetConfirm()'));
  assert.ok(renderSrc.includes('renderClaudeSyncSheet()'), 'render 꼬리');
  assert.equal((src.match(/state\.claudeSyncSheetOpen = false;/g) || []).length >= 3, true, '세션 종료 정리(취소·완료) + 닫기');
});

test('지금 보내기 — 토스트 없이 시트 안에서: 코드 없음·실패는 안내 한 줄(warn+info), 성공은 마지막 전송 줄 갱신 (결정 14)', async () => {
  const app = loadApp();
  app.localStorage.removeItem('fitness_sync_token');
  const toasts = [];
  app.showToast = (m, err) => toasts.push([m, !!err]);
  let fail = false;
  const calls = fakeFetch(app, { '/api/snapshot': () => (fail ? { __status: 500 } : { ok: true }) });
  const tick = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
  const warnLine = (html, msg) => {
    const m = html.match(/<p class="([^"]*)" style="color:var\(--warn\);">(.*?)<\/p>/);
    return !!m && m[2].includes(app.icon('info', 13)) && m[2].includes(msg);
  };
  app.openClaudeSyncSheet();

  app.sendClaudeSnapshotNow();
  await tick();
  assert.equal(calls.length, 0);
  assert.deepEqual(toasts, [], '코드가 없어도 토스트는 없다');
  let sheet = app.renderClaudeSyncSheet();
  assert.ok(warnLine(sheet, '연결 코드를 먼저 저장해 주세요'), '시트 안 안내 한 줄');
  assert.ok(!sheet.includes('아직 보낸 적 없어요'), '안내는 마지막 전송 줄 자리에 뜬다');

  withToken(app);
  app.setClaudeSyncState({ lastUploadAt: '2026-09-27T03:05:00.000Z', lastUploadHash: app.claudeSnapshotHash(app.buildClaudeSnapshot()) });
  app.sendClaudeSnapshotNow();
  await tick();
  const snaps = () => calls.filter((c) => c.url === '/api/snapshot').length;
  assert.equal(snaps(), 1, '해시가 같아도 [지금 보내기]는 보낸다');
  assert.equal(calls.filter((c) => c.url === '/api/backup').length, 1, '서버 백업도 함께 보낸다(고침 A)');
  assert.deepEqual(toasts, [], '성공해도 토스트는 없다');
  const at = app.getClaudeSyncState().lastUploadAt;
  assert.notEqual(at, '2026-09-27T03:05:00.000Z');
  sheet = app.renderClaudeSyncSheet();
  assert.ok(sheet.includes('마지막 전송 · ' + app.claudeFmtUploadAt(at)), '마지막 전송 줄이 새 시각');
  assert.ok(!sheet.includes('var(--warn)'), '성공하면 안내 줄은 사라진다');

  fail = true;
  app.sendClaudeSnapshotNow();
  await tick();
  assert.equal(snaps(), 2);
  assert.deepEqual(toasts, [], '실패해도 토스트는 없다');
  sheet = app.renderClaudeSyncSheet();
  assert.ok(warnLine(sheet, '보내지 못했어요. 연결 코드를 확인해 주세요'), '실패 안내 한 줄');
  assert.ok(!sheet.includes('마지막 전송 · '), '안내는 마지막 전송 줄 자리에 뜬다');

  // 다시 열면 안내는 지워지고 마지막 전송 줄로 돌아온다
  app.setTimeout = (fn) => { fn(); return 0; };
  app.closeClaudeSyncSheet();
  app.openClaudeSyncSheet();
  assert.ok(app.renderClaudeSyncSheet().includes('마지막 전송 · ' + app.claudeFmtUploadAt(at)));
});

test('저장 — 코드를 저장하면 시트를 닫고 토스트 (결정 14)', () => {
  const app = loadApp();
  const toasts = [];
  app.showToast = (m, err) => toasts.push([m, !!err]);
  app.setTimeout = (fn) => { fn(); return 0; };
  app.openClaudeSyncSheet();
  app.updateClaudeSyncInput('https://fitness.vercel.app/api/mcp/abcDEF0123456789xyz');
  app.saveClaudeSyncToken();
  assert.equal(app.storage.get(app.KEYS.SYNC_TOKEN), 'abcDEF0123456789xyz');
  assert.equal(app.state.claudeSyncSheetOpen, false, '시트가 닫힌다');
  assert.deepEqual(toasts, [['연결 코드를 저장했어요', false]]);
});

// ═══ 9. 서비스워커 · 문구 규칙 ═══
test('서비스워커 — 모든 호스트의 /api/ 는 가로채지 않는다, 캐시 버전 = 앱 버전', () => {
  const sw = fs.readFileSync(path.join(DIR, '..', 'service-worker.js'), 'utf8');
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  const bypass = sw.indexOf("url.pathname.startsWith('/api/')");
  assert.ok(bypass > sw.indexOf("event.request.method !== 'GET'") && bypass < sw.indexOf('event.respondWith'), 'respondWith 전에 빠진다');
  const app = loadApp();
  const v = sw.match(/CACHE_VERSION = '([^']+)'/)[1];
  assert.equal(v, 'health-app-' + app.APP_VERSION, 'APP_VERSION 과 CACHE_VERSION 이 어긋났다');
});

test('디자인 규칙 — js/ai.js 문구도 화면 규칙을 지킨다 (이모지·색·해요체·느낌표·40자)', () => {
  const src = fs.readFileSync(path.join(DIR, '..', 'js', 'ai.js'), 'utf8');
  const lines = src.split('\n').filter((l) => !l.trim().startsWith('//'));
  assert.deepEqual(lines.filter((l) => /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u.test(l)), [], '이모지');
  assert.deepEqual(lines.filter((l) => /#[0-9a-fA-F]{6}\b/.test(l)), [], '색 직접 표기');
  const strs = [];
  lines.forEach((l) => {
    const singles = l.match(/'(?:[^'\\]|\\.)*'/g) || [];
    // 큰따옴표 문자열도 같은 규칙 — 작은따옴표 문자열(HTML 속성의 " 포함)을 걷어 낸 나머지에서 찾는다.
    const doubles = l.replace(/'(?:[^'\\]|\\.)*'/g, "''").match(/"(?:[^"\\]|\\.)*"/g) || [];
    singles.concat(doubles).forEach((q) => { if (/[가-힣]/.test(q)) strs.push(q.slice(1, -1)); });
  });
  assert.ok(strs.length > 5, '문자열을 못 모았다');
  strs.forEach((s) => {
    assert.ok(!/(합니다|됩니다|입니다|습니다)/.test(s), '합니다체: ' + s);
    assert.ok(!/[가-힣][^A-Za-z<>]{0,4}!/.test(s), '느낌표: ' + s);
    assert.ok(!/[\u2014\u2013]/.test(s), '줄표(— –): ' + s);
    assert.ok([...s].length <= 40, '40자 초과: ' + s);
  });
});

test('디자인 규칙 — js/ai.js 도 11px 하한 · CSS 에 있는 클래스만 · class 속성 백슬래시 금지', () => {
  const src = fs.readFileSync(path.join(DIR, '..', 'js', 'ai.js'), 'utf8');
  const lines = src.split('\n').filter((l) => !l.trim().startsWith('//'));
  // 11px 하한 — 단위 첨자 예외는 screens.js 몫이라 ai.js 에는 10px 이하가 하나도 없어야 한다.
  lines.forEach((l) => {
    for (const m of l.matchAll(/text-\[(\d+)px\]|font-size:\s*(\d+)px/g)) {
      assert.ok(Number(m[1] || m[2]) >= 11, '11px 미만 글씨: ' + l.trim().slice(0, 80));
    }
  });
  const css = readAppCss().replace(/\/\*[\s\S]*?\*\//g, '');
  const defined = new Set();
  for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) {
    if (selector.includes('@')) continue;
    for (const m of selector.matchAll(/\.((?:[\w-]|\\.)+)/g)) defined.add(m[1].replace(/\\(.)/g, '$1'));
  }
  lines.forEach((l) => {
    for (const m of l.matchAll(/class=\\?(["'])(.*?)\\?\1/g)) {
      let value = m[2];
      assert.ok(!value.includes('\\'), 'class 속성에 백슬래시: ' + l.trim().slice(0, 80));
      // `class="a b' + x + '"` 처럼 문자열이 끊기면 끊긴 앞까지만, 반쪽 토큰은 버린다.
      const cut = value.search(/['"]/);
      if (cut !== -1) {
        value = value.slice(0, cut);
        if (!/\s$/.test(value)) value = value.replace(/\S+$/, '');
      }
      value.split(/\s+/).filter(Boolean).forEach((cls) => {
        assert.ok(defined.has(cls), 'CSS 에 없는 클래스: ' + cls);
      });
    }
  });
});

// ═══ 10. 시점 ═══
test('시점 — 코드가 있으면 init() 끝에서 보내고(POST) 받아 온다(GET)', async () => {
  const app = loadApp();
  withToken(app);
  const calls = fakeFetch(app, { '/api/plan': () => ({ week: null, cardio: null }) });
  app.init();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.map((c) => [c.url, c.init.method]), [['/api/snapshot', 'POST'], ['/api/plan', 'GET']]);
});

test('시점 — 운동 완료·유산소 저장 뒤에는 보내기만 한다 (계획 요청 없음)', async () => {
  const app = loadApp();
  withToken(app);
  const calls = fakeFetch(app, { '/api/snapshot': () => ({ ok: true }), '/api/backup': () => ({ ok: true }) });

  // 운동 완료
  app.selectBodyPart('push');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  s.warmup = null;
  const ex = s.exercises[0];
  const si = ex.sets.findIndex((st) => !st.isWarmup);
  ex.sets[si].completed = true;
  app.finalizeSession();
  await new Promise((r) => setImmediate(r));
  // 2026-11-29: 운동 완료 뒤에도 서버 백업(/api/backup POST, 하루 한 번)을 보낸다(finalizeSession → uploadServerBackup)
  assert.deepEqual(calls.map((c) => [c.url, c.init.method]), [['/api/snapshot', 'POST'], ['/api/backup', 'POST']], '운동 완료 뒤');
  assert.ok(JSON.parse(calls[0].init.body).workouts.length >= 1, '방금 끝낸 운동이 스냅샷에 들어간다');

  // 유산소 저장
  app.saveCardioSession({ id: 'c_now', date: app.getTodayStr(), mode: 'walk', totalSec: 600, completed: true, rpe: null,
    segments: [{ type: 'walk', sec: 600, targetSpeed: 5, actualSpeed: 5, incline: 6 }] });
  await new Promise((r) => setImmediate(r));
  // 2026-11-29: 서버 백업은 하루 한 번이라 같은 날 운동 완료 때 이미 보냈다 → 유산소 뒤엔 스냅샷만, 계획 요청(/api/plan)은 여전히 없다
  assert.deepEqual(calls.map((c) => c.url), ['/api/snapshot', '/api/backup', '/api/snapshot'], '유산소 저장 뒤');
  assert.equal(JSON.parse(calls[2].init.body).cardio[0].date, app.getTodayStr());
});

test('시점 — 다시 보일 때: 60초가 지나면 동기화하고, 숨은 상태에서는 하지 않는다', async () => {
  const app = loadApp();
  withToken(app);
  const calls = fakeFetch(app, { '/api/plan': () => ({ week: null, cardio: null }) });
  app.document = { visibilityState: 'hidden' };
  app._claudeLastSyncAt = 0;
  app.claudeSyncOnVisible();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 0, '숨은 상태에서 동기화했다');

  app.document = { visibilityState: 'visible' };
  app._claudeLastSyncAt = Date.now() - 61000;
  app.claudeSyncOnVisible();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.map((c) => c.url), ['/api/snapshot', '/api/plan']);
});

test('Claude 세션 — 세트를 다시 짜도(rebuildPendingSets) 자동 디로드를 하지 않는다', () => {
  // 같은 모양(탑 3회 미달 + 남은 백오프 2)을 기본 세션과 Claude 세션에서 다시 짜서 비교한다.
  function setup(claude) {
    const app = loadApp();
    app.storage.set(app.KEYS.SET_SCHEMES, { '머신 체스트 프레스': 'top_backoff' });
    app.selectBodyPart('push');
    app.startGeneratedRoutine();
    const s = app.state.activeSession;
    s.warmup = null;
    if (claude) s.source = 'claude';
    const ex = s.exercises.find((e) => e.name === '머신 체스트 프레스');
    ex.scheme = 'top_backoff';
    ex.sets = [
      { weight: 60, reps: 3, repsTarget: 8, isWarmup: false, completed: true, role: 'top' },
      { weight: 55, reps: 10, repsTarget: 10, isWarmup: false, completed: false, role: 'backoff' },
      { weight: 55, reps: 10, repsTarget: 10, isWarmup: false, completed: false, role: 'backoff' }];
    app.rebuildPendingSets(ex, { baseWeight: 60 });
    return plain(ex.sets.filter((st) => !st.completed).map((st) => [st.weight, !!st.autoDeloaded]));
  }
  assert.deepEqual(setup(false), [[50, true], [50, true]], '대조군: 기본 세션은 백오프를 한 칸 낮춘다');
  assert.deepEqual(setup(true), [[55, false], [55, false]], 'Claude 세션은 자동 디로드 없음');
});

// ═══ 7. Claude 세션 편집 — 남은 세트만 손댄다 (설계서 결정 5 · 편집 시트 규칙) ═══
function startClaudeSession(app) {
  importRoutine(app);
  app.openWeekSession('PUSH');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  s.warmup = null;
  return s;
}
const setRows = (ex) => plain(ex.sets.map((st) => [st.weight, st.reps, st.isWarmup, st.rest === undefined ? null : st.rest, !!st.completed]));

test('Claude 세션 편집 — 세트 +1 복제 · 무게 같은 폭 · 반복 전부 · −1 삭제, 워밍업·세트법·휴식 재계산 없음', () => {
  const app = loadApp();
  const s = startClaudeSession(app);
  const ex = s.exercises[0];
  app.state.editingSet = { exerciseIdx: 0, setIdx: 2 };   // 첫 작업 세트(60×8)를 끝낸다
  app.completeSet();
  app.state.restTimer = null;
  const done = plain(ex.sets[2]);
  app.openExerciseEdit('session', 0);

  app.adjustExerciseEdit('sets', 1);
  assert.deepEqual(setRows(ex), [[30, 8, true, 60, false], [45, 5, true, 90, false], [60, 8, false, 150, true],
    [55, 10, false, 120, false], [55, 10, false, 120, false], [55, 10, false, 120, false]], '세트 +1 = 마지막 작업 세트 복제');

  app.adjustExerciseEdit('weight', 5);
  assert.deepEqual(setRows(ex).map((r) => r[0]), [30, 45, 60, 60, 60, 60], '무게 + = 미완료 작업 세트만 같은 폭');

  app.adjustExerciseEdit('reps', 1);
  assert.deepEqual(setRows(ex).map((r) => r[1]), [8, 5, 8, 11, 11, 11], '반복 = 미완료 작업 세트 전부');

  app.adjustExerciseEdit('sets', -1);
  assert.deepEqual(setRows(ex), [[30, 8, true, 60, false], [45, 5, true, 90, false], [60, 8, false, 150, true],
    [60, 11, false, 120, false], [60, 11, false, 120, false]], '세트 −1 = 마지막 미완료 작업 세트 삭제');
  for (let i = 0; i < 5; i++) app.adjustExerciseEdit('sets', -1);
  assert.equal(ex.sets.filter((st) => !st.isWarmup).length, 1, '작업 세트는 최소 1');
  assert.deepEqual(plain(ex.sets.find((st) => st.completed)), done, '완료한 세트는 그대로');
  assert.equal(ex.scheme, 'straight', '세트법 재배정 없음');

  // 휴식은 편집 시트에서 정한 값만 — 워밍업은 받은 값 그대로
  app.adjustExerciseEdit('sets', 1);
  const pending = ex.sets.findIndex((st) => !st.completed && !st.isWarmup);
  const restBefore = app.claudeRestSec(ex, ex.sets[pending]);
  app.adjustExerciseEdit('rest', 15);
  assert.equal(app.claudeRestSec(ex, ex.sets[pending]), restBefore + 15);
  assert.equal(app.claudeRestSec(ex, ex.sets[0]), 60, '워밍업 휴식은 그대로');
  assert.equal(app.storage.get(app.KEYS.ACTIVE_SESSION).exercises[0].sets.length, ex.sets.length, '편집이 저장된다');
});

test('Claude 세션 편집 — 시작 전 종목도 워밍업을 새로 만들지 않고, 덤벨은 2kg 단위', () => {
  const app = loadApp();
  const s = startClaudeSession(app);
  const ex = s.exercises[1];   // 덤벨 벤치 프레스 22×8-10 ×2 (워밍업 없음, 휴식 90 · 없음)
  app.openExerciseEdit('session', 1);
  app.adjustExerciseEdit('sets', 1);
  app.adjustExerciseEdit('weight', 2);
  app.adjustExerciseEdit('reps', 1);
  assert.deepEqual(plain(ex.sets.map((st) => [st.weight, st.reps, st.repsMin, st.repsMax, st.isWarmup, st.rest === undefined ? null : st.rest])),
    // 2026-11-29 사용자 결정 6: Claude 무게(21)를 반올림하지 않으니 손 편집 +2 는 정확히 21 + 2 = 23(옛 기대 22 + 2 = 24)
    [[23, 9, 9, 11, false, 90], [23, 9, 9, 11, false, null], [23, 9, 9, 11, false, null]]);
  assert.equal(ex.targetReps, '9-11');
});

test('Claude 세션 — 종목 교체는 받은 세트를 그대로 두고 이름만 (무게만 새 장비 단위)', () => {
  const app = loadApp();
  const s = startClaudeSession(app);
  s.currentExerciseIdx = 1;
  const ex = s.exercises[1];
  const before = setRows(ex);
  app.applyExerciseSwap(ex, '덤벨 인클라인 벤치 프레스');
  assert.equal(ex.name, '덤벨 인클라인 벤치 프레스');
  // 2026-11-29: Claude 무게(21)는 이제 그대로 들어오고, 교체 때만 새 장비 단위로 맞춘다 → 덤벨 2kg 단위 22
  assert.deepEqual(setRows(ex).map((r) => r[0]), [22, 22], '21kg → 덤벨 2kg 단위(22)');
  assert.deepEqual(setRows(ex).map((r) => r.slice(1)), before.map((r) => r.slice(1)), '반복·워밍업·휴식 그대로');
  assert.equal(ex.scheme, 'straight');
  app.applyExerciseSwap(ex, '스미스 머신 벤치 프레스');
  assert.deepEqual(setRows(ex).map((r) => r[0]), [20, 20], '22kg → 스미스 5kg 단위(20)');
  assert.deepEqual(setRows(ex).map((r) => r.slice(1)), before.map((r) => r.slice(1)), '반복·워밍업·휴식 그대로');
});

test('Claude 세션 — 세트법 시트·탑세트 시트는 열리지 않고 종목 메뉴에도 없다', () => {
  const app = loadApp();
  const s = startClaudeSession(app);
  const ex = s.exercises[0];
  const before = setRows(ex);
  app.state.exerciseMenuOpen = true;
  assert.ok(!app.renderWorkoutSession().includes('openSetSchemeFromMenu()'), '메뉴에 세트법 바꾸기가 없다');
  app.state.exerciseMenuOpen = false;
  app.openSetSchemeSheet();
  assert.equal(app.state.setSchemeOpen, false);
  app.applySetScheme('pyramid');
  app.openTopSetWeightSheet();
  assert.equal(app.state.topSetSheet, null);
  assert.deepEqual(setRows(ex), before, '세트 그대로');

  // 대조군: 기본 세션은 메뉴에 그대로 있다
  const b = loadApp();
  b.selectBodyPart('push');
  b.startGeneratedRoutine();
  b.state.activeSession.warmup = null;
  b.state.exerciseMenuOpen = true;
  assert.ok(b.renderWorkoutSession().includes('openSetSchemeFromMenu()'));
});

test('2단계·편집 시트 — 무게는 장비 단위로 맞춘 값(세션 세트와 같은 숫자), 저장 원값은 그대로', () => {
  const app = loadApp();
  importRoutine(app);
  app.openWeekSession('PUSH');
  const ex1 = app.state.generatedRoutine.exercises[1];
  // 2026-11-29 사용자 결정 6: Claude 계획 무게는 장비 단위로 맞추지 않는다(옛 기대 22)
  assert.ok(app.renderWorkoutStep2().includes('21kg × 8~10회 × 2세트'));
  assert.equal(app.claudeEditValues(ex1).weight, 21);
  app.openExerciseEdit('preview', 1);
  // 2026-11-29: 편집 시트 무게가 직접 입력칸(<input>)이 되어 글자 '>21<' 대신 value="21"
  assert.ok(app.buildExerciseEditSheetHtml().includes('value="21"'), '편집 시트 무게 칸 21');
  assert.deepEqual(ex1.claudeSets.map((cs) => cs.weight), [21, 21], '저장 원값은 그대로');
});

test('시점 — 운동 완료 뒤 RPE·컨디션을 저장하면(goHome·goToWorkout) 다시 보낸다', async () => {
  for (const fn of ['goHome', 'goToWorkout']) {
    const app = loadApp();
    sampleData(app);
    app.state.data.conditionLog = [];
    withToken(app);
    const calls = fakeFetch(app, { '/api/snapshot': () => ({ ok: true }) });
    await app.uploadClaudeSnapshot();
    app.state.completedSession = { workoutId: 'w_recent', sessionName: 'PUSH', rpe: 7, condition: 4, duration: 62 };
    app[fn]();
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    assert.equal(calls.length, 2, fn + ' 뒤에 다시 보내지 않았다');
    const w = JSON.parse(calls[1].init.body).workouts.find((x) => x.date === kstDaysAgo(app, 1));
    assert.equal(w.rpe, 7);
    assert.equal(w.condition, 4);
  }
});

// ═══ 11. Claude 세션 — 세션 화면 버튼·휴식 표시도 받은 값 그대로 (설계서 결정 5) ═══
function startClaudeSessionWith(app, exercises) {
  importRoutine(app, routinePlan(app, { exercises }));
  app.openWeekSession('PUSH');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  s.warmup = null;
  return s;
}
const fullRows = (ex) => plain(ex.sets.map((st) => [st.weight, st.reps,
  st.repsMin === undefined ? null : st.repsMin, st.repsMax === undefined ? null : st.repsMax,
  st.isWarmup, st.rest === undefined ? null : st.rest, !!st.completed]));

test('Claude 세션 — [＋ 세트 추가]도 편집 시트 +1 과 같다: 마지막 작업 세트 복제, 휴식·반복 폭 그대로', () => {
  const EX = [{ name: '머신 체스트 프레스', note: '', sets: [
    { weight: 30, reps: '8', warmup: true, restSec: 60 },
    { weight: 55, reps: '10-12', warmup: false, restSec: 90 },
    { weight: 55, reps: '10-12', warmup: false, restSec: 90 }] }];
  const finishTwo = (app) => {
    for (const i of [1, 2]) { app.state.editingSet = { exerciseIdx: 0, setIdx: i }; app.completeSet(); }
    app.state.restTimer = null;
  };
  const a = loadApp();
  const sa = startClaudeSessionWith(a, EX);
  finishTwo(a);
  a.addSetToExercise(0);
  const rows = fullRows(sa.exercises[0]);
  assert.deepEqual(rows[rows.length - 1], [55, 10, 10, 12, false, 90, false], '받은 휴식 90·반복 10-12 그대로');

  const b = loadApp();
  const sb = startClaudeSessionWith(b, EX);
  finishTwo(b);
  b.openExerciseEdit('session', 0);
  b.adjustExerciseEdit('sets', 1);
  assert.deepEqual(rows, fullRows(sb.exercises[0]), '세션 버튼과 편집 시트 +1 의 결과가 같다');

  a.state.editingSet = { exerciseIdx: 0, setIdx: 3 };
  a.completeSet();
  assert.equal(a.state.restTimer.duration, 90, '추가한 세트의 휴식 타이머도 받은 값');

  // 편집 시트에서 휴식을 바꾼 뒤 [＋ 세트 추가] → 사용자가 정한 휴식을 따른다 (세트법 표 아님)
  const c = loadApp();
  const sc = startClaudeSessionWith(c, EX);
  c.openExerciseEdit('session', 0);
  c.adjustExerciseEdit('rest', 15);
  c.closeExerciseEdit();
  c.addSetToExercise(0);
  const exc = sc.exercises[0];
  assert.equal(c.claudeRestSec(exc, exc.sets[exc.sets.length - 1]), 105);
  assert.equal(exc.scheme, 'straight', '세트법 재배정 없음');
});

test('Claude 세션 — 받은 휴식 0초: 편집 시트 쉬는시간도 0초(타이머와 같은 값), +15 는 0 에서 출발', () => {
  const app = loadApp();
  const s = startClaudeSession(app);
  const ex = s.exercises[2];   // 어시스트 풀업 보조 30×8 · 휴식 0
  assert.equal(app.claudeRestSec(ex, ex.sets[0]), 0, '타이머는 0초');
  app.openExerciseEdit('session', 2);
  assert.equal(app.exerciseEditValues(ex).rest, 0, '시트 값도 0초 (클래스 기본값 아님)');
  assert.ok(app.buildExerciseEditSheetHtml().includes('>0<span class="ex-edit-unit">초</span>'), '시트 쉬는시간 줄 = 0초');
  app.adjustExerciseEdit('rest', 15);
  assert.equal(app.claudeRestSec(ex, ex.sets[0]), 30, '0+15 → 하한 30 (195 아님)');
});

// ═══ 10. Claude 세션 중 직접 추가한 종목 · 보관본 없는 되돌리기 (설계서 결정 13) ═══
function logWith(app, name, setsDetail) {
  app.state.data.workoutLog = [{ date: kstDaysAgo(app, 3), exercises: [{ name, setsDetail }] }];
  app._lastSetsCache = null;
}
const addRows = (ex) => plain(ex.sets.map((st) => [st.weight, st.reps, st.isWarmup, st.rest === undefined ? null : st.rest, st.role]));

test('Claude 세션 종목 추가 — 기록이 있으면 마지막 작업 세트 그대로, 워밍업·세트법 없음, 휴식은 지금 종목의 작업 세트 휴식', () => {
  const app = loadApp();
  logWith(app, '바벨 벤치 프레스', [
    { weight: 40, reps: 8, isWarmup: true, completed: true },
    { weight: 60, reps: 6, isWarmup: false, completed: true },
    { weight: 55, reps: 8, isWarmup: false, completed: true },
    { weight: 55, reps: 7, isWarmup: false, completed: true }]);
  const s = startClaudeSessionWith(app, routinePlan(app).exercises);
  app.addExerciseAfterCurrent('바벨 벤치 프레스');
  const ex = s.exercises[1];
  assert.equal(ex.name, '바벨 벤치 프레스');
  assert.deepEqual(addRows(ex), [[60, 6, false, 120, 'work'], [55, 8, false, 120, 'work'], [55, 7, false, 120, 'work']],
    '작업 세트 3개 그대로 · 휴식 = 머신 체스트 프레스 작업 세트 휴식 120');
  assert.equal(ex.scheme, 'straight', '세트법 배정 없음');
  assert.equal(ex.addedInSession, true);
  assert.equal(s.exercises[2].name, '덤벨 벤치 프레스', '지금 종목 다음 자리');
});

test('Claude 세션 종목 추가 — 기록이 없으면 무게 빈칸·10회·3세트, 지금 종목에 휴식이 없으면 claudeRestSec 규칙', () => {
  const app = loadApp();
  app.state.data.workoutLog = [];
  app._lastSetsCache = null;
  const s = startClaudeSessionWith(app, [{ name: '머신 체스트 프레스', note: '', sets: [
    { weight: 60, reps: '8', warmup: false }, { weight: 60, reps: '8', warmup: false }] }]);
  const cur = s.exercises[0];
  const rest = app.claudeRestSec(cur, cur.sets[cur.sets.length - 1]);
  assert.equal(rest, app.baseRestSec(cur, cur.sets[1]));
  app.addExerciseAfterCurrent('머신 펙 덱 플라이');
  assert.deepEqual(addRows(s.exercises[1]), [[null, 10, false, rest, 'work'], [null, 10, false, rest, 'work'], [null, 10, false, rest, 'work']]);
  assert.equal(s.exercises[1].scheme, 'straight');
});

test('Claude 세션 종목 추가 — 추가한 종목도 Claude 규칙: 편집은 복제·같은 폭, 완료 뒤 휴식은 세트 값', () => {
  const app = loadApp();
  logWith(app, '바벨 벤치 프레스', [
    { weight: 60, reps: 6, isWarmup: false, completed: true },
    { weight: 55, reps: 8, isWarmup: false, completed: true }]);
  const s = startClaudeSessionWith(app, routinePlan(app).exercises);
  app.addExerciseAfterCurrent('바벨 벤치 프레스');
  s.currentExerciseIdx = 1;
  app.state.editingSet = { exerciseIdx: 1, setIdx: 0 };
  s.exercises[1].sets[0].reps = 3;
  app.completeSet();
  assert.equal(app.state.restTimer.duration, 120, '미달이어도 휴식 +30초 없음');
  app.state.restTimer = null;
  app.openExerciseEdit('session', 1);
  app.adjustExerciseEdit('sets', 1);
  app.adjustExerciseEdit('weight', 5);
  app.closeExerciseEdit();
  const ex = s.exercises[1];
  assert.deepEqual(addRows(ex).map((r) => [r[0], r[2], r[3]]), [[60, false, 120], [60, false, 120], [60, false, 120]],
    '마지막 작업 세트 복제 · 남은 세트 같은 폭 · 워밍업 없음');
  assert.equal(ex.scheme, 'straight');
});

test('Claude 세션 되돌리기 — 보관본이 없으면 마지막 작업 세트 복사 (세트법 재구성 없음)', () => {
  const app = loadApp();
  logWith(app, '덤벨 벤치 프레스', [
    { weight: 22, reps: 10, isWarmup: false, completed: true },
    { weight: 22, reps: 9, isWarmup: false, completed: true }]);
  const s = startClaudeSessionWith(app, routinePlan(app).exercises);
  const ex = s.exercises[1];
  s.currentExerciseIdx = 1;
  ex.sets = [{ weight: 21, reps: 9, repsTarget: 9, isWarmup: false, completed: true, role: 'work', rest: 90 }];
  ex.skipped = true;
  delete ex.skippedSets;
  app.unskipExercise(1);
  assert.equal(ex.skipped, undefined);
  assert.deepEqual(addRows(ex), [[21, 9, false, 90, 'work'], [22, 10, false, 90, 'work'], [22, 9, false, 90, 'work']]);
  assert.equal(ex.scheme, 'straight');
});

test('기본 틀 세션 — 종목 추가는 예전 엔진 그대로 (buildSessionExercise)', () => {
  const app = loadApp();
  app.selectBodyPart('push');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  assert.equal(s.source, undefined);
  const expected = plain(app.buildSessionExercise('바벨 벤치 프레스'));
  app.addExerciseAfterCurrent('바벨 벤치 프레스');
  assert.deepEqual(plain(s.exercises[s.currentExerciseIdx + 1]), expected);
});

// ═══ 12. 주간 계획 (docs/weekly-plan.md · 공통 계약) ═══
const REV2 = '2026-09-22T00:00:00.000Z';
function wkSession(label, type, exercises, updatedAt) {
  return { label, type, note: '', updatedAt: updatedAt || SESSION_REV,
    exercises: exercises || [{ name: '머신 체스트 프레스', note: '', sets: [
      { weight: 30, reps: '8', warmup: true, restSec: 60 },
      { weight: 60, reps: '8', warmup: false, restSec: 120 },
      { weight: 60, reps: '8', warmup: false, restSec: 120 }] }] };
}
function fourDayWeek(app, over) {
  const legs = [{ name: '레그 프레스', note: '', sets: [{ weight: 120, reps: '10', warmup: false, restSec: 120 }, { weight: 120, reps: '10', warmup: false, restSec: 120 }] }];
  return Object.assign({
    id: 'wk-4', createdAt: SESSION_REV, updatedAt: SESSION_REV, weekStart: app.getWeekStartStr(app.getTodayStr()),
    days: 4, deload: false, note: '', targets: { chest: 10 },
    sessions: [wkSession('상체 A', 'upper'), wkSession('하체 A', 'lower', legs), wkSession('상체 B', 'upper'), wkSession('하체 B', 'lower', legs)],
  }, over || {});
}

test('applyClaudePlans — 이번 주 계획 저장 · 지난 주 계획 버림 · null 이면 삭제 · routine 무시 · 바뀔 때만 다시 그림', async () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  assert.equal(app.applyClaudePlans({ week: fourDayWeek(app), cardio: null, routine: routinePlan(app) }), true);
  assert.equal(app.state.weekPlan.id, 'wk-4');
  assert.equal(app.storage.get(app.KEYS.WEEK_PLAN).weekStart, ws, '기기에 저장');
  assert.equal(app.state.claudeRoutine, undefined, '옛 routine 필드는 보지 않는다');
  assert.equal(app.applyClaudePlans({ week: fourDayWeek(app), cardio: null }), false, 'id·updatedAt 이 같으면 안 바뀜');
  assert.equal(app.applyClaudePlans({ week: fourDayWeek(app, { updatedAt: REV2 }), cardio: null }), true, 'updatedAt 이 바뀌면 바뀜');

  // 지난 주 계획은 받지 않는다
  const b = loadApp();
  b.applyClaudePlans({ week: fourDayWeek(b, { weekStart: b.addDaysStr(ws, -7) }), cardio: null });
  assert.equal(b.state.weekPlan, null);
  assert.equal(b.storage.get(b.KEYS.WEEK_PLAN), null);
  // 모양이 틀리면 받지 않는다
  b.applyClaudePlans({ week: fourDayWeek(b, { sessions: [] }), cardio: null });
  b.applyClaudePlans({ week: fourDayWeek(b, { sessions: [{ label: 'X', type: 'legs', exercises: [] }] }), cardio: null });
  assert.equal(b.state.weekPlan, null);

  // null 이면 지운다
  assert.equal(app.applyClaudePlans({ week: null, cardio: null }), true);
  assert.equal(app.state.weekPlan, null);
  assert.equal(app.localStorage.getItem('fitness_week_plan'), null);

  // fetchClaudePlans: 같은 계획을 다시 받으면 다시 그리지 않는다
  const c = loadApp();
  withToken(c);
  fakeFetch(c, { '/api/plan': () => ({ week: fourDayWeek(c), cardio: null }) });
  let renders = 0;
  c.render = () => { renders++; };
  c.state.currentTab = 'home';
  await c.fetchClaudePlans();
  await c.fetchClaudePlans();
  assert.equal(renders, 1, '바뀐 한 번만 다시 그린다');
});

test('init — 저장된 계획이 이번 주 것이 아니면 버리고, 손 편집도 이번 주 것만 남긴다', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  const last = app.addDaysStr(ws, -7);
  app.storage.set(app.KEYS.WEEK_PLAN, fourDayWeek(app, { weekStart: last }));
  app.storage.set(app.KEYS.WEEK_EDITS, { [last + '|상체 A']: { rev: 'x', exercises: [] }, [ws + '|상체 A']: { rev: 'y', exercises: [] } });
  app.init();
  assert.equal(app.state.weekPlan, null, '지난 주 계획을 되살렸다');
  assert.equal(app.localStorage.getItem('fitness_week_plan'), null);
  assert.deepEqual(Object.keys(app.storage.get(app.KEYS.WEEK_EDITS)), [ws + '|상체 A']);

  app.storage.set(app.KEYS.WEEK_PLAN, fourDayWeek(app));
  app.init();
  assert.equal(app.state.weekPlan.id, 'wk-4', '이번 주 계획은 되살린다');

  // 백업에는 담기지 않는다
  const backup = app.buildBackupObject();
  assert.equal(backup.data.fitness_week_plan, undefined);
  assert.equal(backup.data.fitness_week_edits, undefined);
});

test('운동 탭 주간 화면 — 머리 줄(끝낸 수 없음) · 남은 카드 순서 · 끝난 줄 요일 · 기본 루틴 → 부위 카드 → 되돌아오기', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.state.data.workoutLog = [{ id: 'w1', startTime: 1, date: ws, completed: true, planWeek: ws, planLabel: '상체 A', planType: 'upper',
    session: 'upper', sessionName: '상체 A', sessionKr: '상체 A', exercises: [] }];
  app.storage.set(app.KEYS.WORKOUT_LOG, app.state.data.workoutLog);   // setTab 이 저장소에서 다시 읽는다
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  app.setTab('workout');
  const html = app.renderWorkout();
  assert.ok(html.includes('>이번 주</h1>'), '머리 줄 제목');
  assert.ok(!/\d\/\d/.test(html), '끝낸 수/전체는 홈 카드에만 (같은 사실 반복 금지)');
  const cardLabels = [...html.matchAll(/<p class="week-session-label">([^<]*)<\/p>/g)].map((m) => m[1]);
  assert.deepEqual(cardLabels, ['하체 A', '하체 B', '상체 B'], '지난번 upper → 하체 먼저, 끝난 상체 A 는 카드에서 빠짐');
  assert.ok(html.includes('<span class="num">1</span>종목') && html.includes('본 세트<span class="num">2</span>'), '카드 숫자 줄(워밍업 뺀 세트)');
  assert.ok(html.includes('wk-done-name">상체 A</span>') && html.includes(app.weekdayKrOf(ws) + '요일 끝') && html.includes(app.icon('check', 18)), '끝난 줄: check + label + 요일');
  assert.ok(!/week-done-row"[^>]*onclick/.test(html), '끝난 줄은 누를 수 없다');
  assert.ok(html.indexOf('week-session-card') < html.indexOf('week-done-row') && html.indexOf('week-done-row') < html.indexOf('showBasicRoutine()'), '카드 → 끝난 줄 → 기본 루틴');
  assert.ok(!html.includes('body-part-grid'));

  app.showBasicRoutine();
  let basic = app.renderWorkout();
  assert.ok(basic.includes('body-part-grid') && basic.includes("selectBodyPart('push')"), '부위 카드');
  assert.ok(basic.includes('showWeekPlan()') && basic.includes('이번 주 계획') && basic.includes(app.icon('arrowLeft', 16)), '맨 위 되돌아가는 줄');
  assert.ok(basic.indexOf('showWeekPlan()') < basic.indexOf('body-part-grid'));
  app.showWeekPlan();
  assert.ok(app.renderWorkout().includes('week-session-card'), '되돌아오기');

  // 안드로이드 뒤로가기도 같은 동작
  app.showBasicRoutine();
  assert.equal(app.getTopLayer(), 'weekBasic');
  app.navBack();
  assert.equal(app.state.workoutShowBasic, false);
  assert.equal(app.state.currentTab, 'workout');
  // 탭을 옮기면 기본 루틴 보기는 풀린다
  app.showBasicRoutine();
  app.setTab('home');
  assert.equal(app.state.workoutShowBasic, false);

  // 계획이 없으면 되돌아가는 줄도 없다
  const b = loadApp();
  b.setTab('workout');
  assert.ok(!b.renderWorkout().includes('showWeekPlan()'));
});

test('주간 세션 실행 — 카드 → 2단계 → 시작 → 저장: 기록에 planWeek·planLabel·planType, 이름 = label, 다음 렌더에서 끝남', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.storage.set(app.KEYS.WORKOUT_LOG, []);   // setTab 이 저장소에서 다시 읽는다
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  app.setTab('workout');
  app.openWeekSession('상체 B');
  assert.equal(app.state.workoutWizardStep, 2);
  assert.equal(app.state.selectedBodyPart, 'upper');
  assert.ok(app.renderWorkout().includes('본 세트<span class="num">2</span>'), '2단계 머리 숫자 줄');
  app.startGeneratedRoutine();
  const s = app.state.activeSession;
  assert.equal(s.source, 'claude');
  assert.equal(s.sessionName, '상체 B');
  assert.equal(s.sessionKr, '상체 B');
  assert.deepEqual([s.planWeek, s.planLabel, s.planType], [ws, '상체 B', 'upper']);
  assert.equal(app.storage.get(app.KEYS.ACTIVE_SESSION).planLabel, '상체 B', '진행 세션 저장에도 남는다(새로고침 복원)');
  s.warmup = null;
  app.state.editingSet = { exerciseIdx: 0, setIdx: 1 };
  app.completeSet();
  app.state.restTimer = null;
  app.finalizeSession();
  const w = app.state.data.workoutLog[0];
  assert.deepEqual([w.planWeek, w.planLabel, w.planType, w.sessionName, w.sessionKr], [ws, '상체 B', 'upper', '상체 B', '상체 B']);
  assert.equal(app.storage.get(app.KEYS.WORKOUT_LOG)[0].planLabel, '상체 B');

  app.state.completedSession = null;
  app.state.currentTab = 'workout';
  const html = app.renderWorkout();
  assert.ok(html.includes('wk-done-name">상체 B</span>') && html.includes(app.weekdayKrOf(app.getTodayStr()) + '요일 끝'), '끝난 줄로 내려간다');
  const cardLabels = [...html.matchAll(/<p class="week-session-label">([^<]*)<\/p>/g)].map((m) => m[1]);
  assert.deepEqual(cardLabels, ['하체 A', '하체 B', '상체 A'], '방금 upper 를 했으니 하체 먼저');
  assert.deepEqual(plain(app.weekPlanDoneMap(app.state.weekPlan, app.state.data.workoutLog)), { '상체 B': app.getTodayStr() });
});

test('손 편집 보존 — 편집 → 다른 세션 → 다시 열면 편집본, Claude 가 그 세션을 다시 저장하면 원본', () => {
  const app = loadApp();
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  app.setTab('workout');
  app.openWeekSession('상체 A');
  app.openExerciseEdit('preview', 0);
  app.adjustExerciseEdit('weight', 5);
  app.adjustExerciseEdit('sets', 1);
  app.state.exerciseEdit = null;
  const edited = plain(app.state.generatedRoutine.exercises);
  assert.deepEqual(edited[0].claudeSets.map((cs) => cs.weight), [30, 65, 65, 65]);

  app.backToStep1();
  app.openWeekSession('상체 B');
  assert.deepEqual(plain(app.state.generatedRoutine.exercises[0].claudeSets.map((cs) => cs.weight)), [30, 60, 60], '다른 세션은 원본');
  app.backToStep1();
  app.openWeekSession('상체 A');
  assert.deepEqual(plain(app.state.generatedRoutine.exercises), edited, '다시 열면 편집본');
  app.backToStep1();
  assert.ok(app.renderWorkout().includes('본 세트<span class="num">3</span>'), '카드도 편집본을 센다');

  // Claude 가 상체 A 를 다시 저장(세션 updatedAt 변경) → 원본
  const wk = fourDayWeek(app, { updatedAt: REV2 });
  wk.sessions[0] = wkSession('상체 A', 'upper', undefined, REV2);
  app.applyClaudePlans({ week: wk, cardio: null });
  app.openWeekSession('상체 A');
  assert.deepEqual(plain(app.state.generatedRoutine.exercises[0].claudeSets.map((cs) => cs.weight)), [30, 60, 60], '다시 저장된 세션은 Claude 원본');
});

test('스냅샷 — 주간 계획 필드: 운동 planWeek·planLabel·planType, weekSets = getWeekGroupSets, muscleWeights 키 = catalog.free', () => {
  const app = loadApp();
  sampleData(app);
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.state.data.workoutLog.unshift({ id: 'w_plan', startTime: 9, date: app.getTodayStr(), session: 'upper', sessionType: 'upper',
    sessionName: '상체 A', sessionKr: '상체 A', duration: 55, planWeek: ws, planLabel: '상체 A', planType: 'upper',
    exercises: [{ name: '바벨 벤치 프레스', setsCount: 3, setsDetail: [
      { weight: 60, reps: 8, isWarmup: false, completed: true }, { weight: 60, reps: 8, isWarmup: false, completed: true },
      { weight: 60, reps: 8, isWarmup: false, completed: true }] }] });
  const snap = plain(app.buildClaudeSnapshot());
  assert.equal(validateSnapshot(snap), null, '서버 모양 검사 통과');
  const planned = snap.workouts.find((w) => w.planLabel);
  assert.deepEqual([planned.planWeek, planned.planLabel, planned.planType, planned.sessionName], [ws, '상체 A', 'upper', '상체 A']);
  snap.workouts.filter((w) => w !== planned).forEach((w) => {
    assert.ok(!('planWeek' in w) && !('planLabel' in w) && !('planType' in w), '계획 밖 운동에는 없다');
  });
  assert.equal(snap.weekSets.weekStart, ws);
  assert.deepEqual(snap.weekSets.byGroup, plain(app.getWeekGroupSets(ws)));
  assert.ok(snap.weekSets.byGroup.chest >= 3, '방금 한 벤치 3세트가 들어간다');
  assert.ok(Object.values(snap.weekSets.byGroup).every((v) => v > 0), '0인 그룹은 빠진다');
  assert.deepEqual(Object.keys(snap.muscleWeights).sort(), snap.catalog.free.slice().sort());
  snap.catalog.free.forEach((n) => assert.deepEqual(snap.muscleWeights[n], plain(app.exerciseGroupWeights(n)), n));
  assert.deepEqual(snap.muscleWeights['바벨 벤치 프레스'] || {}, snap.catalog.free.includes('바벨 벤치 프레스') ? { chest: 1, shoulders_front: 0.5, triceps: 0.5 } : {});
});

test('applyClaudePlans — 켜 둔 채 주가 바뀌면 남은 지난 주 계획을 지운다 (모양 틀림·다른 주 응답은 무시)', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  // 모양이 틀린 응답 · 다른 주 응답 → 기존 계획 유지
  app.applyClaudePlans({ week: fourDayWeek(app, { id: 'bad', sessions: [] }), cardio: null });
  app.applyClaudePlans({ week: fourDayWeek(app, { id: 'next', weekStart: app.addDaysStr(ws, 7) }), cardio: null });
  assert.equal(app.state.weekPlan.id, 'wk-4');
  assert.equal(app.storage.get(app.KEYS.WEEK_PLAN).id, 'wk-4');
  // 월요일이 지난 상황: 메모리·저장소에 지난 주 계획이 남아 있다
  const stale = fourDayWeek(app, { id: 'old', weekStart: app.addDaysStr(ws, -7) });
  app.state.weekPlan = stale;
  app.storage.set(app.KEYS.WEEK_PLAN, stale);
  assert.equal(app.applyClaudePlans({ week: fourDayWeek(app, { id: 'bad2', sessions: [] }), cardio: null }), true, '바뀜으로 알린다');
  assert.equal(app.state.weekPlan, null);
  assert.equal(app.localStorage.getItem('fitness_week_plan'), null);
});

test('손 편집 기준값 — 2단계를 연 채 계획이 새 updatedAt 으로 바뀐 뒤 편집하면 rev 는 열 때 값, 다시 열면 새 원본', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  app.setTab('workout');
  app.openWeekSession('상체 A');
  assert.equal(app.state.generatedRoutine.planRev, SESSION_REV);
  // 연 채로 Claude 가 상체 A 를 다시 저장 → 동기화
  const wk = fourDayWeek(app, { updatedAt: REV2 });
  wk.sessions[0] = wkSession('상체 A', 'upper', [{ name: '머신 체스트 프레스', note: '', sets: [
    { weight: 70, reps: '6', warmup: false, restSec: 150 }] }], REV2);
  app.applyClaudePlans({ week: wk, cardio: null });
  // 옛 화면에서 편집
  app.openExerciseEdit('preview', 0);
  app.adjustExerciseEdit('weight', 5);
  app.state.exerciseEdit = null;
  const saved = app.storage.get(app.KEYS.WEEK_EDITS)[ws + '|상체 A'];
  assert.equal(saved.rev, SESSION_REV, '저장된 rev 는 열 때의 옛 값');
  app.backToStep1();
  app.openWeekSession('상체 A');
  assert.deepEqual(plain(app.state.generatedRoutine.exercises[0].claudeSets.map((cs) => cs.weight)), [70], '다시 열면 Claude 새 원본');
  assert.equal(app.state.generatedRoutine.planRev, REV2);
});

// ═══ 13. 판정·반증 뒤 후속 (계약 5절 개정 · 키보드 · 끝난 세션이 계획에서 빠진 경우) ═══
test('스냅샷 — 연장 세트는 drop:true, 무게표는 기록에 나온 모든 이름(별칭 포함) · 불변식 Σ(본 세트 × 무게표) == weekSets', () => {
  const app = loadApp();
  const today = app.getTodayStr();
  const ws = app.getWeekStartStr(today);
  app.state.profile = { age: 37, height: 170, weight: 77.5 };
  app.state.data.cardioLog = []; app.state.data.bodyLog = []; app.state.data.conditionLog = [];
  // finalizeSession 이 남기는 모양: sets(숫자)=연장 뺀 세트, setsDetail=완료 세트 전부(드롭 포함)
  const done = (w, r, role) => Object.assign({ weight: w, reps: r, isWarmup: false, completed: true }, role ? { role } : {});
  const entry = (name, detail) => {
    const counted = detail.filter((s) => !app.isSetExtension(s)).length;
    return { name, sets: counted, setsCount: counted, setsDetail: detail };
  };
  app.state.data.workoutLog = [
    { id: 'w_a', startTime: 2, date: today, session: 'upper', sessionType: 'upper', sessionName: '상체 A', sessionKr: '상체 A', duration: 60,
      planWeek: ws, planLabel: '상체 A', planType: 'upper', completed: true, exercises: [
        entry('체스트 프레스 머신', [done(60, 8, 'top'), done(55, 10, 'backoff'), done(45, 12, 'drop')]),   // 별칭 이름
        entry('사이드 레터럴 레이즈', [done(8, 15), done(8, 14), done(6, 12, 'drop'), done(6, 6, 'myo')]),
        entry('랫 풀 다운', [done(55, 10), done(55, 9)]),
      ] },
    { id: 'w_b', startTime: 1, date: ws, session: 'lower', sessionType: 'lower', sessionName: '하체 A', sessionKr: '하체 A', duration: 55,
      planWeek: ws, planLabel: '하체 A', planType: 'lower', completed: true, exercises: [
        entry('레그 프레스', [done(120, 10), done(120, 10), done(100, 12, 'drop')]),
        entry('아무개 자유 종목', [done(10, 10)]),
      ] },
  ];
  app._lastSetsCache = null;
  const snap = plain(app.buildClaudeSnapshot());
  assert.equal(validateSnapshot(snap), null);
  const sets = snap.workouts.flatMap((w) => w.exercises.flatMap((e) => e.sets));
  assert.equal(sets.filter((s) => s.drop === true).length, 4, '드롭·마이오렙 4개에 drop:true');
  assert.ok(sets.filter((s) => !s.drop).every((s) => !('drop' in s)), '본 세트에는 drop 필드가 없다');
  ['체스트 프레스 머신', '사이드 레터럴 레이즈', '아무개 자유 종목'].forEach((n) => assert.ok(n in snap.muscleWeights, '무게표에 기록 이름: ' + n));
  assert.ok(!snap.catalog.free.includes('체스트 프레스 머신'), '별칭은 catalog 에 없다 — 이 검사가 헛돌고 있다');
  snap.catalog.free.forEach((n) => assert.ok(n in snap.muscleWeights));
  // 불변식: 서버가 스냅샷만으로 센 값 == 앱 weekSets
  const byGroup = {};
  snap.workouts.filter((w) => w.date >= ws).forEach((w) => w.exercises.forEach((e) => {
    const n = e.sets.filter((s) => !s.drop && !s.warmup).length;
    const mw = snap.muscleWeights[e.name] || {};
    Object.keys(mw).forEach((g) => { byGroup[g] = (byGroup[g] || 0) + n * mw[g]; });
  }));
  Object.keys(byGroup).forEach((g) => { if (!(byGroup[g] > 0)) delete byGroup[g]; });
  assert.deepEqual(Object.keys(byGroup).sort(), Object.keys(snap.weekSets.byGroup).sort());
  Object.keys(byGroup).forEach((g) => assert.ok(Math.abs(byGroup[g] - snap.weekSets.byGroup[g]) < 1e-9, g));
  assert.equal(snap.weekSets.byGroup.chest, 2, '드롭은 세지 않는다(체스트 2세트)');
});

// onclick 속성 코드를 앱 전역에서 실행하는 가짜 요소 — 키보드 처리기가 부르는 .click() 대신
function fakeButton(app, html, marker) {
  const at = html.indexOf(marker);
  assert.ok(at !== -1, '요소를 못 찾음: ' + marker);
  const tagStart = html.lastIndexOf('<div', at);
  const tag = html.slice(tagStart, html.indexOf('>', at) + 1);
  const code = tag.match(/onclick="([^"]*)"/)[1].replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  assert.ok(/role="button"/.test(tag) && /tabindex="0"/.test(tag), 'role=button · tabindex=0: ' + tag.slice(0, 80));
  const el = { tagName: 'DIV', clicked: 0, click() { this.clicked++; vm.runInContext(code, app); } };
  return { tagName: 'DIV', closest: (sel) => (sel === '[role="button"]' ? el : null), el };
}
function keyEvent(key, target) {
  return { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
}

test('키보드 — 세션 카드에 초점 → Enter → 2단계, 홈 카드 → Space → 운동 탭, 입력칸·이미 처리한 키는 건드리지 않는다', () => {
  const app = loadApp();
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  app.state.currentTab = 'workout';
  const card = fakeButton(app, app.renderWorkout(), 'week-session-card');
  const e1 = keyEvent('Enter', card);
  app.handleRoleButtonKeydown(e1);
  assert.equal(e1.defaultPrevented, true);
  assert.equal(app.state.workoutWizardStep, 2, 'Enter → 2단계');
  app.backToStep1();

  app.setTab('home');
  const home = fakeButton(app, app.renderHome(), 'openWeekPlanFromHome()');
  app.handleRoleButtonKeydown(keyEvent(' ', home));
  assert.equal(app.state.currentTab, 'workout', 'Space → 운동 탭');

  // 부위 카드도 키보드로 눌린다
  app.showBasicRoutine();
  const part = fakeButton(app, app.renderWorkout(), "selectBodyPart('pull')");
  app.handleRoleButtonKeydown(keyEvent('Enter', part));
  assert.equal(app.state.selectedBodyPart, 'pull');

  // 입력칸·진짜 버튼·다른 키·이미 처리한 키는 무시
  const input = Object.assign({}, card, { tagName: 'INPUT' });
  const e2 = keyEvent('Enter', input);
  app.handleRoleButtonKeydown(e2);
  assert.equal(e2.defaultPrevented, false);
  const before = card.el.clicked;
  app.handleRoleButtonKeydown(keyEvent('a', card));
  const done = keyEvent('Enter', card); done.defaultPrevented = true;
  app.handleRoleButtonKeydown(done);
  app.handleRoleButtonKeydown(keyEvent('Enter', Object.assign({}, card, { tagName: 'BUTTON' })));
  assert.equal(card.el.clicked, before);

  // 화면 파일의 role="button" 은 전부 tabindex 가 있다
  for (const f of [...SCREEN_FILES, 'bodymap.js', 'core.js', 'ai.js']) {
    const src = fs.readFileSync(path.join(DIR, '..', 'js', f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    for (const m of src.matchAll(/role="button"(?!\])[^>]{0,40}/g)) assert.ok(/tabindex=/.test(m[0]), f + ': ' + m[0]);
  }
});

test('끝난 세션이 계획에서 빠진 경우 — 끝난 줄(✓·요일)로 보이고 홈 카드 끝낸 수·전체 수에 더한다', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  const log = [{ id: 'w1', startTime: 1, date: ws, completed: true, planWeek: ws, planLabel: '전신 X', planType: 'full',
    sessionName: '전신 X', sessionKr: '전신 X', exercises: [] }];
  app.storage.set(app.KEYS.WORKOUT_LOG, log);
  app.state.data.workoutLog = log;
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });   // 전신 X 는 계획에 없다
  app.setTab('workout');
  const html = app.renderWorkout();
  assert.ok(html.includes('wk-done-name">전신 X</span>') && html.includes(app.weekdayKrOf(ws) + '요일 끝'), '끝난 줄');
  assert.equal((html.match(/week-session-card/g) || []).length, 4, '남은 카드는 계획 4개 그대로');
  app.setTab('home');
  assert.ok(app.renderHome().includes('home-count num">1<span class="home-slash"> / </span>5<'), '끝낸 1 / 전체 4+1');
});

// ═══ 14. 다음 주 계획 준비 표시 (지시서 v72 · 1절) ═══
function nextWeekPlan(app, over) {
  const ws = app.getWeekStartStr(app.getTodayStr());
  return fourDayWeek(app, Object.assign({ id: 'nx-1', days: 3, weekStart: app.addDaysStr(ws, 7) }, over || {}));
}

test('applyClaudePlans — nextWeek: 다음 주 것이면 저장, 같은 id·updatedAt 이면 안 바뀜', () => {
  const app = loadApp();
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app), cardio: null }), true);
  assert.equal(app.state.nextWeekPlan.id, 'nx-1');
  assert.equal(app.storage.get(app.KEYS.NEXT_WEEK_PLAN).id, 'nx-1', '기기에 저장');
  assert.equal(app.KEYS.NEXT_WEEK_PLAN, 'fitness_next_week_plan');
  assert.equal(app.state.weekPlan, null, '다음 주 계획은 이번 주 계획으로 쓰지 않는다');
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app), cardio: null }), false, 'id·updatedAt 이 같으면 안 바뀜');
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app, { updatedAt: REV2 }), cardio: null }), true, 'updatedAt 이 바뀌면 바뀜');
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app, { id: 'nx-2', updatedAt: REV2 }), cardio: null }), true, 'id 가 바뀌면 바뀜');
});

test('applyClaudePlans — nextWeek: null 이면 지운다', () => {
  const app = loadApp();
  app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app), cardio: null });
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: null, cardio: null }), true);
  assert.equal(app.state.nextWeekPlan, null);
  assert.equal(app.localStorage.getItem('fitness_next_week_plan'), null);
});

test('applyClaudePlans — nextWeek: 다른 주·모양이 틀린 응답·필드 없음은 무시(기존 유지)', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app), cardio: null });
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app, { id: 'this', weekStart: ws }), cardio: null }), false);
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app, { id: 'far', weekStart: app.addDaysStr(ws, 14) }), cardio: null }), false);
  assert.equal(app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app, { id: 'bad', sessions: [] }), cardio: null }), false);
  assert.equal(app.applyClaudePlans({ week: null, cardio: null }), false, '옛 서버(nextWeek 필드 없음)');
  assert.equal(app.state.nextWeekPlan.id, 'nx-1');
  assert.equal(app.storage.get(app.KEYS.NEXT_WEEK_PLAN).id, 'nx-1');
  // 처음부터 다른 주면 받지 않는다
  const b = loadApp();
  b.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(b, { weekStart: ws }), cardio: null });
  assert.equal(b.state.nextWeekPlan, null);
  assert.equal(b.storage.get(b.KEYS.NEXT_WEEK_PLAN), null);
});

test('applyClaudePlans — 월요일로 넘어가면 지난 nextWeek 는 버린다 (그 계획은 week 로 온다)', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  const nextMon = app.addDaysStr(ws, 7);
  app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app), cardio: null });
  // 켜 둔 채 월요일: 서버는 그 계획을 week 로, nextWeek 는 없음(null)
  const changed = app.applyClaudePlans({ week: nextWeekPlan(app), nextWeek: null, cardio: null }, nextMon);
  assert.equal(changed, true);
  assert.equal(app.state.weekPlan.id, 'nx-1', '그 계획은 이번 주 계획으로');
  assert.equal(app.state.nextWeekPlan, null);
  assert.equal(app.localStorage.getItem('fitness_next_week_plan'), null);
  // nextWeek 필드가 오지 않아도(모양 틀림·옛 서버) 지난 nextWeek 는 버린다
  const b = loadApp();
  b.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(b), cardio: null });
  assert.equal(b.applyClaudePlans({ week: null, cardio: null }, nextMon), true);
  assert.equal(b.state.nextWeekPlan, null);
  assert.equal(b.localStorage.getItem('fitness_next_week_plan'), null);
});

test('init — 저장된 다음 주 계획: 다음 주 것이면 되살리고, 아니면(다른 주·모양 틀림) 버린다 · 백업 제외', () => {
  const app = loadApp();
  const ws = app.getWeekStartStr(app.getTodayStr());
  app.storage.set(app.KEYS.NEXT_WEEK_PLAN, nextWeekPlan(app));
  app.init();
  assert.equal(app.state.nextWeekPlan.id, 'nx-1', '다음 주 계획은 되살린다');

  app.storage.set(app.KEYS.NEXT_WEEK_PLAN, nextWeekPlan(app, { weekStart: ws }));
  app.init();
  assert.equal(app.state.nextWeekPlan, null, '이번 주 날짜의 계획을 다음 주로 되살렸다');
  assert.equal(app.localStorage.getItem('fitness_next_week_plan'), null);

  app.storage.set(app.KEYS.NEXT_WEEK_PLAN, nextWeekPlan(app, { sessions: [] }));
  app.init();
  assert.equal(app.state.nextWeekPlan, null, '모양이 틀린 계획을 되살렸다');
  assert.equal(app.localStorage.getItem('fitness_next_week_plan'), null);

  app.storage.set(app.KEYS.NEXT_WEEK_PLAN, nextWeekPlan(app));
  app.init();
  const backup = app.buildBackupObject();
  assert.equal(backup.data.fitness_next_week_plan, undefined, '백업에 담겼다');
  assert.ok(app.BACKUP_LOCAL_ONLY_KEYS.includes('fitness_next_week_plan'));
});

const NEXT_LINE = '다음 주 계획 준비됨 · ';

test('홈 카드 — 이번 주 계획 없음: 다음 주 계획이 있으면 맨 아래 한 줄(누를 수 없는 글자 줄)', () => {
  const app = loadApp();
  app.setTab('home');
  assert.ok(!app.renderHome().includes(NEXT_LINE), '다음 주 계획이 없는데 줄이 있다');
  app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app), cardio: null });
  const html = app.renderHome();
  assert.ok(html.includes(NEXT_LINE + '3일</p>'));
  // 카드 맨 아래 — 줄 뒤에 카드가 닫힌다
  const at = html.indexOf(NEXT_LINE);
  assert.ok(html.indexOf('계획이 없어요') < at);
  assert.ok(html.slice(at).startsWith(NEXT_LINE + '3일</p></div>'), '카드 맨 아래가 아니다');
  // 누를 수 없는 글자 줄 — onclick·role·tabindex 없음, 카드도 눌리지 않는다
  const tag = html.slice(html.lastIndexOf('<p', at), at);
  assert.ok(!/onclick|role=|tabindex/.test(tag), '누를 수 있는 줄: ' + tag);
  assert.ok(!html.includes('openWeekPlanFromHome()'), '이번 주 계획이 없는데 카드가 눌린다');
  // 운동 탭에는 넣지 않는다
  app.setTab('workout');
  assert.ok(!app.renderWorkout().includes(NEXT_LINE));
});

test('홈 카드 — 이번 주 계획 있음: 다음 주 계획이 있으면 같은 자리(맨 아래) 한 줄, 없으면 없다', () => {
  const app = loadApp();
  app.setTab('home');
  app.applyClaudePlans({ week: fourDayWeek(app), cardio: null });
  assert.ok(!app.renderHome().includes(NEXT_LINE), '다음 주 계획이 없는데 줄이 있다');
  app.applyClaudePlans({ week: fourDayWeek(app), nextWeek: nextWeekPlan(app, { days: 5 }), cardio: null });
  const html = app.renderHome();
  const at = html.indexOf(NEXT_LINE);
  assert.ok(at !== -1);
  assert.ok(html.slice(at).startsWith(NEXT_LINE + '5일</p></div>'), '카드 맨 아래가 아니다');
  assert.ok(html.indexOf('openWeekPlanFromHome()') < at, '카드 안에 있다');
  // 카드 전체 동작만 — 줄에는 따로 onclick·role·tabindex 가 없다
  assert.ok(!/onclick|role=|tabindex/.test(html.slice(html.lastIndexOf('<p', at), at)));
  app.setTab('workout');
  assert.ok(!app.renderWorkout().includes(NEXT_LINE), '운동 탭에 들어갔다');
});

test('홈 카드 다음 주 줄 — 문구 · 흐린 글자색(주황 아님) · 11px 이상', () => {
  const app = loadApp();
  app.setTab('home');
  app.applyClaudePlans({ week: null, nextWeek: nextWeekPlan(app, { days: 4 }), cardio: null });
  const html = app.renderHome();
  const at = html.indexOf(NEXT_LINE);
  const tag = html.slice(html.lastIndexOf('<p', at), at);
  assert.ok(html.includes(NEXT_LINE + '4일</p>'));
  assert.ok(/class="home-next-week"/.test(tag), '흐린 글자 줄: ' + tag);
  assert.match(readAppCss(), /\.home-next-week\s*\{[^}]*font-size:\s*1[1-9]px;[^}]*color:\s*var\(--text-muted\)/, '11px 이상 · 흐린 글자색');
  assert.ok(!/accent|--warn|--danger|--success|--purple/.test(tag), '강조색: ' + tag);
});

// ═══ 15. 스냅샷 날짜 정리 (지시서 v72 · 2절) ═══
test('claudeNormDate — 두 자리 그대로 · 한 자리 채움 · ISO 시각은 앞 10자 · 그 밖은 null', () => {
  const app = loadApp();
  assert.equal(app.claudeNormDate('2026-09-25'), '2026-09-25');
  assert.equal(app.claudeNormDate('2026-9-5'), '2026-09-05');
  assert.equal(app.claudeNormDate('2026-10-5'), '2026-10-05');
  assert.equal(app.claudeNormDate('2026-9-25'), '2026-09-25');
  assert.equal(app.claudeNormDate('2026-09-25T10:20:30.000Z'), '2026-09-25');
  assert.equal(app.claudeNormDate('2026-09-25T00:00'), '2026-09-25');
  for (const bad of ['', null, undefined, 20260925, 1759000000000, 'abc', '2026-02-30', '2026-13-01', '2026-00-10',
    '2026-09-25x', ' 2026-09-25', '2026/09/25', '26-09-25', '2026-9-5T10:00', '2026-02-30T00:00:00Z', {}, true]) {
    assert.equal(app.claudeNormDate(bad), null, JSON.stringify(bad));
  }
});

test('스냅샷 — 이상한 날짜 기록 1건이 섞여도 서버 검사를 통과: 한 자리 월·일은 채워 남고 망가진 기록만 빠진다', () => {
  const app = loadApp();
  const d = (n) => kstDaysAgo(app, n);
  // 창 안에서 일(日)이 한 자리인 날짜를 고른다 → 'YYYY-M-D' 모양으로 만든다
  let n = 3;
  while (Number(d(n).slice(8)) >= 10) n++;
  const padded = d(n);
  const [y, m, dd] = padded.split('-');
  const unpadded = y + '-' + Number(m) + '-' + Number(dd);
  assert.notEqual(unpadded, padded);
  const ex = (name, w) => [{ name, setsDetail: [{ weight: w, reps: 10, isWarmup: false, completed: true }] }];
  app.state.profile = { age: 37, height: 170, weight: 77.5 };
  app.state.data.conditionLog = [];
  app.state.data.workoutLog = [
    { id: 'ok', startTime: 5, date: d(1), sessionType: 'push', sessionName: 'PUSH', duration: 50, exercises: ex('머신 체스트 프레스', 60) },
    { id: 'short', startTime: 4, date: unpadded, sessionType: 'pull', sessionName: 'PULL', duration: 40, exercises: ex('바벨 컬', 30) },
    { id: 'iso', startTime: 3, date: d(2) + 'T10:00:00.000Z', sessionType: 'legs', sessionName: 'LEGS', duration: 45, exercises: ex('레그 프레스', 120) },
    { id: 'bad', startTime: 2, date: '2026-02-30', sessionType: 'push', sessionName: 'BAD', duration: 30, exercises: ex('덤벨 숄더 프레스', 20) },
    { id: 'junk', startTime: 1, date: 'abc', sessionType: 'push', sessionName: 'JUNK', duration: 30, exercises: ex('덤벨 숄더 프레스', 22) },
    { id: 'old', startTime: 0, date: '2020-1-5', sessionType: 'pull', sessionName: 'PULL', duration: 40, exercises: ex('시티드 케이블 로우', 50) },
    { id: 'oldbad', startTime: 0, date: 12345, sessionType: 'pull', sessionName: 'PULL', duration: 40, exercises: ex('랫 풀 다운', 50) },
  ];
  app.state.data.cardioLog = [
    { id: 'c1', date: unpadded, mode: 'walk', totalSec: 600, segments: [{ type: 'walk', sec: 600, targetSpeed: 5, incline: 8 }] },
    { id: 'c2', date: '', mode: 'walk', totalSec: 600, segments: [{ type: 'walk', sec: 600, targetSpeed: 5, incline: 8 }] },
    { id: 'c3', date: '2026-99-99', mode: 'interval', totalSec: 600, segments: [] },
  ];
  app.state.data.bodyLog = [
    { date: unpadded, weight: 77, bodyFat: null },
    { date: 'nope', weight: 76, bodyFat: null },
    { date: d(1) + 'T08:00:00+09:00', weight: 77.5, bodyFat: 17 },
  ];
  app._lastSetsCache = null;
  const snap = plain(app.buildClaudeSnapshot());
  assert.equal(validateSnapshot(snap), null, '서버 검사 통과');
  assert.deepEqual(snap.workouts.map((w) => w.sessionName).sort(), ['LEGS', 'PULL', 'PUSH'], '망가진 기록만 빠진다');
  assert.ok(snap.workouts.some((w) => w.date === padded && w.sessionName === 'PULL'), '한 자리 월·일은 두 자리로');
  assert.ok(snap.workouts.some((w) => w.date === d(2) && w.sessionName === 'LEGS'), 'ISO 시각은 앞 10자');
  assert.deepEqual(snap.olderLastPerformed.map((o) => [o.name, o.date]), [['시티드 케이블 로우', '2020-01-05']], '창 밖 기록도 정리');
  assert.deepEqual(snap.cardio.map((c) => c.date), [padded]);
  assert.deepEqual(snap.body.map((b) => b.date), [d(1), padded]);
  // 원본 기록은 건드리지 않는다
  assert.equal(app.state.data.workoutLog[1].date, unpadded);
});

test('스냅샷 — 8주 창 비교도 정규화된 날짜로 (한 자리 날짜가 창 경계에서 잘못 빠지거나 들어오지 않는다)', () => {
  const app = loadApp();
  const d = (n) => kstDaysAgo(app, n);
  const unpad = (s) => { const [y, m, dd] = s.split('-'); return y + '-' + Number(m) + '-' + Number(dd); };
  app.state.profile = { age: 37, height: 170, weight: 77.5 };
  app.state.data.conditionLog = []; app.state.data.cardioLog = []; app.state.data.bodyLog = [];
  app.state.data.workoutLog = [
    { id: 'in', startTime: 2, date: unpad(d(55)), sessionType: 'push', sessionName: 'IN', duration: 50,
      exercises: [{ name: '머신 체스트 프레스', setsDetail: [{ weight: 60, reps: 8, isWarmup: false, completed: true }] }] },
    { id: 'out', startTime: 1, date: unpad(d(56)) + '', sessionType: 'pull', sessionName: 'OUT', duration: 50,
      exercises: [{ name: '바벨 컬', setsDetail: [{ weight: 30, reps: 10, isWarmup: false, completed: true }] }] },
  ];
  app._lastSetsCache = null;
  const snap = plain(app.buildClaudeSnapshot());
  assert.equal(validateSnapshot(snap), null);
  assert.deepEqual(snap.workouts.map((w) => [w.sessionName, w.date]), [['IN', d(55)]]);
  assert.deepEqual(snap.olderLastPerformed.map((o) => [o.name, o.date]), [['바벨 컬', d(56)]]);
});

// ═══ 3-가. 예상 시간 · 유산소 하위 화면 (2026-11-29) ═══
test('estimateSessionMinutes — 모든 세트(워밍업 포함) × (45초 + 휴식, 없으면 120초), 5분 단위', () => {
  const app = loadApp();
  // 3 × (45 + 150) = 585초 = 9.75분 → 10
  assert.equal(app.estimateSessionMinutes({ exercises: [{ sets: [{ restSec: 150 }, { restSec: 150 }, { restSec: 150 }] }] }), 10);
  // 워밍업도 센다: 2 × (45 + 60) + 3 × (45 + 120) = 705초 = 11.75분 → 10
  assert.equal(app.estimateSessionMinutes({ exercises: [{ claudeSets: [{ warmup: true, restSec: 60 }, { warmup: true, restSec: 60 }, {}, {}, {}] }] }), 10);
  // 휴식 없음 20세트 = 20 × 165초 = 55분
  assert.equal(app.estimateSessionMinutes({ exercises: [{ claudeSets: Array.from({ length: 20 }, () => ({})) }] }), 55);
  assert.equal(app.estimateSessionMinutes({ exercises: [] }), 0);
  assert.equal(app.estimateSessionMinutes(null), 0);

  // 운동 탭 카드 · 미리보기 머리 · 홈 「다음 세션」 줄이 같은 값을 쓴다
  importRoutine(app);
  const plan = app.state.weekPlan;
  const s = plan.sessions[0];
  const m = app.estimateSessionMinutes({ exercises: app.claudeWeekSessionExercises(plan, s) });
  assert.ok(m > 0);
  assert.ok(app.renderWorkout().includes('약<span class="num">' + m + '</span>분'), '운동 탭 카드');
  app.openWeekSession(s.label);
  assert.ok(app.renderWorkoutStep2().includes('약<span class="num">' + m + '</span>분'), '미리보기 머리');
  app.backToStep1();
  app.state.currentTab = 'home';
  assert.ok(app.renderHome().includes('종목 · 약 ' + m + '분'), '홈 다음 세션 줄');
});

test('유산소 — 운동 탭 줄 → 하위 화면, ← 와 뒤로 가기로 운동 탭, 탭을 옮기면 닫힘', () => {
  const app = loadApp();
  app.setTab('workout');
  assert.ok(app.renderWorkout().includes('openWorkoutCardio()'), '계획 없는 운동 탭(부위 카드)에도 유산소 줄');
  app.openWorkoutCardio();
  const html = app.renderWorkout();
  assert.ok(html.includes('setCardioMode(') && html.includes('closeWorkoutCardio()'), '유산소 화면 + 머리 ←');
  assert.equal(app.getTopLayer(), 'workoutCardio');
  app.navBack();
  assert.equal(app.state.workoutCardioOpen, false);
  assert.equal(app.state.currentTab, 'workout');

  importRoutine(app);
  const week = app.renderWorkout();
  assert.ok(week.indexOf('showBasicRoutine()') < week.indexOf('openWorkoutCardio()'), '계획 있는 운동 탭: 기본 루틴 → 유산소');
  app.openWorkoutCardio();
  app.setTab('home');
  assert.equal(app.state.workoutCardioOpen, false, '다른 탭으로 옮기면 닫힌다');
});
