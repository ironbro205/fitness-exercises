// js/screen-stats.js — 기록 탭 (시안 A s5) · 기록 상세 시트 · 체중 입력 시트
'use strict';

// ═══════════════════════════════════════════════
// 기록 탭 — 순수 계산 (시험이 직접 부른다)
// ═══════════════════════════════════════════════

var STATS_WINDOW_DAYS = 56;     // 종목 칩·그래프 = 최근 8주
var STATS_AGO_MIN_DAYS = 49;    // 「8주 전」 = 오늘에서 49일 이상 지난 기록 중 가장 최근 것
var STATS_CHART_MAX = 8;        // 그래프 점은 8개까지(주마다 가장 높은 날)
var STATS_RECENT_STEP = 10;     // 최근 운동 목록 한 번에 보이는 수

// 'YYYY-MM-DD' → '10월 30일'
function statsDateKr(dateStr) {
  var p = String(dateStr || '').split('-');
  if (p.length !== 3) return String(dateStr || '');
  return parseInt(p[1], 10) + '월 ' + parseInt(p[2], 10) + '일';
}

// 'YYYY-MM-DD' → '10/30'
function statsDateShort(dateStr) {
  var p = String(dateStr || '').split('-');
  if (p.length !== 3) return String(dateStr || '');
  return p[1] + '/' + p[2];
}

// 종목 칩 순서 — 최근 8주에 무게 기록(추정 1RM)이 있는 종목을 한 날 수가 많은 순으로.
// 같으면 마지막으로 한 날이 최근인 순, 그다음 이름 순. 이름은 정본(canonicalExerciseName)으로 묶는다.
// 어시스트·맨몸 종목은 추정 1RM 이 없어 빠진다.
function statsExerciseChips(log, today) {
  var list = Array.isArray(log) ? log : [];
  var since = addDaysStr(today || getTodayStr(), -(STATS_WINDOW_DAYS - 1));
  var seen = {};
  list.forEach(function(w) {
    if (!w || typeof w.date !== 'string' || w.date < since || !Array.isArray(w.exercises)) return;
    w.exercises.forEach(function(ex) {
      if (!ex || !ex.name) return;
      var canon = canonicalExerciseName(ex.name);
      if (!seen[canon]) seen[canon] = true;
    });
  });
  var rows = [];
  Object.keys(seen).forEach(function(name) {
    var hist = getExerciseHistory(name, 0, list).filter(function(h) {
      return h.date >= since && h.e1rm !== null && h.e1rm > 0;
    });
    if (!hist.length) return;
    rows.push({ name: name, days: hist.length, last: hist[hist.length - 1].date });
  });
  rows.sort(function(a, b) {
    if (b.days !== a.days) return b.days - a.days;
    if (a.last !== b.last) return a.last < b.last ? 1 : -1;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });
  return rows.map(function(r) { return r.name; });
}

// 그래프 점 — 최근 8주 기록(추정 1RM 있는 날). 8개가 넘으면 주(월요일 시작)마다 가장 높은 날 하나,
// 그래도 넘으면 최근 8개.
function statsChartPoints(history, today) {
  var since = addDaysStr(today || getTodayStr(), -(STATS_WINDOW_DAYS - 1));
  var pts = (history || []).filter(function(h) { return h && h.date >= since && h.e1rm !== null && h.e1rm > 0; });
  if (pts.length > STATS_CHART_MAX) {
    var byWeek = {};
    var order = [];
    pts.forEach(function(h) {
      var wk = getWeekStartStr(h.date);
      if (!byWeek[wk]) { byWeek[wk] = h; order.push(wk); }
      else if (h.e1rm > byWeek[wk].e1rm) byWeek[wk] = h;
    });
    pts = order.map(function(wk) { return byWeek[wk]; });
  }
  if (pts.length > STATS_CHART_MAX) pts = pts.slice(pts.length - STATS_CHART_MAX);
  return pts;
}

// 「8주 전」 값 — 오늘에서 49일 이상 지난 기록 중 가장 최근 것 { kind:'ago', e1rm, date }.
// 그런 기록이 없으면 첫 기록 { kind:'first', e1rm, date }. 첫 기록이 지금 값과 같은 날이면 null.
function statsAgoInfo(history, today) {
  var pts = (history || []).filter(function(h) { return h && h.e1rm !== null && h.e1rm > 0; });
  if (!pts.length) return null;
  var cutoff = addDaysStr(today || getTodayStr(), -STATS_AGO_MIN_DAYS);
  var ago = null;
  pts.forEach(function(h) { if (h.date <= cutoff) ago = h; });
  if (ago) return { kind: 'ago', e1rm: ago.e1rm, date: ago.date };
  var first = pts[0];
  if (first.date === pts[pts.length - 1].date) return null;
  return { kind: 'first', e1rm: first.e1rm, date: first.date };
}

// 그 기간 최고 세트 — 가장 무거운 무게, 같으면 횟수 많은 것, 그래도 같으면 최근 날.
function statsBestSet(points) {
  var best = null;
  (points || []).forEach(function(h) {
    var t = h && h.topSet;
    if (!t || t.weight === null || !(t.weight > 0)) return;
    if (!best || t.weight > best.weight || (t.weight === best.weight && t.reps >= best.reps)) {
      best = { weight: t.weight, reps: t.reps, date: h.date };
    }
  });
  return best;
}

// 'YYYY-MM' + n달
function statsShiftMonth(ym, n) {
  var p = String(ym).split('-');
  var y = parseInt(p[0], 10), m = parseInt(p[1], 10) - 1 + n;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return y + '-' + ('0' + (m + 1)).slice(-2);
}

// 달력 칸 — 일요일 시작. 앞쪽 빈칸 수와 날짜별 { day, date, count, today }.
function statsCalendarCells(ym, log, today) {
  var p = String(ym).split('-');
  var y = parseInt(p[0], 10), m = parseInt(p[1], 10);
  var first = Date.UTC(y, m - 1, 1);
  var lead = new Date(first).getUTCDay();
  var days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  var counts = getWorkoutCalendar(y, m, log);
  var cells = [];
  var workedDays = 0;
  for (var d = 1; d <= days; d++) {
    var ds = ym + '-' + ('0' + d).slice(-2);
    var c = counts[ds] || 0;
    if (c > 0) workedDays++;
    cells.push({ day: d, date: ds, count: c, today: ds === today });
  }
  return { lead: lead, cells: cells, workedDays: workedDays, year: y, month: m };
}

// y 눈금 — 5 단위(범위가 크면 10·20…)로 아래·위를 넓혀 선 3~5개.
function statsYScale(values) {
  var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
  var step = 5;
  while ((hi - lo) / step > 4) step *= 2;
  var min = Math.floor((lo - 1) / step) * step;
  var max = Math.ceil((hi + 1) / step) * step;
  if (max - min < step * 2) max = min + step * 2;
  return { min: min, max: max, step: step };
}

// ═══════════════════════════════════════════════
// 기록 탭 — 상태 핸들러
// ═══════════════════════════════════════════════

// 칩·달 넘기기는 화면을 다시 그린다 → render() 가 맨 위로 올리는 스크롤과 칩 줄 가로 위치를 되돌린다.
function statsRerenderKeepScroll() {
  var y = window.scrollY || 0;
  var chips = document.querySelector && document.querySelector('.stats-chips');
  var x = chips ? chips.scrollLeft : 0;
  render();
  window.scrollTo(0, y);
  var after = document.querySelector && document.querySelector('.stats-chips');
  if (after) after.scrollLeft = x;
}

window.selectStatsExercise = function(idx) {
  var chips = statsExerciseChips(state.data.workoutLog, getTodayStr());
  if (!chips[idx]) return;
  state.statsExercise = chips[idx];
  statsRerenderKeepScroll();
};

window.shiftStatsMonth = function(n) {
  var cur = getTodayStr().slice(0, 7);
  var ym = statsShiftMonth(state.statsCalMonth || cur, n);
  if (ym > cur) ym = cur;
  state.statsCalMonth = ym;
  statsRerenderKeepScroll();
};

window.showMoreRecentWorkouts = function() {
  state.statsRecentLimit = (state.statsRecentLimit || STATS_RECENT_STEP) + STATS_RECENT_STEP;
  statsRerenderKeepScroll();
};

// ═══════════════════════════════════════════════
// 기록 상세 시트 · 체중 입력 시트 (같은 state.itemDetailSheet 자리 — 뒤로가기·스와이프 막기를 그대로 쓴다)
// ═══════════════════════════════════════════════

window.openItemDetail = function(type, identifier) {
  var data = null;
  var idStr = String(identifier);
  if (type === 'workout') {
    data = state.data.workoutLog.find(function(w) {
      return String(w.startTime) === idStr || String(w.id) === idStr;
    });
  } else if (type === 'body') {
    data = (state.data.bodyLog || []).find(function(b) { return String(b.date) === idStr; });
  }
  if (!data) {
    showToast('기록을 찾지 못했어요', true);
    return;
  }
  state.itemDeleteConfirming = false;
  state.itemDetailSheet = { type: type, data: data };
  statsRerenderKeepScroll();
};

window.closeItemDetail = function() {
  animateSheetCloseThen(function() {
    state.itemDetailSheet = null;
    state.itemDeleteConfirming = false;
    statsRerenderKeepScroll();
  });
};

window.deleteItem = function() {
  if (!state.itemDetailSheet) return;
  state.itemDeleteConfirming = true;
  statsRerenderKeepScroll();
};

window.cancelDeleteConfirm = function() {
  state.itemDeleteConfirming = false;
  statsRerenderKeepScroll();
};

window.executeDelete = function() {
  var sheet = state.itemDetailSheet;
  if (!sheet) return;
  var data = sheet.data;
  var before = 0, after = 0, saved = true;
  var prevWorkouts = state.data.workoutLog, prevBody = state.data.bodyLog;
  if (sheet.type === 'workout') {
    before = state.data.workoutLog.length;
    state.data.workoutLog = state.data.workoutLog.filter(function(w) {
      if (data.id !== undefined && w.id !== undefined && String(w.id) === String(data.id)) return false;
      if (data.startTime !== undefined && w.startTime !== undefined && String(w.startTime) === String(data.startTime)) return false;
      return true;
    });
    after = state.data.workoutLog.length;
    saved = storage.set(KEYS.WORKOUT_LOG, state.data.workoutLog);
  } else if (sheet.type === 'body') {
    before = (state.data.bodyLog || []).length;
    state.data.bodyLog = (state.data.bodyLog || []).filter(function(b) { return b.date !== data.date; });
    after = state.data.bodyLog.length;
    saved = storage.set(KEYS.BODY_LOG, state.data.bodyLog);
  }
  // 저장이 안 되면 메모리도 되돌린다 — 화면 목록만 지워지고 새로 열면 되살아나는 일을 막는다
  if (!saved) { state.data.workoutLog = prevWorkouts; state.data.bodyLog = prevBody; }
  state.itemDetailSheet = null;
  state.itemDeleteConfirming = false;
  statsRerenderKeepScroll();
  // 저장(storage.set) 결과를 보고 알린다
  if (before - after <= 0) showToast('기록을 찾지 못했어요', true);
  else if (!saved) showToast('저장이 안 됐어요', true);
  else showToast('삭제했어요');
};

// 「+ 기록」 — 앱 시트로 체중 입력 (브라우저 prompt 창 대신)
window.addBodyRecord = function() {
  var log = state.data.bodyLog || [];
  var last = log.length ? log.slice().sort(function(a, b) { return a.date < b.date ? -1 : 1; })[log.length - 1].weight : state.profile.weight;
  state.itemDeleteConfirming = false;
  state.itemDetailSheet = { type: 'bodyEntry', value: (last !== undefined && last !== null) ? String(last) : '', error: false };
  statsRerenderKeepScroll();
  var el = document.getElementById('statsBodyInput');
  if (el && el.focus) { el.focus(); if (el.select) el.select(); }
};

// 입력할 때마다 값만 담는다(다시 그리지 않는다 — 글자 칸 포커스 유지)
window.statsBodyTyped = function(v) {
  if (state.itemDetailSheet && state.itemDetailSheet.type === 'bodyEntry') state.itemDetailSheet.value = String(v);
};

window.saveBodyRecord = function() {
  var sheet = state.itemDetailSheet;
  if (!sheet || sheet.type !== 'bodyEntry') return;
  var raw = String(sheet.value || '');
  var weight = Math.round(parseFloat(raw.replace(',', '.')) * 10) / 10;
  if (isNaN(weight) || weight < 30 || weight > 200) {
    sheet.value = raw;
    sheet.error = true;
    statsRerenderKeepScroll();
    return;
  }
  var tdStr = getTodayStr();
  if (!state.data.bodyLog) state.data.bodyLog = [];
  var prevLog = state.data.bodyLog.map(function(b) { return Object.assign({}, b); });
  var prevWeight = state.profile.weight;
  var idx = state.data.bodyLog.findIndex(function(b) { return b.date === tdStr; });
  if (idx !== -1) state.data.bodyLog[idx].weight = weight;
  else state.data.bodyLog.push({ date: tdStr, weight: weight, bodyFat: null });
  var savedLog = storage.set(KEYS.BODY_LOG, state.data.bodyLog);
  state.profile.weight = weight;
  var savedProfile = savedLog && storage.set(KEYS.PROFILE, state.profile);
  // 저장이 안 되면 메모리도 되돌린다 — 목록에 값이 보였다가 다시 열면 사라지는 일을 막는다.
  // 시트는 연 채로 두고(입력한 값 그대로) 오류만 알린다. 실패를 「저장했어요」로 덮지 않는다.
  if (!savedLog || !savedProfile) {
    state.data.bodyLog = prevLog;
    state.profile.weight = prevWeight;
    if (savedLog) storage.set(KEYS.BODY_LOG, prevLog, true);
    sheet.value = raw;
    statsRerenderKeepScroll();
    showToast('저장이 안 됐어요', true);
    return;
  }
  state.itemDetailSheet = null;
  statsRerenderKeepScroll();
  showToast('체중을 저장했어요');
};

// 한 세트 한 줄 — '70kg × 10' (보조 종목은 '보조 30kg × 8', 맨몸은 '10회')
function statsSetText(exName, s) {
  var reps = parseInt(s && s.reps, 10);
  var repsTxt = isNaN(reps) ? escapeHtml(String((s && s.reps) || '')) : String(reps);
  var w = s ? Number(s.weight) : NaN;
  if (!(w > 0)) return '<span class="num">' + repsTxt + '</span>회';
  return (isReverseProgression(exName) ? '보조 ' : '') +
    '<span class="num nowrap">' + escapeHtml(formatWeight(w)) + 'kg × ' + repsTxt + '</span>';
}

// 종목 한 덩어리 — 이름(원판 기구면 「양쪽 합」) + 세트 전부(워밍업·드롭은 이름표).
// 기록은 setsDetail(새 기록) 또는 weights·reps(옛 기록) — loggedExerciseAllSets 가 둘 다 읽는다.
function statsDetailExerciseHtml(ex, idx) {
  var name = ex.name || ex.exerciseName || ('종목 ' + (idx + 1));
  var sets = loggedExerciseAllSets(ex);
  var n = 0;
  var rows = sets.map(function(s) {
    var tag;
    if (s.isWarmup || s.warmup === true) tag = '<span class="stats-set-tag">워밍업</span>';
    else if (isSetExtension(s)) tag = '<span class="stats-set-tag">' + escapeHtml(SET_ROLE_KR[s.role] || '드롭') + '</span>';
    else { n++; tag = '<span class="stats-set-no num">' + n + '</span>'; }
    return '<li class="stats-set">' + tag + '<span class="stats-set-v">' + statsSetText(name, s) + '</span></li>';
  }).join('');
  return '<section class="stats-dx">' +
      '<div class="stats-dx-h"><h3>' + escapeHtml(name) + '</h3>' +
        (isPlateLoaded(name) ? '<span class="stats-dx-sub">양쪽 합</span>' : '') +
      '</div>' +
      (rows ? '<ol class="stats-sets">' + rows + '</ol>' : '<p class="stats-dx-empty">세트 기록이 없어요</p>') +
    '</section>';
}

function statsDeleteButtonsHtml() {
  return state.itemDeleteConfirming
    ? '<div class="stats-del-confirm">' +
        '<button class="sheet-cancel-btn" onclick="cancelDeleteConfirm()">취소</button>' +
        '<button class="sheet-delete-btn-confirm" onclick="executeDelete()">' + icon('trash', 18) + '<span>정말 삭제</span></button>' +
      '</div>'
    : '<button class="sheet-delete-btn" onclick="deleteItem()">' + icon('trash', 18) + '<span>삭제</span></button>';
}

function statsSheetWrap(title, sub, body) {
  return '<div class="sheet-overlay" onclick="closeItemDetail()">' +
      '<div class="sheet stats-sheet" role="dialog" aria-modal="true" aria-label="' + escapeHtml(title) + '" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        '<div class="stats-sheet-head">' +
          '<div class="stats-sheet-titles"><h2>' + escapeHtml(title) + '</h2>' + (sub ? '<p>' + sub + '</p>' : '') + '</div>' +
          '<button class="btn btn-icon" onclick="closeItemDetail()" aria-label="닫기">' + icon('close', 20) + '</button>' +
        '</div>' +
        body +
      '</div>' +
    '</div>';
}

function renderItemDetailSheet() {
  var sheet = state.itemDetailSheet;
  if (!sheet) return '';
  var data = sheet.data;

  if (sheet.type === 'bodyEntry') {
    return statsSheetWrap('체중 기록', statsDateKr(getTodayStr()),
      '<label class="stats-body-field">' +
        '<input id="statsBodyInput" class="num" type="text" inputmode="decimal" autocomplete="off" aria-label="체중 kg" ' +
          'value="' + escapeHtml(sheet.value || '') + '" oninput="statsBodyTyped(this.value)" onkeydown="if(event.key===\'Enter\'){saveBodyRecord();}">' +
        '<span class="stats-body-unit">kg</span>' +
      '</label>' +
      (sheet.error ? '<p class="stats-body-err" role="alert">' + icon('info', 14) + '30~200 사이로 넣어 주세요</p>' : '') +
      '<button class="sheet-submit" onclick="saveBodyRecord()">저장</button>');
  }

  if (sheet.type === 'body') {
    return statsSheetWrap('체중 기록', statsDateKr(data.date) + ' ' + weekdayKrOf(data.date) + '요일',
      '<p class="stats-body-big"><span class="num">' + escapeHtml(formatWeight(data.weight)) + '</span><span class="u">kg</span></p>' +
      statsDeleteButtonsHtml());
  }

  // 운동 기록
  var exs = Array.isArray(data.exercises) ? data.exercises.filter(Boolean) : [];
  var title = data.planLabel || data.sessionKr || data.sessionName || '운동';
  var sub = statsDateKr(data.date) + ' ' + weekdayKrOf(data.date) + '요일';
  var main = (typeof data.sets === 'number') ? data.sets
    : exs.reduce(function(sum, ex) { return sum + (Number(ex.setsCount) || 0); }, 0);
  var dur = Number(data.duration) || 0;
  var statsRow = '<div class="stats-sheet-facts">' +
      '<span><span class="num">' + dur + '</span>분</span>' +
      '<span>본 세트 <span class="num">' + main + '</span></span>' +
      '<span><span class="num">' + exs.length + '</span>종목</span>' +
    '</div>';
  var list = exs.length
    ? exs.map(statsDetailExerciseHtml).join('')
    : '<p class="stats-dx-empty">종목 기록이 없어요</p>';
  return statsSheetWrap(title, sub, statsRow + '<div class="stats-dx-list">' + list + '</div>' + statsDeleteButtonsHtml());
}

// ═══════════════════════════════════════════════
// 기록 탭 — 그리기
// ═══════════════════════════════════════════════

// 추정 1RM 선 그래프 (시안 s5: 358×150, 점 위 값, 마지막 점만 채움)
// 글자 상자(11px Outfit 숫자 한 자 ≈ 6.6 → 넉넉히 7, 글자 높이 ≈ 8) 를 셈해 겹치지 않게 둔다:
//  · 왼쪽 STATS_CHART_GUTTER(세로축 글자 폭 + 6) 만큼은 세로축 글자만 — 선·점은 그 오른쪽 구역에만
//  · 점 값 글자는 점 위에, 위 끝을 넘으면 점 아래로. 좌우 끝을 넘으면 안쪽으로 민다
var STATS_CHART_W = 358, STATS_CHART_H = 150, STATS_CHART_DIGIT_W = 7, STATS_CHART_TEXT_H = 8;
function statsChartGutter(sc) {
  var digits = Math.max(String(sc.max).length, String(sc.min).length);
  return digits * STATS_CHART_DIGIT_W + 6;
}
function statsChartSvg(points) {
  var W = STATS_CHART_W, H = STATS_CHART_H, top = 22, bottom = 122;
  var vals = points.map(function(p) { return Math.round(p.e1rm); });
  var sc = statsYScale(vals);
  var G = statsChartGutter(sc);
  var colW = (W - G) / points.length;
  function x(i) { return Math.round((G + colW * (i + 0.5)) * 10) / 10; }
  function y(v) { return Math.round((top + (sc.max - v) * (bottom - top) / (sc.max - sc.min)) * 10) / 10; }
  var grid = '', ylab = '';
  for (var v = sc.max; v >= sc.min; v -= sc.step) {
    var gy = y(v);
    grid += '<line x1="' + G + '" x2="' + W + '" y1="' + gy + '" y2="' + gy + '"/>';
    ylab += '<text x="0" y="' + (gy + 4) + '">' + v + '</text>';
  }
  var line = vals.map(function(v, i) { return (i ? 'L' : 'M') + x(i) + ' ' + y(v); }).join(' ');
  var area = line + ' L' + x(vals.length - 1) + ' ' + H + ' L' + x(0) + ' ' + H + ' Z';
  var last = vals.length - 1;
  var dots = '', labels = '';
  vals.forEach(function(v, i) {
    if (i < last) dots += '<circle cx="' + x(i) + '" cy="' + y(v) + '" r="4"/>';
    var half = String(v).length * STATS_CHART_DIGIT_W / 2;
    var lx = Math.min(Math.max(x(i), G + half), W - half);
    var gap = i === last ? 10 : 8;
    var ly = y(v) - gap;                                     // 글자 바닥선 — 점 위
    if (ly - STATS_CHART_TEXT_H < 0) ly = y(v) + gap + STATS_CHART_TEXT_H;   // 위 끝을 넘으면 점 아래
    labels += '<text x="' + (Math.round(lx * 10) / 10) + '" y="' + ly + '">' + v + '</text>';
  });
  var aria = '추정 1RM ' + vals[0] + 'kg에서 ' + vals[last] + 'kg';
  return '<svg class="stats-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + aria + '">' +
      '<defs><linearGradient id="statsFade" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" class="stats-fade-a"/><stop offset="1" class="stats-fade-b"/>' +
      '</linearGradient></defs>' +
      '<g class="stats-grid">' + grid + '</g>' +
      '<g class="stats-ylab num">' + ylab + '</g>' +
      '<path class="stats-area" d="' + area + '"/>' +
      '<path class="stats-line" d="' + line + '"/>' +
      '<g class="stats-dots">' + dots + '</g>' +
      '<circle class="stats-dot-last" cx="' + x(last) + '" cy="' + y(vals[last]) + '" r="6"/>' +
      '<g class="stats-vlab num">' + labels + '</g>' +
    '</svg>';
}

// 아래 날짜·세트 줄 — 그래프와 같은 칸(왼쪽 세로축 여백만큼 비우고 점마다 한 칸)
function statsAxisHtml(points) {
  var vals = points.map(function(p) { return Math.round(p.e1rm); });
  var padPct = Math.round(statsChartGutter(statsYScale(vals)) / STATS_CHART_W * 10000) / 100;
  return '<div class="stats-axis num" style="padding-left: ' + padPct + '%; grid-template-columns: repeat(' + points.length + ', minmax(0, 1fr));">' +
    points.map(function(p) {
      var t = p.topSet;
      // 칸보다 길면(147.5×10) × 앞에서 두 줄로 — 옆 칸 글자와 겹치지 않게
      var s = t ? ((t.weight > 0 ? escapeHtml(formatWeight(t.weight)) + '<wbr>×' : '') + escapeHtml(String(t.reps))) : '';
      return '<div><span class="d">' + statsDateShort(p.date) + '</span><span class="s">' + s + '</span></div>';
    }).join('') +
  '</div>';
}

// 종목 칩 + 추정 1RM + 그래프 + 최고 세트
function statsExerciseBlockHtml(chips, today) {
  if (!chips.length) {
    return '<p class="stats-empty">최근 8주 무게 기록이 없어요</p>';
  }
  var sel = chips.indexOf(state.statsExercise) !== -1 ? state.statsExercise : chips[0];
  state.statsExercise = sel;
  var chipHtml = '<div class="stats-chips" role="group" aria-label="종목 고르기">' +
    chips.map(function(name, i) {
      return '<button class="btn stats-chip" aria-pressed="' + (name === sel ? 'true' : 'false') + '" onclick="selectStatsExercise(' + i + ')">' + escapeHtml(name) + '</button>';
    }).join('') +
  '</div>';

  var history = getExerciseHistory(sel, 0);
  var points = statsChartPoints(history, today);
  var now = Math.round(points[points.length - 1].e1rm);
  var ago = statsAgoInfo(history, today);
  var agoHtml = '';
  if (ago) {
    agoHtml = '<span class="stats-ago">' + (ago.kind === 'ago' ? '8주 전' : statsDateKr(ago.date)) +
      ' <span class="num">' + Math.round(ago.e1rm) + 'kg</span></span>';
  }
  var orm = '<div class="stats-orm">' +
      '<p class="k">추정 1RM</p>' +
      '<div class="v"><span class="big num">' + now + '</span><span class="u">kg</span>' + agoHtml + '</div>' +
    '</div>';

  var chart = points.length >= 2
    ? '<div class="stats-chart">' + statsChartSvg(points) + statsAxisHtml(points) + '</div>'
    : '<p class="stats-single">8주 동안 기록 <span class="num">1</span>회</p>';

  var best = statsBestSet(points.length >= 2 ? history.filter(function(h) { return h.date >= points[0].date; }) : points);
  var bestHtml = best
    ? '<div class="stats-best"><span class="a"><span class="k">최고</span>' +
        (isReverseProgression(sel) ? '보조 ' : '') +
        '<span class="nowrap"><span class="num">' + escapeHtml(formatWeight(best.weight)) + 'kg × ' + best.reps + '</span>회</span></span>' +
        '<span class="b">' + statsDateKr(best.date) + '</span></div>'
    : '';
  return chipHtml + orm + chart + bestHtml;
}

// 운동 달력 — 월 넘기기 ‹ ›, 운동한 날 동그라미, 2회 이상이면 작은 숫자, 오늘은 밑줄
function statsCalendarHtml(today) {
  var cur = today.slice(0, 7);
  var ym = state.statsCalMonth && state.statsCalMonth <= cur ? state.statsCalMonth : cur;
  var cal = statsCalendarCells(ym, state.data.workoutLog, today);
  var head = ['일', '월', '화', '수', '목', '금', '토'].map(function(w) { return '<span class="w">' + w + '</span>'; }).join('');
  var blanks = '';
  for (var i = 0; i < cal.lead; i++) blanks += '<span class="d" aria-hidden="true"></span>';
  var cells = cal.cells.map(function(c) {
    var cls = 'd' + (c.count > 0 ? ' on' : '') + (c.today ? ' today' : '');
    var label = c.day + '일' + (c.today ? ' 오늘' : '') + (c.count > 0 ? ' 운동' + (c.count > 1 ? ' ' + c.count + '회' : '') : '');
    return '<span class="' + cls + '" role="img" aria-label="' + label + '"><span>' + c.day + '</span>' +
      (c.count > 1 ? '<sup>' + c.count + '</sup>' : '') + '</span>';
  }).join('');
  var atNow = ym >= cur;
  return '<div class="card stats-cal">' +
      '<div class="stats-cal-h">' +
        '<button class="btn btn-icon stats-cal-prev" onclick="shiftStatsMonth(-1)" aria-label="이전 달">' + icon('chevron', 18) + '</button>' +
        '<span class="m">' + (cal.year !== parseInt(cur.slice(0, 4), 10) ? cal.year + '년 ' : '') + cal.month + '월</span>' +
        '<button class="btn btn-icon" onclick="shiftStatsMonth(1)" aria-label="다음 달"' + (atNow ? ' disabled' : '') + '>' + icon('chevron', 18) + '</button>' +
        '<span class="c">운동한 날 <span class="num">' + cal.workedDays + '</span>일</span>' +
      '</div>' +
      '<div class="stats-cal-g num" role="group" aria-label="' + cal.month + '월 운동 달력">' + head + blanks + cells + '</div>' +
    '</div>';
}

// 이번 주 부위별 세트 — 실제 = getWeekGroupSets(홈·스냅샷과 같은 숫자), 목표 = 이번 주 계획 targets.
function weekSetsCardHtml() {
  var weekStart = getWeekStartStr(getTodayStr());
  var actual = getWeekGroupSets(weekStart);
  var plan = state.weekPlan;
  var targets = (plan && plan.weekStart === weekStart && plan.targets && typeof plan.targets === 'object') ? plan.targets : {};
  function fmt(n) { return (Math.round(n) === n) ? String(n) : n.toFixed(1); }

  var withTarget = [];
  var noTarget = [];
  Object.keys(BODY_PART_GROUPS).forEach(function(g) {
    var t = (typeof targets[g] === 'number' && targets[g] > 0) ? targets[g] : 0;
    var a = actual[g] || 0;
    if (!(t > 0) && !(a > 0)) return;
    var row = { kr: BODY_PART_GROUPS[g].kr, actual: a, target: t };
    (t > 0 ? withTarget : noTarget).push(row);
  });
  withTarget.sort(function(x, y) { return (x.actual / x.target) - (y.actual / y.target); });
  noTarget.sort(function(x, y) { return y.actual - x.actual; });
  var rows = withTarget.concat(noTarget);

  var head = '<h2 class="stats-h">이번 주 부위별 세트</h2>';
  if (!rows.length) {
    return '<div class="card stats-parts">' + head + '<p class="stats-card-empty">이번 주 세트 기록이 없어요</p></div>';
  }
  // 한 카드 안 모든 줄이 같은 절대 눈금 — S = max(10, 모든 목표, 모든 실제). 목표는 세로 눈금으로.
  var scale = Math.max.apply(null, [10].concat(rows.map(function(r) { return r.actual; }), rows.map(function(r) { return r.target; })));
  var rowsHtml = rows.map(function(r) {
    var pct = (r.actual / scale) * 100;
    var color = (r.target > 0 && r.actual >= r.target) ? 'var(--success)' : 'var(--stone-400)';
    var tick = r.target > 0
      ? '<div class="week-set-tick" style="left: calc(min(' + ((r.target / scale) * 100).toFixed(1) + '%, 100% - 2px));"></div>'
      : '';
    return '<div class="week-set-row">' +
        '<p class="week-set-name">' + escapeHtml(r.kr) + '</p>' +
        '<div class="week-set-bar">' +
          '<div class="week-set-fill" style="width: ' + pct.toFixed(1) + '%; background: ' + color + ';"></div>' +
          tick +
        '</div>' +
        '<p class="week-set-num">' + fmt(r.actual) + (r.target > 0 ? ' / ' + fmt(r.target) : '') + '</p>' +
      '</div>';
  }).join('');
  return '<div class="card stats-parts">' + head + '<div class="week-set-rows">' + rowsHtml + '</div></div>';
}

// 최근 운동 — 누르면 기록 상세 시트
function statsRecentHtml() {
  var log = sortByDateDesc((state.data.workoutLog || []).filter(function(w) { return w && w.date; }));
  if (!log.length) return '';
  var limit = state.statsRecentLimit || STATS_RECENT_STEP;
  var rows = log.slice(0, limit).map(function(w) {
    var id = String(w.startTime || w.id);
    var title = w.planLabel || w.sessionKr || w.sessionName || '운동';
    var sets = (typeof w.sets === 'number') ? w.sets : 0;
    return '<button class="li stats-li" onclick="openItemDetail(\'workout\', \'' + escapeHtml(id) + '\')">' +
        '<span class="stats-li-main"><span class="t">' + escapeHtml(title) + '</span>' +
          '<span class="s">' + statsDateKr(w.date) + ' ' + weekdayKrOf(w.date) + '요일</span></span>' +
        '<span class="stats-li-v">본 세트 <span class="num">' + sets + '</span></span>' +
        '<span class="stats-li-go">' + icon('chevron', 16) + '</span>' +
      '</button>';
  }).join('');
  var more = log.length > limit
    ? '<button class="btn stats-more" onclick="showMoreRecentWorkouts()">더 보기</button>'
    : '';
  return '<h2 class="stats-h stats-sec-h">최근 운동</h2><div class="list">' + rows + '</div>' + more;
}

// 체중 — 기록이 있을 때만 카드(현재 값 + 그래프 + 최근 3개), 없으면 기록 단추 하나
function statsBodyHtml() {
  var log = (state.data.bodyLog || []).filter(function(b) { return b && b.date && Number(b.weight) > 0; })
    .slice().sort(function(a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  if (!log.length) {
    return '<button class="btn btn-quiet btn-block stats-body-add" onclick="addBodyRecord()">' + icon('plus', 18) + '체중 기록</button>';
  }
  var lastB = log[log.length - 1];
  var pts = log.slice(-30);
  var svg = '';
  if (pts.length >= 2) {
    var W = 358, H = 90, pad = 8;
    var vs = pts.map(function(b) { return Number(b.weight); });
    var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
    if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
    var d = vs.map(function(v, i) {
      var x = pad + (W - pad * 2) * (i / (vs.length - 1));
      var y = pad + (H - pad * 2) * (hi - v) / (hi - lo);
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    }).join(' ');
    svg = '<svg class="stats-body-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="체중 ' +
      formatWeight(vs[0]) + 'kg에서 ' + formatWeight(vs[vs.length - 1]) + 'kg"><path d="' + d + '"/></svg>' +
      '<div class="stats-body-axis num"><span>' + statsDateShort(pts[0].date) + '</span><span>' + statsDateShort(lastB.date) + '</span></div>';
  }
  var rows = log.slice(-3).reverse().map(function(b) {
    return '<button class="li stats-li" onclick="openItemDetail(\'body\', \'' + escapeHtml(b.date) + '\')">' +
        '<span class="stats-li-main"><span class="t num">' + escapeHtml(formatWeight(b.weight)) + 'kg</span>' +
          '<span class="s">' + statsDateKr(b.date) + '</span></span>' +
        '<span class="stats-li-go">' + icon('chevron', 16) + '</span>' +
      '</button>';
  }).join('');
  return '<div class="card stats-body">' +
      '<div class="stats-body-h"><h2 class="stats-h">체중</h2>' +
        '<button class="btn btn-quiet stats-body-btn" onclick="addBodyRecord()">' + icon('plus', 16) + '기록</button></div>' +
      '<p class="stats-body-now"><span class="num">' + escapeHtml(formatWeight(lastB.weight)) + '</span><span class="u">kg</span>' +
        '<span class="stats-body-when">' + statsDateKr(lastB.date) + '</span></p>' +
      svg +
      '<div class="stats-body-list">' + rows + '</div>' +
    '</div>';
}

function renderStats() {
  var today = getTodayStr();
  var log = state.data.workoutLog || [];
  if (!log.length) {
    return '<div class="px-5 pt-12 pb-32 stats">' +
        '<p class="stats-empty stats-empty-first">아직 운동 기록이 없어요</p>' +
        statsBodyHtml() +
      '</div>';
  }
  var chips = statsExerciseChips(log, today);
  return '<div class="px-5 pt-12 pb-32 stats">' +
      statsExerciseBlockHtml(chips, today) +
      statsCalendarHtml(today) +
      weekSetsCardHtml() +
      statsRecentHtml() +
      statsBodyHtml() +
      cardioSummaryCardHtml('all') +
    '</div>';
}
