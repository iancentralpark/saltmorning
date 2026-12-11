/**
 * Teacher-controlled freeze for student → teacher messenger chat.
 * Supabase is source of truth; cache mirrors for fast reads.
 */
const { cacheGet, cacheSet, cacheDelete } = require('./cache');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

const CACHE_TTL_SEC = 7 * 24 * 3600;
const LOCK_REPLY = 'Your chat with Mr. Park is frozen. 🥶 Contact Mr. Park to unlock it.';

function cacheKey(studentId) {
  return 'messenger_lock_' + String(studentId || '');
}

function normalizeIds(studentId, classId) {
  return {
    studentId: String(studentId || '').trim(),
    classId: String(classId || '').trim()
  };
}

function readCacheLock(studentId) {
  const raw = cacheGet(cacheKey(studentId));
  if (!raw || !raw.active) return { locked: false };
  return {
    locked: true,
    lockedAt: raw.lockedAt || null,
    classId: raw.classId || '',
    note: raw.note || ''
  };
}

function writeCacheLock(studentId, payload) {
  cacheSet(cacheKey(studentId), payload, CACHE_TTL_SEC);
}

async function getMessengerLock(studentId, classId) {
  const ids = normalizeIds(studentId, classId);
  if (!ids.studentId) return { locked: false };

  if (isSupabaseEnabled()) {
    try {
      const db = getSupabase();
      let q = db
        .from('student_messenger_locks')
        .select('student_id, class_id, locked_at, active, note')
        .eq('student_id', ids.studentId)
        .eq('active', true)
        .maybeSingle();
      const { data, error } = await q;
      if (error) throw error;
      if (data && data.active) {
        // Optional class match — lock follows the student across class moves
        const state = {
          locked: true,
          lockedAt: data.locked_at || null,
          classId: data.class_id || '',
          note: data.note || ''
        };
        writeCacheLock(ids.studentId, {
          active: true,
          lockedAt: state.lockedAt,
          classId: state.classId,
          note: state.note
        });
        return state;
      }
      writeCacheLock(ids.studentId, { active: false });
      return { locked: false };
    } catch (e) {
      console.error('getMessengerLock supabase', e.message || e);
      return readCacheLock(ids.studentId);
    }
  }

  return readCacheLock(ids.studentId);
}

async function isMessengerFrozen(studentId, classId) {
  const state = await getMessengerLock(studentId, classId);
  return !!state.locked;
}

async function setMessengerFreeze(studentId, classId, locked, note) {
  const ids = normalizeIds(studentId, classId);
  if (!ids.studentId) throw new Error('studentId is required.');
  if (!ids.classId) throw new Error('classId is required.');
  const wantLock = !!locked;
  const noteText = String(note || '').trim().slice(0, 200);
  const now = new Date().toISOString();

  if (isSupabaseEnabled()) {
    const db = getSupabase();
    if (wantLock) {
      const row = {
        student_id: ids.studentId,
        class_id: ids.classId,
        locked_at: now,
        unlocked_at: null,
        active: true,
        note: noteText,
        updated_at: now
      };
      const { error } = await db.from('student_messenger_locks').upsert(row, { onConflict: 'student_id' });
      if (error) throw new Error(error.message);
      writeCacheLock(ids.studentId, {
        active: true,
        lockedAt: now,
        classId: ids.classId,
        note: noteText
      });
    } else {
      const { error } = await db
        .from('student_messenger_locks')
        .upsert({
          student_id: ids.studentId,
          class_id: ids.classId,
          unlocked_at: now,
          active: false,
          note: noteText,
          updated_at: now
        }, { onConflict: 'student_id' });
      if (error) throw new Error(error.message);
      writeCacheLock(ids.studentId, { active: false });
      cacheDelete(cacheKey(ids.studentId));
    }
  } else if (wantLock) {
    writeCacheLock(ids.studentId, {
      active: true,
      lockedAt: now,
      classId: ids.classId,
      note: noteText
    });
  } else {
    cacheDelete(cacheKey(ids.studentId));
  }

  return getMessengerLock(ids.studentId, ids.classId);
}

function assertNotFrozenOrThrow(locked) {
  if (locked) {
    const err = new Error(LOCK_REPLY);
    err.code = 'MESSENGER_FROZEN';
    throw err;
  }
}

module.exports = {
  LOCK_REPLY,
  getMessengerLock,
  isMessengerFrozen,
  setMessengerFreeze,
  assertNotFrozenOrThrow
};
