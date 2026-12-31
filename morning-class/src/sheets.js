const { google } = require('googleapis');
const { SPREADSHEET_ID } = require('./config');
const { getServiceAccountAuthOptions } = require('./googleCredentials');

let sheetsApi = null;
let sheetIdCache = null;
const sheetRowsCache = new Map();
const inFlightRows = new Map();
const knownSheets = new Set();
const CACHE_SEC = 600;
const META_CACHE_SEC = 600;

let metaCache = null;
let metaExpires = 0;
let metaInFlight = null;

function invalidateSheetRowsCache(sheetName) {
  if (sheetName) sheetRowsCache.delete(sheetName);
  else sheetRowsCache.clear();
}

function invalidateSheetIdCache() {
  sheetIdCache = null;
  metaCache = null;
  metaExpires = 0;
}

function isQuotaError(err) {
  const msg = String((err && err.message) || err || '');
  return err && (err.code === 429 || /quota exceeded/i.test(msg));
}

async function withRetry(fn, retries) {
  const max = retries == null ? 5 : retries;
  let lastErr;
  for (let attempt = 0; attempt < max; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isQuotaError(err) || attempt >= max - 1) throw err;
      // Longer backoff for Sheets read-quota bursts (login walks several sheets).
      await new Promise((r) => setTimeout(r, 1500 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

async function getSheetsApi() {
  if (sheetsApi) return sheetsApi;
  const authOpts = getServiceAccountAuthOptions(['https://www.googleapis.com/auth/spreadsheets']);
  if (!authOpts) throw new Error('Google credentials not configured');
  const auth = new google.auth.GoogleAuth(authOpts);
  sheetsApi = google.sheets({ version: 'v4', auth });
  return sheetsApi;
}

async function getSpreadsheetMeta(force) {
  if (!force && metaCache && Date.now() < metaExpires) return metaCache;
  if (metaInFlight) return metaInFlight;
  metaInFlight = (async () => {
    try {
      const sheets = await getSheetsApi();
      const res = await withRetry(() => sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID }));
      metaCache = res.data;
      metaExpires = Date.now() + META_CACHE_SEC * 1000;
      for (const sh of metaCache.sheets || []) {
        knownSheets.add(sh.properties.title);
      }
      return metaCache;
    } finally {
      metaInFlight = null;
    }
  })();
  return metaInFlight;
}

/**
 * When Railway Postgres roster/sheets store is ready, do not call Google Sheets
 * unless SHEETS_FALLBACK=true or options.forceGoogle (backfill scripts only).
 */
function sheetsFallbackEnabled() {
  return String(process.env.SHEETS_FALLBACK || '').trim().toLowerCase() === 'true';
}

function isGoogleFallbackBlocked(options) {
  if (options && options.forceGoogle) return false;
  if (sheetsFallbackEnabled()) return false;
  try {
    const { isOpsDbEnabled } = require('./db/pool');
    // Production login must never read the stale Google roster. Those sheet
    // passwords drift as soon as anyone changes a password in Postgres.
    if (isOpsDbEnabled()) return true;
  } catch (_) { /* fall through */ }
  try {
    const { isOpsSheetsStoreReady, isOpsRosterReady } = require('./db/boot');
    return !!(isOpsSheetsStoreReady() || isOpsRosterReady());
  } catch (_) {
    return false;
  }
}

function googleFallbackDisabledError(sheetName) {
  return new Error(
    'School directory is unavailable right now. Please try again in a moment. Sheet: ' + sheetName
  );
}

async function waitForOpsStore(options) {
  if (options && options.forceGoogle) return;
  try {
    const { isOpsDbEnabled } = require('./db/pool');
    if (!isOpsDbEnabled()) return;
    await require('./db/boot').ensureOpsDbStarted();
  } catch (_) { /* readiness is checked by the caller */ }
}

async function ensureSheet(sheetName, headers) {
  await waitForOpsStore();
  // Roster + generic store sheets are virtualized in Postgres — skip Google create.
  if (shouldUseRosterBridge(sheetName)) return;
  if (await shouldUseSheetsStoreAsync(sheetName)) {
    const { ensureTab } = require('./db/sheetStore');
    await ensureTab(sheetName, headers || []);
    return;
  }
  if (isGoogleFallbackBlocked()) {
    try {
      const { isOpsSheetsStoreReady } = require('./db/boot');
      if (isOpsSheetsStoreReady()) {
        const { ensureTab } = require('./db/sheetStore');
        await ensureTab(sheetName, headers || []);
        return;
      }
    } catch (_) { /* fall through to error */ }
    throw googleFallbackDisabledError(sheetName);
  }
  if (knownSheets.has(sheetName)) return;
  const meta = await getSpreadsheetMeta();
  const existing = new Set((meta.sheets || []).map((s) => s.properties.title));
  if (existing.has(sheetName)) {
    knownSheets.add(sheetName);
    return;
  }
  const sheets = await getSheetsApi();
  await withRetry(() => sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: sheetName } } }] }
  }));
  invalidateSheetIdCache();
  knownSheets.add(sheetName);
  if (headers && headers.length) {
    await appendRows(sheetName, [headers]);
  }
}

async function getSheetIdMap() {
  if (sheetIdCache) return sheetIdCache;
  const meta = await getSpreadsheetMeta();
  sheetIdCache = {};
  for (const sh of meta.sheets || []) {
    sheetIdCache[sh.properties.title] = sh.properties.sheetId;
  }
  return sheetIdCache;
}

function sheetRange(sheetName, a1) {
  const safe = sheetName.replace(/'/g, "''");
  return a1 ? `'${safe}'!${a1}` : `'${safe}'`;
}

async function fetchSheetRows(sheetName) {
  const sheets = await getSheetsApi();
  const res = await withRetry(() => sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: sheetRange(sheetName),
    valueRenderOption: 'FORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING'
  }));
  return res.data.values || [[]];
}

function shouldUseRosterBridge(sheetName, options) {
  if (options && options.forceGoogle) return false;
  try {
    const { isOpsRosterReady } = require('./db/boot');
    const { isRosterSheet } = require('./db/rosterBridge');
    return !!(isOpsRosterReady() && isRosterSheet(sheetName));
  } catch (_) {
    return false;
  }
}

function shouldUseSheetsStore(sheetName, options) {
  if (options && options.forceGoogle) return false;
  if (shouldUseRosterBridge(sheetName, options)) return false;
  try {
    const { isOpsSheetsStoreReady } = require('./db/boot');
    if (!isOpsSheetsStoreReady()) return false;
    const { isSheetStoreSheet } = require('./db/sheetCatalog');
    if (isSheetStoreSheet(sheetName)) return true;
    // Also serve any tab already materialized in Postgres (created after backfill).
    // Sync check unavailable — treat catalog miss as store if ready and name looks like a sheet.
    return false;
  } catch (_) {
    return false;
  }
}

async function shouldUseSheetsStoreAsync(sheetName, options) {
  if (shouldUseSheetsStore(sheetName, options)) return true;
  if (options && options.forceGoogle) return false;
  if (shouldUseRosterBridge(sheetName, options)) return false;
  try {
    const { isOpsSheetsStoreReady } = require('./db/boot');
    if (!isOpsSheetsStoreReady()) return false;
    const { hasStoredSheet } = require('./db/sheetStore');
    return await hasStoredSheet(sheetName);
  } catch (_) {
    return false;
  }
}

async function getSheetRows(sheetName, options) {
  await waitForOpsStore(options);
  if (shouldUseRosterBridge(sheetName, options)) {
    const { readSheet } = require('./db/rosterBridge');
    return readSheet(sheetName);
  }
  if (await shouldUseSheetsStoreAsync(sheetName, options)) {
    const { readSheet } = require('./db/sheetStore');
    return readSheet(sheetName);
  }
  if (isGoogleFallbackBlocked(options)) {
    throw googleFallbackDisabledError(sheetName);
  }

  const skipCache = options && (options.skipCache || options.skipCache);
  if (!skipCache) {
    const cached = sheetRowsCache.get(sheetName);
    if (cached && Date.now() < cached.expires) return cached.data;

    const pending = inFlightRows.get(sheetName);
    if (pending) return pending;
  }

  const task = (async () => {
    try {
      const data = await fetchSheetRows(sheetName);
      if (!skipCache) {
        sheetRowsCache.set(sheetName, { data, expires: Date.now() + CACHE_SEC * 1000 });
      }
      return data;
    } catch (err) {
      if (isQuotaError(err)) {
        const stale = sheetRowsCache.get(sheetName);
        if (stale && stale.data) return stale.data;
      }
      throw err;
    }
  })();

  if (!skipCache) {
    inFlightRows.set(sheetName, task);
    try {
      return await task;
    } finally {
      inFlightRows.delete(sheetName);
    }
  }
  return task;
}

/** Serialize all Sheets writes to reduce quota bursts / races (single process). */
let writeChain = Promise.resolve();
function enqueueWrite(fn) {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => {});
  return run;
}

async function updateRange(sheetName, a1, values) {
  await waitForOpsStore();
  if (shouldUseRosterBridge(sheetName)) {
    const { writeRange } = require('./db/rosterBridge');
    return writeRange(sheetName, a1, values || []);
  }
  if (await shouldUseSheetsStoreAsync(sheetName)) {
    const { writeRange } = require('./db/sheetStore');
    return writeRange(sheetName, a1, values || []);
  }
  if (isGoogleFallbackBlocked()) {
    throw googleFallbackDisabledError(sheetName);
  }
  return enqueueWrite(async () => {
    const sheets = await getSheetsApi();
    await withRetry(() => sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: sheetRange(sheetName, a1),
      valueInputOption: 'RAW',
      requestBody: { values }
    }));
    invalidateSheetRowsCache(sheetName);
  });
}

async function appendRows(sheetName, rows) {
  await waitForOpsStore();
  if (shouldUseRosterBridge(sheetName)) {
    const { appendSheetRows } = require('./db/rosterBridge');
    return appendSheetRows(sheetName, rows || []);
  }
  if (await shouldUseSheetsStoreAsync(sheetName)) {
    const { appendSheetRows } = require('./db/sheetStore');
    return appendSheetRows(sheetName, rows || []);
  }
  if (isGoogleFallbackBlocked()) {
    throw googleFallbackDisabledError(sheetName);
  }
  return enqueueWrite(async () => {
    const sheets = await getSheetsApi();
    await withRetry(() => sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: sheetRange(sheetName, 'A1'),
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: rows }
    }));
    invalidateSheetRowsCache(sheetName);
  });
}

async function batchUpdateRanges(updates) {
  if (!updates || !updates.length) return;
  await waitForOpsStore();
  const rosterUpdates = [];
  const storeUpdates = [];
  const sheetUpdates = [];
  for (const u of updates) {
    if (shouldUseRosterBridge(u.sheetName)) rosterUpdates.push(u);
    else if (await shouldUseSheetsStoreAsync(u.sheetName)) storeUpdates.push(u);
    else if (isGoogleFallbackBlocked()) {
      throw googleFallbackDisabledError(u.sheetName);
    } else sheetUpdates.push(u);
  }
  for (const u of rosterUpdates) {
    const { writeRange } = require('./db/rosterBridge');
    await writeRange(u.sheetName, u.a1, u.values || []);
  }
  for (const u of storeUpdates) {
    const { writeRange } = require('./db/sheetStore');
    await writeRange(u.sheetName, u.a1, u.values || []);
  }
  if (!sheetUpdates.length) return;
  return enqueueWrite(async () => {
    const sheets = await getSheetsApi();
    const touched = new Set();
    await withRetry(() => sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: {
        valueInputOption: 'RAW',
        data: sheetUpdates.map((u) => ({
          range: sheetRange(u.sheetName, u.a1),
          values: u.values
        }))
      }
    }));
    sheetUpdates.forEach((u) => touched.add(u.sheetName));
    touched.forEach((name) => invalidateSheetRowsCache(name));
  });
}

/**
 * Set a login password by account id. Row-number writes can land on the
 * wrong person after the Postgres roster is re-read in id order.
 */
async function setAccountPassword(sheetName, accountId, password, options) {
  options = options || {};
  await waitForOpsStore();
  accountId = String(accountId || '').trim();
  password = String(password || '').trim();
  if (!accountId) throw new Error('Account id required.');
  if (!password) throw new Error('Password required.');

  if (shouldUseRosterBridge(sheetName)) {
    const { setLoginPassword } = require('./db/rosterBridge');
    return setLoginPassword(sheetName, accountId, password);
  }
  if (await shouldUseSheetsStoreAsync(sheetName)) {
    const { setPasswordByAccountId } = require('./db/sheetStore');
    return setPasswordByAccountId(
      sheetName,
      accountId,
      options.idCol,
      options.passwordCol,
      password
    );
  }
  if (isGoogleFallbackBlocked()) {
    throw googleFallbackDisabledError(sheetName);
  }

  const rows = await getSheetRows(sheetName, { skipCache: true });
  let rowIndex = -1;
  const idCol = Number(options.idCol);
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][idCol] || '').trim() === accountId) {
      rowIndex = i;
      break;
    }
  }
  if (rowIndex < 0) throw new Error('Account not found.');
  const a1Col = String(options.a1Col || '').trim();
  if (!a1Col) throw new Error('Password column is required.');
  await updateRange(sheetName, a1Col + (rowIndex + 1), [[password]]);
  return true;
}

/** Delete 1-based sheet rows (highest index first). */
async function deleteRows(sheetName, rowIndices1Based) {
  await waitForOpsStore();
  if (shouldUseRosterBridge(sheetName)) {
    const { deleteSheetRows } = require('./db/rosterBridge');
    return deleteSheetRows(sheetName, rowIndices1Based);
  }
  if (await shouldUseSheetsStoreAsync(sheetName)) {
    const { deleteSheetRows } = require('./db/sheetStore');
    return deleteSheetRows(sheetName, rowIndices1Based);
  }
  if (isGoogleFallbackBlocked()) {
    throw googleFallbackDisabledError(sheetName);
  }
  const indices = (rowIndices1Based || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n >= 1)
    .sort((a, b) => b - a);
  if (!indices.length) return;
  const idMap = await getSheetIdMap();
  const sheetId = idMap[sheetName];
  if (sheetId == null) throw new Error('Sheet not found: ' + sheetName);
  const sheets = await getSheetsApi();
  await withRetry(() => sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: {
      requests: indices.map((row) => ({
        deleteDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: row - 1,
            endIndex: row
          }
        }
      }))
    }
  }));
  invalidateSheetRowsCache(sheetName);
}

async function deleteRow(sheetName, rowIndex1Based) {
  await deleteRows(sheetName, [rowIndex1Based]);
}

module.exports = {
  getSheetRows,
  getSheetsApi,
  getSheetIdMap,
  getSpreadsheetMeta,
  ensureSheet,
  updateRange,
  setAccountPassword,
  appendRows,
  batchUpdateRanges,
  deleteRow,
  deleteRows,
  invalidateSheetRowsCache,
  invalidateSheetIdCache,
  sheetsFallbackEnabled,
  isGoogleFallbackBlocked
};
