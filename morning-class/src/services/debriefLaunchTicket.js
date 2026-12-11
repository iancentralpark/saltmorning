'use strict';

/**
 * HMAC ticket shared with Mr. Park.
 * Canonical JSON, key order fixed: {"v":1,"sid":"...","exp":123,"asg":"..."}
 */

const crypto = require('crypto');

const TICKET_TTL_MS = 5 * 60 * 1000;

function launchSecret() {
  return String(process.env.DEBRIEF_LAUNCH_SECRET || '').trim();
}

function isConfigured() {
  return !!launchSecret();
}

function morningStudentId(raw) {
  const id = String(raw || '').trim().toUpperCase();
  if (!/^S\d+$/.test(id)) return '';
  return 'MP-' + id;
}

function canonicalTicket(body) {
  return JSON.stringify({
    v: 1,
    sid: String(body.sid || '').trim(),
    exp: Number(body.exp) || 0,
    asg: String(body.asg || '')
  });
}

function signTicket(fields) {
  const secret = launchSecret();
  if (!secret) throw new Error('DEBRIEF_LAUNCH_SECRET is not set.');
  const data = Buffer.from(canonicalTicket({
    sid: fields.sid,
    exp: fields.exp,
    asg: fields.asg || ''
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return data + '.' + sig;
}

function verifyTicket(token) {
  const secret = launchSecret();
  if (!secret || !token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const data = parts[0];
  const sig = parts[1];
  const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let body;
  try {
    body = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch (e) {
    return null;
  }
  if (!body || body.v !== 1) return null;
  if (!body.exp || Date.now() > Number(body.exp)) return null;
  const sid = String(body.sid || '').trim();
  if (!morningStudentId(sid)) return null;
  const asg = String(body.asg || '');
  if (canonicalTicket({ sid: sid, exp: Number(body.exp), asg: asg }) !==
      Buffer.from(data, 'base64url').toString('utf8')) {
    return null;
  }
  return { sid: sid, exp: Number(body.exp), asg: asg };
}

function esc(value) {
  return String(value || '').replace(/[&<>"']/g, function(ch) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
  });
}

function debriefPath(assignmentId) {
  return '/student-debrief.html?assignment=' + encodeURIComponent(assignmentId);
}

function shell(inner) {
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<title>Oral Debrief</title>' +
    '<style>' +
    'body{margin:0;font-family:Georgia,serif;background:#f6f1e7;color:#24180f;}' +
    'main{max-width:32rem;margin:2rem auto;padding:0 1rem;}' +
    'h1{font-size:1.4rem;margin:0 0 .4rem;}' +
    'p{line-height:1.45;}' +
    'a{display:block;margin:.7rem 0;padding:.8rem .9rem;border-radius:14px;' +
    'background:#fff;color:#24180f;text-decoration:none;border:1px solid #e2d3bc;}' +
    'a strong{display:block;}' +
    'a span{display:block;color:#6d5a48;font-size:.9rem;margin-top:.2rem;}' +
    '</style></head><body><main>' + inner + '</main></body></html>';
}

function messagePage(text) {
  return shell('<h1>Oral Debrief</h1><p>' + esc(text) + '</p>');
}

function launchHtml(opts) {
  const token = String(opts.token || '');
  const redirect = String(opts.redirect || '');
  const assignments = Array.isArray(opts.assignments) ? opts.assignments : [];
  const boot = '<script>(function(){' +
    'var token=' + JSON.stringify(token) + ';' +
    'var next=' + JSON.stringify(redirect) + ';' +
    'try{sessionStorage.setItem("salt_debrief_launch",token);}catch(e){}' +
    'if(next) location.replace(next);' +
    '})();</script>';
  if (redirect) {
    return shell('<h1>Oral Debrief</h1><p>Opening your interview…</p>' + boot);
  }
  const items = assignments.map(function(a) {
    const label = a.status === 'completed'
      ? (a.reportReleased ? 'View my report' : 'View my conversation')
      : (a.status === 'in_progress' ? 'Continue' : 'Start');
    const meta = [a.bookTitle, a.bookAuthor].filter(Boolean).join(' · ');
    return '<a href="' + esc(debriefPath(a.id)) + '"><strong>' + esc(a.title) + '</strong>' +
      (meta ? '<span>' + esc(meta) + '</span>' : '') +
      '<span>' + esc(label) + '</span></a>';
  }).join('');
  return shell('<h1>Oral Debrief</h1><p>Choose a book.</p>' + items + boot);
}

module.exports = {
  TICKET_TTL_MS,
  launchSecret,
  isConfigured,
  morningStudentId,
  signTicket,
  verifyTicket,
  debriefPath,
  messagePage,
  launchHtml
};
