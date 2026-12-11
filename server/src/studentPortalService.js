const {
  STUDENT_LIST_SHEET,
  CLASS_LIST_SHEET,
  ATTENDANCE_SHEET,
  DOLLAR_SHEETS,
  CHAMBIT_DAILY_SHEET,
  CHAMBIT_COMBO_SHEET,
  TIMEZONE
} = require('./config');
const { getSheetRows, updateRange } = require('./sheets');
const { formatSheetDate, formatDateInTz, chambitWeekMonday, chambitWeekSunday, chambitAddDays } = require('./dateUtils');
const { getHolidaysForMonth } = require('./holiday');
const { getStudentHistory } = require('./studentService');
const { getMakeupLessons } = require('./makeupService');
const { getStudentHomeworkStatus, buildClassHomeworkFromCtx, getEnrolledStudents, isAutoTrackedHomeworkTitle } = require('./homeworkService');
const { buildRequestContext } = require('./sheets');
const { signStudentToken } = require('./studentAuth');
const {
  listStudentLuckyTickets,
  groupLuckyTickets,
  listFusionRecipes,
  listTicketSellPrices,
  getStudentLuckySpinStatus,
  listThiefVictimNotices
} = require('./luckyDrawService');
const { isSupabaseEnabled } = require('./supabaseClient');
const supabaseStudent = require('./supabaseStudentService');

const LOGIN_ID_COL = 4;
const LOGIN_PW_COL = 5;

async function ensureStudentLoginColumns() {
  const data = await getSheetRows(STUDENT_LIST_SHEET);
  if (!data.length) return;
  const header = data[0] || [];
  const needsId = String(header[LOGIN_ID_COL] || '').trim() !== 'LoginID';
  const needsPw = String(header[LOGIN_PW_COL] || '').trim() !== 'LoginPassword';
  if (!needsId && !needsPw) return;
  const next = header.slice();
  while (next.length <= LOGIN_PW_COL) next.push('');
  if (needsId) next[LOGIN_ID_COL] = 'LoginID';
  if (needsPw) next[LOGIN_PW_COL] = 'LoginPassword';
  await updateRange(STUDENT_LIST_SHEET, 'A1:F1', [next]);
}

async function getClassNameMap() {
  if (isSupabaseEnabled()) return supabaseStudent.getClassNameMap();
  const rows = await getSheetRows(CLASS_LIST_SHEET);
  const map = {};
  for (let i = 1; i < rows.length; i++) {
    const id = String(rows[i][0] || '').trim();
    if (id) map[id] = String(rows[i][1] || id);
  }
  return map;
}

async function findStudentByLogin(loginId, password) {
  if (isSupabaseEnabled()) return supabaseStudent.findStudentByLogin(loginId, password);
  await ensureStudentLoginColumns();
  loginId = String(loginId || '').trim();
  password = String(password || '').trim();
  if (!loginId || !password) {
    throw new Error('Enter login ID and password.');
  }

  const data = await getSheetRows(STUDENT_LIST_SHEET);
  for (let i = 1; i < data.length; i++) {
    const rowLogin = String(data[i][LOGIN_ID_COL] || '').trim();
    const rowPw = String(data[i][LOGIN_PW_COL] || '').trim();
    if (rowLogin !== loginId || rowPw !== password) continue;
    const { assertStudentPortalAccess } = require('./studentPortalAccess');
    await assertStudentPortalAccess(String(data[i][0]), String(data[i][2] || ''));
    return {
      studentId: String(data[i][0]),
      name: String(data[i][1] || ''),
      classId: String(data[i][2] || '')
    };
  }
  throw new Error('Login ID or password is incorrect.');
}

function chambitNormalizeAllowedDays(allowedDays) {
  if (!allowedDays) return [];
  if (Array.isArray(allowedDays)) {
    return allowedDays.map(n => Number(n)).filter(n => !isNaN(n));
  }
  return String(allowedDays).split(',').map(s => Number(s.trim())).filter(n => !isNaN(n));
}

async function chambitGetRequiredDatesInWeek(weekMonday, allowedDays) {
  const days = chambitNormalizeAllowedDays(allowedDays);
  const weekEnd = chambitAddDays(weekMonday, 6);
  const startParts = weekMonday.split('-');
  const endParts = weekEnd.split('-');
  const startYear = Number(startParts[0]);
  const startMonth = Number(startParts[1]);
  const endYear = Number(endParts[0]);
  const endMonth = Number(endParts[1]);

  let holidayMap = await getHolidaysForMonth(startYear, startMonth);
  if (endYear !== startYear || endMonth !== startMonth) {
    const endHolidays = await getHolidaysForMonth(endYear, endMonth);
    holidayMap = Object.assign({}, holidayMap, endHolidays);
  }

  const required = [];
  for (let i = 0; i < 7; i++) {
    const ds = chambitAddDays(weekMonday, i);
    const p = ds.split('-');
    const dow = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay();
    if (!days.includes(dow)) continue;
    if (holidayMap[ds]) continue;
    required.push(ds);
  }
  return required;
}

async function getStudentChambit(classId, studentId, dateStr) {
  studentId = String(studentId);
  classId = String(classId);
  dateStr = dateStr || formatDateInTz(new Date(), TIMEZONE);

  let allowedDays = [1, 2, 3, 4, 5];
  const classRows = await getSheetRows(CLASS_LIST_SHEET);
  for (let i = 1; i < classRows.length; i++) {
    if (String(classRows[i][0]) === classId) {
      allowedDays = chambitNormalizeAllowedDays(classRows[i][3]);
      break;
    }
  }

  const dailyRows = await getSheetRows(CHAMBIT_DAILY_SHEET);
  const comboRows = await getSheetRows(CHAMBIT_COMBO_SHEET);
  let readToday = false;
  const weekMonday = chambitWeekMonday(dateStr);
  const weekSunday = chambitWeekSunday(weekMonday);
  const readDates = {};

  for (let i = 1; i < dailyRows.length; i++) {
    if (String(dailyRows[i][1]) !== classId || String(dailyRows[i][2]) !== studentId) continue;
    const ds = formatSheetDate(dailyRows[i][0]);
    if (ds === dateStr) readToday = true;
    if (ds >= weekMonday && ds <= weekSunday) readDates[ds] = true;
  }

  let combo = 0;
  for (let i = 1; i < comboRows.length; i++) {
    if (String(comboRows[i][0]) === studentId) {
      combo = Number(comboRows[i][1]) || 0;
      break;
    }
  }

  const weekRequired = await chambitGetRequiredDatesInWeek(weekMonday, allowedDays);
  let weekRead = 0;
  weekRequired.forEach(ds => { if (readDates[ds]) weekRead++; });

  return {
    readToday,
    combo,
    weekRead,
    weekRequired: weekRequired.length
  };
}

async function getStudentDollars(studentId) {
  studentId = String(studentId);
  let balance = 0;
  const balRows = await getSheetRows(DOLLAR_SHEETS.BALANCES);
  for (let i = 1; i < balRows.length; i++) {
    if (String(balRows[i][0]) === studentId) {
      balance = Number(balRows[i][1]) || 0;
      break;
    }
  }

  const txRows = await getSheetRows(DOLLAR_SHEETS.TRANSACTIONS);
  const transactions = [];
  for (let i = txRows.length - 1; i >= 1 && transactions.length < 15; i--) {
    if (String(txRows[i][2]) !== studentId) continue;
    transactions.push({
      at: String(txRows[i][0] || ''),
      amount: Number(txRows[i][3]) || 0,
      balance: Number(txRows[i][4]) || 0,
      reason: String(txRows[i][5] || '')
    });
  }

  return { balance, transactions };
}

function filterHomeworkItemsForStudent(items, studentId) {
  studentId = String(studentId);
  // Display list: 1 Chambit / 1 Vocab Booster stay visible (pending counts exclude them elsewhere).
  return (items || []).filter(it => {
    const ids = it.studentIds || [];
    if (!ids.length) return true;
    return ids.map(String).includes(studentId);
  });
}

function mapHomeworkItemsForStudent(rawItems, hwMeta, studentId) {
  hwMeta = hwMeta || {};
  return filterHomeworkItemsForStudent(
    (rawItems || []).map(it => ({
      itemId: String(it.itemId || ''),
      sortOrder: Number(it.sortOrder) || 0,
      title: it.displayTitle || it.title || '',
      description: it.description || '',
      studentIds: it.targetStudentIds || it.studentIds || [],
      assignedDate: hwMeta.assignedDate || '',
      bundleTitle: hwMeta.title || 'Homework',
      homeworkId: hwMeta.homeworkId || '',
      isAutoTracked: isAutoTrackedHomeworkTitle(it.title || it.displayTitle || '')
    })),
    studentId
  ).sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return String(a.itemId).localeCompare(String(b.itemId));
  });
}

function sectionsForStudent(sections, studentId) {
  return (sections || []).map(function(sec) {
    const items = mapHomeworkItemsForStudent(sec.items, {
      assignedDate: sec.assignedDate,
      title: sec.title,
      homeworkId: sec.homeworkId
    }, studentId).map(function(it) {
      it.teacherLabel = sec.label || '';
      it.persona = sec.persona || '';
      return it;
    });
    return {
      persona: sec.persona || '',
      label: sec.label || '',
      title: sec.title || '',
      homeworkId: sec.homeworkId || '',
      assignedDate: sec.assignedDate || '',
      items: items
    };
  }).filter(function(sec) { return sec.items.length; });
}

function homeworkFromSections(source, sections, fallbackDate) {
  const items = [];
  sections.forEach(function(sec) {
    sec.items.forEach(function(it) { items.push(it); });
  });
  return {
    source: source,
    homeworkId: sections[0].homeworkId || '',
    title: sections.length > 1 ? 'Homework' : (sections[0].title || 'Homework'),
    date: sections[0].assignedDate || fallbackDate || '',
    items: items,
    sections: sections
  };
}

function buildCurrentHomeworkForStudent(today, hwPanel, studentId) {
  const todaySections = sectionsForStudent(hwPanel.daySections, studentId);
  if (todaySections.length) return homeworkFromSections('today', todaySections, today);

  const lastSections = sectionsForStudent(hwPanel.lastDaySections, studentId);
  if (lastSections.length) return homeworkFromSections('last', lastSections, '');

  const todayHw = hwPanel.todayHomework || null;
  const lastHw = hwPanel.lastHomework || null;
  const todayItems = todayHw
    ? mapHomeworkItemsForStudent(todayHw.items, todayHw, studentId)
    : mapHomeworkItemsForStudent(
      (hwPanel.todayItems || []).map(it => ({
        ...it,
        displayTitle: it.title
      })),
      { homeworkId: hwPanel.todayHomeworkId || '', title: 'Homework', assignedDate: today },
      studentId
    );
  const lastItems = lastHw
    ? mapHomeworkItemsForStudent(lastHw.items, lastHw, studentId)
    : [];

  if (todayHw) {
    return {
      source: 'today',
      homeworkId: todayHw.homeworkId || '',
      title: todayHw.title || 'Homework',
      date: todayHw.assignedDate || today,
      items: todayItems,
      sections: []
    };
  }
  if (lastHw) {
    return {
      source: 'last',
      homeworkId: lastHw.homeworkId || '',
      title: lastHw.title || '',
      date: lastHw.assignedDate || '',
      items: lastItems,
      sections: []
    };
  }
  return {
    source: 'none',
    homeworkId: '',
    title: '',
    date: '',
    items: [],
    sections: []
  };
}

async function studentLogin(loginId, password, opts) {
  opts = opts || {};
  const student = await findStudentByLogin(loginId, password);
  const classNames = await getClassNameMap();
  const token = signStudentToken(student, {
    rememberMe: opts.rememberMe,
    remember: opts.remember,
    stayLoggedIn: opts.stayLoggedIn
  });
  let decayWarning = false;
  try {
    const { shouldWarnDecay } = require('./vocabPromotionService');
    const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
    if (isSupabaseEnabled()) {
      const { data } = await getSupabase()
        .from('vocab_student_state')
        .select('placement_at, last_active_at')
        .eq('tenant_id', require('./vocabTenant').VOCAB_TENANT_ID)
        .eq('student_id', String(student.studentId))
        .maybeSingle();
      if (data && data.placement_at) {
        decayWarning = shouldWarnDecay(data.last_active_at);
      }
    }
  } catch (e) {
    console.warn('studentLogin decay_warning', e.message || e);
  }
  return {
    token,
    student: {
      id: student.studentId,
      name: student.name,
      classId: student.classId,
      className: classNames[student.classId] || student.classId
    },
    decay_warning: decayWarning,
    decayWarning: decayWarning
  };
}

async function getStudentDashboard(studentId, classId) {
  studentId = String(studentId);
  classId = String(classId);
  const today = formatDateInTz(new Date(), TIMEZONE);
  const classNames = await getClassNameMap();

  let name = studentId;
  if (isSupabaseEnabled()) {
    const profile = await supabaseStudent.getStudentById(studentId);
    if (profile) name = String(profile.name || studentId);
  } else {
    const data = await getSheetRows(STUDENT_LIST_SHEET);
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === studentId) {
        name = String(data[i][1] || studentId);
        break;
      }
    }
  }

  const [attendance, homeworkStatus, chambit, dollars, makeup, luckyTicketsRaw, classmatesRaw, spinStatus, thiefNotices] =
    await Promise.all([
      getStudentHistory(classId, studentId),
      getStudentHomeworkStatus(classId, studentId),
      getStudentChambit(classId, studentId, today),
      getStudentDollars(studentId),
      getMakeupLessons(classId, studentId),
      listStudentLuckyTickets(classId, studentId),
      getEnrolledStudents(classId),
      getStudentLuckySpinStatus(classId, studentId),
      listThiefVictimNotices(classId, studentId).catch(function(e) {
        console.warn('listThiefVictimNotices', e.message || e);
        return [];
      })
    ]);
  const classmates = (classmatesRaw || [])
    .filter(function(s) { return String(s.id) !== String(studentId); })
    .map(function(s) { return { id: String(s.id), name: String(s.name || s.id) }; });
  const luckyDraw = {
    totalCount: luckyTicketsRaw.length,
    tickets: groupLuckyTickets(luckyTicketsRaw),
    recipes: listFusionRecipes(),
    sellPrices: listTicketSellPrices(),
    classmates: classmates,
    spin: spinStatus,
    thiefNotices: thiefNotices || []
  };

  const ctx = await buildRequestContext(classId);
  const hwPanel = await buildClassHomeworkFromCtx(ctx, today);
  const todayHw = hwPanel.todayHomework || null;
  const lastHw = hwPanel.lastHomework || null;
  const currentHomework = buildCurrentHomeworkForStudent(today, hwPanel, studentId);
  const todayItems = todayHw
    ? mapHomeworkItemsForStudent(todayHw.items, todayHw, studentId)
    : filterHomeworkItemsForStudent(hwPanel.todayItems || [], studentId);
  const lastItems = lastHw
    ? mapHomeworkItemsForStudent(lastHw.items, lastHw, studentId)
    : [];
  const todayTitle = todayHw ? (todayHw.title || '') : '';

  let attend = 0; let tardy = 0; let absent = 0;
  let sum = 0; let scoreCount = 0;
  attendance.forEach(r => {
    if (r.attendance === '출석') attend++;
    else if (r.attendance === '지각') tardy++;
    else if (r.attendance === '결석') absent++;
    if (r.vocabScore != null && r.vocabScore > 0) {
      sum += r.vocabScore;
      scoreCount++;
    }
  });

  let decayWarning = false;
  try {
    const { shouldWarnDecay } = require('./vocabPromotionService');
    const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
    if (isSupabaseEnabled()) {
      const { data } = await getSupabase()
        .from('vocab_student_state')
        .select('placement_at, last_active_at')
        .eq('tenant_id', require('./vocabTenant').VOCAB_TENANT_ID)
        .eq('student_id', studentId)
        .maybeSingle();
      if (data && data.placement_at) {
        decayWarning = shouldWarnDecay(data.last_active_at);
      }
    }
  } catch (e) {
    console.warn('getStudentDashboard decay_warning', e.message || e);
  }

  return {
    profile: {
      id: studentId,
      name,
      classId,
      className: classNames[classId] || classId
    },
    summary: {
      present: attend,
      tardy,
      absent,
      avgVocab: scoreCount ? Math.round((sum / scoreCount) * 10) / 10 : null,
      pendingHomework: (homeworkStatus.pending || []).length,
      dollars: dollars.balance,
      chambitCombo: chambit.combo
    },
    attendance,
    homework: {
      current: currentHomework,
      todayTitle,
      todayDate: today,
      todayItems,
      lastTitle: lastHw ? lastHw.title : '',
      lastDate: lastHw ? lastHw.assignedDate : '',
      lastItems,
      pending: homeworkStatus.pending || [],
      completed: homeworkStatus.completed || []
    },
    chambit,
    dollars,
    makeup,
    luckyDraw,
    decay_warning: decayWarning,
    decayWarning: decayWarning
  };
}

async function changeStudentPassword(studentId, currentPassword, newPassword) {
  if (isSupabaseEnabled()) {
    return supabaseStudent.changeStudentPassword(studentId, currentPassword, newPassword);
  }
  await ensureStudentLoginColumns();
  currentPassword = String(currentPassword || '').trim();
  newPassword = String(newPassword || '').trim();
  if (!currentPassword || !newPassword) {
    throw new Error('Enter current and new password.');
  }
  if (newPassword.length < 4) {
    throw new Error('New password must be at least 4 characters.');
  }
  if (currentPassword === newPassword) {
    throw new Error('New password must be different from your current password.');
  }

  const data = await getSheetRows(STUDENT_LIST_SHEET, { skipCache: true });
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) !== String(studentId)) continue;
    const { assertStudentPortalAccess } = require('./studentPortalAccess');
    await assertStudentPortalAccess(studentId, String(data[i][2] || ''));
    const rowPw = String(data[i][LOGIN_PW_COL] || '').trim();
    if (rowPw !== currentPassword) {
      throw new Error('Current password is incorrect.');
    }
    await updateRange(STUDENT_LIST_SHEET, 'F' + (i + 1), [[newPassword]]);
    return { ok: true, message: 'Password updated.' };
  }
  throw new Error('Student not found.');
}

module.exports = {
  ensureStudentLoginColumns,
  studentLogin,
  getStudentDashboard,
  changeStudentPassword
};
