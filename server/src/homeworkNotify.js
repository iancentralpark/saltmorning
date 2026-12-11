'use strict';

/**
 * Teacher alerts when a student submits Online homework
 * (CER / Novel book / Oral Debrief). Same pattern as messenger:
 * web push first, Telegram only if no teacher device is subscribed.
 */

const { sendTeacherWebPush } = require('./webPushService');
const { sendTelegramText } = require('./telegramNotify');

function truncate(text, max) {
  const t = String(text || '').trim();
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 1)) + '…';
}

async function notifyTeacherHomeworkSubmit(opts) {
  const kind = String((opts && opts.kind) || 'Homework').trim() || 'Homework';
  const studentName = truncate((opts && opts.studentName) || 'Student', 40);
  const classLabel = truncate((opts && opts.classLabel) || '', 40);
  const title = truncate((opts && opts.title) || '', 60);
  const score = opts && opts.score;
  const maxScore = opts && opts.maxScore;

  let scoreBit = '';
  if (score != null && maxScore != null) {
    scoreBit = ' · ' + score + '/' + maxScore;
  } else if (score != null) {
    scoreBit = ' · score ' + score;
  }

  const classBit = classLabel ? ' (' + classLabel + ')' : '';
  const titleBit = title ? ': ' + title : '';
  const body = studentName + classBit + ' submitted ' + kind + titleBit + scoreBit;

  let pushSent = 0;
  try {
    const push = await sendTeacherWebPush({
      title: '📝 ' + kind,
      body: truncate(body, 160),
      url: '/class',
      tag: 'hw-' + String((opts && opts.kind) || 'hw').toLowerCase().replace(/\s+/g, '-')
    });
    pushSent = (push && push.sent) || 0;
  } catch (e) {
    console.warn('[homework-notify] web push', e.message || e);
  }

  if (pushSent <= 0) {
    try {
      await sendTelegramText('📝 ' + body);
    } catch (e) {
      console.warn('[homework-notify] telegram', e.message || e);
    }
  }

  return { pushSent: pushSent };
}

module.exports = {
  notifyTeacherHomeworkSubmit
};
