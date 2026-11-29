// 고침 B — 운동 중·화면 이동 (저장 실패 보존 · 두 번 누름 잠금 · 기본 횟수 · 목표 범위 · 방치 세션 뒤로 ·
// 유산소 하위 화면 · 완료 화면 날짜 KST · 닫기 확인)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './_harness.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

function fakeDom(app) {
  const els = {};
  app.document = {
    visibilityState: 'visible',
    activeElement: null,
    body: { lastElementChild: null, appendChild() {}, removeChild() {} },
    getElementById: (id) => (els[id] = els[id] || { id, hidden: id === 'np-weight-input', value: '', textContent: '', innerHTML: '', className: '', setAttribute() {}, focus() {}, select() {} }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  return els;
}

const mkClaude = (w, extra = {}) => ({ weight: w, reps: 10, repsTarget: 10, repsMin: 10, repsMax: 12, isWarmup: false, completed: false, role: 'work', rest: 90, ...extra });

function startSession(app, opts = {}) {
  app.state.data.workoutLog = opts.log || [];
  app.state.restTimer = null;
  app.state.editingSet = null;
  app.state._tapLockUntil = 0;
  app.state.activeSession = {
    sessionType: 'upper', sessionName: '상체 A', source: opts.source || 'claude',
    startTime: opts.startTime || Date.now() - 30 * 60000,
    currentExerciseIdx: 0,
    exercises: [{ name: opts.name || '해머 인클라인 체스트 프레스', targetReps: opts.targetReps || '10-12',
      sets: opts.sets || [mkClaude(60), mkClaude(60), mkClaude(60)] }],
  };
  return app.state.activeSession;
}

const lastLog = (app, name, reps) => [{ id: 'w_old', date: app.addDaysStr(app.getTodayStr(), -3), sessionName: '상체 A', sets: reps.length,
  exercises: [{ name, setsDetail: reps.map((r) => ({ weight: 60, reps: r, completed: true, isWarmup: false, role: 'work' })) }] }];

// ── 1. 저장 실패 때 오늘 운동 보존 ──
test('1 저장 실패 — 진행 세션 키를 남기고(완료 표시), 탭을 옮겨도 메모리 기록을 덮지 않는다', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app);
  s.exercises[0].sets[0].completed = true;
  const orig = app.storage.set;
  app.storage.set = function (k, v) {
    if (k === app.KEYS.WORKOUT_LOG) { app.noteStorageResult(k, false); return false; }
    return orig.call(app.storage, k, v);
  };
  app.finalizeSession();
  const w = app.state.data.workoutLog[0];
  assert.ok(w && w.id, '메모리에는 들어갔다');
  assert.equal(app.state.storageError, true);
  const kept = app.storage.get(app.KEYS.ACTIVE_SESSION);
  assert.ok(kept, '진행 세션 키를 지우지 않는다');
  assert.equal(kept.pendingWorkoutId, w.id, '다시 저장할 때 같은 id 를 쓰도록 표시');
  app.state.completedSession = null;
  app.setTab('home');
  app.setTab('stats');
  assert.equal(app.state.data.workoutLog.length, 1, '기록 탭에서도 메모리 기록 유지');
  assert.equal(app.state.data.workoutLog[0].id, w.id);
  app.storage.set = orig;
});

test('1 다시 열어 저장 — 같은 id 로 한 번만 들어가고 진행 세션 키가 지워진다', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app);
  s.exercises[0].sets[0].completed = true;
  s.pendingWorkoutId = 'w_1_abcde';
  app.finalizeSession();
  assert.equal(app.state.data.workoutLog.length, 1);
  assert.equal(app.state.data.workoutLog[0].id, 'w_1_abcde');
  assert.equal(app.storage.get(app.KEYS.ACTIVE_SESSION), null);
  // 이미 그 id 가 기록에 있으면(나중에 다른 저장이 성공한 경우) 또 넣지 않는다
  const s2 = startSession(app, { log: plain(app.state.data.workoutLog) });
  s2.exercises[0].sets[0].completed = true;
  s2.pendingWorkoutId = 'w_1_abcde';
  app.finalizeSession();
  assert.equal(app.state.data.workoutLog.filter((x) => x.id === 'w_1_abcde').length, 1, '중복 저장 없음');
});

// ── 2. 두 번 누름 잠금 ──
test('2 「N회 완료」 뒤 350ms 동안 같은 자리 단추가 눌리지 않는다', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app, { source: 'base', sets: [mkClaude(60), { ...mkClaude(40), role: 'drop' }, mkClaude(60)] });
  app.completeCurrentSet();
  assert.equal(s.exercises[0].sets[0].completed, true);
  app.completeCurrentSet();                       // 드롭 세트 완료 자리 — 바로 또 누름
  assert.equal(s.exercises[0].sets[1].completed, false, '잠금 중에는 다음 세트가 끝나지 않는다');
  assert.equal(app.sessionTapOk(), false, '휴식 단추도 잠금');
  app.state._tapLockUntil = 0;                    // 350ms 지남
  assert.equal(app.sessionTapOk(), true);
  app.completeCurrentSet();
  assert.equal(s.exercises[0].sets[1].completed, true);
  const html = app.renderWorkoutSession();
  assert.ok(/sessionTapOk\(\)&amp;&amp;skipRest\(\)|sessionTapOk\(\)&&skipRest\(\)/.test(html), '휴식 건너뛰기도 잠금을 본다');
});

// ── 3. 한 번 눌러 완료의 기본 횟수 ──
test('3 기본 횟수 — 지난번 같은 세트가 범위 안이면 그 값, 위면 상한, 아래·없으면 하한', () => {
  const app = loadApp();
  fakeDom(app);
  const name = '해머 인클라인 체스트 프레스';
  const s = startSession(app, { log: lastLog(app, name, [11, 13, 9]) });
  const ex = s.exercises[0];
  assert.ok(app.renderWorkoutSession().includes('11회 완료'), '단추 글자');
  app.completeCurrentSet();
  assert.equal(ex.sets[0].reps, 11, '범위 안 → 지난번 값');
  app.state.restTimer = null; app.state._tapLockUntil = 0;
  app.completeCurrentSet();
  assert.equal(ex.sets[1].reps, 12, '범위 위 → 상한');
  app.state.restTimer = null; app.state._tapLockUntil = 0;
  assert.ok(app.renderWorkoutSession().includes('10회 완료'));
  app.adjustNowReps(1);                           // −/+ 시작 값도 같은 값(10 → 11)
  assert.equal(ex.sets[2].reps, 11);
  assert.equal(app.sessionGoalText(ex.sets[2], ex), '10~12', '목표 글자는 처방 그대로');
  // 지난 기록이 없으면 하한
  const s2 = startSession(app);
  app.completeCurrentSet();
  assert.equal(s2.exercises[0].sets[0].reps, 10);
});

// 주 세션 결정(11-29): 기본 루틴 세트는 엔진이 정한 목표(지난 최대 +1 등 — 이미 지난 기록을 반영)를 그대로 쓴다.
// 지난번 값 규칙은 Claude 세트(처방이 범위로 온 세트)에만.
test('3 기본 루틴 세트는 엔진 목표 그대로(범위 안일 때)', () => {
  const app = loadApp();
  fakeDom(app);
  const name = '바벨 벤치 프레스';
  const base = (r) => ({ weight: 60, reps: r, repsTarget: r, isWarmup: false, completed: false, role: 'work', rest: 120 });
  const s = startSession(app, { source: 'base', name, targetReps: '8-10', sets: [base(10), base(8)], log: lastLog(app, name, [9, 12]) });
  const ex = s.exercises[0];
  assert.ok(app.renderWorkoutSession().includes('10회 완료'));
  app.completeCurrentSet();
  assert.equal(ex.sets[0].reps, 10, '엔진 목표 10');
  app.state.restTimer = null; app.state._tapLockUntil = 0;
  app.completeCurrentSet();
  assert.equal(ex.sets[1].reps, 8, '엔진 목표 8');
});

// ── 4. 기본 루틴 목표 표시 ──
test('4 기본 루틴 세트 목표는 범위(8~10회)로', () => {
  const app = loadApp();
  fakeDom(app);
  const base = (r, extra = {}) => ({ weight: 60, reps: r, repsTarget: r, isWarmup: false, completed: false, role: 'work', rest: 120, ...extra });
  const s = startSession(app, { source: 'base', name: '바벨 벤치 프레스', targetReps: '8-10', sets: [base(8), base(12, { role: 'backoff' })] });
  const ex = s.exercises[0];
  assert.equal(app.sessionGoalText(ex.sets[0], ex), '8~10');
  assert.equal(app.sessionGoalText(ex.sets[1], ex), '12', '세트법이 범위 밖으로 정한 횟수는 그 값');
  assert.ok(app.renderWorkoutSession().includes('8~10회'));
});

// ── 5. 방치 세션 뒤로 ──
test('5 방치 세션 — 버리기 확인 창은 뒤로로 닫히고 시트로 돌아간다, 유산소 화면에서는 뒤로가 동작', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app, { startTime: Date.now() - 7 * 3600000 });
  s.exercises[0].sets[0].completed = true;
  app.state.activeSession = null;
  app.state.staleSession = s;
  app.state.currentTab = 'home';
  const overlay = { isConnected: true, removed: 0, remove() { this.removed++; this.isConnected = false; }, setAttribute() {} };
  app.showConfirm = () => { app.document.body.lastElementChild = overlay; };
  app.staleSessionDiscard();
  assert.equal(app.getTopLayer(), 'confirmDialog');
  assert.equal(app.navBack(), true);
  assert.equal(overlay.removed, 1, '확인 창이 닫힌다');
  assert.equal(app.getTopLayer(), 'staleSession', '시트로 돌아간다');
  assert.equal(app.navBack(), true, '시트는 뒤로를 흡수');
  assert.ok(app.state.staleSession, '시트는 그대로');
  // 진행 중 유산소와 함께 복원
  app.state.cardio = { phase: 'running' };
  assert.equal(app.getTopLayer(), 'cardioSession');
});

// ── 6. 유산소 하위 화면 ──
test('6 켜진 운동 탭을 다시 누르면 유산소 하위 화면을 닫는다', () => {
  const app = loadApp();
  fakeDom(app);
  app.state.currentTab = 'workout';
  app.state.workoutCardioOpen = true;
  app.setTab('workout');
  assert.equal(app.state.workoutCardioOpen, false);
  assert.equal(app.state.currentTab, 'workout');
});

// ── 7. 완료 화면 날짜 KST ──
test('7 완료 화면 날짜는 KST(getDateStr) 기준', () => {
  const app = loadApp();
  fakeDom(app);
  const t = Date.parse('2026-11-29T16:30:00Z');   // KST 11월 30일 01:30 (월)
  app.state.completedSession = { sessionName: '상체 A', duration: 50, exerciseCount: 1, setCount: 3, exercises: [], newPRs: [], bests: [], date: new Date(t) };
  const html = app.renderWorkoutComplete();
  assert.ok(html.includes('11월 30일 월요일'), html.slice(0, 400));
});

// ── 8. 운동 중 닫기 확인 ──
test('8 완료 세트가 있을 때 닫기(X)와 뒤로는 같은 확인 한 번 뒤에 저장', () => {
  for (const fromBack of [false, true]) {
    const app = loadApp();
    fakeDom(app);
    const s = startSession(app);
    s.exercises[0].sets[0].completed = true;
    const asked = [];
    let ok = null;
    app.showConfirm = (msg, fn, opts) => { asked.push({ msg, opts: plain(opts || {}) }); ok = fn; };
    app.endSession(fromBack);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].msg, '운동을 끝낼까요?');
    assert.equal(asked[0].opts.confirmLabel, '저장하고 끝내기');
    assert.equal(asked[0].opts.cancelLabel, '계속하기');
    assert.ok(app.state.activeSession, '확인 전에는 저장하지 않는다');
    ok();
    assert.equal(app.state.activeSession, null);
    assert.equal(app.state.data.workoutLog.length, 1);
  }
});
