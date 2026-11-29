// 대폭 업데이트 2-가 (2026-11-29) — 데이터·로직 시험. 지시서 docs/big-update-spec.md 「2-가」.
// 무게 반올림·표시, 원판 기구, 종목 이름 정리(별칭·옛 기록 이전), 종목 추가·메타 고침,
// 방치 세션·세션 시간, 저장 실패 표시, 기록 진행 계산, CSV, 서버 백업 연결.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './_harness.mjs';

const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
// 앱(vm) 쪽 배열·객체는 프로토타입이 달라 그대로 비교하면 틀린다 — 둘 다 평범한 값으로 바꿔 비교한다.
const eq = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);
const squash = (s) => String(s).toLowerCase().replace(/\s+/g, '');

function fakeFetch(app, routes) {
  const calls = [];
  app.fetch = (url, init) => {
    calls.push({ url, init });
    const handler = routes && routes[url];
    const body = handler ? handler(init) : { ok: true };
    const status = (body && body.__status) || 200;
    return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
  };
  return calls;
}
const withToken = (app) => app.storage.set(app.KEYS.SYNC_TOKEN, 'qa-token-0123456789abcdef');

// ═══ 무게 ═══
test('roundUserWeight — 장비 단위로 맞추지 않고 소수 둘째 자리까지', () => {
  const app = loadApp();
  assert.equal(app.roundUserWeight(62.5), 62.5);
  assert.equal(app.roundUserWeight(61), 61);
  assert.equal(app.roundUserWeight(13), 13, '덤벨 13 은 14 가 되지 않는다');
  assert.equal(app.roundUserWeight(62.5 + 5), 67.5, '± 는 정확히 더한다');
  assert.equal(app.roundUserWeight(0.1 + 0.2), 0.3);
  assert.equal(app.roundUserWeight(62.456), 62.46);
  assert.equal(app.roundUserWeight('62.5'), 62.5);
  assert.equal(app.roundUserWeight(-5), 0);
  assert.equal(app.roundUserWeight(0), 0);
  assert.equal(app.roundUserWeight(null), null, '맨몸(무게 없음)은 그대로');
  // 앱 엔진 쪽 스냅은 그대로
  assert.equal(app.snapWeightToEquipment(62.5, '레그 프레스'), 65);
});

test('formatWeight — 끝자리 0 없이, 무게 글자 자리에 쓰인다', () => {
  const app = loadApp();
  assert.equal(app.formatWeight(62.5), '62.5');
  assert.equal(app.formatWeight(60), '60');
  assert.equal(app.formatWeight(60.0), '60');
  assert.equal(app.formatWeight(62.25), '62.25');
  assert.equal(app.formatWeight(0.1 + 0.2), '0.3');
  assert.equal(app.formatWeight(-0), '0');
  assert.equal(app.formatWeight(null), '');
  assert.equal(app.formatWeight(undefined), '');
  assert.equal(app.formatSetsSummary([{ weight: 62.5, reps: 8 }, { weight: 62.5, reps: 7 }, { weight: 0.1 + 0.2, reps: 10 }]),
    '62.5kg × 8, 7회 / 0.3kg × 10회');
  assert.equal(app.claudeWeightText(62.5, false), '62.5kg');
});

test('Claude 계획 무게 — 세션에 그대로 들어오고, 손 편집 ± 도 반올림 없음 · 종목 교체만 장비 단위', () => {
  const app = loadApp();
  const ex = app.buildClaudeSessionExercise({ name: '레그 프레스', note: '', claudeSets: [
    { weight: 62.5, reps: '8-10', warmup: false, restSec: 120 }, { weight: 62.5, reps: '8-10', warmup: false, restSec: 120 }] });
  eq(ex.sets.map((s) => s.weight), [62.5, 62.5]);
  assert.equal(app.applyClaudeSessionEdit(ex, 'weight', 5), true);
  eq(ex.sets.map((s) => s.weight), [67.5, 67.5], '62.5 + 5 = 67.5 (70 으로 스냅하지 않는다)');
  const prev = { name: '덤벨 벤치 프레스', claudeSets: [{ weight: 13, reps: '10', warmup: false, restSec: 90 }] };
  assert.equal(app.applyClaudeExerciseEdit(prev, 'weight', 1), true);
  assert.equal(prev.claudeSets[0].weight, 14);
  assert.equal(app.claudeShownWeight(21, '덤벨 벤치 프레스'), 21);
  app.swapClaudeSessionExercise(ex, '머신 체스트 프레스');
  eq(ex.sets.map((s) => s.weight), [70, 70], '교체는 새 장비 단위로 맞춘다(67.5 → 5kg 단위 70)');
});

// ═══ 원판 기구 ═══
test('원판 기구 — plateLoaded 8개, isPlateLoaded, 추정 장비 없음', () => {
  const app = loadApp();
  const plate = ['hammer_chest_press', 'hammer_incline_chest_press', 'hammer_row', 't_bar_row', 'hack_squat', 'leg_press', 'v_squat', 'plate_lat_pulldown'];
  Object.keys(app.GYM_EQUIPMENT).forEach((id) => {
    assert.equal(app.GYM_EQUIPMENT[id].plateLoaded === true, plate.includes(id), id);
    assert.notEqual(app.GYM_EQUIPMENT[id].source, 'inferred', id + ' 은 stated 로 바뀌어야 한다');
  });
  ['해머 체스트 프레스', '해머 인클라인 체스트 프레스', '해머 로우', 'T 바 로우', '핵 스쿼트', '레그 프레스', '브이 스쿼트',
    '리버스 브이 스쿼트', '플레이트 랫 풀 다운', '플레이트 랫 풀다운'].forEach((n) => assert.equal(app.isPlateLoaded(n), true, n));
  ['머신 체스트 프레스', '덤벨 벤치 프레스', '랫 풀 다운', '바벨 스쿼트', ''].forEach((n) => assert.equal(app.isPlateLoaded(n), false, n));
});

// ═══ 종목 이름 정리 ═══
const NEW_ALIASES = {
  '리스트컬': '바벨 리스트 컬', '리스트 컬': '바벨 리스트 컬', '리버스 리스트 컬': '리버스 바벨 리스트 컬',
  '라잉 레그컬': '라잉 레그 컬', '머신 라잉 레그 컬': '라잉 레그 컬', '햄스트링 컬': '라잉 레그 컬',
  '케이블 푸시다운': '케이블 푸시 다운', '플레이트 랫 풀다운': '플레이트 랫 풀 다운',
  '원 암 레터럴 레이즈 머신': '머신 원 암 레터럴 레이즈', '케이블 페이스 풀': '페이스 풀',
  '스미스 벤치 프레스': '스미스 머신 벤치 프레스', '스미스 숄더 프레스': '스미스 머신 오버헤드 프레스',
  '스미스 업라이트 로우': '업라이트 로우', '바벨 리버스 컬': '이지 바 리버스 컬',
  '바벨 스티프 레그 데드리프트': '스티프 데드리프트', '힙 어브덕션': '머신 힙 어브덕션',
  '힙 쓰러스트': '머신 힙 쓰러스트', '루마니안 데드리프트': '바벨 루마니안 데드리프트', '덤벨 풀오버': '풀오버',
};

test('별칭 표 — 새 별칭 전부, 정본은 종목표에 있고 별칭의 별칭은 없다', () => {
  const app = loadApp();
  Object.keys(NEW_ALIASES).forEach((old) => assert.equal(app.canonicalExerciseName(old), NEW_ALIASES[old], old));
  assert.equal(app.canonicalExerciseName('랫풀다운'), '랫 풀 다운', '기존 별칭 유지');
  Object.keys(app.EXERCISE_ALIASES_1RM).forEach((alias) => {
    const c = app.EXERCISE_ALIASES_1RM[alias];
    assert.ok(app.EXERCISE_BODY_PART_MAP[c], `정본 "${c}" 이 종목표에 없다`);
    assert.equal(app.EXERCISE_ALIASES_1RM[c], undefined, `"${c}" 가 또 별칭이다(두 번 돌리면 결과가 달라진다)`);
  });
  ['머신 라잉 레그 컬', '햄스트링 컬', '힙 어브덕션', '힙 쓰러스트', '루마니안 데드리프트'].forEach((n) => {
    assert.equal(app.EXERCISE_BODY_PART_MAP[n], undefined, n + ' 은 종목표에서 빠지고 별칭으로만 남는다');
    assert.ok(app.getExercisePart(n), n + ' 옛 기록은 정본 정보로 센다');
  });
  assert.equal(app.INITIAL_1RM['머신 라잉 레그 컬'], undefined);
  assert.equal(app.INITIAL_1RM['라잉 레그 컬'], 60);
  ['루마니안 데드리프트', '스티프 레그 데드리프트', '스티프 레그드 데드리프트'].forEach((n) =>
    assert.equal(app.EXERCISE_AXIAL_LOAD[n], undefined, '축 하중 표에 옛 이름이 없다'));
  assert.equal(app.getExerciseAxialLoad('루마니안 데드리프트'), 'high', '옛 이름은 정본으로 찾는다');
  assert.equal(app.getExerciseClass('케이블 페이스 풀'), 'rehab', '클래스 덮어쓰기도 정본으로 찾는다');
});

test('Claude 카탈로그 — 같은 종목 두 이름이 없다 (별칭·공백만 다른 이름·같은 정본)', () => {
  const app = loadApp();
  const cat = app.buildClaudeCatalog();
  Object.keys(cat).forEach((k) => {
    const list = cat[k];
    assert.equal(new Set(list).size, list.length, k + ' 중복');
    const canon = list.map((n) => app.canonicalExerciseName(n));
    eq(canon, list, k + ': 별칭 이름이 들어 있다');
    const sq = list.map(squash);
    const dup = sq.filter((s, i) => sq.indexOf(s) !== i);
    eq(dup, [], k + ': 공백만 다른 이름');
  });
  const free = cat.free;
  [['라잉 레그 컬', '머신 라잉 레그 컬'], ['머신 힙 어브덕션', '힙 어브덕션'], ['바벨 루마니안 데드리프트', '루마니안 데드리프트'],
    ['머신 힙 쓰러스트', '힙 쓰러스트'], ['라잉 레그 컬', '햄스트링 컬']].forEach(([keep, gone]) => {
    assert.ok(free.includes(keep), keep);
    assert.ok(!free.includes(gone), gone);
  });
  // 스냅샷 무게표에도 정본 하나만
  assert.ok(!Object.keys(app.buildClaudeSnapshot().muscleWeights).includes('머신 라잉 레그 컬'));
});

// ═══ 종목 추가·메타 ═══
test('종목 추가 12개 — 메타·클래스·부위 무게·EXERCISES_BY_PRIMARY·카탈로그에 반영', () => {
  const app = loadApp();
  const want = {
    '케이블 Y 레이즈': ['shoulders_rear', ['traps'], 'light_isolation', 'cable', { shoulders_rear: 1, upper_back: 0.5 }],
    '케이블 리어 델트 플라이': ['shoulders_rear', ['upper_back'], 'light_isolation', 'cable', { shoulders_rear: 1, upper_back: 0.5 }],
    '체스트 서포티드 덤벨 리어 델트 레이즈': ['shoulders_rear', ['upper_back'], 'light_isolation', 'dumbbell', { shoulders_rear: 1, upper_back: 0.5 }],
    '베이지안 컬': ['biceps', [], 'isolation', 'cable', { biceps: 1 }],
    '케이블 프리처 컬': ['biceps', [], 'isolation', 'cable', { biceps: 1 }],
    '케이블 크로스 바디 트라이셉스 익스텐션': ['triceps', [], 'isolation', 'cable', { triceps: 1 }],
    '핵 스쿼트 카프 레이즈': ['calves', [], 'light_isolation', 'hack_squat', { calves: 1 }],
    '브이 스쿼트 카프 레이즈': ['calves', [], 'light_isolation', 'v_squat', { calves: 1 }],
    '스미스 스플릿 스쿼트': ['quads', ['glutes', 'hamstrings'], 'compound_heavy', 'smith', { quads: 1, glutes: 0.5, hamstrings: 0.5 }],
    '스미스 머신 루마니안 데드리프트': ['hamstrings', ['glutes'], 'compound_heavy', 'smith', { hamstrings: 1, glutes: 0.5 }],
    '싱글 레그 프레스': ['quads', ['glutes', 'hamstrings'], 'compound_moderate', 'leg_press', { quads: 1, glutes: 0.5, hamstrings: 0.5 }],
    '몬스터 워크': ['glutes_med', [], 'light_isolation', 'band', { glutes: 1 }],
  };
  const cat = app.buildClaudeCatalog();
  Object.keys(want).forEach((n) => {
    const [primary, secondary, cls, equip, weights] = want[n];
    const info = app.EXERCISE_BODY_PART_MAP[n];
    assert.ok(info, n);
    assert.equal(info.primary, primary, n);
    eq(plain(info.secondary), secondary, n);
    assert.equal(info.equipment, equip, n);
    assert.equal(app.getExerciseClass(n), cls, n);
    eq(plain(app.exerciseGroupWeights(n)), weights, n);
    assert.ok(app.EXERCISES_BY_PRIMARY[primary].includes(n), n + ' EXERCISES_BY_PRIMARY');
    assert.ok(cat.free.includes(n), n + ' 카탈로그');
  });
  ['베이지안 컬', '핵 스쿼트 카프 레이즈', '브이 스쿼트 카프 레이즈', '스미스 머신 루마니안 데드리프트'].forEach((n) =>
    assert.equal(app.EXERCISE_BODY_PART_MAP[n].stretched, true, n + ' stretched'));
  ['케이블 크로스 바디 트라이셉스 익스텐션', '스미스 스플릿 스쿼트', '싱글 레그 프레스'].forEach((n) =>
    assert.equal(app.isUnilateral(n), true, n + ' unilateral'));
  ['핵 스쿼트 카프 레이즈', '브이 스쿼트 카프 레이즈', '스미스 스플릿 스쿼트', '스미스 머신 루마니안 데드리프트'].forEach((n) =>
    assert.equal(app.getExerciseAxialLoad(n), 'high', n + ' axial'));
  // 인체도 — 근육 키가 전부 그려진다
  Object.keys(want).forEach((n) => assert.ok(app.buildMuscleMapBlock(n).length > 0, n + ' 인체도'));
});

test('메타 고침 — 축 하중·덤벨 로우 부위 무게·노르딕 컬 클래스·unilateral', () => {
  const app = loadApp();
  Object.entries({ '브이 스쿼트': 'high', '리버스 브이 스쿼트': 'high', '덤벨 불가리안 스플릿 스쿼트': 'mid', '불가리안 스플릿 스쿼트': 'mid',
    '덤벨 루마니안 데드리프트': 'mid', '바벨 로우': 'mid', '바벨 힙 쓰러스트': 'mid' })
    .forEach(([n, v]) => assert.equal(app.getExerciseAxialLoad(n), v, n));
  eq(plain(app.exerciseGroupWeights('덤벨 로우')), plain(app.exerciseGroupWeights('바벨 로우')), '다른 로우와 같은 부위 무게');
  eq(plain(app.exerciseGroupWeights('덤벨 로우')), { upper_back: 1, lats: 0.5, biceps: 0.5 });
  assert.equal(app.getExerciseClass('노르딕 컬'), 'compound_heavy');
  assert.equal(app.EXERCISE_CLASS_RULES[app.getExerciseClass('노르딕 컬')].repMin, 6);
  ['덤벨 로우', '케이블 트라이셉스 킥백', '컨센트레이션 컬'].forEach((n) => assert.equal(app.isUnilateral(n), true, n));
});

test('이름 추측 — 리어·Y 레이즈·카프가 체스트·플라이·스쿼트보다 먼저', () => {
  const app = loadApp();
  assert.equal(app.getExercisePart('리어 델트 플라이 머신').primary, 'shoulders_rear');
  assert.equal(app.getExercisePart('체스트 서포티드 리어 델트 로우').primary, 'shoulders_rear');
  assert.equal(app.getExercisePart('인클라인 Y 레이즈').primary, 'shoulders_rear');
  assert.equal(app.getExercisePart('브이 스쿼트 카프').primary, 'calves', '브이 스쿼트(사두)에 걸리지 않는다');
  assert.equal(app.getExercisePart('핵 스쿼트 카프').primary, 'calves');
  assert.equal(app.getExercisePart('스탠딩 카프 레이즈 머신').equipment, 'smith', '카프가 든 키는 그대로 부분 매칭');
  assert.equal(app.getExercisePart('인클라인 벤치 플라이').primary, 'chest', '가슴 규칙은 그대로');
  assert.equal(app.getExercisePart('스쿼트 머신').primary, 'quads');
});

// ═══ 옛 기록 이름 이전 ═══
function oldData() {
  return {
    workoutLog: [
      { id: 'w2', date: '2026-11-20', startTime: 2, exercises: [
        { name: '머신 라잉 레그 컬', sets: 3, setsCount: 3, weights: [45, 45, 42.5], reps: [10, 9, 10],
          setsDetail: [{ weight: 45, reps: 10 }, { weight: 45, reps: 9 }, { weight: 42.5, reps: 10 }] },
        { name: '리스트컬', sets: 2, setsCount: 2, setsDetail: [{ weight: 20, reps: 15 }, { weight: 20, reps: 14 }] }] },
      { id: 'w1', date: '2026-11-10', startTime: 1, exercises: [
        { name: '햄스트링 컬', sets: 2, setsCount: 2, setsDetail: [{ weight: 40, reps: 12 }, { weight: 40, reps: 11 }] },
        { name: '레그 프레스', sets: 1, setsCount: 1, setsDetail: [{ weight: 62.5, reps: 10 }] }] },
    ],
    personalRecords: [{ id: 'p1', exerciseName: '힙 쓰러스트', weight: 80, reps: 8, date: '2026-11-10' }],
    oneRM: { '머신 라잉 레그 컬': 60, '라잉 레그 컬': 55, '햄스트링 컬': 70, '레그 프레스': 216 },
    setSchemes: { '루마니안 데드리프트': 'pyramid', '바벨 루마니안 데드리프트': 'straight', '케이블 푸시다운': 'drop' },
    activeSession: { startTime: 5, exercises: [{ name: '케이블 페이스 풀', sets: [{ weight: 20, reps: 15 }] }] },
    wizard: { workoutWizardStep: 2, generatedRoutine: { exercises: [{ name: '스미스 벤치 프레스' }] } },
    weekEdits: { '2026-11-23|PUSH': { rev: 'r1', exercises: [{ name: '덤벨 풀오버' }, { name: '케이블 플라이' }] } },
  };
}
const setCount = (log) => log.reduce((n, w) => n + w.exercises.reduce((m, e) => m + (e.setsDetail || []).length, 0), 0);

test('renameExercisesInData — 이름만 정본으로, 세트 수·날짜·무게 그대로 · 입력은 그대로', () => {
  const app = loadApp();
  const input = oldData();
  const before = plain(input);
  const res = app.renameExercisesInData(input);
  const out = res.data;
  eq(plain(input), before, '입력을 고치지 않는다');
  assert.ok(res.changed > 0);
  eq(out.workoutLog.map((w) => w.exercises.map((e) => e.name)),
    [['라잉 레그 컬', '바벨 리스트 컬'], ['라잉 레그 컬', '레그 프레스']]);
  assert.equal(setCount(out.workoutLog), setCount(input.workoutLog), '세트 수 같음');
  eq(out.workoutLog.map((w) => w.date), input.workoutLog.map((w) => w.date), '날짜 같음');
  const weights = (log) => log.map((w) => w.exercises.map((e) => [e.weights, e.setsDetail, e.sets, e.setsCount, e.reps]));
  eq(plain(weights(out.workoutLog)), plain(weights(input.workoutLog)), '무게·횟수·세트 칸 같음');
  assert.equal(out.personalRecords[0].exerciseName, '머신 힙 쓰러스트');
  eq(plain(out.oneRM), { '라잉 레그 컬': 70, '레그 프레스': 216 }, '1RM 은 같은 정본으로 합칠 때 큰 값');
  eq(plain(out.setSchemes), { '바벨 루마니안 데드리프트': 'straight', '케이블 푸시 다운': 'drop' }, '세트법은 정본 쪽 선택 우선');
  assert.equal(out.activeSession.exercises[0].name, '페이스 풀', '진행 중 세션');
  assert.equal(out.wizard.generatedRoutine.exercises[0].name, '스미스 머신 벤치 프레스', '마법사');
  eq(out.weekEdits['2026-11-23|PUSH'].exercises.map((e) => e.name), ['풀오버', '케이블 플라이'], '주간 손 편집본');
  assert.equal(out.weekEdits['2026-11-23|PUSH'].rev, 'r1');
  // 두 번 돌려도 같다
  const again = app.renameExercisesInData(out);
  assert.equal(again.changed, 0);
  eq(plain(again.data), plain(out));
});

function seed(app, data) {
  const K = app.KEYS;
  app.localStorage.removeItem(K.NAME_MIGRATION);
  app.localStorage.removeItem(K.BACKUP_BEFORE_RENAME);
  app.storage.set(K.WORKOUT_LOG, data.workoutLog);
  app.storage.set(K.PERSONAL_RECORDS, data.personalRecords);
  app.storage.set(K.ONE_RM_DATA, data.oneRM);
  app.storage.set(K.SET_SCHEMES, data.setSchemes);
  app.storage.set(K.ACTIVE_SESSION, data.activeSession);
  app.storage.set(K.WORKOUT_WIZARD, data.wizard);
  app.storage.set(K.WEEK_EDITS, data.weekEdits);
}

test('migrateExerciseNames — 백업을 먼저 남기고 한 번만 바꾼다', () => {
  const app = loadApp();
  const K = app.KEYS;
  seed(app, oldData());
  const r = app.migrateExerciseNames('2026-11-29T00:00:00.000Z');
  assert.equal(r.ok, true);
  assert.ok(r.changed > 0);
  const backup = app.storage.get(K.BACKUP_BEFORE_RENAME);
  assert.equal(backup.app, 'fitness', '내보내기와 같은 모양');
  assert.equal(backup.data[K.WORKOUT_LOG][0].exercises[0].name, '머신 라잉 레그 컬', '백업은 바꾸기 전 이름');
  assert.ok(!(K.BACKUP_BEFORE_RENAME in app.buildBackupObject().data), '내보내기 파일에는 안 담는다');
  assert.equal(app.storage.get(K.WORKOUT_LOG)[1].exercises[0].name, '라잉 레그 컬');
  eq(app.storage.get(K.ONE_RM_DATA), { '라잉 레그 컬': 70, '레그 프레스': 216 });
  assert.equal(app.storage.get(K.ACTIVE_SESSION).exercises[0].name, '페이스 풀');
  assert.ok(app.storage.get(K.NAME_MIGRATION));
  const log = app.storage.get(K.WORKOUT_LOG);
  assert.equal(app.migrateExerciseNames().skipped, 'done', '두 번째는 건너뛴다');
  eq(app.storage.get(K.WORKOUT_LOG), log);
});

test('migrateExerciseNames — 백업 저장이 실패하면 이름을 바꾸지 않는다(다음에 다시)', () => {
  const app = loadApp();
  const K = app.KEYS;
  seed(app, oldData());
  const orig = app.localStorage.setItem;
  app.localStorage.setItem = (k, v) => { if (k === K.BACKUP_BEFORE_RENAME) throw new Error('QuotaExceededError'); return orig(k, v); };
  const r = app.migrateExerciseNames();
  assert.equal(r.ok, false);
  assert.equal(r.error, 'backup_failed');
  assert.equal(app.storage.get(K.WORKOUT_LOG)[0].exercises[0].name, '머신 라잉 레그 컬', '기록 그대로');
  assert.equal(app.storage.get(K.NAME_MIGRATION), null, '완료 표시 없음 → 다음 시작 때 다시');
  assert.equal(app.state.storageError, false, '이름 정리 전 백업 실패는 저장 실패 경고를 켜지 않는다');
  eq(plain(app.state.storageErrorKeys), []);
  app.localStorage.setItem = orig;
  assert.equal(app.migrateExerciseNames().ok, true, '용량이 생기면 그때 바꾼다');
});

test('migrateExerciseNames — 쓰다가 실패하면 원래 값으로 되돌린다', () => {
  const app = loadApp();
  const K = app.KEYS;
  seed(app, oldData());
  const orig = app.localStorage.setItem;
  let n = 0;
  app.localStorage.setItem = (k, v) => { if (k === K.ONE_RM_DATA && n++ === 0) throw new Error('quota'); return orig(k, v); };
  const r = app.migrateExerciseNames();
  app.localStorage.setItem = orig;
  assert.equal(r.error, 'write_failed');
  assert.equal(app.storage.get(K.WORKOUT_LOG)[0].exercises[0].name, '머신 라잉 레그 컬', '앞서 쓴 기록도 되돌렸다');
  assert.equal(app.storage.get(K.NAME_MIGRATION), null);
  assert.equal(app.state.storageError, false, '이전 쓰기 실패는 경고를 켜지 않는다(다음 실행에 다시)');
  eq(plain(app.state.storageErrorKeys), []);
});

test('noteStorageResult — 되돌리기로 원래 값이 다시 써진 키는 오류 목록에서 빠진다', () => {
  const app = loadApp();
  const K = app.KEYS;
  seed(app, oldData());
  app.state.storageErrorKeys = [K.ONE_RM_DATA, K.BODY_LOG];
  app.state.storageError = true;
  const orig = app.localStorage.setItem;
  let n = 0;
  app.localStorage.setItem = (k, v) => { if (k === K.ONE_RM_DATA && n++ === 0) throw new Error('quota'); return orig(k, v); };
  app.migrateExerciseNames();
  app.localStorage.setItem = orig;
  eq(plain(app.state.storageErrorKeys), [K.BODY_LOG], '되돌려 쓴 1RM 키는 지우고, 상관없는 키는 남긴다');
  assert.equal(app.state.storageError, true);
});

test('restoreFromBackup — 실패 뒤 되돌린 키는 오류 목록에 남지 않는다', () => {
  const app = loadApp();
  const K = app.KEYS;
  app.storage.set(K.WORKOUT_LOG, [{ id: 'old', date: '2026-11-01', exercises: [] }]);
  const file = app.buildBackupObject();
  file.data[K.WORKOUT_LOG] = [{ id: 'new', date: '2026-11-02', exercises: [{ name: '레그 프레스', setsDetail: [{ weight: 60, reps: 10 }] }] }];
  const orig = app.localStorage.setItem;
  let n = 0;
  app.localStorage.setItem = (k, v) => { if (k === K.WORKOUT_LOG && n++ === 0) throw new Error('quota'); return orig(k, v); };
  const r = app.restoreFromBackup(file);
  app.localStorage.setItem = orig;
  assert.equal(r.ok, false);
  assert.equal(app.storage.get(K.WORKOUT_LOG)[0].id, 'old');
  eq(plain(app.state.storageErrorKeys), []);
  assert.equal(app.state.storageError, false);
});

test('이름 정리 전 백업 — 60일 지나면 지우고, 복원하면 완료 표시가 지워진다', () => {
  const app = loadApp();
  const K = app.KEYS;
  const now = Date.parse('2026-11-29T00:00:00Z');
  app.storage.set(K.BACKUP_BEFORE_RENAME, { app: 'fitness', version: 1, exportedAt: '2026-10-20T00:00:00Z', data: {} });
  assert.equal(app.pruneBackupBeforeRename(now), false, '40일은 남긴다');
  app.storage.set(K.BACKUP_BEFORE_RENAME, { app: 'fitness', version: 1, exportedAt: '2026-09-29T00:00:00Z', data: {} });
  assert.equal(app.pruneBackupBeforeRename(now), true, '61일은 지운다');
  assert.equal(app.storage.get(K.BACKUP_BEFORE_RENAME), null);
  app.storage.set(K.NAME_MIGRATION, { at: 'x' });
  const res = app.restoreFromBackup(JSON.stringify(app.buildBackupObject()));
  assert.equal(res.ok, true);
  assert.equal(app.storage.get(K.NAME_MIGRATION), null, '복원본의 옛 이름도 다음 시작 때 정리된다');
});

test('init — 이름 정리는 기록을 읽기 전에 돈다', () => {
  const app = loadApp();
  seed(app, oldData());
  app.localStorage.removeItem(app.KEYS.ACTIVE_SESSION);
  app.init();
  assert.equal(app.state.data.workoutLog[0].exercises[0].name, '라잉 레그 컬');
});

// ═══ 방치 세션·세션 시간 ═══
test('sessionDurationMin — 최대 240분, 거꾸로·빈 값은 0', () => {
  const app = loadApp();
  const t0 = Date.parse('2026-11-10T10:00:00Z');
  assert.equal(app.sessionDurationMin(t0, t0 + 62 * 60000 + 30000), 62);
  assert.equal(app.sessionDurationMin(t0, t0 + 1427 * 60000), 240, '11-10 PUSH 1427분 → 240');
  assert.equal(app.sessionDurationMin(t0, t0 - 1000), 0);
  assert.equal(app.sessionDurationMin(undefined, t0), 0);
  assert.equal(app.SESSION_MAX_MIN, 240);
});

test('방치 세션 — 6시간 넘으면 staleSession 에 두고 활성으로 올리지 않는다', () => {
  const app = loadApp();
  const K = app.KEYS;
  // 실제로 시작한 세션 모양을 쓰고 시작 시각만 옮긴다
  const sess = (ageMs) => {
    const s = loadApp();
    s.selectBodyPart('push');
    s.startGeneratedRoutine();
    const out = plain(s.state.activeSession);
    out.startTime = Date.now() - ageMs;
    out.sessionName = 'PUSH';
    return out;
  };
  app.storage.set(K.ACTIVE_SESSION, sess(7 * 3600 * 1000));
  app.state.activeSession = null;
  app.init();
  assert.equal(app.state.activeSession, null);
  assert.equal(app.state.staleSession.sessionName, 'PUSH');
  assert.ok(app.storage.get(K.ACTIVE_SESSION), '저장본은 지우지 않는다(시트가 고른다)');

  const b = loadApp();
  b.storage.set(K.ACTIVE_SESSION, sess(5 * 3600 * 1000));
  b.init();
  assert.ok(b.state.activeSession, '6시간 안이면 그대로 이어서');
  assert.equal(b.state.staleSession, null);
  assert.equal(b.isStaleSession({ startTime: 0 }, 6 * 3600 * 1000), false, '딱 6시간은 아직');
  assert.equal(b.isStaleSession({ startTime: 0 }, 6 * 3600 * 1000 + 1), true);
});

// ═══ 저장 안전 ═══
test('storage.set 실패 — storageError + 실패 키, 다시 저장되면 그 키는 빠진다', () => {
  const app = loadApp();
  const K = app.KEYS;
  assert.equal(app.state.storageError, false);
  const orig = app.localStorage.setItem;
  app.localStorage.setItem = (k, v) => { if (k === K.WORKOUT_LOG) throw new Error('quota'); return orig(k, v); };
  assert.equal(app.storage.set(K.WORKOUT_LOG, []), false);
  assert.equal(app.state.storageError, true);
  eq(plain(app.state.storageErrorKeys), [K.WORKOUT_LOG]);
  app.localStorage.setItem = orig;
  assert.equal(app.storage.set(K.WORKOUT_LOG, []), true);
  assert.equal(app.state.storageError, false);
  eq(plain(app.state.storageErrorKeys), []);
});

test('init — navigator.storage.persist() 를 요청한다(있을 때만)', () => {
  const app = loadApp();
  let called = 0;
  app.navigator.storage = { persist: () => { called++; return Promise.resolve(true); } };
  app.init();
  assert.equal(called, 1);
  app.navigator.storage = undefined;
  assert.doesNotThrow(() => app.init());
});

// ═══ 기록 진행 계산 ═══
function historyLog(app) {
  const d = (n) => app.addDaysStr(app.getTodayStr(), -n);
  return [
    { date: d(0), startTime: 30, sessionName: '하체 A', exercises: [
      { name: '라잉 레그 컬', setsDetail: [{ weight: 50, reps: 10 }, { weight: 52.5, reps: 8 }, { weight: 30, reps: 15, role: 'drop' }] }] },
    { date: d(0), startTime: 20, sessionName: '하체 B', exercises: [
      { name: '머신 라잉 레그 컬', setsDetail: [{ weight: 52.5, reps: 9 }] }] },
    { date: d(7), startTime: 10, sessionName: '하체 A', exercises: [
      { name: '햄스트링 컬', setsDetail: [{ weight: 20, reps: 10, isWarmup: true }, { weight: 45, reps: 10 }] },
      { name: '레그 프레스', weights: [100, 100], reps: [10, 9] }] },
    { date: d(40), startTime: 5, sessionName: '하체 A', exercises: [
      { name: '라잉 레그 컬', setsDetail: [{ weight: 40, reps: 12 }] }] },
  ];
}

test('getExerciseHistory — 날짜별 최고 세트·추정 1RM, 정본 이름으로 묶고 워밍업·드롭 제외', () => {
  const app = loadApp();
  const log = historyLog(app);
  const d = (n) => app.addDaysStr(app.getTodayStr(), -n);
  const h = app.getExerciseHistory('라잉 레그 컬', 56, log);
  eq(h.map((x) => x.date), [d(40), d(7), d(0)], '날짜 오름차순');
  eq(plain(h[2].topSet), { weight: 52.5, reps: 9 }, '같은 날 두 세션을 합치고, 같은 무게면 횟수 많은 쪽');
  assert.equal(h[2].e1rm, app.calculate1RM(52.5, 9));
  eq(plain(h[1].topSet), { weight: 45, reps: 10 }, '워밍업 제외(옛 이름 햄스트링 컬도 같은 종목)');
  assert.equal(app.getExerciseHistory('머신 라잉 레그 컬', 56, log).length, 3, '옛 이름으로 물어도 같다');
  assert.equal(app.getExerciseHistory('라잉 레그 컬', 14, log).length, 2, '최근 14일만');
  assert.equal(app.getExerciseHistory('라잉 레그 컬', 0, log).length, 3, '0이면 전부');
  eq(plain(app.getExerciseHistory('레그 프레스', 30, log)[0].topSet), { weight: 100, reps: 10 }, '옛 weights·reps 기록');
  eq(app.getExerciseHistory('없는 종목', 30, log), []);
  app.state.data.workoutLog = log;
  assert.equal(app.getExerciseHistory('라잉 레그 컬', 56).length, 3, 'log 를 안 주면 state 기록');
});

test('getWorkoutCalendar — 그 달 날짜별 운동 횟수', () => {
  const app = loadApp();
  const log = [{ date: '2026-11-03' }, { date: '2026-11-03' }, { date: '2026-11-29' }, { date: '2026-10-31' }, { date: '2026-12-01' }, {}];
  eq(plain(app.getWorkoutCalendar(2026, 11, log)), { '2026-11-03': 2, '2026-11-29': 1 });
  eq(plain(app.getWorkoutCalendar(2026, 1, log)), {});
});

test('detectNewBest — 최고 무게(weight)·추정 1RM 최고(e1rm), 아니면 null', () => {
  const app = loadApp();
  const log = historyLog(app);
  // 지난 최고 무게 52.5(×9, e1rm 68.25)
  assert.equal(app.detectNewBest('라잉 레그 컬', { weight: 50, reps: 9 }, log), null);
  eq(plain(app.detectNewBest('라잉 레그 컬', { weight: 55, reps: 9 }, log)), ['weight', 'e1rm'], '무게가 올라 둘 다 최고');
  eq(plain(app.detectNewBest('라잉 레그 컬', { weight: 55, reps: 1 }, log)), ['weight'], '1회라도 최고 무게');
  eq(plain(app.detectNewBest('라잉 레그 컬', { weight: 52.5, reps: 10 }, log)), ['e1rm'], '같은 무게로 반복이 늘면 1RM 최고');
  assert.equal(app.detectNewBest('라잉 레그 컬', { weight: 40, reps: 13 }, log), null, '가벼운 무게 고반복은 최고 기록이 아님');
  eq(plain(app.detectNewBest('햄스트링 컬', { weight: 60, reps: 10 }, log)), ['weight', 'e1rm'], '옛 이름도 정본으로');
  assert.equal(app.detectNewBest('라잉 레그 컬', { weight: 80, reps: 10, isWarmup: true }, log), null, '워밍업은 아님');
  assert.equal(app.detectNewBest('라잉 레그 컬', { weight: 80, reps: 10, role: 'drop' }, log), null, '드롭은 아님');
  assert.equal(app.detectNewBest('처음 하는 종목', { weight: 80, reps: 10 }, log), null, '비교할 기록이 없으면 아님');
  assert.equal(app.detectNewBest('라잉 레그 컬', { weight: null, reps: 30 }, log), null, '맨몸');
});

test('buildCsvExport — BOM·머리줄·세트 한 줄씩·종류·무게 그대로·따옴표', () => {
  const app = loadApp();
  const csv = app.buildCsvExport({ workoutLog: [
    { date: '2026-11-29', startTime: 2, sessionName: 'PUSH, A', exercises: [
      { name: '레그 프레스', setsDetail: [{ weight: 40, reps: 10, isWarmup: true }, { weight: 62.5, reps: 8 }, { weight: 45, reps: 12, role: 'drop' }] }] },
    { date: '2026-11-20', startTime: 1, sessionKr: '하체', exercises: [{ name: '런지', weights: [null], reps: [12] }] },
  ] });
  assert.equal(csv.charCodeAt(0), 0xFEFF, 'BOM');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], '날짜,세션,종목,세트 번호,종류,무게(kg),횟수');
  assert.equal(lines[1], '2026-11-20,하체,런지,1,본,,12', '날짜 오름차순 · 맨몸은 무게 빈칸');
  assert.equal(lines[2], '2026-11-29,"PUSH, A",레그 프레스,,워밍업,40,10', '워밍업은 세트 번호 빈칸');
  assert.equal(lines[3], '2026-11-29,"PUSH, A",레그 프레스,1,본,62.5,8', '본 세트만 1부터');
  assert.equal(lines[4], '2026-11-29,"PUSH, A",레그 프레스,,드롭,45,12', '드롭은 빈칸');
  assert.equal(lines[5], '', '마지막 줄도 CRLF');
  assert.equal(app.buildCsvExport({}).slice(1), '날짜,세션,종목,세트 번호,종류,무게(kg),횟수\r\n');
});

// ═══ 서버 백업 ═══
test('uploadServerBackup — 코드 없으면 요청 없음 · 하루 한 번 · 같으면 건너뜀 · force · 실패는 조용히', async () => {
  const app = loadApp();
  let calls = fakeFetch(app, {});
  assert.equal((await app.uploadServerBackup()).skipped, 'no_token');
  assert.equal(calls.length, 0);

  withToken(app);
  const r1 = await app.uploadServerBackup();
  assert.equal(r1.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/backup');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer qa-token-0123456789abcdef');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.app, 'fitness');
  assert.ok(!(app.KEYS.SYNC_TOKEN in body.data), '연결 코드는 백업에 없다');
  assert.equal(app.getClaudeSyncState().lastBackupDay, app.getTodayStr());

  assert.equal((await app.uploadServerBackup()).skipped, 'unchanged');
  app.storage.set(app.KEYS.BODY_LOG, [{ date: app.getTodayStr(), weight: 77 }]);
  assert.equal((await app.uploadServerBackup()).skipped, 'today', '내용이 바뀌어도 하루 한 번');
  assert.equal(calls.length, 1);
  assert.equal((await app.uploadServerBackup({ force: true })).ok, true, '지금 보내기는 바로');
  assert.equal(calls.length, 2);

  const b = loadApp();
  withToken(b);
  fakeFetch(b, { '/api/backup': () => ({ __status: 500 }) });
  const bad = await b.uploadServerBackup();
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 500);
  assert.equal(b.getClaudeSyncState().lastBackupDay, null, '실패하면 다음에 다시');
  b.fetch = () => { throw new Error('offline'); };
  assert.equal((await b.uploadServerBackup()).ok, false, '던지지 않는다');
});

test('fetchServerBackup — 받은 백업을 돌려주고 저장소는 건드리지 않는다', async () => {
  const app = loadApp();
  assert.equal((await app.fetchServerBackup()).skipped, 'no_token');
  withToken(app);
  const server = { app: 'fitness', version: 1, exportedAt: '2026-11-28T00:00:00Z',
    data: { [app.KEYS.WORKOUT_LOG]: [{ id: 'w1', date: '2026-11-27', exercises: [{ name: '레그 프레스', setsDetail: [{ weight: 62.5, reps: 10 }] }] }] } };
  const calls = fakeFetch(app, { '/api/backup': () => server });
  const before = app.storage.get(app.KEYS.WORKOUT_LOG);
  const r = await app.fetchServerBackup();
  assert.equal(r.ok, true);
  eq(plain(r.backup), server);
  assert.equal(calls[0].init.method, 'GET');
  eq(app.storage.get(app.KEYS.WORKOUT_LOG), before);
  assert.equal(app.parseBackupFile(r.backup).ok, true, '기존 가져오기 경로에 그대로 넣을 수 있다');
  fakeFetch(app, { '/api/backup': () => ({ __status: 404, error: 'not_found' }) });
  eq(plain(await app.fetchServerBackup()), { ok: false, status: 404 });
  fakeFetch(app, { '/api/backup': () => ({ app: 'other', data: {} }) });
  assert.equal((await app.fetchServerBackup()).ok, false, '모양이 틀리면 아님');
});

// ═══ 고침 A ═══
test('buildCsvExport — 수식 주입 막기(= + - @ 탭 CR 로 시작하면 앞에 \'), 음수 아닌 숫자는 그대로, 본 세트 번호', () => {
  const app = loadApp();
  const csv = app.buildCsvExport({ workoutLog: [
    { date: '2026-11-29', startTime: 1, sessionName: '=HYPERLINK("x")', exercises: [
      { name: '+레그 프레스', setsDetail: [{ weight: 20, reps: 10, isWarmup: true }, { weight: 62.5, reps: 8 }, { weight: 60, reps: 8 }] },
      { name: '-덤벨', setsDetail: [{ weight: 13, reps: 12 }] },
      { name: '@x', setsDetail: [{ weight: 10, reps: 5 }] },
      { name: '\t탭', setsDetail: [{ weight: 10, reps: 5 }] },
      { name: '\r씨알', setsDetail: [{ weight: 10, reps: 5 }] },
    ] },
  ] });
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[1], '2026-11-29,"\'=HYPERLINK(""x"")",\'+레그 프레스,,워밍업,20,10');
  assert.equal(lines[2], '2026-11-29,"\'=HYPERLINK(""x"")",\'+레그 프레스,1,본,62.5,8');
  assert.equal(lines[3], '2026-11-29,"\'=HYPERLINK(""x"")",\'+레그 프레스,2,본,60,8');
  assert.equal(lines[4], '2026-11-29,"\'=HYPERLINK(""x"")",\'-덤벨,1,본,13,12', '종목마다 1부터');
  assert.equal(lines[5].split(',')[2], "'@x");
  assert.equal(lines[6].split(',')[2], "'\t탭");
  assert.ok(lines[7].includes('"\'\r씨알"'), 'CR 로 시작해도 앞에 따옴표');
});

test('progressedWeight — 칸 밖 무게(사용자가 친 소수)는 정확히 한 칸만, 칸 위 무게는 그대로', () => {
  const app = loadApp();
  assert.equal(app.progressedWeight('레그 프레스', 62.5, 5), 67.5);
  assert.equal(app.progressedWeight('레그 프레스', 62.5, -5), 57.5);
  assert.equal(app.progressedWeight('덤벨 숄더 프레스', 13, 2), 15);
  assert.equal(app.progressedWeight('덤벨 숄더 프레스', 13, -2), 11);
  assert.equal(app.progressedWeight('레그 프레스', 60, 5), 65);
  assert.equal(app.progressedWeight('레그 프레스', 60, -5), 55);
  assert.equal(app.progressedWeight('덤벨 숄더 프레스', 14, 2), 16);
});

test('uploadServerBackup — 크기는 UTF-8 바이트로 잰다(한글 3바이트), TextEncoder 없으면 글자 수', async () => {
  const app = loadApp();
  withToken(app);
  const calls = fakeFetch(app, {});
  app.storage.set(app.KEYS.BODY_LOG, [{ date: '2026-11-29', weight: 70, memo: '가'.repeat(1500000) }]);
  const r = await app.uploadServerBackup({ force: true });
  assert.equal(r.skipped, 'too_large', '글자 150만 = 4.5MB');
  assert.equal(calls.length, 0);
  app.TextEncoder = undefined;
  const r2 = await app.uploadServerBackup({ force: true });
  assert.equal(r2.ok, true, '없으면 기존 방식(글자 수)');
});

test('fetchServerBackup — {list:true} 는 목록, {date} 는 그 날짜 파일, 404 는 그대로 알린다', async () => {
  const app = loadApp();
  withToken(app);
  const list = [{ date: '2026-11-28', workouts: 9, exportedAt: 'x', latest: true }];
  const server = { app: 'fitness', version: 1, exportedAt: 'd', data: { [app.KEYS.WORKOUT_LOG]: [] } };
  const calls = fakeFetch(app, {
    '/api/backup?list=1': () => list,
    '/api/backup?date=2026-11-27': () => server,
  });
  const l = await app.fetchServerBackup({ list: true });
  assert.equal(l.ok, true);
  eq(plain(l.list), list);
  const d = await app.fetchServerBackup({ date: '2026-11-27' });
  assert.equal(d.ok, true);
  eq(plain(d.backup), server);
  assert.equal(calls[1].init.headers.Authorization, 'Bearer qa-token-0123456789abcdef');
  fakeFetch(app, { '/api/backup?list=1': () => ({ not: 'array' }) });
  assert.equal((await app.fetchServerBackup({ list: true })).ok, false, '배열이 아니면 아님');
  fakeFetch(app, { '/api/backup?date=2026-11-01': () => ({ __status: 404, error: 'not_found' }) });
  eq(plain(await app.fetchServerBackup({ date: '2026-11-01' })), { ok: false, status: 404 });
  const c2 = fakeFetch(app, { '/api/backup': () => server });
  assert.equal((await app.fetchServerBackup({ date: 'latest' })).ok, true, "'latest' 는 그냥 GET");
  assert.equal(c2[0].url, '/api/backup');
});
