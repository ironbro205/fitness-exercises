// js/ui-base.js — 공용 도우미 · 시트 닫기 애니메이션 · 탭바 · render() · 뒤로가기(getTopLayer/navBack/트랩 함수)
'use strict';

// 시트 머리 — 세트 편집 시트와 같은 부품(작은 제목 · 종목 이름 · 44px 원형 닫기). kicker 는 앱 고정 문구, title 은 이스케이프한다.
function sheetHeadHtml(kicker, title, closeCall, titleId) {
  return '<div class="se-head">' +
      '<div class="se-head-txt">' +
        (kicker ? '<p class="se-kicker">' + kicker + '</p>' : '') +
        '<p' + (titleId ? ' id="' + titleId + '"' : '') + ' class="se-title">' + escapeHtml(title) + '</p>' +
      '</div>' +
      '<button type="button" class="btn btn-icon se-close" onclick="' + closeCall + '" aria-label="닫기">' + icon('close', 22) + '</button>' +
    '</div>';
}

// 시트 안 고르기 줄 — 이름 · 부연 한 줄 · 오른쪽 꺾쇠(또는 상태 글자). 고른 줄은 밝은 면 + 흰 테두리(주황 아님).
// name·sub·opts.warn 은 HTML 이다 — 사용자·종목 문자열은 부르는 쪽에서 escapeHtml 한다.
function pickRowHtml(onclick, name, sub, opts) {
  opts = opts || {};
  return '<button type="button" class="pick-row' + (opts.on ? ' on' : '') + (opts.danger ? ' danger' : '') + (opts.dashed ? ' dashed' : '') + '"' +
      (opts.on ? ' aria-current="true"' : '') + ' onclick="' + onclick + '">' +
      '<span class="pick-main">' +
        '<span class="pick-name">' + name + '</span>' +
        (sub ? '<span class="pick-sub">' + sub + '</span>' : '') +
        (opts.warn ? '<span class="pick-warn">' + opts.warn + '</span>' : '') +
      '</span>' +
      (opts.tag ? '<span class="pick-tag">' + opts.tag + '</span>'
                : '<span class="pick-chev" aria-hidden="true">' + icon('chevron', 18) + '</span>') +
    '</button>';
}
// 6-C② 핵심 시트 닫기 슬라이드: 살아있는 시트 DOM에 closing 클래스를 직접 달아 애니메이션 재생 후 실제 닫기 실행
// (full re-render 구조라 exit 애니가 어려운데, 닫기 직전 잠깐 지연시켜 슬라이드를 보여줌)
function animateSheetCloseThen(closeFn) {
  var sheet = (typeof document !== 'undefined' && document.querySelector) ? document.querySelector('.sheet, .manual-input-sheet') : null;
  if (!sheet || !sheet.classList || !sheet.classList.add) { closeFn(); return; }
  var overlay = document.querySelector('.sheet-overlay, .manual-input-overlay');
  sheet.classList.add('closing');
  if (overlay && overlay.classList && overlay.classList.add) overlay.classList.add('closing');
  setTimeout(closeFn, 240);
}

// ═══════════════════════════════════════════════
// 탭바
// ═══════════════════════════════════════════════
function renderTabbar() {
  // 탭 4개(시안 A). 러닝 탭은 없앴다 — 유산소는 운동 탭 안으로(3단계).
  var tabs = [
    { id: 'home', label: '홈', iconName: 'home' },
    { id: 'workout', label: '운동', iconName: 'dumbbell' },
    { id: 'stats', label: '기록', iconName: 'chart' },
    { id: 'more', label: '더보기', iconName: 'more' }
  ];

  var html = '<nav class="tabbar" aria-label="아래 탭">';
  tabs.forEach(function(t) {
    var on = state.currentTab === t.id;
    html += '<button class="tab' + (on ? ' active' : '') + '"' + (on ? ' aria-current="page"' : '') + ' onclick="setTab(\'' + t.id + '\')">' +
      '<span class="tab-ico">' + icon(t.iconName, 22) + '</span>' +
      '<span>' + t.label + '</span>' +
    '</button>';
  });
  html += '</nav>';
  return html;
}

// ═══════════════════════════════════════════════
// 메인 렌더
// ═══════════════════════════════════════════════
function render() {
  // 복원된 웜업/스트레칭 진행상태가 깨져 있으면 먼저 정리한다(갇힘 방지).
  mobilityRepairState();
  // 웜업/스트레칭 가이드가 떠 있지 않으면 그 타이머·오디오·웨이크락은 확실히 정리한다.
  if (!mobilityCurrent()) mobilityStopRuntime();
  // 웨이트 세션이 없으면 그 1초 시계·웨이크락도 정리한다(js/screen-session.js).
  if (!state.activeSession) sessionStopRuntime();

  // 1RM 리스트 (최우선)
  if (state.oneRMListOpen) {
    document.getElementById('app').innerHTML = renderOneRMList();
    return;
  }

  // 정리 스트레칭 가이드 — 완료 화면 위에 뜬다 (스트레칭 중엔 이 화면이 보여야 한다)
  if (state.stretchGuide) {
    document.getElementById('app').innerHTML = renderStretchGuide();
    mobilityEnsureTicker();
    return;
  }

  // 완료 화면
  if (state.completedSession) {
    document.getElementById('app').innerHTML = renderWorkoutComplete();
    window.scrollTo(0, 0);
    return;
  }

  // 세션 시작 웜업 가이드 — 본운동 화면보다 먼저. warmup 이 없는 옛 저장 세션은 그냥 통과한다(하위 호환).
  if (state.activeSession && state.activeSession.warmup && !state.activeSession.warmup.done) {
    document.getElementById('app').innerHTML = renderWarmupGuide();
    mobilityEnsureTicker();
    return;
  }

  // 활성 세션이 있으면 세션 화면
  if (state.activeSession) {
    document.getElementById('app').innerHTML = renderWorkoutSession();
    sessionEnsureRuntime();   // 흐르는 시간·휴식은 1초마다 id 로만 고친다(매초 render 금지)
    return;
  }

  // 유산소(러닝) — 종료 후 RPE 입력 / 진행 중(웨이트 세션과 상호배타)
  if (state.cardio && state.cardio.phase === 'rpe') {
    document.getElementById('app').innerHTML = renderCardioRPE();
    window.scrollTo(0, 0);
    return;
  }
  if (state.cardio && state.cardio.phase === 'running') {
    document.getElementById('app').innerHTML = renderCardioSession();
    return;
  }

  // 러닝 탭은 없앴다 — 옛 저장값·유산소 복원·기록 저장이 'running' 을 넣으면 운동 탭으로.
  if (state.currentTab === 'running') state.currentTab = 'workout';
  // 옛 탭 id('fuel' 등)가 들어오면 아무것도 안 그려 빈 화면이 됐다 → 홈으로 되돌린다.
  var content = '';
  switch (state.currentTab) {
    case 'home': content = renderHome(); break;
    case 'workout': content = renderWorkout(); break;
    case 'stats': content = renderStats(); break;
    case 'more': content = renderMore(); break;
    default:
      state.currentTab = 'home';
      content = renderHome();
      break;
  }
  
  // 항목 상세 시트 오버레이 (있을 시)
  var detailSheet = state.itemDetailSheet ? renderItemDetailSheet() : '';
  
  // 전체 초기화 확인 오버레이
  var resetOverlay = state.resetConfirming ? renderResetConfirm() : '';

  // Claude 연결 시트 (더보기)
  var claudeSyncSheet = state.claudeSyncSheetOpen ? renderClaudeSyncSheet() : '';

  // 방치 세션 시트 (6시간 넘은 진행 중 세션 — 이어서 하기 / 저장하고 끝내기 / 버리기)
  var staleSheet = state.staleSession ? renderStaleSessionSheet() : '';
  
  // 6-C① 탭이 바뀔 때만 진입 애니메이션 래퍼(같은 탭 내 재렌더는 그대로 — 반복 튐 방지)
  var tabChanged = state._lastRenderedTab !== state.currentTab;
  state._lastRenderedTab = state.currentTab;
  var wrappedContent = tabChanged ? ('<div class="screen-enter">' + content + '</div>') : content;
  document.getElementById('app').innerHTML = wrappedContent + renderTabbar() + detailSheet + resetOverlay + claudeSyncSheet + staleSheet;
  window.scrollTo(0, 0);
}

// ═══════════════════════════════════════════════
// 탭 전환
// ═══════════════════════════════════════════════
window.setTab = function(tabId, fromNav) {
  if (tabId === 'running') tabId = 'workout';   // 러닝 탭 없음 → 운동 탭
  // 모든 탭 진입 시 데이터 강제 재로드 (삭제 즉시 반영 보장)
  // 단, 저장 실패(state.storageError) 중에는 메모리 기록이 저장소보다 새것이다 — 다시 읽어 덮으면
  // 저장 못 한 오늘 운동이 사라지고 홈 경고의 백업 파일에서도 빠진다. 운동 기록은 그동안 다시 읽지 않고,
  // 체중·PR 은 그 키가 실패 목록에 있을 때만 건너뛴다.
  var failedKeys = Array.isArray(state.storageErrorKeys) ? state.storageErrorKeys : [];
  if (!state.storageError) state.data.workoutLog = storage.get(KEYS.WORKOUT_LOG) || [];
  if (failedKeys.indexOf(KEYS.BODY_LOG) === -1) state.data.bodyLog = storage.get(KEYS.BODY_LOG) || [];
  if (failedKeys.indexOf(KEYS.PERSONAL_RECORDS) === -1) state.data.personalRecords = storage.get(KEYS.PERSONAL_RECORDS) || [];
  console.log('[setTab] ' + tabId + ' - 운동:' + state.data.workoutLog.length);

  // 운동 탭 진입 시 마법사는 이전 진행 단계를 그대로 유지 (저장된 state 복원됨)
  // 다른 탭으로 옮기면 기본 루틴 보기는 풀린다 — 다시 오면 이번 주 계획부터.
  if (tabId !== state.currentTab) { state.workoutShowBasic = false; state.workoutCardioOpen = false; }
  else if (tabId === 'workout' && state.workoutCardioOpen) state.workoutCardioOpen = false;   // 켜진 운동 탭을 다시 누르면 유산소 하위 화면을 닫는다
  state.currentTab = tabId;
  // 뒤로가기용 탭 방문 순서 기록 (fromNav=뒤로가기가 부른 경우는 기록 안 함)
  if (!fromNav) {
    if (!state._navTabStack) state._navTabStack = ['home'];
    if (tabId === 'home') {
      state._navTabStack = ['home'];                                  // 홈으로 가면 루트 정규화
    } else if (state._navTabStack[state._navTabStack.length - 1] !== tabId) {
      state._navTabStack.push(tabId);                                 // 같은 탭 연속은 중복 제외
    }
  }
  render();
};

// PWA 설치 프롬프트 (Android Chrome)
var deferredInstallPrompt = null;

// 외부에서 호출 가능한 설치 함수
window.installPWA = function() {
  if (!deferredInstallPrompt) {
    alert('이미 설치되었거나, 브라우저 메뉴에서 "홈 화면에 추가"를 선택하세요.');
    return;
  }
  deferredInstallPrompt.prompt();
  deferredInstallPrompt.userChoice.then(function(choice) {
    if (choice.outcome === 'accepted') {
      showToast('설치를 시작했어요');
    }
    deferredInstallPrompt = null;
  });
};

// ═══════════════════════════════════════════════
// 뒤로가기(자연스러운 단계 되돌리기) — 묶음6-D
//   화면을 통째로 다시 그리는 구조라, history 깊이로 레이어를 흉내내지 않는다.
//   대신 "트랩 1칸"만 깔아두고, 뒤로가기가 눌릴 때마다 현재 state에서
//   "지금 떠 있는 가장 위 단계"를 계산(getTopLayer)해 그 한 겹만 닫고 트랩을 다시 깐다.
//   → 열기/닫기 함수와 화면 안 X버튼을 건드리지 않아도 history 어긋남이 없다.
// ═══════════════════════════════════════════════

// 방치 세션 시트는 탭 화면에만 그려진다(render) — 전체화면(1RM 목록·스트레칭·완료·세션·유산소)이 떠 있으면
// 그 화면의 뒤로가 먼저다(방치 세션과 진행 중 유산소가 함께 복원돼도 유산소 화면에서 뒤로가 동작하게).
function staleSheetShown() {
  if (!state.staleSession || state.activeSession) return false;
  if (state.oneRMListOpen || state.stretchGuide || state.completedSession) return false;
  if (state.cardio && (state.cardio.phase === 'rpe' || state.cardio.phase === 'running')) return false;
  return true;
}

// 지금 화면에서 "가장 위에 떠 있는 단계"를 문자열로 판별 (render 우선순위와 정합)
function getTopLayer() {
  // 뒤로로 닫히게 표시해 둔 확인 창(state._backCloseEl — 방치 세션 「버리기」 확인). DOM 에 붙어 있을 때만.
  if (state._backCloseEl && state._backCloseEl.isConnected === true) return 'confirmDialog';
  // 모달/시트 (다른 화면 위에 겹쳐 뜨는 가장 위 레이어)
  if (staleSheetShown()) return 'staleSession';   // 방치 세션 시트 — 셋 중 하나를 골라야 닫힌다
  if (state.muscleMapZoom) return 'muscleMapZoom';    // 자극 근육 확대 (세션/미리보기 위)
  if (state.itemDetailSheet) return 'itemDetail';     // 기록 상세 (탭 위)
  if (state.exerciseEdit) return 'exerciseEdit';      // 종목 편집 (미리보기·세션 위)
  if (state.editingSet) return 'setEditor';           // 세트 편집 (세션 위)
  if (state.exerciseSwapOpen) return 'exerciseSwap';  // 종목 고르기 — 교체·추가 공용 (종목 메뉴 위)
  if (state.exerciseMenuOpen) return 'exerciseMenu';  // 종목 메뉴 (세션 위)
  if (state.topSetSheet) return 'topSetWeight';       // 탑세트 무게 입력 (세트법 시트에서 이어짐)
  if (state.setSchemeOpen) return 'setScheme';        // 세트법 변경 (세션 위)
  if (state.lastRecordOpen) return 'lastRecord';      // 지난 기록 (세션 위)
  if (state.profileEditModalOpen) return 'profileEdit';
  if (state.claudeSyncSheetOpen) return 'claudeSync';   // Claude 연결 시트 (더보기 위)
  if (state.serverBackupSheet) return 'serverBackup';   // 서버 백업에서 되살리기 목록 시트 (더보기 위)
  if (state.resetConfirming) return 'resetConfirm';
  // 전체화면 오버레이 (render 우선순위와 동일한 순서)
  if (state.oneRMListOpen) return 'oneRMList';
  // 웜업/스트레칭 가이드 · 완료 화면 / 진행 중 세션 (render 우선순위와 동일한 순서)
  if (state.stretchGuide) return 'stretchGuide';
  if (state.completedSession) return 'completed';
  if (state.activeSession && state.activeSession.warmup && !state.activeSession.warmup.done) return 'warmupGuide';
  if (state.activeSession) return 'session';
  // 유산소(러닝) 세션 — RPE 입력 / 진행 중
  if (state.cardio && state.cardio.phase === 'rpe') return 'cardioRpe';
  if (state.cardio && state.cardio.phase === 'running') return 'cardioSession';
  // 유산소 화면 (운동 탭 하위) → 뒤로 = 운동 탭
  if (state.currentTab === 'workout' && state.workoutCardioOpen) return 'workoutCardio';
  // 루틴 만들기 마법사 (운동 탭 내부 단계). STEP1은 탭 자체라 'tab'으로 처리.
  if (state.currentTab === 'workout' && state.workoutWizardStep === 2) return 'wizard2';
  // 이번 주 계획이 있는데 기본 루틴(부위 카드)을 보는 중 → 뒤로 = 주간 화면
  if (state.currentTab === 'workout' && state.weekPlan && state.workoutShowBasic) return 'weekBasic';
  // 일반 탭 / 루트(홈)
  if (state.currentTab !== 'home') return 'tab';
  return 'root';
}

// 뒤로가기 한 번 처리. 반환값: true=흡수(트랩 다시 깔기), false=앱을 실제로 떠나도 됨(홈에서 종료)
function navBack() {
  var top = getTopLayer();

  if (top === 'root') {
    // 홈 탭에서 뒤로 = 앱 종료(폰 첫화면). 토스트·재확인 없이 바로 내보낸다.
    return false;
  }

  switch (top) {
    // 모달/시트 — 기존 닫기 함수 그대로 재사용(애니가 있는 4종은 그 안에서 처리)
    case 'confirmDialog':                            // 확인 창만 닫고 그 아래(방치 세션 시트)로 돌아간다
      try { state._backCloseEl.remove(); } catch (e) {}
      state._backCloseEl = null;
      break;
    case 'staleSession': break;                      // 뒤로가기로 닫지 않는다(고르지 않고 닫으면 새 세션이 덮어쓴다)
    case 'muscleMapZoom': closeMuscleMapZoom(); break;
    case 'itemDetail': closeItemDetail(); break;
    case 'exerciseEdit': closeExerciseEdit(); break;
    case 'setEditor': closeSetEditor(); break;
    case 'exerciseSwap': closeExerciseSwap(); break;
    case 'exerciseMenu': closeExerciseMenu(); break;
    case 'topSetWeight': closeTopSetWeightSheet(); break;
    case 'setScheme': closeSetSchemeSheet(); break;
    case 'lastRecord': closeLastRecord(); break;
    case 'profileEdit': closeProfileEditModal(); break;
    case 'claudeSync': closeClaudeSyncSheet(); break;
    case 'serverBackup': closeServerBackupSheet(); break;
    case 'resetConfirm': cancelResetAll(); break;
    // 전체화면 오버레이
    case 'oneRMList': closeOneRMList(); break;
    // 웜업/스트레칭 가이드 — 스트레칭 뒤로 = 완료 화면으로 / 웜업 뒤로 = 세션과 동일하게 종료 확인
    case 'stretchGuide': window.closeStretchGuide(); break;
    case 'warmupGuide': endSession(true); break;
    // 완료 화면 / 진행 세션
    case 'completed': goHome(); break;
    case 'session': endSession(true); break;        // 운동 중 뒤로 = 항상 "종료할까요?" 팝업
    // 유산소 — 진행 중 뒤로 = "종료할까요?" 팝업 / RPE 화면 뒤로 = 평가 건너뛰고 저장
    case 'cardioSession': window.stopCardio(true); break;
    case 'cardioRpe': window.submitCardioRpe(null); break;
    // 마법사 단계
    case 'workoutCardio': closeWorkoutCardio(); break;
    case 'wizard2': backToStep1(); break;
    case 'weekBasic': showWeekPlan(); break;
    // 일반 탭 → 방문 순서상 직전 탭으로
    case 'tab': {
      var stack = state._navTabStack;
      if (stack && stack.length > 1) {
        stack.pop();                                 // 현재 탭 제거
        setTab(stack[stack.length - 1], true);       // 직전 탭(fromNav=true → 스택 재조작 안 함)
      } else {
        setTab('home', true);
      }
      break;
    }
  }
  return true;
}

// 최상단 항목이 트랩이 아니면 트랩을 하나 push 한다(있으면 그대로 — 중복 방지). history.state 표식으로 판별.
function ensureBackTrap() {
  if (typeof history === 'undefined' || !history.pushState) return;
  try {
    var st = history.state;
    if (!st || !st[BACK_TRAP_FLAG]) {
      var s = {}; s[BACK_TRAP_FLAG] = true;
      history.pushState(s, '');
    }
  } catch (e) {}
}

// ═══════════════════════════════════════════════
// 키보드 완전 조작 — role="button" 인 div(홈 카드·세션 카드·부위 카드·종목 줄 등)를 Enter/Space 로 누른다.
// 입력칸·진짜 버튼은 브라우저가 알아서 하므로 건드리지 않는다. 자기 onkeydown 이 이미 처리했으면
// (preventDefault) 두 번 누르지 않는다.
// ═══════════════════════════════════════════════
function handleRoleButtonKeydown(e) {
  if (!e || e.defaultPrevented) return;
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
  var t = e.target;
  if (!t || typeof t.closest !== 'function') return;
  var tag = String(t.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
  var el = t.closest('[role="button"]');
  if (!el || typeof el.click !== 'function') return;
  e.preventDefault();
  el.click();
}
