// Zero-dependency tests for api/backup.mjs (server backup), the store list/delete helpers and the guide text.
// Run: node --test tests/connector-backup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

var TOKEN = 'test-token-0123456789-abcdef';
delete process.env.VERCEL;
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.CONNECTOR_STORE = 'memory';
process.env.HEALTH_SYNC_TOKEN = TOKEN;

var backupMod = await import('../api/backup.mjs');
var storeMod = await import('../api/_lib/store.mjs');
var guideMod = await import('../api/_lib/guide.mjs');

function validBackup(extra) {
  return Object.assign({ app: 'fitness', version: 1, exportedAt: '2026-11-29T01:00:00.000Z',
    data: { fitness_workout_log: [{ date: '2026-11-28', exercises: [] }] } }, extra || {});
}

function req(method, body, token, extraHeaders) {
  var headers = Object.assign({ 'Content-Type': 'application/json' }, extraHeaders || {});
  if (token !== undefined) headers.Authorization = 'Bearer ' + token;
  var init = { method: method, headers: headers };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('http://localhost/api/backup', init);
}

// KST noon of 'YYYY-MM-DD' (03:00 UTC) so the KST day is unambiguous.
function kstNoon(dateStr) { return new Date(dateStr + 'T03:00:00Z'); }

function assertNoStore(res) {
  assert.equal(res.headers.get('cache-control'), 'no-store');
}

async function dayKeys() {
  return (await storeMod.getStore().listKeys(storeMod.BACKUP_PREFIX)).filter(function (k) { return k !== storeMod.KEY_BACKUP_LATEST; });
}

test('backup — 코드 없음·틀림은 POST·GET 모두 401, 아무것도 저장 안 함', async () => {
  storeMod.resetMemoryStore();
  for (var tok of [undefined, 'wrong', TOKEN + 'x']) {
    var res = await backupMod.default.fetch(req('POST', validBackup(), tok));
    assert.equal(res.status, 401);
    assertNoStore(res);
    var res2 = await backupMod.default.fetch(req('GET', undefined, tok));
    assert.equal(res2.status, 401);
    assertNoStore(res2);
  }
  assert.deepEqual(await storeMod.getStore().listKeys(storeMod.BACKUP_PREFIX), []);
});

test('backup — 4MB 초과는 413 (선언 길이·실제 본문 모두)', async () => {
  storeMod.resetMemoryStore();
  var big = JSON.stringify(validBackup({ pad: 'x'.repeat(backupMod.MAX_BYTES) }));
  var res = await backupMod.default.fetch(req('POST', big, TOKEN));
  assert.equal(res.status, 413);
  assertNoStore(res);
  var res2 = await backupMod.default.fetch(req('POST', '{}', TOKEN, { 'Content-Length': String(backupMod.MAX_BYTES + 1) }));
  assert.equal(res2.status, 413);
  assert.equal(await storeMod.getStore().getJSON(storeMod.KEY_BACKUP_LATEST), null);
});

test('backup — 4MB 이하 큰 본문은 저장', async () => {
  storeMod.resetMemoryStore();
  var body = validBackup({ pad: 'x'.repeat(3 * 1024 * 1024) });
  var res = await backupMod.default.fetch(req('POST', body, TOKEN));
  assert.equal(res.status, 200);
});

test('backup — 모양 틀림·깨진 JSON은 400', async () => {
  storeMod.resetMemoryStore();
  var bad = [
    [],
    'null',
    { version: 1, data: {} },
    { app: 'other', version: 1, data: {} },
    { app: 'fitness', data: {} },
    { app: 'fitness', version: '1', data: {} },
    { app: 'fitness', version: 0, data: {} },
    { app: 'fitness', version: 1 },
    { app: 'fitness', version: 1, data: [] }
  ];
  for (var b of bad) {
    var res = await backupMod.default.fetch(req('POST', b, TOKEN));
    assert.equal(res.status, 400, JSON.stringify(b));
    assert.equal((await res.json()).error, 'invalid_shape');
    assertNoStore(res);
  }
  var broken = await backupMod.default.fetch(req('POST', '{not json', TOKEN));
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).error, 'invalid_json');
  assert.deepEqual(await storeMod.getStore().listKeys(storeMod.BACKUP_PREFIX), []);
});

test('backup — 다른 메서드는 405', async () => {
  var res = await backupMod.default.fetch(req('PUT', validBackup(), TOKEN));
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, POST');
  assertNoStore(res);
});

test('backup — 저장 전 GET은 404', async () => {
  storeMod.resetMemoryStore();
  var res = await backupMod.default.fetch(req('GET', undefined, TOKEN));
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'not_found');
  assertNoStore(res);
});

test('backup — 저장·읽기 왕복: latest 와 KST 날짜 파일, GET 은 보낸 그대로', async () => {
  storeMod.resetMemoryStore();
  var body = validBackup();
  // 2026-11-29 15:30 UTC = 2026-11-30 00:30 KST
  var res = await backupMod.handleBackup(req('POST', body, TOKEN), { now: new Date('2026-11-29T15:30:00Z') });
  assert.equal(res.status, 200);
  assertNoStore(res);
  assert.deepEqual(await res.json(), { ok: true, date: '2026-11-30' });
  assert.deepEqual(await storeMod.getStore().getJSON(storeMod.backupDayKey('2026-11-30')), body);
  var got = await backupMod.default.fetch(req('GET', undefined, TOKEN));
  assert.equal(got.status, 200);
  assertNoStore(got);
  assert.deepEqual(await got.json(), body);
});

test('backup — 같은 날 다시 보내면 latest·그날 파일을 덮어쓴다', async () => {
  storeMod.resetMemoryStore();
  var now = kstNoon('2026-11-29');
  await backupMod.handleBackup(req('POST', validBackup({ exportedAt: 'a' }), TOKEN), { now: now });
  await backupMod.handleBackup(req('POST', validBackup({ exportedAt: 'b' }), TOKEN), { now: now });
  assert.deepEqual(await dayKeys(), [storeMod.backupDayKey('2026-11-29')]);
  assert.equal((await storeMod.getStore().getJSON(storeMod.KEY_BACKUP_LATEST)).exportedAt, 'b');
  assert.equal((await storeMod.getStore().getJSON(storeMod.backupDayKey('2026-11-29'))).exportedAt, 'b');
});

test('backup — 9번째 날짜를 저장하면 가장 오래된 날짜 파일만 지우고 8개를 남긴다', async () => {
  storeMod.resetMemoryStore();
  var days = ['2026-11-01', '2026-11-03', '2026-11-04', '2026-11-07', '2026-11-10', '2026-11-11', '2026-11-20', '2026-11-28'];
  for (var d of days) {
    var r = await backupMod.handleBackup(req('POST', validBackup({ exportedAt: d }), TOKEN), { now: kstNoon(d) });
    assert.equal(r.status, 200);
  }
  assert.equal((await dayKeys()).length, 8);
  await backupMod.handleBackup(req('POST', validBackup({ exportedAt: '2026-11-29' }), TOKEN), { now: kstNoon('2026-11-29') });
  var keys = await dayKeys();
  assert.equal(keys.length, backupMod.KEEP_DAYS);
  assert.ok(!keys.includes(storeMod.backupDayKey('2026-11-01')));
  assert.deepEqual(keys, days.slice(1).concat(['2026-11-29']).map(storeMod.backupDayKey));
  assert.equal((await storeMod.getStore().getJSON(storeMod.KEY_BACKUP_LATEST)).exportedAt, '2026-11-29');
});

test('backup — 정리는 날짜 파일만 본다 (latest·다른 키는 남는다)', async () => {
  storeMod.resetMemoryStore();
  var store = storeMod.getStore();
  await store.setJSON(storeMod.KEY_SNAPSHOT, { x: 1 });
  for (var i = 1; i <= 10; i++) {
    var d = '2026-10-' + String(i).padStart(2, '0');
    await backupMod.handleBackup(req('POST', validBackup(), TOKEN), { now: kstNoon(d) });
  }
  assert.equal((await dayKeys()).length, 8);
  assert.notEqual(await store.getJSON(storeMod.KEY_BACKUP_LATEST), null);
  assert.deepEqual(await store.getJSON(storeMod.KEY_SNAPSHOT), { x: 1 });
});

test('store — 메모리 저장소 listKeys 는 접두어로 걸러 정렬, deleteKeys 는 그 키만 지운다', async () => {
  storeMod.resetMemoryStore();
  var store = storeMod.getStore();
  await store.setJSON('fitness/backup/2026-11-02.json', 1);
  await store.setJSON('fitness/backup/2026-11-01.json', 2);
  await store.setJSON('fitness/week/2026-11-02.json', 3);
  assert.deepEqual(await store.listKeys('fitness/backup/'), ['fitness/backup/2026-11-01.json', 'fitness/backup/2026-11-02.json']);
  await store.deleteKeys(['fitness/backup/2026-11-01.json']);
  assert.deepEqual(await store.listKeys('fitness/'), ['fitness/backup/2026-11-02.json', 'fitness/week/2026-11-02.json']);
  await store.deleteKeys([]);
  assert.equal(await store.getJSON('fitness/backup/2026-11-01.json'), null);
});

test('guide — 무게 단위·원판 기구 새 문장, 기존 세트 세는 법·바닥선 문장 유지', () => {
  var g = guideMod.GUIDE;
  assert.ok(g.includes('기본은 덤벨 2kg, 머신·바벨·케이블·스미스 머신 5kg 단위다. 사용자 기록에 더 작은 단위(예 62.5)가 있으면 그 단위로 적어도 된다. 앱은 적힌 무게를 반올림하지 않는다.'));
  assert.ok(g.includes('해머 체스트 프레스·해머 인클라인 체스트 프레스·해머 로우·T바 로우·핵 스쿼트·레그 프레스·브이 스쿼트·리버스 브이 스쿼트·플레이트 랫 풀 다운의 무게는 양쪽 원판의 합이다. 한쪽 무게로 적지 않는다.'));
  assert.ok(!g.includes('단위에 맞지 않는 값은 앱이'));
  assert.ok(g.includes('- 워밍업과 드롭 세트(기록에 「드롭」으로 표시)를 뺀 본 세트만 센다.'));
  assert.ok(g.includes('- 모든 부위를 주 10세트 이상, 주 2회 이상 하는 것이 바닥선이다.'));
});

// ═══ 고침 A — 덮어쓰기 방지 · 목록 · 날짜 GET ═══
function backupWith(n, extra) {
  var log = [];
  for (var i = 0; i < n; i++) log.push({ id: 'w' + i, date: '2026-11-0' + ((i % 9) + 1), exercises: [] });
  return Object.assign({ app: 'fitness', version: 1, exportedAt: 'n' + n, data: { fitness_workout_log: log } }, extra || {});
}
function getReq(query) {
  return new Request('http://localhost/api/backup' + (query || ''), { method: 'GET', headers: { Authorization: 'Bearer ' + TOKEN } });
}

test('backup — latest 가 5건 이상이고 들어온 것이 절반보다 적으면 latest 는 그대로, 날짜 파일만 저장', async () => {
  storeMod.resetMemoryStore();
  var store = storeMod.getStore();
  await backupMod.handleBackup(req('POST', backupWith(10), TOKEN), { now: kstNoon('2026-11-27') });
  var res = await backupMod.handleBackup(req('POST', backupWith(0), TOKEN), { now: kstNoon('2026-11-28') });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, date: '2026-11-28', latestKept: true });
  assert.equal((await store.getJSON(storeMod.KEY_BACKUP_LATEST)).exportedAt, 'n10', 'latest 그대로');
  assert.equal((await store.getJSON(storeMod.backupDayKey('2026-11-28'))).exportedAt, 'n0', '날짜 파일은 저장');
  var r4 = await backupMod.handleBackup(req('POST', backupWith(4), TOKEN), { now: kstNoon('2026-11-28') });
  assert.equal((await r4.json()).latestKept, true, '10 → 4 도 절반보다 적다');
  var r5 = await backupMod.handleBackup(req('POST', backupWith(5), TOKEN), { now: kstNoon('2026-11-29') });
  assert.deepEqual(await r5.json(), { ok: true, date: '2026-11-29' }, '정확히 절반은 덮어쓴다');
  assert.equal((await store.getJSON(storeMod.KEY_BACKUP_LATEST)).exportedAt, 'n5');
});

test('backup — latest 가 5건 미만이면 0건도 덮어쓴다 (처음 쓰는 폰)', async () => {
  storeMod.resetMemoryStore();
  await backupMod.handleBackup(req('POST', backupWith(4), TOKEN), { now: kstNoon('2026-11-27') });
  var res = await backupMod.handleBackup(req('POST', backupWith(0), TOKEN), { now: kstNoon('2026-11-28') });
  assert.deepEqual(await res.json(), { ok: true, date: '2026-11-28' });
  assert.equal((await storeMod.getStore().getJSON(storeMod.KEY_BACKUP_LATEST)).exportedAt, 'n0');
  assert.equal(backupMod.backupWorkoutCount({ data: {} }), 0);
  assert.equal(backupMod.backupWorkoutCount(null), 0);
});

test('backup — GET ?list=1 은 최신 날짜 먼저, latest 표시, 없으면 빈 목록', async () => {
  storeMod.resetMemoryStore();
  var empty = await backupMod.default.fetch(getReq('?list=1'));
  assert.equal(empty.status, 200);
  assertNoStore(empty);
  assert.deepEqual(await empty.json(), []);
  await backupMod.handleBackup(req('POST', backupWith(6, { exportedAt: 'a' }), TOKEN), { now: kstNoon('2026-11-26') });
  await backupMod.handleBackup(req('POST', backupWith(8, { exportedAt: 'b' }), TOKEN), { now: kstNoon('2026-11-27') });
  var list = await (await backupMod.default.fetch(getReq('?list=1'))).json();
  assert.deepEqual(list, [
    { date: '2026-11-27', workouts: 8, exportedAt: 'b', latest: true },
    { date: '2026-11-26', workouts: 6, exportedAt: 'a', latest: false }
  ]);
  // 같은 날 0건이 들어와 그날 파일이 덮이면, latest(8건)는 어느 날짜 파일과도 안 같다 → 맨 앞 'latest'
  await backupMod.handleBackup(req('POST', backupWith(0, { exportedAt: 'c' }), TOKEN), { now: kstNoon('2026-11-27') });
  var list2 = await (await backupMod.default.fetch(getReq('?list=1'))).json();
  assert.deepEqual(list2[0], { date: 'latest', workouts: 8, exportedAt: 'b', latest: true });
  assert.deepEqual(list2.slice(1).map(function (e) { return [e.date, e.workouts, e.latest]; }),
    [['2026-11-27', 0, false], ['2026-11-26', 6, false]]);
});

test('backup — GET ?date= 는 그 날짜 파일, 없으면 404, 모양 틀리면 400, 인증 필요', async () => {
  storeMod.resetMemoryStore();
  await backupMod.handleBackup(req('POST', backupWith(6, { exportedAt: 'a' }), TOKEN), { now: kstNoon('2026-11-26') });
  await backupMod.handleBackup(req('POST', backupWith(7, { exportedAt: 'b' }), TOKEN), { now: kstNoon('2026-11-27') });
  var got = await backupMod.default.fetch(getReq('?date=2026-11-26'));
  assert.equal(got.status, 200);
  assertNoStore(got);
  assert.equal((await got.json()).exportedAt, 'a');
  assert.equal((await (await backupMod.default.fetch(getReq())).json()).exportedAt, 'b', '기존 GET 은 latest');
  var missing = await backupMod.default.fetch(getReq('?date=2026-11-01'));
  assert.equal(missing.status, 404);
  for (var bad of ['?date=latest', '?date=2026-11-1', '?date=../snapshot']) {
    assert.equal((await backupMod.default.fetch(getReq(bad))).status, 400, bad);
  }
  var unauth = await backupMod.default.fetch(new Request('http://localhost/api/backup?list=1', { method: 'GET' }));
  assert.equal(unauth.status, 401);
});
