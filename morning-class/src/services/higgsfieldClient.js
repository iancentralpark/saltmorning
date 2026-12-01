'use strict';

/**
 * Minimal Higgsfield API client (async submit + poll).
 * Auth: HF_CREDENTIALS=ID:SECRET or HF_API_KEY_ID + HF_API_KEY_SECRET
 *   (also accepts HIGGSFIELD_API_KEY_ID / HIGGSFIELD_API_KEY_SECRET).
 */

const crypto = require('crypto');

const SOUL_V2_URL = 'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard';
const I2V_URL = String(
  process.env.HF_I2V_URL || 'https://api.higgsfield.ai/minimax/hailuo-2.3/standard/image-to-video'
).trim();
const DEFAULT_POLL_MS = 4000;
const DEFAULT_MAX_POLLS = 90;
const DEFAULT_I2V_DURATION = Number(process.env.HF_DURATION || 6) || 6;

function authKey() {
  const cred = String(process.env.HF_CREDENTIALS || process.env.HIGGSFIELD_CREDENTIALS || '').trim();
  if (cred) return cred;
  const id = String(
    process.env.HF_API_KEY_ID || process.env.HIGGSFIELD_API_KEY_ID || ''
  ).trim();
  const secret = String(
    process.env.HF_API_KEY_SECRET || process.env.HIGGSFIELD_API_KEY_SECRET || ''
  ).trim();
  if (id && secret) return id + ':' + secret;
  return '';
}

function isConfigured() {
  return !!authKey();
}

function httpError(status, msg) {
  const err = new Error(msg);
  err.statusCode = status;
  return err;
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function submitSoulV2(prompt, opts) {
  opts = opts || {};
  const key = authKey();
  if (!key) throw httpError(503, 'Higgsfield is not configured (set HF_API_KEY_ID + HF_API_KEY_SECRET).');
  const body = {
    prompt: String(prompt || '').trim(),
    resolution: opts.resolution || '720p',
    aspect_ratio: opts.aspectRatio || '1:1',
    enhance_prompt: opts.enhancePrompt !== false,
    batch_size: 1
  };
  if (!body.prompt) throw httpError(400, 'Image prompt is empty.');
  const res = await fetch(opts.endpoint || SOUL_V2_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Key ' + key,
      'Content-Type': 'application/json',
      'Idempotency-Key': opts.idempotencyKey || crypto.randomUUID()
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Number(opts.submitTimeoutMs) || 60000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data && data.detail) || (data && data.error && data.error.message)
      || data.message || ('Higgsfield HTTP ' + res.status);
    throw httpError(res.status >= 400 && res.status < 600 ? res.status : 502, String(msg));
  }
  if (!data.status_url) throw httpError(502, 'Higgsfield did not return status_url.');
  return data;
}

async function pollUntilDone(statusUrl, opts) {
  opts = opts || {};
  const key = authKey();
  if (!key) throw httpError(503, 'Higgsfield is not configured.');
  const pollMs = Number(opts.pollMs) || DEFAULT_POLL_MS;
  const maxPolls = Number(opts.maxPolls) || DEFAULT_MAX_POLLS;
  let last = null;
  for (let i = 0; i < maxPolls; i++) {
    if (i) await sleep(pollMs);
    const res = await fetch(statusUrl, {
      headers: { Authorization: 'Key ' + key },
      signal: AbortSignal.timeout(Number(opts.pollTimeoutMs) || 30000)
    });
    last = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (last && last.detail) || ('Higgsfield status HTTP ' + res.status);
      throw httpError(res.status >= 400 && res.status < 600 ? res.status : 502, String(msg));
    }
    const st = String(last.status || '');
    if (st === 'completed') return last;
    if (st === 'failed' || st === 'nsfw' || st === 'canceled' || st === 'cancelled') {
      throw httpError(502, 'Higgsfield generation ' + st);
    }
  }
  throw httpError(504, 'Higgsfield generation timed out.');
}

async function downloadBinary(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw httpError(502, 'Could not download generated image.');
  const mime = String(res.headers.get('content-type') || 'image/png').split(';')[0].trim();
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw httpError(502, 'Generated image was empty.');
  return { buffer: buf, mimeType: mime || 'image/png' };
}

/** Text → one square-ish still. Returns { requestId, imageUrl, buffer, mimeType }. */
async function generateSoulStill(prompt, opts) {
  const submitted = await submitSoulV2(prompt, opts);
  const done = await pollUntilDone(submitted.status_url, opts);
  const imageUrl = (done.images && done.images[0] && done.images[0].url) || '';
  if (!imageUrl) throw httpError(502, 'Higgsfield completed without an image URL.');
  const file = await downloadBinary(imageUrl);
  return {
    requestId: submitted.request_id || done.request_id || '',
    imageUrl,
    buffer: file.buffer,
    mimeType: file.mimeType
  };
}

async function submitImageToVideo(prompt, imageUrl, opts) {
  opts = opts || {};
  const key = authKey();
  if (!key) throw httpError(503, 'Higgsfield is not configured.');
  const body = {
    prompt: String(prompt || '').trim(),
    image_url: String(imageUrl || '').trim(),
    duration: Number(opts.duration) || DEFAULT_I2V_DURATION,
    prompt_optimizer: opts.promptOptimizer !== false
  };
  if (!body.prompt) throw httpError(400, 'Video prompt is empty.');
  if (!body.image_url) throw httpError(400, 'image_url is required for I2V.');
  const res = await fetch(opts.endpoint || I2V_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Key ' + key,
      'Content-Type': 'application/json',
      'Idempotency-Key': opts.idempotencyKey || crypto.randomUUID()
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Number(opts.submitTimeoutMs) || 60000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data && data.detail) || (data && data.error && data.error.message)
      || data.message || ('Higgsfield I2V HTTP ' + res.status);
    throw httpError(res.status >= 400 && res.status < 600 ? res.status : 502, String(msg));
  }
  if (!data.status_url) throw httpError(502, 'Higgsfield I2V did not return status_url.');
  return data;
}

/** Image URL + prompt → muted-ish loop video buffer. */
async function generateImageToVideo(prompt, imageUrl, opts) {
  const submitted = await submitImageToVideo(prompt, imageUrl, opts);
  const done = await pollUntilDone(submitted.status_url, Object.assign({
    pollMs: 8000,
    maxPolls: 90
  }, opts || {}));
  const videoUrl = (done.video && done.video.url) || '';
  if (!videoUrl) throw httpError(502, 'Higgsfield I2V completed without a video URL.');
  const file = await downloadBinary(videoUrl);
  return {
    requestId: submitted.request_id || done.request_id || '',
    videoUrl,
    buffer: file.buffer,
    mimeType: file.mimeType || 'video/mp4'
  };
}

module.exports = {
  isConfigured,
  generateSoulStill,
  generateImageToVideo,
  submitSoulV2,
  submitImageToVideo,
  pollUntilDone,
  SOUL_V2_URL,
  I2V_URL
};
