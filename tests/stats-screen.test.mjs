// 대폭 업데이트 3-다 (2026-11-29) — 기록 탭 시험. 지시서 docs/big-update-spec.md 「3-다」, 시안 docs/design/draft-A s5.
// 종목 칩 순서 · 8주 전 값 · 점 1개 처리 · 달력 월 경계 · 기록 상세 세트(비어 보이던 결함) · 체중 입력 시트.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './_harness.mjs';

const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const eq = (a, b, m) => assert.deepEqual(plain(a), plain(b), m);

// 저장 모양 그대로(finalizeSession): sets 는 숫자, 세트는 setsDetail
function ex(name, sets) {
  return {
    name, sets: sets.length, setsCount: sets.length,
    setsDetail: sets.map(([w, r, extra]) => Object.assign({ weight: w, reps: r, completed: true }, extra || {})),
    weights: sets.map((s) => s[0]), reps: sets.map((s) => s[1]),
  };
}
function workout(date, exercises, extra) {
  return Object.assign({ id: 'w_' + date, startTime: Date.parse(date + 'T10:00:00Z'), date, sessionKr: '하체 A',
    sessionName: '하체 A', duration: 55, sets: exercises.reduce((n, e) => n + e.setsCount, 0), exercises, completed: true }, extra || {});
}
// 사용자 실제 기록과 비슷한 핵 스쿼트 8주
const HACK = [['2026-10-06', 65, 10], ['2026-10-14', 70, 8], ['2026-10-23', 70, 10], ['2026-10-30', 75, 6],
  ['2026-11-05', 70, 8], ['2026-11-11', 70, 9], ['2026-11-17', 70, 9], ['2026-11-24', 70, 10]];
const TODAY = '2026-11-29';

test('종목 칩 — 최근 8주 많이 한 날 순, 같으면 최근 순, 8주 밖·추정 1RM 없는 종목은 빠진다', () => {
  const app = loadApp();
  const log = HACK.map(([d, w, r]) => workout(d, [ex('핵 스쿼트', [[w, r], [w, r]])]));
  log.push(workout('2026-11-20', [ex('바벨 루마니안 데드리프트', [[80, 8]]), ex('해머 인클라인 체스트 프레스', [[60, 10]])]));
  log.push(workout('2026-11-26', [ex('해머 인클라인 체스트 프레스', [[60, 10]]), ex('바벨 루마니안 데드리프트', [[80, 8]])]));
  log.push(workout('2026-11-27', [ex('해머 인클라인 체스트 프레스', [[62.5, 8]])]));
  log.push(workout('2026-09-01', [ex('레그 프레스', [[150, 10]]), ex('레그 프레스', [[150, 10]])]));   // 8주 밖
  log.push(workout('2026-11-25', [ex('어시스트 풀업', [[30, 8]])]));                                    // 보조 무게 → 1RM 없음
  eq(app.statsExerciseChips(log, TODAY), ['핵 스쿼트', '해머 인클라인 체스트 프레스', '바벨 루마니안 데드리프트']);
  // 옛 이름(별칭)은 정본으로 합쳐 센다
  const alias = [workout('2026-11-01', [ex('루마니안 데드리프트', [[80, 8]])]), workout('2026-11-02', [ex('바벨 루마니안 데드리프트', [[80, 8]])]),
    workout('2026-11-03', [ex('핵 스쿼트', [[70, 8]])])];
  eq(app.statsExerciseChips(alias, TODAY), ['바벨 루마니안 데드리프트', '핵 스쿼트']);
  eq(app.statsExerciseChips([], TODAY), []);
});

test('8주 전 값 — 49일 이상 지난 가장 최근 기록, 없으면 첫 기록 값과 날짜, 첫 기록이 지금이면 없음', () => {
  const app = loadApp();
  const log = HACK.map(([d, w, r]) => workout(d, [ex('핵 스쿼트', [[w, r]])]));
  const hist = app.getExerciseHistory('핵 스쿼트', 0, log);
  eq(app.statsAgoInfo(hist, TODAY), { kind: 'ago', e1rm: 86.7, date: '2026-10-06' }, '10/06 은 54일 전 → 「8주 전」');
  // 8주 앞 기록이 더 있으면 그 시점의 값(49일 이상 지난 것 중 최근)
  const older = [workout('2026-09-20', [ex('핵 스쿼트', [[60, 10]])])].concat(log);
  eq(app.statsAgoInfo(app.getExerciseHistory('핵 스쿼트', 0, older), TODAY).date, '2026-10-06');
  // 모두 49일 안 → 첫 기록
  const recent = log.slice(4);
  eq(app.statsAgoInfo(app.getExerciseHistory('핵 스쿼트', 0, recent), TODAY), { kind: 'first', e1rm: 88.7, date: '2026-11-05' });
  // 기록 하나 → 비교할 것 없음
  assert.equal(app.statsAgoInfo(app.getExerciseHistory('핵 스쿼트', 0, log.slice(-1)), TODAY), null);
  // 그래프 점 8개 · 최고 세트 = 가장 무거운 무게
  const pts = app.statsChartPoints(hist, TODAY);
  eq(pts.map((p) => Math.round(p.e1rm)), [87, 89, 93, 90, 89, 91, 91, 93], '시안 s5 의 점 값');
  eq(app.statsBestSet(pts), { weight: 75, reps: 6, date: '2026-10-30' });
});

test('그래프 점 — 8개가 넘으면 주마다 가장 높은 날, 그래도 넘으면 최근 8개', () => {
  const app = loadApp();
  const log = [];
  for (let i = 0; i < 24; i++) {   // 8주 동안 주 3회
    const d = app.addDaysStr('2026-10-05', i * 7 / 3 | 0);
    log.push(workout(d, [ex('핵 스쿼트', [[60 + i, 8]])]));
  }
  const pts = app.statsChartPoints(app.getExerciseHistory('핵 스쿼트', 0, log), TODAY);
  assert.ok(pts.length <= 8);
  assert.equal(pts[pts.length - 1].topSet.weight, 83, '가장 최근 주의 가장 높은 날');
  const weeks = pts.map((p) => app.getWeekStartStr(p.date));
  assert.equal(new Set(weeks).size, weeks.length, '한 주에 점 하나');
});

test('점이 1개면 그래프 대신 한 줄, 2개부터 그래프', () => {
  const app = loadApp();
  const today = app.getTodayStr();
  app.state.data.bodyLog = [];
  app.state.data.cardioLog = [];
  app.state.data.workoutLog = [workout(app.addDaysStr(today, -3), [ex('핵 스쿼트', [[70, 10]])])];
  let html = app.renderStats();
  assert.ok(html.includes('stats-single') && !html.includes('stats-chart-svg'), '점 1개: 그래프 없음');
  assert.ok(html.includes('>93<') && !html.includes('stats-ago'), '큰 숫자 93, 8주 전 비교 없음');
  app.state.data.workoutLog.unshift(workout(app.addDaysStr(today, -1), [ex('핵 스쿼트', [[72.5, 8]])]));
  html = app.renderStats();
  assert.ok(html.includes('stats-chart-svg') && !html.includes('stats-single'), '점 2개: 그래프');
  const plainAxis = html.replace(/<wbr>/g, '');   // 긴 세트 글자는 × 앞 <wbr> 에서 줄바꿈된다
  assert.ok(plainAxis.includes('72.5×8') && plainAxis.includes('70×10'), '날짜 아래 그날 최고 세트');
  assert.ok(html.includes('aria-pressed="true"'), '고른 칩');
  assert.ok(!/좋아|정체|하락|상승/.test(html.slice(html.indexOf('stats-chart'), html.indexOf('stats-best'))), '판정 문구 없음');
});

test('달력 — 월 경계(연도 넘김), 일요일 시작 빈칸, 2회 이상 숫자, 운동한 날 수, 앞달 끝·다음달 첫날은 안 센다', () => {
  const app = loadApp();
  eq(app.statsShiftMonth('2026-01', -1), '2025-12');
  eq(app.statsShiftMonth('2025-12', 1), '2026-01');
  eq(app.statsShiftMonth('2026-11', -13), '2025-10');
  const log = [workout('2026-01-31', []), workout('2026-02-01', []), workout('2026-02-01', [], { id: 'b' }),
    workout('2026-02-28', []), workout('2026-03-01', [])];
  const feb = app.statsCalendarCells('2026-02', log, '2026-02-28');
  assert.equal(feb.cells.length, 28);
  assert.equal(feb.lead, 0, '2026-02-01 은 일요일');
  assert.equal(feb.workedDays, 2);
  eq(feb.cells[0], { day: 1, date: '2026-02-01', count: 2, today: false });
  assert.equal(feb.cells[27].today, true);
  const nov = app.statsCalendarCells('2026-11', [], TODAY);
  assert.equal(nov.lead, 0); assert.equal(nov.cells.length, 30);
  assert.equal(app.statsCalendarCells('2026-12', [], TODAY).lead, 2, '2026-12-01 은 화요일');
  assert.equal(app.statsCalendarCells('2024-02', [], TODAY).cells.length, 29, '윤년');

  // 화면: 이전 달로 넘기기, 이번 달 뒤로는 못 감, 2회는 작은 숫자
  app.state.data.workoutLog = [workout(app.getTodayStr(), []), workout(app.getTodayStr(), [], { id: 'x2' })];
  let html = app.renderStats();
  assert.ok(html.includes('<sup>2</sup>') && html.includes(' today') && html.includes('운동한 날 <span class="num">1</span>일'));
  assert.ok(/aria-label="다음 달" disabled/.test(html), '이번 달에서 다음 달 단추는 꺼짐');
  app.shiftStatsMonth(1);
  assert.equal(app.state.statsCalMonth, app.getTodayStr().slice(0, 7), '이번 달을 넘지 않는다');
  app.shiftStatsMonth(-1);
  html = app.renderStats();
  assert.ok(html.includes('운동한 날 <span class="num">0</span>일') && !html.includes(' today'), '이전 달');
});

test('기록 상세 — 저장된 기록(setsDetail)의 종목별 세트가 전부 보인다, 원판 기구는 양쪽 합, 시간·본 세트', () => {
  const app = loadApp();
  const w = workout('2026-11-24', [
    ex('핵 스쿼트', [[40, 8, { isWarmup: true }], [70, 10], [70, 9], [50, 12, { role: 'drop' }]]),
    ex('레그 익스텐션', [[45, 12], [45, 11]]),
  ]);
  // 옛 기록 모양(setsDetail 없이 weights·reps)도 읽는다
  w.exercises.push({ name: '시티드 카프 레이즈', sets: 2, weights: [40, 40], reps: [15, 14] });
  w.sets = 6;   // 저장 때 센 본 세트(워밍업·드롭 제외)
  app.state.data.workoutLog = [w];
  app.openItemDetail('workout', String(w.startTime));
  const html = app.renderItemDetailSheet();
  ['70kg × 10', '70kg × 9', '50kg × 12', '45kg × 12', '45kg × 11', '40kg × 15', '40kg × 14'].forEach((t) =>
    assert.ok(html.includes(t), '세트: ' + t));
  assert.ok(html.includes('워밍업') && html.includes('드롭'), '워밍업·드롭 이름표');
  assert.equal((html.match(/양쪽 합/g) || []).length, 1, '원판 기구(핵 스쿼트)만 양쪽 합');
  assert.ok(html.includes('>55</span>분') && html.includes('본 세트 <span class="num">6</span>'), '시간·본 세트');
  // 삭제는 확인 한 번
  app.deleteItem();
  assert.ok(app.renderItemDetailSheet().includes('정말 삭제'));
  app.executeDelete();
  assert.equal(app.state.data.workoutLog.length, 0);
});

test('체중 입력 — prompt 창 대신 앱 시트, 범위 밖이면 시트에 경고, 저장하면 오늘 기록·프로필', () => {
  const app = loadApp();
  app.state.data.bodyLog = [];
  app.state.data.workoutLog = [];
  let html = app.renderStats();
  assert.ok(!html.includes('stats-body"') && html.includes('addBodyRecord()'), '기록이 없으면 카드 없이 단추만');
  app.addBodyRecord();
  assert.equal(app.state.itemDetailSheet.type, 'bodyEntry');
  html = app.renderItemDetailSheet();
  assert.ok(html.includes('id="statsBodyInput"') && html.includes('inputmode="decimal"') && html.includes('saveBodyRecord()'));
  app.statsBodyTyped('20');
  app.saveBodyRecord();
  assert.ok(app.state.itemDetailSheet && app.state.itemDetailSheet.error, '범위 밖');
  assert.ok(app.renderItemDetailSheet().includes('30~200'));
  app.statsBodyTyped('77.4');
  app.saveBodyRecord();
  assert.equal(app.state.itemDetailSheet, null);
  eq(app.state.data.bodyLog.map((b) => [b.date, b.weight]), [[app.getTodayStr(), 77.4]]);
  assert.equal(app.state.profile.weight, 77.4);
  html = app.renderStats();
  assert.ok(html.includes('stats-body"') && html.includes('77.4'), '기록이 생기면 체중 카드');
});
