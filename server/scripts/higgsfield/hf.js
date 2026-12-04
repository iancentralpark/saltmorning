/**
 * Minimal Higgsfield API client for offline asset generation (never used by the web app).
 * Credentials come from server/.env: HF_API_KEY_ID, HF_API_KEY_SECRET.
 *
 *   node scripts/higgsfield/hf.js job <job.json>
 *   node scripts/higgsfield/hf.js fetch <out>/<name>.request.json   (resume an interrupted wait)
 *
 * job.json: { "out": "<dir>", "estimateOnly": false, "tasks": [
 *   { "name": "blaze_still", "endpoint": "xai/grok-imagine-image-2.0",
 *     "uploads": { "image_urls[]": "path/to/ref.webp" }, "body": { ... } } ] }
 * Upload keys ending in [] are appended to that array field; others set a string field.
 * Repeat an array key with a #n suffix ("image_urls[]#2") to add more files to it.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = 'https://api.higgsfield.ai';
const ID = process.env.HF_API_KEY_ID;
const SECRET = process.env.HF_API_KEY_SECRET;
if (!ID || !SECRET) {
  console.error('Missing HF_API_KEY_ID / HF_API_KEY_SECRET in server/.env');
  process.exit(1);
}
const AUTH = { Authorization: 'Key ' + ID + ':' + SECRET };

async function call(method, url, body, extraHeaders) {
  const res = await fetch(url.startsWith('http') ? url : BASE + url, {
    method,
    headers: Object.assign({}, AUTH, body ? { 'Content-Type': 'application/json' } : {}, extraHeaders || {}),
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  if (!res.ok) throw new Error(method + ' ' + url + ' → ' + res.status + ' ' + text.slice(0, 400));
  return json;
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4' };

async function upload(file) {
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error('Unsupported upload type: ' + file);
  const u = await call('POST', '/files/generate-upload-url', { content_type: type });
  const put = await fetch(u.upload_url, { method: 'PUT', headers: u.upload_headers, body: fs.readFileSync(file) });
  if (!put.ok) throw new Error('Upload failed ' + put.status);
  return u.public_url;
}

async function waitFor(requestId) {
  const started = Date.now();
  let delay = 3000;
  for (;;) {
    const s = await call('GET', '/requests/' + requestId + '/status');
    if (s.status === 'completed') return s;
    if (['failed', 'nsfw', 'canceled'].includes(s.status)) throw new Error('Request ' + requestId + ' ended: ' + s.status + ' ' + JSON.stringify(s).slice(0, 300));
    if (Date.now() - started > 20 * 60 * 1000) throw new Error('Timed out waiting for ' + requestId);
    await new Promise(function (r) { setTimeout(r, delay); });
    delay = Math.min(delay * 1.5, 15000);
  }
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Download failed ' + res.status);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

function outputsOf(status) {
  const urls = [];
  (status.images || []).forEach(function (i) { if (i && i.url) urls.push(i.url); });
  if (status.video && status.video.url) urls.push(status.video.url);
  (status.videos || []).forEach(function (v) { if (v && v.url) urls.push(v.url); });
  return urls;
}

async function runTask(task, outDir, estimateOnly, jobDir) {
  const body = JSON.parse(JSON.stringify(task.body || {}));
  for (const [key, file] of Object.entries(task.uploads || {})) {
    const url = await upload(path.resolve(jobDir, file));
    const baseKey = key.replace(/#\d+$/, '');
    if (baseKey.endsWith('[]')) {
      const k = baseKey.slice(0, -2);
      body[k] = (body[k] || []).concat(url);
    } else {
      body[key] = url;
    }
  }
  const est = await call('POST', '/estimate/' + task.endpoint, body);
  console.log('[' + task.name + '] estimate $' + est.usd + ' (' + est.credits + ' credits)');
  if (estimateOnly) return { name: task.name, usd: Number(est.usd), files: [] };
  const sub = await call('POST', '/' + task.endpoint, body, { 'Idempotency-Key': crypto.randomUUID() });
  console.log('[' + task.name + '] submitted request ' + sub.request_id);
  fs.writeFileSync(path.join(outDir, task.name + '.request.json'), JSON.stringify({ name: task.name, request_id: sub.request_id, usd: est.usd }, null, 1));
  return finish(task.name, sub.request_id, outDir, Number(est.usd));
}

async function finish(name, requestId, outDir, usd) {
  const done = await waitFor(requestId);
  const files = [];
  const urls = outputsOf(done);
  for (let i = 0; i < urls.length; i++) {
    const ext = (path.extname(new URL(urls[i]).pathname) || '.bin').toLowerCase();
    const file = path.join(outDir, name + (urls.length > 1 ? '_' + (i + 1) : '') + ext);
    await download(urls[i], file);
    files.push(file);
  }
  console.log('[' + name + '] done → ' + files.map(function (f) { return path.basename(f); }).join(', '));
  return { name: name, usd: usd, files: files };
}

async function main() {
  const [cmd, jobFile] = process.argv.slice(2);
  if (cmd === 'fetch' && jobFile) {
    const req = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
    await finish(req.name, req.request_id, path.dirname(path.resolve(jobFile)), Number(req.usd));
    return;
  }
  if (cmd !== 'job' || !jobFile) {
    console.error('usage: node scripts/higgsfield/hf.js job <job.json> | fetch <name.request.json>');
    process.exit(1);
  }
  const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  const jobDir = path.dirname(path.resolve(jobFile));
  const outDir = path.resolve(jobDir, job.out || '.');
  fs.mkdirSync(outDir, { recursive: true });
  const results = await Promise.allSettled(job.tasks.map(function (t) { return runTask(t, outDir, !!job.estimateOnly, jobDir); }));
  let total = 0;
  results.forEach(function (r, i) {
    if (r.status === 'fulfilled') total += r.value.usd || 0;
    else console.error('[' + job.tasks[i].name + '] FAILED: ' + r.reason.message);
  });
  console.log((job.estimateOnly ? 'Estimated' : 'Spent (est.)') + ' total: $' + total.toFixed(3));
}

main().catch(function (e) { console.error(e.message); process.exit(1); });
