'use strict';

/** SAT daily-learning reports: missed-item diagnosis plus a targeted practice CTA. */

const crypto = require('crypto');
const { query, table, isOpsDbEnabled } = require('../../db/pool');
const { askGemini, isGeminiConfigured } = require('../geminiService');
const satExam = require('./satExamService');

const REPORTS = () => table('sat_learning_reports');
const SESS = () => table('sat_sessions');
const ANS = () => table('sat_answers');
const Q = () => table('sat_questions');
const REUSE_MS = 24 * 60 * 60 * 1000;

const STUDY_HINTS = {
  'Craft and Structure': 'Read the sentence with the blank (or the quoted word) first. Predict a meaning before you look at the choices, then eliminate words that shift tone or precision.',
  'Information and Ideas': 'Underline the claim the question actually asks for. Match it to one sentence in the passage; if two choices both “sound true,” pick the one the passage states.',
  'Standard English Conventions': 'Read the whole sentence, not just the underlined bit. Check subject–verb, pronoun, and punctuation as three separate passes.',
  'Expression of Ideas': 'Ask what the sentence is doing in the paragraph (add, contrast, conclude). Keep the choice that serves that job with the fewest extra words.',
  Algebra: 'Write the relationship before you compute. Isolate the target variable; plug a choice back in if the algebra stalls.',
  'Advanced Math': 'Name the form (linear, quadratic, exponential). Rewrite to that form, then read what the question wants — intercept, rate, or solution.',
  'Problem-Solving and Data Analysis': 'Read the units on the table or graph first. Estimate a reasonable size, then compute; dump choices that ignore the unit or the sample.',
  'Geometry and Trigonometry': 'Sketch and label given measures. Mark what is asked. Use a triangle or circle identity only after the diagram is complete.'
};

function httpError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function requireDb() {
  if (!isOpsDbEnabled()) throw httpError(503, '데이터베이스가 연결되지 않아 학습 리포트를 쓸 수 없습니다.');
}

function newId() {
  return 'lr_' + crypto.randomBytes(8).toString('hex');
}

function parseJson(text) {
  const raw = String(text || '').trim();
  try { return JSON.parse(raw); } catch (e) { /* continue */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (e2) { /* continue */ }
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(raw.slice(s, e + 1)); } catch (e3) { /* continue */ }
  }
  return null;
}

function rate(correct, total) {
  return total ? Math.round((correct / total) * 100) : null;
}

async function gatherProfile(studentId) {
  const r = await query(
    'SELECT q.section, q.domain, q.skill, q.difficulty, a.is_correct, a.answer,' +
      ' COALESCE(s.kind, \'exam\') AS kind, s.completed_at' +
      ' FROM ' + ANS() + ' a JOIN ' + SESS() + ' s ON s.id = a.session_id JOIN ' + Q() + ' q ON q.id = a.question_id' +
      " WHERE s.student_id = $1 AND s.step = 'done' AND NOT s.is_preview" +
      ' ORDER BY s.completed_at DESC NULLS LAST LIMIT 2500',
    [String(studentId)]
  );
  const skills = new Map();
  const domains = new Map();
  let asked = 0;
  let correct = 0;
  r.rows.forEach((row) => {
    asked++;
    if (row.is_correct) correct++;
    const sk = row.section + '|' + row.domain + '|' + row.skill;
    const g = skills.get(sk) || {
      section: row.section, domain: row.domain, skill: row.skill,
      asked: 0, correct: 0, easyWrong: 0, hardWrong: 0
    };
    g.asked++;
    if (row.is_correct) g.correct++;
    else if (row.difficulty === 'easy') g.easyWrong++;
    else if (row.difficulty === 'hard') g.hardWrong++;
    skills.set(sk, g);
    const dk = row.section + '|' + row.domain;
    const d = domains.get(dk) || { section: row.section, domain: row.domain, asked: 0, correct: 0 };
    d.asked++;
    if (row.is_correct) d.correct++;
    domains.set(dk, d);
  });
  const skillList = Array.from(skills.values()).map((g) => Object.assign(g, {
    percent: rate(g.correct, g.asked),
    missRate: rate(g.asked - g.correct, g.asked)
  })).sort((a, b) => (a.percent - b.percent) || (b.asked - a.asked));
  return {
    asked: asked,
    correct: correct,
    percent: rate(correct, asked),
    skills: skillList,
    domains: Array.from(domains.values()).map((d) => Object.assign(d, { percent: rate(d.correct, d.asked) }))
  };
}

function bandForSkill(row) {
  if (row.easyWrong >= 2 && row.percent < 60) return 'easy';
  if (row.percent >= 75) return 'hard';
  if (row.percent >= 50) return 'medium';
  return 'easy';
}

function heuristicReport(profile) {
  const enough = profile.skills.filter((s) => s.asked >= 3);
  const pool = enough.length ? enough : profile.skills.filter((s) => s.asked >= 2);
  const weak = pool.filter((s) => s.percent < 80).slice(0, 5);
  const strong = profile.skills.filter((s) => s.asked >= 3 && s.percent >= 80).slice(-3).reverse();
  const recommendedSkills = weak.slice(0, 3).map((s) => ({
    section: s.section,
    skill: s.skill,
    domain: s.domain,
    band: bandForSkill(s),
    count: 8
  }));
  const weaknesses = weak.map((s) => ({
    skill: s.skill,
    domain: s.domain,
    section: s.section,
    missRate: s.missRate,
    attempts: s.asked,
    diagnosis: s.percent + '% correct across ' + s.asked + ' items in ' + s.skill + '.',
    howToStudy: STUDY_HINTS[s.domain] || 'Do a short mixed set of this skill, then retry the ones you missed.'
  }));
  const headline = !profile.asked
    ? 'Finish a practice set so we can see what to work on.'
    : weak.length
      ? 'Focus next on ' + weak.slice(0, 2).map((s) => s.skill).join(' and ') + '.'
      : 'Accuracy looks even — keep a mixed daily set going.';
  return {
    headline: headline,
    strengths: strong.map((s) => ({
      skill: s.skill, domain: s.domain, section: s.section,
      note: s.percent + '% on ' + s.asked + ' items'
    })),
    weaknesses: weaknesses,
    recommendedSkills: recommendedSkills,
    nextStep: recommendedSkills.length
      ? 'Run an 8-question drill on the skills below, untimed, then check the explanations.'
      : 'Take a mixed 10-question practice set to gather more evidence.'
  };
}

function sanitizePayload(raw, fallback) {
  const base = fallback || heuristicReport({ asked: 0, correct: 0, percent: null, skills: [], domains: [] });
  if (!raw || typeof raw !== 'object') return base;
  const skills = Array.isArray(raw.recommendedSkills) ? raw.recommendedSkills : base.recommendedSkills;
  return {
    headline: String(raw.headline || base.headline).slice(0, 240),
    strengths: Array.isArray(raw.strengths) ? raw.strengths.slice(0, 5).map((s) => ({
      skill: String((s && s.skill) || '').slice(0, 120),
      domain: String((s && s.domain) || '').slice(0, 120),
      section: s && s.section === 'math' ? 'math' : 'rw',
      note: String((s && s.note) || '').slice(0, 240)
    })) : base.strengths,
    weaknesses: Array.isArray(raw.weaknesses) ? raw.weaknesses.slice(0, 6).map((s) => ({
      skill: String((s && s.skill) || '').slice(0, 120),
      domain: String((s && s.domain) || '').slice(0, 120),
      section: s && s.section === 'math' ? 'math' : 'rw',
      missRate: Number(s && s.missRate) || 0,
      attempts: Number(s && s.attempts) || 0,
      diagnosis: String((s && s.diagnosis) || '').slice(0, 400),
      howToStudy: String((s && s.howToStudy) || '').slice(0, 400)
    })) : base.weaknesses,
    recommendedSkills: skills.slice(0, 4).map((s) => ({
      section: s && s.section === 'math' ? 'math' : 'rw',
      skill: String((s && s.skill) || '').slice(0, 120),
      domain: String((s && s.domain) || '').slice(0, 120),
      band: ['easy', 'medium', 'hard', 'mixed'].indexOf(s && s.band) >= 0 ? s.band : 'mixed',
      count: Math.max(4, Math.min(12, Number(s && s.count) || 8))
    })).filter((s) => s.skill),
    nextStep: String(raw.nextStep || base.nextStep).slice(0, 400)
  };
}

async function tryAi(profile) {
  if (!isGeminiConfigured()) return null;
  const compact = {
    overall: { asked: profile.asked, percent: profile.percent },
    skills: profile.skills.slice(0, 24).map((s) => ({
      section: s.section, domain: s.domain, skill: s.skill,
      asked: s.asked, percent: s.percent, easyWrong: s.easyWrong
    }))
  };
  const prompt = [
    'You are an SAT tutor for Korean high-school students at Salt Academy.',
    'Write a short diagnostic from this answer history. Daily practice is NOT a 400–1600 mock.',
    'Return JSON only with keys: headline, strengths (skill, domain, section, note),',
    'weaknesses (skill, domain, section, missRate, attempts, diagnosis, howToStudy),',
    'recommendedSkills (section, skill, domain, band easy|medium|hard|mixed, count 4-12), nextStep.',
    'headline: one English sentence. howToStudy: one or two concrete sentences, English.',
    'Pick at most 3 recommendedSkills, the weakest with enough attempts.',
    'Data:',
    JSON.stringify(compact)
  ].join('\n');
  try {
    const result = await askGemini(prompt, {
      responseMimeType: 'application/json',
      jsonThinking: 'off',
      maxOutputTokens: 1600,
      systemInstruction: 'Return valid JSON only. No markdown fences.'
    });
    return parseJson(result && (result.text || result.answer));
  } catch (e) {
    console.warn('[sat-learn]', e && e.message);
    return null;
  }
}

function publicReport(row) {
  return {
    id: row.id,
    studentId: row.student_id,
    classId: row.class_id,
    source: row.source,
    generatedBy: row.generated_by,
    createdAt: row.created_at,
    payload: row.payload
  };
}

async function latest(studentId) {
  requireDb();
  const r = await query(
    'SELECT * FROM ' + REPORTS() + ' WHERE student_id = $1 ORDER BY created_at DESC LIMIT 1',
    [String(studentId)]
  );
  return r.rows[0] || null;
}

async function generateReport(studentId, opts) {
  requireDb();
  const o = opts || {};
  const existing = await latest(studentId);
  const fresh = existing && (Date.now() - new Date(existing.created_at).getTime()) < REUSE_MS;
  if (fresh && !o.force) return { report: publicReport(existing), reused: true };
  if (o.role === 'student' && fresh) return { report: publicReport(existing), reused: true };

  const profile = await gatherProfile(studentId);
  const fallback = heuristicReport(profile);
  const ai = await tryAi(profile);
  const payload = sanitizePayload(ai, fallback);
  const source = ai ? 'ai' : 'heuristic';
  const id = newId();
  await query(
    'INSERT INTO ' + REPORTS() + ' (id, student_id, class_id, generated_by, source, payload)' +
      ' VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
    [id, String(studentId), String(o.classId || ''), String(o.generatedBy || ''), source, JSON.stringify(payload)]
  );
  const row = (await query('SELECT * FROM ' + REPORTS() + ' WHERE id = $1', [id])).rows[0];
  return { report: publicReport(row), reused: false, profile: { asked: profile.asked, percent: profile.percent } };
}

async function getReport(id, studentId) {
  requireDb();
  const r = await query('SELECT * FROM ' + REPORTS() + ' WHERE id = $1', [String(id || '')]);
  if (!r.rows[0]) throw httpError(404, '리포트를 찾을 수 없습니다.');
  if (studentId && r.rows[0].student_id !== String(studentId)) throw httpError(403, '내 리포트가 아닙니다.');
  return publicReport(r.rows[0]);
}

async function startFromReport(user, reportId, input) {
  const row = await getReport(reportId, user.studentId);
  const skills = (row.payload && row.payload.recommendedSkills) || [];
  if (!skills.length) throw httpError(409, '이 리포트에는 추천 연습이 없습니다.');
  const scope = skills.some((s) => s.section === 'rw') && skills.some((s) => s.section === 'math')
    ? 'full'
    : (skills[0].section === 'math' ? 'math' : 'rw');
  return satExam.startSkillPractice(user, {
    skills: skills,
    scope: scope,
    band: (input && input.band) || skills[0].band || 'mixed',
    count: (input && input.count) || skills[0].count || 8,
    untimed: true
  });
}

async function assignFromReport(student, reportId, teacherKey, input) {
  requireDb();
  const row = await getReport(reportId, student.studentId);
  const skills = (row.payload && row.payload.recommendedSkills) || [];
  if (!skills.length) throw httpError(409, '이 리포트에는 추천 연습이 없습니다.');
  const scope = skills.some((s) => s.section === 'rw') && skills.some((s) => s.section === 'math')
    ? 'full'
    : (skills[0].section === 'math' ? 'math' : 'rw');
  return satExam.assignPractice({
    classId: student.classId || (input && input.classId),
    className: student.className || '',
    scope: scope,
    count: (input && input.count) || 8,
    untimed: true,
    dueAt: input && input.dueAt,
    groups: {
      mixed: [{ studentId: student.studentId, name: student.name || '' }]
    },
    skills: skills
  }, teacherKey);
}

module.exports = {
  generateReport,
  latest,
  getReport,
  startFromReport,
  assignFromReport,
  gatherProfile,
  heuristicReport
};
