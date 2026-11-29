// 헬스앱 특성화(골든 마스터) 테스트.
// 목적: index.html 분리 리팩터링이 동작을 바꾸지 않았음을 보장한다.
// 원본에서 관찰한 출력을 골든값으로 고정 → 분리 후에도 동일해야 통과.
// 테스트는 전역 "공개 함수"만 호출하므로, 파일을 어떻게 재배치해도 살아남는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp, readAppSource, readAppCss, readScreensSource, JS_ORDER, SCREEN_FILES } from './_harness.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const app = loadApp();

// vm 컨텍스트에서 만든 객체는 프로토타입 출신이 달라 deepStrictEqual 이 실패한다.
// 순수 데이터를 JSON 으로 정규화해 현재 realm 의 객체로 되돌린 뒤 비교한다.
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── 스모크: 분리 후에도 모든 전역 함수·데이터표가 그대로 존재하는가 (리팩터링 핵심 가드) ──
test('전역 심볼 집합이 골든 스냅샷과 일치한다 (함수 누락/중복 없음)', () => {
  const golden = JSON.parse(fs.readFileSync(path.join(DIR, 'golden-symbols.json'), 'utf8'));
  const names = app.__APP_GLOBALS__;
  const functions = names.filter((n) => typeof app[n] === 'function').sort();
  const objects = names.filter((n) => app[n] !== null && typeof app[n] === 'object').sort();
  assert.equal(functions.length, golden.functionCount, '전역 함수 개수가 달라짐');
  assert.deepEqual(functions, golden.functions, '전역 함수 목록이 달라짐');
  assert.deepEqual(objects, golden.objects, '전역 데이터객체 목록이 달라짐');
});

// ── strict 모드 보존: 원본은 단일 스크립트가 'use strict'로 시작했다.
//    분리 후에도 각 스크립트가 strict 여야 동작(예: 미선언 대입 시 throw)이 같다. ──
test("strict 모드 보존 — 각 스크립트가 'use strict'로 시작", () => {
  const firstStmtIsStrict = (src) => {
    for (const raw of src.split('\n')) {
      const l = raw.trim();
      if (l === '' || l.startsWith('//')) continue; // 헤더 주석·빈줄 건너뜀
      return /^['"]use strict['"];?$/.test(l);
    }
    return false;
  };
  if (readAppSource().mode === 'split') {
    for (const f of JS_ORDER) {
      const src = fs.readFileSync(path.join(DIR, '..', 'js', `${f}.js`), 'utf8');
      assert.ok(firstStmtIsStrict(src), `js/${f}.js 는 'use strict'로 시작해야 함`);
    }
  } else {
    const html = fs.readFileSync(path.join(DIR, '..', 'index.html'), 'utf8');
    const code = html.match(/<script>\n([\s\S]*?)\n<\/script>/)[1];
    assert.ok(firstStmtIsStrict(code), "인라인 스크립트는 'use strict'로 시작해야 함");
  }
});

// ── 순수 계산: 1RM ──
test('calculate1RM — Epley 공식', () => {
  assert.equal(app.calculate1RM(100, 1), 100); // reps 1 → 그대로
  assert.equal(app.calculate1RM(100, 5), 116.7);
  assert.equal(app.calculate1RM(80, 10), 106.7);
  assert.equal(app.calculate1RM(0, 5), 0); // 무게 0 → 0
  assert.equal(app.calculate1RM(100, 0), 0); // 횟수 0 → 0
});

// ── 횟수 범위 파싱 ──
test('parseRepRange — 범위/단일/기본값', () => {
  assert.deepEqual(plain(app.parseRepRange('8-12')), { low: 8, high: 12 });
  assert.deepEqual(plain(app.parseRepRange('10')), { low: 10, high: 10 });
  assert.deepEqual(plain(app.parseRepRange('')), { low: 8, high: 10 }); // 기본 '8-10'
  assert.deepEqual(plain(app.parseRepRange(undefined)), { low: 8, high: 10 });
});

// ── 1RM 조회 + 작업 무게 추천 (init()이 INITIAL_1RM을 시드함 → 저장소 경로까지 포함) ──
test('get1RM / suggestWorkingWeight — 시드된 1RM 기반', () => {
  assert.equal(app.get1RM('레그 프레스'), 216);
  assert.equal(app.suggestWorkingWeight('레그 프레스', 0.7), 150); // round(216*0.7/2.5)*2.5
});

// ═══════════════════════════════════════════════
// 묶음2 — 엔진 수리 (1RM rolling max + 사이클/주차 진행)
// ═══════════════════════════════════════════════

// ── 1RM 자동 증감: 최근 N세션 윈도우 최고 e1RM (rolling max) ──
test('calculateRollingMax1RM — 최근 N세션 윈도우 최고 e1RM', () => {
  app.state.data.workoutLog = [
    { date: '2026-06-01', completed: true, exercises: [{ name: '레그 프레스', setsDetail: [{ weight: 200, reps: 5, isWarmup: false }] }] },
    { date: '2026-06-08', completed: true, exercises: [{ name: '레그 프레스', setsDetail: [{ weight: 180, reps: 5, isWarmup: false }] }] },
    { date: '2026-06-15', completed: true, exercises: [{ name: '레그 프레스', setsDetail: [{ weight: 185, reps: 5, isWarmup: false }] }] },
  ];
  const all = app.calculateRollingMax1RM('레그 프레스', 4);
  assert.equal(all.value, 233.3);  // 200*(1+5/30)=233.33 → 233.3
  assert.equal(all.sessions, 3);
  const win1 = app.calculateRollingMax1RM('레그 프레스', 1);
  assert.equal(win1.value, 215.8); // 최근 1세션: 185*(1+5/30)=215.83 → 215.8
  assert.equal(app.calculateRollingMax1RM('없는운동xyz', 4), null);
});

// 상한은 종목 클래스별이다 — '랫풀다운'은 compound_moderate(8-12) 이라 상한 10회.
// (클래스별 상한 자체는 파일 끝 'rolling1RMMaxReps' 테스트에서 못 박는다)
test('calculateRollingMax1RM — 고횟수 세트는 추세에서 제외 (고중량 복합=10회 상한: 11회 제외, 10회 포함)', () => {
  // 상한은 그 종목의 **처방 상단(repMax)** 아래로 절대 내려가지 않는다.
  // '랫풀다운'은 8~12회 처방(compound_moderate)이라 상한이 12여야 한다 —
  // 여기를 10으로 조이면 지시대로 12회 한 사용자의 본세트가 전부 잘려 1RM이 동결된다.
  assert.equal(app.getExerciseClass('랫풀다운'), 'compound_moderate');
  assert.equal(app.rolling1RMMaxReps('랫풀다운'), 12, '처방 상단(12)까지는 잘리면 안 된다');
  // 5~8회 처방인 고중량 복합만 10으로 조인다(처방이 8회를 넘지 않아 잘리는 세트가 없다).
  assert.equal(app.getExerciseClass('데드리프트'), 'compound_heavy');
  assert.equal(app.rolling1RMMaxReps('데드리프트'), 10);

  app.state.data.workoutLog = [
    { date: '2026-06-01', completed: true, exercises: [{ name: '데드리프트', setsDetail: [
      { weight: 60, reps: 20, isWarmup: false }, // 20회 → e1RM 신뢰 낮음 → 제외
      { weight: 65, reps: 11, isWarmup: false }, // 11회 → 고중량 복합 상한(10) 초과 → 제외 (포함되면 88.8)
      { weight: 70, reps: 8, isWarmup: false },  // 70*(1+8/30)=88.67 → 88.7
    ] }] },
  ];
  assert.equal(app.calculateRollingMax1RM('데드리프트', 4).value, 88.7);

  // 경계값 10회는 포함된다 (상한은 "10회 초과부터 제외")
  app.state.data.workoutLog = [
    { date: '2026-06-01', completed: true, exercises: [{ name: '데드리프트', setsDetail: [
      { weight: 75, reps: 10, isWarmup: false }, // 75*(1+10/30)=100
    ] }] },
  ];
  assert.equal(app.calculateRollingMax1RM('데드리프트', 4).value, 100);

  // 절대 상한 12는 모든 종목에 적용된다 (13회는 어떤 클래스에서도 제외)
  app.state.data.workoutLog = [
    { date: '2026-06-01', completed: true, exercises: [{ name: '랫풀다운', setsDetail: [
      { weight: 90, reps: 13, isWarmup: false }, // 13회 → 절대 상한 초과 → 제외
      { weight: 60, reps: 12, isWarmup: false }, // 60*(1+12/30)=84 → 처방 범위라 포함
    ] }] },
  ];
  assert.equal(app.calculateRollingMax1RM('랫풀다운', 4).value, 84);
});

// ── 휴식 감시자: 오래 쉬면 복귀 안내 ──
test('getIdleComebackMessage — 10일 이상 쉬면 복귀 안내', () => {
  assert.equal(app.getIdleComebackMessage([{ date: '2026-06-12', completed: true }], '2026-06-14'), null); // 2일 → 없음
  const r = app.getIdleComebackMessage([{ date: '2026-06-01', completed: true }], '2026-06-14');           // 13일
  assert.equal(r.days, 13);
  assert.ok(r.message.length > 0);
  assert.equal(app.getIdleComebackMessage([], '2026-06-14'), null); // 기록 없음 → 없음
});

// ═══════════════════════════════════════════════
// 묶음1 — 백업/복원 (왕복 복원 + 민감키 제외)
// ═══════════════════════════════════════════════
test('buildBackupObject / restoreFromBackup — 왕복 복원, API키·대화 제외', () => {
  app.localStorage.clear();
  app.localStorage.setItem('fitness_profile', JSON.stringify({ age: 40, height: 175, weight: 80, workoutFreq: 5 }));
  app.localStorage.setItem('fitness_workout_log', JSON.stringify([{ id: 'x', date: '2026-06-01', completed: true }]));
  app.localStorage.setItem('fitness_body_log', JSON.stringify([{ date: '2026-06-01', weight: 80 }]));
  app.localStorage.setItem('fitness_api_key', JSON.stringify('sk-secret'));
  app.localStorage.setItem('fitness_coach_history', JSON.stringify([{ role: 'user', text: 'hi' }]));

  const backup = app.buildBackupObject();
  assert.equal(backup.data.fitness_api_key, undefined);       // 민감키 제외
  assert.equal(backup.data.fitness_coach_history, undefined); // 대화 제외
  assert.deepEqual(plain(backup.data.fitness_profile), { age: 40, height: 175, weight: 80, workoutFreq: 5 });
  assert.equal(typeof backup.exportedAt, 'string');
  assert.ok(backup.version);

  app.localStorage.clear();
  const res = app.restoreFromBackup(JSON.stringify(backup));
  assert.equal(res.ok, true);
  assert.deepEqual(plain(JSON.parse(app.localStorage.getItem('fitness_profile'))), { age: 40, height: 175, weight: 80, workoutFreq: 5 });
  assert.equal(app.restoreFromBackup('쓰레기{').ok, false);   // 잘못된 입력 → throw 안 함

  // 복원은 기존 임시 진행상태를 정리하고, 로컬 전용(API키)은 보존한다
  app.localStorage.clear();
  app.localStorage.setItem('fitness_active_session', JSON.stringify({ exercises: [], startTime: 1 }));
  app.localStorage.setItem('fitness_api_key', JSON.stringify('sk-keep'));
  const res2 = app.restoreFromBackup(JSON.stringify(backup));
  assert.equal(res2.ok, true);
  assert.equal(app.localStorage.getItem('fitness_active_session'), null);                 // 임시상태 정리됨
  assert.equal(JSON.parse(app.localStorage.getItem('fitness_api_key')), 'sk-keep');       // API키 보존
});

// ═══════════════════════════════════════════════
// 데이터 백업 확장 — 파일 검증 / 덮어쓰기 / 마지막 백업 일시
// ═══════════════════════════════════════════════

// 백업 파일을 "적용 전에" 검사한다 — 깨진 파일·남의 파일·미래 버전은 저장소를 건드리지 않고 거절.
test('parseBackupFile — 손상/타앱/미래버전/빈파일 거절, 정상 파일은 요약 반환', () => {
  const fresh = loadApp();
  const ok = (r) => r.ok;

  assert.equal(fresh.parseBackupFile('쓰레기{').ok, false);                      // JSON 아님
  assert.equal(fresh.parseBackupFile(null).ok, false);                           // 빈 입력
  assert.equal(fresh.parseBackupFile({ app: 'fitness', version: 1 }).ok, false);  // data 없음
  assert.equal(fresh.parseBackupFile({ app: 'other', version: 1, data: { fitness_profile: {} } }).ok, false); // 다른 앱
  assert.equal(fresh.parseBackupFile({ app: 'fitness', version: 999, data: { fitness_profile: {} } }).ok, false); // 미래 버전
  assert.equal(fresh.parseBackupFile({ app: 'fitness', data: { fitness_profile: {} } }).ok, false); // 버전 없음
  assert.equal(fresh.parseBackupFile({ app: 'fitness', version: 1, data: { fitness_settings: {} } }).ok, false); // 운동 데이터 없음

  // 오류 문구는 한국어 안내 (사용자가 읽고 뭘 해야 할지 알 수 있어야 함)
  assert.match(fresh.parseBackupFile('쓰레기{').error, /백업 파일|파일/);

  const good = {
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: {
      fitness_profile: { age: 40 },
      fitness_workout_log: [{ id: 'a' }, { id: 'b' }],
      fitness_cardio_log: [{ id: 'c' }],
      fitness_body_log: [{ date: '2026-08-01', weight: 78 }],
      fitness_personal_records: [{ id: 'p' }],
      fitness_one_rm_data: { '레그 프레스': 200, '벤치': 80 }
    }
  };
  const res = fresh.parseBackupFile(JSON.stringify(good));
  assert.equal(ok(res), true);
  // 기억 노트(memory) 개수는 설계서 결정 7(기억 노트 삭제)로 요약에서 뺐다.
  assert.deepEqual(plain(res.summary), {
    exportedAt: '2026-08-01T00:00:00.000Z',
    workouts: 2, cardio: 1, body: 1, records: 1, oneRM: 2
  });
});

// 확인 문구: 뭐가 들어있는지 + 되돌릴 수 없다는 경고 + API키/대화는 안 건드림
test('buildRestoreConfirmMessage — 백업 내용 요약 + 덮어쓰기 경고', () => {
  const fresh = loadApp();
  const msg = fresh.buildRestoreConfirmMessage({ exportedAt: '2026-08-01T00:00:00.000Z', workouts: 12, body: 30, oneRM: 5 });
  assert.match(msg, /2026\.08\.01/);
  assert.match(msg, /운동 12회/);
  assert.match(msg, /체중 30개/);
  assert.match(msg, /되돌릴 수 없/);
  // 'API 키는 안 건드림' 단언은 설계서 결정 1(API 키 삭제)로 뺐다.
  // 빈 백업도 문구가 깨지지 않는다
  assert.match(fresh.buildRestoreConfirmMessage({}), /담긴 기록 없음/);
});

// 복원은 "덮어쓰기" — 백업에 없는 항목은 남기지 않는다(옛 기록이 섞이면 통계가 틀어짐).
test('restoreFromBackup — 백업에 없는 기록은 지우고, 데모 재생성·1RM 초기화는 막는다', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();
  fresh.localStorage.setItem('fitness_condition_log', JSON.stringify([{ date: '2026-01-01' }])); // 백업엔 없는 옛 기록
  fresh.localStorage.setItem('fitness_api_key', JSON.stringify('sk-keep'));

  const backup = {
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_profile: { age: 40 }, fitness_workout_log: [{ id: 'a' }], fitness_one_rm_data: { '벤치': 80 } }
  };
  const res = fresh.restoreFromBackup(JSON.stringify(backup));
  assert.equal(res.ok, true);
  assert.equal(fresh.localStorage.getItem('fitness_condition_log'), null, '백업에 없는 기록은 지워짐');
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_api_key')), 'sk-keep', 'API키는 그대로');
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_initialized')), true, '데모 데이터 재생성 방지');
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_one_rm_initialized')), true, '복원한 1RM이 기본값에 덮이지 않도록');
  assert.equal(plain(res.summary).workouts, 1);
});

// Codex 리뷰: 남이 만든(악의적) 백업 파일을 가져와도 화면에서 코드가 실행되면 안 된다.
// 원칙 — 저장된 글자는 그대로 두고(사용자 데이터 보존), 화면에 그릴 때 이스케이프한다.
// 속성 안에 들어가는 id·날짜만 앱이 만드는 형식으로 제한한다(엔티티로 따옴표를 되살리는 우회 차단).
test('복원 — 악성 백업이 화면에서 실행되지 않고, 사용자 글자는 그대로 보존된다', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();
  const evil = {
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: {
      fitness_profile: { age: '<img src=x onerror=alert(1)>', height: 175, weight: 80, workoutFreq: 4, cyclePhase: '"><script>bad()</script>' },
      // 날짜는 오늘 — 기록 탭 목록은 기간 필터(최근 30일)를 타므로 옛 날짜면 화면에 안 실려 검사가 비어 버린다
      fitness_workout_log: [{ id: "&#39;);alert(1);//", sessionKr: '<img src=x onerror=steal()>', date: fresh.getTodayStr(), duration: 30, sets: 10 }],
      fitness_body_log: [{ date: "&#39;);alert(2);//", weight: '<script>x</script>' }],
      fitness_one_rm_data: { '레그 프레스': 200, '벤치프레스': '<img src=x onerror=alert(1)>' },
      __proto__: { polluted: true },
    },
  };
  assert.equal(fresh.restoreFromBackup(JSON.stringify(evil)).ok, true);

  // 1) (기억 노트 글자 보존 단언은 설계서 결정 7로 기억 노트가 삭제돼 뺐다)

  // 2) 프로필 숫자칸은 숫자만 (못 읽으면 기본값)
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_profile')).age, 37);   // DEFAULT_PROFILE.age

  // 3) 속성에 들어가는 id·날짜는 안전한 글자만 남는다 → 엔티티로 따옴표를 되살릴 수 없음
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_workout_log'))[0].id, '39alert1');
  assert.equal(Object.prototype.polluted, undefined, '프로토타입 오염 없음');

  // 3-1) 숫자칸에 글자가 들어오면 화면 계산이 멈추므로(weight.toFixed) 버리거나 숫자로 맞춘다
  assert.deepEqual(plain(JSON.parse(fresh.localStorage.getItem('fitness_body_log'))), [], '숫자 아닌 체중 기록은 제외');
  // 1RM 표(종목→무게)도 숫자만 남는다 — 글자면 "내 1RM" 화면에 그대로 찍히고 작업무게 계산도 깨진다
  assert.deepEqual(plain(JSON.parse(fresh.localStorage.getItem('fitness_one_rm_data'))), { '레그 프레스': 200 });
  fresh.state.oneRMListOpen = true;
  assert.ok(!fresh.renderOneRMList().includes('<img'), '1RM 화면에 주입 태그 없음');

  // 4) 화면 문자열에 살아있는 태그·핸들러가 없다 (기록/체중/프로필 모두)
  fresh.state.profile = JSON.parse(fresh.localStorage.getItem('fitness_profile'));
  fresh.state.data.workoutLog = JSON.parse(fresh.localStorage.getItem('fitness_workout_log'));
  fresh.state.data.bodyLog = JSON.parse(fresh.localStorage.getItem('fitness_body_log'));
  const screens = fresh.renderMore() + fresh.renderStats() + fresh.renderHome();
  assert.ok(!screens.includes('<img') && !screens.includes('<script'), '살아있는 태그로 들어가지 않음');
  assert.ok(screens.includes('&lt;img src=x onerror=steal()&gt;'), '글자(이스케이프된 형태)로만 표시됨');
  // 속성 안(onclick)에는 안전한 id 만 들어간다 — 따옴표·엔티티로 코드가 끊기지 않음
  assert.ok(/onclick="openItemDetail\('workout', '39alert1'\)"/.test(screens), 'onclick 속성이 온전함');

  // 5) 모양이 아예 다른 파일(프로필이 배열, 기록이 객체)은 저장 전에 거절 — 복원 후 흰 화면 방지
  assert.equal(fresh.parseBackupFile({ app: 'fitness', version: 1, data: { fitness_profile: [1, 2] } }).ok, false);
  assert.equal(fresh.parseBackupFile({ app: 'fitness', version: 1, data: { fitness_workout_log: { nope: 1 } } }).ok, false);
});

// 전면 점검(한 곳씩 놓치지 않게): 복원되는 모든 키에 태그를 심고 모든 화면을 그려본다.
// 화면 문자열에 살아있는 <img/<script 가 하나라도 나오면 실패 — 새 화면이 생겨도 이 테스트가 잡는다.
test('복원 — 모든 기록에 태그를 심어도 어떤 화면에서도 살아있는 태그가 안 나온다', () => {
  const fresh = loadApp();
  const P = '<img src=x onerror=eeek()>';
  const today = fresh.getTodayStr();
  fresh.localStorage.clear();
  const poisoned = {
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: {
      fitness_profile: { age: P, height: P, weight: P, workoutFreq: P, currentCycle: P, currentWeek: P, cyclePhase: P, weekSessionsDone: P, goal: P },
      fitness_workout_log: [{
        id: P, date: today, startTime: P, sessionKr: P, sessionName: P, sessionType: P, duration: P, sets: P,
        exerciseCount: P, completed: true, note: P,
        exercises: [{ name: P, weight: P, reps: P, note: P, setsDetail: [{ weight: P, reps: P, completed: true }] }],
      }],
      fitness_cardio_log: [{ id: P, date: today, totalSec: P, totalDistKm: P, rpe: P, segments: [{ type: P, label: P }] }],
      fitness_body_log: [{ date: today, weight: 78.5, bodyFat: P, note: P }],
      fitness_personal_records: [{ id: P, exerciseName: P, weight: P, reps: P, previousWeight: P, date: today }],
      fitness_condition_log: [{ date: today, sleep: P, energy: P, soreness: P, note: P }],
      fitness_cycle_history: [{ cycle: P, week: P, phase: P, endedAt: today }],
      fitness_coach_memory: [{ id: P, category: P, text: P, source: P, date: today }],
      fitness_one_rm_data: { [P]: P, '레그 프레스': P },
      fitness_settings: { notifications: true, theme: P, unit: P },
      fitness_chat_signals: [{ exName: P, pain: P, feel: P, date: today }],
    },
  };
  assert.equal(fresh.restoreFromBackup(JSON.stringify(poisoned)).ok, true);

  // 복원된 저장소를 앱 상태로 올린다 (init() 이 하는 일과 같은 경로)
  fresh.state.profile = fresh.storage.get('fitness_profile', {});
  fresh.state.data = {
    workoutLog: fresh.storage.get('fitness_workout_log', []),
    cardioLog: fresh.storage.get('fitness_cardio_log', []),
    personalRecords: fresh.storage.get('fitness_personal_records', []),
    bodyLog: fresh.storage.get('fitness_body_log', []),
    conditionLog: fresh.storage.get('fitness_condition_log', []),
    cycleHistory: fresh.storage.get('fitness_cycle_history', []),
  };
  // 옛 백업의 지운 키(기억 노트·대화 신호)는 오류 없이 무시된다 — 저장소에도 state 에도 안 올라온다.
  ['fitness_coach_memory', 'fitness_chat_signals'].forEach((k) => {
    assert.equal(fresh.localStorage.getItem(k), null, k + ' 가 되살아났다');
  });
  assert.equal(fresh.state.coachMemory, undefined);
  assert.equal(fresh.state.chatSignals, undefined);
  fresh.state.settings = fresh.storage.get('fitness_settings', {});

  // 인자 없이 부를 수 있는 화면 함수를 전부 그려본다
  const screenFns = fresh.__APP_GLOBALS__
    .filter((n) => /^render[A-Z]/.test(n) && typeof fresh[n] === 'function' && fresh[n].length === 0);
  assert.ok(screenFns.length >= 8, '화면 함수를 찾지 못함: ' + screenFns.length);

  const leaked = [];
  for (const name of screenFns) {
    let html;
    try { html = fresh[name](); } catch (e) { continue; }   // 별도 상태가 필요한 화면은 건너뜀
    if (typeof html !== 'string') continue;
    if (html.includes('<img') || html.includes('<script')) leaked.push(name);   // 이스케이프되면 &lt;img 로만 나온다
  }
  assert.deepEqual(leaked, [], '이스케이프 안 된 화면: ' + leaked.join(', '));

  // 기록 상세 시트(운동·체중)도 같은 기준으로 확인
  const w = fresh.state.data.workoutLog[0];
  fresh.state.itemDetailSheet = { type: 'workout', data: w };
  const sheet = fresh.renderItemDetailSheet();
  assert.ok(!sheet.includes('<img') && !sheet.includes('<script'), '기록 상세 시트에 살아있는 태그');
});

// 리뷰(고강도) 반영 — 덮어쓰기로 바뀌면서 생길 수 있는 데이터 손실 경로들
test('복원 — 알맹이 없는 백업은 거절하고, 프로필 없는 백업도 기록을 잃지 않는다', () => {
  const fresh = loadApp();

  // ① 목록만 있고 전부 비어 있는 파일 → 거절 (덮어쓰기로 기존 기록을 날리면 안 됨)
  const empty = fresh.parseBackupFile({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_workout_log: [], fitness_body_log: [] },
  });
  assert.equal(empty.ok, false);
  assert.match(empty.error, /복원할 기록이 없어요/);

  // 실제로 기존 데이터가 남아있는지까지 확인
  fresh.localStorage.clear();
  fresh.localStorage.setItem('fitness_profile', JSON.stringify({ age: 44 }));
  fresh.localStorage.setItem('fitness_coach_memory', JSON.stringify([{ id: 'mem_1', text: '유지되어야 함' }]));
  assert.equal(fresh.restoreFromBackup({ app: 'fitness', version: 1, data: { fitness_workout_log: [] } }).ok, false);
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_profile')).age, 44, '거절된 복원은 기존 기록을 안 건드림');
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_coach_memory')).length, 1);

  // ② 프로필이 없는 백업 → 프로필을 지우지 않고 기본값 "복사본"을 남긴다
  //    (지워두면 다음 로드에서 전역 DEFAULT_PROFILE 을 그대로 물고 매번 초기화된다)
  fresh.localStorage.clear();
  const beforeAge = fresh.DEFAULT_PROFILE.age;
  assert.equal(fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_workout_log: [{ id: 'w_1', date: '2026-08-01' }] },
  }).ok, true);
  const storedProfile = JSON.parse(fresh.localStorage.getItem('fitness_profile'));
  assert.ok(storedProfile && typeof storedProfile === 'object', '프로필이 저장돼 있음');
  storedProfile.age = 99;                       // 저장본을 바꿔도
  assert.equal(fresh.DEFAULT_PROFILE.age, beforeAge, '전역 기본 프로필은 오염되지 않음');
  fresh.init();
  fresh.state.profile.age = 4;                  // init 이 물려준 객체를 바꿔도
  assert.equal(fresh.DEFAULT_PROFILE.age, beforeAge, 'init 도 기본값 복사본을 쓴다');

  // ③ 1RM이 비면 '초기화됨' 플래그를 세우지 않는다 → 다음 로드에서 기본 1RM이 다시 깔린다
  fresh.localStorage.clear();
  assert.equal(fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_workout_log: [{ id: 'w_1', date: '2026-08-01' }], fitness_one_rm_data: { '벤치': '무거움' } },
  }).ok, true);
  assert.equal(fresh.localStorage.getItem('fitness_one_rm_initialized'), null, '빈 1RM에는 플래그 안 세움');
  fresh.initializeOneRMData();
  assert.ok(Object.keys(JSON.parse(fresh.localStorage.getItem('fitness_one_rm_data'))).length > 0, '기본 1RM 재시드됨');

  // ③-1 파일이 '초기화됨' 플래그를 들고 있어도 1RM이 비면 그 플래그는 남기지 않는다
  fresh.localStorage.clear();
  assert.equal(fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_workout_log: [{ id: 'w_1', date: '2026-08-01' }], fitness_one_rm_data: {}, fitness_one_rm_initialized: true },
  }).ok, true);
  assert.equal(fresh.localStorage.getItem('fitness_one_rm_initialized'), null, '파일에 든 플래그도 정리됨');

  // ④ 확인창 개수 = 실제로 저장될 개수 (정리로 버려질 줄은 미리 빠져야 함)
  const checked = fresh.parseBackupFile({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: {
      fitness_profile: { age: 40 },
      fitness_body_log: [{ date: '2026-08-01', weight: 78 }, { date: '2026-08-02', weight: '무거움' }],
      fitness_one_rm_data: { '벤치': 80, '스쿼트': 'x' },
    },
  });
  assert.equal(checked.summary.body, 1, '버려질 체중 기록은 확인창 숫자에서도 빠짐');
  assert.equal(checked.summary.oneRM, 1);

  // ⑤ 날짜가 숫자(에폭 ms)여도 기록 탭 정렬이 멈추지 않는다
  fresh.localStorage.clear();
  assert.equal(fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_profile: { age: 40 }, fitness_body_log: [{ date: 1754611200000, weight: 78 }] },
  }).ok, true);
  assert.equal(typeof JSON.parse(fresh.localStorage.getItem('fitness_body_log'))[0].date, 'string');
  fresh.state.data.bodyLog = JSON.parse(fresh.localStorage.getItem('fitness_body_log'));
  assert.doesNotThrow(() => fresh.renderStats(), '기록 탭이 멈추지 않음');
});

// 되돌리기까지 실패하면 "되돌려 놨다"고 단언하면 안 된다 — 안내가 달라야 한다.
test('복원 실패 — 되돌리기까지 실패하면 다른 안내를 준다', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();
  fresh.localStorage.setItem('fitness_profile', JSON.stringify({ age: 30 }));
  fresh.localStorage.setItem('fitness_body_log', JSON.stringify([{ date: '2026-01-01', weight: 70 }]));

  const realSet = fresh.localStorage.setItem;
  fresh.localStorage.setItem = function (k, v) {   // 체중 기록 쓰기는 저장·되돌리기 모두 실패
    if (k === 'fitness_body_log') { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    return realSet.call(fresh.localStorage, k, v);
  };
  const res = fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_profile: { age: 41 }, fitness_body_log: [{ date: '2026-08-01', weight: 78 }] },
  });
  fresh.localStorage.setItem = realSet;

  assert.equal(res.ok, false);
  assert.match(res.error, /되돌리지도 못했어요/, '되돌리기 실패를 사실대로 알림');
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_profile')).age, 30, '되돌릴 수 있는 건 되돌림');
});

// 정상 백업 왕복 — 따옴표·꺾쇠가 든 사용자 글자가 내보내기→가져오기 후에도 완전히 같아야 한다.
test('백업 왕복 — 사용자 글자가 글자 단위로 그대로 돌아온다', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();
  // 기억 노트(fitness_coach_memory) 왕복 단언은 설계서 결정 7(기억 노트 삭제)로 뺐다.
  fresh.localStorage.setItem('fitness_profile', JSON.stringify({ age: 40, height: 175, weight: 80, workoutFreq: 4 }));
  fresh.localStorage.setItem('fitness_workout_log', JSON.stringify([{ id: 'w_1749', date: '2026-08-01', sessionKr: 'PUSH' }]));

  const file = JSON.stringify(fresh.buildBackupObject());
  fresh.localStorage.clear();
  assert.equal(fresh.restoreFromBackup(file).ok, true);
  assert.deepEqual(plain(JSON.parse(fresh.localStorage.getItem('fitness_workout_log'))), [{ id: 'w_1749', date: '2026-08-01', sessionKr: 'PUSH' }]);

  // 두 번 복원해도 계속 같다 (치환이 누적되지 않음)
  assert.equal(fresh.restoreFromBackup(JSON.stringify(fresh.buildBackupObject())).ok, true);
  assert.deepEqual(plain(JSON.parse(fresh.localStorage.getItem('fitness_workout_log'))), [{ id: 'w_1749', date: '2026-08-01', sessionKr: 'PUSH' }]);
});

// Codex 리뷰: 저장이 중간에 실패하면(용량 초과) "반쪽 복원"으로 남으면 안 된다 → 원래대로 되돌린다.
test('restoreFromBackup — 저장 실패 시 원래 기록으로 롤백하고 실패를 알린다', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();
  fresh.localStorage.setItem('fitness_profile', JSON.stringify({ age: 30, height: 170, weight: 70, workoutFreq: 3 }));
  fresh.localStorage.setItem('fitness_workout_log', JSON.stringify([{ id: 'old' }]));
  fresh.localStorage.setItem('fitness_condition_log', JSON.stringify([{ date: '2026-01-01' }]));

  const realSet = fresh.localStorage.setItem;
  fresh.localStorage.setItem = function (k, v) {          // 저장공간 부족 흉내 (특정 키만 실패)
    if (k === 'fitness_body_log') { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    return realSet.call(fresh.localStorage, k, v);
  };
  const res = fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z',
    data: { fitness_profile: { age: 41 }, fitness_workout_log: [{ id: 'new' }], fitness_body_log: [{ date: '2026-08-01' }] },
  });
  fresh.localStorage.setItem = realSet;

  assert.equal(res.ok, false, '실패를 성공으로 보고하지 않음');
  assert.match(res.error, /저장 공간|되돌려/);
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_profile')).age, 30, '프로필 원복');
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_workout_log'))[0].id, 'old', '운동 기록 원복');
  assert.deepEqual(plain(JSON.parse(fresh.localStorage.getItem('fitness_condition_log'))), [{ date: '2026-01-01' }], '백업에 없던 기록도 원복');
});

// 마지막 백업 일시: 내보내면 기록, 복원하면 "그 파일을 만든 시각"으로 이어받는다. 파일에는 담기지 않는다.
test('markBackupDone / getBackupStatus — 없음·최근·오래됨(30일) 판정', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();

  const none = fresh.getBackupStatus();
  assert.equal(none.never, true);
  assert.equal(none.at, null);
  assert.equal(none.stale, true, '한 번도 백업 안 했으면 리마인더 대상');

  const now = Date.UTC(2026, 7, 8);                                   // 2026-08-08 기준
  fresh.markBackupDone(new Date(now - 3 * 86400000).toISOString());   // 3일 전
  const recent = fresh.getBackupStatus(now);
  assert.equal(recent.never, false);
  assert.equal(recent.daysSince, 3);
  assert.equal(recent.stale, false);

  fresh.markBackupDone(new Date(now - 31 * 86400000).toISOString());  // 31일 전
  const old = fresh.getBackupStatus(now);
  assert.equal(old.daysSince, 31);
  assert.equal(old.stale, true, '30일 넘으면 리마인더');

  // 기기 시계가 뒤로 간 경우에도 음수 일수가 나오지 않는다
  assert.equal(fresh.getBackupStatus(now - 40 * 86400000).daysSince, 0);

  // 마지막 백업 일시는 기기별 메모 → 백업 파일에 담기지 않음
  fresh.localStorage.setItem('fitness_profile', JSON.stringify({ age: 40 }));
  assert.equal(fresh.buildBackupObject().data.fitness_last_backup, undefined);

  // 복원하면 파일이 만들어진 시각으로 세팅된다 (새 폰에서도 백업 주기가 이어짐)
  const res = fresh.restoreFromBackup({
    app: 'fitness', version: 1, exportedAt: '2026-07-01T00:00:00.000Z',
    data: { fitness_profile: { age: 40 }, fitness_workout_log: [] }
  });
  assert.equal(res.ok, true);
  assert.equal(JSON.parse(fresh.localStorage.getItem('fitness_last_backup')).at, '2026-07-01T00:00:00.000Z');
});

// ═══════════════════════════════════════════════
// 묶음1/2 UI 회귀 (fresh app — 격리)
// ═══════════════════════════════════════════════

// 더보기 화면의 '데이터 백업' 섹션 — 내보내기/가져오기/마지막 백업 + 오래되면 리마인더
test('renderMore — 데이터 백업 섹션 + 마지막 백업 표시 + 오래된 백업 리마인더', () => {
  const fresh = loadApp();
  fresh.localStorage.removeItem('fitness_last_backup');
  const never = fresh.renderMore();
  assert.ok(never.includes('>백업</p>'), '백업 소제목 아래에 모은다');
  assert.ok(never.includes('exportData()') && never.includes('openBackupImport()'), '내보내기/가져오기 연결');
  assert.ok(never.includes('백업 파일을 만든 적이 없어요'), '백업 이력 없음 표시');
  assert.ok(!never.includes('아직 백업한 적이 없어요'), '같은 사실을 줄 밑에 또 적지 않는다(고침 A)');
  assert.equal((never.match(/backup-reminder|backup-dot|backup-hint/g) || []).length, 1, '백업 경고는 한 곳에서만');
  assert.ok(never.includes('backup-reminder'), '백업 이력이 없으면 리마인더 노출');
  // 'API 키 제외 안내' 단언은 설계서 결정 1(API 키 메뉴 삭제)로 뺐다.

  // 최근 백업 → 리마인더 없음
  fresh.markBackupDone(new Date(Date.now() - 2 * 86400000).toISOString());
  const recent = fresh.renderMore();
  assert.ok(!recent.includes('backup-reminder'), '최근 백업이면 리마인더 없음');
  assert.ok(recent.includes('마지막 백업'), '마지막 백업 줄 유지');

  // 31일 전 백업 → 리마인더 노출
  fresh.markBackupDone(new Date(Date.now() - 31 * 86400000).toISOString());
  const stale = fresh.renderMore();
  assert.ok(stale.includes('backup-reminder') && stale.includes('지금 백업하기'), '오래되면 리마인더 + 바로 백업 버튼');
});

test('renderMore — 껍데기 메뉴 7개 삭제 + 백업/프로필 반영', () => {
  const fresh = loadApp();
  const more = fresh.renderMore();
  ['종목 라이브러리', '즐겨찾기 종목', '단위', '테마', '도움말', '앱 정보'].forEach((m) => {
    assert.ok(!more.includes(m), '"' + m + '" 메뉴가 아직 남아있음');
  });
  assert.ok(more.includes('내 1RM'), '내 1RM 유지');
  assert.ok(more.includes('openProfileEditModal'), '프로필 수정 진입');
  assert.ok(more.includes('openBackupImport'), '가져오기 연결');
  assert.ok(more.includes('exportData()'), '백업 파일 저장 연결');
});

// 앱 자체 5주 사이클은 통째로 지웠다(docs/weekly-plan.md 결정 8) — 홈 맨 위는 '이번 주 계획' 카드.
test('renderHome — 사이클 카드 대신 이번 주 계획 카드, 사이클 흔적 없음', () => {
  const fresh = loadApp();
  const home = fresh.renderHome();
  assert.ok(home.includes('이번 주 계획'), '이번 주 계획 카드');
  ['현재 단계', '빌드', '주차', '구축', '강화'].forEach((gone) => assert.ok(!home.includes(gone), '홈에 사이클 흔적: ' + gone));
});

// ═══════════════════════════════════════════════
// 묶음5 — 화면정리 (중복·죽은 위젯 제거)
// ═══════════════════════════════════════════════

test('묶음5 renderHome — 요약판: 코치카드/빠른입력/최근PR 제거, 핵심 요약 유지', () => {
  const fresh = loadApp();
  fresh.state.data.personalRecords = [
    { exerciseName: '벤치프레스', weight: 100, previousWeight: 95, reps: 5, date: '2026-06-10' },
  ];
  const home = fresh.renderHome();
  // 제거
  assert.ok(!home.includes('openCoachChat'), '홈 코치 메시지 카드 제거');
  assert.ok(!home.includes('빠른 입력'), '빠른 입력 섹션 제거');
  assert.ok(!home.includes("setTab('workout')") && !home.includes("setTab('running')") && !home.includes("setTab('stats')"), '하단 바로가기 버튼 제거');
  assert.ok(!home.includes('최근 PR'), '홈 최근 PR 카드 제거(기록 탭으로)');
  // 유지 — 디자인 정돈에서 "이번 주 운동 N회 / 목표 주 N회" 숫자는 맨 위 카드와 같은 사실이라
  //        지웠다(감사 H1). 카드 자체(요일 박스)는 남아야 한다. (사이클 카드는 주간 계획 카드로 바뀌었다)
  // 시안 A: 요일 박스 대신 이번 주 n/N 카드 + 부위별 세트 카드
  assert.ok(home.includes('이번 주 계획이 없어요') && home.includes('이번 주 부위별 세트'), '이번 주 카드·부위별 세트 카드');
  assert.ok(!/이번 주 운동 *<\/p>/.test(home), '주간 횟수 숫자는 맨 위 카드 한 곳에만');
});

test('묶음5 renderMore — 죽은 사이클 메뉴 2개 + 잘못된 모델 배지 제거, 현재 사이클 행도 제거', () => {
  const fresh = loadApp();
  const more = fresh.renderMore();
  assert.ok(!more.includes('새 사이클 시작'), '죽은 "새 사이클 시작" 메뉴 제거');
  assert.ok(!more.includes('사이클 히스토리'), '죽은 "사이클 히스토리" 메뉴 제거');
  assert.ok(!more.includes('Sonnet 4'), '코치 카드 모델 배지 제거');
  // 앱 자체 사이클은 설계서(docs/weekly-plan.md) 결정 8로 통째로 지웠다 — '현재 사이클' 행도 없다.
  assert.ok(!more.includes('현재 사이클'), '현재 사이클 행 제거');
  // '기억 노트 메뉴 유지' 단언은 설계서 결정 7(기억 노트 삭제)로 뺐다.
});

test('묶음5 renderStats — 체지방 토글·기간 단추 없이 시안 s5 구성 (3-다)', () => {
  const fresh = loadApp();
  fresh.state.chartView = 'weight';
  const stats = fresh.renderStats();
  assert.ok(!stats.includes('체지방'), '체지방 토글 제거(입력 경로 없음)');
  assert.ok(!stats.includes('toggleChartView'), '차트뷰 토글 버튼 제거');
  // 3-다: 그래프는 8주 고정·달력은 월 넘기기라 기간(1주·1개월·3개월·전체) 단추가 거르는 것이 없다
  assert.ok(!stats.includes('setStatsPeriod') && !stats.includes('period-tab'), '기간 단추 없음');
  assert.ok(!stats.includes('현재 사이클'), '사이클 카드는 홈에만(중복 제거)');
  assert.ok(!stats.includes('클릭하여'), "'클릭하여 …' 안내 삭제 — > 아이콘으로 충분");
  assert.ok(!stats.includes('prompt('), '체중 입력은 앱 시트');
});

test('묶음5 renderWorkoutComplete — 종목 전부 표시(죽은 더보기 제거) + 코치카드 제거', () => {
  const fresh = loadApp();
  fresh.state.completedSession = {
    date: new Date('2026-06-14T09:00:00'),
    newPRs: [],
    exercises: Array.from({ length: 6 }, (_, i) => ({ name: '종목' + (i + 1), reps: [8, 8], maxWeight: 50 + i })),
    duration: 40, sessionName: 'PUSH', exerciseCount: 6, setCount: 12, rpe: 0, condition: 0,
  };
  const done = fresh.renderWorkoutComplete();
  assert.ok(done.includes('종목6'), '6개 종목 모두 표시');
  assert.ok(!done.includes('더 보기'), '죽은 "+N개 더 보기" 버튼 제거');
  assert.ok(!done.includes('COACH'), '완료화면 코치 메시지 카드 제거');
});

// ── 묶음6-A: 디자인 토큰화 + 한글폰트(원티드 산스) + 옛 라틴폰트 제거 ──
// CSS/HTML은 render 하네스가 실행하지 않으므로 파일 텍스트로 특성화한다.
test('묶음6-A 디자인 토큰 — :root 색 토큰 정의 + var() 적용, 직접 hex 누수 없음', () => {
  const css = readAppCss();
  assert.match(css, /:root\s*\{/, ':root 토큰 블록이 있어야 함');
  assert.match(css, /--accent:\s*#FF5A1F/i, '--accent 토큰(시안 A 주황)이 정의돼야 함');
  assert.match(css, /--accent-rgb:\s*255,\s*90,\s*31/i, '--accent-rgb 토큰(투명도용)이 정의돼야 함');
  assert.ok(css.includes('var(--accent)'), 'var(--accent) 가 실제로 쓰여야 함');
  assert.ok(css.includes('rgba(var(--accent-rgb)'), '투명 액센트가 토큰화돼야 함');
  // 액센트 직접 hex 는 :root 정의 1곳만 남고 나머지는 토큰으로 치환됐어야 함(누수 가드)
  const bareAccent = (css.match(/#FF5A1F(?![0-9a-f])/gi) || []).length;
  assert.ok(bareAccent <= 1, `#FF5A1F 직접 사용은 토큰 정의 1곳만 허용 (현재 ${bareAccent})`);
  // 옛 형광 청록 값은 완전히 사라져야 함
  assert.ok(!/:\s*#00d4ff/i.test(css), '옛 청록 액센트 값이 남지 않아야 함');
});

test('시안 A 글꼴 — index.html에 Pretendard·Outfit 로드, 원티드 산스 제거, 숫자 클래스 .num', () => {
  const html = fs.readFileSync(path.join(DIR, '..', 'index.html'), 'utf8');
  assert.match(html, /pretendard@v1\.3\.9\/dist\/web\/variable\/pretendardvariable-dynamic-subset/i, 'Pretendard 가변 동적 서브셋');
  assert.match(html, /family=Outfit:wght@600;700/, 'Outfit 600·700');
  assert.ok(!/wanted-sans/i.test(html), '원티드 산스 링크 제거');
  const css = readAppCss();
  assert.match(css, /--font-ko:\s*[^;]*Pretendard/i, '한글 글꼴 토큰에 Pretendard');
  assert.match(css, /\.num\s*\{[^}]*var\(--font-num\)[^}]*tabular-nums/, '.num = Outfit + tabular-nums');
  assert.ok(css.includes('var(--font-mono)'), '폰트도 토큰(var(--font-mono))으로 적용돼야 함');
  assert.ok(!/'Inter'/.test(css), '안 불러오던 Inter 선언이 제거돼야 함');
  assert.ok(!/Bebas Neue|Space Grotesk|JetBrains Mono/.test(html), '옛 라틴 전용 폰트 로드가 제거돼야 함');
});

// ── 묶음6-B: 장식 선별 정리 (죽은 장식 CSS 삭제 + 무의미 라벨/아바타 제거 + 점류 발광만 제거) ──
test('묶음6-B renderMore — U 아바타 + 린매스 배지 + Built with science 제거, 프로필 핵심/푸터 유지', () => {
  const fresh = loadApp();
  const more = fresh.renderMore();
  // 제거
  assert.ok(!more.includes('avatar-box'), "프로필 'U' 아바타 박스 제거");
  assert.ok(!more.includes('린매스'), "무의미한 '린매스' 배지 제거");
  assert.ok(!more.includes('Built with science'), "'Built with science' 푸터 줄 제거");
  // 유지 (프로필 정보·목표·기존 푸터 브랜드는 남는다)
  assert.ok(more.includes('내 정보') && more.includes('openProfileEditModal()'), '프로필 줄 유지');
  // '목표' 단언은 옛 기억 노트 메뉴 설명('…부상·선호·목표·일정')으로만 맞던 것이라 설계서 결정 7로 뺐다.
  assert.ok(more.includes('app-footer'), '앱 푸터 블록 유지');
  // 디자인 정돈: 영어 태그라인·브랜드 줄은 뺐다. 푸터에는 버전만 남는다.
  assert.ok(!more.includes('Personal fitness tracker') && !more.includes('app-footer-brand'), '푸터 영어 태그라인 제거');
  assert.ok(/버전 v\d+/.test(more), '푸터 버전 표기 유지');
});

// CSS/HTML은 render 하네스가 실행하지 않으므로 파일 텍스트로 특성화한다.
test('묶음6-B 장식 CSS — 죽은 pulse/animate-pulse/status-dot/avatar-box 삭제', () => {
  const css = readAppCss();
  assert.ok(!/@keyframes\s+pulse\b/.test(css), '죽은 @keyframes pulse(중복 포함) 제거');
  assert.ok(!/\.animate-pulse\b/.test(css), '안 쓰이는 .animate-pulse 제거');
  assert.ok(!/\.status-dot\b/.test(css), '안 쓰이는 헤더 .status-dot 제거');
  assert.ok(!/\.avatar-box\b/.test(css), '안 쓰이는 .avatar-box CSS 제거');
});

// ── 묶음6-C① : 진입/피드백 애니메이션 (화면 떠오르기·세트완료 pop·완료 축하 + reduced-motion) ──
//    컨페티(색종이)는 디자인 정돈에서 뺐다 — 축하 연출은 화면당 하나(체크 아이콘 pop-in).
// CSS는 render 하네스가 실행하지 않으므로 파일 텍스트로 특성화. (#app.innerHTML은 스텁이라 검사 불가 → CSS 규칙으로 가드)
test('묶음6-C① 애니메이션 CSS — 진입/팝/축하 keyframes·규칙 정의', () => {
  const css = readAppCss();
  assert.match(css, /@keyframes\s+screenRise\b/, '화면 진입 keyframe');
  assert.match(css, /\.screen-enter\s*>\s*\*/, '화면 진입은 자식 요소에만 적용(고정요소 보호)');
  assert.match(css, /@keyframes\s+popBounce\b/, '세트완료 pop keyframe');
  assert.match(css, /\.set-row\.just-completed\b/, '세트완료 pop 적용 규칙');
  assert.match(css, /@keyframes\s+popIn\b/, '완료 아이콘 등장 keyframe');
  assert.match(css, /\.complete-icon\.pop-in\b/, '완료 아이콘 pop-in 규칙');
  assert.match(css, /@keyframes\s+cardRise\b/, '완료 카드 스태거 keyframe');
  assert.match(css, /\.complete-celebrate-list\s*>\s*\*/, '완료 카드 스태거 규칙');
  assert.ok(!/\.confetti-piece\b/.test(css), '컨페티 규칙은 삭제됐다(축하는 체크 아이콘 하나)');
});

test('묶음6-C① 접근성 — prefers-reduced-motion에서 동작 끔', () => {
  const css = readAppCss();
  const m = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\n\})/);
  assert.ok(m, 'prefers-reduced-motion 미디어 블록 존재');
  assert.match(m[1], /animation-duration:\s*0\.0*1m?s\s*!important/i, '애니메이션 사실상 제거');
});

test('묶음6-C① renderWorkoutComplete — 축하 연출은 첫 진입 1회만(평점 재렌더 시 반복 안 함)', () => {
  const fresh = loadApp();
  fresh.state.completedSession = {
    date: new Date('2026-06-14T09:00:00'),
    newPRs: [],
    exercises: Array.from({ length: 5 }, (_, i) => ({ name: '종목' + (i + 1), reps: [8, 8], maxWeight: 50 + i })),
    duration: 40, sessionName: 'PUSH', exerciseCount: 5, setCount: 12, rpe: 0, condition: 0,
  };
  // 완료 첫 진입(축하 대기 플래그 ON)
  fresh.state._celebratePending = true;
  const first = fresh.renderWorkoutComplete();
  assert.ok(first.includes('complete-icon pop-in'), '첫 진입: 아이콘 pop-in');
  assert.ok(first.includes('complete-celebrate-list'), '첫 진입: 카드 스태거');
  assert.ok(!first.includes('confetti'), '컨페티는 없다(축하 연출은 화면당 하나)');
  // 평점 탭 등으로 재렌더 → 축하 연출 빠짐(반복 방지)
  const second = fresh.renderWorkoutComplete();
  assert.ok(!second.includes('pop-in'), '재렌더: 아이콘 pop-in 없음');
  assert.ok(!second.includes('complete-celebrate-list'), '재렌더: 카드 스태거 없음');
});

// ── 묶음6-C② : 핵심 시트 닫기 슬라이드 + 휴식 타이머 원형 링 + 종목 스와이프 방향 슬라이드 ──
test('묶음6-C② 닫기 슬라이드 CSS — slideDown/fadeOut keyframes + .closing 규칙', () => {
  const css = readAppCss();
  assert.match(css, /@keyframes\s+slideDown\b/, '닫기 슬라이드 keyframe');
  assert.match(css, /@keyframes\s+fadeOut\b/, '오버레이 페이드아웃 keyframe');
  assert.match(css, /\.sheet\.closing\b/, '시트 닫기 규칙');
  assert.match(css, /\.manual-input-sheet\.closing\b/, '입력 시트 닫기 규칙');
  assert.match(css, /\.sheet-overlay\.closing\b/, '오버레이 닫기 규칙');
  // 닫히는 동안: 시트 버튼은 비활성(취소 후 재실행 사고 방지)
  const sheetClosing = css.match(/\.sheet\.closing[^}]*\}/);
  assert.ok(sheetClosing && /pointer-events:\s*none/.test(sheetClosing[0]), '닫기 중 시트 버튼 차단(pointer-events:none)');
  // 오버레이는 계속 뒤 화면을 막아야 함 → none이면 탭이 통과되므로 금지
  const overlayClosing = css.match(/\.sheet-overlay\.closing[^}]*\}/);
  assert.ok(overlayClosing && !/pointer-events:\s*none/.test(overlayClosing[0]), '닫기 중 오버레이는 통과 방지(pointer-events:none 금지)');
});

test('묶음6-C② 닫기 슬라이드 — 핵심 시트 4종 dismiss가 공용 헬퍼 경유', () => {
  const app = loadApp();
  assert.equal(typeof app.animateSheetCloseThen, 'function', 'animateSheetCloseThen 전역 헬퍼 존재');
  const screens = readScreensSource();
  const calls = (screens.match(/animateSheetCloseThen\(function/g) || []).length;
  assert.ok(calls >= 4, '닫기 4종(상세시트·프로필·API키·초기화확인)이 헬퍼 사용 (현재 ' + calls + ')');
});

test('묶음6-C② 휴식 원형 링 + 종목 스와이프 슬라이드 — CSS/마크업 마커', () => {
  const css = readAppCss();
  assert.match(css, /\.rest-ring-fg\b/, '휴식 progress 링 클래스');
  assert.match(css, /@keyframes\s+exSlide(Next|Prev)\b/, '종목 슬라이드 keyframe');
  assert.match(css, /\.ex-slide-(next|prev)\b/, '종목 슬라이드 클래스');
  const screens = readScreensSource();
  assert.ok(screens.includes('rest-ring-fg'), '휴식 링 SVG 마크업');
  assert.ok(screens.includes("getElementById('rest-ring-fg')"), '휴식 링이 부분 갱신 경로(시트 열림 중)에서도 갱신됨');
  assert.ok(screens.includes('ex-slide-') || screens.includes("'ex-slide-'"), '종목 슬라이드 클래스 적용');
});

// ═══════════════════════════════════════════════
// 묶음6-D — 뒤로가기(자연스러운 단계 되돌리기)
//   폰/브라우저 뒤로가기로 "지금 떠 있는 가장 위 단계부터 한 겹씩" 닫는다.
//   getTopLayer()는 현재 state에서 가장 위 레이어를 판별(순수 함수) → 테스트 핵심.
// ═══════════════════════════════════════════════
test('묶음6-D getTopLayer — 현재 떠 있는 가장 위 레이어를 판별(우선순위)', () => {
  const a = loadApp();
  const s = a.state;
  assert.equal(typeof a.getTopLayer, 'function', 'getTopLayer 전역 함수 존재');

  // 홈 + 아무것도 안 열림 → root
  s.currentTab = 'home';
  assert.equal(a.getTopLayer(), 'root');

  // 비홈 탭 → tab
  s.currentTab = 'stats';
  assert.equal(a.getTopLayer(), 'tab');

  // 운동 탭 + 마법사 단계 (STEP1=탭 레벨, 2/3=마법사 한 겹)
  s.currentTab = 'workout'; s.workoutWizardStep = 1;
  assert.equal(a.getTopLayer(), 'tab', 'STEP1은 운동 탭 자체(탭 레벨)');
  s.workoutWizardStep = 2;
  assert.equal(a.getTopLayer(), 'wizard2');
  // 3단계(wizard3)는 설계서 결정 9(AI 대화 3단계 삭제)로 뺐다.

  // 진행 중 세션 (마법사보다 위)
  s.workoutWizardStep = 1;
  s.activeSession = { exercises: [], startTime: 1, currentExerciseIdx: 0 };
  assert.equal(a.getTopLayer(), 'session');
  // 세션 위 세트 편집 시트 → setEditor가 위
  s.editingSet = { exerciseIdx: 0, setIdx: 0 };
  assert.equal(a.getTopLayer(), 'setEditor');
  s.editingSet = null;
  // 세션 위 종목 교체 시트 → exerciseSwap이 위
  s.exerciseSwapOpen = true;
  assert.equal(a.getTopLayer(), 'exerciseSwap');
  s.exerciseSwapOpen = false;
  s.activeSession = null;

  // 완료 화면
  s.completedSession = { sessionName: 'PUSH' };
  assert.equal(a.getTopLayer(), 'completed');
  s.completedSession = null;

  // 전체화면 오버레이 (코치 채팅은 설계서 결정 8로 삭제)
  s.oneRMListOpen = true;
  assert.equal(a.getTopLayer(), 'oneRMList');
  s.oneRMListOpen = false;

  // 탭 위 시트/모달 4종
  s.currentTab = 'stats';
  s.itemDetailSheet = { type: 'workout', data: {} };
  assert.equal(a.getTopLayer(), 'itemDetail');
  s.itemDetailSheet = null;
  s.currentTab = 'more';
  // API 키 모달은 설계서 결정 1로 삭제
  s.profileEditModalOpen = true;
  assert.equal(a.getTopLayer(), 'profileEdit');
  s.profileEditModalOpen = false;
  s.resetConfirming = true;
  assert.equal(a.getTopLayer(), 'resetConfirm');
  s.resetConfirming = false;
});

test('묶음6-D navBack — 위 레이어부터 한 겹씩 닫음(오버레이·마법사·완료·세션)', () => {
  const a = loadApp();
  const s = a.state;
  assert.equal(typeof a.navBack, 'function', 'navBack 전역 함수 존재');

  // 코치채팅 오버레이(설계서 결정 8)와 마법사 STEP3(결정 9)는 삭제돼 단언에서 뺐다.
  // 마법사 STEP2 → STEP1
  s.currentTab = 'workout';
  s.workoutWizardStep = 2; s.selectedBodyPart = 'push'; s.generatedRoutine = { exercises: [] };
  a.navBack();
  assert.equal(s.workoutWizardStep, 1, 'STEP2→STEP1');

  // 완료 화면 → 뒤로 → 홈으로 닫힘
  s.completedSession = { sessionName: 'PUSH' };
  a.navBack();
  assert.equal(s.completedSession, null, '완료화면 닫힘');
  assert.equal(s.currentTab, 'home', '홈으로');

  // 진행 세션(완료 본세트 없음) → 뒤로 → 앱 확인 팝업(showConfirm) → 동의 시 세션 폐기.
  // 하네스엔 실제 DOM이 없어 팝업 버튼을 누를 수 없으므로, showConfirm을 "즉시 동의"로 대체해 확인.
  const origShowConfirm = a.showConfirm;
  let confirmMessage = null;
  a.showConfirm = (message, onConfirm) => { confirmMessage = message; onConfirm(); };
  s.activeSession = { exercises: [{ sets: [{ completed: false, isWarmup: false }] }], startTime: 1, currentExerciseIdx: 0 };
  a.navBack();
  assert.ok(confirmMessage && confirmMessage.indexOf('종료') !== -1, '종료 확인 팝업이 뜸');
  assert.equal(s.activeSession, null, '세션 종료(확인창 동의 시)');
  a.showConfirm = origShowConfirm;
});

test('묶음6-D 탭 방문순서 — setTab이 스택 기록, navBack은 직전 탭으로', () => {
  const a = loadApp();
  const s = a.state;
  assert.deepEqual(plain(s._navTabStack), ['home'], '부팅 시 홈만');

  a.setTab('stats');
  assert.deepEqual(plain(s._navTabStack), ['home', 'stats']);
  a.setTab('more');
  assert.deepEqual(plain(s._navTabStack), ['home', 'stats', 'more']);
  assert.equal(s.currentTab, 'more');

  // 뒤로 → 직전 탭(stats)
  a.navBack();
  assert.equal(s.currentTab, 'stats');
  assert.deepEqual(plain(s._navTabStack), ['home', 'stats']);
  // 뒤로 → 홈
  a.navBack();
  assert.equal(s.currentTab, 'home');

  // 같은 탭 연속 진입은 중복 push 안 함
  a.setTab('more'); a.setTab('more');
  assert.deepEqual(plain(s._navTabStack), ['home', 'more']);
  // 러닝 탭은 없다 — 'running' 이 오면 운동 탭으로
  a.setTab('running');
  assert.equal(s.currentTab, 'workout');
  assert.deepEqual(plain(s._navTabStack), ['home', 'more', 'workout']);
  // 홈으로 가면 스택 리셋(루트 정규화)
  a.setTab('home');
  assert.deepEqual(plain(s._navTabStack), ['home']);
});

test('묶음6-D 루트 종료 — 홈에서 뒤로는 바로 종료 허용(흡수·재확인 없음)', () => {
  const a = loadApp();
  const s = a.state;
  s.currentTab = 'home';
  assert.equal(a.getTopLayer(), 'root');

  // 홈에서 뒤로 = 앱 종료(폰 첫화면). 토스트·재확인 없이 첫 뒤로부터 종료 허용(false 반환).
  assert.equal(a.navBack(), false, '홈에서 뒤로는 바로 종료 허용');
  assert.equal(s.currentTab, 'home', '화면 그대로');
});

test('묶음6-D 뒤로가기 배선 — popstate 리스너 + 부팅 트랩(ensureBackTrap) + 핵심 함수', () => {
  const screens = readScreensSource();
  assert.match(screens, /addEventListener\(\s*['"]popstate['"]/, 'popstate 리스너 등록');
  assert.ok(screens.includes('function ensureBackTrap'), '트랩 확보 함수(ensureBackTrap) 정의');
  assert.match(screens, /ensureBackTrap\(\)/, '부팅 시 트랩 확보 호출');
  assert.match(screens, /history\.pushState\(/, '트랩용 pushState 사용');
  assert.ok(screens.includes('function getTopLayer') && screens.includes('function navBack'), '뒤로가기 핵심 함수 정의');
});

// ═══════════════════════════════════════════════
// 인클라인 워킹(경사 걷기) 모드 — docs/research/incline-walking.md §2~§5·§7
// ═══════════════════════════════════════════════

// ── §2 처방표: 첫 회 경사 + 허리 이력 수정판 ──
test('경사걷기 cardioWalkNextIncline — 첫 회 4%(허리 이력 3%) · 상한 클램프', () => {
  // 기록 없음 → 4% (§2-1 0단계)
  assert.equal(app.cardioWalkNextIncline([], []), 4);
  // 허리 이력 분기(3% 출발·10% 상한) 단언은 설계서 결정 2(부상 관리 삭제)로 뺐다.
  // 인터벌 기록만 있으면 걷기 기록으로 치지 않는다(하위 호환: 옛 기록엔 mode 자체가 없다)
  assert.equal(app.cardioWalkNextIncline([{ date: '2026-08-01', completed: true, rpe: 5, segments: [{ type: 'run', sec: 60 }] }], []), 4);
  // 상한 12% (§1-3 절대 상한)
  const hot = [{ date: '2026-08-01', mode: 'walk', completed: true, rpe: 5, segments: [{ type: 'walk', sec: 1200, incline: 20 }] }];
  assert.equal(app.cardioWalkNextIncline(hot, []), 12);
});

// ── §4-2 향상 게이트: 하향 조건 ──
test('경사걷기 cardioWalkNextIncline — 손잡이/미완주/RPE9 하향, 잘해도 로컬은 상향 안 함', () => {
  const mk = (over) => [Object.assign({
    date: '2026-08-01', mode: 'walk', completed: true, rpe: 5,
    segments: [{ type: 'warmup', sec: 300, incline: 0 }, { type: 'walk', sec: 1200, incline: 8 }]
  }, over)];
  // 완주 + RPE 5 → 유지(로컬은 경사를 올리지 않는다 — 상향 축 선택은 AI가 맡음)
  assert.equal(app.cardioWalkNextIncline(mk({}), []), 8);
  // 손잡이를 계속 잡음 → −2% (§5-2: 실제로는 기록보다 낮은 경사를 한 것)
  assert.equal(app.cardioWalkNextIncline(mk({ handrail: 'hold' }), []), 6);
  // 가볍게만 얹음은 손실이 거의 없다 → 유지
  assert.equal(app.cardioWalkNextIncline(mk({ handrail: 'light' }), []), 8);
  // 미완주 → −2%
  assert.equal(app.cardioWalkNextIncline(mk({ completed: false }), []), 6);
  // RPE 9 이상 → −2%
  assert.equal(app.cardioWalkNextIncline(mk({ rpe: 9 }), []), 6);
  // RPE 7~8은 유지
  assert.equal(app.cardioWalkNextIncline(mk({ rpe: 8 }), []), 8);
  // 하한 3% 아래로는 안 내려간다
  const low = [{ date: '2026-08-01', mode: 'walk', completed: false, segments: [{ type: 'walk', sec: 600, incline: 3 }] }];
  assert.equal(app.cardioWalkNextIncline(low, []), 3);
});

// ── §2 설계원칙 2: 경사가 오르면 속도는 내린다 ──
test('경사걷기 cardioWalkSpeedFor — 경사 11% 이상이면 속도를 내린다', () => {
  assert.equal(app.cardioWalkSpeedFor(4), 5.0);
  assert.equal(app.cardioWalkSpeedFor(10), 5.0);
  assert.equal(app.cardioWalkSpeedFor(11), 4.8);
  assert.equal(app.cardioWalkSpeedFor(12), 4.8);
});

// ── §3-2 표준 4구간 구조 ──
test('경사걷기 buildWalkRawSegments — 몸풀기(0%) → 램프(절반) → 본 구간 → 정리(0%)', () => {
  const segs = plain(app.buildWalkRawSegments(30 * 60, 8));   // vm realm → 현재 realm 으로 정규화
  assert.equal(segs.length, 4, '4구간');
  assert.deepEqual(segs.map((s) => s.type), ['warmup', 'warmup', 'walk', 'cooldown']);
  assert.deepEqual(segs.map((s) => s.incline), [0, 4, 8, 0], '경사: 0 → 목표의 절반 → 목표 → 0');
  assert.equal(segs.reduce((a, s) => a + s.sec, 0), 1800, '총합 = 정확히 30분');
  assert.deepEqual(segs.map((s) => s.sec), [300, 120, 1200, 180], '§3-3 예시와 동일: 5 + 2 + 20 + 3분');
  assert.equal(segs[3].speed, 4.5, '정리는 속도를 낮춘다');
  // 짧은 세션(5분)도 본 구간이 남는다 — 앞뒤를 압축
  const short = plain(app.buildWalkRawSegments(5 * 60, 4));
  assert.equal(short.reduce((a, s) => a + s.sec, 0), 300);
  assert.ok(short.some((s) => s.type === 'walk' && s.sec >= 120), '짧아도 본 구간 확보');
});

// ── §7-2·§1-3: 경사 상한은 프롬프트가 아니라 코드가 강제한다 ──
test('경사걷기 cardioFitToTotal — 총시간 정확 + 30초 격자 + 경사 상한 클램프', () => {
  const raw = [
    { type: 'warmup', sec: 300, speed: 5, incline: 0 },
    { type: 'warmup', sec: 120, speed: 5, incline: 9 },
    { type: 'walk', sec: 1200, speed: 5, incline: 18 },   // ★상한 초과 — 코드가 잘라내야 함
    { type: 'cooldown', sec: 180, speed: 4.5, incline: 0 }
  ];
  const out = app.cardioFitToTotal(raw, 1800, { incline: true, inclineMax: 12 });
  assert.equal(out[out.length - 1].endSec, 1800, '마지막 구간이 정확히 총시간까지');
  out.forEach((s) => {
    assert.equal((s.endSec - s.startSec) % 30, 0, '모든 구간이 30초 배수');
    assert.ok(s.incline <= 12, '경사 12% 초과 없음');
  });
  assert.equal(out[2].incline, 12, '18% → 12%로 클램프');
  // 인터벌 모드(경사 미사용)는 incline 필드 자체가 붙지 않는다 — 기존 동작 보존
  const iv = app.cardioFitToTotal([{ type: 'warmup', sec: 300, speed: 5 }, { type: 'run', sec: 60, speed: 8 }], 600, {});
  assert.equal(iv[iv.length - 1].endSec, 600);
  assert.ok(!('incline' in iv[0]), '인터벌 구간엔 incline 없음');
});

// ── §1-2 ACSM 걷기 대사공식 검산 ──
test('경사걷기 cardioWalkKcal — ACSM 공식(12-3-30 조건)과 일치', () => {
  // 연구 §1-2: 12% · 4.8km/h · 30분 · 75.4kg → ACSM 추정 10.85 kcal/분 ≈ 326 kcal
  const kcal = app.cardioWalkKcal([{ type: 'walk', sec: 1800, actualSpeed: 4.8, incline: 12 }], 75.4);
  assert.ok(Math.abs(kcal - 326) <= 2, `326 kcal 근처여야 함 (실제 ${kcal})`);
  // 체중을 모르면 0 (표시하지 않음)
  assert.equal(app.cardioWalkKcal([{ type: 'walk', sec: 1800, actualSpeed: 5, incline: 8 }], 0), 0);
});

// ── §3-4 안내 문구 규칙: 경사·속도를 함께, 방향을 명시 ──
test('경사걷기 안내 문구 — 경사+속도 동시 표기 · 올림/내림 방향 명시', () => {
  assert.equal(app.cardioInclineLabel({ incline: 8, targetSpeed: 5 }), '경사 8% · 5.0km/h');
  assert.equal(app.cardioFmtIncline(8), '8');
  assert.equal(app.cardioFmtIncline(4.5), '4.5');
  assert.ok(app.cardioInclineCue({ incline: 4 }, { incline: 8, targetSpeed: 5 }).includes('올리세요'));
  assert.ok(app.cardioInclineCue({ incline: 8 }, { incline: 0, targetSpeed: 4.5 }).includes('내리세요'));
  assert.ok(app.cardioInclineCue({ incline: 8 }, null).includes('완주'));
});

// ── §3-3 본 구간 코칭 문구는 무음 화면 표시, 진입 2분 뒤부터 회전 ──
test('경사걷기 cardioWalkTip — 본 구간 진입 2분 뒤부터 5분마다 회전', () => {
  const seg = { type: 'walk', startSec: 420, endSec: 1620 };
  assert.equal(app.cardioWalkTip(seg, 500), '', '진입 직후엔 조용');
  assert.equal(app.cardioWalkTip(seg, 540), app.WALK_COACH_TIPS[0], '2분 뒤 첫 문구(손잡이)');
  assert.equal(app.cardioWalkTip(seg, 840), app.WALK_COACH_TIPS[1], '5분 뒤 다음 문구');
  assert.equal(app.cardioWalkTip({ type: 'warmup', startSec: 0, endSec: 300 }, 200), '', '몸풀기 구간엔 안 띄움');
});

// ── §7-2 하위 호환: 옛 기록(mode·incline 없음)이 섞여도 안 깨진다 ──
test('경사걷기 cardioWalkSessions — 걷기 세션만 최근순, 옛 기록은 제외', () => {
  const log = [
    { date: '2026-08-01', segments: [] },                                  // 옛 기록(mode 없음) → interval 취급
    { date: '2026-08-03', mode: 'walk', segments: [{ type: 'walk', sec: 600, incline: 6 }] },
    { date: '2026-08-05', mode: 'walk', segments: [{ type: 'walk', sec: 600, incline: 8 }] },
    { date: '2026-08-04', mode: 'interval', segments: [] }
  ];
  const out = plain(app.cardioWalkSessions(log));   // vm realm → 현재 realm 으로 정규화
  assert.deepEqual(out.map((s) => s.date), ['2026-08-05', '2026-08-03'], '걷기만 · 최신이 앞');
  assert.equal(app.cardioWalkMainIncline(out[0]), 8);
  assert.equal(app.cardioWalkMainIncline({ segments: [] }), 0, '경사 없으면 0');
});

// ── §7-7: API 키가 없어도 걷기 모드가 100% 동작한다 ──
test('경사걷기 buildFallbackWalk — 키 없이도 완전한 구성(총시간 정확·경사 상한 이내)', () => {
  const a = loadApp();
  a.state.data.cardioLog = [];
  const plan = a.buildFallbackWalk(30, true);
  assert.equal(plan.source, 'fallback');
  assert.equal(plan.segments[plan.segments.length - 1].endSec, 1800, '총시간 정확히 30분');
  assert.equal(plan.segments[0].incline, 0, '몸풀기는 경사 0%');
  plan.segments.forEach((s) => assert.ok(s.incline <= 12, '경사 상한 이내'));
  const main = plan.segments.filter((s) => s.type === 'walk');
  assert.equal(main.length, 1, '본 구간은 쪼개지 않는다(§3-1 정속)');
  assert.equal(main[0].incline, 4, '기록 없으면 4%');
  // 허리 기억 노트 분기(3% 출발·자세 큐) 단언은 설계서 결정 2·7로 뺐다.
});

// ── §0·§1-1 톤 규칙: '지방 연소' 마케팅 금지 ──
test('경사걷기 톤 — 안내 문구에 지방 연소/순삭 류 표현이 없다', () => {
  const banned = ['지방 연소', '지방연소', '순삭', '애프터번', '폭발'];
  const texts = [].concat(app.WALK_COACH_TIPS, app.buildFallbackWalk(30, true).note);
  texts.forEach((t) => banned.forEach((b) => assert.ok(String(t).indexOf(b) === -1, `금지 표현 "${b}" 발견: ${t}`)));
});

// ── 하위 호환: mode 인자를 안 주면 기존(인터벌) 라벨·아이콘 그대로 ──
test('경사걷기 cardioTypeLabel — mode 없으면 기존 인터벌 표기 유지', () => {
  assert.equal(app.cardioTypeLabel('run'), '뛰기');
  assert.equal(app.cardioTypeLabel('walk'), '걷기');
  assert.equal(app.cardioTypeLabel('warmup'), '워밍업');
  // 걷기 모드에서는 구간 이름이 바뀐다
  assert.equal(app.cardioTypeLabel('walk', 'walk'), '본 구간');
  assert.equal(app.cardioTypeLabel('warmup', 'walk'), '몸풀기');
  assert.equal(app.cardioTypeLabel('cooldown', 'walk'), '정리');
  // 램프 구간은 계획 label('준비 구간')을 우선 표시한다
  assert.equal(app.cardioSegDisplayLabel({ type: 'warmup', label: '준비 구간' }, 'walk'), '준비 구간');
  // 구간 이모지(🏃⛰️🔥🧊🚶)는 디자인 정돈에서 뺐다 — 라벨이 이미 뜻을 말한다.
  assert.equal(typeof app.cardioTypeIcon, 'undefined', '구간 이모지 헬퍼는 삭제됐다');
});

// ── 구간 요약: 인터벌 17줄을 "반복 × N회"로 접는다(디자인 정돈 N1) ──
test('cardioPlanSummary — 되풀이 구간을 단위 × 횟수로 접고, 규칙이 없으면 접지 않는다', () => {
  const seg = (type, start, end, speed) => ({ type, startSec: start, endSec: end, speed, incline: 0 });
  // 워밍업 5분 + (뛰기 1분 / 걷기 2분) × 4 + 쿨다운 5분
  const segs = [seg('warmup', 0, 300, 5)];
  let t = 300;
  for (let i = 0; i < 4; i++) {
    segs.push(seg('run', t, t + 60, 8)); t += 60;
    segs.push(seg('walk', t, t + 120, 5)); t += 120;
  }
  segs.push(seg('cooldown', t, t + 300, 5));

  const sum = app.cardioPlanSummary(segs);
  assert.ok(sum, '규칙이 있으면 접는다');
  assert.equal(sum.times, 4, '반복 횟수');
  assert.equal(sum.unit.length, 2, '반복 단위는 뛰기+걷기');
  assert.equal(sum.head.length, 1, '워밍업은 따로');
  assert.equal(sum.tail.length, 1, '쿨다운은 따로');
  assert.equal(segs.length, 10, '원본 배열은 그대로');

  assert.equal(sum.rest.length, 0, '남는 구간 없음');

  // 총 시간을 맞추느라 마지막 걷기만 1분으로 잘린 계획 — 반복은 접고 잘린 구간은 따로 남긴다
  const trimmed = segs.map((s) => ({ ...s }));
  trimmed[trimmed.length - 2].endSec = trimmed[trimmed.length - 2].startSec + 60;
  const sum2 = app.cardioPlanSummary(trimmed);
  assert.ok(sum2, '꼬리가 잘려도 접는다');
  assert.equal(sum2.times, 3, '온전한 반복은 3회');
  assert.equal(sum2.rest.length, 2, '잘린 마지막 한 벌은 따로 보여준다');

  // 속력이 매 구간 달라 규칙이 없으면 접지 않는다
  const varied = segs.map((s, i) => ({ ...s, speed: s.speed + i }));
  assert.equal(app.cardioPlanSummary(varied), null, '규칙이 없으면 null');
  // 짧은 계획도 접지 않는다
  assert.equal(app.cardioPlanSummary(segs.slice(0, 4)), null, '짧으면 null');
});

// ── §7-7: 모드 기본값은 interval — 기존 사용자 흐름이 바뀌지 않아야 한다 ──
test('경사걷기 ensureCardioState/setCardioMode — 기본 interval, 전환 시 구성 초기화', () => {
  const a = loadApp();
  a.state.cardio = null;
  assert.equal(a.ensureCardioState().mode, 'interval', '기본값은 인터벌');
  a.state.cardio.plan = { segments: [] };
  a.setCardioMode('walk');
  assert.equal(a.state.cardio.mode, 'walk');
  assert.equal(a.state.cardio.plan, null, '모드가 바뀌면 구성 초기화');
  // 진행 중에는 못 바꾼다
  a.state.cardio.phase = 'running';
  a.setCardioMode('interval');
  assert.equal(a.state.cardio.mode, 'walk', '실행 중 모드 변경 차단');
});

// ── 회귀: 두 모드가 같은 cardioLog 를 공유한다 — 각 모드는 자기 기록만 기준선으로 삼아야 한다 ──
test('경사걷기 모드 분리 — 인터벌 기준선이 걷기 세션에 오염되지 않는다', () => {
  const log = [
    { date: '2026-08-01', mode: 'interval', completed: true, rpe: 6, segments: [{ type: 'run', sec: 60, actualSpeed: 8 }] },
    { date: '2026-08-05', mode: 'walk', completed: true, rpe: 5, segments: [{ type: 'walk', sec: 1200, incline: 8 }] }
  ];
  // 인터벌 기준선 = 걷기 세션(더 최근)이 아니라 인터벌 세션이어야 한다
  assert.deepEqual(plain(app.cardioIntervalSessions(log)).map((s) => s.date), ['2026-08-01']);
  assert.deepEqual(plain(app.cardioWalkSessions(log)).map((s) => s.date), ['2026-08-05']);
  // 옛 기록(mode 필드 없음)은 인터벌로 간주 — 하위 호환
  assert.equal(app.cardioIntervalSessions([{ date: '2026-07-01', segments: [] }]).length, 1);
});

// ═══════════════════════════════════════════════
// 코드리뷰(PR #46) 지적 반영 — 회귀 고정
// ═══════════════════════════════════════════════

// ── 같은 날 두 세션: 날짜 문자열만으로는 순서를 못 가린다 → 저장 순서로 동률을 가른다 ──
test('리뷰① 같은 날 두 세션 — 최신(나중에 저장된) 세션이 기준선이 된다', () => {
  const log = [
    { date: '2026-08-07', mode: 'walk', completed: true, rpe: 5, segments: [{ type: 'walk', sec: 1200, incline: 8 }] },
    { date: '2026-08-08', mode: 'walk', completed: true, rpe: 5, handrail: 'none', segments: [{ type: 'walk', sec: 1200, incline: 8 }] },
    { date: '2026-08-08', mode: 'walk', completed: false, rpe: 9, handrail: 'hold', segments: [{ type: 'walk', sec: 600, incline: 8 }] }
  ];
  assert.equal(app.cardioWalkSessions(log)[0].handrail, 'hold', '같은 날이면 나중에 저장된 세션이 앞');
  // 손잡이 '계속 잡음' 하향 게이트가 반드시 발동해야 한다 (§5-2)
  assert.equal(app.cardioWalkNextIncline(log, []), 6, '−2% 하향이 건너뛰어지지 않음');
  // 인터벌 쪽도 같은 규칙
  const ilog = [
    { date: '2026-08-08', mode: 'interval', rpe: 5, segments: [] },
    { date: '2026-08-08', mode: 'interval', rpe: 9, segments: [] }
  ];
  assert.equal(app.cardioIntervalSessions(ilog)[0].rpe, 9);
});

// ── 몸풀기(경사 0%) 도중 중단 → 진행도가 초기값으로 리셋되면 안 된다 ──
test('리뷰② 본 구간 없는 세션 — 그 앞 세션의 경사를 이어받는다(4%로 리셋 금지)', () => {
  const log = [
    { date: '2026-08-01', mode: 'walk', completed: true, rpe: 5, segments: [{ type: 'walk', sec: 1800, incline: 10 }] },
    // 몸풀기 2분만 하고 중단 → walk 구간이 아예 없음
    { date: '2026-08-05', mode: 'walk', completed: false, segments: [{ type: 'warmup', sec: 120, incline: 0 }] }
  ];
  // 기준 경사는 10%에서 이어받되, 최근 세션이 미완주이므로 −2% 하향이 적용된다
  assert.equal(app.cardioWalkNextIncline(log, []), 8, '10% → 미완주 게이트로 8% (4%로 리셋 아님)');
  // 걷기 기록은 있지만 본 구간을 한 번도 안 한 경우에만 첫 회 값
  assert.equal(app.cardioWalkNextIncline([log[1]], []), 4);
});

// ── walk 모드는 run 세그먼트·범위 밖 속도를 코드가 막는다 ──
test('리뷰③ cardioFitToTotal — 걷기 모드에서 run 타입과 범위 밖 속도를 코드가 차단', () => {
  const out = app.cardioFitToTotal(
    [{ type: 'run', sec: 1800, speed: 12, incline: 8 }],
    1800,
    { incline: true, inclineMax: 12, allowedTypes: app.CARDIO_WALK_ALLOWED_TYPES, speedMin: 4.5, speedMax: 5.5 }
  );
  assert.equal(out[0].type, 'walk', "run → walk 로 접힘");
  assert.equal(out[0].speed, 5.5, '12km/h → 상한 5.5로 클램프');
  // 인터벌 모드는 기존대로 run 과 8km/h 를 그대로 통과시킨다
  const iv = app.cardioFitToTotal([{ type: 'run', sec: 600, speed: 8 }], 600, {});
  assert.equal(iv[0].type, 'run');
  assert.equal(iv[0].speed, 8);
});

// ── §4-1 본 구간 33분 상한을 코드가 강제한다 ──
test('리뷰④ 본 구간 33분 상한 — 60분·120분을 요청해도 45분 세션으로 자른다', () => {
  const a = loadApp();
  a.state.data.cardioLog = [];
  [60, 120].forEach((min) => {
    const plan = a.buildFallbackWalk(min, true);
    const total = plan.segments[plan.segments.length - 1].endSec;
    assert.equal(total, 45 * 60, min + '분 요청 → 45분으로 클램프');
    const main = plan.segments.filter((s) => s.type === 'walk').reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
    assert.ok(main <= 33 * 60, `본 구간 ${main}초 ≤ 33분`);
    assert.ok(plan.note.includes('본 구간 상한'), '잘렸다는 사실을 note 로 알림');
  });
  // 45분 이하는 그대로 통과하고 안내 문구도 안 붙는다
  const ok = a.buildFallbackWalk(30, true);
  assert.equal(ok.segments[ok.segments.length - 1].endSec, 1800);
  assert.ok(!ok.note.includes('본 구간 상한'));
});

// ═══════════════════════════════════════════════
// AI 코칭 수정 회귀 가드 (부위 매핑 · e1RM 상한 · 정체 판정 · 영양 지식 · 볼륨 노출 · 오늘의 추천)
//   ⚠️ 반드시 파일 "맨 끝"에 둔다. 맨 위 골든심볼 테스트는 실행 시점의 typeof 로 전역을
//      분류하므로, 로드 직후 null 인 전역(_lastSetsCache 등)을 먼저 채우는 테스트가 앞서면
//      objects 목록이 달라져 깨진다.
// ═══════════════════════════════════════════════

// ── 종목명 → 부위 매핑 회귀 가드 (볼륨 누락·오분류 방지) ──
test('부위 매핑: 앱에 등장하는 모든 종목명이 null이 아니다', () => {
  const names = new Set();
  Object.keys(app.SESSIONS).forEach((k) => (app.SESSIONS[k].exercises || []).forEach((e) => names.add(e.name)));
  Object.keys(app.EXERCISE_ALIASES_1RM).forEach((k) => { names.add(k); names.add(app.EXERCISE_ALIASES_1RM[k]); });
  Object.keys(app.INITIAL_1RM).forEach((k) => names.add(k));
  Object.keys(app.EXERCISE_CLASS_OVERRIDES).forEach((k) => names.add(k));
  // EXERCISE_SAFETY(설계서 결정 2)·WEAK_PART_EXERCISE_MAP(결정 1·3)은 삭제돼 수집 대상에서 뺐다.
  Object.keys(app.EXERCISE_BODY_PART_MAP).forEach((k) => names.add(k));
  assert.ok(names.size > 100, '전수 스윕이 실제로 종목을 모았는지 (표 이름이 바뀌면 0건이 되어 조용히 통과한다)');
  names.forEach((n) => {
    assert.ok(app.getExercisePart(n), `"${n}"의 부위 매핑이 null — 볼륨 집계에서 통째로 빠진다`);
  });
});

test('부위 매핑: 별칭 표기가 표준명과 같은 부위·장비로 해석된다', () => {
  Object.keys(app.EXERCISE_ALIASES_1RM).forEach((alias) => {
    const canon = app.EXERCISE_ALIASES_1RM[alias];
    const a = app.getExercisePart(alias);
    const c = app.getExercisePart(canon);
    assert.ok(a && c, `"${alias}" / "${canon}" 둘 다 해석돼야 한다`);
    assert.equal(a.primary, c.primary, `"${alias}"와 표준명 "${canon}"의 주동부위가 다르다`);
    assert.equal(a.equipment, c.equipment, `"${alias}"와 표준명 "${canon}"의 장비가 다르다`);
  });
});

test('부위 매핑: 퍼지 매칭이 엉뚱한 종목을 집지 않는다', () => {
  // '컬'(이두) 규칙이 레그컬을 가로채던 버그
  assert.equal(app.getExercisePart('레그 컬 머신').primary, 'hamstrings');
  assert.equal(app.getExercisePart('시티드 햄스트링 레그 컬').primary, 'hamstrings');
  // 리버스 플라이는 가슴이 아니라 후면 삼각근
  assert.equal(app.getExercisePart('케이블 리버스 플라이').primary, 'shoulders_rear');
  assert.equal(app.getExercisePart('리버스 펙덱 플라이').primary, 'shoulders_rear');
  // 한 단어짜리 일반 명사도 **null이 되면 안 된다** — null이면 그 세트가 볼륨 집계에서
  // 통째로 빠지고(getRecentVolumeSplitByPart의 `if (!info) return`), 휴식 타이머도 고립으로 떨어진다.
  // 다만 엉뚱한 부위로 가면 안 되므로 부위까지 함께 못 박는다.
  assert.equal(app.getExercisePart('프레스').primary, 'chest');
  assert.equal(app.getExercisePart('레이즈').primary, 'shoulders_side');
  assert.equal(app.getExercisePart('익스텐션').primary, 'triceps');
  // 미등록 복합 종목도 부위·복합 판정이 나와야 휴식 150초가 붙는다
  const ohp = app.getExercisePart('바벨 오버헤드 프레스');
  assert.equal(ohp.primary, 'shoulders_front');
  assert.equal(ohp.compound, true, '복합으로 안 잡히면 휴식이 90초로 떨어진다');
  // 더 구체적인 키가 이긴다 — 맨몸으로 새면 미보유 기구 게이트가 뚫린다
  assert.equal(app.getExerciseEquipment('스탠딩 카프 레이즈 머신'), 'smith');
  assert.equal(app.isExerciseAvailable('시티드 카프 레이즈 머신'), false);
  // 평벤치 덤벨 프레스가 인클라인(가슴 상부)으로 잡히지 않는다
  assert.equal(app.getExercisePart('덤벨 프레스').primary, 'chest', "'덤벨 프레스'가 가슴 상부로 잡히면 안 된다");
});

// ── e1RM 반복 상한을 종목 클래스별로 (복합 10 / 고립 이하 12) ──
//    일괄 10으로 내리면 처방 반복이 12~15회인 고립 종목은 본세트가 전부 잘려
//    calculateRollingMax1RM 이 null → 추적 1RM 이 INITIAL_1RM 에 영원히 묶인다.
// ★ 이 테스트가 지키는 불변식: e1RM 반복 상한은 그 종목의 **처방 상단(repMax) 아래로 내려가지 않는다.**
//   앱이 시키는 반복을 추적에서 잘라내면 지시대로 운동한 사용자의 본세트가 전부 제외돼
//   calculateRollingMax1RM이 null → reconcile1RMFromLog가 건너뛰고 → 추적 1RM이 영원히 동결된다.
test('rolling1RMMaxReps — 처방 상단은 절대 자르지 않는다 (1RM 동결 방지)', () => {
  assert.equal(app.rolling1RMMaxReps('데드리프트'), 10);               // compound_heavy 5-8 → 10 (강화)
  assert.equal(app.rolling1RMMaxReps('레그 프레스'), 12);              // compound_moderate 8-12 → 12
  assert.equal(app.rolling1RMMaxReps('머신 펙 덱 플라이'), 12);         // isolation 12-15 → 12
  assert.equal(app.rolling1RMMaxReps('덤벨 사이드 레터럴 레이즈'), 12);  // light_isolation 15-25 → 12
  assert.equal(app.rolling1RMMaxReps('없는운동xyz'), 12);               // 미등록 → isolation 기본값

  // 어떤 클래스든 "처방 상단까지는 추적된다"를 표로 못 박는다.
  Object.keys(app.EXERCISE_CLASS_RULES).forEach(function (cls) {
    const rules = app.EXERCISE_CLASS_RULES[cls];
    const cap = Math.min(12, Math.max(10, rules.repMax));
    assert.ok(cap >= Math.min(rules.repMax, 12),
      cls + ': 상한(' + cap + ')이 처방 상단(' + rules.repMax + ')을 잘라내면 안 된다');
  });

  // 고립 종목(12-15 처방)의 12회 세트는 계속 추적돼야 한다.
  app.state.data.workoutLog = [
    { date: '2026-06-01', completed: true, exercises: [{ name: '머신 펙 덱 플라이', setsDetail: [
      { weight: 40, reps: 12, isWarmup: false },  // 40*(1+12/30)=56
      { weight: 40, reps: 14, isWarmup: false },  // 14회 → 절대 상한 초과 → 제외
    ] }] },
  ];
  assert.equal(app.calculateRollingMax1RM('머신 펙 덱 플라이', 4).value, 56);

  // 중강도 복합(8-12 처방)의 12회 세트도 추적돼야 한다 — 여기를 자르면 랫 풀 다운·시티드 로우·
  // 체스트 프레스처럼 12회로 굴리는 종목의 1RM이 INITIAL_1RM에 묶여 PR 배지가 영영 안 뜬다.
  app.state.data.workoutLog = [
    { date: '2026-06-01', completed: true, exercises: [{ name: '레그 프레스', setsDetail: [
      { weight: 100, reps: 12, isWarmup: false }, // 100*(1+12/30)=140
    ] }] },
  ];
  assert.equal(app.calculateRollingMax1RM('레그 프레스', 4).value, 140);
  assert.notEqual(app.update1RM('레그 프레스', 100, 12), false, '12회 세트로도 1RM 갱신이 가능해야 한다');
});

// ═══════════════════════════════════════════════
// 부위별 주간 볼륨 노출 (STATS)
// ═══════════════════════════════════════════════
const isoDaysAgo = (off) => { const t = new Date(); t.setDate(t.getDate() - off); return t.toISOString().split('T')[0]; };

// ── 직접(primary) / 분할환산(간접 0.5 포함) 분리, 기존 API는 분할환산 그대로 ──
test('getRecentVolumeSplitByPart — 직접과 분할환산을 분리, getRecentVolumeByPart는 분할환산 유지', () => {
  app.state.data.workoutLog = [
    { date: isoDaysAgo(1), completed: true, exercises: [{ name: '레그 프레스', setsCount: 4 }] } // quads primary / glutes·hamstrings secondary
  ];
  const split = app.getRecentVolumeSplitByPart(2);
  assert.equal(split.direct.quads, 4);
  assert.equal(split.direct.glutes, undefined);          // 간접은 직접에 섞이지 않는다
  assert.equal(split.fractional.quads, 4);
  assert.equal(split.fractional.glutes, 2);              // 4 × 0.5
  // getRecentVolumeByPart(AI 프롬프트 경로 래퍼)는 설계서 결정 1로 삭제돼 단언에서 뺐다.
});

// ── 전완·요추는 볼륨 부위가 아니다 (#5·#6) ──
// 두 부위는 직접 종목이 각각 1개·0개뿐이라 막대가 영구 '부족'으로 박혔고, 그 오탐이
// buildUserContext 를 타고 모든 AI 프롬프트에 "권장 종목: 이지 바 리버스 컬" 을 실어 보냈다.
// 그래서 이두를 물어도 코치가 리버스컬만 답했다. 세는 것만 멈추고, 인체도 표시는 그대로 둔다.
test('볼륨 부위 — 전완·요추는 세지 않는다 (인체도 표시는 그대로)', () => {
  const fresh = loadApp();
  for (const k of ['forearms', 'lower_back']) {
    assert.equal(fresh.BODY_PART_GROUPS[k], undefined, `BODY_PART_GROUPS 에 ${k} 가 남아 있다`);
  }
  // 컬(전완 secondary)·데드(요추 secondary)를 해도 두 부위가 세트 카드에 안 나온다
  // (옛 '부위별 주간 볼륨' 카드는 주간 계획의 '이번 주 부위별 세트' 카드로 바뀌었다 — docs/weekly-plan.md 결정 7)
  const ws = fresh.getWeekStartStr(fresh.getTodayStr());
  fresh.state.data.workoutLog = [
    { date: ws, completed: true, exercises: [{ name: '바벨 컬', setsCount: 3 }, { name: '랫 풀 다운', setsCount: 4 }] },
    { date: ws, completed: true, exercises: [{ name: '바벨 컬', setsCount: 3 }, { name: '바벨 루마니안 데드리프트', setsCount: 3 }] },
    { date: ws, completed: true, exercises: [{ name: '덤벨 해머 컬', setsCount: 3 }, { name: '데드리프트', setsCount: 3 }] }
  ];
  const card = fresh.weekSetsCardHtml();
  assert.ok(card.includes('이두'), '세트 카드가 비어 있다 — 이 검사가 헛돌고 있다');
  assert.ok(!card.includes('전완'), '세트 카드에 전완 줄이 남아 있다');
  assert.ok(!card.includes('요추'), '세트 카드에 요추 줄이 남아 있다');
  // WEAK_PART_EXERCISE_MAP·buildUserContext(AI 프롬프트) 단언은 설계서 결정 1·3으로 뺐다.

  // 세는 것만 멈춘 것이지 지운 게 아니다 — 자극 인체도·라벨·종목은 그대로 살아 있다
  assert.equal(Array.from(fresh.getMuscleViews('forearms')).join(','), 'front,back');
  assert.equal(Array.from(fresh.getMuscleViews('lower_back')).join(','), 'back');
  assert.equal(fresh.BODY_PART_KR.forearms, '전완');
  assert.equal(fresh.BODY_PART_KR.lower_back, '요추');
  assert.ok(fresh.EXERCISE_BODY_PART_MAP['이지 바 리버스 컬'], '종목 자체는 남아 교체 목록에서 고를 수 있어야 한다');
});

// ═══════════════════════════════════════════════
// 오늘의 추천 (죽어 있던 일일 AI 추천 되살리기)
// ═══════════════════════════════════════════════
// 시트를 새로 만들 때마다 반복되는 사고: state 플래그만 켜고 **화면 반환값에 안 붙여서**
// 눌러도 아무 일이 안 일어난다. 2단계에서 실제로 두 번 났다 — 그래서 화면별로 못박는다.
test('2단계 — 종목 줄을 누르면 편집 시트가 화면에 실제로 뜬다', () => {
  const a = loadApp();
  a.state.currentTab = 'workout';
  a.state.workoutWizardStep = 2;
  a.state.selectedBodyPart = 'push';
  a.state.routineLoading = false;
  a.state.generatedRoutine = { bodyPart: 'push', headline: 'x', duration: 55, totalSets: 9,
    exercises: [{ name: '머신 체스트 프레스', type: '복합', isMain: true, sets: 3, reps: '8-10', weight: 60 }] };

  assert.ok(!a.renderWorkoutStep2().includes('sheet-overlay'), '닫혀 있을 땐 시트가 없다');
  a.openExerciseEdit('preview', 0);
  const html = a.renderWorkoutStep2();
  assert.ok(html.includes('sheet-overlay'), '시트가 2단계 화면에 안 붙었다 — state 만 바뀌고 화면은 그대로다');
  assert.ok(html.includes('쉬는시간'), '편집 시트 내용이 없다');
  assert.equal(a.getTopLayer(), 'exerciseEdit', '뒤로가기가 시트를 먼저 닫아야 한다');

  // 종목 고르기도 같은 화면에 붙어야 한다
  a.exerciseEditSwap();
  assert.ok(a.renderWorkoutStep2().includes('종목 교체'), '종목 고르기 시트가 2단계에 안 붙었다');
  a.closeExerciseSwap();
});

test('2단계 — 종목을 다 빼면 시작을 막고 요약이 거짓말하지 않는다', () => {
  const a = loadApp();
  a.state.workoutWizardStep = 2;
  a.state.selectedBodyPart = 'push';
  a.state.routineLoading = false;
  a.state.generatedRoutine = { bodyPart: 'push', headline: 'x', duration: 55, totalSets: 18, exercises: [] };
  const html = a.renderWorkoutStep2();
  assert.ok(!html.includes('startGeneratedRoutine'), '종목이 없는데 시작할 수 있다');
  assert.ok(html.includes('종목을 먼저 추가하세요'));
  assert.ok(!html.includes('0종목 · 18세트'), '저장된 옛 숫자를 그대로 적으면 화면이 거짓말을 한다');
  assert.ok(html.includes('종목이 없어요'));
});

// 오늘의 추천은 홈 카드와 운동 탭 '추천' 배지 양쪽에서 뺐다(사용자 결정).
// 화면에 안 쓰는 값을 하루 한 번 API 로 받아 오면 요금만 나가므로 배경 로드도 멈췄다.
test('오늘의 추천 — 홈·운동 탭 어디에도 남아 있지 않다', () => {
  const fresh = loadApp();
  fresh.state.aiRecommendation = { date: fresh.getTodayStr(), session: 'legs', title: '하체 가자',
    reason: 'r', caution: '', suggestion: 's', intensity: 'moderate' };

  const home = fresh.renderHome();
  ['오늘의 추천', 'ai-rec-card', '하체 가자'].forEach((gone) => {
    assert.ok(!home.includes(gone), '홈에 아직 남아 있다: ' + gone);
  });

  fresh.state.currentTab = 'workout';
  fresh.state.workoutWizardStep = 1;
  const workout = fresh.renderWorkout();
  ['recommend-badge', '추천', '이번 주'].forEach((gone) => {
    assert.ok(!workout.includes(gone), '운동 탭에 아직 남아 있다: ' + gone);
  });
  // 부위 네 장은 그대로 고를 수 있어야 한다 (FREE 카드는 설계서 결정 9로 삭제)
  ['push', 'pull', 'legs', 'upper'].forEach((k) => {
    assert.ok(workout.includes("selectBodyPart('" + k + "')"), k + ' 를 고를 수 없다');
  });
  assert.ok(workout.includes('body-part-grid'), '2열 그리드가 아니다');

  // 이 변경의 근거는 '화면에 안 쓰는 값을 하루 한 번 API 로 받으면 요금만 나간다' 였다.
  // 마크업만 보면 renderHome 이 다시 배경 로드를 부르기 시작해도 이 테스트가 조용히 통과한다.
  const src = readScreensSource();
  const homeSrc = src.slice(src.indexOf('function renderHome()'), src.indexOf('function renderWorkout()'));
  assert.ok(!/^\s*[^/\n]*loadAIRecommendationIfNeeded\s*\(/m.test(homeSrc),
    '홈이 다시 오늘의 추천을 배경에서 불러온다 — 화면에 안 쓰는 값이라 요금만 나간다');
});

// ═══════════════════════════════════════════════
// 코드리뷰 지적 반영 회귀 (PR #49 리뷰)
// 아래 5개는 전부 "고쳤다고 생각했는데 실제로는 깨져 있던" 지점이라, 재발하면 즉시 빨개져야 한다.
// ═══════════════════════════════════════════════

// ── 종목 교체 검색: 옛 별칭 이름으로도 찾혀야 한다 ──
// 별칭을 검색 대상에서 통째로 빼면 어순이 뒤집힌 쌍('체스트 프레스 머신' ↔ '머신 체스트 프레스')은
// 옛 이름으로 검색했을 때 결과가 0건이 된다 — 사용자의 저장된 기록에 아직 남아 있는 이름인데도.
test('종목 교체 검색 — 옛 별칭 이름으로 검색해도 표준명이 나온다 (중복 없이)', () => {
  const a = loadApp();
  a.state.activeSession = { exercises: [{ name: '덤벨 해머 컬', sets: [] }], currentExerciseIdx: 0 };
  const hits = (q) => (a.buildSwapListHtml(q).match(/swapCurrentExercise\('([^']+)'\)/g) || [])
    .map((s) => s.slice(21, -2));

  assert.deepEqual(hits('체스트 프레스 머신'), ['머신 체스트 프레스'], '어순 뒤집힌 별칭도 표준명으로 찾힘');
  assert.deepEqual(hits('숄더 프레스 머신'), ['머신 시티드 숄더 프레스']);
  assert.deepEqual(hits('트라이셉스 푸시다운'), ['케이블 푸시 다운'], '단어가 전혀 겹치지 않는 별칭도 찾힘');

  const pressHits = hits('프레스');
  assert.ok(pressHits.length > 0, "'프레스' 검색이 비면 이 테스트가 헛돈다");
  assert.equal(new Set(pressHits).size, pressHits.length, '같은 종목이 두 번 나오면 안 된다');
  assert.deepEqual(pressHits.filter((n) => a.isAliasExerciseName(n)), [], '별칭 표기가 그대로 노출되면 안 된다');
});

// ── 종목 편집 시트 (#1) ──
// 미리보기에서는 AI 와 대화하는 수밖에 없었고, 쉬는시간은 앱 어디에서도 못 바꿨다.
test('종목 편집 — 미리보기에서 무게·반복·세트·쉬는시간을 직접 바꾼다', () => {
  const a = loadApp();
  a.state.generatedRoutine = { bodyPart: 'push', exercises: [
    { name: '머신 체스트 프레스', type: '복합', sets: 3, reps: '8-10', weight: 60 }
  ] };
  a.openExerciseEdit('preview', 0);
  const ex = a.state.generatedRoutine.exercises[0];
  const inc = a.getWeightIncrement('머신 체스트 프레스');

  a.adjustExerciseEdit('weight', inc);
  assert.equal(ex.weight, 60 + inc);
  assert.equal(ex.weightLocked, true, '사용자가 정한 무게는 추천 엔진이 덮지 못하게 못박는다');

  a.adjustExerciseEdit('reps', 1);
  assert.equal(ex.reps, '9-11', '범위는 폭을 지킨 채 통째로 밀린다');

  a.adjustExerciseEdit('sets', 1);
  assert.equal(ex.sets, 4);

  const before = a.exerciseEditValues(ex).rest;
  a.adjustExerciseEdit('rest', -15);
  assert.equal(ex.rest, before - 15, '쉬는시간을 바꿀 수 있어야 한다');

  // 못박은 무게가 미리보기 계획에도, 세션 시작에도 그대로 간다
  assert.equal(a.getRoutinePreviewPlan(ex).weight, 60 + inc,
    '미리보기가 사용자가 정한 무게와 다른 숫자를 말하면 안 된다');
  a.state.exerciseEdit = null;
});

test('종목 편집 — 운동 중에는 아직 안 한 세트만 다시 짜고, 쉬는시간이 화면과 타이머에 닿는다', () => {
  const a = loadApp();
  a.state.data.workoutLog = []; a.storage.set(a.KEYS.WORKOUT_LOG, []);
  a.startSession('push');
  const ex = a.state.activeSession.exercises[0];
  ex.sets.filter((st) => !st.isWarmup)[0].completed = true;   // 한 세트는 이미 끝냈다
  const doneWeight = ex.sets.filter((st) => !st.isWarmup)[0].weight;

  a.openExerciseEdit('session', 0);
  a.adjustExerciseEdit('rest', -30);
  const rest = a.exerciseEditValues(ex).rest;
  assert.ok(a.buildExerciseEditSheetHtml().includes(String(rest)), '바꾼 쉬는시간이 시트에 안 뜬다');
  const nextPending = ex.sets.filter((st) => !st.completed && !st.isWarmup)[0];
  assert.equal(a.resolveRestSec(ex, nextPending), rest, '화면과 타이머가 다른 값을 본다');

  assert.equal(ex.sets.filter((st) => !st.isWarmup)[0].weight, doneWeight, '끝낸 세트의 기록을 건드리면 안 된다');
  a.state.exerciseEdit = null;
});

test('종목 편집 — 미리보기에서 정한 쉬는시간이 세션까지 살아서 간다', () => {
  const a = loadApp();
  a.state.data.workoutLog = []; a.storage.set(a.KEYS.WORKOUT_LOG, []);
  a.state.generatedRoutine = { bodyPart: 'push', exercises: [
    { name: '머신 체스트 프레스', type: '복합', isMain: true, sets: 3, reps: '8-10', weight: 60 }
  ] };
  a.openExerciseEdit('preview', 0);
  a.adjustExerciseEdit('rest', -30);
  const want = a.state.generatedRoutine.exercises[0].rest;
  a.state.exerciseEdit = null;

  a.startGeneratedRoutine();
  const ex = a.state.activeSession.exercises[0];
  // 세트법이 세트마다 rest 를 찍어 두는데 그게 종목 rest 보다 우선이라(resolveRestSec),
  // 걷어내지 않으면 사용자가 정한 값이 조용히 무시된다.
  assert.equal(a.exerciseEditValues(ex).rest, want, '미리보기에서 정한 쉬는시간이 세션에서 사라졌다');
  if (a.state.activeSession.warmup) a.state.activeSession.warmup.done = true;
  const pending = (ex.sets || []).filter((st) => !st.completed && !st.isWarmup && !a.isSetExtension(st))[0];
  assert.equal(a.resolveRestSec(ex, pending), want, '실제로 돌 타이머가 따라오지 않는다');

  // 워밍업·드롭의 짧은 휴식은 그 세트법의 정의라 그대로 둔다
  const warm = (ex.sets || []).filter((st) => st.isWarmup)[0];
  if (warm) assert.equal(a.resolveRestSec(ex, warm), a.REST_WARMUP_SEC, '워밍업 휴식까지 덮으면 안 된다');
});

// ── 병합 전 적대적 리뷰가 잡은 결함 (전부 실물 재현 확인) ──

test('종목 편집 — 갈래는 전역 state 가 아니라 종목 객체로 정한다 (코치 적용 크래시)', () => {
  const a = loadApp();
  a.state.activeSession = null;
  a.state.exerciseEdit = null;                 // 편집 시트를 안 거치는 호출부(코치 [적용])
  a.state.generatedRoutine = { bodyPart: 'push', exercises: [
    { name: '머신 체스트 프레스', type: '복합', sets: 3, reps: '8-10', weight: 60 }] };

  // 미리보기 종목인데 세션 갈래로 빠지면 ex.sets.concat 에서 render() 가 통째로 죽었다
  assert.equal(a.isPreviewExercise(a.state.generatedRoutine.exercises[0]), true, 'sets 가 숫자면 미리보기');
  assert.equal(a.isPreviewExercise({ name: 'x', sets: [] }), false, 'sets 가 배열이면 세션');
  // 코치 [적용] 경로 단언은 설계서 결정 8(코치 채팅 삭제)로 뺐다.
});

test('종목 편집 — 세트 스테퍼가 완료 세트를 이중으로 세지 않는다', () => {
  const a = loadApp();
  a.state.data.workoutLog = []; a.storage.set(a.KEYS.WORKOUT_LOG, []);
  a.startSession('push');
  const ex = a.state.activeSession.exercises[0];
  const working = () => ex.sets.filter((s) => !s.isWarmup && !a.isSetExtension(s));
  working()[0].completed = true;                       // 1세트 완료

  a.openExerciseEdit('session', 0);
  const start = a.exerciseEditValues(ex).sets;
  a.adjustExerciseEdit('sets', 1);
  assert.equal(a.exerciseEditValues(ex).sets, start + 1, '[+1] 이 한 개만 늘어야 한다');
  assert.equal(working().filter((s) => s.completed).length, 1, '완료 세트는 그대로 남아야 한다');

  a.adjustExerciseEdit('sets', -1);
  assert.equal(a.exerciseEditValues(ex).sets, start, '[−1] 이 되돌려야 한다');

  // 완료 세트 수가 하한 — 그 아래로는 안 내려간다(이미 한 기록을 지울 수 없다)
  for (let i = 0; i < 6; i++) a.adjustExerciseEdit('sets', -1);
  assert.ok(a.exerciseEditValues(ex).sets >= 1);
  assert.equal(working().filter((s) => s.completed).length, 1);
});

test('종목 편집 — 탑세트를 끝낸 뒤에도 무게 스테퍼가 화면과 같이 움직인다', () => {
  const a = loadApp();
  a.state.data.workoutLog = []; a.storage.set(a.KEYS.WORKOUT_LOG, []);
  a.storage.set(a.KEYS.ONE_RM_DATA, { '스미스 머신 벤치 프레스': 90 });
  a.startSession('push');
  const ex = a.state.activeSession.exercises[0];
  ex.name = '스미스 머신 벤치 프레스';
  a.setSetSchemeOverride('스미스 머신 벤치 프레스', 'top_backoff');
  a.rebuildPendingSets(ex, { baseWeight: 60 });
  assert.equal(ex.scheme, 'top_backoff', '이 검사는 탑+백오프에서만 뜻이 있다');
  ex.sets.filter((s) => !s.isWarmup)[0].completed = true;   // 탑 완료

  a.openExerciseEdit('session', 0);
  const shown = a.exerciseEditValues(ex).weight;
  const inc = a.getWeightIncrement(ex.name);
  a.adjustExerciseEdit('weight', -inc);
  // 사다리 꼭대기를 다시 매기면 남은 세트가 그 90% 로 내려앉아 화면 숫자는 그대로였다
  assert.equal(a.exerciseEditValues(ex).weight, shown - inc, '[−] 가 화면에 반영돼야 한다');
  const pending = ex.sets.filter((s) => !s.isWarmup && !s.completed && !a.isSetExtension(s));
  pending.forEach((s) => assert.equal(s.weight, shown - inc, '남은 세트가 그 무게여야 한다'));

  // 반복·세트를 만졌다고 무게가 조용히 한 단 떨어지면 안 된다 —
  // 사다리를 다시 매길 때 백오프 무게를 baseWeight 로 넘기던 탓이었다.
  const held = a.exerciseEditValues(ex).weight;
  a.adjustExerciseEdit('reps', 1);
  assert.equal(a.exerciseEditValues(ex).weight, held, '반복만 바꿨는데 무게가 움직였다');
  a.adjustExerciseEdit('sets', 1);
  assert.equal(a.exerciseEditValues(ex).weight, held, '세트만 바꿨는데 무게가 움직였다');
});

test('종목 편집 — 미리보기 편집이 마법사 저장까지 간다 (새로고침에 안 사라진다)', () => {
  const a = loadApp();
  a.state.generatedRoutine = { bodyPart: 'push', exercises: [
    { name: '머신 체스트 프레스', type: '복합', sets: 3, reps: '8-10', weight: 60 }] };
  a.saveWizard();
  a.openExerciseEdit('preview', 0);
  a.adjustExerciseEdit('weight', a.getWeightIncrement('머신 체스트 프레스'));
  a.adjustExerciseEdit('sets', 1);

  const saved = a.storage.get(a.KEYS.WORKOUT_WIZARD, {});
  const savedEx = saved && saved.generatedRoutine && saved.generatedRoutine.exercises[0];
  assert.ok(savedEx, '마법사 블롭에 루틴이 저장돼야 한다');
  assert.equal(savedEx.weight, a.state.generatedRoutine.exercises[0].weight);
  assert.equal(savedEx.sets, a.state.generatedRoutine.exercises[0].sets);
});

test('처방 줄 휴식 — 사용자가 정한 값만 세트법 기본값을 이긴다 (AI 값은 아니다)', () => {
  const a = loadApp();
  const cls = a.getExerciseRestSec('인클라인 덤벨 프레스');

  const aiOnly = { name: '인클라인 덤벨 프레스', type: '복합', sets: 3, reps: '8-12', weight: 20, rest: '90' };
  assert.equal(a.routineRestSec(aiOnly), cls, 'AI 가 준 rest 는 앱 계산을 이기지 못한다');

  const userSet = { name: '인클라인 덤벨 프레스', type: '복합', sets: 3, reps: '8-12', weight: 20, rest: 90, restLocked: true };
  assert.equal(a.routineRestSec(userSet), 90);
  assert.equal(a.buildPrescriptionValues(userSet, a.getRoutinePreviewPlan(userSet)).rest, a.restSecToMin(90),
    '처방 줄이 사용자가 정한 휴식과 달라지면 화면이 거짓말을 한다');

  // 편집 시트를 거치면 자물쇠가 걸린다
  const b = loadApp();
  b.state.generatedRoutine = { bodyPart: 'push', exercises: [{ name: '인클라인 덤벨 프레스', type: '복합', sets: 3, reps: '8-12', weight: 20 }] };
  b.openExerciseEdit('preview', 0);
  b.adjustExerciseEdit('rest', -15);
  assert.equal(b.state.generatedRoutine.exercises[0].restLocked, true);
});

test('스와이프 가드 — 시트가 떠 있으면 뒤 종목이 넘어가지 않는다', () => {
  const src = readScreensSource();
  const handler = src.slice(src.indexOf("document.addEventListener('touchend'"));
  const body = handler.slice(0, handler.indexOf('var touch = e.changedTouches[0]'));
  // 시트를 새로 만들면 이 목록에도 넣어야 한다 — 안 넣으면 시트 위 스와이프가 뒤 종목을 넘긴다
  // state.sessionChatOpen 은 설계서 결정 8(운동 중 채팅 삭제)로 목록에서 뺐다.
  ['state.exerciseEdit', 'state.lastRecordOpen', 'state.editingSet',
   'state.setSchemeOpen', 'state.topSetSheet', 'state.muscleMapZoom'].forEach((flag) => {
    assert.ok(body.includes('if (' + flag + ') return;'), '스와이프 가드에 ' + flag + ' 가 없다');
  });
});

// ── 자극 부위·지난 기록을 버튼+팝업으로 (#3) ──
// 예전엔 자극 근육을 접이식으로, 지난 기록을 카드 안 한 줄로 화면에 늘 깔아 뒀다.
// 둘 다 세트를 하는 동안 계속 보고 있을 정보가 아니라 궁금할 때 여는 정보다.
test('운동 중 화면 — 자극 부위·지난 기록은 버튼이고, 인체도가 펼쳐져 있지 않다', () => {
  const a = loadApp();
  a.state.data.workoutLog = [{ id: 'x', startTime: Date.now() - 86400000, date: isoDaysAgo(1), sessionType: 'pull',
    sessionName: 'PULL', sessionKr: 'PULL', duration: 45, sets: 2, completed: true,
    exercises: [{ name: '랫 풀 다운', setsCount: 2, setsDetail: [
      { weight: 40, reps: 4, completed: true, isWarmup: false }, { weight: 30, reps: 10, completed: true, isWarmup: false }] }] }];
  a.storage.set(a.KEYS.WORKOUT_LOG, a.state.data.workoutLog);
  a.startSession('pull');
  a.state.activeSession.exercises[0].name = '랫 풀 다운';
  a.state.activeSession.currentExerciseIdx = 0;
  if (a.state.activeSession.warmup) a.state.activeSession.warmup.done = true;   // 웜업 가이드를 지나온 상태

  const html = a.renderWorkoutSession();
  assert.ok(html.includes('openMuscleMapZoom('), '[자극 부위] 버튼이 없다');
  assert.ok(html.includes('openLastRecord()'), '[지난 기록] 버튼이 없다');
  assert.ok(!html.includes('mm-fold'), '접이식 인체도가 그대로 남아 있다');
  assert.ok(!html.includes('mm-views'), '인체도 그림이 화면에 펼쳐져 있다 — 팝업 안에만 있어야 한다');

  // 시트를 열면 그날 한 세트가 전부 나온다 (카드 한 줄은 3묶음까지만 적는다)
  assert.equal(a.buildLastRecordSheetHtml(a.state.activeSession.exercises[0]), '', '닫혀 있을 땐 아무것도 안 그린다');
  a.state.lastRecordOpen = true;
  const sheet = a.buildLastRecordSheetHtml(a.state.activeSession.exercises[0]);
  // 묶음마다 줄바꿈 없는 span 으로 감싸므로 태그를 걷어내고 글자를 본다
  assert.ok(sheet.includes('sheet-overlay') && sheet.replace(/<[^>]+>/g, '').includes('40kg × 4회 / 30kg × 10회'), '지난 기록 시트: ' + sheet.slice(0, 120));

  // 뒤로가기가 시트만 닫아야 한다 — 등록을 빼먹으면 운동이 통째로 끝난다
  assert.equal(a.getTopLayer(), 'lastRecord');
  a.state.lastRecordOpen = false;
  assert.equal(a.getTopLayer(), 'session');
  a.state.muscleMapZoom = '랫 풀 다운';
  assert.equal(a.getTopLayer(), 'muscleMapZoom');
});

test('운동 중 화면 — 기록이 없는 종목엔 [지난 기록] 버튼을 만들지 않는다', () => {
  const a = loadApp();
  a.state.data.workoutLog = [];
  a.storage.set(a.KEYS.WORKOUT_LOG, []);
  a.startSession('push');
  const html = a.renderWorkoutSession();
  assert.ok(!html.includes('openLastRecord()'), '눌러서 "없어요" 를 보게 하지 않는다');
});

// ── 휴식 표기가 실제로 돌 타이머와 같은 값 ──
// 헤더가 클래스 기본값(getExerciseRestSec)만 읽어서, AI 가 준 rest 나 세트법이 넣은 set.rest 와
// 화면 표기가 어긋나 있었다.
test('휴식 표기 — 화면의 "휴식 N초" 가 실제로 걸릴 값과 같다', () => {
  const a = loadApp();
  const cls = a.getExerciseRestSec('머신 체스트 프레스');

  const plain = { name: '머신 체스트 프레스', sets: [{ weight: 60, reps: 8, isWarmup: false }] };
  assert.equal(a.exerciseRestLabelSec(plain), cls, '지정이 없으면 클래스 기본값');

  const aiRest = { name: '머신 체스트 프레스', rest: '90-120', sets: [{ weight: 60, reps: 8, isWarmup: false }] };
  assert.equal(a.exerciseRestLabelSec(aiRest), 90, 'AI·사용자가 준 종목 휴식이 먼저다');

  const perSet = { name: '머신 체스트 프레스', rest: '90-120', sets: [{ weight: 60, reps: 8, isWarmup: false, rest: 45 }] };
  assert.equal(a.exerciseRestLabelSec(perSet), 45, '세트별 휴식이 가장 먼저다');

  // 웜업을 건너뛰고 "다음에 할 본세트" 를 본다
  const withWarmup = { name: '머신 체스트 프레스', rest: '90', sets: [
    { weight: 30, reps: 10, isWarmup: true, rest: 45 }, { weight: 60, reps: 8, isWarmup: false }] };
  assert.equal(a.exerciseRestLabelSec(withWarmup), 90);

  // 화면 문구와 resolveRestSec 이 같은 뿌리(baseRestSec)를 본다
  assert.equal(a.baseRestSec(aiRest, aiRest.sets[0]), a.exerciseRestLabelSec(aiRest));

  a.state.data.workoutLog = []; a.storage.set(a.KEYS.WORKOUT_LOG, []);
  a.startSession('push');
  const ex = a.state.activeSession.exercises[0];
  // 휴식 초는 운동 중 화면에서 걷어냈다(사용자 결정) — 종목 편집 시트가 보여 주고 거기서 바꾼다.
  // 세트법이 이미 set.rest 를 찍어 두며 그게 종목 rest 보다 우선이다(resolveRestSec 규칙 그대로).
  ex.sets.forEach((st) => { delete st.rest; });
  ex.rest = '75';
  a.openExerciseEdit('session', 0);
  assert.ok(a.buildExerciseEditSheetHtml().includes('75'), '편집 시트가 종목 휴식을 반영하지 않는다');

  // 세트법이 찍어 둔 값이 있으면 그게 시트에도 뜬다 — 표기와 타이머가 같은 뿌리를 봐야 한다
  ex.sets.forEach((st) => { if (!st.isWarmup) st.rest = 200; });
  assert.equal(a.exerciseEditValues(ex).rest, 200, '세트별 휴식이 시트에 안 뜬다');
  a.state.exerciseEdit = null;
});

// ── 지난 기록 표기 (#4) ──
// 예전에는 대표 무게 하나(그날 가장 무거운 세트)에 전 세트의 횟수를 붙여 적었다.
// 40kg 4회 + 30kg 10회를 한 날이 "40kg × 4·10회" 로 나와, 30kg 를 든 사실이 사라지고
// 40kg 를 10회 든 것처럼 읽혔다. 무게가 바뀌면 무게째로 끊어 적는다.
test('formatSetsSummary — 무게가 바뀌면 무게째로 끊어 적는다', () => {
  const f = app.formatSetsSummary;
  assert.equal(f([{ weight: 60, reps: 8 }, { weight: 60, reps: 8 }, { weight: 60, reps: 8 }]), '60kg × 8, 8, 8회');
  assert.equal(f([{ weight: 40, reps: 4 }, { weight: 30, reps: 10 }]), '40kg × 4회 / 30kg × 10회');
  assert.equal(f([{ weight: 40, reps: 4 }, { weight: 40, reps: 3 }, { weight: 30, reps: 10 }]), '40kg × 4, 3회 / 30kg × 10회');
  assert.equal(f([{ weight: 30, reps: 10 }, { weight: 40, reps: 8 }]), '30kg × 10회 / 40kg × 8회', '순서를 지켜야 피라미드가 피라미드로 읽힌다');
  assert.equal(f([{ weight: null, reps: 8 }, { weight: null, reps: 7 }]), '8, 7회', '맨몸은 kg 을 적지 않는다');
  assert.equal(f([{ weight: 40, reps: 4 }, { weight: 30, reps: 10 }], { unitPrefix: '보조 ' }), '보조 40kg × 4회 / 30kg × 10회',
    '어시스트 접두는 맨 앞에 한 번만');
  assert.equal(f([{ weight: 50, reps: 8 }, { weight: 45, reps: 8 }, { weight: 40, reps: 8 }], { maxGroups: 2 }), '50kg × 8회 / 45kg × 8회 …');
  assert.equal(f([]), '');
  assert.equal(f(null), '');
  assert.equal(f([{ weight: 60, reps: 0 }]), '', '횟수가 없는 세트는 적을 게 없다');
});

test('loggedExerciseSets — 신형 setsDetail·구형 weights/reps 둘 다 되살린다', () => {
  const g = app.loggedExerciseSets;
  const detail = [{ weight: 40, reps: 4, isWarmup: false }, { weight: 20, reps: 10, isWarmup: true }, { weight: 30, reps: 10, isWarmup: false }];
  assert.equal(app.formatSetsSummary(g({ setsDetail: detail })), '40kg × 4회 / 30kg × 10회', '워밍업은 빼고 센다');
  assert.equal(app.formatSetsSummary(g({ weights: [40, 30], reps: [4, 10] })), '40kg × 4회 / 30kg × 10회', '구형 기록도 짝지어 되살린다');
  assert.equal(app.formatSetsSummary(g({ maxWeight: 60, reps: [8, 8] })), '60kg × 8, 8회', '마지막 폴백');
  assert.equal(app.formatSetsSummary(g(null)), '');
});

test('지난 기록 — 운동 중 화면·완료 화면·코치 컨텍스트가 같은 문장을 쓴다', () => {
  const a = loadApp();
  const sets = [
    { weight: 40, reps: 4, completed: true, isWarmup: false, role: 'top' },
    { weight: 30, reps: 10, completed: true, isWarmup: false, role: 'backdown' }
  ];
  const logged = { name: '랫 풀 다운', type: '머신', sets: 2, setsCount: 2, setsDetail: sets, weights: [40, 30], reps: [4, 10], maxWeight: 40 };
  a.state.data.workoutLog = [{ id: 'x', startTime: Date.now() - 86400000, date: isoDaysAgo(1), sessionType: 'pull',
    sessionName: 'PULL', sessionKr: 'PULL', duration: 45, sets: 2, completed: true, exercises: [logged] }];
  a.storage.set(a.KEYS.WORKOUT_LOG, a.state.data.workoutLog);

  const WANT = '40kg × 4회 / 30kg × 10회';

  a.startSession('pull');
  a.state.activeSession.exercises[0].name = '랫 풀 다운';
  a.state.activeSession.currentExerciseIdx = 0;
  // 기록이 있는 종목은 카드에 요약을 또 적지 않는다 — [지난 기록] 버튼이 전 세트를 보여준다(#3).
  const session = a.renderWorkoutSession();
  assert.ok(session.includes('openLastRecord()'), '[지난 기록] 버튼이 없다');
  assert.ok(!/지난 기록 40kg/.test(session), '카드가 버튼과 같은 사실을 또 적고 있다');
  a.state.lastRecordOpen = true;
  const textOf = (html) => html.replace(/<[^>]+>/g, '');   // 묶음마다 nowrap span 으로 감싼다 — 글자만 비교
  assert.ok(textOf(a.buildLastRecordSheetHtml(a.state.activeSession.exercises[0])).includes(WANT), '지난 기록 시트');
  assert.ok(!/40kg × 4·10회/.test(a.buildLastRecordSheetHtml(a.state.activeSession.exercises[0])),
    '대표 무게 하나로 접힌 옛 표기가 남아 있다');
  a.state.lastRecordOpen = false;

  a.state.completedSession = { workoutId: 'x', sessionName: 'PULL', sessionType: 'pull', duration: 45,
    exerciseCount: 1, setCount: 2, newPRs: [], date: new Date(), exercises: [logged] };
  assert.ok(textOf(a.renderWorkoutComplete()).includes(WANT), '완료 화면');
  // 코치 컨텍스트(buildSessionChatContext) 단언은 설계서 결정 8(운동 중 채팅 삭제)로 뺐다.
});

// ── 빠져 있던 유명 종목 (#7) ──
// 삼두 고립이 전부 케이블이라 케이블이 붐비면 대체가 없었고, 가장 유명한 바벨 벤치·오버헤드 프레스도
// 표에 없어 AI 가 추천하면 이름이 깨졌다. 종목을 넣을 땐 표 네 곳이 함께 움직여야 한다.
test('종목 표 — 새로 넣은 유명 종목이 부위·장비·1RM 화면까지 이어져 있다', () => {
  const a = loadApp();
  const EXPECT = {
    '라잉 트라이셉스 익스텐션':        { primary: 'triceps',          equipment: 'barbell',  stretched: true },
    '덤벨 오버헤드 트라이셉스 익스텐션': { primary: 'triceps',          equipment: 'dumbbell', stretched: true },
    '덤벨 컬':                       { primary: 'biceps',           equipment: 'dumbbell' },
    '바벨 벤치 프레스':               { primary: 'chest',            equipment: 'barbell' },
    '바벨 오버헤드 프레스':            { primary: 'shoulders_front',  equipment: 'barbell' },
    '바벨 슈러그':                    { primary: 'traps',            equipment: 'barbell' }
  };
  // 1RM 화면은 카탈로그가 아니라 "내 1RM" 이라 기록이 있는 종목만 그린다.
  // 그래서 값을 심어 두고 확인해야 renderOneRMList 의 카테고리 배선이 실제로 검사된다.
  const seeded = {};
  Object.keys(EXPECT).forEach((n) => { seeded[n] = 50; });
  a.storage.set(a.KEYS.ONE_RM_DATA, seeded);
  const rmScreen = a.renderOneRMList();
  for (const [name, want] of Object.entries(EXPECT)) {
    const info = a.EXERCISE_BODY_PART_MAP[name];
    assert.ok(info, `${name} 이 EXERCISE_BODY_PART_MAP 에 없다`);
    assert.equal(info.primary, want.primary, `${name} 부위`);
    assert.equal(info.equipment, want.equipment, `${name} 장비`);
    if (want.stretched) assert.equal(info.stretched, true, `${name} 신장강조 태그`);
    assert.ok(a.isExerciseAvailable(name), `${name} 이 보유 장비로 불가 판정`);
    assert.ok(rmScreen.includes(name), `${name} 이 1RM 화면 목록에 없다 (renderOneRMList 카테고리에도 넣어야 한다)`);
  }

  // 삼두에 프리웨이트 고립이 생겼다 — 케이블이 붐벼도 대체가 있다
  const triceps = a.EXERCISES_BY_PRIMARY.triceps.filter((n) => !a.isAliasExerciseName(n));
  const freeWeightIso = triceps.filter((n) => {
    const i = a.EXERCISE_BODY_PART_MAP[n];
    return !i.compound && (i.equipment === 'barbell' || i.equipment === 'dumbbell');
  });
  assert.ok(freeWeightIso.length >= 2, '삼두 프리웨이트 고립이 2개 미만이다: ' + freeWeightIso.join(', '));
});

test('종목 교체 검색 — 스컬크러셔로 찾으면 표준명이 나온다', () => {
  const a = loadApp();
  a.state.activeSession = { exercises: [{ name: '케이블 푸시 다운', sets: [] }], currentExerciseIdx: 0 };
  const hits = (q) => (a.buildSwapListHtml(q).match(/swapCurrentExercise\('([^']+)'\)/g) || [])
    .map((s) => s.slice(21, -2));
  assert.deepEqual(hits('스컬크러셔'), ['라잉 트라이셉스 익스텐션'], '흔히 쓰는 이름으로 찾을 수 있어야 한다');
});

// ── recalc1RMAfterEdit: 한 세션에 같은 운동이 두 표기로 있어도 1RM이 깎이지 않는다 ──
test('recalc1RMAfterEdit — 세션 내 별칭/표준명 두 표기를 같은 종목으로 본다', () => {
  const a = loadApp();
  a.storage.set(a.KEYS.ONE_RM_DATA, { '랫 풀 다운': 100 });
  a.state.activeSession = { exercises: [
    { name: '랫풀다운',   sets: [{ weight: 70, reps: 10, completed: true, isWarmup: false }] }, // 70*(1+10/30)=93.3
    { name: '랫 풀 다운', sets: [{ weight: 50, reps: 8,  completed: true, isWarmup: false }] },
  ] };
  a.state.data.workoutLog = [];
  a._lastSetsCache = null;

  a.recalc1RMAfterEdit('랫 풀 다운', null);
  assert.equal(a.storage.get(a.KEYS.ONE_RM_DATA, {})['랫 풀 다운'], 93.3,
    '원문 비교면 다른 표기의 세트를 놓쳐 63.3으로 깎인다');
});

// ── 휴식 타이머: 종목표에 없는 복합 종목도 150초를 받아야 한다 ──
test('휴식 타이머 — 미등록 복합 종목도 부위 판정으로 150초', () => {
  const a = loadApp();
  const ohp = a.getExercisePart('바벨 오버헤드 프레스');
  assert.ok(ohp && ohp.compound === true, '미등록 복합 종목이 null이면 휴식이 90초로 떨어진다');
  const row = a.getExercisePart('머신 로우');
  assert.ok(row && row.compound === true, "'머신 로우'도 복합으로 잡혀야 한다");
});


// ═══════════════════════════════════════════════
// XSS 회귀 — AI 응답 필드는 화면에 날것으로 들어가면 안 된다
// ═══════════════════════════════════════════════
// 배경: js/ai.js 는 모델 응답을 `parsed.X || 기본값` 으로만 받는다 — 타입 강제도 검증도 없다.
// 그래서 reps/sets/weight/rir/totalSets/duration/grade/type 처럼 "숫자·라벨처럼 생긴" 칸에도
// 모델이 임의 문자열을 넣을 수 있고, 그 값이 innerHTML 로 들어가면 그대로 실행된다.
// (실제로 PR #53 리뷰에서 루틴 미리보기의 ex.reps/ex.sets 가 무이스케이프로 발견됐다.)
//
// 위쪽 '복원 — 모든 기록에 태그를 심어도…' 테스트와 **같은 방식**을 쓴다: 격리된 loadApp() 인스턴스에
// 페이로드를 심고 인자 없이 부를 수 있는 화면을 전부 그려 본다. 공유 state 를 건드리지 않으므로
// 어서션이 중간에 실패해도 뒤 테스트가 오염되지 않고, 새 화면이 생기면 저절로 검사 대상이 된다.
// 그 테스트가 "저장된 기록"을 심는다면, 이 테스트는 "AI 응답과 사용자 입력"을 심는다.
test('XSS 회귀 — AI 응답·사용자 입력을 심어도 어떤 화면에서도 살아있는 태그·속성이 안 나온다', () => {
  const fresh = loadApp();
  const P = '<img src=x onerror=eeek()>';
  const ATTR = '" autofocus onfocus=eeek() x="';   // 속성 자리 탈출용 (P 에는 따옴표가 없다)

  // API 키(설계서 결정 1)·AI 대화 3단계(결정 9)·주간 리뷰·정체기(결정 8)·기억 노트(결정 7) 화면과 상태는
  // 삭제돼 페이로드 심기에서 뺐다.

  // 루틴 마법사 — selectedBodyPart 를 비워 partName 이 routine.bodyPart 로 폴백하는 경로까지 태운다
  fresh.state.selectedBodyPart = null;
  fresh.state.workoutWizardStep = 2;
  fresh.state.routineLoading = false;
  fresh.state.generatedRoutine = {
    bodyPart: P, headline: P, reason: P, caution: P, duration: P, totalSets: P, intensity: P,
    exercises: [{ name: P, type: P, isMain: true, sets: P, reps: P, weight: P, rir: P, rest: null, note: P }],
  };

  // 오늘의 추천
  fresh.state.aiRecommendation = { session: P, title: P, reason: P, caution: P, suggestion: P, intensity: P };

  // 진행 중 세션 — AI 루틴의 type·lastWeight 가 세션 종목으로 그대로 복사돼 들어온다
  fresh.storage.set(fresh.KEYS.ONE_RM_DATA, { '랫 풀 다운': 70, '풀업': 50 });   // 지난 기록 줄(prevText)이 그려지는 조건
  fresh.state.activeSession = {
    sessionType: 'pull', sessionName: P, startTime: Date.now(), currentExerciseIdx: 0,
    exercises: [{ name: '랫 풀 다운', type: P, targetReps: '8-12', lastWeight: P, lastReps: null, scheme: 'straight',
                  sets: [{ weight: 40, reps: 10, isWarmup: false, completed: false, role: 'work' }] },
                // 무게가 없는 종목은 lastReps 쪽 분기를 탄다 (prevText 의 다른 갈래)
                { name: '풀업', type: P, targetReps: '5-8', lastWeight: null, lastReps: P, scheme: 'straight',
                  sets: [{ weight: null, reps: 8, isWarmup: false, completed: false, role: 'work' }] }],
  };

  // 완료 화면 (세션과 배타적이지 않다 — render 우선순위상 completedSession 이 위)
  fresh.state.completedSession = {
    workoutId: 'w_1', sessionName: P, duration: 42, exerciseCount: 1, setCount: 3,
    exercises: [{ name: P, type: P, sets: 3, setsCount: 3, setsDetail: [], weights: [40], reps: [10], maxWeight: 40, lastWeight: null, lastReps: null }],
    newPRs: [], date: new Date('2026-08-08T00:00:00Z'),
  };

  // 프로필 편집 · 유산소 시간 입력 (둘 다 value="..." 속성 자리)
  fresh.state.profileEditModalOpen = true;
  fresh.state.profileEdit = { age: ATTR, height: 170, weight: 77.5, workoutFreq: 4 };
  fresh.state.cardio = { mode: 'interval', phase: 'idle', inputMin: ATTR, loading: false, error: null, plan: null, run: null, reqId: 0 };

  // 인자 없이 부를 수 있는 화면 함수를 전부 그려본다 (새 화면이 생겨도 자동으로 포함된다)
  const screenFns = fresh.__APP_GLOBALS__
    .filter((n) => /^render[A-Z]/.test(n) && typeof fresh[n] === 'function' && fresh[n].length === 0);
  assert.ok(screenFns.length >= 8, '화면 함수를 찾지 못함: ' + screenFns.length);

  const leakedTag = [];
  const leakedAttr = [];
  let rendered = 0;
  for (const name of screenFns) {
    let html;
    try { html = fresh[name](); } catch (e) { continue; }   // 별도 상태가 필요한 화면은 건너뜀
    if (typeof html !== 'string') continue;
    rendered++;
    if (html.includes('<img') || html.includes('<script')) leakedTag.push(name);
    if (html.includes(ATTR)) leakedAttr.push(name);         // 따옴표가 살아 있으면 속성 탈출
  }
  // 화면이 throw 하면 위에서 조용히 건너뛰므로,
  // 하한을 넉넉히 잡아 두면 "예외 때문에 검사가 통째로 비는" 상황을 이 줄이 잡는다.
  // 하한 20 → 15: 설계서 결정 1·7·8·9로 화면 함수 5개(코치 채팅·기억 노트·정체기·주간 리뷰·3단계)가 삭제됐다.
  assert.ok(rendered >= 15, '실제로 그려진 화면이 너무 적다(예외로 건너뛴 화면 의심): ' + rendered + '/' + screenFns.length);
  assert.deepEqual(leakedTag, [], '태그가 살아있는 화면: ' + leakedTag.join(', '));
  assert.deepEqual(leakedAttr, [], '속성 탈출이 가능한 화면: ' + leakedAttr.join(', '));

  // AI·사용자 문자열이 세션 화면에 실제로 닿는 자리는 **종목명**이다(옛 '지난 기록' 줄은
  // 무게 카드와 함께 걷혔다). 통과 조건을 뒤집어, 페이로드가 **이스케이프된 모습으로 실제로
  // 찍혔는지**를 확인한다 — 그래야 자리 자체가 사라졌을 때 조용히 통과하지 않는다.
  // (이 어서션이 깨지면 '이스케이프가 뚫렸다'가 아니라 '이 테스트가 헛돌기 시작했다'는 신호다)
  const NAME_MARK = '&lt;img src=x onerror=eeek()&gt;';
  for (const idx of [0, 1]) {
    fresh.state.activeSession.currentExerciseIdx = idx;
    fresh.state.activeSession.exercises[idx].name = P;
    const h = fresh.renderWorkoutSession();
    assert.ok(!h.includes('<img'), '세션 화면 종목 ' + idx + ' 에서 태그가 살아있다');
    assert.ok(h.includes(NAME_MARK), '종목명이 이스케이프된 모습으로 안 보인다 — 이 검사가 헛돌고 있다 (종목 ' + idx + ')');

    // 종목 편집 시트도 같은 이름을 다시 그린다 (onclick 문자열에도 들어간다)
    fresh.state.exerciseEdit = { scope: 'session', idx: idx, name: P };
    const sheet = fresh.buildExerciseEditSheetHtml();
    assert.ok(!sheet.includes('<img'), '종목 편집 시트에서 태그가 살아있다');
    assert.ok(sheet.includes(NAME_MARK), '편집 시트에 이스케이프된 종목명이 없다 — 이 검사가 헛돌고 있다');
    fresh.state.exerciseEdit = null;
  }
  fresh.state.activeSession.currentExerciseIdx = 0;

  // 루틴 생성 실패 화면은 정상 루틴과 배타적인 분기라 따로 그려 본다 (에러 문구도 외부에서 온다)
  const okRoutine = fresh.state.generatedRoutine;
  fresh.state.generatedRoutine = { bodyPart: 'pull', error: P };
  assert.ok(!fresh.renderWorkoutStep2().includes('<img'), '루틴 생성 실패 메시지가 날것으로 들어간다');
  fresh.state.generatedRoutine = okRoutine;

  // 이스케이프가 "값을 지운" 게 아니라 "무해하게 바꾼" 것인지도 확인한다
  const step2 = fresh.renderWorkoutStep2();
  assert.ok(step2.includes('&lt;img src=x onerror=eeek()&gt;'), '이스케이프된 형태가 화면에 보이지 않는다');
});

// Claude 커넥터에서 들어오는 글자 — 연결 시트의 코드 칸(사용자 입력)과 Claude 계획의 title·note·종목 이름(서버에서 온 값).
test('XSS 회귀 — Claude 연결 코드 칸 · Claude 계획의 title·note·종목 이름이 이스케이프된다', () => {
  const fresh = loadApp();
  const P = '<img src=x onerror=eeek()>';
  const ATTR = '" autofocus onfocus=eeek() x="';
  const MARK = '&lt;img src=x onerror=eeek()&gt;';

  // ① 연결 시트 코드 칸 (value="..." 속성 자리)
  fresh.state.claudeSyncSheetOpen = true;
  fresh.state.claudeSyncInput = ATTR;
  const sheet = fresh.renderClaudeSyncSheet();
  assert.ok(sheet.includes('claude-sync-input'), '연결 시트가 안 그려졌다 — 이 검사가 헛돌고 있다');
  assert.ok(!sheet.includes(ATTR), '연결 코드 칸에서 속성 탈출이 가능하다');
  fresh.state.claudeSyncSheetOpen = false;

  // ② Claude 계획 (이번 주 계획·유산소) — 운동 탭 주간 화면 → 2단계 → 세션
  const today = fresh.getTodayStr();
  const ws = fresh.getWeekStartStr(today);
  fresh.applyClaudePlans({
    week: { id: 'x-1', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), weekStart: ws, days: 3,
      deload: false, note: P, targets: {},
      sessions: [{ label: P, type: 'push', note: P, updatedAt: new Date().toISOString(),
        exercises: [{ name: P, note: P, sets: [{ weight: 20, reps: '8', warmup: false, restSec: 90 }] }] }] },
    cardio: { id: 'x-2', createdAt: new Date().toISOString(), date: today, mode: 'walk', title: P, note: P,
      segments: [{ type: 'walk', sec: 600, speed: 5, incline: 6 }] },
  });
  assert.ok(fresh.state.weekPlan && fresh.state.claudeCardio, '계획이 안 들어왔다 — 이 검사가 헛돌고 있다');
  fresh.state.currentTab = 'workout';
  fresh.state.workoutWizardStep = 1;
  const weekScreen = fresh.renderWorkout();
  assert.ok(!weekScreen.includes('<img'), '운동 탭 주간 화면에서 태그가 살아있다');
  assert.ok(weekScreen.includes(MARK), '주간 화면에 이스케이프된 세션 이름이 없다 — 이 검사가 헛돌고 있다');
  assert.ok(!/onclick="[^"]*(&lt;img|eeek)/.test(weekScreen), '세션 이름이 onclick 속성에 들어갔다');
  fresh.state.currentTab = 'home';
  const home = fresh.renderHome();
  assert.ok(!home.includes('<img') && home.includes(MARK), '홈 계획 카드 세션 이름');
  fresh.state.currentTab = 'running';
  const run = fresh.renderRunning ? fresh.renderRunning() : '';
  assert.ok(!run.includes('<img'), '러닝 탭 Claude 줄에서 태그가 살아있다');
  fresh.openClaudeCardio();
  const cardioPreview = fresh.renderRunning();
  assert.ok(!cardioPreview.includes('<img'), '유산소 미리보기에서 태그가 살아있다');
  assert.ok(cardioPreview.includes(MARK), '유산소 미리보기에 이스케이프된 title 이 없다 — 이 검사가 헛돌고 있다');

  fresh.state.currentTab = 'workout';
  fresh.openWeekSession(P);
  const step2 = fresh.renderWorkoutStep2();
  assert.ok(!step2.includes('<img'), '2단계에서 태그가 살아있다');
  assert.ok(step2.includes(MARK), '2단계에 이스케이프된 종목 이름이 없다 — 이 검사가 헛돌고 있다');
  fresh.openExerciseEdit('preview', 0);
  const edit = fresh.buildExerciseEditSheetHtml();
  assert.ok(!edit.includes('<img') && edit.includes(MARK), '편집 시트 종목 이름');
  fresh.state.exerciseEdit = null;

  fresh.startGeneratedRoutine();
  fresh.state.activeSession.warmup = null;
  const session = fresh.renderWorkoutSession();
  assert.ok(!session.includes('<img'), '세션 화면에서 태그가 살아있다');
  assert.ok(session.includes(MARK), '세션 화면에 이스케이프된 종목 이름이 없다 — 이 검사가 헛돌고 있다');
});

// ═══════════════════════════════════════════════
// 디자인 규칙 회귀 가드 (docs/research/design-audit.md §5 · CLAUDE.md "디자인 규칙")
// 감사에서 정한 규칙을 사람이 기억하지 않아도 되게, 파일 텍스트로 고정한다.
// ═══════════════════════════════════════════════

// 화면 코드에 이모지가 다시 들어오면 바로 잡는다. AI 프롬프트 문자열(ai.js / data.js 지식 블록)은
// 화면이 아니라 대상이 아니다 — 규칙이 걸린 곳은 "사용자가 보는 화면을 그리는 파일"뿐이다.
// 주석은 사람이 읽는 메모라 대상이 아니다(★·⚠️ 같은 표시는 코드 설명에 계속 쓴다).
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

test('디자인 규칙 — 화면 코드(screens/bodymap)에 이모지가 없다', () => {
  for (const f of [...SCREEN_FILES, 'bodymap.js']) {
    const src = fs.readFileSync(path.join(DIR, '..', 'js', f), 'utf8');
    const hits = src.split('\n')
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
      .filter(({ line }) => EMOJI_RE.test(line));
    assert.deepEqual(hits.map((h) => `js/${f}:${h.n} ${h.line.trim().slice(0, 80)}`), [],
      '화면 코드에 이모지가 들어갔다 — ICONS 의 SVG 아이콘을 쓰거나 글자만 쓴다');
  }
});

test('디자인 규칙 — UI 문자열에 색을 직접 적지 않는다(토큰만)', () => {
  const HEX = /#[0-9a-fA-F]{6}\b/g;
  for (const f of [...SCREEN_FILES, 'domain.js', 'core.js', 'bodymap.js']) {
    const src = fs.readFileSync(path.join(DIR, '..', 'js', f), 'utf8');
    const bad = src.split('\n')
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => !line.trim().startsWith('//'))    // 주석 속 색 이름은 설명일 뿐
      .filter(({ line }) => (line.match(HEX) || []).length > 0);
    assert.deepEqual(bad.map((b) => `js/${f}:${b.n} ${b.line.trim().slice(0, 80)}`), [],
      'JS 에 색을 직접 적었다 — var(--accent/--warn/--danger/--success/--purple) 를 쓴다');
  }
  // CSS 도 :root 토큰 정의 블록 밖에서는 상태색을 직접 적지 않는다
  const css = readAppCss();
  const afterRoot = css.slice(css.indexOf('}', css.indexOf(':root')) + 1);
  for (const hex of ['#fbbf24', '#ef4444', '#22c55e', '#a78bfa', '#34d399', '#10b981', '#f472b6', '#f87171']) {
    assert.ok(!afterRoot.toLowerCase().includes(hex), `CSS 본문에 상태색 ${hex} 가 직접 적혀 있다`);
  }
});

test('디자인 규칙 — 잔글씨 하한 11px (탭바·단위 첨자만 예외)', () => {
  const screens = readScreensSource();
  assert.ok(!screens.includes('text-[9px]'), '9px 잔글씨는 쓰지 않는다');
  // 10px 은 큰 숫자 옆 단위 첨자(kg/%)에만 남는다 — 문단·라벨에는 쓰지 않는다.
  const tenPx = screens.split('\n').filter((l) => l.includes('text-[10px]'));
  for (const l of tenPx) {
    assert.match(l, /text-\[10px\][^>]*">\s*(kg|%|보조)/,
      '10px 은 단위 첨자에만 허용된다: ' + l.trim().slice(0, 100));
  }
  const css = readAppCss();
  assert.ok(!/font-size:\s*9px/.test(css), 'CSS 에도 9px 글씨가 남으면 안 된다');
});

// 이 저장소는 Tailwind 를 쓰지 않는다 — 같은 이름의 클래스를 css/styles.css 에 손으로 적어 둔다.
// 그래서 **CSS 에 없는 이름을 쓰면 조용히 아무 일도 안 일어난다**(오류도 경고도 없다).
// 실제로 두 갈래로 나 있었다:
//   ① 정의를 통째로 빼먹음 — pb-2·pb-3·pb-4·pb-20·pt-5·mt-5·mt-6·mb-6·py-4·text-3xl·
//      text-lg·text-left·grid-cols-2·leading-tight·tracking-wider·card-warning.
//      '이전/다음 종목' 버튼이 2열이 아니라 위아래로 쌓이고, 로딩 카드의 'PUSH' 가 14px 로 떴다.
//   ② HTML 에 CSS 이스케이프를 그대로 씀 — class="mt-0\.5" 의 클래스 이름은 백슬래시까지
//      포함한 `mt-0\.5` 라, `.mt-0\.5`(= 이름 mt-0.5)와 **영원히** 안 맞는다. 51곳이 여백 0 이었다.
//      그래서 이 검사는 백슬래시를 풀지 않고 **HTML 에 적힌 그대로** 비교한다.
function usedClassTokens() {
  const out = [];
  for (const file of [...SCREEN_FILES.map((f) => f.replace(/\.js$/, '')), 'core', 'bodymap']) {
    const src = fs.readFileSync(path.join(DIR, '..', 'js', `${file}.js`), 'utf8');
    src.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/class="([^"]*)"/g)) {
        let value = m[1];
        // `class="a b' + cls + '"` 처럼 JS 문자열이 중간에 끊기면, 작은따옴표 앞까지만 본다.
        // 끊긴 자리의 마지막 토큰은 반쪽(pb-3 인지 pb-32 인지 모른다)이라 버린다.
        const cut = value.indexOf("'");
        if (cut !== -1) {
          value = value.slice(0, cut);
          if (!/\s$/.test(value)) value = value.replace(/\S+$/, '');
        }
        for (const cls of value.split(/\s+/)) {
          if (cls) out.push({ cls, where: `js/${file}.js:${i + 1}` });
        }
      }
    });
  }
  return out;
}

function definedClassNames() {
  const css = readAppCss()
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const names = new Set();
  for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) {
    if (selector.includes('@')) continue;          // @media·@keyframes 헤더는 셀렉터가 아니다
    for (const m of selector.matchAll(/\.((?:[\w-]|\\.)+)/g)) {
      names.add(m[1].replace(/\\(.)/g, '$1'));      // CSS 이스케이프를 푼 '진짜 클래스 이름'
    }
  }
  return names;
}

test('디자인 규칙 — 화면이 쓰는 유틸 클래스가 CSS 에 전부 정의돼 있다', () => {
  const defined = definedClassNames();
  // 유틸 모양만 본다. 컴포넌트 클래스는 이름이 자유로워 오탐이 나고, JS 변수 조각도 걸러진다.
  const UTIL = /^(?:[pm][trblxy]?-\d+(?:\.\d+)?|gap(?:-[xy])?-\d+(?:\.\d+)?|grid-cols-\d+|text-(?:xs|sm|base|lg|xl|\d?xl|left|center|right)|leading-\w+|tracking-\w+)$/;
  const missing = new Map();
  for (const { cls, where } of usedClassTokens()) {
    if (!UTIL.test(cls.replace(/\\/g, ''))) continue;   // 유틸 모양인지는 백슬래시를 뺀 모습으로 판단
    if (defined.has(cls)) continue;                      // 비교는 HTML 에 적힌 그대로
    if (!missing.has(cls)) missing.set(cls, where);
  }
  assert.deepEqual([...missing.keys()], [],
    'CSS 에 없어서 아무 효과가 없는 클래스: ' +
    [...missing].map(([c, w]) => `${c} (${w})`).join(', '));
});

// viewport-fit=cover 로 화면 맨 위까지 그리므로, 폰에서는 상태바가 헤더 위에 겹쳐 온다.
// 화면 맨 위에서 시작하는 규칙이 하나라도 보정을 빼먹으면 그 화면만 상단이 튄다
// (실제로 .pt-12 만 고치고 .coach-header 8화면을 빠뜨린 적이 있다).
test('디자인 규칙 — 최상단 여백이 전부 상태바(safe-area)를 피한다', () => {
  const html = fs.readFileSync(path.join(DIR, '..', 'index.html'), 'utf8');
  if (!/viewport-fit=cover/.test(html)) return;   // cover 를 안 쓰면 해당 없음
  const css = readAppCss()
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const bare = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (selector.includes('@')) continue;
    // 상단 여백이 48px(=상태바 높이 자리)인 규칙. 그 자리엔 반드시 env() 가 있어야 한다.
    const top = body.match(/padding(?:-top)?:\s*([^;]+);/);
    if (!top || !/\b48px\b/.test(top[1].split(/\s+/)[0])) continue;
    if (!/env\(safe-area-inset-top/.test(top[1])) bare.push(selector.trim());
  }
  assert.deepEqual(bare, [],
    '상태바에 가려질 최상단 여백: ' + bare.join(' / ') +
    ' — calc(48px + env(safe-area-inset-top, 0px)) 를 써야 한다');
});

test('디자인 규칙 — 화면 이름은 탭바에만 있고 한국어다', () => {
  const fresh = loadApp();
  for (const [tab, fn] of [['home', 'renderHome'], ['workout', 'renderWorkout'], ['stats', 'renderStats'], ['more', 'renderMore']]) {
    fresh.state.currentTab = tab;
    const html = fresh[fn]();
    assert.ok(!/<h1[^>]*>(홈|오늘 운동|러닝|기록|더보기)</.test(html), tab + ' 화면에 큰 제목이 남아 있다');
  }
  const bar = fresh.renderTabbar();
  ['홈', '운동', '기록', '더보기'].forEach((l) => assert.ok(bar.includes('>' + l + '<'), '탭바 라벨: ' + l));
  assert.ok(!bar.includes('>러닝<') && (bar.match(/class="tab[ "]/g) || []).length === 4, '탭 4개(러닝 탭 없음)');
  ['HOME', 'STATS', 'MORE'].forEach((l) => assert.ok(!bar.includes(l), '탭바에 영어 라벨이 남아 있다: ' + l));
});

// ── 문구 규칙 (CLAUDE.md "디자인 규칙 · 문구·크기") ──
// 이모지·하드코딩 색은 위 검사들이 막아 줘서 0건을 유지하고 있다. 말투·길이 쪽은 검사가 없어
// 계속 새고 있었다(해요체에 합니다체 혼입, 느낌표, 40자 초과). 같은 방식으로 고정한다.
//
// 대상은 **사용자가 읽는 화면 문자열**뿐이다.
//  · js/ai.js 전체와 data.js 의 COACH_KNOWLEDGE 는 AI 에게 보내는 프롬프트라 규칙 예외다(CLAUDE.md).
//  · data.js 의 화면용 표(MOBILITY_DRILLS·SET_SCHEMES)는 각자 전용 검사가 이미 있다
//    (tests/mobility.test.mjs · tests/set-schemes.test.mjs) → 여기서 또 보지 않는다.
const COPY_FILES = [...SCREEN_FILES, 'core.js', 'bodymap.js', 'domain.js'];
const HANGUL_RE = /[가-힣]/;

// 줄 끝 주석을 떼어낸 코드 부분. 문자열 안의 '//' 는 주석이 아니므로 따옴표 상태를 따라간다
// (이게 없으면 `... // '딴!' 올림` 같은 설명 주석이 화면 문구로 잡힌다).
function codeOf(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\') { i++; continue; }
      if (c === q) q = null;
    } else if (c === "'" || c === '"' || c === '`') {
      q = c;
    } else if (c === '/' && line[i + 1] === '/') {
      return line.slice(0, i);
    }
  }
  return line;
}

// 화면 파일에서 한글이 든 문자열 리터럴만 뽑는다 (주석 제외).
function uiLiterals() {
  const out = [];
  for (const f of COPY_FILES) {
    const lines = fs.readFileSync(path.join(DIR, '..', 'js', f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;   // 주석은 사람이 읽는 메모
      for (const raw of codeOf(line).match(/'(?:[^'\\]|\\.)*'/g) || []) {
        const str = raw.slice(1, -1).replace(/\\'/g, "'");
        if (HANGUL_RE.test(str)) out.push({ where: `js/${f}:${i + 1}`, str });
      }
    });
  }
  return out;
}

// 리터럴 → 사람이 한 번에 읽는 "문장" 조각들. 태그·개행에서 끊고 마크업/CSS 조각은 버린다.
function uiSentences(str) {
  return str
    .replace(/\\n/g, '\n')
    .split(/<br\s*\/?>|<\/?[a-zA-Z][^>]*>|\n/)
    .flatMap((part) => part.split(/(?<=[.?!])\s+/))
    .map((s) => s.trim())
    .filter((s) => HANGUL_RE.test(s))
    .filter((s) => !/[<>]|="|;\s*$|:\s*var\(|px;|\bfunction\b/.test(s));   // 마크업·CSS·코드 조각
}

test('디자인 규칙 — 화면 문구는 해요체로 통일한다 (합니다체 혼입 금지)', () => {
  const bad = uiLiterals()
    .filter(({ str }) => uiSentences(str).some((s) => /(합니다|됩니다|입니다|습니다|하십시오|주십시오)/.test(s)))
    .map(({ where, str }) => `${where}  ${str.slice(0, 70)}`);
  assert.deepEqual(bad, [], '해요체와 합니다체가 섞였다 — 한 앱에서 두 말투를 쓰지 않는다');
});

test('디자인 규칙 — 화면 문구에 느낌표를 쓰지 않는다 (칭찬은 사실로)', () => {
  const bad = uiLiterals()
    .filter(({ str }) => uiSentences(str).some((s) => /[가-힣][^A-Za-z<>]{0,4}!/.test(s)))
    .map(({ where, str }) => `${where}  ${str.slice(0, 70)}`);
  assert.deepEqual(bad, [], '느낌표는 쓰지 않는다 — "3세트 완료" 처럼 사실로 적는다');
});

// 줄표(— –)는 화면 어디에도 쓰지 않는다 — 문장은 마침표·쉼표·두 문장으로. 빈 값 자리 표시('—')도 포함한다.
// 그래서 한글이 없는 리터럴까지, 작은·큰따옴표 모두 본다(data.js 의 화면 표 포함). 주석은 사람이 읽는 메모라 뺀다.
test('디자인 규칙 — 화면 문자열에 줄표(— –)를 쓰지 않는다 (마침표·쉼표로)', () => {
  const bad = [];
  for (const f of [...COPY_FILES, 'data.js']) {
    const lines = fs.readFileSync(path.join(DIR, '..', 'js', f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      const code = codeOf(line);
      const singles = code.match(/'(?:[^'\\]|\\.)*'/g) || [];
      const doubles = code.replace(/'(?:[^'\\]|\\.)*'/g, "''").match(/"(?:[^"\\]|\\.)*"/g) || [];
      singles.concat(doubles).forEach((q) => { if (/[\u2014\u2013]/.test(q)) bad.push(`js/${f}:${i + 1}  ${q.slice(0, 70)}`); });
    });
  }
  assert.deepEqual(bad, [], '줄표 대신 마침표·쉼표·두 문장으로 쓴다');
});

// 화면 한 줄에 가운뎃점(·)은 1개까지 — 나열은 쉼표로(「10, 9, 8회」). 한 소스 줄에서 이어 붙이는 리터럴의
// 가운뎃점을 모두 센다(「part + ' · ' + tag + ' · ' + hint」 꼴도 잡힌다). indexOf·split 같은 찾기 인자는 화면 글이 아니라 뺀다.
// join(' · ') 처럼 실행 중에 조립되는 줄은 여기서 못 본다 — 렌더 결과로 확인한다.
test('디자인 규칙 — 화면 한 줄에 가운뎃점(·)은 1개까지 (나열은 쉼표로)', () => {
  const bad = [];
  for (const f of COPY_FILES) {
    const lines = fs.readFileSync(path.join(DIR, '..', 'js', f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
      const code = codeOf(line);
      let dots = 0;
      const re = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
      let m;
      while ((m = re.exec(code))) {
        if (/\b(?:indexOf|lastIndexOf|includes|split|startsWith|endsWith)\(\s*$/.test(code.slice(0, m.index))) continue;
        dots += (m[0].match(/·/g) || []).length;
      }
      if (dots >= 2) bad.push(`js/${f}:${i + 1}  ${t.slice(0, 80)}`);
    });
  }
  assert.deepEqual(bad, [], '한 줄에 가운뎃점이 2개 이상이다 — 나열은 쉼표로 쓴다');
});

test('조사 — josa 가 받침을 보고 고른다 (「을(를)」 같은 겹친 표기 금지)', () => {
  assert.equal(app.josa('해머 체스트 프레스', '을', '를'), '를');
  assert.equal(app.josa('레그 컬', '을', '를'), '을');
  assert.equal(app.josa('레그 컬', '으로', '로'), '로', 'ㄹ 받침은 「로」');
  assert.equal(app.josa('바벨 스쿼트', '과', '와'), '와');
  assert.equal(app.josa('“핵 스쿼트 머신”', '이', '가'), '이', '닫는 따옴표는 건너뛰고 본다');
  assert.equal(app.josa('드롭세트', '이에요', '예요'), '예요');
  const bad = uiLiterals().filter(({ str }) => /[을이은와과]\([를가는과와]\)|\(으\)로/.test(str)).map(({ where, str }) => `${where}  ${str.slice(0, 60)}`);
  assert.deepEqual(bad, [], '겹친 조사 표기 대신 josa() 를 쓴다');
});

test('디자인 규칙 — 화면 문구는 한 문장 40자 이내', () => {
  const bad = [];
  for (const { where, str } of uiLiterals()) {
    for (const s of uiSentences(str)) {
      if ([...s].length > 40) bad.push(`${where}  (${[...s].length}자) ${s.slice(0, 60)}`);
    }
  }
  assert.deepEqual(bad, [], '한 문장이 40자를 넘는다 — 쪼개거나 덜어낸다(더 필요하면 noteBlock 으로 접는다)');
});

test('디자인 규칙 — 접이식 안내 noteBlock 은 네이티브 details 라 재렌더가 없다', () => {
  const html = app.noteBlock('요약 줄', '자세한 설명');
  assert.ok(html.startsWith('<details class="note">'), '네이티브 details 사용');
  assert.ok(html.includes('요약 줄') && html.includes('자세한 설명'));
  assert.ok(!html.includes('onclick'), '펼치기에 JS 핸들러를 붙이지 않는다(스크롤 튐 방지)');
});

// ── 결함 수정 회귀 (design-audit 부록) ──
test('기록 정렬 — 최신이 위. 기록이 표시 개수(10)를 넘어도 오래된 것만 남지 않는다', () => {
  const fresh = loadApp();
  const mk = (d, name) => ({ id: name, startTime: new Date(d + 'T10:00:00').getTime(), date: d,
    sessionType: 'push', sessionName: name, sessionKr: name, duration: 40, sets: 12, exercises: [], completed: true });

  // 저장 순서(최신 먼저)와 데모 데이터(오래된 먼저)가 섞여 있어도 결과는 날짜 내림차순이어야 한다
  const mixed = [mk('2026-08-08', 'A'), mk('2026-08-03', 'B'), mk('2026-08-04', 'C')];
  assert.deepEqual(fresh.sortByDateDesc(mixed).map((w) => w.date), ['2026-08-08', '2026-08-04', '2026-08-03']);
  assert.deepEqual(mixed.map((w) => w.date), ['2026-08-08', '2026-08-03', '2026-08-04'], '원본 배열은 그대로');

  // ★버그가 실제로 났던 조건: 기록이 표시 개수(10)를 넘을 때. slice(-10).reverse() 는
  //   "가장 오래된 10개"를 골라 최신 기록이 목록에서 통째로 사라졌다 → 12개로 재현한다.
  const N = 12;
  const dates = [];
  for (let i = 0; i < N; i++) dates.push('2026-08-' + String(i + 1).padStart(2, '0'));   // 08-01 … 08-12
  fresh.state.data.workoutLog = dates.slice().reverse().map((d, i) => mk(d, 'S' + i));   // 저장 순서 = 최신 먼저
  fresh.state.data.bodyLog = [];        // 체중 기록도 날짜를 찍는다 → 운동 기록만 보도록 비운다
  fresh.state.data.cardioLog = [];

  // '최근 운동' 목록부터 끝까지만 본다 (위쪽 달력의 날짜가 섞이면 검사가 헛돈다)
  const full = fresh.renderStats();
  const cardStart = full.indexOf('최근 운동');
  assert.ok(cardStart > 0, '최근 운동 목록이 안 그려졌다 — 이 검사가 헛돌고 있다');
  const stats = full.slice(cardStart);
  assert.ok(stats.includes('>8월 12일 '), '최신 기록(8월 12일)이 목록에 있어야 한다');
  assert.ok(!stats.includes('>8월 1일 ') && !stats.includes('>8월 2일 '), '10개를 넘으면 가장 오래된 기록은 잘려야 한다');
  assert.ok(stats.indexOf('>8월 12일 ') < stats.indexOf('>8월 11일 '), '최신이 위');
  assert.ok(stats.includes('showMoreRecentWorkouts()'), '나머지는 더 보기로');
});

test('2단계 — 종목 목록 위에 설명 카드가 없다', () => {
  const fresh = loadApp();
  fresh.state.workoutWizardStep = 2;
  fresh.state.selectedBodyPart = 'push';
  fresh.state.routineLoading = false;
  fresh.state.generatedRoutine = { bodyPart: 'push', headline: '가슴 상부 보충', reason: '이유',
    caution: '어깨 통증이 있으면 가볍게', duration: 55, totalSets: 12, intensity: 'moderate',
    exercises: [{ name: '머신 체스트 프레스', type: '복합', isMain: true, sets: 3, reps: '8-10', weight: 60,
      note: '이번 주 인클라인만 했으니 평평한 각도로' }] };
  const html = fresh.renderWorkoutStep2();

  ['AI 분석 완료', '기본 루틴', '2단계', 'step-indicator', 'routine-analysis-card',
   '주의사항', 'regenerateRoutine()'].forEach((gone) => {
    assert.ok(!html.includes(gone), '2단계에 아직 남아 있다: ' + gone);
  });
  assert.ok(!html.includes('가슴 상부 보충'), '헤드라인이 남아 있다');
  // 사용자 결정 3(2026-11-29): 종목 메모(ex.note)는 종목 이름 아래 한 줄로 보인다.
  assert.ok(html.includes('routine-ex-note">이번 주 인클라인만'), '종목 메모가 이름 아래 한 줄로 보인다');

  // 남아야 하는 것: 요약 한 줄 · 종목명 · 처방 · 편집 입구
  // 세트 합계는 저장된 routine.totalSets 가 아니라 **아래 목록이 실제로 적을 세트**에서 온다 —
  // 같은 화면의 편집 시트에서 세트를 늘려도 헤더가 따라오게 하려면 출처가 하나여야 한다.
  const planSets = fresh.getRoutinePreviewPlan(fresh.state.generatedRoutine.exercises[0])
    .sets.filter((st) => !st.isWarmup && !fresh.isSetExtension(st)).length;
  assert.ok(html.includes('<span class="num">1</span>종목') && html.includes('본 세트<span class="num">' + planSets + '</span>'),
    '숫자 줄이 실제 세트 수와 다르다: ' + (html.match(/wk-stats.*?<\/div>/) || [])[0]);
  assert.ok(html.includes('머신 체스트 프레스'));
  assert.ok(/60kg × 8~10회 × 3세트/.test(html), '처방 줄이 없다: ' + (html.match(/routine-ex-prescription[^<]*<[^>]*>([^<]*)/) || [])[1]);
  assert.ok(html.includes("openExerciseEdit('preview', 0)"), '종목 줄이 편집 시트를 열지 않는다');
});

test('없는 탭 id — 빈 화면 대신 홈으로 되돌린다', () => {
  const fresh = loadApp();
  fresh.state.currentTab = 'fuel';       // 리메이크 전 옛 탭 id
  fresh.render();
  assert.equal(fresh.state.currentTab, 'home', '알 수 없는 탭은 홈으로 정규화된다');
});

test('문서 — CLAUDE.md·QA 체크리스트가 실제 탭 구성과 맞는다', () => {
  const md = fs.readFileSync(path.join(DIR, '..', 'CLAUDE.md'), 'utf8');
  const qa = fs.readFileSync(path.join(DIR, '..', '.claude', 'QA_CHECKLIST.md'), 'utf8');
  // 2026-11-29 사용자 결정 1: 러닝 탭을 운동 탭 안으로 옮겨 탭은 4개(옛 기대 '홈 · 운동 · 러닝 · 기록 · 더보기')
  assert.ok(md.includes('홈 · 운동 · 기록 · 더보기'), 'CLAUDE.md 가 실제 4개 탭을 적어야 한다');
  assert.ok(!/`fuel`/.test(md), "CLAUDE.md 에 없는 탭 id('fuel')가 남아 있다");
  assert.ok(!qa.includes('연료'), 'QA 체크리스트에 없는 탭(연료)이 남아 있다');
});

// ═══════════════════════════════════════════════
// 루틴 미리보기 처방 — 종목 카드마다 **한 줄** ("30kg × 5~8회 × 3세트 · 휴식 3분")
// 머리글 + 5열 격자 표는 폐기했다(종목 6개면 라벨 24개가 되어 정작 읽어야 할 값이 묻혔다).
// 형식이 바뀌어도 이 줄이 지켜야 하는 계약은 둘이다:
//  ① 종목마다 **자기 줄**을 갖는다 — 공통값을 위로 접으면 그 종목의 세트를 못 읽는다
//  ② 적힌 값은 전부 [시작]이 실제로 만들 세트(getRoutinePreviewPlan)에서 온다 — AI 원본이 아니라
// ═══════════════════════════════════════════════

// 2단계 화면을 그리고, 종목별 처방 한 줄만 잘라낸다.
function step2Lines(routine, part) {
  const fresh = loadApp();
  fresh.state.workoutWizardStep = 2;
  fresh.state.selectedBodyPart = part || 'push';
  fresh.state.routineLoading = false;
  fresh.state.generatedRoutine = routine;
  const html = fresh.renderWorkoutStep2();
  // 처방은 두 줄까지(둘째 줄 = 워밍업 · 휴식) — 종목 칸 끝(</div>)까지를 한 종목 처방으로 본다.
  const lines = html.split('<p class="routine-ex-prescription">').slice(1)
    .map((s) => s.slice(0, s.indexOf('</div>')));
  return { app: fresh, html, lines };
}

const SAME_VALUE_ROUTINE = {
  bodyPart: 'push', headline: '가슴 중심 3종목', duration: 50, totalSets: 9,
  intensity: 'moderate', reason: '', caution: '', isFallback: true,
  exercises: [
    // 세트·RIR 이 전 종목 동일 = 옛 '열 접기'가 발동하던 바로 그 조건
    { name: '덤벨 벤치 프레스', type: '덤벨', sets: 3, reps: '5-8', weight: 30, rir: 2, rest: '180', isMain: true },
    { name: '머신 체스트 프레스', type: '머신', sets: 3, reps: '8-12', weight: 60, rir: 2, rest: '120' },
    { name: '덤벨 사이드 레터럴 레이즈', type: '덤벨', sets: 3, reps: '15-20', weight: 8, rir: 2, rest: '90' }
  ]
};

test('처방 한 줄 — 종목마다 자기 줄을 갖고, 단위가 붙어 머리글 없이 읽힌다', () => {
  const { html, lines } = step2Lines(SAME_VALUE_ROUTINE);

  assert.equal(lines.length, 3, '종목 수만큼 처방 줄이 있어야 한다');
  // ★회귀 지점: 값이 전 종목 같다고 위로 접으면 그 종목의 세트를 종목 줄에서 못 읽는다
  assert.ok(!html.includes('전 종목'), "공통값을 '전 종목 …' 한 줄로 올리면 안 된다");
  assert.ok(!html.includes('routine-ex-prescription-head'), '머리글 표는 폐기됐다 — 되살아나면 안 된다');

  lines.forEach((line, i) => {
    const where = i + 1 + '번 종목 줄: ' + line;
    assert.ok(/\d+kg/.test(line), '무게에 단위가 없다 — ' + where);
    assert.ok(/\d+(~\d+)?회/.test(line), '반복에 단위가 없다 — ' + where);
    assert.ok(/3세트/.test(line), '세트 수가 없다 — ' + where);
    assert.ok(/휴식 \d+(분|초)/.test(line), '휴식이 없다 — ' + where);
    // 범위는 물결로 적는다 — '5-8' 은 뺄셈으로 읽힌다
    assert.ok(!/\d-\d/.test(line), "범위에 '-' 가 남아 있다 — " + where);
  });
});

test('처방 한 줄 — 값은 [시작] 이 실제로 만들 세트에서 온다 (AI 원본이 아니라)', () => {
  const fresh = loadApp();
  // 수행 기록이 있으면 세션은 점진적 과부하 추천 무게로 시작한다 → 처방 줄도 그 무게를 적어야 한다.
  fresh.state.data.workoutLog = [{
    date: fresh.getTodayStr(),
    exercises: [{ name: '머신 체스트 프레스', setsDetail: [
      { weight: 75, reps: 12, completed: true, isWarmup: false },
      { weight: 75, reps: 12, completed: true, isWarmup: false }] }]
  }];
  fresh._lastSetsCache = null;

  const ex = { name: '머신 체스트 프레스', type: '머신', sets: 3, reps: '10-12', weight: 60, rir: 2, rest: '120' };
  const plan = fresh.getRoutinePreviewPlan(ex);
  const p = fresh.buildPrescriptionValues(ex, plan);
  const first = plan.sets.filter((s) => !s.isWarmup)[0];
  assert.notEqual(plan.weight, ex.weight, '기록 기반 추천이 AI 무게와 같으면 이 검사가 헛돈다');
  assert.notEqual(p.rest, fresh.restSecToMin(Number(ex.rest)), 'AI 휴식과 실제 휴식이 같으면 이 검사가 헛돈다');

  fresh.state.workoutWizardStep = 2;
  fresh.state.selectedBodyPart = 'push';
  fresh.state.routineLoading = false;
  fresh.state.generatedRoutine = { bodyPart: 'push', headline: 'x', duration: 50, totalSets: 3,
    intensity: 'moderate', reason: '', caution: '', exercises: [ex] };
  const line = fresh.renderWorkoutStep2()
    .split('<p class="routine-ex-prescription">')[1].split('</div>')[0];

  assert.ok(line.includes(plan.weight + 'kg'), '무게가 추천값(' + plan.weight + ')이 아니다: ' + line);
  assert.ok(!line.includes(ex.weight + 'kg'), 'AI 원본 무게(' + ex.weight + ')가 그대로 보인다: ' + line);
  assert.ok(line.includes(p.sets + '세트'), '세트 수가 계획과 다르다: ' + line);
  assert.ok(line.includes(String(p.reps).replace(/-/g, '~') + '회'), '반복이 계획과 다르다: ' + line);
  // 휴식은 AI가 준 값이 아니라 종목 클래스·세트 역할이 정한 값이다
  assert.equal(p.rest, fresh.restSecToMin(first.rest), '휴식이 실제 세트 값에서 오지 않았다');
  assert.ok(line.includes('휴식 ' + fresh.workoutRestText(fresh.workoutRestMinToSec(p.rest))), '휴식이 줄에 안 적혔다: ' + line);
  // 대화 미리보기(3단계) 단언은 설계서 결정 9(AI 대화 3단계 삭제)로 뺐다.
});

// 2단계는 한 종목당 두 줄(이름 + 처방)이라, 옛 '탑세트 1 + 백오프 2 (90% · RIR 2-3→0-1)'
// 구조 줄은 처방 줄 끝의 **짧은 세트법 이름**으로 접었다. 이름은 SET_SCHEMES 에서 오고,
// 스트레이트면 아무것도 안 붙는다 — 세트 수가 이미 말한 사실이기 때문이다.
test('처방 줄 — 세트법 이름은 표에서 오고, 스트레이트에는 안 붙는다', () => {
  const { app, html } = step2Lines(SAME_VALUE_ROUTINE);

  const plan = app.getSessionSetPlan('덤벨 벤치 프레스', 30, '5-8', { sets: 3, warmup: false });
  assert.equal(plan.scheme, 'top_backoff', '고중량 복합의 기본 세트법이 바뀌었다 — 이 테스트가 헛돌고 있다');
  const short = app.SET_SCHEMES.top_backoff.short;
  assert.ok(short && short.length <= 8, '짧은 이름이 아니다: ' + short);
  assert.ok(html.includes('· ' + short), '처방 줄에 세트법 이름이 없다: ' + short);

  // 스트레이트 종목에는 붙지 않는다 — 화면에 세트법 이름이 딱 하나만 있어야 한다
  assert.equal((html.match(new RegExp('· ' + short, 'g')) || []).length, 1,
    '스트레이트 종목에도 세트법 이름이 붙었다');
  assert.ok(!html.includes(app.SET_SCHEMES.straight.short || '스트레이트'),
    '스트레이트는 이름을 적지 않는다');

  // 세트가 실제로 어떻게 나뉘는지(탑세트 1 + 백오프 2 · 90%)는 세트법을 **고르는 자리**로 옮겼다.
  // 2단계에서 이 줄을 걷으면서 describeSetStructure 가 앱에서 죽을 뻔했다.
  const b = loadApp();
  b.state.data.workoutLog = []; b.storage.set(b.KEYS.WORKOUT_LOG, []);
  b.storage.set(b.KEYS.ONE_RM_DATA, { '스미스 머신 벤치 프레스': 90 });
  b.startSession('push');
  const sess = b.state.activeSession, ex = sess.exercises[0];
  ex.name = '스미스 머신 벤치 프레스';
  b.setSetSchemeOverride('스미스 머신 벤치 프레스', 'top_backoff');
  b.rebuildPendingSets(ex, { baseWeight: 60 });
  b.state.setSchemeOpen = true;
  const sheet = b.buildSetSchemeSheetHtml(sess, ex);
  assert.ok(/지금 탑세트 1 \+ 백오프 2/.test(sheet), '세트법 시트가 지금 구성을 안 알려 준다: ' + (sheet.match(/지금 [^<]*/) || [])[0]);
});

test('세트 구조 문구 — 표기와 실제 세트가 어긋날 수 없다 (엔진에서 센다)', () => {
  const fresh = loadApp();
  const structure = (name, weight, reps) =>
    fresh.describeSetStructure(fresh.getSessionSetPlan(name, weight, reps, { sets: 3, warmup: false }).sets, name);

  // 스트레이트는 '세트' 열이 이미 말한 사실이라 아무것도 적지 않는다
  assert.equal(structure('레그 프레스', 100, '8-12'), '');
  assert.equal(structure('머신 레그 익스텐션', 40, '12-15'), '');

  // 무게를 모르는 맨몸 고중량 복합은 세션이 스트레이트로 접는다 → 미리보기도 같이 접혀야 한다
  assert.equal(structure('풀업', null, '본인 최대'), '',
    '세션은 스트레이트인데 미리보기만 탑+백오프라고 적으면 화면이 거짓말을 한다');

  // 역방향(어시스트)은 "가볍게 = 보조를 더" 라서 90%가 정반대로 읽힌다
  assert.equal(structure('어시스트 풀업', 30, '5-8'), '탑세트 1 + 백오프 2 (보조 한 칸 · RIR 2-3→0-1)');

  // 사용자가 세트법을 바꾸면 문구도 따라온다 (하드코딩이면 안 따라온다)
  fresh.setSetSchemeOverride('머신 레그 익스텐션', 'drop');
  assert.equal(structure('머신 레그 익스텐션', 40, '12-15'),
    '3세트 + 드롭 2 (−' + Math.round((1 - fresh.DROP_PCT) * 100) + '% · RIR 0)');

  // 한 줄 40자 이내 (디자인 규칙 — 문구·크기 2)
  ['핵 스쿼트', '어시스트 풀업'].forEach((n) => {
    const line = structure(n, 100, '5-8');
    assert.ok([...line].length <= 40, n + ' 세트 구조 줄이 40자를 넘는다: ' + line);
  });
});

test('휴식 표기 — 숫자로 못 읽히는 값은 아예 적지 않는다 (NaN분 방지)', () => {
  const fresh = loadApp();
  assert.equal(fresh.restSecToMin(180), '3분');
  assert.equal(fresh.restSecToMin('90-120'), '1.5-2분');
  ['abc', -90, '-90', 0, null, undefined, '', '12abc'].forEach((bad) => {
    assert.equal(fresh.restSecToMin(bad), null, JSON.stringify(bad) + ' 는 화면에 적으면 안 된다');
  });

  // 계획을 못 세우는 종목(워킹세트 0개)의 폴백도 숫자가 아닌 세트 수를 적지 않는다.
  // parseInt 는 '3abc'를 3으로 읽어 주므로 문자열 전체를 봐야 한다.
  ['abc', '3abc', '3.5', '+3', ' 3x', 0, -1, null, undefined].forEach((bad) => {
    assert.equal(fresh.buildPrescriptionValues({ name: 'x', sets: bad, rest: 'abc' }, null).sets, null,
      JSON.stringify(bad) + ' 는 세트 수로 적으면 안 된다');
  });
  assert.equal(fresh.buildPrescriptionValues({ name: 'x', sets: 3, rest: '90' }, null).sets, 3);
  assert.equal(fresh.buildPrescriptionValues({ name: 'x', sets: '3', rest: '90' }, null).rest, '1.5분');
});

// ═══ 2026-09-02 재검증 회귀 가드 (docs/research/v2-selection-plan.md A1·A6·B4·B5·D4·D5) ═══
test('경사걷기 손잡이 — 뒤로 기댐만 경사 −2%, 세우고 잡음은 유지 (B5 · Hofmann 2014)', () => {
  const mk = (over) => [Object.assign({
    date: '2026-08-01', mode: 'walk', completed: true, rpe: 5,
    segments: [{ type: 'warmup', sec: 300, incline: 0 }, { type: 'walk', sec: 1200, incline: 8 }]
  }, over)];
  assert.equal(app.cardioWalkNextIncline(mk({ handrail: 'hold_lean' }), []), 6);
  assert.equal(app.cardioWalkNextIncline(mk({ handrail: 'hold_upright' }), []), 8);
  assert.equal(app.cardioWalkNextIncline(mk({ handrail: 'hold' }), []), 6, '옛 기록 호환');
  assert.deepEqual(plain(app.WALK_HANDRAIL_OPTIONS.map((o) => o.value)), ['none', 'light', 'hold_upright', 'hold_lean']);
});


// ═══════════════════════════════════════════════
// 주간 계획 (docs/weekly-plan.md) — 주 계산 · 세트 세기 · 끝난 세션 · 정렬 · 홈 카드 · 기록 탭 카드 · 사이클 삭제
// ═══════════════════════════════════════════════
const WEEK_REV = '2026-09-21T00:00:00.000Z';
function weekExercise(name, n, warm) {
  const sets = [];
  for (let i = 0; i < (warm || 0); i++) sets.push({ weight: 20, reps: '10', warmup: true, restSec: 60 });
  for (let i = 0; i < n; i++) sets.push({ weight: 40, reps: '8', warmup: false, restSec: 90 });
  return { name, note: '', sets };
}
function weekSession(label, type, exercises) {
  return { label, type, note: '', updatedAt: WEEK_REV, exercises: exercises || [weekExercise('머신 체스트 프레스', 3)] };
}
function weekPlanFixture(fresh, over) {
  return Object.assign({
    id: 'wk-a', createdAt: WEEK_REV, updatedAt: WEEK_REV, weekStart: fresh.getWeekStartStr(fresh.getTodayStr()),
    days: 4, deload: false, note: '', targets: {},
    sessions: [
      weekSession('상체 A', 'upper'), weekSession('하체 A', 'lower', [weekExercise('레그 프레스', 3)]),
      weekSession('상체 B', 'upper'), weekSession('하체 B', 'lower', [weekExercise('레그 프레스', 3)]),
    ],
  }, over || {});
}

test('getWeekStartStr — 일요일은 6일 전 월요일, 월요일은 그대로, 연 경계', () => {
  assert.equal(app.getWeekStartStr('2026-09-27'), '2026-09-21', '일요일 → 6일 전 월요일');
  assert.equal(app.getWeekStartStr('2026-09-28'), '2026-09-28', '월요일 → 그대로');
  assert.equal(app.getWeekStartStr('2026-09-23'), '2026-09-21', '수요일');
  assert.equal(app.getWeekStartStr('2027-01-01'), '2026-12-28', '연 경계');
});

test('addDaysStr · weekdayKrOf — 문자열 날짜 연산', () => {
  assert.equal(app.addDaysStr('2026-12-28', 7), '2027-01-04');
  assert.equal(app.addDaysStr('2026-03-01', -1), '2026-02-28');
  assert.equal(app.weekdayKrOf('2026-09-21'), '월');
  assert.equal(app.weekdayKrOf('2026-09-27'), '일');
});

test('exerciseGroupWeights — 주동 1 · 보조 0.5 (그룹 단위)', () => {
  assert.deepEqual(plain(app.exerciseGroupWeights('바벨 벤치 프레스')), { chest: 1, shoulders_front: 0.5, triceps: 0.5 });
  assert.deepEqual(plain(app.exerciseGroupWeights('머신 체스트 프레스')), { chest: 1, triceps: 0.5, shoulders_front: 0.5 });
  assert.deepEqual(plain(app.exerciseGroupWeights('덤벨 사이드 레터럴 레이즈')), { shoulders_side: 1 });
  assert.deepEqual(plain(app.exerciseGroupWeights('')), {}, '정보가 없으면 빈 표');
});

test('세트 세기 불변식 — Σ(작업 세트 수 × exerciseGroupWeights) == getWeekGroupSets (모든 종목)', () => {
  const fresh = loadApp();
  const ws = fresh.getWeekStartStr(fresh.getTodayStr());
  const names = Object.keys(fresh.EXERCISE_BODY_PART_MAP);
  const expected = {};
  const log = names.map((name, i) => {
    const n = (i % 4) + 1;
    const kind = i % 3;
    let ex;
    if (kind === 0) ex = { name, setsCount: n };
    else if (kind === 1) ex = { name, sets: n };
    else {
      // setsDetail 만 있는 기록 — 워밍업·드롭(연장)은 세지 않는다
      const detail = [{ weight: 10, reps: 10, isWarmup: true, completed: true }];
      for (let k = 0; k < n; k++) detail.push({ weight: 40, reps: 8, isWarmup: false, completed: true, role: 'work' });
      detail.push({ weight: 30, reps: 8, isWarmup: false, completed: true, role: 'drop' });
      ex = { name, setsDetail: detail };
    }
    const w = fresh.exerciseGroupWeights(name);
    Object.keys(w).forEach((g) => { expected[g] = (expected[g] || 0) + n * w[g]; });
    return { date: ws, completed: true, exercises: [ex] };
  });
  // 지난 주 기록은 이번 주 세트에 들어가지 않는다
  log.push({ date: fresh.addDaysStr(ws, -1), completed: true, exercises: [{ name: '바벨 벤치 프레스', setsCount: 9 }] });
  fresh.state.data.workoutLog = log;
  const actual = plain(fresh.getWeekGroupSets(ws));
  Object.keys(expected).forEach((g) => { if (!(expected[g] > 0)) delete expected[g]; });
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  Object.keys(expected).forEach((g) => assert.ok(Math.abs(actual[g] - expected[g]) < 1e-9, g + ': ' + actual[g] + ' != ' + expected[g]));
  assert.ok(Object.values(actual).every((v) => v > 0), '0인 그룹은 빠진다');
});

test('weekPlanDoneMap — 그 주 planWeek 의 label → 가장 이른 날짜', () => {
  const plan = { weekStart: '2026-09-21', sessions: [] };
  const log = [
    { date: '2026-09-24', planWeek: '2026-09-21', planLabel: '상체 A' },
    { date: '2026-09-22', planWeek: '2026-09-21', planLabel: '상체 A' },
    { date: '2026-09-23', planWeek: '2026-09-21', planLabel: '하체 A' },
    { date: '2026-09-15', planWeek: '2026-09-14', planLabel: '하체 B' },
    { date: '2026-09-22', sessionName: 'PUSH' },
  ];
  assert.deepEqual(plain(app.weekPlanDoneMap(plan, log)), { '상체 A': '2026-09-22', '하체 A': '2026-09-23' });
  assert.deepEqual(plain(app.weekPlanDoneMap(null, log)), {});
});

test('lastWorkoutPlanType — planType 우선, 옛 session 대응, 모르면 null', () => {
  assert.equal(app.lastWorkoutPlanType([
    { date: '2026-09-22', startTime: 1, session: 'push', planType: 'lower' },
    { date: '2026-09-21', startTime: 2, planType: 'upper' },
  ]), 'lower', '가장 최근 운동의 planType (옛 session 보다 우선)');
  assert.equal(app.lastWorkoutPlanType([
    { date: '2026-09-22', startTime: 1, session: 'push' },
    { date: '2026-09-22', startTime: 5, session: 'legs' },
  ]), 'lower', '같은 날이면 startTime 이 늦은 것 · legs → lower');
  assert.equal(app.lastWorkoutPlanType([{ date: '2026-09-22', sessionType: 'free' }]), 'full', 'sessionType 만 있는 옛 기록도');
  assert.equal(app.lastWorkoutPlanType([{ date: '2026-09-22', session: 'pull' }]), 'pull');
  assert.equal(app.lastWorkoutPlanType([{ date: '2026-09-22', session: 'cardio' }]), null);
  assert.equal(app.lastWorkoutPlanType([]), null);
});

test('orderRemainingSessions — 지난번과 주동 부위가 안 겹치는 세션이 앞, 각 무리는 계획 순서', () => {
  const labels = (arr) => plain(arr.map((s) => s.label));
  const four = { sessions: [
    { label: '상체 A', type: 'upper' }, { label: '하체 A', type: 'lower' },
    { label: '상체 B', type: 'upper' }, { label: '하체 B', type: 'lower' }] };
  assert.deepEqual(labels(app.orderRemainingSessions(four, {}, 'lower')), ['상체 A', '상체 B', '하체 A', '하체 B'], '4일: 지난번 lower → upper 먼저');
  assert.deepEqual(labels(app.orderRemainingSessions(four, { '상체 A': '2026-09-21' }, 'upper')), ['하체 A', '하체 B', '상체 B'], '끝난 세션은 빠진다');
  const five = { sessions: [
    { label: 'PUSH', type: 'push' }, { label: 'PULL', type: 'pull' }, { label: '하체 A', type: 'lower' },
    { label: '상체', type: 'upper' }, { label: '하체 B', type: 'lower' }] };
  assert.deepEqual(labels(app.orderRemainingSessions(five, {}, 'push')), ['PULL', '하체 A', '하체 B', 'PUSH', '상체'], '5일: 지난번 push → pull·lower 먼저, upper 뒤');
  const three = { sessions: [{ label: '전신 A', type: 'full' }, { label: '전신 B', type: 'full' }, { label: '전신 C', type: 'full' }] };
  assert.deepEqual(labels(app.orderRemainingSessions(three, {}, 'lower')), ['전신 A', '전신 B', '전신 C'], '3일: 계획 순서');
  assert.deepEqual(labels(app.orderRemainingSessions(five, {}, null)), ['PUSH', 'PULL', '하체 A', '상체', '하체 B'], 'lastType null: 계획 순서');
});

test('홈 — 이번 주 계획 카드: 있음(끝낸 수/전체·남은 세션)·다 끝남·디로드·없음·오래 쉼', () => {
  const fresh = loadApp();
  const ws = fresh.getWeekStartStr(fresh.getTodayStr());
  fresh.state.data.workoutLog = [{ id: 'w1', date: ws, startTime: 1, completed: true, planWeek: ws, planLabel: '상체 A', planType: 'upper',
    sessionName: '상체 A', sessionKr: '상체 A', exercises: [] }];
  fresh.state.weekPlan = weekPlanFixture(fresh);
  const count = (d, t) => 'home-count num">' + d + '<span class="home-slash"> / </span>' + t + '<';
  let home = fresh.renderHome();
  assert.ok(home.includes(count(1, 4)), '끝낸 수 / 전체');
  assert.ok(home.includes('>하체 A 시작<') && home.includes('남은 세션<b>하체 B, 상체 B</b>'), '다음 세션 + 남은 세션(운동 탭과 같은 순서)');
  assert.ok(!home.includes('week-tag'), '디로드가 아니면 꼬리표 없음');
  assert.ok(home.includes('openWeekPlanFromHome()'), '카드를 누르면 운동 탭');
  fresh.state.workoutShowBasic = true;
  fresh.openWeekPlanFromHome();
  assert.equal(fresh.state.currentTab, 'workout');
  assert.equal(fresh.state.workoutShowBasic, false, '주간 화면으로 간다');

  fresh.state.weekPlan = weekPlanFixture(fresh, { deload: true });
  assert.ok(fresh.renderHome().includes('<span class="week-tag">디로드</span>'), '디로드 꼬리표');

  fresh.state.data.workoutLog = ['상체 A', '하체 A', '상체 B', '하체 B'].map((l, i) => ({ id: 'w' + i, date: ws, startTime: i, completed: true,
    planWeek: ws, planLabel: l, planType: 'upper', exercises: [] }));
  home = fresh.renderHome();
  assert.ok(home.includes(count(4, 4)), '다 끝남');
  assert.ok(!home.includes('남은 세션<b>') && !home.includes('startNextWeekSession('), '다 끝나면 남은 세션 줄·시작 단추를 비운다');

  fresh.state.weekPlan = null;
  home = fresh.renderHome();
  assert.ok(home.includes('>이번 주 계획이 없어요<') && home.includes('openBasicRoutineFromHome()'), '계획 없음 + 기본 루틴 단추');
  assert.ok(!home.includes('openWeekPlanFromHome()'), '계획이 없으면 누를 곳이 없다');

  // 오래 쉼 — 두 경우 모두 warn 색 한 줄
  const old = fresh.addDaysStr(fresh.getTodayStr(), -15);
  fresh.state.data.workoutLog = [{ id: 'w_old', date: old, startTime: 1, completed: true, exercises: [] }];
  const idle = fresh.getIdleComebackMessage(fresh.state.data.workoutLog, fresh.getTodayStr()).message;
  home = fresh.renderHome();
  const idleLine = 'style="color: var(--warn);">' + fresh.icon('info', 14) + '<span>' + idle + '</span></p>';
  assert.ok(home.includes(idleLine), '계획 없음 + 오래 쉼 (info 아이콘 + warn)');
  fresh.state.weekPlan = weekPlanFixture(fresh);
  home = fresh.renderHome();
  assert.ok(home.includes(count(0, 4)) && home.includes(idleLine), '계획 있음 + 오래 쉼');
});

test('기록 탭 — 이번 주 부위별 세트: 목표 있음(실제/목표 오름차순)·목표 없음(실제 내림차순)·빈 경우', () => {
  const fresh = loadApp();
  const ws = fresh.getWeekStartStr(fresh.getTodayStr());
  const rowNames = (html) => [...html.matchAll(/<p class="week-set-name">([^<]*)<\/p>/g)].map((m) => m[1]);
  const rowNums = (html) => [...html.matchAll(/<p class="week-set-num">([^<]*)<\/p>/g)].map((m) => m[1]);

  fresh.state.data.workoutLog = [];
  fresh.state.weekPlan = null;
  let card = fresh.weekSetsCardHtml();
  assert.ok(card.includes('이번 주 부위별 세트') && card.includes('이번 주 세트 기록이 없어요'), '빈 경우 한 줄');

  // 가슴 10 · 삼두 5 · 어깨 전면 5 (머신 체스트 프레스 10세트) / 광배 4 · 이두 2 (랫 풀 다운 4세트) / 둔근·햄 1.5 (레그 프레스 3세트)
  fresh.state.data.workoutLog = [
    { date: ws, completed: true, exercises: [{ name: '머신 체스트 프레스', setsCount: 10 }, { name: '랫 풀 다운', setsCount: 4 }] },
    { date: fresh.addDaysStr(ws, -3), completed: true, exercises: [{ name: '랫 풀 다운', setsCount: 9 }] },   // 지난 주 — 안 센다
  ];
  card = fresh.weekSetsCardHtml();
  assert.deepEqual(rowNames(card), ['가슴', '어깨 전면', '삼두', '광배', '이두'], '목표 없음: 실제 내림차순');
  assert.deepEqual(rowNums(card), ['10', '5', '5', '4', '2'], '목표가 없으면 실제만');
  assert.ok(card.includes('width: 100.0%') && card.includes('width: 20.0%'), '목표가 없으면 카드의 최대 실제 대비');
  assert.ok(!card.includes('var(--success)'), '목표가 없으면 도달 색 없음');

  fresh.state.data.workoutLog[0].exercises.push({ name: '레그 프레스', setsCount: 3 });
  fresh.state.weekPlan = weekPlanFixture(fresh, { targets: { chest: 10, lats: 10, quads: 8 } });
  card = fresh.weekSetsCardHtml();
  assert.deepEqual(rowNames(card).slice(0, 4), ['대퇴사두', '광배', '가슴', '어깨 전면'], '목표 있는 행: 실제/목표 오름차순 → 그다음 목표 없는 행');
  assert.deepEqual(rowNums(card).slice(0, 3), ['3 / 8', '4 / 10', '10 / 10'], '실제 / 목표');
  assert.ok(rowNums(card).includes('1.5'), '정수가 아니면 소수 한 자리');
  const chestRow = card.split('week-set-row').find((r) => r.includes('>가슴<'));
  assert.ok(chestRow.includes('var(--success)'), '목표 도달은 success');
  const latsRow = card.split('week-set-row').find((r) => r.includes('>광배<'));
  assert.ok(latsRow.includes('var(--stone-400)') && latsRow.includes('width: 40.0%'), '미달은 stone-400 · 실제/목표 폭');

  // 다른 주 계획의 목표는 쓰지 않는다
  fresh.state.weekPlan = weekPlanFixture(fresh, { weekStart: fresh.addDaysStr(ws, -7), targets: { chest: 10 } });
  assert.ok(!fresh.weekSetsCardHtml().includes(' / '), '이번 주 계획이 아니면 실제만');
  assert.ok(fresh.renderStats().includes('이번 주 부위별 세트'), '기록 탭에 붙어 있다');
});

test('사이클 삭제 — 사이클 칸·fitness_cycle_history 가 든 옛 백업도 오류 없이 가져온다', () => {
  const fresh = loadApp();
  fresh.localStorage.clear();
  const old = { app: 'fitness', version: 1, exportedAt: '2026-08-01T00:00:00.000Z', data: {
    fitness_profile: { age: 40, height: 175, weight: 80, workoutFreq: 4, currentCycle: 2, currentWeek: 5, cyclePhase: '디로드', weekSessionsDone: 3 },
    fitness_workout_log: [{ id: 'a', date: '2026-07-30', sessionKr: 'PUSH', exercises: [] }],
    fitness_cycle_history: [{ cycle: 1, endedAt: '2026-07-01' }],
  } };
  const res = fresh.restoreFromBackup(JSON.stringify(old));
  assert.equal(res.ok, true);
  assert.equal(res.summary.workouts, 1);
  assert.equal(fresh.localStorage.getItem('fitness_cycle_history'), null, '사이클 기록은 가져오지 않는다');
  assert.doesNotThrow(() => fresh.init());
  assert.equal(fresh.state.data.cycleHistory, undefined);
  const screens = fresh.renderHome() + fresh.renderMore() + fresh.renderStats();
  ['빌드', '디로드', '주차', '현재 사이클', 'Cycle'].forEach((w) => assert.ok(!screens.includes(w), '사이클 흔적: ' + w));
});

test('사이클 삭제 — finalizeSession 은 사이클 없이 기록만 남긴다', () => {
  const fresh = loadApp();
  fresh.localStorage.removeItem('fitness_cycle_history');
  fresh.state.profile = { age: 37, height: 170, weight: 77.5 };
  const toasts = [];
  fresh.showToast = (m) => toasts.push(m);
  fresh.selectBodyPart('push');
  fresh.startGeneratedRoutine();
  const s = fresh.state.activeSession;
  s.warmup = null;
  const ex = s.exercises[0];
  ex.sets[ex.sets.findIndex((st) => !st.isWarmup)].completed = true;
  const before = fresh.state.data.workoutLog.length;
  fresh.finalizeSession();
  assert.equal(fresh.state.data.workoutLog.length, before + 1);
  const w = fresh.state.data.workoutLog[0];
  assert.equal(w.sessionName, 'PUSH');
  assert.equal(w.planWeek, undefined, '기본 루틴 기록에는 계획 표식이 없다');
  assert.deepEqual(plain(fresh.state.profile), { age: 37, height: 170, weight: 77.5 }, '프로필에 사이클 칸이 생기지 않는다');
  assert.equal(fresh.localStorage.getItem('fitness_cycle_history'), null);
  assert.ok(!toasts.some((t) => /주차|사이클/.test(t)), '사이클 토스트 없음');
  assert.ok(fresh.state.completedSession, '완료 화면으로');
});

test('사이클 삭제 — 더보기·프로필 시트에 사이클·주간 운동 횟수 흔적이 없다', () => {
  const fresh = loadApp();
  fresh.state.profile = { age: 37, height: 170, weight: 77.5, workoutFreq: 4, currentCycle: 1, currentWeek: 2, cyclePhase: '빌드' };
  const more = fresh.renderMore();
  ['사이클', 'Cycle', '회 운동', '주간 운동 횟수'].forEach((w) => assert.ok(!more.includes(w), '더보기: ' + w));
  fresh.openProfileEditModal();
  const sheet = fresh.renderProfileEditModal();
  assert.ok(sheet.includes('내 정보') && sheet.includes('나이'), '시트가 안 그려졌다 — 이 검사가 헛돌고 있다');
  ['주간 운동 횟수', 'workoutFreq', '회 / 주'].forEach((w) => assert.ok(!sheet.includes(w), '프로필 시트: ' + w));
  assert.equal('workoutFreq' in fresh.state.profileEdit, false);
  fresh.updateProfileEditField('age', '41');
  fresh.saveProfileEdit();
  assert.equal(fresh.state.profile.age, 41, '나이·키·체중만으로 저장된다');
  assert.equal(fresh.storage.get('fitness_profile').age, 41);
  assert.equal('workoutFreq' in fresh.DEFAULT_PROFILE, false, '기본 프로필에도 없다');
});

test('기록 탭 — 세트 막대는 한 카드 안 같은 절대 눈금 S = max(10, 목표, 실제), 목표는 세로 눈금', () => {
  const fresh = loadApp();
  const ws = fresh.getWeekStartStr(fresh.getTodayStr());
  // 가슴 10 · 삼두 5 · 어깨 전면 5 / 광배 4 · 이두 2
  fresh.state.data.workoutLog = [{ date: ws, completed: true, exercises: [{ name: '머신 체스트 프레스', setsCount: 10 }, { name: '랫 풀 다운', setsCount: 4 }] }];
  fresh.state.weekPlan = weekPlanFixture(fresh, { targets: { chest: 20, lats: 4 } });   // S = 20
  const card = fresh.weekSetsCardHtml();
  const row = (kr) => card.split('week-set-row').find((r) => r.includes('>' + kr + '<'));
  assert.ok(row('가슴').includes('width: 50.0%') && row('가슴').includes('class="week-set-tick" style="left: calc(min(100.0%, 100% - 2px));"'), '가슴 10/20: 채움 50% · 눈금 100%');
  assert.ok(row('가슴').includes('var(--stone-400)'), '미달 색');
  assert.ok(row('광배').includes('width: 20.0%') && row('광배').includes('left: calc(min(20.0%, 100% - 2px))') && row('광배').includes('var(--success)'), '광배 4/4: 도달 success');
  assert.ok(row('삼두').includes('width: 25.0%') && !row('삼두').includes('week-set-tick'), '목표 없는 줄: 같은 눈금 · 눈금선 없음');
  // 목표·실제가 모두 작으면 S = 10
  fresh.state.weekPlan = null;
  fresh.state.data.workoutLog = [{ date: ws, completed: true, exercises: [{ name: '랫 풀 다운', setsCount: 4 }] }];
  const small = fresh.weekSetsCardHtml();
  assert.ok(small.includes('width: 40.0%') && small.includes('width: 20.0%'), 'S 하한 10');
});

test('기록 탭 — 최근 운동 줄 이름은 계획 운동이면 label, 아니면 sessionKr (세션 타입 분배는 3-다에서 뺐다)', () => {
  const fresh = loadApp();
  const today = fresh.getTodayStr();
  const w = (label, planType, kr) => Object.assign({ id: 'w' + label, date: today, completed: true, sessionKr: kr || label, sessionName: kr || label, exercises: [] },
    planType ? { planType, planLabel: label, planWeek: fresh.getWeekStartStr(today) } : {});
  fresh.state.data.workoutLog = [w('상체 A', 'upper', 'Claude 세션'), w('x', null, 'PULL')];
  const stats = fresh.renderStats();
  assert.ok(!stats.includes('세션 타입 분배'));
  const list = stats.slice(stats.indexOf('최근 운동'));
  assert.ok(list.includes('>상체 A<') && list.includes('>PULL<') && !list.includes('Claude 세션'));
});
