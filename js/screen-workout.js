// js/screen-workout.js — 운동 탭 · 주간 계획 카드 · 부위 카드 · 루틴 미리보기(2단계) · 루틴 시작
'use strict';
// ═══════════════════════════════════════════════
// 세션 예상 시간 — 운동 탭 카드 · 미리보기 머리 · 홈 「다음 세션」 줄이 모두 이것을 쓴다.
// 모든 세트(워밍업 포함) × (45초 + 그 세트 휴식, 없으면 120초) 합을 분으로, 5분 단위 반올림.
// session = { exercises: [{ claudeSets | sets: [{ restSec | rest }] }] } (계획 원본·편집본·미리보기 계획 모두)
// ═══════════════════════════════════════════════
function estimateSessionMinutes(session) {
  var exs = (session && Array.isArray(session.exercises)) ? session.exercises : [];
  var sec = 0;
  exs.forEach(function(ex) {
    var sets = ex && (Array.isArray(ex.claudeSets) ? ex.claudeSets : (Array.isArray(ex.sets) ? ex.sets : []));
    sets.forEach(function(st) {
      if (!st) return;
      var r = Number(st.restSec !== undefined ? st.restSec : st.rest);
      sec += 45 + ((r > 0) ? r : 120);
    });
  });
  if (sec <= 0) return 0;
  return Math.max(5, Math.round(sec / 60 / 5) * 5);
}

// 종목 수 · 본 세트 · 약 N분 — 시안 A s2 의 숫자 줄. 카드와 미리보기 머리가 같이 쓴다.
function workoutStatsHtml(exCount, setCount, minutes) {
  return '<div class="wk-stats">' +
      '<span class="wk-stat"><span class="num">' + exCount + '</span>종목</span>' +
      '<span class="wk-stat">본 세트<span class="num">' + setCount + '</span></span>' +
      (minutes > 0 ? '<span class="wk-stat">약<span class="num">' + minutes + '</span>분</span>' : '') +
    '</div>';
}

// 주요 부위 — 본 세트 × 부위 비중(주동 1 · 보조 0.5, exerciseGroupWeights)을 더해 큰 셋. 어깨·등은 한 이름으로 묶는다.
var WORKOUT_FOCUS_KR = {
  shoulders_front: '어깨', shoulders_side: '어깨', shoulders_rear: '어깨',
  lats: '등', upper_back: '등', quads: '사두'
};
function workoutFocusText(exs) {
  var score = {}, order = [];
  (exs || []).forEach(function(ex) {
    var n = ex.claudeSets ? claudeWorkingSets(ex).length : (parseInt(ex.sets, 10) || 0);
    var w = exerciseGroupWeights(ex.name);
    Object.keys(w).forEach(function(g) {
      var kr = WORKOUT_FOCUS_KR[g] || (BODY_PART_GROUPS[g] && BODY_PART_GROUPS[g].kr) || '';
      if (!kr) return;
      if (score[kr] === undefined) { score[kr] = 0; order.push(kr); }
      score[kr] += w[g] * n;
    });
  });
  return order.filter(function(k) { return score[k] > 0; })
    .sort(function(a, b) { return (score[b] - score[a]) || (order.indexOf(a) - order.indexOf(b)); })
    .slice(0, 3).join(', ');
}

// ═══════════════════════════════════════════════
// 운동 탭 — 이번 주 계획 (시안 A s2)
// 남은 세션 카드(맨 앞 = 다음 추천, 큰 카드) → 끝난 세션 → 기본 루틴 · 유산소 줄.
// ═══════════════════════════════════════════════
function renderWeekPlan() {
  var plan = state.weekPlan;
  if (!plan || !Array.isArray(plan.sessions)) return '';
  var log = state.data.workoutLog;
  var doneMap = weekPlanDoneMap(plan, log);
  var remaining = orderRemainingSessions(plan, doneMap, lastWorkoutPlanType(log));
  // 끝난 순서대로 (같은 날이면 계획 순서, 계획에서 빠진 끝난 세션은 그 뒤)
  var doneItems = [];
  plan.sessions.forEach(function(s, i) { if (s && doneMap[s.label]) doneItems.push({ label: s.label, i: i }); });
  weekPlanExtraDoneLabels(plan, doneMap).forEach(function(l, j) { doneItems.push({ label: l, i: plan.sessions.length + j }); });
  var doneOrdered = doneItems.sort(function(a, b) {
    var byDate = doneMap[a.label].localeCompare(doneMap[b.label]);
    return byDate !== 0 ? byDate : a.i - b.i;
  }).map(function(x) { return x.label; });

  // 카드를 누르면 openWeekSession(label). label 은 Claude 가 쓴 글자라 속성에 직접 넣지 않고
  // 계획 안의 순번으로 가리킨다(core.js escapeHtml 주석 — JS 문자열 자리 탈출 방지).
  // 카드 전체가 누를 곳 하나다. 안의 「시작」 알약·재생 단추는 모양만(중첩 단추를 만들지 않는다).
  var cards = remaining.map(function(s, k) {
    var idx = plan.sessions.indexOf(s);
    var exs = claudeWeekSessionExercises(plan, s);
    var setCount = exs.reduce(function(n, ex) { return n + claudeWorkingSets(ex).length; }, 0);
    var minutes = estimateSessionMinutes({ exercises: exs });
    var focus = workoutFocusText(exs);
    var first = k === 0;
    var body =
      '<div class="wk-sess-top">' +
        '<p class="week-session-label">' + escapeHtml(s.label) + '</p>' +
        (first && remaining.length > 1 ? '<span class="wk-tag">다음 추천</span>' : '') +
      '</div>' +
      workoutStatsHtml(exs.length, setCount, minutes) +
      (focus ? '<p class="wk-focus">주요 부위<b>' + escapeHtml(focus) + '</b></p>' : '');
    var open = '<div class="card week-session-card' + (first ? '' : ' wk-compact') + '" role="button" tabindex="0" ' +
        'aria-label="' + escapeHtml(s.label) + ' 열기" ' +
        'onclick="openWeekSession(state.weekPlan.sessions[' + idx + '].label)">';
    if (first) {
      return open + body +
        '<span class="btn btn-primary btn-block wk-cta" aria-hidden="true">' +
          '<span class="wk-cta-label">' + escapeHtml(s.label) + ' 시작</span>' + icon('arrowRight', 20) +
        '</span>' +
      '</div>';
    }
    return open + '<div class="wk-compact-main">' + body + '</div>' +
        '<span class="btn btn-quiet wk-play" aria-hidden="true">' + icon('play', 20) + '</span>' +
      '</div>';
  }).join('');

  var doneRows = doneOrdered.map(function(label) {
    return '<div class="li li-static week-done-row">' +
        '<span class="wk-done-check">' + icon('check', 18) + '</span>' +
        '<span class="li-main wk-done-name">' + escapeHtml(label) + '</span>' +
        '<span class="wk-done-when">' + weekdayKrOf(doneMap[label]) + '요일 끝</span>' +
      '</div>';
  }).join('');

  return '' +
    '<div class="px-5 pt-12 pb-32 wk">' +
      '<div class="wk-head-row">' +
        '<h1 class="wk-h1">이번 주' + (plan.deload ? '<span class="week-tag">디로드</span>' : '') + '</h1>' +
        (plan.days ? '<span class="wk-side">' + escapeHtml(plan.days) + '일 계획</span>' : '') +
      '</div>' +
      (cards ? '<div class="week-session-list">' + cards + '</div>' : '<p class="wk-all-done">이번 주 세션을 모두 끝냈어요</p>') +
      (doneRows ? '<p class="sec-h wk-sec">끝난 세션</p><div class="list week-done-list">' + doneRows + '</div>' : '') +
      workoutMoreListHtml(true) +
    '</div>';
}

// 운동 탭 맨 아래 목록 — 「기본 루틴」(계획이 있을 때만) · 「유산소」
function workoutMoreListHtml(withBasic) {
  return '<div class="list wk-more">' +
      (withBasic
        ? '<button class="li" onclick="showBasicRoutine()">' +
            '<span class="li-ico">' + icon('listChecks', 22) + '</span>' +
            '<span class="li-main"><span class="li-name">기본 루틴</span><span class="li-sub">부위를 골라 시작</span></span>' +
            '<span class="li-chev">' + icon('chevron', 18) + '</span>' +
          '</button>'
        : '') +
      '<button class="li" onclick="openWorkoutCardio()">' +
        '<span class="li-ico">' + icon('running', 22) + '</span>' +
        '<span class="li-main"><span class="li-name">유산소</span><span class="li-sub">트레드밀 인터벌·경사 걷기</span></span>' +
        '<span class="li-chev">' + icon('chevron', 18) + '</span>' +
      '</button>' +
    '</div>';
}

// ═══════════════════════════════════════════════
// 운동 탭 (부위 선택 · 유산소 하위 화면 · 미리보기로 분기)
// ═══════════════════════════════════════════════
function renderWorkout() {
  // 유산소 — 운동 탭 안 하위 화면(러닝 탭을 없앤 자리). 뒤로 가기로 운동 탭에 돌아온다.
  if (state.workoutCardioOpen) return renderRunning();

  if (state.workoutWizardStep === 2 && state.generatedRoutine) {
    return renderWorkoutStep2();
  }

  // 이번 주 계획이 있으면 주간 화면. 맨 아래 「기본 루틴」 줄로 부위 카드에 들어간다.
  if (state.weekPlan && !state.workoutShowBasic) {
    return renderWeekPlan();
  }

  // 부위 카드 — 이름과 부위 설명만. 네 장이 한 화면에 들어와야 고르기가 한 번에 끝난다.
  function partCard(key, name, koreanName) {
    return '<div class="card body-part-card" role="button" tabindex="0" onclick="selectBodyPart(\'' + key + '\')">' +
      '<p class="body-part-name">' + name + '</p>' +
      '<p class="body-part-desc">' + koreanName + '</p>' +
    '</div>';
  }

  // 이번 주 계획이 있는데 기본 루틴을 보는 중이면 맨 위에 되돌아가는 한 줄.
  var backRow = state.weekPlan
    ? '<button class="week-back-row" onclick="showWeekPlan()">' +
        icon('arrowLeft', 16) + '<span>이번 주 계획</span>' +
      '</button>'
    : '';

  return '' +
    '<div class="px-5 pt-12 pb-32 wk">' +
      backRow +
      '<div class="wk-head-row"><h1 class="wk-h1">부위 선택</h1></div>' +
      '<div class="body-part-grid">' +
        partCard('push', 'PUSH', '가슴, 어깨, 삼두') +
        partCard('pull', 'PULL', '등, 이두') +
        partCard('legs', 'LEGS', '하체, 코어') +
        partCard('upper', 'UPPER', '상체 전체') +
      '</div>' +
      (state.weekPlan ? '' : workoutMoreListHtml(false)) +
    '</div>';
}

// 「유산소」 줄 → 유산소 화면(운동 탭 하위). 머리 ← 와 안드로이드 뒤로가 closeWorkoutCardio.
window.openWorkoutCardio = function() {
  state.workoutCardioOpen = true;
  render();
};
window.closeWorkoutCardio = function() {
  state.workoutCardioOpen = false;
  render();
};


// ═══════════════════════════════════════════════
// 운동 마법사 - 핸들러
// ═══════════════════════════════════════════════

window.selectBodyPart = function(part) {
  state.selectedBodyPart = part;
  // 부위 카드는 SESSIONS 기본 틀을 곧바로 2단계에 띄운다. 무게·세트는 [시작] 때
  // getSessionSetPlan(앱 점진 과부하)이 기록 기반으로 다시 계산한다.
  var tpl = SESSIONS[part];
  state.generatedRoutine = {
    bodyPart: part,
    headline: tpl.description,
    duration: tpl.duration,
    totalSets: tpl.setCount,
    intensity: 'moderate',
    caution: '',
    exercises: tpl.exercises.map(function(ex) {
      return {
        name: ex.name,
        type: ex.type,
        isMain: false,
        sets: ex.sets,
        reps: ex.reps,
        weight: ex.lastWeight,
        rir: 2,
        note: ''
      };
    })
  };
  state.workoutWizardStep = 2;
  saveWizard();
  render();
};

window.backToStep1 = function() {
  state.workoutWizardStep = 1;
  state.selectedBodyPart = null;
  state.generatedRoutine = null;
  saveWizard();
  render();
};

// 주간 세션 카드 → 그 세션을 그대로 2단계에 띄운다. 손으로 고친 편집본이 살아 있으면 그것을 연다.
window.openWeekSession = function(label) {
  var plan = state.weekPlan;
  if (!plan || !Array.isArray(plan.sessions)) return;
  var session = null;
  plan.sessions.forEach(function(s) { if (s && s.label === label) session = s; });
  if (!session) return;
  var bodyPart = PLAN_TYPE_CATALOG[session.type];
  state.generatedRoutine = {
    source: 'claude',
    planWeek: plan.weekStart,
    planLabel: session.label,
    planType: session.type,
    planRev: session.updatedAt,     // 손 편집 기준값 — 열 때의 세션 updatedAt (saveWizard)
    bodyPart: bodyPart,
    headline: session.label,
    note: session.note,
    exercises: claudeWeekSessionExercises(plan, session)
  };
  state.selectedBodyPart = bodyPart;
  state.workoutWizardStep = 2;
  saveWizard();
  render();
};

// 주간 화면 맨 아래 「기본 루틴」 → 부위 카드
window.showBasicRoutine = function() {
  state.workoutShowBasic = true;
  render();
};

// 기본 루틴 화면 맨 위 「이번 주 계획」 → 주간 화면
window.showWeekPlan = function() {
  state.workoutShowBasic = false;
  render();
};

// 홈 「이번 주 계획」 카드 → 운동 탭 주간 화면
window.openWeekPlanFromHome = function() {
  state.workoutShowBasic = false;
  setTab('workout');
};


// 미리보기용 종목 고르기 시트 — 운동 중 화면의 것과 같은 목록·검색을 쓴다(buildSwapListHtml).
function buildPreviewSwapSheetHtml() {
  if (!state.exerciseSwapOpen || state.exercisePickerScope !== 'preview') return '';
  var ctx = exercisePickerContext();
  if (!ctx) return '';
  return '<div class="sheet-overlay" onclick="closeExerciseSwap()">' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="pv-swap-title" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        sheetHeadHtml('종목 교체', ctx.exercise.name, 'closeExerciseSwap()', 'pv-swap-title') +
        '<input type="search" class="sheet-search" id="swap-search-input" placeholder="종목 이름으로 찾기" aria-label="종목 검색" ' +
          'value="' + escapeHtml(state._swapQuery || '') + '" oninput="updateSwapSearch(this.value)" />' +
        '<div id="swap-list" class="pick-list">' +
          buildSwapListHtml(state._swapQuery) +
        '</div>' +
      '</div>' +
    '</div>';
}

// 생성된 루틴으로 운동 세션 시작
window.startGeneratedRoutine = function() {
  if (!state.generatedRoutine || !state.generatedRoutine.exercises || state.generatedRoutine.exercises.length === 0) {
    alert('종목이 없어요. 먼저 추가해주세요.');
    return;
  }
  
  var r = state.generatedRoutine;
  var sessionType = r.bodyPart;
  // FREE는 SESSIONS에 없으므로 임시 sessionData 생성
  var sessionData = SESSIONS[sessionType] || {
    name: 'FREE',
    description: r.headline || '자유 구성 루틴',
    duration: r.duration || 60,
    setCount: r.totalSets || r.exercises.length * 3
  };
  
  // Claude 루틴: 받은 세트를 그대로 쓰고(무게만 장비 단위), 자동 슈퍼세트·운동 중 자동 조정을 끈다.
  var isClaude = r.source === 'claude';

  // 종목 데이터를 운동 세션 형식으로 변환
  var exercises = r.exercises.map(function(ex, idx) {
    if (ex.claudeSets) return buildClaudeSessionExercise(ex);
    // 가드레일 + 추천 일치: 세트 시작 무게·횟수를 추천 카드와 같은 계산(getSessionSetPlan)으로.
    // (AI 무게를 따로 스냅하면 "5kg 유지" 카드 옆 세트가 6kg로 어긋나는 문제 방지)
    // 세트 배열 자체도 여기서 나온다 — 세트법(스킴)별 무게·횟수·역할이 세트마다 개별로 붙는다.
    // routinePlanOpts 로 미리보기와 같은 옵션을 쓴다 — 사용자가 편집 시트에서 정한 무게가
    // 여기서 추천 엔진에 덮이면, 미리보기에 적힌 숫자와 실제 세션이 어긋난다.
    var plan = getSessionSetPlan(ex.name, ex.weight, ex.reps || '8-12', routinePlanOpts(ex, {
      warmup: !!ex.isMain   // 워밍업은 메인 종목만 (기존 동작 유지)
    }));

    // 사용자가 편집 시트에서 정한 휴식만 세트법 기본값을 이긴다 — 세트법이 찍은 세트별 휴식을
    // 걷어내야 그 값이 실제로 먹는다. AI 가 준 rest 는 건드리지 않는다(routineRestSec 주석 참고).
    if (ex.restLocked && parseInt(String(ex.rest || ''), 10) > 0) clearSchemeRestOverrides({ sets: plan.sets });

    return {
      name: ex.name,
      type: ex.type || '보조',
      rest: ex.rest,
      sets: plan.sets,
      scheme: plan.scheme,
      reps: ex.reps,
      targetReps: repRangeToStr(plan.repRange),  // 세션 화면에서 사용 (클래스 범위로 교정됨)
      lastWeight: (plan.prog && plan.prog.previousWeight !== undefined) ? plan.prog.previousWeight : (ex.weight !== undefined ? ex.weight : null),
      lastReps: null,
      reps_done: ex.reps,
      note: ex.note
    };
  });

  // 길항근 슈퍼세트 자동 제안 (사용자가 종목 메뉴에서 해제 가능)
  if (!isClaude) applySupersetSuggestions(exercises);

  state.activeSession = {
    sessionType: sessionType,
    sessionName: sessionData.name || sessionType.toUpperCase(),
    sessionKr: sessionData.name || sessionType.toUpperCase(),
    exercises: exercises,
    currentExerciseIdx: 0,
    startTime: Date.now(),
    isGenerated: true,
    routineMeta: {
      headline: r.headline,
      reason: r.reason
    }
  };
  if (isClaude) state.activeSession.source = 'claude';
  // 주간 계획 세션: 기록 이름 = 세션 label, 끝난 세션 판정용 표식(planWeek·planLabel·planType)
  if (r.planLabel) {
    state.activeSession.sessionName = r.planLabel;
    state.activeSession.sessionKr = r.planLabel;
    state.activeSession.planWeek = r.planWeek;
    state.activeSession.planLabel = r.planLabel;
    state.activeSession.planType = r.planType;
  }
  // FREE·AI 루틴은 세션 타입이 없을 수 있어, 종목 목록에서 웜업 부위를 유도한다(buildWarmupPlan 내부).
  attachWarmupToSession(state.activeSession);
  saveActiveSession();

  // 마법사 상태 리셋 (운동이 시작됐으니 마법사는 비움)
  state.workoutWizardStep = 1;
  state.generatedRoutine = null;
  state.selectedBodyPart = null;
  clearWizard();

  render();
};

// 휴식 초 → '2분 30초' · '2분' · '45초'. 범위 '90-120' → '1분 30초~2분'. 못 읽으면 ''.
function workoutRestText(sec) {
  var raw = String(sec === null || sec === undefined ? '' : sec).trim();
  if (!/^\d+(-\d+)?$/.test(raw)) return '';
  return raw.split('-').map(function(x) {
    var v = parseInt(x, 10);
    var m = Math.floor(v / 60), r = v % 60;
    return m ? (m + '분' + (r ? ' ' + r + '초' : '')) : (r + '초');
  }).join('~');
}

// restSecToMin 결과('2.5분' · '1.5-2분') → 초 문자열('150' · '90-120'). 처방 값의 단일 원천을 그대로 쓰려고.
function workoutRestMinToSec(minText) {
  var m = String(minText || '').replace(/분$/, '');
  if (!/^\d+(\.\d+)?(-\d+(\.\d+)?)?$/.test(m)) return '';
  return m.split('-').map(function(x) { return String(Math.round(parseFloat(x) * 60)); }).join('-');
}

// 무게 글자 — 원판 기구는 kg 뒤에 「양쪽 합」 작게(사용자 결정 2), 어시스트는 앞에 「보조」.
function workoutWeightHtml(w, name) {
  if (w === null || w === undefined || w === '') return '맨몸';
  var txt = (isReverseProgression(name) ? '보조 ' : '') + escapeHtml(formatWeight(roundUserWeight(w))) + 'kg';
  return isPlateLoaded(name) ? txt + '<span class="pv-plate">양쪽 합</span>' : txt;
}

// 처방 두 줄 — 1줄: '60kg × 8~10회 × 3세트' (+ ' · 휴식 2분 30초' 가 들어가면 같은 줄)
//              2줄: 워밍업 · 휴식 (1줄에 이미 가운뎃점이 있거나 워밍업이 있으면 휴식은 2줄로)
// 계획(Claude)·기본 루틴이 같은 표기를 쓴다.
function workoutPrescriptionLines(ex, pres, plan) {
  var line1 = '', warm = 0, restSec = '', extra = '';
  if (ex.claudeSets) {
    warm = ex.claudeSets.filter(function(s) { return s && s.warmup; }).length;
    var groups = [];
    claudeWorkingSets(ex).forEach(function(s) {
      var key = String(s.weight) + '|' + String(s.reps);
      var g = groups[groups.length - 1];
      if (g && g.key === key) g.n++;
      else groups.push({ key: key, w: s.weight, reps: s.reps, n: 1 });
    });
    line1 = groups.map(function(g, gi) {
      var w = gi === 0 ? workoutWeightHtml(claudeShownWeight(g.w, ex.name), ex.name)
        : ((g.w === null || g.w === undefined) ? '맨몸' : escapeHtml(formatWeight(claudeShownWeight(g.w, ex.name))) + 'kg');
      return w + ' × ' + escapeHtml(String(g.reps).replace(/-/g, '~')) + '회 × ' + g.n + '세트';
    }).join(', ');
    var work = claudeWorkingSets(ex);
    var rs = work.length ? Number(work[0].restSec) : NaN;
    restSec = rs > 0 ? String(rs) : '';
  } else if (pres) {
    var parts = [];
    if (pres.weight !== null && pres.weight !== undefined && pres.weight !== '') parts.push(workoutWeightHtml(pres.weight, ex.name));
    if (pres.reps) parts.push(escapeHtml(String(pres.reps).replace(/-/g, '~')) + '회');
    if (pres.sets) parts.push(escapeHtml(pres.sets) + '세트');
    line1 = parts.join(' × ');
    // 세트법(탑+백오프 등)은 짧은 이름만 — 스트레이트면 붙이지 않는다.
    if (plan && plan.scheme !== 'straight' && SET_SCHEMES[plan.scheme]) extra = SET_SCHEMES[plan.scheme].short;
    restSec = workoutRestMinToSec(pres.rest);
  }
  var restTxt = restSec ? '휴식 ' + workoutRestText(restSec) : '';
  var line2Parts = [];
  if (warm) line2Parts.push('워밍업 ' + warm + '세트');
  if (extra) { line1 += (line1 ? ' · ' : '') + escapeHtml(extra); }
  if (restTxt) {
    if (!warm && line1.indexOf(' · ') === -1 && line1.indexOf(', ') === -1) line1 += (line1 ? ' · ' : '') + restTxt;
    else line2Parts.push(restTxt);
  }
  return { line1: line1, line2: line2Parts.join(' · ') };
}

// STEP 2: 루틴 미리보기 화면 — 맨 위 세션 이름 + 숫자 줄 + Claude 세션 메모(한 줄, 접기),
// 그 아래 종목 목록(이름 · 종목 메모 한 줄 · 처방), 맨 아래 시작 단추.
function renderWorkoutStep2() {
  var routine = state.generatedRoutine;
  var exList = (routine && routine.exercises) || [];
  var isClaude = routine && routine.source === 'claude';

  // 적는 값은 전부 **[시작]을 누르면 실제로 만들어질 세트**에서 온다(getRoutinePreviewPlan).
  // Claude 종목은 계획을 세우지 않는다 — 받은 세트가 곧 [시작] 이 만들 세트다.
  var plans = exList.map(function(ex) { return ex.claudeSets ? null : getRoutinePreviewPlan(ex); });
  var pres = exList.map(function(ex, i) { return ex.claudeSets ? null : buildPrescriptionValues(ex, plans[i]); });

  // 세트 합계는 **아래 목록이 실제로 적을 세트**에서 센다(편집 시트를 따라온다).
  var setSum = exList.reduce(function(n, e, i) {
    if (e.claudeSets) return n + claudeWorkingSets(e).length;
    var w = plans[i] ? plans[i].sets.filter(function(st) { return st && !st.isWarmup && !isSetExtension(st); }).length : 0;
    return n + (w || parseInt(e.sets, 10) || 0);
  }, 0);
  // 예상 시간 — 카드와 같은 함수. 기본 루틴은 [시작] 이 만들 세트(메인 종목은 워밍업 포함)로 센다.
  var minutes = estimateSessionMinutes({ exercises: exList.map(function(ex) {
    if (ex.claudeSets) return ex;
    var p = getSessionSetPlan(ex.name, ex.weight, ex.reps || '8-12', routinePlanOpts(ex, { warmup: !!ex.isMain }));
    var lockRest = ex.restLocked ? parseInt(String(ex.rest), 10) : NaN;
    return { sets: ((p && p.sets) || []).map(function(st) { return { restSec: lockRest > 0 ? lockRest : st.rest }; }) };
  }) });

  var PART_TITLE = { push: 'PUSH', pull: 'PULL', legs: 'LEGS', upper: 'UPPER' };
  var title = isClaude ? (routine.planLabel || routine.headline || '')
    : (PART_TITLE[routine && routine.bodyPart] || 'FREE');

  // Claude 세션 메모 — 맨 위 한 줄, 누르면 펼친다(네이티브 details, 재렌더 없음).
  var memo = (isClaude && routine.note)
    ? '<details class="pv-memo">' +
        '<summary><span class="pv-memo-text">' + escapeHtml(routine.note) + '</span>' +
          '<span class="pv-memo-caret">' + icon('caretDown', 16) + '</span></summary>' +
      '</details>'
    : '';

  var headerHtml =
    '<div class="px-5 pt-12 pb-32 wk pv">' +
      '<button onclick="backToStep1()" class="btn-icon pv-back" aria-label="뒤로">' + icon('arrowLeft', 22) + '</button>' +
      '<h1 class="pv-title">' + escapeHtml(title) + '</h1>' +
      (exList.length ? workoutStatsHtml(exList.length, setSum, minutes) : '<p class="pv-empty">종목이 없어요</p>') +
      memo;

  // 종목 줄 — 번호 · 이름 · 종목 메모(ex.note, 한 줄 말줄임) · 처방. 줄 전체를 누르면 종목 편집 시트.
  var exercisesHtml = '';
  exList.forEach(function(ex, idx) {
    var lines = workoutPrescriptionLines(ex, pres[idx], plans[idx]);
    exercisesHtml +=
      '<div class="routine-exercise" role="button" tabindex="0" aria-label="' + escapeHtml(ex.name) + ' 편집" ' +
        'onclick="openExerciseEdit(\'preview\', ' + idx + ')">' +
        '<span class="routine-ex-num num">' + (idx + 1) + '</span>' +
        '<div class="routine-ex-main">' +
          '<p class="routine-ex-name">' + escapeHtml(ex.name) + '</p>' +
          (ex.note ? '<p class="routine-ex-note">' + escapeHtml(ex.note) + '</p>' : '') +
          (lines.line1 ? '<p class="routine-ex-prescription">' + lines.line1 + '</p>' : '') +
          (lines.line2 ? '<p class="routine-ex-sub">' + lines.line2 + '</p>' : '') +
        '</div>' +
      '</div>';
  });

  // 종목이 하나도 없으면 시작할 게 없다 — [시작] 을 잠근다.
  var startBtn = exList.length === 0
    ? '<button class="btn btn-primary btn-block" disabled>종목을 먼저 추가하세요</button>'
    : '<button class="btn btn-primary btn-block" onclick="startGeneratedRoutine()">' +
        '<span class="wk-cta-label">' + escapeHtml(title) + ' 시작</span>' + icon('arrowRight', 20) +
      '</button>';

  return headerHtml +
      (exercisesHtml ? '<div class="list pv-list">' + exercisesHtml + '</div>' : '') +
      '<div class="pv-cta" data-toast-avoid>' + startBtn + '</div>' +
    '</div>' +
    // 2단계 위에 뜨는 시트들 — 종목 줄을 누르면 여는 편집 시트와 그 안에서 이어지는 종목 고르기.
    // **반환값에 안 붙이면 state 만 바뀌고 화면엔 아무것도 안 뜬다**.
    buildExerciseEditSheetHtml() +
    buildPreviewSwapSheetHtml() +
    buildMuscleMapZoomHtml();
}
