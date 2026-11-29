// 고침 (2026-11-29) — 더보기: 저장 결과를 보고 문구 고르기 · 전체 초기화 예외 막기 · 드롭 배지 글자 대비.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './_harness.mjs';

// storage.set 을 감싸 지정한 키(KEYS 이름)만 실패(false)하게 만든다.
function setup(failName) {
  const app = loadApp();
  const failKey = failName ? app.KEYS[failName] : null;
  const toasts = [];
  app.render = () => {};
  app.animateSheetCloseThen = (f) => f();
  app.showToast = (m, err) => toasts.push([m, !!err]);
  const realSet = app.storage.set;
  app.storage.set = function (key, value, quiet) {
    if (failKey && key === failKey) return false;
    return realSet.call(this, key, value, quiet);
  };
  return { app, toasts };
}

test('연결 코드 — 저장 실패면 오류 토스트만, 성공 문구 없음, 시트는 열린 채', () => {
  const { app, toasts } = setup('SYNC_TOKEN');
  app.state.claudeSyncSheetOpen = true;
  app.state.claudeSyncInput = 'qa-token-0123456789abcdef';
  app.saveClaudeSyncToken();
  assert.deepEqual(toasts, [['저장이 안 됐어요', true]]);
  assert.equal(app.state.claudeSyncSheetOpen, true);
});

test('연결 코드 — 저장 성공이면 성공 문구', () => {
  const { app, toasts } = setup(null);
  app.state.claudeSyncSheetOpen = true;
  app.state.claudeSyncInput = 'qa-token-0123456789abcdef';
  app.saveClaudeSyncToken();
  assert.deepEqual(toasts, [['연결 코드를 저장했어요', false]]);
  assert.equal(app.state.claudeSyncSheetOpen, false);
});

function openProfile(app) {
  app.state.profile = app.state.profile || {};
  app.state.profileEditModalOpen = true;
  app.state.profileEdit = { age: '30', height: '175', weight: '70' };
}

test('프로필 — 저장 실패면 오류 토스트만, 수정 창은 열린 채', () => {
  const { app, toasts } = setup('PROFILE');
  openProfile(app);
  app.saveProfileEdit();
  assert.deepEqual(toasts, [['저장이 안 됐어요', true]]);
  assert.equal(app.state.profileEditModalOpen, true);
});

test('프로필 — 저장 성공이면 성공 문구', () => {
  const { app, toasts } = setup(null);
  openProfile(app);
  app.saveProfileEdit();
  assert.deepEqual(toasts, [['프로필을 저장했어요', false]]);
  assert.equal(app.state.profileEditModalOpen, false);
});

test('전체 초기화 — localStorage.setItem 이 던져도 멈추지 않고 실패 문구', () => {
  const { app, toasts } = setup(null);
  let reloaded = 0;
  app.location.reload = () => { reloaded++; };
  app.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.doesNotThrow(() => app.executeResetAll());
  assert.deepEqual(toasts, [['지우지 못했어요', true]]);
  assert.equal(reloaded, 0);
});

test('전체 초기화 — 성공이면 해요체 문구, 빈 기록이 남는다', () => {
  const { app, toasts } = setup(null);
  app.executeResetAll();
  assert.deepEqual(toasts, [['모든 데이터를 지웠어요', false]]);
  assert.equal(app.localStorage.getItem(app.KEYS.WORKOUT_LOG), '[]');
  assert.equal(app.localStorage.getItem(app.KEYS.INITIALIZED), 'true');
});

test('더보기 문구 — em-dash 없음, 옛 문구 없음', () => {
  const src = readFileSync(new URL('../js/screen-more.js', import.meta.url), 'utf8');
  const toastTexts = [...src.matchAll(/showToast\('([^']*)'/g)].map((m) => m[1]);
  for (const s of toastTexts) assert.ok(!s.includes('—'), s);
  assert.ok(!src.includes('모든 데이터 삭제 완료'));
});

// ── 세트 역할 배지(.set-role-*) — 화면 어디서도 그리지 않는다(8px 글자). 죽은 CSS 로 지웠다 ──
test('세트 역할 배지 — 그리는 곳이 없으니 CSS 도 없다 (되살리면 11px·대비 규칙부터)', () => {
  const css = readFileSync(new URL('../css/session.css', import.meta.url), 'utf8');
  assert.ok(!/\.set-role-/.test(css), '.set-role-* 규칙이 남아 있다');
  for (const f of ['screen-session.js', 'screen-workout.js', 'screen-stats.js', 'ui-base.js']) {
    const src = readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
    assert.ok(!/set-role-/.test(src), f + ' 가 set-role- 클래스를 만든다 — CSS 도 함께 되살린다');
  }
});
