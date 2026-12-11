/** Saves quiz show / friendly duel results per player for the teacher's logs (never blocks the game). */
const game = require('./gameService');

async function record(kind, rows) {
  const list = (rows || []).filter(function (r) { return r && r.studentId && r.studentId !== game.MASTER_ID; });
  if (!list.length) return;
  const { error } = await game.db().from('game_activity_log').insert(list.map(function (r) {
    return {
      tenant_id: game.tenant(), student_id: String(r.studentId), kind: kind, points: r.points || 0, correct: r.correct || 0,
      total: r.total || 0, won: r.won == null ? null : !!r.won, xp: r.xp || 0, meta: r.meta || null
    };
  }));
  if (error) require('./gameErrorLog').record('activity log ' + kind, error);
}

module.exports = { record };
