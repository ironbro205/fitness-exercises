// js/screen-cardio.js — 러닝 탭 · 유산소 미리보기 · 진행 · RPE
'use strict';
// ═══════════════════════════════════════════════
// 러닝(유산소) 화면 — 러닝머신 인터벌 유산소 (2단계)
//   흐름: 시간(분) 입력 → 규칙 기반 기본 구성 → 미리보기 → 시작
//        → 실행화면(정밀 타이머·소리 알림·속력 조정) → 종료 → RPE 입력 → saveCardioSession
//   ⓐ 시간 측정은 performance.now() 절대시각 기준(setInterval 드리프트 금지, 백그라운드 복귀 시 재동기화).
//   ⓑ 소리는 Web Audio 오실레이터(파일 없이). 구간 경계 3초 전 예고음 + 경계 전환음(올림/내림 톤 구분).
//   ⓒ 백그라운드(안드로이드): 무음 오디오 루프 + Wake Lock으로 화면 꺼짐/유튜브 중에도 소리 유지 시도(실패해도 안죽음).
// ═══════════════════════════════════════════════

// 런타임 핸들(직렬화 대상 아님 — 오디오 컨텍스트·타이머·웨이크락). state 밖 모듈 변수.
var cardioRuntime = { intervalId: null, audioCtx: null, keepAlive: null, scheduled: [], wakeLock: null, visHandler: null };

// 단조 증가 시계(performance.now 우선, 없으면 Date.now). start/elapsed 를 같은 시계로 통일.
function cardioNow() {
  return (typeof performance !== 'undefined' && performance && performance.now) ? performance.now() : Date.now();
}

// state.cardio 지연 초기화(core.js state 에 없으므로 여기서 안전하게 확보).
// mode: 'interval'(걷기·뛰기 인터벌 · 기본값) | 'walk'(경사 걷기). 기존 사용자 흐름이 바뀌지 않도록 기본은 interval.
function ensureCardioState() {
  if (!state.cardio) state.cardio = { mode: 'interval', phase: 'idle', inputMin: '', plan: null, run: null };
  if (!state.cardio.mode) state.cardio.mode = 'interval';        // 옛 저장분 복원 시 하위 호환
  return state.cardio;
}

// 현재 유산소 모드 — state 가 없거나 옛 데이터면 'interval'.
function cardioMode() {
  return (state.cardio && state.cardio.mode === 'walk') ? 'walk' : 'interval';
}

// 초 → "MM:SS"(1시간+면 "H:MM:SS")
function cardioFmtClock(totalSec) {
  totalSec = Math.max(0, Math.floor(totalSec || 0));
  var h = Math.floor(totalSec / 3600);
  var m = Math.floor((totalSec % 3600) / 60);
  var s = totalSec % 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}
// mode 를 넘기면 걷기(경사) 모드용 이름으로 바꿔 준다. 안 넘기면 기존(인터벌) 이름 그대로 — 하위 호환.
function cardioTypeLabel(type, mode) {
  if (mode === 'walk') {
    return type === 'warmup' ? '몸풀기' : type === 'cooldown' ? '정리' : '본 구간';
  }
  return type === 'run' ? '뛰기' : type === 'walk' ? '걷기' : type === 'warmup' ? '워밍업' : type === 'cooldown' ? '쿨다운' : '구간';
}
// 구간 요약 — 인터벌 계획은 "뛰기 1분 / 걷기 2분"이 6번 되풀이돼 17줄이 된다.
// 앞(워밍업)·뒤(쿨다운)를 떼고, 가운데가 같은 단위의 반복이면 접어서 돌려준다.
//   { head, unit, times, rest, tail }  — rest 는 반복이 끊긴 뒤 남은 구간(총 시간 맞추느라
//   마지막 걷기만 1분으로 잘리는 경우가 흔하다). 반복이 2회 미만이면 null → 접지 않고 그대로 편다.
// 순수 함수(입력 배열을 바꾸지 않는다).
function cardioPlanSummary(segments) {
  var segs = segments || [];
  if (segs.length < 6) return null;                       // 짧으면 접을 이득이 없다
  var keyOf = function(s) {
    return s.type + '|' + Math.round((s.endSec - s.startSec)) + '|' +
      (Number(s.speed) || 0).toFixed(1) + '|' + cardioFmtIncline(s.incline) + '|' + (s.label || '');
  };
  var headN = (segs[0] && segs[0].type === 'warmup') ? 1 : 0;
  var tailN = (segs[segs.length - 1] && segs[segs.length - 1].type === 'cooldown') ? 1 : 0;
  var mid = segs.slice(headN, segs.length - tailN);
  if (mid.length < 4) return null;

  // 단위 길이 u 를 앞에서부터 시험해, 앞쪽이 몇 번 온전히 되풀이되는지 센다.
  var best = null;
  for (var u = 1; u <= 4; u++) {
    if (mid.length < u * 2) break;
    var times = 1;
    while ((times + 1) * u <= mid.length) {
      var same = true;
      for (var i = 0; i < u; i++) {
        if (keyOf(mid[times * u + i]) !== keyOf(mid[i])) { same = false; break; }
      }
      if (!same) break;
      times++;
    }
    if (times >= 2 && (!best || times * u > best.times * best.u)) best = { u: u, times: times };
  }
  if (!best) return null;

  return {
    head: segs.slice(0, headN),
    unit: mid.slice(0, best.u),
    times: best.times,
    rest: mid.slice(best.u * best.times),
    tail: tailN ? segs.slice(segs.length - tailN) : []
  };
}

// 구간 이름: 걷기 모드는 계획이 준 label(몸풀기/준비 구간/본 구간/정리)을 우선 — 램프 구간을 구분해 보여주기 위함.
function cardioSegDisplayLabel(seg, mode) {
  if (!seg) return '';
  if (mode === 'walk') return seg.label || cardioTypeLabel(seg.type, 'walk');
  return cardioTypeLabel(seg.type);
}
// 경사 표시: 정수는 "8", 반 칸은 "8.5"
function cardioFmtIncline(v) {
  var n = Number(v);
  if (!isFinite(n) || n < 0) n = 0;
  return (n % 1 === 0) ? String(n) : n.toFixed(1);
}
// "경사 8% · 5.0km/h" — 경사와 속도는 항상 함께 말한다(§3-4: 하나만 말하면 나머지를 건드린다).
function cardioInclineLabel(seg) {
  if (!seg) return '';
  var spd = Number((seg.targetSpeed != null) ? seg.targetSpeed : seg.speed) || 0;
  return '경사 ' + cardioFmtIncline(seg.incline) + '% · ' + spd.toFixed(1) + 'km/h';
}
// 다음 구간 안내 문구 — "올리세요/내리세요"로 방향을 명시한다(§3-4).
function cardioInclineCue(cur, next) {
  if (!next) return '곧 완주';
  var ci = Number(cur && cur.incline) || 0;
  var ni = Number(next.incline) || 0;
  var spd = Number((next.targetSpeed != null) ? next.targetSpeed : next.speed) || 0;
  var dir = (ni > ci) ? '올리세요' : (ni < ci) ? '내리세요' : '유지';
  return '곧 경사 ' + cardioFmtIncline(ni) + '% · 속도 ' + spd.toFixed(1) + ' ' + dir;
}
// 본 구간에서 소리 없이 화면에만 띄우는 코칭 문구(§3-3). 진입 2분 뒤부터 5분마다 회전.
function cardioWalkTip(seg, elapsed) {
  if (!seg || seg.type !== 'walk') return '';
  if (typeof WALK_COACH_TIPS === 'undefined' || !WALK_COACH_TIPS.length) return '';
  var into = elapsed - seg.startSec;
  if (!(into >= 120)) return '';
  var i = Math.floor((into - 120) / 300) % WALK_COACH_TIPS.length;
  return WALK_COACH_TIPS[i];
}

// RUNNING 탭 아이콘 이름 — data.js 에 러닝 아이콘이 추가되면 자동 사용, 없으면 clock 로 안전 폴백
// (icon() 은 미등록 이름에서 예외를 던지므로 반드시 존재 확인 후 반환).
function cardioTabIconName() {
  var cand = ['running', 'run', 'runner', 'shoe', 'footsteps', 'sneaker', 'treadmill'];
  if (typeof ICONS !== 'undefined' && ICONS) {
    for (var i = 0; i < cand.length; i++) { if (ICONS[cand[i]]) return cand[i]; }
  }
  return 'clock';
}

// ── 구간 정규화 & 로컬 기본 구성 ─────────────────────────────
// 외부에서 받은 구간 계획을 안전한 구간 배열로 정규화(연속·정렬 보장, 속력 숫자화).
function cardioNormalizePlan(res, min, mode) {
  var isWalk = (mode === 'walk');
  var segsIn = (res && res.segments) ? res.segments : [];
  var segs = [];
  var cursor = 0;
  for (var i = 0; i < segsIn.length; i++) {
    var s = segsIn[i] || {};
    var type = (s.type === 'run' || s.type === 'walk' || s.type === 'warmup' || s.type === 'cooldown') ? s.type : 'walk';
    var start = (typeof s.startSec === 'number') ? s.startSec : cursor;
    var end = (typeof s.endSec === 'number') ? s.endSec : (start + 60);
    if (end <= start) end = start + 30;
    var speed = Number(s.speed);
    if (!isFinite(speed) || speed < 0) speed = isWalk ? WALK_PRESCRIPTION.speedDefault
      : (type === 'run' ? 8.0 : type === 'walk' ? 5.5 : type === 'warmup' ? 5.0 : 5.0);
    var seg = { startSec: Math.round(start), endSec: Math.round(end), type: type, speed: Math.round(speed * 10) / 10, label: s.label || cardioTypeLabel(type, mode) };
    if (isWalk) {
      // 경사는 화면 진입 직전에도 한 번 더 잘라낸다(상한 12% 절대 초과 금지 — §1-3).
      var inc = Number(s.incline);
      if (!isFinite(inc) || inc < 0) inc = 0;
      if (inc > WALK_PRESCRIPTION.inclineMax) inc = WALK_PRESCRIPTION.inclineMax;
      seg.incline = Math.round(inc * 2) / 2;
    }
    segs.push(seg);
    cursor = end;
  }
  // 정렬 후 0 부터 연속으로 재배치(겹침·구멍 제거) → 총시간 명확
  segs.sort(function(a, b) { return a.startSec - b.startSec; });
  var t = 0;
  for (var j = 0; j < segs.length; j++) {
    var dur = Math.max(5, segs[j].endSec - segs[j].startSec);
    segs[j].startSec = t; segs[j].endSec = t + dur; t += dur;
  }
  if (!segs.length) return isWalk ? buildFallbackWalk(min) : buildFallbackInterval(min);
  return {
    headline: res.headline || (Math.round(t / 60) + (isWalk ? '분 경사 걷기' : '분 인터벌')),
    totalSec: t, segments: segs, note: res.note || '', source: 'ai'
  };
}

// 로컬 보수적 구성 — cardio-research.md 첫 회 처방 기반.
// 워밍업 걷기 → [뛰기 1분 + 걷기 2분] 반복 → 쿨다운 걷기. 시간 짧으면 워밍업/쿨다운 압축(최소 2분).
function buildFallbackInterval(min) {
  var T = Math.max(5, Math.min(120, Math.round(min || 30)));
  var totalSec = T * 60;                                 // 항상 60의 배수(=30의 배수)
  function snap30(x) { return Math.round(x / 30) * 30; } // 30초 격자에 맞춤(구간 길이 30초 단위)
  var wu = Math.min(300, Math.max(120, snap30(totalSec * 0.2)));
  var cd = Math.min(300, Math.max(120, snap30(totalSec * 0.2)));
  if (wu + cd > totalSec - 60) { // 본 인터벌 최소 60초 확보
    wu = Math.max(60, snap30((totalSec - 60) / 2));
    cd = Math.max(60, totalSec - 60 - wu);
    if (wu + cd > totalSec) { wu = snap30(totalSec * 0.3); cd = totalSec - wu; }
  }
  var midSec = Math.max(0, totalSec - wu - cd);          // 30배수들의 차 → 30배수
  var segs = [];
  var t = 0;
  function push(type, dur, speed) { if (dur <= 0) return; segs.push({ startSec: t, endSec: t + dur, type: type, speed: speed, label: cardioTypeLabel(type) }); t += dur; }
  push('warmup', wu, 5.0);
  var remaining = midSec;
  // ★첫 회 기본 하한(사용자=중급): 뛰기 8.0, 걷기 회복 5.5, 워밍업·쿨다운 걷기 5.0. RUN/WALK 길이는 30초 배수.
  var RUN = 60, WALK = 120, RUNSPD = 8.0, WALKSPD = 5.5;
  while (remaining >= RUN + WALK) { push('run', RUN, RUNSPD); push('walk', WALK, WALKSPD); remaining -= (RUN + WALK); }
  if (remaining >= RUN) { push('run', RUN, RUNSPD); remaining -= RUN; if (remaining > 0) { push('walk', remaining, WALKSPD); remaining = 0; } }
  else if (remaining > 0) { push('walk', remaining, WALKSPD); remaining = 0; }
  push('cooldown', cd, 5.0);
  var tot = segs.length ? segs[segs.length - 1].endSec : totalSec;
  var note = '완주가 목표예요. 힘들면 속력을 낮추세요.';
  return { headline: '오늘 ' + T + '분, 몸풀기 → 걷기·뛰기 반복 → 정리', totalSec: tot, segments: segs, note: note, source: 'fallback' };
}

// 경사 걷기 로컬 구성 — §3-2 4구간 구조를 시간에 맞춰 스케일.
// 경사는 최근 걷기 기록에서 이어받고(하향 게이트 반영), 기록이 없으면 4%.
function buildFallbackWalk(min) {
  var asked = Math.max(5, Math.min(120, Math.round(min || 30)));
  // 본 구간 33분 상한(§4-1) → 세션 총시간은 45분까지. 더 길게 요청하면 잘리고, 그 사실을 note 로 알린다.
  var totalSec = cardioWalkClampTotalSec(asked * 60);
  var T = Math.round(totalSec / 60);
  var ctx = cardioWalkContext();
  var inc = ctx.anchorIncline;

  var segs = (cardioFitToTotal(buildWalkRawSegments(totalSec, inc), totalSec, {
    incline: true, inclineMax: ctx.cap,
    allowedTypes: CARDIO_WALK_ALLOWED_TYPES,                 // run 금지는 코드가 강제
    speedMin: WALK_PRESCRIPTION.speedMin, speedMax: WALK_PRESCRIPTION.speedMax
  }) || []).map(function(s) {
    return { startSec: s.startSec, endSec: s.endSec, type: s.type, speed: s.speed, incline: s.incline, label: s.label };
  });
  var tot = segs.length ? segs[segs.length - 1].endSec : totalSec;
  var note = '본 구간은 아무것도 바꾸지 않고 그대로 걸어요. 손잡이는 놓고(균형이 필요하면 손가락만 가볍게), ' +
    '"문장은 말할 수 있는데 노래는 안 되는" 정도로 유지하세요.';
  if (asked > T) note += ' 본 구간 상한(33분)에 맞춰 ' + T + '분으로 줄였어요. 더 채우고 싶으면 세션을 늘리지 말고 횟수를 늘리세요.';
  return {
    headline: '오늘 ' + T + '분 · 경사 ' + cardioFmtIncline(inc) + '% 정속 걷기',
    totalSec: tot, segments: segs, note: note, source: 'fallback'
  };
}

// ── 모드 전환(인터벌 ↔ 경사 걷기) ─────────────────────────────
window.setCardioMode = function(mode) {
  ensureCardioState();
  var c = state.cardio;
  var next = (mode === 'walk') ? 'walk' : 'interval';
  if (c.mode === next) return;
  if (c.phase === 'running' || c.phase === 'rpe') return;      // 진행 중엔 못 바꿈
  c.mode = next;
  c.plan = null; c.phase = 'idle';                             // 모드가 다르면 구성도 다르다 → 초기화
  render();
};

// ── 시간(분) 입력 → 구성 만들기 ─────────────────────────────
window.buildCardioPlan = function(explicitMin) {
  ensureCardioState();
  var c = state.cardio;
  var mode = cardioMode();
  var min = explicitMin;
  if (min == null) {
    var el = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('cardio-min-input') : null;
    min = el ? parseInt(el.value, 10) : NaN;
  }
  if (!min || isNaN(min) || min < 5) { showToast('5분 이상 입력해 주세요', true); return; }
  if (min > 120) min = 120;
  c.inputMin = min;
  c.plan = (mode === 'walk') ? buildFallbackWalk(min) : buildFallbackInterval(min);
  c.phase = 'preview';
  render();
};

// Claude 유산소 줄 → 모양만 맞춰(cardioNormalizePlan) 미리보기로. 이후 시작 흐름은 기존 그대로.
window.openClaudeCardio = function() {
  var plan = state.claudeCardio;
  if (!plan) return;
  ensureCardioState();
  var c = state.cardio;
  if (c.phase === 'running' || c.phase === 'rpe') return;
  var mode = (plan.mode === 'walk') ? 'walk' : 'interval';
  c.mode = mode;
  c.plan = cardioNormalizePlan(claudeCardioToPlanInput(plan), claudeCardioTotalMin(plan), mode);
  c.phase = 'preview';
  setClaudeSyncState({ lastImportedCardioId: plan.id });
  state.claudeCardio = null;
  render();
};

window.resetCardioPlan = function() {
  ensureCardioState();
  state.cardio.plan = null; state.cardio.phase = 'idle';
  render();
};

// ── 실행 시작 ─────────────────────────────
window.startCardio = function() {
  ensureCardioState();
  var c = state.cardio;
  if (!c.plan || !c.plan.segments || !c.plan.segments.length) { showToast('먼저 구성을 만들어 주세요', true); return; }
  if (state.activeSession) { showToast('웨이트 세션 중에는 시작할 수 없어요', true); return; }
  var mode = cardioMode();
  var segs = c.plan.segments.map(function(s) {
    return {
      type: s.type,
      targetSpeed: Number(s.speed) || 0,
      actualSpeed: Number(s.speed) || 0,   // 실제 속력 = 목표에서 시작, 구간별로 조정 가능
      incline: Math.max(0, Number(s.incline) || 0),   // 경사 % — 인터벌 모드는 항상 0(하위 호환)
      startSec: s.startSec, endSec: s.endSec,
      sec: Math.max(0, Math.round(s.endSec - s.startSec)),
      label: s.label || cardioTypeLabel(s.type, mode)
    };
  });
  var totalSec = segs.length ? segs[segs.length - 1].endSec : (c.plan.totalSec || 0);
  var now = cardioNow();
  c.run = {
    startPerf: now,               // 경과 기준(단조 시계)
    startedAtWall: Date.now(),    // 복원 기준 벽시계(performance.now 는 세션 간 이어지지 않음)
    lastIntegratePerf: now,       // 거리 적분 기준점(단조 시계)
    lastIntegrateElapsed: 0,      // 거리 적분 기준점(경과초) — 구간별 정확 적분·복원용
    segs: segs, totalSec: totalSec, curIdx: 0,
    distanceKm: 0, soundOn: true, completed: false, elapsedAtEnd: null,
    handrail: null                // 걷기 모드 종료 후 문항(§5-2) — 다음 세션 경사를 정하는 입력
  };
  c.phase = 'running';
  saveActiveCardio();             // 시작 즉시 저장(백그라운드 회수·새로고침에도 진행 유지)

  // 오디오·웨이크락·가시성핸들러·정밀타이머 기동. 사용자 탭 제스처(이 함수) 안이라 안드로이드에서 소리가 난다.
  cardioStartRuntime(0);
  render();
};

// 런타임(오디오·톤·웨이크락·가시성핸들러·정밀타이머) 기동 — 새 시작과 복원(이어하기) 공용.
// fromElapsed: 톤 예약 시작 기준 경과초(새 시작=0, 복원=현재 경과). 복원 경로는 사용자 제스처가 없어
// 오디오가 suspended 로 시작될 수 있으나, 이후 탭(속력조정)·가시성 복귀에서 resume 된다.
function cardioStartRuntime(fromElapsed) {
  fromElapsed = fromElapsed || 0;
  cardioStartAudio();
  cardioScheduleTones(fromElapsed);
  cardioRequestWakeLock();
  if (typeof document !== 'undefined' && document.addEventListener) {
    cardioRuntime.visHandler = function() {
      if (!(state.cardio && state.cardio.phase === 'running' && state.cardio.run)) return;
      var run = state.cardio.run;
      if (document.visibilityState !== 'visible') {
        // 백그라운드로 감 — 경과분 적분 후 최신 진행 저장(메모리 회수 대비)
        cardioIntegrate();
        saveActiveCardio();
        return;
      }
      // 복귀: 웨이크락 재획득 + 오디오 재개 + 경과분 정확 적분 + 현재 구간 재계산 + 톤 재예약 + 화면 재동기화
      cardioRequestWakeLock();
      if (cardioRuntime.audioCtx && cardioRuntime.audioCtx.resume) { try { cardioRuntime.audioCtx.resume(); } catch (e) {} }
      var el = (cardioNow() - run.startPerf) / 1000; if (el < 0) el = 0;
      cardioIntegrate();                             // 자리 비운 사이 경과분을 구간별 실제속력으로 정확히 적분
      if (el >= run.totalSec) { finishCardio(); return; }   // 자리 비운 사이 완주됨
      run.curIdx = cardioSegIndexAt(run.segs, el);   // 복귀 즉시 현재 구간 재계산(최대 250ms 스테일 표시 방지)
      cardioScheduleTones(el);
      cardioPaintDynamic(el);
      saveActiveCardio();
    };
    document.addEventListener('visibilitychange', cardioRuntime.visHandler);
  }
  cardioStartInterval();
}

// ── 정밀 타이머 ─────────────────────────────
function cardioStartInterval() {
  cardioClearInterval();
  if (typeof setInterval === 'undefined') return;
  cardioRuntime.intervalId = setInterval(cardioTick, 250);
}
function cardioClearInterval() {
  if (cardioRuntime.intervalId) { try { clearInterval(cardioRuntime.intervalId); } catch (e) {} cardioRuntime.intervalId = null; }
}
// 현재 시각 t(초)가 속한 구간 인덱스
function cardioSegIndexAt(segs, t) {
  for (var i = 0; i < segs.length; i++) { if (t < segs[i].endSec) return i; }
  return segs.length - 1;
}
// 이동거리 적분: 마지막 적분 지점(경과초)부터 현재 경과초까지를 "구간 경계로 쪼개어" 각 구간의
// 실제속력으로 더한다. 백그라운드로 여러 구간 경계를 지나 복귀해도(공백이 커도) 구간별 속력으로
// 정확히 적분된다(옛 버전은 공백 전체를 현재 한 구간 속력으로 곱해 과·과소 계상됐다).
// 매 틱·속력변경·구간전환·복귀·종료 시 호출. 경과는 performance.now 기준(startPerf)으로 계산.
function cardioIntegrate() {
  var run = state.cardio && state.cardio.run; if (!run) return;
  var now = cardioNow();
  var toEl = (now - run.startPerf) / 1000;
  if (toEl < 0) toEl = 0;
  if (toEl > run.totalSec) toEl = run.totalSec;
  var fromEl = (typeof run.lastIntegrateElapsed === 'number')
    ? run.lastIntegrateElapsed
    : ((run.lastIntegratePerf - run.startPerf) / 1000);
  if (!(fromEl >= 0)) fromEl = 0;
  if (toEl > fromEl) {
    var segs = run.segs;
    for (var i = 0; i < segs.length; i++) {
      var lo = Math.max(fromEl, segs[i].startSec);
      var hi = Math.min(toEl, segs[i].endSec);
      if (hi > lo) run.distanceKm += (segs[i].actualSpeed || 0) * (hi - lo) / 3600;
    }
  }
  run.lastIntegratePerf = now;
  run.lastIntegrateElapsed = toEl;
}
// 매 250ms: 경과를 performance.now 절대차로 재계산(드리프트 0). 화면은 부분 갱신(전체 render 아님).
function cardioTick() {
  if (!(state.cardio && state.cardio.phase === 'running' && state.cardio.run)) { cardioClearInterval(); return; }
  var run = state.cardio.run;
  var elapsed = (cardioNow() - run.startPerf) / 1000; if (elapsed < 0) elapsed = 0;
  cardioIntegrate();
  if (elapsed >= run.totalSec) { finishCardio(); return; }
  var idx = cardioSegIndexAt(run.segs, elapsed);
  var segChanged = (idx !== run.curIdx);
  if (segChanged) {
    run.curIdx = idx;
    if (typeof navigator !== 'undefined' && navigator.vibrate) { try { navigator.vibrate(120); } catch (e) {} }
  }
  cardioPaintDynamic(elapsed);
  // 진행 저장: 구간 전환 시 즉시, 그 외엔 ~3초마다(백그라운드 회수·새로고침 대비 · 저장 폭주 방지)
  var nowWall = Date.now();
  if (segChanged || !run._lastSaveWall || (nowWall - run._lastSaveWall) >= 3000) {
    run._lastSaveWall = nowWall;
    saveActiveCardio();
  }
}
// 실행화면의 동적 요소만 id 로 직접 갱신(전체 재렌더 없이 → 깜빡임·포커스 손실 방지).
function cardioPaintDynamic(elapsed) {
  if (typeof document === 'undefined' || !document.getElementById) return;
  var run = state.cardio && state.cardio.run; if (!run) return;
  var idx = run.curIdx;
  var seg = run.segs[idx]; if (!seg) return;
  var next = run.segs[idx + 1] || null;
  var mode = cardioMode();
  var isWalk = (mode === 'walk');
  function set(id, txt) { var el = document.getElementById(id); if (el) el.textContent = txt; }
  set('cardio-elapsed', cardioFmtClock(elapsed));
  set('cardio-seg-label', cardioSegDisplayLabel(seg, mode));
  set('cardio-seg-remain', '남은 ' + cardioFmtClock(Math.max(0, Math.ceil(seg.endSec - elapsed))));
  set('cardio-target', (seg.targetSpeed || 0).toFixed(1));
  set('cardio-actual', (seg.actualSpeed || 0).toFixed(1));
  set('cardio-dist', run.distanceKm.toFixed(2));
  set('cardio-segcount', (idx + 1) + ' / ' + run.segs.length);
  if (isWalk) {
    set('cardio-incline', cardioFmtIncline(seg.incline));
    set('cardio-next', next ? (cardioSegDisplayLabel(next, mode) + ' · ' + cardioInclineLabel(next)) : '마지막 구간');
    // 본 구간 코칭 문구(무음) — 소리는 "지금 뭘 바꿔야 한다"는 신호로만 아껴 쓴다(§3-4)
    var tipEl = document.getElementById('cardio-tip');
    if (tipEl) {
      var tip = cardioWalkTip(seg, elapsed);
      if (tip) { tipEl.style.display = ''; tipEl.textContent = tip; }
      else { tipEl.style.display = 'none'; tipEl.textContent = ''; }
    }
  } else {
    set('cardio-next', next ? (cardioTypeLabel(next.type) + ' ' + (next.targetSpeed || 0).toFixed(1) + ' km/h') : '마지막 구간');
  }
  var pf = document.getElementById('cardio-progress-fill');
  if (pf) { var pct = run.totalSec > 0 ? Math.min(100, (elapsed / run.totalSec) * 100) : 0; pf.style.width = pct.toFixed(1) + '%'; }
  var pc = document.getElementById('cardio-precue');
  if (pc) {
    // 걷기 모드는 10초 전 예고 — 콘솔까지 손을 뻗고 버튼을 누르고 경사 모터가 이동하는 시간이 필요하다(§7-4).
    var lead = isWalk ? WALK_PRESCRIPTION.precueSec : 3;
    var ttl = seg.endSec - elapsed;
    if (ttl > 0 && ttl <= lead) {
      pc.style.display = '';
      if (isWalk) {
        pc.textContent = cardioInclineCue(seg, next) + ' (' + Math.ceil(ttl) + ')';
      } else {
        pc.textContent = next ? ('곧 ' + cardioTypeLabel(next.type) + ' ' + (next.targetSpeed || 0).toFixed(1) + ' (' + Math.ceil(ttl) + ')') : ('곧 완주 (' + Math.ceil(ttl) + ')');
      }
    } else { pc.style.display = 'none'; pc.textContent = ''; }
  }
}

// 속력 −/+ 조정: 현재 구간의 실제속력 변경 → 그 값이 기록됨. 부분 갱신만.
window.adjustCardioSpeed = function(delta) {
  var run = state.cardio && state.cardio.run; if (!run) return;
  cardioIntegrate(); // 바뀌기 전 속력으로 지금까지 거리 적분
  var seg = run.segs[run.curIdx]; if (!seg) return;
  var v = (seg.actualSpeed || 0) + delta;
  if (v < 0.5) v = 0.5; if (v > 25) v = 25;
  seg.actualSpeed = Math.round(v * 10) / 10;
  if (typeof document !== 'undefined' && document.getElementById) {
    var el = document.getElementById('cardio-actual'); if (el) el.textContent = seg.actualSpeed.toFixed(1);
  }
  // 실제속력이 바뀌면 다가올 경계음(올림/내림 판정)이 달라지므로 재예약한다. 진행도 즉시 저장.
  if (cardioRuntime.audioCtx && cardioRuntime.audioCtx.resume) { try { cardioRuntime.audioCtx.resume(); } catch (e) {} }
  var elNow = (cardioNow() - run.startPerf) / 1000; if (elNow < 0) elNow = 0;
  cardioScheduleTones(elNow);
  saveActiveCardio();
};

// 소리 켜기/끄기
window.toggleCardioSound = function() {
  var run = state.cardio && state.cardio.run; if (!run) return;
  run.soundOn = !run.soundOn;
  if (run.soundOn) {
    if (cardioRuntime.audioCtx && cardioRuntime.audioCtx.resume) { try { cardioRuntime.audioCtx.resume(); } catch (e) {} }
    var el = (cardioNow() - run.startPerf) / 1000; if (el < 0) el = 0;
    cardioScheduleTones(el);
  } else {
    try { (cardioRuntime.scheduled || []).forEach(function(nd) { try { nd.stop(); } catch (e) {} }); } catch (e) {}
    cardioRuntime.scheduled = [];
  }
  render();
};

// ── Web Audio: 오실레이터 알림음(파일 없이) ─────────────────────────────
function cardioStartAudio() {
  if (typeof window === 'undefined') return;
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    var ctx = new AC();
    cardioRuntime.audioCtx = ctx;
    if (ctx.resume) { try { ctx.resume(); } catch (e) {} }
    // 무음 루프(1샘플) — 오디오 세션을 살려 백그라운드에서도 예약음이 울리도록 시도(안드로이드 베스트에포트).
    var buf = ctx.createBuffer(1, 1, 22050);
    var src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    var g = ctx.createGain(); g.gain.value = 0.0001;
    src.connect(g); g.connect(ctx.destination); src.start(0);
    cardioRuntime.keepAlive = src;
  } catch (e) { cardioRuntime.audioCtx = null; }
}
function cardioStopAudio() {
  try { (cardioRuntime.scheduled || []).forEach(function(n) { try { n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }); } catch (e) {}
  cardioRuntime.scheduled = [];
  if (cardioRuntime.keepAlive) { try { cardioRuntime.keepAlive.stop(); } catch (e) {} try { cardioRuntime.keepAlive.disconnect(); } catch (e) {} cardioRuntime.keepAlive = null; }
  if (cardioRuntime.audioCtx) { try { cardioRuntime.audioCtx.close(); } catch (e) {} cardioRuntime.audioCtx = null; }
}
// 톤 시퀀스 예약: kind = tick(예고 '따' 단음 — 전환 3·2·1초 전 매초) / up(전환 '딴!' 올림·높은 톤) /
//   down(전환 '딴!' 내림·낮은 톤) / finish(완주 상승 팡파레). 올림/내림은 마지막 '딴!'의 주파수로 구분.
function cardioSchedSeq(ctx, at, kind) {
  var seqs = {
    tick:   { freqs: [660],            dur: 0.16, gap: 0.00, gain: 0.20, type: 'sine' },     // 예고 '따'(단음, 확실히 들리게)
    up:     { freqs: [1046],           dur: 0.24, gap: 0.00, gain: 0.30, type: 'square' },   // '딴!' 올림 — 더 높고·길고·강하게
    down:   { freqs: [440],            dur: 0.24, gap: 0.00, gain: 0.30, type: 'square' },   // '딴!' 내림 — 더 낮고·길고·강하게
    finish: { freqs: [659, 880, 1175], dur: 0.18, gap: 0.03, gain: 0.28, type: 'triangle' }  // 완주 상승 팡파레
  };
  var spec = seqs[kind] || seqs.tick;
  var nodes = [];
  for (var i = 0; i < spec.freqs.length; i++) {
    var t0 = at + i * (spec.dur + spec.gap);
    try {
      var osc = ctx.createOscillator(); var g = ctx.createGain();
      osc.type = spec.type; osc.frequency.value = spec.freqs[i];
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(spec.gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + spec.dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + spec.dur + 0.02);
      nodes.push(osc);
    } catch (e) {}
  }
  return nodes;
}
function cardioPushTones(nodes) { if (nodes && nodes.length) cardioRuntime.scheduled = cardioRuntime.scheduled.concat(nodes); }
// fromElapsed(초) 이후의 모든 구간 경계에 대해 예고음(-3s)+전환음을 예약. 기존 예약은 취소 후 재예약(재개·무음전환 대응).
function cardioScheduleTones(fromElapsed) {
  try { (cardioRuntime.scheduled || []).forEach(function(n) { try { n.stop(); } catch (e) {} }); } catch (e) {}
  cardioRuntime.scheduled = [];
  var ctx = cardioRuntime.audioCtx;
  var run = state.cardio && state.cardio.run;
  if (!ctx || !run || !run.soundOn) return;
  var base = ctx.currentTime;
  var segs = run.segs;
  var isWalk = (cardioMode() === 'walk');
  // 걷기 모드는 경계 10초 전부터 예고한다 — 콘솔까지 손을 뻗고 버튼을 누르고 경사 모터가 이동하는 시간(§7-4).
  var lead = isWalk ? WALK_PRESCRIPTION.precueSec : 3;
  for (var i = 0; i < segs.length; i++) {
    var b = segs[i].endSec;              // 구간 경계(마지막은 완주 지점)
    if (b <= fromElapsed + 0.05) continue;
    var isFinal = (i === segs.length - 1);
    // 예고 '따' 3번(인터벌: 3·2·1초 전 / 걷기: 10·9·8초 전) — 놓치지 않게 연속으로.
    for (var k = lead; k >= lead - 2; k--) {
      if (k < 1) continue;
      var pt = b - k;
      if (pt > fromElapsed + 0.05) cardioPushTones(cardioSchedSeq(ctx, base + (pt - fromElapsed), 'tick'));
    }
    // 전환 순간 '딴!' — 더 높고 길게 강조. 올림/내림은 톤(주파수)으로 구분.
    if (isFinal) {
      cardioPushTones(cardioSchedSeq(ctx, base + (b - fromElapsed), 'finish'));
    } else {
      var harder;
      if (isWalk) {
        // 걷기 모드에서 강도를 정하는 축은 속력이 아니라 경사다. 같으면 속도로 판정.
        var ci = Number(segs[i].incline) || 0, ni = Number(segs[i + 1].incline) || 0;
        harder = (ni > ci) || (ni === ci && segs[i + 1].targetSpeed > segs[i].actualSpeed);
      } else {
        var cur = segs[i].actualSpeed, nxt = segs[i + 1].targetSpeed;
        harder = (nxt > cur) || (segs[i + 1].type === 'run' && segs[i].type !== 'run');
      }
      cardioPushTones(cardioSchedSeq(ctx, base + (b - fromElapsed), harder ? 'up' : 'down'));
    }
  }
}

// ── Wake Lock(화면 유지) ─────────────────────────────
function cardioRequestWakeLock() {
  try {
    if (typeof navigator !== 'undefined' && navigator.wakeLock && navigator.wakeLock.request) {
      navigator.wakeLock.request('screen').then(function(wl) { cardioRuntime.wakeLock = wl; }).catch(function() {});
    }
  } catch (e) {}
}
function cardioReleaseWakeLock() {
  try { if (cardioRuntime.wakeLock && cardioRuntime.wakeLock.release) cardioRuntime.wakeLock.release(); } catch (e) {}
  cardioRuntime.wakeLock = null;
}
// 세션 종료 시 모든 런타임 자원 정리.
// delayAudioMs > 0 이면 '오디오 정리'만 그만큼 미룬다(완주 팡파레가 끝까지 울리도록). 나머지(타이머·웨이크락·이벤트)는 즉시.
function teardownCardioRuntime(delayAudioMs) {
  cardioClearInterval();
  if (delayAudioMs > 0) {
    // 지연 중 새 세션이 시작될 수 있으니, 지금 오디오 노드/컨텍스트를 캡처해 그것만 뒤늦게 정리한다.
    var nodes = cardioRuntime.scheduled || [];
    var keepAlive = cardioRuntime.keepAlive;
    var ctx = cardioRuntime.audioCtx;
    cardioRuntime.scheduled = [];
    cardioRuntime.keepAlive = null;
    cardioRuntime.audioCtx = null;
    setTimeout(function() {
      try { nodes.forEach(function(n) { try { n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }); } catch (e) {}
      if (keepAlive) { try { keepAlive.stop(); } catch (e) {} try { keepAlive.disconnect(); } catch (e) {} }
      if (ctx) { try { ctx.close(); } catch (e) {} }
    }, delayAudioMs);
  } else {
    cardioStopAudio();
  }
  cardioReleaseWakeLock();
  if (cardioRuntime.visHandler && typeof document !== 'undefined' && document.removeEventListener) {
    try { document.removeEventListener('visibilitychange', cardioRuntime.visHandler); } catch (e) {}
  }
  cardioRuntime.visHandler = null;
}

// ── 종료(완주 / 중단) → RPE ─────────────────────────────
function finishCardio() {
  var run = state.cardio && state.cardio.run; if (!run) return;
  cardioIntegrate();
  run.completed = true; run.elapsedAtEnd = run.totalSec;
  teardownCardioRuntime(800);   // 완주 팡파레(약 0.6초)가 끝까지 울리도록 오디오 정리만 지연
  if (typeof navigator !== 'undefined' && navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch (e) {} }
  state.cardio.phase = 'rpe';
  saveActiveCardio();          // rpe 단계로 저장(RPE 입력 중 회수돼도 복원 가능)
  render();
}
// 화면 종료 버튼 / 폰 뒤로가기(fromBack) — 둘 다 확인 팝업(1단계 endSession 패턴, 앱 스타일).
window.stopCardio = function(fromBack) {
  var c0 = state.cardio; if (!c0 || !c0.run) return;
  showConfirm('운동을 종료할까요?', function() { applyStopCardio(); }, { confirmLabel: '종료' });
};

function applyStopCardio() {
  var c = state.cardio; var run = c && c.run; if (!run) return;
  cardioIntegrate();
  var elapsed = (cardioNow() - run.startPerf) / 1000; if (elapsed < 0) elapsed = 0; if (elapsed > run.totalSec) elapsed = run.totalSec;
  run.elapsedAtEnd = elapsed; run.completed = false;
  teardownCardioRuntime();
  // 시작 직후 실수 종료(거의 안 뛴 경우)는 저장 안 함
  if (elapsed < 20 && run.distanceKm < 0.02) {
    c.phase = 'idle'; c.run = null;
    try { localStorage.removeItem(KEYS.ACTIVE_CARDIO_RUN); } catch (e) {}   // 진행 저장 삭제
    render(); showToast('기록 없이 종료했어요');
    return;
  }
  c.phase = 'rpe';
  saveActiveCardio();          // rpe 단계로 저장(RPE 입력 중 회수 대비)
  render();
}
// 손잡이 문항(걷기 모드 전용, §5-2) — 이 한 문항이 다음 세션 경사를 정한다.
window.setCardioHandrail = function(v) {
  var run = state.cardio && state.cardio.run; if (!run) return;
  run.handrail = (v === 'none' || v === 'light' || v === 'hold_upright' || v === 'hold_lean') ? v : null;
  saveActiveCardio();          // RPE 입력 중 회수돼도 답이 남도록
  render();
};

// RPE(1~10 또는 null=건너뛰기) → 세션 저장(saveCardioSession) 후 초기화
window.submitCardioRpe = function(rpe) {
  var c = state.cardio; var run = c && c.run;
  if (!run) { if (c) { c.phase = 'idle'; } try { localStorage.removeItem(KEYS.ACTIVE_CARDIO_RUN); } catch (e) {} render(); return; }
  var mode = cardioMode();
  var endSec = (run.elapsedAtEnd != null) ? run.elapsedAtEnd : run.totalSec;
  // 실제 수행한 구간만 기록(중단 시 진행중 구간은 실제 경과분만)
  var outSegs = [];
  for (var i = 0; i < run.segs.length; i++) {
    var s = run.segs[i];
    if (s.startSec >= endSec - 0.5) break;
    var segEnd = Math.min(s.endSec, endSec);
    var sec = Math.max(0, Math.round(segEnd - s.startSec));
    if (sec <= 0) continue;
    outSegs.push({ type: s.type, targetSpeed: s.targetSpeed, actualSpeed: s.actualSpeed, incline: Number(s.incline) || 0, sec: sec });
  }
  if (!outSegs.length) outSegs = run.segs.map(function(s) { return { type: s.type, targetSpeed: s.targetSpeed, actualSpeed: s.actualSpeed, incline: Number(s.incline) || 0, sec: s.sec }; });
  var session = {
    id: 'cardio_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    date: getTodayStr(),
    mode: mode,                                   // 'interval' | 'walk' — 옛 기록엔 없으므로 읽는 쪽에서 폴백
    totalSec: Math.round(endSec),
    totalDistKm: Math.round(run.distanceKm * 100) / 100,
    segments: outSegs,
    completed: !!run.completed,
    rpe: (rpe == null ? null : rpe),
    handrail: (mode === 'walk') ? (run.handrail || null) : null
  };
  c.run = null; c.plan = null; c.phase = 'idle';
  try { localStorage.removeItem(KEYS.ACTIVE_CARDIO_RUN); } catch (e) {}   // 진행 저장 삭제(세션이 CARDIO_LOG 로 확정됨)
  // 러닝 탭은 없다 — 기록을 저장하면 운동 탭(유산소 하위 화면은 닫힘)으로 돌아간다.
  state.currentTab = 'workout';
  state.workoutCardioOpen = false;
  var saved = false;
  if (typeof window.saveCardioSession === 'function') { saved = window.saveCardioSession(session) !== false; } else { render(); }
  // 저장(storage.set) 결과를 보고 알린다 — 실패를 「저장 완료」로 덮지 않는다
  if (saved) showToast(session.completed ? '완주 · 유산소 기록 저장 완료' : '유산소 기록 저장 완료');
  else showToast('저장이 안 됐어요', true);
};

// ── 화면: 유산소(운동 탭 하위 — 모드 · 시간 · 구성 미리보기) ─────────────────────────────
function renderRunning() {
  ensureCardioState();
  var c = state.cardio;
  var mode = cardioMode();
  var isWalk = (mode === 'walk');

  // 모드 선택(§7-5) — 인터벌(걷기·뛰기) / 경사 걷기. 기본은 인터벌.
  function modeBtn(id, iconName, title, sub) {
    var on = (mode === id);
    return '<button class="cd-mode' + (on ? ' on' : '') + '" aria-pressed="' + on + '" onclick="setCardioMode(\'' + id + '\')">' +
        '<span class="cd-mode-ico">' + icon(iconName, 22) + '</span>' +
        '<span class="cd-mode-title">' + title + '</span>' +
        '<span class="cd-mode-sub">' + sub + '</span>' +
      '</button>';
  }
  var modeToggle =
    '<div class="cd-modes">' +
      modeBtn('interval', 'running', '인터벌', '걷기·뛰기 반복') +
      modeBtn('walk', 'treadmill', '경사 걷기', '정속, 무릎 편함') +
    '</div>';

  // 시간 입력 + 구성 단추 + 빠른 선택
  var quickChips = [15, 20, 30, 40, 50].map(function(m) {
    return '<button class="btn btn-quiet cd-chip num" onclick="buildCardioPlan(' + m + ')">' + m + '</button>';
  }).join('');
  var input =
    '<div class="card cd-card">' +
      '<p class="field-label" id="cardio-min-label">운동 시간</p>' +
      '<div class="cd-time-row">' +
        '<input id="cardio-min-input" aria-labelledby="cardio-min-label" class="cd-min-input num" type="number" inputmode="numeric" min="5" max="120" step="1" value="' + escapeHtml(c.inputMin || '') + '" onkeydown="if(event.key===\'Enter\')buildCardioPlan()" />' +
        '<span class="cd-unit">분</span>' +
        '<button class="btn btn-quiet cd-build" onclick="buildCardioPlan()">구성</button>' +
      '</div>' +
      '<div class="cd-chips">' + quickChips + '</div>' +
    '</div>';

  // 미리보기
  var mid = '';
  if (c.plan) {
    var plan = c.plan;
    var segRow = function(s) {
      var dur = s.endSec - s.startSec;
      var right = isWalk
        ? '<span class="cd-seg-r"><span class="cd-seg-v"><span class="num">' + cardioFmtIncline(s.incline) + '</span><span class="cd-u">%</span></span>' +
            '<span class="cd-seg-s"><span class="num">' + (Number(s.speed) || 0).toFixed(1) + '</span> km/h</span></span>'
        : '<span class="cd-seg-r"><span class="cd-seg-v"><span class="num">' + (Number(s.speed) || 0).toFixed(1) + '</span><span class="cd-u">km/h</span></span></span>';
      return '<div class="cd-seg">' +
          '<span class="cd-seg-l"><span class="cd-seg-name">' + escapeHtml(cardioSegDisplayLabel(s, mode)) + '</span>' +
            '<span class="cd-seg-s num">' + cardioFmtClock(dur) + '</span></span>' +
          right +
        '</div>';
    };
    var segList = plan.segments.map(segRow).join('');

    // 구간 요약 — 인터벌은 같은 조합이 6번 반복돼 17줄이 된다. 반복은 "× 6회" 한 번으로 접고,
    // 전체 목록은 '구간 자세히'에 넣는다. 규칙이 안 잡히면(속력이 매번 다르면) 접지 않고 그대로 편다.
    var summary = cardioPlanSummary(plan.segments);
    var segBlock;
    if (summary) {
      segBlock =
        summary.head.map(segRow).join('') +
        '<div class="cd-rep">' +
          '<p class="cd-rep-h">반복 × ' + summary.times + '회</p>' +
          '<div class="cd-rep-body">' + summary.unit.map(segRow).join('') + '</div>' +
        '</div>' +
        summary.rest.map(segRow).join('') +
        summary.tail.map(segRow).join('') +
        noteBlock('구간 자세히 (' + plan.segments.length + '개)', segList);
    } else {
      segBlock = segList;
    }
    mid =
      '<div class="card cd-card">' +
        '<div class="cd-plan-head">' +
          '<p class="cd-plan-k">오늘 구성</p>' +
          '<p class="cd-plan-total num">' + cardioFmtClock(plan.totalSec) + '</p>' +
        '</div>' +
        (plan.headline ? '<p class="cd-plan-title">' + escapeHtml(plan.headline) + '</p>' : '') +
        '<div class="cd-segs">' + segBlock + '</div>' +
        '<button class="btn btn-primary btn-block cd-start" data-toast-avoid onclick="startCardio()">시작' + icon('arrowRight', 20) + '</button>' +
        '<button class="btn btn-quiet btn-block cd-reset" onclick="resetCardioPlan()">다시 구성</button>' +
      '</div>';
  }

  // 최근 유산소 한 줄 — 걷기 모드에선 걷기 세션만 보여준다(모드가 섞이면 기준선이 헷갈린다)
  var all = (state.data && state.data.cardioLog) ? state.data.cardioLog : [];
  var pool = (isWalk ? cardioWalkSessions(all) : cardioIntervalSessions(all)).slice(0, 1);
  var last = pool.length ? pool[0] : null;
  var recent = last
    ? '<p class="cd-recent">최근 ' + last.date + ', ' + cardioFmtClock(last.totalSec || 0) +
      (isWalk ? (', 경사 ' + cardioFmtIncline(cardioWalkMainIncline(last)) + '%') : (', ' + ((last.totalDistKm || 0).toFixed(2)) + 'km')) +
      (last.completed ? ', 완주' : '') + '</p>'
    : '';

  // Claude 앱이 저장한 오늘 유산소 플랜이 있을 때만 한 줄. 누르면 미리보기로 들어간다.
  var claudeRow = state.claudeCardio
    ? '<div class="list cd-claude"><button class="li" onclick="openClaudeCardio()">' +
        '<span class="li-ico">' + icon('listChecks', 22) + '</span>' +
        '<span class="li-main"><span class="li-name">' + escapeHtml(claudeCardioRowText(state.claudeCardio)) + '</span></span>' +
        '<span class="li-chev">' + icon('chevron', 18) + '</span>' +
      '</button></div>'
    : '';

  return '' +
    '<div class="px-5 pt-12 pb-32 cd">' +
      '<button onclick="closeWorkoutCardio()" class="btn-icon cd-back" aria-label="운동 탭으로">' + icon('arrowLeft', 22) + '</button>' +
      '<h1 class="cd-h1">유산소</h1>' +
      claudeRow +
      modeToggle + input + mid + recent +
    '</div>';
}

// ── 화면: 실행 중(경과·목표속력 크게 + 보조 정보) ─────────────────────────────
function renderCardioSession() {
  var c = state.cardio; var run = c && c.run;
  if (!run) return '<div class="px-5 pt-12">세션 없음</div>';
  var elapsed = (cardioNow() - run.startPerf) / 1000; if (elapsed < 0) elapsed = 0; if (elapsed > run.totalSec) elapsed = run.totalSec;
  var idx = cardioSegIndexAt(run.segs, elapsed);
  var seg = run.segs[idx] || run.segs[run.segs.length - 1];
  var next = run.segs[idx + 1] || null;
  var progPct = run.totalSec > 0 ? Math.min(100, (elapsed / run.totalSec) * 100) : 0;
  var mode = cardioMode();
  var isWalk = (mode === 'walk');
  function stepBtn(delta, label) {
    return '<button class="btn btn-quiet cd-step" onclick="adjustCardioSpeed(' + delta + ')" aria-label="속도 ' + label + '">' + label + '</button>';
  }

  // 걷기 모드: 경사를 속도와 같은 크기로 나란히(§7-5 — 이 모드에서 경사가 속도보다 중요한 변수다).
  var numbers = isWalk
    ? ('<div class="card cd-card cd-pair">' +
        '<div class="cd-pair-cell">' +
          '<p class="cd-k">경사</p>' +
          '<p class="cd-big"><span id="cardio-incline" class="num cd-accent">' + cardioFmtIncline(seg.incline) + '</span><span class="cd-u">%</span></p>' +
        '</div>' +
        '<div class="cd-pair-cell">' +
          '<p class="cd-k">속도</p>' +
          '<p class="cd-big"><span id="cardio-actual" class="num">' + (seg.actualSpeed || 0).toFixed(1) + '</span><span class="cd-u">km/h</span></p>' +
        '</div>' +
        '<div class="cd-steps">' +
          stepBtn(-0.1, '−0.1') +
          '<p class="cd-target">목표 <span id="cardio-target" class="num">' + (seg.targetSpeed || 0).toFixed(1) + '</span> km/h</p>' +
          stepBtn(0.1, '+0.1') +
        '</div>' +
      '</div>' +
      '<div id="cardio-tip" class="cd-tip" style="display:none;"></div>')
    : ('<div class="card cd-card">' +
        '<div class="cd-row">' +
          '<p class="cd-k">목표 속력</p>' +
          '<p class="cd-mid"><span id="cardio-target" class="num cd-accent">' + (seg.targetSpeed || 0).toFixed(1) + '</span><span class="cd-u">km/h</span></p>' +
        '</div>' +
        '<div class="cd-steps">' +
          stepBtn(-0.5, '−0.5') +
          '<div class="cd-actual"><p class="cd-k">실제 속력</p>' +
            '<p class="cd-big"><span id="cardio-actual" class="num">' + (seg.actualSpeed || 0).toFixed(1) + '</span><span class="cd-u">km/h</span></p></div>' +
          stepBtn(0.5, '+0.5') +
        '</div>' +
        '<div class="cd-fine">' + stepBtn(-0.1, '−0.1') + stepBtn(0.1, '+0.1') + '</div>' +
      '</div>');

  return '' +
    // 머리 — 닫기 · 모드 · 소리
    '<div class="px-5 pt-12 cd cd-run">' +
      '<div class="cd-run-head">' +
        '<button class="btn-icon" onclick="stopCardio(false)" aria-label="운동 종료">' + icon('close', 22) + '</button>' +
        '<div class="cd-run-title"><b>' + (isWalk ? '경사 걷기' : '인터벌') + '</b><span>총 <span class="num">' + cardioFmtClock(run.totalSec) + '</span></span></div>' +
        '<button class="btn-icon' + (run.soundOn ? '' : ' cd-off') + '" onclick="toggleCardioSound()" aria-label="' + (run.soundOn ? '소리 끄기' : '소리 켜기') + '" aria-pressed="' + !!run.soundOn + '">' + icon('bell', 20) + '</button>' +
      '</div>' +
      '<div class="cd-progress"><div id="cardio-progress-fill" class="cd-progress-fill" style="width:' + progPct.toFixed(1) + '%"></div></div>' +

      // 현재 구간 · 남은 시간
      '<div class="cd-now">' +
        '<p id="cardio-seg-label" class="cd-seg-now">' + escapeHtml(cardioSegDisplayLabel(seg, mode)) + '</p>' +
        '<p id="cardio-seg-remain" class="cd-remain num">남은 ' + cardioFmtClock(Math.max(0, Math.ceil(seg.endSec - elapsed))) + '</p>' +
      '</div>' +

      // 경과 시간(히어로)
      '<div class="cd-hero">' +
        '<p class="cd-k">경과 시간</p>' +
        '<p id="cardio-elapsed" class="cd-elapsed num">' + cardioFmtClock(elapsed) + '</p>' +
      '</div>' +

      // 예고 배너
      '<div id="cardio-precue" class="cd-precue" style="display:none;"></div>' +

      numbers +

      // 보조 정보(거리 · 구간 · 다음)
      '<div class="list cd-info">' +
        '<div class="li li-static"><span class="li-main li-name cd-info-k">이동거리</span><span class="cd-info-v"><span id="cardio-dist" class="num">' + run.distanceKm.toFixed(2) + '</span> km</span></div>' +
        '<div class="li li-static"><span class="li-main li-name cd-info-k">구간</span><span id="cardio-segcount" class="cd-info-v num">' + (idx + 1) + ' / ' + run.segs.length + '</span></div>' +
        '<div class="li li-static"><span class="li-main li-name cd-info-k">다음 구간</span><span id="cardio-next" class="cd-info-v">' +
          (next ? (isWalk ? (escapeHtml(cardioSegDisplayLabel(next, mode)) + ' · ' + cardioInclineLabel(next))
                          : (cardioTypeLabel(next.type) + ' ' + (next.targetSpeed || 0).toFixed(1) + ' km/h'))
                : '마지막 구간') + '</span></div>' +
      '</div>' +

      '<button class="btn btn-quiet btn-block cd-stop" onclick="stopCardio(false)">운동 종료</button>' +
    '</div>';
}

// ── 화면: 종료 후 RPE 입력 ─────────────────────────────
function renderCardioRPE() {
  var c = state.cardio; var run = c && c.run;
  if (!run) return '<div class="px-5 pt-12">기록 없음</div>';
  var endSec = (run.elapsedAtEnd != null) ? run.elapsedAtEnd : run.totalSec;
  var completed = !!run.completed;
  var mode = cardioMode();
  var isWalk = (mode === 'walk');
  // 색은 세기를 뜻하지 않는다 — 전부 같은 면으로 두고, 고른 값만 강조색으로 바뀐다.
  var btns = '';
  for (var n = 1; n <= 10; n++) {
    var picked = (run.rpe === n);
    btns += '<button class="cd-rpe num' + (picked ? ' on' : '') + '" onclick="submitCardioRpe(' + n + ')" aria-label="RPE ' + n + '">' + n + '</button>';
  }

  // 걷기 모드 전용 손잡이 문항(§5-2 · §7-5) — 이 한 문항이 다음 세션 경사를 결정한다.
  var handrailCard = '';
  if (isWalk) {
    var opts = (typeof WALK_HANDRAIL_OPTIONS !== 'undefined') ? WALK_HANDRAIL_OPTIONS : [];
    var hbtns = opts.map(function(o) {
      var on = (run.handrail === o.value) || (run.handrail === 'hold' && o.value === 'hold_lean');
      return '<button class="cd-mode cd-hand' + (on ? ' on' : '') + '" aria-pressed="' + on + '" onclick="setCardioHandrail(\'' + o.value + '\')">' +
        '<span class="cd-mode-title">' + o.label + '</span>' +
        '<span class="cd-mode-sub">' + o.desc + '</span>' +
        '</button>';
    }).join('');
    handrailCard =
      '<div class="card cd-card">' +
        '<p class="cd-q">손잡이, 잡고 있었나요?</p>' +
        '<p class="cd-q-sub">잡고 뒤로 기대면 경사 10%가 5%가 돼요.</p>' +
        '<div class="cd-hands">' + hbtns + '</div>' +
      '</div>';
  }

  // 오늘 대략 소모 열량(걷기 모드) — ACSM 추정치라 "대략"으로만 표시한다(§7-8).
  var kcalLine = '';
  if (isWalk && typeof cardioWalkKcal === 'function') {
    var doneSegs = [];
    run.segs.forEach(function(s) {
      if (s.startSec >= endSec - 0.5) return;
      var sec = Math.max(0, Math.round(Math.min(s.endSec, endSec) - s.startSec));
      if (sec > 0) doneSegs.push({ sec: sec, actualSpeed: s.actualSpeed, incline: s.incline });
    });
    var kcal = cardioWalkKcal(doneSegs, cardioWalkBodyWeight());
    if (kcal > 0) kcalLine = '<p class="cd-done-sub">오늘 대략 <span class="num">' + kcal + '</span> kcal</p>';
  }

  return '' +
    '<div class="px-5 pt-12 pb-32 cd">' +
      '<div class="cd-done">' +
        '<span class="cd-done-ico">' + icon('check', 28) + '</span>' +
        '<h1 class="cd-h1">' + (completed ? '완주' : '중단') + '</h1>' +
        '<p class="cd-done-stat"><span class="num">' + cardioFmtClock(endSec) + '</span>, <span class="num">' + run.distanceKm.toFixed(2) + '</span>km</p>' +
        kcalLine +
        (isWalk ? '<p class="cd-done-sub">종아리 스트레칭 30초씩 2번 하고 가세요<br>(무릎 편 상태 / 굽힌 상태)</p>' : '') +
      '</div>' +

      handrailCard +

      '<div class="card cd-card">' +
        '<p class="cd-q">오늘 세션, 얼마나 힘들었나요?</p>' +
        '<div class="cd-rpes">' + btns + '</div>' +
        '<div class="cd-rpe-ends"><span>쉬움</span><span>한계</span></div>' +
        noteBlock('이 값이 다음 구성에 어떻게 쓰이나요?',
          isWalk
            ? '완주하고 RPE 6 이하면 다음엔 한 축만 조금 올려요.<br>순서는 시간 → 빈도 → 경사 → 속도. 허리·종아리 통증이 있으면 쉬세요.'
            : '뛰기가 7 이하로 완주했다면 다음 구성은 걷기가 조금 줄어들어요. 통증이 있으면 쉬세요.') +
        '<button class="btn btn-quiet btn-block cd-skip" onclick="submitCardioRpe(null)">평가 건너뛰기</button>' +
      '</div>' +
      (isWalk ? '<p class="cd-recent">디스크 증상은 몇 시간 뒤에 나올 수 있어요.<br>오늘 저녁까지 허리·다리 저림을 살피고 다음 세션을 정하세요.</p>' : '') +
    '</div>';
}

// ── 기록 탭용: 유산소 요약 카드 ─────────────────────────────
function cardioAvgRunSpeed(session) {
  var segs = (session && session.segments) ? session.segments : [];
  var tsec = 0, tdist = 0;
  segs.forEach(function(s) { if (s.type === 'run') { tsec += (s.sec || 0); tdist += (s.actualSpeed || 0) * (s.sec || 0); } });
  return tsec > 0 ? (tdist / tsec) : 0;
}
function cardioSummaryCardHtml(period) {
  var all = (state.data && state.data.cardioLog) ? state.data.cardioLog : [];
  if (!all.length) return '';
  var list = filterByPeriod(all, period);
  var sorted = list.slice().sort(function(a, b) { return String(a.date).localeCompare(String(b.date)); });
  var n = sorted.length;
  if (!n) return '';
  var totalKm = sorted.reduce(function(s, x) { return s + (x.totalDistKm || 0); }, 0);
  var totalMin = Math.round(sorted.reduce(function(s, x) { return s + (x.totalSec || 0); }, 0) / 60);
  var completedN = sorted.filter(function(x) { return x.completed; }).length;
  var walkN = sorted.filter(function(x) { return x.mode === 'walk'; }).length;
  var rpes = sorted.filter(function(x) { return typeof x.rpe === 'number'; }).map(function(x) { return x.rpe; });
  var avgRpe = rpes.length ? (rpes.reduce(function(s, x) { return s + x; }, 0) / rpes.length) : null;
  var recent = sorted.slice(-8);
  // ★막대는 "시간"으로 그린다. 두 모드가 한 로그에 섞이는데 거리로 그리면, 같은 30분이라도 경사 걷기(5km/h)가
  //   인터벌(8km/h)의 절반 높이로 보여 훈련이 후퇴한 것처럼 읽힌다 — 이 모드의 요지("같은 열량, 낮은 충격")와 정반대다.
  var maxSec = Math.max.apply(null, recent.map(function(x) { return x.totalSec || 0; }).concat([1]));
  var bars = recent.map(function(x, i) {
    var h = Math.max(6, Math.round(((x.totalSec || 0) / maxSec) * 70));
    var isLast = i === recent.length - 1;
    return '<div class="cd-sum-bar-cell"><div class="cd-sum-bar' + (isLast ? ' last' : '') + '" style="height:' + h + 'px;"></div></div>';
  }).join('');
  var rows = sorted.slice(-5).reverse().map(function(x) {
    // 옛 기록엔 mode 가 없다 → 'interval' 로 간주(하위 호환)
    var isWalkRow = (x.mode === 'walk');
    var runSpd = isWalkRow ? 0 : cardioAvgRunSpeed(x);
    var detail = isWalkRow ? ('경사 ' + cardioFmtIncline(cardioWalkMainIncline(x)) + '%') : (runSpd ? ('뛰기 ' + runSpd.toFixed(1)) : '');
    return '<div class="li li-static cd-sum-row">' +
        '<span class="li-main">' +
          '<span class="li-name"><span class="num">' + cardioFmtClock(x.totalSec || 0) + '</span>, <span class="num">' + ((x.totalDistKm || 0).toFixed(2)) + '</span>km</span>' +
          '<span class="li-sub">' + x.date + ', ' + (x.completed ? '완주' : '중단') + (typeof x.rpe === 'number' ? (', RPE ' + x.rpe) : '') + (detail ? ', ' + detail : '') + '</span>' +
        '</span>' +
        (isWalkRow ? '<span class="cd-sum-tag">경사 걷기</span>' : '') +
      '</div>';
  }).join('');
  function stat(v, k) { return '<div><p class="cd-sum-v num">' + v + '</p><p class="cd-sum-k">' + k + '</p></div>'; }
  return '<div class="card cd-sum">' +
      '<div class="cd-sum-head"><p class="cd-sum-title">유산소</p><p class="cd-sum-count"><span class="num">' + n + '</span>회</p></div>' +
      // 칸을 균등 격자로 — flex+gap 이면 라벨끼리 붙어 '총 분총 km완주'로 읽혔다.
      '<div class="cd-sum-grid" style="grid-template-columns: repeat(' + (avgRpe != null ? 4 : 3) + ', minmax(0, 1fr));">' +
        stat(totalMin, '총 분') + stat(totalKm.toFixed(1), '총 km') + stat(completedN, '완주') +
        (avgRpe != null ? stat(avgRpe.toFixed(1), '평균 RPE') : '') +
      '</div>' +
      (walkN ? noteBlock('경사 걷기 ' + walkN + '회 포함', '걷기는 같은 시간에 거리가 짧게 남아요(속도가 낮아서). 열량은 경사가 채워요.') : '') +
      (recent.length >= 2 ? '<p class="cd-sum-k cd-sum-trend">시간 추이</p><div class="cd-sum-bars">' + bars + '</div>' : '') +
      '<div class="cd-sum-rows">' + rows + '</div>' +
    '</div>';
}
