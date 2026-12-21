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
const NOTES = () => table('sat_review_notes');
const REUSE_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRESET_DAYS = { '14d': 14, '28d': 28, '56d': 56 };
const PRESET_KO = { '14d': '최근 2주', '28d': '최근 4주', '56d': '최근 8주', all: '전체 기간' };
const PRESET_EN = { '14d': 'the last 2 weeks', '28d': 'the last 4 weeks', '56d': 'the last 8 weeks', all: 'all practice so far' };

const EXTRA_KO = {
  'Craft and Structure': '하루 네 문장만 보기를 가리고, 빈칸에 들어갈 뜻을 먼저 말해 본 뒤 사전을 보게 하세요.',
  'Information and Ideas': '짧은 글에서 질문이 묻는 문장 하나에 밑줄을 긋는 연습을 네 개만 하게 하세요.',
  'Standard English Conventions': '한 문장을 주어와 동사, 대명사, 구두점 순서로 세 번 나눠 읽게 하세요. 하루 여섯 문장이면 됩니다.',
  'Expression of Ideas': '그 문장이 글에서 하는 일(덧붙이기, 대조, 마무리)을 먼저 적고, 그 일만 하는 문장을 고르게 하세요.',
  Algebra: '식을 풀기 전에 관계를 한 줄로 적게 하세요. 막히면 보기를 원래 식에 넣어 보게 하세요.',
  'Advanced Math': '일차식인지, 이차식인지, 지수식인지 먼저 적고, 그 모양으로 바꾼 뒤 묻는 값만 읽게 하세요.',
  'Problem-Solving and Data Analysis': '표나 그래프의 단위를 먼저 읽고, 계산하기 전에 답이 대략 얼마인지 말하게 하세요.',
  'Geometry and Trigonometry': '주어진 길이를 그림에 적고, 묻는 것을 표시한 다음에 공식을 쓰게 하세요.'
};

const STUDY_HINTS = {
  'Craft and Structure': 'Read the sentence with the blank (or the quoted word) first. Predict a meaning before you look at the choices, then eliminate words that shift tone or precision.',
  'Information and Ideas': 'Underline the claim the question actually asks for. Match it to one sentence in the passage; if two choices both “sound true,” pick the one the passage states.',
  'Standard English Conventions': 'Read the whole sentence, not just the underlined bit. Check subject–verb, pronoun, and punctuation as three separate passes.',
  'Expression of Ideas': 'Ask what the sentence is doing in the paragraph (add, contrast, conclude). Keep the choice that serves that job with the fewest extra words.',
  Algebra: 'Write the relationship before you compute. Isolate the target variable; plug a choice back in if the algebra stalls.',
  'Advanced Math': 'Name the form (linear, quadratic, exponential). Rewrite to that form, then read what the question wants — intercept, rate, or solution.',
  'Problem-Solving and Data Analysis': 'Read the units on the table or graph first. Estimate a reasonable size, then compute. Set aside choices that ignore the unit or the sample.',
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

function seoulDay(ms) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(ms));
}

function seoulStart(ms) {
  return Date.parse(seoulDay(ms) + 'T00:00:00+09:00');
}

/** Inclusive KST dates. `toMs` is the exclusive end. Comparison is the window just before. */
function resolvePeriod(input, now) {
  const o = input || {};
  const clock = now == null ? Date.now() : new Date(now).getTime();
  const raw = String(o.preset || '28d');
  const name = PRESET_DAYS[raw] || raw === 'all' || raw === 'custom' ? raw : '28d';
  if (name === 'all') {
    return {
      preset: 'all', from: null, to: null, fromMs: null, toMs: null, compareFromMs: null,
      label: PRESET_KO.all, labelEn: PRESET_EN.all,
      compareLabel: '앞선 절반', compareLabelEn: 'the earlier half',
      key: 'all'
    };
  }
  if (name === 'custom') {
    const fromMs = Date.parse(String(o.from || '') + 'T00:00:00+09:00');
    const toDay = Date.parse(String(o.to || '') + 'T00:00:00+09:00');
    if (!isFinite(fromMs) || !isFinite(toDay) || toDay < fromMs) {
      throw httpError(400, '기간의 시작과 끝을 확인해 주세요.');
    }
    const toMs = toDay + DAY_MS;
    if (toMs - fromMs > 400 * DAY_MS) throw httpError(400, '기간은 400일 안으로 잡아 주세요.');
    const from = seoulDay(fromMs);
    const to = seoulDay(toDay);
    return {
      preset: 'custom', from: from, to: to, fromMs: fromMs, toMs: toMs, compareFromMs: fromMs - (toMs - fromMs),
      label: from + ' ~ ' + to, labelEn: from + ' to ' + to,
      compareLabel: '바로 이전 같은 길이', compareLabelEn: 'the previous window of the same length',
      key: 'custom|' + from + '|' + to
    };
  }
  const days = PRESET_DAYS[name];
  const toMs = seoulStart(clock) + DAY_MS;
  const fromMs = toMs - days * DAY_MS;
  const from = seoulDay(fromMs);
  const to = seoulDay(toMs - DAY_MS);
  const weeks = days / 7;
  return {
    preset: name, from: from, to: to, fromMs: fromMs, toMs: toMs, compareFromMs: fromMs - days * DAY_MS,
    label: PRESET_KO[name], labelEn: PRESET_EN[name],
    compareLabel: '그 이전 ' + weeks + '주', compareLabelEn: 'the previous ' + weeks + ' weeks',
    key: name + '|' + from + '|' + to
  };
}

function publicPeriod(period) {
  return {
    preset: period.preset,
    from: period.from,
    to: period.to,
    key: period.key,
    label: period.label,
    labelEn: period.labelEn,
    compareLabel: period.compareLabel,
    compareLabelEn: period.compareLabelEn
  };
}

function elimCount(value) {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch (e) { return 0; }
  }
  return 0;
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function skillKey(row) {
  return [row.section || '', row.domain || '', row.skill || ''].join('|');
}

function summarize(rows) {
  const skills = new Map();
  const domains = new Map();
  const sessions = new Set();
  const repeats = new Map();
  const times = [];
  let asked = 0;
  let correct = 0;
  let blank = 0;
  let marked = 0;
  let rushedWrong = 0;
  let slowItems = 0;
  (rows || []).forEach((row) => {
    asked++;
    const ok = !!row.is_correct;
    if (ok) correct++;
    if (row.session_id) sessions.add(row.session_id);
    const sec = Math.max(0, Math.round((Number(row.time_ms) || 0) / 1000));
    if (sec) times.push(sec);
    const answered = String(row.answer || '').trim() !== '';
    if (!answered) blank++;
    if (row.marked) marked++;
    const slow = sec >= 120;
    const rushWrong = !ok && answered && sec > 0 && sec < 25;
    if (slow) slowItems++;
    if (rushWrong) rushedWrong++;
    const elim = elimCount(row.eliminated);
    const key = skillKey(row);
    const g = skills.get(key) || {
      section: row.section || '', domain: row.domain || '', skill: row.skill || '',
      asked: 0, correct: 0, easyWrong: 0, hardWrong: 0, times: [],
      slowN: 0, rushWrongN: 0, blankN: 0, markedN: 0, markedWrongN: 0, elimHesitateN: 0
    };
    g.asked++;
    if (ok) g.correct++;
    else if (row.difficulty === 'easy') g.easyWrong++;
    else if (row.difficulty === 'hard') g.hardWrong++;
    if (sec) g.times.push(sec);
    if (slow) g.slowN++;
    if (rushWrong) g.rushWrongN++;
    if (!answered) g.blankN++;
    if (row.marked) g.markedN++;
    if (row.marked && !ok) g.markedWrongN++;
    if (elim >= 2 && !ok) g.elimHesitateN++;
    skills.set(key, g);
    if (!ok && row.question_id) {
      const hit = repeats.get(row.question_id) || {
        section: row.section, domain: row.domain, skill: row.skill, difficulty: row.difficulty, n: 0
      };
      hit.n++;
      repeats.set(row.question_id, hit);
    }
    const dk = (row.section || '') + '|' + (row.domain || '');
    const d = domains.get(dk) || { section: row.section, domain: row.domain, asked: 0, correct: 0 };
    d.asked++;
    if (ok) d.correct++;
    domains.set(dk, d);
  });
  const repeated = Array.from(repeats.values()).filter((x) => x.n >= 2);
  const repeatBySkill = new Map();
  repeated.forEach((x) => {
    const key = skillKey(x);
    repeatBySkill.set(key, (repeatBySkill.get(key) || 0) + 1);
  });
  const skillList = Array.from(skills.values()).map((g) => ({
    section: g.section,
    domain: g.domain,
    skill: g.skill,
    asked: g.asked,
    correct: g.correct,
    percent: rate(g.correct, g.asked),
    missRate: rate(g.asked - g.correct, g.asked),
    easyWrong: g.easyWrong,
    hardWrong: g.hardWrong,
    medianSec: median(g.times),
    slowN: g.slowN,
    rushWrongN: g.rushWrongN,
    blankN: g.blankN,
    markedN: g.markedN,
    markedWrongN: g.markedWrongN,
    elimHesitateN: g.elimHesitateN,
    repeatN: repeatBySkill.get(skillKey(g)) || 0
  })).sort((a, b) => (a.percent - b.percent) || (b.asked - a.asked));
  return {
    asked: asked,
    correct: correct,
    percent: rate(correct, asked),
    skills: skillList,
    domains: Array.from(domains.values()).map((d) => Object.assign(d, { percent: rate(d.correct, d.asked) })),
    snapshot: {
      sessions: sessions.size,
      asked: asked,
      correct: correct,
      percent: rate(correct, asked),
      medianSec: median(times),
      blankRate: rate(blank, asked) || 0,
      markedRate: rate(marked, asked) || 0,
      rushedWrong: rushedWrong,
      slowItems: slowItems,
      blank: blank,
      marked: marked
    },
    repeated: repeated.sort((a, b) => b.n - a.n).slice(0, 6).map((x) => ({
      skill: x.skill, domain: x.domain, section: x.section, difficulty: x.difficulty, times: x.n
    }))
  };
}

function movementBetween(current, previous) {
  const prev = new Map((previous || []).map((s) => [skillKey(s), s]));
  const overcome = [];
  const stillWeak = [];
  const improved = [];
  const newWeak = [];
  (current || []).forEach((s) => {
    const before = prev.get(skillKey(s));
    if (!before || before.asked < 3 || s.asked < 3 || s.percent == null || before.percent == null) return;
    if (before.percent < 70 && s.percent >= 80) {
      overcome.push({
        skill: s.skill, domain: s.domain, section: s.section,
        percent: s.percent, previousPercent: before.percent, asked: s.asked
      });
    } else if (s.percent < 75 && before.percent < 75) {
      stillWeak.push({ skill: s.skill, percent: s.percent, previousPercent: before.percent });
    } else if (s.percent - before.percent >= 15 && s.percent < 80) {
      improved.push({ skill: s.skill, percent: s.percent, previousPercent: before.percent });
    }
  });
  (current || []).forEach((s) => {
    if (s.asked < 3 || s.percent == null || s.percent >= 70) return;
    const before = prev.get(skillKey(s));
    if (!before || before.asked < 3 || before.percent == null || before.percent >= 75) {
      newWeak.push({ skill: s.skill, percent: s.percent, previousPercent: before ? before.percent : null });
    }
  });
  return { overcome: overcome, stillWeak: stillWeak, improved: improved, newWeak: newWeak };
}

function splitAnswerRows(rows, period) {
  const current = [];
  const previous = [];
  if (period.preset === 'all') {
    const stamped = (rows || []).filter((row) => row.completed_at);
    const times = stamped.map((row) => new Date(row.completed_at).getTime()).sort((a, b) => a - b);
    const mid = times.length ? times[Math.floor(times.length / 2)] : 0;
    stamped.forEach((row) => {
      if (new Date(row.completed_at).getTime() >= mid) current.push(row);
      else previous.push(row);
    });
    return { current: current, previous: previous, all: stamped };
  }
  (rows || []).forEach((row) => {
    const t = row.completed_at ? new Date(row.completed_at).getTime() : 0;
    if (t >= period.fromMs && t < period.toMs) current.push(row);
    else if (t >= period.compareFromMs && t < period.fromMs) previous.push(row);
  });
  return { current: current, previous: previous, all: current };
}

async function gatherProfile(studentId, periodInput, now) {
  const period = resolvePeriod(periodInput, now);
  const params = [String(studentId)];
  let where = "s.student_id = $1 AND s.step = 'done' AND NOT s.is_preview";
  if (period.preset !== 'all') {
    params.push(new Date(period.compareFromMs));
    where += ' AND s.completed_at >= $' + params.length;
    params.push(new Date(period.toMs));
    where += ' AND s.completed_at < $' + params.length;
  }
  const r = await query(
    'SELECT q.section, q.domain, q.skill, q.difficulty, a.is_correct, a.answer, a.time_ms, a.marked, a.eliminated,' +
      ' a.question_id, s.id AS session_id, COALESCE(s.kind, \'exam\') AS kind, s.completed_at' +
      ' FROM ' + ANS() + ' a JOIN ' + SESS() + ' s ON s.id = a.session_id JOIN ' + Q() + ' q ON q.id = a.question_id' +
      ' WHERE ' + where +
      ' ORDER BY s.completed_at DESC NULLS LAST LIMIT 4000',
    params
  );
  const split = splitAnswerRows(r.rows, period);
  const recent = summarize(split.current);
  const earlier = summarize(split.previous);
  const overall = summarize(period.preset === 'all' ? split.all : split.current);
  const useRecent = period.preset !== 'all' || recent.asked >= 8;
  const current = useRecent ? recent : overall;
  const view = Object.assign({}, publicPeriod(period));
  const capped = r.rows.length >= 4000;
  if (period.preset === 'all' && useRecent && recent.asked !== overall.asked) {
    view.label = capped ? '최근 4000문항 중 뒤쪽 절반' : '전체 기록 중 최근 절반';
    view.labelEn = capped ? 'the later half of the latest 4,000 answers' : 'the more recent half of all practice';
    view.compareLabel = capped ? '최근 4000문항의 앞쪽 절반' : '전체 기록의 앞선 절반';
    view.compareLabelEn = 'the earlier half';
  }
  let review = { open: 0, done: 0, total: 0 };
  try {
    const noteParams = [String(studentId)];
    let noteWhere = 'n.student_id = $1';
    if (period.preset !== 'all') {
      noteParams.push(new Date(period.fromMs));
      noteWhere += ' AND n.created_at >= $' + noteParams.length;
      noteParams.push(new Date(period.toMs));
      noteWhere += ' AND n.created_at < $' + noteParams.length;
    }
    const notes = await query(
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE n.stage = 'done')::int AS done" +
        ' FROM ' + NOTES() + ' n WHERE ' + noteWhere,
      noteParams
    );
    const row = notes.rows[0] || {};
    review = { total: row.total || 0, done: row.done || 0, open: (row.total || 0) - (row.done || 0) };
  } catch (e) { review = { open: 0, done: 0, total: 0 }; }
  return {
    asked: current.asked,
    correct: current.correct,
    percent: current.percent,
    skills: current.skills,
    domains: current.domains,
    previousSkills: useRecent ? earlier.skills : [],
    previousAsked: useRecent ? earlier.asked : 0,
    previousPercent: useRecent ? earlier.percent : null,
    snapshot: Object.assign({}, current.snapshot, {
      reviewOpen: review.open,
      reviewDone: review.done,
      overallAsked: overall.asked,
      overallPercent: overall.percent,
      capped: capped
    }),
    repeated: current.repeated,
    period: view
  };
}

function bandForSkill(row) {
  if (row.easyWrong >= 2 && row.percent < 60) return 'easy';
  if (row.percent >= 75) return 'hard';
  if (row.percent >= 50) return 'medium';
  return 'easy';
}

function evidenceKo(s) {
  const bits = [s.asked + '문항 중 ' + (s.correct == null ? '?' : s.correct) + '문항을 맞혔습니다(' + s.percent + '%).'];
  if (s.easyWrong) bits.push('쉬운 문항을 ' + s.easyWrong + '개 틀렸습니다.');
  if (s.medianSec != null) bits.push('한 문항에 보통 ' + s.medianSec + '초가 걸렸습니다.');
  if (s.slowN) bits.push('2분을 넘긴 문항이 ' + s.slowN + '개입니다.');
  if (s.rushWrongN) bits.push('25초 안에 틀린 문항이 ' + s.rushWrongN + '개입니다.');
  if (s.markedWrongN) bits.push('표시해 둔 뒤에도 틀린 문항이 ' + s.markedWrongN + '개입니다.');
  if (s.elimHesitateN) bits.push('보기를 둘 이상 지우고도 틀린 문항이 ' + s.elimHesitateN + '개입니다.');
  if (s.blankN) bits.push('답을 비운 문항이 ' + s.blankN + '개입니다.');
  if (s.repeatN) bits.push('같은 문항을 다시 틀린 문제가 ' + s.repeatN + '개 있습니다.');
  return bits.join(' ');
}

function patternKo(s) {
  const bits = [];
  if (s.easyWrong >= 2) bits.push('쉬운 문항에서도 틀립니다. 이 유형을 푸는 첫 단계가 아직 손에 익지 않았습니다.');
  if (s.rushWrongN >= 2) bits.push('질문이 무엇을 묻는지 다 읽기 전에 답을 고르는 경우가 있습니다.');
  if (s.slowN >= 2) bits.push('2분 넘게 걸린 문항이 있습니다. 어디서부터 풀지 망설이는 모습이 보입니다.');
  if (s.elimHesitateN >= 2) bits.push('보기를 지운 뒤에도 마지막에 남은 두 보기 중 무엇을 고를지 기준이 약합니다.');
  if (s.markedWrongN >= 2) bits.push('다시 보려고 표시한 문항도 틀립니다. 한 번 더 봐도 확신이 서지 않습니다.');
  if (s.blankN >= 2) bits.push('답을 비운 문항이 있습니다. 시간이 모자랐거나, 어떻게 시작할지 몰랐을 수 있습니다.');
  if (s.repeatN >= 1) bits.push('해설을 본 뒤에도 같은 실수가 남아 있습니다.');
  if (!bits.length) bits.push('한 번 맞힌 풀이를 다음 문항에도 쓰도록 연습하면 됩니다.');
  return bits.join(' ');
}

function patternEn(s) {
  if (s.rushWrongN >= 2) return 'Several wrong answers came in under 25 seconds, before the question was fully read.';
  if (s.slowN >= 2) return 'Several questions took more than two minutes. The student is unsure how to start.';
  if (s.easyWrong >= 2) return 'Easy questions are still missed, so the first step of this skill is not steady yet.';
  if (s.elimHesitateN >= 2) return 'The student crosses out two choices and still picks the wrong one.';
  if (s.markedWrongN >= 2) return 'Questions marked for a second look are still wrong.';
  if (s.repeatN >= 1) return 'The same question was missed again after the student had already seen it.';
  return s.skill + ' is ' + s.percent + '% on ' + s.asked + ' questions.';
}

function practiceKo(s) {
  if (s.rushWrongN >= 2) return '시간 제한 없이 8문항을 주세요. 보기를 보기 전에 질문이 무엇을 묻는지 한 줄로 적게 하고, 한 문항에 적어도 40초를 쓰게 하세요.';
  if (s.slowN >= 2) return '시간 제한 없이 8문항을 풀게 하고, 풀이 단계를 적게 하세요. 정답률이 70%를 넘은 뒤에만 문항당 75초로 6문항을 더 주세요.';
  if (s.easyWrong >= 2) return '쉬운 문항만 네 개를 연달아 맞힐 때까지 풀게 한 뒤, 보통 난이도를 섞으세요. 그때까지는 시간을 재지 마세요.';
  if (s.elimHesitateN >= 2) return '시간 제한 없이 8문항을 주세요. 보기 두 개를 지운 뒤, 남은 두 보기의 차이를 한 문장으로 적고 고르게 하세요.';
  if (s.repeatN >= 1) return '이미 틀린 문항을 다음 날 해설 없이 다시 풀게 하세요. 또 틀리면 그 유형만 새 문항 4개를 주세요.';
  return '시간 제한 없이 8문항을 주세요. 틀린 문항은 다음으로 넘어가기 전에 해설을 읽고, 왜 그 보기를 골랐는지 한 줄로 적게 하세요.';
}

function practiceEn(s) {
  if (s.rushWrongN >= 2) return 'Give 8 untimed questions. Before looking at the choices, the student writes what the question is asking and spends at least 40 seconds on each one.';
  if (s.slowN >= 2) return 'Give 8 untimed questions and have the student write down each step. Add 6 questions at 75 seconds each only after the score is at least 70%.';
  if (s.easyWrong >= 2) return 'Stay on easy questions until 4 in a row are correct, then mix in medium questions. Do not time this yet.';
  if (s.elimHesitateN >= 2) return 'On 8 untimed questions, cross out two choices and write how the last two differ before picking.';
  if (s.repeatN >= 1) return 'The next day, redo the missed questions with the explanation covered. If the same miss comes back, give 4 new questions of that skill.';
  return 'Give an untimed set of 8 questions. Read the explanation for every miss before moving on.';
}

function reportCardLine(s) {
  let bit = s.correct == null
    ? s.skill + ' is ' + s.percent + '% on ' + s.asked + ' questions'
    : s.skill + ': ' + s.correct + ' of ' + s.asked + ' questions correct (' + s.percent + '%)';
  if (s.slowN >= 2) bit += ', and ' + s.slowN + ' of those took more than two minutes';
  else if (s.rushWrongN >= 2) bit += ', with ' + s.rushWrongN + ' wrong answers in under 25 seconds';
  else if (s.easyWrong >= 2) bit += ', including ' + s.easyWrong + ' easy questions missed';
  else if (s.elimHesitateN >= 2) bit += '. Two choices were crossed out, and the answer was still wrong';
  return bit + '.';
}

function reportCardComment(profile, weak, movement) {
  const period = (profile.period && profile.period.labelEn) || 'recent practice';
  if (!profile.asked) {
    return 'During ' + period + ', this student did not finish a practice set, so there is not enough work yet for a comment. Give a short mixed set, then write the comment.';
  }
  let text = 'During ' + period + ', this student answered ' + profile.asked + ' practice questions and got ' + profile.percent + '% right.';
  const snap = profile.snapshot || {};
  if (snap.medianSec != null) text += ' A typical question took about ' + snap.medianSec + ' seconds.';
  if (weak[0]) {
    text += ' ' + reportCardLine(weak[0]) + ' ' + practiceEn(weak[0]);
  } else {
    text += ' No skill stands out as a current weakness. Next class, keep a mixed practice set going.';
  }
  if (movement.overcome[0]) {
    const won = movement.overcome[0];
    text += ' ' + won.skill + ' rose from ' + won.previousPercent + '% to ' + won.percent + '%, so it is no longer a current weakness.';
  }
  if (snap.rushedWrong >= 3 && !(weak[0] && weak[0].rushWrongN >= 2)) {
    text += ' ' + snap.rushedWrong + ' wrong answers came in under 25 seconds, so the student is choosing before reading the question.';
  }
  if (snap.slowItems >= 3 && !(weak[0] && weak[0].slowN >= 2)) {
    text += ' ' + snap.slowItems + ' questions took more than two minutes. The next set should show whether the student does not know the skill or is hesitating.';
  }
  return text;
}

function teacherSummaryKo(profile, weak, movement) {
  const label = (profile.period && profile.period.label) || '이 기간';
  if (!profile.asked) return label + ' 동안 끝낸 연습이 없습니다. 짧은 연습을 마친 뒤 다시 만들면 약점을 볼 수 있습니다.';
  const bits = [label + ' 동안 ' + profile.asked + '문항을 풀었고, 정답률은 ' + profile.percent + '%입니다.'];
  const snap = profile.snapshot || {};
  if (profile.period && profile.period.preset === 'all' && snap.overallAsked && snap.overallAsked !== profile.asked) {
    bits.push('전체 기록은 ' + snap.overallAsked + '문항이고, 정답률은 ' + snap.overallPercent + '%입니다.');
  }
  if (movement.overcome.length) {
    bits.push(movement.overcome.map((s) => s.skill + '는 ' + s.previousPercent + '%에서 ' + s.percent + '%로 올랐습니다').join('. ') + '. 지금은 약점으로 보지 않아도 됩니다.');
  }
  if (weak[0]) bits.push('점수를 올리려면 ' + weak.slice(0, 2).map((s) => s.skill).join(', ') + '부터 보면 됩니다.');
  if (snap.slowItems >= 3) bits.push('2분을 넘긴 문항이 ' + snap.slowItems + '개입니다. 모르는 문제와 알지만 망설이는 문제를 나눠서 연습해 주세요.');
  if (snap.rushedWrong >= 3) bits.push('25초 안에 틀린 문항이 ' + snap.rushedWrong + '개입니다. 질문을 다 읽기 전에 답을 고르는 습관이 있습니다.');
  if (snap.capped) bits.push('기록이 많아서 최근 4000문항만 봤습니다.');
  if (profile.asked < 12) bits.push('문항이 12개보다 적어, 이번 내용은 참고만 해 주세요.');
  return bits.join(' ');
}

function heuristicReport(profile) {
  const src = profile || { asked: 0, correct: 0, percent: null, skills: [], domains: [] };
  const skills = src.skills || [];
  const movement = movementBetween(skills, src.previousSkills);
  const overcomeSkills = new Set(movement.overcome.map((s) => s.skill));
  const enough = skills.filter((s) => s.asked >= 3 && !overcomeSkills.has(s.skill));
  const pool = enough.length ? enough : skills.filter((s) => s.asked >= 2 && !overcomeSkills.has(s.skill));
  const weak = pool.filter((s) => s.percent < 80).slice(0, 5);
  const strong = skills.filter((s) => s.asked >= 3 && s.percent >= 80).slice(-3).reverse();
  const newWeak = new Set(movement.newWeak.map((s) => s.skill));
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
    percent: s.percent,
    correct: s.correct,
    medianSec: s.medianSec == null ? null : s.medianSec,
    slowN: s.slowN || 0,
    rushWrongN: s.rushWrongN || 0,
    markedWrongN: s.markedWrongN || 0,
    elimHesitateN: s.elimHesitateN || 0,
    blankN: s.blankN || 0,
    repeatN: s.repeatN || 0,
    easyWrong: s.easyWrong || 0,
    fresh: newWeak.has(s.skill),
    evidenceKo: evidenceKo(s),
    diagnosis: patternEn(s),
    diagnosisKo: patternKo(s),
    howToStudy: STUDY_HINTS[s.domain] || 'Do a short mixed set of this skill, then retry the ones you missed.',
    howToPractice: practiceEn(s),
    howToPracticeKo: practiceKo(s),
    extraStudyKo: EXTRA_KO[s.domain] || '틀린 문항의 해설을 읽고, 다음 날 같은 유형 4문항을 다시 풀게 하세요.',
    reportCardLine: reportCardLine(s)
  }));
  const plan = [];
  if (weak[0]) {
    plan.push({ titleKo: weak[0].skill + ' 연습', minutes: 20, whatKo: practiceKo(weak[0]), whatEn: practiceEn(weak[0]) });
    plan.push({
      titleKo: '다음 날, 틀린 문항만',
      minutes: 10,
      whatKo: '어제 틀린 문항만 해설을 가리고 다시 풀게 하세요. 같은 실수를 하면 그 유형만 4문항을 더 주세요.',
      whatEn: 'The next day, redo only the missed questions with the explanation covered.'
    });
    if ((weak[0].slowN || 0) >= 2 || (weak[0].rushWrongN || 0) >= 2) {
      plan.push({
        titleKo: '시간 맞추기',
        minutes: 12,
        whatKo: weak[0].rushWrongN >= 2
          ? '한 문항에 적어도 40초를 쓰게 하세요. 보기를 보기 전에 질문이 무엇을 묻는지 한 줄로 적게 하세요.'
          : '정답률이 70%가 된 뒤에만 문항당 75초로 6문항을 풀게 하세요.',
        whatEn: weak[0].rushWrongN >= 2
          ? 'Spend at least 40 seconds on each question. Write what is being asked before looking at the choices.'
          : 'Only after the score is at least 70%, do 6 questions at 75 seconds each.'
      });
    }
  }
  const headline = !src.asked
    ? 'Finish a practice set, and this report will show what to work on.'
    : weak.length
      ? 'Practice ' + weak.slice(0, 2).map((s) => s.skill).join(' and ') + ' next.'
      : movement.overcome.length
        ? movement.overcome[0].skill + ' is better. Keep a mixed daily set going.'
        : 'The scores are even. Keep a mixed daily set going.';
  const headlineKo = !src.asked
    ? '이 기간에 끝낸 연습이 없습니다.'
    : weak.length
      ? '지금은 ' + weak.slice(0, 2).map((s) => s.skill).join(', ') + '부터 연습하면 점수가 오릅니다.'
      : movement.overcome.length
        ? movement.overcome[0].skill + '는 이번 기간에 좋아졌습니다. 섞어서 연습하면 됩니다.'
        : '크게 약한 유형은 없습니다. 섞어서 연습하면 됩니다.';
  return {
    period: src.period || null,
    snapshot: src.snapshot || null,
    movement: movement,
    repeated: src.repeated || [],
    headline: headline,
    headlineKo: headlineKo,
    teacherSummaryKo: teacherSummaryKo(src, weak, movement),
    strengths: strong.map((s) => ({
      skill: s.skill, domain: s.domain, section: s.section,
      note: s.percent + '% on ' + s.asked + ' items'
    })),
    weaknesses: weaknesses,
    recommendedSkills: recommendedSkills,
    practicePlan: plan,
    reportCardComment: reportCardComment(src, weak, movement),
    nextStep: recommendedSkills.length
      ? 'Do 8 untimed questions on the skills below, then read the explanations.'
      : 'Take a mixed set of 10 questions so the next report has more to go on.'
  };
}

function clip(value, max) {
  return String(value || '').trim().slice(0, max);
}

function sanitizePayload(raw, fallback) {
  const base = fallback || heuristicReport({ asked: 0, correct: 0, percent: null, skills: [], domains: [] });
  if (!raw || typeof raw !== 'object') return base;
  const known = new Map((base.weaknesses || []).map((w) => [w.skill, w]));
  const allowed = new Set(known.keys());
  const weaknesses = (Array.isArray(raw.weaknesses) ? raw.weaknesses : []).map((s) => {
    const skill = clip(s && s.skill, 120);
    const row = known.get(skill);
    if (!row) return null;
    return Object.assign({}, row, {
      diagnosis: clip(s.diagnosis, 400) || row.diagnosis,
      diagnosisKo: clip(s.diagnosisKo, 500) || row.diagnosisKo,
      howToStudy: clip(s.howToStudy, 400) || row.howToStudy,
      howToPractice: clip(s.howToPractice, 400) || row.howToPractice,
      howToPracticeKo: clip(s.howToPracticeKo, 500) || row.howToPracticeKo,
      extraStudyKo: clip(s.extraStudyKo, 400) || row.extraStudyKo,
      reportCardLine: clip(s.reportCardLine, 320) || row.reportCardLine
    });
  }).filter(Boolean);
  const recAllowed = new Set((base.recommendedSkills || []).map((s) => s.skill));
  const recommended = (Array.isArray(raw.recommendedSkills) ? raw.recommendedSkills : []).map((s) => {
    const skill = clip(s && s.skill, 120);
    if (!recAllowed.has(skill) && !allowed.has(skill)) return null;
    const baseSkill = (base.recommendedSkills || []).find((x) => x.skill === skill) || { section: 'rw', domain: '', band: 'mixed', count: 8 };
    return {
      section: baseSkill.section,
      skill: skill,
      domain: baseSkill.domain,
      band: ['easy', 'medium', 'hard', 'mixed'].indexOf(s && s.band) >= 0 ? s.band : baseSkill.band,
      count: Math.max(4, Math.min(12, Number(s && s.count) || baseSkill.count || 8))
    };
  }).filter(Boolean).slice(0, 3);
  const plan = (Array.isArray(raw.practicePlan) ? raw.practicePlan : []).slice(0, 4).map((step, i) => {
    const baseStep = (base.practicePlan || [])[i] || {};
    return {
      titleKo: clip(step && step.titleKo, 80) || baseStep.titleKo || '',
      minutes: Math.max(5, Math.min(40, Number(step && step.minutes) || baseStep.minutes || 15)),
      whatKo: clip(step && step.whatKo, 400) || baseStep.whatKo || '',
      whatEn: clip(step && step.whatEn, 400) || baseStep.whatEn || ''
    };
  }).filter((step) => step.whatKo || step.whatEn);
  return {
    period: base.period,
    snapshot: base.snapshot,
    movement: base.movement,
    repeated: base.repeated,
    headline: clip(raw.headline, 240) || base.headline,
    headlineKo: clip(raw.headlineKo, 240) || base.headlineKo,
    teacherSummaryKo: clip(raw.teacherSummaryKo, 800) || base.teacherSummaryKo,
    strengths: base.strengths,
    weaknesses: weaknesses.length ? weaknesses : base.weaknesses,
    recommendedSkills: recommended.length ? recommended : base.recommendedSkills,
    practicePlan: plan.length ? plan : base.practicePlan,
    reportCardComment: base.reportCardComment,
    nextStep: clip(raw.nextStep, 400) || base.nextStep
  };
}

async function tryAi(profile, fallback) {
  if (!isGeminiConfigured()) return null;
  const compact = {
    period: profile.period,
    overall: {
      asked: profile.asked,
      percent: profile.percent,
      previousAsked: profile.previousAsked || 0,
      previousPercent: profile.previousPercent
    },
    snapshot: profile.snapshot,
    movement: fallback.movement,
    repeated: profile.repeated,
    skills: (profile.skills || []).slice(0, 12).map((s) => ({
      section: s.section, domain: s.domain, skill: s.skill,
      asked: s.asked, percent: s.percent, easyWrong: s.easyWrong,
      medianSec: s.medianSec, slowN: s.slowN, rushWrongN: s.rushWrongN,
      markedWrongN: s.markedWrongN, elimHesitateN: s.elimHesitateN,
      blankN: s.blankN, repeatN: s.repeatN
    }))
  };
  const prompt = [
    'You are an SAT teacher at Salt Academy writing a practical note for a Korean high-school teacher and student.',
    'Daily practice is not a 400-1600 mock. Use only the numbers in the data. Do not invent skills, counts, or times.',
    'A skill in movement.overcome was weak before and is fine in this period. Do not list it as a current weakness.',
    'Say what the student is doing: rushing, taking more than two minutes, missing easy questions,',
    'crossing out choices and still missing, marking a question and still missing, or missing the same question again.',
    'Write Korean the way a teacher would say it out loud: short sentences and everyday words.',
    'Do not use 진단, 스킬, 중앙값, or clipped fragments such as "2분 초과 5".',
    'Write English in plain sentences a student or a report card can use.',
    'Return JSON only with keys:',
    'headline (one English sentence), headlineKo (one Korean sentence),',
    'teacherSummaryKo (3-5 Korean sentences a teacher can act on),',
    'weaknesses: only skills present in the data, with diagnosis, diagnosisKo, howToStudy, howToPractice, howToPracticeKo, extraStudyKo, reportCardLine.',
    'howToStudy is advice to the student. howToPracticeKo tells the teacher the exact next assignment. extraStudyKo is the short habit outside class.',
    'practicePlan: up to 3 steps with titleKo, minutes, whatKo, whatEn.',
    'recommendedSkills: at most 3 of the weakest current skills, with section, skill, domain, band, count 4-12.',
    'nextStep: one English sentence. Do not write a report-card paragraph; the app builds that from the numbers.',
    'Data:',
    JSON.stringify(compact)
  ].join('\n');
  try {
    const result = await askGemini(prompt, {
      responseMimeType: 'application/json',
      jsonThinking: 'off',
      maxOutputTokens: 2800,
      systemInstruction: 'Return valid JSON only. No markdown fences. Never invent statistics.'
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
  const period = resolvePeriod(o);
  const existing = await latest(studentId);
  const fresh = existing && (Date.now() - new Date(existing.created_at).getTime()) < REUSE_MS;
  const same = existing && existing.payload && existing.payload.period && existing.payload.period.key === period.key;
  if (o.role === 'student' && fresh && same) return { report: publicReport(existing), reused: true };
  if (fresh && same && !o.force) return { report: publicReport(existing), reused: true };

  const profile = await gatherProfile(studentId, o);
  const fallback = heuristicReport(profile);
  const ai = await tryAi(profile, fallback);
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
  heuristicReport,
  resolvePeriod,
  movementBetween
};
