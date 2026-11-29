// js/screen-session.js — 운동 중 · 세트 편집 · 휴식 타이머 · 탑세트 · 종목 편집/교체/추가 시트 · 완료 화면 · finalizeSession
'use strict';
// ═══════════════════════════════════════════════
// 운동 세션 시작
// ═══════════════════════════════════════════════
window.startSession = function(sessionType) {
  var sessionData = SESSIONS[sessionType];
  if (!sessionData || !sessionData.exercises || sessionData.exercises.length === 0) {
    alert('자유 운동은 아직 준비 중이에요');
    return;
  }
  
  // 세션 데이터 초기화
  var exercises = sessionData.exercises.map(function(ex) {
    // 가드레일 + 추천 일치: 템플릿 세트도 추천 카드와 같은 계산(getSessionSetPlan)으로.
    // 워밍업 구성도 클래스가 정한다 — 고중량 복합 2세트 / 중강도 복합 1세트 / 고립 이하는 없음
    // (고립은 첫 워킹세트가 자체 워밍업 역할. 60분 예산을 맞추는 전제이기도 하다)
    var plan = getSessionSetPlan(ex.name, ex.lastWeight, ex.reps || '8-10', { sets: ex.sets });
    return {
      name: ex.name,
      type: ex.type,
      targetReps: repRangeToStr(plan.repRange),
      lastWeight: (plan.prog && plan.prog.previousWeight !== undefined) ? plan.prog.previousWeight : ex.lastWeight,
      lastReps: ex.reps_done,
      sets: plan.sets,
      scheme: plan.scheme
    };
  });

  // 길항근 슈퍼세트 자동 제안 (사용자가 종목 메뉴에서 해제 가능)
  applySupersetSuggestions(exercises);

  state.activeSession = {
    sessionType: sessionType,
    sessionName: sessionData.name,
    startTime: Date.now(),
    currentExerciseIdx: 0,
    exercises: exercises
  };
  // 그날 부위 맞춤 웜업(일반 유산소 3분 + 동적 드릴)을 본운동 앞에 붙인다 — 건너뛰기 가능.
  attachWarmupToSession(state.activeSession);
  saveActiveSession();

  render();
};

// 세션 종료
window.endSession = function(fromBack) {
  // 완료한 본 세트가 있는지
  var hasCompleted = false;
  if (state.activeSession) {
    state.activeSession.exercises.forEach(function(ex) {
      ex.sets.forEach(function(s) { if (s.completed && !s.isWarmup) hasCompleted = true; });
    });
  }

  // 세션 취소(기록 저장 안 함) 공통 처리
  function cancelSession() {
    state.activeSession = null;
    state.restTimer = null;
    state.editingSet = null;
    state.setSchemeOpen = false;        // 세션 위 시트는 세션과 함께 닫는다 (남으면 다른 화면의 뒤로가기·스와이프를 먹는다)
    state.lastRecordOpen = false;
    state.muscleMapZoom = null;
    state.exerciseEdit = null;
    state.topSetSheet = null;
    state.exerciseSwapOpen = false;
    state.exerciseMenuOpen = false;
    state.exercisePickerMode = 'swap';
    state.claudeSyncSheetOpen = false;
    saveActiveSession();
    saveRestTimer();
    if (restTickerInterval) { clearInterval(restTickerInterval); restTickerInterval = null; }
    render();
  }

  // 완료 본세트가 있으면 닫기(X)·끝내기 단추·폰 뒤로가기 모두 같은 확인 한 번 — 실수로 X 를 눌러도 바로 끝나지 않게.
  if (hasCompleted) {
    showConfirm('운동을 끝낼까요?', function() { finalizeSession(); }, { confirmLabel: '저장하고 끝내기', cancelLabel: '계속하기' });
    return;
  }
  if (fromBack) {
    // 완료 본세트 없이 폰 뒤로가기 = "종료할까요?" 팝업 (앱 스타일)
    showConfirm('운동을 종료할까요?', cancelSession, { confirmLabel: '종료' });
    return;
  }
  // 화면 안 종료 버튼: 완료 본세트 없으면 취소 확인
  showConfirm('운동을 취소할까요?\n기록이 저장되지 않아요.', cancelSession, { confirmLabel: '운동 취소', danger: true });
};

// 세션 마무리: 통계 계산 + 저장 + 완료 화면
function finalizeSession() {
  var session = state.activeSession;
  var endTime = Date.now();
  // 시간·날짜는 세션 **시작 시각** 기준(방치 세션이 1427분·다음 날로 남던 일). 시간 상한 240분.
  var durationMin = sessionDurationMin(session.startTime, endTime);
  var workDate = getDateStr(new Date(session.startTime));
  
  // 완료된 본 세트만 카운트
  var completedSets = 0;
  var exercisesDone = [];
  var newPRs = [];
  
  session.exercises.forEach(function(ex) {
    var doneSets = ex.sets.filter(function(s) { return s.completed && !s.isWarmup; });
    // 볼륨 카운트용 세트 수에서는 드롭·마이오렙을 뺀다. 이들은 마지막 워킹세트의 **연장**이지
    // 독립 세트가 아니다 — 그대로 세면 3세트 종목이 5세트로 잡혀 주간 볼륨 폐루프가 부풀려진다.
    // (근비대 이득도 동등할 뿐 더 크지 않다 — Sødal 2023 SMD 0.155 p=0.392)
    var countedSets = doneSets.filter(function(s) { return !isSetExtension(s); });
    if (!countedSets.length) countedSets = doneSets; // 본 세트를 지우고 드롭만 남은 예외 — 0세트로 기록하지 않는다
    // (같은 규칙의 단일 원천은 domain.js countWorkingSets — setsCount 없는 옛 로그도 그쪽에서 같게 센다)
    if (doneSets.length > 0) {
      completedSets += countedSets.length;

      // 종목별 요약
      var weights = doneSets.map(function(s) { return s.weight; });
      var reps = doneSets.map(function(s) { return s.reps; });
      var maxWeight = Math.max.apply(null, weights);

      var doneEntry = {
        name: canonicalExerciseName(ex.name),   // 기록에는 정본 이름(별칭으로 갈라지지 않게)
        type: ex.type,
        sets: countedSets.length,        // 숫자 (기존 호환)
        setsCount: countedSets.length,   // 명시적 (새 분석 함수용)
        setsDetail: doneSets,            // 풀 세트 배열 (드롭·마이오렙 포함 — 상세 분석용)
        weights: weights,
        reps: reps,
        maxWeight: maxWeight,
        lastWeight: ex.lastWeight,
        lastReps: ex.lastReps,
        isMain: !!ex.isMain
      };
      exercisesDone.push(doneEntry);

      // PR 감지
      // 어시스트 종목은 방향이 반대다 — **보조 무게가 줄어든 날**이 신기록이다.
      // (그대로 두면 보조를 더 받은 날이 PR로 잡히고, 진짜 진행한 날은 영원히 PR을 못 받는다.)
      if (isReverseProgression(ex.name)) {
        var minAssist = Math.min.apply(null, weights);
        if (ex.lastWeight !== null && ex.lastWeight !== undefined && minAssist < ex.lastWeight) {
          newPRs.push({
            id: 'pr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            exerciseName: canonicalExerciseName(ex.name),
            weight: minAssist,
            reps: reps[weights.indexOf(minAssist)],
            previousWeight: ex.lastWeight,
            reverse: true,
            date: workDate
          });
        }
      } else if (ex.lastWeight !== null && maxWeight > ex.lastWeight) {
        newPRs.push({
          id: 'pr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
          exerciseName: canonicalExerciseName(ex.name),
          weight: maxWeight,
          reps: reps[weights.indexOf(maxWeight)],
          previousWeight: ex.lastWeight,
          date: workDate
        });
      }
      // 체중 운동 (풀업 등)
      if (ex.lastWeight === null && ex.lastReps && reps[0] > ex.lastReps) {
        newPRs.push({
          id: 'pr_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
          exerciseName: canonicalExerciseName(ex.name),
          reps: reps[0],
          previousReps: ex.lastReps,
          date: workDate
        });
      }
    }
  });
  
  // workoutLog에 추가
  // 지난번과 비교할 기록 — 같은 세션 이름의 직전 기록(이번 것을 넣기 전에 찾는다)
  // 지난번 저장이 실패해 다시 저장하는 세션이면 그때 id 를 그대로 쓴다(pendingWorkoutId) — 두 번 들어가지 않게.
  var workoutId = session.pendingWorkoutId || ('w_' + endTime + '_' + Math.random().toString(36).substr(2, 5));
  var prevSame = null;
  (state.data.workoutLog || []).some(function(w) {
    if (w && w.id !== workoutId && w.sessionName === session.sessionName && typeof w.sets === 'number') { prevSame = w; return true; }
    return false;
  });

  // 최고 기록 — 세트 완료 때 잡아 둔 것(set.newBest). 종목마다 가장 무거운 세트 하나.
  var bests = [];
  session.exercises.forEach(function(ex) {
    var top = null;
    (ex.sets || []).forEach(function(st) {
      if (!st.completed || !st.newBest || !st.newBest.length) return;
      if (!top || (st.weight || 0) > (top.weight || 0) || ((st.weight || 0) === (top.weight || 0) && st.reps > top.reps)) top = st;
    });
    if (top) bests.push({ name: canonicalExerciseName(ex.name), weight: top.weight, reps: top.reps, kinds: top.newBest.slice() });
  });

  var newWorkout = {
    // id 는 시작 시각과 따로 — 같은 순간 두 번 저장해도 겹치지 않게
    id: workoutId,
    startTime: session.startTime,
    date: workDate,
    session: session.sessionType,
    sessionType: session.sessionType,
    sessionName: session.sessionName,
    sessionKr: session.sessionName,
    duration: durationMin,
    exercises: exercisesDone,  // 종목 데이터 (사용자가 상세에서 볼 것)
    exerciseCount: exercisesDone.length,
    sets: completedSets,
    completed: true
  };
  // 주간 계획 세션으로 한 운동 — 끝난 세션 판정(weekPlanDoneMap)과 스냅샷이 이 세 칸을 본다
  if (session.planLabel) {
    newWorkout.planWeek = session.planWeek;
    newWorkout.planLabel = session.planLabel;
    newWorkout.planType = session.planType;
  }
  
  var alreadyIn = state.data.workoutLog.some(function(w) { return w && w.id === workoutId; });
  if (!alreadyIn) state.data.workoutLog.unshift(newWorkout);
  var saved = storage.set(KEYS.WORKOUT_LOG, state.data.workoutLog);
  
  // PR 추가 — 지난 시도에서 이미 저장했으면(prsSaved) 다시 넣지 않는다
  var prsOk = true;
  if (newPRs.length > 0 && !session.prsSaved) {
    newPRs.forEach(function(pr) {
      state.data.personalRecords.unshift(pr);
    });
    prsOk = storage.set(KEYS.PERSONAL_RECORDS, state.data.personalRecords) !== false;
    
    // 프로필 자동 갱신: 풀업/친업 PR 시 pullupRange 업데이트
    var pullupPR = newPRs.find(function(pr) {
      return (pr.exerciseName === '풀업' || pr.exerciseName === '친업') && pr.reps;
    });
    if (pullupPR && pullupPR.reps) {
      var newReps = pullupPR.reps;
      var lo = Math.max(1, newReps - 2);
      var hi = newReps + 2;
      state.profile.pullupRange = lo + '~' + hi;
      storage.set(KEYS.PROFILE, state.profile);
    }
  }

  // ── 1RM rolling max 보정 (이번 세션 종목들; 상승 즉시·하락 느리게) ──
  reconcile1RMFromLog(exercisesDone.map(function(e) { return e.name; }));

  // 완료 화면용 데이터 저장
  state._celebratePending = true; // 6-C① 축하 연출은 완료 첫 진입 1회만(평점 탭 재렌더 시 반복 방지)
  state.completedSession = {
    workoutId: newWorkout.id,
    sessionName: session.sessionName,
    sessionType: session.sessionType,   // 정리 스트레칭 부위를 정하는 데 쓴다(buildStretchPlan)
    duration: durationMin,
    exerciseCount: exercisesDone.length,
    setCount: completedSets,
    exercises: exercisesDone,
    newPRs: newPRs,
    bests: bests,
    compare: prevSame ? { prev: prevSame.sets } : null,
    saveFailed: saved === false,
    date: new Date(session.startTime)
  };
  
  // 세션 정리
  state.activeSession = null;
  state.restTimer = null;
  state.editingSet = null;
  state.setSchemeOpen = false;          // 세션 위 시트는 세션과 함께 닫는다
  state.lastRecordOpen = false;
  state.muscleMapZoom = null;
  state.exerciseEdit = null;
  state.topSetSheet = null;
  state.exerciseSwapOpen = false;
  state.exerciseMenuOpen = false;
  state.exercisePickerMode = 'swap';
  state.claudeSyncSheetOpen = false;
  if (saved === false) {
    // 기록 저장 실패 — 진행 세션 키를 지우지 않는다. 앱을 다시 열면 세션(또는 방치 세션)으로 살아나
    // 저장을 다시 할 수 있다. 같은 id·이미 저장한 PR 을 표시해 두어 두 번 들어가지 않게 한다.
    storage.set(KEYS.ACTIVE_SESSION, Object.assign({}, session, {
      pendingWorkoutId: workoutId,
      prsSaved: !!session.prsSaved || (newPRs.length > 0 && prsOk)
    }));
  } else {
    saveActiveSession();
  }
  saveRestTimer();
  if (restTickerInterval) { clearInterval(restTickerInterval); restTickerInterval = null; }

  render();

  // 저장 뒤 Claude 커넥터로 기록만 보낸다(코드가 없으면 요청 없음). js/ai.js
  uploadClaudeSnapshot();
  // 서버 백업(하루 한 번 · 내용이 같으면 건너뜀). js/ai.js
  if (typeof uploadServerBackup === 'function') uploadServerBackup();
}

// 완료 화면 → 홈으로
window.goHome = function() {
  // 컨디션 데이터 저장
  saveCompletionCondition();
  state.completedSession = null;
  state.currentTab = 'home';
  state._navTabStack = ['home'];           // 루트 정규화 (뒤로가기 6-D)
  render();
};

// 완료 화면 → 운동 메인으로
window.goToWorkout = function() {
  saveCompletionCondition();
  state.completedSession = null;
  state.currentTab = 'workout';
  state._navTabStack = ['home', 'workout']; // 운동 탭에서 뒤로 → 홈 (뒤로가기 6-D)
  render();
};

// RPE 선택
window.setCompleteRpe = function(rpe) {
  if (state.completedSession) {
    state.completedSession.rpe = rpe;
    render();
  }
};

// 컨디션 선택
window.setCompleteCondition = function(c) {
  if (state.completedSession) {
    state.completedSession.condition = c;
    render();
  }
};

// 완료 시점 컨디션 저장
function saveCompletionCondition() {
  if (!state.completedSession) return;
  var cs = state.completedSession;
  // RPE 또는 컨디션 중 하나라도 입력했으면 저장
  if (!cs.rpe && !cs.condition) return;
  
  var entry = {
    id: 'cd_' + Date.now(),
    date: getTodayStr(),
    workoutId: cs.workoutId || null,
    sessionName: cs.sessionName,
    rpe: cs.rpe || null,           // 1~10 (Rate of Perceived Exertion)
    condition: cs.condition || null, // 1~5 (전반 컨디션)
    duration: cs.duration,
    timestamp: Date.now()
  };
  
  if (!state.data.conditionLog) state.data.conditionLog = [];
  state.data.conditionLog.unshift(entry);
  storage.set(KEYS.CONDITION_LOG, state.data.conditionLog);
  // RPE·컨디션도 스냅샷에 들어간다 — 다시 보낸다(내용이 같으면 알아서 건너뛴다). js/ai.js
  uploadClaudeSnapshot();
}

// 세트 클릭 → 편집 시트 열기
window.openSetEditor = function(exerciseIdx, setIdx) {
  state.editingSet = { exerciseIdx: exerciseIdx, setIdx: setIdx };
  render();
};

window.closeSetEditor = function() {
  state.editingSet = null;
  render();
};

// 시트 내부 표시만 부분 업데이트 (시트 깜빡임 방지 - 전체 render 대신 사용)
function updateEditSheetDisplay() {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var ex = state.activeSession.exercises[s.exerciseIdx];
  var set = ex.sets[s.setIdx];

  var weightVal = (set.weight !== null && set.weight !== undefined) ? formatWeight(set.weight) : '0';
  var w = document.getElementById('sheet-weight-value');
  if (w) w.textContent = weightVal;
  var wInput = document.getElementById('sheet-weight-input');
  if (wInput && wInput.style.display === 'none') wInput.value = weightVal;

  var r = document.getElementById('sheet-reps-value');
  if (r) r.textContent = set.reps;
  var rInput = document.getElementById('sheet-reps-input');
  if (rInput && rInput.style.display === 'none') rInput.value = set.reps;

  var t = document.getElementById('sheet-warmup-toggle');
  if (t) {
    if (set.isWarmup) t.classList.add('on');
    else t.classList.remove('on');
    if (t.setAttribute) t.setAttribute('aria-checked', set.isWarmup ? 'true' : 'false');
  }

  var label = document.getElementById('sheet-set-label');
  if (label) {
    var setNum = 0;
    for (var k = 0; k <= s.setIdx; k++) {
      if (!ex.sets[k].isWarmup) setNum++;
    }
    label.textContent = (set.isWarmup ? '워밍업' : '세트 ' + setNum) + ' 편집';
  }
}

// 숫자 영역 탭 → input 모드 (키패드로 직접 입력)
window.enterEditMode = function(field) {
  if (!state.editingSet) return;
  var p = document.getElementById('sheet-' + field + '-value');
  var input = document.getElementById('sheet-' + field + '-input');
  if (!p || !input) return;
  if (input.style.display !== 'none') return; // 이미 input 모드

  input.value = p.textContent;
  p.style.display = 'none';
  input.style.display = 'block';
  // iOS Safari 호환을 위해 약간 지연 후 focus/select
  setTimeout(function() {
    input.focus();
    try { input.select(); } catch (e) {}
  }, 0);
};

// input blur/Enter → 값 커밋 후 p로 복원
window.commitEdit = function(field) {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var set = state.activeSession.exercises[s.exerciseIdx].sets[s.setIdx];
  var input = document.getElementById('sheet-' + field + '-input');
  var p = document.getElementById('sheet-' + field + '-value');
  if (!input || !p) return;

  var n = parseFloat(input.value);
  if (!isNaN(n) && n >= 0) {
    if (field === 'reps') {
      set.reps = Math.floor(n);
    } else {
      // 사용자가 손으로 적은 무게는 그대로 둔다(62.5 는 62.5). 부동소수 꼬리만 지운다.
      set.weight = roundUserWeight(n);
    }
    saveActiveSession();
  }

  p.textContent = (field === 'weight' ? ((set.weight !== null && set.weight !== undefined) ? formatWeight(set.weight) : '0') : set.reps);
  input.style.display = 'none';
  p.style.display = '';
};

// 무게/횟수 조정
window.adjustWeight = function(delta) {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var set = state.activeSession.exercises[s.exerciseIdx].sets[s.setIdx];
  set.weight = roundUserWeight(Math.max(0, (set.weight || 0) + delta));
  saveActiveSession();
  updateEditSheetDisplay();
};

window.adjustReps = function(delta) {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var set = state.activeSession.exercises[s.exerciseIdx].sets[s.setIdx];
  set.reps = Math.max(0, (set.reps || 0) + delta);
  saveActiveSession();
  updateEditSheetDisplay();
};

window.toggleWarmup = function() {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var set = state.activeSession.exercises[s.exerciseIdx].sets[s.setIdx];
  set.isWarmup = !set.isWarmup;
  saveActiveSession();
  updateEditSheetDisplay();
};

// 이미 완료한 세트의 완료 취소 (기록 실수 복구)
window.uncompleteSet = function() {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var exercise = state.activeSession.exercises[s.exerciseIdx];
  var set = exercise.sets[s.setIdx];
  set.completed = false;
  // 이 세트가 올려놓은 1RM 되돌리기 (다른 세트·과거 기록이 세운 값은 유지)
  if (set.is1RMUpdate) {
    recalc1RMAfterEdit(exercise.name, set.prev1RM);
  }
  set.is1RMUpdate = false;
  delete set.prev1RM;
  delete set.newBest;
  state.editingSet = null;
  saveActiveSession();
  render();
};

// 세트 삭제 (진행 중 세션에서 세트 줄 자체를 제거) — 앱 스타일 확인 팝업
window.deleteSet = function() {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var exercise = state.activeSession.exercises[s.exerciseIdx];
  if (exercise.sets.length <= 1) {
    showToast('마지막 세트는 삭제할 수 없어요');
    return;
  }
  showConfirm('이 세트를 삭제할까요?', function() { applyDeleteSet(s); }, { confirmLabel: '삭제', danger: true });
};

function applyDeleteSet(s) {
  var exercise = state.activeSession.exercises[s.exerciseIdx];
  var removed = exercise.sets.splice(s.setIdx, 1)[0];
  // 삭제한 세트가 올려놓은 1RM 되돌리기
  if (removed && removed.is1RMUpdate) {
    recalc1RMAfterEdit(exercise.name, removed.prev1RM);
  }
  // 휴식 타이머 정리: 삭제된 그 세트의 타이머면 종료, 뒤 세트를 가리키면 인덱스 당김
  if (state.restTimer && state.restTimer.exerciseIdx === s.exerciseIdx) {
    if (state.restTimer.setIdx === s.setIdx) {
      if (restTickerInterval) { clearInterval(restTickerInterval); restTickerInterval = null; }
      state.restTimer = null;
    } else if (state.restTimer.setIdx > s.setIdx) {
      state.restTimer.setIdx -= 1;
    }
    saveRestTimer();
  }
  state.editingSet = null;
  saveActiveSession();
  render();
};

// 세트 추가 (마지막 본 세트의 무게·횟수를 이어받음)
window.addSetToExercise = function(exerciseIdx) {
  if (!state.activeSession) return;
  var exercise = state.activeSession.exercises[exerciseIdx];
  if (!exercise) return;
  // Claude 세션: 편집 시트의 세트 +1 과 같은 문 — 마지막 작업 세트를 그대로 복제한다(설계서 결정 5).
  if (isClaudeSession()) {
    if (applyClaudeSessionEdit(exercise, 'sets', 1)) { saveActiveSession(); render(); }
    return;
  }
  // 드롭·마이오렙은 마지막 워킹세트의 연장이라 이어받을 기준이 아니다 — 본 워킹세트에서 이어받는다.
  var working = exercise.sets.filter(function(s) {
    return !s.isWarmup && !isSetExtension(s);
  });
  var lastSet = working.length ? working[working.length - 1] : exercise.sets[exercise.sets.length - 1];
  // 탑세트 뒤에 세트를 더하면 그건 그 스킴이 탑 다음에 두는 세트다 — 탑+백오프면 백오프(백오프 비율 90%·경량 85%),
  // 탑+백다운이면 백다운(82.5% · 12~15회). 역할·무게·반복·휴식을 스킴 표에서 그대로 가져온다.
  var addedRole = (lastSet && lastSet.role) || 'work';
  var addedWeight = lastSet ? lastSet.weight : null;
  // 목표 반복은 **처방값**(repsTarget)에서 이어받는다. lastSet.reps 는 완료되면 실제 수행 횟수로
  // 덮어써지므로, 그걸 쓰면 "8회 하려다 5회 한 날"의 다음 세트 목표가 5회로 주저앉는다.
  var addedReps = lastSet ? (lastSet.repsTarget || lastSet.reps)
                          : clampRepsToClass(exercise.name, exercise.targetReps).low;
  // 휴식은 **스킴이 정한 값**을 다시 읽는다. buildSchemeSets 는 드롭·마이오렙을 붙일 때
  // 마지막 워킹세트의 휴식을 10~20초 연장 간격으로 덮어쓰므로, 그 값을 물려받으면
  // 새로 추가한 본 세트의 휴식 타이머가 10초로 시작한다.
  var addedRest = schemeRestForRole(sessionSchemeOf(exercise), addedRole, exercise.name);
  var addedPct = lastSet ? lastSet.pct : undefined;
  var addedSet = (lastSet && lastSet.amrap && lastSet.repsMax)
    ? { amrap: true, repsMax: lastSet.repsMax, repsMin: lastSet.repsMin } : null;
  if (lastSet && lastSet.role === 'top') {
    // 스킴이 탑 다음에 두는 단. 없으면(스트레이트·피라미드 등) 기존 동작대로 백오프로 이어 붙인다.
    var afterTop = nextStepAfterTop(sessionSchemeOf(exercise), exercise.name)
      || { role: 'backoff', pct: backoffPctFor(exercise.name), rir: '2-3' };
    addedRole = afterTop.role;
    addedPct = afterTop.pct;
    addedWeight = reduceWeight(lastSet.weight, afterTop.pct, exercise.name);
    addedRest = afterTop.rest || getExerciseRestSec(exercise.name);
    if (Array.isArray(afterTop.repsAbs)) {
      addedReps = afterTop.repsAbs[0];
      addedSet = { amrap: !!afterTop.amrap, repsMin: afterTop.repsAbs[0], repsMax: afterTop.repsAbs[1] };
    } else {
      // 역피라미드처럼 단마다 반복이 늘어나는 스킴은 repsDelta 를 반영해야 그 스킴이 성립한다.
      addedReps = Math.max(1, addedReps + (afterTop.repsDelta || 0));
      addedSet = null;
    }
  }
  var row = {
    weight: addedWeight, reps: addedReps, repsTarget: addedReps,
    isWarmup: false, completed: false, role: addedRole, rest: addedRest
  };
  if (typeof addedPct === 'number') row.pct = addedPct;
  if (addedSet) {
    row.amrap = addedSet.amrap;
    if (addedSet.repsMin) row.repsMin = addedSet.repsMin;
    row.repsMax = addedSet.repsMax;
  }
  exercise.sets.push(row);
  saveActiveSession();
  render();
};

// 세트 완료 → 휴식 타이머 시작 (이미 완료된 세트는 값만 저장, 타이머 재시작 안 함)
window.completeSet = function() {
  if (!state.editingSet) return;
  var s = state.editingSet;
  var exercise = state.activeSession.exercises[s.exerciseIdx];
  var set = exercise.sets[s.setIdx];
  var wasCompleted = set.completed;
  set.completed = true;

  // 최고 기록(그 종목 최고 무게·추정 1RM) — 재저장 때도 다시 판정한다. 축하 연출은 처음 완료 때 한 번.
  var best = sessionNewBest(exercise, set, s.setIdx);
  if (best) set.newBest = best; else delete set.newBest;
  if (best && !wasCompleted) {
    state._bestPop = { ex: s.exerciseIdx, set: s.setIdx };
    setTimeout(function() { state._bestPop = null; }, 1500);
  }

  // 1RM 자동 갱신 (워밍업 세트 제외). 갱신 직전 값을 세트에 보관 — 완료취소/삭제 시 되돌리기용.
  // 재저장으로 또 갱신돼도 최초 기준값을 보존해야 완전한 롤백이 됨 (자기 자신이 올린 값으로 덮어쓰기 방지)
  // 드롭·마이오렙 세트는 제외 — 마지막 워킹세트의 연장이라 1RM 근거로 삼으면 로그 해석이 꼬인다
  // (docs/research/set-schemes.md §5-D)
  if (!set.isWarmup && !isOffProgressSet(set) && set.weight && set.reps) {
    var prevRM = get1RM(exercise.name);
    var updated = update1RM(exercise.name, set.weight, set.reps);
    if (updated) {
      set.is1RMUpdate = true; // PR 표시용
      if (set.prev1RM === undefined) set.prev1RM = prevRM;
    }
  }
  
  // [v2 §2-E③] 탑세트가 목표 반복에 못 미치면 남은 백오프를 한 스텝 더 내린다 (Khairallah 2009).
  // 백오프 비율(90%·경량 85%)은 탑세트를 채웠을 때를 전제로 계산된 값이라(v2 §1-B), 탑에서 이미 무너진 날엔
  // 백오프에서 반복이 또 무너진다 — 그날 컨디션에 맞춰 감량폭을 키우는 자가조절이다.
  // Claude 세션은 Opus 가 정한 숫자 그대로 — 자동 조정을 하지 않는다.
  if (set.role === 'top' && !isClaudeSession()) {
    // 재저장(반복 수를 고쳐 저장)에도 적용된다 — 이미 낮춰 뒀으면 0을 돌려주므로 토스트가 반복되지 않는다.
    if (applyTopSetAutoDeload(exercise) > 0) showToast('탑세트가 목표에 못 미쳐 백오프를 한 칸 낮췄어요');
  }

  // 이미 완료된 세트의 재저장이면 휴식 타이머·pop 없이 값만 저장하고 닫기
  if (wasCompleted) {
    state.editingSet = null;
    saveActiveSession();
    render();
    return;
  }

  // 바로 뒤가 드롭 세트면 쉬지 않는다 — 드롭은 직전 세트의 **연장**이라, 쉬는 순간
  // 그 세트가 노리던 피로가 풀려 드롭을 붙인 뜻이 사라진다. 타이머 대신 세트 목록 위에
  // "바로 이어가요" 한 줄을 띄운다(renderWorkoutSession 의 dropCueHtml).
  var nextSet = exercise.sets[s.setIdx + 1];
  if (!set.isWarmup && nextSet && nextSet.role === 'drop' && !nextSet.completed) {
    state.editingSet = null;
    state.restTimer = null;
    saveActiveSession();
    saveRestTimer();
    state._justCompletedSet = { ex: s.exerciseIdx, set: s.setIdx };
    render();
    setTimeout(function() { state._justCompletedSet = null; }, 600);
    return;
  }

  // 휴식 시간 결정 — 판정 원천을 종목 클래스 하나로 통합했다(resolveRestSec).
  // 옛 로직은 키워드 배열로 복합/고립을 따로 판정해 getExerciseClass와 어긋날 수 있었고,
  // 기본값도 근거보다 짧았다(고립 90초 → 120초, 고중량 복합 150초 → 180초).
  // 세트가 지정한 rest(탑세트·백오프·드롭 사이 등) > AI 지정 rest > 클래스 기본값,
  // 그 위에 §3-C 자가조절(직전 세트가 목표 하단 미달이면 +30초, 상한 240초).
  // Claude 세션은 세트에 적힌 휴식 그대로(미달 +30초 자가조절 없음).
  var restDuration = isClaudeSession() ? claudeRestSec(exercise, set) : resolveRestSec(exercise, set);
  var nextExerciseIdx = null;

  // 길항근 슈퍼세트: 페어의 앞 종목을 끝냈으면 짧게 쉬고 상대 종목으로 넘어간다.
  // 벽시계 시간은 줄지만 각 근육이 실제로 쉬는 시간은 오히려 늘어난다 (Zhang 2025 −37%, 근비대 동등).
  var partnerIdx = exercise.supersetWith;
  if (!set.isWarmup && typeof partnerIdx === 'number' && state.activeSession.exercises[partnerIdx]) {
    var partner = state.activeSession.exercises[partnerIdx];
    var partnerHasPending = (partner.sets || []).some(function(ps) { return !ps.completed && !ps.isWarmup; });
    var isFirstOfPair = s.exerciseIdx < partnerIdx;
    if (partnerHasPending) {
      restDuration = supersetRestSec(exercise, partner, isFirstOfPair);
      if (isFirstOfPair) nextExerciseIdx = partnerIdx;
    }
  }

  state.restTimer = {
    startTime: Date.now(),
    duration: restDuration,
    exerciseIdx: s.exerciseIdx,
    setIdx: s.setIdx,
    nextExerciseIdx: nextExerciseIdx,
    label: set.role && SET_ROLE_KR[set.role] ? SET_ROLE_KR[set.role] + ' 완료' : ''
  };
  state.editingSet = null;
  saveActiveSession();
  saveRestTimer();

  // 6-C① 세트완료 pop: 영구 저장 안 되는 임시 state에만 표시(새로고침/복원 시 잔류·무한 반복 방지)
  state._justCompletedSet = { ex: s.exerciseIdx, set: s.setIdx };
  render();
  startRestTimerTick();
  // pop은 1회만: 잠시 후 임시 플래그 해제(다음 tick 재렌더에서 반복 안 되도록)
  setTimeout(function() { state._justCompletedSet = null; }, 600);
};

// 휴식 건너뛰기
window.skipRest = function() {
  state.restTimer = null;
  saveRestTimer();
  render();
};

// 휴식 +30초 / −10초 — 화면을 다시 그리지 않고 숫자·링만 고친다.
window.addRestTime = function() { adjustRestTime(30); };
window.subtractRestTime = function() { adjustRestTime(-10); };
function adjustRestTime(delta) {
  var rt = state.restTimer;
  if (!rt) return;
  var elapsed = Math.floor((Date.now() - rt.startTime) / 1000);
  var next = rt.duration + delta;
  if (next <= elapsed) { window.skipRest(); return; }   // 줄여서 이미 지난 시간이면 휴식을 끝낸다(소리 없이)
  rt.duration = next;
  saveRestTimer();
  sessionPaintDynamic();
}

// ═══════════════════════════════════════════════
// 운동 세션 1초 시계 — 흐르는 시간 + 휴식 숫자·링만 id 로 고친다(매초 render() 금지).
// 휴식이 끝나는 순간에만 한 번 render() 한다. 시트·입력칸이 열려 있으면 그것도 미룬다
// (시트를 닫을 때 render 가 휴식 없는 화면을 그린다).
// ═══════════════════════════════════════════════
var restTickerInterval = null;   // 이름은 옛 휴식 타이머 그대로(core.js 복원이 startRestTimerTick 을 부른다)
var sessionRuntime = { wakeLock: null, wakeLockPending: false, visHandler: null, audioCtx: null };

function startRestTimerTick() { sessionEnsureRuntime(); }

function sessionEnsureRuntime() {
  if (!state.activeSession) return;
  if (!restTickerInterval) restTickerInterval = setInterval(sessionTick, 1000);
  sessionRequestWakeLock();
  if (!sessionRuntime.visHandler && typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    sessionRuntime.visHandler = function() {
      if (document.visibilityState !== 'visible' || !state.activeSession) return;
      sessionRequestWakeLock();          // 화면이 꺼졌다 켜지면 브라우저가 잠금을 풀어 둔다 — 다시 요청
      sessionTick();
    };
    document.addEventListener('visibilitychange', sessionRuntime.visHandler);
  }
}

function sessionStopRuntime() {
  if (restTickerInterval) { clearInterval(restTickerInterval); restTickerInterval = null; }
  sessionReleaseWakeLock();
  if (sessionRuntime.visHandler) {
    try { document.removeEventListener('visibilitychange', sessionRuntime.visHandler); } catch (e) {}
    sessionRuntime.visHandler = null;
  }
  if (sessionRuntime.audioCtx) { try { sessionRuntime.audioCtx.close(); } catch (e) {} sessionRuntime.audioCtx = null; }
}

function sessionTick() {
  if (!state.activeSession) { sessionStopRuntime(); return; }
  var rt = state.restTimer;
  if (rt && Math.floor((Date.now() - rt.startTime) / 1000) >= rt.duration) { finishRestTimer(); return; }
  sessionPaintDynamic();
}

// 시트·입력칸이 떠 있는가 — 이때는 화면을 통째로 다시 그리지 않는다.
function sessionOverlayOpen() {
  if (state.editingSet || state.exerciseMenuOpen || state.exerciseSwapOpen || state.setSchemeOpen ||
      state.topSetSheet || state.muscleMapZoom || state.lastRecordOpen || state.exerciseEdit) return true;
  if (typeof document !== 'undefined' && document && document.activeElement) {
    var tag = String(document.activeElement.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
  }
  return false;
}

function finishRestTimer() {
  state.restTimer = null;
  saveRestTimer();
  try { if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
  sessionBeep();
  if (sessionOverlayOpen()) {
    var t = document.getElementById('rest-time-text');
    if (t) t.textContent = '0:00';
    return;
  }
  render();
}

// 휴식 끝 소리 — mobilityBeep 과 같은 방식(Web Audio, 파일 없이). mobilityBeep 을 그대로 부르지 않는 까닭:
// render() 가 웜업 가이드가 없으면 mobilityStopRuntime 으로 그 AudioContext 를 닫아, 소리가 나자마자 끊긴다.
// 세트 완료를 누를 때(사용자 동작) 미리 깨워 두어야 폰에서 막히지 않는다(sessionPrimeAudio).
function sessionAudioCtx() {
  if (typeof window === 'undefined') return null;
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    if (!sessionRuntime.audioCtx) sessionRuntime.audioCtx = new AC();
    if (sessionRuntime.audioCtx.resume) { try { sessionRuntime.audioCtx.resume(); } catch (e) {} }
    return sessionRuntime.audioCtx;
  } catch (e) { return null; }
}
function sessionPrimeAudio() { sessionAudioCtx(); }
function sessionBeep() {
  var ctx = sessionAudioCtx();
  if (!ctx) return;
  try {
    [0, 0.28].forEach(function(at) {
      var osc = ctx.createOscillator();
      var g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 1046;
      osc.connect(g); g.connect(ctx.destination);
      var t0 = ctx.currentTime + at;
      g.gain.setValueAtTime(0.25, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      osc.start(t0);
      osc.stop(t0 + 0.22);
    });
  } catch (e) {}
}

// 화면 꺼짐 방지 — 웨이트 세션이 열려 있는 동안. 실패해도 시계는 벽시계 기준이라 문제없다.
function sessionRequestWakeLock() {
  if (sessionRuntime.wakeLock || sessionRuntime.wakeLockPending) return;
  if (typeof navigator === 'undefined' || !navigator.wakeLock || !navigator.wakeLock.request) return;
  if (typeof document !== 'undefined' && document && document.visibilityState && document.visibilityState !== 'visible') return;
  try {
    sessionRuntime.wakeLockPending = true;
    navigator.wakeLock.request('screen').then(function(lock) {
      sessionRuntime.wakeLockPending = false;
      if (!state.activeSession) { try { lock.release(); } catch (e) {} return; }
      sessionRuntime.wakeLock = lock;
      if (lock && lock.addEventListener) lock.addEventListener('release', function() { sessionRuntime.wakeLock = null; });
    }).catch(function() { sessionRuntime.wakeLockPending = false; });
  } catch (e) { sessionRuntime.wakeLockPending = false; }
}
function sessionReleaseWakeLock() {
  var lock = sessionRuntime.wakeLock;
  sessionRuntime.wakeLock = null;
  if (lock && lock.release) { try { lock.release(); } catch (e) {} }
}

// 흐르는 시간 글자 — 1시간 전엔 '18:42', 넘으면 '1:05:09'.
function formatSessionClock(ms) {
  var sec = Math.max(0, Math.floor(ms / 1000));
  var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  var mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
  return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
}
function formatRestClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}
function restRemainingSec(rt) {
  if (!rt) return 0;
  return Math.max(0, rt.duration - Math.floor((Date.now() - rt.startTime) / 1000));
}
var REST_RING_C = 779.11;   // 2π × 124 (시안 s4 링)
function restRingDash(left, total) {
  var p = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  return (REST_RING_C * p).toFixed(2) + ' ' + REST_RING_C;
}

function sessionPaintDynamic() {
  var s = state.activeSession;
  if (!s || typeof document === 'undefined' || !document || !document.getElementById) return;
  var clock = document.getElementById('ws-clock');
  if (clock) clock.textContent = formatSessionClock(Date.now() - s.startTime);
  var rt = state.restTimer;
  if (!rt) return;
  var left = restRemainingSec(rt);
  var t = document.getElementById('rest-time-text');
  if (t) t.textContent = formatRestClock(left);
  var tot = document.getElementById('rest-total');
  if (tot) tot.textContent = formatRestClock(rt.duration);
  var ring = document.getElementById('rest-ring-fg');
  if (ring && ring.setAttribute) ring.setAttribute('stroke-dasharray', restRingDash(left, rt.duration));
}

// 세션 화면 '자극 근육' 펼침 상태.
// <details> 의 펼침은 DOM 에만 남는데 휴식 타이머가 매초 render()로 화면을 통째로 새로 그린다 —
// 그래서 쉬는 동안 펴 둔 인체도가 1초 만에 도로 접혔다. 여기서 state 에만 적고 **재렌더는 하지 않는다**
// (브라우저가 이미 열고 닫은 뒤라 다시 그릴 이유가 없고, 그리면 스크롤이 튄다).
// 값은 "펼쳐 둔 종목 번호" — 종목이 바뀌면 비교가 어긋나 자동으로 접힌다(따로 지울 필요 없음).

// 종목 변경 (이동)
window.goToExercise = function(idx) {
  if (state.activeSession) {
    state.muscleMapZoom = null;   // 종목이 바뀌면 열려 있던 자극 근육 확대는 닫는다
    var cur = state.activeSession.currentExerciseIdx;
    state._exSwipeDir = (idx === cur) ? null : (idx > cur ? 'next' : 'prev'); // 6-C② 들어오는 카드 방향
    state.activeSession.currentExerciseIdx = idx;
    saveActiveSession();
    render();
    state._exSwipeDir = null; // 1회만(다음 tick 재렌더에서 반복 안 되도록)
  }
};

// ═══════════════════════════════════════════════
// 종목 메뉴 (교체 · 다음에 추가 · 건너뛰기)
// ═══════════════════════════════════════════════
// 운동 중 "종목 단위"로 할 수 있는 일이 셋이 되어 헤더 ··· 버튼을 메뉴로 만들었다.
// 종목 고르기 화면(시트)은 교체·추가가 **같은 것을 공유**한다 — state.exercisePickerMode 만 다르다.

window.openExerciseMenu = function() {
  state.exerciseMenuOpen = true;
  render();
};

window.closeExerciseMenu = function() {
  state.exerciseMenuOpen = false;
  render();
};

// 종목 메뉴에서 이어지는 갈래. 메뉴를 닫고 시트를 연다 —
// 안 닫으면 시트 뒤에 메뉴가 남아 뒤로가기를 두 번 눌러야 세션으로 돌아온다.
window.openSetSchemeFromMenu = function() {
  state.exerciseMenuOpen = false;
  openSetSchemeSheet();
};

window.openExerciseSwap = function() {
  state.exercisePickerScope = 'session';
  state.exercisePickerIdx = null;
  state.exerciseMenuOpen = false;
  state.exercisePickerMode = 'swap';
  state.exerciseSwapOpen = true;
  state._swapQuery = '';
  render();
};

// 현재 종목 **바로 다음 순서**에 새 종목 넣기 (같은 시트를 추가 모드로 연다)
window.openExerciseAdd = function() {
  state.exercisePickerScope = 'session';
  state.exercisePickerIdx = null;
  state.exerciseMenuOpen = false;
  state.exercisePickerMode = 'add';
  state.exerciseSwapOpen = true;
  state._swapQuery = '';
  render();
};

window.closeExerciseSwap = function() {
  state.exerciseSwapOpen = false;
  state.exercisePickerMode = 'swap';
  state.exercisePickerScope = 'session';
  state.exercisePickerIdx = null;
  state._swapQuery = '';
  render();
};

function isExerciseAddMode() {
  return state.exercisePickerMode === 'add';
}

// ═══════════════════════════════════════════════
// 세트법(세트 스킴) 변경 · 슈퍼세트 해제 · 강도기법 제안
// ═══════════════════════════════════════════════

// 건너뛴 종목을 되살린다 — 떼어 뒀던 세트를 도로 붙이고 표시를 지운다.
// 되돌리기·종목 교체·세트법 변경이 이걸 공유한다: 세트를 다시 짜는 순간 그 종목은 더 이상 "건너뜀"이 아니다.
// 반환값은 "건너뛴 상태였는가" — 호출부가 뒤처리(세트가 0개면 새로 만들기)를 판단하는 데 쓴다.
function restoreSkippedSets(ex) {
  if (!ex || !ex.skipped) return false;
  if (Array.isArray(ex.skippedSets) && ex.skippedSets.length) {
    ex.sets = (ex.sets || []).concat(ex.skippedSets);
  }
  delete ex.skippedSets;
  delete ex.skipped;
  return true;
}

// 진행 중인 종목의 **미완료 세트만** 다시 만든다 (완료한 기록은 그대로 보존).
// 세트법 변경 · 종목 교체 · 건너뛰기 되돌리기가 이 한 규칙을 공유한다 — 세 곳이 따로 놀면
// 같은 상황에서 서로 다른 세트가 나온다(#72 2차 #10).
//
// 규칙
//  · 남은 워킹세트 **개수 그대로** 다시 만든다. 자리가 모자라면 expandRampSteps 가 핵심 세트부터
//    남긴다(탑 우선). 앞에서 잘라내면 내림 램프(탑세트·역피라미드)의 탑이 통째로 사라지고,
//    머리글만 "탑세트"라고 말한다 — 자동 디로드도 그 종목에서 영영 발동하지 못한다(2차 #7).
//  · opts.baseWeight = 기준 무게 고정(사용자가 확정한 탑 무게 · 그 세션이 이미 쓰던 무게).
//    안 넘기면 추천 엔진이 정한다 — 종목이 바뀐 교체 경로가 그 경우다.
//  · 미완료 워밍업은 그대로 데려간다. 워밍업 하나를 끝냈다고 나머지가 사라지면 안 된다(2차 #17).
//  · 재구성 뒤 자동 디로드를 다시 적용한다. 세트 객체가 갈리면서 표식(autoDeloaded)이 사라지면
//    반복 수를 정정해도 디로드가 영영 안 풀린다(2차 #11).
//  · opts.freshExercise = **종목이 통째로 바뀌었다**(교체). 그러면 이 함수의 입력 중 ex.name 만
//    새 종목 것이고 나머지(lastWeight · 완료 세트의 role · 자동 디로드 판정)는 전부 옛 종목 것이다.
//    그대로 쓰면 옛 종목의 무게가 새어 들고, 새 종목이 자기 탑세트를 못 받고, 옛 종목의 실패
//    판정으로 감량된 채 시작한다(3차 H4). keepWarmups:false 와 같은 이유·같은 자리다.
function rebuildPendingSets(ex, opts) {
  opts = opts || {};
  restoreSkippedSets(ex);   // 건너뛴 종목의 세트를 다시 짜면 건너뛰기는 자동으로 풀린다
  var fresh = !!opts.freshExercise;
  var all = ex.sets || [];
  var doneSets = all.filter(function(s) { return s.completed; });
  // 아직 아무것도 안 한 종목만 워밍업을 새로 만든다. 이미 시작했으면 남은 워밍업을 그대로 옮긴다.
  // 예외는 종목 교체다(keepWarmups: false) — 옛 종목의 무게로 만든 워밍업이라 새 종목엔 안 맞는다.
  var regenWarmup = doneSets.length === 0;
  var keepWarmups = opts.keepWarmups !== false;
  var keptWarmups = (regenWarmup || !keepWarmups) ? []
    : all.filter(function(s) { return !s.completed && s.isWarmup; });
  var pendingWorking = (opts.sets !== undefined && opts.sets !== null) ? opts.sets
    : all.filter(function(s) { return !s.completed && !s.isWarmup && !isSetExtension(s); }).length;

  var plan = getSessionSetPlan(ex.name, fresh ? null : ex.lastWeight, ex.targetReps, {
    sets: pendingWorking,          // 0 = 본 세트를 다 끝냈다 → 연장 스킴(드롭)만 붙는다
    warmup: regenWarmup,
    baseWeight: opts.baseWeight,
    // 탑세트를 이미 했으면 남은 자리에 탑을 또 만들지 않는다 (한 종목에 탑은 하나다).
    // 교체는 예외 — 완료된 탑은 **옛 종목**의 것이라 새 종목은 자기 탑을 받아야 한다.
    topDone: !fresh && !!completedTopSet(ex)
  });
  ex.targetReps = repRangeToStr(plan.repRange);
  ex.scheme = plan.scheme;
  ex.sets = doneSets.concat(keptWarmups, plan.sets);
  // 자동 디로드는 완료된 탑세트의 반복 수를 보고 남은 백오프를 깎는다 — 교체 뒤에 돌리면
  // 옛 종목의 실패 판정으로 새 종목의 첫 세트가 감량된다.
  if (!fresh && !isClaudeSession()) applyTopSetAutoDeload(ex);   // Claude 세션은 자동 조정 없음
  return plan;
}

// 슈퍼세트 페어 연결 해제 (양쪽 모두)
function unlinkSuperset(exercises, idx) {
  if (!Array.isArray(exercises) || !exercises[idx]) return;
  var partnerIdx = exercises[idx].supersetWith;
  if (typeof partnerIdx === 'number' && exercises[partnerIdx]) {
    delete exercises[partnerIdx].supersetWith;
    delete exercises[partnerIdx].supersetKr;
  }
  delete exercises[idx].supersetWith;
  delete exercises[idx].supersetKr;
}

window.openSetSchemeSheet = function() {
  if (isClaudeSession()) return;   // Claude 세션은 세트법 재배정 없음 (설계서 결정 5)
  state.setSchemeOpen = true;
  state.exerciseSwapOpen = false;
  state.exerciseMenuOpen = false;
  render();
};

window.closeSetSchemeSheet = function() {
  state.setSchemeOpen = false;
  render();
};

// 세트법 전환 토스트 문구. **실제로 바뀐 무게만** 말한다 —
// 전환 전후로 들 무게가 같은데 숫자를 붙이면, 화면 어디에도 없는 수를 말하게 된다.
// before/after = 전환 전후로 **앞으로 들** 기준 세트 무게(schemeBaseSet) — 카드의 큰 숫자
// (sessionReferenceSet)와는 다른 질문이다. 완료한 탑까지 세면 남은 세트가 아무리 바뀌어도
// before == after 라 정작 바뀐 숫자를 감추고, 없는 탑 무게를 말하게 된다(3차 M2).
function schemeChangeToastText(exerciseName, requestedScheme, appliedScheme, before, after) {
  // 감량 기반 스킴은 내려갈 자리가 없으면 스트레이트로 접힌다 — 그때 "피라미드로 바꿨어요"라고
  // 알리면 화면(스트레이트)과 말이 어긋난다. **실제로 적용된 스킴**과 **접힌 이유**를 그대로 알린다.
  var applied = appliedScheme || requestedScheme;
  var kr = (SET_SCHEMES[applied] && SET_SCHEMES[applied].kr) || '';
  if (applied !== requestedScheme) {
    // 이유는 둘이다: 무게를 아예 모르거나(맨몸·미측정), 알지만 한 칸 아래가 없을 만큼 가볍거나.
    // 화면에 4kg이 보이는 채로 "무게를 모른다"고 하면 앱이 거짓말을 한다(2차 #15).
    return (typeof after === 'number' && after > 0)
      ? kr + josa(kr, '으로', '로') + ' 했어요. 무게가 낮아 감량할 자리가 없어요'
      : kr + josa(kr, '으로', '로') + ' 했어요. 무게를 모르는 종목이라 감량을 못 해요';
  }
  if (typeof after !== 'number' || after === before) return kr + josa(kr, '으로', '로') + ' 바꿨어요';
  // 램프 스킴은 이 무게가 **탑세트** 무게다(나머지 단은 여기서 감량된다) → 어느 세트 값인지 밝힌다.
  var hasTop = (SET_SCHEMES[applied].build.steps || []).some(function(st) { return st.role === 'top'; });
  var label = isReverseProgression(exerciseName) ? '보조 ' : (hasTop ? '탑 ' : '');
  return kr + josa(kr, '으로', '로') + ' 바꿨어요, ' + label + (Math.round(after * 10) / 10) + 'kg';
}

// 전환이 물려줄 기준 무게 = **앞으로 들 세트** 중 가장 어려운 세트(3차 H5·M2).
// 남은 워킹세트가 없을 때만 세션 기준 세트로 돌아간다 — 본 세트를 다 끝낸 뒤 드롭을 붙이는
// 경우가 그것뿐이고, 그때는 마지막으로 든 무게가 유일한 기준이다(2차 #9).
function schemeBaseSet(ex) {
  return pendingReferenceSet(ex) || sessionReferenceSet(ex);
}

// 고른 세트법을 지금 세션에 적용한다.
// **무게는 앱이 다시 매기지 않는다** — 그 세션이 이미 쓰던 기준 세트 무게를 그대로 물려주고
// 사다리(배율)만 새로 만든다. 그래서 손수 고친 무게·자동 디로드가 전환으로 사라지지 않는다.
// baseWeight를 넘기는 곳은 탑세트 무게 입력 하나뿐이고, 그 값은 사용자가 확정한 숫자다.
function applySchemeToSession(ex, schemeId, baseWeight) {
  if (isClaudeSession()) return null;   // Claude 세션은 세트법 재배정 없음 (설계서 결정 5)
  // 저장 자체가 거부되면(재활 잠금·없는 스킴 id) 세트도 건드리지 않는다. 반환값을 버리면
  // 시트를 거쳐 들어온 경로가 재활 종목의 세트법을 바꿔 버린다(3차 H2).
  if (!setSetSchemeOverride(ex.name, schemeId)) {
    state.setSchemeOpen = false;
    state.topSetSheet = null;
    render();
    showToast('재활 종목은 세트법을 바꿀 수 없어요');
    return null;
  }
  var refSet = schemeBaseSet(ex);
  var before = refSet ? refSet.weight : null;
  var base = (baseWeight !== undefined && baseWeight !== null) ? baseWeight
    : (refSet ? refSet.weight : undefined);
  var plan = rebuildPendingSets(ex, { baseWeight: base });
  state.setSchemeOpen = false;
  state.topSetSheet = null;
  saveActiveSession();
  render();
  var afterSet = schemeBaseSet(ex);
  showToast(schemeChangeToastText(ex.name, schemeId, plan.scheme, before, afterSet ? afterSet.weight : null));
  return plan;
}

// 사용자가 세트법을 고름 — 종목별 override로 저장되어 다음 세션에도 유지된다.
window.applySetScheme = function(schemeId) {
  var session = state.activeSession;
  if (!session || isClaudeSession()) return;
  var ex = session.exercises[session.currentExerciseIdx];
  if (!ex) return;
  // setSetSchemeOverride 와 같은 판정 (재활 잠금 · 없는 스킴 id). 아래 가드보다 먼저 걸러야
  // 재활 종목이 "이미 쓰고 있어요"가 아니라 이유를 그대로 듣는다.
  var rules = EXERCISE_CLASS_RULES[getExerciseClass(ex.name)];
  if (rules.lockScheme || !SET_SCHEMES[schemeId]) {
    showToast('재활 종목은 세트법을 바꿀 수 없어요');
    return;
  }
  // 건너뛴 종목은 세트를 다시 짜는 순간 되살아난다. 건너뛰기 자체가 확인 팝업을 거치는 결정이라
  // 그 반대편도 조용히 넘어가면 안 된다(2차 #13).
  if (ex.skipped) {
    var idx = session.currentExerciseIdx;
    state.setSchemeOpen = false;
    render();
    showConfirm('건너뛴 종목이에요. 되살릴까요?', function() {
      unskipExercise(idx);
      openSetSchemeSheet();
    }, { confirmLabel: '되살리기' });
    return;
  }
  // 지금 **실제로 적용 중인** 세트법과 같으면 바꿀 게 없다. 저장된 선택(getSetScheme)이 아니라
  // ex.scheme 을 보는 이유: 무게가 없어 스트레이트로 접힌 종목은 저장 선택이 피라미드로 남아 있어,
  // 그걸 비교하면 무게가 생긴 뒤에도 "이미 쓰고 있어요"만 뜨고 복구가 영영 막힌다(2차 #8).
  // 탑세트만 예외다 — 세트법이 같아도 **탑 무게를 고치는 일**이 남아 있다(아래 시트가 수정용).
  if (schemeId !== 'top_backoff' && schemeId === sessionSchemeOf(ex)) {
    // 세트는 안 바뀌어도 **선택은 확정한다.** 저장을 건너뛰면 접힌 종목(저장은 피라미드, 화면은
    // 스트레이트)에서 사용자가 고른 스트레이트가 저장되지 않아, 무게가 생기는 순간 마지막 선택과
    // 다른 세트법으로 조용히 돌아간다(3차 M4).
    setSetSchemeOverride(ex.name, schemeId);
    state.setSchemeOpen = false;
    render();
    showToast('이미 쓰고 있는 세트법이에요');
    return;
  }
  // 본 세트를 다 끝낸 뒤에도 **드롭은 붙일 수 있다** — 드롭은 마지막 세트의 연장이기 때문이다.
  // 그 외 세트법은 새로 만들 세트가 없으니 선택만 저장하고 다음 세션으로 넘긴다(2차 #9).
  // 탑세트도 이 가드를 지나야 한다. 무게를 입력받은 뒤에 세트가 하나도 안 바뀌면 사용자는
  // 이번 세션이 바뀐 줄 안다 — "바꿨어요" 토스트까지 뜬다(3차 M5).
  var build = SET_SCHEMES[schemeId].build || {};
  if (!pendingWorkingSets(ex).length && build.pattern !== 'extend') {
    setSetSchemeOverride(ex.name, schemeId);
    state.setSchemeOpen = false;
    saveActiveSession();
    render();
    showToast('남은 세트가 없어요. 다음 세션부터 ' + SET_SCHEMES[schemeId].kr + josa(SET_SCHEMES[schemeId].kr, '이에요', '예요'));
    return;
  }
  // 탑세트는 무게가 곧 처방이라 앱이 정하지 않고 **물어본다**. 이미 탑세트면 같은 시트가 수정용이다.
  if (schemeId === 'top_backoff') {
    openTopSetWeightSheet();
    return;
  }
  applySchemeToSession(ex, schemeId);
};

// ═══════════════════════════════════════════════
// 탑세트 무게 입력 시트 — 앱이 정하지 않고 사용자가 확정한다
// ═══════════════════════════════════════════════
// 탑세트는 "오늘 가장 무겁게 드는 1세트"라 무게가 곧 처방이다. 추정 1RM에서 역산해 앱이 정하던
// 방식은 증량 엔진(더블 프로그레션)과 충돌해 폐기했다 — 대신 최근 실측을 미리 채워 주고 확정은
// 사용자가 누른다. 확인을 누르기 전에는 세트가 하나도 바뀌지 않는다.

window.openTopSetWeightSheet = function() {
  var session = state.activeSession;
  if (!session || isClaudeSession()) return;
  var idx = session.currentExerciseIdx;
  var ex = session.exercises[idx];
  if (!ex) return;
  var sheet = topSetPrefill(ex);
  // 대상 종목을 **못박는다.** 시트에 뜬 숫자는 이 종목의 무게라, 스와이프로 종목이 넘어간 뒤
  // 그대로 확인하면 엉뚱한 종목에 엉뚱한 무게가 처방된다(3차 H2).
  sheet.exIdx = idx;
  sheet.exName = ex.name;
  state.topSetSheet = sheet;
  state.setSchemeOpen = false;
  render();
};

window.closeTopSetWeightSheet = function() {
  state.topSetSheet = null;
  render();
};

// 시트를 **열 때 잡아 둔 그 종목**. 그 사이에 종목이 바뀌었으면 null 이다.
// 스텝퍼·직접 입력의 장비 격자, 확인 가능 판정이 전부 이 하나를 본다.
function topSetSheetExercise() {
  var sheet = state.topSetSheet;
  var session = state.activeSession;
  if (!sheet || !session) return null;
  var ex = session.exercises[sheet.exIdx];
  if (!ex || ex.name !== sheet.exName) return null;
  return ex;
}

// 미리 채울 무게와 그 출처. 순서대로 찾는다:
//  ① 이미 탑세트면 지금 탑 무게 (= 수정 모드)
//  ② **오늘 이 세션이 쓰고 있는 무게**(기준 세트) — 손수 고친 값·증량일의 새 무게가 여기 있다
//  ③ 최근 4세션에서 실제로 든 가장 무거운 무게
//  ④ 기존 추천 경로(getSessionSetPlan) — 첫 시도 종목이 여기로 온다
// 넷 다 없으면 weight: null. 빈 칸으로 두고 확인을 막는다 — **없던 무게를 앱이 만들지 않는다.**
//
// ②가 ③보다 앞이어야 하는 이유: 다른 세트법 전환은 전부 그 세션의 기준 세트 무게를 물려받는데
// 탑세트만 지난 세션 실측으로 되돌아갔다. 그래서 손수 올린 무게가 사라지고(3차 H3-a),
// 증량일에 무게만 지난 세션 값으로 되돌아가 더블 프로그레션 게이트가 얼어붙었다(3차 H3-b).
function topSetPrefill(ex) {
  if (sessionSchemeOf(ex) === 'top_backoff') {
    var tops = (ex.sets || []).filter(function(s) {
      return s && s.role === 'top' && typeof s.weight === 'number';
    });
    if (tops.length) return { weight: tops[0].weight, source: 'current' };
  }
  var refSet = sessionReferenceSet(ex);
  if (refSet && typeof refSet.weight === 'number') return { weight: refSet.weight, source: 'session' };

  var recent = recentTopWeight(ex.name);
  if (typeof recent === 'number') {
    // 2세션 연속 하한 미달로 감량이 확정된 종목이면 그 처방(prog.weight)을 넘지 못하게 잘라낸다 —
    // 아니면 지난 실측(더 무거운 값)을 미리 채워 놓고 감량 안내와 반대되는 무게를 보여주게 된다.
    var prog = getProgressiveRecommendation(ex.name, ex.targetReps);
    if (prog && prog.source === 'regress' && typeof prog.weight === 'number') {
      var clamped = isReverseProgression(ex.name)
        ? Math.max(recent, prog.weight)     // 역방향은 보조가 적을수록 어렵다
        : Math.min(recent, prog.weight);
      // 게이트가 실제로 값을 깎았으면 이건 더 이상 "지난 실측"이 아니라 오늘의 처방이다 —
      // source를 'plan'으로 바꿔야 시트가 "최근 실측"이 아니라 "오늘 추천"이라고 정확히 말한다.
      if (clamped !== recent) return { weight: clamped, source: 'plan' };
      recent = clamped;
    }
    return { weight: recent, source: 'recent' };
  }
  var plan = getSessionSetPlan(ex.name, ex.lastWeight, ex.targetReps, { sets: 1, warmup: false });
  if (typeof plan.weight === 'number') return { weight: plan.weight, source: 'plan' };
  return { weight: null, source: 'none' };
}

// 확인을 눌러도 되는 값인가. 역방향(어시스트)은 보조 0kg = 맨몸이 유효한 목표다.
function topSetWeightValid() {
  if (!state.topSetSheet) return false;
  var w = state.topSetSheet.weight;
  if (typeof w !== 'number') return false;
  var ex = topSetSheetExercise();
  return isReverseProgression(ex ? ex.name : '') ? w >= 0 : w > 0;
}

function currentSessionExercise() {
  var session = state.activeSession;
  if (!session) return null;
  return session.exercises[session.currentExerciseIdx] || null;
}

// 시트 안 숫자만 부분 갱신 (전체 render는 시트를 깜빡이게 하고 입력 포커스를 끊는다)
function updateTopSetSheetDisplay() {
  if (!state.topSetSheet) return;
  var w = state.topSetSheet.weight;
  var p = document.getElementById('topset-weight-value');
  if (p) p.textContent = (typeof w === 'number') ? formatWeight(w) : '0';
  var input = document.getElementById('topset-weight-input');
  if (input && input.style.display === 'none') input.value = (typeof w === 'number') ? w : '';
  var btn = document.getElementById('topset-confirm');
  if (btn) btn.disabled = !topSetWeightValid();
}

window.adjustTopSetWeight = function(delta) {
  if (!state.topSetSheet) return;
  var ex = topSetSheetExercise();
  if (!ex) return;
  var base = (typeof state.topSetSheet.weight === 'number') ? state.topSetSheet.weight : 0;
  state.topSetSheet.weight = roundUserWeight(Math.max(0, base + delta));
  updateTopSetSheetDisplay();
};

window.enterTopSetEditMode = function() {
  if (!state.topSetSheet) return;
  var p = document.getElementById('topset-weight-value');
  var input = document.getElementById('topset-weight-input');
  if (!p || !input) return;
  if (input.style.display !== 'none') return;   // 이미 입력 모드
  input.value = (typeof state.topSetSheet.weight === 'number') ? state.topSetSheet.weight : '';
  p.style.display = 'none';
  input.style.display = 'block';
  setTimeout(function() {
    input.focus();
    try { input.select(); } catch (e) {}
  }, 0);
};

// 입력 중에도 확인 버튼의 잠금을 **즉시** 푼다. blur 를 기다리면 숫자를 다 친 뒤에도 버튼이
// 잠겨 있어, 확인을 누른 첫 탭이 blur 에 먹히고 한 번 더 눌러야 한다(3차 M6).
window.syncTopSetInput = function() {
  var input = document.getElementById('topset-weight-input');
  var btn = document.getElementById('topset-confirm');
  if (!state.topSetSheet || !input || !btn) return;
  var n = parseFloat(input.value);
  var ex = topSetSheetExercise();
  btn.disabled = isNaN(n) || (isReverseProgression(ex ? ex.name : '') ? n < 0 : n <= 0);
};

window.commitTopSetEdit = function() {
  if (!state.topSetSheet) return;
  var ex = topSetSheetExercise();
  var input = document.getElementById('topset-weight-input');
  var p = document.getElementById('topset-weight-value');
  if (!input || !p || !ex) return;
  var n = parseFloat(input.value);
  // 입력을 그 종목 장비 단위로 스냅한다 (덤벨 2kg·그 외 5kg — 실행 불가 무게·오타 방지)
  if (!isNaN(n) && n >= 0) state.topSetSheet.weight = roundUserWeight(n);
  input.style.display = 'none';
  p.style.display = '';
  updateTopSetSheetDisplay();
};

window.confirmTopSetWeight = function() {
  if (!topSetWeightValid()) return;
  var ex = topSetSheetExercise();
  // 시트를 연 뒤 종목이 바뀌었으면(스와이프·되돌아가기) 조용히 취소한다. 시트의 숫자는
  // 연 시점의 종목 것이라, 지금 화면의 종목에 적용하면 엉뚱한 처방이 된다(3차 H2).
  if (!ex || ex !== currentSessionExercise()) {
    state.topSetSheet = null;
    render();
    return;
  }
  var weight = state.topSetSheet.weight;
  // 이미 끝낸 탑세트는 되돌릴 수 없다. 그보다 무거운 값을 받으면 남은 백오프(백오프 비율 90%·경량 85%)가
  // 끝낸 탑보다 무거워지고, 토스트는 존재하지 않는 탑 무게를 말한다(3차 M1).
  var doneTop = completedTopSet(ex);
  if (doneTop && typeof doneTop.weight === 'number') {
    weight = isReverseProgression(ex.name)
      ? Math.max(weight, doneTop.weight)    // 역방향은 보조가 적을수록 어렵다
      : Math.min(weight, doneTop.weight);
  }
  applySchemeToSession(ex, 'top_backoff', weight);
};

// 슈퍼세트 제안 해제 (기구가 붐비거나 힘들 때 — 사용자 판단 존중)
window.releaseSuperset = function() {
  var session = state.activeSession;
  if (!session) return;
  unlinkSuperset(session.exercises, session.currentExerciseIdx);
  state.setSchemeOpen = false;
  saveActiveSession();
  render();
  showToast('슈퍼세트를 풀었어요. 따로 진행해요');
};

// 종목 후보 목록 HTML. 검색어 없음 = 같은 부위(기존 동작), 검색어 있음 = 전체 종목 검색.
// 등록 안 된 이름은 "그대로" 카드로 자유 입력 허용.
// 교체(swap)와 추가(add)가 이 목록을 공유한다 — 다른 건 버튼 문구와 눌렀을 때 부르는 함수뿐이다.
// 종목 고르기 시트가 지금 무엇을 가리키고 있는가.
// 운동 중이면 현재 종목, AI 루틴 미리보기면 편집 시트에서 넘겨받은 index 다.
// 두 화면이 같은 목록·검색·정렬을 쓰기 위한 단일 진입점이다.
function exercisePickerContext() {
  if (state.exercisePickerScope === 'preview') {
    var r = state.generatedRoutine;
    var list = (r && r.exercises) || null;
    var i = state.exercisePickerIdx;
    if (!list || !list[i]) return null;
    return { scope: 'preview', exercises: list, idx: i, exercise: list[i] };
  }
  var session = state.activeSession;
  if (!session || !session.exercises[session.currentExerciseIdx]) return null;
  return { scope: 'session', exercises: session.exercises, idx: session.currentExerciseIdx,
           exercise: session.exercises[session.currentExerciseIdx] };
}

function buildSwapListHtml(query) {
  var ctx = exercisePickerContext();
  if (!ctx) return '';
  var session = { exercises: ctx.exercises };
  var exercise = ctx.exercise;
  // 미리보기 종목은 targetReps 대신 reps 를 들고 있다 — 목록의 "지난 무게 → 추천" 힌트가 이 값을 쓴다.
  if (!exercise.targetReps && exercise.reps) exercise = Object.assign({}, exercise, { targetReps: exercise.reps });
  var addMode = isExerciseAddMode();
  var actionFn = addMode ? 'addExerciseAfterCurrent' : 'swapCurrentExercise';
  // 줄마다 '교체 →'를 반복하면 그 글자가 목록의 배경이 된다 → 줄 끝 회색 꺾쇠 하나(pickRowHtml).
  var curInfo = EXERCISE_BODY_PART_MAP[exercise.name] || getExercisePart(exercise.name);
  var primary = curInfo ? curInfo.primary : null;
  var compound = curInfo ? curInfo.compound : null;

  var norm = function(s) { return String(s).replace(/\s+/g, '').toLowerCase(); };
  var q = String(query || '').trim();
  var nq = norm(q);

  // 헬스장에 없는 기구 종목은 후보에서 뺀다 (아래 "그대로 추가"로는 여전히 자유 입력 가능)
  var candidates;
  if (!nq) {
    // 같은 primary 부위의 다른 종목 — compound 일치 우선 정렬 (기존 동작)
    candidates = (primary ? (EXERCISES_BY_PRIMARY[primary] || []) : [])
      .filter(function(name) { return canonicalExerciseName(name) !== canonicalExerciseName(exercise.name) && isExerciseAvailable(name); })
      .sort(function(a, b) {
        var ai = EXERCISE_BODY_PART_MAP[a].compound === compound ? 0 : 1;
        var bi = EXERCISE_BODY_PART_MAP[b].compound === compound ? 0 : 1;
        return ai - bi;
      });
  } else {
    // 전체 종목에서 검색 (공백 무시 부분일치), 같은 부위 우선.
    // 별칭 표기도 **검색 대상에는 남기고** 결과만 표준명으로 접는다 — 별칭을 검색에서 아예 빼면
    // 어순이 뒤집힌 쌍('체스트 프레스 머신' ↔ '머신 체스트 프레스')은 옛 이름으로 검색했을 때
    // 결과가 0건이 된다. 사용자의 저장된 기록에 아직 남아 있는 이름이라 반드시 찾혀야 한다.
    var seenCanon = {};
    candidates = Object.keys(EXERCISE_BODY_PART_MAP)
      .filter(function(name) { return norm(name).indexOf(nq) !== -1 && isExerciseAvailable(name); })
      .map(function(name) {
        var canon = canonicalExerciseName(name);
        return EXERCISE_BODY_PART_MAP[canon] ? canon : name; // 표준명이 종목표에 있을 때만 접는다
      })
      .filter(function(name) {
        if (name === canonicalExerciseName(exercise.name)) return false; // 자기 자신 제외
        if (seenCanon[name]) return false;                               // 별칭·표준명 중복 제거
        seenCanon[name] = true;
        return true;
      })
      .sort(function(a, b) {
        var ap = EXERCISE_BODY_PART_MAP[a].primary === primary ? 0 : 1;
        var bp = EXERCISE_BODY_PART_MAP[b].primary === primary ? 0 : 1;
        if (ap !== bp) return ap - bp;
        return a.localeCompare(b, 'ko');
      });
  }

  var partKr = function(name) {
    var info = EXERCISE_BODY_PART_MAP[name];
    return (info && BODY_PART_KR[info.primary]) || '';
  };

  // 추가 모드에서는 "이미 오늘 루틴에 있는 종목"을 알려준다 (막지는 않는다 — 일부러 두 번 넣는 사람도 있다)
  var inSession = {};
  if (addMode) {
    session.exercises.forEach(function(e) {
      if (e && e.name) inSession[canonicalExerciseName(e.name)] = true;
    });
  }

  var listHtml = candidates.map(function(name) {
    var info = EXERCISE_BODY_PART_MAP[name];
    var tag = info && info.compound ? '복합' : '고립';
    var part = partKr(name);
    var prog = getProgressiveRecommendation(name, exercise.targetReps);
    var swapPre = isReverseProgression(name) ? '보조 ' : '';
    var hint = prog && prog.previousWeight !== undefined
      ? '지난 ' + swapPre + prog.previousWeight + 'kg → ' + swapPre + prog.weight + 'kg'
      : (prog ? swapPre + prog.weight + 'kg' + (swapPre ? ' (첫 시도)' : ' (1RM 추정)') : '무게 미정');
    // 한 줄에 가운뎃점은 1개까지 — 부위와 종류는 띄어 쓰고, 「오늘 이미 있음」은 쉼표로 잇는다.
    if (addMode && inSession[canonicalExerciseName(name)]) hint = '오늘 이미 있음, ' + hint;
    return pickRowHtml(actionFn + '(\'' + name.replace(/'/g, "\\'") + '\')', name,
      (nq && part ? part + ' ' : '') + tag + ' · ' + hint);
  }).join('');

  // 등록 안 된 이름 → 입력한 그대로 쓰기 허용
  // XSS 방지: 사용자 입력을 onclick 문자열에 넣지 않고 전역 state에서 직접 읽는다
  if (q && !EXERCISE_BODY_PART_MAP[q]) {
    listHtml += pickRowHtml(actionFn + '(String(state._swapQuery || \'\').trim())',
      '“' + escapeHtml(q) + '”',
      '목록에 없는 종목이에요. 이 이름 그대로 ' + (addMode ? '추가해요' : '바꿔요'), { dashed: true });
  }

  if (!listHtml) {
    listHtml = '<p class="text-xs text-stone-500 text-center py-4">' +
      (addMode ? '넣을 만한 종목이 없어요.' : '교체 가능한 종목이 없어요.') +
      ' 검색해서 전체 종목에서 찾아보세요.</p>';
  }
  return listHtml;
}

// 검색 입력 → 목록만 부분 갱신 (전체 render 시 input 포커스가 날아가는 것 방지)
window.updateSwapSearch = function(q) {
  state._swapQuery = q;
  var el = document.getElementById('swap-list');
  if (el) el.innerHTML = buildSwapListHtml(q);
};

window.swapCurrentExercise = function(newName) {
  var ctx = exercisePickerContext();
  if (!ctx) { closeExerciseSwap(); return; }
  if (ctx.scope === 'preview') { swapPreviewExercise(ctx, newName); return; }
  var idx = ctx.idx;
  var ex = ctx.exercise;
  if (!ex || ex.name === newName) {
    state.exerciseSwapOpen = false;
    render();
    return;
  }

  // 완료된 본 세트가 있으면 경고 (앱 스타일 확인 팝업)
  var doneCount = (ex.sets || []).filter(function(s) { return s.completed && !s.isWarmup; }).length;
  if (doneCount > 0) {
    showConfirm(
      '이미 완료한 ' + doneCount + '세트가 있어요.\n종목을 바꾸면 그 기록이 새 종목으로 옮겨갑니다.',
      function() { applyExerciseSwap(ex, newName); },
      { confirmLabel: '종목 변경' }
    );
    return;
  }
  applyExerciseSwap(ex, newName);
};

// 미리보기 종목 교체. 미리보기는 세트 배열이 없고 계획 필드(name/type/sets/reps/weight)만 있으므로,
// 새 종목에 맞는 값만 갈아 끼우면 된다. 무게는 새 종목의 기록·1RM 에서 다시 뽑는다 —
// 옛 종목의 무게를 그대로 들고 가면 레그프레스 120kg 이 사이드 레터럴에 붙는다.
function swapPreviewExercise(ctx, newName) {
  var name = String(newName || '').trim();
  var ex = ctx.exercise;
  if (!name || name === ex.name) { closeExerciseSwap(); return; }

  // Claude 종목은 받은 세트(claudeSets)를 그대로 두고 이름만 바꾼다.
  if (ex.claudeSets) {
    ex.name = name;
    saveWizard();
    closeExerciseSwap();
    showToast(name + josa(name, '으로', '로') + ' 바꿨어요');
    return;
  }

  var info = EXERCISE_BODY_PART_MAP[name] || getExercisePart(name);
  var rules = EXERCISE_CLASS_RULES[getExerciseClass(name)];
  var plan = getSessionSetPlan(name, null, rules.repMin + '-' + rules.repMax, { sets: parseInt(ex.sets, 10) || 3 });

  ex.name = name;
  ex.type = info ? (info.compound ? '복합' : '고립') : '고립';
  ex.isMain = !!ex.isMain && !!(info && info.mainEligible === true);
  ex.reps = repRangeToStr(plan.repRange);
  ex.weight = plan.weight;
  delete ex.weightLocked;              // 새 종목의 무게는 사용자가 정한 값이 아니다
  delete ex.rest;                      // 종목이 바뀌면 휴식도 새 종목 기준으로
  delete ex.restLocked;
  delete ex.note;
  delete ex.rir;

  saveWizard();                        // 안 부르면 새로고침에 교체가 조용히 되돌아간다
  closeExerciseSwap();
  showToast(name + josa(name, '으로', '로') + ' 바꿨어요');
}

// 종목 교체 실제 적용 (확인 팝업 통과 후)
function applyExerciseSwap(ex, newName) {
  // 건너뛴 종목을 교체하면 = 되살려서 다른 종목으로 바꾸는 것. 먼저 세트를 도로 붙여야
  // 아래 "남은 워킹세트 수" 계산이 0이 되어 세트 없는 빈 종목이 되는 걸 막는다.
  restoreSkippedSets(ex);

  // Claude 세션: 받은 세트를 그대로 두고 이름만(무게만 새 장비 단위). 세트법·워밍업 재구성 없음.
  if (isClaudeSession()) {
    swapClaudeSessionExercise(ex, newName);
    unlinkSuperset(state.activeSession.exercises, state.activeSession.currentExerciseIdx);
    state.exerciseSwapOpen = false;
    saveActiveSession();
    render();
    return;
  }

  // 종목명/타입 갱신 (정확 매칭 없으면 fuzzy)
  var info = EXERCISE_BODY_PART_MAP[newName] || getExercisePart(newName);
  ex.name = newName;
  if (info) {
    ex.type = info.compound ? '복합' : '고립';
  }

  // 새 종목의 세트법이 다를 수 있으므로(예: 고립 → 고중량 복합 = 탑세트+백오프)
  // **완료된 세트는 그대로 두고 미완료 세트만** 새 종목 기준으로 다시 만든다.
  // 재구성 규칙은 세트법 변경과 **같은 함수**를 쓴다 — 따로 두면 한쪽만 고쳐져 어긋난다(2차 #10).
  // baseWeight 는 넘기지 않는다: 종목이 통째로 바뀌었으니 옛 종목의 무게를 물려줄 이유가 없다.
  // 남은 워밍업도 버린다 — 옛 종목 무게로 만든 램프라 새 종목에서는 준비가 되지 않는다.
  // freshExercise 는 같은 이유를 나머지 입력까지 넓힌다 — 폴백 무게·완료된 탑·자동 디로드(3차 H4).
  var plan = rebuildPendingSets(ex, { keepWarmups: false, freshExercise: true });
  ex.lastWeight = (plan.weight && plan.prog && plan.prog.previousWeight !== undefined) ? plan.prog.previousWeight : null;

  // 슈퍼세트 페어는 길항 관계 전제라 종목이 바뀌면 성립하지 않는다 → 양쪽 연결 해제
  unlinkSuperset(state.activeSession.exercises, state.activeSession.currentExerciseIdx);

  state.exerciseSwapOpen = false;
  saveActiveSession();
  render();
}

// ═══════════════════════════════════════════════
// 종목 추가 (현재 종목 바로 다음 순서에 끼워 넣기)
// ═══════════════════════════════════════════════

// 세션에 넣을 종목 객체 한 개. 무게·반복·세트 구성은 **기존 엔진 그대로** —
// startSession과 같은 getSessionSetPlan을 쓰므로 기록이 있으면 추천 무게, 없으면 1RM 추정 폴백이 붙는다.
function buildSessionExercise(name) {
  var info = EXERCISE_BODY_PART_MAP[name] || getExercisePart(name);
  // 목표 반복은 그 종목 **클래스의 권장 범위 전체**로 시작한다. 루틴 템플릿처럼 정해진 값이 없기 때문이다.
  // (빈 값을 넘기면 parseRepRange가 '8-10'으로 기본값을 잡아, 고중량 복합이 6-10이 아니라 8로 좁혀진다)
  var rules = EXERCISE_CLASS_RULES[getExerciseClass(name)];
  var plan = getSessionSetPlan(name, null, rules.repMin + '-' + rules.repMax, {});
  return {
    name: name,
    type: info ? (info.compound ? '복합' : '고립') : '고립',
    targetReps: repRangeToStr(plan.repRange),
    lastWeight: (plan.prog && plan.prog.previousWeight !== undefined) ? plan.prog.previousWeight : null,
    lastReps: null,
    sets: plan.sets,
    scheme: plan.scheme,
    addedInSession: true    // 운동 중에 끼워 넣은 종목 표시 (화면 뱃지용)
  };
}

// 종목 배열 중간에 하나를 끼워 넣으면 **저장돼 있던 종목 index가 전부 한 칸씩 밀린다.**
// 슈퍼세트 짝·휴식 타이머·편집 중 세트가 전부 index로 종목을 가리키므로
// splice 전에 여기서 같이 밀어 준다. 안 밀면 엉뚱한 종목에 기록이 붙는다.
function shiftSessionExerciseIndexes(session, insertAt) {
  var bump = function(v) { return (typeof v === 'number' && v >= insertAt) ? v + 1 : v; };

  session.exercises.forEach(function(ex) {
    if (typeof ex.supersetWith === 'number') ex.supersetWith = bump(ex.supersetWith);
  });

  if (state.restTimer) {
    state.restTimer.exerciseIdx = bump(state.restTimer.exerciseIdx);
    if (typeof state.restTimer.nextExerciseIdx === 'number') {
      state.restTimer.nextExerciseIdx = bump(state.restTimer.nextExerciseIdx);
    }
    saveRestTimer();
  }
  if (state.editingSet) state.editingSet.exerciseIdx = bump(state.editingSet.exerciseIdx);
}

window.addExerciseAfterCurrent = function(newName) {
  var session = state.activeSession;
  if (!session) { closeExerciseSwap(); return; }
  var name = String(newName || '').trim();
  if (!name) return;

  var insertAt = session.currentExerciseIdx + 1;
  // Claude 세션은 마지막 수행 작업 세트를 그대로 복사한다 (설계서 결정 13 — 세트법·자동 워밍업 없음)
  var newEx = isClaudeSession()
    ? buildClaudeUserExercise(name, session.exercises[session.currentExerciseIdx])
    : buildSessionExercise(name);
  shiftSessionExerciseIndexes(session, insertAt);
  session.exercises.splice(insertAt, 0, newEx);

  // 새 종목은 슈퍼세트로 자동 묶지 않는다 — 세션 중에 짝을 다시 짜면 이미 진행한 종목의 짝까지 흔들린다.
  state.exerciseSwapOpen = false;
  state.exercisePickerMode = 'swap';
  state._swapQuery = '';
  saveActiveSession();
  render();

  showToast('“' + name + '” 추가했어요. 지금 종목 다음 차례예요');
};

// ═══════════════════════════════════════════════
// 종목 건너뛰기 (남은 세트만 빼고 다음 종목으로)
// ═══════════════════════════════════════════════

// 현재 위치 다음에서 아직 할 세트가 남은 종목을 찾는다. 없으면 바로 다음 종목(끝이면 그대로).
function findNextPendingExerciseIdx(session, fromIdx) {
  for (var i = fromIdx + 1; i < session.exercises.length; i++) {
    var ex = session.exercises[i];
    if (ex && !ex.skipped && (ex.sets || []).some(function(s) { return !s.completed; })) return i;
  }
  return Math.min(fromIdx + 1, session.exercises.length - 1);
}

window.skipCurrentExercise = function() {
  var session = state.activeSession;
  if (!session) return;
  var idx = session.currentExerciseIdx;
  var ex = session.exercises[idx];
  if (!ex) return;

  var pending = (ex.sets || []).filter(function(s) { return !s.completed; }).length;
  if (!pending) {
    state.exerciseMenuOpen = false;
    render();
    showToast('남은 세트가 없어요. 이미 끝낸 종목이에요');
    return;
  }

  var doneWorking = countWorkingSets(ex.sets);
  var msg = doneWorking > 0
    ? '남은 ' + pending + '세트를 건너뛰고 다음 종목으로 갈까요?\n이미 완료한 ' + doneWorking + '세트는 그대로 기록돼요.'
    : '“' + ex.name + '”' + josa(ex.name, '을', '를') + ' 건너뛸까요?\n한 세트도 안 했으니 기록에는 남지 않아요.';

  showConfirm(msg, function() { applySkipExercise(idx); }, { confirmLabel: '건너뛰기' });
};

// 건너뛰기 실제 적용 (확인 팝업 통과 후).
// 남은(미완료) 세트만 떼어 skippedSets에 보관한다 — 완료한 세트는 그대로 남아 기록·볼륨에 들어가고,
// 보관해 둔 세트 덕분에 "되돌리기"가 새로고침 뒤에도 된다(세션과 함께 저장되므로).
function applySkipExercise(idx) {
  var session = state.activeSession;
  if (!session) return;
  var ex = session.exercises[idx];
  if (!ex || ex.skipped) return;   // 두 번 건너뛰면 되돌리기용 보관본을 빈 배열로 덮어쓴다

  ex.skippedSets = (ex.sets || []).filter(function(s) { return !s.completed; });
  ex.sets = (ex.sets || []).filter(function(s) { return s.completed; });
  ex.skipped = true;

  // 슈퍼세트는 두 종목을 번갈아 한다는 전제라 한쪽을 건너뛰면 성립하지 않는다 → 양쪽 연결 해제
  unlinkSuperset(session.exercises, idx);

  // 건너뛴 종목으로 넘어가라고 안내하던 휴식 타이머는 그 안내만 지운다 (휴식 자체는 유지)
  if (state.restTimer && state.restTimer.nextExerciseIdx === idx) state.restTimer.nextExerciseIdx = null;
  if (state.editingSet && state.editingSet.exerciseIdx === idx) state.editingSet = null;

  state.exerciseMenuOpen = false;
  state.muscleMapZoom = null;
  session.currentExerciseIdx = findNextPendingExerciseIdx(session, idx);
  saveActiveSession();
  saveRestTimer();
  render();
  showToast('건너뛰었어요. 그 종목으로 돌아가면 되돌릴 수 있어요');
}

// 건너뛰기 되돌리기 — 떼어 뒀던 세트를 그대로 다시 붙인다.
window.unskipExercise = function(idx) {
  var session = state.activeSession;
  if (!session) return;
  var ex = session.exercises[idx];
  if (!ex || !ex.skipped) return;

  restoreSkippedSets(ex);

  // 보관본이 없는 예외(옛 세션 등) — 남은 세트를 현재 세트법 기준으로 새로 만든다(완료분 제외한 만큼).
  // 세트법 변경·종목 교체와 **같은 재구성 규칙**을 쓴다(2차 #10).
  if (!(ex.sets || []).some(function(s) { return !s.completed; }) && isClaudeSession()) {
    // Claude 세션은 종목 추가와 같은 규칙 — 마지막 수행 작업 세트 복사 (설계서 결정 13)
    ex.sets = (ex.sets || []).concat(claudeUserAddedSets(ex.name, session.exercises[session.currentExerciseIdx]));
    var claudeTr = claudeSessionTargetReps(ex);
    if (claudeTr) { ex.targetReps = claudeTr; ex.reps = claudeTr; }
  } else if (!(ex.sets || []).some(function(s) { return !s.completed; })) {
    var refSet = sessionReferenceSet(ex);
    rebuildPendingSets(ex, {
      sets: Math.max(1, 3 - countWorkingSets(ex.sets)),
      baseWeight: refSet ? refSet.weight : undefined   // 이미 든 무게가 있으면 그대로 이어 간다
    });
  }

  session.currentExerciseIdx = idx;
  saveActiveSession();
  render();
  showToast('되돌렸어요. 남은 세트가 다시 생겼어요');
};

// ═══════════════════════════════════════════════
// 운동 세션 화면 (운동 중)
// ═══════════════════════════════════════════════
// ═══════════════════════════════════════════════
// 운동 중 화면 (시안 A s3) · 휴식 화면 (s4)
// ═══════════════════════════════════════════════
// 지금 할 세트 = 아직 안 끝낸 첫 세트. 없으면 -1.
function sessionActiveSetIdx(ex) {
  if (!ex || !Array.isArray(ex.sets)) return -1;
  for (var i = 0; i < ex.sets.length; i++) if (!ex.sets[i].completed) return i;
  return -1;
}

// 남은 세트가 있는 다른 종목 — 뒤쪽 먼저, 없으면 앞쪽. 하나도 없으면 -1.
function sessionNextPendingIdx(session, fromIdx) {
  var list = session.exercises || [];
  function pending(ex) { return ex && !ex.skipped && (ex.sets || []).some(function(s) { return !s.completed; }); }
  for (var i = fromIdx + 1; i < list.length; i++) if (pending(list[i])) return i;
  for (var j = 0; j < fromIdx; j++) if (pending(list[j])) return j;
  return -1;
}

// 세트 이름 — 워밍업 / 드롭·미니(직전 세트의 연장) / N세트. N 은 본 세트(연장 제외) 번호.
function sessionWorkNumber(ex, idx) {
  var n = 0;
  for (var j = 0; j <= idx; j++) {
    var st = ex.sets[j];
    if (st && !st.isWarmup && !isSetExtension(st)) n++;
  }
  return n;
}
function sessionSetLabel(ex, idx) {
  var st = ex.sets[idx];
  if (!st) return '';
  if (st.isWarmup) return '워밍업';
  if (isSetExtension(st)) return (SET_ROLE_KR[st.role] || '드롭');
  return sessionWorkNumber(ex, idx) + '세트';
}

// 지난번 = 지난 세션의 같은 번호 본 세트. 없으면 null.
function sessionPrevWorkingSets(name) {
  var last = getLastPerformedSets(name);
  var sets = (last && Array.isArray(last.sets)) ? last.sets : [];
  return sets.filter(function(s) { return s && !s.isWarmup && !isSetExtension(s); });
}
function sessionPrevText(ex, idx, prevSets) {
  var st = ex.sets[idx];
  if (!st || st.isWarmup || isSetExtension(st)) return '';
  var p = prevSets[sessionWorkNumber(ex, idx) - 1];
  if (!p) return '';
  var w = (p.weight === null || p.weight === undefined || p.weight === '') ? '' : formatWeight(p.weight) + ' × ';
  return w + p.reps;
}

// 목표 횟수 글자 — '10~12' 또는 '10'. 스테퍼로 고친 횟수(set.reps)가 아니라 처방값을 본다.
function sessionGoalLo(st) {
  return parseInt(st.repsMin || st.repsTarget || st.reps, 10) || 0;
}
// 그 세트의 횟수 범위 {lo, hi} — 없으면 null. Claude 세트는 repsMin~repsMax,
// 기본 루틴 본 세트는 종목 처방 범위(ex.targetReps, 처방 횟수가 그 안일 때만 — 세트법이 범위 밖으로 정한 단은 그 값).
function sessionSetRange(st, ex) {
  if (!st || st.isWarmup || isSetExtension(st)) return null;
  var lo = sessionGoalLo(st);
  var hi = parseInt(st.repsMax, 10) || 0;
  if (hi > lo) return { lo: lo, hi: hi };
  if (!ex || !ex.targetReps || isClaudeSession()) return null;   // Claude 세트는 적힌 숫자 그대로
  var r = parseRepRange(String(ex.targetReps).replace('~', '-'));
  if (r.high > r.low && lo >= r.low && lo <= r.high) return { lo: r.low, hi: r.high };
  return null;
}
function sessionGoalText(st, ex) {
  var r = sessionSetRange(st, ex);
  return r ? r.lo + '~' + r.hi : String(sessionGoalLo(st));
}
// 한 번 눌러 완료의 기본 횟수 — 지난번 같은 세트(정본 이름·본 세트 번호)가 범위 안이면 그 값,
// 범위 위면 상한, 없거나 아래면 하한. 범위 없는 세트·사용자가 −/+ 로 정한 세트는 적힌 횟수 그대로.
function sessionDefaultReps(ex, idx) {
  var st = ex && ex.sets && ex.sets[idx];
  if (!st) return 0;
  var cur = parseInt(st.reps, 10) || 0;
  if (st.repsSet || (st.repsTarget !== undefined && cur !== parseInt(st.repsTarget, 10))) return cur;
  var r = sessionSetRange(st, ex);
  if (!r) return cur;
  // 기본 루틴 세트(범위가 종목 targetReps 에서 옴)는 엔진이 정한 목표(지난 최대 +1 등)가 이미 지난 기록을 반영한다 → 그 값 그대로.
  if (!(parseInt(st.repsMax, 10) > 0) && cur >= r.lo && cur <= r.hi) return cur;
  var p = sessionPrevWorkingSets(ex.name)[sessionWorkNumber(ex, idx) - 1];
  var last = p ? parseInt(p.reps, 10) : NaN;
  if (!(last > 0) || last < r.lo) return r.lo;
  return last > r.hi ? r.hi : last;
}

// 두 번 누름 잠금 — 「N회 완료」 뒤 350ms 동안 같은 자리에 새로 뜬 단추(다음 세트 완료·휴식 단추·드롭 세트 완료)를 막는다.
var SESSION_TAP_LOCK_MS = 350;
function sessionTapOk() {
  return !(state._tapLockUntil && Date.now() < state._tapLockUntil);
}

// 무게 글자(html) — 맨몸이면 '맨몸', 어시스트는 '보조' 접두.
function sessionWeightHtml(ex, w) {
  if (w === null || w === undefined || w === '') return '맨몸';
  return (isReverseProgression(ex.name) ? '<small>보조 </small>' : '') + escapeHtml(formatWeight(w)) + '<small>kg</small>';
}
function sessionWeightPlain(w) {
  return (w === null || w === undefined || w === '') ? '' : formatWeight(w) + 'kg × ';
}

function sessionMemoHtml(ex) {
  var note = (ex && typeof ex.note === 'string') ? ex.note.trim() : '';
  if (!note) return '';
  // 한 줄로 접어 두고, 누르면 펼친다(재렌더 없이 클래스만).
  // 누르는 칸은 44px(판정 결함 — 이름 줄과 붙어 30·20px 였다). 글자 크기는 시안 s3 그대로, 위아래 여백으로 칸만 키운다.
  return '<p class="ws-memo" role="button" tabindex="0" aria-expanded="false" aria-label="메모 펼치기" onclick="this.classList.toggle(\'open\');this.setAttribute(\'aria-expanded\',String(this.classList.contains(\'open\')))" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();this.click();}">' + icon('note', 16) + '<span>' + escapeHtml(note) + '</span></p>';
}

function sessionHeadHtml(session) {
  return '<header class="ws-head">' +
      '<button class="btn btn-icon" onclick="endSession()" aria-label="운동 끝내기">' + icon('close', 22) + '</button>' +
      '<div class="ws-title"><b>' + escapeHtml(session.sessionName || '운동') + '</b>' +
        '<span><span class="num">' + (session.currentExerciseIdx + 1) + ' / ' + session.exercises.length + '</span> 종목</span></div>' +
      '<span id="ws-clock" class="ws-clock num">' + formatSessionClock(Date.now() - session.startTime) + '</span>' +
      '<button class="btn btn-icon" onclick="openExerciseMenu()" aria-label="종목 메뉴">' + icon('gear', 22) + '</button>' +
    '</header>';
}

function sessionSetRowsHtml(session, ex, exIdx, activeIdx) {
  var prevSets = sessionPrevWorkingSets(ex.name);
  var rows = ex.sets.map(function(st, idx) {
    var cls = 'ws-set';
    var mark = '';
    if (st.completed) { cls += ' done'; mark = icon('check', 18); }
    else if (idx === activeIdx) { cls += ' now'; mark = '지금'; }
    if (st.isWarmup) cls += ' warm';
    if (isSetExtension(st)) cls += ' ext';
    if (state._justCompletedSet && state._justCompletedSet.ex === exIdx && state._justCompletedSet.set === idx) cls += ' just-completed';
    var role = (!st.isWarmup && !isSetExtension(st) && st.role && SET_ROLE_KR[st.role]) ? SET_ROLE_KR[st.role] : '';
    var reps = st.completed ? String(st.reps) : sessionGoalText(st, ex);
    var label = sessionSetLabel(ex, idx);
    return '<button type="button" class="' + cls + '" onclick="openSetEditor(' + exIdx + ', ' + idx + ')" aria-label="' + label + ' 고치기">' +
        '<span class="lbl">' + label + (role ? '<small>' + role + '</small>' : '') + '</span>' +
        '<span id="ws-set-wt-' + idx + '" class="wt num">' + sessionWeightHtml(ex, st.weight) + ' × ' + reps + '</span>' +
        '<span class="prev num">' + escapeHtml(sessionPrevText(ex, idx, prevSets)) + '</span>' +
        '<span class="st">' + mark + '</span>' +
      '</button>';
  }).join('');
  return '<div class="ws-sets">' +
      '<div class="ws-sets-h"><span>세트</span><span>무게 × 횟수</span><span>지난번</span><span></span></div>' +
      rows +
    '</div>';
}

// 방금 끝낸 세트가 최고 기록이면 한 줄. 축하 연출(pop)은 완료 직후 한 번만.
function sessionBestTagHtml(exIdx, setIdx, st) {
  if (!st || !st.completed || !st.newBest) return '';
  var pop = state._bestPop && state._bestPop.ex === exIdx && state._bestPop.set === setIdx;
  return '<span class="ws-best' + (pop ? ' pop' : '') + '">' + icon('trophy', 14) + '최고 기록</span>';
}

function sessionNowPanelHtml(session, ex, exIdx, activeIdx) {
  var rt = state.restTimer;
  var restMini = (rt && rt.exerciseIdx !== exIdx)
    ? '<div class="ws-rest-mini"><span>휴식 <span id="rest-time-text" class="num">' + formatRestClock(restRemainingSec(rt)) + '</span></span>' +
        '<button class="btn btn-quiet" onclick="sessionTapOk()&&skipRest()">건너뛰기</button></div>'
    : '';

  if (ex.skipped) {
    return '<div class="ws-now" data-toast-avoid>' + restMini +
        '<p class="ws-now-msg">건너뛴 종목이에요</p>' +
        '<button class="btn btn-primary btn-block" onclick="unskipExercise(' + exIdx + ')">되돌리기</button>' +
      '</div>';
  }
  if (activeIdx < 0) {
    var nextIdx = sessionNextPendingIdx(session, exIdx);
    return '<div class="ws-now" data-toast-avoid>' + restMini +
        '<p class="ws-now-msg">이 종목 세트를 다 했어요</p>' +
        (nextIdx >= 0
          ? '<button class="btn btn-primary btn-block" onclick="sessionTapOk()&&goToExercise(' + nextIdx + ')">다음 종목</button>'
          : '<button class="btn btn-primary btn-block" onclick="sessionTapOk()&&endSession()">운동 끝내기</button>') +
      '</div>';
  }

  var st = ex.sets[activeIdx];
  var dReps = sessionDefaultReps(ex, activeIdx);
  var prevSets = sessionPrevWorkingSets(ex.name);
  var prev = sessionPrevText(ex, activeIdx, prevSets);
  var reverse = isReverseProgression(ex.name);
  var sub = reverse ? '보조 무게' : (isPlateLoaded(ex.name) ? '양쪽 합' : '');
  var hasW = !(st.weight === null || st.weight === undefined || st.weight === '');
  var wText = hasW ? formatWeight(st.weight) : '맨몸';
  var before = activeIdx > 0 ? ex.sets[activeIdx - 1] : null;
  var best = sessionBestTagHtml(exIdx, activeIdx - 1, before);
  var dropCue = (st.role === 'drop' && before && before.completed)
    ? '<p class="ws-drop-cue">' + icon('info', 16) + '<span>쉬지 말고 무게만 낮춰 이어가요</span></p>' : '';

  return '<div class="ws-now" data-toast-avoid>' + restMini + dropCue +
      '<div class="ws-np-top"><span class="s">' + sessionSetLabel(ex, activeIdx) + '</span>' +
        (prev ? '<span class="p">지난번 <span class="num">' + escapeHtml(prev) + '</span></span>' : '') + '</div>' +
      (best ? '<div class="ws-np-best">' + best + '</div>' : '') +
      '<div class="ws-weight">' +
        '<button type="button" id="np-weight-btn" class="big num len' + Math.min(5, wText.length) + (hasW ? '' : ' bw') + '" onclick="editNowWeight()" aria-label="무게 직접 입력">' + escapeHtml(wText) + '</button>' +
        '<input id="np-weight-input" class="ws-weight-input num" type="number" inputmode="decimal" step="any" min="0" hidden aria-label="무게 kg" onblur="commitNowWeight()" onkeydown="if(event.key===\'Enter\'){event.preventDefault();this.blur();}" />' +
        '<span class="unit"><b>kg</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</span>' +
      '</div>' +
      '<div class="ws-reps">' +
        '<div class="goal">목표<span class="num">' + sessionGoalText(st, ex) + '회</span></div>' +
        '<div class="ws-stepper">' +
          '<button class="btn btn-quiet" onclick="adjustNowReps(-1)" aria-label="횟수 하나 줄이기">' + icon('minus', 22) + '</button>' +
          '<span id="np-reps" class="val num" aria-live="polite">' + dReps + '</span>' +
          '<button class="btn btn-quiet" onclick="adjustNowReps(1)" aria-label="횟수 하나 늘리기">' + icon('plus', 22) + '</button>' +
        '</div>' +
      '</div>' +
      '<button id="np-done" class="btn btn-primary btn-block" onclick="completeCurrentSet()">' + dReps + '회 완료</button>' +
    '</div>';
}

function sessionWorkBodyHtml(session, ex, exIdx) {
  var activeIdx = sessionActiveSetIdx(ex);
  var total = session.exercises.length;
  var partner = (typeof ex.supersetWith === 'number') ? session.exercises[ex.supersetWith] : null;
  return '<div class="ws-body' + (state._exSwipeDir ? ' ex-slide-' + state._exSwipeDir : '') + '">' +
      '<h2 class="ws-ex-name" role="button" tabindex="0" aria-label="종목 편집" onclick="openExerciseEdit(\'session\', ' + exIdx + ')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();openExerciseEdit(\'session\', ' + exIdx + ');}">' +
        escapeHtml(ex.name) +
        (ex.addedInSession ? '<span class="ex-name-flag">운동 중 추가</span>' : '') +
        (ex.skipped ? '<span class="ex-name-flag">건너뜀</span>' : '') + '</h2>' +
      sessionMemoHtml(ex) +
      (partner ? '<p class="ws-sub">슈퍼세트 ' + escapeHtml(ex.supersetKr || '') + ' ' + escapeHtml(partner.name) + josa(partner.name, '과', '와') + ' 번갈아 해요</p>' : '') +
      sessionFactsRowHtml(ex) +
      sessionSetRowsHtml(session, ex, exIdx, activeIdx) +
      '<div class="ws-nav">' +
        (exIdx > 0 ? '<button class="btn btn-quiet" onclick="goToExercise(' + (exIdx - 1) + ')">' + icon('arrowLeft', 16) + '이전</button>' : '<span></span>') +
        (ex.skipped ? '<span></span>' : '<button class="btn btn-quiet" onclick="addSetToExercise(' + exIdx + ')">' + icon('plus', 16) + '세트 추가</button>') +
        (exIdx < total - 1 ? '<button class="btn btn-quiet" onclick="goToExercise(' + (exIdx + 1) + ')">다음' + icon('arrowRight', 16) + '</button>' : '<button class="btn btn-quiet" onclick="endSession()">끝내기</button>') +
      '</div>' +
    '</div>' +
    sessionNowPanelHtml(session, ex, exIdx, activeIdx);
}

// 휴식 화면의 「다음」 카드 — 같은 종목 다음 세트, 다 했으면 다음 종목(누르면 넘어간다), 모두 끝났으면 운동 끝내기.
function sessionRestNextHtml(session, rt) {
  var ex = session.exercises[rt.exerciseIdx];
  var partnerIdx = (typeof rt.nextExerciseIdx === 'number' && session.exercises[rt.nextExerciseIdx]) ? rt.nextExerciseIdx : -1;
  var pend = sessionActiveSetIdx(ex);
  if (partnerIdx < 0 && pend >= 0 && !ex.skipped) {
    var st = ex.sets[pend];
    var prev = sessionPrevText(ex, pend, sessionPrevWorkingSets(ex.name));
    return '<div class="card ws-next">' +
        '<div class="k">다음 ' + sessionSetLabel(ex, pend) + '</div>' +
        '<div class="v num">' + sessionWeightPlain(st.weight) + sessionGoalText(st, ex) + '<small>회</small></div>' +
        (prev ? '<div class="p">지난번 <span class="num">' + escapeHtml(prev) + '</span></div>' : '') +
      '</div>';
  }
  var nextIdx = partnerIdx >= 0 ? partnerIdx : sessionNextPendingIdx(session, rt.exerciseIdx);
  if (nextIdx < 0) {
    return '<button class="card ws-next ws-next-btn" onclick="sessionTapOk()&&endSession()">' +
        '<div class="k">모든 종목을 마쳤어요</div><div class="v">운동 끝내기</div></button>';
  }
  var nex = session.exercises[nextIdx];
  var ni = sessionActiveSetIdx(nex);
  var nst = ni >= 0 ? nex.sets[ni] : null;
  return '<button class="card ws-next ws-next-btn" onclick="sessionTapOk()&&goToExercise(' + nextIdx + ')">' +
      '<div class="k">다음 종목</div>' +
      '<div class="v vname">' + escapeHtml(nex.name) + '</div>' +
      (nst ? '<div class="p">' + sessionSetLabel(nex, ni) + ' <span class="num">' + sessionWeightPlain(nst.weight) + sessionGoalText(nst, nex) + '회</span></div>' : '') +
      '<span class="chev">' + icon('chevron', 18) + '</span>' +
    '</button>';
}

function sessionRestBodyHtml(session, rt) {
  var ex = session.exercises[rt.exerciseIdx];
  var left = restRemainingSec(rt);
  var d = ex.sets[rt.setIdx];
  var just = (d && d.completed)
    ? '<button class="ws-just" onclick="sessionTapOk()&&openSetEditor(' + rt.exerciseIdx + ', ' + rt.setIdx + ')" aria-label="방금 한 세트 고치기">' +
        icon('check', 16) + '<span>' + sessionSetLabel(ex, rt.setIdx) + ' <span class="num">' + sessionWeightPlain(d.weight) + d.reps + '</span>회 완료</span>' +
        sessionBestTagHtml(rt.exerciseIdx, rt.setIdx, d) +
      '</button>'
    : '';
  return '<div class="ws-body ws-rest-body">' +
      '<div class="ws-rest-ex"><b>' + escapeHtml(ex.name) + '</b>' + sessionMemoHtml(ex) + '</div>' +
      '<div class="ws-dial">' +
        '<svg width="300" height="300" viewBox="0 0 268 268" aria-hidden="true">' +
          '<g transform="rotate(-90 134 134)">' +
            '<circle class="bg" cx="134" cy="134" r="124" fill="none" stroke-width="12"/>' +
            '<circle id="rest-ring-fg" class="fg" cx="134" cy="134" r="124" fill="none" stroke-width="12" stroke-linecap="round" stroke-dasharray="' + restRingDash(left, rt.duration) + '"/>' +
          '</g>' +
        '</svg>' +
        '<div class="center">' +
          '<span class="lab">휴식</span>' +
          '<span id="rest-time-text" class="left num" role="timer">' + formatRestClock(left) + '</span>' +
          '<span class="total">전체 <span id="rest-total" class="num">' + formatRestClock(rt.duration) + '</span></span>' +
        '</div>' +
      '</div>' +
      sessionRestNextHtml(session, rt) +
      just +
      '<div class="ws-rest-ctrl">' +
        '<button class="btn btn-quiet" onclick="sessionTapOk()&&subtractRestTime()">−10초</button>' +
        '<button class="btn btn-quiet" onclick="sessionTapOk()&&addRestTime()">+30초</button>' +
        '<button class="btn ws-skip" onclick="sessionTapOk()&&skipRest()">건너뛰기</button>' +
      '</div>' +
    '</div>';
}

function renderWorkoutSession() {
  var session = state.activeSession;
  if (!session.exercises[session.currentExerciseIdx]) session.currentExerciseIdx = 0;
  var exIdx = session.currentExerciseIdx;
  var exercise = session.exercises[exIdx];
  var rt = state.restTimer;
  var restHere = !!(rt && rt.exerciseIdx === exIdx && session.exercises[rt.exerciseIdx]);
  return '<div class="ws' + (restHere ? ' ws-resting' : '') + '">' +
      sessionHeadHtml(session) +
      (restHere ? sessionRestBodyHtml(session, rt) : sessionWorkBodyHtml(session, exercise, exIdx)) +
    '</div>' +
    buildSessionSheetsHtml(session, exercise) +
    buildSetSchemeSheetHtml(session, exercise) +
    buildTopSetWeightSheetHtml(session, exercise) +
    buildLastRecordSheetHtml(exercise) +
    buildExerciseEditSheetHtml() +
    buildMuscleMapZoomHtml();
}

// ── 지금 세트 면의 손 조작 (화면 통째로 다시 그리지 않는다) ──
function nowPanelTarget() {
  var s = state.activeSession;
  if (!s) return null;
  var ex = s.exercises[s.currentExerciseIdx];
  var idx = sessionActiveSetIdx(ex);
  if (idx < 0) return null;
  return { exIdx: s.currentExerciseIdx, setIdx: idx, ex: ex, set: ex.sets[idx] };
}

window.adjustNowReps = function(delta) {
  var t = nowPanelTarget();
  if (!t) return;
  var base = sessionDefaultReps(t.ex, t.setIdx);   // −/+ 는 화면에 보이는 기본 횟수에서 시작한다
  if (t.set.repsTarget === undefined) t.set.repsTarget = t.set.reps;   // 목표 글자가 따라 움직이지 않게 처방값을 남긴다
  t.set.reps = Math.max(1, base + delta);
  t.set.repsSet = true;
  saveActiveSession();
  var r = document.getElementById('np-reps');
  if (r) r.textContent = t.set.reps;
  var b = document.getElementById('np-done');
  if (b) b.textContent = t.set.reps + '회 완료';
};

window.editNowWeight = function() {
  var t = nowPanelTarget();
  var btn = document.getElementById('np-weight-btn');
  var input = document.getElementById('np-weight-input');
  if (!t || !btn || !input) return;
  state._nowWeightTarget = { exIdx: t.exIdx, setIdx: t.setIdx };
  input.value = (t.set.weight === null || t.set.weight === undefined) ? '' : formatWeight(t.set.weight);
  btn.hidden = true;
  input.hidden = false;
  try { input.focus(); input.select(); } catch (e) {}
};

// 입력 확정 — blur 에서 부른다. 다시 그리지 않고 글자만 고친다(완료 단추를 누르는 손가락이 사라진 DOM 을 누르지 않게).
window.commitNowWeight = function() {
  var input = document.getElementById('np-weight-input');
  var btn = document.getElementById('np-weight-btn');
  var tg = state._nowWeightTarget;
  state._nowWeightTarget = null;
  var s = state.activeSession;
  if (!input || !btn) return;
  if (tg && s && s.exercises[tg.exIdx] && s.exercises[tg.exIdx].sets[tg.setIdx]) {
    var ex = s.exercises[tg.exIdx];
    var st = ex.sets[tg.setIdx];
    var raw = String(input.value).trim();
    var n = parseFloat(raw);
    if (raw !== '' && !isNaN(n) && n >= 0) {
      st.weight = roundUserWeight(n);
      saveActiveSession();
      var w = formatWeight(st.weight);
      btn.textContent = w;
      btn.className = 'big num len' + Math.min(5, w.length);
      var cell = document.getElementById('ws-set-wt-' + tg.setIdx);
      if (cell) cell.innerHTML = sessionWeightHtml(ex, st.weight) + ' × ' + sessionGoalText(st, ex);
    }
  }
  input.hidden = true;
  btn.hidden = false;
};

// 한 번 눌러 완료 — 지금 세트를 화면에 적힌 무게·횟수 그대로 기록한다.
window.completeCurrentSet = function() {
  if (!sessionTapOk()) return;   // 방금 누른 손가락이 새로 뜬 같은 자리 단추를 또 누른 것
  var input = document.getElementById('np-weight-input');
  if (input && !input.hidden) window.commitNowWeight();
  var t = nowPanelTarget();
  if (!t) return;
  state._tapLockUntil = Date.now() + SESSION_TAP_LOCK_MS;
  if (t.set.repsTarget === undefined) t.set.repsTarget = t.set.reps;   // 처방값을 남기고
  t.set.reps = sessionDefaultReps(t.ex, t.setIdx);                     // 화면에 보인 횟수로 기록
  sessionPrimeAudio();
  state.editingSet = { exerciseIdx: t.exIdx, setIdx: t.setIdx };
  window.completeSet();
};

// 이번 세트가 최고 기록인가 — 지난 기록과 비교하고, 오늘 이 종목에서 이미 한 세트도 넘어야 한다.
function sessionNewBest(ex, set, setIdx) {
  if (typeof detectNewBest !== 'function' || !set || set.isWarmup || isSetExtension(set)) return null;
  var log = (state.data && state.data.workoutLog) || [];
  var kinds = detectNewBest(ex.name, set, log);
  if (!kinds) return null;
  var earlier = (ex.sets || []).filter(function(o, i) {
    return i !== setIdx && o && o.completed && !o.isWarmup && !isSetExtension(o) && o.weight > 0 && o.reps > 0;
  });
  if (!earlier.length) return kinds;
  var today = detectNewBest(ex.name, set, [{ exercises: [{ name: ex.name, setsDetail: earlier }] }]) || [];
  var both = kinds.filter(function(k) { return today.indexOf(k) !== -1; });
  return both.length ? both : null;
}

// 세션 위 시트 셋 — 종목 고르기(교체·추가) · 종목 메뉴 · 세트 편집
function buildSessionSheetsHtml(session, exercise) {
  // 세트 편집 시트
  // 종목 고르기 시트 — 교체 모드와 추가 모드가 이 시트를 공유한다 (문구만 다름)
  var swapSheetHtml = '';
  if (state.exerciseSwapOpen) {
    var addMode = isExerciseAddMode();
    // 시안 A 부품 — 머리는 세트 편집 시트와 같고, 검색칸은 48px 알약, 목록 줄은 pick-row.
    swapSheetHtml =
      '<div class="sheet-overlay" onclick="closeExerciseSwap()">' +
        '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="swap-title" onclick="event.stopPropagation()">' +
          '<div class="sheet-handle"></div>' +
          sheetHeadHtml(addMode ? '종목 추가 · 지금 종목 다음에' : '종목 교체', exercise.name, 'closeExerciseSwap()', 'swap-title') +
          '<input id="swap-search" class="sheet-search" type="search" placeholder="종목 검색, 없으면 그대로 추가" aria-label="종목 검색" ' +
            'value="' + escapeHtml(state._swapQuery || '') + '" ' +
            'oninput="updateSwapSearch(this.value)" onclick="event.stopPropagation()" />' +
          (addMode ? '<p class="sheet-line">무게·세트는 기록을 보고 자동으로 정해요.</p>' : '') +
          '<div id="swap-list" class="pick-list">' +
            buildSwapListHtml(state._swapQuery || '') +
          '</div>' +
        '</div>' +
      '</div>';
  }

  // 종목 메뉴 시트 (톱니 버튼) — 종목 단위로 할 수 있는 일 모음
  var exerciseMenuHtml = '';
  if (state.exerciseMenuOpen) {
    var menuPending = (exercise.sets || []).filter(function(s) { return !s.completed; }).length;
    var menuKr = (SET_SCHEMES[sessionSchemeOf(exercise)] || SET_SCHEMES.straight).kr;
    exerciseMenuHtml =
      '<div class="sheet-overlay" onclick="closeExerciseMenu()">' +
        '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="menu-title" onclick="event.stopPropagation()">' +
          '<div class="sheet-handle"></div>' +
          sheetHeadHtml('종목 메뉴', exercise.name, 'closeExerciseMenu()', 'menu-title') +
          // 순서는 운동 중 손이 가는 빈도순 — 위험한 건너뛰기는 맨 아래.
          // Claude 세션은 세트법을 다시 매기지 않는다 — 메뉴에서 뺀다(설계서 결정 5).
          (isClaudeSession() ? '' :
            pickRowHtml('openSetSchemeFromMenu()', '세트법 바꾸기', escapeHtml(menuKr) + josa(menuKr, '으로', '로') + ' 하는 중')) +
          pickRowHtml('openExerciseSwap()', '종목 교체', '지금 종목을 다른 종목으로 바꿔요') +
          pickRowHtml('openExerciseAdd()', '종목 추가', '새 종목을 지금 종목 다음 차례에 넣어요') +
          (exercise.skipped
            ? pickRowHtml('unskipExercise(' + session.currentExerciseIdx + ')', '건너뛰기 되돌리기', '건너뛴 세트를 다시 살려요')
            : pickRowHtml('skipCurrentExercise()', '이 종목 건너뛰기',
                '남은 ' + menuPending + '세트를 빼고 다음 종목으로 가요' +
                  (countWorkingSets(exercise.sets) > 0 ? ' (완료한 세트는 그대로 기록)' : ''), { danger: true })) +
        '</div>' +
      '</div>';
  }

  var sheetHtml = '';
  if (state.editingSet) {
    var s = state.editingSet;
    var ex = state.activeSession.exercises[s.exerciseIdx];
    var set = ex.sets[s.setIdx];
    var setNum = 0;
    for (var k = 0; k <= s.setIdx; k++) {
      if (!ex.sets[k].isWarmup) setNum++;
    }
    var setLabel = set.isWarmup ? '워밍업' : ('세트 ' + setNum);
    
    var goal = sessionGoalLo(set) > 0 ? '목표 <span class="num">' + sessionGoalText(set, ex) + '</span>회' : '';

    // 시안 A 부품으로 그린다(판정 결함 #13) — 닫기는 44px 원형 아이콘 단추, 모든 단추·토글 줄은 누르는 칸 44px 이상,
    // 큰 숫자는 지금 세트 면과 같은 Outfit(.num), 주황은 「세트 완료」 하나뿐(± 단추·토글에는 주황을 쓰지 않는다).
    sheetHtml =
      '<div class="sheet-overlay" onclick="closeSetEditor()">' +
        '<div class="sheet se-sheet" role="dialog" aria-modal="true" aria-labelledby="se-title" onclick="event.stopPropagation()">' +
          '<div class="sheet-handle"></div>' +

          '<div class="se-head">' +
            '<div class="se-head-txt">' +
              '<p id="sheet-set-label" class="se-kicker">' + setLabel + ' 편집</p>' +
              '<p id="se-title" class="se-title">' + escapeHtml(ex.name) + '</p>' +
            '</div>' +
            '<button type="button" class="btn btn-icon se-close" onclick="closeSetEditor()" aria-label="닫기">' + icon('close', 22) + '</button>' +
          '</div>' +

          // 워밍업 토글 — 줄 전체가 하나의 스위치 단추다. 켜짐은 밝은 면(주황 아님).
          '<button type="button" id="sheet-warmup-toggle" class="se-toggle' + (set.isWarmup ? ' on' : '') + '" role="switch" aria-checked="' + (set.isWarmup ? 'true' : 'false') + '" onclick="toggleWarmup()">' +
            '<span>워밍업 세트</span>' +
            '<span class="se-switch" aria-hidden="true"><span class="se-knob"></span></span>' +
          '</button>' +

          // 무게 입력
          '<div class="se-field">' +
            '<div class="se-label">' +
              // 어시스트 종목은 스택에 거는 값이 '보조 무게'다 (낮출수록 어려워진다).
              '<span>' + (isReverseProgression(ex.name) ? '보조 무게' : '무게') + '</span>' +
              '<span>' + (isReverseProgression(ex.name) ? '낮출수록 ↑난이도' : 'kg') + '</span>' +
            '</div>' +
            '<div class="se-display" role="button" tabindex="0" aria-label="무게 직접 입력" onclick="enterEditMode(\'weight\')" onkeydown="if(event.key===\'Enter\'){event.preventDefault();enterEditMode(\'weight\');}">' +
              '<p id="sheet-weight-value" class="num">' + ((set.weight !== null && set.weight !== undefined) ? formatWeight(set.weight) : '0') + '</p>' +
              '<input id="sheet-weight-input" class="se-input num" type="number" inputmode="decimal" step="any" min="0" aria-label="무게 kg" style="display:none;" onclick="event.stopPropagation()" onblur="commitEdit(\'weight\')" onkeydown="if(event.key===\'Enter\')this.blur()" />' +
            '</div>' +
            // 조절 버튼 = 종목 장비 단위 (덤벨 ±2/±4, 그 외 ±5/±10). 1칸 = getWeightIncrement
            (function(inc) {
              return '<div class="se-steps">' +
                '<button type="button" class="btn btn-quiet num" onclick="adjustWeight(' + (-2 * inc) + ')">−' + (2 * inc) + '</button>' +
                '<button type="button" class="btn btn-quiet num" onclick="adjustWeight(' + (-inc) + ')">−' + inc + '</button>' +
                '<button type="button" class="btn btn-quiet num" onclick="adjustWeight(' + inc + ')">+' + inc + '</button>' +
                '<button type="button" class="btn btn-quiet num" onclick="adjustWeight(' + (2 * inc) + ')">+' + (2 * inc) + '</button>' +
              '</div>';
            })(getWeightIncrement(ex.name)) +
          '</div>' +

          // 횟수 입력 — 목표는 지금 세트 면과 같은 규칙(그 세트의 범위, `~` 표기)
          '<div class="se-field">' +
            '<div class="se-label">' +
              '<span>횟수</span>' +
              '<span>' + goal + '</span>' +
            '</div>' +
            '<div class="se-display" role="button" tabindex="0" aria-label="횟수 직접 입력" onclick="enterEditMode(\'reps\')" onkeydown="if(event.key===\'Enter\'){event.preventDefault();enterEditMode(\'reps\');}">' +
              '<p id="sheet-reps-value" class="num">' + set.reps + '</p>' +
              '<input id="sheet-reps-input" class="se-input num" type="number" inputmode="numeric" step="1" min="0" aria-label="횟수" style="display:none;" onclick="event.stopPropagation()" onblur="commitEdit(\'reps\')" onkeydown="if(event.key===\'Enter\')this.blur()" />' +
            '</div>' +
            '<div class="se-steps">' +
              '<button type="button" class="btn btn-quiet num" onclick="adjustReps(-5)">−5</button>' +
              '<button type="button" class="btn btn-quiet num" onclick="adjustReps(-1)">−1</button>' +
              '<button type="button" class="btn btn-quiet num" onclick="adjustReps(1)">+1</button>' +
              '<button type="button" class="btn btn-quiet num" onclick="adjustReps(5)">+5</button>' +
            '</div>' +
          '</div>' +

          '<button type="button" class="btn btn-primary btn-block" onclick="completeSet()">' +
            (set.completed ? '저장' : '세트 완료') +
          '</button>' +

          // 세트 관리: 완료 취소(완료된 세트만) / 세트 삭제
          '<div class="se-manage">' +
            (set.completed
              ? '<button type="button" class="btn btn-quiet" onclick="uncompleteSet()">완료 취소</button>'
              : '') +
            '<button type="button" class="btn btn-quiet se-danger" onclick="deleteSet()">세트 삭제</button>' +
          '</div>' +

        '</div>' +
      '</div>';
  }
  
  return sheetHtml + exerciseMenuHtml + swapSheetHtml;
}

// ═══════════════════════════════════════════════
// 종목 편집 시트 (#1) — AI 루틴 미리보기와 운동 중 화면이 같은 시트를 쓴다
// ═══════════════════════════════════════════════
// 예전에는 미리보기에서 종목을 눌러도 인체도만 펼쳐졌고, 무게·횟수·세트를 바꾸려면
// AI 와 대화하는 수밖에 없었다. 쉬는시간은 앱 어디에서도 못 바꿨다.
//
// 열 때 index 와 종목명을 **함께** 못박고 읽을 때 둘 다 맞는지 확인한다 — 시트가 떠 있는 동안
// 루틴이 다시 생성되거나 종목을 넘기면 엉뚱한 종목을 고치게 된다(탑세트 무게 시트와 같은 방식).
function exerciseEditTarget() {
  var e = state.exerciseEdit;
  if (!e) return null;
  var list = (e.scope === 'preview')
    ? (state.generatedRoutine && state.generatedRoutine.exercises)
    : (state.activeSession && state.activeSession.exercises);
  var ex = (list && list[e.idx]) || null;
  return (ex && ex.name === e.name) ? ex : null;
}

// 이 종목이 '미리보기 루틴' 것인가 '진행 중 세션' 것인가.
// **객체 모양으로 판별한다** — 미리보기는 sets 가 세트 '수'(숫자), 세션은 세트 배열이다.
// 전역 state.exerciseEdit 으로 판별하면, 편집 시트를 열지 않고 들어오는 호출부
// (코치 [적용] 카드)가 세션 갈래로 잘못 빠져 ex.sets.concat 에서 render() 가 통째로 죽는다.
function isPreviewExercise(ex) {
  return !!ex && !Array.isArray(ex.sets);
}

// 무게 칸에 적는 값 = **앞으로 들 세트 중 가장 무거운 것**(schemeBaseSet).
// 스테퍼가 이 숫자를 움직이므로, 적용 쪽도 반드시 같은 양을 바꿔야 한다(applyExerciseChange 참고).
function exerciseBaseWeight(ex) {
  var ref = schemeBaseSet(ex);
  return (ref && typeof ref.weight === 'number') ? ref.weight : null;
}

// 세트법 사다리의 **꼭대기(탑)** 무게 — rebuildPendingSets 의 baseWeight 가 뜻하는 그 값.
// 탑을 이미 끝냈으면 남은 세트 중 최대는 백오프(백오프 비율 90%·경량 85%)라, 그걸 baseWeight 로 넘기면
// 사다리가 매번 한 단씩 내려앉는다. 끝낸 탑이 있으면 그 무게가 곧 꼭대기다.
function exerciseLadderBase(ex) {
  var doneTop = completedTopSet(ex);
  if (doneTop && typeof doneTop.weight === 'number') return doneTop.weight;
  return exerciseBaseWeight(ex);
}

// 반복·세트를 바꾸느라 세트를 다시 짤 때, 남은 세트의 무게는 그대로 물려준다.
// 안 그러면 "반복만 만졌는데 무게가 조용히 한 단 떨어지는" 일이 생긴다.
function rebuildKeepingPendingWeight(ex, opts) {
  var keep = completedTopSet(ex) ? exerciseBaseWeight(ex) : null;
  var plan = rebuildPendingSets(ex, opts);
  if (typeof keep === 'number') {
    (ex.sets || []).forEach(function(st) {
      if (!st || st.completed || st.isWarmup || isSetExtension(st)) return;
      st.weight = keep;
    });
  }
  return plan;
}

// 이미 끝낸 본세트 수. 시트가 보여주는 '세트'는 완료분까지 포함한 **총 세트 수**인데
// rebuildPendingSets 의 opts.sets 는 '앞으로 새로 만들 세트 수'다. 둘을 잇는 값이다.
function completedWorkingSetCount(ex) {
  return ((ex && ex.sets) || []).filter(function(st) {
    return st && st.completed && !st.isWarmup && !isSetExtension(st);
  }).length;
}

// 지금 화면에 적을 값들. 미리보기는 루틴 필드를, 세션은 실제 세트에서 읽는다.
function exerciseEditValues(ex) {
  if (isPreviewExercise(ex)) {
    return {
      weight: (ex.weight === undefined || ex.weight === null) ? null : Number(ex.weight),
      reps: String(ex.reps || '8-12'),
      sets: parseInt(ex.sets, 10) > 0 ? parseInt(ex.sets, 10) : 3,
      rest: routineRestSec(ex)                       // 처방 줄과 같은 규칙(사용자가 정한 값만 이긴다)
    };
  }
  var working = (ex.sets || []).filter(function(st) { return st && !st.isWarmup && !isSetExtension(st); });
  return {
    weight: exerciseBaseWeight(ex),
    reps: String(ex.targetReps || '8-12'),
    sets: working.length,                            // 완료분 포함 총 세트 수(사용자가 세는 단위)
    rest: exerciseRestLabelSec(ex, isClaudeSession() ? claudeRestSec : null)   // 타이머와 같은 규칙
  };
}

// 목표 반복은 '8-10' 같은 범위다. 폭을 지킨 채 통째로 밀어 준다 ('8-10' +1 → '9-11').
function shiftRepRange(text, delta) {
  var m = String(text || '').match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
  if (m) {
    var lo = Math.max(1, parseInt(m[1], 10) + delta);
    var hi = Math.max(lo, parseInt(m[2], 10) + delta);
    return lo + '-' + hi;
  }
  var n = parseInt(text, 10);
  return String(Math.max(1, (isNaN(n) ? 8 : n) + delta));
}

var EXERCISE_EDIT_REST_STEP = 15;   // 헬스장에서 세는 단위. 30초 격자는 너무 거칠고 5초는 눌러도 안 바뀐 느낌이다

// 종목 단위 휴식(exercise.rest)이 실제로 먹히게 한다.
// 세트법이 찍어 둔 set.rest 가 종목 휴식보다 우선이라(resolveRestSec), 안 지우면 바꾼 값이
// 화면에도 타이머에도 안 나타난다 — 사용자가 미리보기에서 90초로 줄여도 세션은 150초로 돈다.
// 다만 워밍업(45초)과 드롭·마이오렙(10초)의 짧은 휴식은 **그 세트법의 정의 자체**라 그대로 둔다.
function clearSchemeRestOverrides(ex) {
  ((ex && ex.sets) || []).forEach(function(st) {
    if (!st || st.completed || st.isWarmup || isSetExtension(st)) return;
    delete st.rest;
  });
}

// 종목 값 하나를 실제로 바꾼다.
// **편집 시트의 스텝 버튼과 코치의 [적용] 버튼이 같은 문을 쓴다** — 두 경로가 갈라지면
// "코치는 바꿨다는데 화면은 그대로" 가 다시 생긴다(#2).
// value 는 절대값이다(증감이 아니라). 반환값 = 실제로 바뀌었는가.
function applyExerciseChange(ex, field, value) {
  if (!ex) return false;
  // 갈래는 **넘겨받은 종목 객체**로 정한다. 전역 state 를 보면 편집 시트를 안 거치는
  // 호출부(코치 [적용])가 엉뚱한 갈래로 빠진다.
  var isPreview = isPreviewExercise(ex);
  var v = exerciseEditValues(ex);

  // Claude 세션 종목: 남은 세트만 직접 고친다(세트를 다시 짜지 않는다). 휴식은 아래 공통 갈래.
  if (!isPreview && isClaudeSession() && field !== 'rest') {
    var d = 0;
    if (field === 'weight') d = roundUserWeight(Math.max(0, Number(value))) - (v.weight === null ? 0 : v.weight);
    else if (field === 'reps') d = parseInt(String(value), 10) - parseInt(v.reps, 10);
    else if (field === 'sets') d = parseInt(value, 10) - v.sets;
    if (!(d === d) || !applyClaudeSessionEdit(ex, field, d)) return false;
    saveActiveSession();
    return true;
  }

  if (field === 'weight') {
    var w = roundUserWeight(Math.max(0, Number(value)));
    if (!(w >= 0)) return false;
    if (isPreview) { ex.weight = w; ex.weightLocked = true; }
    else if (completedTopSet(ex)) {
      // 탑세트를 이미 끝냈으면 세트법 사다리는 이미 쓰였다. 이때 baseWeight(사다리 꼭대기)를
      // 다시 매기면 남은 세트가 백오프 비율(90%·경량 85%)로 내려앉아, 화면 숫자(남은 세트 중 최대)는 그대로인데
      // 실제 무게만 한 단 떨어진다 — [+5] 를 눌러도 아무 일 없어 보인다.
      // 남은 건 백오프뿐이므로 **남은 본세트 무게를 직접** 매긴다.
      var touched = 0;
      (ex.sets || []).forEach(function(st) {
        if (!st || st.completed || st.isWarmup || isSetExtension(st)) return;
        st.weight = w;
        touched++;
      });
      if (!touched) return false;
    }
    else rebuildPendingSets(ex, { baseWeight: w });
  } else if (field === 'reps') {
    var reps = String(value || '').trim();
    if (!/^\d+(\s*-\s*\d+)?$/.test(reps)) return false;
    if (isPreview) ex.reps = reps;
    else { ex.targetReps = reps; rebuildKeepingPendingWeight(ex, { baseWeight: exerciseLadderBase(ex) }); }
  } else if (field === 'sets') {
    if (isPreview) {
      var pn = Math.max(1, Math.min(10, parseInt(value, 10)));
      if (!(pn >= 1)) return false;
      ex.sets = pn;
    } else {
      // 시트의 '세트'는 완료분 포함 **총** 세트 수인데 rebuildPendingSets 는 '새로 만들 세트 수'를
      // 받는다. 그대로 넘기면 완료 세트만큼 매번 더 붙어 [+1] 이 두 개씩 늘어난다.
      var done = completedWorkingSetCount(ex);
      var total = Math.max(Math.max(1, done), Math.min(10, parseInt(value, 10)));
      if (!(total >= 1)) return false;
      if (total === v.sets) return false;             // 하한에 걸려 그대로면 다시 짜지 않는다
      rebuildKeepingPendingWeight(ex, { sets: total - done, baseWeight: exerciseLadderBase(ex) });
    }
  } else if (field === 'rest') {
    var sec = Math.max(30, Math.min(REST_MAX_SEC, parseInt(value, 10)));
    if (!(sec >= 30)) return false;
    ex.rest = sec;
    ex.restLocked = true;                            // 사용자가 정한 값 — AI 의 rest 와 구분한다
    if (!isPreview) clearSchemeRestOverrides(ex);
  } else {
    return false;
  }

  // 미리보기 루틴은 마법사 블롭으로만 저장된다 — 여기서 안 부르면 새로고침에 편집이 사라진다.
  if (isPreview) saveWizard();
  else saveActiveSession();
  return true;
}

window.adjustExerciseEdit = function(field, delta) {
  var ex = exerciseEditTarget();
  if (!ex) { closeExerciseEditNow(); return; }
  // Claude 종목(2단계): 받은 세트를 직접 고친다 — 무게는 작업 세트 전부 같은 폭, 반복은 전부, 세트는 복제/삭제.
  if (isClaudePreviewExercise(ex)) {
    if (applyClaudeExerciseEdit(ex, field, delta)) saveWizard();
    render();
    return;
  }
  var v = exerciseEditValues(ex);

  var next;
  if (field === 'weight') next = (v.weight === null ? 0 : v.weight) + delta;
  else if (field === 'reps') next = shiftRepRange(v.reps, delta);
  else if (field === 'sets') next = v.sets + delta;
  else if (field === 'rest') next = v.rest + delta;
  else return;

  applyExerciseChange(ex, field, next);
  render();
};

// 미리보기에서 종목 빼기 / 운동 중에는 건너뛰기(기존 흐름 재사용)
window.exerciseEditRemove = function() {
  var ex = exerciseEditTarget();
  if (!ex) { closeExerciseEditNow(); return; }
  if (!isPreviewExercise(ex)) { closeExerciseEditNow(); skipCurrentExercise(); return; }

  var idx = state.exerciseEdit.idx;
  var name = ex.name;
  showConfirm('‘' + name + '’ 을 루틴에서 뺄까요?', function() {
    var r = state.generatedRoutine;
    if (r && r.exercises && r.exercises[idx] && r.exercises[idx].name === name) {
      r.exercises.splice(idx, 1);
      r.totalSets = r.exercises.reduce(function(sum, e) { return sum + (parseInt(e.sets, 10) || 0); }, 0);
      saveWizard();                    // 안 부르면 새로고침에 뺀 종목이 되살아난다
    }
    closeExerciseEditNow();
  }, { confirmLabel: '빼기', danger: true });
};

window.exerciseEditSwap = function() {
  var ex = exerciseEditTarget();
  if (!ex) { closeExerciseEditNow(); return; }
  var scope = state.exerciseEdit.scope;
  var idx = state.exerciseEdit.idx;
  state.exerciseEdit = null;
  state.exercisePickerScope = scope;
  state.exercisePickerIdx = idx;
  state.exercisePickerMode = 'swap';
  state.exerciseSwapOpen = true;
  state._swapQuery = '';
  render();
};

function exerciseEditRow(label, unit, value, field, steps) {
  var valHtml = (field === 'weight')
    // 무게는 직접 적을 수도 있다(62.5 처럼 단추 단위가 아닌 값). 바뀐 값은 칸을 떠날 때 한 번 적용한다.
    ? '<label class="ex-edit-val ex-edit-input-wrap">' +
        '<input id="ex-edit-weight-input" class="ex-edit-input num" type="number" inputmode="decimal" step="any" min="0"' +
        ' value="' + escapeHtml(value === '' ? '' : String(value)) + '" placeholder="0" aria-label="' + escapeHtml(label) + ' 직접 입력"' +
        ' onchange="commitExerciseEditWeight(this.value)" onkeydown="if(event.key===\'Enter\'){event.preventDefault();this.blur();}" />' +
        '<span class="ex-edit-unit">' + unit + '</span></label>'
    // 범위는 앱 전체가 `~` 로 적는다(저장값 '8-10' 은 그대로, 보이는 글자만).
    : '<p class="ex-edit-val num">' + escapeHtml(field === 'reps' ? String(value).replace(/\s*-\s*/g, '~') : value) + '<span class="ex-edit-unit">' + unit + '</span></p>';
  var btns = steps.map(function(d) {
    return '<button type="button" class="btn btn-quiet ex-edit-step num" onclick="adjustExerciseEdit(\'' + field + '\', ' + d + ')">' +
      (d > 0 ? '+' + d : '−' + Math.abs(d)) + '</button>';
  }).join('');
  return '<div class="ex-edit-row">' +
      '<div class="ex-edit-head">' +
        '<p class="ex-edit-label">' + label + '</p>' +
        valHtml +
      '</div>' +
      '<div class="ex-edit-steps">' + btns + '</div>' +
    '</div>';
}

function buildExerciseEditSheetHtml() {
  var ex = exerciseEditTarget();
  if (!ex) return '';
  var claude = isClaudePreviewExercise(ex);
  var v = claude ? claudeEditValues(ex) : exerciseEditValues(ex);
  var preview = isPreviewExercise(ex);
  var inc = getWeightIncrement(ex.name);
  var reverse = isReverseProgression(ex.name);

  var rows =
    exerciseEditRow(reverse ? '보조 무게' : '무게', 'kg', (v.weight === null || v.weight === undefined ? '' : formatWeight(v.weight)), 'weight', [-2 * inc, -inc, inc, 2 * inc]) +
    exerciseEditRow('목표 반복', '회', v.reps, 'reps', [-1, 1]) +
    exerciseEditRow('세트', '개', v.sets, 'sets', [-1, 1]) +
    // Claude 종목의 휴식은 세트마다 받은 값이라 여기서 한 값으로 바꾸지 않는다.
    (claude ? '' : exerciseEditRow('쉬는시간', '초', v.rest, 'rest', [-EXERCISE_EDIT_REST_STEP, EXERCISE_EDIT_REST_STEP]));

  // 세트 편집 시트와 같은 부품(시안 A) — 닫기 44px 원형, 단추·접기 줄 44px 이상, 빨강 글자는 --danger.
  return '<div class="sheet-overlay" onclick="closeExerciseEdit()">' +
      '<div class="sheet se-sheet ex-edit-sheet" role="dialog" aria-modal="true" aria-labelledby="ex-edit-title" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        '<div class="se-head">' +
          '<div class="se-head-txt">' +
            '<p class="se-kicker">종목 편집</p>' +
            '<p id="ex-edit-title" class="se-title">' + escapeHtml(ex.name) + '</p>' +
          '</div>' +
          '<button type="button" class="btn btn-icon se-close" onclick="closeExerciseEdit()" aria-label="닫기">' + icon('close', 22) + '</button>' +
        '</div>' +
        (preview ? '' : noteBlock('아직 안 한 세트에만 적용돼요.',
          '이미 끝낸 세트의 기록은 그대로 둬요.' +
          (isClaudeSession() ? '' : ' 무게·세트를 바꾸면 남은 세트를 세트법에 맞춰 다시 짜요.'))) +
        rows +
        // 인체도는 컨트롤 **아래**에 둔다 — 위에 두면 좁은 화면에서 정작 고칠 숫자가 화면 밖으로 밀린다.
        buildMuscleMapBlock(ex.name, { compact: true }) +
        '<div class="se-manage">' +
          '<button type="button" class="btn btn-quiet" onclick="exerciseEditSwap()">종목 바꾸기</button>' +
          '<button type="button" class="btn btn-quiet se-danger" onclick="exerciseEditRemove()">' +
            (preview ? '종목 빼기' : '종목 건너뛰기') + '</button>' +
        '</div>' +
      '</div>' +
    '</div>';
}

// 종목 편집 시트의 무게 직접 입력 — 사용자 무게라 반올림하지 않는다(roundUserWeight).
window.commitExerciseEditWeight = function(raw) {
  var ex = exerciseEditTarget();
  if (!ex) { closeExerciseEditNow(); return; }
  var n = parseFloat(String(raw).trim());
  if (isNaN(n) || n < 0) { render(); return; }
  var w = roundUserWeight(n);
  if (isClaudePreviewExercise(ex)) {
    var cur = claudeEditValues(ex).weight;
    var d = Math.round((w - (cur === null || cur === undefined ? 0 : cur)) * 100) / 100;
    if (d && applyClaudeExerciseEdit(ex, 'weight', d)) saveWizard();
  } else {
    applyExerciseChange(ex, 'weight', w);
  }
  render();
};

window.openExerciseEdit = function(scope, idx) {
  var list = (scope === 'preview')
    ? (state.generatedRoutine && state.generatedRoutine.exercises)
    : (state.activeSession && state.activeSession.exercises);
  var ex = (list && list[idx]) || null;
  if (!ex) return;
  state.exerciseEdit = { scope: scope, idx: idx, name: ex.name };
  render();
};

function closeExerciseEditNow() {
  state.exerciseEdit = null;
  render();
}

window.closeExerciseEdit = function() {
  if (!state.exerciseEdit) return;
  animateSheetCloseThen(closeExerciseEditNow);
};

// 종목 카드 아래 버튼 두 개 — [자극 부위] · [지난 기록].
// 예전엔 자극 근육을 접이식으로, 지난 기록을 카드 안 한 줄로 화면에 늘 깔아 뒀다.
// 둘 다 세트를 하는 동안 계속 보고 있을 정보가 아니라 궁금할 때 여는 정보다(#3).
// 자극 부위는 이미 있는 확대 오버레이를 그대로 열고, 지난 기록은 아래 시트를 연다.
function sessionFactsRowHtml(exercise) {
  if (!exercise) return '';
  var btns = [];

  if (getExerciseMuscles(exercise.name)) {
    btns.push('<button class="btn session-fact-btn" onclick="openMuscleMapZoom(\'' + muscleMapJsArg(exercise.name) + '\')">' +
      icon('target', 16) + '<span>자극 부위</span></button>');
  }
  // 기록이 없는 종목은 버튼을 만들지 않는다 — 눌러서 "없어요" 를 보게 하지 않는다.
  if (getLastPerformedSets(exercise.name)) {
    btns.unshift('<button class="btn session-fact-btn" onclick="openLastRecord()">' +
      icon('history', 16) + '<span>지난 기록</span></button>');
  }

  return btns.length ? '<div class="session-fact-row">' + btns.join('') + '</div>' : '';
}

// 지난 기록 시트 — 최근 세션을 날짜별로, 그날 한 세트를 **전부** 적는다.
// 카드 한 줄(rm-ref)은 자리가 좁아 3묶음까지만 적으므로, 전부 보고 싶을 때 여기로 온다.
function buildLastRecordSheetHtml(exercise) {
  if (!state.lastRecordOpen || !exercise) return '';
  var name = exercise.name;
  var history = getRecentPerformances(name, 3);
  var prefix = isReverseProgression(name) ? '보조 ' : '';

  var rows = history.map(function(h) {
    var line = formatSetsSummary(h.sets, { unitPrefix: prefix });
    if (!line) return '';
    var setCount = h.sets.filter(function(st) { return st && !isSetExtension(st); }).length || h.sets.length;
    return '<div class="last-record-row">' +
        '<p class="lr-meta"><span>' + escapeHtml(fmtDate(h.date)) + ' · ' + escapeHtml(daysAgo(h.date)) + '</span>' +
          '<span><span class="num">' + setCount + '</span>세트</span></p>' +
        '<p class="lr-sets num">' + setsSummaryHtml(line) + '</p>' +
      '</div>';
  }).filter(Boolean).join('');

  var rm = get1RM(name);
  var rmLine = rm ? '<p class="lr-foot">추정 1RM <span class="num">' + Math.round(rm) + '</span>kg</p>' : '';

  return '<div class="sheet-overlay" onclick="closeLastRecord()">' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="lr-title" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        sheetHeadHtml('지난 기록', name, 'closeLastRecord()', 'lr-title') +
        (rows ? '<div class="lr-card">' + rows + '</div>' : '<p class="lr-empty">아직 기록이 없어요</p>') +
        rmLine +
      '</div>' +
    '</div>';
}

window.openLastRecord = function() {
  state.lastRecordOpen = true;
  render();
};

window.closeLastRecord = function() {
  if (!state.lastRecordOpen) return;
  animateSheetCloseThen(function() {
    state.lastRecordOpen = false;
    render();
  });
};

// 세트법 바꾸기 시트
function buildSetSchemeSheetHtml(session, exercise) {
  if (!state.setSchemeOpen) return '';
  var options = getSetSchemeOptions(exercise.name);
  var cls = getExerciseClass(exercise.name);
  var clsKr = EXERCISE_CLASS_RULES[cls].kr;

  // 고른 줄은 밝은 면 + 흰 테두리, 「기본」「사용 중」은 흐린/흰 글자 — 이 시트에 주황은 없다.
  var list = options.map(function(o) {
    return pickRowHtml('applySetScheme(\'' + o.id + '\')',
      o.kr + (o.suggested ? '<span class="pick-name-tag"> · 기본</span>' : ''),
      o.desc, { on: o.current, tag: o.current ? '사용 중' : '', warn: o.warn || '' });
  }).join('');

  var partnerName = (typeof exercise.supersetWith === 'number' && session.exercises[exercise.supersetWith])
    ? session.exercises[exercise.supersetWith].name : '';
  var supersetRow = partnerName
    ? pickRowHtml('releaseSuperset()', '슈퍼세트 풀기',
        escapeHtml(partnerName) + josa(partnerName, '과', '와') + ' 번갈아 하는 구성을 해제하고 따로 진행해요')
    : '';

  return '<div class="sheet-overlay" onclick="closeSetSchemeSheet()">' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="scheme-title" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        sheetHeadHtml('세트법 · ' + escapeHtml(clsKr), exercise.name, 'closeSetSchemeSheet()', 'scheme-title') +
        // 지금 이 종목이 실제로 어떻게 나뉘어 있는지 한 줄. 세트법을 고르는 자리에서는 이게 곧 근거다.
        (function(structure) {
          return structure ? '<p class="sheet-line">지금 ' + escapeHtml(structure) + '</p>' : '';
        })(describeSetStructure(exercise.sets, exercise.name)) +
        noteBlock('아직 안 한 세트에만 적용돼요.',
          '볼륨이 같으면 세트법 간 근비대 차이는 없어요. 종목에 맞는 기본값이 잡혀 있고 바꿔도 돼요.') +
        '<div class="pick-list">' + list + supersetRow + '</div>' +
      '</div>' +
    '</div>';
}

// 탑세트 무게 입력 시트. 세트법 시트에서 '탑세트'를 고르면 이 시트가 대신 뜬다.
// 미리 채운 숫자는 **최근에 실제로 든 무게**이고, 확인을 눌러야 세트가 바뀐다.
// 세트 편집 시트와 같은 부품(se-field · se-display · se-steps · 알약 단추). 주황은 「확인」 하나뿐이다.
function buildTopSetWeightSheetHtml(session, exercise) {
  if (!state.topSetSheet) return '';
  var reverse = isReverseProgression(exercise.name);
  var inc = getWeightIncrement(exercise.name);
  var w = state.topSetSheet.weight;
  var editing = sessionSchemeOf(exercise) === 'top_backoff';
  var valid = topSetWeightValid();
  // 미리 채운 숫자가 어디서 왔는지 한 줄로 밝힌다 — 근거를 모르면 고칠 기준도 없다.
  var sourceKr = {
    current: '지금 탑세트 무게예요',
    session: '오늘 이 종목에서 쓰는 무게예요',
    recent: '최근 4세션에서 가장 무겁게 든 무게예요',
    plan: '오늘 추천 무게예요',
    none: '기록이 없어요. 무게를 입력해요'
  }[state.topSetSheet.source] || '';

  return '<div class="sheet-overlay" onclick="closeTopSetWeightSheet()">' +
      '<div class="sheet se-sheet" role="dialog" aria-modal="true" aria-labelledby="topset-title" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        sheetHeadHtml(editing ? '탑 무게 수정' : '탑세트', exercise.name, 'closeTopSetWeightSheet()', 'topset-title') +
        '<div class="se-field">' +
          '<div class="se-label">' +
            // 어시스트 종목은 스택에 거는 값이 '보조 무게'다 (낮출수록 어려워진다).
            '<span>' + (reverse ? '탑 보조 무게' : '탑세트 무게') + '</span>' +
            '<span>' + (reverse ? '낮출수록 ↑난이도' : 'kg') + '</span>' +
          '</div>' +
          '<div class="se-display" role="button" tabindex="0" aria-label="무게 직접 입력" onclick="enterTopSetEditMode()" onkeydown="if(event.key===\'Enter\'){event.preventDefault();enterTopSetEditMode();}">' +
            '<p id="topset-weight-value" class="num">' + ((typeof w === 'number') ? formatWeight(w) : '0') + '</p>' +
            '<input id="topset-weight-input" class="se-input num" type="number" inputmode="decimal" step="any" min="0" aria-label="탑세트 무게 kg" style="display:none;" onclick="event.stopPropagation()" onblur="commitTopSetEdit()"' +
              ' oninput="syncTopSetInput()"' +
              ' onkeydown="if(event.key===\'Enter\')this.blur()" />' +
          '</div>' +
          // 조절 버튼 = 그 종목 장비 단위.
          '<div class="se-steps">' +
            '<button type="button" class="btn btn-quiet num" onclick="adjustTopSetWeight(' + (-2 * inc) + ')">−' + (2 * inc) + '</button>' +
            '<button type="button" class="btn btn-quiet num" onclick="adjustTopSetWeight(' + (-inc) + ')">−' + inc + '</button>' +
            '<button type="button" class="btn btn-quiet num" onclick="adjustTopSetWeight(' + inc + ')">+' + inc + '</button>' +
            '<button type="button" class="btn btn-quiet num" onclick="adjustTopSetWeight(' + (2 * inc) + ')">+' + (2 * inc) + '</button>' +
          '</div>' +
        '</div>' +

        '<p class="sheet-line">' + sourceKr + '</p>' +
        noteBlock('탑 1세트 뒤 나머지는 한 단계 가벼운 무게로 채워요.',
          '가장 무거운 1세트로 자극을 주고 뒤 세트는 감량해 반복을 지켜요.') +

        '<div class="sheet-actions">' +
          '<button type="button" class="btn btn-quiet" onclick="closeTopSetWeightSheet()">취소</button>' +
          '<button type="button" id="topset-confirm" class="btn btn-primary" onclick="confirmTopSetWeight()"' +
            (valid ? '' : ' disabled') + '>확인</button>' +
        '</div>' +
      '</div>' +
    '</div>';
}

// ═══════════════════════════════════════════════
// 운동 완료 화면
// ═══════════════════════════════════════════════
function renderWorkoutComplete() {
  var cs = state.completedSession;
  if (!cs) return '';
  var d = (cs.date instanceof Date) ? cs.date : new Date(cs.date || Date.now());
  // 날짜는 KST(getDateStr) — 기기 시간대(getMonth/getDate)를 쓰면 해외 시간대에서 날이 어긋난다
  var dayStr = getDateStr(d);
  var dp = dayStr.split('-');
  var dateStr = Number(dp[1]) + '월 ' + Number(dp[2]) + '일 ' + weekdayKrOf(dayStr) + '요일';

  // 지난번과 비교 한 줄 — 같은 세션 이름의 직전 기록 대비 본 세트 수
  var compareHtml = '';
  if (cs.compare && typeof cs.compare.prev === 'number') {
    var diff = cs.setCount - cs.compare.prev;
    compareHtml = '<p class="wc-compare">' +
      (diff > 0 ? '지난번보다 본 세트 <span class="num">' + diff + '</span>개 많아요'
        : diff < 0 ? '지난번보다 본 세트 <span class="num">' + (-diff) + '</span>개 적어요'
        : '지난번과 본 세트 수가 같아요') + '</p>';
  }

  var warnHtml = cs.saveFailed
    ? '<div class="warn-line wc-warn" role="alert">' + icon('info', 18) +
        '<span>기록이 저장되지 않았어요</span>' +
        '<button class="btn btn-quiet" onclick="downloadSessionBackup()">백업 내려받기</button></div>'
    : '';

  // 최고 기록 목록 — 세트 완료 때 잡은 것(detectNewBest) + 보조 무게가 줄었거나 맨몸 횟수가 는 기록
  var bestRows = (cs.bests || []).map(function(b) {
    var kind = b.kinds.indexOf('weight') !== -1 ? '최고 무게' : '추정 1RM 최고';
    return '<div class="wc-row"><div class="wc-row-main"><p class="wc-row-name">' + escapeHtml(b.name) + '</p>' +
        '<p class="wc-row-sub num">' + escapeHtml(sessionWeightPlain(b.weight) + b.reps) + '회</p></div>' +
        '<span class="wc-tag">' + kind + '</span></div>';
  });
  (cs.newPRs || []).forEach(function(pr) {
    if (!pr.reverse && pr.weight !== undefined) return;
    bestRows.push('<div class="wc-row"><div class="wc-row-main"><p class="wc-row-name">' + escapeHtml(pr.exerciseName) + '</p>' +
      '<p class="wc-row-sub">' + escapeHtml(formatPRChange(pr)) + '</p></div><span class="wc-tag">최고 기록</span></div>');
  });
  var bestHtml = bestRows.length
    ? '<section class="card wc-card"><h2 class="wc-h">' + icon('trophy', 16) + '최고 기록</h2>' + bestRows.join('') + '</section>'
    : '';

  var exRows = cs.exercises.map(function(ex) {
    var detail = formatSetsSummary(loggedExerciseSets(ex), { unitPrefix: isReverseProgression(ex.name) ? '보조 ' : '' });
    if (!detail) detail = (Array.isArray(ex.reps) ? ex.reps.join(', ') + '회' : '');
    return '<div class="wc-row"><div class="wc-row-main"><p class="wc-row-name">' + escapeHtml(ex.name) + '</p>' +
      '<p class="wc-row-sub num">' + setsSummaryHtml(detail) + '</p></div>' +
      '<span class="wc-row-n num">' + (ex.setsCount || ex.sets) + '세트</span></div>';
  }).join('');

  // 축하 연출은 화면당 하나 — 체크 아이콘 pop-in, 완료 첫 진입 1회만(평점 단추 재렌더 때 반복 금지)
  var celebrate = !!state._celebratePending;
  state._celebratePending = false;

  var rpe = cs.rpe || 0, cond = cs.condition || 0, i;
  var rpeBtns = '';
  for (i = 1; i <= 10; i++) rpeBtns += '<button class="cond-btn' + (i === rpe ? ' selected' : '') + '" onclick="setCompleteRpe(' + i + ')">' + i + '</button>';
  var condBtns = '';
  for (i = 1; i <= 5; i++) condBtns += '<button class="cond-btn cond-btn-wide' + (i === cond ? ' selected' : '') + '" onclick="setCompleteCondition(' + i + ')">' + i + '</button>';

  return '<div class="wc">' +
      '<div class="wc-head">' +
        '<div class="complete-icon' + (celebrate ? ' pop-in' : '') + '">' + icon('check', 28) + '</div>' +
        '<h1 class="wc-title">운동 완료</h1>' +
        '<p class="wc-sub">' + escapeHtml(cs.sessionName || '운동') + ' · ' + dateStr + '</p>' +
      '</div>' +
      // 카드가 차례로 들어오는 것도 첫 진입 때만
      '<div class="wc-list' + (celebrate ? ' complete-celebrate-list' : '') + '">' +
      warnHtml +
      '<div class="wc-stats">' +
        '<div class="wc-stat"><span class="k">시간</span><span class="v num">' + cs.duration + '<small>분</small></span></div>' +
        '<div class="wc-stat"><span class="k">종목</span><span class="v num">' + cs.exerciseCount + '<small>개</small></span></div>' +
        '<div class="wc-stat"><span class="k">본 세트</span><span class="v num accent">' + cs.setCount + '<small>개</small></span></div>' +
      '</div>' +
      compareHtml +
      bestHtml +
      (exRows ? '<section class="card wc-card"><h2 class="wc-h">종목별 기록</h2>' + exRows + '</section>' : '') +
      '<section class="card wc-card">' +
        '<h2 class="wc-h">오늘 컨디션</h2>' +
        '<div class="condition-grid">' +
          '<div class="condition-row"><p class="condition-label">강도 체감</p>' +
            '<div class="condition-buttons rpe-10">' + rpeBtns + '</div>' +
            '<div class="condition-ends"><span>쉬움</span><span>한계</span></div></div>' +
          '<div class="condition-row"><p class="condition-label">전반 컨디션</p>' +
            '<div class="condition-buttons">' + condBtns + '</div>' +
            '<div class="condition-ends"><span>나쁨</span><span>좋음</span></div></div>' +
        '</div>' +
      '</section>' +
      // 정리 스트레칭 (선택) — 약속하는 효과는 「유연성 유지」 하나뿐(§2 델파이 합의).
      '<button class="card wc-stretch" onclick="openStretchGuide()">' +
        '<span class="wc-row-main"><span class="wc-row-name">정리 스트레칭 약 4분</span>' +
        '<span class="wc-row-sub">오늘 쓴 부위 3~4동작, 유연성 유지용</span></span>' +
        '<span class="chev">' + icon('chevron', 18) + '</span>' +
      '</button>' +
      '<div class="wc-actions">' +
        '<button class="btn btn-primary btn-block" onclick="goHome()">홈으로</button>' +
        '<button class="btn btn-quiet btn-block" onclick="goToWorkout()">운동 탭으로</button>' +
      '</div>' +
      '</div>' +
    '</div>';
}

// 저장 실패 때 내려받는 백업 — 저장소가 아니라 **메모리의 기록**으로 만든다(저장 못 한 오늘 운동이 들어가야 한다).
window.downloadSessionBackup = function() {
  var url = null;
  try {
    var obj = buildBackupObject();
    obj.data[KEYS.WORKOUT_LOG] = state.data.workoutLog;
    if (state.data.personalRecords) obj.data[KEYS.PERSONAL_RECORDS] = state.data.personalRecords;
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'fitness-backup-' + getTodayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch (e) {
    showToast('백업 파일을 만들지 못했어요');
  }
  if (url) setTimeout(function() { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
};

// ═══════════════════════════════════════════════
// 방치 세션 시트 — 시작한 지 6시간이 넘은 세션(core init 이 state.staleSession 에 둔다)
// ═══════════════════════════════════════════════
function staleSessionStats(s) {
  var exCount = 0, setCount = 0;
  (s.exercises || []).forEach(function(ex) {
    var n = (ex.sets || []).filter(function(st) { return st && st.completed && !st.isWarmup && !isSetExtension(st); }).length;
    if (n > 0) { exCount++; setCount += n; }
  });
  return { exCount: exCount, setCount: setCount };
}

function renderStaleSessionSheet() {
  var s = state.staleSession;
  if (!s) return '';
  var dateStr = getDateStr(new Date(s.startTime));
  var title = dateStr === addDaysStr(getTodayStr(), -1) ? '어제 시작한 운동이 남아 있어요' : '끝내지 않은 운동이 남아 있어요';
  var p = dateStr.split('-');
  var st = staleSessionStats(s);
  return '<div class="sheet-overlay stale-overlay">' +
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="stale-title" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        '<h2 id="stale-title" class="stale-title">' + title + '</h2>' +
        '<p class="stale-meta">' + Number(p[1]) + '월 ' + Number(p[2]) + '일 ' + weekdayKrOf(dateStr) + '요일 ' + escapeHtml(s.sessionName || '운동') + '</p>' +
        '<p class="stale-meta"><span class="num">' + st.exCount + '</span>종목 <span class="num">' + st.setCount + '</span>세트 했어요</p>' +
        '<div class="stale-actions">' +
          (st.setCount > 0 ? '<button class="btn btn-primary btn-block" onclick="staleSessionSave()">저장하고 끝내기</button>' : '') +
          '<button class="btn ' + (st.setCount > 0 ? 'btn-quiet' : 'btn-primary') + ' btn-block" onclick="staleSessionResume()">이어서 하기</button>' +
          '<button class="btn btn-block stale-discard" onclick="staleSessionDiscard()">버리기</button>' +
        '</div>' +
      '</div>' +
    '</div>';
}

window.staleSessionResume = function() {
  var s = state.staleSession;
  if (!s) return;
  state.staleSession = null;
  state.activeSession = s;
  saveActiveSession();
  render();
};

// 저장하고 끝내기 — 시간은 시작 시각 기준·최대 240분(finalizeSession → sessionDurationMin)
window.staleSessionSave = function() {
  var s = state.staleSession;
  if (!s) return;
  state.staleSession = null;
  state.activeSession = s;
  finalizeSession();
};

window.staleSessionDiscard = function() {
  if (!state.staleSession) return;
  showConfirm('남은 운동을 버릴까요?\n기록이 저장되지 않아요.', function() {
    state._backCloseEl = null;
    state.staleSession = null;
    storage.set(KEYS.ACTIVE_SESSION, null);
    state.restTimer = null;
    saveRestTimer();
    render();
  }, { confirmLabel: '버리기', danger: true });
  // 확인 창(core showConfirm 이 body 끝에 붙인 덮개)을 기억해 둔다 — 안드로이드 뒤로가 이 창만 닫고 시트로 돌아간다(ui-base navBack).
  var ov = document.body && document.body.lastElementChild;
  state._backCloseEl = ov || null;
};
