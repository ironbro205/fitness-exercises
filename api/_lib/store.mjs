// JSON key-value store for the connector.
// - On Vercel (VERCEL env set): always Vercel Blob, private access. The memory store is never used there.
// - Otherwise CONNECTOR_STORE=memory: in-process Map (local dev server and tests only).
// - Otherwise BLOB_READ_WRITE_TOKEN set: Vercel Blob.
// - Otherwise: throws a configuration error.
// @vercel/blob is imported dynamically inside the Blob branch so zero-dependency tests run without node_modules.

export const KEY_SNAPSHOT = 'fitness/snapshot.json';
export const KEY_PLAN_CARDIO = 'fitness/plan-cardio.json';

// Server backup of the app's backup file: latest copy + one file per KST day ('fitness/backup/<YYYY-MM-DD>.json').
export const BACKUP_PREFIX = 'fitness/backup/';
export const KEY_BACKUP_LATEST = BACKUP_PREFIX + 'latest.json';
export function backupDayKey(dateStr) {
  return BACKUP_PREFIX + dateStr + '.json';
}

// One weekly weight plan per week: 'fitness/week/<Monday YYYY-MM-DD>.json'.
export function weekKey(weekStart) {
  return 'fitness/week/' + weekStart + '.json';
}

var memoryMap = new Map();

var memoryStore = {
  kind: 'memory',
  async getJSON(key) {
    if (!memoryMap.has(key)) return null;
    return JSON.parse(memoryMap.get(key));
  },
  async setJSON(key, value) {
    memoryMap.set(key, JSON.stringify(value));
  },
  // Keys starting with prefix, sorted ascending.
  async listKeys(prefix) {
    return Array.from(memoryMap.keys()).filter(function (k) { return k.indexOf(prefix) === 0; }).sort();
  },
  async deleteKeys(keys) {
    keys.forEach(function (k) { memoryMap.delete(k); });
  }
};

var blobStore = {
  kind: 'blob',
  async getJSON(key) {
    var blob = await import('@vercel/blob');
    var result = await blob.get(key, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    var text = await new Response(result.stream).text();
    return JSON.parse(text);
  },
  async setJSON(key, value) {
    var blob = await import('@vercel/blob');
    await blob.put(key, JSON.stringify(value), {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json'
    });
  },
  // Pathnames starting with prefix, sorted ascending (follows list() pagination).
  async listKeys(prefix) {
    var blob = await import('@vercel/blob');
    var keys = [], cursor;
    do {
      var page = await blob.list({ prefix: prefix, cursor: cursor });
      page.blobs.forEach(function (b) { keys.push(b.pathname); });
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return keys.sort();
  },
  async deleteKeys(keys) {
    if (!keys.length) return;
    var blob = await import('@vercel/blob');
    await blob.del(keys);
  }
};

export function getStore() {
  if (process.env.VERCEL !== undefined) return blobStore;
  if (process.env.CONNECTOR_STORE === 'memory') return memoryStore;
  if (process.env.BLOB_READ_WRITE_TOKEN) return blobStore;
  throw new Error('Connector store is not configured: set BLOB_READ_WRITE_TOKEN (Vercel Blob) or CONNECTOR_STORE=memory for local use.');
}

// Test helper: clears the in-process memory store.
export function resetMemoryStore() {
  memoryMap.clear();
}
