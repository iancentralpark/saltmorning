'use strict';

/**
 * Ping Mr.Park Online so Ian gets web push / Telegram when a Salt Morning
 * Oral Debrief session finishes. Uses the shared DEBRIEF_LAUNCH_SECRET.
 */

const DEFAULT_ORIGIN = 'https://mrpark.online';

function mrparkOrigin() {
  return String(process.env.MRPARK_API_ORIGIN || process.env.MRPARK_ORIGIN || DEFAULT_ORIGIN)
    .trim()
    .replace(/\/+$/, '') || DEFAULT_ORIGIN;
}

function launchSecret() {
  return String(process.env.DEBRIEF_LAUNCH_SECRET || '').trim();
}

async function notifyMrParkHomeworkSubmit(payload) {
  const secret = launchSecret();
  if (!secret) {
    return { ok: false, reason: 'DEBRIEF_LAUNCH_SECRET not set' };
  }
  const url = mrparkOrigin() + '/api/internal/homework-submit-notify';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-debrief-launch-secret': secret
      },
      body: JSON.stringify(payload || {}),
      signal: controller.signal
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, reason: 'http_' + res.status, detail: String(text || '').slice(0, 200) };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e.name === 'AbortError' ? 'timeout' : (e.message || String(e)) };
  } finally {
    clearTimeout(timer);
  }
}

function notifyDebriefCompleted(session) {
  if (!session) return;
  const title = session.bookTitle || session.assignmentTitle || '';
  notifyMrParkHomeworkSubmit({
    kind: 'Oral Debrief',
    studentName: session.studentName || session.studentId || 'Student',
    classLabel: session.className || session.classId || '',
    title: title
  }).then((r) => {
    if (!r.ok) console.warn('[debrief] mrpark notify', r.reason, r.detail || '');
  }).catch((e) => console.warn('[debrief] mrpark notify', e.message || e));
}

module.exports = {
  notifyMrParkHomeworkSubmit,
  notifyDebriefCompleted,
  mrparkOrigin
};
