const {
  ATTENDANCE_SHEET,
  CLASS_LIST_SHEET,
  STUDENT_LIST_SHEET
} = require('./config');
const { getSheetRows } = require('./sheets');
const { formatSheetDate } = require('./dateUtils');
const { getHolidaysForMonth } = require('./holiday');
const { getMakeupLessonsForMonth } = require('./makeupService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function normalizeAllowedDays(raw) {
  if (!raw && raw !== 0) return [1, 2, 3, 4, 5];
  if (Array.isArray(raw)) {
    const out = raw.map(Number).filter(n => !isNaN(n));
    return out.length ? out : [1, 2, 3, 4, 5];
  }
  const out = String(raw).split(',').map(s => Number(s.trim())).filter(n => !isNaN(n));
  return out.length ? out : [1, 2, 3, 4, 5];
}

function dateStrFor(year, month, day) {
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

function attendanceMarked(rec) {
  if (!rec) return false;
  if (String(rec.attendance || '').trim()) return true;
  const n = Number(rec.vocabScore);
  return rec.vocabScore != null && rec.vocabScore !== '' && Number.isFinite(n) && n !== 0;
}

function attendanceFor(recordMap, classId, dateStr, studentId, enrolledHere) {
  const own = recordMap[classId] && recordMap[classId][dateStr] && recordMap[classId][dateStr][studentId];
  if (own && String(own.attendance || '').trim()) return own;
  if (!enrolledHere) return own || null;
  const classIds = Object.keys(recordMap);
  for (let i = 0; i < classIds.length; i++) {
    const cid = classIds[i];
    if (cid === classId) continue;
    const alt = recordMap[cid] && recordMap[cid][dateStr] && recordMap[cid][dateStr][studentId];
    if (alt && String(alt.attendance || '').trim()) return alt;
  }
  return own || null;
}

function buildScheduledDates(year, month, allowedDays, holidays) {
  const allowed = normalizeAllowedDays(allowedDays);
  const numDays = new Date(year, month, 0).getDate();
  const dates = [];
  for (let d = 1; d <= numDays; d++) {
    const dateStr = dateStrFor(year, month, d);
    const dow = new Date(dateStr + 'T12:00:00').getDay();
    if (!allowed.includes(dow)) continue;
    dates.push({
      dateStr,
      dayLabel: DAY_LABELS[dow],
      holiday: holidays[dateStr] || ''
    });
  }
  return dates;
}

/** Every calendar day in the month (for Vocab Booster home-study grid). */
function buildCalendarDates(year, month) {
  const numDays = new Date(year, month, 0).getDate();
  const dates = [];
  for (let d = 1; d <= numDays; d++) {
    const dateStr = dateStrFor(year, month, d);
    const dow = new Date(dateStr + 'T12:00:00').getDay();
    dates.push({
      dateStr,
      dayLabel: DAY_LABELS[dow]
    });
  }
  return dates;
}

/**
 * Map of studentId -> quest_date -> { sessions, studied, passed }
 * from vocab_daily_progress for the month.
 */
async function loadVocabBoosterMonthMap(studentIds, monthPrefix) {
  const map = {};
  if (!isSupabaseEnabled() || !studentIds.length) return map;

  const db = getSupabase();
  const start = monthPrefix + '-01';
  const [y, m] = monthPrefix.split('-').map(Number);
  const nextMonth = m === 12
    ? (y + 1) + '-01-01'
    : y + '-' + String(m + 1).padStart(2, '0') + '-01';

  // Chunk IDs to stay under PostgREST URL limits
  const CHUNK = 80;
  for (let i = 0; i < studentIds.length; i += CHUNK) {
    const chunk = studentIds.slice(i, i + CHUNK);
  const { data, error } = await db
      .from('vocab_daily_progress')
      .select('student_id, quest_date, sessions_completed, studied_count, test_passed')
      .eq('tenant_id', require('./vocabTenant').VOCAB_TENANT_ID)
      .in('student_id', chunk.map(String))
      .gte('quest_date', start)
      .lt('quest_date', nextMonth);
    if (error) {
      console.error('loadVocabBoosterMonthMap', error.message || error);
      continue;
    }
    (data || []).forEach(function (row) {
      const sid = String(row.student_id || '');
      const dateStr = String(row.quest_date || '').slice(0, 10);
      if (!sid || !dateStr) return;
      if (!map[sid]) map[sid] = {};
      map[sid][dateStr] = {
        sessions: Math.max(0, Number(row.sessions_completed) || 0),
        studied: Math.max(0, Number(row.studied_count) || 0),
        passed: !!row.test_passed
      };
    });
  }
  return map;
}

function buildVocabBoosterSection(students, calendarDates, progressMap) {
  return {
    dates: calendarDates,
    students: students.map(function (std) {
      const byDate = progressMap[String(std.id)] || {};
      let daysActive = 0;
      let totalSets = 0;
      const cells = calendarDates.map(function (d) {
        const rec = byDate[d.dateStr];
        if (!rec) {
          return { dateStr: d.dateStr, sessions: 0, studied: 0, passed: false };
        }
        if (rec.sessions > 0) {
          daysActive += 1;
          totalSets += rec.sessions;
        }
        return {
          dateStr: d.dateStr,
          sessions: rec.sessions,
          studied: rec.studied,
          passed: rec.passed
        };
      });
      return {
        id: std.id,
        name: std.name,
        cells: cells,
        daysActive: daysActive,
        totalSets: totalSets
      };
    })
  };
}

/**
 * Load homework logs/items/completions for one class (for monthly check marks).
 */
async function loadHomeworkBundleForClass(classId) {
  try {
    const {
      readHomeworkLogForClass,
      readItemsMapForClass,
      isAutoTrackedHomeworkTitle,
      itemAppliesToStudent,
      itemCountsAsHomeworkDone,
      normalizeCheckOutcome,
      loadHomeworkCheckOverrides,
      isCompletedCell
    } = require('./homeworkService');
    const { HOMEWORK_SHEETS } = require('./config');
    const logs = await readHomeworkLogForClass(classId);
    const itemsByHw = await readItemsMapForClass(classId);
    const compRows = await getSheetRows(HOMEWORK_SHEETS.COMPLETION);
    const completion = {};
    for (let i = 1; i < (compRows || []).length; i++) {
      const sid = String(compRows[i][1] || '');
      const iid = String(compRows[i][0] || '');
      if (!sid || !iid) continue;
      if (!completion[sid]) completion[sid] = {};
      completion[sid][iid] = {
        completed: isCompletedCell(compRows[i][2]),
        checkOutcome: normalizeCheckOutcome(compRows[i][5]),
        fixNote: compRows[i][4] ? String(compRows[i][4]) : ''
      };
    }
    const sortedLogs = (logs || []).slice().sort(function (a, b) {
      return String(a.assignedDate).localeCompare(String(b.assignedDate));
    });
    const monthPrefixes = {};
    sortedLogs.forEach(function (log) {
      const p = String(log.assignedDate || '').slice(0, 7);
      if (p) monthPrefixes[p] = true;
    });
    // Also load overrides for attendance months separately in getMonthlyReport.
    return {
      sortedLogs: sortedLogs,
      itemsByHw: itemsByHw || {},
      completion: completion,
      isAutoTrackedHomeworkTitle: isAutoTrackedHomeworkTitle,
      itemAppliesToStudent: itemAppliesToStudent,
      itemCountsAsHomeworkDone: itemCountsAsHomeworkDone,
      loadHomeworkCheckOverrides: loadHomeworkCheckOverrides,
      overrides: null
    };
  } catch (e) {
    console.error('loadHomeworkBundleForClass', e.message || e);
    return null;
  }
}

/** Status of prior-class homework that should be checked on attendance day D. */
function homeworkCheckForDay(bundle, studentId, checkDateStr) {
  if (!bundle || !checkDateStr) return null;
  const sid = String(studentId);
  if (bundle.overrides && bundle.overrides[sid] && bundle.overrides[sid][checkDateStr]) {
    return bundle.overrides[sid][checkDateStr];
  }
  let lastDate = '';
  for (let i = 0; i < bundle.sortedLogs.length; i++) {
    const log = bundle.sortedLogs[i];
    if (String(log.assignedDate) < String(checkDateStr)) lastDate = String(log.assignedDate);
    else break;
  }
  if (!lastDate) return null;
  const items = [];
  bundle.sortedLogs.forEach(function (log) {
    if (String(log.assignedDate) !== lastDate) return;
    const raw = bundle.itemsByHw[log.homeworkId] || [];
    raw.forEach(function (it) {
      if (bundle.isAutoTrackedHomeworkTitle(it.title)) return;
      if (!bundle.itemAppliesToStudent(it, studentId)) return;
      items.push(it);
    });
  });
  if (!items.length) return null;
  const doneMap = bundle.completion[sid] || {};
  let done = 0;
  items.forEach(function (it) {
    if (bundle.itemCountsAsHomeworkDone(doneMap[it.itemId])) done += 1;
  });
  const total = items.length;
  return {
    done: done,
    total: total,
    complete: done === total && total > 0,
    assignedDate: lastDate,
    override: false
  };
}

async function getMonthlyReport(classId, year, month) {
  const y = Number(year);
  const m = Number(month);
  const monthPrefix = y + '-' + String(m).padStart(2, '0');
  const holidays = await getHolidaysForMonth(y, m);
  const calendarDates = buildCalendarDates(y, m);

  const classData = await getSheetRows(CLASS_LIST_SHEET);
  const classList = [];
  for (let i = 1; i < classData.length; i++) {
    const cid = classData[i][0];
    if (!cid) continue;
    if (classId !== 'ALL' && cid !== classId) continue;
    classList.push({
      id: cid,
      name: classData[i][1],
      allowedDays: normalizeAllowedDays(classData[i][3])
    });
  }

  const studentData = await getSheetRows(STUDENT_LIST_SHEET);
  const studentsByClass = {};
  const studentNameById = {};
  for (let i = 1; i < studentData.length; i++) {
    const sid = studentData[i][0];
    const cid = studentData[i][2];
    const status = studentData[i][3];
    if (!sid) continue;
    studentNameById[String(sid)] = studentData[i][1] || sid;
    if (status !== 'Enrolled') continue;
    if (!studentsByClass[cid]) studentsByClass[cid] = [];
    studentsByClass[cid].push({ id: sid, name: studentData[i][1] });
  }

  const allStudentIds = [];
  classList.forEach(function (cls) {
    (studentsByClass[cls.id] || []).forEach(function (s) {
      allStudentIds.push(String(s.id));
    });
  });
  const uniqueIds = [...new Set(allStudentIds)];
  const vocabProgressMap = await loadVocabBoosterMonthMap(uniqueIds, monthPrefix);

  const attendData = await getSheetRows(ATTENDANCE_SHEET);
  const recordMap = {};

  for (let i = 1; i < attendData.length; i++) {
    const rDate = formatSheetDate(attendData[i][0]);
    if (rDate.slice(0, 7) !== monthPrefix) continue;
    const cid = attendData[i][1];
    const sid = attendData[i][2];
    if (!recordMap[cid]) recordMap[cid] = {};
    if (!recordMap[cid][rDate]) recordMap[cid][rDate] = {};
    recordMap[cid][rDate][sid] = {
      attendance: attendData[i][3],
      vocabScore: attendData[i][4]
    };
  }

  const report = [];
  for (const cls of classList) {
    const scheduledDates = buildScheduledDates(y, m, cls.allowedDays, holidays);
    const scheduledSet = new Set(scheduledDates.map(d => d.dateStr));
    const classMakeups = await getMakeupLessonsForMonth(cls.id, monthPrefix);
    const completedMakeups = classMakeups.filter(mu => mu.status === 'Completed');

    const extraMakeupDates = [...new Set(
      completedMakeups
        .map(mu => mu.dateStr)
        .filter(dateStr => !scheduledSet.has(dateStr))
    )].sort();

    const extraDates = extraMakeupDates.map(dateStr => {
      const dow = new Date(dateStr + 'T12:00:00').getDay();
      return {
        dateStr,
        dayLabel: DAY_LABELS[dow],
        holiday: holidays[dateStr] || '',
        isMakeupColumn: true
      };
    });

    const dates = scheduledDates.concat(extraDates)
      .sort((a, b) => a.dateStr.localeCompare(b.dateStr));

    const hwBundle = await loadHomeworkBundleForClass(cls.id);
    if (hwBundle && hwBundle.loadHomeworkCheckOverrides) {
      hwBundle.overrides = await hwBundle.loadHomeworkCheckOverrides(cls.id, monthPrefix);
    }
    const classStudents = studentsByClass[cls.id] || [];
    const enrolledIds = new Set(classStudents.map(function(s) { return String(s.id); }));
    const historical = [];
    const seenHistorical = new Set();
    const classRecords = recordMap[cls.id] || {};
    Object.keys(classRecords).forEach(function(dateStr) {
      Object.keys(classRecords[dateStr] || {}).forEach(function(sid) {
        sid = String(sid);
        if (enrolledIds.has(sid) || seenHistorical.has(sid)) return;
        if (!attendanceMarked(classRecords[dateStr][sid])) return;
        seenHistorical.add(sid);
        historical.push({ id: sid, name: studentNameById[sid] || sid });
      });
    });
    historical.sort(function(a, b) { return String(a.name).localeCompare(String(b.name)); });

    const usedDates = new Set(dates.map(function(d) { return d.dateStr; }));
    const carryDates = [];
    function considerCarry(cid, sid) {
      const byDate = recordMap[cid] || {};
      Object.keys(byDate).forEach(function(dateStr) {
        if (usedDates.has(dateStr)) return;
        if (!attendanceMarked(byDate[dateStr] && byDate[dateStr][sid])) return;
        usedDates.add(dateStr);
        const dow = new Date(dateStr + 'T12:00:00').getDay();
        carryDates.push({
          dateStr: dateStr,
          dayLabel: DAY_LABELS[dow],
          holiday: '',
          isCarryoverColumn: true
        });
      });
    }
    classStudents.forEach(function(std) {
      Object.keys(recordMap).forEach(function(cid) { considerCarry(cid, std.id); });
    });
    historical.forEach(function(std) { considerCarry(cls.id, std.id); });
    const allDates = dates.concat(carryDates).sort(function(a, b) { return a.dateStr.localeCompare(b.dateStr); });

    const reportStudents = classStudents.concat(historical);
    const students = reportStudents.map(std => {
      const enrolledHere = enrolledIds.has(String(std.id));
      const completedSessions = completedMakeups.filter(mu => String(mu.studentId) === String(std.id));
      const makeupHours = Math.round(completedSessions.reduce((s, mu) => s + (mu.durationHours || 0), 0) * 100) / 100;
      let hwDoneSum = 0;
      let hwTotalSum = 0;
      const cells = allDates.map(d => {
        if (d.isCarryoverColumn) {
          const carried = attendanceFor(recordMap, cls.id, d.dateStr, std.id, enrolledHere);
          return {
            attendance: carried && carried.attendance ? carried.attendance : null,
            vocabScore: carried ? carried.vocabScore : null,
            holiday: '',
            makeup: null,
            homeworkCheck: null
          };
        }
        const makeupOnDate = completedSessions.find(mu => mu.dateStr === d.dateStr) || null;
        let homeworkCheck = null;
        if (!d.isMakeupColumn && !d.holiday) {
          homeworkCheck = homeworkCheckForDay(hwBundle, std.id, d.dateStr);
          if (homeworkCheck) {
            hwDoneSum += homeworkCheck.done;
            hwTotalSum += homeworkCheck.total;
          }
        }
        if (d.isMakeupColumn) {
          return {
            attendance: makeupOnDate ? '보강' : null,
            vocabScore: null,
            holiday: d.holiday || '',
            makeup: makeupOnDate,
            isMakeupOnly: true,
            homeworkCheck: null
          };
        }
        if (d.holiday) {
          return { attendance: null, vocabScore: null, holiday: d.holiday, makeup: null, homeworkCheck: null };
        }
        const rec = attendanceFor(recordMap, cls.id, d.dateStr, std.id, enrolledHere);
        if (rec && rec.attendance) {
          return {
            attendance: rec.attendance,
            vocabScore: rec.vocabScore,
            holiday: '',
            makeup: makeupOnDate,
            homeworkCheck: homeworkCheck
          };
        }
        if (makeupOnDate) {
          return {
            attendance: '보강',
            vocabScore: null,
            holiday: '',
            makeup: makeupOnDate,
            homeworkCheck: homeworkCheck
          };
        }
        return { attendance: null, vocabScore: null, holiday: '', makeup: null, homeworkCheck: homeworkCheck };
      });
      const homeworkRate = hwTotalSum > 0
        ? Math.round((hwDoneSum / hwTotalSum) * 1000) / 10
        : null;
      return {
        id: std.id,
        name: std.name,
        makeupCount: completedSessions.length,
        makeupHours,
        homeworkRate: homeworkRate,
        cells: cells
      };
    });
    report.push({
      id: cls.id,
      name: cls.name,
      allowedDays: cls.allowedDays,
      dates: allDates,
      students,
      makeupSessions: classMakeups.filter(mu => mu.status !== 'Cancelled'),
      vocabBooster: buildVocabBoosterSection(classStudents, calendarDates, vocabProgressMap)
    });
  }

  return { year: y, month: m, monthLabel: monthPrefix, classes: report };
}

module.exports = { getMonthlyReport };
