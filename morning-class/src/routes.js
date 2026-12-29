const express = require('express');
const multer = require('multer');
const { isGeminiConfigured, isClaudeConfigured, hasGeminiKey, preferredProvider } = require('./services/geminiService');
const { notifyNewMessage, notifyThreadRead } = require('./realtime');
const { loginStudent, loginParent, loginTeacher, loginAdmin, loginUnified, switchParentActiveChild, changePassword, logoutSession, adminResetPassword } = require('./services/authService');
const { requireRole, requirePerm } = require('./auth/tokenAuth');
const { hasPermission } = require('./services/staffPermissionService');
const { loginRateLimiter, aiRateLimiter, novelStudyJobLimiter } = require('./middleware/rateLimit');
const {
  getTeacherClasses,
  getClassRoster,
  isHomeroomOfClass
} = require('./services/teacherPortalService');
const { getAttendanceBoardExtras } = require('./services/attendanceBoardService');
const {
  getAttendanceForDate,
  saveAttendance,
  getClassWorkData,
  upsertStudentRecord,
  getStudentYearAttendance
} = require('./services/attendanceService');
const {
  listPlannedAttendance,
  getPlannedAttendanceCalendar,
  createPlannedAttendance,
  cancelPlannedAttendance
} = require('./services/plannedAttendanceService');
const { getMonthlyReport } = require('./services/reportService');
const {
  listEntries,
  getMonthCalendar,
  getYearCalendar,
  upsertEntry,
  deleteEntry,
  resolveDay,
  defaultAcademicYearRange
} = require('./services/schoolCalendarService');
const {
  loadMessagesForStudent,
  sendMessage,
  markMessagesRead,
  lookupStudentName,
  getClassLabel,
  listThreadsForSession,
  getThreadMessages,
  sendThreadMessage,
  markThreadRead,
  getUnreadCount,
  searchMessengerDirectory
} = require('./services/messageService');
const {
  listParentAnnouncements,
  listAnnouncementsForViewer,
  listManagedAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  deactivateAnnouncement
} = require('./services/announcementService');
const {
  getParentOverview,
  getParentAttendance,
  getParentTimetable,
  getParentHomework,
  getParentStudentProfile,
  updateParentStudentProfile,
  translateToKorean,
  translateChatMessage,
  ensureParentDemoData
} = require('./services/parentPortalService');
const {
  listDailyGrades,
  saveDailyGrades,
  listGradeEntries,
  saveGradeEntries,
  getGradesDashboard,
  getGradebook,
  createAssessment,
  updateAssessment,
  saveAssessmentCell,
  deleteAssessment,
  listAssessments,
  syncReportCardFromGrades,
  buildReportCardFromGrades,
  buildGradesExport
} = require('./services/gradeService');
const {
  listReportCardFields,
  saveReportCardField,
  deleteReportCardField,
  listReportCardEntries,
  saveReportCardEntries,
  buildReportCardSummary,
  getClassReportOverview,
  getStudentSubjectReport,
  saveStudentSubjectReport,
  getFullStudentReportCard,
  shareReportCardWithParents,
  listParentReportCards
} = require('./services/reportCardService');
const {
  ensureWorkflowSheet,
  getOrCreateWorkflow,
  listWorkflows,
  listTeachersForHead,
  saveSignaturePng,
  readSignaturePath,
  resolveSignaturePath,
  loadSignatureAsset,
  signAsHomeroom,
  submitToHead,
  signAsHead,
  submitToPrincipal,
  signAsPrincipal,
  stateLabel,
  processDueScheduledShares,
  STATES: RC_WF_STATES
} = require('./services/reportCardWorkflowService');
const LEARNING_ANALYTICS_BUILD = '20260902la3';
const { REPORT_CARD_PRINT_VERSION } = require('./services/reportCardPrint');

const {
  getReportCardPrintSettings,
  saveReportCardPrintSettings
} = require('./services/reportCardPrintSettingsService');
const {
  getActiveTerm,
  saveGradeTerm,
  listGradeWeights,
  saveGradeWeights,
  getCategoryPresets
} = require('./services/gradeWeightService');
const {
  listLessonPlans,
  getLessonPlan,
  saveLessonPlan,
  getLessonCalendar,
  getAdminLessonCalendar
} = require('./services/lessonPlanService');
const { saveSubjectPref, listTeacherSubjectPrefs } = require('./services/subjectPrefsService');
const {
  getSemesterPlan,
  saveSemesterPlan,
  listAdminSemesterPlans,
  listTeacherSemesterSubjects
} = require('./services/semesterPlanService');
const {
  listSchoolSemesters,
  getActiveSchoolSemester,
  createSemester,
  updateSemester,
  closeSemester,
  reopenSemester,
  listTermsForClass
} = require('./services/schoolSemesterService');
const {
  createRequest: createMaterialRequest,
  listForTeacher: listTeacherMaterialRequests,
  listForAdmin: listAdminMaterialRequests,
  markPurchased: markMaterialPurchased,
  unmarkPurchased: unmarkMaterialPurchased,
  updateRequest: updateMaterialRequest,
  deleteRequest: deleteMaterialRequest,
  cancelRequest: cancelMaterialRequest
} = require('./services/materialRequestService');
const {
  getAdminOverview,
  listTeachers,
  getTeacher,
  saveTeacher,
  deleteTeacher,
  listAllGradeTerms,
  getMonitoringFeed,
  listClasses,
  ensureLeadershipAccounts
} = require('./services/adminService');
const {
  listTeacherSubjectGroups,
  addTeacherSubject,
  removeTeacherSubject,
  listAdminClassAssignments,
  saveAdminClassAssignment,
  deleteAdminClassAssignment,
  assertTeacherClassAccess,
  getTeacherGradeAccess,
  listClassGradeSubjects
} = require('./services/subjectAssignmentService');
const { setExcludeFromReport } = require('./services/classSubjectFlagsService');
const {
  getClassAnalyticsDashboard,
  getStudentAnalytics,
  getSchoolAnalyticsDashboard,
  getSchoolStudentAnalytics,
  importAssessments,
  seedLearningAnalyticsMock,
  generateAiDiagnostic,
  shareParentReport,
  listParentSharedReports,
  getAnalyticsRecords,
  updateTestReport,
  deleteTestReport,
  updateDailyLog,
  deleteDailyLog,
  clearMockAnalyticsData,
  clearAllMockAnalyticsData,
  deleteImportBatch,
  createTeacherNote,
  updateTeacherNote,
  deleteTeacherNote,
  listTeacherNotes
} = require('./services/learningAnalytics');
const {
  listStudents,
  getStudent,
  saveStudent,
  listStudentsForTeacher,
  getStudentForTeacher,
  saveStudentPhoto,
  ensureRegistrySheets,
  withdrawStudent,
  restoreStudent,
  deleteStudent
} = require('./services/studentRegistryService');
const {
  saveTeacherPhoto,
  ensureTeacherProfileSheet
} = require('./services/teacherRegistryService');
const {
  listClassesDetailed,
  getClassDetail,
  setClassHomeroom,
  saveClass,
  deleteClass,
  listAvailableStudents,
  importStudentToClass,
  removeStudentFromClass
} = require('./services/classRegistryService');
const {
  ensureTimetableSheet,
  listSubjects,
  getTimetable,
  saveTimetable,
  saveClassTimetable,
  getTeacherBusyMap,
  getAllClassesMatrix,
  getStudentTimetableForTeacher
} = require('./services/timetableService');
const { getBellSchedule, saveBellSchedule } = require('./services/bellScheduleService');
const {
  listRequirementsWithClassNames,
  saveRequirements,
  importRequirementsFromAssignments
} = require('./services/timetableRequirementsService');
const { generateClassTimetable } = require('./services/timetableGenerateService');
const { saveTeacherSubjectStyle } = require('./services/subjectStyleService');
const { getBuddyStatus, askEnglishBuddy, getBuddyChatHistory, listBuddyMonitorForClass, unlockBuddy, refillBuddyUsage, clearBuddyChatHistory } = require('./services/englishBuddyService');
const saltTutor = require('./services/saltTutorService');
const { getStudentDashboard } = require('./services/studentPortalService');
const {
  getStudentDollars,
  applyDollarAdjustment,
  listClassDollarBalances,
  ensureDollarSheets
} = require('./services/dollarService');
const {
  postHomework,
  updateHomework,
  deleteHomework,
  getClassHomework,
  getStudentHomeworkStatus,
  setHomeworkCompletion,
  ensureHomeworkSheets
} = require('./services/homeworkService');
const googleTeacherAuth = require('./services/googleTeacherAuthService');
const {
  getClassVocabOverview,
  overrideStudentVocab,
  getVocabEngineInfo
} = require('./services/vocabShared');
const {
  forwardStudentRequest,
  engineCall: vocabEngineCall,
  probeHealth,
  TENANT_ID: VOCAB_TENANT_ID,
  isConfigured: isVocabEngineConfigured
} = require('./services/vocabEngineProxy');
const { todayStr } = require('./dateUtils');

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Photo must be JPEG, PNG, or WebP.'), ok);
  }
});

const analyticsUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/heic',
      'image/heif'
    ].includes(file.mimetype);
    cb(ok ? null : new Error('Upload a PDF or image scan (JPG/PNG/WebP).'), ok);
  }
});

const signatureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('Signature must be PNG, JPEG, or WebP.'), ok);
  }
});

const announcementUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = [
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'application/zip'
    ].includes(file.mimetype);
    cb(ok ? null : new Error('File type not allowed for announcements.'), ok);
  }
});

const lostFoundUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype);
    cb(ok ? null : new Error('Photo must be JPEG, PNG, WebP, or GIF.'), ok);
  }
});

const homeworkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = [
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
      'application/zip'
    ].includes(file.mimetype);
    cb(ok ? null : new Error('File type not allowed for homework attachments.'), ok);
  }
});

const router = express.Router();

async function assertHomeroomOfClass(teacherId, classId) {
  await assertTeacherClassAccess(teacherId, classId);
  if (!(await isHomeroomOfClass(teacherId, classId))) {
    throw new Error('Homeroom teachers only.');
  }
}

/**
 * Defense-in-depth IDOR guard: every /teacher/class/:classId/* route must be
 * scoped to classes the requesting teacher is actually assigned to (homeroom
 * or subject teacher). Individual handlers may layer stricter checks
 * (assertHomeroomOfClass, getTeacherGradeAccess) on top of this, but this
 * blanket check ensures no route can accidentally skip class-scoping.
 */
async function requireClassAccess(req, res, next) {
  try {
    if (!req.session || !req.session.teacherId) {
      return res.status(401).json({ error: 'Login required.' });
    }
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    next();
  } catch (e) {
    res.status(403).json({ error: e.message || 'You are not assigned to this class.' });
  }
}

// Blanket IDOR guard: run before every /teacher/class/:classId/* handler below.
// (requireRole('teacher') here just populates req.session; individual routes
// still declare their own requireRole('teacher') too, which is a cheap no-op
// re-check once req.session is already set.)
router.use('/teacher/class/:classId', requireRole('teacher'), requireClassAccess);

router.get('/health', async (req, res) => {
  try {
    await require('./db/boot').ensureOpsDbStarted();
  } catch (_) { /* still report health below */ }
  let vocab = null;
  let engine = null;
  let opsDb = null;
  try {
    vocab = await getVocabEngineInfo();
  } catch (e) {
    vocab = { ok: false, error: e.message || String(e) };
  }
  try {
    engine = await probeHealth();
  } catch (e) {
    engine = { ok: false, error: e.message || String(e) };
  }
  try {
    opsDb = await require('./db/pool').healthCheck();
  } catch (e) {
    opsDb = { ok: false, reason: e.message || String(e) };
  }
  let gradesStorage = null;
  try {
    gradesStorage = require('./db/boot').getGradesStorageStatus();
  } catch (e) {
    gradesStorage = { mode: 'unknown', ready: false, reason: e.message || String(e) };
  }
  let rosterStorage = null;
  try {
    rosterStorage = require('./db/boot').getRosterStorageStatus();
  } catch (e) {
    rosterStorage = { mode: 'unknown', ready: false, reason: e.message || String(e) };
  }
  let sheetsStorage = null;
  try {
    sheetsStorage = require('./db/boot').getSheetsStoreStatus();
  } catch (e) {
    sheetsStorage = { mode: 'unknown', ready: false, reason: e.message || String(e) };
  }
  let sheetsFallback = null;
  try {
    const sheets = require('./sheets');
    sheetsFallback = {
      enabled: sheets.sheetsFallbackEnabled(),
      googleBlocked: sheets.isGoogleFallbackBlocked()
    };
  } catch (e) {
    sheetsFallback = { enabled: false, googleBlocked: false, reason: e.message || String(e) };
  }
  let uploads = null;
  try {
    const up = require('./uploadsPath');
    uploads = {
      root: up.uploadsRoot(),
      customRoot: up.isCustomUploadsRoot(),
      env: String(process.env.UPLOADS_ROOT || '').trim() || null
    };
  } catch (e) {
    uploads = { root: null, customRoot: false, reason: e.message || String(e) };
  }
  const push = require('./services/pushService');
  let satImport = null;
  try {
    satImport = require('./services/sat/satImportService').pdfReaderStatus();
  } catch (e) {
    satImport = { pdfReader: 'error', reason: e.message || String(e) };
  }
  res.json({
    ok: true,
    service: 'salt-morning-class',
    reportCardPrintVersion: REPORT_CARD_PRINT_VERSION,
    learningAnalyticsBuild: LEARNING_ANALYTICS_BUILD,
    gemini: hasGeminiKey(),
    claude: isClaudeConfigured(),
    aiProvider: preferredProvider(),
    aiConfigured: isGeminiConfigured(),
    googleTeacherOAuth: {
      configured: googleTeacherAuth.isGoogleOAuthConfigured(),
      hasApiKey: !!process.env.GOOGLE_API_KEY
    },
    vocab,
    oralDebriefLaunch: require('./services/debriefLaunchService').isConfigured(),
    vocabEngine: engine,
    opsDb,
    gradesStorage,
    rosterStorage,
    sheetsStorage,
    sheetsFallback,
    uploads,
    satImport,
    webPush: { enabled: push.isPushEnabled() },
    isolation: 'Salt Morning ops DB is separate from Mr.Park Supabase tables'
  });
});

router.get('/parent/push/public-key', requireRole('parent'), async (req, res) => {
  try {
    const push = require('./services/pushService');
    res.json({
      enabled: push.isPushEnabled(),
      publicKey: push.getPublicKey()
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Push unavailable.' });
  }
});

router.post('/parent/push/subscribe', requireRole('parent'), async (req, res) => {
  try {
    const push = require('./services/pushService');
    const parentId = req.session.parentId;
    await push.saveSubscription('parent', parentId, req.body && req.body.subscription, req.headers['user-agent']);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save subscription.' });
  }
});

router.post('/parent/push/unsubscribe', requireRole('parent'), async (req, res) => {
  try {
    const push = require('./services/pushService');
    await push.removeSubscription('parent', req.session.parentId, req.body && req.body.endpoint);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove subscription.' });
  }
});

/* Unified push for all roles (preferred) */
router.get('/push/public-key', requireRole('student', 'parent', 'teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const push = require('./services/pushService');
    res.json({
      enabled: push.isPushEnabled(),
      publicKey: push.getPublicKey()
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Push unavailable.' });
  }
});

router.post('/push/subscribe', requireRole('student', 'parent', 'teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const push = require('./services/pushService');
    const role = push.normalizeRole(req.session.role);
    const userId = push.userIdFromSession(req.session);
    if (!userId) return res.status(400).json({ error: 'Could not resolve user id for push.' });
    await push.saveSubscription(role, userId, req.body && req.body.subscription, req.headers['user-agent']);
    res.json({ ok: true, role, userId });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save subscription.' });
  }
});

router.post('/push/unsubscribe', requireRole('student', 'parent', 'teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const push = require('./services/pushService');
    const role = push.normalizeRole(req.session.role);
    const userId = push.userIdFromSession(req.session);
    await push.removeSubscription(role, userId, req.body && req.body.endpoint);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove subscription.' });
  }
});

router.get('/admin/vocab/engine', requireRole('admin'), async (req, res) => {
  try {
    const local = await getVocabEngineInfo();
    const remote = await probeHealth();
    res.json({
      tenantId: VOCAB_TENANT_ID,
      localVendor: local,
      remoteEngine: remote,
      proxyConfigured: isVocabEngineConfigured()
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load vocab engine info.' });
  }
});

router.post('/auth/student/login', async (req, res) => {
  try {
    const result = await loginStudent(req.body.loginId, req.body.password);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Login failed.' });
  }
});

router.post('/auth/parent/login', async (req, res) => {
  try {
    const result = await loginParent(req.body.loginId, req.body.password, {
      studentId: req.body.studentId
    });
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Login failed.' });
  }
});

router.post('/auth/teacher/login', async (req, res) => {
  try {
    const result = await loginTeacher(req.body.loginId, req.body.password);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Login failed.' });
  }
});

router.post('/auth/admin/login', async (req, res) => {
  try {
    const result = await loginAdmin(req.body.loginId, req.body.password);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Login failed.' });
  }
});

router.post('/auth/login', loginRateLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const staySignedIn = body.staySignedIn !== false && body.staySignedIn !== 0 &&
      body.staySignedIn !== '0' && body.staySignedIn !== 'false';
    const result = await loginUnified(body.loginId, body.password, { staySignedIn });
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Login failed.' });
  }
});

router.post('/auth/change-password', requireRole('student', 'parent', 'teacher', 'principal', 'staff', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const result = await changePassword(
      req.session,
      body.currentPassword,
      body.newPassword,
      body.confirmPassword
    );
    res.json(result);
  } catch (e) {
    const msg = e.message || 'Could not change password.';
    const status = /incorrect|match|different|at least|Enter|not found|cannot change/i.test(msg) ? 400 : 500;
    res.status(status).json({ error: msg });
  }
});

router.post('/auth/logout', requireRole('student', 'parent', 'teacher', 'principal', 'staff', 'admin'), async (req, res) => {
  try {
    res.json(await logoutSession(req.session));
  } catch (e) {
    res.json({ ok: true });
  }
});

router.post('/admin/accounts/reset-password', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const result = await adminResetPassword(req.body || {});
    res.json(result);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not reset password.' });
  }
});

router.get('/teacher/classes', requireRole('teacher'), async (req, res) => {
  try {
    const [data, subjectGroups] = await Promise.all([
      getTeacherClasses(req.session.teacherId),
      listTeacherSubjectGroups(req.session.teacherId)
    ]);
    return res.json({
      ...data,
      classes: subjectGroups.classes || []
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load classes.' });
  }
});

router.get('/teacher/class/:classId/content-overview', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const contentPortal = require('./services/contentPortalService');
    res.json(await contentPortal.overviewForClass(req.params.classId));
  } catch (e) {
    const status = e.statusCode || (/not assigned|access/i.test(e.message || '') ? 403 : 500);
    res.status(status).json({ error: e.message || 'Could not load content overview.' });
  }
});

router.get('/teacher/class/:classId/content-portal', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const contentPortal = require('./services/contentPortalService');
    res.json(await contentPortal.portalForClass(req.params.classId));
  } catch (e) {
    const status = e.statusCode || (/not assigned|access/i.test(e.message || '') ? 403 : 500);
    res.status(status).json({ error: e.message || 'Could not load content portal.' });
  }
});

router.get('/teacher/class/:classId/roster', requireRole('teacher'), async (req, res) => {
  try {
    const students = await getClassRoster(req.params.classId);
    res.json({ students });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load roster.' });
  }
});

router.get('/teacher/class/:classId/work', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const data = await getClassWorkData(req.params.classId, req.query.date);
    res.json(data);
  } catch (e) {
    const status = /not assigned|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load class work.' });
  }
});

router.get('/teacher/class/:classId/attendance-board', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const wantMonitors = String(req.query.monitors || '') === '1' ||
      String(req.query.monitors || '').toLowerCase() === 'true';
    const includeMonitors = wantMonitors &&
      await isHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await getAttendanceBoardExtras(req.params.classId, { includeMonitors }));
  } catch (e) {
    const status = /not assigned|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load attendance board.' });
  }
});

router.post('/teacher/class/:classId/attendance/record', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const { studentId, date, attendance, excuse } = req.body || {};
    if (!studentId || !date || !attendance) {
      return res.status(400).json({ error: 'studentId, date, and attendance are required.' });
    }
    const result = await upsertStudentRecord(
      req.params.classId,
      studentId,
      date,
      attendance,
      '',
      excuse
    );
    res.json(result);
  } catch (e) {
    const status = /Homeroom|assigned|access/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not save record.' });
  }
});

router.get('/teacher/class/:classId/planned-attendance', requireRole('teacher'), async (req, res) => {
  try {
    const items = await listPlannedAttendance(req.params.classId, req.query.studentId);
    res.json({ items });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load planned attendance.' });
  }
});

router.get('/teacher/class/:classId/planned-attendance/calendar', requireRole('teacher'), async (req, res) => {
  try {
    const { studentId, year, month } = req.query;
    const data = await getPlannedAttendanceCalendar(
      req.params.classId,
      studentId,
      year,
      month
    );
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load calendar.' });
  }
});

router.post('/teacher/class/:classId/planned-attendance', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const { studentId, startDateStr, endDateStr, dateStr, type, note } = req.body || {};
    const start = startDateStr || dateStr;
    const result = await createPlannedAttendance(
      req.params.classId,
      studentId,
      start,
      endDateStr || start,
      type,
      note
    );
    res.json(result);
  } catch (e) {
    const status = /Homeroom|assigned|access/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not save planned attendance.' });
  }
});

router.post('/teacher/class/:classId/planned-attendance/cancel', requireRole('teacher'), async (req, res) => {
  try {
    // Cancel is scoped by noticeId; require homeroom of the class when classId is present
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const result = await cancelPlannedAttendance(req.body.noticeId);
    res.json(result);
  } catch (e) {
    const status = /Homeroom|assigned|access/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not cancel notice.' });
  }
});

router.get('/teacher/class/:classId/monthly-report', requireRole('teacher'), async (req, res) => {
  try {
    const year = req.query.year || new Date().getFullYear();
    const month = req.query.month || (new Date().getMonth() + 1);
    const data = await getMonthlyReport(req.params.classId, year, month);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not build report.' });
  }
});

router.get('/teacher/class/:classId/students/:studentId/year-attendance', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const data = await getStudentYearAttendance(
      req.params.classId,
      req.params.studentId,
      req.query.start || req.query.startDate,
      req.query.end || req.query.endDate
    );
    res.json(data);
  } catch (e) {
    const status = /not assigned|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load year attendance.' });
  }
});

router.get('/school-calendar/day', requireRole('teacher', 'admin', 'parent'), async (req, res) => {
  try {
    const date = req.query.date;
    const classId = req.query.classId || '*';
    if (!date) return res.status(400).json({ error: 'date is required.' });
    res.json(await resolveDay(classId, date));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not resolve day.' });
  }
});

router.get('/school-calendar/range', requireRole('teacher', 'admin', 'parent'), async (req, res) => {
  try {
    const classId = req.query.classId || '*';
    if (req.query.view === 'year' || (req.query.start && req.query.end && !req.query.month)) {
      const data = await getYearCalendar(classId, req.query.start || req.query.startDate, req.query.end || req.query.endDate);
      return res.json(data);
    }
    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Number(req.query.month) || (new Date().getMonth() + 1);
    res.json(await getMonthCalendar(classId, year, month));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load calendar.' });
  }
});

router.get('/teacher/class/:classId/attendance', requireRole('teacher'), async (req, res) => {
  try {
    const data = await getAttendanceForDate(req.params.classId, req.query.date);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load attendance.' });
  }
});

router.post('/teacher/class/:classId/attendance', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const result = await saveAttendance(req.params.classId, req.body.date || todayStr(), req.body.records);
    res.json(result);
  } catch (e) {
    const status = /Homeroom|assigned|access/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not save attendance.' });
  }
});

router.get('/teacher/class/:classId/grades/presets', requireRole('teacher'), (req, res) => {
  res.json({ presets: getCategoryPresets() });
});

router.get('/teacher/class/:classId/grades/active-term', requireRole('teacher'), async (req, res) => {
  try {
    const term = await getActiveTerm(req.params.classId);
    if (!term) {
      return res.json({ term: null, message: 'No term configured. Contact admin.' });
    }
    res.json({ term });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load active term.' });
  }
});

router.get('/teacher/class/:classId/grades/subjects', requireRole('teacher'), async (req, res) => {
  try {
    const data = await listClassGradeSubjects(req.session.teacherId, req.params.classId);
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load subjects.' });
  }
});

router.post('/teacher/class/:classId/grades/subjects/report-card', requireRole('teacher'), async (req, res) => {
  try {
    const classId = req.params.classId;
    const subject = String((req.body || {}).subject || '').trim();
    const exclude = !!(req.body || {}).excludeFromReport;
    if (!subject) return res.status(400).json({ error: 'Subject is required.' });
    const access = await getTeacherGradeAccess(req.session.teacherId, classId, subject);
    if (!access.isHomeroom && !access.canEdit) {
      return res.status(403).json({ error: 'Only the homeroom or subject teacher can change report-card inclusion.' });
    }
    const result = await setExcludeFromReport(classId, subject, exclude, req.session.teacherId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update report-card inclusion.' });
  }
});

router.get('/teacher/class/:classId/grades/weights', requireRole('teacher'), async (req, res) => {
  try {
    const subject = req.query.subject || '';
    const access = await getTeacherGradeAccess(req.session.teacherId, req.params.classId, subject);
    if (subject && !access.canView) {
      return res.status(403).json({ error: 'You cannot view this subject.' });
    }
    const weights = await listGradeWeights(req.params.classId, req.query.term, subject);
    const totalPercent = weights.reduce((s, w) => s + w.weightPercent, 0);
    res.json({ weights, totalPercent, presets: getCategoryPresets(), canEdit: access.canEdit });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load grade weights.' });
  }
});

router.post('/teacher/class/:classId/grades/weights', requireRole('teacher'), async (req, res) => {
  try {
    const { term, subject, weights } = req.body || {};
    const access = await getTeacherGradeAccess(req.session.teacherId, req.params.classId, subject);
    if (!access.canEdit) {
      return res.status(403).json({ error: 'Only the subject teacher can edit grade weights.' });
    }
    const result = await saveGradeWeights(req.params.classId, term, subject, weights || []);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save grade weights.' });
  }
});

router.get('/teacher/class/:classId/grades/gradebook', requireRole('teacher'), async (req, res) => {
  try {
    const classId = req.params.classId;
    const term = req.query.term || 'Term1';
    const subject = req.query.subject || '';
    if (!subject) return res.status(400).json({ error: 'subject is required.' });
    const access = await getTeacherGradeAccess(req.session.teacherId, classId, subject);
    if (!access.canView) {
      return res.status(403).json({ error: 'You cannot view grades for this subject.' });
    }
    const students = await getClassRoster(classId);
    const book = await getGradebook(classId, term, subject, students);
    res.json({ ...book, canEdit: access.canEdit, isHomeroom: access.isHomeroom });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load gradebook.' });
  }
});

/**
 * Export gradebook CSV (Excel-openable, UTF-8 BOM).
 * - ?subject=X → that subject (must canView)
 * - ?scope=all (or no subject) → homeroom: every subject; subject teacher: only taught subjects
 */
router.get('/teacher/class/:classId/grades/export', requireRole('teacher'), async (req, res) => {
  try {
    const classId = req.params.classId;
    const term = String(req.query.term || '').trim();
    if (!term) return res.status(400).json({ error: 'term is required.' });
    const subject = String(req.query.subject || '').trim();
    const scopeAll = String(req.query.scope || '').toLowerCase() === 'all' || !subject;

    let subjects = [];
    if (subject && !scopeAll) {
      const access = await getTeacherGradeAccess(req.session.teacherId, classId, subject);
      if (!access.canView) {
        return res.status(403).json({ error: 'You cannot export grades for this subject.' });
      }
      subjects = [subject];
    } else {
      // Class assignment check (empty subject); catalog already scopes subjects.
      await getTeacherGradeAccess(req.session.teacherId, classId, '');
      const catalog = await listClassGradeSubjects(req.session.teacherId, classId);
      if (catalog.isHomeroom) {
        subjects = (catalog.subjects || []).map((s) => s.subject);
      } else {
        subjects = (catalog.taughtSubjects || catalog.subjects || [])
          .map((s) => (typeof s === 'string' ? s : s.subject))
          .filter(Boolean);
      }
      if (!subjects.length) {
        return res.status(400).json({ error: 'No subjects available to export.' });
      }
    }

    const students = await getClassRoster(classId);
    let className = classId;
    try {
      const { getClassNameMap } = require('./services/teacherPortalService');
      const names = await getClassNameMap();
      if (names && names[classId]) className = names[classId];
    } catch (_) { /* optional label */ }

    const exported = await buildGradesExport(classId, term, subjects, students, { className });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="' + exported.filename.replace(/"/g, '') + '"'
    );
    res.send(exported.csv);
  } catch (e) {
    const status = /not assigned|only view grades/i.test(String(e.message || '')) ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not export grades.' });
  }
});

router.post('/teacher/class/:classId/grades/gradebook/column', requireRole('teacher'), async (req, res) => {
  try {
    const { term, subject, categoryKey, title, date, maxScore } = req.body || {};
    const access = await getTeacherGradeAccess(req.session.teacherId, req.params.classId, subject);
    if (!access.canEdit) {
      return res.status(403).json({ error: 'Only the subject teacher can add grade columns.' });
    }
    const column = await createAssessment(
      req.params.classId,
      term,
      subject,
      req.session.teacherId,
      { categoryKey, title, date, maxScore }
    );
    res.json({ column });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not add column.' });
  }
});

router.patch('/teacher/class/:classId/grades/gradebook/column/:assessmentId', requireRole('teacher'), async (req, res) => {
  try {
    const access = await getTeacherGradeAccess(
      req.session.teacherId,
      req.params.classId,
      req.body && req.body.subject
    );
    if (!access.canEdit) {
      return res.status(403).json({ error: 'Only the subject teacher can edit grade columns.' });
    }
    const column = await updateAssessment(
      req.params.assessmentId,
      req.params.classId,
      req.session.teacherId,
      { title: req.body && req.body.title }
    );
    res.json({ column });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update column.' });
  }
});

router.delete('/teacher/class/:classId/grades/gradebook/column/:assessmentId', requireRole('teacher'), async (req, res) => {
  try {
    const access = await getTeacherGradeAccess(
      req.session.teacherId,
      req.params.classId,
      req.query.subject
    );
    if (!access.canEdit) {
      return res.status(403).json({ error: 'Only the subject teacher can delete grade columns.' });
    }
    const result = await deleteAssessment(
      req.params.assessmentId,
      req.params.classId,
      req.query.term,
      req.query.subject
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete column.' });
  }
});

router.post('/teacher/class/:classId/grades/gradebook/cell', requireRole('teacher'), async (req, res) => {
  try {
    const { assessmentId, studentId, score, subject, term } = req.body || {};
    const access = await getTeacherGradeAccess(req.session.teacherId, req.params.classId, subject);
    if (!access.canEdit) {
      return res.status(403).json({ error: 'Only the subject teacher can edit scores. Homeroom teachers can view only.' });
    }
    const result = await saveAssessmentCell(
      assessmentId,
      studentId,
      score,
      req.session.teacherId,
      { classId: req.params.classId, subject, term }
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save score.' });
  }
});

router.get('/teacher/class/:classId/grades', requireRole('teacher'), async (req, res) => {
  try {
    const classId = req.params.classId;
    const term = req.query.term || 'Term1';
    const subject = req.query.subject || '';
    if (!subject) return res.status(400).json({ error: 'subject is required.' });
    const students = await getClassRoster(classId);
    const dashboard = await getGradesDashboard(classId, term, subject, students);
    const logCategory = req.query.category || '';
    const log = await listGradeEntries(classId, {
      term,
      subject,
      categoryKey: logCategory || undefined,
      limit: Number(req.query.limit) || 100
    });
    res.json({ ...dashboard, log });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load grades.' });
  }
});

router.post('/teacher/class/:classId/grades/entries', requireRole('teacher'), async (req, res) => {
  try {
    const { term, subject, date, categoryKey, maxScore, entries } = req.body || {};
    const result = await saveGradeEntries(
      req.params.classId,
      term,
      subject,
      req.session.teacherId,
      date || todayStr(),
      categoryKey,
      maxScore,
      entries || []
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save grades.' });
  }
});

router.post('/teacher/class/:classId/grades/sync-report', requireRole('teacher'), async (req, res) => {
  try {
    const { term, subject } = req.body || {};
    const students = await getClassRoster(req.params.classId);
    const result = await syncReportCardFromGrades(
      req.params.classId,
      term,
      subject,
      req.session.teacherId,
      students
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not sync report card.' });
  }
});

router.get('/teacher/class/:classId/grades/daily', requireRole('teacher'), async (req, res) => {
  try {
    const grades = await listDailyGrades(req.params.classId, req.query.date, req.query.subject);
    res.json({ grades });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load grades.' });
  }
});

router.post('/teacher/class/:classId/grades/daily', requireRole('teacher'), async (req, res) => {
  try {
    const result = await saveDailyGrades(
      req.params.classId,
      req.body.date || todayStr(),
      req.body.subject,
      req.session.teacherId,
      req.body.entries || []
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save grades.' });
  }
});

router.get('/teacher/class/:classId/report-card', requireRole('teacher'), async (req, res) => {
  try {
    const classId = req.params.classId;
    const term = req.query.term || '';
    const subject = req.query.subject || '';
    const studentId = req.query.studentId || '';

    // Full printable card
    if (studentId && req.query.full === '1') {
      const card = await getFullStudentReportCard(
        req.session.teacherId, classId, studentId, term || 'Term1'
      );
      return res.json({ card });
    }

    // Student × subject editor
    if (studentId && subject) {
      const data = await getStudentSubjectReport(
        req.session.teacherId, classId, studentId, term || 'Term1', subject
      );
      return res.json(data);
    }

    // Class overview (student list + readiness)
    const overview = await getClassReportOverview(req.session.teacherId, classId, term);
    res.json(overview);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load report card.' });
  }
});

router.post('/teacher/class/:classId/report-card', requireRole('teacher'), async (req, res) => {
  try {
    const body = req.body || {};
    // New student-subject save (work habits + comment)
    if (body.studentId && body.subject && (body.workHabits || body.subjectComment != null || body.markComplete != null || body.academic)) {
      const result = await saveStudentSubjectReport(req.session.teacherId, req.params.classId, body);
      return res.json(result);
    }
    // Legacy bulk entries save
    const result = await saveReportCardEntries(
      req.params.classId,
      body.term,
      body.subject,
      req.session.teacherId,
      body.entries || []
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save report card.' });
  }
});

router.post('/teacher/class/:classId/report-card/share', requireRole('teacher'), async (req, res) => {
  try {
    return res.status(403).json({
      error: 'Homeroom teachers submit report cards to the Head Teacher. Only the Principal can share with parents.'
    });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not share report card.' });
  }
});

router.post('/teacher/signature', requireRole('teacher', 'principal'), async (req, res) => {
  signatureUpload.single('signature')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid signature.' });
    try {
      if (!req.file) return res.status(400).json({ error: 'Upload a PNG signature image.' });
      const personId = req.session.teacherId || req.session.principalId;
      const sigPath = await saveSignaturePng(personId, req.file.buffer, req.file.mimetype);
      res.json({ signaturePath: sigPath });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not save signature.' });
    }
  });
});

router.get('/teacher/signature', requireRole('teacher', 'principal'), async (req, res) => {
  try {
    const personId = req.session.teacherId || req.session.principalId;
    res.json({ signaturePath: await resolveSignaturePath(personId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load signature.' });
  }
});

/** Durable signature image (Sheets-backed). Used by report-card <img src>. */
router.get('/signatures/:personId', async (req, res) => {
  try {
    const personId = decodeURIComponent(String(req.params.personId || '').trim());
    if (!personId || personId.length > 80) return res.status(404).end();
    const asset = await loadSignatureAsset(personId);
    if (!asset) return res.status(404).json({ error: 'Signature not found.' });
    res.setHeader('Content-Type', asset.mime || 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(asset.buffer);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load signature.' });
  }
});

router.post('/teacher/class/:classId/report-card/workflow', requireRole('teacher'), async (req, res) => {
  try {
    const classId = req.params.classId;
    const { studentId, term, action } = req.body || {};
    if (!studentId) throw new Error('studentId is required.');
    const t = term || 'Term1';
    await assertHomeroomOfClass(req.session.teacherId, classId);
    const card = await getFullStudentReportCard(req.session.teacherId, classId, studentId, t);
    if (!card.reportReady) throw new Error('All subjects must be complete before signing.');
    let wf = await getOrCreateWorkflow(classId, studentId, t, {
      homeroomTeacherId: req.session.teacherId,
      headTeacherId: req.session.headTeacherId || ''
    });
    if (action === 'sign') wf = await signAsHomeroom(wf, req.session.teacherId);
    else if (action === 'submit') wf = await submitToHead(wf, req.session.teacherId);
    else throw new Error('action must be sign or submit.');
    res.json({ workflow: wf, stateLabel: stateLabel(wf.state) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Workflow action failed.' });
  }
});

router.get('/teacher/head/report-cards', requireRole('teacher'), async (req, res) => {
  try {
    if (!hasPermission(req.session, 'teacher.headReports')) {
      return res.status(403).json({ error: 'Head Teacher reports permission required.' });
    }
    await ensureWorkflowSheet();
    const assigned = await listTeachersForHead(req.session.teacherId);
    const assignedIds = new Set(assigned.map((t) => t.teacherId));
    const items = await listWorkflows({
      states: [
        RC_WF_STATES.submitted_head,
        RC_WF_STATES.signed_head,
        RC_WF_STATES.submitted_principal,
        RC_WF_STATES.signed_principal,
        RC_WF_STATES.shared_parent
      ]
    });
    const filtered = items.filter((w) =>
      String(w.headTeacherId) === String(req.session.teacherId) ||
      assignedIds.has(w.homeroomTeacherId)
    );
    res.json({ teachers: assigned, workflows: filtered });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load Head Teacher queue.' });
  }
});

router.get('/teacher/head/report-cards/:classId/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    if (!hasPermission(req.session, 'teacher.headReports')) {
      return res.status(403).json({ error: 'Head Teacher reports permission required.' });
    }
    const term = req.query.term || 'Term1';
    const card = await getFullStudentReportCard(
      req.session.teacherId, req.params.classId, req.params.studentId, term, { bypassAccess: true }
    );
    res.json({ card });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load report card.' });
  }
});

router.post('/teacher/head/report-cards/workflow', requireRole('teacher'), async (req, res) => {
  try {
    if (!hasPermission(req.session, 'teacher.headReports')) {
      return res.status(403).json({ error: 'Head Teacher reports permission required.' });
    }
    const { classId, studentId, term, action } = req.body || {};
    if (!classId || !studentId) throw new Error('classId and studentId are required.');
    const t = term || 'Term1';
    let wf = await getOrCreateWorkflow(classId, studentId, t, {
      headTeacherId: req.session.teacherId
    });
    if (action === 'sign') wf = await signAsHead(wf, req.session.teacherId);
    else if (action === 'submit') wf = await submitToPrincipal(wf, req.session.teacherId);
    else throw new Error('action must be sign or submit.');
    res.json({ workflow: wf, stateLabel: stateLabel(wf.state) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Head Teacher workflow failed.' });
  }
});

router.get('/admin/report-cards', requireRole('admin', 'principal'), async (req, res) => {
  try {
    await ensureWorkflowSheet();
    const workflows = await listWorkflows({
      states: [
        RC_WF_STATES.submitted_principal,
        RC_WF_STATES.signed_principal,
        RC_WF_STATES.shared_parent
      ]
    });
    const { getClassNameMap } = require('./services/studentRegistryService');
    const [classNames, studentEntries] = await Promise.all([
      getClassNameMap().catch(() => ({})),
      Promise.all(workflows.map((w) => getStudent(w.studentId).catch(() => null)))
    ]);
    const studentNames = {};
    studentEntries.forEach((s) => {
      if (s && s.studentId) studentNames[s.studentId] = s.name;
    });
    const enriched = workflows.map((w) => ({
      ...w,
      studentName: studentNames[w.studentId] || w.studentId,
      className: classNames[w.classId] || w.classId
    }));
    res.json({ workflows: enriched });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load Principal queue.' });
  }
});

router.get('/admin/report-cards/:classId/:studentId', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const term = req.query.term || 'Term1';
    const viewerId = req.session.principalId || req.session.teacherId || req.session.adminId;
    const card = await getFullStudentReportCard(
      viewerId, req.params.classId, req.params.studentId, term, { bypassAccess: true }
    );
    res.json({ card });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load report card.' });
  }
});

router.post('/admin/report-cards/workflow', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const { classId, studentId, term, action, scheduledShareAt } = req.body || {};
    if (!classId || !studentId) throw new Error('classId and studentId are required.');
    const t = term || 'Term1';
    const principalId = req.session.principalId || req.session.teacherId || req.session.adminId;
    let wf = await getOrCreateWorkflow(classId, studentId, t, {});
    if (action === 'sign') {
      wf = await signAsPrincipal(wf, principalId);
      return res.json({ workflow: wf, stateLabel: stateLabel(wf.state) });
    }
    if (action === 'share' || action === 'schedule') {
      const result = await shareReportCardWithParents(principalId, classId, studentId, t, {
        bypassAccess: true,
        scheduledShareAt: action === 'schedule' ? scheduledShareAt : ''
      });
      return res.json(result);
    }
    if (action === 'batch-sign') {
      const list = Array.isArray(req.body.items) ? req.body.items : [{ classId, studentId, term: t }];
      const signed = [];
      for (const it of list) {
        let w = await getOrCreateWorkflow(it.classId, it.studentId, it.term || t, {});
        w = await signAsPrincipal(w, principalId);
        signed.push(w);
      }
      return res.json({ signed: signed.length, workflows: signed });
    }
    throw new Error('action must be sign, share, schedule, or batch-sign.');
  } catch (e) {
    res.status(400).json({ error: e.message || 'Principal workflow failed.' });
  }
});

router.post('/admin/signature', requireRole('admin', 'principal'), async (req, res) => {
  signatureUpload.single('signature')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid signature.' });
    try {
      if (!req.file) return res.status(400).json({ error: 'Upload a PNG signature image.' });
      const personId = req.session.principalId || req.session.teacherId || req.session.adminId;
      const sigPath = await saveSignaturePng(personId, req.file.buffer, req.file.mimetype);
      res.json({ signaturePath: sigPath });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not save signature.' });
    }
  });
});

router.post('/admin/ensure-leadership', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const result = await ensureLeadershipAccounts();
    res.json({
      ok: true,
      ...result,
      accounts: [
        { role: 'Principal', loginId: 'principal', password: 'principal123' },
        { role: 'Head Teacher', loginId: 'head', password: 'head123' }
      ]
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not ensure leadership accounts.' });
  }
});

router.get('/teacher/head/team', requireRole('teacher'), async (req, res) => {
  try {
    if (!hasPermission(req.session, 'teacher.headReports')) {
      return res.status(403).json({ error: 'Head Teacher reports permission required.' });
    }
    const teachers = await listTeachersForHead(req.session.teacherId);
    const enriched = [];
    for (const t of teachers) {
      let classes = [];
      try {
        const groups = await listTeacherSubjectGroups(t.teacherId);
        classes = (groups.classes || []).map((c) => ({
          classId: c.classId,
          className: c.className,
          isHomeroom: !!c.isHomeroom,
          subjects: c.subjects || [],
          roleLabel: c.roleLabel || ''
        }));
      } catch (e) { /* ignore */ }
      enriched.push(Object.assign({}, t, { classes }));
    }
    res.json({ teachers: enriched });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load team.' });
  }
});

router.get('/teacher/class/:classId/analytics', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const data = await getClassAnalyticsDashboard(req.params.classId, {
      status: req.query.status || ''
    });
    res.json(data);
  } catch (e) {
    const status = /homeroom|not assigned|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load analytics.' });
  }
});

router.get('/teacher/class/:classId/analytics/students/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    res.json(await getStudentAnalytics(req.params.classId, req.params.studentId));
  } catch (e) {
    const status = /not assigned|access|not found/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load student analytics.' });
  }
});

router.post(
  '/teacher/class/:classId/analytics/import',
  requireRole('teacher'),
  (req, res, next) => {
    analyticsUpload.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Invalid upload.' });
      next();
    });
  },
  async (req, res) => {
    try {
      await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
      if (!req.file) {
        return res.status(400).json({
          error: 'Upload a Star Reading or MAP PDF / scan image. CSV and JSON paste are no longer supported.'
        });
      }
      const result = await importAssessments({
        classId: req.params.classId,
        source: (req.body && req.body.source) || 'star_reading',
        file: req.file,
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        filename: req.file.originalname
      });
      res.json(result);
    } catch (e) {
      const status = /homeroom/i.test(e.message || '') ? 403 : 400;
      res.status(status).json({ error: e.message || 'Import failed.' });
    }
  }
);

router.post('/teacher/class/:classId/analytics/seed-mock', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await seedLearningAnalyticsMock(req.params.classId));
  } catch (e) {
    const status = /homeroom/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not seed mock analytics.' });
  }
});

router.post('/teacher/class/:classId/analytics/students/:studentId/diagnose', requireRole('teacher'), aiRateLimiter, async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await generateAiDiagnostic(req.params.classId, req.params.studentId));
  } catch (e) {
    const status = /homeroom/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not generate diagnostic.' });
  }
});

router.post('/teacher/class/:classId/analytics/students/:studentId/share-parent', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const intervention = await shareParentReport({
      classId: req.params.classId,
      studentId: req.params.studentId,
      interventionId: (req.body && req.body.interventionId) || ''
    });
    res.json({ intervention });
  } catch (e) {
    const status = /homeroom/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not share parent report.' });
  }
});

router.get('/teacher/class/:classId/analytics/records', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await getAnalyticsRecords(req.params.classId));
  } catch (e) {
    const status = /homeroom/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load analytics records.' });
  }
});

router.patch('/teacher/class/:classId/analytics/reports/:reportId', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const report = await updateTestReport(req.params.classId, req.params.reportId, req.body || {});
    res.json({ report });
  } catch (e) {
    const status = /homeroom|not found/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not update assessment record.' });
  }
});

router.delete('/teacher/class/:classId/analytics/reports/:reportId', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await deleteTestReport(req.params.classId, req.params.reportId));
  } catch (e) {
    const status = /homeroom|not found/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not delete assessment record.' });
  }
});

router.patch('/teacher/class/:classId/analytics/logs/:logId', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const log = await updateDailyLog(req.params.classId, req.params.logId, req.body || {});
    res.json({ log });
  } catch (e) {
    const status = /homeroom|not found/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not update engagement log.' });
  }
});

router.delete('/teacher/class/:classId/analytics/logs/:logId', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await deleteDailyLog(req.params.classId, req.params.logId));
  } catch (e) {
    const status = /homeroom|not found/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not delete engagement log.' });
  }
});

router.delete('/teacher/class/:classId/analytics/batches/:batchId', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await deleteImportBatch(req.params.classId, req.params.batchId));
  } catch (e) {
    const status = /homeroom|not found/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not delete import batch.' });
  }
});

router.get('/teacher/class/:classId/analytics/students/:studentId/notes', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const notes = await listTeacherNotes(req.params.classId, req.params.studentId);
    res.json({ notes });
  } catch (e) {
    const status = /not assigned|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load teacher notes.' });
  }
});

router.post('/teacher/class/:classId/analytics/students/:studentId/notes', requireRole('teacher'), async (req, res) => {
  try {
    const body = req.body || {};
    const note = await createTeacherNote({
      classId: req.params.classId,
      studentId: req.params.studentId,
      teacherId: req.session.teacherId,
      teacherName: req.session.teacherName || req.session.name || '',
      subject: body.subject,
      noteType: body.noteType,
      body: body.body,
      includedInAnalytics: body.includedInAnalytics !== false
    });
    res.json({ note });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save teacher note.' });
  }
});

router.patch('/teacher/class/:classId/analytics/notes/:noteId', requireRole('teacher'), async (req, res) => {
  try {
    const note = await updateTeacherNote(
      req.params.noteId,
      req.params.classId,
      req.session.teacherId,
      req.body || {}
    );
    res.json({ note });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update teacher note.' });
  }
});

router.delete('/teacher/class/:classId/analytics/notes/:noteId', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await deleteTeacherNote(req.params.noteId, req.params.classId, req.session.teacherId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete teacher note.' });
  }
});

/** Admin / Principal — school-wide Learning Analytics (all enrolled students). */
router.get('/admin/analytics', requireRole('admin'), async (req, res) => {
  try {
    const data = await getSchoolAnalyticsDashboard({
      classId: req.query.classId || '',
      status: req.query.status || ''
    });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load school analytics.' });
  }
});

router.get('/admin/analytics/students/:studentId', requireRole('admin'), async (req, res) => {
  try {
    res.json(await getSchoolStudentAnalytics(req.params.studentId));
  } catch (e) {
    const status = /not found/i.test(e.message || '') ? 404 : 500;
    res.status(status).json({ error: e.message || 'Could not load student analytics.' });
  }
});

router.post('/admin/analytics/students/:studentId/diagnose', requireRole('admin'), aiRateLimiter, async (req, res) => {
  try {
    const bundle = await getSchoolStudentAnalytics(req.params.studentId);
    res.json(await generateAiDiagnostic(bundle.classId, req.params.studentId));
  } catch (e) {
    const status = /not found/i.test(e.message || '') ? 404 : 400;
    res.status(status).json({ error: e.message || 'Could not generate diagnostic.' });
  }
});

router.post('/admin/analytics/seed-mock', requireRole('admin'), async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || req.query.classId || '').trim();
    if (!classId) {
      return res.status(400).json({ error: 'Choose a class to seed demo analytics data.' });
    }
    res.json(await seedLearningAnalyticsMock(classId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not seed mock analytics.' });
  }
});

router.post(
  '/admin/analytics/import',
  requireRole('admin'),
  (req, res, next) => {
    analyticsUpload.single('file')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Invalid upload.' });
      next();
    });
  },
  async (req, res) => {
    try {
      const classId = String((req.body && req.body.classId) || '').trim();
      if (!classId) {
        return res.status(400).json({ error: 'Choose a class for this import.' });
      }
      if (!req.file) {
        return res.status(400).json({
          error: 'Upload a Star Reading or MAP PDF / scan image.'
        });
      }
      const result = await importAssessments({
        classId,
        source: (req.body && req.body.source) || 'star_reading',
        file: req.file,
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        filename: req.file.originalname
      });
      res.json(result);
    } catch (e) {
      res.status(400).json({ error: e.message || 'Import failed.' });
    }
  }
);

router.get('/admin/analytics/records', requireRole('admin'), async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Choose a class to view analytics records.' });
    res.json(await getAnalyticsRecords(classId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load analytics records.' });
  }
});

router.patch('/admin/analytics/reports/:reportId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    const report = await updateTestReport(classId, req.params.reportId, req.body || {});
    res.json({ report });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update assessment record.' });
  }
});

router.delete('/admin/analytics/reports/:reportId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    res.json(await deleteTestReport(classId, req.params.reportId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete assessment record.' });
  }
});

router.patch('/admin/analytics/logs/:logId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    const log = await updateDailyLog(classId, req.params.logId, req.body || {});
    res.json({ log });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update engagement log.' });
  }
});

router.delete('/admin/analytics/logs/:logId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    res.json(await deleteDailyLog(classId, req.params.logId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete engagement log.' });
  }
});

router.delete('/admin/analytics/batches/:batchId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    res.json(await deleteImportBatch(classId, req.params.batchId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete import batch.' });
  }
});

router.get('/admin/analytics/students/:studentId/notes', requireRole('admin'), async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    const notes = await listTeacherNotes(classId, req.params.studentId);
    res.json({ notes });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load teacher notes.' });
  }
});

router.post('/admin/analytics/students/:studentId/notes', requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    const note = await createTeacherNote({
      classId,
      studentId: req.params.studentId,
      teacherId: req.session.adminId || req.session.teacherId || 'admin',
      teacherName: req.session.adminName || req.session.name || 'Admin',
      subject: body.subject,
      noteType: body.noteType,
      body: body.body,
      includedInAnalytics: body.includedInAnalytics !== false,
      skipAccessCheck: true
    });
    res.json({ note });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save teacher note.' });
  }
});

router.patch('/admin/analytics/notes/:noteId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String((req.body && req.body.classId) || req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    const note = await updateTeacherNote(
      req.params.noteId,
      classId,
      req.session.adminId || req.session.teacherId || 'admin',
      req.body || {},
      { skipAccessCheck: true }
    );
    res.json({ note });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update teacher note.' });
  }
});

router.delete('/admin/analytics/notes/:noteId', requireRole('admin'), async (req, res) => {
  try {
    const classId = String(req.query.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'Class is required.' });
    res.json(await deleteTeacherNote(
      req.params.noteId,
      classId,
      req.session.adminId || req.session.teacherId || 'admin',
      { skipAccessCheck: true }
    ));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete teacher note.' });
  }
});

router.post('/dev/clear-mock-analytics', async (req, res) => {
  try {
    const key = String((req.body && req.body.key) || req.query.key || '');
    if (key !== String(process.env.DEMO_SEED_KEY || 'salt-demo-seed')) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const classId = String((req.body && req.body.classId) || req.query.classId || '').trim();
    if (classId && classId !== '*') {
      res.json(await clearMockAnalyticsData(classId));
      return;
    }
    res.json(await clearAllMockAnalyticsData());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Clear mock failed.' });
  }
});

router.post('/dev/seed-learning-analytics', async (req, res) => {
  try {
    const key = String((req.body && req.body.key) || req.query.key || '');
    if (key !== String(process.env.DEMO_SEED_KEY || 'salt-demo-seed')) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const classId = (req.body && req.body.classId) || 'C001';
    res.json(await seedLearningAnalyticsMock(classId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Seed failed.' });
  }
});

router.get('/parent/report-cards', requireRole('parent'), async (req, res) => {
  try {
    const data = await listParentReportCards(req.session);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load report cards.' });
  }
});

router.get('/teacher/class-subjects', requireRole('teacher'), async (req, res) => {
  try {
    const data = await listTeacherSubjectGroups(req.session.teacherId);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load subjects.' });
  }
});

router.post('/teacher/class-subjects', requireRole('teacher'), async (req, res) => {
  try {
    const { classId, subject } = req.body || {};
    const result = await addTeacherSubject(req.session.teacherId, classId, subject);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not add subject.' });
  }
});

router.delete('/teacher/class-subjects', requireRole('teacher'), async (req, res) => {
  try {
    const { classId, subject } = req.body || {};
    const result = await removeTeacherSubject(req.session.teacherId, classId, subject);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove subject.' });
  }
});

router.put('/teacher/subject-styles', requireRole('teacher'), async (req, res) => {
  try {
    const { classId, subject, bg, border } = req.body || {};
    await assertTeacherClassAccess(req.session.teacherId, classId);
    const result = await saveTeacherSubjectStyle(
      req.session.teacherId,
      classId,
      subject,
      bg,
      border
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save subject color.' });
  }
});

router.get('/teacher/lesson-plans/calendar', requireRole('teacher'), async (req, res) => {
  try {
    const { year, month, classId } = req.query;
    const data = await getLessonCalendar(
      req.session.teacherId,
      year,
      month,
      classId || ''
    );
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load lesson calendar.' });
  }
});

router.get('/teacher/lesson-plans', requireRole('teacher'), async (req, res) => {
  try {
    const plans = await listLessonPlans(req.session.teacherId, req.query.classId);
    res.json({ plans });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load lesson plans.' });
  }
});

router.get('/teacher/lesson-plans/:planId', requireRole('teacher'), async (req, res) => {
  try {
    const plan = await getLessonPlan(req.params.planId);
    if (!plan) return res.status(404).json({ error: 'Lesson plan not found.' });
    res.json({ plan });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load lesson plan.' });
  }
});

router.post('/teacher/lesson-plans', requireRole('teacher'), async (req, res) => {
  try {
    const plan = await saveLessonPlan(req.session.teacherId, req.body || {});
    res.json({ plan });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save lesson plan.' });
  }
});

router.get('/teacher/subject-prefs', requireRole('teacher'), async (req, res) => {
  try {
    const prefs = await listTeacherSubjectPrefs(req.session.teacherId);
    res.json({ prefs });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load subject preferences.' });
  }
});

router.post('/teacher/subject-prefs', requireRole('teacher'), async (req, res) => {
  try {
    const { classId, subject } = req.body || {};
    await assertTeacherClassAccess(req.session.teacherId, classId);
    const pref = await saveSubjectPref(req.session.teacherId, req.body || {});
    res.json({ pref });
  } catch (e) {
    const status = /access|homeroom|not assigned/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not save subject preferences.' });
  }
});

router.get('/teacher/semester-plans/subjects', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await listTeacherSemesterSubjects(req.session.teacherId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load subjects.' });
  }
});

router.get('/teacher/semester-plans', requireRole('teacher'), async (req, res) => {
  try {
    const { classId, subject, termLabel } = req.query;
    if (!classId || !subject) {
      return res.status(400).json({ error: 'classId and subject are required.' });
    }
    const [plan, semesters, active] = await Promise.all([
      getSemesterPlan(
        req.session.teacherId,
        classId,
        subject,
        termLabel || ''
      ),
      listSchoolSemesters(),
      getActiveSchoolSemester()
    ]);
    res.json({
      plan,
      semesters: semesters.filter((s) => s.startDate && s.endDate),
      activeSemesterKey: active ? active.key : ''
    });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load semester plan.' });
  }
});

router.post('/teacher/semester-plans', requireRole('teacher'), async (req, res) => {
  try {
    const result = await saveSemesterPlan(req.session.teacherId, req.body || {});
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save semester plan.' });
  }
});

router.get('/student/messages', requireRole('student'), async (req, res) => {
  try {
    const messages = await loadMessagesForStudent(req.session.studentId);
    res.json({ messages, className: await getClassLabel(req.session.classId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load messages.' });
  }
});

router.post('/student/messages', requireRole('student'), async (req, res) => {
  try {
    const msg = await sendMessage({
      classId: req.session.classId,
      studentId: req.session.studentId,
      studentName: req.session.name,
      sender: 'student',
      body: req.body.body
    });
    res.json({ message: msg });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not send message.' });
  }
});

router.post('/student/messages/read', requireRole('student'), async (req, res) => {
  try {
    const count = await markMessagesRead(req.session.studentId, 'teacher');
    res.json({ marked: count });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not update messages.' });
  }
});

router.get('/teacher/class/:classId/dollars', requireRole('teacher'), async (req, res) => {
  try {
    await ensureDollarSheets();
    const roster = await getClassRoster(req.params.classId);
    const students = await listClassDollarBalances(req.params.classId, roster);
    res.json({ students });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load dollar balances.' });
  }
});

router.post('/teacher/class/:classId/dollars', requireRole('teacher'), async (req, res) => {
  try {
    const { studentId, amount, reason } = req.body || {};
    const result = await applyDollarAdjustment(req.params.classId, studentId, amount, reason);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not adjust dollars.' });
  }
});

router.get('/teacher/google/config', requireRole('teacher'), (req, res) => {
  res.json(googleTeacherAuth.getPublicClientConfig());
});

router.get('/teacher/google/status', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await googleTeacherAuth.getGoogleStatus(req.session.teacherId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load Google status.' });
  }
});

router.get('/teacher/google/connect-url', requireRole('teacher'), (req, res) => {
  try {
    const redirectUri = googleTeacherAuth.getRedirectUri(req);
    const returnTo = String(req.query.returnTo || '').trim();
    const url = googleTeacherAuth.getConnectUrl(req.session.teacherId, redirectUri, returnTo);
    res.json({ url });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not start Google sign-in.' });
  }
});

router.get('/teacher/google/connect', requireRole('teacher'), (req, res) => {
  try {
    const redirectUri = googleTeacherAuth.getRedirectUri(req);
    const returnTo = String(req.query.returnTo || '').trim();
    const url = googleTeacherAuth.getConnectUrl(req.session.teacherId, redirectUri, returnTo);
    res.redirect(url);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not start Google sign-in.' });
  }
});

router.get('/teacher/google/callback', async (req, res) => {
  try {
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code) throw new Error('Google sign-in was cancelled.');
    const redirectUri = googleTeacherAuth.getRedirectUri(req);
    const result = await googleTeacherAuth.handleOAuthCallback(code, state, redirectUri);
    const qs = 'google=connected';
    const dest = result.returnTo ? ('/teacher?' + qs + '&returnTo=' + encodeURIComponent(result.returnTo)) : ('/teacher?' + qs);
    res.redirect(dest);
  } catch (e) {
    const msg = encodeURIComponent(e.message || 'Google sign-in failed.');
    res.redirect('/teacher?google=error&msg=' + msg);
  }
});

router.post('/teacher/google/disconnect', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await googleTeacherAuth.clearGoogleLink(req.session.teacherId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not disconnect Google account.' });
  }
});

router.get('/teacher/google/access-token', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await googleTeacherAuth.getAccessToken(req.session.teacherId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not get Google access token.' });
  }
});

router.post('/teacher/google/drive/share', requireRole('teacher'), async (req, res) => {
  try {
    const fileId = String((req.body && req.body.fileId) || '');
    const shared = await googleTeacherAuth.shareDriveFile(req.session.teacherId, fileId);
    if (shared.isForm) {
      const form = await googleTeacherAuth.resolveGoogleForm(req.session.teacherId, fileId);
      res.json(Object.assign({}, shared, {
        formId: form.formId,
        responderUri: form.responderUri,
        editUri: form.editUri
      }));
    } else {
      res.json(shared);
    }
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not share Drive file.' });
  }
});

router.post('/teacher/google/forms/create', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await googleTeacherAuth.createGoogleForm(req.session.teacherId, req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not create Google Form.' });
  }
});

router.get('/teacher/class/:classId/homework', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await getClassHomework(req.params.classId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load homework.' });
  }
});

router.post('/teacher/class/:classId/homework', requireRole('teacher'), (req, res) => {
  homeworkUpload.single('attachment')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const data = await postHomework(req.params.classId, req.body || {}, req.file);
      res.json(data);
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not post homework.' });
    }
  });
});

router.delete('/teacher/class/:classId/homework/:homeworkId', requireRole('teacher'), async (req, res) => {
  try {
    const data = await deleteHomework(req.params.classId, req.params.homeworkId);
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete homework.' });
  }
});

router.patch('/teacher/class/:classId/homework/:homeworkId', requireRole('teacher'), async (req, res) => {
  try {
    const data = await updateHomework(req.params.classId, req.params.homeworkId, req.body || {});
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update homework.' });
  }
});

router.post('/teacher/class/:classId/homework/complete', requireRole('teacher'), async (req, res) => {
  try {
    const { itemId, studentId, completed, fixNote } = req.body || {};
    const result = await setHomeworkCompletion(itemId, studentId, completed !== false, fixNote);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update completion.' });
  }
});

const essayHomework = require('./services/essayHomeworkService');

router.get('/teacher/class/:classId/homework/:homeworkId/essays', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.listInbox(req.params.classId, req.params.homeworkId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load essay submissions.' });
  }
});

router.get('/teacher/class/:classId/homework/:homeworkId/essays/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.getTeacherReview(req.params.classId, req.params.homeworkId, req.params.studentId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load essay review.' });
  }
});

router.post('/teacher/class/:classId/homework/:homeworkId/essays/:studentId/comments', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.addTeacherComment(
      req.params.classId, req.params.homeworkId, req.params.studentId, req.body || {}
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not add comment.' });
  }
});

router.patch('/teacher/class/:classId/homework/:homeworkId/essays/:studentId/comments/:commentId', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.updateTeacherComment(
      req.params.classId, req.params.homeworkId, req.params.studentId, req.params.commentId, req.body || {}
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not update comment.' });
  }
});

router.post('/teacher/class/:classId/homework/:homeworkId/essays/:studentId/generate', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.generateTeacherComments(
      req.params.classId, req.params.homeworkId, req.params.studentId
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not draft comments.' });
  }
});

router.post('/teacher/class/:classId/homework/:homeworkId/essays/:studentId/send', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.sendFeedback(
      req.params.classId, req.params.homeworkId, req.params.studentId, req.body || {}
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not send feedback.' });
  }
});

router.post('/teacher/class/:classId/homework/:homeworkId/essays/:studentId/close', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await essayHomework.closeReview(
      req.params.classId, req.params.homeworkId, req.params.studentId, (req.body || {}).itemId
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not close essay.' });
  }
});

router.get('/student/dashboard', requireRole('student'), async (req, res) => {
  try {
    const dashboard = await getStudentDashboard(req.session);
    res.json(dashboard);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load dashboard.' });
  }
});

router.get('/student/content-portal', requireRole('student'), async (req, res) => {
  try {
    const contentPortal = require('./services/contentPortalService');
    res.json(await contentPortal.portalForClass(req.session.classId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load content portal.' });
  }
});

router.get('/student/dollars', requireRole('student'), async (req, res) => {
  try {
    await ensureDollarSheets();
    res.json(await getStudentDollars(req.session.studentId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load dollars.' });
  }
});

router.get('/student/grades', requireRole('student'), async (req, res) => {
  try {
    const { getStudentGradeSummary } = require('./services/gradeService');
    const summary = await getStudentGradeSummary(req.session.studentId, {
      term: req.query.term || ''
    });
    res.json(summary);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load grades.' });
  }
});

router.get('/student/report-cards', requireRole('student'), async (req, res) => {
  try {
    const data = await listParentReportCards(req.session);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load report cards.' });
  }
});

router.get('/student/homework', requireRole('student'), async (req, res) => {
  try {
    await ensureHomeworkSheets();
    res.json(await getStudentHomeworkStatus(req.session.studentId, req.session.classId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load homework.' });
  }
});

router.get('/student/essays/:homeworkId', requireRole('student'), async (req, res) => {
  try {
    res.json(await essayHomework.getStudentWorkspace(
      req.session.studentId, req.session.classId, req.params.homeworkId
    ));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load essay.' });
  }
});

router.put('/student/essays/:homeworkId/draft', requireRole('student'), async (req, res) => {
  try {
    res.json(await essayHomework.saveStudentDraft(
      req.session.studentId, req.session.classId, req.params.homeworkId, (req.body || {}).body
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not save draft.' });
  }
});

router.post('/student/essays/:homeworkId/submit', requireRole('student'), async (req, res) => {
  try {
    res.json(await essayHomework.submitStudentDraft(
      req.session.studentId, req.session.classId, req.params.homeworkId
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not submit essay.' });
  }
});

router.post('/student/homework/complete', requireRole('student'), async (req, res) => {
  try {
    const { itemId, completed, fixNote } = req.body || {};
    const result = await setHomeworkCompletion(
      itemId,
      req.session.studentId,
      completed !== false,
      fixNote
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not mark homework.' });
  }
});

/**
 * Vocab + Reading Booster — every learner call is relayed to the Mr.Park engine
 * (/api/vocab/v1, tenant salt-morning). New engine features need no change here.
 * Dollars: the engine returns dollarBonus { amount, creditedBy: 'guest' } and we credit our own ledger.
 * Lucky Draw is off for this tenant (engine never issues tickets).
 */
async function relayVocabRequest(req, res, enginePath) {
  const sid = req.session.studentId;
  const cid = req.session.classId;
  try {
    const out = await forwardStudentRequest(req, res, {
      enginePath,
      studentId: sid,
      classId: cid,
      name: req.session.name
    });
    if (!out) return;
    const data = out.data || {};
    const bonus = data.dollarBonus;
    if (out.status < 300 && bonus && bonus.creditedBy === 'guest' && Number(bonus.amount) > 0) {
      try {
        const credited = await applyDollarAdjustment(
          cid,
          sid,
          Number(bonus.amount),
          bonus.note || ('Vocab Booster (' + enginePath + ')')
        );
        bonus.localDollarApplied = true;
        if (credited && credited.balance != null) bonus.localBalance = credited.balance;
      } catch (dollarErr) {
        console.warn('[vocab relay] local dollar', dollarErr.message || dollarErr);
        bonus.localDollarApplied = false;
      }
    }
    res.status(out.status).json(data);
  } catch (e) {
    res.status(e.statusCode || 502).json({ error: e.message || 'Vocab Booster unavailable.', code: e.code || null });
  }
}

router.get('/student/vocab', requireRole('student'), (req, res) => relayVocabRequest(req, res, '/vocab/summary'));

/**
 * Platform admin directory lookup (name / school / class) for this host tenant.
 * Auth: X-Vocab-Platform-Key must match VOCAB_PLATFORM_SECRET (shared with central).
 */
router.get('/vocab/directory', async (req, res) => {
  try {
    const expected = String(process.env.VOCAB_PLATFORM_SECRET || '').trim();
    const key = String(req.headers['x-vocab-platform-key'] || '').trim();
    if (!expected || key !== expected) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const ids = String(req.query.ids || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 200);
    if (!ids.length) return res.json({ students: [] });

    const { getStudent } = require('./services/studentRegistryService');
    const schoolName = String(process.env.VOCAB_SCHOOL_NAME || 'Salt Morning Class');

    const students = [];
    for (const studentId of ids) {
      try {
        const student = await getStudent(studentId);
        if (!student) continue;
        const classId = student.classId || null;
        const className = student.className && student.className !== '—'
          ? student.className
          : classId;
        const gradeRaw =
          (student.profile && student.profile.gradeLevel) ||
          student.gradeLevel ||
          null;
        const gradeNum = gradeRaw != null
          ? Math.round(Number(String(gradeRaw).replace(/[^0-9.]/g, '')))
          : null;
        const previousSchool =
          (student.profile && student.profile.previousSchool) || null;
        students.push({
          studentId,
          name: student.name || null,
          schoolName: previousSchool || schoolName,
          classId,
          className,
          schoolGrade: Number.isFinite(gradeNum) ? gradeNum : null
        });
      } catch (e) {
        /* skip missing */
      }
    }
    res.json({ students });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Directory lookup failed' });
  }
});

/** Mint a central Vocab Booster /v1 session JWT for embed hosts (optional). */
router.post('/student/vocab/central-session', requireRole('student'), async (req, res) => {
  try {
    const { mintStudentSession } = require('./services/vocabEngineProxy');
    const payload = await mintStudentSession(
      req.session.studentId,
      req.session.classId,
      (req.body && req.body.name) || req.session.name
    );
    res.json(payload);
  } catch (e) {
    res.status(e.statusCode || 502).json({ error: e.message || 'Central mint failed' });
  }
});

router.all(/^\/student\/(vocab|reading)\/(.+)$/, requireRole('student'), (req, res) =>
  relayVocabRequest(req, res, '/' + req.params[0] + '/' + req.params[1])
);

/** Prize tickets from the central Lucky Draw (on/off + prize table set in the Vocab platform console). */
router.get('/student/lucky/tickets', requireRole('student'), (req, res) =>
  relayVocabRequest(req, res, '/lucky/tickets')
);

router.get('/teacher/class/:classId/lucky-tickets', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const out = await vocabEngineCall('/lucky/class-tickets', {
      query: { classId: req.params.classId, limit: '300' }
    });
    res.status(out.status).json(out.data);
  } catch (e) {
    const status = /homeroom|not assigned|access/i.test(e.message || '') ? 403 : (e.statusCode || 500);
    res.status(status).json({ error: e.message || 'Could not load prize tickets.' });
  }
});

router.post('/teacher/class/:classId/lucky-tickets/:ticketId/redeem', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    const out = await vocabEngineCall('/lucky/tickets/' + encodeURIComponent(req.params.ticketId) + '/redeem', {
      method: 'POST',
      body: {
        classId: req.params.classId,
        redeemed: !(req.body && req.body.redeemed === false),
        redeemedBy: req.session.teacherName || req.session.name || req.session.teacherId || ''
      }
    });
    res.status(out.status).json(out.data);
  } catch (e) {
    const status = /homeroom|not assigned|access/i.test(e.message || '') ? 403 : (e.statusCode || 500);
    res.status(status).json({ error: e.message || 'Could not update the ticket.' });
  }
});

router.get('/teacher/class/:classId/vocab', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await getClassVocabOverview(req.params.classId));
  } catch (e) {
    const status = /homeroom|not assigned|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load vocab overview.' });
  }
});

router.post('/teacher/class/:classId/vocab/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    await assertHomeroomOfClass(req.session.teacherId, req.params.classId);
    res.json(await overrideStudentVocab(req.params.studentId, req.params.classId, req.body || {}));
  } catch (e) {
    const status = /homeroom/i.test(e.message || '') ? 403 : 400;
    res.status(status).json({ error: e.message || 'Could not update vocab state.' });
  }
});

router.get('/student/english-buddy/status', requireRole('student'), (req, res) => {
  res.json(getBuddyStatus(req.session.studentId));
});

router.get('/student/english-buddy/history', requireRole('student'), async (req, res) => {
  try {
    const messages = await getBuddyChatHistory(req.session.studentId, req.session.classId);
    res.json({ messages, status: getBuddyStatus(req.session.studentId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load chat history.' });
  }
});

router.delete('/student/english-buddy/history', requireRole('student'), async (req, res) => {
  try {
    res.json(await clearBuddyChatHistory(req.session.studentId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not clear chat history.' });
  }
});

router.post('/student/english-buddy', requireRole('student'), aiRateLimiter, async (req, res) => {
  try {
    const result = await askEnglishBuddy(
      req.session.studentId,
      req.session.classId,
      req.body.message,
      req.body.history
    );
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not reach English Buddy.' });
  }
});

router.get('/teacher/class/:classId/english-buddy', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await listBuddyMonitorForClass(req.params.classId));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load English Buddy monitor.' });
  }
});

router.get('/teacher/class/:classId/english-buddy/:studentId/history', requireRole('teacher'), async (req, res) => {
  try {
    const messages = await getBuddyChatHistory(req.params.studentId, req.params.classId);
    res.json({ messages, status: getBuddyStatus(req.params.studentId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load history.' });
  }
});

router.post('/teacher/class/:classId/english-buddy/:studentId/unlock', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await unlockBuddy(req.params.studentId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not unlock.' });
  }
});

router.post('/teacher/class/:classId/english-buddy/:studentId/refill', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await refillBuddyUsage(req.params.studentId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not refill.' });
  }
});

router.get('/parent/announcements', requireRole('parent'), async (req, res) => {
  try {
    const scope = req.query.scope || '';
    const classId = req.session.classId || req.query.classId || '';
    const announcements = await listAnnouncementsForViewer({
      role: 'parent',
      classId,
      scope
    });
    res.json({ announcements, scope: scope || 'all' });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load announcements.' });
  }
});

/* —— Consent forms (parent) —— */
router.get('/parent/consents/pending', requireRole('parent'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json(await consent.listPendingForParent(req.session));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load pending forms.' });
  }
});

router.get('/parent/consents/bus-options', requireRole('parent'), async (req, res) => {
  try {
    const { listRuns, listBuses } = require('./services/busService');
    const [runs, buses] = await Promise.all([listRuns({}), listBuses({})]);
    const busName = {};
    (buses || []).forEach((b) => { busName[b.busId] = b.name || b.busId; });
    res.json({
      runs: (runs || []).map((r) => ({
        runId: r.runId,
        busId: r.busId,
        busName: busName[r.busId] || r.busId,
        runType: r.runType,
        label: r.label || r.name || r.runId,
        startTime: r.startTime || '',
        stopSummary: r.stopSummary || r.routeLabel || ''
      }))
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load bus options.' });
  }
});

router.get('/parent/consents/history', requireRole('parent'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json(await consent.listSubmittedForParent(req.session));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load history.' });
  }
});

router.get('/parent/consents/:formId', requireRole('parent'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json({ form: await consent.getParentFormDetail(req.session, req.params.formId) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load form.' });
  }
});

router.post('/parent/consents/submit', requireRole('parent'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const submission = await consent.submitConsent(req.session, req.body || {});
    res.json({ submission });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not submit form.' });
  }
});

router.get('/student/announcements', requireRole('student'), async (req, res) => {
  try {
    const scope = req.query.scope || '';
    const classId = req.session.classId || '';
    const announcements = await listAnnouncementsForViewer({
      role: 'student',
      classId,
      scope
    });
    res.json({ announcements, scope: scope || 'all' });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load announcements.' });
  }
});

function parseAnnouncementFiles(req) {
  const files = req.files || {};
  return {
    image: files.image && files.image[0] ? files.image[0] : null,
    attachment: files.attachment && files.attachment[0] ? files.attachment[0] : null
  };
}

router.get('/admin/announcements', requireRole('admin'), async (req, res) => {
  try {
    const announcements = await listManagedAnnouncements({
      role: 'admin',
      classId: req.query.classId || ''
    });
    res.json({ announcements });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load announcements.' });
  }
});

router.post('/admin/announcements', requireRole('admin'), (req, res) => {
  announcementUpload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'attachment', maxCount: 1 }
  ])(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const body = req.body || {};
      const announcement = await createAnnouncement(body, parseAnnouncementFiles(req), {
        role: 'admin',
        name: (req.session && req.session.name) || 'Admin',
        id: (req.session && req.session.adminId) || 'admin'
      });
      res.json({ announcement });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not create announcement.' });
    }
  });
});

router.post('/admin/announcements/:id/deactivate', requireRole('admin'), async (req, res) => {
  try {
    res.json(await deactivateAnnouncement(req.params.id));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove announcement.' });
  }
});

router.post('/admin/announcements/:id', requireRole('admin'), (req, res) => {
  announcementUpload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'attachment', maxCount: 1 }
  ])(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const body = req.body || {};
      const announcement = await updateAnnouncement(req.params.id, body, parseAnnouncementFiles(req), {
        role: 'admin',
        name: (req.session && req.session.name) || 'Admin',
        id: (req.session && req.session.adminId) || 'admin'
      });
      res.json({ announcement });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not update announcement.' });
    }
  });
});

router.get('/teacher/announcements', requireRole('teacher'), async (req, res) => {
  try {
    const classes = await getTeacherClasses(req.session.teacherId);
    const classIds = [];
    (classes.homeroom || []).forEach((c) => classIds.push(c.classId));
    (classes.assigned || []).forEach((c) => {
      if (c.classId && !classIds.includes(c.classId)) classIds.push(c.classId);
    });
    // Also flatten if API returns combined classes array
    if (Array.isArray(classes.classes)) {
      classes.classes.forEach((c) => {
        if (c.classId && !classIds.includes(c.classId)) classIds.push(c.classId);
      });
    }
    const announcements = await listManagedAnnouncements({
      role: 'teacher',
      teacherId: req.session.teacherId,
      classId: classIds
    });
    res.json({ announcements, classes: classIds });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load announcements.' });
  }
});

router.post('/teacher/announcements', requireRole('teacher'), (req, res) => {
  announcementUpload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'attachment', maxCount: 1 }
  ])(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const body = Object.assign({}, req.body || {}, { scope: 'class' });
      const classId = String(body.classId || '').trim();
      if (!classId) return res.status(400).json({ error: 'Class is required.' });
      await assertTeacherClassAccess(req.session.teacherId, classId);
      const announcement = await createAnnouncement(body, parseAnnouncementFiles(req), {
        role: 'teacher',
        name: (req.session && req.session.name) || 'Teacher',
        id: req.session.teacherId
      });
      res.json({ announcement });
    } catch (e) {
      const status = /not assigned|access/i.test(e.message || '') ? 403 : 400;
      res.status(status).json({ error: e.message || 'Could not create announcement.' });
    }
  });
});

router.post('/teacher/announcements/:id/deactivate', requireRole('teacher'), async (req, res) => {
  try {
    res.json(await deactivateAnnouncement(req.params.id, { teacherId: req.session.teacherId }));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove announcement.' });
  }
});

router.post('/teacher/announcements/:id', requireRole('teacher'), (req, res) => {
  announcementUpload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'attachment', maxCount: 1 }
  ])(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const body = Object.assign({}, req.body || {}, { scope: 'class' });
      const announcement = await updateAnnouncement(req.params.id, body, parseAnnouncementFiles(req), {
        role: 'teacher',
        name: (req.session && req.session.name) || 'Teacher',
        id: req.session.teacherId
      });
      res.json({ announcement });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not update announcement.' });
    }
  });
});

router.get('/parent/overview', requireRole('parent'), async (req, res) => {
  try {
    res.json(await getParentOverview(req.session));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load parent overview.' });
  }
});

router.get('/parent/children', requireRole('parent'), async (req, res) => {
  try {
    const { listChildrenForParent, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    const children = await listChildrenForParent(req.session.parentId);
    res.json({
      children,
      activeStudentId: req.session.studentId || ''
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load children.' });
  }
});

router.post('/parent/active-child', requireRole('parent'), async (req, res) => {
  try {
    const result = await switchParentActiveChild(req.session, (req.body && req.body.studentId) || '');
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not switch child.' });
  }
});

router.get('/parent/attendance', requireRole('parent'), async (req, res) => {
  try {
    res.json(await getParentAttendance(req.session, req.query.start, req.query.end));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load attendance.' });
  }
});

router.get('/parent/attendance-notice', requireRole('parent'), async (req, res) => {
  try {
    const { getParentNoticeView } = require('./services/parentAttendanceNoticeService');
    const { todayStr } = require('./dateUtils');
    const studentId = String(req.query.studentId || req.session.studentId || '').trim();
    const dateStr = String(req.query.date || todayStr()).slice(0, 10);
    if (!studentId) return res.status(400).json({ error: 'studentId is required.' });
    const { parentHasStudent } = require('./services/parentRegistryService');
    if (!(await parentHasStudent(req.session.parentId, studentId))) {
      return res.status(403).json({ error: 'Not your child.' });
    }
    res.json(await getParentNoticeView(studentId, dateStr));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load notice.' });
  }
});

router.post('/parent/attendance-notice', requireRole('parent'), async (req, res) => {
  try {
    const { submitNotice } = require('./services/parentAttendanceNoticeService');
    const body = req.body || {};
    const notice = await submitNotice({
      parentId: req.session.parentId,
      studentId: body.studentId || req.session.studentId,
      noticeType: body.noticeType || body.type,
      date: body.date || body.dateStr,
      note: body.note
    });
    res.json({ ok: true, notice });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not submit notice.' });
  }
});

router.post('/parent/attendance-notice/clear', requireRole('parent'), async (req, res) => {
  try {
    const { clearNotice } = require('./services/parentAttendanceNoticeService');
    const body = req.body || {};
    const result = await clearNotice({
      parentId: req.session.parentId,
      studentId: body.studentId || req.session.studentId,
      date: body.date || body.dateStr
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not clear notice.' });
  }
});

router.get('/parent/timetable', requireRole('parent'), async (req, res) => {
  try {
    res.json(await getParentTimetable(req.session));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load timetable.' });
  }
});

router.get('/parent/homework', requireRole('parent'), async (req, res) => {
  try {
    res.json(await getParentHomework(req.session));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load homework.' });
  }
});

router.get('/parent/student-profile', requireRole('parent'), async (req, res) => {
  try {
    res.json(await getParentStudentProfile(req.session));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load profile.' });
  }
});

router.post('/parent/student-profile', requireRole('parent'), async (req, res) => {
  try {
    res.json(await updateParentStudentProfile(req.session, req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update profile.' });
  }
});

router.post('/parent/translate', requireRole('parent'), async (req, res) => {
  try {
    const text = (req.body && req.body.text) || '';
    const targetLang = (req.body && req.body.targetLang) || 'ko';
    res.json(await translateChatMessage(text, targetLang));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Translate failed.' });
  }
});

/** Parent + teacher messenger auto-translate (role picks default target language). */
router.post('/messenger/translate', requireRole('parent', 'teacher', 'admin'), async (req, res) => {
  try {
    const text = (req.body && req.body.text) || '';
    const role = req.session && req.session.role;
    const defaultLang = role === 'teacher' || role === 'admin' ? 'en' : 'ko';
    const targetLang = (req.body && req.body.targetLang) || defaultLang;
    res.json(await translateChatMessage(text, targetLang));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Translate failed.' });
  }
});

router.post('/admin/seed-parent-demo', requireRole('admin'), async (req, res) => {
  try {
    res.json(await ensureParentDemoData());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not seed parent demo.' });
  }
});

// Also allow a one-shot seed without auth in non-production? Prefer admin-only + script.
router.post('/dev/seed-parent-demo', async (req, res) => {
  try {
    if (process.env.ALLOW_DEMO_SEED !== '1' && process.env.NODE_ENV === 'production') {
      // Still allow when explicitly keyed
      const key = String((req.body && req.body.key) || req.query.key || '');
      if (key !== String(process.env.DEMO_SEED_KEY || 'salt-demo-seed')) {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }
    res.json(await ensureParentDemoData());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not seed parent demo.' });
  }
});

router.get('/parent/messages', requireRole('parent'), async (req, res) => {
  try {
    const messages = await loadMessagesForStudent(req.session.studentId);
    res.json({
      messages,
      studentName: await lookupStudentName(req.session.studentId),
      className: await getClassLabel(req.session.classId)
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load messages.' });
  }
});

router.post('/parent/messages', requireRole('parent'), async (req, res) => {
  try {
    const studentName = await lookupStudentName(req.session.studentId);
    const msg = await sendMessage({
      classId: req.session.classId,
      studentId: req.session.studentId,
      studentName,
      sender: 'parent',
      senderName: req.session.name + ' (parent)',
      body: req.body.body
    });
    res.json({ message: msg });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not send message.' });
  }
});

router.get('/messenger/threads', requireRole('student', 'parent', 'teacher', 'admin'), async (req, res) => {
  try {
    const data = await listThreadsForSession(req.session);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load conversations.' });
  }
});

/** Admin/teacher people directory — search to start a chat. */
router.get('/messenger/directory', requireRole('admin', 'teacher', 'principal', 'staff'), async (req, res) => {
  try {
    const role = req.session.role;
    if (role === 'teacher' || role === 'staff') {
      const { getTeacherClasses } = require('./services/teacherPortalService');
      const data = await getTeacherClasses(req.session.teacherId);
      const classIds = []
        .concat((data && data.homeroom) || [])
        .concat((data && data.assigned) || [])
        .map((c) => c && c.classId)
        .filter(Boolean);
      const results = await searchMessengerDirectory(req.query.q, {
        types: req.query.types || 'parent,student',
        limit: req.query.limit,
        classIds,
        teacherId: req.session.teacherId,
        teacherScoped: true
      });
      return res.json(results);
    }
    const data = await searchMessengerDirectory(req.query.q, {
      types: req.query.types,
      limit: req.query.limit
    });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not search directory.' });
  }
});

router.get('/messenger/unread', requireRole('student', 'parent', 'teacher', 'admin'), async (req, res) => {
  try {
    const count = await getUnreadCount(req.session);
    res.json({ unread: count });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load unread count.' });
  }
});

router.get('/messenger/threads/:threadId', requireRole('student', 'parent', 'teacher', 'admin'), async (req, res) => {
  try {
    const messages = await getThreadMessages(req.params.threadId, req.session);
    res.json({ messages });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load messages.' });
  }
});

router.post('/messenger/threads/:threadId', requireRole('student', 'parent', 'teacher', 'admin'), async (req, res) => {
  try {
    const message = await sendThreadMessage(req.params.threadId, req.session, req.body.body);
    notifyNewMessage(req.params.threadId, message);
    res.json({ message });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not send message.' });
  }
});

router.post('/messenger/threads/:threadId/read', requireRole('student', 'parent', 'teacher', 'admin'), async (req, res) => {
  try {
    const marked = await markThreadRead(req.params.threadId, req.session.role);
    notifyThreadRead(req.params.threadId, req.session.role);
    res.json({ marked });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not mark read.' });
  }
});

router.get('/admin/class-assignments', requireRole('admin'), async (req, res) => {
  try {
    const assignments = await listAdminClassAssignments();
    res.json({ assignments });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load assignments.' });
  }
});

router.post('/admin/class-assignments', requireRole('admin'), async (req, res) => {
  try {
    const result = await saveAdminClassAssignment(req.body || {});
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save assignment.' });
  }
});

router.delete('/admin/class-assignments', requireRole('admin'), async (req, res) => {
  try {
    const result = await deleteAdminClassAssignment(req.body || {});
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete assignment.' });
  }
});

router.get('/admin/lesson-plans/calendar', requireRole('admin'), async (req, res) => {
  try {
    const { year, month, classId, teacherId } = req.query;
    const data = await getAdminLessonCalendar(year, month, { classId, teacherId });
    res.json(data);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not load lesson plans.' });
  }
});

router.get('/admin/lesson-plans/:planId', requireRole('admin'), async (req, res) => {
  try {
    const plan = await getLessonPlan(req.params.planId);
    if (!plan) return res.status(404).json({ error: 'Lesson plan not found.' });
    res.json({ plan });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load lesson plan.' });
  }
});

router.get('/admin/semester-plans', requireRole('admin'), async (req, res) => {
  try {
    const data = await listAdminSemesterPlans({
      teacherId: req.query.teacherId || '',
      classId: req.query.classId || '',
      termLabel: req.query.termLabel || ''
    });
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load semester plans.' });
  }
});

router.get('/admin/overview', requireRole('admin'), async (req, res) => {
  try {
    res.json(await getAdminOverview());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load overview.' });
  }
});

router.get('/admin/learning-status', requireRole('admin'), async (req, res) => {
  try {
    const contentPortal = require('./services/contentPortalService');
    res.json(await contentPortal.learningBoard(req.query.classId || ''));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load learning status.' });
  }
});

router.get('/admin/monitoring', requireRole('admin'), async (req, res) => {
  try {
    const feed = await getMonitoringFeed({
      classId: req.query.classId,
      type: req.query.type,
      limit: req.query.limit
    });
    res.json({ feed });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load monitoring feed.' });
  }
});

router.get('/admin/faculty/catalog', requireRole('admin'), async (req, res) => {
  try {
    const { catalog } = require('./services/staffPermissionService');
    res.json(catalog());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load faculty catalog.' });
  }
});

router.get('/admin/teachers', requireRole('admin'), async (req, res) => {
  try {
    await ensureTeacherProfileSheet();
    res.json({ teachers: await listTeachers() });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load teachers.' });
  }
});

router.get('/admin/teachers/:teacherId', requireRole('admin'), async (req, res) => {
  try {
    const teacher = await getTeacher(req.params.teacherId);
    res.json({ teacher });
  } catch (e) {
    res.status(e.message === 'Teacher not found.' ? 404 : 500).json({ error: e.message });
  }
});

router.post('/admin/teachers', requireRole('admin'), async (req, res) => {
  try {
    const teacher = await saveTeacher(req.body || {});
    res.json({ teacher });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save teacher.' });
  }
});

router.delete('/admin/teachers/:teacherId', requireRole('admin'), async (req, res) => {
  try {
    const result = await deleteTeacher(req.params.teacherId);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete teacher.' });
  }
});

router.post('/admin/teachers/:teacherId/photo', requireRole('admin'), (req, res) => {
  photoUpload.single('photo')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Invalid photo upload.' });
    }
    try {
      const result = await saveTeacherPhoto(req.params.teacherId, req.file);
      res.json(result);
    } catch (e) {
      res.status(400).json({ error: e.message || 'Could not save photo.' });
    }
  });
});

router.get('/admin/classes', requireRole('admin'), async (req, res) => {
  try {
    if (req.query.detailed === '1' || req.query.detailed === 'true') {
      res.json({ classes: await listClassesDetailed() });
    } else {
      res.json({ classes: await listClasses() });
    }
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load classes.' });
  }
});

router.get('/admin/classes/teacher-options', requireRole('admin'), async (req, res) => {
  try {
    const teachers = await listTeachers();
    const options = (teachers || []).map((t) => ({
      teacherId: t.teacherId,
      name: t.displayName || t.name || t.teacherId
    })).filter((t) => t.teacherId);
    options.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    res.json({ teachers: options });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load teachers.' });
  }
});

router.get('/admin/classes/:classId', requireRole('admin'), async (req, res) => {
  try {
    res.json({ class: await getClassDetail(req.params.classId) });
  } catch (e) {
    res.status(e.message === 'Class not found.' ? 404 : 500).json({ error: e.message });
  }
});

router.post('/admin/classes', requireRole('admin'), async (req, res) => {
  try {
    const cls = await saveClass(req.body || {});
    res.json({ class: cls });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save class.' });
  }
});

router.post('/admin/classes/:classId/homeroom', requireRole('admin'), async (req, res) => {
  try {
    const teacherId = req.body && req.body.teacherId;
    const cls = await setClassHomeroom(req.params.classId, teacherId);
    res.json({ class: cls });
  } catch (e) {
    const status = e.message === 'Class not found.' || e.message === 'Teacher not found.' ? 404 : 400;
    res.status(status).json({ error: e.message || 'Could not set the homeroom teacher.' });
  }
});

router.post('/admin/classes/:classId/assignments', requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    await saveAdminClassAssignment({
      teacherId: body.teacherId,
      classId: req.params.classId,
      assignmentType: body.assignmentType || 'Subject',
      subject: body.subject
    });
    res.json({ class: await getClassDetail(req.params.classId) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not add the teacher.' });
  }
});

router.delete('/admin/classes/:classId/assignments', requireRole('admin'), async (req, res) => {
  try {
    await deleteAdminClassAssignment(req.body || {});
    res.json({ class: await getClassDetail(req.params.classId) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove the teacher.' });
  }
});

router.delete('/admin/classes/:classId', requireRole('admin'), async (req, res) => {
  try {
    res.json(await deleteClass(req.params.classId));
  } catch (e) {
    const status = /not found/i.test(e.message || '') ? 404
      : /remove all|student/i.test(e.message || '') ? 400
        : 400;
    res.status(status).json({ error: e.message || 'Could not delete class.' });
  }
});

router.get('/admin/classes/:classId/available-students', requireRole('admin'), async (req, res) => {
  try {
    const students = await listAvailableStudents({
      classId: req.params.classId,
      q: req.query.q
    });
    res.json({ students });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load students.' });
  }
});

router.post('/admin/classes/:classId/import-student', requireRole('admin'), async (req, res) => {
  try {
    const studentId = req.body && req.body.studentId;
    const cls = await importStudentToClass(req.params.classId, studentId);
    res.json({ class: cls });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not import student.' });
  }
});

router.post('/admin/classes/:classId/remove-student', requireRole('admin'), async (req, res) => {
  try {
    const studentId = req.body && req.body.studentId;
    const cls = await removeStudentFromClass(req.params.classId, studentId);
    res.json({ class: cls });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not remove student.' });
  }
});

router.get('/admin/school-calendar', requireRole('admin'), async (req, res) => {
  try {
    const items = await listEntries({
      from: req.query.from || req.query.start,
      to: req.query.to || req.query.end,
      classId: req.query.classId,
      includeInactive: String(req.query.includeInactive || '') === '1'
    });
    res.json({ entries: items, academicYear: defaultAcademicYearRange() });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load school calendar.' });
  }
});

router.get('/admin/school-calendar/month', requireRole('admin'), async (req, res) => {
  try {
    const year = Number(req.query.year) || new Date().getFullYear();
    const month = Number(req.query.month) || (new Date().getMonth() + 1);
    res.json(await getMonthCalendar(req.query.classId || '*', year, month));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load month calendar.' });
  }
});

router.get('/admin/school-calendar/year', requireRole('admin'), async (req, res) => {
  try {
    res.json(await getYearCalendar(
      req.query.classId || '*',
      req.query.start || req.query.startDate,
      req.query.end || req.query.endDate
    ));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load year calendar.' });
  }
});

router.post('/admin/school-calendar', requireRole('admin'), async (req, res) => {
  try {
    const entry = await upsertEntry(req.body || {});
    res.json({ entry });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save calendar entry.' });
  }
});

router.delete('/admin/school-calendar/:entryId', requireRole('admin'), async (req, res) => {
  try {
    res.json(await deleteEntry(req.params.entryId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete calendar entry.' });
  }
});

router.get('/admin/school-semesters', requireRole('admin'), async (req, res) => {
  try {
    const [semesters, active] = await Promise.all([
      listSchoolSemesters(),
      getActiveSchoolSemester()
    ]);
    res.json({ semesters, activeSemesterKey: active ? active.key : '' });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load school semesters.' });
  }
});

router.post('/admin/school-semesters', requireRole('admin'), async (req, res) => {
  try {
    const semester = await createSemester(req.body || {});
    res.json({ semester });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not create semester.' });
  }
});

router.put('/admin/school-semesters/:key', requireRole('admin'), async (req, res) => {
  try {
    const semester = await updateSemester(req.params.key, req.body || {});
    res.json({ semester });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not update semester.' });
  }
});

router.post('/admin/school-semesters/:key/close', requireRole('admin'), async (req, res) => {
  try {
    const semester = await closeSemester(req.params.key);
    res.json({ semester });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not close semester.' });
  }
});

router.post('/admin/school-semesters/:key/reopen', requireRole('admin'), async (req, res) => {
  try {
    const semester = await reopenSemester(req.params.key);
    res.json({ semester });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not reopen semester.' });
  }
});

router.get('/teacher/class/:classId/semesters', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    const [semesters, active] = await Promise.all([
      listTermsForClass(req.params.classId),
      getActiveSchoolSemester()
    ]);
    res.json({ semesters, activeSemesterKey: active ? active.key : '' });
  } catch (e) {
    const status = /assign|access/i.test(e.message || '') ? 403 : 500;
    res.status(status).json({ error: e.message || 'Could not load semesters.' });
  }
});

/* ── Teaching material purchase requests ── */
router.get('/teacher/material-requests', requireRole('teacher'), async (req, res) => {
  try {
    const requests = await listTeacherMaterialRequests(req.session.teacherId);
    res.json({ requests });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load material requests.' });
  }
});

router.post('/teacher/material-requests', requireRole('teacher'), async (req, res) => {
  try {
    const profile = req.session || {};
    const request = await createMaterialRequest(
      { teacherId: profile.teacherId, name: profile.name || profile.teacherName || '' },
      req.body || {}
    );
    res.json({ request });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not submit material request.' });
  }
});

router.post('/teacher/material-requests/:requestId/cancel', requireRole('teacher'), async (req, res) => {
  try {
    const request = await cancelMaterialRequest(req.params.requestId, {
      role: 'teacher',
      teacherId: req.session.teacherId
    });
    res.json({ request });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not cancel request.' });
  }
});

router.patch('/teacher/material-requests/:requestId', requireRole('teacher'), async (req, res) => {
  try {
    const profile = req.session || {};
    const request = await updateMaterialRequest(
      req.params.requestId,
      { teacherId: profile.teacherId, name: profile.name || profile.teacherName || '' },
      req.body || {}
    );
    res.json({ request });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update request.' });
  }
});

router.get('/admin/material-requests', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const requests = await listAdminMaterialRequests({ status: req.query.status });
    res.json({ requests });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load material requests.' });
  }
});

router.post('/admin/material-requests/:requestId/purchase', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const request = await markMaterialPurchased(
      req.params.requestId,
      {
        adminId: req.session.adminId,
        principalId: req.session.principalId,
        teacherId: req.session.teacherId,
        name: req.session.name
      },
      req.body && req.body.adminNote
    );
    res.json({ request });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not mark purchased.' });
  }
});

router.post('/admin/material-requests/:requestId/cancel', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const request = await cancelMaterialRequest(req.params.requestId, { role: 'admin' });
    res.json({ request });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not cancel request.' });
  }
});

router.post('/admin/material-requests/:requestId/unpurchase', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const request = await unmarkMaterialPurchased(req.params.requestId);
    res.json({ request });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not reopen request.' });
  }
});

router.delete('/admin/material-requests/:requestId', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const result = await deleteMaterialRequest(req.params.requestId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete request.' });
  }
});

/** @deprecated Prefer /admin/school-semesters — kept for compatibility */
router.get('/admin/terms', requireRole('admin'), async (req, res) => {
  try {
    res.json({ terms: await listAllGradeTerms() });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load terms.' });
  }
});

router.post('/admin/terms', requireRole('admin'), async (req, res) => {
  try {
    const { classId, label, startDate, endDate } = req.body || {};
    const term = await saveGradeTerm(classId, label, startDate, endDate);
    res.json({ term });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save term.' });
  }
});

router.get('/admin/students', requireRole('admin'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const students = await listStudents({
      classId: req.query.classId,
      status: req.query.status,
      q: req.query.q
    });
    res.json({ students });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load students.' });
  }
});

router.get('/admin/students/:studentId', requireRole('admin'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    res.json({ student: await getStudent(req.params.studentId) });
  } catch (e) {
    res.status(e.message === 'Student not found.' ? 404 : 500).json({ error: e.message });
  }
});

router.get('/admin/students/:studentId/grades', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const { getStudentGradeSummary } = require('./services/gradeService');
    res.json(await getStudentGradeSummary(req.params.studentId, { term: req.query.term || '' }));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load grades.' });
  }
});

async function sendOfficialTranscriptPdf(req, res, studentId) {
  const {
    getStudentCumulativeData,
    renderTranscriptHtml,
    renderTranscriptPdf,
    transcriptFilename
  } = require('./services/officialTranscriptService');
  const lang = String(req.query.lang || 'en').toLowerCase() === 'ko' ? 'ko' : 'en';
  const format = String(req.query.format || 'pdf').toLowerCase();
  const data = await getStudentCumulativeData(studentId, {
    viewerId: req.session.adminId || req.session.principalId || req.session.teacherId || 'admin'
  });
  const html = await renderTranscriptHtml(data, lang);
  if (format === 'html') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  }
  try {
    const pdf = await renderTranscriptPdf(html);
    const filename = transcriptFilename(data);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
    return res.send(pdf);
  } catch (e) {
    // Chromium unavailable on some hosts — fall back to printable HTML
    if (e.code === 'PDF_ENGINE_MISSING' || /PDF engine|executable|browser/i.test(String(e.message || ''))) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Transcript-Fallback', 'html-print');
      return res.send(html);
    }
    throw e;
  }
}

router.get('/admin/students/:studentId/transcript', requireRole('admin'), requirePerm('admin.transcript'), async (req, res) => {
  try {
    const { getStudentCumulativeData } = require('./services/officialTranscriptService');
    const data = await getStudentCumulativeData(req.params.studentId, {
      viewerId: req.session.adminId || req.session.principalId || req.session.teacherId || 'admin'
    });
    res.json({ transcript: data });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not build transcript.' });
  }
});

router.get('/admin/students/:studentId/transcript/pdf', requireRole('admin'), requirePerm('admin.transcript'), async (req, res) => {
  try {
    await sendOfficialTranscriptPdf(req, res, req.params.studentId);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not generate transcript PDF.' });
  }
});

router.post('/admin/students', requireRole('admin'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const student = await saveStudent(req.body || {});
    res.json({ student });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save student.' });
  }
});

router.post('/admin/students/:studentId/withdraw', requireRole('admin'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const student = await withdrawStudent(req.params.studentId);
    res.json({ student });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not withdraw student.' });
  }
});

router.post('/admin/students/:studentId/restore', requireRole('admin'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const student = await restoreStudent(req.params.studentId);
    res.json({ student });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not restore student.' });
  }
});

router.delete('/admin/students/:studentId', requireRole('admin'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const result = await deleteStudent(req.params.studentId);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete student.' });
  }
});

router.post('/admin/students/:studentId/photo', requireRole('admin'), (req, res, next) => {
  photoUpload.single('photo')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    next();
  });
}, async (req, res) => {
  try {
    const result = await saveStudentPhoto(req.params.studentId, req.file);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save photo.' });
  }
});

router.get('/admin/parents', requireRole('admin'), async (req, res) => {
  try {
    const { listParents, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    res.json({ parents: await listParents({ q: req.query.q || '' }) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load parents.' });
  }
});

router.get('/admin/parents/:parentId', requireRole('admin'), async (req, res) => {
  try {
    const {
      getParentRecord,
      listChildrenForParent,
      ensureParentStudentsSheet
    } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    const parent = await getParentRecord(req.params.parentId);
    if (!parent) return res.status(404).json({ error: 'Parent not found.' });
    const children = await listChildrenForParent(parent.parentId);
    res.json({ parent, children });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load parent.' });
  }
});

router.post('/admin/parents', requireRole('admin'), async (req, res) => {
  try {
    const { saveParentAccount, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    const parent = await saveParentAccount(req.body || {});
    res.json({ parent });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save parent.' });
  }
});

router.get('/admin/students/:studentId/parents', requireRole('admin'), async (req, res) => {
  try {
    const { listParentsForStudent, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    res.json({ parents: await listParentsForStudent(req.params.studentId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load linked parents.' });
  }
});

router.post('/admin/students/:studentId/parents', requireRole('admin'), async (req, res) => {
  try {
    const { linkOrCreateParentForStudent, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    const result = await linkOrCreateParentForStudent(req.params.studentId, req.body || {});
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not link parent.' });
  }
});

router.patch('/admin/students/:studentId/parents/:parentId', requireRole('admin'), async (req, res) => {
  try {
    const { updateParentStudentLink, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    const result = await updateParentStudentLink(req.params.parentId, req.params.studentId, req.body || {});
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not update parent link.' });
  }
});

router.delete('/admin/students/:studentId/parents/:parentId', requireRole('admin'), async (req, res) => {
  try {
    const { unlinkParentFromStudent, ensureParentStudentsSheet } = require('./services/parentRegistryService');
    await ensureParentStudentsSheet();
    const result = await unlinkParentFromStudent(req.params.parentId, req.params.studentId);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not unlink parent.' });
  }
});

router.get('/teacher/students', requireRole('teacher'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const students = await listStudentsForTeacher(req.session.teacherId, {
      classId: req.query.classId,
      q: req.query.q
    });
    res.json({ students });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load students.' });
  }
});

router.get('/teacher/students/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    await ensureRegistrySheets();
    const student = await getStudentForTeacher(req.session.teacherId, req.params.studentId);
    res.json({ student });
  } catch (e) {
    const code = e.message.includes('access') ? 403 : (e.message === 'Student not found.' ? 404 : 500);
    res.status(code).json({ error: e.message });
  }
});

router.get('/admin/timetable/subjects', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json({ subjects: await listSubjects() });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load subjects.' });
  }
});

router.get('/admin/timetable/students/:studentId', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json({ timetable: await getTimetable('student', req.params.studentId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load timetable.' });
  }
});

router.post('/admin/timetable/students/:studentId', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    const timetable = await saveTimetable('student', req.params.studentId, req.body.entries || []);
    res.json({ timetable });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save timetable.' });
  }
});

router.get('/admin/timetable/teachers/:teacherId', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json({ timetable: await getTimetable('teacher', req.params.teacherId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load timetable.' });
  }
});

router.post('/admin/timetable/teachers/:teacherId', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    const timetable = await saveTimetable('teacher', req.params.teacherId, req.body.entries || []);
    res.json({ timetable });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save timetable.' });
  }
});

router.get('/teacher/class/:classId/timetable', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    await ensureTimetableSheet();
    res.json({
      timetable: await getTimetable('class', req.params.classId)
    });
  } catch (e) {
    const code = /assign|access/i.test(e.message || '') ? 403 : 500;
    res.status(code).json({ error: e.message || 'Could not load class timetable.' });
  }
});

router.get('/teacher/timetable', requireRole('teacher'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json({
      timetable: await getTimetable('teacher', req.session.teacherId)
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load timetable.' });
  }
});

router.get('/teacher/timetable/students/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json({
      timetable: await getStudentTimetableForTeacher(req.session.teacherId, req.params.studentId)
    });
  } catch (e) {
    const code = e.message.includes('access') ? 403 : 500;
    res.status(code).json({ error: e.message });
  }
});

router.get('/admin/timetable/bell-schedule', requireRole('admin'), async (req, res) => {
  try {
    res.json(await getBellSchedule());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load bell schedule.' });
  }
});

router.post('/admin/timetable/bell-schedule', requireRole('admin'), async (req, res) => {
  try {
    const schedule = await saveBellSchedule(req.body.periods || []);
    res.json(schedule);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save bell schedule.' });
  }
});

router.get('/admin/timetable/requirements', requireRole('admin'), async (req, res) => {
  try {
    const requirements = await listRequirementsWithClassNames(req.query.classId);
    res.json({ requirements });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load requirements.' });
  }
});

router.post('/admin/timetable/requirements', requireRole('admin'), async (req, res) => {
  try {
    const { classId, requirements } = req.body || {};
    const saved = await saveRequirements(classId, requirements || []);
    res.json({ requirements: saved });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save requirements.' });
  }
});

router.post('/admin/timetable/requirements/import', requireRole('admin'), async (req, res) => {
  try {
    const { classId } = req.body || {};
    const requirements = await importRequirementsFromAssignments(classId);
    res.json({ requirements });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not import requirements.' });
  }
});

router.get('/admin/timetable/classes/:classId', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json({ timetable: await getTimetable('class', req.params.classId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load class timetable.' });
  }
});

router.post('/admin/timetable/classes/:classId', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    const timetable = await saveClassTimetable(req.params.classId, req.body.entries || []);
    res.json({
      timetable,
      studentsUpdated: timetable.studentsUpdated || 0,
      teachersUpdated: timetable.teachersUpdated || 0
    });
  } catch (e) {
    console.error('[timetable] save class failed:', e);
    const status = /conflict|period|required|double-book/i.test(e.message || '') ? 400 : 500;
    res.status(status).json({ error: e.message || 'Could not save class timetable.' });
  }
});

router.get('/admin/timetable/teacher-busy', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    const data = await getTeacherBusyMap(req.query.excludeClassId || '');
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load teacher busy map.' });
  }
});

router.get('/admin/timetable/matrix', requireRole('admin'), async (req, res) => {
  try {
    await ensureTimetableSheet();
    res.json(await getAllClassesMatrix());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load timetable matrix.' });
  }
});

router.post('/admin/timetable/generate', requireRole('admin'), async (req, res) => {
  try {
    const { classId } = req.body || {};
    const result = await generateClassTimetable(classId);
    const timetable = await getTimetable('class', classId);
    res.json({ result, timetable });
  } catch (e) {
    const code = e.message && /solver|not running|timed out/i.test(e.message) ? 503 : 400;
    res.status(code).json({ error: e.message || 'Could not generate timetable.' });
  }
});

router.get('/admin/timetable/solver-health', requireRole('admin'), async (req, res) => {
  try {
    const { TIMETABLE_SOLVER_URL } = require('./config');
    const url = (TIMETABLE_SOLVER_URL || 'http://127.0.0.1:8791').replace(/\/$/, '') + '/health';
    const r = await fetch(url);
    const data = await r.json().catch(() => ({}));
    res.json({ ok: r.ok, solver: data });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

const {
  generateJeopardyBoard,
  createBlankJeopardyBoard
} = require('./services/jeopardyService');

const grammarClinic = require('./services/grammarClinicService');
const grammarLecture = require('./services/grammarLectureSlidesService');
const grammarWorksheet = require('./services/grammarWorksheetService');
const grammarTextbook = require('./services/grammarTextbook/service');
const textbookLectures = require('./services/grammarTextbook/lectures');

router.get('/grammar-clinic/catalog', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json({
      units: grammarClinic.listCatalog({
        grade: req.query.grade,
        category: req.query.category,
        q: req.query.q
      }),
      categories: grammarClinic.listCategories(),
      questionTypes: grammarClinic.QUESTION_TYPES,
      questionTypeLabels: require('./services/grammarClinic/catalog').QUESTION_TYPE_LABELS,
      mvpTypes: grammarClinic.MVP_TYPES,
      aiConfigured: grammarClinic.isClaudeConfigured(),
      aiProvider: 'claude',
      model: grammarClinic.claudeModel(),
      lectureModel: grammarLecture.claudeModel(),
      lectureModels: grammarLecture.lectureClaudeModels(),
      dualVerify: true,
      geminiVerify: require('./services/grammarVerifyService').hasGeminiKey()
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load grammar catalog.' });
  }
});

router.post('/grammar-clinic/generate', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const ownerKey = String(
      (req.session && (req.session.teacherId || req.session.userId || req.session.email)) || 'anon'
    );
    // Always async: 30–50 item runs exceed Railway/proxy request timeouts (HTTP 502).
    const started = grammarClinic.startGenerateJob({
      title: body.title,
      grade: body.grade,
      unitIds: body.unitIds,
      questionCount: body.questionCount || body.totalQuestions,
      difficulty: body.difficulty,
      questionTypes: body.questionTypes
    }, ownerKey);
    res.status(202).json({
      ok: true,
      async: true,
      jobId: started.jobId,
      status: started.status,
      progress: started.progress
    });
  } catch (e) {
    console.error('POST /grammar-clinic/generate', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not generate grammar exam.' });
  }
});

router.get('/grammar-clinic/jobs/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const ownerKey = String(
      (req.session && (req.session.teacherId || req.session.userId || req.session.email)) || 'anon'
    );
    const job = await grammarClinic.getGenerateJob(req.params.id, ownerKey);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    res.json(job);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load job.' });
  }
});

function grammarOwnerKey(req) {
  return String(
    (req.session && (req.session.teacherId || req.session.userId || req.session.email)) || 'anon'
  );
}

router.post('/grammar-clinic/lecture/generate', requireRole('teacher', 'admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const body = req.body || {};
    const started = grammarLecture.startGenerateJob({
      title: body.title,
      grade: body.grade,
      unitIds: body.unitIds,
      customTopic: body.customTopic
    }, grammarOwnerKey(req));
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start lecture slides.' });
  }
});

router.post('/grammar-clinic/lecture/jobs/:id/patch', requireRole('teacher', 'admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const body = req.body || {};
    const started = grammarLecture.startPatchJob(req.params.id, {
      instruction: body.instruction,
      slideIndexes: body.slideIndexes
    }, grammarOwnerKey(req));
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not patch lecture slides.' });
  }
});

router.get('/grammar-clinic/lecture/jobs/:id', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = grammarLecture.getJob(req.params.id, grammarOwnerKey(req));
    if (!job) {
      const err = grammarLecture.jobNotFoundError();
      return res.status(404).json({ error: err.message, code: 'JOB_NOT_FOUND' });
    }
    res.json(grammarLecture.publicJob(job));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load job.' });
  }
});

router.get('/grammar-clinic/lecture/jobs/:id/deck', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = grammarLecture.getJob(req.params.id, grammarOwnerKey(req));
    if (!job || !job.htmlPreview) return res.status(404).send('Not found');
    res.set('Cache-Control', 'no-store');
    res.type('html').send(job.htmlPreview);
  } catch (e) {
    res.status(e.statusCode || 500).send(e.message || 'Could not render deck.');
  }
});

router.get('/grammar-clinic/lecture/jobs/:id/html', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = grammarLecture.getJob(req.params.id, grammarOwnerKey(req));
    if (!job || !job.htmlPreview) return res.status(404).json({ error: 'Job not found.' });
    const name = grammarLecture.safeFilename((job.deck && job.deck.title) || 'grammar-lecture') + '.html';
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(job.htmlPreview);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not download HTML.' });
  }
});

router.get('/grammar-clinic/lecture/jobs/:id/script', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = grammarLecture.getJob(req.params.id, grammarOwnerKey(req));
    if (!job || !job.deck) return res.status(404).json({ error: 'Job not found.' });
    const html = job.scriptHtml || grammarLecture.renderDeckScriptHtml(job.deck);
    const name = grammarLecture.safeFilename((job.deck && job.deck.title) || 'grammar-lecture') + '-script.html';
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(html);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not download script.' });
  }
});

router.get('/grammar-clinic/lecture/jobs/:id/pdf', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = grammarLecture.getJob(req.params.id, grammarOwnerKey(req));
    if (!job || !job.deck) {
      const err = grammarLecture.jobNotFoundError();
      return res.status(404).json({ error: err.message, code: 'JOB_NOT_FOUND' });
    }
    const buf = await grammarLecture.renderDeckPdf(job.deck);
    const name = grammarLecture.safeFilename(job.deck.title) + '.pdf';
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(buf);
  } catch (e) {
    console.error('GET /grammar-clinic/lecture/jobs/:id/pdf', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render PDF.' });
  }
});

router.get('/grammar-clinic/lecture/jobs/:id/pptx', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = grammarLecture.getJob(req.params.id, grammarOwnerKey(req));
    if (!job || !job.deck) {
      const err = grammarLecture.jobNotFoundError();
      return res.status(404).json({ error: err.message, code: 'JOB_NOT_FOUND' });
    }
    let buf = job.pptxBuffer;
    if (!buf) {
      buf = await grammarLecture.renderDeckPptx(job.deck);
      try { grammarLecture.rememberPptx(job, buf); } catch (_) {}
    }
    const name = grammarLecture.safeFilename(job.deck.title) + '.pptx';
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(buf);
  } catch (e) {
    console.error('GET /grammar-clinic/lecture/jobs/:id/pptx', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render PPTX.' });
  }
});

/** Client-held deck export — survives deploy/job expiry while the preview is still on screen. */
router.post('/grammar-clinic/lecture/export/pptx', requireRole('teacher', 'admin'), novelStudyJobLimiter, async (req, res) => {
  try {
    const deck = grammarLecture.deckFromClient((req.body || {}).deck);
    const buf = await grammarLecture.renderDeckPptx(deck);
    const name = grammarLecture.safeFilename(deck.title) + '.pptx';
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(buf);
  } catch (e) {
    console.error('POST /grammar-clinic/lecture/export/pptx', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render PPTX.' });
  }
});

router.post('/grammar-clinic/lecture/export/pdf', requireRole('teacher', 'admin'), novelStudyJobLimiter, async (req, res) => {
  try {
    const deck = grammarLecture.deckFromClient((req.body || {}).deck);
    const buf = await grammarLecture.renderDeckPdf(deck);
    const name = grammarLecture.safeFilename(deck.title) + '.pdf';
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(buf);
  } catch (e) {
    console.error('POST /grammar-clinic/lecture/export/pdf', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render PDF.' });
  }
});

router.post('/grammar-clinic/worksheet/generate', requireRole('teacher', 'admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const body = req.body || {};
    const started = grammarWorksheet.startGenerateJob({
      title: body.title,
      grade: body.grade,
      unitIds: body.unitIds,
      topics: body.topics,
      customTopic: body.customTopic || body.extraTopics,
      notes: body.notes
    }, grammarOwnerKey(req));
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start worksheet.' });
  }
});

router.get('/grammar-clinic/worksheet/jobs/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await grammarWorksheet.getJob(req.params.id, grammarOwnerKey(req));
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    res.json(grammarWorksheet.publicJob(job));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load worksheet job.' });
  }
});

router.get('/grammar-clinic/worksheet/jobs/:id/html', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await grammarWorksheet.getJob(req.params.id, grammarOwnerKey(req));
    if (!job || !job.htmlPreview) return res.status(404).json({ error: 'Job not found.' });
    const name = String((job.input && job.input.title) || 'grammar-worksheet')
      .replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'grammar-worksheet';
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name + '.html'));
    res.send(job.htmlPreview);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not download worksheet.' });
  }
});

router.get('/grammar-clinic/textbook', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await grammarTextbook.listTextbook());
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list textbook units.' });
  }
});

const lecturePath = '/grammar-clinic/textbook/units/:n/lecture';
const lectureRole = requireRole('teacher', 'admin');
function lectureAction(action) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const source = await grammarTextbook.lectureSource(req.params.n);
      res.json(await action(source, req.body || {}));
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || '인강 자료를 처리하지 못했습니다.' });
    }
  };
}
router.get(lecturePath, lectureRole, lectureAction(textbookLectures.get));
router.put(lecturePath, lectureRole, lectureAction(textbookLectures.save));
router.post(lecturePath + '/generate', lectureRole, novelStudyJobLimiter, lectureAction(textbookLectures.make));
router.post(lecturePath + '/version', lectureRole, lectureAction(textbookLectures.version));
router.post(lecturePath + '/patch', lectureRole, novelStudyJobLimiter, lectureAction(textbookLectures.patch));
router.get(lecturePath + '/export/:format', lectureRole, novelStudyJobLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const file = await textbookLectures.download(Number(req.params.n), req.params.format, Number(req.query.revision));
    res.type(file.type);
    res.attachment(file.name).send(file.buffer);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || '인강 파일을 만들지 못했습니다.' });
  }
});

router.put('/grammar-clinic/textbook/units/:n/curriculum', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const saved = await grammarTextbook.saveCurriculum(req.params.n, req.body || {});
    res.json(saved);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not save curriculum.' });
  }
});

router.post('/grammar-clinic/textbook/units/:n/generate', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const started = await grammarTextbook.startGenerateJob(req.params.n, grammarOwnerKey(req), req.body || {});
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start textbook draft.' });
  }
});

router.get('/grammar-clinic/textbook/jobs/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await grammarTextbook.getGenerateJob(req.params.id, req.query.edition);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    res.json(job);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load textbook job.' });
  }
});

router.post('/grammar-clinic/textbook/volumes/:n/generate', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const force = !!(req.body && req.body.force);
    const started = await grammarTextbook.startVolumeJob(req.params.n, grammarOwnerKey(req), {
      force, resume: req.body?.resume === true
    });
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start the monthly draft.' });
  }
});

router.get('/grammar-clinic/textbook/volumes/:n/book', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const clinicPages = Math.max(0, Math.min(12, Number(req.query.clinic) || 0));
    const theme = req.query.theme === 'navy' ? 'navy' : 'light';
    const book = await grammarTextbook.renderVolume(req.params.n, req.query.edition, clinicPages, theme);
    res.json(book);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not build the monthly book.' });
  }
});

router.get('/grammar-clinic/textbook/volumes/:n/pdf', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const clinicPages = Math.max(0, Math.min(12, Number(req.query.clinic) || 0));
    const theme = req.query.theme === 'navy' ? 'navy' : 'light';
    const out = await grammarTextbook.renderVolumePdf(req.params.n, req.query.edition, clinicPages, theme, req.query.revision);
    const edition = out.rendered.edition;
    const vol = String(out.rendered.volume).padStart(2, '0');
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'inline; filename="volume-' + vol + '-' + edition + '.pdf"');
    res.send(out.pdf);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render monthly book PDF.' });
  }
});

router.get('/grammar-clinic/textbook/units/:n/preview', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const out = await grammarTextbook.renderUnit(req.params.n, req.query.edition, req.query.source);
    res.json({
      ready: true,
      phase: out.phase,
      stale: out.stale,
      revision: out.revision,
      summary: out.summary,
      edition: out.edition,
      pageCount: out.pageCount,
      even: out.even,
      overflowPx: out.overflowPx,
      pages: out.pages,
      html: out.html,
      unit: {
        number: out.unit.number,
        code: out.unit.code,
        kind: out.unit.kind,
        title: out.unit.title,
        part: out.unit.part,
        volume: out.unit.volume
      }
    });
  } catch (e) {
    res.status(e.statusCode || 500).json({
      ready: false,
      error: e.message || 'Could not paginate textbook unit.',
      unit: e.unit || null
    });
  }
});

router.get('/grammar-clinic/textbook/units/:n/pdf', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const out = await grammarTextbook.renderUnitPdf(req.params.n, req.query.edition, req.query.source, req.query.revision);
    const edition = out.rendered.edition;
    const code = String(out.rendered.unit.code || out.rendered.unit.number).padStart(3, '0');
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'inline; filename="unit-' + code + '-' + edition + '.pdf"');
    res.send(out.pdf);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render textbook PDF.' });
  }
});

// SAT question bank (PDF import and review) lives in its own router.
router.use('/sat', requireRole('teacher', 'admin'), require('./satRoutes'));
router.use('/sat-exam', require('./satExamRoutes'));

const mathWorkbook = require('./services/mathWorkbookService');

function mathOwnerKey(req) {
  return String(
    (req.session && (req.session.teacherId || req.session.adminId || req.session.userId || req.session.email)) || 'anon'
  );
}

router.get('/math-workbook/chapters', requireRole('teacher', 'admin'), (req, res) => {
  res.json({
    curricula: mathWorkbook.listCurricula(),
    chapters: mathWorkbook.listChapters()
  });
});

router.get('/math-workbook/workbooks', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const workbooks = await mathWorkbook.listWorkbooks(mathOwnerKey(req));
    res.json({ workbooks: workbooks });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list workbooks.' });
  }
});

router.post('/math-workbook/generate', requireRole('teacher', 'admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const started = mathWorkbook.startGenerateJob(req.body || {}, mathOwnerKey(req));
    res.status(202).json(Object.assign({ ok: true }, started));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start workbook.' });
  }
});

router.get('/math-workbook/jobs/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await mathWorkbook.getJob(req.params.id, mathOwnerKey(req));
    if (!job) return res.status(404).json({ error: 'Workbook not found.' });
    res.json(mathWorkbook.publicJob(job));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load workbook.' });
  }
});

router.post('/math-workbook/jobs/:id/resume', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await mathWorkbook.getJob(req.params.id, mathOwnerKey(req));
    if (!job) return res.status(404).json({ error: 'Workbook not found.' });
    res.json(mathWorkbook.resumeJob(req.params.id, mathOwnerKey(req)));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not resume workbook.' });
  }
});

router.post('/math-workbook/jobs/:id/cancel', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await mathWorkbook.getJob(req.params.id, mathOwnerKey(req));
    if (!job) return res.status(404).json({ error: 'Workbook not found.' });
    res.json(mathWorkbook.cancelJob(req.params.id, mathOwnerKey(req)));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not cancel workbook.' });
  }
});

router.delete('/math-workbook/jobs/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await mathWorkbook.deleteWorkbook(req.params.id, mathOwnerKey(req)));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not delete workbook.' });
  }
});

router.patch('/math-workbook/jobs/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = await mathWorkbook.getJob(req.params.id, mathOwnerKey(req));
    if (!job) return res.status(404).json({ error: 'Workbook not found.' });
    res.json(await mathWorkbook.updateJob(req.params.id, mathOwnerKey(req), req.body || {}));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update workbook.' });
  }
});

router.get('/math-workbook/jobs/:id/:file', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const file = req.params.file === 'pdf' ? 'pdf' : (req.params.file === 'html' ? 'html' : '');
    const part = ['student', 'answers', 'solutions'].includes(req.query.part) ? req.query.part : 'student';
    if (!file) return res.status(404).json({ error: 'File not found.' });
    const job = await mathWorkbook.getJob(req.params.id, mathOwnerKey(req));
    if (!job || job.status !== 'done') return res.status(404).json({ error: 'Workbook is not ready.' });
    const html = mathWorkbook.renderWorkbookHtml(job.document, { part: part, forPdf: file === 'pdf' });
    const base = String(job.title || 'workbook').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'workbook';
    const filename = base + '-' + part + '.' + file;
    if (file === 'html') {
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(filename));
      return res.send(html);
    }
    const pdf = await mathWorkbook.renderPdf(html);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(filename));
    res.send(pdf);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not build the file.' });
  }
});

const bibleSlides = require('./services/bibleSlidesService');

function bibleOwnerKey(req) {
  return String(
    (req.session && (req.session.teacherId || req.session.adminId || req.session.userId || req.session.email)) || 'anon'
  );
}

router.get('/bible-slides/options', requireRole('teacher', 'admin'), (req, res) => {
  const toList = (map) => Object.keys(map).map((k) => ({ key: k, label: map[k].label }));
  res.json({
    styles: toList(bibleSlides.STYLE_PRESETS),
    audiences: toList(bibleSlides.AUDIENCE_PRESETS),
    languages: toList(bibleSlides.LANGUAGE_PRESETS),
    claudeConfigured: bibleSlides.isClaudeConfigured(),
    imagesConfigured: bibleSlides.isImageGenConfigured()
  });
});

router.post('/bible-slides/generate', requireRole('teacher', 'admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const body = req.body || {};
    const started = bibleSlides.startJob({
      topic: body.topic,
      slideCount: body.slideCount,
      audience: body.audience,
      language: body.language,
      style: body.style
    }, bibleOwnerKey(req));
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start slide generation.' });
  }
});

router.get('/bible-slides/jobs/:id', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = bibleSlides.getJob(req.params.id, bibleOwnerKey(req));
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    res.json(bibleSlides.publicJob(job, { includeImages: req.query.images === '1' }));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load job.' });
  }
});

router.get('/bible-slides/jobs/:id/deck', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = bibleSlides.getJob(req.params.id, bibleOwnerKey(req));
    if (!job || !job.script) {
      const e = bibleSlides.jobNotFoundError();
      return res.status(404).type('html').send('<!doctype html><meta charset=utf-8><title>만료</title><p>' + e.message + '</p>');
    }
    res.set('Cache-Control', 'no-store');
    res.type('html').send(bibleSlides.renderDeckHtml(job));
  } catch (e) {
    res.status(e.statusCode || 500).send(e.message || 'Could not render deck.');
  }
});

router.get('/bible-slides/jobs/:id/pdf', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = bibleSlides.getJob(req.params.id, bibleOwnerKey(req));
    if (!job || !job.script) throw bibleSlides.jobNotFoundError();
    const pdf = await bibleSlides.renderDeckPdf(job);
    const name = bibleSlides.safeFilename(job.script.title) + '.pdf';
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(pdf);
  } catch (e) {
    console.error('GET /bible-slides/jobs/:id/pdf', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render PDF.' });
  }
});

router.get('/bible-slides/jobs/:id/pptx', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = bibleSlides.getJob(req.params.id, bibleOwnerKey(req));
    if (!job || !job.script) throw bibleSlides.jobNotFoundError();
    const pptx = await bibleSlides.renderDeckPptx(job);
    const name = bibleSlides.safeFilename(job.script.title) + '.pptx';
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.set('Content-Disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(name));
    res.send(pptx);
  } catch (e) {
    console.error('GET /bible-slides/jobs/:id/pptx', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not render PPTX.' });
  }
});

router.post('/bible-slides/jobs/:id/google-slides', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const job = bibleSlides.getJob(req.params.id, bibleOwnerKey(req));
    if (!job || !job.script) throw bibleSlides.jobNotFoundError();
    const teacherId = String(
      (req.session && (req.session.teacherId || req.session.adminId || req.session.userId)) || ''
    );
    if (!teacherId) {
      return res.status(400).json({ error: '교사 계정으로 로그인해 주세요.' });
    }
    const out = await bibleSlides.uploadToGoogleSlides(job, teacherId);
    res.json({ ok: true, url: out.url, fileId: out.fileId, name: out.name });
  } catch (e) {
    console.error('POST /bible-slides/jobs/:id/google-slides', e);
    res.status(e.statusCode || 500).json({
      error: e.message || 'Could not export to Google Slides.',
      code: e.code || null
    });
  }
});

router.post('/bible-slides/jobs/:id/slides/:n/image', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const out = await bibleSlides.regenerateSlideImage(
      req.params.id, bibleOwnerKey(req), req.params.n, (req.body || {}).imagePrompt
    );
    res.json(out);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not regenerate image.' });
  }
});

router.patch('/bible-slides/jobs/:id/slides/:n/caption', requireRole('teacher', 'admin'), (req, res) => {
  try {
    res.json(bibleSlides.updateCaption(req.params.id, bibleOwnerKey(req), req.params.n, (req.body || {}).caption));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update caption.' });
  }
});

const essayMarkup = require('./services/essayMarkupService');
const essayMarkupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: essayMarkup.MAX_IMAGE_BYTES },
  fileFilter: (req, file, cb) => {
    const ok = essayMarkup.ALLOWED_MIME.has(file.mimetype);
    cb(ok ? null : new Error('Essay image must be JPEG, PNG, or WebP.'), ok);
  }
});

router.get('/essay-markup/status', requireRole('teacher', 'admin'), (req, res) => {
  res.json(essayMarkup.status());
});

router.post('/essay-markup/ocr', requireRole('teacher', 'admin'), (req, res) => {
  essayMarkupUpload.single('image')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid image upload.' });
    try {
      if (!req.file) return res.status(400).json({ error: 'Upload a cropped essay image.' });
      const out = await essayMarkup.runOcr({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype
      });
      res.json(out);
    } catch (e) {
      console.error('POST /essay-markup/ocr', e);
      res.status(e.statusCode || 500).json({ error: e.message || 'OCR failed.' });
    }
  });
});

router.post('/essay-markup/grade', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const out = await essayMarkup.runGrade({
      pages: body.pages,
      fullText: body.full_text || body.fullText,
      words: body.words,
      grade: body.grade,
      rubrics: body.rubrics
    });
    res.json(out);
  } catch (e) {
    console.error('POST /essay-markup/grade', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Grading failed.' });
  }
});

router.post('/essay-markup/markup', requireRole('teacher', 'admin'), (req, res) => {
  essayMarkupUpload.single('image')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid image upload.' });
    try {
      if (!req.file) return res.status(400).json({ error: 'Upload a cropped essay image.' });
      let annotations = [];
      let words = [];
      try {
        annotations = JSON.parse(String(req.body && req.body.annotations || '[]'));
      } catch (e1) { annotations = []; }
      try {
        words = JSON.parse(String(req.body && req.body.words || '[]'));
      } catch (e2) { words = []; }
      const out = await essayMarkup.runMarkupAssist({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        annotations: annotations,
        words: words
      });
      res.json(out);
    } catch (e) {
      console.error('POST /essay-markup/markup', e);
      res.status(e.statusCode || 500).json({ error: e.message || 'Red-pen placement failed.' });
    }
  });
});

router.post('/essay-markup/render', requireRole('teacher', 'admin'), (req, res) => {
  essayMarkupUpload.single('image')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid image upload.' });
    try {
      if (!req.file) return res.status(400).json({ error: 'Upload a cropped essay image.' });
      let marks = [];
      try {
        marks = JSON.parse(String(req.body && req.body.marks || req.body.annotations || '[]'));
      } catch (e1) { marks = []; }
      const out = await essayMarkup.runRedPenRender({
        buffer: req.file.buffer,
        mimeType: req.file.mimetype,
        marks: marks
      });
      res.json(out);
    } catch (e) {
      console.error('POST /essay-markup/render', e);
      res.status(e.statusCode || 500).json({ error: e.message || 'AI red-pen render failed.' });
    }
  });
});

router.post('/jeopardy/generate', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const board = await generateJeopardyBoard({
      subject: body.subject || body.topic,
      title: body.title,
      difficulty: body.difficulty,
      language: body.language,
      teamCount: body.teamCount
    });
    res.json({ ok: true, game: board });
  } catch (e) {
    console.error('POST /jeopardy/generate', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not generate Jeopardy board.' });
  }
});

router.post('/jeopardy/blank', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    res.json({
      ok: true,
      game: createBlankJeopardyBoard({
        subject: body.subject || body.topic || 'Jeopardy',
        title: body.title,
        difficulty: body.difficulty,
        language: body.language,
        teamCount: body.teamCount
      })
    });
  } catch (e) {
    console.error('POST /jeopardy/blank', e);
    res.status(400).json({ error: e.message || 'Could not create blank board.' });
  }
});

const {
  listItems,
  saveItem,
  deleteItem,
  generateQuestions,
  generateSimilarQuestion,
  sortQuestions,
  listExams,
  getExam,
  saveExam,
  deleteExam,
  ensureItemBankSheets
} = require('./services/itemBankService');

function itemBankTeacherId(req) {
  return req.session.teacherId || req.session.adminId || req.session.userId || 'admin';
}

router.get('/item-bank', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await ensureItemBankSheets();
    const items = await listItems(itemBankTeacherId(req), {
      q: req.query.q,
      subject: req.query.subject,
      difficulty: req.query.difficulty,
      tag: req.query.tag
    });
    res.json({ ok: true, items });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load item bank.' });
  }
});

router.post('/item-bank', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const item = await saveItem(itemBankTeacherId(req), req.body || {});
    res.json({ ok: true, item });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save question.' });
  }
});

router.delete('/item-bank/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const result = await deleteItem(itemBankTeacherId(req), req.params.id);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete question.' });
  }
});

router.post('/item-bank/generate', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const questions = await generateQuestions(itemBankTeacherId(req), req.body || {});
    res.json({ ok: true, questions });
  } catch (e) {
    console.error('POST /item-bank/generate', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not generate questions.' });
  }
});

router.post('/item-bank/generate-similar', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const question = await generateSimilarQuestion(itemBankTeacherId(req), req.body || {});
    res.json({ ok: true, question });
  } catch (e) {
    console.error('POST /item-bank/generate-similar', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not generate similar question.' });
  }
});

router.post('/item-bank/sort', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const questions = sortQuestions((req.body && req.body.questions) || [], req.body && req.body.rule);
    res.json({ ok: true, questions });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not sort questions.' });
  }
});

router.get('/item-bank/exams', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const exams = await listExams(itemBankTeacherId(req));
    res.json({ ok: true, exams });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load exams.' });
  }
});

router.get('/item-bank/exams/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const exam = await getExam(itemBankTeacherId(req), req.params.id);
    res.json({ ok: true, exam });
  } catch (e) {
    res.status(e.message === 'Exam not found.' ? 404 : 500).json({ error: e.message });
  }
});

router.post('/item-bank/exams', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const exam = await saveExam(itemBankTeacherId(req), req.body || {});
    res.json({ ok: true, exam });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save exam.' });
  }
});

router.delete('/item-bank/exams/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const result = await deleteExam(itemBankTeacherId(req), req.params.id);
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete exam.' });
  }
});

/* ── Vocab Test Sheets (Class Tools · Mr. Park Vocab Test Generator) ── */
const vocabTestSheets = require('./services/vocabTestSheetService');

router.post('/vocab-test/generate', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await vocabTestSheets.generate(req.body || {}, req.session));
  } catch (e) {
    console.error('POST /vocab-test/generate', e);
    res.status(e.statusCode || 500).json({
      error: e.statusCode ? e.message : (vocabTestSheets.formatGeminiClientError(e) || e.message || 'Could not generate worksheet.')
    });
  }
});

router.get('/vocab-test/sheets', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await vocabTestSheets.listSheets(req.session));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list sheets.' });
  }
});

router.get('/vocab-test/sheets/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await vocabTestSheets.getSheet(req.params.id, req.session));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not open sheet.' });
  }
});

router.delete('/vocab-test/sheets/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await vocabTestSheets.deleteSheet(req.params.id, req.session));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not delete sheet.' });
  }
});

/* ── Novel Study Workbook (class tool) ───────────────────────── */
const {
  createJobFromPdf,
  runPlanning: runNovelStudyPlanning,
  applyTeacherGroups: applyNovelStudyTeacherGroups,
  updateJobOptions: updateNovelStudyOptions,
  getJob: getNovelStudyJob,
  listJobsForTeacher: listNovelStudyJobs,
  toPublicJob,
  subscribe: subscribeNovelStudy,
  runGeneration: runNovelStudyGeneration,
  getDownload: getNovelStudyDownload,
  getHtml: getNovelStudyHtml,
  getPartHtml: getNovelStudyPartHtml,
  deleteJob: deleteNovelStudyJob,
  uploadToGoogleDocs: uploadNovelStudyGoogleDocs,
  listMcTypes: listNovelStudyMcTypes,
  listLevels: listNovelStudyLevels,
  normalizeOptions: normalizeNovelStudyOptions,
  MAX_PDF_BYTES: NOVEL_STUDY_MAX_PDF_BYTES
} = require('./services/novelStudyService');

const novelStudyUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: NOVEL_STUDY_MAX_PDF_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    const ok = mime === 'application/pdf' || name.endsWith('.pdf');
    cb(ok ? null : new Error('Only PDF files are accepted.'), ok);
  }
});

function novelStudyTeacherId(req) {
  return req.session.teacherId || req.session.adminId || req.session.userId || 'admin';
}

router.get('/novel-study/meta', requireRole('teacher', 'admin'), (req, res) => {
  try {
    res.json({
      ok: true,
      levels: listNovelStudyLevels(),
      mcTypes: listNovelStudyMcTypes(),
      defaults: normalizeNovelStudyOptions({}),
      geminiConfigured: isGeminiConfigured(),
      claudeConfigured: isClaudeConfigured(),
      aiProvider: preferredProvider(),
      maxPdfMb: Math.round(NOVEL_STUDY_MAX_PDF_BYTES / (1024 * 1024))
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load Novel Study meta.' });
  }
});

router.get('/novel-study/jobs', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const jobs = listNovelStudyJobs(novelStudyTeacherId(req), req.query.limit);
    res.json({ ok: true, jobs });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not list jobs.' });
  }
});

router.post(
  '/novel-study/jobs',
  requireRole('teacher', 'admin'),
  novelStudyJobLimiter,
  (req, res) => {
    novelStudyUpload.single('pdf')(req, res, async (err) => {
      if (err) {
        const maxMb = Math.round(NOVEL_STUDY_MAX_PDF_BYTES / (1024 * 1024));
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: 'PDF is too large (max ' + maxMb + 'MB).' });
        }
        return res.status(400).json({ error: err.message || 'Invalid PDF upload.' });
      }
      try {
        const body = Object.assign({}, req.body || {});
        if (typeof body.mcTypes === 'string') {
          try { body.mcTypes = JSON.parse(body.mcTypes); } catch (_) {
            body.mcTypes = String(body.mcTypes).split(',').map((s) => s.trim()).filter(Boolean);
          }
        }
        const teacherId = novelStudyTeacherId(req);
        const job = await createJobFromPdf(teacherId, req.file, body);
        res.status(202).json({ ok: true, job, message: 'Structure analysis started.' });
        setImmediate(() => {
          runNovelStudyPlanning(job.id, teacherId).catch((e) => {
            console.error('Novel Study structure analysis failed', e);
          });
        });
      } catch (e) {
        console.error('POST /novel-study/jobs', e);
        res.status(e.status || 500).json({ error: e.message || 'Could not create Novel Study job.' });
      }
    });
  }
);

router.get('/novel-study/jobs/:id', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = getNovelStudyJob(req.params.id, novelStudyTeacherId(req));
    res.json({ ok: true, job: toPublicJob(job, { includeParts: true }) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Job not found.' });
  }
});

router.delete('/novel-study/jobs/:id', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const result = deleteNovelStudyJob(req.params.id, novelStudyTeacherId(req));
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not delete workbook.' });
  }
});

router.get('/novel-study/jobs/:id/events', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const teacherId = novelStudyTeacherId(req);
    getNovelStudyJob(req.params.id, teacherId);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    res.write('event: ready\ndata: {"ok":true}\n\n');

    const unsub = subscribeNovelStudy(req.params.id, teacherId, (payload) => {
      try {
        res.write('event: ' + (payload.type || 'message') + '\n');
        res.write('data: ' + JSON.stringify(payload) + '\n\n');
      } catch (_) { /* client gone */ }
    });

    const heartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (_) { /* ignore */ }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      try { unsub(); } catch (_) { /* ignore */ }
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not subscribe.' });
  }
});

router.post('/novel-study/jobs/:id/groups', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const job = applyNovelStudyTeacherGroups(
      req.params.id,
      novelStudyTeacherId(req),
      req.body || {}
    );
    res.json({ ok: true, job });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not save groups.' });
  }
});

router.patch('/novel-study/jobs/:id/options', requireRole('teacher', 'admin'), (req, res) => {
  try {
    const body = Object.assign({}, req.body || {});
    if (typeof body.mcTypes === 'string') {
      try { body.mcTypes = JSON.parse(body.mcTypes); } catch (_) {
        body.mcTypes = String(body.mcTypes).split(',').map((s) => s.trim()).filter(Boolean);
      }
    }
    const job = updateNovelStudyOptions(req.params.id, novelStudyTeacherId(req), body);
    res.json({ ok: true, job });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not update options.' });
  }
});

router.post('/novel-study/jobs/:id/generate', requireRole('teacher', 'admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const teacherId = novelStudyTeacherId(req);
    const body = Object.assign({}, req.body || {});
    if (typeof body.mcTypes === 'string') {
      try { body.mcTypes = JSON.parse(body.mcTypes); } catch (_) {
        body.mcTypes = String(body.mcTypes).split(',').map((s) => s.trim()).filter(Boolean);
      }
    }
    if (body && Object.keys(body).length) {
      updateNovelStudyOptions(req.params.id, teacherId, body);
    }
    const job = getNovelStudyJob(req.params.id, teacherId);
    if (job.status === 'generating') {
      return res.status(409).json({ error: 'Generation is already running.', job: toPublicJob(job) });
    }
    if (job.status !== 'ready' || !(job.chunks || []).length) {
      return res.status(400).json({ error: 'Group all sections into worksheet parts first.', job: toPublicJob(job) });
    }
    res.status(202).json({ ok: true, job: toPublicJob(job, { includeParts: true }), message: 'Generation started.' });
    setImmediate(() => {
      runNovelStudyGeneration(req.params.id, teacherId).catch((e) => {
        console.error('Novel Study generation failed', e);
      });
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not start generation.' });
  }
});

router.get('/novel-study/jobs/:id/download', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const file = await getNovelStudyDownload(req.params.id, novelStudyTeacherId(req));
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="' + String(file.filename).replace(/"/g, '') + '"'
    );
    res.send(file.buffer);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Download not ready.' });
  }
});

router.get('/novel-study/jobs/:id/html', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const file = await getNovelStudyHtml(req.params.id, novelStudyTeacherId(req));
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      'inline; filename="' + String(file.filename).replace(/"/g, '') + '"'
    );
    res.send(file.html);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'HTML not ready.' });
  }
});

router.get('/novel-study/jobs/:id/parts/:partNum/html', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const file = await getNovelStudyPartHtml(
      req.params.id,
      novelStudyTeacherId(req),
      req.params.partNum
    );
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      'inline; filename="' + String(file.filename).replace(/"/g, '') + '"'
    );
    res.send(file.html);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Sheet not ready.' });
  }
});

router.post('/novel-study/jobs/:id/google-docs', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const result = await uploadNovelStudyGoogleDocs(req.params.id, novelStudyTeacherId(req));
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('POST /novel-study/jobs/:id/google-docs', e);
    res.status(e.status || 500).json({
      error: e.message || 'Could not upload to Google Docs.',
      code: e.code || undefined
    });
  }
});

/* ── Oral Debrief Book Profiles (Phase 1) ───────────────────── */
const debriefBooks = require('./services/debriefBookService');
const debriefPdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: debriefBooks.MAX_PDF_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    const ok = mime === 'application/pdf' || name.endsWith('.pdf')
      || mime === 'application/epub+zip' || name.endsWith('.epub');
    cb(ok ? null : new Error('PDF 또는 EPUB 파일만 올릴 수 있습니다.'), ok);
  }
});

function debriefTeacherId(req) {
  return String(
    (req.session && (req.session.teacherId || req.session.adminId || req.session.userId || req.session.email)) || 'anon'
  );
}

router.get('/debrief/books/meta', requireRole('teacher', 'admin'), (req, res) => {
  const hostAvatar = require('./services/debriefHostAvatarService');
  const hostSvc = require('./services/debriefHostService');
  res.json({
    gradeBands: Object.keys(debriefBooks.GRADE_BANDS),
    aiConfigured: debriefBooks.isClaudeConfigured(),
    higgsfieldConfigured: hostAvatar.isConfigured(),
    opsDb: !!(process.env.DATABASE_URL || process.env.OPS_DATABASE_URL),
    hostOptions: {
      kinds: [...hostSvc.KINDS],
      genders: [...hostSvc.GENDERS],
      ageBands: [...hostSvc.AGE_BANDS],
      openaiVoices: [...hostSvc.OPENAI_VOICES].sort(),
      geminiVoices: [...hostSvc.GEMINI_VOICES].sort()
    }
  });
});

router.get('/debrief/books', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const list = await debriefBooks.listBooks({
      limit: req.query.limit,
      verifiedOnly: String(req.query.verified || '') === '1',
      includeProfile: String(req.query.profile || '') === '1'
    });
    res.json({ books: list });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list books.' });
  }
});

// Static paths must be registered before /debrief/books/:id
router.get('/debrief/books/host-missing', requireRole('admin'), async (req, res) => {
  try {
    const books = await debriefBooks.listBooksNeedingHost({ limit: req.query.limit });
    res.json({ count: books.length, books });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list books needing host.' });
  }
});

router.post('/debrief/books/host-backfill', requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const job = debriefBooks.startHostBackfill({
      regenAvatar: body.regenAvatar !== false && body.regenAvatar !== '0',
      bookIds: body.bookIds,
      limit: body.limit
    }, debriefTeacherId(req));
    res.status(202).json({ job });
  } catch (e) {
    const payload = { error: e.message || 'Could not start host backfill.' };
    if (e.job) payload.job = e.job;
    res.status(e.statusCode || 500).json(payload);
  }
});

router.get('/debrief/books/host-backfill/:jobId', requireRole('admin'), (req, res) => {
  const job = debriefBooks.getHostBackfillJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Backfill job not found.' });
  res.json({ job });
});

router.post('/debrief/books/generate', requireRole('admin'), novelStudyJobLimiter, (req, res) => {
  try {
    const body = req.body || {};
    const started = debriefBooks.startGenerateJob({
      title: body.title,
      author: body.author,
      gradeBand: body.gradeBand,
      lexileLevel: body.lexileLevel,
      text: body.text,
      novelStudyJobId: body.novelStudyJobId,
      sourceType: 'text'
    }, debriefTeacherId(req));
    res.status(202).json(started);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start book profile.' });
  }
});

router.post(
  '/debrief/books/generate-pdf',
  requireRole('admin'),
  novelStudyJobLimiter,
  (req, res) => {
    debriefPdfUpload.single('pdf')(req, res, async (err) => {
      if (err) {
        const tooBig = err.code === 'LIMIT_FILE_SIZE';
        const maxMb = Math.round(debriefBooks.MAX_PDF_BYTES / (1024 * 1024));
        const message = tooBig
          ? ('파일은 ' + maxMb + 'MB 이하로 올려 주세요.')
          : (err.message || 'PDF 또는 EPUB만 올릴 수 있습니다.');
        return res.status(400).json({ error: message });
      }
      try {
        const body = req.body || {};
        const started = await debriefBooks.startGenerateFromPdf({
          title: body.title,
          author: body.author,
          gradeBand: body.gradeBand,
          lexileLevel: body.lexileLevel,
          novelStudyJobId: body.novelStudyJobId
        }, debriefTeacherId(req), req.file);
        res.status(202).json(started);
      } catch (e) {
        res.status(e.statusCode || 500).json({ error: e.message || 'Could not start book profile.' });
      }
    });
  }
);

router.get('/debrief/books/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const book = await debriefBooks.getBook(req.params.id, null);
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    res.json(debriefBooks.publicBook(book));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load book.' });
  }
});

router.get(
  '/debrief/books/:id/host-still',
  requireRole('student', 'teacher', 'admin', 'principal', 'staff'),
  async (req, res) => {
    try {
      const hostAvatar = require('./services/debriefHostAvatarService');
      const still = await hostAvatar.getStill(req.params.id);
      if (!still) return res.status(404).json({ error: 'Host still not ready.' });
      res.set('Content-Type', still.mimeType || 'image/png');
      res.set('Cache-Control', 'public, max-age=3600');
      res.send(still.buffer);
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Could not load host still.' });
    }
  }
);

// Tokenized public still for Higgsfield I2V (no session cookie).
router.get('/debrief/host-still-open/:id/:token', async (req, res) => {
  try {
    const hostAvatar = require('./services/debriefHostAvatarService');
    const still = await hostAvatar.getStillIfToken(req.params.id, req.params.token);
    if (!still) return res.status(404).json({ error: 'Not found.' });
    res.set('Content-Type', still.mimeType || 'image/png');
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(still.buffer);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load still.' });
  }
});

router.get(
  '/debrief/books/:id/host-loop/:mood',
  requireRole('student', 'teacher', 'admin', 'principal', 'staff'),
  async (req, res) => {
    try {
      const hostAvatar = require('./services/debriefHostAvatarService');
      const loop = await hostAvatar.getLoop(req.params.id, req.params.mood);
      if (!loop) return res.status(404).json({ error: 'Host loop not ready.' });
      res.set('Content-Type', loop.mimeType || 'video/mp4');
      res.set('Cache-Control', 'public, max-age=3600');
      res.send(loop.buffer);
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Could not load host loop.' });
    }
  }
);

router.post('/debrief/books/:id/host-avatar', requireRole('admin'), async (req, res) => {
  try {
    const hostAvatar = require('./services/debriefHostAvatarService');
    const body = req.body || {};
    const loopsOnly = !!(body.loopsOnly === true || body.loopsOnly === '1' || body.loopsOnly === 1);
    const awaitLoops = !!(body.awaitLoops === true || body.awaitLoops === '1');
    let out;
    if (loopsOnly) {
      // Kick off moods in background; UI polls hostAssets.loops.status.
      hostAvatar.queueLoops(req.params.id);
      out = { ok: true, status: 'ready', id: req.params.id, loops: 'queued' };
    } else {
      out = await hostAvatar.generateForBook(req.params.id, {
        force: true,
        awaitLoops
      });
    }
    const book = await debriefBooks.getBook(req.params.id, null);
    res.json({ generation: out, book: book ? debriefBooks.publicBook(book) : null });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not generate host avatar.' });
  }
});

router.post('/debrief/books/:id/verify', requireRole('admin'), async (req, res) => {
  try {
    const verified = !!(req.body && (req.body.verified === true || req.body.verified === '1' || req.body.verified === 1));
    const book = await debriefBooks.setVerified(req.params.id, verified, debriefTeacherId(req));
    res.json(book);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update verification.' });
  }
});

router.patch('/debrief/books/:id/profile', requireRole('admin'), async (req, res) => {
  try {
    const book = await debriefBooks.updateProfile(req.params.id, (req.body && req.body.profile) || req.body || {}, debriefTeacherId(req));
    res.json(book);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update profile.' });
  }
});

router.patch('/debrief/books/:id/host', requireRole('admin'), async (req, res) => {
  try {
    const book = await debriefBooks.updateHost(req.params.id, req.body || {}, debriefTeacherId(req));
    res.json(book);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update host.' });
  }
});

router.post('/debrief/books/:id/host-regen', requireRole('admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const out = await debriefBooks.regenerateHost(req.params.id, {
      preferredName: body.preferredName || body.name || '',
      regenAvatar: body.regenAvatar !== false && body.regenAvatar !== '0'
    }, debriefTeacherId(req));
    res.json(out);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not regenerate host.' });
  }
});

router.post('/debrief/books/:id/resume', requireRole('admin'), async (req, res) => {
  try {
    res.json(await debriefBooks.resumeBook(req.params.id));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not resume book profile.' });
  }
});

router.delete('/debrief/books/:id', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await debriefBooks.deleteBook(req.params.id, debriefTeacherId(req)));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not delete book.' });
  }
});

/* ── Novel-Linked Cross-Curricular Project Workbooks ────────── */
const novelProject = require('./services/novelProject/novelProjectService');
const novelProjectPhotos = require('./services/novelProject/photoSearchService');

router.post('/debrief/books/:id/project-proposals', requireRole('teacher', 'admin'), novelStudyJobLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await novelProject.proposeProjects(req.params.id));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not generate project proposals.' });
  }
});

router.get('/debrief/books/:id/projects', requireRole('teacher', 'admin'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json({ projects: await novelProject.listByBook(req.params.id) });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list project workbooks.' });
  }
});

router.post('/debrief/books/:id/projects', requireRole('teacher', 'admin'), novelStudyJobLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const rec = await novelProject.startGenerateProject(req.params.id, req.body || {}, debriefTeacherId(req));
    res.status(202).json(rec);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start workbook generation.' });
  }
});

router.get('/novel-projects/photos/search', requireRole('teacher', 'admin'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ photos: [] });
    const photos = await novelProjectPhotos.searchPhotos(q, Math.min(8, Number(req.query.limit) || 5));
    res.json({ photos });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not search photographs.' });
  }
});

router.get('/novel-projects/:projectId', requireRole('teacher', 'admin'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const rec = await novelProject.getProject(req.params.projectId);
    if (!rec) return res.status(404).json({ error: 'Project workbook not found.' });
    res.json(rec);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load project workbook.' });
  }
});

router.put('/novel-projects/:projectId', requireRole('teacher', 'admin'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await novelProject.updateProject(req.params.projectId, req.body || {}));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not save project workbook.' });
  }
});

router.delete('/novel-projects/:projectId', requireRole('teacher', 'admin'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await novelProject.deleteProject(req.params.projectId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not delete project workbook.' });
  }
});

/* ── Oral Debrief Assignments (Phase 2) ─────────────────────── */
const debriefAssignments = require('./services/debriefAssignmentService');

router.get('/debrief/books/:id/assignments', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const book = await debriefBooks.getBook(req.params.id, null);
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    res.json({ assignments: await debriefAssignments.listByBook(req.params.id) });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not list assignments.' });
  }
});

router.post('/debrief/books/:id/assign', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const body = req.body || {};
    const classId = String(body.classId || '').trim();
    if (!classId) return res.status(400).json({ error: 'classId is required.' });

    // Teachers must own the class; admins may assign to any class.
    if (req.session && req.session.role === 'teacher') {
      await assertTeacherClassAccess(req.session.teacherId, classId);
    }

    const assignment = await debriefAssignments.createAssignment({
      classId,
      bookId: req.params.id,
      title: body.title,
      customInstructions: body.customInstructions,
      dueDate: body.dueDate,
      studentIds: body.studentIds
    }, debriefTeacherId(req));
    res.status(201).json(assignment);
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not assign book.' });
  }
});

router.get('/teacher/class/:classId/debrief-assignments', requireRole('teacher'), async (req, res) => {
  try {
    res.json({ assignments: await debriefAssignments.listByClass(req.params.classId) });
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load debrief assignments.' });
  }
});

router.post('/teacher/class/:classId/debrief-assignments', requireRole('teacher'), async (req, res) => {
  try {
    const body = req.body || {};
    const assignment = await debriefAssignments.createAssignment({
      classId: req.params.classId,
      bookId: body.bookId,
      title: body.title,
      customInstructions: body.customInstructions,
      dueDate: body.dueDate,
      studentIds: body.studentIds
    }, debriefTeacherId(req));
    res.status(201).json(assignment);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not create debrief assignment.' });
  }
});

router.patch('/teacher/class/:classId/debrief-assignments/:assignmentId', requireRole('teacher'), async (req, res) => {
  try {
    const existing = await debriefAssignments.getAssignment(req.params.assignmentId);
    if (!existing || String(existing.classId) !== String(req.params.classId)) {
      return res.status(404).json({ error: 'Assignment not found for this class.' });
    }
    res.json(await debriefAssignments.updateAssignment(req.params.assignmentId, req.body || {}, debriefTeacherId(req)));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update assignment.' });
  }
});

router.put('/teacher/class/:classId/debrief-assignments/:assignmentId/students', requireRole('teacher'), async (req, res) => {
  try {
    const existing = await debriefAssignments.getAssignment(req.params.assignmentId);
    if (!existing || String(existing.classId) !== String(req.params.classId)) {
      return res.status(404).json({ error: 'Assignment not found for this class.' });
    }
    res.json(await debriefAssignments.setAssignmentStudents(req.params.assignmentId, (req.body && req.body.studentIds) || []));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not update assignment students.' });
  }
});

router.delete('/teacher/class/:classId/debrief-assignments/:assignmentId', requireRole('teacher'), async (req, res) => {
  try {
    const existing = await debriefAssignments.getAssignment(req.params.assignmentId);
    if (!existing || String(existing.classId) !== String(req.params.classId)) {
      return res.status(404).json({ error: 'Assignment not found for this class.' });
    }
    res.json(await debriefAssignments.deleteAssignment(req.params.assignmentId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not delete assignment.' });
  }
});

router.delete('/debrief/assignments/:assignmentId', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const existing = await debriefAssignments.getAssignment(req.params.assignmentId);
    if (!existing) return res.status(404).json({ error: 'Assignment not found.' });
    if (req.session && req.session.role === 'teacher') {
      await assertTeacherClassAccess(req.session.teacherId, existing.classId);
    }
    res.json(await debriefAssignments.deleteAssignment(req.params.assignmentId));
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not delete assignment.' });
  }
});

router.get('/student/debrief-assignments', requireRole('student'), async (req, res) => {
  try {
    res.json(await debriefAssignments.listForStudent(req.session.classId, req.session.studentId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load debrief assignments.' });
  }
});

router.get('/debrief/mrpark/assignments', async (req, res) => {
  try {
    const debriefLaunch = require('./services/debriefLaunchService');
    const result = await debriefLaunch.listAssignments(debriefLaunch.readTicket(req));
    res.status(result.status).json(result.body);
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load debrief assignments.' });
  }
});

/* ── Oral Debrief sessions (Phase 3) ────────────────────────── */
const debriefSessions = require('./services/debriefSessionService');
const debriefStt = require('./services/debriefSttService');
const { createRateLimiter } = require('./middleware/rateLimit');

const debriefTurnLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyFn: (req) => 'debrief:' + ((req.session && req.session.studentId) || req.ip || 'unknown'),
  message: '잠시 후 다시 시도해 주세요.'
});

const debriefAudioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: debriefStt.MAX_AUDIO_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    const okMime = mime.startsWith('audio/') || mime === 'video/webm' || mime === 'application/octet-stream';
    const okName = /\.(webm|wav|mp3|m4a|ogg|mpeg|mp4)$/.test(name);
    if (okMime || okName) return cb(null, true);
    cb(new Error('Audio files only.'));
  }
});

function debriefStudent(req) {
  return {
    studentId: String(req.session.studentId || ''),
    classId: String(req.session.classId || ''),
    name: String(req.session.name || '')
  };
}

const debriefTts = require('./services/debriefTtsService');
const debriefTtsLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyFn: (req) => 'debrief-tts:' + ((req.session && req.session.studentId) || req.ip || 'unknown'),
  message: '잠시 후 다시 시도해 주세요.'
});

router.get('/student/debrief/meta', requireRole('student'), (req, res) => {
  res.json({
    sttConfigured: debriefStt.isSttConfigured(),
    ttsConfigured: debriefTts.isConfigured()
  });
});

router.post('/student/debrief/tts', requireRole('student'), debriefTtsLimiter, async (req, res) => {
  const text = req.body && req.body.text;
  let ttsOpts = {};
  const sessionId = req.body && req.body.sessionId;
  if (sessionId) {
    try {
      ttsOpts = await debriefSessions.ttsOptsForStudentSession(sessionId, req.session.studentId);
    } catch (e) {
      return res.status(e.statusCode || 400).json({ error: e.message || 'Invalid session for TTS.' });
    }
  }
  if (req.body && req.body.stream) {
    // Raw PCM is sent as it is generated, so the voice starts before the clip is finished.
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    try {
      await debriefTts.synthesizeStream(text, (chunk) => {
        if (!res.headersSent) {
          res.set('Content-Type', 'application/octet-stream');
          res.set('X-Audio-Format', 'pcm16le');
          res.set('X-Audio-Sample-Rate', String(debriefTts.SAMPLE_RATE));
          res.set('Cache-Control', 'no-store, no-transform');
          res.set('X-Accel-Buffering', 'no');
          res.flushHeaders();
        }
        res.write(chunk);
      }, Object.assign({}, ttsOpts, { signal: abort.signal }));
      res.end();
    } catch (e) {
      if (res.headersSent) return res.end();
      if (abort.signal.aborted) return;
      res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not synthesize speech.' });
    }
    return;
  }
  try {
    const out = await debriefTts.synthesize(text, ttsOpts);
    res.set('Content-Type', out.mimeType);
    res.set('Cache-Control', 'no-store');
    res.send(out.buffer);
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not synthesize speech.' });
  }
});

/* —— Salty tutor (content-only classes) —— */
const saltyTutorLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyFn: (req) => 'salty:' + ((req.session && req.session.studentId) || req.ip || 'unknown'),
  message: 'Too many questions. Wait a moment.'
});
const saltyTutorSttUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: debriefStt.MAX_AUDIO_BYTES },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    const okMime = mime.startsWith('audio/') || mime === 'video/webm' || mime === 'application/octet-stream';
    const okName = /\.(webm|wav|mp3|m4a|ogg|mpeg|mp4)$/.test(name);
    if (okMime || okName) return cb(null, true);
    cb(new Error('Audio files only.'));
  }
});

router.get('/student/salty-tutor/status', requireRole('student'), (req, res) => {
  res.json(saltTutor.getStatus(req.session.studentId));
});

router.get('/student/salty-tutor/history', requireRole('student'), async (req, res) => {
  try {
    res.json(await saltTutor.getHistoryForStudent(req.session.studentId, req.session.classId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load chat.' });
  }
});

router.post('/student/salty-tutor/turn', requireRole('student'), saltyTutorLimiter, async (req, res) => {
  try {
    res.json(await saltTutor.askSalty(
      req.session.studentId,
      req.session.classId,
      req.body && req.body.message,
      { source: req.body && req.body.source }
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not reach Salty.' });
  }
});

router.post('/student/salty-tutor/stt', requireRole('student'), saltyTutorLimiter, saltyTutorSttUpload.single('audio'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Record audio first.' });
    }
    if (!debriefStt.isSttConfigured()) {
      return res.status(503).json({ error: 'Voice input is not available right now.' });
    }
    const heard = await debriefStt.transcribeDetailed(req.file.buffer, req.file.mimetype, {});
    const text = String((heard && heard.text) || '').trim();
    if (!text) {
      return res.status(422).json({ error: 'Could not hear that. Try again a little louder.' });
    }
    res.json(await saltTutor.askSalty(
      req.session.studentId,
      req.session.classId,
      text,
      { source: 'voice' }
    ));
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message || 'Could not hear that.' });
  }
});

router.post('/student/salty-tutor/tts', requireRole('student'), debriefTtsLimiter, async (req, res) => {
  const text = req.body && req.body.text;
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  try {
    if (!debriefTts.isConfigured()) {
      return res.status(503).json({ error: 'Voice reply is not available right now.', fallback: true });
    }
    await debriefTts.synthesizeStream(text, (chunk) => {
      if (!res.headersSent) {
        res.set('Content-Type', 'application/octet-stream');
        res.set('X-Audio-Format', 'pcm16le');
        res.set('X-Audio-Sample-Rate', String(debriefTts.SAMPLE_RATE));
        res.set('Cache-Control', 'no-store, no-transform');
        res.set('X-Accel-Buffering', 'no');
        res.flushHeaders();
      }
      res.write(chunk);
    }, { signal: abort.signal });
    res.end();
  } catch (e) {
    if (res.headersSent) return res.end();
    if (abort.signal.aborted) return;
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not speak.', fallback: true });
  }
});

router.get('/teacher/class/:classId/salty-tutor', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    res.json(await saltTutor.listForClass(req.params.classId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load Salty chats.' });
  }
});

router.get('/teacher/class/:classId/salty-tutor/:studentId', requireRole('teacher'), async (req, res) => {
  try {
    await assertTeacherClassAccess(req.session.teacherId, req.params.classId);
    res.json(await saltTutor.historyForTeacher(req.params.classId, req.params.studentId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load chat.' });
  }
});

router.post('/student/debrief/assignments/:assignmentId/session', requireRole('student'), async (req, res) => {
  try {
    res.json(await debriefSessions.startSession(req.params.assignmentId, debriefStudent(req)));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not start session.' });
  }
});

router.get('/student/debrief/sessions/:id', requireRole('student'), async (req, res) => {
  try {
    res.json(await debriefSessions.getForStudent(req.params.id, req.session.studentId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not load session.' });
  }
});

router.post('/student/debrief/sessions/:id/turn', requireRole('student'), debriefTurnLimiter, async (req, res) => {
  // Oral Debrief is voice-only; typed answers are rejected so the UI cannot be bypassed.
  return res.status(403).json({
    error: 'Please answer out loud with the microphone.',
    code: 'voice_only'
  });
});

router.post('/student/debrief/sessions/:id/audio', requireRole('student'), debriefTurnLimiter, (req, res) => {
  debriefAudioUpload.single('audio')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Invalid audio upload.' });
    try {
      if (!req.file) return res.status(400).json({ error: '녹음 파일이 없습니다.' });
      const nouns = await debriefSessions.properNounsFor(req.params.id, req.session.studentId);
      const heard = await debriefStt.transcribeDetailed(req.file.buffer, req.file.mimetype, { properNouns: nouns });
      if (!heard.ok) {
        // Unclear audio must not reach submitAnswer: that would spend one of the student's turns.
        console.warn('[debrief-stt] rejected', JSON.stringify({
          reason: heard.reason,
          avgLogprob: heard.avgLogprob == null ? null : Number(heard.avgLogprob.toFixed(3)),
          words: heard.words,
          bytes: req.file.size
        }));
        return res.status(422).json({
          error: "I didn't catch that. Please say it again.",
          code: 'unclear_audio',
          retry: true
        });
      }
      const text = heard.text;
      // Stream NDJSON so the client can show the transcript while the interviewer LLM runs.
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      res.write(JSON.stringify({ stage: 'transcript', transcript: text }) + '\n');
      if (typeof res.flush === 'function') res.flush();

      const result = await debriefSessions.submitAnswer(req.params.id, req.session.studentId, text, 'voice');
      res.write(JSON.stringify(Object.assign({ stage: 'done', transcript: text }, result)) + '\n');
      res.end();
    } catch (e) {
      if (res.headersSent) {
        try {
          res.write(JSON.stringify({
            stage: 'error',
            error: e.message || 'Could not process audio.',
            code: e.code || undefined
          }) + '\n');
          res.end();
        } catch (_) { /* client gone */ }
        return;
      }
      res.status(e.statusCode || 500).json({ error: e.message || 'Could not process audio.' });
    }
  });
});

router.post('/student/debrief/sessions/:id/end', requireRole('student'), async (req, res) => {
  try {
    res.json(await debriefSessions.endSession(req.params.id, req.session.studentId));
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.message || 'Could not end session.' });
  }
});

async function loadDebriefAssignmentForStaff(req) {
  const a = await debriefAssignments.getAssignment(req.params.assignmentId);
  if (!a) {
    const err = new Error('Assignment not found.');
    err.statusCode = 404;
    throw err;
  }
  if (req.session && req.session.role === 'teacher') {
    await assertTeacherClassAccess(req.session.teacherId, a.classId);
  }
  return a;
}

router.get('/debrief/assignments/:assignmentId/sessions', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const a = await loadDebriefAssignmentForStaff(req);
    const sessionList = await debriefSessions.listByAssignment(a.id);
    let roster = [];
    try { roster = await getClassRoster(a.classId); } catch (_) { /* roster optional */ }
    res.json({ assignment: a, sessions: sessionList, roster });
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not load sessions.' });
  }
});

router.get('/debrief/assignments/:assignmentId/sessions/:sessionId', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const a = await loadDebriefAssignmentForStaff(req);
    res.json(await debriefSessions.getForTeacher(req.params.sessionId, a.id));
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not load session.' });
  }
});

router.delete('/debrief/assignments/:assignmentId/sessions/:sessionId', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const a = await loadDebriefAssignmentForStaff(req);
    res.json(await debriefSessions.resetSession(req.params.sessionId, a.id));
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not reset session.' });
  }
});

const debriefGrading = require('./services/debriefGradingService');
const debriefGradeLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyFn: (req) => 'debrief-grade:' + debriefTeacherId(req),
  message: '채점 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
});

async function loadDebriefSessionForStaff(req) {
  const a = await loadDebriefAssignmentForStaff(req);
  await debriefSessions.getForTeacher(req.params.sessionId, a.id);
  return a;
}

router.post('/debrief/assignments/:assignmentId/sessions/:sessionId/grade', requireRole('teacher', 'admin'), debriefGradeLimiter, async (req, res) => {
  try {
    await loadDebriefSessionForStaff(req);
    res.json(await debriefGrading.gradeSession(req.params.sessionId, { force: false }));
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not grade session.' });
  }
});

router.patch('/debrief/assignments/:assignmentId/sessions/:sessionId/grade', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadDebriefSessionForStaff(req);
    res.json(await debriefGrading.updateGrade(req.params.sessionId, req.body || {}));
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not update grade.' });
  }
});

router.post('/debrief/assignments/:assignmentId/sessions/:sessionId/grade/release', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadDebriefSessionForStaff(req);
    const released = !(req.body && (req.body.released === false || req.body.released === 'false' || req.body.released === 0));
    res.json(await debriefGrading.setReleased(req.params.sessionId, released));
  } catch (e) {
    res.status(e.statusCode || e.status || 500).json({ error: e.message || 'Could not update release.' });
  }
});

/* ── Consent forms (admin) ──────────────────────────────────── */
router.get('/admin/consent-templates', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json({ templates: await consent.listTemplates() });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load templates.' });
  }
});

router.post('/admin/consent-templates', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const template = await consent.saveTemplate(req.body || {});
    res.json({ template });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not save template.' });
  }
});

router.delete('/admin/consent-templates/:templateId', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json(await consent.deleteTemplate(req.params.templateId));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not delete template.' });
  }
});

router.get('/admin/consents', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json({
      forms: await consent.listForms({
        status: req.query.status || '',
        withStats: req.query.stats !== '0'
      })
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load forms.' });
  }
});

router.post('/admin/consents/publish', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const form = await consent.publishForm(req.body || {}, {
      adminId: req.session.adminId,
      teacherId: req.session.teacherId,
      name: req.session.name
    });
    res.json({ form });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not publish form.' });
  }
});

router.post('/admin/consents/:formId/close', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json({ form: await consent.closeForm(req.params.formId) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not close form.' });
  }
});

router.patch('/admin/consents/:formId', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json({ form: await consent.updatePublishedForm(req.params.formId, req.body || {}) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not update form.' });
  }
});

router.delete('/admin/consents/:formId', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json(await consent.deleteForm(req.params.formId));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not delete form.' });
  }
});

router.post('/admin/consents/:formId/promote', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const submissionId = (req.body && req.body.submissionId) || '';
    res.json({
      submission: await consent.promoteWaitingSubmission(req.params.formId, submissionId)
    });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not promote waiting registration.' });
  }
});

router.post('/admin/consents/:formId/cancel-registration', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const body = req.body || {};
    res.json({
      submission: await consent.cancelEventRegistration(req.params.formId, body.submissionId, body)
    });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not cancel registration.' });
  }
});

router.get('/admin/consents/:formId/analytics', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json(await consent.getFormAnalytics(req.params.formId));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load analytics.' });
  }
});

router.post('/admin/consents/:formId/remind', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    res.json(await consent.remindPending(req.params.formId));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not send reminders.' });
  }
});

router.get('/admin/consents/:formId/print', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const html = await consent.renderSubmissionsPrintHtml(req.params.formId);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not build print roster.' });
  }
});

router.get('/admin/consents/:formId/clusters.csv', requireRole('admin'), async (req, res) => {
  try {
    const consent = require('./services/consentService');
    const analytics = await consent.getFormAnalytics(req.params.formId);
    const lines = ['apartment,count,students'];
    (analytics.clusters || []).forEach((c) => {
      const names = (c.students || []).map((s) => s.name || s.studentId).join('; ');
      lines.push(
        '"' + String(c.apartment || '').replace(/"/g, '""') + '",' +
        c.count + ',"' + names.replace(/"/g, '""') + '"'
      );
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bus_demand_clusters.csv"');
    res.send(lines.join('\n'));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not export clusters.' });
  }
});

/* ── Bus system ─────────────────────────────────────────────── */
async function busExclusions(dateStr) {
  const { buildBusExclusionsForDate } = require('./services/parentAttendanceNoticeService');
  return buildBusExclusionsForDate(dateStr);
}

router.get('/admin/bus/setup', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json(await busService.getBusSetupBundle());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load bus setup.' });
  }
});

router.get('/admin/bus/board', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const { todayStr } = require('./dateUtils');
    const dateStr = String(req.query.date || todayStr()).slice(0, 10);
    const exclusions = await busExclusions(dateStr);
    res.json(await busService.getAdminBusBoard(dateStr, exclusions));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load bus board.' });
  }
});

router.post('/admin/bus', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json({ bus: await busService.saveBus(req.body || {}) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save bus.' });
  }
});

router.post('/admin/bus/run', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json({ run: await busService.saveRun(req.body || {}) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save run.' });
  }
});

router.post('/admin/bus/assignment', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json({ assignment: await busService.saveAssignment(req.body || {}) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save assignment.' });
  }
});

router.delete('/admin/bus/assignment/:assignmentId', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json(await busService.deleteAssignment(req.params.assignmentId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete assignment.' });
  }
});

router.post('/admin/bus/duty', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json({ duty: await busService.saveDuty(req.body || {}) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save duty.' });
  }
});

router.post('/admin/bus/override', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: req.session.role, id: req.session.adminId || req.session.principalId || '' };
    res.json({ override: await busService.saveOverride(req.body || {}, actor) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save override.' });
  }
});

router.post('/admin/bus/noshow', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: req.session.role, id: req.session.adminId || req.session.principalId || '' };
    res.json(await busService.reportNoShow(req.body || {}, actor));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not report no-show.' });
  }
});

router.post('/admin/bus/noshow/cancel', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: req.session.role, id: req.session.adminId || req.session.principalId || '' };
    res.json(await busService.cancelNoShow(req.body || {}, actor));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not cancel no-show.' });
  }
});

router.post('/admin/bus/duty-daily', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: req.session.role, id: req.session.adminId || req.session.principalId || '' };
    res.json({ duty: await busService.saveDutyDaily(req.body || {}, actor) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save same-day duty.' });
  }
});

router.get('/teacher/bus/duty', requireRole('teacher'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const { todayStr } = require('./dateUtils');
    const dateStr = String(req.query.date || todayStr()).slice(0, 10);
    const exclusions = await busExclusions(dateStr);
    res.json(await busService.getTeacherDutyManifest(req.session.teacherId, dateStr, exclusions));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load bus duty.' });
  }
});

router.post('/teacher/bus/noshow', requireRole('teacher'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: 'teacher', id: req.session.teacherId };
    const body = req.body || {};
    const dateStr = body.dateStr || body.date;
    const duty = await busService.getTeacherDutyManifest(
      req.session.teacherId,
      dateStr,
      await busExclusions(dateStr)
    );
    const runOk = (duty.runs || []).some((r) => r.runId === String(body.runId || ''));
    if (!runOk) return res.status(403).json({ error: 'Not on duty for this run.' });
    res.json(await busService.reportNoShow(body, actor));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not report no-show.' });
  }
});

router.post('/teacher/bus/noshow/cancel', requireRole('teacher'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: 'teacher', id: req.session.teacherId };
    const body = req.body || {};
    const dateStr = body.dateStr || body.date;
    const duty = await busService.getTeacherDutyManifest(
      req.session.teacherId,
      dateStr,
      await busExclusions(dateStr)
    );
    const runOk = (duty.runs || []).some((r) => r.runId === String(body.runId || ''));
    if (!runOk) return res.status(403).json({ error: 'Not on duty for this run.' });
    res.json(await busService.cancelNoShow(body, actor));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not cancel no-show.' });
  }
});

router.post('/teacher/bus/override', requireRole('teacher'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    const actor = { role: 'teacher', id: req.session.teacherId };
    const body = req.body || {};
    const dateStr = body.dateStr || body.date;
    const duty = await busService.getTeacherDutyManifest(
      req.session.teacherId,
      dateStr,
      await busExclusions(dateStr)
    );
    const runOk = (duty.runs || []).some((r) => r.runId === String(body.runId || ''));
    if (!runOk) return res.status(403).json({ error: 'Not on duty for this run.' });
    res.json({ override: await busService.saveOverride(body, actor) });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save override.' });
  }
});

/* ── Parent conferences ── */
router.get('/parent/conferences/available', requireRole('parent'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    res.json(await conf.listAvailableForParent(req.session));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load conferences.' });
  }
});

router.post('/parent/conferences/book', requireRole('parent'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    const booking = await conf.bookSlot(req.session, req.body || {});
    res.json({ booking });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Booking failed.' });
  }
});

router.post('/parent/conferences/:bookingId/cancel', requireRole('parent'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    const booking = await conf.cancelBooking(req.session, req.params.bookingId);
    res.json({ booking });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Cancel failed.' });
  }
});

/* ── Teacher conferences ── */
router.post('/teacher/conferences/schedules', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    const teacherId = req.session.teacherId || req.body.teacherId;
    res.json(await conf.createSchedules(teacherId, req.body || {}));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not open schedules.' });
  }
});

router.post('/teacher/conferences/toggle', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    const teacherId = req.session.teacherId || req.body.teacherId;
    if (!teacherId) return res.status(400).json({ error: 'Teacher session required.' });
    res.json(await conf.togglePeriodSlots(teacherId, req.body || {}));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not toggle slot.' });
  }
});

router.get('/teacher/conferences', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    const teacherId = req.session.teacherId;
    if (!teacherId) return res.status(400).json({ error: 'Teacher session required.' });
    res.json(await conf.listTeacherDashboard(teacherId));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load conferences.' });
  }
});

router.post('/teacher/conferences/notes', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    const teacherId = req.session.teacherId;
    res.json({ booking: await conf.saveTeacherNote(teacherId, req.body || {}) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not save note.' });
  }
});

router.post('/teacher/conferences/schedules/:scheduleId/close', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const conf = require('./services/conferenceService');
    res.json({ schedule: await conf.closeSchedule(req.session.teacherId, req.params.scheduleId) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not close slot.' });
  }
});

/* ── Lost & Found ── */
router.get('/parent/lost-and-found', requireRole('parent'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json(await laf.listForParent(req.session));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load lost & found.' });
  }
});

router.post('/parent/lost-and-found/:id/claim', requireRole('parent'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.claimItem(req.session, req.params.id, req.body || {}) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Claim failed.' });
  }
});

router.post('/parent/lost-and-found/:id/withdraw', requireRole('parent'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.withdrawClaim(req.session, req.params.id) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Withdraw failed.' });
  }
});

router.get('/teacher/lost-and-found', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json(await laf.listForBrowse());
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load lost & found.' });
  }
});

router.get('/student/lost-and-found', requireRole('student'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json(await laf.listForBrowse());
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load lost & found.' });
  }
});

router.get('/admin/lost-and-found', requireRole('admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json(await laf.listForAdmin());
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load lost & found.' });
  }
});

router.post('/admin/lost-and-found', requireRole('admin', 'principal', 'staff'), (req, res) => {
  lostFoundUpload.single('photo')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const laf = require('./services/lostFoundService');
      const staffId = req.session.adminId || req.session.principalId || req.session.teacherId || 'office';
      const item = await laf.createItem(staffId, req.body || {}, req.file);
      res.json({ item });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message || 'Could not create item.' });
    }
  });
});

router.post('/admin/lost-and-found/:id/complete', requireRole('admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.completeClaim(req.session.adminId || req.session.teacherId, req.params.id) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not complete claim.' });
  }
});

router.post('/admin/lost-and-found/:id/reject', requireRole('admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.rejectClaim(req.session.adminId || req.session.teacherId, req.params.id, req.body || {}) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not reject claim.' });
  }
});

router.delete('/admin/lost-and-found/:id', requireRole('admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.deleteItem(req.params.id) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not delete item.' });
  }
});

router.post('/teacher/lost-and-found', requireRole('teacher', 'admin', 'principal', 'staff'), (req, res) => {
  lostFoundUpload.single('photo')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message || 'Upload failed.' });
    try {
      const laf = require('./services/lostFoundService');
      const teacherId = req.session.teacherId || req.session.adminId || 'staff';
      const item = await laf.createItem(teacherId, req.body || {}, req.file);
      res.json({ item });
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message || 'Could not create item.' });
    }
  });
});

router.post('/teacher/lost-and-found/:id/complete', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.completeClaim(req.session.teacherId, req.params.id) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not complete claim.' });
  }
});

router.post('/teacher/lost-and-found/:id/reject', requireRole('teacher', 'admin', 'principal', 'staff'), async (req, res) => {
  try {
    const laf = require('./services/lostFoundService');
    res.json({ item: await laf.rejectClaim(req.session.teacherId, req.params.id, req.body || {}) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not reject claim.' });
  }
});

router.get('/parent/bus/assignments', requireRole('parent'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json(await busService.getParentBusAssignments(req.session));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load bus assignments.' });
  }
});

router.post('/parent/bus/assignments', requireRole('parent'), async (req, res) => {
  try {
    const busService = require('./services/busService');
    res.json({ assignment: await busService.parentUpdateBusAssignment(req.session, req.body || {}) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not update assignment.' });
  }
});

router.get('/parent/school-calendar', requireRole('parent'), async (req, res) => {
  try {
    const cal = require('./services/schoolCalendarService');
    const classId = String(req.session.classId || '').trim();
    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || '').slice(0, 10);
    if (req.query.month || req.query.year) {
      const year = Number(req.query.year) || new Date().getFullYear();
      const month = Number(req.query.month) || (new Date().getMonth() + 1);
      return res.json(await cal.getMonthCalendar(classId, year, month));
    }
    const entries = await cal.listEntries({ from, to, classId, includeInactive: false });
    res.json({ entries, classId });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load calendar.' });
  }
});

router.get('/student/timetable', requireRole('student'), async (req, res) => {
  try {
    const { getTimetable } = require('./services/timetableService');
    res.json({ timetable: await getTimetable('student', req.session.studentId) });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load timetable.' });
  }
});

router.get('/parent/grades', requireRole('parent'), async (req, res) => {
  try {
    const { getStudentGradeSummary } = require('./services/gradeService');
    const summary = await getStudentGradeSummary(req.session.studentId, {
      term: req.query.term || ''
    });
    res.json(summary);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || 'Could not load grades.' });
  }
});

router.get('/parent/analytics-reports', requireRole('parent'), async (req, res) => {
  try {
    res.json(await listParentSharedReports(req.session));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load learning notes.' });
  }
});

router.get('/admin/report-card-fields', requireRole('admin'), async (req, res) => {
  try {
    const fields = await listReportCardFields(req.query.classId || '*', req.query.term || '');
    res.json({ fields });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load report card fields.' });
  }
});

router.post('/admin/report-card-fields', requireRole('admin'), async (req, res) => {
  try {
    const field = await saveReportCardField(req.body || {});
    res.json({ field });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save field.' });
  }
});

router.delete('/admin/report-card-fields/:fieldId', requireRole('admin'), async (req, res) => {
  try {
    res.json(await deleteReportCardField(req.params.fieldId));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not delete field.' });
  }
});

router.get('/admin/report-card-print-settings', requireRole('admin'), async (req, res) => {
  try {
    res.json(await getReportCardPrintSettings());
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load report card print settings.' });
  }
});

router.post('/admin/report-card-print-settings', requireRole('admin'), async (req, res) => {
  try {
    res.json(await saveReportCardPrintSettings(req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not save report card print settings.' });
  }
});

router.get('/admin/audit-log', requireRole('admin'), async (req, res) => {
  try {
    const audit = require('./services/auditService');
    res.json(await audit.listAudit({
      limit: req.query.limit,
      action: req.query.action,
      entityType: req.query.entityType,
      actorId: req.query.actorId
    }));
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not load audit log.' });
  }
});

router.post('/admin/parents/:parentId/deactivate', requireRole('admin', 'principal'), async (req, res) => {
  try {
    const { setParentAccountActive } = require('./services/parentRegistryService');
    const active = req.body && Object.prototype.hasOwnProperty.call(req.body, 'active')
      ? !!req.body.active
      : false;
    res.json(await setParentAccountActive(req.params.parentId, active));
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message || 'Could not update parent account.' });
  }
});

// ---------------------------------------------------------------------------
// Online LMS video lessons (Phase 5) — Cloudflare Stream
// ---------------------------------------------------------------------------
const lmsLessons = require('./services/lmsLessonService');
const lmsLibrary = require('./services/lmsLibraryService');
const lmsFactcheck = require('./services/lmsVideoFactcheckService');

const lmsCreateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  keyFn: (req) => 'lms-create:' + debriefTeacherId(req),
  message: '강의 생성 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
});

const lmsAssignLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 40,
  keyFn: (req) => 'lms-assign:' + debriefTeacherId(req),
  message: 'Too many requests. Please try again in a moment.'
});

const lmsPlaybackLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyFn: (req) => 'lms-play:' + ((req.session && req.session.studentId) || req.ip || 'unknown'),
  message: '잠시 후 다시 시도해 주세요.'
});

const lmsProgressLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 40,
  keyFn: (req) => 'lms-prog:' + ((req.session && req.session.studentId) || req.ip || 'unknown'),
  message: 'Too many requests.'
});

async function assertLmsClassAccess(req, classId) {
  if (req.session && req.session.role === 'teacher') {
    await assertTeacherClassAccess(req.session.teacherId, classId);
  }
}

async function loadLmsLessonForStaff(req) {
  const lesson = await lmsLessons.getRaw(req.params.lessonId);
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.statusCode = 404;
    throw err;
  }
  await assertLmsClassAccess(req, lesson.classId);
  return lesson;
}

function lmsError(res, e, fallback) {
  res.status(e.statusCode || e.status || 500).json({ error: e.message || fallback });
}

router.get('/lms/meta', requireRole('teacher', 'admin'), (req, res) => {
  res.json({
    configured: lmsLessons.isConfigured(),
    factcheckConfigured: !!(lmsLessons.isConfigured() && hasGeminiKey()),
    postMaxBytes: lmsLibrary.POST_UPLOAD_MAX_BYTES,
    maxFileBytes: 30 * 1024 * 1024 * 1024,
    factcheckMaxDurationSec: lmsFactcheck.MAX_DURATION_SEC,
    factcheckVideoModeMaxSec: lmsFactcheck.VIDEO_MODE_MAX_SEC
  });
});

router.get('/lms/library', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    res.json(await lmsLibrary.listVideos({
      category: req.query.category,
      curriculum: req.query.curriculum,
      q: req.query.q
    }));
  } catch (e) {
    lmsError(res, e, 'Could not load video library.');
  }
});

router.post('/lms/library', requireRole('admin'), lmsCreateLimiter, async (req, res) => {
  try {
    res.status(201).json(await lmsLibrary.createUpload(req.body || {}, debriefTeacherId(req)));
  } catch (e) {
    lmsError(res, e, 'Could not create library upload.');
  }
});

router.post('/lms/library/:videoId/replace', requireRole('admin'), lmsCreateLimiter, async (req, res) => {
  try {
    res.status(201).json(await lmsLibrary.startReplace(req.params.videoId, req.body || {}, debriefTeacherId(req)));
  } catch (e) {
    lmsError(res, e, 'Could not replace library video.');
  }
});

router.post('/lms/library/:videoId/replace/cancel', requireRole('admin'), async (req, res) => {
  try {
    res.json(await lmsLibrary.cancelReplace(req.params.videoId));
  } catch (e) {
    lmsError(res, e, 'Could not cancel video replace.');
  }
});

router.patch('/lms/library/:videoId', requireRole('admin'), async (req, res) => {
  try {
    res.json(await lmsLibrary.updateVideo(req.params.videoId, req.body || {}));
  } catch (e) {
    lmsError(res, e, 'Could not update library video.');
  }
});

router.delete('/lms/library/:videoId', requireRole('admin'), async (req, res) => {
  try {
    res.json(await lmsLibrary.deleteVideo(req.params.videoId));
  } catch (e) {
    lmsError(res, e, 'Could not delete library video.');
  }
});

const lmsFactcheckLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  keyFn: (req) => 'lms-fc:' + debriefTeacherId(req),
  message: '강의 검수 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
});

router.post('/lms/library/factcheck/batch', requireRole('admin'), lmsFactcheckLimiter, async (req, res) => {
  try {
    res.status(202).json(await lmsFactcheck.startBatchFactcheck({
      mode: (req.body && req.body.mode) || req.query.mode || 'smart',
      videoIds: (req.body && req.body.videoIds) || undefined
    }));
  } catch (e) {
    lmsError(res, e, 'Could not start batch lecture fact-check.');
  }
});

router.get('/lms/library/factcheck/batch', requireRole('admin'), async (req, res) => {
  try {
    const active = lmsFactcheck.getActiveBatch();
    if (!active) return res.status(404).json({ error: '진행 중인 일괄 검수가 없습니다.' });
    res.json(active);
  } catch (e) {
    lmsError(res, e, 'Could not load batch fact-check.');
  }
});

router.get('/lms/factcheck/batches/:batchId', requireRole('admin'), async (req, res) => {
  try {
    const batch = await lmsFactcheck.getBatch(req.params.batchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });
    res.json(batch);
  } catch (e) {
    lmsError(res, e, 'Could not load batch fact-check.');
  }
});

router.post('/lms/library/:videoId/factcheck', requireRole('admin'), lmsFactcheckLimiter, async (req, res) => {
  try {
    res.status(202).json(await lmsFactcheck.startFactcheck(req.params.videoId, {
      mode: (req.body && req.body.mode) || req.query.mode || 'smart'
    }));
  } catch (e) {
    lmsError(res, e, 'Could not start lecture fact-check.');
  }
});

router.get('/lms/library/:videoId/factcheck', requireRole('admin'), async (req, res) => {
  try {
    const latest = await lmsFactcheck.getLatestForVideo(req.params.videoId);
    if (!latest) return res.status(404).json({ error: '아직 검수 결과가 없습니다.' });
    res.json(latest);
  } catch (e) {
    lmsError(res, e, 'Could not load fact-check.');
  }
});

router.get('/lms/factcheck/jobs/:jobId', requireRole('admin'), async (req, res) => {
  try {
    const job = lmsFactcheck.getJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    res.json(job);
  } catch (e) {
    lmsError(res, e, 'Could not load fact-check job.');
  }
});

router.get('/lms/classes/:classId/students', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    let roster = [];
    try { roster = await getClassRoster(req.params.classId); } catch (_) { /* optional */ }
    const data = await lmsLessons.overviewForClass(req.params.classId, roster);
    res.json(Object.assign({ configured: lmsLessons.isConfigured() }, data));
  } catch (e) {
    lmsError(res, e, 'Could not load student lesson overview.');
  }
});

router.post('/lms/classes/:classId/assign', requireRole('teacher', 'admin'), lmsAssignLimiter, async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    const roster = await getClassRoster(req.params.classId);
    res.json(await lmsLessons.assignVideos(req.params.classId, req.body || {}, debriefTeacherId(req), roster));
  } catch (e) {
    lmsError(res, e, 'Could not assign videos.');
  }
});

router.post('/lms/classes/:classId/unassign', requireRole('teacher', 'admin'), lmsAssignLimiter, async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    const roster = await getClassRoster(req.params.classId);
    res.json(await lmsLessons.unassignVideos(req.params.classId, req.body || {}, roster));
  } catch (e) {
    lmsError(res, e, 'Could not unassign videos.');
  }
});

router.put('/lms/classes/:classId/settings', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    res.json(await lmsLessons.updateClassSettings(req.params.classId, req.body || {}));
  } catch (e) {
    lmsError(res, e, 'Could not save settings.');
  }
});

router.get('/lms/classes/:classId/lessons', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    res.json({ configured: lmsLessons.isConfigured(), lessons: await lmsLessons.listForStaff(req.params.classId) });
  } catch (e) {
    lmsError(res, e, 'Could not load lessons.');
  }
});

router.post('/lms/classes/:classId/lessons', requireRole('teacher', 'admin'), lmsCreateLimiter, async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    res.status(201).json(await lmsLessons.createLesson(req.params.classId, req.body || {}, debriefTeacherId(req)));
  } catch (e) {
    lmsError(res, e, 'Could not create lesson.');
  }
});

router.post('/lms/classes/:classId/lessons/reorder', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await assertLmsClassAccess(req, req.params.classId);
    res.json({ lessons: await lmsLessons.reorder(req.params.classId, req.body && req.body.ids) });
  } catch (e) {
    lmsError(res, e, 'Could not reorder lessons.');
  }
});

router.get('/lms/lessons/:lessonId', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadLmsLessonForStaff(req);
    res.json(await lmsLessons.getForStaff(req.params.lessonId));
  } catch (e) {
    lmsError(res, e, 'Could not load lesson.');
  }
});

router.patch('/lms/lessons/:lessonId', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadLmsLessonForStaff(req);
    res.json(await lmsLessons.updateLesson(req.params.lessonId, req.body || {}));
  } catch (e) {
    lmsError(res, e, 'Could not update lesson.');
  }
});

router.delete('/lms/lessons/:lessonId', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadLmsLessonForStaff(req);
    res.json(await lmsLessons.deleteLesson(req.params.lessonId));
  } catch (e) {
    lmsError(res, e, 'Could not delete lesson.');
  }
});

router.put('/lms/lessons/:lessonId/students', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadLmsLessonForStaff(req);
    res.json(await lmsLessons.setLessonStudents(req.params.lessonId, (req.body && req.body.studentIds) || []));
  } catch (e) {
    lmsError(res, e, 'Could not update lesson students.');
  }
});

router.patch('/lms/lessons/:lessonId/students/:studentId', requireRole('teacher', 'admin'), lmsAssignLimiter, async (req, res) => {
  try {
    const lesson = await loadLmsLessonForStaff(req);
    const roster = await getClassRoster(lesson.classId);
    res.json(await lmsLessons.setStudentDue(req.params.lessonId, req.params.studentId, req.body || {}, roster));
  } catch (e) {
    lmsError(res, e, 'Could not change the due date.');
  }
});

router.get('/lms/lessons/:lessonId/progress', requireRole('teacher', 'admin'), async (req, res) => {
  try {
    await loadLmsLessonForStaff(req);
    res.json(await lmsLessons.progressForStaff(req.params.lessonId));
  } catch (e) {
    lmsError(res, e, 'Could not load progress.');
  }
});

router.get('/student/lms/lessons', requireRole('student'), async (req, res) => {
  try {
    res.json(await lmsLessons.listForStudent(req.session.classId, req.session.studentId));
  } catch (e) {
    lmsError(res, e, 'Could not load lessons.');
  }
});

router.get('/student/lms/lessons/:lessonId/playback', requireRole('student'), lmsPlaybackLimiter, async (req, res) => {
  try {
    res.json(await lmsLessons.playbackForStudent(req.params.lessonId, {
      studentId: String(req.session.studentId || ''),
      classId: String(req.session.classId || ''),
      studentName: String(req.session.name || '')
    }));
  } catch (e) {
    lmsError(res, e, 'Could not start playback.');
  }
});

router.post('/student/lms/lessons/:lessonId/progress', requireRole('student'), lmsProgressLimiter, async (req, res) => {
  try {
    res.json(await lmsLessons.saveProgress(req.params.lessonId, {
      studentId: String(req.session.studentId || ''),
      classId: String(req.session.classId || ''),
      studentName: String(req.session.name || '')
    }, req.body || {}));
  } catch (e) {
    lmsError(res, e, 'Could not save progress.');
  }
});

module.exports = router;
