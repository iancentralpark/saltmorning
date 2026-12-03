'use strict';

/**
 * Google Cloud Vision DOCUMENT_TEXT_DETECTION → per-word boxes.
 * Uses the same service-account JSON as Sheets (GOOGLE_SERVICE_ACCOUNT_JSON).
 */

const { google } = require('googleapis');
const { getServiceAccountAuthOptions } = require('../googleCredentials');

const VISION_SCOPES = [
  'https://www.googleapis.com/auth/cloud-vision',
  'https://www.googleapis.com/auth/cloud-platform'
];

function isVisionConfigured() {
  return !!getServiceAccountAuthOptions(VISION_SCOPES);
}

function verticesToBox01k(vertices, pageW, pageH) {
  const pts = (vertices || []).filter((v) => v && Number.isFinite(Number(v.x)) && Number.isFinite(Number(v.y)));
  if (!pts.length || !(pageW > 0) || !(pageH > 0)) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  pts.forEach((v) => {
    const x = Number(v.x);
    const y = Number(v.y);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  });
  if (!(maxX > minX) || !(maxY > minY)) return null;
  const ymin = Math.max(0, Math.min(1000, Math.round((minY / pageH) * 1000)));
  const xmin = Math.max(0, Math.min(1000, Math.round((minX / pageW) * 1000)));
  const ymax = Math.max(0, Math.min(1000, Math.round((maxY / pageH) * 1000)));
  const xmax = Math.max(0, Math.min(1000, Math.round((maxX / pageW) * 1000)));
  if (ymax <= ymin || xmax <= xmin) return null;
  return [ymin, xmin, ymax, xmax];
}

function wordTextFromSymbols(symbols) {
  return (symbols || []).map((s) => String(s.text || '')).join('');
}

function readingKey(box) {
  // row then column (0–1000)
  return (box[0] * 1000) + box[1];
}

/**
 * @param {Buffer} buffer
 * @param {string} mimeType
 * @returns {Promise<{ full_text: string, words: Array<{index:number,text:string,box_2d:number[]}>, engine: string, warnings: string[] }>}
 */
async function runVisionOcr(buffer, mimeType) {
  const authOpts = getServiceAccountAuthOptions(VISION_SCOPES);
  if (!authOpts) {
    const err = new Error('Google Vision is not configured (set GOOGLE_SERVICE_ACCOUNT_JSON).');
    err.statusCode = 503;
    throw err;
  }
  const auth = new google.auth.GoogleAuth(authOpts);
  const vision = google.vision({ version: 'v1', auth });
  const res = await vision.images.annotate({
    requestBody: {
      requests: [{
        image: { content: Buffer.from(buffer).toString('base64') },
        features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
        imageContext: { languageHints: ['en'] }
      }]
    }
  });

  const response = (((res.data || {}).responses) || [])[0] || {};
  if (response.error && response.error.message) {
    const err = new Error('Vision OCR: ' + response.error.message);
    err.statusCode = 502;
    throw err;
  }

  const full = response.fullTextAnnotation || {};
  const pages = Array.isArray(full.pages) ? full.pages : [];
  const words = [];
  const warnings = [];

  pages.forEach((page) => {
    const pageW = Number(page.width) || 0;
    const pageH = Number(page.height) || 0;
    (page.blocks || []).forEach((block) => {
      (block.paragraphs || []).forEach((para) => {
        (para.words || []).forEach((word) => {
          const text = wordTextFromSymbols(word.symbols).trim();
          if (!text) return;
          const box = verticesToBox01k(
            (word.boundingBox && word.boundingBox.vertices) || [],
            pageW,
            pageH
          );
          if (!box) return;
          words.push({ text: text.slice(0, 80), box_2d: box });
        });
      });
    });
  });

  words.sort((a, b) => readingKey(a.box_2d) - readingKey(b.box_2d));
  const indexed = words.map((w, i) => ({ index: i, text: w.text, box_2d: w.box_2d }));
  let fullText = String(full.text || '').trim();
  if (!fullText) fullText = indexed.map((w) => w.text).join(' ');

  if (!indexed.length) {
    const err = new Error('Vision OCR found no words on this page.');
    err.statusCode = 422;
    throw err;
  }

  // Handwriting can be sparse; flag if suspiciously few words for a full essay page.
  if (indexed.length < 12) {
    warnings.push('Vision found only ' + indexed.length + ' words — check the crop.');
  }

  return {
    full_text: fullText,
    words: indexed,
    engine: 'google-vision',
    mimeHint: mimeType || null,
    warnings
  };
}

module.exports = {
  isVisionConfigured,
  runVisionOcr
};
