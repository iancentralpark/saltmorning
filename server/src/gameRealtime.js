/**
 * Magic Academy live rooms over the shared socket.io server.
 * A student is "in" one room at a time (their own, a classmate's, or the plaza); avatars there are only the students
 * connected to that room right now, so an owner who is offline or visiting elsewhere is not shown at home.
 * Chat goes only to the students in the same room. Single Railway instance → presence lives in memory.
 * A teacher socket plays as the MASTER identity: any room, any class, optionally hidden (ghost).
 */
const game = require('./gameService');
const { checkChat } = require('./gameChatFilter');
const quizShow = require('./gamePlazaQuiz');
const friendDuel = require('./gameFriendDuel');

const ROOM_CAP = 12;
const PLAZA_CAP = 60;
const CHAT_GAP_MS = 1200;
const EMOTE_GAP_MS = 800;
const EMOTES = { wave: '👋', heart: '❤️', laugh: '😂', wow: '😮', dance: '💃', star: '⭐', think: '🤔', thumbs: '👍' };
const MOVE_GAP_MS = 120;
const SESSION_MIN_S = 5;
const SESSION_MAX_S = 4 * 3600;

const rooms = new Map();
const bySocket = new Map();
const openPlays = new Map();

function roomKey(ownerId) {
  return 'gameroom:' + ownerId;
}

function clamp(v, lo, hi, dflt) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
}

function spot(p) {
  return {
    x: clamp(p && p.x, 0.5, game.GRID_COLS - 0.5, game.GRID_COLS / 2),
    y: clamp(p && p.y, game.WALL_ROWS + 0.3, game.GRID_ROWS - 0.3, game.WALL_ROWS + (game.GRID_ROWS - game.WALL_ROWS) * 0.6)
  };
}

function view(m) {
  return { studentId: m.studentId, avatar: m.avatar, x: m.x, y: m.y };
}

function visibleMembers(room, exceptId) {
  return Array.from(room.values()).filter(function (x) { return !x.hidden && x.studentId !== exceptId; }).map(view);
}

function leave(io, socket) {
  const cur = bySocket.get(socket.id);
  if (!cur) return;
  bySocket.delete(socket.id);
  socket.leave(roomKey(cur.ownerId));
  const room = rooms.get(cur.ownerId);
  if (!room) return;
  const m = room.get(cur.studentId);
  if (m) {
    m.sockets.delete(socket.id);
    if (!m.sockets.size) {
      room.delete(cur.studentId);
      if (!m.hidden) io.to(roomKey(cur.ownerId)).emit('game:leave', { studentId: cur.studentId });
    }
  }
  if (!room.size) rooms.delete(cur.ownerId);
}

function memberOf(socket) {
  const cur = bySocket.get(socket.id);
  if (!cur) return null;
  const room = rooms.get(cur.ownerId);
  const m = room && room.get(cur.studentId);
  return m ? { ownerId: cur.ownerId, m: m } : null;
}

async function logChat(classId, ownerId, studentId, text, blockReason) {
  try {
    await game.db().from('game_chat_messages').insert({
      tenant_id: game.tenant(), class_id: String(classId), room_owner_id: String(ownerId), student_id: String(studentId),
      text: String(text).slice(0, 200), blocked: !!blockReason, block_reason: blockReason || null
    });
  } catch (e) {
    console.error('game chat log', e.message);
  }
}

async function logSession(studentId, classId, startedAt, endedAt) {
  const seconds = Math.min(SESSION_MAX_S, Math.round((endedAt - startedAt) / 1000));
  if (seconds < SESSION_MIN_S) return;
  try {
    await game.db().from('game_play_sessions').insert({
      tenant_id: game.tenant(), student_id: String(studentId), class_id: String(classId),
      started_at: new Date(startedAt).toISOString(), ended_at: new Date(endedAt).toISOString(), seconds: seconds
    });
  } catch (e) {
    console.error('game play session', e.message);
  }
}

let ioRef = null;

const socketsOf = new Map();

/** Reaches every open game socket of a student, in a room or not (duels keep going while someone steps away). */
function sendTo(studentId, event, payload) {
  const ids = ioRef && socketsOf.get(String(studentId));
  if (ids) ids.forEach(function (id) { ioRef.to(id).emit(event, payload); });
}

function together(a, b) {
  let ok = false;
  rooms.forEach(function (room) {
    const x = room.get(String(a));
    const y = room.get(String(b));
    if (x && y && !x.hidden && !y.hidden) ok = true;
  });
  return ok;
}

/** Same word mix as duels, at the lower of the two players' vocab grades. */
async function duelDeck(a, b, count) {
  const [sa, sb] = await Promise.all([game.vocabState(a), game.vocabState(b)]);
  const gradeOf = function (id, row) {
    const n = Number(row && row.grade_level);
    if (n > 0) return n;
    return game.isMasterId(id) ? 0 : 3;
  };
  const grades = [gradeOf(a, sa), gradeOf(b, sb)].filter(function (n) { return n > 0; });
  const grade = Math.max(1, (grades.length ? Math.min.apply(null, grades) : 3) - (grades.length > 1 ? 1 : 0));
  const questions = await require('./gameBattleService').questionDeck(grade, count);
  return { questions: questions, young: grade <= 3 };
}

friendDuel.setSender(sendTo, function (key, studentId, icon) {
  if (ioRef) ioRef.to(key).emit('game:emote', { studentId: String(studentId), emote: 'duel', icon: icon });
}, function (key, event, payload) {
  if (ioRef) ioRef.to(key).emit(event, payload);
});

/**
 * A student changed their room or look: visitors in their room reload it, and everyone sharing a room with them
 * sees the new avatar right away.
 */
async function touch(studentId) {
  if (!ioRef) return;
  const sid = String(studentId);
  game.dropAvatar(sid);
  ioRef.to(roomKey(sid)).emit('game:room', { ownerId: sid });
  const here = [];
  rooms.forEach(function (room, ownerId) { if (room.has(sid)) here.push(ownerId); });
  if (!here.length) return;
  try {
    const avatar = await game.avatarOf(sid);
    here.forEach(function (ownerId) {
      const m = rooms.get(ownerId) && rooms.get(ownerId).get(sid);
      if (!m) return;
      m.avatar = avatar;
      if (!m.hidden) ioRef.to(roomKey(ownerId)).emit('game:avatar', { studentId: sid, avatar: avatar });
    });
  } catch (e) {
    console.error('game touch', e.message);
  }
}

/** Where everyone visible is right now: { studentId: ownerId } (plaza owner = 'plaza'). */
function presence() {
  const where = {};
  rooms.forEach(function (room, ownerId) {
    room.forEach(function (m) { if (!m.hidden && !game.isMasterId(m.studentId)) where[m.studentId] = ownerId; });
  });
  return where;
}

function attach(io, socket) {
  const s = socket.session || {};
  const master = s.role === 'teacher';
  if (!master && (s.role !== 'student' || !s.studentId)) return;
  ioRef = io;
  const me = master ? game.masterIdForPersona(s.persona) : String(s.studentId);
  const myClass = master ? me : s.classId;
  if (!socketsOf.has(me)) socketsOf.set(me, new Set());
  socketsOf.get(me).add(socket.id);
  let lastChat = 0;
  let lastEmote = 0;
  let lastMove = 0;
  let playStart = 0;

  function endPlay() {
    openPlays.delete(socket.id);
    if (master || !playStart) return Promise.resolve();
    const started = playStart;
    playStart = 0;
    return logSession(me, myClass, started, Date.now());
  }

  socket.on('game:enter', async function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    try {
      const ownerId = String((payload && payload.ownerId) || me);
      const open = game.isPublicPlace(ownerId);
      const plaza = ownerId === game.PLAZA_ID;
      const tasks = [game.avatarOf(me)];
      if (!master) tasks.push(game.assertGameEnabled(myClass));
      if (!open) tasks.push(game.assertSameClass(me, myClass, ownerId));
      const avatar = (await Promise.all(tasks))[0];
      if (!socket.connected) return;
      leave(io, socket);
      const room = rooms.get(ownerId) || new Map();
      let m = room.get(me);
      if (!m && room.size >= (open ? PLAZA_CAP : ROOM_CAP) && !master) {
        return reply({ ok: false, error: open ? 'This place is packed right now. Try again soon!' : 'This room is full right now. Try again soon!' });
      }
      rooms.set(ownerId, room);
      const at = spot(payload);
      const hidden = master && !!(payload && payload.hidden);
      if (!m) {
        m = { studentId: me, avatar: avatar, x: at.x, y: at.y, sockets: new Set(), hidden: hidden };
        room.set(me, m);
        if (!hidden) socket.to(roomKey(ownerId)).emit('game:join', view(m));
      } else {
        m.avatar = avatar;
      }
      m.sockets.add(socket.id);
      bySocket.set(socket.id, { ownerId: ownerId, studentId: me });
      socket.join(roomKey(ownerId));
      if (!master && !playStart) {
        playStart = Date.now();
        openPlays.set(socket.id, endPlay);
      }
      const q = plaza ? quizShow.current() : null;
      reply({ ok: true, ownerId: ownerId, hidden: !!m.hidden, members: visibleMembers(room, me), quiz: q, duels: friendDuel.liveIn(roomKey(ownerId)) });
      if (q) socket.emit('game:quiz', q);
    } catch (e) {
      reply({ ok: false, error: e.message || 'Could not enter the room.' });
    }
  });

  socket.on('game:ghost', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    if (!master) return reply({ ok: false });
    const cur = memberOf(socket);
    if (!cur) return reply({ ok: false, error: 'Join a room first.' });
    const hidden = !!(payload && payload.hidden);
    if (cur.m.hidden !== hidden) {
      cur.m.hidden = hidden;
      if (hidden) socket.to(roomKey(cur.ownerId)).emit('game:leave', { studentId: me });
      else socket.to(roomKey(cur.ownerId)).emit('game:join', view(cur.m));
    }
    reply({ ok: true, hidden: hidden });
  });

  socket.on('game:move', function (payload) {
    const now = Date.now();
    if (now - lastMove < MOVE_GAP_MS) return;
    lastMove = now;
    const cur = memberOf(socket);
    if (!cur) return;
    const at = spot(payload);
    cur.m.x = at.x;
    cur.m.y = at.y;
    if (!cur.m.hidden) socket.to(roomKey(cur.ownerId)).emit('game:move', { studentId: me, x: at.x, y: at.y });
  });

  socket.on('game:chat', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    const cur = memberOf(socket);
    if (!cur) return reply({ ok: false, error: 'Join a room first.' });
    if (cur.m.hidden) return reply({ ok: false, error: 'Turn off ghost mode to chat.' });
    const now = Date.now();
    if (now - lastChat < CHAT_GAP_MS) return reply({ ok: false, error: 'Slow down a little!' });
    lastChat = now;
    const raw = String((payload && payload.text) || '').slice(0, 200);
    const res = master ? { ok: !!raw.trim(), text: raw.trim(), reason: 'Type a message.' } : checkChat(raw);
    if (!master) logChat(myClass, cur.ownerId, me, res.ok ? res.text : raw, res.ok ? null : res.reason);
    else if (res.ok) logChat(myClass, cur.ownerId, me, res.text, null);
    if (!res.ok) return reply({ ok: false, error: res.reason });
    io.to(roomKey(cur.ownerId)).emit('game:chat', { studentId: me, name: cur.m.avatar.name, master: master, text: res.text, at: now });
    reply({ ok: true });
  });

  socket.on('game:emote', function (payload) {
    const cur = memberOf(socket);
    const key = String((payload && payload.emote) || '');
    if (!cur || cur.m.hidden || !EMOTES[key]) return;
    const now = Date.now();
    if (now - lastEmote < EMOTE_GAP_MS) return;
    lastEmote = now;
    io.to(roomKey(cur.ownerId)).emit('game:emote', { studentId: me, emote: key, icon: EMOTES[key] });
  });

  socket.on('game:quiz:start', async function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    const cur = memberOf(socket);
    if (!master || !cur || cur.ownerId !== game.PLAZA_ID) return reply({ ok: false, error: 'Go to the plaza to host a quiz.' });
    try {
      reply(await quizShow.start(io, roomKey(game.PLAZA_ID), payload));
    } catch (e) {
      reply({ ok: false, error: e.message || 'Could not start the quiz.' });
    }
  });

  socket.on('game:quiz:stop', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    if (!master) return reply({ ok: false });
    reply(quizShow.stop());
  });

  socket.on('game:quiz:answer', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    const cur = memberOf(socket);
    if (master || !cur || cur.ownerId !== game.PLAZA_ID) return reply({ ok: false, error: 'Join the plaza to play!' });
    const room = rooms.get(game.PLAZA_ID);
    const present = room ? Array.from(room.values()).filter(function (x) { return !x.hidden && !game.isMasterId(x.studentId); }).length : 0;
    reply(quizShow.answer(me, cur.m.avatar.name, payload && payload.idx, String((payload && payload.choice) || ''), present, myClass));
  });

  let lastInvite = 0;
  socket.on('game:duel:invite', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    const cur = memberOf(socket);
    if (!cur) return reply({ ok: false, error: 'Join a room first.' });
    if (cur.m.hidden) return reply({ ok: false, error: 'Turn off ghost mode to duel.' });
    const now = Date.now();
    if (now - lastInvite < 3000) return reply({ ok: false, error: 'Wait a moment before challenging again.' });
    const room = rooms.get(cur.ownerId);
    const them = room && room.get(String((payload && payload.to) || ''));
    if (!them || them.hidden) return reply({ ok: false, error: 'They are not here anymore.' });
    lastInvite = now;
    reply(friendDuel.invite(
      { studentId: me, name: cur.m.avatar.name, avatar: cur.m.avatar },
      { studentId: them.studentId, name: them.avatar.name, avatar: them.avatar },
      roomKey(cur.ownerId),
      payload && payload.bestOf
    ));
  });

  socket.on('game:duel:cheer', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    const cur = memberOf(socket);
    if (!cur || cur.m.hidden) return reply({ ok: false, error: 'Join the room to cheer!' });
    const duelId = payload && payload.duelId;
    if (friendDuel.roomOf(duelId) !== roomKey(cur.ownerId)) return reply({ ok: false, error: 'That duel is in another room.' });
    reply(friendDuel.cheer(me, cur.m.avatar.name, duelId, payload && payload.forId, String((payload && payload.emoji) || '')));
  });

  socket.on('game:duel:reply', async function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    try {
      reply(await friendDuel.reply(me, payload && payload.inviteId, !!(payload && payload.accept), together, duelDeck));
    } catch (e) {
      reply({ ok: false, error: e.message || 'Could not start the duel.' });
    }
  });

  socket.on('game:duel:answer', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    reply(friendDuel.answer(me, payload && payload.duelId, payload && payload.idx, String((payload && payload.choice) || '')));
  });

  socket.on('game:duel:cast', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    reply(friendDuel.cast(me, payload && payload.duelId, payload && payload.idx, String((payload && payload.skill) || '')));
  });

  socket.on('game:duel:sync', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    reply({ ok: true, duel: friendDuel.stateFor(me) });
  });

  socket.on('game:duel:quit', function (payload, ack) {
    const reply = typeof ack === 'function' ? ack : function () {};
    friendDuel.forfeit(me);
    reply({ ok: true });
  });

  socket.on('game:away', function () { leave(io, socket); endPlay(); });
  socket.on('game:leave', function () { leave(io, socket); });
  socket.on('disconnect', function () {
    leave(io, socket);
    endPlay();
    const ids = socketsOf.get(me);
    if (ids) {
      ids.delete(socket.id);
      if (!ids.size) socketsOf.delete(me);
    }
  });
}

/** On shutdown (deploys): write every open play session so the minutes aren't lost. */
function flushSessions() {
  const ends = Array.from(openPlays.values());
  openPlays.clear();
  return Promise.all(ends.map(function (end) { return end(); }));
}

function announceRestart() {
  try {
    quizShow.shutdown();
    friendDuel.shutdown();
  } catch (e) {
    console.error('game restart notice', e.message);
  }
}

function notify(studentId, event, payload) {
  sendTo(String(studentId), event, payload);
}

module.exports = { attach, presence, touch, flushSessions, announceRestart, notify };
