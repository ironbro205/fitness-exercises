// 3-나 운동 중 화면 — 한 번 눌러 완료 · 무게 직접 입력 · 방치 세션 · finalizeSession 날짜·시간 · 휴식 1초 시계
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './_harness.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));

// 눌러서 쓰는 DOM 몇 개만 흉내 낸다(id → 같은 객체)
function fakeDom(app) {
  const els = {};
  app.document = {
    visibilityState: 'visible',
    activeElement: null,
    getElementById: (id) => (els[id] = els[id] || { id, hidden: id === 'np-weight-input', value: '', textContent: '', innerHTML: '', className: '', setAttribute() {}, focus() {}, select() {} }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  return els;
}

function startSession(app, opts = {}) {
  app.state.data.workoutLog = opts.log || [];
  app.state.restTimer = null;
  app.state.editingSet = null;
  const mk = (w, extra = {}) => ({ weight: w, reps: 10, repsMax: 12, isWarmup: false, completed: false, role: 'work', rest: 90, ...extra });
  app.state.activeSession = {
    sessionType: 'upper', sessionName: '상체 A', source: 'claude',
    startTime: opts.startTime || Date.now() - 30 * 60000,
    currentExerciseIdx: 0,
    exercises: [{ name: opts.name || '해머 인클라인 체스트 프레스', targetReps: '10-12', note: '약한 쪽 팔 기준으로 멈추기.',
      sets: [mk(40, { isWarmup: true, reps: 10, repsMax: undefined }), mk(60), mk(60), mk(60)] }],
  };
  return app.state.activeSession;
}

test('한 번 눌러 완료 — 지금 세트를 목표 횟수로 기록하고 휴식을 시작한다', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app);
  const ex = s.exercises[0];
  app.completeCurrentSet();            // 워밍업
  assert.equal(ex.sets[0].completed, true);
  app.state.restTimer = null;
  app.state._tapLockUntil = 0;         // 고침 B: 「N회 완료」 뒤 350ms 두 번 누름 잠금 — 시간이 지난 것으로 둔다
  app.completeCurrentSet();            // 1세트 — 누르기 한 번
  assert.equal(ex.sets[1].completed, true);
  assert.equal(ex.sets[1].reps, 10, '목표 하단(10)으로 기록');
  assert.equal(ex.sets[1].weight, 60);
  assert.ok(app.state.restTimer, '휴식 시작');
  assert.equal(app.state.restTimer.setIdx, 1);
  // 휴식 중에는 s4 화면, 링·남은 시간 id 가 있다
  const html = app.renderWorkoutSession();
  assert.ok(html.includes('id="rest-ring-fg"') && html.includes('id="rest-time-text"') && html.includes('건너뛰기'));
  assert.ok(html.includes('다음 2세트'), '다음 세트 안내');
  app.state.restTimer = null;
  // 횟수 −/+ 는 지금 세트에만, 목표 글자는 처방값 그대로
  app.adjustNowReps(1);
  assert.equal(ex.sets[2].reps, 11);
  assert.equal(app.sessionGoalText(ex.sets[2]), '10~12');
  assert.ok(app.renderWorkoutSession().includes('11회 완료'));
});

test('무게 직접 입력 — 62.5 는 62.5 로 남고 기록에도 62.5', () => {
  const app = loadApp();
  const els = fakeDom(app);
  const s = startSession(app);
  s.exercises[0].sets[0].completed = true;
  app.editNowWeight();
  assert.equal(els['np-weight-input'].hidden, false, '입력칸이 열린다');
  els['np-weight-input'].value = '62.5';
  app.commitNowWeight();
  assert.equal(s.exercises[0].sets[1].weight, 62.5, '장비 단위로 바꾸지 않는다');
  assert.equal(els['np-weight-btn'].textContent, '62.5');
  assert.equal(app.storage.get(app.KEYS.ACTIVE_SESSION).exercises[0].sets[1].weight, 62.5, '저장된다');
  assert.equal(s.exercises[0].sets[2].weight, 60, '다른 세트는 그대로');
  app.completeCurrentSet();
  app.finalizeSession();
  const w = app.state.data.workoutLog[0];
  assert.deepEqual(plain(w.exercises[0].weights), [62.5]);
  assert.equal(w.exercises[0].maxWeight, 62.5);
  // 원판 기구는 「양쪽 합」
  assert.ok(app.isPlateLoaded('해머 인클라인 체스트 프레스'));
});

test('종목 편집 시트 — 무게 직접 입력칸(step any)으로 남은 세트 무게를 62.5 로', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app);
  app.openExerciseEdit('session', 0);
  const html = app.buildExerciseEditSheetHtml();
  assert.ok(html.includes('id="ex-edit-weight-input"') && html.includes('step="any"') && html.includes('inputmode="decimal"'));
  app.commitExerciseEditWeight('62.5');
  assert.deepEqual(s.exercises[0].sets.filter((x) => !x.isWarmup).map((x) => x.weight), [62.5, 62.5, 62.5]);
  assert.equal(s.exercises[0].sets[0].weight, 40, '워밍업은 그대로');
});

test('finalizeSession — 날짜·시작 시각은 세션 시작 기준, 시간 상한 240분, 정본 이름, id 따로', () => {
  const app = loadApp();
  fakeDom(app);
  const start = Date.now() - 7 * 3600000;
  const s = startSession(app, { startTime: start, name: '햄스트링 컬' });
  s.exercises[0].sets[1].completed = true;
  app.finalizeSession();
  const w = app.state.data.workoutLog[0];
  assert.equal(w.duration, 240);
  assert.equal(w.startTime, start);
  assert.equal(w.date, app.getDateStr(new Date(start)));
  assert.equal(w.exercises[0].name, '라잉 레그 컬');
  assert.ok(String(w.id).startsWith('w_') && w.id !== 'w_' + start);
  assert.equal(app.state.completedSession.duration, 240);
  assert.equal(app.state.completedSession.saveFailed, false);
});

test('finalizeSession — 저장 실패면 완료 화면에 경고와 백업 내려받기', () => {
  const app = loadApp();
  fakeDom(app);
  const s = startSession(app);
  s.exercises[0].sets[1].completed = true;
  const orig = app.storage.set;
  app.storage.set = (k, v) => (k === app.KEYS.WORKOUT_LOG ? false : orig.call(app.storage, k, v));
  app.finalizeSession();
  app.storage.set = orig;
  assert.equal(app.state.completedSession.saveFailed, true);
  const html = app.renderWorkoutComplete();
  assert.ok(html.includes('기록이 저장되지 않았어요') && html.includes('downloadSessionBackup()'));
});

test('완료 화면 — 직전 같은 세션 대비 본 세트 수 한 줄, 최고 기록 목록', () => {
  const app = loadApp();
  fakeDom(app);
  const log = [{ id: 'w_old', date: app.addDaysStr(app.getTodayStr(), -7), sessionName: '상체 A', sets: 1,
    exercises: [{ name: '해머 인클라인 체스트 프레스', setsDetail: [{ weight: 55, reps: 10 }] }] }];
  const s = startSession(app, { log });
  s.exercises[0].sets[0].completed = true;
  app.completeCurrentSet();                       // 60×10 → 지난 최고 55 보다 무겁다
  assert.deepEqual(plain(s.exercises[0].sets[1].newBest), ['weight', 'e1rm']);
  app.state.restTimer = null;
  app.state._tapLockUntil = 0;                    // 고침 B: 두 번 누름 잠금(350ms)이 지난 것으로 둔다
  app.completeCurrentSet();                       // 같은 60×10 — 오늘 이미 한 세트를 넘지 못한다
  assert.equal(s.exercises[0].sets[2].newBest, undefined);
  app.finalizeSession();
  const html = app.renderWorkoutComplete();
  assert.ok(html.includes('지난번보다 본 세트 <span class="num">1</span>개 많아요'));
  assert.ok(html.includes('최고 기록') && html.includes('최고 무게'));
});

test('방치 세션 — 이어서 하기 / 저장하고 끝내기(240분) / 버리기', () => {
  const mkStale = (app) => {
    const s = startSession(app, { startTime: Date.now() - 7 * 3600000 });
    s.exercises[0].sets[1].completed = true;
    app.state.activeSession = null;
    app.state.staleSession = s;
    return s;
  };
  // 이어서 하기
  let app = loadApp(); fakeDom(app);
  let s = mkStale(app);
  assert.equal(app.getTopLayer(), 'staleSession');
  assert.ok(app.renderStaleSessionSheet().includes('세트 했어요'));
  app.staleSessionResume();
  assert.equal(app.state.activeSession, s);
  assert.equal(app.state.staleSession, null);
  // 저장하고 끝내기
  app = loadApp(); fakeDom(app);
  s = mkStale(app);
  app.staleSessionSave();
  assert.equal(app.state.data.workoutLog[0].duration, 240);
  assert.equal(app.state.data.workoutLog[0].date, app.getDateStr(new Date(s.startTime)));
  assert.equal(app.state.activeSession, null);
  // 버리기 — 확인 한 번
  app = loadApp(); fakeDom(app);
  mkStale(app);
  app.storage.set(app.KEYS.ACTIVE_SESSION, app.state.staleSession);
  let asked = 0;
  app.showConfirm = (msg, ok) => { asked++; ok(); };
  app.staleSessionDiscard();
  assert.equal(asked, 1);
  assert.equal(app.state.staleSession, null);
  assert.equal(app.storage.get(app.KEYS.ACTIVE_SESSION), null);
  assert.equal(app.state.data.workoutLog.length, 0, '기록하지 않는다');
});

test('1초 시계 — 휴식 중에는 다시 그리지 않고, 끝날 때 한 번만 그린다', () => {
  const app = loadApp();
  const els = fakeDom(app);
  startSession(app);
  let renders = 0;
  app.render = () => { renders++; };
  app.state.restTimer = { startTime: Date.now() - 5000, duration: 90, exerciseIdx: 0, setIdx: 1 };
  app.sessionTick();
  assert.equal(renders, 0);
  assert.equal(els['rest-time-text'].textContent, '1:25');
  app.subtractRestTime();
  assert.equal(app.state.restTimer.duration, 80);
  assert.equal(renders, 0, '−10초도 다시 그리지 않는다');
  app.state.restTimer.startTime = Date.now() - 81000;
  app.sessionTick();
  assert.equal(app.state.restTimer, null);
  assert.equal(renders, 1);
  app.sessionStopRuntime();
});
