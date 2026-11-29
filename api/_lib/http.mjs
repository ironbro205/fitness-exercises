// Shared HTTP helpers for the connector endpoints (api/snapshot.mjs, api/backup.mjs).

// JSON response; every connector response is Cache-Control: no-store.
export function json(status, body, extraHeaders) {
  var headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (extraHeaders) Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
  return new Response(JSON.stringify(body), { status: status, headers: headers });
}

// Reads the body as text, stopping once it exceeds `limit` bytes. Returns null when too large.
export async function readLimited(request, limit) {
  var declared = Number(request.headers.get('content-length'));
  if (isFinite(declared) && declared > limit) return null;
  if (!request.body) return '';
  var reader = request.body.getReader();
  var chunks = [], total = 0;
  for (;;) {
    var step = await reader.read();
    if (step.done) break;
    total += step.value.byteLength;
    if (total > limit) {
      try { await reader.cancel(); } catch (e) { /* ignore */ }
      return null;
    }
    chunks.push(step.value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map(function (c) { return Buffer.from(c); })));
}
