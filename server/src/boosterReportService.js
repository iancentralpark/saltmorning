/**
 * Teacher Booster Report: English Booster activity for every enrolled student.
 * Weeks are Monday–Sunday in Asia/Seoul, the same week as the weekly XP league.
 * Months are calendar months in Asia/Seoul.
 */
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const { scopeVocabTenant, isHostTenant } = require('./vocabTenant');
const { mondayOfWeek } = require('./vocabEngagementService');
const { formatDateInTz } = require('./dateUtils');
const { TIMEZONE } = require('./config');

const PAGE = 1000;

function todayStr() {
  return formatDateInTz(new Date(), TIMEZONE || 'Asia/Seoul');
}

function ymdToUtc(ymd) {
  const parts = String(ymd || '').split('-').map(Number);
  return new Date(Date.UTC(parts[0], (parts[1] || 1) - 1, parts[2] || 1));
}

function addDaysYmd(ymd, days) {
  const dt = ymdToUtc(ymd);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((ymdToUtc(b) - ymdToUtc(a)) / 86400000);
}

/** Monday 00:00 Asia/Seoul as a UTC instant. Seoul is UTC+9 with no DST. */
function seoulDayStartIso(ymd) {
  return new Date(ymdToUtc(ymd).getTime() - 9 * 60 * 60 * 1000).toISOString();
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function monthStart(ymd) {
  return String(ymd).slice(0, 8) + '01';
}

function lastDayOfMonth(ymd) {
  const parts = String(ymd).split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1], 0));
  return dt.toISOString().slice(0, 10);
}

/** @returns {{ period: string, label: string, start: string, end: string }} */
function resolveReportPeriod(period, today) {
  const key = String(period || 'this-week');
  const thisWeek = mondayOfWeek(today);
  if (key === 'last-week') {
    const start = addDaysYmd(thisWeek, -7);
    return { period: 'last-week', label: 'Last week', start: start, end: addDaysYmd(start, 6) };
  }
  if (key === 'this-month') {
    return { period: 'this-month', label: 'This month', start: monthStart(today), end: lastDayOfMonth(today) };
  }
  if (key === 'last-month') {
    const end = addDaysYmd(monthStart(today), -1);
    return { period: 'last-month', label: 'Last month', start: monthStart(end), end: end };
  }
  return { period: 'this-week', label: 'This week', start: thisWeek, end: addDaysYmd(thisWeek, 6) };
}

function isBoosterDollarReason(reason) {
  const text = String(reason || '');
  return text.indexOf('Vocab daily quest') === 0 || text.indexOf('Reading Booster') === 0;
}

async function fetchAll(makeQuery) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await makeQuery().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const chunk = data || [];
    rows.push.apply(rows, chunk);
    if (chunk.length < PAGE) break;
  }
  return rows;
}

function chunkIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 80) out.push(ids.slice(i, i + 80));
  return out;
}

async function fetchForIds(ids, makeQuery) {
  const rows = [];
  const chunks = chunkIds(ids);
  for (let i = 0; i < chunks.length; i++) {
    const part = await fetchAll(function () { return makeQuery(chunks[i]); });
    rows.push.apply(rows, part);
  }
  return rows;
}

function bump(map, id, patch) {
  const key = String(id);
  if (!map[key]) map[key] = patch();
  return map[key];
}

/**
 * @param {{ classId?: string, period?: string }} [opts]
 */
async function getBoosterReport(opts) {
  if (!isSupabaseEnabled()) throw new Error('Booster Report requires Supabase.');
  if (!isHostTenant()) throw new Error('Booster Report is for Mr. Park students.');
  const db = getSupabase();
  const today = todayStr();
  const range = resolveReportPeriod(opts && opts.period, today);
  const weekKey = range.start;
  const weekEnd = range.end;
  const countThrough = weekEnd < today ? weekEnd : today;
  const daysElapsed = Math.max(1, daysBetween(weekKey, countThrough) + 1);
  const classId = opts && opts.classId ? String(opts.classId).trim() : '';
  const weekStartIso = seoulDayStartIso(weekKey);
  const weekEndIso = seoulDayStartIso(addDaysYmd(weekEnd, 1));

  const students = await fetchAll(function () {
    let q = db.from('students').select('id, name, class_id, status').eq('status', 'Enrolled').order('name');
    if (classId) q = q.eq('class_id', classId);
    return q;
  });
  const classes = await fetchAll(function () {
    return db.from('classes').select('id, name').order('name');
  });
  const className = {};
  classes.forEach(function (c) { className[String(c.id)] = String(c.name || c.id); });

  const ids = students.map(function (s) { return String(s.id); });
  const byId = {};
  students.forEach(function (s) {
    byId[String(s.id)] = {
      studentId: String(s.id),
      name: String(s.name || s.id),
      classId: String(s.class_id || ''),
      className: className[String(s.class_id)] || String(s.class_id || ''),
      weeklyXp: 0,
      totalSets: 0,
      vocabSets: 0,
      readingSets: 0,
      correct: 0,
      questions: 0,
      accuracy: null,
      dailyAverage: 0,
      dollars: 0,
      luckyDraws: 0,
      lastDone: null,
      daysAgo: null,
      activeDays: 0
    };
  });

  if (!ids.length) {
    return {
      period: range.period,
      periodLabel: range.label,
      weekKey: weekKey,
      weekEnd: weekEnd,
      today: today,
      daysElapsed: daysElapsed,
      classId: classId || null,
      classes: classes.map(function (c) { return { id: String(c.id), name: String(c.name || c.id) }; }),
      students: []
    };
  }

  const [states, dailies, vocabAttempts, readingAttempts, dollars] = await Promise.all([
    fetchForIds(ids, function (chunk) {
      return scopeVocabTenant(db.from('vocab_student_state')
        .select('student_id, weekly_xp, weekly_xp_week_key'))
        .in('student_id', chunk);
    }),
    fetchForIds(ids, function (chunk) {
      return db.from('vocab_daily_progress')
        .select('student_id, quest_date, sessions_completed, vocab_sets_completed, reading_sets_completed')
        .in('student_id', chunk)
        .gte('quest_date', weekKey)
        .lte('quest_date', weekEnd);
    }),
    fetchForIds(ids, function (chunk) {
      return scopeVocabTenant(db.from('vocab_test_attempts')
        .select('student_id, quest_date, correct_count, total_count'))
        .in('student_id', chunk)
        .gte('quest_date', weekKey)
        .lte('quest_date', weekEnd);
    }),
    fetchForIds(ids, function (chunk) {
      return scopeVocabTenant(db.from('reading_attempts')
        .select('student_id, quest_date, correct_count, total_count'))
        .in('student_id', chunk)
        .gte('quest_date', weekKey)
        .lte('quest_date', weekEnd);
    }),
    fetchForIds(ids, function (chunk) {
      return db.from('dollar_transactions')
        .select('student_id, amount, reason, created_at')
        .in('student_id', chunk)
        .gte('created_at', weekStartIso)
        .lt('created_at', weekEndIso)
        .gt('amount', 0);
    })
  ]);

  states.forEach(function (row) {
    const rec = byId[String(row.student_id)];
    if (!rec) return;
    if (String(row.weekly_xp_week_key || '') === weekKey) rec.weeklyXp = round1(row.weekly_xp);
  });

  const activeDates = {};
  dailies.forEach(function (row) {
    const rec = byId[String(row.student_id)];
    if (!rec) return;
    const vocab = Math.max(0, Number(row.vocab_sets_completed) || 0);
    const reading = Math.max(0, Number(row.reading_sets_completed) || 0);
    const sessions = Math.max(0, Number(row.sessions_completed) || 0);
    rec.vocabSets += vocab;
    rec.readingSets += reading;
    rec.totalSets += sessions || (vocab + reading);
    if ((sessions || vocab || reading) > 0) {
      const date = String(row.quest_date).slice(0, 10);
      if (!activeDates[rec.studentId]) activeDates[rec.studentId] = {};
      activeDates[rec.studentId][date] = true;
      if (!rec.lastDone || date > rec.lastDone) rec.lastDone = date;
    }
  });

  function addAccuracy(rows) {
    rows.forEach(function (row) {
      const rec = byId[String(row.student_id)];
      if (!rec) return;
      rec.correct += Math.max(0, Number(row.correct_count) || 0);
      rec.questions += Math.max(0, Number(row.total_count) || 0);
      const date = String(row.quest_date || '').slice(0, 10);
      if (date && (!rec.lastDone || date > rec.lastDone)) rec.lastDone = date;
    });
  }
  addAccuracy(vocabAttempts);
  addAccuracy(readingAttempts);

  dollars.forEach(function (row) {
    if (!isBoosterDollarReason(row.reason)) return;
    const rec = byId[String(row.student_id)];
    if (!rec) return;
    rec.dollars = round1(rec.dollars + (Number(row.amount) || 0));
  });

  const ticketIds = {};
  async function addTickets(table) {
    try {
      const rows = await fetchForIds(ids, function (chunk) {
        return db.from(table)
          .select('ticket_id, student_id, drawn_at')
          .in('student_id', chunk)
          .gte('drawn_at', weekStartIso)
          .lt('drawn_at', weekEndIso);
      });
      rows.forEach(function (row) {
        const id = String(row.ticket_id || '');
        if (!id || ticketIds[id]) return;
        ticketIds[id] = true;
        const rec = byId[String(row.student_id)];
        if (rec) rec.luckyDraws += 1;
      });
    } catch (e) {
      if (!/does not exist|schema cache/i.test(String(e.message || e))) throw e;
    }
  }
  await addTickets('lucky_draw_tickets');
  await addTickets('lucky_draw_ticket_archive');

  // Students with no set this week still need a last-done date from older booster days.
  const quietIds = ids.filter(function (id) { return !byId[id].lastDone; });
  if (quietIds.length) {
    const [olderDaily, olderVocab, olderReading] = await Promise.all([
      fetchForIds(quietIds, function (chunk) {
        return db.from('vocab_daily_progress')
          .select('student_id, quest_date, sessions_completed')
          .in('student_id', chunk)
          .gt('sessions_completed', 0);
      }),
      fetchForIds(quietIds, function (chunk) {
        return scopeVocabTenant(db.from('vocab_test_attempts').select('student_id, quest_date'))
          .in('student_id', chunk);
      }),
      fetchForIds(quietIds, function (chunk) {
        return scopeVocabTenant(db.from('reading_attempts').select('student_id, quest_date'))
          .in('student_id', chunk);
      })
    ]);
    olderDaily.concat(olderVocab, olderReading).forEach(function (row) {
      const rec = byId[String(row.student_id)];
      if (!rec) return;
      const date = String(row.quest_date || '').slice(0, 10);
      if (date && (!rec.lastDone || date > rec.lastDone)) rec.lastDone = date;
    });
  }

  const list = ids.map(function (id) {
    const rec = byId[id];
    rec.accuracy = rec.questions ? Math.round((rec.correct / rec.questions) * 1000) / 10 : null;
    rec.dailyAverage = Math.round((rec.totalSets / daysElapsed) * 10) / 10;
    rec.activeDays = activeDates[id] ? Object.keys(activeDates[id]).length : 0;
    rec.daysAgo = rec.lastDone ? Math.max(0, daysBetween(rec.lastDone, today)) : null;
    rec.dollars = round1(rec.dollars);
    return rec;
  });

  list.sort(function (a, b) {
    if (b.totalSets !== a.totalSets) return b.totalSets - a.totalSets;
    if (b.weeklyXp !== a.weeklyXp) return b.weeklyXp - a.weeklyXp;
    const aAgo = a.daysAgo == null ? 99999 : a.daysAgo;
    const bAgo = b.daysAgo == null ? 99999 : b.daysAgo;
    if (aAgo !== bAgo) return aAgo - bAgo;
    return a.name.localeCompare(b.name);
  });
  list.forEach(function (rec, i) { rec.rank = i + 1; });

  return {
    period: range.period,
    periodLabel: range.label,
    weekKey: weekKey,
    weekEnd: weekEnd,
    today: today,
    daysElapsed: daysElapsed,
    classId: classId || null,
    classes: classes.map(function (c) { return { id: String(c.id), name: String(c.name || c.id) }; }),
    students: list
  };
}

module.exports = {
  getBoosterReport,
  isBoosterDollarReason,
  daysBetween,
  mondayOfWeek,
  resolveReportPeriod
};
