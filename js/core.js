// js/core.js — 저장소/state/날짜 유틸/init/공용 헬퍼
'use strict';
// ═══════════════════════════════════════════════
// 스토리지
// ═══════════════════════════════════════════════
var KEYS = {
  PROFILE: 'fitness_profile',
  WORKOUT_LOG: 'fitness_workout_log',
  CARDIO_LOG: 'fitness_cardio_log',
  BODY_LOG: 'fitness_body_log',
  PERSONAL_RECORDS: 'fitness_personal_records',
  INITIALIZED: 'fitness_initialized',
  SETTINGS: 'fitness_settings',
  ONE_RM_DATA: 'fitness_one_rm_data',
  ONE_RM_INITIALIZED: 'fitness_one_rm_initialized',
  CONDITION_LOG: 'fitness_condition_log',
  ACTIVE_SESSION: 'fitness_active_session',
  ACTIVE_CARDIO_RUN: 'fitness_active_cardio_run',
  REST_TIMER: 'fitness_rest_timer',
  WORKOUT_WIZARD: 'fitness_workout_wizard',
  LAST_BACKUP: 'fitness_last_backup',
  // 종목별 사용자 지정 세트법 { "핵 스쿼트": "straight", ... }. 없으면 클래스 기본값(EXERCISE_CLASS_RULES.scheme).
  SET_SCHEMES: 'fitness_set_schemes',
  // Claude 커넥터 연결 코드 (이 기기 전용 · 백업 제외). js/ai.js
  SYNC_TOKEN: 'fitness_sync_token',
  // 커넥터 동기화 상태 { lastUploadAt, lastUploadHash, lastImportedCardioId } (백업 제외)
  CLAUDE_SYNC: 'fitness_claude_sync',
  // 이번 주 계획 WeekPlan (서버에서 받아 온 것 · 백업 제외). docs/weekly-plan.md
  WEEK_PLAN: 'fitness_week_plan',
  // 다음 주 계획 WeekPlan (홈 카드 한 줄용 · 서버에서 받아 온 것 · 백업 제외)
  NEXT_WEEK_PLAN: 'fitness_next_week_plan',
  // 주간 세션 손 편집 { 'weekStart|label': { rev: 세션 updatedAt, exercises } } (백업 제외)
  WEEK_EDITS: 'fitness_week_edits',
  // 종목 이름 정리(migrateExerciseNames)를 끝낸 표시 { at } (백업 제외 · 복원하면 지워져 복원본도 다시 정리)
  NAME_MIGRATION: 'fitness_name_migration_v1',
  // 이름 정리 직전의 전체 백업(내보내기와 같은 모양) — 60일 뒤 init 에서 지운다 (백업 제외)
  BACKUP_BEFORE_RENAME: 'fitness_backup_before_rename'
};

var storage = {
  get: function(key, fallback) {
    if (fallback === undefined) fallback = null;
    try {
      var data = localStorage.getItem(key);
      return data ? JSON.parse(data) : fallback;
    } catch (e) {
      return fallback;
    }
  },
  // 실패(용량 초과 등)하면 state.storageError 를 세우고 그 키를 state.storageErrorKeys 에 남긴다.
  // 같은 키가 나중에 저장되면 그 키는 목록에서 빠진다(메모리의 기록이 다시 저장됐다는 뜻).
  // quiet=true 면 실패해도 경고를 켜지 않는다 — 실패하면 원래 값으로 되돌리고 다음에 다시 하는 쓰기(이름 정리)용.
  set: function(key, value, quiet) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      noteStorageResult(key, true);
      return true;
    } catch (e) {
      console.error('Storage error:', e);
      if (!quiet) noteStorageResult(key, false);
      return false;
    }
  }
};

// 이름 정리 전 백업(BACKUP_BEFORE_RENAME)은 실패해도 기록이 사라지지 않는다(이름 정리를 건너뛰고 다음 실행에
// 다시 한다) — 저장 실패 경고를 켜지 않는다. 되돌리기로 원래 값이 다시 써진 키는 ok=true 로 불러 목록에서 지운다.
function noteStorageResult(key, ok) {
  if (typeof state === 'undefined' || !state) return;
  if (!ok && key === KEYS.BACKUP_BEFORE_RENAME) return;
  var keys = Array.isArray(state.storageErrorKeys) ? state.storageErrorKeys : [];
  var i = keys.indexOf(key);
  if (ok && i !== -1) keys.splice(i, 1);
  if (!ok && i === -1) keys.push(key);
  state.storageErrorKeys = keys;
  state.storageError = keys.length > 0;
}

function saveActiveSession() {
  storage.set(KEYS.ACTIVE_SESSION, state.activeSession);
}

// 사라진 세트법을 살아 있는 세트법으로 갈아 끼운다 (data.js SET_SCHEME_MIGRATIONS).
// 이관하지 않으면 ① 종목별 사용자 선택이 조용히 클래스 기본값으로 되돌아가고
// ② 진행 중 세션의 exercise.scheme 이 표에 없는 id라 화면이 세트법을 못 읽는다.
// 이미 만들어진 세트 배열(역할·무게·반복)은 건드리지 않는다 — 사용자가 하는 중인 운동이라
// 도중에 바꾸면 남은 세트 처방이 통째로 달라진다. 역할 뱃지는 SET_ROLE_KR 에 남겨 뒀다.
// 반환: 실제로 바꾼 값의 개수 (0이면 저장도 하지 않는다 — 매 실행 쓰기를 막는다)
function migrateSetSchemeData() {
  var changed = 0;

  var overrides = storage.get(KEYS.SET_SCHEMES, {}) || {};
  var overrideHits = 0;
  Object.keys(overrides).forEach(function(name) {
    var next = SET_SCHEME_MIGRATIONS[overrides[name]];
    if (!next) return;
    overrides[name] = next;
    overrideHits++;
  });
  if (overrideHits) {
    storage.set(KEYS.SET_SCHEMES, overrides);
    changed += overrideHits;
  }

  var session = storage.get(KEYS.ACTIVE_SESSION);
  if (session && Array.isArray(session.exercises)) {
    var sessionHits = 0;
    session.exercises.forEach(function(ex) {
      var next = ex && SET_SCHEME_MIGRATIONS[ex.scheme];
      if (!next) return;
      ex.scheme = next;
      sessionHits++;
    });
    if (sessionHits) {
      storage.set(KEYS.ACTIVE_SESSION, session);
      changed += sessionHits;
    }
  }

  return changed;
}
// 진행 중인 유산소(러닝) 세션을 localStorage에 저장 — 백그라운드 메모리 회수·새로고침에도 진행이 남도록.
// 정밀 타이머는 performance.now(startPerf) 기준이라 세션 간 이어지지 않으므로, 복원 기준이 되는
// 벽시계 시작시각(startedAtWall)과 거리·적분위치·구간·소리 상태를 함께 스냅샷한다.
// (런타임 핸들 audioCtx/타이머/웨이크락은 직렬화 대상 아님 — 복원 때 새로 만든다.)
// running/rpe 단계만 저장한다. 삭제는 완주/종료 저장 시점에 localStorage.removeItem 으로 직접 한다.
function saveActiveCardio() {
  var c = state.cardio;
  var run = c && c.run;
  if (!run || !Array.isArray(run.segs) || !run.segs.length) return;
  if (c.phase !== 'running' && c.phase !== 'rpe') return;
  var snap = {
    phase: c.phase,
    mode: (c.mode === 'walk') ? 'walk' : 'interval',   // 복원 시 모드가 유지돼야 경사·예고·라벨이 맞는다
    startedAtWall: run.startedAtWall,
    totalSec: run.totalSec,
    curIdx: run.curIdx,
    distanceKm: run.distanceKm,
    lastIntegrateElapsed: run.lastIntegrateElapsed,
    soundOn: run.soundOn,
    completed: !!run.completed,
    elapsedAtEnd: (run.elapsedAtEnd == null ? null : run.elapsedAtEnd),
    handrail: (run.handrail || null),                  // 걷기 모드 종료 후 문항 답(§5-2)
    segs: run.segs.map(function(s) {
      return { type: s.type, targetSpeed: s.targetSpeed, actualSpeed: s.actualSpeed, incline: (Number(s.incline) || 0), startSec: s.startSec, endSec: s.endSec, sec: s.sec, label: s.label };
    })
  };
  storage.set(KEYS.ACTIVE_CARDIO_RUN, snap);
}
function saveRestTimer() {
  storage.set(KEYS.REST_TIMER, state.restTimer);
}
function saveWizard() {
  storage.set(KEYS.WORKOUT_WIZARD, {
    workoutWizardStep: state.workoutWizardStep,
    selectedBodyPart: state.selectedBodyPart,
    generatedRoutine: state.generatedRoutine
  });
  // 주간 세션을 2단계에서 손으로 고치면 그 세션에 남긴다. rev = **열 때의** 세션 updatedAt(planRev) —
  // 연 채로 Claude 가 세션을 다시 저장해도 옛 편집이 새 판을 덮지 않는다(다시 열면 새 원본).
  var r = state.generatedRoutine;
  if (r && r.planLabel && r.planWeek) {
    var edits = storage.get(KEYS.WEEK_EDITS, {}) || {};
    edits[r.planWeek + '|' + r.planLabel] = { rev: r.planRev, exercises: r.exercises };
    storage.set(KEYS.WEEK_EDITS, edits);
  }
}
function clearWizard() {
  storage.set(KEYS.WORKOUT_WIZARD, null);
}

// 유산소(러닝머신 인터벌 / 경사 걷기) 세션 저장 — 2단계 RUNNING 탭.
// session = { id, date, mode:'interval'|'walk', totalSec, totalDistKm,
//             segments:[{type,targetSpeed,actualSpeed,incline,sec}], completed(bool), rpe(1~10|null),
//             handrail:'none'|'light'|'hold_upright'|'hold_lean'|null (걷기 모드 전용, 옛 값 'hold' 호환) }
// ★옛 기록에는 mode·incline·handrail 이 없다 → 읽는 쪽에서 mode||'interval', incline||0 으로 폴백한다.
// cardioLog 에 push → localStorage 저장 → 화면 재렌더.
// CARDIO_LOG 는 BACKUP_EXCLUDE_KEYS 에 없으므로 KEYS 순회 백업/복원에 자동 포함된다(운동 데이터).
window.saveCardioSession = function(session) {
  if (!session) return false;
  if (!Array.isArray(state.data.cardioLog)) state.data.cardioLog = [];
  state.data.cardioLog.push(session);
  var saved = storage.set(KEYS.CARDIO_LOG, state.data.cardioLog);
  if (typeof render === 'function') render();
  // 저장 뒤 Claude 커넥터로 기록만 보낸다(코드가 없으면 요청 없음). js/ai.js
  if (typeof uploadClaudeSnapshot === 'function') uploadClaudeSnapshot();
  // 서버 백업(하루 한 번 · 내용이 같으면 건너뜀). js/ai.js
  if (typeof uploadServerBackup === 'function') uploadServerBackup();
  return saved;   // 저장 결과 — 부르는 쪽(submitCardioRpe)이 성공·실패 토스트를 고른다
};

// ═══════════════════════════════════════════════
// 종목 이름 정리 (2026-11-29, docs/big-update-plan.md 정할 것 5)
// 옛 기록의 별칭 표기를 정본(EXERCISE_ALIASES_1RM)으로 한 번 바꾼다. 세트·날짜·무게는 손대지 않는다.
// ═══════════════════════════════════════════════
var BACKUP_BEFORE_RENAME_KEEP_DAYS = 60;

// 순수 함수 — 입력을 고치지 않고 바뀐 복사본을 돌려준다. 두 번 돌려도 같다(정본은 별칭 표에 없다).
// input = { workoutLog, personalRecords, oneRM, setSchemes, activeSession, wizard, weekEdits } (없는 칸은 그대로 null)
// 반환 { data: 같은 모양, changed: 바꾼 이름 수 }
// 1RM 표는 같은 정본으로 합쳐질 때 큰 값을, 세트법 선택은 정본에 이미 있으면 정본 쪽을 남긴다.
function renameExercisesInData(input) {
  var src = input || {};
  var out = JSON.parse(JSON.stringify(src));
  var changed = 0;
  function canon(name) {
    if (typeof name !== 'string') return name;
    var c = canonicalExerciseName(name);
    if (c !== name) changed++;
    return c;
  }
  function renameExercises(list) {
    if (!Array.isArray(list)) return;
    list.forEach(function(ex) { if (ex && typeof ex.name === 'string') ex.name = canon(ex.name); });
  }
  if (Array.isArray(out.workoutLog)) {
    out.workoutLog.forEach(function(w) { if (w) renameExercises(w.exercises); });
  }
  if (Array.isArray(out.personalRecords)) {
    out.personalRecords.forEach(function(pr) { if (pr && typeof pr.exerciseName === 'string') pr.exerciseName = canon(pr.exerciseName); });
  }
  if (out.oneRM && typeof out.oneRM === 'object' && !Array.isArray(out.oneRM)) {
    var rm = {};
    Object.keys(out.oneRM).forEach(function(k) {
      var c = canon(k), v = out.oneRM[k];
      if (rm[c] === undefined) { rm[c] = v; return; }
      if (typeof v === 'number' && (typeof rm[c] !== 'number' || v > rm[c])) rm[c] = v;
    });
    out.oneRM = rm;
  }
  if (out.setSchemes && typeof out.setSchemes === 'object' && !Array.isArray(out.setSchemes)) {
    var sc = {};
    var own = out.setSchemes;
    Object.keys(own).forEach(function(k) {
      var c = canon(k);
      if (c === k || own[c] === undefined) { if (sc[c] === undefined || c === k) sc[c] = own[k]; }
    });
    out.setSchemes = sc;
  }
  if (out.activeSession && typeof out.activeSession === 'object') renameExercises(out.activeSession.exercises);
  if (out.wizard && out.wizard.generatedRoutine) renameExercises(out.wizard.generatedRoutine.exercises);
  if (out.weekEdits && typeof out.weekEdits === 'object') {
    Object.keys(out.weekEdits).forEach(function(k) { if (out.weekEdits[k]) renameExercises(out.weekEdits[k].exercises); });
  }
  return { data: out, changed: changed };
}

var RENAME_STORAGE_KEYS = {
  workoutLog: KEYS.WORKOUT_LOG, personalRecords: KEYS.PERSONAL_RECORDS, oneRM: KEYS.ONE_RM_DATA,
  setSchemes: KEYS.SET_SCHEMES, activeSession: KEYS.ACTIVE_SESSION, wizard: KEYS.WORKOUT_WIZARD,
  weekEdits: KEYS.WEEK_EDITS
};

// init() 에서 한 번. 바꿀 이름이 있으면 먼저 전체 백업을 BACKUP_BEFORE_RENAME 에 남기고(이미 있으면 그대로 둔다),
// 그 저장이 실패하면(용량 등) 이름을 바꾸지 않는다 — 다음 시작 때 다시 시도한다.
// 쓰다가 하나라도 실패하면 원래 값으로 되돌린다. 반환 { ok, changed?, skipped?, error? }
function migrateExerciseNames(nowIso) {
  if (storage.get(KEYS.NAME_MIGRATION, null)) return { ok: true, skipped: 'done' };
  var at = nowIso || new Date().toISOString();
  var fields = Object.keys(RENAME_STORAGE_KEYS);
  var input = {};
  var raw = {};
  try {
    fields.forEach(function(f) {
      var key = RENAME_STORAGE_KEYS[f];
      raw[key] = localStorage.getItem(key);
      input[f] = storage.get(key, null);
    });
  } catch (e) {
    return { ok: false, error: 'read_failed' };
  }
  var res = renameExercisesInData(input);
  if (res.changed > 0) {
    if (!storage.get(KEYS.BACKUP_BEFORE_RENAME, null)) {
      var backup = buildBackupObject();
      if (!storage.set(KEYS.BACKUP_BEFORE_RENAME, backup, true)) return { ok: false, error: 'backup_failed' };
    }
    var failed = false;
    fields.forEach(function(f) {
      if (failed || input[f] === null || input[f] === undefined) return;
      if (JSON.stringify(input[f]) === JSON.stringify(res.data[f])) return;
      if (!storage.set(RENAME_STORAGE_KEYS[f], res.data[f], true)) failed = true;
    });
    if (failed) {
      Object.keys(raw).forEach(function(key) {
        try {
          if (raw[key] === null) localStorage.removeItem(key);
          else localStorage.setItem(key, raw[key]);
          noteStorageResult(key, true);   // 원래 값이 다시 써졌다 → 경고 목록에서 뺀다
        } catch (e) {}
      });
      return { ok: false, error: 'write_failed' };
    }
    if (typeof _lastSetsCache !== 'undefined') _lastSetsCache = null;   // 최근 세트 캐시(js/domain.js)는 이름 기준
  }
  storage.set(KEYS.NAME_MIGRATION, { at: at, changed: res.changed });
  return { ok: true, changed: res.changed };
}

// 이름 정리 전 백업이 60일 지났으면 지운다. 반환: 지웠는가
function pruneBackupBeforeRename(nowMs) {
  var b = storage.get(KEYS.BACKUP_BEFORE_RENAME, null);
  if (!b) return false;
  var t = new Date(b.exportedAt).getTime();
  var now = (typeof nowMs === 'number') ? nowMs : Date.now();
  if (!isNaN(t) && now - t < BACKUP_BEFORE_RENAME_KEEP_DAYS * 86400000) return false;
  try { localStorage.removeItem(KEYS.BACKUP_BEFORE_RENAME); } catch (e) { return false; }
  return true;
}

// ═══════════════════════════════════════════════
// 데이터 백업 / 복원 (묶음1)
// "운동 데이터만" 백업: 임시 진행상태·파생 캐시는 제외.
// 새 폰에서 복원 가능한 JSON 포맷. REMAKE-PLAN.md 묶음1.
// ═══════════════════════════════════════════════
var BACKUP_VERSION = 1;

// 앱 표시 버전 — service-worker.js 의 CACHE_VERSION 과 항상 동일하게 맞춘다(배포 때 둘 다 올림).
// 더보기 화면 푸터에 노출 + "내 폰이 최신본인가?"를 눈으로 확인하는 단일 기준.
var APP_VERSION = 'v74';
// 백업에 담지 않는 키. 두 부류:
// (1) 로컬 전용·민감 → 복원해도 그대로 보존 (Claude 연결 코드·동기화 상태)
// (2) 임시 진행상태·파생 캐시 → 복원 시 정리 (옛 세션/캐시가 새 데이터와 충돌 방지)
// KEYS 에 없는 키(옛 버전이 쓰던 API 키·코치 대화·기억 노트·채팅 신호·AI 캐시)는 백업·복원 대상이 아니다 —
// 옛 백업 파일에 들어 있어도 sanitizeBackupData 가 알려진 키만 골라 담으므로 조용히 무시된다.
var BACKUP_LOCAL_ONLY_KEYS = [
  KEYS.SYNC_TOKEN,         // 연결 코드 — 새 브라우저에서 더보기 > Claude 연결에 다시 넣는다
  KEYS.CLAUDE_SYNC,        // 이 기기의 전송·가져오기 기록
  KEYS.WEEK_PLAN,          // 이번 주 계획 — 서버에서 다시 받는다
  KEYS.NEXT_WEEK_PLAN,     // 다음 주 계획 — 서버에서 다시 받는다
  KEYS.WEEK_EDITS,         // 주간 세션 손 편집
  KEYS.BACKUP_BEFORE_RENAME // 이름 정리 전 백업 — 파일에 또 담으면 크기가 두 배가 된다
];
var BACKUP_TRANSIENT_KEYS = [
  KEYS.ACTIVE_SESSION,     // 진행 중 세션
  KEYS.ACTIVE_CARDIO_RUN,  // 진행 중 유산소(러닝) 세션
  KEYS.REST_TIMER,
  KEYS.WORKOUT_WIZARD,
  KEYS.NAME_MIGRATION      // 복원하면 지운다 → 다음 시작 때 복원한 기록의 옛 이름도 정본으로
];
// 이 기기에서만 의미 있는 기록용 값 → 파일에 담지 않는다. 복원 시에는 "파일이 만들어진 시각"으로 다시 세팅.
var BACKUP_META_KEYS = [
  KEYS.LAST_BACKUP          // 마지막 백업 일시(기기별 메모)
];
var BACKUP_EXCLUDE_KEYS = BACKUP_LOCAL_ONLY_KEYS.concat(BACKUP_TRANSIENT_KEYS, BACKUP_META_KEYS);

// 이 일수 이상 백업을 안 했으면 더보기 화면에 부드러운 리마인더를 띄운다.
var BACKUP_REMINDER_DAYS = 30;

// 백업/복원 대상 키 목록 (KEYS 중 제외 목록에 없는 것) — 내보내기·덮어쓰기가 같은 목록을 쓴다.
function getBackupKeys() {
  return Object.keys(KEYS).map(function(k) { return KEYS[k]; }).filter(function(key) {
    return BACKUP_EXCLUDE_KEYS.indexOf(key) === -1;
  });
}

// 현재 저장소를 복원 가능한 백업 객체로 직렬화
function buildBackupObject() {
  var data = {};
  getBackupKeys().forEach(function(key) {
    var val = storage.get(key, undefined);
    if (val !== undefined && val !== null) data[key] = val;
  });
  return { app: 'fitness', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: data };
}

// 백업 파일에 무엇이 들어있는지 사람이 읽을 수 있게 요약 — 덮어쓰기 확인 창에 보여준다.
function summarizeBackup(parsed) {
  var d = (parsed && parsed.data) || {};
  function count(key) { return Array.isArray(d[key]) ? d[key].length : 0; }
  var oneRM = d[KEYS.ONE_RM_DATA];
  return {
    exportedAt: (parsed && typeof parsed.exportedAt === 'string') ? parsed.exportedAt : null,
    workouts: count(KEYS.WORKOUT_LOG),
    cardio: count(KEYS.CARDIO_LOG),
    body: count(KEYS.BODY_LOG),
    records: count(KEYS.PERSONAL_RECORDS),
    oneRM: (oneRM && typeof oneRM === 'object' && !Array.isArray(oneRM)) ? Object.keys(oneRM).length : 0
  };
}

// 백업 파일(문자열 또는 객체)을 "검사만" 한다 — 저장소는 건드리지 않음.
// 덮어쓰기 확인 창을 띄우기 전에 먼저 부르는 용도.
// 반환: { ok: true, backup, summary } 또는 { ok: false, error }. 절대 throw 하지 않음.
function parseBackupFile(input) {
  var parsed;
  try {
    parsed = typeof input === 'string' ? JSON.parse(input) : input;
  } catch (e) {
    return { ok: false, error: '파일 내용이 깨져 있어요.\n헬스앱에서 내보낸 .json 백업 파일이 맞는지 확인해 주세요.' };
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return { ok: false, error: '헬스앱 백업 파일이 아니에요.\n더보기 → 백업 내보내기로 만든 .json 파일을 골라 주세요.' };
  }
  if (parsed.app && parsed.app !== 'fitness') {
    return { ok: false, error: '헬스앱 백업 파일이 아니에요.\n다른 앱에서 만든 파일 같아요.' };
  }
  var version = Number(parsed.version);
  if (!version || version < 1) {
    return { ok: false, error: '백업 파일의 형식(버전)을 알 수 없어요.\n파일이 손상됐을 수 있어요.' };
  }
  if (version > BACKUP_VERSION) {
    return { ok: false, error: '이 백업 파일은 더 새로운 버전의 앱에서 만들었어요.\n앱을 최신으로 새로고침한 뒤 다시 시도해 주세요.' };
  }
  // 모양 확인 — 프로필은 객체, 기록들은 목록이어야 한다.
  // (엉뚱한 모양이 들어오면 복원 뒤 화면이 하얗게 뜨므로, 저장하기 전에 막는다.)
  var prof = parsed.data[KEYS.PROFILE];
  if (prof !== undefined && (prof === null || typeof prof !== 'object' || Array.isArray(prof))) {
    return { ok: false, error: '백업 파일의 프로필 정보가 손상됐어요.\n다른 백업 파일을 골라 주세요.' };
  }
  for (var i = 0; i < BACKUP_LIST_KEYS.length; i++) {
    var v = parsed.data[BACKUP_LIST_KEYS[i]];
    if (v !== undefined && v !== null && !Array.isArray(v)) {
      return { ok: false, error: '백업 파일의 기록 형식이 손상됐어요.\n다른 백업 파일을 골라 주세요.' };
    }
  }
  // 저장해도 안전한 형태로 미리 정리한다 → 확인 창에 보여줄 개수와 실제로 저장될 내용이 같아진다.
  var safeData = sanitizeBackupData(parsed.data);
  if (!backupHasRecords(safeData)) {
    // 덮어쓰기는 되돌릴 수 없으므로, 알맹이가 없는 파일로는 기존 기록을 지우지 않는다.
    return { ok: false, error: '복원할 기록이 없어요.\n백업 파일이 비어 있어요.' };
  }
  var safeBackup = { app: 'fitness', version: version, exportedAt: parsed.exportedAt, data: safeData };
  return { ok: true, backup: safeBackup, summary: summarizeBackup(safeBackup) };
}

// 백업에 담기는 "목록형" 키 (모양 검사·빈 파일 판단에 함께 쓴다)
var BACKUP_LIST_KEYS = [KEYS.WORKOUT_LOG, KEYS.CARDIO_LOG, KEYS.BODY_LOG, KEYS.PERSONAL_RECORDS,
                        KEYS.CONDITION_LOG];

// 파일 안의 값들을 저장해도 안전한 형태로 정리 (알려진 키만, 종류별 규칙 적용)
function sanitizeBackupData(raw) {
  var out = {};
  getBackupKeys().forEach(function(key) {
    var val = raw[key];
    if (val === undefined || val === null) return;
    if (key === KEYS.PROFILE) {
      var p = sanitizeRestoredProfile(val);
      if (p) out[key] = p;
      return;
    }
    var safe = sanitizeRestoredValue(val, 0);
    if (key === KEYS.ONE_RM_DATA) { out[key] = sanitizeRestoredOneRM(safe); return; }
    safe = sanitizeRestoredList(safe);
    // 체중 기록은 숫자가 없으면 그래프·통계 계산이 멈추므로 그런 줄은 버린다.
    if (key === KEYS.BODY_LOG && Array.isArray(safe)) {
      safe = safe.filter(function(entry) {
        return entry && typeof entry === 'object' && typeof entry.weight === 'number' && isFinite(entry.weight);
      });
    }
    out[key] = safe;
  });
  return out;
}

// 정리된 백업에 실제로 복원할 알맹이가 있는가 (빈 목록만 든 파일 = 없음)
function backupHasRecords(data) {
  if (!data) return false;
  var hasList = BACKUP_LIST_KEYS.some(function(key) {
    return Array.isArray(data[key]) && data[key].length > 0;
  });
  if (hasList) return true;
  var prof = data[KEYS.PROFILE];
  if (prof && typeof prof === 'object' && Object.keys(prof).length > 0) return true;
  var oneRM = data[KEYS.ONE_RM_DATA];
  return !!(oneRM && typeof oneRM === 'object' && Object.keys(oneRM).length > 0);
}

// 식별자(id·date)만 앱이 만드는 형식으로 제한한다.
// 이 값들은 화면의 onclick="openItemDetail('workout','<여기>')" 처럼 **속성 안**에 들어가는데,
// 남의 파일이 따옴표나 HTML 엔티티(&#39; 등)를 심으면 코드로 해석될 수 있기 때문.
// 앱이 만드는 id/날짜(d1, mem_demo1, 1749..., 2026-08-01)는 이 범위 안이라 정상 백업은 그대로 보존된다.
// 사용자가 쓴 글(기억 노트 등)은 건드리지 않는다 — 글자는 화면에서 escapeHtml 로 막는다.
function sanitizeIdentifier(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  return String(v).replace(/[^A-Za-z0-9_.:\-]/g, '').slice(0, 64);
}

// 복원 값의 "구조"만 손본다 — 글자 내용은 그대로 둔다(정상 백업이 글자 하나 안 바뀌고 돌아오도록).
// 프로토타입을 건드리는 위험한 키를 버리고, 비정상적으로 깊은 파일을 잘라낸다.
function sanitizeRestoredValue(v, depth) {
  depth = depth || 0;
  if (typeof v !== 'object' || v === null) return v;           // 문자열·숫자·불리언·null 은 그대로
  if (depth > 12) return Array.isArray(v) ? [] : {};           // 비정상적으로 깊은 파일 방어
  if (Array.isArray(v)) {
    return v.map(function(item) { return sanitizeRestoredValue(item, depth + 1); });
  }
  var out = {};
  Object.keys(v).forEach(function(k) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
    out[k] = sanitizeRestoredValue(v[k], depth + 1);
  });
  return out;
}

// 숫자로 계산에 쓰이는 칸 — 글자가 들어오면 화면이 통째로 멈춘다(예: weight.toFixed).
var NUMERIC_RECORD_FIELDS = ['weight', 'reps', 'sets', 'duration', 'bodyFat', 'exerciseCount',
                             'previousWeight', 'previousReps', 'totalDistKm', 'totalSec', 'rpe'];

// 기록 목록(운동·체중·기억 노트…)의 모양을 맞춘다: id·날짜는 안전한 형식으로, 숫자칸은 숫자로.
// 사용자가 쓴 글(text·메모 등)은 손대지 않는다 — 화면에서 escapeHtml 로 막는다.
function sanitizeRestoredList(list) {
  if (!Array.isArray(list)) return list;
  return list.map(function(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    ['id', 'startTime'].forEach(function(f) {
      if (item[f] !== undefined && item[f] !== null) item[f] = sanitizeIdentifier(item[f]);
    });
    // date 는 반드시 글자여야 한다 — 숫자(에폭 ms)가 들어오면 기록 탭 정렬(date.localeCompare)에서 멈춘다.
    if (item.date !== undefined && item.date !== null) item.date = String(sanitizeIdentifier(String(item.date)));
    NUMERIC_RECORD_FIELDS.forEach(function(f) {
      if (item[f] === undefined || item[f] === null || typeof item[f] === 'number') return;
      var n = Number(item[f]);
      item[f] = isFinite(n) ? n : null;
    });
    return item;
  });
}

// 1RM 표는 "종목명 → 무게(숫자)" 지도다. 무게 자리에 글자가 들어오면 화면에 그대로 찍히고
// 작업무게 계산(rm * 0.75)도 깨지므로, 숫자로 못 읽는 종목은 통째로 버린다.
function sanitizeRestoredOneRM(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  var out = {};
  Object.keys(map).forEach(function(name) {
    var n = Number(map[name]);
    if (isFinite(n) && n > 0) out[name] = n;
  });
  return out;
}

// 기본 프로필 "복사본" — 전역 DEFAULT_PROFILE 을 그대로 state 에 물리면 프로필 수정이
// 전역 기본값을 통째로 바꿔버린다(그 뒤로는 앱 어디서든 오염된 기본값을 쓰게 됨).
function cloneDefaultProfile() {
  var copy = {};
  Object.keys(DEFAULT_PROFILE).forEach(function(k) { copy[k] = DEFAULT_PROFILE[k]; });
  return copy;
}

// 프로필은 숫자 칸(나이·키·몸무게…)이 화면에 그대로 찍히므로 숫자로 못 읽는 값은 기본값으로 되돌린다.
function sanitizeRestoredProfile(profile) {
  var p = sanitizeRestoredValue(profile, 0);
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  Object.keys(DEFAULT_PROFILE).forEach(function(field) {
    if (typeof DEFAULT_PROFILE[field] !== 'number') return;
    if (p[field] === undefined || p[field] === null) return;   // 백업에 없던 칸은 그대로 — init() 이 채운다
    var n = Number(p[field]);
    p[field] = isFinite(n) ? n : DEFAULT_PROFILE[field];
  });
  return p;
}

// 백업 JSON(문자열 또는 객체)을 저장소로 복원. 알려진 키만, 민감키는 절대 복원 안 함.
// "덮어쓰기"이므로 백업에 없는 항목은 지운다 — 옛 기록이 섞여 남지 않도록.
// 저장이 하나라도 실패하면(저장공간 부족 등) 원래 값으로 되돌린다 — 반쪽 복원 상태를 만들지 않기 위해.
// 반환: { ok: true, summary } 또는 { ok: false, error }. 절대 throw 하지 않음.
function restoreFromBackup(input) {
  var checked = parseBackupFile(input);
  if (!checked.ok) return checked;
  var parsed = checked.backup;
  var keys = getBackupKeys();

  // 되돌리기용 스냅샷 (직렬화된 원본 문자열 그대로)
  var snapshot = {};
  try {
    keys.forEach(function(key) { snapshot[key] = localStorage.getItem(key); });
  } catch (e) {
    return { ok: false, error: '저장소를 읽지 못했어요.\n브라우저의 사이트 데이터 설정을 확인해 주세요.' };
  }
  // 되돌리기 — 한 곳이라도 못 되돌리면 false (사용자에게 사실대로 알리기 위해)
  function rollback() {
    var allBack = true;
    keys.forEach(function(key) {
      try {
        if (snapshot[key] === null || snapshot[key] === undefined) localStorage.removeItem(key);
        else localStorage.setItem(key, snapshot[key]);
        noteStorageResult(key, true);   // 원래 값이 다시 써졌다 → 경고 목록에서 뺀다
      } catch (e) { allBack = false; }
    });
    return allBack;
  }

  var failed = false;
  try {
    keys.forEach(function(key) {
      if (failed) return;
      var val = parsed.data[key];
      if (val === undefined) {
        // 백업에 없는 항목 → 지움(진짜 덮어쓰기). 단 프로필은 비워두면 안 된다 —
        // 저장된 프로필이 없으면 앱이 기본값을 물고 돌면서 나이·키·체중이 매번 초기화된다.
        if (key === KEYS.PROFILE) {
          if (!storage.set(key, cloneDefaultProfile())) failed = true;
          return;
        }
        localStorage.removeItem(key);
        return;
      }
      if (!storage.set(key, val)) failed = true;           // 저장 실패(용량 초과 등)
    });
    // 아래 두 플래그도 같은 실패 감시 안에서 쓴다 — 이것만 실패해도 복원은 반쪽이 된다.
    // 첫 실행 플래그: 없으면 다음 로드에서 데모 데이터가 복원한 기록 위에 다시 깔린다.
    if (!failed && !storage.set(KEYS.INITIALIZED, true)) failed = true;
    // 1RM을 실제로 복원했을 때만 '초기화됨' 플래그를 세운다 — 빈 표({})에 세우면
    // 다음 로드의 initializeOneRMData()가 기본 1RM(INITIAL_1RM)을 영영 못 심는다.
    if (!failed) {
      var restoredOneRM = parsed.data[KEYS.ONE_RM_DATA];
      if (restoredOneRM && Object.keys(restoredOneRM).length > 0) {
        if (!storage.set(KEYS.ONE_RM_INITIALIZED, true)) failed = true;
      } else {
        // 1RM이 비었는데 파일에 든 '초기화됨' 플래그가 남으면 기본 1RM이 영영 안 깔린다 → 지운다.
        try { localStorage.removeItem(KEYS.ONE_RM_INITIALIZED); } catch (e) {}
      }
    }
  } catch (e) {
    failed = true;
  }
  if (failed) {
    var restored = rollback();
    return { ok: false, error: restored
      ? '저장 공간이 부족해 복원을 끝내지 못했어요.\n원래 기록은 그대로 되돌려 놨어요. 저장 공간을 정리한 뒤 다시 시도해 주세요.'
      : '저장 공간이 부족해 복원을 끝내지 못했어요.\n일부 기록은 되돌리지도 못했어요. 저장 공간을 정리한 뒤 다시 복원해 주세요.' };
  }

  // 기존 임시 진행상태·파생 캐시 정리 (옛 세션/캐시가 새 데이터와 충돌하지 않도록).
  BACKUP_TRANSIENT_KEYS.forEach(function(key) {
    try { localStorage.removeItem(key); } catch (e) {}
  });
  // 마지막 백업 일시는 "파일이 만들어진 시각" 기준으로 다시 세팅 (새 폰에서도 백업 주기가 이어지도록)
  markBackupDone(parsed.exportedAt);
  return { ok: true, summary: checked.summary };
}

// 마지막 백업 일시 기록 (이 기기 전용 메모 — 백업 파일에는 안 담김)
function markBackupDone(atIso) {
  var t = atIso ? new Date(atIso).getTime() : NaN;
  var iso = isNaN(t) ? new Date().toISOString() : new Date(t).toISOString();
  storage.set(KEYS.LAST_BACKUP, { at: iso });
  return iso;
}

// 마지막 백업 상태 — 더보기 화면 표시 + 오래된 백업 리마인더 판단용.
// nowMs 를 넣어 기준 시각을 바꿀 수 있다(테스트용). 반환:
//   { at: ISO|null, daysSince: 숫자|null, never: 한 번도 안 함, stale: 리마인더 필요 }
function getBackupStatus(nowMs) {
  var rec = storage.get(KEYS.LAST_BACKUP, null);
  var at = (rec && typeof rec.at === 'string') ? rec.at : null;
  var t = at ? new Date(at).getTime() : NaN;
  if (!at || isNaN(t)) return { at: null, daysSince: null, never: true, stale: true };
  var now = (typeof nowMs === 'number') ? nowMs : Date.now();
  var days = Math.floor((now - t) / 86400000);
  if (days < 0) days = 0;   // 기기 시계가 뒤로 간 경우 방어
  return { at: at, daysSince: days, never: false, stale: days >= BACKUP_REMINDER_DAYS };
}

// ═══════════════════════════════════════════════
// 유틸
// ═══════════════════════════════════════════════
function getTodayStr() {
  return getDateStr(new Date());
}

// KST(UTC+9) 기준 YYYY-MM-DD 문자열 — 한국 자정 기준으로 날짜 갱신.
// UTC 기준 toISOString()을 그대로 쓰면 한국 자정~오전 9시 사이 작업이
// 전날로 기록되는 버그가 발생하므로 모든 date 필드는 이 함수 사용.
function getDateStr(d) {
  if (!d) d = new Date();
  var kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return kst.toISOString().split('T')[0];
}

// ── 주 계산 (KST 날짜 문자열끼리 · 기기 시간대 무관) — 주는 월요일 시작 ──
// 그 날짜가 속한 주의 월요일 'YYYY-MM-DD'. 일요일은 6일 전 월요일.
function getWeekStartStr(dateStr) {
  var t = Date.parse(String(dateStr) + 'T00:00:00Z');
  if (isNaN(t)) return dateStr;
  var dow = new Date(t).getUTCDay();              // 0=일 … 6=토
  var back = dow === 0 ? 6 : dow - 1;
  return new Date(t - back * 86400000).toISOString().split('T')[0];
}

// 'YYYY-MM-DD' + n일
function addDaysStr(dateStr, n) {
  var t = Date.parse(String(dateStr) + 'T00:00:00Z');
  if (isNaN(t)) return dateStr;
  return new Date(t + n * 86400000).toISOString().split('T')[0];
}

// 'YYYY-MM-DD' → '월' 같은 요일 한 글자
function weekdayKrOf(dateStr) {
  var t = Date.parse(String(dateStr) + 'T00:00:00Z');
  if (isNaN(t)) return '';
  return ['일', '월', '화', '수', '목', '금', '토'][new Date(t).getUTCDay()];
}

function fmtDate(d) {
  if (!d) d = new Date();
  var dt = new Date(d);
  return dt.getFullYear() + '.' + String(dt.getMonth()+1).padStart(2,'0') + '.' + String(dt.getDate()).padStart(2,'0');
}

function daysAgo(dateStr) {
  var d = new Date(dateStr);
  var t = new Date();
  t.setHours(0,0,0,0);
  d.setHours(0,0,0,0);
  var diff = Math.floor((t - d) / 86400000);
  if (diff === 0) return '오늘';
  if (diff === 1) return '어제';
  if (diff < 7) return diff + '일 전';
  if (diff < 30) return Math.floor(diff/7) + '주 전';
  return Math.floor(diff/30) + '개월 전';
}

function icon(name, size) {
  if (!size) size = 22;
  var svg = ICONS[name];
  return svg.replace('<svg ', '<svg width="' + size + '" height="' + size + '" ');
}

// 접이식 안내 — 화면에는 첫 줄(summary)만 두고, 나머지(detailHtml)는 ⓘ 를 눌렀을 때 편다.
// 네이티브 <details> 라 state·render() 를 거치지 않는다 → 펼쳐도 스크롤이 맨 위로 튀지 않는다.
// summary/detailHtml 은 **앱이 직접 쓴 고정 문구 전용**이다. 사용자·AI 문자열을 넣을 때는
// 부르는 쪽에서 escapeHtml 로 감싸 넣는다(여기서 이스케이프하면 <b> 같은 강조가 죽는다).
function noteBlock(summary, detailHtml) {
  return '<details class="note">' +
      '<summary>' + icon('info', 13) +
        '<span class="note-summary-text">' + summary + '</span>' +
        '<span class="note-caret">' + icon('chevron', 12) + '</span>' +
      '</summary>' +
      '<div class="note-body">' + detailHtml + '</div>' +
    '</details>';
}

// ═══════════════════════════════════════════════
// 상태
// ═══════════════════════════════════════════════
var state = {
  currentTab: 'home',
  profile: null,
  data: { workoutLog: [], cardioLog: [], personalRecords: [], bodyLog: [], conditionLog: [] },
  // 운동 세션 진행 중 상태
  activeSession: null,
  editingSet: null,
  exerciseMenuOpen: false,      // 종목 메뉴 시트 (교체·추가·건너뛰기)
  exerciseSwapOpen: false,      // 종목 고르기 시트 (교체·추가 공용)
  exercisePickerMode: 'swap',   // 그 시트가 지금 무슨 일을 하는지 — 'swap'=교체 / 'add'=다음에 추가
  setSchemeOpen: false,
  lastRecordOpen: false,  // 지난 기록 시트 (운동 중 종목 카드의 [지난 기록] 버튼)
  exerciseEdit: null,     // 종목 편집 시트 { scope:'preview'|'session', idx, name } — 두 화면이 같은 시트를 쓴다
  exercisePickerScope: 'session',  // 종목 고르기 시트가 지금 어느 화면의 종목을 가리키는가
  exercisePickerIdx: null,         // 미리보기일 때 그 index (세션은 currentExerciseIdx 를 본다)
  topSetSheet: null,      // 탑세트 무게 입력 시트 { weight, source } — 확인 전에는 세트를 안 바꾼다
  restTimer: null,
  completedSession: null,
  // 정리 스트레칭 가이드 (완료 화면 위 오버레이). 진행상태는 완료 화면과 같은 수명 — 저장하지 않는다.
  // 세션 시작 웜업은 activeSession.warmup 에 들어가 세션과 함께 저장된다.
  stretchGuide: null,
  // 더보기 화면 - 모달
  profileEditModalOpen: false,
  profileEdit: null,
  settings: { notifications: true, theme: 'dark', unit: 'kg' },
  // 1RM 리스트
  oneRMListOpen: false,
  // 운동 마법사 (새 구조)
  workoutWizardStep: 1,
  selectedBodyPart: null,
  generatedRoutine: null,
  // 이번 주 계획 (js/ai.js 가 받아 KEYS.WEEK_PLAN 에 둔다). 없으면 운동 탭은 기본 부위 카드.
  weekPlan: null,
  // 다음 주 계획 (js/ai.js 가 받아 KEYS.NEXT_WEEK_PLAN 에 둔다). 홈 「이번 주 계획」 카드 한 줄에만 쓴다.
  nextWeekPlan: null,
  workoutShowBasic: false,      // 계획이 있어도 기본 루틴(부위 카드)을 보는 중 — 저장 안 함
  // Claude 커넥터 (js/ai.js) — 오늘 받아 온, 아직 열지 않은 유산소. 저장하지 않는다(열 때마다 다시 받는다).
  claudeCardio: null,
  claudeSyncSheetOpen: false,   // 더보기 > Claude 연결 시트
  serverBackupSheet: null,      // 더보기 > 서버 백업에서 되살리기 목록 시트 (js/screen-more.js)
  claudeSyncInput: '',
  claudeSyncSendError: '',     // [지금 보내기] 실패 안내 (시트 안 한 줄)
  // 자극 근육 인체도 (js/bodymap.js)
  muscleMapZoom: null,        // 확대해서 보는 중인 종목명 (null=닫힘)
  // 기록 항목 상세 시트 (삭제용)
  itemDetailSheet: null,
  itemDeleteConfirming: false,  // 2단계 삭제 확인
  resetConfirming: false,  // 전체 초기화 2단계 확인
  // 뒤로가기 (묶음6-D) — 휘발(저장 안 함). 새로고침 시 history가 날아가므로 메모리에만 둔다.
  _navTabStack: ['home'],  // 탭 방문 순서(직전 탭으로 되돌리기용)
  _navExitArmed: false,    // 루트에서 '한 번 더 누르면 종료' 준비 상태
  // 시작한 지 6시간 넘은 진행 중 세션 — 복원하지 않고 여기 둔다(이어서 하기·저장하고 끝내기·버리기는 화면 몫)
  staleSession: null,
  // 저장 실패(storage.set) — 실패한 키 목록과 그 유무. noteStorageResult 가 채운다
  storageError: false,
  storageErrorKeys: []
};

// 받침 따라 조사를 고른다 — josa('해머 체스트 프레스', '을', '를') → '를'. 「을(를)」 같은 겹친 표기 대신 쓴다.
// 첫 인자가 '으로' 면 ㄹ 받침에는 '로'를 준다(「레그 컬로」). 끝 글자가 한글·숫자·영문이 아니면 받침 없는 쪽.
function josa(word, withBatchim, withoutBatchim) {
  var s = String(word === null || word === undefined ? '' : word).replace(/[\s"'\u201c\u201d\u2018\u2019)\]}.,·]+$/, '');
  var ch = s.charAt(s.length - 1);
  var code = ch ? ch.charCodeAt(0) : 0;
  var jong = 0;
  if (code >= 0xAC00 && code <= 0xD7A3) jong = (code - 0xAC00) % 28;
  else if (/[0-9]/.test(ch)) jong = ({ '0': 21, '1': 8, '3': 16, '6': 1, '7': 8, '8': 8 })[ch] || 0;
  else if (/[A-Za-z]/.test(ch)) jong = /[lL]/.test(ch) ? 8 : (/[mnMN]/.test(ch) ? 4 : 0);
  if (jong === 0) return withoutBatchim;
  if (withBatchim === '으로' && jong === 8) return withoutBatchim;
  return withBatchim;
}

// 토스트 아래 위치 — css/base.css .toast 의 bottom 과 같은 값, 토스트 두 줄 높이 어림.
var TOAST_BASE_BOTTOM = 100;
var TOAST_EST_HEIGHT = 64;

// 화면 아래쪽 주 동작 영역(data-toast-avoid)들의 위치 → 토스트 bottom(px). 비킬 필요가 없으면 null.
// rects: [{ top, bottom, height }] (getBoundingClientRect), viewportH: window.innerHeight.
// 기본 자리(아래에서 100px, 두 줄 높이)에 걸치는 영역만 본다 — 가장 높은 윗변보다 12px 위.
function toastBottomAvoiding(rects, viewportH) {
  if (!(viewportH > 0) || !Array.isArray(rects)) return null;
  var bandTop = viewportH - TOAST_BASE_BOTTOM - TOAST_EST_HEIGHT;
  var minTop = null;
  rects.forEach(function(r) {
    if (!r || !(r.height > 0)) return;                    // 숨은 영역(display:none)
    if (r.top >= viewportH || r.bottom <= bandTop) return; // 화면 밖이거나 기본 자리보다 위
    if (minTop === null || r.top < minTop) minTop = r.top;
  });
  if (minTop === null) return null;
  var gap = Math.max(TOAST_BASE_BOTTOM, viewportH - minTop + 12);
  return Math.min(gap, viewportH - 72);
}

// 간단한 토스트 함수 — 모양은 css/base.css .toast (빨강 면 글자는 --on-danger, 대비 4.5:1 이상)
// 시트·확인 창이 떠 있으면 화면 위쪽에 띄운다 — 아래에 띄우면 시트의 주 단추(저장)를 가린다.
// 아니면 화면 아래 주 동작 영역(data-toast-avoid — 미리보기 시작 단추 줄·운동 중 「지금 세트」 면·
// 유산소 시작 단추·스트레칭 진행 단추 줄)이 보일 때 그 윗변 12px 위로 올린다.
function showToast(message, isError) {
  var toast = document.createElement('div');
  var overSheet = !!(document.querySelector && document.querySelector('.sheet-overlay, .manual-input-overlay, .dlg-overlay, .mm-zoom-overlay'));
  toast.className = 'toast' + (isError ? ' toast-error' : '') + (overSheet ? ' toast-top' : '');
  toast.setAttribute('role', isError ? 'alert' : 'status');
  toast.textContent = message;
  var avoidEls = !overSheet && document.querySelectorAll ? document.querySelectorAll('[data-toast-avoid]') : null;
  if (avoidEls && avoidEls.length && typeof window !== 'undefined' && window.innerHeight) {
    var rects = [];
    for (var i = 0; i < avoidEls.length; i++) {
      if (avoidEls[i].getBoundingClientRect) rects.push(avoidEls[i].getBoundingClientRect());
    }
    var bottom = toastBottomAvoiding(rects, window.innerHeight);
    if (bottom !== null) toast.style.bottom = bottom + 'px';
  }
  document.body.appendChild(toast);
  setTimeout(function() {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(function() { toast.remove(); }, 300);
  }, 2200);
}

// 확인·안내 팝업 공용 틀 — 모양은 css/base.css .dlg-* (시안 A 알약 단추, 높이 48px)
function makeDialogShell() {
  var overlay = document.createElement('div');
  overlay.className = 'dlg-overlay';
  var card = document.createElement('div');
  card.className = 'dlg-card';
  card.setAttribute('role', 'alertdialog');
  card.setAttribute('aria-modal', 'true');
  overlay.appendChild(card);
  return { overlay: overlay, card: card };
}

// 앱 스타일 확인 팝업 (크롬 기본 confirm 대체 — 디자인 통일).
// onConfirm은 "확인" 버튼을 눌렀을 때만 호출. opts: { confirmLabel, cancelLabel, danger }
// 강조는 주 동작 1개만: 보통은 주황 면, 위험 동작(danger)은 빨강 글자·테두리.
function showConfirm(message, onConfirm, opts) {
  opts = opts || {};
  var shell = makeDialogShell();
  var overlay = shell.overlay, card = shell.card;

  var msg = document.createElement('p');
  msg.className = 'dlg-msg';
  msg.textContent = message;

  var btnRow = document.createElement('div');
  btnRow.className = 'dlg-actions';

  var cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn dlg-btn btn-quiet';
  cancelBtn.textContent = opts.cancelLabel || '취소';

  var okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'btn dlg-btn ' + (opts.danger ? 'dlg-btn-danger' : 'dlg-btn-main');
  okBtn.textContent = opts.confirmLabel || '확인';

  function close() { overlay.remove(); }
  cancelBtn.onclick = close;
  overlay.onclick = function(e) { if (e.target === overlay) close(); };
  okBtn.onclick = function() { close(); onConfirm(); };

  // 키보드: 확인 창으로 초점을 옮긴다(덮어쓰기 같은 위험한 확인은 취소에, 그 밖은 확인 단추에).
  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(okBtn);
  card.appendChild(msg);
  card.appendChild(btnRow);
  document.body.appendChild(overlay);
  try { (opts.danger ? cancelBtn : okBtn).focus(); } catch (e) {}
}

// 앱 스타일 안내 팝업 (버튼 1개 — 크롬 기본 alert 대체).
// 여러 줄 안내(\n)를 그대로 보여주므로 오류 안내처럼 설명이 필요한 곳에 쓴다.
function showAlert(message, opts) {
  opts = opts || {};
  var shell = makeDialogShell();
  var overlay = shell.overlay, card = shell.card;

  if (opts.title) {
    var title = document.createElement('p');
    title.className = 'dlg-title' + (opts.danger ? ' dlg-title-danger' : '');
    title.textContent = opts.title;
    card.appendChild(title);
  }

  var msg = document.createElement('p');
  msg.className = 'dlg-msg';
  msg.textContent = message;

  var okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'btn btn-block dlg-btn dlg-btn-main';
  okBtn.textContent = opts.confirmLabel || '확인';

  function close() { overlay.remove(); if (typeof opts.onClose === 'function') opts.onClose(); }
  okBtn.onclick = close;
  overlay.onclick = function(e) { if (e.target === overlay) close(); };

  card.appendChild(msg);
  card.appendChild(okBtn);
  document.body.appendChild(overlay);
  try { okBtn.focus(); } catch (e) {}
}

// HTML 이스케이프 (innerHTML/속성 값에 사용자·AI 텍스트 넣을 때)
// ⚠ onclick="fn('...')" 처럼 **JS 문자열** 자리에는 이것만으로 부족하다 —
//   &#39; 를 HTML 파서가 ' 로 되돌린 뒤 JS 가 읽으므로 문자열을 탈출할 수 있다.
//   그런 자리에는 sanitizeIdentifier 로 좁혀진 식별자만 넣거나(현재 코드가 그렇다),
//   자유 텍스트는 state 에 담고 핸들러에서 읽어라 (swapCurrentExercise 방식).
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// formatSetsSummary 글자 → 화면용 HTML. 「 / 」 로 나눈 무게 × 횟수 묶음마다 줄바꿈 없는 덩어리로 감싸
// 줄은 「 / 」 에서만 바뀐다(「35kg ×」·「10회」 가 두 줄로 갈라지지 않게). 글자 판 함수는 그대로 둔다.
function setsSummaryHtml(text) {
  var s = String(text == null ? '' : text);
  if (!s) return '';
  return s.split(' / ').map(function(part) {
    return '<span class="nowrap">' + escapeHtml(part) + '</span>';
  }).join(' / ');
}

// ═══════════════════════════════════════════════
// 기록 화면 - 데이터 계산 헬퍼
// ═══════════════════════════════════════════════

function getPeriodDays(period) {
  switch (period) {
    case '1week': return 7;
    case '1month': return 30;
    case '3month': return 90;
    case 'all': return 9999;
    default: return 30;
  }
}

// 기간 내 데이터 필터
function filterByPeriod(items, period, dateField) {
  if (period === 'all') return items;
  
  var days = getPeriodDays(period);
  var cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  cutoff.setHours(0, 0, 0, 0);
  
  return items.filter(function(item) {
    var d = new Date(item[dateField || 'date']);
    return d >= cutoff;
  });
}

// ═══════════════════════════════════════════════
// 초기화
// ═══════════════════════════════════════════════
function init() {
  var initialized = storage.get(KEYS.INITIALIZED);
  
  if (!initialized) {
    // 첫 실행 — 프로필 기본값만 둔다. 가짜 운동·체중·최고 기록은 넣지 않는다(빈 기록에서 시작).
    storage.set(KEYS.PROFILE, DEFAULT_PROFILE);
    storage.set(KEYS.INITIALIZED, true);
  }

  // 종목 이름 정리 — 기록을 state 로 읽기 전에, 한 번만 (완료 표시 KEYS.NAME_MIGRATION)
  migrateExerciseNames();
  pruneBackupBeforeRename();

  // 브라우저가 저장소를 마음대로 비우지 않게 요청(지원할 때만 · 결과는 기다리지 않는다)
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
      Promise.resolve(navigator.storage.persist()).catch(function() {});
    }
  } catch (e) {}

  // 저장된 프로필이 없으면 기본값을 "복사해서" 쓴다 — 전역 DEFAULT_PROFILE 을 그대로 물면
  // 프로필 수정이 전역 기본값을 오염시킨다.
  state.profile = storage.get(KEYS.PROFILE, null) || cloneDefaultProfile();
  state.data = {
    workoutLog: storage.get(KEYS.WORKOUT_LOG, []),
    cardioLog: storage.get(KEYS.CARDIO_LOG, []),
    personalRecords: storage.get(KEYS.PERSONAL_RECORDS, []),
    bodyLog: storage.get(KEYS.BODY_LOG, []),
    conditionLog: storage.get(KEYS.CONDITION_LOG, [])
  };

  // 이번 주 계획 — 이번 주(월요일 기준) 것이 아니면 버린다. 손 편집도 이번 주 것만 남긴다.
  var thisWeekStart = getWeekStartStr(getTodayStr());
  var savedWeek = storage.get(KEYS.WEEK_PLAN, null);
  if (savedWeek && typeof savedWeek === 'object' && savedWeek.weekStart === thisWeekStart && Array.isArray(savedWeek.sessions)) {
    state.weekPlan = savedWeek;
  } else {
    state.weekPlan = null;
    if (savedWeek) { try { localStorage.removeItem(KEYS.WEEK_PLAN); } catch (e) {} }
  }
  // 다음 주 계획 — 모양이 맞고 다음 주(이번 주 월요일 + 7일) 것이 아니면 버린다.
  var savedNextWeek = storage.get(KEYS.NEXT_WEEK_PLAN, null);
  if (claudeValidWeek(savedNextWeek) && savedNextWeek.weekStart === addDaysStr(thisWeekStart, 7)) {
    state.nextWeekPlan = savedNextWeek;
  } else {
    state.nextWeekPlan = null;
    if (savedNextWeek) { try { localStorage.removeItem(KEYS.NEXT_WEEK_PLAN); } catch (e) {} }
  }
  var weekEdits = storage.get(KEYS.WEEK_EDITS, null);
  if (weekEdits && typeof weekEdits === 'object') {
    var editsChanged = false;
    Object.keys(weekEdits).forEach(function(k) {
      if (k.split('|')[0] !== thisWeekStart) { delete weekEdits[k]; editsChanged = true; }
    });
    if (editsChanged) storage.set(KEYS.WEEK_EDITS, weekEdits);
  }

  // 설정 로드
  state.settings = storage.get(KEYS.SETTINGS, { notifications: true, theme: 'dark', unit: 'kg' });

  // 1RM 초기 데이터 로드 (첫 실행 시 INITIAL_1RM 자동 입력)
  initializeOneRMData();
  
  // (오늘의 추천 캐시·실패 잠금 복원은 2026-09-02 엔진 삭제와 함께 제거. 옛 localStorage 키는 무시된다.)

  // 사라진 세트법 이관 — **세션을 복원하기 전에** 해야 복원된 세션이 이관된 값을 들고 온다.
  migrateSetSchemeData();

  // 진행 중이던 운동 세션 복원 (백그라운드/새로고침에서 돌아왔을 때)
  var savedSession = storage.get(KEYS.ACTIVE_SESSION);
  // 시작한 지 6시간이 넘었으면 활성으로 올리지 않고 state.staleSession 에 둔다(방치 세션 — 11-10 PUSH 1427분).
  if (savedSession && savedSession.exercises && savedSession.startTime) {
    if (isStaleSession(savedSession, Date.now())) state.staleSession = savedSession;
    else state.activeSession = savedSession;
  }

  // 진행 중이던 운동 마법사 상태 복원 (운동 짜는 단계가 백그라운드 후에도 유지되도록)
  // 옛 버전이 저장한 3단계(AI 대화)·실패한 AI 루틴은 되살리지 않는다 — 그 화면이 없어졌다.
  var savedWizard = storage.get(KEYS.WORKOUT_WIZARD);
  if (savedWizard && savedWizard.workoutWizardStep === 2 &&
      savedWizard.generatedRoutine && !savedWizard.generatedRoutine.error &&
      Array.isArray(savedWizard.generatedRoutine.exercises)) {
    state.workoutWizardStep = 2;
    if (savedWizard.selectedBodyPart) state.selectedBodyPart = savedWizard.selectedBodyPart;
    state.generatedRoutine = savedWizard.generatedRoutine;
  }
  var savedRest = storage.get(KEYS.REST_TIMER);
  if (savedRest && savedRest.startTime && savedRest.duration) {
    var elapsedSec = Math.floor((Date.now() - savedRest.startTime) / 1000);
    if (elapsedSec < savedRest.duration) {
      state.restTimer = savedRest;
      startRestTimerTick();
    } else {
      // 자리비운 사이 휴식 시간 종료된 경우 정리
      storage.set(KEYS.REST_TIMER, null);
    }
  }

  // 진행 중이던 유산소(러닝) 세션 복원 — performance.now 는 세션 간 이어지지 않으므로,
  // 저장된 벽시계 시작시각(startedAtWall)으로 경과를 다시 계산하고 startPerf 를 지금 기준으로
  // 재설정해 이어간다. (관련 런타임 함수는 screens.js — init() 는 그 파일 끝에서 호출되므로 안전.)
  var savedCardio = storage.get(KEYS.ACTIVE_CARDIO_RUN);
  if (savedCardio && Array.isArray(savedCardio.segs) && savedCardio.segs.length &&
      typeof savedCardio.startedAtWall === 'number' && savedCardio.totalSec > 0 &&
      typeof ensureCardioState === 'function') {
    var elapsedC = (Date.now() - savedCardio.startedAtWall) / 1000;
    if (!(elapsedC >= 0)) elapsedC = 0;
    if (elapsedC > savedCardio.totalSec + 6 * 3600) {
      // 너무 오래된 세션(계획 시간 + 6시간 초과)은 버림(좀비 복원 방지)
      try { localStorage.removeItem(KEYS.ACTIVE_CARDIO_RUN); } catch (e) {}
    } else {
      var cst = ensureCardioState();
      cst.mode = (savedCardio.mode === 'walk') ? 'walk' : 'interval';   // 모드 먼저 복원(경사·예고·라벨이 여기 달림)
      var nowPerf = cardioNow();
      var lastIntEl = (typeof savedCardio.lastIntegrateElapsed === 'number') ? savedCardio.lastIntegrateElapsed : elapsedC;
      if (lastIntEl < 0) lastIntEl = 0;
      if (lastIntEl > elapsedC) lastIntEl = elapsedC;
      cst.run = {
        startPerf: nowPerf - elapsedC * 1000,                    // 지금 기준으로 경과를 이어붙임
        startedAtWall: savedCardio.startedAtWall,
        lastIntegratePerf: nowPerf - (elapsedC - lastIntEl) * 1000,
        lastIntegrateElapsed: lastIntEl,
        segs: savedCardio.segs,
        totalSec: savedCardio.totalSec,
        curIdx: (typeof savedCardio.curIdx === 'number') ? savedCardio.curIdx : 0,
        distanceKm: (typeof savedCardio.distanceKm === 'number') ? savedCardio.distanceKm : 0,
        soundOn: savedCardio.soundOn !== false,
        completed: !!savedCardio.completed,
        elapsedAtEnd: (typeof savedCardio.elapsedAtEnd === 'number') ? savedCardio.elapsedAtEnd : null,
        handrail: (savedCardio.handrail || null)
      };
      state.currentTab = 'running';
      if (savedCardio.phase === 'rpe') {
        // RPE 입력 중 회수됨 → 그대로 RPE 단계로 복원(런타임 없음, 사용자가 평가만 제출)
        cst.phase = 'rpe';
      } else if (elapsedC >= savedCardio.totalSec) {
        // 자리 비운 사이 계획 시간이 끝남 → 완주로 마무리하고 RPE 입력 단계로
        cst.phase = 'rpe';
        cardioIntegrate();                                       // 완주 지점(totalSec)까지 구간별 적분
        cst.run.completed = true;
        cst.run.elapsedAtEnd = savedCardio.totalSec;
        saveActiveCardio();                                      // rpe 스냅샷으로 갱신
      } else {
        // 아직 진행 중 → 경과분 즉시 반영 + 런타임 재가동해 이어서 실행
        cst.phase = 'running';
        cst.run.curIdx = cardioSegIndexAt(cst.run.segs, elapsedC);
        cardioIntegrate();                                       // 자리 비운 사이 경과분 구간별 적분
        cardioStartRuntime(elapsedC);
      }
    }
  }

  render();

  // Claude 커넥터 — 기록을 보내고 오늘 계획을 받아 온다(연결 코드가 없으면 아무것도 안 한다). js/ai.js
  if (typeof runClaudeSync === 'function') runClaudeSync();
}
