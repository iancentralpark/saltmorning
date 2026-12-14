const express = require('express');
const { isSupabaseEnabled, shouldSyncPasswordsToSheet } = require('./supabaseClient');
const {
  listPortalLoginsForClass,
  resetPortalPasswordByTeacher,
  listManagedClasses,
  createClass,
  updateClass,
  reorderClasses,
  deleteClass,
  ensureOnlineClass,
  getStudentSchoolGrade,
  setStudentSchoolGrade
} = require('./supabaseStudentService');
const { syncStudentPasswordToSheet } = require('./studentPasswordSync');
const { getInitialData } = require('./initialService');
const {
  getClassSessionData,
  getClassWorkData,
  getClassSidebarCached,
  buildClassAttendanceFromCtx
} = require('./sessionService');
const {
  buildClassHomeworkFromCtx,
  listMyClassroomCourses,
  linkClassToClassroom,
  saveAndPostHomework,
  syncHomeworkClassroomForClassDate,
  getStudentHomeworkStatus,
  getStudentHomeworkCheck,
  getClassUncheckedHomework,
  checkClassUncheckedHomework,
  setHomeworkCompletion,
  setHomeworkCompletionBulk,
  setHomeworkFixNote,
  setHomeworkCheckOverride,
  getClassPendingHomework,
  isClassroomConfigured
} = require('./homeworkService');
const { saveAttendanceData } = require('./attendanceService');
const { getMonthlyReport } = require('./reportService');
const { getStudentHistory, updateStudentRecord, deleteStudentRecord } = require('./studentService');
const { getStudentStats } = require('./studentStatsService');
const {
  listClassStudents,
  getMakeupLessons,
  saveMakeupLesson,
  updateMakeupLesson,
  deleteMakeupLesson,
  setMakeupStatus
} = require('./makeupService');
const { studentLogin, getStudentDashboard, changeStudentPassword } = require('./studentPortalService');
const { requireStudentAuth } = require('./studentAuth');
const {
  signTeacherToken,
  verifyTeacherToken,
  readTeacherTokenFromRequest,
  requireTeacherAuth,
  teacherAllowedClassIds,
  teacherClassAllowed,
  setTeacherAuthCookie,
  clearTeacherAuthCookie
} = require('./teacherAuth');
const { getBuddyStatus, askEnglishBuddy, streamEnglishBuddy, listBuddyUsageForClass, listBuddyMonitorRoster, refillBuddyUsage, refillBuddyUsageForClass, getTeacherBuddyStatus, streamTeacherVirtualMrPark, TEACHER_BUDDY_ID, TEACHER_BUDDY_CLASS } = require('./englishBuddyService');
const { getBuddyChatHistory, clearBuddyChatHistory } = require('./englishBuddyHistoryService');
const { listAbuseFlagsForClass, listAbuseFlagsAll, reviewAbuseFlag, getAbuseFlagChatLog, unlockBuddyAbuse } = require('./englishBuddyAbuseService');
const { listTeacherActivity } = require('./teacherActivityService');
const {
  bulkUpsertWords,
  listWords: listVocabWords,
  getWordBankStats,
  deleteWord: deleteVocabWord,
  getClassSettings: getVocabClassSettings,
  saveClassSettings: saveVocabClassSettings,
  getClassOverview: getVocabClassOverview,
  getStudentVocabDetail,
  overrideStudentState: overrideVocabStudentState,
  setStudentLadder: setVocabStudentLadder,
  grantExtraDailySessions: grantVocabExtraDailySessions,
  setStudentDailySetsCap: setVocabStudentDailySetsCap,
  manualGrantReward: manualGrantVocabReward,
  getGenerationJob: getVocabGenerationJob,
  listActiveGenerationJobs: listActiveVocabGenerationJobs
} = require('./vocabLearningService');
const {
  startGenerationJob: startVocabGenerationJob,
  startEnrichmentJob: startVocabEnrichmentJob,
  cancelGenerationJob: cancelVocabGenerationJob
} = require('./vocabWordGenService');
const {
  getClassOverview: getGrammarClassOverview,
  getQuestionStats: getGrammarQuestionStats
} = require('./grammarLearningService');
const { listTenants: listGrammarTenants } = require('./grammarTenant');
const {
  getThread,
  markMessagesRead,
  getStudentUnreadCount,
  getInboxForClass,
  getGlobalInbox,
  getUnreadTotalForClass,
  getUnreadTotalGlobal,
  studentSendMessage,
  teacherSendMessage,
  deleteThread,
  studentSendAttachment,
  teacherSendAttachment
} = require('./messageService');
const {
  getMessengerLock,
  setMessengerFreeze
} = require('./messengerLockService');
const {
  groupLuckyTickets,
  saveLuckyDrawTicket,
  purchaseLuckyDrawTicket,
  saveLuckyDrawTicketsBulk,
  purchaseLuckyDrawTicketsBulk,
  studentPurchaseLuckyDraw,
  getStudentLuckySpinStatus,
  listStudentLuckyTickets,
  redeemLuckyTicket,
  transferLuckyTicket,
  studentTransferLuckyTicket,
  listThiefStealTargets,
  peekThiefTargetTickets,
  useThiefSteal,
  ackThiefVictimNotice,
  listLuckyTransfersForClass,
  fuseLuckyTickets,
  sellLuckyTickets,
  listTicketSellPrices,
  listFusionRecipes,
  executeUnluckyDraw
} = require('./luckyDrawService');
const {
  getLuckyDrawConfig,
  getActiveClientTiers,
  saveLuckyDrawConfig
} = require('./luckyDrawConfigService');
const { addManualPendingHomework, addManualPendingHomeworkBatch } = require('./manualHomeworkService');
const { withdrawStudent, listWithdrawnStudents, reinstateStudent } = require('./withdrawnStudentService');
const {
  startStudentLeave,
  endStudentLeave,
  listStudentLeaves,
  getActiveLeaveRecord
} = require('./leaveService');
const {
  listPlannedAttendance,
  getPlannedAttendanceCalendar,
  createPlannedAttendance,
  cancelPlannedAttendance
} = require('./plannedAttendanceService');
const { addEnrolledStudent, renameStudent, reorderClassStudents, moveStudentToClass } = require('./studentListService');
const {
  applyDollarAdjustment,
  getStudentDollarBalance,
  listDollarTransactions
} = require('./dollarService');
const { toggleChambitRead, setChambitComboManual } = require('./chambitService');
const {
  getStampBoard,
  addStamp,
  removeStamp,
  redeemStampBoard,
  syncStampBoard
} = require('./stampBoardService');
const {
  getClassTextbookData,
  addTextbookToQueue,
  updateTextbookQueueItem,
  deleteTextbookQueueItem,
  addClassTextbook,
  updateClassTextbook,
  completeClassTextbook,
  saveTextbookProgress
} = require('./textbookService');
const {
  uploadLessonPlanSource,
  listLessonPlanSources,
  deleteLessonPlanSource,
  generateLessonPlans,
  listLessonPlans,
  updateLessonPlan,
  deleteLessonPlan,
  setLessonPlanStatus,
  assignSequentialDates,
  setLessonPlanDate,
  pushLessonPlanAndFollowing
} = require('./lessonPlanService');
const {
  uploadSource: uploadTntSource,
  listSources: listTntSources,
  deleteSource: deleteTntSource,
  generateQuestions: generateTntQuestions,
  listDecks: listTntDecks,
  getDeck: getTntDeck,
  saveDeck: saveTntDeck,
  deleteDeck: deleteTntDeck,
  listCategories: listTntCategories,
  createCategory: createTntCategory,
  deleteCategory: deleteTntCategory,
  listBankQuestions: listTntBankQuestions,
  saveBankQuestions: saveTntBankQuestions,
  deleteBankQuestion: deleteTntBankQuestion,
  buildDeckFromBank: buildTntDeckFromBank
} = require('./tntDiceService');
const { generateVocabWorksheet, saveVocabWorksheet, listVocabWorksheets, getVocabWorksheet, deleteVocabWorksheet } = require('./vocabTestService');
const {
  uploadBook,
  listBooks,
  getBook,
  deleteBook,
  generateUnitQuestions,
  listClassStudents: listBookClassStudents,
  assignUnits,
  listResults,
  progressForBook,
  cancelAssignments,
  closeAssignments,
  getAssignmentForTeacher,
  listForStudent,
  getAssignmentForStudent,
  submitAssignment
} = require('./bookHomeworkService');
const {
  generateDraft: generateCerDraft,
  regenerateItem: regenerateCerItem,
  updateItem: updateCerItem,
  assignSet: assignCerSet,
  listSets: listCerSets,
  getSet: getCerSet,
  progressForSet: cerProgress,
  getSubmissionForTeacher: getCerSubmission,
  overrideScores: overrideCerScores,
  closeSubmissions: closeCerSubmissions,
  deleteSet: deleteCerSet,
  listForStudent: listCerForStudent,
  getForStudent: getCerForStudent,
  submitForStudent: submitCerForStudent
} = require('./cerHomeworkService');
const {
  getClassRules,
  saveClassRules,
  getClassAnnouncement,
  saveClassAnnouncement,
  getClassUpcomingEvents,
  getClassEventsEditData,
  addClassEvent,
  deleteClassEvent,
  getClassVideo,
  saveClassVideo,
  getClassBooksToReturn,
  getLibraryEditData,
  addLibraryBooks,
  markLibraryBookReturned
} = require('./sidebarService');
const { getClassCalendarData } = require('./calendarService');
const { saveClassLogEntry, getClassLogEntry } = require('./classLogService');
const { isGeminiConfigured, getGeminiCallStats } = require('./geminiService');
const {
  isClaudeConfigured,
  askClaude,
  streamAskClaude,
  teacherClaudeOptions,
  getClaudeCallStats
} = require('./claudeService');
const { notifyNewMessage, notifyThreadRead, notifyThreadCleared, isRealtimeEnabled } = require('./realtime');
const { buildRequestContext } = require('./sheets');
const { TEACHER_GATE_PASSWORD, LUCKY_DRAW_PURCHASE_COST, isTeacherLoginId, isBrooksLogin, BROOKS_PASSWORD, BROOKS_CLASS_IDS, BROOKS_HOME } = require('./config');

const router = express.Router();

function teacherChatPersona(req) {
  return req.teacherSession && req.teacherSession.persona === 'brooks' ? 'brooks' : 'mrpark';
}

function studentChatPersona(req) {
  const raw = String((req.query && req.query.teacher) || (req.body && req.body.teacher) || '').toLowerCase();
  if (raw !== 'brooks') return 'mrpark';
  const classId = req.studentSession && req.studentSession.classId;
  if (BROOKS_CLASS_IDS.indexOf(String(classId)) < 0) return 'mrpark';
  return 'brooks';
}

function chatTeachersForClass(classId) {
  const teachers = [{ id: 'mrpark', name: 'Mr. Park' }];
  if (BROOKS_CLASS_IDS.indexOf(String(classId)) >= 0) {
    teachers.push({ id: 'brooks', name: 'Ms. Brooks' });
  }
  return teachers;
}

const PUBLIC_API_ROUTES = new Set([
  'GET /health',
  'POST /teacher/login',
  'POST /teacher-gate',
  'POST /teacher/logout',
  'POST /portal/login',
  'POST /student/login',
  'POST /internal/homework-submit-notify'
]);

function isPublicApiRoute(req) {
  const key = req.method + ' ' + req.path;
  if (PUBLIC_API_ROUTES.has(key)) return true;
  if (req.path.startsWith('/student/')) return true;
  // Salt Morning / internal service callbacks — each route checks its own secret.
  if (req.path.startsWith('/internal/')) return true;
  // Multi-tenant Vocab engine surface — auth is VOCAB_ENGINE_TOKEN inside vocabV1Routes.
  if (req.path === '/vocab/v1' || req.path.startsWith('/vocab/v1/')) return true;
  // Platform admin has its own login + session (not teacher gate).
  if (req.path === '/vocab/platform' || req.path.startsWith('/vocab/platform/')) return true;
  // Multi-tenant Grammar Booster — auth is X-Tenant-API-Key / GRAMMAR_ENGINE_TOKEN inside grammarV1Routes.
  if (req.path === '/v1/grammar' || req.path.startsWith('/v1/grammar/')) return true;
  return false;
}

function readRememberFlag(body) {
  body = body || {};
  if (body.rememberMe != null) return !!body.rememberMe;
  if (body.stayLoggedIn != null) return !!body.stayLoggedIn;
  if (body.remember != null) return !!body.remember;
  return true;
}

function issueTeacherLogin(req, res) {
  const body = req.body || {};
  const loginId = String(body.loginId || body.username || '').trim();
  const password = String(body.password || '');
  const rememberMe = readRememberFlag(body);
  const { teacherTtlMs } = require('./teacherAuth');
  let tokenOpts = { rememberMe: rememberMe };
  let persona = 'mrpark';
  let home = '/class';

  if (isBrooksLogin(loginId)) {
    if (password !== BROOKS_PASSWORD) {
      return res.status(401).json({ error: 'Incorrect login ID or password.' });
    }
    persona = 'brooks';
    home = BROOKS_HOME;
    tokenOpts.persona = 'brooks';
    tokenOpts.classIds = BROOKS_CLASS_IDS.slice();
  } else {
    if (!TEACHER_GATE_PASSWORD) {
      return res.status(503).json({ error: 'Teacher access is not configured yet.' });
    }
    // Unified portal requires ID; legacy password-only still allowed when ID omitted.
    if (loginId && !isTeacherLoginId(loginId)) {
      return res.status(401).json({ error: 'Incorrect login ID or password.' });
    }
    if (password !== TEACHER_GATE_PASSWORD) {
      return res.status(401).json({ error: 'Incorrect login ID or password.' });
    }
  }

  const token = signTeacherToken(tokenOpts);
  setTeacherAuthCookie(res, req, token, rememberMe
    ? { maxAgeSec: Math.floor(teacherTtlMs(true) / 1000) }
    : { sessionOnly: true });
  res.json({ ok: true, role: 'teacher', persona: persona, home: home, token, rememberMe: rememberMe });
}

async function issuePortalLogin(req, res) {
  const body = req.body || {};
  const loginId = String(body.loginId || body.username || '').trim();
  const password = String(body.password || '');
  const rememberMe = readRememberFlag(body);
  if (!loginId || !password) {
    return res.status(400).json({ error: 'Enter login ID and password.' });
  }

  if (isBrooksLogin(loginId) || isTeacherLoginId(loginId)) {
    return issueTeacherLogin(req, res);
  }

  try {
    const result = await studentLogin(loginId, password, { rememberMe: rememberMe });
    res.json(Object.assign({ ok: true, role: 'student', rememberMe: rememberMe }, result));
  } catch (e) {
    console.error('POST /portal/login student', e.message || e);
    res.status(401).json({ error: e.message || 'Incorrect login ID or password.' });
  }
}

router.use((req, res, next) => {
  if (isPublicApiRoute(req)) return next();
  return requireTeacherAuth(req, res, next);
});

router.use((req, res, next) => {
  const ids = teacherAllowedClassIds(req.teacherSession);
  if (!ids) return next();
  if (req.path === '/classes/online' || req.path === '/classes/reorder') {
    return res.status(403).json({ error: 'That class is not on this page.' });
  }
  if (req.path === '/classes' && req.method === 'POST') {
    return res.status(403).json({ error: 'That class is not on this page.' });
  }
  const found = [];
  if (req.query && req.query.classId) found.push(req.query.classId);
  const body = req.body;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    if (body.classId) found.push(body.classId);
    if (body.class_id) found.push(body.class_id);
    if (body.newClassId) found.push(body.newClassId);
  }
  for (let i = 0; i < found.length; i++) {
    if (!teacherClassAllowed(req.teacherSession, found[i])) {
      return res.status(403).json({ error: 'That class is not on this page.' });
    }
  }
  next();
});

router.param('classId', function(req, res, next, classId) {
  if (!teacherClassAllowed(req.teacherSession, classId)) {
    return res.status(403).json({ error: 'That class is not on this page.' });
  }
  next();
});

router.post('/portal/login', issuePortalLogin);

router.post('/teacher/login', issueTeacherLogin);

router.post('/teacher-gate', issueTeacherLogin);

router.post('/teacher/logout', (req, res) => {
  clearTeacherAuthCookie(res, req);
  res.json({ ok: true });
});

router.get('/teacher/session', (req, res) => {
  const token = readTeacherTokenFromRequest(req);
  const session = verifyTeacherToken(token);
  if (!session) return res.status(401).json({ error: 'Teacher login required.' });
  const brooks = session.persona === 'brooks';
  res.json({
    ok: true,
    token: token,
    persona: session.persona,
    classIds: session.classIds,
    home: brooks ? BROOKS_HOME : '/class',
    displayName: brooks ? 'Ms. Brooks' : 'Mr. Park',
    title: brooks ? "Ms. Brooks's Class" : "Mr. Park's Class"
  });
});

router.get('/health', (req, res) => {
  res.json({
    ok: true,
    service: 'mrpark-class-api',
    portalBuild: '2026-12-14.2',
    pwaEnabled: true,
    phase: 5,
    supabase: isSupabaseEnabled(),
    supabasePhase1: isSupabaseEnabled() ? ['classes', 'students', 'messages'] : null,
    supabasePhase2: isSupabaseEnabled()
      ? ['dollars', 'attendance', 'homework', 'classroom_map']
      : null,
    supabasePhase3: isSupabaseEnabled()
      ? ['chambit', 'textbooks', 'lucky_draw', 'makeup', 'leave', 'library', 'sidebar', 'withdrawn']
      : null,
    supabasePhase4: isSupabaseEnabled()
      ? ['class_log_daily', 'class_log_student_marks']
      : null,
    supabasePhase5: isSupabaseEnabled() ? ['students.login_password'] : null,
    supabaseMigrationComplete: isSupabaseEnabled(),
    messagesViaSupabase: isSupabaseEnabled(),
    classLogDualWrite: isSupabaseEnabled(),
    realtimeMessenger: isRealtimeEnabled(),
    geminiViaAiSdk: true,
    classroomOAuth: isClassroomConfigured(),
    classroomViaGas: process.env.CLASSROOM_ON_NODE !== 'true',
    gemini: isGeminiConfigured(),
    geminiCallsToday: getGeminiCallStats(),
    claude: isClaudeConfigured(),
    claudeCallsToday: getClaudeCallStats(),
    chatProvider: isClaudeConfigured() ? 'claude' : (isGeminiConfigured() ? 'gemini' : 'none'),
    telegram: !!(
      String(process.env.TELEGRAM_BOT_TOKEN || '').trim() &&
      String(process.env.TELEGRAM_CHAT_ID || '').trim()
    ),
    webPush: require('./webPushService').vapidConfigured()
  });
});

router.get('/gemini/status', (req, res) => {
  // Ask Genius now uses Claude; keep this path for the existing Teacher UI.
  res.json({
    configured: isClaudeConfigured(),
    provider: isClaudeConfigured() ? 'claude' : 'none'
  });
});

router.post('/gemini/ask', async (req, res) => {
  try {
    const prompt = String(req.body.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'prompt is required' });
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    const result = await askClaude(prompt, history, teacherClaudeOptions());
    if (!result.ok) {
      return res.status(result.fallbackWeb ? 503 : 502).json(result);
    }
    res.json(result);
  } catch (e) {
    console.error('POST /gemini/ask', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/gemini/ask-stream', async (req, res) => {
  try {
    const prompt = String(req.body.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'prompt is required' });
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    await streamAskClaude(res, prompt, history, teacherClaudeOptions());
  } catch (e) {
    console.error('POST /gemini/ask-stream', e);
    if (!res.headersSent) {
      res.status(500).json({ error: e.message || 'Server error' });
    }
  }
});

function filterClassesForTeacher(session, classes) {
  const ids = teacherAllowedClassIds(session);
  if (!ids) return classes || [];
  return (classes || []).filter(function(c) {
    return c && ids.indexOf(String(c.id)) >= 0;
  });
}

router.get('/initial', async (req, res) => {
  try {
    const data = await getInitialData();
    res.json({
      classes: filterClassesForTeacher(req.teacherSession, data && data.classes)
    });
  } catch (e) {
    console.error('GET /initial', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/classes', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Class management requires Supabase.' });
    }
    res.json({ classes: filterClassesForTeacher(req.teacherSession, await listManagedClasses()) });
  } catch (e) {
    console.error('GET /classes', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/classes/online', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Class management requires Supabase.' });
    }
    res.json({ class: await ensureOnlineClass() });
  } catch (e) {
    console.error('GET /classes/online', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/classes', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Class management requires Supabase.' });
    }
    const body = req.body || {};
    res.json({ ok: true, class: await createClass(body) });
  } catch (e) {
    console.error('POST /classes', e);
    res.status(400).json({ error: e.message || 'Could not create class' });
  }
});

router.put('/classes/:classId', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Class management requires Supabase.' });
    }
    const body = req.body || {};
    res.json({ ok: true, class: await updateClass(req.params.classId, body) });
  } catch (e) {
    console.error('PUT /classes/:classId', e);
    res.status(400).json({ error: e.message || 'Could not update class' });
  }
});

router.post('/classes/reorder', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Class management requires Supabase.' });
    }
    const body = req.body || {};
    res.json(await reorderClasses(body.classIds));
  } catch (e) {
    console.error('POST /classes/reorder', e);
    res.status(400).json({ error: e.message || 'Could not reorder classes' });
  }
});

router.delete('/classes/:classId', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Class management requires Supabase.' });
    }
    res.json(await deleteClass(req.params.classId));
  } catch (e) {
    console.error('DELETE /classes/:classId', e);
    const status = e.code === 'CLASS_HAS_STUDENTS' ? 409 : 400;
    res.status(status).json({ error: e.message || 'Could not delete class', code: e.code || null });
  }
});

router.get('/session', async (req, res) => {
  try {
    const classId = req.query.classId;
    const date = req.query.date || '';
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await getClassSessionData(classId, date, { persona: teacherChatPersona(req) }));
  } catch (e) {
    console.error('GET /session', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/work', async (req, res) => {
  try {
    const { classId, date } = req.query;
    if (!classId || !date) return res.status(400).json({ error: 'classId and date are required' });
    res.json(await getClassWorkData(classId, date, { persona: teacherChatPersona(req) }));
  } catch (e) {
    console.error('GET /work', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/sidebar', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await getClassSidebarCached(classId));
  } catch (e) {
    console.error('GET /sidebar', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/attendance', async (req, res) => {
  try {
    const { classId, date } = req.query;
    if (!classId || !date) return res.status(400).json({ error: 'classId and date are required' });
    const ctx = await buildRequestContext(classId);
    res.json(await buildClassAttendanceFromCtx(ctx, date));
  } catch (e) {
    console.error('GET /attendance', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/homework', async (req, res) => {
  try {
    const { classId, date } = req.query;
    if (!classId || !date) return res.status(400).json({ error: 'classId and date are required' });
    const ctx = await buildRequestContext(classId);
    res.json(await buildClassHomeworkFromCtx(ctx, date, { persona: teacherChatPersona(req) }));
  } catch (e) {
    console.error('GET /homework', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/textbook', async (req, res) => {
  try {
    const { classId, date } = req.query;
    if (!classId || !date) return res.status(400).json({ error: 'classId and date are required' });
    res.json(await getClassTextbookData(classId, date));
  } catch (e) {
    console.error('GET /textbook', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/attendance', async (req, res) => {
  try {
    const { classId, dateStr, records } = req.body || {};
    if (!classId || !dateStr) return res.status(400).json({ error: 'classId and dateStr are required' });
    const message = await saveAttendanceData(classId, dateStr, records);
    res.json({ message });
  } catch (e) {
    console.error('POST /attendance', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/monthly-report', async (req, res) => {
  try {
    const { classId, year, month } = req.query;
    if (!classId || !year || !month) {
      return res.status(400).json({ error: 'classId, year, and month are required' });
    }
    res.json(await getMonthlyReport(classId, year, month));
  } catch (e) {
    console.error('GET /monthly-report', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student-history', async (req, res) => {
  try {
    const { classId, studentId } = req.query;
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    res.json(await getStudentHistory(classId, studentId));
  } catch (e) {
    console.error('GET /student-history', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student-record', async (req, res) => {
  try {
    const { classId, studentId, dateStr, attendance, vocabScore } = req.body || {};
    if (!classId || !studentId || !dateStr) {
      return res.status(400).json({ error: 'classId, studentId, and dateStr are required' });
    }
    const message = await updateStudentRecord(classId, studentId, dateStr, attendance, vocabScore);
    res.json({ message });
  } catch (e) {
    console.error('POST /student-record', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.delete('/student-record', async (req, res) => {
  try {
    const { classId, studentId, dateStr } = req.query || {};
    if (!classId || !studentId || !dateStr) {
      return res.status(400).json({ error: 'classId, studentId, and dateStr are required' });
    }
    const message = await deleteStudentRecord(classId, studentId, dateStr);
    res.json({ message });
  } catch (e) {
    console.error('DELETE /student-record', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student-stats', async (req, res) => {
  try {
    const { classId, studentId, period } = req.query;
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    res.json(await getStudentStats(classId, studentId, period));
  } catch (e) {
    console.error('GET /student-stats', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/students', async (req, res) => {
  try {
    const { classId } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await listClassStudents(classId));
  } catch (e) {
    console.error('GET /students', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/students/portal-logins', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Portal login lookup requires Supabase.' });
    }
    res.json({
      students: await listPortalLoginsForClass(classId, {
        skipCache: req.query.fresh === '1' || req.query.fresh === 'true'
      })
    });
  } catch (e) {
    console.error('GET /students/portal-logins', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/students/portal-password/reset', async (req, res) => {
  try {
    const { studentId, newPassword } = req.body || {};
    if (!studentId) return res.status(400).json({ error: 'studentId is required' });
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'Password reset requires Supabase.' });
    }
    res.json(await resetPortalPasswordByTeacher(studentId, newPassword));
  } catch (e) {
    console.error('POST /students/portal-password/reset', e);
    const msg = e.message || 'Reset failed';
    const status = /Enter|characters|not active|not found/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.get('/makeup', async (req, res) => {
  try {
    const { classId, studentId, status } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await getMakeupLessons(classId, studentId || '', status ? { status } : {}));
  } catch (e) {
    console.error('GET /makeup', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/makeup', async (req, res) => {
  try {
    const { classId, studentId, studentName, dateStr, startTime, endTime, notes } = req.body || {};
    if (!classId || !studentId || !dateStr) {
      return res.status(400).json({ error: 'classId, studentId, and dateStr are required' });
    }
    res.json(await saveMakeupLesson(classId, studentId, studentName, dateStr, startTime, endTime, notes, {}));
  } catch (e) {
    console.error('POST /makeup', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.put('/makeup/:makeupId', async (req, res) => {
  try {
    const { makeupId } = req.params;
    const { classId, studentId, studentName, dateStr, startTime, endTime, notes } = req.body || {};
    res.json(await updateMakeupLesson(makeupId, {
      classId, studentId, studentName, dateStr, startTime, endTime, notes
    }));
  } catch (e) {
    console.error('PUT /makeup', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.patch('/makeup/:makeupId/status', async (req, res) => {
  try {
    const { makeupId } = req.params;
    const { status } = req.body || {};
    res.json(await setMakeupStatus(makeupId, status));
  } catch (e) {
    console.error('PATCH /makeup/status', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.delete('/makeup/:makeupId', async (req, res) => {
  try {
    const { makeupId } = req.params;
    res.json(await deleteMakeupLesson(makeupId));
  } catch (e) {
    console.error('DELETE /makeup', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/dollar/balance', async (req, res) => {
  try {
    const studentId = req.query.studentId;
    if (!studentId) return res.status(400).json({ error: 'studentId is required' });
    res.json({ studentId: String(studentId), balance: await getStudentDollarBalance(studentId) });
  } catch (e) {
    console.error('GET /dollar/balance', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/dollar/transactions', async (req, res) => {
  try {
    const classId = req.query.classId;
    const studentId = req.query.studentId;
    if (!classId && !studentId) {
      return res.status(400).json({ error: 'classId or studentId is required' });
    }
    res.json(await listDollarTransactions({
      classId: classId || '',
      studentId: studentId || '',
      limit: req.query.limit
    }));
  } catch (e) {
    console.error('GET /dollar/transactions', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/dollar', async (req, res) => {
  try {
    const { classId, studentId, amount, reason } = req.body || {};
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    res.json(await applyDollarAdjustment(classId, studentId, amount, reason));
  } catch (e) {
    console.error('POST /dollar', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/stamp-board', async (req, res) => {
  try {
    const { classId } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await getStampBoard(classId));
  } catch (e) {
    console.error('GET /stamp-board', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/stamp-board/stamp', async (req, res) => {
  try {
    const { classId, studentId, xPct, yPct, rotDeg } = req.body || {};
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    res.json(await addStamp(classId, studentId, xPct, yPct, rotDeg));
  } catch (e) {
    console.error('POST /stamp-board/stamp', e);
    const status = e.code === 'STAMP_COLLISION' ? 409 : 500;
    res.status(status).json({ error: e.message || 'Server error' });
  }
});

router.post('/stamp-board/redeem', async (req, res) => {
  try {
    const { classId } = req.body || {};
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await redeemStampBoard(classId, { reason: 'stamp-board-manual' }));
  } catch (e) {
    console.error('POST /stamp-board/redeem', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/stamp-board/sync', async (req, res) => {
  try {
    const { classId, adds, removes } = req.body || {};
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await syncStampBoard(classId, adds, removes));
  } catch (e) {
    console.error('POST /stamp-board/sync', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.delete('/stamp-board/stamp/:stampId', async (req, res) => {
  try {
    const { classId } = req.query;
    const { stampId } = req.params;
    if (!classId || !stampId) return res.status(400).json({ error: 'classId and stampId are required' });
    res.json(await removeStamp(classId, stampId));
  } catch (e) {
    console.error('DELETE /stamp-board/stamp', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/chambit/toggle', async (req, res) => {
  try {
    const { classId, studentId, dateStr, action, allowedDays } = req.body || {};
    res.json(await toggleChambitRead(classId, studentId, dateStr, action, allowedDays));
  } catch (e) {
    console.error('POST /chambit/toggle', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/chambit/combo', async (req, res) => {
  try {
    const { studentId, comboCount } = req.body || {};
    res.json(await setChambitComboManual(studentId, comboCount));
  } catch (e) {
    console.error('POST /chambit/combo', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/class-log', async (req, res) => {
  try {
    const { classId, dateStr, lesson, homework, writing } = req.body || {};
    if (!classId || !dateStr) {
      return res.status(400).json({ error: 'classId and dateStr are required.' });
    }
    res.json(await saveClassLogEntry(classId, dateStr, lesson, homework, writing, {
      persona: teacherChatPersona(req)
    }));
  } catch (e) {
    console.error('POST /class-log', e);
    res.status(500).json({ error: e.message });
  }
});

router.get('/class-log', async (req, res) => {
  try {
    const { classId, date } = req.query;
    if (!classId || !date) {
      return res.status(400).json({ error: 'classId and date are required.' });
    }
    res.json(await getClassLogEntry(classId, date, { persona: teacherChatPersona(req) }));
  } catch (e) {
    console.error('GET /class-log', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/textbook/progress', async (req, res) => {
  try {
    const { classId, dateStr, records } = req.body || {};
    const message = await saveTextbookProgress(classId, dateStr, records);
    res.json({ message });
  } catch (e) {
    console.error('POST /textbook/progress', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/textbook/queue', async (req, res) => {
  try {
    const { classId, name, type, unitType, totalUnits } = req.body || {};
    res.json(await addTextbookToQueue(classId, name, type, unitType, totalUnits));
  } catch (e) {
    console.error('POST /textbook/queue', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.put('/textbook/queue/:queueId', async (req, res) => {
  try {
    const { name, type, unitType, totalUnits } = req.body || {};
    res.json(await updateTextbookQueueItem(req.params.queueId, name, type, unitType, totalUnits));
  } catch (e) {
    console.error('PUT /textbook/queue', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.delete('/textbook/queue/:queueId', async (req, res) => {
  try {
    res.json(await deleteTextbookQueueItem(req.params.queueId));
  } catch (e) {
    console.error('DELETE /textbook/queue', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/textbook', async (req, res) => {
  try {
    const { classId, name, type, unitType, totalUnits, startDateStr } = req.body || {};
    res.json(await addClassTextbook(classId, name, type, unitType, totalUnits, startDateStr));
  } catch (e) {
    console.error('POST /textbook', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.put('/textbook/:textbookId', async (req, res) => {
  try {
    const { name, type, unitType, totalUnits, startDateStr } = req.body || {};
    res.json(await updateClassTextbook(req.params.textbookId, name, type, unitType, totalUnits, startDateStr));
  } catch (e) {
    console.error('PUT /textbook', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/textbook/:textbookId/complete', async (req, res) => {
  try {
    res.json(await completeClassTextbook(req.params.textbookId));
  } catch (e) {
    console.error('POST /textbook/complete', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// ---- TNT Dice Challenge (Class Tools novel quiz + push-your-luck) ----

router.get('/tnt/sources', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ sources: await listTntSources(classId) });
  } catch (e) {
    console.error('GET /tnt/sources', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/tnt/sources', async (req, res) => {
  try {
    const { classId, title, fileName, dataBase64 } = req.body || {};
    if (!classId || !dataBase64) return res.status(400).json({ error: 'classId and dataBase64 are required' });
    const base64 = String(dataBase64).replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length > 30 * 1024 * 1024) {
      return res.status(413).json({ error: 'PDF is too large (max ~30MB).' });
    }
    res.json(await uploadTntSource({ classId, title, fileName, buffer }));
  } catch (e) {
    console.error('POST /tnt/sources', e);
    res.status(400).json({ error: e.message || 'Upload failed' });
  }
});

router.delete('/tnt/sources/:sourceId', async (req, res) => {
  try {
    const classId = (req.query && req.query.classId) || (req.body && req.body.classId);
    res.json(await deleteTntSource(req.params.sourceId, classId));
  } catch (e) {
    console.error('DELETE /tnt/sources', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/book-homework/books', async (req, res) => {
  try {
    const body = req.body || {};
    const base64 = String(body.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    if (!base64 || buffer.length < 100) return res.status(400).json({ error: 'Upload a PDF.' });
    if (buffer.length > 30 * 1024 * 1024) return res.status(413).json({ error: 'PDF is too large (max about 30MB).' });
    res.json(await uploadBook({
      persona: teacherChatPersona(req),
      title: body.title,
      fileName: body.fileName,
      buffer: buffer
    }));
  } catch (e) {
    console.error('POST /book-homework/books', e);
    res.status(400).json({ error: e.message || 'Upload failed' });
  }
});

router.get('/book-homework/books', async (req, res) => {
  try {
    res.json({ books: await listBooks(teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /book-homework/books', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/book-homework/books/:bookId', async (req, res) => {
  try {
    res.json(await getBook(req.params.bookId, teacherChatPersona(req)));
  } catch (e) {
    console.error('GET /book-homework/books/:id', e);
    res.status(400).json({ error: e.message || 'Could not load that book' });
  }
});

router.delete('/book-homework/books/:bookId', async (req, res) => {
  try {
    res.json(await deleteBook(req.params.bookId, teacherChatPersona(req)));
  } catch (e) {
    console.error('DELETE /book-homework/books/:id', e);
    res.status(400).json({ error: e.message || 'Could not delete that book' });
  }
});

router.post('/book-homework/units/:unitId/questions', async (req, res) => {
  try {
    res.json(await generateUnitQuestions(req.params.unitId, teacherChatPersona(req)));
  } catch (e) {
    console.error('POST /book-homework/units/:id/questions', e);
    res.status(400).json({ error: e.message || 'Could not write questions' });
  }
});

router.get('/book-homework/classes/:classId/students', async (req, res) => {
  try {
    res.json({ students: await listBookClassStudents(req.params.classId) });
  } catch (e) {
    console.error('GET /book-homework/classes/:id/students', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/book-homework/assign', async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await assignUnits({
      persona: teacherChatPersona(req),
      classId: body.classId,
      studentIds: body.studentIds,
      unitIds: body.unitIds
    }));
  } catch (e) {
    console.error('POST /book-homework/assign', e);
    res.status(400).json({ error: e.message || 'Could not assign homework' });
  }
});

router.get('/book-homework/books/:bookId/results', async (req, res) => {
  try {
    res.json(await listResults(req.params.bookId, teacherChatPersona(req)));
  } catch (e) {
    console.error('GET /book-homework/books/:id/results', e);
    res.status(400).json({ error: e.message || 'Could not load results' });
  }
});

router.get('/book-homework/assignments/:assignmentId', async (req, res) => {
  try {
    res.json(await getAssignmentForTeacher(req.params.assignmentId, teacherChatPersona(req)));
  } catch (e) {
    console.error('GET /book-homework/assignments/:id', e);
    res.status(400).json({ error: e.message || 'Could not load that result' });
  }
});

router.get('/book-homework/books/:bookId/progress', async (req, res) => {
  try {
    res.json(await progressForBook(req.params.bookId, teacherChatPersona(req), req.query.classId));
  } catch (e) {
    console.error('GET /book-homework/books/:id/progress', e);
    res.status(400).json({ error: e.message || 'Could not load progress' });
  }
});

router.post('/cer-homework/generate', async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await generateCerDraft({
      persona: teacherChatPersona(req),
      classId: body.classId,
      count: body.count,
      topic: body.topic
    }));
  } catch (e) {
    console.error('POST /cer-homework/generate', e);
    res.status(400).json({ error: e.message || 'Could not write the passages' });
  }
});

router.get('/cer-homework/sets', async (req, res) => {
  try {
    res.json({ sets: await listCerSets(teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /cer-homework/sets', e);
    res.status(500).json({ error: e.message || 'Could not load CER homework' });
  }
});

router.get('/cer-homework/sets/:setId', async (req, res) => {
  try {
    res.json(await getCerSet(req.params.setId, teacherChatPersona(req)));
  } catch (e) {
    console.error('GET /cer-homework/sets/:id', e);
    res.status(400).json({ error: e.message || 'Could not load that homework' });
  }
});

router.get('/cer-homework/sets/:setId/progress', async (req, res) => {
  try {
    res.json(await cerProgress(req.params.setId, teacherChatPersona(req)));
  } catch (e) {
    console.error('GET /cer-homework/sets/:id/progress', e);
    res.status(400).json({ error: e.message || 'Could not load progress' });
  }
});

router.post('/cer-homework/sets/:setId/assign', async (req, res) => {
  try {
    res.json(await assignCerSet(req.params.setId, teacherChatPersona(req)));
  } catch (e) {
    console.error('POST /cer-homework/sets/:id/assign', e);
    res.status(400).json({ error: e.message || 'Could not assign that homework' });
  }
});

router.delete('/cer-homework/sets/:setId', async (req, res) => {
  try {
    res.json(await deleteCerSet(req.params.setId, teacherChatPersona(req)));
  } catch (e) {
    console.error('DELETE /cer-homework/sets/:id', e);
    res.status(400).json({ error: e.message || 'Could not delete that homework' });
  }
});

router.post('/cer-homework/sets/:setId/items/:itemId/regenerate', async (req, res) => {
  try {
    res.json(await regenerateCerItem(req.params.setId, req.params.itemId, teacherChatPersona(req)));
  } catch (e) {
    console.error('POST /cer-homework/items/regenerate', e);
    res.status(400).json({ error: e.message || 'Could not rewrite that passage' });
  }
});

router.put('/cer-homework/sets/:setId/items/:itemId', async (req, res) => {
  try {
    res.json(await updateCerItem(req.params.setId, req.params.itemId, teacherChatPersona(req), req.body || {}));
  } catch (e) {
    console.error('PUT /cer-homework/items', e);
    res.status(400).json({ error: e.message || 'Could not save that passage' });
  }
});

router.get('/cer-homework/submissions/:submissionId', async (req, res) => {
  try {
    res.json(await getCerSubmission(req.params.submissionId, teacherChatPersona(req)));
  } catch (e) {
    console.error('GET /cer-homework/submissions/:id', e);
    res.status(400).json({ error: e.message || 'Could not load that response' });
  }
});

router.post('/cer-homework/submissions/close', async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await closeCerSubmissions(teacherChatPersona(req), body.submissionIds));
  } catch (e) {
    console.error('POST /cer-homework/submissions/close', e);
    res.status(400).json({ error: e.message || 'Could not hide that banner' });
  }
});

router.post('/cer-homework/submissions/:submissionId/scores', async (req, res) => {
  try {
    res.json(await overrideCerScores(req.params.submissionId, teacherChatPersona(req), req.body || {}));
  } catch (e) {
    console.error('POST /cer-homework/submissions/:id/scores', e);
    res.status(400).json({ error: e.message || 'Could not change that score' });
  }
});

router.post('/book-homework/assignments/close', async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await closeAssignments(teacherChatPersona(req), body.assignmentIds));
  } catch (e) {
    console.error('POST /book-homework/assignments/close', e);
    res.status(400).json({ error: e.message || 'Could not hide that banner' });
  }
});

router.post('/book-homework/assignments/cancel', async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await cancelAssignments(teacherChatPersona(req), body.assignmentIds));
  } catch (e) {
    console.error('POST /book-homework/assignments/cancel', e);
    res.status(400).json({ error: e.message || 'Could not cancel homework' });
  }
});

router.post('/vocab-test/generate', async (req, res) => {
  try {
    const body = req.body || {};
    const worksheet = await generateVocabWorksheet(body);
    let saved = null;
    try {
      saved = await saveVocabWorksheet({
        persona: teacherChatPersona(req),
        classId: body.classId,
        worksheet: worksheet
      });
    } catch (saveError) {
      console.error('POST /vocab-test/generate save', saveError);
    }
    res.json({ ok: true, worksheet: worksheet, saved: saved });
  } catch (e) {
    console.error('POST /vocab-test/generate', e);
    res.status(400).json({ error: e.message || 'Could not generate the worksheet' });
  }
});

router.get('/vocab-test/sheets', async (req, res) => {
  try {
    res.json({ sheets: await listVocabWorksheets(teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /vocab-test/sheets', e);
    res.status(500).json({ error: e.message || 'Could not load saved sheets' });
  }
});

router.get('/vocab-test/sheets/:id', async (req, res) => {
  try {
    const worksheet = await getVocabWorksheet(req.params.id, teacherChatPersona(req));
    if (!worksheet) return res.status(404).json({ error: 'That saved sheet was not found.' });
    res.json({ ok: true, worksheet: worksheet });
  } catch (e) {
    console.error('GET /vocab-test/sheets/:id', e);
    res.status(500).json({ error: e.message || 'Could not open that sheet' });
  }
});

router.delete('/vocab-test/sheets/:id', async (req, res) => {
  try {
    res.json(await deleteVocabWorksheet(req.params.id, teacherChatPersona(req)));
  } catch (e) {
    console.error('DELETE /vocab-test/sheets/:id', e);
    res.status(500).json({ error: e.message || 'Could not remove that sheet' });
  }
});

router.post('/tnt/generate', async (req, res) => {
  try {
    const body = req.body || {};
    if (!body.sourceId) return res.status(400).json({ error: 'sourceId is required' });
    res.json(await generateTntQuestions(body));
  } catch (e) {
    console.error('POST /tnt/generate', e);
    res.status(400).json({ error: e.message || 'Could not generate questions' });
  }
});

router.get('/tnt/decks', async (req, res) => {
  try {
    if (!req.query.classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ decks: await listTntDecks(req.query.classId) });
  } catch (e) {
    console.error('GET /tnt/decks', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/tnt/decks/:deckId', async (req, res) => {
  try {
    res.json({ deck: await getTntDeck(req.params.deckId, req.query.classId) });
  } catch (e) {
    console.error('GET /tnt/decks/:id', e);
    res.status(404).json({ error: e.message || 'Deck not found' });
  }
});

router.post('/tnt/decks', async (req, res) => {
  try {
    res.json({ deck: await saveTntDeck(req.body || {}) });
  } catch (e) {
    console.error('POST /tnt/decks', e);
    res.status(400).json({ error: e.message || 'Could not save deck' });
  }
});

router.delete('/tnt/decks/:deckId', async (req, res) => {
  try {
    const classId = (req.query && req.query.classId) || (req.body && req.body.classId);
    res.json(await deleteTntDeck(req.params.deckId, classId));
  } catch (e) {
    console.error('DELETE /tnt/decks', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/tnt/bank/categories', async (req, res) => {
  try {
    if (!req.query.classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ categories: await listTntCategories(req.query.classId) });
  } catch (e) {
    console.error('GET /tnt/bank/categories', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/tnt/bank/categories', async (req, res) => {
  try {
    const { classId, name } = req.body || {};
    res.json({ category: await createTntCategory(classId, name) });
  } catch (e) {
    console.error('POST /tnt/bank/categories', e);
    res.status(400).json({ error: e.message || 'Could not create category' });
  }
});

router.delete('/tnt/bank/categories/:categoryId', async (req, res) => {
  try {
    const classId = (req.query && req.query.classId) || (req.body && req.body.classId);
    res.json(await deleteTntCategory(req.params.categoryId, classId));
  } catch (e) {
    console.error('DELETE /tnt/bank/categories', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/tnt/bank/questions', async (req, res) => {
  try {
    if (!req.query.classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ questions: await listTntBankQuestions(req.query.classId, req.query.categoryId) });
  } catch (e) {
    console.error('GET /tnt/bank/questions', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/tnt/bank/questions', async (req, res) => {
  try {
    res.json(await saveTntBankQuestions(req.body || {}));
  } catch (e) {
    console.error('POST /tnt/bank/questions', e);
    res.status(400).json({ error: e.message || 'Could not save questions' });
  }
});

router.delete('/tnt/bank/questions/:questionId', async (req, res) => {
  try {
    const classId = (req.query && req.query.classId) || (req.body && req.body.classId);
    res.json(await deleteTntBankQuestion(req.params.questionId, classId));
  } catch (e) {
    console.error('DELETE /tnt/bank/questions', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/tnt/bank/build-deck', async (req, res) => {
  try {
    res.json({ deck: await buildTntDeckFromBank(req.body || {}) });
  } catch (e) {
    console.error('POST /tnt/bank/build-deck', e);
    res.status(400).json({ error: e.message || 'Could not build deck' });
  }
});

// ---- Lesson Plan Generator (AI-assisted daily lesson plans) ----

router.get('/lesson-plans/sources', async (req, res) => {
  try {
    const { classId, textbookId } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ sources: await listLessonPlanSources(classId, textbookId) });
  } catch (e) {
    console.error('GET /lesson-plans/sources', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lesson-plans/sources', async (req, res) => {
  try {
    const { classId, textbookId, kind, fileName, dataBase64 } = req.body || {};
    if (!classId || !dataBase64) return res.status(400).json({ error: 'classId and dataBase64 are required' });
    const base64 = String(dataBase64).replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length > 30 * 1024 * 1024) {
      return res.status(413).json({ error: 'PDF is too large (max ~30MB).' });
    }
    res.json(await uploadLessonPlanSource({ classId, textbookId, kind, fileName, buffer }));
  } catch (e) {
    console.error('POST /lesson-plans/sources', e);
    res.status(400).json({ error: e.message || 'Upload failed' });
  }
});

router.delete('/lesson-plans/sources/:sourceId', async (req, res) => {
  try {
    res.json(await deleteLessonPlanSource(req.params.sourceId));
  } catch (e) {
    console.error('DELETE /lesson-plans/sources', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/lesson-plans', async (req, res) => {
  try {
    const { classId, textbookId } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ plans: await listLessonPlans(classId, textbookId) });
  } catch (e) {
    console.error('GET /lesson-plans', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lesson-plans/generate', async (req, res) => {
  try {
    const plans = await generateLessonPlans(req.body || {});
    res.json({ plans });
  } catch (e) {
    console.error('POST /lesson-plans/generate', e);
    res.status(400).json({ error: e.message || 'Generation failed' });
  }
});

router.post('/lesson-plans/assign-dates', async (req, res) => {
  try {
    const { classId, textbookId, startDate } = req.body || {};
    if (!classId || !textbookId) return res.status(400).json({ error: 'classId and textbookId are required' });
    res.json({ plans: await assignSequentialDates(classId, textbookId, startDate) });
  } catch (e) {
    console.error('POST /lesson-plans/assign-dates', e);
    res.status(400).json({ error: e.message || 'Could not assign dates' });
  }
});

router.put('/lesson-plans/:id', async (req, res) => {
  try {
    res.json(await updateLessonPlan(req.params.id, req.body || {}));
  } catch (e) {
    console.error('PUT /lesson-plans', e);
    res.status(400).json({ error: e.message || 'Update failed' });
  }
});

router.delete('/lesson-plans/:id', async (req, res) => {
  try {
    res.json(await deleteLessonPlan(req.params.id));
  } catch (e) {
    console.error('DELETE /lesson-plans', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lesson-plans/:id/status', async (req, res) => {
  try {
    res.json(await setLessonPlanStatus(req.params.id, (req.body || {}).status));
  } catch (e) {
    console.error('POST /lesson-plans/status', e);
    res.status(400).json({ error: e.message || 'Update failed' });
  }
});

router.post('/lesson-plans/:id/date', async (req, res) => {
  try {
    res.json(await setLessonPlanDate(req.params.id, (req.body || {}).date));
  } catch (e) {
    console.error('POST /lesson-plans/date', e);
    res.status(400).json({ error: e.message || 'Update failed' });
  }
});

router.post('/lesson-plans/:id/push', async (req, res) => {
  try {
    res.json({ plans: await pushLessonPlanAndFollowing(req.params.id) });
  } catch (e) {
    console.error('POST /lesson-plans/push', e);
    res.status(400).json({ error: e.message || 'Could not push lesson plan forward' });
  }
});

router.get('/rules', async (req, res) => {
  try {
    res.json(await getClassRules(req.query.classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/rules', async (req, res) => {
  try {
    const { classId, rulesText } = req.body || {};
    res.json(await saveClassRules(classId, rulesText));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/announcement', async (req, res) => {
  try {
    res.json(await getClassAnnouncement(req.query.classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/announcement', async (req, res) => {
  try {
    const { classId, text } = req.body || {};
    res.json(await saveClassAnnouncement(classId, text));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/events', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (req.query.edit === '1') {
      return res.json(await getClassEventsEditData(classId));
    }
    res.json(await getClassUpcomingEvents(classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/events', async (req, res) => {
  try {
    const { classId, dateStr, description } = req.body || {};
    res.json(await addClassEvent(classId, dateStr, description));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.delete('/events/:eventId', async (req, res) => {
  try {
    res.json(await deleteClassEvent(req.params.eventId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/calendar', async (req, res) => {
  try {
    const classId = req.query.classId;
    const year = req.query.year;
    const month = req.query.month;
    let allowedDays = req.query.allowedDays;
    if (allowedDays) {
      allowedDays = String(allowedDays).split(',').map(Number).filter(n => !isNaN(n));
    } else {
      allowedDays = [];
    }
    res.json(await getClassCalendarData(classId, year, month, allowedDays));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/video', async (req, res) => {
  try {
    res.json(await getClassVideo(req.query.classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/video', async (req, res) => {
  try {
    const { classId, videoUrl } = req.body || {};
    res.json(await saveClassVideo(classId, videoUrl));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/library/return', async (req, res) => {
  try {
    res.json(await getClassBooksToReturn(req.query.classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/library/edit', async (req, res) => {
  try {
    res.json(await getLibraryEditData(req.query.classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/library/books', async (req, res) => {
  try {
    const { classId, studentId, titles } = req.body || {};
    res.json(await addLibraryBooks(classId, studentId, titles));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/library/return-book', async (req, res) => {
  try {
    res.json(await markLibraryBookReturned(req.body.bookId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/classroom/courses', async (req, res) => {
  try {
    res.json(await listMyClassroomCourses());
  } catch (e) {
    console.error('GET /classroom/courses', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/classroom/link', async (req, res) => {
  try {
    const { classId, courseId, courseName } = req.body || {};
    if (!classId || !courseId) return res.status(400).json({ error: 'classId and courseId are required' });
    res.json(await linkClassToClassroom(classId, courseId, courseName));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/homework/post', async (req, res) => {
  try {
    const {
      classId,
      dateStr,
      title,
      items,
      description,
      skipClassroom,
      includeChambit,
      includeVocabBooster
    } = req.body || {};
    if (!classId || !dateStr) return res.status(400).json({ error: 'classId and dateStr are required' });
    const itemList = items || (description ? [{ title: description }] : null);
    res.json(await saveAndPostHomework(classId, dateStr, title, itemList, {
      skipClassroom: !!skipClassroom,
      includeChambit: includeChambit !== false,
      includeVocabBooster: includeVocabBooster !== false,
      persona: teacherChatPersona(req)
    }));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/homework/sync-classroom', async (req, res) => {
  try {
    const {
      classId,
      dateStr,
      title,
      description,
      items,
      includeChambit,
      includeVocabBooster
    } = req.body || {};
    if (!classId || !dateStr) return res.status(400).json({ error: 'classId and dateStr are required' });
    res.json(await syncHomeworkClassroomForClassDate(classId, dateStr, {
      title,
      description,
      items,
      includeChambit: includeChambit !== false,
      includeVocabBooster: includeVocabBooster !== false,
      persona: teacherChatPersona(req)
    }));
  } catch (e) {
    console.error('POST /homework/sync-classroom', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/homework/student', async (req, res) => {
  try {
    const { classId, studentId } = req.query;
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    res.json(await getStudentHomeworkStatus(classId, studentId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/homework/student-check', async (req, res) => {
  try {
    const { classId, studentId, assignedDate } = req.query;
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    res.json(await getStudentHomeworkCheck(classId, studentId, assignedDate));
  } catch (e) {
    console.error('GET /homework/student-check', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/homework/class-pending', async (req, res) => {
  try {
    const { classId } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await getClassPendingHomework(classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/homework/completion', async (req, res) => {
  try {
    const { itemId, homeworkId, studentId, completed, classId, checkOutcome } = req.body || {};
    const id = itemId || homeworkId;
    if (!id || !studentId) return res.status(400).json({ error: 'itemId and studentId are required' });
    const options = {};
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'checkOutcome')) {
      options.checkOutcome = checkOutcome;
    }
    res.json(await setHomeworkCompletion(id, studentId, completed, classId, options));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/homework/class-unchecked', async (req, res) => {
  try {
    const { classId } = req.query;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await getClassUncheckedHomework(classId));
  } catch (e) {
    console.error('GET /homework/class-unchecked', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/homework/class-unchecked/check', async (req, res) => {
  try {
    const { classId } = req.body || {};
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await checkClassUncheckedHomework(classId));
  } catch (e) {
    console.error('POST /homework/class-unchecked/check', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/homework/completion/bulk', async (req, res) => {
  try {
    const { itemIds, studentId, classId } = req.body || {};
    if (!Array.isArray(itemIds) || !studentId || !classId) {
      return res.status(400).json({ error: 'itemIds, studentId, and classId are required' });
    }
    res.json(await setHomeworkCompletionBulk(itemIds, studentId, classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/homework/fix-note', async (req, res) => {
  try {
    const { itemId, studentId, fixNote, classId } = req.body || {};
    if (!itemId || !studentId) return res.status(400).json({ error: 'itemId and studentId are required' });
    res.json(await setHomeworkFixNote(itemId, studentId, fixNote, classId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/homework/check-override', async (req, res) => {
  try {
    const { classId, studentId, checkDate, done, total, clear } = req.body || {};
    if (!classId || !studentId || !checkDate) {
      return res.status(400).json({ error: 'classId, studentId, and checkDate are required' });
    }
    res.json(await setHomeworkCheckOverride(classId, studentId, checkDate, {
      clear: !!clear,
      done: done,
      total: total
    }));
  } catch (e) {
    console.error('POST /homework/check-override', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/homework/manual', async (req, res) => {
  try {
    const { classId, studentId, studentIds, title, description } = req.body || {};
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    const ids = Array.isArray(studentIds) && studentIds.length
      ? studentIds.map(function(sid) { return String(sid); }).filter(Boolean)
      : (studentId ? [String(studentId)] : []);
    if (!ids.length) return res.status(400).json({ error: 'studentId or studentIds is required' });
    if (ids.length === 1) {
      res.json(await addManualPendingHomework(classId, ids[0], title, description));
      return;
    }
    res.json(await addManualPendingHomeworkBatch(classId, ids, title, description));
  } catch (e) {
    console.error('POST /homework/manual', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/lucky-draw/config', async (req, res) => {
  try {
    const config = await getLuckyDrawConfig();
    res.json({
      tiers: config.tiers,
      activeTiers: getActiveClientTiers(config)
    });
  } catch (e) {
    console.error('GET /lucky-draw/config', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.put('/lucky-draw/config', async (req, res) => {
  try {
    const { tiers } = req.body || {};
    res.json(await saveLuckyDrawConfig(tiers));
  } catch (e) {
    console.error('PUT /lucky-draw/config', e);
    res.status(400).json({ error: e.message || 'Save failed' });
  }
});

router.post('/lucky-draw/purchase', async (req, res) => {
  try {
    const { classId, studentId, tier, prizeText } = req.body || {};
    if (!classId || !studentId || !prizeText) {
      return res.status(400).json({ error: 'classId, studentId, and prizeText are required' });
    }
    res.json(await purchaseLuckyDrawTicket(classId, studentId, tier, prizeText, LUCKY_DRAW_PURCHASE_COST));
  } catch (e) {
    console.error('POST /lucky-draw/purchase', e);
    const status = e.code === 'INSUFFICIENT_DOLLARS' ? 402 : 500;
    res.status(status).json({
      error: e.message || 'Purchase failed',
      code: e.code || undefined,
      balance: e.balance,
      cost: e.cost || LUCKY_DRAW_PURCHASE_COST
    });
  }
});

router.post('/lucky-draw/ticket', async (req, res) => {
  try {
    const { classId, studentId, tier, prizeText } = req.body || {};
    if (!classId || !studentId || !prizeText) {
      return res.status(400).json({ error: 'classId, studentId, and prizeText are required' });
    }
    res.json(await saveLuckyDrawTicket(classId, studentId, tier, prizeText));
  } catch (e) {
    console.error('POST /lucky-draw/ticket', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lucky-draw/tickets/bulk', async (req, res) => {
  try {
    const { classId, studentId, prizes, paid } = req.body || {};
    if (!classId || !studentId || !Array.isArray(prizes)) {
      return res.status(400).json({ error: 'classId, studentId, and prizes are required' });
    }
    const result = paid
      ? await purchaseLuckyDrawTicketsBulk(classId, studentId, prizes, LUCKY_DRAW_PURCHASE_COST)
      : await saveLuckyDrawTicketsBulk(classId, studentId, prizes);
    res.json(result);
  } catch (e) {
    console.error('POST /lucky-draw/tickets/bulk', e);
    const status = e.code === 'INSUFFICIENT_DOLLARS' ? 402 : 500;
    res.status(status).json({
      error: e.message || 'Save failed',
      code: e.code || undefined,
      balance: e.balance,
      cost: e.cost
    });
  }
});

router.get('/lucky-draw/student', async (req, res) => {
  try {
    const { classId, studentId } = req.query;
    if (!classId || !studentId) return res.status(400).json({ error: 'classId and studentId are required' });
    const tickets = await listStudentLuckyTickets(classId, studentId);
    res.json({
      tickets: groupLuckyTickets(tickets),
      totalCount: tickets.length
    });
  } catch (e) {
    console.error('GET /lucky-draw/student', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lucky-draw/transfer', async (req, res) => {
  try {
    const { ticketId, toStudentId } = req.body || {};
    if (!ticketId || !toStudentId) {
      return res.status(400).json({ error: 'ticketId and toStudentId are required' });
    }
    res.json(await transferLuckyTicket(ticketId, toStudentId, { actorType: 'teacher' }));
  } catch (e) {
    console.error('POST /lucky-draw/transfer', e);
    res.status(400).json({ error: e.message || 'Transfer failed' });
  }
});

router.get('/lucky-draw/transfers', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    const transfers = await listLuckyTransfersForClass(classId, {
      studentId: req.query.studentId || '',
      limit: req.query.limit
    });
    res.json({ transfers });
  } catch (e) {
    console.error('GET /lucky-draw/transfers', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lucky-draw/redeem', async (req, res) => {
  try {
    const { ticketId } = req.body || {};
    if (!ticketId) return res.status(400).json({ error: 'ticketId is required' });
    res.json(await redeemLuckyTicket(ticketId, { reason: 'teacher_redeem', actorType: 'teacher' }));
  } catch (e) {
    console.error('POST /lucky-draw/redeem', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/lucky-draw/unlucky', async (req, res) => {
  try {
    const { classId, studentId, allowNegative } = req.body || {};
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    res.json(await executeUnluckyDraw(classId, studentId, { allowNegative: !!allowNegative }));
  } catch (e) {
    console.error('POST /lucky-draw/unlucky', e);
    res.status(400).json({ error: e.message || 'Unlucky draw failed' });
  }
});

router.post('/students/withdraw', async (req, res) => {
  try {
    const { classId, studentId } = req.body || {};
    res.json(await withdrawStudent(classId, studentId));
  } catch (e) {
    console.error('POST /students/withdraw', e);
    res.status(400).json({ error: e.message || 'Withdraw failed' });
  }
});

router.get('/students/leave', async (req, res) => {
  try {
    const { classId, studentId } = req.query;
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const leaves = await listStudentLeaves(classId, studentId);
    const active = await getActiveLeaveRecord(classId, studentId);
    res.json({ leaves, active });
  } catch (e) {
    console.error('GET /students/leave', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/students/leave', async (req, res) => {
  try {
    const { classId, studentId, startDate, endDate, reason } = req.body || {};
    if (!classId || !studentId || !startDate || !endDate) {
      return res.status(400).json({ error: 'classId, studentId, startDate, and endDate are required' });
    }
    res.json(await startStudentLeave(classId, studentId, startDate, endDate, reason));
  } catch (e) {
    console.error('POST /students/leave', e);
    res.status(400).json({ error: e.message || 'Leave failed' });
  }
});

router.post('/students/leave/end', async (req, res) => {
  try {
    const { leaveId } = req.body || {};
    if (!leaveId) return res.status(400).json({ error: 'leaveId is required' });
    res.json(await endStudentLeave(leaveId));
  } catch (e) {
    console.error('POST /students/leave/end', e);
    res.status(400).json({ error: e.message || 'End leave failed' });
  }
});

router.get('/students/planned-attendance', async (req, res) => {
  try {
    const { classId, studentId } = req.query;
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    res.json({ items: await listPlannedAttendance(classId, studentId) });
  } catch (e) {
    console.error('GET /students/planned-attendance', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/students/planned-attendance/calendar', async (req, res) => {
  try {
    const { classId, studentId, year, month } = req.query;
    if (!classId || !studentId || !year || !month) {
      return res.status(400).json({ error: 'classId, studentId, year, and month are required' });
    }
    res.json(await getPlannedAttendanceCalendar(classId, studentId, year, month));
  } catch (e) {
    console.error('GET /students/planned-attendance/calendar', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/students/planned-attendance', async (req, res) => {
  try {
    const { classId, studentId, date, type, note } = req.body || {};
    if (!classId || !studentId || !date || !type) {
      return res.status(400).json({ error: 'classId, studentId, date, and type are required' });
    }
    res.json(await createPlannedAttendance(classId, studentId, date, type, note));
  } catch (e) {
    console.error('POST /students/planned-attendance', e);
    res.status(400).json({ error: e.message || 'Advance notice failed' });
  }
});

router.post('/students/planned-attendance/cancel', async (req, res) => {
  try {
    const { noticeId } = req.body || {};
    if (!noticeId) return res.status(400).json({ error: 'noticeId is required' });
    res.json(await cancelPlannedAttendance(noticeId));
  } catch (e) {
    console.error('POST /students/planned-attendance/cancel', e);
    res.status(400).json({ error: e.message || 'Cancel failed' });
  }
});

router.post('/students/enroll', async (req, res) => {
  try {
    const { classId, name, loginId, loginPassword } = req.body || {};
    const result = await addEnrolledStudent(classId, name, loginId, loginPassword);
    if (isSupabaseEnabled() && loginPassword && shouldSyncPasswordsToSheet()) {
      try {
        await syncStudentPasswordToSheet(result.studentId, String(loginPassword).trim());
      } catch (e) {
        console.error('enroll sheet password sync', e);
      }
    }
    res.json(result);
  } catch (e) {
    console.error('POST /students/enroll', e);
    res.status(400).json({ error: e.message || 'Enroll failed' });
  }
});

router.post('/students/reorder', async (req, res) => {
  try {
    const { classId, studentIds } = req.body || {};
    res.json(await reorderClassStudents(classId, studentIds));
  } catch (e) {
    console.error('POST /students/reorder', e);
    res.status(400).json({ error: e.message || 'Reorder failed' });
  }
});

router.put('/students/:studentId/name', async (req, res) => {
  try {
    const { classId, name } = req.body || {};
    res.json(await renameStudent(classId, req.params.studentId, name));
  } catch (e) {
    console.error('PUT /students/name', e);
    res.status(400).json({ error: e.message || 'Rename failed' });
  }
});

router.post('/students/move-class', async (req, res) => {
  try {
    const body = req.body || {};
    const classId = body.classId;
    const newClassId = body.newClassId;
    if (!teacherClassAllowed(req.teacherSession, classId) || !teacherClassAllowed(req.teacherSession, newClassId)) {
      return res.status(403).json({ error: 'That class is not on this page.' });
    }
    res.json(await moveStudentToClass(classId, body.studentId, newClassId));
  } catch (e) {
    console.error('POST /students/move-class', e);
    res.status(400).json({ error: e.message || 'Could not move student' });
  }
});

router.get('/students/:studentId/school-grade', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'School grade requires Supabase.' });
    }
    res.json(await getStudentSchoolGrade(req.params.studentId));
  } catch (e) {
    console.error('GET /students/:studentId/school-grade', e);
    res.status(400).json({ error: e.message || 'Could not load school grade' });
  }
});

router.put('/students/:studentId/school-grade', requireTeacherAuth, async (req, res) => {
  try {
    if (!isSupabaseEnabled()) {
      return res.status(503).json({ error: 'School grade requires Supabase.' });
    }
    const body = req.body || {};
    res.json(await setStudentSchoolGrade(req.params.studentId, body.schoolGrade));
  } catch (e) {
    console.error('PUT /students/:studentId/school-grade', e);
    res.status(400).json({ error: e.message || 'Could not save school grade' });
  }
});

router.get('/students/withdrawn', async (req, res) => {
  try {
    const classId = req.query.classId || '';
    res.json(await listWithdrawnStudents(classId));
  } catch (e) {
    console.error('GET /students/withdrawn', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/students/reinstate', async (req, res) => {
  try {
    const { classId, studentId } = req.body || {};
    res.json(await reinstateStudent(classId, studentId));
  } catch (e) {
    console.error('POST /students/reinstate', e);
    res.status(400).json({ error: e.message || 'Reinstate failed' });
  }
});

router.post('/student/login', async (req, res) => {
  try {
    const { loginId, password } = req.body || {};
    res.json(await studentLogin(loginId, password));
  } catch (e) {
    console.error('POST /student/login', e);
    res.status(401).json({ error: e.message || 'Login failed' });
  }
});

router.post('/student/change-password', requireStudentAuth, async (req, res) => {
  try {
    const { studentId } = req.studentSession;
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    if (String(newPassword || '').trim() !== String(confirmPassword || '').trim()) {
      return res.status(400).json({ error: 'New passwords do not match.' });
    }
    res.json(await changeStudentPassword(studentId, currentPassword, newPassword));
  } catch (e) {
    console.error('POST /student/change-password', e);
    const msg = e.message || 'Request failed';
    const status = /incorrect|match|Enter|different|characters|not active/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.get('/student/cer-homework', requireStudentAuth, async (req, res) => {
  try {
    res.json({ assignments: await listCerForStudent(req.studentSession.studentId) });
  } catch (e) {
    console.error('GET /student/cer-homework', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student/cer-homework/:submissionId', requireStudentAuth, async (req, res) => {
  try {
    res.json(await getCerForStudent(req.params.submissionId, req.studentSession.studentId));
  } catch (e) {
    console.error('GET /student/cer-homework/:id', e);
    res.status(400).json({ error: e.message || 'Could not open that homework' });
  }
});

router.post('/student/cer-homework/:submissionId/submit', requireStudentAuth, async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await submitCerForStudent(req.params.submissionId, req.studentSession.studentId, body.answers));
  } catch (e) {
    console.error('POST /student/cer-homework/:id/submit', e);
    res.status(400).json({ error: e.message || 'Could not submit' });
  }
});

router.get('/student/book-homework', requireStudentAuth, async (req, res) => {
  try {
    res.json({ assignments: await listForStudent(req.studentSession.studentId) });
  } catch (e) {
    console.error('GET /student/book-homework', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student/book-homework/:assignmentId', requireStudentAuth, async (req, res) => {
  try {
    res.json(await getAssignmentForStudent(req.params.assignmentId, req.studentSession.studentId));
  } catch (e) {
    console.error('GET /student/book-homework/:id', e);
    res.status(400).json({ error: e.message || 'Could not open that homework' });
  }
});

router.post('/student/book-homework/:assignmentId/submit', requireStudentAuth, async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await submitAssignment(req.params.assignmentId, req.studentSession.studentId, body.answers));
  } catch (e) {
    console.error('POST /student/book-homework/:id/submit', e);
    res.status(400).json({ error: e.message || 'Could not submit' });
  }
});

router.get('/student/oral-debrief', requireStudentAuth, async (req, res) => {
  try {
    const bridge = require('./oralDebriefBridge');
    if (!bridge.isConfigured()) return res.json({ configured: false, assignments: [] });
    const assignments = await bridge.morningAssignments(req.studentSession.studentId);
    res.json({ configured: true, assignments: assignments });
  } catch (e) {
    const status = e.statusCode || 0;
    if (status === 404) {
      return res.json({ configured: true, assignments: [], error: e.message });
    }
    console.error('GET /student/oral-debrief', e);
    res.json({
      configured: true,
      assignments: [],
      error: e.name === 'AbortError' ? 'Oral Debrief is unavailable right now.' : (e.message || 'Could not load Oral Debrief.')
    });
  }
});

router.get('/student/oral-debrief/launch', requireStudentAuth, async (req, res) => {
  try {
    const bridge = require('./oralDebriefBridge');
    if (!bridge.isConfigured()) {
      return res.status(503).json({ error: 'Oral Debrief is not available right now.' });
    }
    const assignmentId = String(req.query.assignmentId || '').trim();
    if (!assignmentId) return res.status(400).json({ error: 'assignmentId is required' });
    res.json({ url: bridge.launchUrl(req.studentSession.studentId, assignmentId) });
  } catch (e) {
    console.error('GET /student/oral-debrief/launch', e);
    res.status(500).json({ error: e.message || 'Could not open Oral Debrief.' });
  }
});

/**
 * Salt Morning Oral Debrief completion → teacher web push / Telegram.
 * Auth: shared DEBRIEF_LAUNCH_SECRET (same secret as launch tickets).
 */
router.post('/internal/homework-submit-notify', async (req, res) => {
  try {
    const secret = String(process.env.DEBRIEF_LAUNCH_SECRET || '').trim();
    const got = String(req.get('x-debrief-launch-secret') || (req.body && req.body.secret) || '').trim();
    if (!secret || !got || got !== secret) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const body = req.body || {};
    const { notifyTeacherHomeworkSubmit } = require('./homeworkNotify');
    await notifyTeacherHomeworkSubmit({
      kind: body.kind || 'Oral Debrief',
      studentName: body.studentName,
      classLabel: body.classLabel,
      title: body.title,
      score: body.score,
      maxScore: body.maxScore
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /internal/homework-submit-notify', e);
    res.status(500).json({ error: e.message || 'Notify failed' });
  }
});

router.get('/student/dashboard', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    res.json(await getStudentDashboard(studentId, classId));
  } catch (e) {
    console.error('GET /student/dashboard', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student/lucky-draw/recipes', requireStudentAuth, async (req, res) => {
  try {
    res.json({ recipes: listFusionRecipes() });
  } catch (e) {
    console.error('GET /student/lucky-draw/recipes', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student/lucky-draw/fuse', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const ticketIds = (req.body && req.body.ticketIds) || [];
    res.json(await fuseLuckyTickets(classId, studentId, ticketIds));
  } catch (e) {
    console.error('POST /student/lucky-draw/fuse', e);
    const msg = e.message || 'Upgrade failed';
    const status = /select|same tier|cannot be upgraded|not found|own tickets|Duplicate/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.post('/student/lucky-draw/sell', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const ticketIds = (req.body && req.body.ticketIds) || [];
    res.json(await sellLuckyTickets(classId, studentId, ticketIds));
  } catch (e) {
    console.error('POST /student/lucky-draw/sell', e);
    const msg = e.message || 'Sell failed';
    const status = /select|not found|Duplicate|own tickets/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.get('/student/lucky-draw/sell-prices', requireStudentAuth, async (req, res) => {
  try {
    res.json({ prices: listTicketSellPrices() });
  } catch (e) {
    console.error('GET /student/lucky-draw/sell-prices', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student/lucky-draw/transfer', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const ticketId = req.body && req.body.ticketId;
    const toStudentId = req.body && req.body.toStudentId;
    if (!ticketId || !toStudentId) {
      return res.status(400).json({ error: 'ticketId and toStudentId are required' });
    }
    res.json(await studentTransferLuckyTicket(classId, studentId, ticketId, toStudentId));
  } catch (e) {
    console.error('POST /student/lucky-draw/transfer', e);
    const msg = e.message || 'Transfer failed';
    const status = /own|not found|expired|already|not in|enrolled|Thief|cannot be given/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.get('/student/lucky-draw/thief/targets', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    res.json(await listThiefStealTargets(classId, studentId));
  } catch (e) {
    console.error('GET /student/lucky-draw/thief/targets', e);
    const status = e.code === 'NO_THIEF' || /Thief|need/i.test(e.message || '') ? 400 : 500;
    res.status(status).json({ error: e.message || 'Could not load targets', code: e.code || null });
  }
});

router.get('/student/lucky-draw/thief/peek', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const targetStudentId = String((req.query && req.query.studentId) || '').trim();
    if (!targetStudentId) {
      return res.status(400).json({ error: 'studentId is required' });
    }
    res.json(await peekThiefTargetTickets(classId, studentId, targetStudentId));
  } catch (e) {
    console.error('GET /student/lucky-draw/thief/peek', e);
    const status = e.code === 'NO_THIEF' || /Thief|need|yourself|not found|not in|enrolled/i.test(e.message || '') ? 400 : 500;
    res.status(status).json({ error: e.message || 'Could not peek tickets', code: e.code || null });
  }
});

router.post('/student/lucky-draw/thief/steal', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const body = req.body || {};
    res.json(await useThiefSteal(
      classId,
      studentId,
      body.thiefTicketId,
      body.targetTicketId
    ));
  } catch (e) {
    console.error('POST /student/lucky-draw/thief/steal', e);
    const msg = e.message || 'Steal failed';
    const status = /Thief|not found|expired|already|cannot|required|cancelled|yourself|not in/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.post('/student/lucky-draw/thief/ack', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const noticeId = req.body && (req.body.noticeId || req.body.transferId);
    res.json(await ackThiefVictimNotice(classId, studentId, noticeId));
  } catch (e) {
    console.error('POST /student/lucky-draw/thief/ack', e);
    const msg = e.message || 'Could not dismiss notice';
    const status = /required|not found|already/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.get('/student/lucky-draw/spin-status', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    res.json(await getStudentLuckySpinStatus(classId, studentId));
  } catch (e) {
    console.error('GET /student/lucky-draw/spin-status', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student/lucky-draw/spin', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    res.json(await studentPurchaseLuckyDraw(classId, studentId));
  } catch (e) {
    console.error('POST /student/lucky-draw/spin', e);
    const msg = e.message || 'Spin failed';
    let status = 500;
    if (e.code === 'INSUFFICIENT_DOLLARS' || e.code === 'DAILY_LIMIT') status = 400;
    else if (/enough dollars|only .* times|configured|weights|prizes/i.test(msg)) status = 400;
    res.status(status).json({
      error: msg,
      code: e.code || null,
      used: e.used,
      limit: e.limit,
      balance: e.balance,
      cost: e.cost
    });
  }
});

router.get('/student/stamp-board', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const board = await getStampBoard(classId);
    const sid = String(studentId);
    const myStampCount = (board.stamps || []).filter(function(s) {
      return String(s.studentId) === sid;
    }).length;
    res.json(Object.assign({}, board, { studentId: sid, myStampCount }));
  } catch (e) {
    console.error('GET /student/stamp-board', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student/messages', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const persona = studentChatPersona(req);
    const messages = await getThread(classId, studentId, req.query.limit, persona);
    const lock = await getMessengerLock(studentId, classId);
    try {
      const marked = await markMessagesRead(classId, studentId, 'student', persona);
      if (marked > 0) notifyThreadRead(classId, studentId, 'student');
    } catch (readErr) {
      console.error('GET /student/messages mark read', readErr);
    }
    res.json({
      messages,
      teacher: persona,
      teachers: chatTeachersForClass(classId),
      messengerFrozen: !!lock.locked,
      messengerLock: lock
    });
  } catch (e) {
    console.error('GET /student/messages', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student/messages/mark-read', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const persona = studentChatPersona(req);
    const marked = await markMessagesRead(classId, studentId, 'student', persona);
    if (marked > 0) notifyThreadRead(classId, studentId, 'student');
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /student/messages/mark-read', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student/messages', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const body = req.body && req.body.body;
    const studentName = req.body && req.body.studentName;
    const persona = studentChatPersona(req);
    const message = await studentSendMessage(studentId, classId, studentName, body, persona);
    notifyNewMessage(classId, studentId, message, persona);
    res.json({ ok: true, message });
  } catch (e) {
    console.error('POST /student/messages', e);
    const frozen = e && (e.code === 'MESSENGER_FROZEN' || /frozen/i.test(String(e.message || '')));
    res.status(frozen ? 403 : 400).json({
      error: e.message || 'Send failed',
      messengerFrozen: !!frozen,
      code: frozen ? 'MESSENGER_FROZEN' : undefined
    });
  }
});

router.post('/student/messages/attachment', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const b = req.body || {};
    const persona = studentChatPersona(req);
    const message = await studentSendAttachment(studentId, classId, b.studentName, {
      name: b.name, type: b.type, data: b.data
    }, persona);
    notifyNewMessage(classId, studentId, message, persona);
    res.json({ ok: true, message });
  } catch (e) {
    console.error('POST /student/messages/attachment', e.message || e);
    const frozen = e && (e.code === 'MESSENGER_FROZEN' || /frozen/i.test(String(e.message || '')));
    res.status(frozen ? 403 : 400).json({
      error: e.message || 'Upload failed',
      messengerFrozen: !!frozen,
      code: frozen ? 'MESSENGER_FROZEN' : undefined
    });
  }
});

router.get('/student/push/vapid-public-key', requireStudentAuth, async (req, res) => {
  try {
    const { vapidConfigured, getVapidPublicKey, countSubscriptions, ROLE_STUDENT } = require('./webPushService');
    if (!vapidConfigured()) {
      return res.status(503).json({ error: 'Web Push is not configured on the server.', configured: false });
    }
    const { studentId } = req.studentSession;
    res.json({
      configured: true,
      publicKey: getVapidPublicKey(),
      subscriptionCount: await countSubscriptions(ROLE_STUDENT, studentId)
    });
  } catch (e) {
    console.error('GET /student/push/vapid-public-key', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/student/push/subscribe', requireStudentAuth, async (req, res) => {
  try {
    const { upsertSubscription, ROLE_STUDENT } = require('./webPushService');
    const { studentId } = req.studentSession;
    const body = req.body || {};
    res.json(await upsertSubscription({
      role: ROLE_STUDENT,
      subjectId: studentId,
      subscription: body.subscription || body,
      userAgent: req.get('user-agent') || ''
    }));
  } catch (e) {
    console.error('POST /student/push/subscribe', e);
    res.status(400).json({ error: e.message || 'Could not save subscription' });
  }
});

router.post('/student/push/unsubscribe', requireStudentAuth, async (req, res) => {
  try {
    const { removeSubscription } = require('./webPushService');
    const endpoint = (req.body && (req.body.endpoint || (req.body.subscription && req.body.subscription.endpoint))) || '';
    res.json(await removeSubscription(endpoint));
  } catch (e) {
    console.error('POST /student/push/unsubscribe', e);
    res.status(400).json({ error: e.message || 'Could not remove subscription' });
  }
});

router.post('/student/push/test', requireStudentAuth, async (req, res) => {
  try {
    const { sendStudentWebPush } = require('./webPushService');
    const { studentId } = req.studentSession;
    const result = await sendStudentWebPush(studentId, {
      title: 'Mr.Park Class',
      body: 'Push notifications are working on this device.',
      url: '/student',
      tag: 'student-push-test'
    });
    res.json(result);
  } catch (e) {
    console.error('POST /student/push/test', e);
    res.status(500).json({ error: e.message || 'Test push failed' });
  }
});

router.get('/student/messages/unread-count', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    res.json({ count: await getStudentUnreadCount(studentId, classId) });
  } catch (e) {
    console.error('GET /student/messages/unread-count', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student/english-buddy/status', requireStudentAuth, async (req, res) => {
  try {
    const { studentId } = req.studentSession;
    res.json(getBuddyStatus(studentId));
  } catch (e) {
    console.error('GET /student/english-buddy/status', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/english-buddy/usage', async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await listBuddyUsageForClass(classId));
  } catch (e) {
    console.error('GET /english-buddy/usage', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/english-buddy/refill', async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || '').trim();
    const studentId = String((req.body && req.body.studentId) || '').trim();
    const refillAll = !!(req.body && req.body.all);
    if (refillAll || (classId && !studentId)) {
      if (!classId) return res.status(400).json({ error: 'classId is required to refill all' });
      res.json(await refillBuddyUsageForClass(classId));
      return;
    }
    if (!studentId) return res.status(400).json({ error: 'studentId is required' });
    const status = refillBuddyUsage(studentId);
    res.json({ ok: true, studentId: studentId, ...status });
  } catch (e) {
    console.error('POST /english-buddy/refill', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/english-buddy/abuse-flags', requireTeacherAuth, async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    const includeReviewed = String(req.query.includeReviewed || '') === '1';
    if (!classId) {
      res.json(await listAbuseFlagsAll({ includeReviewed: includeReviewed }));
      return;
    }
    res.json(await listAbuseFlagsForClass(classId, { includeReviewed: includeReviewed }));
  } catch (e) {
    console.error('GET /english-buddy/abuse-flags', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/english-buddy/monitor', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await listBuddyMonitorRoster());
  } catch (e) {
    console.error('GET /english-buddy/monitor', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/teacher/activity', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await listTeacherActivity({
      days: req.query.days,
      classId: req.query.classId,
      studentId: req.query.studentId,
      limit: req.query.limit
    }));
  } catch (e) {
    console.error('GET /teacher/activity', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/english-buddy/abuse-flags/chat', requireTeacherAuth, async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    const studentId = String(req.query.studentId || '').trim();
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    res.json(await getAbuseFlagChatLog(studentId, classId));
  } catch (e) {
    console.error('GET /english-buddy/abuse-flags/chat', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/english-buddy/history', requireTeacherAuth, async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    const studentId = String(req.query.studentId || '').trim();
    if (!studentId) return res.status(400).json({ error: 'studentId is required' });
    res.json(await getBuddyChatHistory(studentId, classId));
  } catch (e) {
    console.error('GET /english-buddy/history', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/english-buddy/history/clear', requireTeacherAuth, async (req, res) => {
  try {
    const studentId = String((req.body && req.body.studentId) || '').trim();
    if (!studentId) return res.status(400).json({ error: 'studentId is required' });
    res.json(await clearBuddyChatHistory(studentId));
  } catch (e) {
    console.error('POST /english-buddy/history/clear', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// ---- Vocab LMS: word bank uploads, class settings, roster overview (Round 2) ----

router.get('/vocab/words', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await listVocabWords({
      limit: req.query.limit,
      offset: req.query.offset,
      search: req.query.search
    }));
  } catch (e) {
    console.error('GET /vocab/words', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/vocab/words/stats', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await getWordBankStats());
  } catch (e) {
    console.error('GET /vocab/words/stats', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/vocab/words/bulk', requireTeacherAuth, async (req, res) => {
  try {
    const words = (req.body && req.body.words) || [];
    res.json(await bulkUpsertWords(words));
  } catch (e) {
    console.error('POST /vocab/words/bulk', e);
    res.status(400).json({ error: e.message || 'Bulk upload failed' });
  }
});

// AI-generated word bank: raw word list (paste / CSV / Excel, already normalized client-side)
// -> background Gemini batch job -> full vocab_words rows (definitions + pre-baked quiz).
router.get('/vocab/words/generate', requireTeacherAuth, async (req, res) => {
  try {
    const jobs = await listActiveVocabGenerationJobs();
    res.json({
      jobs: jobs.map(function (job) {
        return {
          id: job.id,
          status: job.status,
          total: job.total,
          completed: job.completed,
          failedWords: job.failed_words || []
        };
      })
    });
  } catch (e) {
    console.error('GET /vocab/words/generate', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/vocab/words/generate', requireTeacherAuth, async (req, res) => {
  try {
    const words = (req.body && req.body.words) || [];
    const result = await startVocabGenerationJob(words, 'teacher');
    res.json({
      ok: true,
      jobId: result.jobId,
      total: result.total,
      skippedExisting: result.skippedExisting || 0,
      skippedJunk: result.skippedJunk || 0,
      skippedJunkWords: result.skippedJunkWords || []
    });
  } catch (e) {
    console.error('POST /vocab/words/generate', e);
    res.status(400).json({
      error: e.message || 'Could not start generation job',
      skippedExisting: e.skippedExisting || 0,
      skippedJunk: e.skippedJunk || 0,
      skippedJunkWords: e.skippedJunkWords || []
    });
  }
});

router.get('/vocab/words/generate/:jobId', requireTeacherAuth, async (req, res) => {
  try {
    const job = await getVocabGenerationJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json({
      id: job.id,
      status: job.status,
      total: job.total,
      completed: job.completed,
      failedWords: job.failed_words || []
    });
  } catch (e) {
    console.error('GET /vocab/words/generate/:jobId', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/vocab/words/generate/:jobId/cancel', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await cancelVocabGenerationJob(req.params.jobId));
  } catch (e) {
    console.error('POST /vocab/words/generate/:jobId/cancel', e);
    res.status(400).json({ error: e.message || 'Could not cancel job' });
  }
});

// Backfill secondary sense + syn/ant on existing bank rows (no re-upload).
router.post('/vocab/words/enrich-hard-types', requireTeacherAuth, async (req, res) => {
  try {
    const limit = req.body && req.body.limit != null ? Number(req.body.limit) : null;
    const result = await startVocabEnrichmentJob({ limit: limit }, 'teacher');
    res.json({ ok: true, jobId: result.jobId, total: result.total });
  } catch (e) {
    console.error('POST /vocab/words/enrich-hard-types', e);
    res.status(400).json({ error: e.message || 'Could not start enrichment job' });
  }
});

router.delete('/vocab/words/:wordId', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await deleteVocabWord(req.params.wordId));
  } catch (e) {
    console.error('DELETE /vocab/words/:wordId', e);
    res.status(400).json({ error: e.message || 'Delete failed' });
  }
});

router.get('/vocab/booster-report', requireTeacherAuth, async (req, res) => {
  try {
    const classId = req.query.classId ? String(req.query.classId) : '';
    const period = req.query.period ? String(req.query.period) : 'this-week';
    res.json(await require('./boosterReportService').getBoosterReport({ classId: classId, period: period }));
  } catch (e) {
    console.error('GET /vocab/booster-report', e);
    res.status(400).json({ error: e.message || 'Could not load Booster Report' });
  }
});

router.get('/vocab/rankings', requireTeacherAuth, async (req, res) => {
  try {
    const size = Math.max(1, Math.min(20, Number(req.query.size) || 10));
    const engagement = require('./vocabEngagementService');
    const [weekly, hallOfFame, podium] = await Promise.all([
      engagement.getWeeklyLeague(null, { size: size }),
      require('./vocabPromotionService').getVocabHallOfFame(null, { size: size }),
      engagement.getTeacherWeeklyPodium()
    ]);
    res.json({ weekly: weekly, hallOfFame: hallOfFame, podium: podium });
  } catch (e) {
    console.error('GET /vocab/rankings', e);
    res.status(400).json({ error: e.message || 'Could not load rankings' });
  }
});

router.get('/vocab/class/:classId/overview', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await getVocabClassOverview(req.params.classId));
  } catch (e) {
    console.error('GET /vocab/class/overview', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// ── Grammar Booster (teacher LMS console) ──────────────────────────────────
router.get('/grammar/class/:classId/overview', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await getGrammarClassOverview(req.params.classId));
  } catch (e) {
    console.error('GET /grammar/class/overview', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/grammar/questions/stats', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await getGrammarQuestionStats());
  } catch (e) {
    console.error('GET /grammar/questions/stats', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/grammar/tenants', requireTeacherAuth, async (req, res) => {
  try {
    res.json({ tenants: await listGrammarTenants() });
  } catch (e) {
    console.error('GET /grammar/tenants', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/grammar/generate', requireTeacherAuth, async (req, res) => {
  try {
    const { generateAndPersist, generateFullBank } = require('./grammarQuestionGenService');
    const body = req.body || {};
    if (body.fullBank) {
      // Kick async — don't block HTTP for 12×2 Gemini calls
      const job = { startedAt: new Date().toISOString(), status: 'running' };
      setImmediate(function () {
        generateFullBank({
          perTopic: body.perTopic || 12,
          grades: body.grades,
          onProgress: function (p) {
            console.log('[grammar/generate]', p.phase, p.grade, p.topic,
              p.result && (p.result.count || p.result.error));
          }
        }).then(function (r) {
          console.log('[grammar/generate] full bank done', r.totalUpserted);
        }).catch(function (err) {
          console.error('[grammar/generate] full bank failed', err);
        });
      });
      return res.json({ ok: true, started: true, mode: 'fullBank', job: job });
    }
    const grade = body.gradeLevel != null ? body.gradeLevel : body.grade;
    const topic = body.grammarTopic || body.topic;
    const size = body.batchSize || body.size || 12;
    if (!grade || !topic) {
      return res.status(400).json({ error: 'gradeLevel and grammarTopic are required (or fullBank:true).' });
    }
    res.json(await generateAndPersist(grade, topic, size));
  } catch (e) {
    console.error('POST /grammar/generate', e);
    res.status(400).json({ error: e.message || 'Generation failed' });
  }
});

router.get('/game/teacher/class/:classId', requireTeacherAuth, async (req, res) => {
  try {
    if (!require('./vocabTenant').isHostTenant()) return res.status(403).json({ error: 'Magic Academy is Mr.Park only.' });
    res.json(await require('./gameTeacherService').classOverview(req.params.classId, req.query.days));
  } catch (e) {
    console.error('GET /game/teacher/class', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/game/teacher/class/:classId/trail', requireTeacherAuth, async (req, res) => {
  try {
    if (!require('./vocabTenant').isHostTenant()) return res.status(403).json({ error: 'Magic Academy is Mr.Park only.' });
    res.json(await require('./gameTeacherService').classTrail(req.params.classId));
  } catch (e) {
    console.error('GET /game/teacher/class/trail', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/game/teacher/class/:classId/settings', requireTeacherAuth, async (req, res) => {
  try {
    if (!require('./vocabTenant').isHostTenant()) return res.status(403).json({ error: 'Magic Academy is Mr.Park only.' });
    const body = req.body || {};
    res.json(await require('./gameTeacherService').saveSettings(req.params.classId, {
      enabled: body.enabled,
      duelsPerDay: body.duelsPerDay
    }));
  } catch (e) {
    console.error('POST /game/teacher/class/settings', e);
    res.status(400).json({ error: e.message || 'Could not save settings' });
  }
});

router.get('/vocab/class/:classId/settings', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await getVocabClassSettings(req.params.classId));
  } catch (e) {
    console.error('GET /vocab/class/settings', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/vocab/class/:classId/settings', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await saveVocabClassSettings(req.params.classId, {
      dailyTarget: body.dailyTarget,
      passThreshold: body.passThreshold,
      rewardTier: body.rewardTier,
      maxDailySessions: body.maxDailySessions,
      readingEnabled: body.readingEnabled,
      readingRequired: body.readingRequired,
      gameEnabled: body.gameEnabled
    }));
  } catch (e) {
    console.error('POST /vocab/class/settings', e);
    res.status(400).json({ error: e.message || 'Could not save settings' });
  }
});

router.post('/vocab/student/:studentId/override', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const skillOnly = body.gradeLevel == null && body.resetPlacement == null &&
      (body.vocabLevel != null || body.readingLevel != null || body.srScore != null);
    const out = skillOnly ? { ok: true } : await overrideVocabStudentState(req.params.studentId, {
      gradeLevel: body.gradeLevel,
      resetPlacement: body.resetPlacement !== false
    });
    const skills = await require('./readingLearningService').overrideSkillLevels(req.params.studentId, {
      vocabLevel: body.vocabLevel,
      readingLevel: body.readingLevel,
      srScore: body.srScore
    });
    if (skills) {
      try {
        await require('./teacherActivityService').logStudentActivity({
          studentId: req.params.studentId,
          studentName: '',
          kind: 'vocab_skill_override',
          title: 'Skill levels set',
          detail: (skills.vocabLevel != null ? 'Vocab ' + skills.vocabLevel + ' ' : '') +
            (skills.readingLevel != null ? 'Reading ' + skills.readingLevel + (body.srScore != null ? ' (SR ' + body.srScore + ')' : '') : ''),
          meta: Object.assign({ srScore: body.srScore != null ? body.srScore : null }, skills)
        });
      } catch (logErr) {
        console.warn('skill override log', logErr.message || logErr);
      }
    }
    res.json(Object.assign({}, out, { skills: skills }));
  } catch (e) {
    console.error('POST /vocab/student/override', e);
    res.status(400).json({ error: e.message || 'Could not override student state' });
  }
});

router.post('/vocab/student/:studentId/ladder', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await setVocabStudentLadder(req.params.studentId, classId, {
      gradeLevel: body.gradeLevel,
      promotionScore: body.promotionScore,
      shieldCount: body.shieldCount,
      promotionTestStatus: body.promotionTestStatus,
      resetTestRecord: !!body.resetTestRecord,
      touchLastActive: body.touchLastActive !== false,
      notifyUnlock: body.notifyUnlock
    }));
  } catch (e) {
    console.error('POST /vocab/student/ladder', e);
    res.status(400).json({ error: e.message || 'Could not update student ladder' });
  }
});

router.post('/vocab/student/:studentId/extra-sets', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    const addCount = body.addCount != null ? body.addCount : body.count;
    res.json(await grantVocabExtraDailySessions(req.params.studentId, classId, addCount));
  } catch (e) {
    console.error('POST /vocab/student/extra-sets', e);
    res.status(400).json({ error: e.message || 'Could not grant extra sets' });
  }
});

router.post('/vocab/student/:studentId/daily-sets-cap', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    const raw = body.dailySetsCap != null ? body.dailySetsCap : body.cap;
    res.json(await setVocabStudentDailySetsCap(req.params.studentId, classId, raw));
  } catch (e) {
    console.error('POST /vocab/student/daily-sets-cap', e);
    res.status(400).json({ error: e.message || 'Could not update daily sets cap' });
  }
});

router.get('/reading/bank/stats', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await require('./readingLearningService').getReadingBankStats());
  } catch (e) {
    console.error('GET /reading/bank/stats', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/reading/bank/passages', requireTeacherAuth, async (req, res) => {
  try {
    res.json({
      passages: await require('./readingLearningService').listReadingPassages({
        grade: req.query.grade, type: req.query.type, status: req.query.status, limit: req.query.limit
      })
    });
  } catch (e) {
    console.error('GET /reading/bank/passages', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/reading/bank/passages/:id/status', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    res.json(await require('./readingLearningService').setPassageStatus(req.params.id, body.status, body.reason));
  } catch (e) {
    console.error('POST /reading/bank/passages/status', e);
    res.status(400).json({ error: e.message || 'Could not update passage' });
  }
});

router.get('/reading/student/:studentId/attempts', requireTeacherAuth, async (req, res) => {
  try {
    res.json({ attempts: await require('./readingLearningService').getStudentReadingAttempts(req.params.studentId, req.query.limit) });
  } catch (e) {
    console.error('GET /reading/student/attempts', e);
    res.status(400).json({ error: e.message || 'Could not load reading attempts' });
  }
});

router.get('/vocab/student/:studentId/detail', requireTeacherAuth, async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    const days = req.query.days != null ? Number(req.query.days) : 30;
    res.json(await getStudentVocabDetail(req.params.studentId, classId, { days: days }));
  } catch (e) {
    console.error('GET /vocab/student/detail', e);
    res.status(400).json({ error: e.message || 'Could not load student vocab detail' });
  }
});

router.post('/vocab/student/:studentId/grant-reward', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json(await manualGrantVocabReward(classId, req.params.studentId));
  } catch (e) {
    console.error('POST /vocab/student/grant-reward', e);
    res.status(400).json({ error: e.message || 'Could not grant reward' });
  }
});

router.post('/english-buddy/abuse-flags/review', requireTeacherAuth, async (req, res) => {
  try {
    const flagId = String((req.body && req.body.flagId) || '').trim();
    const classId = String((req.body && req.body.classId) || '').trim();
    const studentId = String((req.body && req.body.studentId) || '').trim();
    res.json(await reviewAbuseFlag(flagId, classId, studentId));
  } catch (e) {
    console.error('POST /english-buddy/abuse-flags/review', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/english-buddy/abuse-flags/unlock', requireTeacherAuth, async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || '').trim();
    const studentId = String((req.body && req.body.studentId) || '').trim();
    if (!studentId) return res.status(400).json({ error: 'studentId is required' });
    res.json(await unlockBuddyAbuse(studentId, classId));
  } catch (e) {
    console.error('POST /english-buddy/abuse-flags/unlock', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/student/english-buddy/history', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    res.json(await getBuddyChatHistory(studentId, classId));
  } catch (e) {
    console.error('GET /student/english-buddy/history', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.delete('/student/english-buddy/history', requireStudentAuth, async (req, res) => {
  try {
    const { studentId } = req.studentSession;
    res.json(await clearBuddyChatHistory(studentId));
  } catch (e) {
    console.error('DELETE /student/english-buddy/history', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.use('/student', require('./vocabStudentRoutes').createVocabStudentRouter({ auth: requireStudentAuth }));
router.use('/student/game', require('./gameRoutes').createGameRouter({ auth: requireStudentAuth }));
router.use('/game/master', require('./gameRoutes').createMasterRouter({ auth: requireTeacherAuth }));

router.post('/student/english-buddy', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const prompt = String(req.body.prompt || '').trim();
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    const result = await askEnglishBuddy(studentId, classId, prompt, history);
    res.json(result);
  } catch (e) {
    console.error('POST /student/english-buddy', e);
    const msg = e.message || 'Request failed';
    const status = /today/i.test(msg) ? 429 : 400;
    res.status(status).json({ error: msg });
  }
});

router.post('/student/english-buddy/stream', requireStudentAuth, async (req, res) => {
  try {
    const { studentId, classId } = req.studentSession;
    const prompt = String(req.body.prompt || '').trim();
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    await streamEnglishBuddy(res, studentId, classId, prompt, history);
  } catch (e) {
    console.error('POST /student/english-buddy/stream', e);
    const msg = e.message || 'Request failed';
    const status = /today/i.test(msg) ? 429 : 400;
    if (!res.headersSent) {
      res.status(status).json({ error: msg });
    }
  }
});

router.get('/teacher/virtual-mr-park/status', requireTeacherAuth, async (req, res) => {
  try {
    res.json(getTeacherBuddyStatus());
  } catch (e) {
    console.error('GET /teacher/virtual-mr-park/status', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/teacher/virtual-mr-park/history', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await getBuddyChatHistory(TEACHER_BUDDY_ID, TEACHER_BUDDY_CLASS));
  } catch (e) {
    console.error('GET /teacher/virtual-mr-park/history', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.delete('/teacher/virtual-mr-park/history', requireTeacherAuth, async (req, res) => {
  try {
    res.json(await clearBuddyChatHistory(TEACHER_BUDDY_ID));
  } catch (e) {
    console.error('DELETE /teacher/virtual-mr-park/history', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/teacher/virtual-mr-park/stream', requireTeacherAuth, async (req, res) => {
  try {
    const prompt = String(req.body.prompt || '').trim();
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    await streamTeacherVirtualMrPark(res, prompt, history);
  } catch (e) {
    console.error('POST /teacher/virtual-mr-park/stream', e);
    const msg = e.message || 'Request failed';
    if (!res.headersSent) {
      res.status(400).json({ error: msg });
    }
  }
});

router.get('/messages/inbox-all', async (req, res) => {
  try {
    res.json({ inbox: await getGlobalInbox(teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /messages/inbox-all', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/messages/unread-total-all', async (req, res) => {
  try {
    res.json({ count: await getUnreadTotalGlobal(teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /messages/unread-total-all', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/messages/inbox', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ inbox: await getInboxForClass(classId, teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /messages/inbox', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/messages/thread', async (req, res) => {
  try {
    const { classId, studentId } = req.query;
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const persona = teacherChatPersona(req);
    const messages = await getThread(classId, studentId, req.query.limit, persona);
    const lock = await getMessengerLock(studentId, classId);
    try {
      const marked = await markMessagesRead(classId, studentId, 'teacher', persona);
      if (marked > 0) notifyThreadRead(classId, studentId, 'teacher');
    } catch (readErr) {
      console.error('GET /messages/thread mark read', readErr);
    }
    res.json({
      messages,
      messengerFrozen: !!lock.locked,
      messengerLock: lock
    });
  } catch (e) {
    console.error('GET /messages/thread', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/push/vapid-public-key', requireTeacherAuth, async (req, res) => {
  try {
    const { vapidConfigured, getVapidPublicKey, countTeacherSubscriptions } = require('./webPushService');
    if (!vapidConfigured()) {
      return res.status(503).json({ error: 'Web Push is not configured on the server.', configured: false });
    }
    res.json({
      configured: true,
      publicKey: getVapidPublicKey(),
      teacherSubscriptionCount: await countTeacherSubscriptions()
    });
  } catch (e) {
    console.error('GET /push/vapid-public-key', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/push/subscribe', requireTeacherAuth, async (req, res) => {
  try {
    const { upsertSubscription, ROLE_TEACHER } = require('./webPushService');
    const body = req.body || {};
    res.json(await upsertSubscription({
      role: ROLE_TEACHER,
      subjectId: teacherChatPersona(req) === 'brooks' ? 'teacher:brooks' : 'teacher:mrpark',
      subscription: body.subscription || body,
      userAgent: req.get('user-agent') || ''
    }));
  } catch (e) {
    console.error('POST /push/subscribe', e);
    res.status(400).json({ error: e.message || 'Could not save subscription' });
  }
});

router.post('/push/unsubscribe', requireTeacherAuth, async (req, res) => {
  try {
    const { removeSubscription } = require('./webPushService');
    const endpoint = (req.body && (req.body.endpoint || (req.body.subscription && req.body.subscription.endpoint))) || '';
    res.json(await removeSubscription(endpoint));
  } catch (e) {
    console.error('POST /push/unsubscribe', e);
    res.status(400).json({ error: e.message || 'Could not remove subscription' });
  }
});

router.post('/push/test', requireTeacherAuth, async (req, res) => {
  try {
    const { sendTeacherWebPush } = require('./webPushService');
    const result = await sendTeacherWebPush({
      title: 'Mr.Park Class',
      body: 'Push notifications are working on this device.',
      url: '/class',
      tag: 'push-test'
    });
    res.json(result);
  } catch (e) {
    console.error('POST /push/test', e);
    res.status(500).json({ error: e.message || 'Test push failed' });
  }
});

router.post('/messages/freeze', requireTeacherAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || '').trim();
    const studentId = String(body.studentId || '').trim();
    const locked = body.locked !== false && body.locked !== 'false' && body.locked !== 0;
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const lock = await setMessengerFreeze(studentId, classId, locked, body.note);
    res.json({
      ok: true,
      messengerFrozen: !!lock.locked,
      messengerLock: lock,
      message: lock.locked
        ? 'Student messenger chat is frozen.'
        : 'Student messenger chat unlocked.'
    });
  } catch (e) {
    console.error('POST /messages/freeze', e);
    res.status(400).json({ error: e.message || 'Could not update freeze' });
  }
});

router.post('/messages/mark-read', async (req, res) => {
  try {
    const { classId, studentId } = req.body || {};
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const persona = teacherChatPersona(req);
    const marked = await markMessagesRead(classId, studentId, 'teacher', persona);
    if (marked > 0) notifyThreadRead(classId, studentId, 'teacher', persona);
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /messages/mark-read', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.post('/messages', async (req, res) => {
  try {
    const { classId, studentId, studentName, body } = req.body || {};
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const persona = teacherChatPersona(req);
    const message = await teacherSendMessage(classId, studentId, studentName, body, persona);
    notifyNewMessage(classId, studentId, message, persona);
    res.json({ ok: true, message });
  } catch (e) {
    console.error('POST /messages', e);
    res.status(400).json({ error: e.message || 'Send failed' });
  }
});

router.post('/messages/attachment', requireTeacherAuth, async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.classId || !b.studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const persona = teacherChatPersona(req);
    const message = await teacherSendAttachment(b.classId, b.studentId, b.studentName, {
      name: b.name, type: b.type, data: b.data
    }, persona);
    notifyNewMessage(b.classId, b.studentId, message, persona);
    res.json({ ok: true, message });
  } catch (e) {
    console.error('POST /messages/attachment', e.message || e);
    res.status(400).json({ error: e.message || 'Upload failed' });
  }
});

router.post('/messages/thread/clear', requireTeacherAuth, async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || '').trim();
    const studentId = String((req.body && req.body.studentId) || '').trim();
    if (!classId || !studentId) {
      return res.status(400).json({ error: 'classId and studentId are required' });
    }
    const persona = teacherChatPersona(req);
    const result = await deleteThread(classId, studentId, persona);
    notifyThreadCleared(classId, studentId, persona);
    res.json(result);
  } catch (e) {
    console.error('POST /messages/thread/clear', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

router.get('/messages/unread-total', async (req, res) => {
  try {
    const classId = req.query.classId;
    if (!classId) return res.status(400).json({ error: 'classId is required' });
    res.json({ count: await getUnreadTotalForClass(classId, teacherChatPersona(req)) });
  } catch (e) {
    console.error('GET /messages/unread-total', e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
});

// Multi-tenant Vocab Booster surface for sister apps (Salt Morning thin-proxy).
router.use('/vocab/v1', require('./vocabV1Routes'));

// Vocab Platform Admin console — /api/vocab/platform/*
router.use('/vocab/platform', require('./vocabPlatformRoutes'));

// Multi-tenant Grammar Booster Engine — /api/v1/grammar/*
router.use('/v1/grammar', require('./grammarV1Routes'));

module.exports = router;
