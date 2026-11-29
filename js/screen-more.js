// js/screen-more.js — 더보기 · 1RM 목록 · 프로필 · Claude 연결 · 백업 · 초기화
'use strict';
// ═══════════════════════════════════════════════
// Claude 연결 시트 — 연결 코드 저장 · 지금 보내기 (js/ai.js)
// ═══════════════════════════════════════════════
window.openClaudeSyncSheet = function() {
  state.claudeSyncInput = getSyncToken() || '';
  state.claudeSyncSendError = '';
  state.claudeSyncSheetOpen = true;
  render();
};

window.closeClaudeSyncSheet = function() {
  animateSheetCloseThen(function() {
    state.claudeSyncSheetOpen = false;
    state.claudeSyncInput = '';
    render();
  });
};

window.updateClaudeSyncInput = function(value) {
  state.claudeSyncInput = value;
};

// 커넥터 주소 전체를 붙여도 /api/mcp/ 뒤 코드만 저장한다.
window.saveClaudeSyncToken = function() {
  var code = extractSyncToken(state.claudeSyncInput);
  if (!code) { showToast('연결 코드를 넣어 주세요', true); return; }
  state.claudeSyncInput = code;
  // 저장이 안 되면(용량 초과 등) 시트를 연 채로 두고 오류만 알린다 — 성공 문구는 띄우지 않는다
  if (!storage.set(KEYS.SYNC_TOKEN, code)) { showToast('저장이 안 됐어요', true); return; }
  closeClaudeSyncSheet();   // 저장하면 시트를 닫고 알린다 (설계서 결정 14)
  showToast('연결 코드를 저장했어요');
};

// [지금 보내기]는 토스트 없이 시트 안에서 알린다 — 성공은 마지막 전송 줄, 실패는 그 자리 안내 한 줄 (결정 14)
window.sendClaudeSnapshotNow = function() {
  if (!getSyncToken()) {
    state.claudeSyncSendError = '연결 코드를 먼저 저장해 주세요';
    if (state.claudeSyncSheetOpen) render();
    return;
  }
  // 스냅샷과 함께 서버 백업도 바로 보낸다(하루 한 번 규칙 무시). 둘 중 하나라도 못 보내면 같은 안내 한 줄.
  Promise.all([
    uploadClaudeSnapshot({ force: true }),
    typeof uploadServerBackup === 'function' ? uploadServerBackup({ force: true }) : { ok: true }
  ]).then(function(results) {
    var allOk = results.every(function(res) { return res && res.ok; });
    state.claudeSyncSendError = allOk ? '' : '보내지 못했어요. 연결 코드를 확인해 주세요';
    if (state.claudeSyncSheetOpen) render();
  });
};

function renderClaudeSyncSheet() {
  if (!state.claudeSyncSheetOpen) return '';
  var at = getClaudeSyncState().lastUploadAt;
  var lastLine = at ? '마지막 전송 · ' + claudeFmtUploadAt(at) : '아직 보낸 적 없어요';
  var statusLine = state.claudeSyncSendError
    ? '<p class="sheet-status" style="color:var(--warn);">' +
        icon('info', 13) + '<span>' + escapeHtml(state.claudeSyncSendError) + '</span></p>'
    : '<p class="sheet-status">' + escapeHtml(lastLine) + '</p>';
  return '<div class="manual-input-overlay" onclick="closeClaudeSyncSheet()">' +
    '<div class="manual-input-sheet" role="dialog" aria-label="Claude 연결" onclick="event.stopPropagation()">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head">' +
        '<h2 class="sheet-title">Claude 연결</h2>' +
        '<button class="btn btn-icon" onclick="closeClaudeSyncSheet()" aria-label="닫기">' + icon('close', 20) + '</button>' +
      '</div>' +
      '<p class="field-label" id="claude-sync-label">연결 코드</p>' +
      '<input type="password" class="api-key-input" id="claude-sync-input" aria-labelledby="claude-sync-label" autocomplete="off" ' +
        'placeholder="커넥터 주소 또는 코드" value="' + escapeHtml(state.claudeSyncInput || '') + '" ' +
        'oninput="updateClaudeSyncInput(this.value)" onkeydown="if(event.key===\'Enter\')saveClaudeSyncToken()" />' +
      '<button class="sheet-submit mt-4" onclick="saveClaudeSyncToken()">저장</button>' +
      '<button class="btn btn-quiet btn-block claude-send-btn mt-2" onclick="sendClaudeSnapshotNow()">지금 보내기</button>' +
      statusLine +
    '</div>' +
  '</div>';
}

// ═══════════════════════════════════════════════
// 프로필 수정 모달 (묶음1): 나이·키·체중
// ═══════════════════════════════════════════════
window.openProfileEditModal = function() {
  var p = state.profile || {};
  state.profileEdit = {
    age: p.age, height: p.height, weight: p.weight
  };
  state.profileEditModalOpen = true;
  render();
};

window.closeProfileEditModal = function() {
  animateSheetCloseThen(function() {
    state.profileEditModalOpen = false;
    state.profileEdit = null;
    render();
  });
};

window.updateProfileEditField = function(field, value) {
  if (!state.profileEdit) return;
  state.profileEdit[field] = value;
};

window.saveProfileEdit = function() {
  var e = state.profileEdit || {};
  var fields = [
    { k: 'age', label: '나이', min: 10, max: 120, int: true },
    { k: 'height', label: '키(cm)', min: 100, max: 250 },
    { k: 'weight', label: '체중(kg)', min: 25, max: 300 }
  ];
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i];
    var v = parseFloat(e[f.k]);
    if (isNaN(v) || v < f.min || v > f.max) {
      alert(f.label + ' 값을 확인해주세요 (' + f.min + '~' + f.max + ').');
      return;
    }
    e[f.k] = f.int ? Math.round(v) : v;
  }
  var prev = { age: state.profile.age, height: state.profile.height, weight: state.profile.weight };
  state.profile.age = e.age;
  state.profile.height = e.height;
  state.profile.weight = e.weight;
  // 저장이 안 되면 메모리도 되돌리고(화면이 저장된 값과 어긋나지 않게) 수정 창을 연 채로 오류만 알린다
  if (!storage.set(KEYS.PROFILE, state.profile)) {
    state.profile.age = prev.age; state.profile.height = prev.height; state.profile.weight = prev.weight;
    showToast('저장이 안 됐어요', true);
    return;
  }
  state.profileEditModalOpen = false;
  state.profileEdit = null;
  render();
  showToast('프로필을 저장했어요');
};

function renderProfileEditModal() {
  if (!state.profileEditModalOpen) return '';
  var e = state.profileEdit || {};
  function field(label, key, unit, step) {
    return '<div class="input-group">' +
      '<div class="input-label"><p>' + label + '</p>' + (unit ? '<p>' + unit + '</p>' : '') + '</div>' +
      '<input type="number" inputmode="decimal" class="api-key-input"' +
        (step ? ' step="' + step + '"' : '') +
        ' value="' + escapeHtml(e[key] != null ? e[key] : '') + '"' +
        ' oninput="updateProfileEditField(\'' + key + '\', this.value)" />' +
    '</div>';
  }
  return '<div class="manual-input-overlay" onclick="closeProfileEditModal()">' +
    '<div class="manual-input-sheet" role="dialog" aria-label="내 정보" onclick="event.stopPropagation()">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head">' +
        '<h2 class="sheet-title">내 정보</h2>' +
        '<button class="btn btn-icon" onclick="closeProfileEditModal()" aria-label="닫기">' + icon('close', 20) + '</button>' +
      '</div>' +
      field('나이', 'age', '세', '1') +
      field('키', 'height', 'cm', '0.1') +
      field('체중', 'weight', 'kg', '0.1') +
      '<button class="sheet-submit mt-2" onclick="saveProfileEdit()">저장</button>' +
      '<button class="btn btn-quiet btn-block mt-2" onclick="closeProfileEditModal()">취소</button>' +
    '</div>' +
  '</div>';
}

// ═══════════════════════════════════════════════
// 1RM 리스트 화면
// ═══════════════════════════════════════════════
window.openOneRMList = function() {
  state.oneRMListOpen = true;
  render();
};

window.closeOneRMList = function() {
  state.oneRMListOpen = false;
  render();
};

window.resetOneRM = function() {
  if (!confirm('1RM 데이터를 초기 값으로 되돌리시겠어요? (기존 앱에서 가져온 값으로 복원)')) return;
  storage.set(KEYS.ONE_RM_INITIALIZED, null);
  initializeOneRMData();
  render();
  alert('1RM 데이터가 초기화됐어요.');
};

// 1RM 목록의 부위 묶음 — 이 표에 없는 종목도 기록이 있으면 부위 그룹으로 찾아 넣는다.
var ONE_RM_CATEGORY_ORDER = ['하체', '가슴', '어깨', '삼두', '등', '이두', '전완', '코어', '그 밖'];
var ONE_RM_GROUP_CATEGORY = {
  chest: '가슴', shoulders_front: '어깨', shoulders_side: '어깨', shoulders_rear: '어깨', triceps: '삼두',
  lats: '등', upper_back: '등', biceps: '이두', quads: '하체', hamstrings: '하체', glutes: '하체',
  adductors: '하체', calves: '하체', abs: '코어'
};
var ONE_RM_CATEGORIES = {
  '하체': ['레그 프레스', '핵 스쿼트', '리버스 브이 스쿼트', '브이 스쿼트', '머신 레그 익스텐션', '바벨 루마니안 데드리프트', '라잉 레그 컬', '머신 힙 쓰러스트', '머신 힙 어브덕션', '덤벨 불가리안 스플릿 스쿼트', '덤벨 싱글 레그 데드리프트', '와이드 스탠스 레그 프레스', '케이블 풀 스루', '레그 프레스 카프 레이즈', '덤벨 시티드 카프 레이즈', '스티프 데드리프트', '노르딕 컬'],
  '가슴': ['머신 체스트 프레스', '스미스 인클라인 벤치 프레스', '머신 펙 덱 플라이', '덤벨 인클라인 벤치 프레스', '케이블 플라이', '해머 체스트 프레스', '해머 인클라인 체스트 프레스', '바벨 인클라인 벤치 프레스', '스미스 머신 벤치 프레스', '바벨 벤치 프레스', '덤벨 인클라인 플라이'],
  '어깨': ['머신 시티드 숄더 프레스', '덤벨 숄더 프레스', '덤벨 아놀드 프레스', '덤벨 사이드 레터럴 레이즈', '케이블 원 암 레터럴 레이즈', '스미스 머신 오버헤드 프레스', '바벨 오버헤드 프레스', '머신 레터럴 레이즈', '머신 원 암 레터럴 레이즈', '업라이트 로우'],
  '삼두': ['케이블 푸시 다운', '케이블 오버헤드 트라이셉스 익스텐션', '라잉 트라이셉스 익스텐션', '덤벨 오버헤드 트라이셉스 익스텐션', '케이블 트라이셉스 킥백', '어시스트 딥스', '스미스 머신 클로즈 그립 벤치 프레스'],
  '등': ['머신 시티드 로우', '케이블 시티드 로우', '클로즈 그립 랫 풀 다운', 'T 바 로우', '리버스 그립 랫 풀 다운', '랫 풀 다운', '케이블 암 풀 다운', '덤벨 인클라인 로우', '리버스 펙 덱 플라이', '원암 리버스 펙 덱 플라이', '페이스 풀', '케이블 슈러그', '켈소 슈러그', '어시스트 풀업', '해머 로우', '플레이트 랫 풀 다운', '와이드 그립 랫 풀 다운', '원 암 케이블 랫 풀 다운', '스미스 머신 슈러그', '바벨 슈러그'],
  '이두': ['바벨 컬', '덤벨 컬', '덤벨 해머 컬', '덤벨 프리처 컬', '이지 바 프리처 컬', '인클라인 덤벨 컬', '덤벨 얼터네이트 컬'],
  '전완': ['이지 바 리버스 컬', '덤벨 리스트 컬', '바벨 리스트 컬', '리버스 덤벨 리스트 컬', '리버스 바벨 리스트 컬'],
  '코어': ['머신 시티드 크런치', '케이블 닐링 사이드 크런치', '인클라인 덤벨 와이 레이즈', '케이블 크런치', '케이블 팔로프 프레스', '행잉 니 레이즈']
};

// 1RM 기록이 있는 종목 전부를 부위 묶음으로 — { 묶음: [이름…] }. 표에 없는 종목은 주동 부위 그룹으로.
function oneRMGroupedNames(data) {
  var out = {};
  var placed = {};
  ONE_RM_CATEGORY_ORDER.forEach(function(cat) { out[cat] = []; });
  Object.keys(ONE_RM_CATEGORIES).forEach(function(cat) {
    ONE_RM_CATEGORIES[cat].forEach(function(name) {
      if (data[name] !== undefined && !placed[name]) { out[cat].push(name); placed[name] = true; }
    });
  });
  Object.keys(data).sort().forEach(function(name) {
    if (placed[name]) return;
    var w = exerciseGroupWeights(name);
    var main = Object.keys(w).filter(function(g) { return w[g] >= 1; })[0];
    var cat = (main && ONE_RM_GROUP_CATEGORY[main]) || '그 밖';
    out[cat].push(name);
    placed[name] = true;
  });
  return out;
}

function renderOneRMList() {
  var data = storage.get(KEYS.ONE_RM_DATA, {}) || {};
  var grouped = oneRMGroupedNames(data);
  var totalCount = Object.keys(data).length;

  var categoriesHtml = '';
  ONE_RM_CATEGORY_ORDER.forEach(function(cat) {
    var items = grouped[cat];
    if (!items.length) return;
    var itemsHtml = items.map(function(name) {
      // 헬스장에서 0.33kg 을 맞출 방법은 없다 → 정수로 반올림해 보여준다(저장값은 그대로).
      var rm = Math.round(Number(data[name]) || 0);
      var w75 = snapWeightToEquipment(data[name] * firstAttemptPct(getExerciseClass(name)), name);
      var w75Text = typeof formatWeight === 'function' ? formatWeight(w75) : w75;
      return '<div class="li li-static rm-row">' +
          '<span class="li-main">' +
            '<span class="li-name rm-name">' + escapeHtml(name) + '</span>' +
            '<span class="li-sub">작업 <span class="num">' + escapeHtml(w75Text) + '</span>kg</span>' +
          '</span>' +
          '<span class="rm-val"><span class="num">' + escapeHtml(rm) + '</span><small>kg</small></span>' +
        '</div>';
    }).join('');
    categoriesHtml +=
      '<div class="rm-sec-h"><span>' + cat + '</span><span class="num">' + items.length + '</span></div>' +
      '<div class="list">' + itemsHtml + '</div>';
  });

  return '' +
    '<div class="review-detail-screen">' +
      '<div class="coach-header">' +
        '<button class="btn btn-icon" onclick="closeOneRMList()" aria-label="닫기">' + icon('close', 22) + '</button>' +
        '<div class="coach-header-info">' +
          '<p class="rm-title">내 1RM</p>' +
          '<p class="rm-count"><span class="num">' + totalCount + '</span>개 종목</p>' +
        '</div>' +
        '<button class="btn btn-icon" onclick="resetOneRM()" aria-label="처음 값으로 되돌리기">' + icon('refresh', 20) + '</button>' +
      '</div>' +

      '<div class="px-5 pt-4 pb-20">' +
        // 첫 줄만 남기고 나머지는 접는다. 근거(Epley·Nuzzo 2024)는 지우지 않고 접기만 한다.
        noteBlock('최근 기록으로 계산한 추정값이에요',
          '종목끼리 비교하지 말고 같은 종목이 오르는지만 보세요.<br>' +
          '최근 운동 중 최고 기록 기준이에요.<br>' +
          '신기록은 바로 오르고 한동안 못 들면 천천히 내려가요. 컨디션 난조 한 번으로 폭락하진 않아요.<br>' +
          '실제로 1회 들어본 값이 아니라 종목마다 10~15% 차이가 나요.<br>' +
          '<b>작업</b>은 첫 시도 무게예요. 종목 종류별로 60~78%를 써요.') +
        categoriesHtml +
      '</div>' +
    '</div>';
}

// 전체 초기화 (1단계: 확인 UI 띄움)
window.resetAllData = function() {
  state.resetConfirming = true;
  render();
};

// 전체 초기화 취소
window.cancelResetAll = function() {
  animateSheetCloseThen(function() {
    state.resetConfirming = false;
    render();
  });
};

// 전체 초기화 실행
window.executeResetAll = function() {
  // 저장소 쓰기가 실패해도(용량 초과·접근 막힘) 예외로 멈추지 않게 감싸고, 결과에 맞는 문구를 띄운다
  try {
    // 모든 localStorage 삭제
    Object.values(KEYS).forEach(function(key) {
      localStorage.removeItem(key);
    });

    // INITIALIZED 플래그는 다시 설정 (데모 데이터 재생성 방지!)
    // 빈 배열들로 초기화
    localStorage.setItem(KEYS.INITIALIZED, JSON.stringify(true));
    localStorage.setItem(KEYS.WORKOUT_LOG, JSON.stringify([]));
    localStorage.setItem(KEYS.PERSONAL_RECORDS, JSON.stringify([]));
    localStorage.setItem(KEYS.BODY_LOG, JSON.stringify([]));
    localStorage.setItem(KEYS.CONDITION_LOG, JSON.stringify([]));
    localStorage.setItem(KEYS.PROFILE, JSON.stringify(DEFAULT_PROFILE));
  } catch (e) {
    console.error('Reset error:', e);
    showToast('지우지 못했어요', true);
    return;
  }

  showToast('모든 데이터를 지웠어요');
  setTimeout(function() {
    location.reload();
  }, 1000);
};

// 백업/내보내기 (복원 가능한 JSON 파일)
// 파일 하나에 운동·유산소·체중·1RM 등 기록을 모아 담는다.
window.exportData = function() {
  var url = null;
  // 파일 만들기 + 내려받기 시작까지만 try 로 감싼다 (뒤의 화면 갱신이 실패해도 '백업 실패'로 보이지 않게)
  try {
    var json = JSON.stringify(buildBackupObject(), null, 2);
    var blob = new Blob([json], { type: 'application/json' });
    url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'fitness-backup-' + getTodayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch (e) {
    if (url) URL.revokeObjectURL(url);
    showAlert('백업 파일을 만들지 못했어요.\n잠시 뒤 다시 시도해 주세요.', { title: '백업 실패', danger: true });
    return;
  }
  // 링크 주소는 조금 뒤에 해제한다 — 클릭 직후 바로 해제하면 브라우저가 내려받기를 취소할 수 있다.
  if (url) setTimeout(function() { URL.revokeObjectURL(url); }, 60000);
  // 주의: 브라우저는 "실제로 저장됐는지"를 알려주지 않는다(공유 시트 취소 등도 감지 불가).
  // 그래서 여기 기록은 "저장을 시도한 시각"이다 — 그래서 화면에서도 파일 확인을 권한다.
  markBackupDone();                         // 마지막 백업 일시 기록 → 더보기 화면 표시·리마인더 갱신
  showToast('백업 파일을 저장했어요');
  render();
};

// 가져오기: 파일 선택 → 검사 → "덮어씁니다" 확인 → 복원 → 새로고침.
// (운동 데이터만 복원.)
window.openBackupImport = function() {
  var input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.onchange = function(e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function(ev) { applyBackupText(ev.target.result); };
    reader.onerror = function() {
      showAlert('파일을 열지 못했어요.\n파일이 지워졌거나 접근 권한이 없을 수 있어요.', { title: '가져오기 실패', danger: true });
    };
    reader.readAsText(file);
  };
  input.click();
};

// 읽어들인 백업 파일 내용(문자열) 처리: 검사 → 덮어쓰기 확인 → 복원 → 새로고침.
// 파일 고르기(FileReader)와 분리해 둬서 브라우저 QA·테스트에서 이 경로를 그대로 확인할 수 있다.
window.applyBackupText = function(text) {
  var checked = parseBackupFile(text);
  if (!checked.ok) {
    showAlert(checked.error || '백업 파일을 읽지 못했어요.', { title: '가져오기 실패', danger: true });
    return;
  }
  showConfirm(buildRestoreConfirmMessage(checked.summary), function() {
    var res = restoreFromBackup(checked.backup);
    if (!res.ok) {
      showAlert(res.error || '복원하지 못했어요.', { title: '복원 실패', danger: true });
      return;
    }
    showToast('복원했어요. 새로고침할게요');
    setTimeout(function() { location.reload(); }, 1000);
  }, { confirmLabel: '덮어쓰기', danger: true });
};

// 덮어쓰기 확인 문구 — 백업 파일에 뭐가 들어있는지 먼저 보여주고 되돌릴 수 없음을 알린다.
function buildRestoreConfirmMessage(s) {
  s = s || {};
  var when = s.exportedAt ? fmtDate(s.exportedAt) + ' 백업' : '날짜를 알 수 없는 백업';
  var items = [];
  if (s.workouts) items.push('운동 ' + s.workouts + '회');
  if (s.cardio) items.push('유산소 ' + s.cardio + '회');
  if (s.body) items.push('체중 ' + s.body + '개');
  if (s.records) items.push('기록 ' + s.records + '개');
  if (s.oneRM) items.push('1RM ' + s.oneRM + '종목');
  return when + '\n' + (items.length ? items.join(', ') : '담긴 기록 없음') + '\n\n' +
    '지금 이 폰에 있는 기록을 이 파일 내용으로 모두 바꿔요. 되돌릴 수 없어요.';
}

// ═══════════════════════════════════════════════
// 더보기 화면 - 렌더 (시안 A 토큰: 소제목 + 목록 면)
// ═══════════════════════════════════════════════
// 목록 한 줄. opts: { onclick, icon, name, sub, danger, staticRow }
function moreRowHtml(o) {
  var tag = o.staticRow ? 'div' : 'button';
  return '<' + tag + ' class="li' + (o.staticRow ? ' li-static' : '') + (o.danger ? ' li-danger' : '') + '"' +
      (o.onclick ? ' onclick="' + o.onclick + '"' : '') + '>' +
      (o.icon ? '<span class="li-ico">' + icon(o.icon, 20) + '</span>' : '') +
      '<span class="li-main">' +
        '<span class="li-name">' + o.name + '</span>' +
        (o.sub ? '<span class="li-sub">' + o.sub + '</span>' : '') +
      '</span>' +
      (o.staticRow ? '' : '<span class="li-chev">' + icon('chevron', 18) + '</span>') +
    '</' + tag + '>';
}

// 이름 정리 전 백업(2-가 migrateExerciseNames 가 남기는 키)
function renameBackupKey() {
  return (typeof KEYS !== 'undefined' && KEYS.BACKUP_BEFORE_RENAME) || 'fitness_backup_before_rename';
}

function renderMore() {
  var profile = state.profile;

  // ── 백업 상태 — 경고는 한 곳(오래됐을 때 카드 하나)에서만 말한다 ──
  var backupStatus = getBackupStatus();
  // 경과일은 getBackupStatus 한 곳에서만 계산한다(리마인더와 같은 값) — daysAgo 는 기기 시계가
  // 앞서 있을 때 '-3일 전' 같은 음수를 그대로 보여주므로 0일일 때는 쓰지 않는다.
  var backupWhenText = backupStatus.never
    ? '아직 백업한 적이 없어요'
    : '마지막 백업 ' + (backupStatus.daysSince === 0 ? '오늘' : daysAgo(backupStatus.at));
  var backupReminderHtml = '';
  if (backupStatus.stale) {
    var reminderText = backupStatus.never
      ? '백업 파일을 만든 적이 없어요'
      : '마지막 백업이 ' + backupStatus.daysSince + '일 전이에요';
    backupReminderHtml =
      '<div class="warn-line backup-reminder">' +
        icon('info', 18) +
        '<span>' + escapeHtml(reminderText) + '</span>' +
        '<button class="btn btn-quiet" onclick="exportData()">지금 백업하기</button>' +
      '</div>';
  }

  var hasToken = !!getSyncToken();
  var oneRMCount = Object.keys(storage.get(KEYS.ONE_RM_DATA, {}) || {}).length;
  var recordRows =
    moreRowHtml({ onclick: 'openOneRMList()', icon: 'trophy', name: '내 1RM', sub: oneRMCount + '개 종목' }) +
    (typeof buildCsvExport === 'function'
      ? moreRowHtml({ onclick: 'exportCsvData()', icon: 'fileCsv', name: '기록 CSV 내보내기', sub: '엑셀에서 열 수 있어요' })
      : '');
  var backupRows =
    // 경고 카드가 있으면 같은 사실을 줄 밑에 또 적지 않는다(한 줄만)
    moreRowHtml({ onclick: 'exportData()', icon: 'download', name: '백업 파일 저장', sub: backupReminderHtml ? '' : escapeHtml(backupWhenText) }) +
    moreRowHtml({ onclick: 'openBackupImport()', icon: 'upload', name: '백업 파일 불러오기', sub: '지금 기록은 덮어써져요' }) +
    (hasToken && typeof fetchServerBackup === 'function'
      ? moreRowHtml({ onclick: 'restoreServerBackup()', icon: 'cloudDown', name: '서버 백업에서 되살리기', sub: '하루 한 번 저장된 백업' })
      : '') +
    (localStorage.getItem(renameBackupKey())
      ? moreRowHtml({ onclick: 'downloadRenameBackup()', icon: 'history', name: '이름 정리 전 백업 내려받기' })
      : '');

  return '' +
    '<div class="px-5 pt-12 pb-32 more">' +
      '<div class="list">' +
        moreRowHtml({ onclick: 'openProfileEditModal()', name: '내 정보',
          sub: '<span class="num">' + escapeHtml(profile.age) + '</span>세, <span class="num">' + escapeHtml(profile.height) + '</span>cm, <span class="num">' + escapeHtml(profile.weight) + '</span>kg' }) +
      '</div>' +

      // Claude 연결 — 폰의 Claude 앱(Opus)이 커넥터로 기록을 읽고 이번 주 계획을 저장한다
      '<p class="sec-h">Claude</p>' +
      '<div class="list">' +
        moreRowHtml({ onclick: 'openClaudeSyncSheet()', icon: 'key', name: 'Claude 연결', sub: hasToken ? '연결 코드 저장됨' : '연결 코드를 넣어요' }) +
      '</div>' +

      '<p class="sec-h">기록</p>' +
      '<div class="list">' + recordRows + '</div>' +

      '<p class="sec-h">백업</p>' +
      backupReminderHtml +
      '<div class="list' + (backupReminderHtml ? ' mt-2' : '') + '">' + backupRows + '</div>' +

      '<p class="sec-h">앱</p>' +
      '<div class="list">' +
        moreRowHtml({ onclick: 'installPWA()', icon: 'download', name: '홈 화면에 설치', sub: '앱처럼 쓰기, 오프라인 지원' }) +
        moreRowHtml({ onclick: 'resetAllData()', icon: 'trash', name: '전체 초기화', sub: '모든 데이터 삭제', danger: true }) +
      '</div>' +

      '<p class="app-footer">버전 ' + APP_VERSION + '</p>' +
    '</div>' +

    renderProfileEditModal() +
    renderServerBackupSheet();
}

// 글자를 파일로 내려받기(백업 JSON·CSV 공용)
function downloadTextFile(text, filename, mime) {
  var url = null;
  try {
    var blob = new Blob([text], { type: mime });
    url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch (e) {
    if (url) URL.revokeObjectURL(url);
    return false;
  }
  if (url) setTimeout(function() { URL.revokeObjectURL(url); }, 60000);
  return true;
}

// 기록 CSV 내보내기 — buildCsvExport(2-가)가 만든 글자를 그대로 파일로.
window.exportCsvData = function() {
  if (typeof buildCsvExport !== 'function') return;
  var csv;
  try { csv = buildCsvExport(state.data); } catch (e) { csv = null; }
  if (!csv || !downloadTextFile(csv, 'fitness-log-' + getTodayStr() + '.csv', 'text/csv;charset=utf-8')) {
    showAlert('CSV 파일을 만들지 못했어요.', { title: '내보내기 실패', danger: true });
    return;
  }
  showToast('CSV 파일을 저장했어요');
};

// 이름 정리 전 백업 내려받기 — 키에 든 글자를 그대로.
window.downloadRenameBackup = function() {
  var raw = localStorage.getItem(renameBackupKey());
  if (!raw) return;
  if (!downloadTextFile(raw, 'fitness-backup-before-rename.json', 'application/json')) {
    showAlert('백업 파일을 만들지 못했어요.', { title: '백업 실패', danger: true });
    return;
  }
  showToast('백업 파일을 저장했어요');
};

// 서버 백업에서 되살리기 — 목록 시트(fetchServerBackup({list})) → 날짜 고르기 → 그 파일을 받아
// 기존 가져오기 길(applyBackupText: 내용 확인 → 덮어쓰기)로 넘긴다.
// state.serverBackupSheet = { status: 'loading'|'list'|'empty'|'error', list, picking }
var SERVER_BACKUP_FAIL_TEXT = '서버 백업을 받지 못했어요. 연결 코드와 인터넷을 확인해 주세요';

// render() 가 화면을 통째로 바꾸므로 그릴 때마다 시트 안으로 초점을 옮긴다(키보드로 바로 고르기·닫기).
// 목록이면 첫 줄, 아니면 닫기 단추.
function renderServerBackupSheetFocus() {
  render();
  if (typeof document === 'undefined' || !document.querySelector) return;
  var el = document.querySelector('.server-backup-list button.li') ||
    document.querySelector('[aria-label="서버 백업에서 되살리기"] .btn-icon');
  if (el && typeof el.focus === 'function') el.focus();
}

window.restoreServerBackup = function() {
  if (typeof fetchServerBackup !== 'function' || !getSyncToken()) return;
  state.serverBackupSheet = { status: 'loading', list: [], picking: false };
  renderServerBackupSheetFocus();
  Promise.resolve(fetchServerBackup({ list: true })).then(function(res) {
    var sheet = state.serverBackupSheet;
    if (!sheet) return;
    if (res && res.ok && res.list && res.list.length) { sheet.status = 'list'; sheet.list = res.list; }
    else if ((res && res.ok) || (res && res.status === 404)) sheet.status = 'empty';
    else sheet.status = 'error';
    renderServerBackupSheetFocus();
  }, function() {
    if (!state.serverBackupSheet) return;
    state.serverBackupSheet.status = 'error';
    renderServerBackupSheetFocus();
  });
};

window.closeServerBackupSheet = function() {
  animateSheetCloseThen(function() {
    state.serverBackupSheet = null;
    render();
  });
};

window.pickServerBackup = function(i) {
  var sheet = state.serverBackupSheet;
  if (!sheet || sheet.picking || !sheet.list[i]) return;
  var entry = sheet.list[i];
  sheet.picking = true;
  sheet.status = 'loading';
  renderServerBackupSheetFocus();
  var opts = entry.date === 'latest' ? undefined : { date: entry.date };
  Promise.resolve(fetchServerBackup(opts)).then(function(res) {
    if (!state.serverBackupSheet) return;
    if (!res || !res.ok || !res.backup) {
      state.serverBackupSheet.picking = false;
      state.serverBackupSheet.status = 'error';
      renderServerBackupSheetFocus();
      return;
    }
    state.serverBackupSheet = null;
    render();
    applyBackupText(JSON.stringify(res.backup));
  }, function() {
    if (!state.serverBackupSheet) return;
    state.serverBackupSheet.picking = false;
    state.serverBackupSheet.status = 'error';
    renderServerBackupSheetFocus();
  });
};

// 목록 한 줄의 날짜 — 'latest'(어느 날짜 파일과도 다른 가장 최근본)는 내보낸 날짜로 보인다.
function serverBackupDateText(entry) {
  if (entry.date && entry.date !== 'latest') return fmtDate(entry.date + 'T12:00:00');
  return entry.exportedAt ? fmtDate(entry.exportedAt) : '가장 최근';
}

function renderServerBackupSheet() {
  var sheet = state.serverBackupSheet;
  if (!sheet) return '';
  var body;
  if (sheet.status === 'list') {
    body = '<div class="list server-backup-list">' + sheet.list.map(function(entry, i) {
      return moreRowHtml({ onclick: 'pickServerBackup(' + i + ')',
        name: escapeHtml(serverBackupDateText(entry)) + ' · 운동 <span class="num">' + (Number(entry.workouts) || 0) + '</span>건' });
    }).join('') + '</div>';
  } else {
    var text = sheet.status === 'empty' ? '서버 백업이 아직 없어요'
      : sheet.status === 'error' ? SERVER_BACKUP_FAIL_TEXT
      : '불러오는 중이에요';
    body = '<p class="sheet-status"' + (sheet.status === 'error' ? ' style="color:var(--warn);"' : '') + '>' +
      (sheet.status === 'error' ? icon('info', 13) : '') + '<span>' + escapeHtml(text) + '</span></p>';
  }
  return '<div class="manual-input-overlay" onclick="closeServerBackupSheet()">' +
    '<div class="manual-input-sheet" role="dialog" aria-label="서버 백업에서 되살리기" onclick="event.stopPropagation()">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head">' +
        '<h2 class="sheet-title">서버 백업에서 되살리기</h2>' +
        '<button class="btn btn-icon" onclick="closeServerBackupSheet()" aria-label="닫기">' + icon('close', 20) + '</button>' +
      '</div>' +
      body +
    '</div>' +
  '</div>';
}


// 전체 초기화 확인 모달
function renderResetConfirm() {
  return '' +
    '<div class="sheet-overlay" onclick="cancelResetAll()">' +
      '<div class="sheet" role="dialog" aria-label="전체 데이터 삭제" onclick="event.stopPropagation()">' +
        '<div class="sheet-handle"></div>' +
        '<div class="reset-confirm">' +
          '<div class="reset-confirm-ico">' + icon('trash', 28) + '</div>' +
          '<p class="sheet-title">전체 데이터 삭제</p>' +
          '<p class="reset-confirm-sub">운동, 체중, PR, 1RM이 모두 지워져요.<br/>되돌릴 수 없어요.</p>' +
        '</div>' +
        '<div class="reset-confirm-btns">' +
          '<button class="sheet-cancel-btn" onclick="cancelResetAll()">취소</button>' +
          '<button class="sheet-delete-btn-confirm" onclick="executeResetAll()">' + icon('trash', 16) + '<span>모두 삭제</span></button>' +
        '</div>' +
      '</div>' +
    '</div>';
}
