// /api/backup — server copy of the app's backup file (a recovery path, not a sync).
// POST (Bearer <code>, JSON body up to 4MB, app backup shape {app:'fitness', version, data})
//   → writes fitness/backup/<KST YYYY-MM-DD>.json and overwrites fitness/backup/latest.json, then keeps only
//     the newest KEEP_DAYS day files. 200 {ok:true, date}.
//   Overwrite guard: if latest has at least GUARD_MIN_WORKOUTS workouts and the incoming backup has fewer than
//   half as many (data.fitness_workout_log length), latest is left as it was and only the day file is written
//   → 200 {ok:true, date, latestKept:true}. (A fresh/emptied phone must not wipe the good copy.)
// GET (Bearer <code>) → latest.json as stored, 404 {error:'not_found'} if none.
// GET ?list=1 → [{date, workouts, exportedAt, latest}] newest first (200, [] if none). Day files by date
//   descending; latest:true marks the entry whose content equals latest.json. If latest matches no day file
//   it is listed first as {date:'latest', …} (read it with the plain GET).
// GET ?date=YYYY-MM-DD → that day file as stored, 404 if none, 400 bad date.
// 401 wrong/missing code (or server token not configured), 413 too large, 400 bad JSON/shape, 405 other methods,
// 500 store error. All responses Cache-Control: no-store.
import { checkBearer } from './_lib/auth.mjs';
import { getStore, BACKUP_PREFIX, KEY_BACKUP_LATEST, backupDayKey } from './_lib/store.mjs';
import { kstDateStr } from './_lib/kst.mjs';
import { json, readLimited } from './_lib/http.mjs';

export const MAX_BYTES = 4 * 1024 * 1024;
export const KEEP_DAYS = 8;
export const GUARD_MIN_WORKOUTS = 5;

var DAY_KEY_RE = /^fitness\/backup\/\d{4}-\d{2}-\d{2}\.json$/;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

// Minimal check of the app's export shape (buildBackupObject / parseBackupFile in js/core.js).
export function validateBackup(b) {
  if (!isObj(b)) return 'body must be an object';
  if (b.app !== 'fitness') return 'app must be "fitness"';
  if (typeof b.version !== 'number' || !isFinite(b.version) || b.version < 1) return 'version must be a number >= 1';
  if (!isObj(b.data)) return 'data must be an object';
  return null;
}

// Number of workout records in a backup file (0 when missing or not an array).
export function backupWorkoutCount(b) {
  var log = b && isObj(b.data) ? b.data.fitness_workout_log : null;
  return Array.isArray(log) ? log.length : 0;
}

// True when the incoming backup would shrink a substantial latest by more than half → keep latest.
export function shouldKeepLatest(latest, incoming) {
  if (!latest) return false;
  var had = backupWorkoutCount(latest);
  return had >= GUARD_MIN_WORKOUTS && backupWorkoutCount(incoming) * 2 < had;
}

// Saves today's (KST) day file + latest (unless the overwrite guard keeps it), then deletes day files beyond
// the newest KEEP_DAYS.
export async function saveBackup(store, body, now) {
  var date = kstDateStr(now || new Date());
  var latestKept = shouldKeepLatest(await store.getJSON(KEY_BACKUP_LATEST), body);
  await store.setJSON(backupDayKey(date), body);
  if (!latestKept) await store.setJSON(KEY_BACKUP_LATEST, body);
  // Pruning failure keeps the saved copies and is only logged (extra day files are harmless).
  var old = [];
  try {
    var dayKeys = (await store.listKeys(BACKUP_PREFIX)).filter(function (k) { return DAY_KEY_RE.test(k); }).sort();
    old = dayKeys.slice(0, Math.max(0, dayKeys.length - KEEP_DAYS));
    if (old.length) await store.deleteKeys(old);
  } catch (e) {
    console.error('backup prune error:', e && e.message);
    old = [];
  }
  return { date: date, deleted: old, latestKept: latestKept };
}

// Day files newest first + whether each equals latest; latest not matching any day file goes first.
export async function listBackups(store) {
  var dayKeys = (await store.listKeys(BACKUP_PREFIX)).filter(function (k) { return DAY_KEY_RE.test(k); }).sort().reverse();
  var latest = await store.getJSON(KEY_BACKUP_LATEST);
  var latestText = latest === null ? null : JSON.stringify(latest);
  var matched = false;
  var out = [];
  for (var i = 0; i < dayKeys.length; i++) {
    var b = await store.getJSON(dayKeys[i]);
    if (b === null) continue;
    var isLatest = latestText !== null && !matched && JSON.stringify(b) === latestText;
    if (isLatest) matched = true;
    out.push({ date: dayKeys[i].slice(BACKUP_PREFIX.length, -'.json'.length), workouts: backupWorkoutCount(b),
      exportedAt: (b && typeof b.exportedAt === 'string') ? b.exportedAt : null, latest: isLatest });
  }
  if (latest !== null && !matched) {
    out.unshift({ date: 'latest', workouts: backupWorkoutCount(latest),
      exportedAt: typeof latest.exportedAt === 'string' ? latest.exportedAt : null, latest: true });
  }
  return out;
}

export async function handleBackup(request, options) {
  var now = options && options.now;
  if (request.method !== 'POST' && request.method !== 'GET') {
    return json(405, { error: 'method_not_allowed' }, { Allow: 'GET, POST' });
  }
  if (!checkBearer(request)) return json(401, { error: 'unauthorized' });

  if (request.method === 'GET') {
    var params = new URL(request.url).searchParams;
    var dateParam = params.get('date');
    if (dateParam !== null && !DATE_RE.test(dateParam)) return json(400, { error: 'invalid_date' });
    try {
      if (params.get('list') === '1') return json(200, await listBackups(getStore()));
      if (dateParam !== null) {
        var day = await getStore().getJSON(backupDayKey(dateParam));
        if (day === null) return json(404, { error: 'not_found' });
        return json(200, day);
      }
      var latest = await getStore().getJSON(KEY_BACKUP_LATEST);
      if (latest === null) return json(404, { error: 'not_found' });
      return json(200, latest);
    } catch (e) {
      console.error('backup store error:', e && e.message);
      return json(500, { error: 'store_error' });
    }
  }

  var text = await readLimited(request, MAX_BYTES);
  if (text === null) return json(413, { error: 'too_large' });
  var body;
  try { body = JSON.parse(text); } catch (e) { return json(400, { error: 'invalid_json' }); }
  var problem = validateBackup(body);
  if (problem) return json(400, { error: 'invalid_shape', detail: problem });
  try {
    var saved = await saveBackup(getStore(), body, now);
    return json(200, saved.latestKept ? { ok: true, date: saved.date, latestKept: true } : { ok: true, date: saved.date });
  } catch (e) {
    console.error('backup store error:', e && e.message);
    return json(500, { error: 'store_error' });
  }
}

export default { fetch: function (request) { return handleBackup(request); } };
