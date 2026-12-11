'use strict';

/**
 * Mr. Park opens Oral Debrief inside its own portal.
 * A short HMAC ticket names the Mr. Park student. This service checks that
 * the student is enrolled in Salt 정규반, then hands the existing debrief
 * page a Morning session that lives only in that frame.
 *
 * The ticket JSON is canonical: {"v":1,"sid":"...","exp":123,"asg":"..."}
 * Mr. Park must sign the same bytes with DEBRIEF_LAUNCH_SECRET.
 */

const { CLASS_LIST_SHEET, STUDENT_LIST_SHEET } = require('../config');
const { getSheetRows } = require('../sheets');
const { issueToken } = require('./authService');
const { listForStudent } = require('./debriefAssignmentService');
const {
  TICKET_TTL_MS,
  isConfigured,
  morningStudentId,
  signTicket,
  verifyTicket,
  debriefPath,
  messagePage,
  launchHtml
} = require('./debriefLaunchTicket');

const BRIDGE_CLASS_NAME = 'Salt 정규반';
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;

const FRAME_ANCESTORS = [
  "'self'",
  'https://mrpark.online',
  'https://www.mrpark.online',
  'https://mrpark-class-api-production-83d2.up.railway.app'
].join(' ');

let classCache = { at: 0, cls: undefined };

async function bridgeClass() {
  if (classCache.cls !== undefined && Date.now() - classCache.at < 60000) return classCache.cls;
  const rows = await getSheetRows(CLASS_LIST_SHEET);
  let found = null;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || '').trim() === BRIDGE_CLASS_NAME) {
      found = { classId: String(rows[i][0] || '').trim(), name: BRIDGE_CLASS_NAME };
      break;
    }
  }
  classCache = { at: Date.now(), cls: found };
  return found;
}

async function bridgeStudent(mrparkStudentId) {
  const studentId = morningStudentId(mrparkStudentId);
  if (!studentId) return null;
  const cls = await bridgeClass();
  if (!cls || !cls.classId) return null;
  const rows = await getSheetRows(STUDENT_LIST_SHEET);
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() !== studentId) continue;
    if (String(rows[i][3] || '').trim() !== 'Enrolled') return null;
    if (String(rows[i][2] || '').trim() !== cls.classId) return null;
    return {
      studentId: studentId,
      name: String(rows[i][1] || '').trim(),
      classId: cls.classId
    };
  }
  return null;
}

function publicAssignment(row) {
  return {
    id: row.id,
    title: row.title || row.bookTitle || 'Oral Debrief',
    bookTitle: row.bookTitle || '',
    bookAuthor: row.bookAuthor || '',
    dueDate: row.dueDate || '',
    status: row.status || 'assigned',
    reportReleased: !!row.reportReleased,
    oneSentenceHook: row.oneSentenceHook || ''
  };
}

async function assignmentsFor(student) {
  const data = await listForStudent(student.classId, student.studentId);
  return (data.assignments || []).map(publicAssignment);
}

async function issueDebriefSession(student) {
  return issueToken('student', student.studentId, {
    role: 'student',
    studentId: student.studentId,
    classId: student.classId,
    name: student.name,
    mustChangePassword: false,
    debriefLaunch: 1
  }, { ttlMs: SESSION_TTL_MS, staySignedIn: false });
}

function readTicket(req) {
  const header = req.get('x-debrief-ticket') || '';
  if (header) return header.trim();
  return String((req.query && req.query.ticket) || '').trim();
}

async function openLaunch(ticket) {
  if (!isConfigured()) {
    return { status: 503, html: messagePage('Oral Debrief is not available right now.') };
  }
  const claims = verifyTicket(ticket);
  if (!claims) {
    return { status: 401, html: messagePage('This link expired. Close it and open Oral Debrief again.') };
  }
  const student = await bridgeStudent(claims.sid);
  if (!student) {
    return { status: 404, html: messagePage('This student is not in Salt 정규반 yet.') };
  }
  const list = await assignmentsFor(student);
  const asg = String(claims.asg || '').trim();
  if (asg && !list.some(function(a) { return a.id === asg; })) {
    return { status: 403, html: messagePage('That book is not assigned to you.') };
  }
  if (!list.length) {
    return { status: 200, html: messagePage('No oral debrief assigned yet.') };
  }
  const token = await issueDebriefSession(student);
  const target = asg || (list.length === 1 ? list[0].id : '');
  if (target) {
    return { status: 200, html: launchHtml({ token: token, redirect: debriefPath(target) }) };
  }
  return { status: 200, html: launchHtml({ token: token, assignments: list }) };
}

async function listAssignments(ticket) {
  if (!isConfigured()) {
    return { status: 503, body: { error: 'Oral Debrief is not available right now.' } };
  }
  const claims = verifyTicket(ticket);
  if (!claims) {
    return { status: 401, body: { error: 'Launch ticket expired.' } };
  }
  const student = await bridgeStudent(claims.sid);
  if (!student) {
    return { status: 404, body: { error: 'This student is not in Salt 정규반 yet.' } };
  }
  const list = await assignmentsFor(student);
  return { status: 200, body: { assignments: list } };
}

module.exports = {
  BRIDGE_CLASS_NAME,
  FRAME_ANCESTORS,
  TICKET_TTL_MS,
  isConfigured,
  morningStudentId,
  signTicket,
  verifyTicket,
  launchHtml,
  messagePage,
  readTicket,
  openLaunch,
  listAssignments
};
