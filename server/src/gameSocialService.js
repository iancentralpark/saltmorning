/**
 * Magic Academy visiting: room guestbook (one sticker + optional short note per room per day) and the small hero XP
 * rewards for visiting, signing and liking classmates' rooms. XP only — never dollars.
 */
const game = require('./gameService');
const quests = require('./gameQuestService');
const { checkChat } = require('./gameChatFilter');

const STICKERS = ['🌟', '💖', '🎉', '🍪', '🌈', '🐾', '👍', '😂'];
const NOTE_MAX = 40;
const SIGN_XP = 3;
const SIGN_XP_PER_DAY = 3;
const LIKE_XP = 1;
const LIKE_XP_PER_DAY = 3;
const OWNER_XP = 1;
const OWNER_XP_PER_DAY = 10;
const LIST_MAX = 30;

const db = game.db;
const tenant = game.tenant;
const err = game.err;

function isMaster(id) {
  return game.isMasterId(id);
}

async function countToday(table, column, id) {
  const { count, error } = await db().from(table).select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenant()).eq(column, String(id)).eq('day', game.todayStr());
  if (error) throw new Error(error.message);
  return Number(count) || 0;
}

/** Owners earn a little XP each time someone signs or likes their room, up to a daily cap. */
async function rewardOwner(ownerId) {
  if (isMaster(ownerId)) return;
  const [signs, likes] = await Promise.all([
    countToday('game_guestbook', 'owner_id', ownerId),
    countToday('game_room_likes', 'owner_id', ownerId)
  ]);
  if (signs + likes <= OWNER_XP_PER_DAY) await quests.addXp(String(ownerId), OWNER_XP);
}

async function namesOf(ids) {
  const real = ids.filter(function (id) { return !isMaster(id); });
  const map = {};
  if (real.length) {
    const { data, error } = await db().from('students').select('id, name').in('id', real);
    if (error) throw new Error(error.message);
    (data || []).forEach(function (s) { map[s.id] = s.name; });
  }
  ids.forEach(function (id) { if (isMaster(id)) map[id] = game.masterName(id); });
  return map;
}

async function getGuestbook(viewerId, viewerClassId, ownerId) {
  await game.assertSameClass(viewerId, viewerClassId, ownerId);
  const { data, error } = await db().from('game_guestbook').select('id, visitor_id, sticker, note, day, created_at')
    .eq('tenant_id', tenant()).eq('owner_id', String(ownerId)).order('created_at', { ascending: false }).limit(LIST_MAX);
  if (error) throw new Error(error.message);
  const rows = data || [];
  const names = await namesOf(Array.from(new Set(rows.map(function (r) { return r.visitor_id; }))));
  const today = game.todayStr();
  const mine = String(viewerId) === String(ownerId);
  const signedToday = !mine && rows.some(function (r) {
    return r.visitor_id === String(viewerId) && r.day === today;
  });
  return {
    ownerId: String(ownerId),
    isMine: mine,
    canSign: !mine && !signedToday,
    stickers: STICKERS,
    noteMax: NOTE_MAX,
    entries: rows.map(function (r) {
      return { id: r.id, visitorId: r.visitor_id, name: names[r.visitor_id] || r.visitor_id, master: isMaster(r.visitor_id),
        sticker: r.sticker, note: r.note, at: r.created_at };
    })
  };
}

async function signGuestbook(viewerId, viewerClassId, ownerId, sticker, note) {
  const vid = String(viewerId);
  if (vid === String(ownerId)) throw err('You can\'t sign your own guestbook!', 'OWN_ROOM');
  await game.assertSameClass(vid, viewerClassId, ownerId);
  if (STICKERS.indexOf(sticker) < 0) throw err('Pick a sticker first!', 'BAD_STICKER');
  let text = String(note || '').trim().slice(0, NOTE_MAX);
  if (text && !isMaster(vid)) {
    const res = checkChat(text);
    if (!res.ok) throw err(res.reason || 'Please write something kind!', 'NOTE_BLOCKED');
    text = res.text;
  }
  const { error } = await db().from('game_guestbook').insert({
    tenant_id: tenant(), owner_id: String(ownerId), visitor_id: vid, sticker: sticker, note: text || null, day: game.todayStr()
  });
  if (error) {
    if (error.code === '23505') throw err('You already signed this guestbook today!', 'ALREADY_SIGNED');
    throw new Error(error.message);
  }
  let xp = 0;
  if (!isMaster(vid) && (await countToday('game_guestbook', 'visitor_id', vid)) <= SIGN_XP_PER_DAY) {
    await quests.addXp(vid, SIGN_XP);
    xp = SIGN_XP;
  }
  await rewardOwner(ownerId).catch(function (e) { console.error('guestbook owner xp', e.message); });
  return Object.assign(await getGuestbook(vid, viewerClassId, ownerId), { xp: xp });
}

async function likeRoom(viewerId, viewerClassId, ownerId) {
  const res = await game.likeRoom(viewerId, viewerClassId, ownerId);
  let xp = 0;
  if (!res.already) {
    if (!isMaster(viewerId) && (await countToday('game_room_likes', 'liker_id', viewerId)) <= LIKE_XP_PER_DAY) {
      await quests.addXp(String(viewerId), LIKE_XP);
      xp = LIKE_XP;
    }
    await rewardOwner(ownerId).catch(function (e) { console.error('like owner xp', e.message); });
  }
  return Object.assign(res, { xp: xp });
}

/** Unread count for the owner's guestbook button: entries newer than `since` (ISO). */
async function guestbookNew(ownerId, since) {
  let q = db().from('game_guestbook').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenant()).eq('owner_id', String(ownerId));
  if (since && !isNaN(Date.parse(since))) q = q.gt('created_at', new Date(since).toISOString());
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return { count: Number(count) || 0 };
}

async function linkOf(fromId, toId) {
  const { data, error } = await db().from('game_friendships').select('from_id, to_id, status')
    .eq('tenant_id', tenant()).eq('from_id', String(fromId)).eq('to_id', String(toId)).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function areFriends(a, b) {
  const [ab, ba] = await Promise.all([linkOf(a, b), linkOf(b, a)]);
  return !!((ab && ab.status === 'accepted') || (ba && ba.status === 'accepted'));
}

async function friendStatus(me, otherId) {
  const [ab, ba] = await Promise.all([linkOf(me, otherId), linkOf(otherId, me)]);
  if ((ab && ab.status === 'accepted') || (ba && ba.status === 'accepted')) return 'friends';
  if (ba && ba.status === 'pending') return 'incoming';
  if (ab && ab.status === 'pending') return 'outgoing';
  return 'none';
}

/** Add someone you are standing with in a shared place. Classmates are already on the friends list. */
async function requestFriend(me, myClassId, otherId) {
  const vid = String(me);
  const oid = String(otherId || '');
  if (!oid || oid === vid) throw err('Pick someone else!', 'SELF');
  if (isMaster(oid) || isMaster(vid)) throw err('Your teacher is already here!', 'TEACHER');
  const other = await game.studentRow(oid);
  if (!other || other.status !== 'Enrolled') throw err('That student is not here.', 'NOT_FOUND', 404);
  if (String(other.class_id) === String(myClassId)) throw err('You\'re already classmates — find them in Friends!', 'CLASSMATE');
  const where = require('./gameRealtime').presence();
  if (!where[vid] || where[vid] !== where[oid] || !game.isPublicPlace(where[vid])) {
    throw err('Meet them in the plaza first, then tap them to add a friend.', 'NOT_TOGETHER');
  }
  const status = await friendStatus(vid, oid);
  if (status === 'friends' || status === 'outgoing') return { ok: true, status: status };
  if (status === 'incoming') return acceptFriend(vid, oid);
  const { error } = await db().from('game_friendships').insert({
    tenant_id: tenant(), from_id: vid, to_id: oid, status: 'pending'
  });
  if (error && error.code !== '23505') throw new Error(error.message);
  const mine = await game.studentRow(vid);
  require('./gameRealtime').notify(oid, 'game:friend', { fromId: vid, name: mine ? mine.name : 'A student' });
  return { ok: true, status: 'outgoing' };
}

async function replyFriend(me, otherId, accept) {
  if (!accept) {
    await db().from('game_friendships').delete()
      .eq('tenant_id', tenant()).eq('from_id', String(otherId)).eq('to_id', String(me)).eq('status', 'pending');
    return { ok: true, status: 'none' };
  }
  return acceptFriend(me, otherId);
}

async function acceptFriend(me, otherId) {
  const vid = String(me);
  const oid = String(otherId);
  const incoming = await linkOf(oid, vid);
  if (!incoming || incoming.status !== 'pending') {
    if (await areFriends(vid, oid)) return { ok: true, status: 'friends' };
    throw err('That friend request is gone.', 'NO_REQUEST');
  }
  const { error } = await db().from('game_friendships').update({ status: 'accepted' })
    .eq('tenant_id', tenant()).eq('from_id', oid).eq('to_id', vid);
  if (error) throw new Error(error.message);
  const mine = await game.studentRow(vid);
  require('./gameRealtime').notify(oid, 'game:friend', { fromId: vid, name: mine ? mine.name : 'A student', accepted: true });
  return { ok: true, status: 'friends' };
}

async function listFriends(studentId) {
  const me = String(studentId);
  const [out, inn] = await Promise.all([
    db().from('game_friendships').select('to_id, status').eq('tenant_id', tenant()).eq('from_id', me),
    db().from('game_friendships').select('from_id, status').eq('tenant_id', tenant()).eq('to_id', me)
  ]);
  if (out.error) throw new Error(out.error.message);
  if (inn.error) throw new Error(inn.error.message);
  const accepted = {};
  (out.data || []).forEach(function (r) { if (r.status === 'accepted') accepted[r.to_id] = true; });
  const incomingIds = [];
  (inn.data || []).forEach(function (r) {
    if (r.status === 'accepted') accepted[r.from_id] = true;
    else if (r.status === 'pending') incomingIds.push(r.from_id);
  });
  const ids = Array.from(new Set(Object.keys(accepted).concat(incomingIds)));
  if (!ids.length) return { friends: [], incoming: [] };
  const [{ data: students, error: sErr }, { data: profiles, error: pErr }] = await Promise.all([
    db().from('students').select('id, name, status').in('id', ids),
    db().from('game_profiles').select('student_id, character_id').eq('tenant_id', tenant()).in('student_id', ids)
  ]);
  if (sErr) throw new Error(sErr.message);
  if (pErr) throw new Error(pErr.message);
  const byStu = {};
  (students || []).forEach(function (s) { byStu[s.id] = s; });
  const byProf = {};
  (profiles || []).forEach(function (p) { byProf[p.student_id] = p; });
  const where = require('./gameRealtime').presence();
  const card = function (id) {
    const s = byStu[id];
    if (!s || s.status !== 'Enrolled') return null;
    const at = where[id] || null;
    return {
      studentId: id, name: s.name, characterId: game.heroFor(byProf[id], id), hasRoom: !!byProf[id],
      online: !!at, at: at, atName: (game.PUBLIC_PLACES[at] && game.PUBLIC_PLACES[at].name) || null
    };
  };
  return {
    friends: Object.keys(accepted).map(card).filter(Boolean),
    incoming: incomingIds.map(card).filter(Boolean)
  };
}

module.exports = {
  STICKERS, getGuestbook, signGuestbook, likeRoom, guestbookNew,
  areFriends, friendStatus, requestFriend, replyFriend, listFriends
};
