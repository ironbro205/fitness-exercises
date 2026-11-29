// 고침 A (2026-11-29) — 더보기 백업 영역: 서버 백업 목록 시트 · 백업 없을 때 문구 · 지금 보내기 · 문구 고침.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadApp } from './_harness.mjs';

const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const flush = () => new Promise((r) => setTimeout(r, 0));
const TOKEN = 'qa-token-0123456789abcdef';

function setup(routes) {
  const app = loadApp();
  app.storage.set(app.KEYS.SYNC_TOKEN, TOKEN);
  const calls = [];
  app.fetch = (url, init) => {
    calls.push({ url, init });
    const h = routes[url];
    const body = h ? h(init) : { __status: 404, error: 'not_found' };
    const status = (body && body.__status) || 200;
    return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
  };
  const seen = { alerts: [], applied: [], toasts: [] };
  app.render = () => {};
  app.animateSheetCloseThen = (f) => f();
  app.showAlert = (msg) => seen.alerts.push(msg);
  app.showToast = (msg) => seen.toasts.push(msg);
  app.applyBackupText = (text) => seen.applied.push(JSON.parse(text));
  return { app, calls, seen };
}
const backupFile = (n, at) => ({ app: 'fitness', version: 1, exportedAt: at,
  data: { fitness_workout_log: Array.from({ length: n }, (_, i) => ({ id: 'w' + i, date: '2026-11-01', exercises: [] })) } });

test('되살리기 — 목록 시트(날짜 · 운동 N건, 서버 순서) → 고른 날짜를 받아 기존 덮어쓰기 흐름으로', async () => {
  const { app, calls, seen } = setup({
    '/api/backup?list=1': () => [
      { date: '2026-11-29', workouts: 12, exportedAt: '2026-11-29T01:00:00Z', latest: true },
      { date: '2026-11-28', workouts: 0, exportedAt: '2026-11-28T01:00:00Z', latest: false },
    ],
    '/api/backup?date=2026-11-28': () => backupFile(0, '2026-11-28T01:00:00Z'),
  });
  app.restoreServerBackup();
  assert.ok(app.state.serverBackupSheet, '바로 시트가 열린다');
  await flush(); await flush();
  const html = app.renderServerBackupSheet();
  assert.ok(html.includes('2026.11.29 · 운동 <span class="num">12</span>건'), html);
  assert.ok(html.indexOf('2026.11.29') < html.indexOf('2026.11.28'), '최신 먼저');
  assert.ok(html.includes('pickServerBackup(1)'));
  app.pickServerBackup(1);
  await flush(); await flush();
  assert.equal(calls.at(-1).url, '/api/backup?date=2026-11-28');
  assert.equal(app.state.serverBackupSheet, null, '시트를 닫고');
  assert.equal(seen.applied.length, 1, 'applyBackupText(확인·덮어쓰기)로 넘긴다');
  assert.equal(seen.applied[0].exportedAt, '2026-11-28T01:00:00Z');
});

test("되살리기 — 목록의 'latest' 항목은 보통 GET 으로 받는다", async () => {
  const { app, calls, seen } = setup({
    '/api/backup?list=1': () => [{ date: 'latest', workouts: 8, exportedAt: '2026-11-27T01:00:00Z', latest: true }],
    '/api/backup': () => backupFile(8, '2026-11-27T01:00:00Z'),
  });
  app.restoreServerBackup();
  await flush(); await flush();
  assert.ok(app.renderServerBackupSheet().includes('2026.11.27 · 운동'));
  app.pickServerBackup(0);
  await flush(); await flush();
  assert.equal(calls.at(-1).url, '/api/backup');
  assert.equal(seen.applied.length, 1);
});

test('되살리기 — 서버에 백업이 없으면(빈 목록·404) 「서버 백업이 아직 없어요」, 연결 실패는 연결 안내', async () => {
  for (const route of [() => [], () => ({ __status: 404, error: 'not_found' })]) {
    const { app } = setup({ '/api/backup?list=1': route });
    app.restoreServerBackup();
    await flush(); await flush();
    const html = app.renderServerBackupSheet();
    assert.ok(html.includes('서버 백업이 아직 없어요'), html);
    assert.ok(!html.includes('연결 코드와 인터넷을 확인해 주세요'));
  }
  const { app } = setup({ '/api/backup?list=1': () => ({ __status: 500 }) });
  app.restoreServerBackup();
  await flush(); await flush();
  assert.ok(app.renderServerBackupSheet().includes('연결 코드와 인터넷을 확인해 주세요'));
  app.closeServerBackupSheet();
  assert.equal(app.state.serverBackupSheet, null);
  assert.equal(app.renderServerBackupSheet(), '');
});

test('지금 보내기 — 스냅샷과 함께 서버 백업도 force 로 보낸다', async () => {
  const { app, calls } = setup({ '/api/snapshot': () => ({ ok: true }), '/api/backup': () => ({ ok: true, date: '2026-11-29' }) });
  app.state.claudeSyncSheetOpen = true;
  app.sendClaudeSnapshotNow();
  await flush(); await flush();
  const urls = calls.map((c) => c.url + ' ' + c.init.method);
  assert.ok(urls.includes('/api/snapshot POST'), urls.join());
  assert.ok(urls.includes('/api/backup POST'), urls.join());
  assert.equal(app.state.claudeSyncSendError, '');
  // 하루 한 번 규칙과 무관하게 다시 보낸다
  app.sendClaudeSnapshotNow();
  await flush(); await flush();
  assert.equal(calls.filter((c) => c.url === '/api/backup').length, 2);
});

test('더보기 백업 영역 — 백업 안 한 상태 문구는 한 줄만', () => {
  const { app } = setup({});
  app.localStorage.removeItem(app.KEYS.LAST_BACKUP || 'fitness_last_backup');
  const html = app.renderMore();
  const n = (s) => html.split(s).length - 1;
  assert.equal(n('백업 파일을 만든 적이 없어요') + n('아직 백업한 적이 없어요'), 1, html.slice(html.indexOf('sec-h">백업'), html.indexOf('sec-h">앱')));
});

test('문구 — 쉼표·해요체·em-dash 없음·가운뎃점 한 줄 1개', () => {
  const src = readFileSync(new URL('../js/screen-more.js', import.meta.url), 'utf8');
  assert.ok(src.includes('운동, 체중, PR, 1RM이 모두 지워져요'));
  assert.ok(src.includes('복원했어요. 새로고침할게요'));
  assert.ok(src.includes('모두 바꿔요'));
  assert.ok(!src.includes('모두 바꿉니다'));
  assert.ok(!src.includes('복원 완료'));
  const { app } = setup({});
  const msg = app.buildRestoreConfirmMessage({ exportedAt: '2026-11-28T01:00:00Z', workouts: 3, cardio: 2, body: 1, records: 4, oneRM: 5 });
  for (const line of msg.split('\n')) assert.ok((line.match(/·/g) || []).length <= 1, line);
  // 화면에 나가는 글자(따옴표 안)에 em-dash·en-dash 없음
  const strings = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').match(/'[^'\n]*'/g) || [];
  for (const s of strings) assert.ok(!/[—–]/.test(s), s);
});
