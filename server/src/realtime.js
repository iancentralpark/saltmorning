const { Server } = require('socket.io');
const { verifyTeacherToken } = require('./teacherAuth');
const { verifyStudentToken } = require('./studentAuth');

let io = null;

function threadRoom(threadId) {
  return 'thread:' + String(threadId);
}

function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
    path: '/socket.io',
    pingTimeout: 60000,
    pingInterval: 25000
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    const teacher = verifyTeacherToken(token);
    if (teacher) {
      socket.session = teacher;
      return next();
    }
    const student = verifyStudentToken(token);
    if (student) {
      socket.session = Object.assign({ role: 'student' }, student);
      return next();
    }
    return next(new Error('Unauthorized'));
  });

  io.on('connection', (socket) => {
    const s = socket.session || {};
    if (s.role === 'teacher') {
      socket.join('role:teacher');
      socket.join('role:teacher:' + (s.persona === 'brooks' ? 'brooks' : 'mrpark'));
    } else if (s.role === 'student' && s.studentId) {
      socket.join('role:student');
      socket.join('user:student:' + s.studentId);
      if (s.classId) {
        socket.join('class:' + s.classId);
      }
    }

    require('./gameRealtime').attach(io, socket);

    socket.on('messenger:join', (threadId) => {
      if (threadId) socket.join(threadRoom(threadId));
    });
    socket.on('messenger:leave', (threadId) => {
      if (threadId) socket.leave(threadRoom(threadId));
    });
  });

  return io;
}

function emitToThread(threadId, event, payload) {
  if (!io || !threadId) return;
  io.to(threadRoom(threadId)).emit(event, payload);
}

function teacherPersonaRoom(persona) {
  return 'role:teacher:' + (persona === 'brooks' ? 'brooks' : 'mrpark');
}

function broadcastThreadsChanged(persona) {
  if (!io) return;
  io.to(teacherPersonaRoom(persona)).emit('messenger:threads-changed');
}

function notifyNewMessage(classId, studentId, message, persona) {
  if (!io) return;
  const who = persona === 'brooks' ? 'brooks' : 'mrpark';
  const threadId = String(classId) + '|' + String(studentId);
  const payload = { threadId: threadId, message: message, teacherPersona: who };
  emitToThread(threadId, 'messenger:message', payload);
  io.to('user:student:' + String(studentId)).emit('messenger:message', payload);
  io.to(teacherPersonaRoom(who)).emit('messenger:message', payload);
  broadcastThreadsChanged(who);
}

function notifyThreadRead(classId, studentId, role, persona) {
  const who = persona === 'brooks' ? 'brooks' : 'mrpark';
  const threadId = String(classId) + '|' + String(studentId);
  const payload = { threadId: threadId, role: role, teacherPersona: who };
  emitToThread(threadId, 'messenger:read', payload);
  io.to(teacherPersonaRoom(who)).emit('messenger:read', payload);
  io.to('user:student:' + String(studentId)).emit('messenger:read', payload);
  broadcastThreadsChanged(who);
}

function notifyThreadCleared(classId, studentId, persona) {
  if (!io) return;
  const who = persona === 'brooks' ? 'brooks' : 'mrpark';
  const threadId = String(classId) + '|' + String(studentId);
  const payload = {
    threadId: threadId,
    classId: String(classId),
    studentId: String(studentId),
    teacherPersona: who
  };
  emitToThread(threadId, 'messenger:thread-cleared', payload);
  io.to('user:student:' + String(studentId)).emit('messenger:thread-cleared', payload);
  io.to(teacherPersonaRoom(who)).emit('messenger:thread-cleared', payload);
  broadcastThreadsChanged(who);
}

function isRealtimeEnabled() {
  return !!io;
}

module.exports = {
  initRealtime,
  notifyNewMessage,
  notifyThreadRead,
  notifyThreadCleared,
  broadcastThreadsChanged,
  isRealtimeEnabled
};
