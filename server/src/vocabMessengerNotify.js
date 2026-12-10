/**
 * VocabBooster → teacher messenger alerts (virtual inbox contact).
 * Thread identity: class SYS + student VOCAB_BOOSTER.
 * Uses sender 'student' so existing unread/inbox mechanics work; UI styles it as a bot.
 */
const { lookupStudentName, getClassLabel } = require('./supabaseStudentService');

const VOCAB_BOT_CLASS_ID = 'SYS';
const VOCAB_BOT_STUDENT_ID = 'VOCAB_BOOSTER';
const VOCAB_BOT_NAME = 'VocabBooster';
const MAX_BODY = 900;

function isVocabBotThread(classId, studentId) {
  return String(classId || '') === VOCAB_BOT_CLASS_ID &&
    String(studentId || '') === VOCAB_BOT_STUDENT_ID;
}

function truncate(text, max) {
  const t = String(text || '').trim();
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 1)) + '…';
}

async function resolveStudentLabel(studentId, classId) {
  let name = '';
  try {
    name = await lookupStudentName(studentId, classId);
  } catch (e) { /* ignore */ }
  name = String(name || '').trim() || String(studentId || 'Student');
  let classLabel = '';
  try {
    classLabel = classId ? await getClassLabel(classId) : '';
  } catch (e) { /* ignore */ }
  return { name: name, classLabel: String(classLabel || classId || '').trim() };
}

async function ensureVocabBotEntities() {
  const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
  if (!isSupabaseEnabled()) return;
  const db = getSupabase();
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256').update('vocab-bot-disabled').digest('hex');
  try {
    await db.from('classes').upsert({
      id: VOCAB_BOT_CLASS_ID,
      name: VOCAB_BOT_NAME,
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
  } catch (e) {
    console.warn('ensureVocabBot class', e.message || e);
  }
  try {
    await db.from('students').upsert({
      id: VOCAB_BOT_STUDENT_ID,
      name: VOCAB_BOT_NAME,
      class_id: VOCAB_BOT_CLASS_ID,
      login_id: 'vocabbooster',
      login_password: '',
      password_hash: hash,
      status: 'Enrolled',
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
  } catch (e) {
    console.warn('ensureVocabBot student', e.message || e);
  }
}

async function sendVocabBotMessage(body) {
  try {
    const { getVocabTenantId, DEFAULT_VOCAB_TENANT_ID } = require('./vocabTenant');
    const tenant = getVocabTenantId();
    // Teacher messenger lives on the main Mr.Park portal — skip other tenants.
    if (tenant && tenant !== 'mrpark' && tenant !== DEFAULT_VOCAB_TENANT_ID) {
      return null;
    }
  } catch (e) { /* notify anyway if tenant helper missing */ }
  const text = truncate(body, MAX_BODY);
  if (!text) return null;
  try {
    await ensureVocabBotEntities();
    const { appendSystemBotMessage } = require('./supabaseMessageService');
    const { notifyNewMessage } = require('./realtime');
    const msg = await appendSystemBotMessage({
      classId: VOCAB_BOT_CLASS_ID,
      studentId: VOCAB_BOT_STUDENT_ID,
      studentName: VOCAB_BOT_NAME,
      body: text
    });
    if (msg) {
      try {
        notifyNewMessage(VOCAB_BOT_CLASS_ID, VOCAB_BOT_STUDENT_ID, msg);
      } catch (e) {
        console.warn('vocab bot realtime', e.message || e);
      }
      let pushSent = 0;
      try {
        const { notifyTeacherVocabBooster } = require('./webPushService');
        const push = await notifyTeacherVocabBooster(text);
        pushSent = (push && push.sent) || 0;
      } catch (e) {
        console.warn('vocab bot web push', e.message || e);
      }
      if (pushSent <= 0) {
        try {
          const { sendVocabBoosterTelegram } = require('./telegramNotify');
          await sendVocabBoosterTelegram(text);
        } catch (e) {
          console.warn('vocab bot telegram', e.message || e);
        }
      }
    }
    return msg;
  } catch (e) {
    console.error('sendVocabBotMessage', e.message || e);
    return null;
  }
}

function ordinal(n) {
  const num = Math.max(1, Math.round(Number(n) || 1));
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return num + 'th';
  const mod10 = num % 10;
  if (mod10 === 1) return num + 'st';
  if (mod10 === 2) return num + 'nd';
  if (mod10 === 3) return num + 'rd';
  return num + 'th';
}

function formatAttemptBriefing(attempts) {
  const list = Array.isArray(attempts) ? attempts : [];
  if (!list.length) return [];
  return list.map(function (a, i) {
    const correct = Math.max(0, Number(a.correctCount != null ? a.correctCount : a.correct_count) || 0);
    const total = Math.max(0, Number(a.totalCount != null ? a.totalCount : a.total_count) || 0);
    return ordinal(i + 1) + ' Trial: ' + correct + '/' + total;
  });
}

/**
 * Load all submits for one daily set (1st try + restudy retries), oldest first.
 */
async function loadSetAttemptBriefing(studentId, questDate, setIndex) {
  try {
    const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
    if (!isSupabaseEnabled()) return [];
    const db = getSupabase();
    const { scopeVocabTenant } = require('./vocabTenant');
    const { data, error } = await scopeVocabTenant(db
      .from('vocab_test_attempts')
      .select('attempt_index, set_index, correct_count, total_count, score, passed, is_restudy_retest, restudy_word_count, promotion_delta, created_at'))
      .eq('student_id', String(studentId))
      .eq('quest_date', String(questDate))
      .eq('set_index', Number(setIndex) || 1)
      .order('created_at', { ascending: true })
      .limit(10);
    if (error) {
      console.warn('loadSetAttemptBriefing', error.message || error);
      return [];
    }
    return (data || []).map(function (row) {
      return {
        attemptIndex: row.attempt_index,
        setIndex: row.set_index,
        correctCount: row.correct_count,
        totalCount: row.total_count,
        score: row.score,
        passed: !!row.passed,
        isRestudyRetest: !!row.is_restudy_retest,
        restudyWordCount: row.restudy_word_count,
        promotionDelta: row.promotion_delta != null ? Number(row.promotion_delta) : null
      };
    });
  } catch (e) {
    console.warn('loadSetAttemptBriefing', e.message || e);
    return [];
  }
}

function formatRewardLine(payload) {
  const parts = [];
  if (payload.dollarBonus && payload.dollarBonus.amount != null) {
    parts.push('$' + payload.dollarBonus.amount);
  }
  if (payload.reward && payload.reward.ticketId) {
    parts.push('Lucky Draw ticket');
  }
  if (!parts.length) return 'Reward: none';
  return 'Reward: ' + parts.join(', ');
}

function formatTierScoreLine(payload) {
  const now = payload.promotionScore;
  const max = payload.promotionScoreMax || 400;
  const tier = payload.tierLabel || payload.tierName || '';
  // Prefer cumulative delta across all trials in this set (messenger used to show
  // only the last retry's tiny bump, which looked backwards vs trial quality).
  let delta = payload.setScoreDelta;
  if (delta == null || !Number.isFinite(Number(delta))) {
    delta = payload.scoreDelta;
  }
  let line = 'Tier score: ';
  if (delta != null && Number.isFinite(Number(delta))) {
    const d = Math.round(Number(delta) * 10) / 10;
    line += (d > 0 ? '+' : '') + d;
  } else {
    line += '—';
  }
  if (now != null) {
    line += ' (now ' + now + '/' + max + ')';
  }
  if (tier) line += ' · ' + tier;
  return line;
}

async function notifyVocabSetComplete(payload) {
  payload = payload || {};
  const studentId = String(payload.studentId || '');
  const classId = String(payload.classId || '');
  if (!studentId) return null;
  const who = await resolveStudentLabel(studentId, classId);
  const setNum = Math.max(
    1,
    Number(payload.sessionsCompleted) || Number(payload.setIndex) || 1
  );
  const lines = [
    who.name + ' finished today\'s ' + ordinal(setNum) + ' Vocab set.'
  ];

  let attempts = Array.isArray(payload.attempts) ? payload.attempts : null;
  if (!attempts || !attempts.length) {
    attempts = await loadSetAttemptBriefing(
      studentId,
      payload.questDate || payload.date,
      Math.max(1, Number(payload.setIndex) || setNum)
    );
  }
  if ((!attempts || !attempts.length) && payload.correctCount != null && payload.totalCount != null) {
    attempts = [{
      correctCount: payload.correctCount,
      totalCount: payload.totalCount,
      passed: !!payload.passed,
      isRestudyRetest: !!payload.isRestudyRetest
    }];
  }
  const attemptLines = formatAttemptBriefing(attempts);
  if (attemptLines.length) {
    lines.push('');
    lines.push.apply(lines, attemptLines);
  }

  let setScoreDelta = payload.setScoreDelta;
  if ((setScoreDelta == null || !Number.isFinite(Number(setScoreDelta))) && attempts && attempts.length) {
    let sum = 0;
    let any = false;
    attempts.forEach(function (a) {
      if (a && a.promotionDelta != null && Number.isFinite(Number(a.promotionDelta))) {
        sum += Number(a.promotionDelta);
        any = true;
      }
    });
    if (any) setScoreDelta = Math.round(sum * 10) / 10;
  }
  const tierPayload = Object.assign({}, payload, {
    setScoreDelta: setScoreDelta != null ? setScoreDelta : payload.scoreDelta
  });

  lines.push('');
  lines.push(formatTierScoreLine(tierPayload));
  lines.push(formatRewardLine(payload));

  if (payload.demoted) {
    const from = payload.fromTierLabel || payload.fromTier || '';
    const to = payload.toTierLabel || payload.toTier || payload.tierLabel || '';
    lines.push('Demoted: ' + (from && to ? (from + ' → ' + to) : (to || 'down one tier')));
  } else if (payload.promotionTestUnlocked || payload.notifyUnlock) {
    lines.push('Promotion Test unlocked' +
      (payload.nextTierName ? (' → ' + payload.nextTierName) : ''));
  }

  return sendVocabBotMessage(lines.join('\n'));
}

async function notifyVocabPromotion(payload) {
  payload = payload || {};
  const studentId = String(payload.studentId || '');
  if (!studentId) return null;
  const who = await resolveStudentLabel(studentId, payload.classId);
  const from = payload.fromTier || payload.fromTierLabel || '';
  const to = payload.toTier || payload.toTierLabel || '';
  const lines = [
    from && to
      ? (who.name + ' promoted: ' + from + ' → ' + to)
      : (who.name + ' promoted!')
  ];
  if (payload.correctCount != null && payload.totalCount != null) {
    lines.push('Promotion Test: ' + payload.correctCount + '/' + payload.totalCount);
  }
  if (payload.wins != null || payload.losses != null) {
    lines.push('Record: ' + (payload.wins || 0) + 'W–' + (payload.losses || 0) + 'L');
  }
  lines.push('Score reset · Shield x' + (payload.shieldCount != null ? payload.shieldCount : 3));
  return sendVocabBotMessage(lines.join('\n'));
}

async function notifyVocabDemotion(payload) {
  payload = payload || {};
  const studentId = String(payload.studentId || '');
  if (!studentId) return null;
  if (payload.skipIfBundled) return null;
  const who = await resolveStudentLabel(studentId, payload.classId);
  const from = payload.fromTier || payload.fromTierLabel || '';
  const to = payload.toTier || payload.toTierLabel || '';
  const reason = payload.reason === 'rank_decay' ? 'inactivity decay' : 'set score';
  const lines = [
    who.name + ' demoted' + (from && to ? (': ' + from + ' → ' + to) : ''),
    'Reason: ' + reason + ' · re-entry 390'
  ];
  return sendVocabBotMessage(lines.join('\n'));
}

async function notifyVocabPromotionTestFail(payload) {
  payload = payload || {};
  const studentId = String(payload.studentId || '');
  if (!studentId) return null;
  const who = await resolveStudentLabel(studentId, payload.classId);
  const tier = payload.tierName || payload.tierLabel || '';
  const lines = [
    who.name + ' failed Promotion Test' + (tier ? (' (' + tier + ')') : '')
  ];
  if (payload.correctCount != null && payload.totalCount != null) {
    lines.push('Last round: ' + payload.correctCount + '/' + payload.totalCount);
  }
  if (payload.wins != null || payload.losses != null) {
    lines.push('Record: ' + (payload.wins || 0) + 'W–' + (payload.losses || 0) + 'L');
  }
  lines.push('Re-entry score: ' + (payload.promotionScore != null ? payload.promotionScore : 360));
  return sendVocabBotMessage(lines.join('\n'));
}

async function notifyVocabBadges(payload) {
  payload = payload || {};
  const studentId = String(payload.studentId || '');
  const badges = Array.isArray(payload.badges) ? payload.badges : [];
  if (!studentId || !badges.length) return null;
  const who = await resolveStudentLabel(studentId, payload.classId);
  const lines = [
    '🏅 ' + who.name + (badges.length === 1 ? ' earned a badge!' : ' earned ' + badges.length + ' badges!')
  ];
  badges.forEach(function (b) {
    lines.push((b.icon || '🏅') + ' ' + (b.name || b.id) + (b.level ? ' Lv.' + b.level : '') + (b.desc ? ' — ' + b.desc : ''));
  });
  return sendVocabBotMessage(lines.join('\n'));
}

async function notifyReadingSetComplete(payload) {
  payload = payload || {};
  const studentId = String(payload.studentId || '');
  if (!studentId) return null;
  const who = await resolveStudentLabel(studentId, payload.classId);
  const pu = payload.promotion || {};
  const lines = [
    who.name + ' finished today\'s ' + ordinal(Math.max(1, Number(payload.setNumber) || 1)) + ' set — 📖 Reading (' +
      (payload.mode === 'DEEP' ? 'Deep Dive' : 'Sprint') + ').',
    '',
    'Score: ' + payload.correctCount + '/' + payload.totalCount +
      (Number(payload.attemptIndex) > 1 ? ' (' + ordinal(payload.attemptIndex) + ' try)' : ''),
    formatTierScoreLine({
      scoreDelta: pu.delta,
      promotionScore: pu.promotionScore,
      promotionScoreMax: pu.promotionScoreMax,
      tierLabel: pu.tierLabel,
      tierName: pu.tierName
    }),
    formatRewardLine(payload)
  ];
  if (payload.comboDay) lines.push('🔥 Combo Day! Vocab + Reading today → +' + payload.comboDay.xp + ' XP');
  if (pu.demoted) {
    lines.push('Demoted: ' + (pu.fromTierLabel || '') + ' → ' + (pu.toTierLabel || ''));
  } else if (pu.promotionTestUnlocked) {
    lines.push('Promotion Test unlocked' + (pu.nextTierName ? ' → ' + pu.nextTierName : ''));
  }
  return sendVocabBotMessage(lines.join('\n'));
}

module.exports = {
  VOCAB_BOT_CLASS_ID,
  VOCAB_BOT_STUDENT_ID,
  VOCAB_BOT_NAME,
  isVocabBotThread,
  ensureVocabBotEntities,
  sendVocabBotMessage,
  notifyVocabSetComplete,
  notifyVocabPromotion,
  notifyVocabDemotion,
  notifyVocabPromotionTestFail,
  notifyVocabBadges,
  notifyReadingSetComplete
};
