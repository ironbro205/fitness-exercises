// js/screen-mobility.js — 웜업 · 스트레칭 가이드
'use strict';
// ═══════════════════════════════════════════════
// 웜업 · 스트레칭 타이머 가이드 (부위별)
// 근거: docs/research/warmup-stretching.md §6-A(화면 흐름) · §6-D(타이머 UI) · §5-C(건너뛰기)
//
// 흐름:
//   운동 시작 → renderWarmupGuide()  → (완료·건너뛰기) → renderWorkoutSession()
//   운동 완료 → renderWorkoutComplete() → (선택) renderStretchGuide()
//
// ★카디오(러닝) 화면과 코드를 공유하지 않는다 (§6-D 권고).
//   카디오는 속력·거리·RPE가 얽혀 있어 일반화하면 양쪽 다 복잡해지고, 여기엔 카디오에 없는
//   "횟수 기반 구간"(타이머 대신 사용자 탭)과 "좌/우 분할 구간"이 있다. 패턴만 베끼고 구현은 따로 둔다.
//   시계 글자도 자기 것(mobilityFmtClock, m:ss)을 쓴다 — 휴식 화면 시안처럼 "0:30" 으로 읽히게.
//
// ★강제하지 않는다 (§5-C): 건너뛰기를 항상 노출하고, "짧게(3분) / 표준" 토글을 둔다.
//   시간이 없는 날은 일반 웜업 3분 + 램프업 세트만 해도 근거상 손해가 거의 없다.
// ═══════════════════════════════════════════════

// 런타임 핸들(직렬화 대상 아님) — 타이머·오디오·웨이크락. state 밖 모듈 변수.
var mobilityRuntime = { intervalId: null, audioCtx: null, wakeLock: null, wakeLockPending: false, lastCueSec: null };

// 지금 떠 있는 가이드를 돌려준다. { kind:'warmup'|'stretch', g:<진행상태> } | null
// render() 라우팅과 같은 우선순위(스트레칭이 위)를 쓴다.
function mobilityCurrent() {
  if (state.stretchGuide) return { kind: 'stretch', g: state.stretchGuide };
  var s = state.activeSession;
  if (s && s.warmup && !s.warmup.done) return { kind: 'warmup', g: s.warmup };
  return null;
}

// 진행상태의 구간 목록. keys 만 저장해 두고 화면에서 펼친다(저장 용량↓, 데이터 중복 없음).
function mobilitySegsOf(g) {
  return expandMobilitySegments((g && g.keys) || []);
}

// 진행상태 저장 — 웜업은 activeSession 안에 있으므로 세션과 함께 저장된다(§6-E: 백그라운드 복귀 시 유지).
// 스트레칭은 완료 화면과 같은 수명(메모리)이라 별도 저장하지 않는다 — completedSession 도 저장하지 않는다.
function mobilityPersist(kind) {
  if (kind === 'warmup') saveActiveSession();
}

// 세션 시작 시 웜업 계획을 붙인다. 기존 저장 세션에 warmup 이 없으면 웜업 화면을 띄우지 않는다(하위 호환).
function attachWarmupToSession(session) {
  if (!session) return;
  var plan = buildWarmupPlan(session.sessionType, session.exercises, { short: false });
  session.warmup = {
    keys: plan.keys,
    groups: plan.groups,
    omitted: plan.omitted,
    mode: 'standard',
    idx: 0,
    done: false,
    segEndsAt: null,
    soundOn: true
  };
}

// ── 타이머 ─────────────────────────────
// 기준 시계는 벽시계(Date.now)다. 카디오처럼 performance.now 를 쓰지 않는 이유:
// 구간이 20~180초로 짧아 드리프트가 무의미한 반면, 백그라운드 회수·새로고침 뒤에도 남는 값이어야
// 저장·복원이 한 줄로 끝나기 때문이다(segEndsAt 하나만 직렬화하면 된다).
function mobilityEnsureTicker() {
  var cur = mobilityCurrent();
  if (!cur) { mobilityStopRuntime(); return; }
  var segs = mobilitySegsOf(cur.g);
  var seg = segs[cur.g.idx];
  if (!seg) { mobilityStopRuntime(); return; }
  mobilityRequestWakeLock();
  // 횟수 구간은 사용자가 "완료"를 눌러야 넘어간다 — 셀 게 없으니 타이머를 돌리지 않는다(배터리).
  if (seg.mode !== 'time') { mobilityClearTicker(); return; }
  if (!cur.g.segEndsAt) {
    cur.g.segEndsAt = Date.now() + seg.sec * 1000;
    mobilityPersist(cur.kind);
  }
  if (mobilityRuntime.intervalId) return;
  if (typeof setInterval === 'undefined') return;
  mobilityRuntime.intervalId = setInterval(mobilityTick, 250);
}

function mobilityClearTicker() {
  if (mobilityRuntime.intervalId) { try { clearInterval(mobilityRuntime.intervalId); } catch (e) {} mobilityRuntime.intervalId = null; }
  mobilityRuntime.lastCueSec = null;
}

function mobilityStopRuntime() {
  mobilityClearTicker();
  mobilityReleaseWakeLock();
  if (mobilityRuntime.audioCtx) { try { mobilityRuntime.audioCtx.close(); } catch (e) {} mobilityRuntime.audioCtx = null; }
}

// 250ms 마다: 남은 시간을 벽시계 절대차로 다시 계산(드리프트 0) → 화면은 부분 갱신(전체 render 아님).
// 자리를 비운 사이 구간이 끝났으면 다음 구간을 처음부터 시작한다 — 안 하는 동안 시간이 흐른 걸
// "했다"고 치지 않기 위해서다.
function mobilityTick() {
  var cur = mobilityCurrent();
  if (!cur) { mobilityStopRuntime(); return; }
  var segs = mobilitySegsOf(cur.g);
  var seg = segs[cur.g.idx];
  if (!seg) { mobilityStopRuntime(); return; }
  if (seg.mode !== 'time') { mobilityPaintDynamic(seg, null); return; }
  if (!cur.g.segEndsAt) cur.g.segEndsAt = Date.now() + seg.sec * 1000;
  var remain = (cur.g.segEndsAt - Date.now()) / 1000;
  if (remain <= 0) { mobilityAdvance(true); return; }
  // 전환 3초 전 예고음(매초 1회) — 좌→우 전환처럼 "지금 바꿔야 하는" 순간을 놓치지 않게.
  var whole = Math.ceil(remain);
  if (whole <= 3 && mobilityRuntime.lastCueSec !== whole) {
    mobilityRuntime.lastCueSec = whole;
    if (cur.g.soundOn !== false) mobilityBeep('tick');
  }
  mobilityPaintDynamic(seg, remain);
}

// 동적 요소만 id 로 직접 갱신 (전체 재렌더 없이 → 깜빡임 방지)
// 링은 남은 양만큼 호를 그린다(휴식 화면 s4 와 같은 읽기 — 줄어드는 호 = 남은 시간).
function mobilityPaintDynamic(seg, remain) {
  if (typeof document === 'undefined' || !document.getElementById) return;
  var amountEl = document.getElementById('mob-amount');
  var ringEl = document.getElementById('mob-ring-fg');
  var cueEl = document.getElementById('mob-precue');
  var totalEl = document.getElementById('mob-total');
  if (remain === null) {
    if (cueEl) { cueEl.hidden = true; cueEl.textContent = ''; }
    if (totalEl) totalEl.hidden = false;
    return;
  }
  if (amountEl) amountEl.textContent = mobilityFmtClock(Math.max(0, Math.ceil(remain)));
  if (ringEl) {
    var leftRatio = seg.sec > 0 ? Math.min(1, Math.max(0, remain / seg.sec)) : 0;
    ringEl.setAttribute('stroke-dasharray', (leftRatio * MOBILITY_RING_C).toFixed(2) + ' ' + MOBILITY_RING_C.toFixed(2));
  }
  var cue = remain <= 3;
  if (cueEl) {
    cueEl.hidden = !cue;
    cueEl.textContent = cue ? (Math.ceil(remain) + '초 뒤 다음 동작') : '';
  }
  if (totalEl) totalEl.hidden = cue;
}

// 한 구간 진행. auto=true 면 타이머 만료(자동), false 면 사용자가 "완료"를 누른 것.
// expectedIdx: 그 버튼이 그려질 때의 구간 번호. 타이머가 자동으로 넘긴 직후 도착한 "늦은 탭"이
//   한 구간을 더 건너뛰지 않도록, 지금 구간과 다르면 무시한다(버튼 HTML에 번호를 박아 둔다).
// wholeDrill=true 면 같은 동작(좌·우 두 구간)을 통째로 넘긴다 — "건너뛰기"는 한쪽만 빼는 게 아니다.
function mobilityAdvance(auto, expectedIdx, wholeDrill) {
  var cur = mobilityCurrent();
  if (!cur) return;
  if (expectedIdx !== undefined && expectedIdx !== null && Number(expectedIdx) !== cur.g.idx) return;
  var segs = mobilitySegsOf(cur.g);
  var curKey = segs[cur.g.idx] && segs[cur.g.idx].key;
  var nextIdx = (cur.g.idx || 0) + 1;
  if (wholeDrill && curKey) {
    while (segs[nextIdx] && segs[nextIdx].key === curKey) nextIdx++;
  }
  cur.g.idx = nextIdx;
  cur.g.segEndsAt = null;
  mobilityRuntime.lastCueSec = null;
  if (cur.g.idx >= segs.length) { mobilityFinish(cur.kind); return; }
  var next = segs[cur.g.idx];
  if (next.mode === 'time') cur.g.segEndsAt = Date.now() + next.sec * 1000;
  if (cur.g.soundOn !== false) mobilityBeep(auto ? 'next' : 'tap');
  if (typeof navigator !== 'undefined' && navigator.vibrate) { try { navigator.vibrate(90); } catch (e) {} }
  mobilityPersist(cur.kind);
  render();
}

// 복원된 진행상태가 깨져 있으면(idx 가 범위 밖 · 사전에서 사라진 키) 조용히 정리한다.
// 안 하면 "가이드 없음"만 뜨고 본운동으로 나갈 버튼이 없어 사용자가 갇힌다.
// render() 맨 앞에서 부른다 — 여기서 render()를 다시 부르지 않으므로 재귀가 없다.
function mobilityRepairState() {
  var s = state.activeSession;
  if (s && s.warmup && !s.warmup.done) {
    if (!(s.warmup.idx >= 0)) s.warmup.idx = 0;
    var wsegs = expandMobilitySegments(s.warmup.keys);
    if (!wsegs.length || s.warmup.idx >= wsegs.length) {
      s.warmup.done = true;
      s.warmup.segEndsAt = null;
      saveActiveSession();
    }
  }
  var g = state.stretchGuide;
  if (g) {
    if (!(g.idx >= 0)) g.idx = 0;
    var ssegs = expandMobilitySegments(g.keys);
    if (!ssegs.length || g.idx >= ssegs.length) state.stretchGuide = null;
  }
}

// 가이드 종료 — 웜업은 본운동으로, 스트레칭은 완료 화면으로 돌아간다.
function mobilityFinish(kind) {
  mobilityStopRuntime();
  if (kind === 'warmup') {
    if (state.activeSession && state.activeSession.warmup) {
      state.activeSession.warmup.done = true;
      state.activeSession.warmup.segEndsAt = null;
      saveActiveSession();
    }
    render();
    showToast('웜업 완료 · 본운동 시작');
    return;
  }
  state.stretchGuide = null;
  render();
  showToast('정리 스트레칭 완료');
}

// ── 소리 (Web Audio, 파일 없이) ─────────────────────────────
// 카디오처럼 미리 예약하지 않고 필요한 순간에 바로 울린다 — 총 5~6분짜리 가이드라 사용자가
// 화면을 보고 있고, 예약 스케줄러까지 둘 만큼의 이득이 없다.
function mobilityBeep(kind) {
  if (typeof window === 'undefined') return;
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    if (!mobilityRuntime.audioCtx) mobilityRuntime.audioCtx = new AC();
    var ctx = mobilityRuntime.audioCtx;
    if (ctx.resume) { try { ctx.resume(); } catch (e) {} }
    var spec = kind === 'next' ? { freq: 1046, dur: 0.22, gain: 0.28, type: 'square' }
             : kind === 'tap'  ? { freq: 784,  dur: 0.10, gain: 0.18, type: 'sine' }
             :                   { freq: 660,  dur: 0.12, gain: 0.18, type: 'sine' };
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = spec.type;
    osc.frequency.value = spec.freq;
    g.gain.value = spec.gain;
    osc.connect(g); g.connect(ctx.destination);
    var t0 = ctx.currentTime;
    osc.start(t0);
    g.gain.setValueAtTime(spec.gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + spec.dur);
    osc.stop(t0 + spec.dur + 0.02);
  } catch (e) {}
}

// ── 화면 꺼짐 방지 (베스트에포트) ─────────────────────────────
// 30초 유지 동작 중 화면이 자면 남은 시간이 안 보인다. 실패해도 타이머는 벽시계 기준이라 문제없다.
function mobilityRequestWakeLock() {
  // render 마다 불리므로 이미 잡았거나 요청이 떠 있으면 겹쳐 부르지 않는다.
  if (mobilityRuntime.wakeLock || mobilityRuntime.wakeLockPending) return;
  if (typeof navigator === 'undefined' || !navigator.wakeLock || !navigator.wakeLock.request) return;
  try {
    mobilityRuntime.wakeLockPending = true;
    navigator.wakeLock.request('screen').then(function(lock) {
      mobilityRuntime.wakeLockPending = false;
      // 요청이 도는 사이 가이드를 나갔으면 바로 반납한다.
      if (!mobilityCurrent()) { if (lock && lock.release) { try { lock.release(); } catch (e) {} } return; }
      mobilityRuntime.wakeLock = lock;
      if (lock && lock.addEventListener) {
        lock.addEventListener('release', function() { mobilityRuntime.wakeLock = null; });
      }
    }).catch(function() { mobilityRuntime.wakeLockPending = false; });
  } catch (e) { mobilityRuntime.wakeLockPending = false; }
}
function mobilityReleaseWakeLock() {
  var lock = mobilityRuntime.wakeLock;
  mobilityRuntime.wakeLock = null;
  if (lock && lock.release) { try { lock.release(); } catch (e) {} }
}

// ── 핸들러 ─────────────────────────────

// "완료 ✓" — 횟수 구간을 사용자가 끝냈을 때, 또는 시간 구간을 먼저 끝내고 싶을 때. 한 구간만 넘어간다.
window.mobilityNext = function(expectedIdx) { mobilityAdvance(false, expectedIdx, false); };

// "건너뛰기" — 이 동작을 통째로 넘긴다(좌우로 쪼개진 동작이면 두 구간 모두).
window.mobilitySkipStep = function(expectedIdx) { mobilityAdvance(false, expectedIdx, true); };

// 가이드 전체 건너뛰기. 웜업은 본운동으로, 스트레칭은 완료 화면으로.
window.mobilitySkipAll = function() {
  var cur = mobilityCurrent();
  if (!cur) return;
  mobilityStopRuntime();
  if (cur.kind === 'warmup') {
    state.activeSession.warmup.done = true;
    state.activeSession.warmup.segEndsAt = null;
    saveActiveSession();
    render();
    return;
  }
  state.stretchGuide = null;
  render();
};

window.toggleMobilitySound = function() {
  var cur = mobilityCurrent();
  if (!cur) return;
  cur.g.soundOn = (cur.g.soundOn === false);
  mobilityPersist(cur.kind);
  render();
};

// 완료 화면 → 정리 스트레칭 시작
window.openStretchGuide = function() {
  var cs = state.completedSession;
  if (!cs) return;
  var plan = buildStretchPlan(cs.sessionType || null, cs.exercises);
  state.stretchGuide = {
    keys: plan.keys,
    groups: plan.groups,
    omitted: plan.omitted,
    idx: 0,
    segEndsAt: null,
    soundOn: true
  };
  render();
};

// 스트레칭 화면 닫기(완료 화면으로 돌아감) — 기록은 그대로다.
window.closeStretchGuide = function() {
  mobilityStopRuntime();
  state.stretchGuide = null;
  render();
};

// ── 화면 ─────────────────────────────

function renderWarmupGuide() { return buildMobilityGuideHtml('warmup'); }
function renderStretchGuide() { return buildMobilityGuideHtml('stretch'); }

// 시계 글자 m:ss — 구간이 3분 안쪽이라 시는 없다. 앞자리 0 을 붙이지 않는다("0:30", 시안 s4 와 같은 꼴).
function mobilityFmtClock(totalSec) {
  totalSec = Math.max(0, Math.floor(Number(totalSec) || 0));
  var m = Math.floor(totalSec / 60);
  var s = totalSec % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

// 큰 링 — 지름 220, 굵기 10. 둘레는 타이머가 호 길이를 계산할 때 같이 쓴다.
var MOBILITY_RING_R = 104;
var MOBILITY_RING_C = 2 * Math.PI * MOBILITY_RING_R;

// 설명 한 줄 — 왼쪽에 짧은 라벨(준비/동작/기준), 오른쪽에 문장. 값이 없으면 줄 자체를 그리지 않는다.
function mobilityStepLine(label, text) {
  if (!text) return '';
  return '<p class="mobility-step">' +
      '<span class="mobility-step-label">' + label + '</span>' +
      '<span class="mobility-step-text">' + escapeHtml(text) + '</span>' +
    '</p>';
}

// 두 화면은 같은 골격을 쓰고 문구만 다르다. (카디오와는 공유하지 않는다 — 위 주석 참조)
// 시안 A 휴식 화면(s4) 언어: 머리(닫기·제목·소리) → 동작 이름(주인공) → 큰 링 + 큰 숫자 →
// 준비·동작·기준 작은 목록 → 다음 동작 한 줄 → 아래 알약 단추 둘(이 동작 건너뛰기 · 완료).
// 강조색은 남은 시간(또는 횟수) 숫자와 그 링, 「완료」 단추뿐이다.
// 가이드 전체를 끝내는 길은 머리의 닫기 하나다(웜업은 본운동으로, 스트레칭은 완료 화면으로).
function buildMobilityGuideHtml(kind) {
  var cur = mobilityCurrent();
  if (!cur || cur.kind !== kind) return '<div class="px-5 pt-12">가이드 없음</div>';
  var g = cur.g;
  var segs = mobilitySegsOf(g);
  var seg = segs[g.idx];
  if (!seg) return '<div class="px-5 pt-12">가이드 없음</div>';
  var isWarmup = (kind === 'warmup');
  var next = segs[g.idx + 1] || null;
  var totalMin = Math.max(1, Math.round(mobilitySegmentsTotalSec(segs) / 60));
  var soundOff = (g.soundOn === false);

  // 시간 구간이면 남은 시간, 횟수 구간이면 횟수. 남은 시간·링은 타이머가 매 250ms 덮어쓴다.
  var isTime = (seg.mode === 'time');
  var remain = isTime ? Math.max(0, Math.ceil(((g.segEndsAt || (Date.now() + seg.sec * 1000)) - Date.now()) / 1000)) : 0;
  var leftRatio = isTime && seg.sec > 0 ? Math.min(1, Math.max(0, remain / seg.sec)) : 0;
  var ringLen = (leftRatio * MOBILITY_RING_C).toFixed(2);
  var ringC = MOBILITY_RING_C.toFixed(2);
  var size = 2 * MOBILITY_RING_R + 12;
  var mid = size / 2;

  var amountHtml = isTime
    ? '<span id="mob-amount" class="mobility-amount num">' + mobilityFmtClock(remain) + '</span>'
    : '<span class="mobility-amount num"><span id="mob-amount">' + seg.reps + '</span><small class="mobility-amount-unit">회</small></span>';
  var subHtml = isTime
    ? '<span id="mob-total">전체 <span class="num mobility-ring-total">' + mobilityFmtClock(seg.sec) + '</span></span>'
    : '<span id="mob-total">약 <span class="num mobility-ring-total">' + seg.sec + '</span>초</span>';

  // 동작별 짧은 주의만 남긴다 — 지금 하는 동작에서 다칠 수 있는 지점 하나. warn 색 + info 아이콘.
  var warnLine = seg.warn
    ? '<p class="mobility-warn">' + icon('info', 16) + '<span>' + escapeHtml(seg.warn) + '</span></p>'
    : '';
  var optionalTag = seg.optional ? '<span class="mobility-tag">선택</span>' : '';

  var closeAction = isWarmup ? 'mobilitySkipAll()' : 'closeStretchGuide()';
  var closeLabel = isWarmup ? '웜업 끝내고 운동 시작' : '스트레칭 끝내기';

  return '' +
    '<div class="mob-screen pt-12">' +
      // 머리 — 닫기 · 제목(n / N · 약 N분) · 소리
      '<header class="mob-head">' +
        '<button class="btn btn-icon mob-head-btn" onclick="' + closeAction + '" aria-label="' + closeLabel + '" title="' + closeLabel + '">' + icon('close', 22) + '</button>' +
        '<div class="mob-title">' +
          '<b>' + (isWarmup ? '오늘의 웜업' : '정리 스트레칭') + '</b>' +
          '<span><span class="num">' + (g.idx + 1) + ' / ' + segs.length + '</span> · 약 <span class="num">' + totalMin + '</span>분</span>' +
        '</div>' +
        '<button class="btn btn-icon mob-head-btn' + (soundOff ? ' is-off' : '') + '" onclick="toggleMobilitySound()" aria-pressed="' + (soundOff ? 'false' : 'true') + '" aria-label="' + (soundOff ? '소리 켜기' : '소리 끄기') + '" title="' + (soundOff ? '소리 켜기' : '소리 끄기') + '">' + icon('bell', 22) + '</button>' +
      '</header>' +

      '<div class="mob-body">' +
        // 동작 이름이 주인공
        '<h1 class="mobility-name">' + escapeHtml(mobilitySegmentLabel(seg)) + optionalTag + '</h1>' +

        // 큰 링 + 큰 숫자. 횟수 구간은 셀 시간이 없어 호 없이 바탕 링만 둔다.
        '<div class="mobility-ring" style="width:' + size + 'px;height:' + size + 'px;">' +
          '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true" focusable="false">' +
            '<g transform="rotate(-90 ' + mid + ' ' + mid + ')">' +
              '<circle class="mobility-ring-bg" cx="' + mid + '" cy="' + mid + '" r="' + MOBILITY_RING_R + '" stroke-width="10" fill="none"/>' +
              (isTime
                ? '<circle id="mob-ring-fg" class="mobility-ring-fg" cx="' + mid + '" cy="' + mid + '" r="' + MOBILITY_RING_R + '" stroke-width="10" fill="none" stroke-linecap="round" stroke-dasharray="' + ringLen + ' ' + ringC + '"/>'
                : '') +
            '</g>' +
          '</svg>' +
          '<div class="mobility-ring-center">' +
            amountHtml +
            '<span class="mobility-ring-sub">' + subHtml +
              '<span id="mob-precue" class="mobility-precue" aria-live="polite" hidden></span>' +
            '</span>' +
          '</div>' +
        '</div>' +

        // 자세 지시(준비 → 동작 → 기준) — 작은 목록
        '<div class="mobility-steps">' +
          mobilityStepLine('준비', seg.prep) +
          mobilityStepLine('동작', seg.cue) +
          mobilityStepLine('기준', seg.std) +
          warnLine +
        '</div>' +

        // 다음 구간 예고
        '<p class="mobility-next">' +
          '<span class="mobility-next-k">다음</span>' +
          (next
            ? '<span class="mobility-next-v">' + escapeHtml(mobilitySegmentLabel(next)) + '</span><span class="mobility-next-amt num">' + escapeHtml(mobilitySegmentAmount(next)) + '</span>'
            : '<span class="mobility-next-v">' + (isWarmup ? '본운동 시작' : '마지막 동작') + '</span>') +
        '</p>' +
      '</div>' +

      // 진행 단추 — 화면 아래에 붙어 설명이 길어도 항상 손이 닿는다(sticky).
      // 단추에 지금 구간 번호를 박아 둔다 — 타이머가 자동으로 넘긴 직후 도착한 늦은 탭을 무시하기 위해서다.
      '<div class="mobility-actions" data-toast-avoid>' +
        '<button class="btn mobility-skip" onclick="mobilitySkipStep(' + g.idx + ')">이 동작 건너뛰기</button>' +
        '<button class="btn btn-primary mobility-done" onclick="mobilityNext(' + g.idx + ')">완료</button>' +
      '</div>' +
    '</div>';
}
