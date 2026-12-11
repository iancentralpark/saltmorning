'use strict';

/**
 * Where Salt Morning keeps uploaded photos/files.
 *
 * Default: morning-class/public/uploads (served as /uploads/...).
 * On Railway, mount a Volume at /app/public/uploads so redeploys keep files.
 * Or set UPLOADS_ROOT to another absolute path (e.g. /data/uploads) and the
 * static /uploads route in index.js will serve that folder.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_ROOT = path.join(__dirname, '..', 'public', 'uploads');

function uploadsRoot() {
  const raw = String(process.env.UPLOADS_ROOT || '').trim();
  return raw ? path.resolve(raw) : DEFAULT_ROOT;
}

function uploadsDir(...parts) {
  const dir = path.join(uploadsRoot(), ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function uploadsPublicUrl(...parts) {
  return '/uploads/' + parts.map((p) => String(p).replace(/^\/+/, '')).join('/');
}

function isCustomUploadsRoot() {
  return uploadsRoot() !== DEFAULT_ROOT;
}

module.exports = {
  uploadsRoot,
  uploadsDir,
  uploadsPublicUrl,
  isCustomUploadsRoot,
  DEFAULT_ROOT
};
