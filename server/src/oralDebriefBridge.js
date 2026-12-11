'use strict';

/**
 * Opens Salt Morning Oral Debrief for a Mr. Park student.
 * Ticket bytes must match morning-class/src/services/debriefLaunchService.js:
 * {"v":1,"sid":"...","exp":123,"asg":"..."} signed with DEBRIEF_LAUNCH_SECRET.
 */

const crypto = require('crypto');

const TICKET_TTL_MS = 5 * 60 * 1000;
const LIST_TTL_MS = 60 * 1000;

function launchSecret() {
  return String(process.env.DEBRIEF_LAUNCH_SECRET || '').trim();
}

function morningOrigin() {
  return String(process.env.MORNING_DEBRIEF_ORIGIN || 'https://www.saltmorning.study').replace(/\/$/, '');
}

function isConfigured() {
  return !!launchSecret();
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

async function morningAssignments(studentId) {
  const ticket = signTicket({
    sid: studentId,
    exp: Date.now() + LIST_TTL_MS,
    asg: ''
  });
  const ctrl = new AbortController();
  const timer = setTimeout(function() { ctrl.abort(); }, 8000);
  try {
    const res = await fetch(morningOrigin() + '/api/debrief/mrpark/assignments', {
      headers: {
        Accept: 'application/json',
        'X-Debrief-Ticket': ticket
      },
      signal: ctrl.signal
    });
    const data = await res.json().catch(function() { return {}; });
    if (!res.ok) {
      const err = new Error(data.error || 'Could not load Oral Debrief.');
      err.statusCode = res.status;
      throw err;
    }
    return Array.isArray(data.assignments) ? data.assignments : [];
  } finally {
    clearTimeout(timer);
  }
}

function launchUrl(studentId, assignmentId) {
  const ticket = signTicket({
    sid: studentId,
    exp: Date.now() + TICKET_TTL_MS,
    asg: String(assignmentId || '')
  });
  return morningOrigin() + '/debrief/launch?ticket=' + encodeURIComponent(ticket);
}

module.exports = {
  isConfigured,
  morningOrigin,
  morningAssignments,
  launchUrl,
  signTicket
};
