const { DOLLAR_SHEETS } = require('./config');
const { getSheetRows, updateRange, appendRows, invalidateSheetRowsCache } = require('./sheets');
const { invalidateWorkCache } = require('./workCacheService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

function roundDollars(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function afterDollarWrite(classId) {
  if (classId) invalidateWorkCache(classId);
  invalidateSheetRowsCache(DOLLAR_SHEETS.BALANCES);
  invalidateSheetRowsCache(DOLLAR_SHEETS.TRANSACTIONS);
}

async function getStudentDollarBalance(studentId) {
  studentId = String(studentId);
  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const { data, error } = await db.from('dollar_balances')
      .select('balance')
      .eq('student_id', studentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return roundDollars(data?.balance);
  }
  const data = await getSheetRows(DOLLAR_SHEETS.BALANCES);
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === studentId) {
      return roundDollars(data[i][1]);
    }
  }
  return 0;
}

async function applyDollarAdjustment(classId, studentId, amount, reason) {
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt === 0) {
    throw new Error('Enter a valid dollar adjustment (cannot be 0).');
  }

  studentId = String(studentId);
  classId = String(classId);
  const r = (reason && String(reason).trim()) ? String(reason).trim() : 'manual-adjust';

  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const current = await getStudentDollarBalance(studentId);
    const newBalance = roundDollars(current + amt);
    const { error: balErr } = await db.from('dollar_balances').upsert({
      student_id: studentId,
      balance: newBalance
    }, { onConflict: 'student_id' });
    if (balErr) throw new Error(balErr.message);
    const { error: txErr } = await db.from('dollar_transactions').insert({
      created_at: new Date().toISOString(),
      class_id: classId,
      student_id: studentId,
      amount: amt,
      new_balance: newBalance,
      reason: r
    });
    if (txErr) throw new Error(txErr.message);
    afterDollarWrite(classId);
    return { studentId, newBalance };
  }

  const data = await getSheetRows(DOLLAR_SHEETS.BALANCES);
  let foundRow = -1;
  let current = 0;

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === studentId) {
      foundRow = i + 1;
      current = Number(data[i][1]) || 0;
      break;
    }
  }

  const newBalance = roundDollars(current + amt);
  if (foundRow !== -1) {
    await updateRange(DOLLAR_SHEETS.BALANCES, `B${foundRow}`, [[newBalance]]);
  } else {
    await appendRows(DOLLAR_SHEETS.BALANCES, [[studentId, newBalance]]);
  }

  await appendRows(DOLLAR_SHEETS.TRANSACTIONS, [[new Date().toISOString(), classId, studentId, amt, newBalance, r]]);
  afterDollarWrite(classId);
  return { studentId, newBalance };
}

async function applyDollarAdjustmentsBatch(classId, adjustments, reason) {
  const list = (Array.isArray(adjustments) ? adjustments : []).filter(function(adj) {
    const amt = Number(adj && adj.amount);
    return adj && adj.studentId && Number.isFinite(amt) && amt !== 0;
  });
  if (!list.length) return [];

  classId = String(classId);
  const r = (reason && String(reason).trim()) ? String(reason).trim() : 'manual-adjust';

  if (isSupabaseEnabled()) {
    const db = getSupabase();
    const ids = list.map(function(adj) { return String(adj.studentId); });
    const { data: balances, error: balReadErr } = await db.from('dollar_balances')
      .select('student_id, balance')
      .in('student_id', ids);
    if (balReadErr) throw new Error(balReadErr.message);

    const balanceMap = {};
    (balances || []).forEach(function(row) {
      balanceMap[String(row.student_id)] = roundDollars(row.balance);
    });

    const upserts = [];
    const txs = [];
    const results = [];
    const now = new Date().toISOString();

    list.forEach(function(adj) {
      const sid = String(adj.studentId);
      const amt = Number(adj.amount);
      const current = balanceMap[sid] || 0;
      const newBalance = roundDollars(current + amt);
      balanceMap[sid] = newBalance;
      upserts.push({ student_id: sid, balance: newBalance });
      txs.push({
        created_at: now,
        class_id: classId,
        student_id: sid,
        amount: amt,
        new_balance: newBalance,
        reason: r
      });
      results.push({ studentId: sid, newBalance: newBalance });
    });

    const { error: upErr } = await db.from('dollar_balances').upsert(upserts, { onConflict: 'student_id' });
    if (upErr) throw new Error(upErr.message);
    const { error: txErr } = await db.from('dollar_transactions').insert(txs);
    if (txErr) throw new Error(txErr.message);
    afterDollarWrite(classId);
    return results;
  }

  const results = [];
  for (let i = 0; i < list.length; i++) {
    const adj = list[i];
    results.push(await applyDollarAdjustment(classId, adj.studentId, adj.amount, r));
  }
  return results;
}

function clampTxLimit(limit) {
  const n = Number(limit);
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.min(Math.max(Math.floor(n), 1), 500);
}

async function attachStudentNames(transactions) {
  const list = Array.isArray(transactions) ? transactions : [];
  if (!list.length || !isSupabaseEnabled()) return list;
  const ids = [];
  const seen = {};
  list.forEach(function(tx) {
    const sid = String(tx.studentId || '');
    if (!sid || seen[sid]) return;
    seen[sid] = true;
    ids.push(sid);
  });
  if (!ids.length) return list;

  const db = getSupabase();
  const { data, error } = await db.from('students').select('id, name').in('id', ids);
  if (error) throw new Error(error.message);
  const nameMap = {};
  (data || []).forEach(function(row) {
    nameMap[String(row.id)] = String(row.name || '');
  });
  return list.map(function(tx) {
    const sid = String(tx.studentId || '');
    return Object.assign({}, tx, {
      studentName: nameMap[sid] || tx.studentName || ''
    });
  });
}

/**
 * Newest-first dollar transaction log for teacher review.
 * Filter by class and/or student. Sheet fallback uses Dollar_Transactions.
 */
async function listDollarTransactions(options) {
  options = options || {};
  const classId = options.classId ? String(options.classId) : '';
  const studentId = options.studentId ? String(options.studentId) : '';
  const limit = clampTxLimit(options.limit);

  if (isSupabaseEnabled()) {
    const db = getSupabase();
    let q = db
      .from('dollar_transactions')
      .select('id, created_at, class_id, student_id, amount, new_balance, reason')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (classId) q = q.eq('class_id', classId);
    if (studentId) q = q.eq('student_id', studentId);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const transactions = (data || []).map(function(row) {
      return {
        id: row.id != null ? Number(row.id) : null,
        at: row.created_at ? new Date(row.created_at).toISOString() : '',
        classId: row.class_id || '',
        studentId: String(row.student_id || ''),
        amount: Number(row.amount) || 0,
        newBalance: Number(row.new_balance) || 0,
        reason: String(row.reason || '')
      };
    });
    return {
      classId: classId || null,
      studentId: studentId || null,
      transactions: await attachStudentNames(transactions)
    };
  }

  const rows = await getSheetRows(DOLLAR_SHEETS.TRANSACTIONS);
  const matched = [];
  for (let i = rows.length - 1; i >= 1 && matched.length < limit; i--) {
    const row = rows[i] || [];
    const rowClassId = String(row[1] || '');
    const rowStudentId = String(row[2] || '');
    if (classId && rowClassId !== classId) continue;
    if (studentId && rowStudentId !== studentId) continue;
    matched.push({
      id: null,
      at: String(row[0] || ''),
      classId: rowClassId,
      studentId: rowStudentId,
      amount: Number(row[3]) || 0,
      newBalance: Number(row[4]) || 0,
      reason: String(row[5] || ''),
      studentName: ''
    });
  }
  return {
    classId: classId || null,
    studentId: studentId || null,
    transactions: matched
  };
}

module.exports = {
  getStudentDollarBalance,
  applyDollarAdjustment,
  applyDollarAdjustmentsBatch,
  afterDollarWrite,
  listDollarTransactions
};
