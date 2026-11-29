// js/boot.js — 부팅 꼬리: init() 호출 + 이벤트 연결(뒤로가기 트랩 · 키보드 · 스와이프 · 서비스워커 등록 · PWA 설치)
'use strict';
init();

// ═══════════════════════════════════════════════
// 뒤로가기 트랩 (안드로이드 standalone PWA 대응)
//   원인: standalone PWA는 (1) 부팅 파싱 시점의 pushState가 초기 히스토리 항목에
//   흡수되어 "되돌릴 항목"이 안 생기는 경우가 있고, (2) 홈에서 앱을 다시 부르면
//   페이지가 새로 로드되지 않아(백그라운드 복귀·bfcache) 부팅 트랩이 사라져 있을 수 있다.
//   → 첫 뒤로가기가 트랩 없이 곧장 앱 종료로 빠진다.
//   해결: history.state 표식으로 idempotent하게 트랩을 "확보"(ensureBackTrap)하고,
//   부팅 + load + pageshow(복원) + 포그라운드 복귀 + popstate 흡수 직후에 매번 확보한다.
// ═══════════════════════════════════════════════
var BACK_TRAP_FLAG = '__healthBackTrap';
var BACK_BASE_FLAG = '__healthBackBase';           // 맨 아래(진짜 시작) 항목 표식 — replaceState로 심는다

(function() {
  if (typeof window === 'undefined' || !window.addEventListener || typeof history === 'undefined') return;

  // 부팅: 먼저 현재(맨 아래) 항목을 base로 "마킹"한다. replaceState는 새 항목을 추가하지 않고
  //   현재 항목만 바꾸므로 standalone 부팅에서 흡수될 여지가 없다(=바닥이 확실히 우리 표식이 됨).
  //   그 위에 pushState로 트랩을 하나 더 쌓아 최소 2중(base + trap)을 확보 → 뒤로가기 한 번에 앱이 닫히지 않게.
  //   (단, 이미 트랩 항목 위에서 새로고침된 경우엔 그 트랩을 덮지 않는다.)
  try {
    if (history.replaceState && (!history.state || !history.state[BACK_TRAP_FLAG])) {
      var base = {}; base[BACK_BASE_FLAG] = true;
      history.replaceState(base, '');
    }
  } catch (e) {}
  ensureBackTrap();                                  // 부팅 즉시 트랩 확보(base 위 1칸)

  // standalone 부팅 시 pushState가 초기 항목에 흡수되는 문제 대비 — 로드 완료 후 다시 확보
  window.addEventListener('load', ensureBackTrap);
  // bfcache/홈에서 재실행 등으로 페이지가 복원될 때 트랩이 없으면 다시 확보
  window.addEventListener('pageshow', function() { ensureBackTrap(); });

  // ★자동 이벤트(load·pageshow)의 pushState는 안드로이드 standalone에서 흡수될 수 있다.
  //   첫 사용자 상호작용(제스처) 컨텍스트의 pushState는 브라우저가 확실히 반영하므로,
  //   touchstart/click에서 한 번만(once) 트랩을 재확보한다.
  var gestureArmed = false;
  function armBackTrapOnce() {
    if (gestureArmed) return;
    gestureArmed = true;
    ensureBackTrap();
  }
  window.addEventListener('touchstart', armBackTrapOnce, { once: true, passive: true });
  window.addEventListener('click', armBackTrapOnce, { once: true });

  // 안드로이드 PWA 포그라운드 복귀 시 트랩 재확보
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible') ensureBackTrap();
    });
  }

  window.addEventListener('popstate', function() {
    var keep = navBack();
    if (keep) {
      ensureBackTrap();                              // 흡수 → 트랩 다시 확보
    } else {
      try { history.back(); } catch (e) {}           // 홈에서 종료 → 실제로 앱을 떠난다
    }
  });
})();

(function() {
  if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') return;
  document.addEventListener('keydown', handleRoleButtonKeydown);
})();

// ═══════════════════════════════════════════════
// 운동 화면 좌우 스와이프 → 다음/이전 종목
// ═══════════════════════════════════════════════
(function() {
  var startX = 0;
  var startY = 0;
  var startTime = 0;
  var tracking = false;

  document.addEventListener('touchstart', function(e) {
    if (e.touches.length !== 1) { tracking = false; return; }
    // 스크롤 가능한 입력 영역(input, textarea)에서 시작한 터치는 무시
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
      tracking = false;
      return;
    }
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    startTime = Date.now();
    tracking = true;
  }, { passive: true });

  document.addEventListener('touchend', function(e) {
    if (!tracking) return;
    tracking = false;

    // 운동 진행 중 + 다른 오버레이 없을 때만 동작
    if (!state.activeSession) return;
    if (state.editingSet) return;
    if (state.exerciseSwapOpen) return;
    if (state.exerciseMenuOpen) return;
    if (state.setSchemeOpen) return;
    if (state.topSetSheet) return;     // 탑 무게를 입력하는 중엔 종목이 넘어가면 안 된다 (3차 H2)
    if (state.completedSession) return;
    if (state.itemDetailSheet) return;
    if (state.resetConfirming) return;
    if (state.muscleMapZoom) return;   // 자극 근육 확대 중엔 스와이프로 종목이 넘어가면 안 된다
    if (state.exerciseEdit) return;    // 종목 편집 시트가 가리키는 종목과 화면이 어긋나면 안 된다
    if (state.lastRecordOpen) return;  // 지난 기록 시트도 마찬가지
    if (state.stretchGuide) return;    // 웜업/스트레칭 가이드 위에서는 종목이 조용히 넘어가면 안 된다
    if (state.claudeSyncSheetOpen) return;   // Claude 연결 시트 위 스와이프도 막는다
    if (state.serverBackupSheet) return;     // 서버 백업 목록 시트 위 스와이프도 막는다
    if (state.activeSession.warmup && !state.activeSession.warmup.done) return;

    var touch = e.changedTouches[0];
    if (!touch) return;

    var dx = touch.clientX - startX;
    var dy = touch.clientY - startY;
    var dt = Date.now() - startTime;

    // 임계값: 수평 60px 이상, 수평이 수직보다 1.5배 이상 우세, 800ms 이내
    if (Math.abs(dx) < 60) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dt > 800) return;

    var session = state.activeSession;
    var idx = session.currentExerciseIdx;
    var total = session.exercises.length;

    if (dx < 0 && idx < total - 1) {
      // 좌로 스와이프 → 다음 종목
      window.goToExercise(idx + 1);
    } else if (dx > 0 && idx > 0) {
      // 우로 스와이프 → 이전 종목
      window.goToExercise(idx - 1);
    }
  }, { passive: true });
})();

// ═══════════════════════════════════════════════
// PWA - Service Worker 등록
// ═══════════════════════════════════════════════
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function() {
    // 새 버전 안내 배너 — 전역 오염 방지를 위해 콜백 내부 지역 함수로 둔다.
    // 새 서비스워커가 '설치됨' 상태가 되었고, 이미 페이지를 제어하는 SW가 있으면(=첫 설치가 아닌 업데이트)
    // 사용자에게 새로고침을 권한다. 자동 새로고침은 하지 않는다(루프·작업중단 방지).
    var updateBannerShown = false;
    function showAppUpdateBanner() {
      if (updateBannerShown) return;
      updateBannerShown = true;
      var bar = document.createElement('div');
      bar.style.cssText = 'position: fixed; left: 50%; bottom: 100px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; background: var(--accent); color: var(--bg-0); padding: 11px 14px 11px 16px; border-radius: 100px; font-family: var(--font); font-size: 13px; font-weight: 700; z-index: 9999; box-shadow: 0 8px 24px rgba(var(--accent-rgb),0.45); max-width: 92vw;';
      var label = document.createElement('span');
      label.textContent = '새 버전이 있어요';
      var reloadBtn = document.createElement('button');
      reloadBtn.textContent = '새로고침';
      reloadBtn.style.cssText = 'background: var(--bg-0); color: var(--accent); border: none; border-radius: 100px; padding: 6px 12px; font-weight: 700; font-size: 12px; font-family: inherit; cursor: pointer;';
      reloadBtn.addEventListener('click', function() { window.location.reload(); });
      var closeBtn = document.createElement('button');
      closeBtn.textContent = '×';
      closeBtn.setAttribute('aria-label', '닫기');
      closeBtn.style.cssText = 'background: transparent; color: var(--bg-0); border: none; font-size: 14px; font-weight: 700; cursor: pointer; padding: 2px 4px; line-height: 1;';
      closeBtn.addEventListener('click', function() { bar.remove(); });
      bar.appendChild(label);
      bar.appendChild(reloadBtn);
      bar.appendChild(closeBtn);
      document.body.appendChild(bar);
    }

    navigator.serviceWorker.register('/service-worker.js')
      .then(function(reg) {
        console.log('[PWA] Service Worker 등록 성공:', reg.scope);
        reg.addEventListener('updatefound', function() {
          var newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', function() {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              showAppUpdateBanner();
            }
          });
        });
      })
      .catch(function(err) {
        console.warn('[PWA] Service Worker 등록 실패:', err);
      });
  });
}
window.addEventListener('beforeinstallprompt', function(e) {
  e.preventDefault();
  deferredInstallPrompt = e;
  console.log('[PWA] 설치 가능');
});

window.addEventListener('appinstalled', function() {
  console.log('[PWA] 앱 설치 완료');
  showToast('헬스앱 설치 완료');
});
