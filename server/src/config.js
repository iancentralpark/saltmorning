require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '1XNZYW16PWijfNZPe3knwLnTw5Be_x_BoCeL3G1WO7jg';
const TIMEZONE = process.env.TIMEZONE || 'Asia/Seoul';
const PORT = Number(process.env.PORT) || 8787;

const TEACHER_GATE_PASSWORD = process.env.TEACHER_GATE_PASSWORD || '';
/** Teacher portal login ID (unified Mr.Park Portal). Comma-separated aliases ok. */
const TEACHER_LOGIN_ID = String(process.env.TEACHER_LOGIN_ID || 'mrpark').trim() || 'mrpark';

function getTeacherLoginIds() {
  const fromEnv = String(process.env.TEACHER_LOGIN_ID || TEACHER_LOGIN_ID || 'mrpark');
  const ids = fromEnv.split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
  // Always accept these aliases so old muscle-memory still works.
  ['mrpark', 'teacher', 'park'].forEach(function (alias) {
    if (ids.indexOf(alias) < 0) ids.push(alias);
  });
  return ids;
}

function isTeacherLoginId(loginId) {
  const id = String(loginId || '').trim().toLowerCase();
  if (!id) return false;
  return getTeacherLoginIds().indexOf(id) >= 0;
}

/** Ms. Brooks shares MWF (C003) and 5D (C002) with Mr. Park. */
const BROOKS_LOGIN_ID = 'brooks';
const BROOKS_PASSWORD = String(process.env.BROOKS_PASSWORD || 'brooks123');
const BROOKS_CLASS_ID = 'C003';
const BROOKS_CLASS_IDS = ['C003', 'C002'];
const BROOKS_HOME = '/brooks';
const BROOKS_DISPLAY_NAME = 'Ms. Brooks';
const BROOKS_PAGE_TITLE = "Ms. Brooks's Class";

function isBrooksLogin(loginId) {
  return String(loginId || '').trim().toLowerCase() === BROOKS_LOGIN_ID;
}

module.exports = {
  SPREADSHEET_ID,
  TIMEZONE,
  PORT,
  TEACHER_GATE_PASSWORD,
  TEACHER_LOGIN_ID,
  getTeacherLoginIds,
  isTeacherLoginId,
  BROOKS_LOGIN_ID,
  BROOKS_PASSWORD,
  BROOKS_CLASS_ID,
  BROOKS_CLASS_IDS,
  BROOKS_HOME,
  BROOKS_DISPLAY_NAME,
  BROOKS_PAGE_TITLE,
  isBrooksLogin,
  DOLLAR_SHEETS: { BALANCES: 'Dollar_Balances', TRANSACTIONS: 'Dollar_Transactions' },
  TEXTBOOK_SHEETS: {
    BOOKS: 'Class_Textbooks',
    PROGRESS: 'Textbook_Progress',
    QUEUE: 'Textbook_Queue'
  },
  HOMEWORK_SHEETS: {
    MAP: 'Classroom_Map',
    LOG: 'Homework_Log',
    ITEMS: 'Homework_Items',
    COMPLETION: 'Homework_Completion'
  },
  RULES_SHEET: 'Class_Rules',
  LIBRARY_SHEET: 'Library_Books',
  ANNOUNCE_SHEET: 'Class_Announcements',
  EVENTS_SHEET: 'Class_Events',
  VIDEO_SHEET: 'Class_Video',
  CHAMBIT_DAILY_SHEET: 'Chambit_Daily',
  CHAMBIT_COMBO_SHEET: 'Chambit_Combo',
  CHAMBIT_WEEK_SHEET: 'Chambit_WeekAwards',
  LUCKY_DRAW_SHEET: 'Lucky_Draw_Tickets',
  LUCKY_DRAW_TIERS_SHEET: 'Lucky_Draw_Tiers',
  LUCKY_DRAW_PRIZES_SHEET: 'Lucky_Draw_Prizes',
  LUCKY_DRAW_TRANSFERS_SHEET: 'Lucky_Draw_Transfers',
  MANUAL_PENDING_SHEET: 'Homework_Manual_Pending',
  CLASS_LIST_SHEET: 'Class_List',
  STUDENT_LIST_SHEET: 'Student_List',
  STUDENT_WITHDRAWN_SHEET: 'Student_Withdrawn',
  STUDENT_LEAVE_SHEET: 'Student_Leave',
  STUDENT_PLANNED_ATTENDANCE_SHEET: 'Student_Planned_Attendance',
  ATTENDANCE_SHEET: 'Attendance_Data',
  MAKEUP_SHEET: 'Makeup_Lessons',
  MESSAGES_SHEET: 'Student_Messages',
  CLASS_LOG_SPREADSHEET_ID: process.env.CLASS_LOG_SPREADSHEET_ID ||
    '1kUbo820pEzNThBmIQmwVi5MCd1O888y1rtuxz2IH4H4',
  CLASS_LOG_TAB_BY_CLASS_ID: {
    C002: { tab: '5Days', layout: 'combined', label: '5Days' },
    C003: { tab: ' MWF 3:20 ', layout: 'combined', label: 'MWF' },
    C005: { tab: 'MW 5:30 ', layout: 'split', label: 'MW', nameRowLabel: '이름' },
    C004: { tab: 'TTH 4:10', layout: 'split', label: 'TTH', nameRowLabel: '이름' }
  },
  DEFAULT_YOUTUBE_VIDEO_ID: 'gmqG2h84_Cs',
  KR_HOLIDAY_CALENDAR_ID: 'ko.south_korea#holiday@group.v.calendar.google.com',
  LUCKY_DRAW_PURCHASE_COST: 3,
  LUCKY_STUDENT_SPIN_DAILY_LIMIT: 2,
  STAMP_BOARD_SHEET: 'Stamp_Board',
  STAMPS_PER_DOLLAR: 5,
  STAMPS_PER_COLUMN_MAX: 100,
  ENGLISH_BUDDY_HISTORY_SHEET: 'English_Buddy_History',
  ENGLISH_BUDDY_HISTORY_DAYS: 7,
  ENGLISH_BUDDY_HISTORY_MAX: 200,
  CACHE_SEC: { SIDEBAR: 600, HOLIDAY: 21600, CLASSES: 600 }
};
