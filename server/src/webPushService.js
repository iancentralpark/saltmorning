/**
 * Web Push (VAPID) — teacher + student messenger alerts.
 * Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...)
 */
const webpush = require('web-push');
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');

const ROLE_TEACHER = 'teacher';
const ROLE_STUDENT = 'student';

function vapidConfigured() {
  return !!(
    String(process.env.VAPID_PUBLIC_KEY || '').trim() &&
    String(process.env.VAPID_PRIVATE_KEY || '').trim()
  );
}

function getVapidPublicKey() {
  return String(process.env.VAPID_PUBLIC_KEY || '').trim();
}

function ensureWebPush() {
  if (!vapidConfigured()) return false;
  const subject = String(process.env.VAPID_SUBJECT || 'mailto:teacher@mrpark.online').trim();
  webpush.setVapidDetails(subject, getVapidPublicKey(), String(process.env.VAPID_PRIVATE_KEY || '').trim());
  return true;
}

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Web Push requires Supabase.');
  return getSupabase();
}

async function upsertSubscription({ role, subjectId, subscription, userAgent }) {
  const db = requireDb();
  const sub = subscription || {};
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String((sub.keys && sub.keys.p256dh) || '').trim();
  const auth = String((sub.keys && sub.keys.auth) || '').trim();
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Invalid push subscription.');
  }
  const normalizedRole = String(role || ROLE_TEACHER);
  if (normalizedRole !== ROLE_TEACHER && normalizedRole !== ROLE_STUDENT) {
    throw new Error('Invalid push role.');
  }
  const row = {
    role: normalizedRole,
    subject_id: String(subjectId || ''),
    endpoint: endpoint,
    p256dh: p256dh,
    auth: auth,
    user_agent: String(userAgent || '').slice(0, 300),
    updated_at: new Date().toISOString()
  };
  const { error } = await db.from('push_subscriptions').upsert(row, { onConflict: 'endpoint' });
  if (error) throw new Error(error.message || 'Could not save push subscription.');
  return { ok: true };
}

async function removeSubscription(endpoint) {
  const db = requireDb();
  const ep = String(endpoint || '').trim();
  if (!ep) return { ok: true };
  const { error } = await db.from('push_subscriptions').delete().eq('endpoint', ep);
  if (error) throw new Error(error.message || 'Could not remove push subscription.');
  return { ok: true };
}

async function countSubscriptions(role, subjectId) {
  if (!isSupabaseEnabled()) return 0;
  const db = getSupabase();
  let q = db
    .from('push_subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('role', String(role));
  if (subjectId != null && subjectId !== '') {
    q = q.eq('subject_id', String(subjectId));
  }
  const { count, error } = await q;
  if (error) {
    console.warn('countSubscriptions', error.message || error);
    return 0;
  }
  return Number(count) || 0;
}

async function countTeacherSubscriptions() {
  return countSubscriptions(ROLE_TEACHER);
}

async function listSubscriptions(role, subjectId) {
  if (!isSupabaseEnabled()) return [];
  const db = getSupabase();
  let q = db
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('role', String(role));
  if (subjectId != null && subjectId !== '') {
    q = q.eq('subject_id', String(subjectId));
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message || 'Could not load push subscriptions.');
  return data || [];
}

async function listTeacherSubscriptions() {
  return listSubscriptions(ROLE_TEACHER);
}

async function deleteById(id) {
  const db = getSupabase();
  await db.from('push_subscriptions').delete().eq('id', id);
}

/**
 * @returns {{ sent: number, failed: number, configured: boolean }}
 */
async function sendWebPushToRows(rows, payload) {
  if (!ensureWebPush()) {
    return { sent: 0, failed: 0, configured: false };
  }
  if (!rows || !rows.length) return { sent: 0, failed: 0, configured: true };

  const body = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
  let sent = 0;
  let failed = 0;
  await Promise.all(rows.map(async function(row) {
    const subscription = {
      endpoint: row.endpoint,
      keys: { p256dh: row.p256dh, auth: row.auth }
    };
    try {
      await webpush.sendNotification(subscription, body, {
        TTL: 60 * 60,
        urgency: 'high'
      });
      sent += 1;
    } catch (e) {
      failed += 1;
      const status = e && (e.statusCode || e.status);
      console.warn('web push failed', status || '', e.message || e);
      if (status === 404 || status === 410) {
        try { await deleteById(row.id); } catch (delErr) { /* ignore */ }
      }
    }
  }));
  return { sent: sent, failed: failed, configured: true };
}

async function sendTeacherWebPush(payload, persona) {
  let rows = [];
  try {
    if (persona === 'brooks') {
      rows = await listSubscriptions(ROLE_TEACHER, 'teacher:brooks');
    } else {
      const legacy = await listSubscriptions(ROLE_TEACHER, 'teacher');
      const named = await listSubscriptions(ROLE_TEACHER, 'teacher:mrpark');
      rows = legacy.concat(named);
    }
  } catch (e) {
    console.error('listTeacherSubscriptions', e.message || e);
    return { sent: 0, failed: 0, configured: vapidConfigured() };
  }
  return sendWebPushToRows(rows, payload);
}

async function sendStudentWebPush(studentId, payload) {
  const sid = String(studentId || '').trim();
  if (!sid) return { sent: 0, failed: 0, configured: vapidConfigured() };
  let rows = [];
  try {
    rows = await listSubscriptions(ROLE_STUDENT, sid);
  } catch (e) {
    console.error('listStudentSubscriptions', e.message || e);
    return { sent: 0, failed: 0, configured: vapidConfigured() };
  }
  return sendWebPushToRows(rows, payload);
}

async function notifyTeacherStudentMessage({ studentName, classLabel, body, classId, studentId, persona }) {
  const title = '📩 ' + String(studentName || 'Student').slice(0, 40);
  const classBit = classLabel ? (' (' + String(classLabel).slice(0, 40) + ')') : '';
  const text = String(body || '').trim().slice(0, 160);
  return sendTeacherWebPush({
    title: title + classBit,
    body: text || 'New message',
    url: persona === 'brooks' ? '/brooks' : '/class',
    tag: 'msg-' + String(classId || '') + '-' + String(studentId || ''),
    studentId: String(studentId || ''),
    classId: String(classId || '')
  }, persona);
}

async function notifyTeacherVocabBooster(body) {
  return sendTeacherWebPush({
    title: '📚 VocabBooster',
    body: String(body || '').trim().slice(0, 160) || 'Vocab update',
    url: '/class',
    tag: 'vocab-booster'
  });
}

async function notifyStudentTeacherMessage({ studentId, classId, body, persona }) {
  const text = String(body || '').trim().slice(0, 160);
  const teacherName = persona === 'brooks' ? 'Ms. Brooks' : 'Mr. Park';
  return sendStudentWebPush(studentId, {
    title: '📩 ' + teacherName,
    body: text || ('New message from ' + teacherName),
    url: '/student',
    tag: 'teacher-msg-' + String(classId || '') + '-' + String(studentId || ''),
    studentId: String(studentId || ''),
    classId: String(classId || '')
  });
}

module.exports = {
  ROLE_TEACHER,
  ROLE_STUDENT,
  vapidConfigured,
  getVapidPublicKey,
  upsertSubscription,
  removeSubscription,
  countTeacherSubscriptions,
  countSubscriptions,
  sendTeacherWebPush,
  sendStudentWebPush,
  notifyTeacherStudentMessage,
  notifyTeacherVocabBooster,
  notifyStudentTeacherMessage
};
