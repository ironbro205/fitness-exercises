// js/screen-home.js — 홈 탭 (시안 A s1: 날짜 · 이번 주 n/N + 링 · 다음 세션 · 메모 · 부위별 세트 · 최근 최고 기록)
'use strict';
// ═══════════════════════════════════════════════
// 홈 화면 렌더
// ═══════════════════════════════════════════════
function renderHome() {
  var today = getTodayStr();
  var idleMsg = getIdleComebackMessage(state.data.workoutLog, today);
  return '' +
    '<div class="px-5 pt-12 pb-32 home">' +
      homeStorageWarnHtml() +
      '<h1 class="home-date">' + homeDateLabel(today) + '</h1>' +
      homeWeekPlanCardHtml(idleMsg) +
      homeMemoHtml() +
      homePartsCardHtml() +
      homeBestLineHtml() +
    '</div>';
}

// 'YYYY-MM-DD'(KST) → '12월 2일 수요일'
function homeDateLabel(dateStr) {
  var p = String(dateStr).split('-');
  return Number(p[1]) + '월 ' + Number(p[2]) + '일 ' + weekdayKrOf(dateStr) + '요일';
}

// 저장 실패(core 의 state.storageError) — 홈 맨 위 경고 한 줄.
function homeStorageWarnHtml() {
  if (!state.storageError) return '';
  return '<div class="warn-line home-warn" role="alert">' +
      icon('info', 18) +
      '<span>저장이 안 됐어요. 백업 파일을 내려받아 주세요</span>' +
      '<button class="btn btn-quiet" onclick="downloadSessionBackup()">내려받기</button>' +   // 저장소가 아니라 메모리 기록으로(js/screen-session.js)
    '</div>';
}

// 이번 주 n/N 링 — 세션 수만큼 칸을 나누고 끝낸 칸만 강조색.
function homeWeekRingSvg(done, total) {
  var r = 44;
  var c = 2 * Math.PI * r;
  var n = Math.max(1, total);
  var gap = n > 1 ? 8 : 0;
  var seg = c / n - gap;
  function f(x) { return (Math.round(x * 100) / 100).toString(); }
  var base = '<circle cx="52" cy="52" r="' + r + '" stroke="var(--surface-2)" stroke-width="10" fill="none" stroke-dasharray="' + f(seg) + ' ' + f(gap) + '" stroke-dashoffset="' + f(-gap / 2) + '"/>';
  var fg = '';
  var k = Math.min(done, n);
  if (k > 0) {
    var parts = [];
    for (var i = 0; i < k; i++) parts.push(f(seg), f(gap));
    parts[parts.length - 1] = f(c - k * seg - (k - 1) * gap);
    if (k === n) parts[parts.length - 1] = f(gap);
    fg = '<circle cx="52" cy="52" r="' + r + '" stroke="var(--accent)" stroke-width="10" fill="none" stroke-dasharray="' + parts.join(' ') + '" stroke-dashoffset="' + f(-gap / 2) + '"/>';
  }
  return '<svg class="home-ring" width="104" height="104" viewBox="0 0 104 104" role="img" aria-label="이번 주 ' + total + '번 중 ' + done + '번 끝">' +
      '<g transform="rotate(-90 52 52)">' + base + fg + '</g>' +
    '</svg>';
}

// 홈 「이번 주」 카드. idleMsg = getIdleComebackMessage 결과(없으면 null).
// 계획이 있으면 n/N + 링 + 다음 세션 시작 단추, 없으면 계획 없음 화면.
function homeWeekPlanCardHtml(idleMsg) {
  var plan = state.weekPlan;
  var idleLine = idleMsg
    ? '<p class="home-idle" style="color: var(--warn);">' + icon('info', 14) + '<span>' + escapeHtml(idleMsg.message) + '</span></p>'
    : '';
  if (!plan || !Array.isArray(plan.sessions)) {
    return '<div class="card home-week home-empty">' +
        '<p class="home-empty-title">이번 주 계획이 없어요</p>' +
        '<p class="home-empty-sub">Claude 에게 이번 주 계획을 부탁해 보세요</p>' +
        idleLine +
        '<button class="btn btn-primary btn-block home-cta" onclick="openBasicRoutineFromHome()">기본 루틴으로 시작' + icon('arrowRight', 20) + '</button>' +
        homeNextWeekLineHtml() +
      '</div>';
  }
  var log = state.data.workoutLog;
  var doneMap = weekPlanDoneMap(plan, log);
  // 계획에서 빠졌지만 이번 주에 끝낸 세션도 끝낸 수·전체 수에 더한다
  var extraDone = weekPlanExtraDoneLabels(plan, doneMap);
  var doneCount = plan.sessions.filter(function(s) { return s && doneMap[s.label]; }).length + extraDone.length;
  var totalCount = plan.sessions.length + extraDone.length;
  // 운동 탭과 같은 정렬(지난 운동과 주동 부위가 안 겹치는 세션 먼저) — 맨 앞이 다음 세션
  var remaining = orderRemainingSessions(plan, doneMap, lastWorkoutPlanType(log));
  var next = remaining[0] || null;
  var later = remaining.slice(1);

  var leftLine = later.length
    ? '<p class="home-left">남은 세션<b>' + later.map(function(s) { return escapeHtml(s.label); }).join(', ') + '</b></p>'
    : '';
  var nextHtml = '';
  if (next) {
    var idx = plan.sessions.indexOf(next);
    var exs = claudeWeekSessionExercises(plan, next);
    var minutes = estimateSessionMinutes({ exercises: exs });
    // label 은 Claude 가 쓴 글자라 속성에 직접 넣지 않고 계획 안의 순번으로 가리킨다(운동 탭과 같은 방식).
    nextHtml =
      '<div class="home-next-meta">' +
        '<span class="home-next-k">다음 세션</span>' +
        '<span class="home-next-v">' + exs.length + '종목' + (minutes > 0 ? ' · 약 ' + minutes + '분' : '') + '</span>' +
      '</div>' +
      '<button class="btn btn-primary btn-block home-cta" onclick="startNextWeekSession(' + idx + ')">' +
        '<span class="home-cta-label">' + escapeHtml(next.label) + ' 시작</span>' + icon('arrowRight', 20) +
      '</button>';
  } else {
    nextHtml = '<p class="home-all-done">이번 주 세션을 모두 끝냈어요</p>';
  }

  return '<div class="card home-week">' +
      // 위쪽(n/N·링)을 누르면 운동 탭 주간 화면 — 아래 시작 단추와 겹치지 않게 따로 둔다.
      '<div class="home-week-top" role="button" tabindex="0" onclick="openWeekPlanFromHome()">' +
        '<div class="home-week-text">' +
          '<div class="home-count num">' + doneCount + '<span class="home-slash"> / </span>' + totalCount + '</div>' +
          '<div class="home-week-label">이번 주 세션' + (plan.deload ? '<span class="week-tag">디로드</span>' : '') + '</div>' +
          leftLine +
        '</div>' +
        homeWeekRingSvg(doneCount, totalCount) +
      '</div>' +
      idleLine +
      nextHtml +
      homeNextWeekLineHtml() +
    '</div>';
}

// 홈 「이번 주」 카드 맨 아래 한 줄 — 다음 주 계획이 받아져 있을 때만. 누를 수 없는 글자 줄.
function homeNextWeekLineHtml() {
  var next = state.nextWeekPlan;
  if (!next) return '';
  return '<p class="home-next-week">' +
    '다음 주 계획 준비됨 · ' + escapeHtml(next.days) + '일</p>';
}

// Claude 주간 메모(weekPlan.note) — 접힌 채 두 줄, 누르면 전부. 네이티브 details 라 재렌더 없음.
function homeMemoHtml() {
  var plan = state.weekPlan;
  var note = plan && typeof plan.note === 'string' ? plan.note.trim() : '';
  if (!note) return '';
  return '<details class="home-memo">' +
      '<summary>' +
        '<span class="home-memo-ico">' + icon('note', 18) + '</span>' +
        '<span class="home-memo-text">' + escapeHtml(note) + '</span>' +
        '<span class="home-memo-fold">' + icon('caretDown', 18) + '</span>' +
      '</summary>' +
    '</details>';
}

// 이번 주 부위별 세트 — 7개 + 모두 보기(14개). 실제 = getWeekGroupSets(기록 탭·스냅샷과 같은 숫자),
// 목표 = 이번 주 계획 targets. 목표가 있는 부위는 덜 채운 순, 그다음 한 세트가 많은 순.
function homePartsCardHtml() {
  var weekStart = getWeekStartStr(getTodayStr());
  var actual = getWeekGroupSets(weekStart);
  var plan = state.weekPlan;
  var targets = (plan && plan.weekStart === weekStart && plan.targets && typeof plan.targets === 'object') ? plan.targets : {};
  function fmt(n) { return (Math.round(n) === n) ? String(n) : n.toFixed(1); }
  var rows = Object.keys(BODY_PART_GROUPS).map(function(g, order) {
    var t = (typeof targets[g] === 'number' && targets[g] > 0) ? targets[g] : 0;
    return { kr: BODY_PART_GROUPS[g].kr, a: actual[g] || 0, t: t, order: order };
  });
  rows.sort(function(x, y) {
    if ((x.t > 0) !== (y.t > 0)) return x.t > 0 ? -1 : 1;
    if (x.t > 0) { var d = (x.a / x.t) - (y.a / y.t); if (d !== 0) return d; }
    else if (y.a !== x.a) return y.a - x.a;
    return x.order - y.order;
  });
  var SHOWN = 7;
  var cells = rows.map(function(r, i) {
    var scale = r.t > 0 ? r.t : 10;          // 목표가 없으면 바닥선 10세트를 눈금으로
    var pct = Math.min(100, (r.a / scale) * 100);
    return '<div class="home-part' + (i >= SHOWN ? ' home-part-extra' : '') + '">' +
        '<div class="home-part-top"><span>' + escapeHtml(r.kr) + '</span>' +
          '<span class="num">' + fmt(r.a) + (r.t > 0 ? '<span>/' + fmt(r.t) + '</span>' : '') + '</span></div>' +
        '<div class="home-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '</div>';
  }).join('');
  return '<div class="card home-parts">' +
      '<h2 class="home-h">이번 주 부위별 세트</h2>' +
      '<div class="home-parts-grid">' +
        cells +
        '<button class="btn home-see-all" aria-expanded="false" onclick="toggleHomeParts(this)">' +
          '<span class="home-see-more">모두 보기</span><span class="home-see-less">접기</span>' + icon('chevron', 16) +
        '</button>' +
      '</div>' +
    '</div>';
}

// 「모두 보기」 — 화면을 다시 그리지 않고 카드에 open 만 단다(스크롤 위치 유지).
window.toggleHomeParts = function(btn) {
  var card = btn && btn.closest ? btn.closest('.home-parts') : null;
  if (!card) return;
  var open = card.classList.toggle('open');
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
};

// 최근 7일 최고 기록 하나 — detectNewBest(2-가, js/domain.js)가 있을 때만. 가장 최근 것.
function homeRecentBest() {
  if (typeof detectNewBest !== 'function') return null;
  var today = getTodayStr();
  var since = addDaysStr(today, -6);
  var log = sortByDateDesc((state.data.workoutLog || []).filter(function(w) { return w && typeof w.date === 'string'; }));
  for (var i = 0; i < log.length; i++) {
    var w = log[i];
    if (w.date < since) break;
    var before = log.slice(i + 1);
    var exs = Array.isArray(w.exercises) ? w.exercises : [];
    for (var j = 0; j < exs.length; j++) {
      var ex = exs[j];
      if (!ex || !ex.name) continue;
      var sets = Array.isArray(ex.setsDetail) && ex.setsDetail.length
        ? ex.setsDetail
        : (ex.weights || []).map(function(wt, k) { return { weight: wt, reps: (ex.reps || [])[k] }; });
      var best = null;
      sets.forEach(function(s) {
        if (!s || s.isWarmup || s.role === 'drop' || !(s.weight > 0) || !(s.reps > 0)) return;
        if (!detectNewBest(ex.name, s, before)) return;
        if (!best || s.weight > best.weight || (s.weight === best.weight && s.reps > best.reps)) best = s;
      });
      if (best) return { name: ex.name, weight: best.weight, reps: best.reps, date: w.date };
    }
  }
  return null;
}

function homeBestLineHtml() {
  var b = homeRecentBest();
  if (!b) return '';
  var wt = typeof formatWeight === 'function' ? formatWeight(b.weight) : String(b.weight);
  var when = b.date === getTodayStr() ? '오늘' : weekdayKrOf(b.date) + '요일';
  return '<div class="card home-best">' +
      '<div class="home-best-ico">' + icon('trophy', 20) + '</div>' +
      '<div class="home-best-text">' +
        '<p class="home-best-t1">' + escapeHtml(b.name) + ' <span class="nowrap"><span class="num">' + escapeHtml(wt) + 'kg × ' + escapeHtml(b.reps) + '</span>회</span></p>' +
        '<p class="home-best-t2">' + when + ' 최고 기록</p>' +
      '</div>' +
    '</div>';
}

// 다음 세션 시작 — 운동 탭 카드와 같은 길(openWeekSession → 미리보기).
window.startNextWeekSession = function(idx) {
  var plan = state.weekPlan;
  var s = plan && plan.sessions && plan.sessions[idx];
  if (!s) return;
  state.workoutShowBasic = false;
  setTab('workout');
  openWeekSession(s.label);
};

// 계획 없음 → 기본 루틴(부위 카드)
window.openBasicRoutineFromHome = function() {
  setTab('workout');
  if (state.weekPlan) { state.workoutShowBasic = true; render(); }
};
