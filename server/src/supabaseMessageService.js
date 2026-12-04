const crypto = require('crypto');
const { getSupabase } = require('./supabaseClient');
const { lookupStudentName, getClassNameMap, getClassLabel } = require('./supabaseStudentService');
const { sendStudentMessageTelegram } = require('./telegramNotify');
const { cacheGet, cacheSet, cacheGetVersioned, cacheSetVersioned, cacheDeletePrefix } = require('./cache');

const MAX_BODY = 500;
const SYSTEM_BOT_MAX_BODY = 900;
const INBOX_CACHE_SEC = 2;
const RECENT_MESSAGE_LIMIT = 300;
const INBOX_MESSAGE_LIMIT = 5000;
const ATTACH_BUCKET = 'messenger-files';
const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
const ATTACH_RETENTION_DAYS = 7;
const ATTACH_SIGNED_URL_SEC = 6 * 60 * 60;
const ATTACH_ALLOWED_EXT = [
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif',
  'pdf', 'txt', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'hwp', 'hwpx',
  'zip', 'mp3', 'm4a', 'wav', 'mp4', 'mov'
];
const MESSAGE_COLUMNS = 'id, created_at, class_id, student_id, student_name, sender, body, read_at, deleted_at, ' +
  'attachment_path, attachment_name, attachment_type, attachment_size, attachment_expired_at';
let messageCacheGeneration = 0;

function isoNow() {
  return new Date().toISOString();
}

function messagePersona(persona) {
  return persona === 'brooks' ? 'brooks' : 'mrpark';
}

function newMessageId() {
  return 'msg_' + crypto.randomBytes(8).toString('hex');
}

function normalizeBody(body, maxLen) {
  const limit = Math.max(1, Number(maxLen) || MAX_BODY);
  const text = String(body || '').trim();
  if (!text) throw new Error('Message cannot be empty.');
  if (text.length > limit) {
    throw new Error('Message is too long (max ' + limit + ' characters).');
  }
  return text;
}

function isTransientDbError(err) {
  const msg = String((err && err.message) || err || '');
  return /timeout|upstream|522|503|ECONNRESET|ETIMEDOUT|fetch failed|disconnect/i.test(msg);
}

function sleep(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

async function withDbRetry(fn, attempts) {
  attempts = attempts || 3;
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientDbError(err) || i >= attempts - 1) throw err;
      await sleep(400 * (i + 1));
    }
  }
  throw lastErr;
}

function rowToMessage(row) {
  if (!row || !row.id) return null;
  if (row.deleted_at) return null;
  const readAt = row.read_at ? String(row.read_at) : '';
  const msg = {
    messageId: String(row.id),
    createdAt: String(row.created_at || ''),
    classId: String(row.class_id || ''),
    studentId: String(row.student_id || ''),
    studentName: String(row.student_name || ''),
    sender: String(row.sender || ''),
    body: String(row.body || ''),
    teacherPersona: messagePersona(row.teacher_persona),
    readAt: readAt,
    read: !!readAt
  };
  if (row.attachment_name) {
    msg.attachment = {
      name: String(row.attachment_name),
      type: String(row.attachment_type || ''),
      size: Number(row.attachment_size) || 0,
      expired: !row.attachment_path,
      url: ''
    };
  }
  return msg;
}

/** Fill attachment.url with short-lived signed URLs (private bucket). */
async function signAttachmentUrls(rows, messages) {
  const paths = [];
  const byPath = {};
  rows.forEach(function(row, i) {
    const m = messages[i];
    if (!row || !m || !m.attachment || !row.attachment_path) return;
    paths.push(row.attachment_path);
    (byPath[row.attachment_path] = byPath[row.attachment_path] || []).push(m);
  });
  if (!paths.length) return messages;
  try {
    const { data, error } = await getSupabase().storage
      .from(ATTACH_BUCKET)
      .createSignedUrls(paths, ATTACH_SIGNED_URL_SEC);
    if (error) throw error;
    (data || []).forEach(function(entry) {
      if (!entry || !entry.signedUrl) return;
      (byPath[entry.path] || []).forEach(function(m) { m.attachment.url = entry.signedUrl; });
    });
  } catch (e) {
    console.error('[messages] sign attachment urls', e.message || e);
  }
  return messages;
}

function invalidateMessageCaches() {
  messageCacheGeneration += 1;
  cacheDeletePrefix('msg_inbox_');
  cacheDeletePrefix('msg_unread_');
  cacheDeletePrefix('msg_thread_');
}

async function loadInboxMessages(classId, persona) {
  const db = getSupabase();
  let q = db
    .from('messages')
    .select('id, created_at, class_id, student_id, student_name, sender, body, read_at, deleted_at, teacher_persona')
    .eq('teacher_persona', messagePersona(persona))
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(INBOX_MESSAGE_LIMIT);
  if (classId) q = q.eq('class_id', String(classId));
  const { data, error } = await withDbRetry(function() { return q; });
  if (error) throw new Error(error.message || 'Database error.');
  return (data || []).map(rowToMessage).filter(Boolean);
}

async function loadRecentMessages(classId) {
  const db = getSupabase();
  let q = db
    .from('messages')
    .select('id, created_at, class_id, student_id, student_name, sender, body, read_at, deleted_at')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(RECENT_MESSAGE_LIMIT);
  if (classId) q = q.eq('class_id', String(classId));
  const { data, error } = await withDbRetry(function() { return q; });
  if (error) throw new Error(error.message || 'Database error.');
  return (data || []).map(rowToMessage).filter(Boolean);
}

async function appendMessage(fields) {
  const db = getSupabase();
  const row = {
    id: newMessageId(),
    created_at: isoNow(),
    class_id: String(fields.classId),
    student_id: String(fields.studentId),
    student_name: String(fields.studentName || ''),
    sender: fields.sender,
    body: fields.body,
    read_at: null,
    deleted_at: null,
    teacher_persona: messagePersona(fields.teacherPersona)
  };
  if (fields.attachment) {
    row.attachment_path = fields.attachment.path;
    row.attachment_name = fields.attachment.name;
    row.attachment_type = fields.attachment.type;
    row.attachment_size = fields.attachment.size;
  }
  const { data, error } = await withDbRetry(function() {
    return db.from('messages').insert(row).select('*').single();
  });
  if (error) throw new Error(error.message || 'Could not save message.');
  invalidateMessageCaches();
  const msg = rowToMessage(data);
  if (msg && msg.attachment) await signAttachmentUrls([data], [msg]);
  return msg;
}

async function getThread(classId, studentId, limit, persona) {
  const max = Math.min(Number(limit) || 50, 100);
  const who = messagePersona(persona);
  // Always read from DB — in-memory thread cache is unsafe on multi-instance hosts.
  const db = getSupabase();
  const { data, error } = await withDbRetry(function() {
    return db
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .eq('class_id', String(classId))
      .eq('student_id', String(studentId))
      .eq('teacher_persona', who)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(max);
  });
  if (error) throw new Error(error.message || 'Database error.');
  const rows = (data || []).slice().reverse();
  const messages = rows.map(function(row) {
    const m = rowToMessage(row);
    const out = {
      messageId: m.messageId,
      createdAt: m.createdAt,
      sender: m.sender,
      body: m.body,
      read: m.read,
      readAt: m.readAt
    };
    if (m.attachment) out.attachment = m.attachment;
    return out;
  });
  return signAttachmentUrls(rows, messages);
}

async function markMessagesRead(classId, studentId, reader, persona) {
  const targetSenders = reader === 'teacher' ? ['student', 'system'] : ['teacher'];
  const who = messagePersona(persona);
  const db = getSupabase();
  const now = isoNow();
  const { data, error } = await withDbRetry(function() {
    return db
      .from('messages')
      .update({ read_at: now })
      .eq('class_id', String(classId))
      .eq('student_id', String(studentId))
      .eq('teacher_persona', who)
      .in('sender', targetSenders)
      .is('read_at', null)
      .is('deleted_at', null)
      .select('id');
  });
  if (error) throw new Error(error.message || 'Database error.');
  const count = (data || []).length;
  if (count > 0) invalidateMessageCaches();
  return count;
}

async function getStudentUnreadCount(studentId, classId) {
  const cacheKey = 'msg_unread_student_' + String(classId) + '_' + String(studentId);
  const cached = cacheGet(cacheKey);
  if (cached != null) return cached;

  const db = getSupabase();
  const { count, error } = await withDbRetry(function() {
    return db
      .from('messages')
      .select('*', { count: 'exact', head: true })
      .eq('class_id', String(classId))
      .eq('student_id', String(studentId))
      .eq('sender', 'teacher')
      .is('read_at', null)
      .is('deleted_at', null);
  });
  if (error) throw new Error(error.message || 'Database error.');
  const n = count || 0;
  cacheSet(cacheKey, n, 15);
  return n;
}

function buildInboxEntries(msgs, classIdFilter) {
  const byKey = {};
  msgs.filter(function(m) {
    return !classIdFilter || m.classId === String(classIdFilter);
  }).forEach(function(m) {
    const key = m.classId + '|' + m.studentId;
    if (!byKey[key]) {
      byKey[key] = {
        classId: m.classId,
        studentId: m.studentId,
        studentName: m.studentName,
        unreadCount: 0,
        lastMessage: '',
        lastAt: '',
        lastSender: ''
      };
    }
    const entry = byKey[key];
    if (m.studentName) entry.studentName = m.studentName;
    if ((m.sender === 'student' || m.sender === 'system') && !m.read) entry.unreadCount++;
    if (!entry.lastAt || m.createdAt > entry.lastAt) {
      entry.lastAt = m.createdAt;
      entry.lastMessage = m.body;
      entry.lastSender = m.sender;
    }
  });
  return Object.values(byKey).sort(function(a, b) {
    // Pin VocabBooster virtual contact near the top when it has activity.
    const aBot = a.studentId === 'VOCAB_BOOSTER' ? 1 : 0;
    const bBot = b.studentId === 'VOCAB_BOOSTER' ? 1 : 0;
    if (aBot !== bBot) return bBot - aBot;
    return (b.lastAt || '').localeCompare(a.lastAt || '');
  });
}

async function getInboxForClass(classId, persona) {
  const who = messagePersona(persona);
  const cacheKey = 'msg_inbox_class_' + who + '_' + String(classId);
  const gen = messageCacheGeneration;
  const cached = cacheGetVersioned(cacheKey, gen);
  if (cached) return cached;

  const msgs = await loadInboxMessages(classId, who);
  const inbox = buildInboxEntries(msgs, classId);
  if (gen === messageCacheGeneration) {
    cacheSetVersioned(cacheKey, inbox, INBOX_CACHE_SEC, gen);
  }
  return inbox;
}

async function getGlobalInbox(persona) {
  const who = messagePersona(persona);
  const cacheKey = 'msg_inbox_global_' + who;
  const gen = messageCacheGeneration;
  const cached = cacheGetVersioned(cacheKey, gen);
  if (cached) return cached;

  const classNames = await getClassNameMap();
  const msgs = await loadInboxMessages('', who);
  const entries = buildInboxEntries(msgs, '').map(function(row) {
    return Object.assign({}, row, {
      className: classNames[row.classId] ||
        (row.classId === 'SYS' ? 'System' : row.classId)
    });
  });
  if (gen === messageCacheGeneration) {
    cacheSetVersioned(cacheKey, entries, INBOX_CACHE_SEC, gen);
  }
  return entries;
}

async function countUnreadStudentMessages(classId, persona) {
  const db = getSupabase();
  let q = db
    .from('messages')
    .select('*', { count: 'exact', head: true })
    .eq('teacher_persona', messagePersona(persona))
    .in('sender', ['student', 'system'])
    .is('read_at', null)
    .is('deleted_at', null);
  if (classId) q = q.eq('class_id', String(classId));
  const { count, error } = await withDbRetry(function() { return q; });
  if (error) throw new Error(error.message || 'Database error.');
  return count || 0;
}

async function getUnreadTotalForClass(classId, persona) {
  const who = messagePersona(persona);
  const cacheKey = 'msg_unread_class_' + who + '_' + String(classId);
  const cached = cacheGet(cacheKey);
  if (cached != null) return cached;
  const n = await countUnreadStudentMessages(classId, who);
  cacheSet(cacheKey, n, 15);
  return n;
}

async function getUnreadTotalGlobal(persona) {
  const who = messagePersona(persona);
  const cacheKey = 'msg_unread_global_' + who;
  const cached = cacheGet(cacheKey);
  if (cached != null) return cached;
  const n = await countUnreadStudentMessages('', who);
  cacheSet(cacheKey, n, 15);
  return n;
}

function attachmentExt(name) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

function safePathPart(s) {
  return String(s || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'x';
}

/**
 * Upload a base64 file to the private bucket.
 * file = { name, type, data } where data is base64 (optionally a data: URL).
 */
async function uploadAttachment(classId, studentId, file) {
  if (!file || !file.data) throw new Error('No file received.');
  let name = String(file.name || 'file').replace(/[\\/\u0000-\u001f]/g, '_').trim() || 'file';
  if (name.length > 120) {
    const ext = attachmentExt(name);
    name = name.slice(0, 110) + (ext ? '.' + ext : '');
  }
  const ext = attachmentExt(name);
  if (ATTACH_ALLOWED_EXT.indexOf(ext) < 0) {
    throw new Error('This file type is not allowed. (Images, PDF, Office/HWP, TXT, ZIP, audio/video only)');
  }
  const b64 = String(file.data).replace(/^data:[^,]*,/, '');
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) throw new Error('File is empty.');
  if (buffer.length > ATTACH_MAX_BYTES) {
    throw new Error('File is too large (max ' + Math.round(ATTACH_MAX_BYTES / 1024 / 1024) + 'MB).');
  }
  const type = String(file.type || '').slice(0, 100) || 'application/octet-stream';
  const path = safePathPart(classId) + '/' + safePathPart(studentId) + '/' +
    Date.now() + '_' + crypto.randomBytes(6).toString('hex') + '.' + ext;
  const { error } = await getSupabase().storage
    .from(ATTACH_BUCKET)
    .upload(path, buffer, { contentType: type, upsert: false });
  if (error) throw new Error('Upload failed: ' + (error.message || error));
  return { path: path, name: name, type: type, size: buffer.length };
}

async function removeAttachmentObjects(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  for (let i = 0; i < list.length; i += 100) {
    const { error } = await getSupabase().storage.from(ATTACH_BUCKET).remove(list.slice(i, i + 100));
    if (error) console.error('[messages] remove attachments', error.message || error);
  }
}

function attachmentBody(meta) {
  const isImage = /^image\//i.test(meta.type || '');
  return (isImage ? '📷 ' : '📎 ') + meta.name;
}

async function studentSendAttachment(studentId, classId, studentName, file, persona) {
  const meta = await uploadAttachment(classId, studentId, file);
  try {
    return await studentSendMessage(studentId, classId, studentName, attachmentBody(meta), meta, persona);
  } catch (e) {
    await removeAttachmentObjects([meta.path]);
    throw e;
  }
}

async function teacherSendAttachment(classId, studentId, studentName, file, persona) {
  const meta = await uploadAttachment(classId, studentId, file);
  try {
    return await teacherSendMessage(classId, studentId, studentName, attachmentBody(meta), meta, persona);
  } catch (e) {
    await removeAttachmentObjects([meta.path]);
    throw e;
  }
}

/** Delete attachment files older than the retention window; keep the message row. */
async function cleanupExpiredAttachments() {
  const db = getSupabase();
  const cutoff = new Date(Date.now() - ATTACH_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from('messages')
    .select('id, attachment_path')
    .not('attachment_path', 'is', null)
    .lt('created_at', cutoff)
    .limit(500);
  if (error) throw new Error(error.message || 'Database error.');
  const rows = data || [];
  if (!rows.length) return { removed: 0 };
  await removeAttachmentObjects(rows.map(function(r) { return r.attachment_path; }));
  const { error: updErr } = await db
    .from('messages')
    .update({ attachment_path: null, attachment_expired_at: isoNow() })
    .in('id', rows.map(function(r) { return r.id; }));
  if (updErr) throw new Error(updErr.message || 'Database error.');
  invalidateMessageCaches();
  return { removed: rows.length };
}

async function studentSendMessage(studentId, classId, studentName, body, attachment, persona) {
  body = normalizeBody(body);
  const name = studentName || await lookupStudentName(studentId, classId);
  const msg = await appendMessage({
    classId: classId,
    studentId: studentId,
    studentName: name,
    sender: 'student',
    body: body,
    attachment: attachment || null,
    teacherPersona: persona
  });
  let classLabel = classId;
  try {
    classLabel = await getClassLabel(classId);
  } catch (e) { /* ignore */ }

  let pushSent = 0;
  try {
    const { notifyTeacherStudentMessage } = require('./webPushService');
    const push = await notifyTeacherStudentMessage({
      studentName: name,
      classLabel: classLabel,
      body: body,
      classId: classId,
      studentId: studentId,
      persona: messagePersona(persona)
    });
    pushSent = (push && push.sent) || 0;
  } catch (e) {
    console.error('Web push notify', e.message || e);
  }

  // Telegram only as fallback when no teacher device is subscribed to web push.
  if (pushSent <= 0) {
    try {
      await sendStudentMessageTelegram({ studentName: name, classLabel: classLabel, body: body });
    } catch (e) {
      console.error('Telegram notify', e);
    }
  }
  return msg;
}

/**
 * Virtual bot → teacher thread. Prefer sender 'system'; fall back to 'student'
 * if the DB check constraint has not been widened yet.
 */
async function appendSystemBotMessage(fields) {
  const body = normalizeBody(fields && fields.body, SYSTEM_BOT_MAX_BODY);
  const base = {
    classId: String(fields.classId),
    studentId: String(fields.studentId),
    studentName: String(fields.studentName || 'VocabBooster'),
    body: body
  };
  try {
    return await appendMessage(Object.assign({}, base, { sender: 'system' }));
  } catch (e) {
    const msg = String((e && e.message) || e || '');
    if (/sender|check|constraint|violat/i.test(msg)) {
      return appendMessage(Object.assign({}, base, { sender: 'student' }));
    }
    throw e;
  }
}

async function teacherSendMessage(classId, studentId, studentName, body, attachment, persona) {
  body = normalizeBody(body);
  const name = studentName || await lookupStudentName(studentId, classId);
  const msg = await appendMessage({
    classId: classId,
    studentId: studentId,
    studentName: name,
    sender: 'teacher',
    body: body,
    attachment: attachment || null,
    teacherPersona: persona
  });
  try {
    const { notifyStudentTeacherMessage } = require('./webPushService');
    await notifyStudentTeacherMessage({
      studentId: studentId,
      classId: classId,
      body: body,
      persona: messagePersona(persona)
    });
  } catch (e) {
    console.error('Student web push notify', e.message || e);
  }
  return msg;
}

/** Permanently delete all messages in a teacher↔student thread. */
async function deleteThread(classId, studentId, persona) {
  const cid = String(classId || '').trim();
  const sid = String(studentId || '').trim();
  const who = messagePersona(persona);
  if (!cid || !sid) throw new Error('classId and studentId are required.');
  const db = getSupabase();
  try {
    const { data: files } = await db
      .from('messages')
      .select('attachment_path')
      .eq('class_id', cid)
      .eq('student_id', sid)
      .eq('teacher_persona', who)
      .not('attachment_path', 'is', null);
    await removeAttachmentObjects((files || []).map(function(r) { return r.attachment_path; }));
  } catch (e) {
    console.error('[messages] deleteThread attachments', e.message || e);
  }
  const { data, error } = await withDbRetry(function() {
    return db
      .from('messages')
      .delete()
      .eq('class_id', cid)
      .eq('student_id', sid)
      .eq('teacher_persona', who)
      .select('id');
  });
  if (error) throw new Error(error.message || 'Could not delete conversation.');
  invalidateMessageCaches();
  return { ok: true, deleted: (data || []).length };
}

async function ensureMessagesSheet() {
  /* no-op — Supabase tables created via migration */
}

module.exports = {
  ensureMessagesSheet,
  getClassLabel,
  getThread,
  markMessagesRead,
  getStudentUnreadCount,
  getInboxForClass,
  getGlobalInbox,
  getUnreadTotalForClass,
  getUnreadTotalGlobal,
  studentSendMessage,
  teacherSendMessage,
  appendSystemBotMessage,
  deleteThread,
  studentSendAttachment,
  teacherSendAttachment,
  cleanupExpiredAttachments,
  ATTACH_MAX_BYTES,
  ATTACH_RETENTION_DAYS
};
