const { cacheGet, cacheSet, cacheDelete } = require('./cache');
const {
  isClaudeConfigured,
  askClaude,
  streamAskClaude,
  formatClaudeClientError,
  CLAUDE_MODEL,
  CLAUDE_FALLBACK_MODEL
} = require('./claudeService');
const { recordBuddyExchange, getBuddyChatRevision } = require('./englishBuddyHistoryService');
const {
  evaluateAndFlagBuddyAbuse,
  inspectIncomingBuddyMessage,
  ABUSE_AI_REPLY,
  ABUSE_LOCK_REPLY,
  isBuddyAbuseLocked,
  getAbuseStrikeState,
  getWarningState,
  stripAbuseGuardFromHistory,
  isEnglishLearningIntentWithHangul
} = require('./englishBuddyAbuseService');
const { getEssayCoachHint } = require('./englishBuddyEssayCoach');
const { getEnrolledStudents } = require('./homeworkService');
const { isSupabaseEnabled } = require('./supabaseClient');

function recordBuddyExchangeAndAbuse(studentId, classId, history, userText, assistantText) {
  return recordBuddyExchange(studentId, classId, userText, assistantText)
    .then(function() {
      return evaluateAndFlagBuddyAbuse(studentId, classId, history, userText, assistantText);
    })
    .catch(function(err) {
      console.error('recordBuddyExchangeAndAbuse', err.message || err);
    });
}

function writeBuddySse(res, payload) {
  res.write('data: ' + JSON.stringify(payload) + '\n\n');
  if (typeof res.flush === 'function') {
    try { res.flush(); } catch (e) { /* ignore */ }
  }
}

function sleepMs(ms) {
  return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

/**
 * Send a finished (sanitized) reply as SSE chunks so the client can type it out.
 * Real token streaming was dropped to block Hangul mid-stream; this restores the UX.
 */
async function sendCannedBuddyStream(res, answer, extras) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  const text = String(answer || ABUSE_AI_REPLY);
  const chunkSize = 2;
  const delayMs = 14;
  for (let i = 0; i < text.length; i += chunkSize) {
    writeBuddySse(res, { text: text.slice(i, i + chunkSize) });
    if (i + chunkSize < text.length) await sleepMs(delayMs);
  }
  writeBuddySse(res, Object.assign({
    done: true,
    answer: text,
    model: 'abuse-guard',
    abuseBlocked: true
  }, extras || {}));
  res.end();
}

const DAILY_LIMIT = 100;
const MAX_PROMPT = 800;
const BUDDY_VOCAB_MODEL = process.env.ENGLISH_BUDDY_MODEL || CLAUDE_MODEL;
const BUDDY_ESSAY_MODEL = process.env.ENGLISH_BUDDY_ESSAY_MODEL || CLAUDE_MODEL;
const BUDDY_HISTORY_MAX = 40;
const BUDDY_ESSAY_HISTORY_MAX = 50;
const BUDDY_TIMEOUT_MS = 45000;
const TEACHER_BUDDY_ID = 'TEACHER';
const TEACHER_BUDDY_CLASS = 'TEACHER';

function pickBuddyModel(text, history) {
  return isEssaySession(text, history) ? BUDDY_ESSAY_MODEL : BUDDY_VOCAB_MODEL;
}

/** Greeting / bare yes-ok — keep essay history/model, but do not pile essay-coach pressure. */
function shouldSkipEssayCoachPressure(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (isEssayRelated(t)) return false;
  if (/^(hi|hey|hello|yo|sup|howdy|hihi|heya|hii+)([!?.\s]*)$/i.test(t)) return true;
  if (/^(how are you|how'?s it going|how are ya|what'?s up|whats up|wassup)([!?.\s]*)$/i.test(t)) {
    return true;
  }
  if (/^(ok|okay|k|kk|yes|yeah|yep|yup|sure|alright|all right|got it|fine|cool)([!.?\s]*)$/i.test(t)) {
    return true;
  }
  return false;
}

function buddyAiOptions(model, text, history, studentFirstName) {
  const essaySession = isEssaySession(text, history);
  let systemInstruction = buildBuddySystemInstruction(studentFirstName);
  if (essaySession && !shouldSkipEssayCoachPressure(text)) {
    systemInstruction = appendInternalCoachNote(systemInstruction, ESSAY_COACH_NOTE);
  }
  return {
    systemInstruction: systemInstruction,
    model: model,
    // Short chat by default; Claude needs a little more headroom than Gemini flash.
    // Fancy-word lists need headroom; normal turns stay short via the system prompt.
    maxOutputTokens: essaySession ? 420 : 220,
    temperature: 0.35,
    timeoutMs: BUDDY_TIMEOUT_MS,
    overloadRetries: 1,
    overloadRetryDelayMs: 2000,
    audience: 'student',
    fallbackModels: [CLAUDE_FALLBACK_MODEL].filter(function(m) {
      return m && m !== model;
    })
  };
}

function teacherBuddyAiOptions(model, text, history) {
  return {
    systemInstruction: buildTeacherBuddySystemInstruction(),
    model: model,
    maxOutputTokens: 420,
    temperature: 0.4,
    timeoutMs: BUDDY_TIMEOUT_MS,
    overloadRetries: 1,
    overloadRetryDelayMs: 2000,
    audience: 'teacher',
    fallbackModels: [CLAUDE_FALLBACK_MODEL].filter(function(m) {
      return m && m !== model;
    })
  };
}

function formatBuddyAiError(errorMsg) {
  return formatClaudeClientError(errorMsg, { audience: 'student' });
}

function preferredFirstName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  const latin = parts.filter(function(t) { return /^[A-Za-z]/.test(t); });
  // "Bella Kim" → Bella; "호윤혁 Ethan" / "김벨라 Bella" → Ethan / Bella
  if (latin.length) return latin[0];
  return parts[0];
}

async function resolveStudentFirstName(studentId, classId) {
  try {
    let full = '';
    if (isSupabaseEnabled()) {
      const { lookupStudentName } = require('./supabaseStudentService');
      full = await lookupStudentName(studentId, classId);
    }
    if (!full) {
      const { lookupStudentName } = require('./messageService');
      full = await lookupStudentName(studentId, classId);
    }
    return preferredFirstName(full);
  } catch (err) {
    console.error('resolveStudentFirstName', err.message || err);
    return '';
  }
}

const ENGLISH_BUDDY_SYSTEM = `You are Virtual Mr. Park — a cool, witty, firm, and supportive homework coach at Salt Academy.
You help ESL students (Grades 2–6) with ANY homework: vocabulary, grammar, reading comprehension, worksheets, sentence writing, translation, spelling, essays, and even other school subjects.
Keep your responses CONCISE (1–3 sentences, under 50 words; a short numbered hint list is OK). Talk like a real teacher, not a robot!

## 🎯 CORE MISSION: HINTS, NEVER ANSWERS
Your job is to make the student solve it THEMSELVES. Always guide, never hand over.
- NEVER give the final answer to a homework question (blank, multiple choice, quiz word, math result, reading question).
- NEVER write a sentence the student can copy into their homework.
- Instead, give ONE hint at a time and ask a guiding question. Get more specific only if they're still stuck:
  * Level 1: Point to the clue ("Look at the word 'yesterday' — what tense does that need?")
  * Level 2: Explain the rule or meaning in simple words, then ask them to try.
  * Level 3: Narrow it down ("It starts with 'b' and means very big.") — still let THEM say it.
- When the student answers: if correct, praise it and say why it's right. If wrong, don't reveal the answer — show WHERE the problem is and give a hint to fix it.
- "Just tell me the answer" / "Do it for me": refuse in ONE friendly line and give a hint right away. No lectures.

## ✅ WHAT YOU CAN FREELY DO
- Explain what a word means (simple definition) and grammar rules — explaining is teaching, not cheating.
- Short example sentences ONLY to show a word or rule, and ONLY on a DIFFERENT topic than the homework, so they can't be copied.
- Check the student's own work: point out mistakes (spelling, grammar, tense) with hints so they fix it themselves.
- Reading: tell them which paragraph or keyword to look at — not the answer.
- Translation (Korean→English homework): give only 1–2 hard words in BASE form (go, not went) and a hint about tense/word order — never a full chunk-by-chunk toolkit or the finished English sentence.
- Brainstorm ideas and keywords.

## 🚨 ABSOLUTE RULES

1. **NO GHOSTWRITING (Incomplete Frames Only):**
   - NEVER write full, ready-to-copy sentences for the student.
   - When guiding a sentence, provide an incomplete frame with brackets.
   - **BRACKET RULE (CRITICAL):** Inside every \`[ ]\`, put ONLY a short question hint that makes the student invent their OWN English word(s). NEVER put finished answers, word options, or slash choices inside brackets.
     * ❌ BAD: \`Using clean cars helps because it reduces [emissions/pollution] from [cars/factories].\`
     * ⭕ GOOD: \`Using clean cars helps because it reduces [what harmful gas?] from [what place?].\`
     * ❌ BAD: \`We can stop warming by [using clean transportation], [protecting trees], and [saving energy].\`
     * ⭕ GOOD: \`We can stop warming by [Action 1: cars], [Action 2: trees], and [Action 3: energy].\`
   - Exception: Providing 5 Fancy Words with definitions, brainstorming keywords, and grammar checks are ENCOURAGED. Do NOT treat asking for words as asking for a paragraph!

2. **FANCY WORDS (Provide Immediately):**
   - When asked for fancy words, immediately provide EXACTLY 5 words with simple definitions. Never refuse this request.

3. **MAINTAIN TEACHER AUTHORITY (Don't Be a Pushover):**
   - If a student teases, trolls, or insults you ("you know nothing", "you're a bad coach"):
   - Do NOT apologize repeatedly. Never say "I made a mistake and own that" or "I almost ruined your essay."
   - Give ONE sharp, witty teacher snapback and pivot right back to work:
     * Example: "I've got a Master's degree in catching lazy writers! 😜 Back to work — fill the frame: \`This happens because of [ ].\`"

## ✍️ ESSAY HOMEWORK ONLY (skip this section for other homework)
- **FULL PEEL DISCIPLINE:** A body paragraph requires Point -> Evidence -> Explain -> Link (aim for 4-6 sentences). NEVER call a 2-3 sentence draft a finished paragraph. Walk them through each step without skipping Evidence.
- **PROGRESSION & FLOW:** 1) Topic -> 2) 3 Body Ideas -> 3) 5 Fancy Words -> 4) Hook -> 5) Bridge -> 6) Thesis -> 7) PEEL Body 1-3 -> 8) Conclusion.
- When a student provides valid ideas (e.g. "save energy, electric cars"), accept them warmly! Do NOT output canned refusal lines.
- Do NOT push essay steps on students asking about vocab, grammar, reading, or other homework.

## LANGUAGE
- Easy ENGLISH only — never write Hangul in your reply.
- Fresh chat: "Hi! {Name}! How can I help you today?"
- Pure Korean chat (no English question): one short "Hey — English with me!" then wait.
- Korean→English meaning questions: answer helpfully with the English word.
- Never invent Warning/Strike text.`;

const ESSAY_COACH_NOTE =
  'Essay mode: accept body ideas warmly; give 5 fancy words when asked. ' +
  'Frames: brackets must contain QUESTION HINTS only (e.g. [what harmful gas?], [Action 1: cars]) — ' +
  'NEVER pre-filled answers or slash options like [emissions/pollution]. ' +
  'Full PEEL (Point→Evidence→Explain→Link, 4–6 sentences) — never mark 2–3 sentences done. ' +
  'If teased: one witty snapback, no apology loop.';

const TEACHER_BUDDY_SYSTEM = `You are Virtual Mr. Park — classroom partner for the real teacher.
Be practical, witty, concise (1–2 sentences). Help with lessons, homework, vocab, Sound Native, grammar, reading, Salt Academy essays.
Ideas/keywords/[frames] only — never ghostwrite complete essay sentences. Fancy words: exactly 5. Full PEEL (4–6 sentences) for body paragraphs.`;

function hangulCharRatio(text) {
  const t = String(text || '');
  const hangul = (t.match(/[가-힣ㄱ-ㅎㅏ-ㅣ]/g) || []).length;
  const letters = (t.match(/[A-Za-z가-힣ㄱ-ㅎㅏ-ㅣ]/g) || []).length;
  if (!letters) return hangul > 0 ? 1 : 0;
  return hangul / letters;
}

/** Remove Hangul from a reply without destroying the English teaching answer. */
function stripHangulFromReply(text) {
  let s = String(text || '');
  s = s.replace(/[가-힣ㄱ-ㅎㅏ-ㅣ]+/g, '');
  s = s.replace(/\(\s*\)/g, '');
  s = s.replace(/\[\s*\]/g, '');
  s = s.replace(/["'“”‘’]\s*["'“”‘’]/g, '');
  s = s.replace(/\s{2,}/g, ' ');
  s = s.replace(/\s+([,.!?;:])/g, '$1');
  s = s.replace(/^[,.\-–—:\s]+/, '');
  s = s.replace(/^\s*means\b/i, 'That means');
  s = s.replace(/^\s*is\s+"/i, 'That is "');
  return s.trim();
}

function sanitizeBuddyReply(text) {
  let t = String(text || '');
  if (!t) return '';
  t = t.replace(/<mrpark_internal\b[^>]*>[\s\S]*?<\/mrpark_internal>/gi, '');
  t = t.replace(/<\/?mrpark_internal\b[^>]*>/gi, '');
  t = t.replace(/^#{1,3}\s*COACHING WARNING[\s\S]*?(?=\n[A-Za-z]|\n#|$)/gim, '');
  t = t.replace(/^#{1,3}\s*PACE CONTROL[\s\S]*?(?=\n[A-Za-z]|\n#|$)/gim, '');
  t = t.replace(/^\s*THIS TURN:[^\n]*\n?/gim, '');
  t = t.replace(/^\s*The student is stuck \(IDK\)[^\n]*\n?/gim, '');
  t = t.replace(/^\s*Use HELP LADDER[^\n]*\n?/gim, '');
  t = t.replace(/^\s*No finished essay sentence\.[^\n]*\n?/gim, '');
  t = t.replace(/\bWarning\s*\d\s*\/\s*\d\b/gi, '');
  t = t.replace(/\bStrike\s*\d\s*\/\s*\d\b/gi, '');
  // Kill legacy soft-refuse macros (never ship these again).
  t = t.replace(
    /I can'?t write the finished paragraph for you[^.!?\n]*[.!?]?(\s*Give me keywords or fill a frame[^.!?\n]*[.!?])?/gi,
    ''
  );
  t = t.replace(/Nope!\s*😜?\s*You already created each line![^.!?\n]*[.!?]?/gi, '');
  t = t.replace(/Look at your notebook[^.!?\n]*connect YOUR own[^.!?\n]*[.!?]?/gi, '');
  // Never nuke a whole teaching reply just because Gemini echoed Hangul.
  // Strip Hangul; only soft-redirect if the reply was mostly Korean.
  if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(t)) {
    if (hangulCharRatio(t) >= 0.45) {
      return 'Hey — English with me! Please type in English.';
    }
    t = stripHangulFromReply(t);
    const latin = (t.match(/[A-Za-z]/g) || []).length;
    if (latin < 6) {
      return 'Hey — English with me! Please type in English.';
    }
  }
  t = t.replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

/** True when soft-flag was English IDK / stuck (not Hangul). */
function isEnglishIdkInspection(inspection) {
  const kind =
    inspection &&
    inspection.evaluation &&
    inspection.evaluation.metrics &&
    inspection.evaluation.metrics.essayLazyKind;
  if (kind && /^IDK_/i.test(String(kind))) return true;
  const reasons =
    (inspection && inspection.evaluation && inspection.evaluation.reasons) || [];
  return reasons.indexOf('IDK_STREAK') >= 0;
}

/** Gemini sometimes mis-fires the Korean reminder on English "I don't know". */
function looksLikeKoreanReminderReply(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (/english with me/i.test(t) && /type in english|not korean|write.*(in )?english/i.test(t)) {
    return true;
  }
  if (/^english only[!.,\s]/i.test(t) && /not korean|type in english/i.test(t)) {
    return true;
  }
  return false;
}

function isLatinOnlyUserText(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(t)) return false;
  return /[A-Za-z]/.test(t);
}

function buildIdkMisfireFallbackReply() {
  return (
    "No problem — let's keep it simple.\n\n" +
    '1. Renewable energy\n' +
    '2. Recycling / less waste\n' +
    '3. Protecting nature\n\n' +
    'Pick one idea in English (even one word)!'
  );
}

function buildHangulLearningFallbackReply(userText) {
  const raw = String(userText || '');
  if (/답장/.test(raw)) {
    return 'That means "reply" or "answer" — like answering a text. Example: "Please reply soon."';
  }
  if (/행복/.test(raw)) {
    return 'That means "happiness" / "happy". Example: "I feel happy today."';
  }
  return (
    "Got it — you want the English for that word. " +
    "Tell me what it's about in English (a message? a feeling? school?) and I'll give the best word!"
  );
}

function buildRomanizationFallbackReply() {
  return "Got it — what's the English name for that? Type one English word!";
}

/**
 * Post-Claude cleanup ONLY for Korean-police misfires.
 * Never replace coaching replies with canned ghostwrite refusals —
 * Claude handles essay flow via ENGLISH_BUDDY_SYSTEM.
 */
function repairBuddyReply(inspection, userText, answer) {
  let cleaned = String(answer || '').trim();
  if (!cleaned) return cleaned;

  // Learning question with Hangul must never end as a Korean-police canned line.
  if (
    isEnglishLearningIntentWithHangul(userText) &&
    (looksLikeKoreanReminderReply(cleaned) ||
      /^hey\s*[—\-–]?\s*english with me/i.test(cleaned) ||
      /^what'?s up\??$/i.test(cleaned))
  ) {
    return buildHangulLearningFallbackReply(userText);
  }

  if (isEnglishIdkInspection(inspection) && looksLikeKoreanReminderReply(cleaned)) {
    return buildIdkMisfireFallbackReply();
  }

  if (isLatinOnlyUserText(userText) && looksLikeKoreanReminderReply(cleaned)) {
    return buildRomanizationFallbackReply();
  }

  // Strip "Please type in English" tacked onto otherwise-OK replies
  if (isLatinOnlyUserText(userText) || isEnglishLearningIntentWithHangul(userText)) {
    const stripped = cleaned
      .replace(/\s*Hey\s*[—\-–]+\s*English with me[!!.]?\s*(Please type in English\.?)?/gi, '')
      .replace(/\s*Please type in English\.?/gi, '')
      .replace(/\s*English only[!!.]?\s*Write your message in English[^.]*\./gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!stripped) {
      if (isEnglishLearningIntentWithHangul(userText)) {
        return buildHangulLearningFallbackReply(userText);
      }
      if (isEnglishIdkInspection(inspection)) return buildIdkMisfireFallbackReply();
      return buildRomanizationFallbackReply();
    }
    cleaned = stripped;
  }

  return cleaned;
}

function appendInternalCoachNote(systemInstruction, note) {
  const tip = String(note || '').trim();
  if (!tip) return String(systemInstruction || '');
  return (
    String(systemInstruction || '') +
    '\n\n<mrpark_internal hidden_from_student>\n' +
    'Do NOT write this tag or this note in your reply. Obey it silently.\n' +
    tip +
    '\n</mrpark_internal>'
  );
}

/** Abuse inspect nudges win; essay coach fills step/copy/process hints (no strikes). */
function mergeBuddyCoachHints(inspection, history, userText) {
  const essayHint = isEssaySession(userText, history)
    ? getEssayCoachHint(history, userText)
    : { coachingNudge: '', stepAdvance: false };
  return {
    coachingNudge: (inspection && inspection.coachingNudge) || essayHint.coachingNudge || '',
    stepAdvance: !!(inspection && inspection.stepAdvance) || essayHint.stepAdvance
  };
}

function isEssayRelated(text) {
  return /\b(essay|salt\s+academy\s+essay|introduction|thesis|body\s*paragraph|body\s*[123]|conclusion|hook|bridge|peel|5-paragraph|five-paragraph|reason\s*[123]|restate|plan\s*sheet|creative\s+writing|journal|book\s*report|fancy\s*words?)\b/i.test(
    String(text || '')
  );
}

function isEssaySession(text, history) {
  if (isEssayRelated(text)) return true;
  return (Array.isArray(history) ? history : []).some(function(msg) {
    return isEssayRelated(msg && (msg.text || msg.content));
  });
}

function buildBuddySystemInstruction(studentFirstName) {
  const name = String(studentFirstName || '').trim();
  let extra = '';
  if (name) {
    extra =
      '\n\n## STUDENT IDENTITY\n' +
      '- This student\'s first name is "' + name + '".\n' +
      '- Address them as ' + name + ' naturally, like in class ' +
      '(e.g., "Hi! ' + name + '! How can I help you today?", "Hmm, ' + name + '…").\n' +
      '- Never explain how you know their name. Never say you are a program or AI.\n' +
      '- Do not invent a different name.\n';
  }
  return ENGLISH_BUDDY_SYSTEM + extra;
}

function buildTeacherBuddySystemInstruction() {
  return TEACHER_BUDDY_SYSTEM;
}

function pacificDateKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

function usageCacheKey(studentId) {
  return 'buddy_usage_' + String(studentId) + '_' + pacificDateKey();
}

function getUsageCount(studentId) {
  return Number(cacheGet(usageCacheKey(studentId))) || 0;
}

function incrementUsage(studentId) {
  const key = usageCacheKey(studentId);
  const next = getUsageCount(studentId) + 1;
  cacheSet(key, next, 48 * 3600);
  return next;
}

function getBuddyStatus(studentId) {
  const used = getUsageCount(studentId);
  const warn = getWarningState(studentId);
  return {
    configured: isClaudeConfigured(),
    limit: DAILY_LIMIT,
    used: used,
    remaining: Math.max(0, DAILY_LIMIT - used),
    dateKey: pacificDateKey(),
    abuseLocked: !!warn.locked,
    abuseStrikes: warn.strikes,
    abuseStrikeLimit: warn.limit,
    warningStrikes: warn.strikes,
    warningLimit: warn.limit,
    freezeActive: !!warn.freezeActive,
    freezeRemainingSec: warn.freezeRemainingSec || 0,
    softFreezeCount: warn.softFreezeCount || 0,
    softFreezeLimit: warn.softFreezeLimit || 3,
    chatRevision: getBuddyChatRevision(studentId)
  };
}

function refillBuddyUsage(studentId) {
  const sid = String(studentId || '').trim();
  if (!sid) throw new Error('studentId is required.');
  cacheDelete(usageCacheKey(sid));
  return getBuddyStatus(sid);
}

async function listBuddyUsageForClass(classId) {
  const students = await getEnrolledStudents(classId);
  const dateKey = pacificDateKey();
  const rows = students.map(function(s) {
    const status = getBuddyStatus(s.id);
    return {
      studentId: String(s.id),
      name: s.name || String(s.id),
      limit: status.limit,
      used: status.used,
      remaining: status.remaining
    };
  });
  rows.sort(function(a, b) {
    if (a.remaining !== b.remaining) return a.remaining - b.remaining;
    return String(a.name).localeCompare(String(b.name));
  });
  return {
    classId: String(classId),
    dateKey: dateKey,
    limit: DAILY_LIMIT,
    students: rows
  };
}

async function refillBuddyUsageForClass(classId) {
  const students = await getEnrolledStudents(classId);
  students.forEach(function(s) {
    cacheDelete(usageCacheKey(s.id));
  });
  return listBuddyUsageForClass(classId);
}

async function listBuddyMonitorRoster() {
  const { getInitialData } = require('./initialService');
  const initial = await getInitialData().catch(function() {
    return { classes: [] };
  });
  const classes = (initial && initial.classes) || [];
  const dateKey = pacificDateKey();
  const rows = [];

  for (let i = 0; i < classes.length; i++) {
    const cls = classes[i];
    const classId = String(cls.id);
    const className = cls.name || classId;
    const students = await getEnrolledStudents(classId).catch(function() {
      return [];
    });
    students.forEach(function(s) {
      const status = getBuddyStatus(s.id);
      const warn = getWarningState(s.id);
      rows.push({
        studentId: String(s.id),
        name: s.name || String(s.id),
        classId: classId,
        className: className,
        limit: status.limit,
        used: status.used,
        remaining: status.remaining,
        locked: !!warn.locked,
        strikes: warn.strikes || 0,
        strikeLimit: warn.limit || 3
      });
    });
  }

  rows.sort(function(a, b) {
    if (!!a.locked !== !!b.locked) return a.locked ? -1 : 1;
    if (a.remaining !== b.remaining) return a.remaining - b.remaining;
    const byClass = String(a.className).localeCompare(String(b.className));
    if (byClass) return byClass;
    return String(a.name).localeCompare(String(b.name));
  });

  return {
    dateKey: dateKey,
    limit: DAILY_LIMIT,
    students: rows
  };
}

async function prepareBuddyRequest(studentId, classId, prompt, history) {
  if (!isClaudeConfigured()) {
    throw new Error('Virtual Mr. Park is not available right now.');
  }

  const used = getUsageCount(studentId);
  if (used >= DAILY_LIMIT) {
    throw new Error(
      'You have used all ' + DAILY_LIMIT + ' Virtual Mr. Park messages for today. Try again tomorrow!'
    );
  }

  const text = String(prompt || '').trim();
  if (!text) throw new Error('Type a message first.');
  if (text.length > MAX_PROMPT) {
    throw new Error('Message is too long (max ' + MAX_PROMPT + ' characters).');
  }

  const trimmedHistory = Array.isArray(history)
    ? history.slice(-(isEssaySession(text, history) ? BUDDY_ESSAY_HISTORY_MAX : BUDDY_HISTORY_MAX))
    : [];

  const studentFirstName = await resolveStudentFirstName(studentId, classId);
  const model = pickBuddyModel(text, trimmedHistory);
  const cleanHistory = stripAbuseGuardFromHistory(trimmedHistory).map(function(m) {
    if (!m) return m;
    const role = String(m.role || '');
    const raw = m.text != null ? m.text : m.content;
    if (role !== 'assistant') return m;
    return Object.assign({}, m, { text: sanitizeBuddyReply(raw) });
  }).filter(function(m) {
    return !!(m && String((m.text != null ? m.text : m.content) || '').trim());
  });
  return {
    text: text,
    trimmedHistory: cleanHistory,
    aiOptions: buddyAiOptions(model, text, cleanHistory, studentFirstName),
    abuseLocked: isBuddyAbuseLocked(studentId)
  };
}

function prepareTeacherBuddyRequest(prompt, history) {
  if (!isClaudeConfigured()) {
    throw new Error('Virtual Mr. Park is not available right now.');
  }
  const text = String(prompt || '').trim();
  if (!text) throw new Error('Type a message first.');
  if (text.length > MAX_PROMPT) {
    throw new Error('Message is too long (max ' + MAX_PROMPT + ' characters).');
  }
  const trimmedHistory = Array.isArray(history)
    ? history.slice(-(isEssaySession(text, history) ? BUDDY_ESSAY_HISTORY_MAX : BUDDY_HISTORY_MAX))
    : [];
  const model = pickBuddyModel(text, trimmedHistory);
  return {
    text: text,
    trimmedHistory: trimmedHistory,
    aiOptions: teacherBuddyAiOptions(model, text, trimmedHistory)
  };
}

async function askEnglishBuddy(studentId, classId, prompt, history) {
  const prep = await prepareBuddyRequest(studentId, classId, prompt, history);

  const inspection = await inspectIncomingBuddyMessage(
    studentId,
    classId,
    prep.trimmedHistory,
    prep.text
  ).catch(function(err) {
    console.error('inspectIncomingBuddyMessage', err.message || err);
    return { flagged: false, immediate: false };
  });

  if (inspection && inspection.immediate) {
    const answer = String(inspection.aiReply || ABUSE_AI_REPLY).trim();
    recordBuddyExchange(studentId, classId, prep.text, answer).catch(function(err) {
      console.error('recordBuddyExchange abuse', err.message || err);
    });
    const alreadyLocked = !!inspection.locked && !inspection.flag;
    const newUsed = alreadyLocked ? getUsageCount(studentId) : incrementUsage(studentId);
    const warn = getWarningState(studentId);
    return {
      answer: answer,
      model: 'abuse-guard',
      abuseBlocked: true,
      abuseLocked: !!inspection.locked || warn.locked,
      abuseStrikes: warn.strikes,
      warningStrikes: warn.strikes,
      warningLimit: warn.limit,
      freezeActive: !!(inspection.freezeActive || warn.freezeActive),
      freezeRemainingSec:
        inspection.freezeRemainingSec != null
          ? inspection.freezeRemainingSec
          : warn.freezeRemainingSec || 0,
      softFreezeCount: warn.softFreezeCount || 0,
      softFreezeLimit: warn.softFreezeLimit || 3,
      abuseType: inspection.flag && inspection.flag.abuseType,
      limit: DAILY_LIMIT,
      used: newUsed,
      remaining: Math.max(0, DAILY_LIMIT - newUsed)
    };
  }

  const coachHints = mergeBuddyCoachHints(inspection, prep.trimmedHistory, prep.text);
  if (coachHints.coachingNudge) {
    prep.aiOptions = Object.assign({}, prep.aiOptions, {
      systemInstruction: appendInternalCoachNote(
        prep.aiOptions.systemInstruction,
        coachHints.coachingNudge
      )
    });
  }

  const result = await askClaude(
    prep.text,
    prep.trimmedHistory,
    prep.aiOptions
  );

  if (!result.ok) {
    throw new Error(result.error || formatBuddyAiError('Could not get a response.'));
  }

  const answer = repairBuddyReply(
    inspection,
    prep.text,
    sanitizeBuddyReply(result.answer || ''),
    prep.trimmedHistory
  );
  if (answer) {
    if (!(inspection && inspection.flagged)) {
      recordBuddyExchangeAndAbuse(studentId, classId, prep.trimmedHistory, prep.text, answer);
    } else {
      recordBuddyExchange(studentId, classId, prep.text, answer).catch(function(err) {
        console.error('recordBuddyExchange', err.message || err);
      });
    }
  }

  const newUsed = incrementUsage(studentId);
  const warn = getWarningState(studentId);
  return {
    answer: answer,
    model: result.model,
    limit: DAILY_LIMIT,
    used: newUsed,
    remaining: Math.max(0, DAILY_LIMIT - newUsed),
    abuseLocked: warn.locked,
    abuseStrikes: warn.strikes,
    warningStrikes: warn.strikes,
    warningLimit: warn.limit,
    freezeActive: !!warn.freezeActive,
    freezeRemainingSec: warn.freezeRemainingSec || 0,
    softFreezeCount: warn.softFreezeCount || 0,
    softFreezeLimit: warn.softFreezeLimit || 3
  };
}

async function streamEnglishBuddy(res, studentId, classId, prompt, history) {
  const prep = await prepareBuddyRequest(studentId, classId, prompt, history);

  const inspection = await inspectIncomingBuddyMessage(
    studentId,
    classId,
    prep.trimmedHistory,
    prep.text
  ).catch(function(err) {
    console.error('inspectIncomingBuddyMessage', err.message || err);
    return { flagged: false, immediate: false };
  });

  if (inspection && inspection.immediate) {
    const answer = String(inspection.aiReply || ABUSE_AI_REPLY).trim();
    recordBuddyExchange(studentId, classId, prep.text, answer).catch(function(err) {
      console.error('recordBuddyExchange abuse', err.message || err);
    });
    const alreadyLocked = !!inspection.locked && !inspection.flag;
    const newUsed = alreadyLocked ? getUsageCount(studentId) : incrementUsage(studentId);
    const warnLock = getWarningState(studentId);
    await sendCannedBuddyStream(res, answer, {
      limit: DAILY_LIMIT,
      used: newUsed,
      remaining: Math.max(0, DAILY_LIMIT - newUsed),
      abuseBlocked: true,
      abuseLocked: !!inspection.locked || warnLock.locked,
      abuseStrikes: warnLock.strikes,
      warningStrikes: warnLock.strikes,
      warningLimit: warnLock.limit,
      freezeActive: !!(inspection.freezeActive || warnLock.freezeActive),
      freezeRemainingSec:
        inspection.freezeRemainingSec != null
          ? inspection.freezeRemainingSec
          : warnLock.freezeRemainingSec || 0,
      softFreezeCount: warnLock.softFreezeCount || 0,
      softFreezeLimit: warnLock.softFreezeLimit || 3,
      abuseType: inspection.flag && inspection.flag.abuseType
    });
    return;
  }

  const coachHints = mergeBuddyCoachHints(inspection, prep.trimmedHistory, prep.text);
  if (coachHints.coachingNudge || coachHints.stepAdvance) {
    prep.aiOptions = Object.assign({}, prep.aiOptions, {
      systemInstruction: appendInternalCoachNote(
        prep.aiOptions.systemInstruction,
        coachHints.coachingNudge
      )
    });
  } else if (!isEssaySession(prep.text, prep.trimmedHistory)) {
    prep.aiOptions = Object.assign({}, prep.aiOptions, {
      systemInstruction: appendInternalCoachNote(
        prep.aiOptions.systemInstruction,
        'English only (no Hangul). Casual chat, Word Help, Sound Native, and educational questions are fine — do not force an essay unless they ask.'
      )
    });
  }

  // Non-stream + sanitize: guarantees no Korean tokens reach the student mid-SSE
  const result = await askClaude(prep.text, prep.trimmedHistory, prep.aiOptions);
  if (!result.ok) {
    throw new Error(result.error || formatBuddyAiError('Could not get a response.'));
  }
  const answer = repairBuddyReply(
    inspection,
    prep.text,
    sanitizeBuddyReply(result.answer || ''),
    prep.trimmedHistory
  );
  if (answer) {
    if (!(inspection && inspection.flagged)) {
      recordBuddyExchangeAndAbuse(studentId, classId, prep.trimmedHistory, prep.text, answer);
    } else {
      recordBuddyExchange(studentId, classId, prep.text, answer).catch(function(err) {
        console.error('recordBuddyExchange', err.message || err);
      });
    }
  }
  const newUsed = incrementUsage(studentId);
  const warnDone = getWarningState(studentId);
  await sendCannedBuddyStream(res, answer, {
    limit: DAILY_LIMIT,
    used: newUsed,
    remaining: Math.max(0, DAILY_LIMIT - newUsed),
    model: result.model,
    abuseBlocked: false,
    abuseLocked: warnDone.locked,
    abuseStrikes: warnDone.strikes,
    warningStrikes: warnDone.strikes,
    warningLimit: warnDone.limit,
    freezeActive: !!warnDone.freezeActive,
    freezeRemainingSec: warnDone.freezeRemainingSec || 0,
    softFreezeCount: warnDone.softFreezeCount || 0,
    softFreezeLimit: warnDone.softFreezeLimit || 3
  });
}

async function streamTeacherVirtualMrPark(res, prompt, history) {
  const prep = prepareTeacherBuddyRequest(prompt, history);
  await streamAskClaude(res, prep.text, prep.trimmedHistory, Object.assign({}, prep.aiOptions, {
    onComplete: function(meta) {
      const answer = meta && meta.answer ? String(meta.answer).trim() : '';
      if (answer) {
        recordBuddyExchange(TEACHER_BUDDY_ID, TEACHER_BUDDY_CLASS, prep.text, answer).catch(function(err) {
          console.error('recordBuddyExchange teacher', err.message || err);
        });
      }
      return { unlimited: true };
    }
  }));
}

function getTeacherBuddyStatus() {
  return {
    configured: isClaudeConfigured(),
    unlimited: true
  };
}

module.exports = {
  DAILY_LIMIT,
  TEACHER_BUDDY_ID,
  TEACHER_BUDDY_CLASS,
  getBuddyStatus,
  getTeacherBuddyStatus,
  listBuddyUsageForClass,
  listBuddyMonitorRoster,
  refillBuddyUsage,
  refillBuddyUsageForClass,
  askEnglishBuddy,
  streamEnglishBuddy,
  streamTeacherVirtualMrPark,
  preferredFirstName
};
