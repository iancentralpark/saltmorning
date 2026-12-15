'use strict';

const fs = require('fs');
const path = require('path');
const { isOpsDbEnabled, query, table } = require('../../db/pool');

const FILE_PATH = process.env.GRAMMAR_TEXTBOOK_STORE
  || path.join(__dirname, '..', '..', '..', '.data', 'grammar-textbook-units.json');

const rows = new Map();
let loaded = false;
let loadPromise = null;
let schemaReady = false;

function blankRow(unitNumber) {
  return {
    unitNumber: Number(unitNumber),
    curriculum: null,
    document: null,
    warnings: [],
    pages: null,
    updatedAt: Date.now()
  };
}

const CURRICULUM_VERSION = 4;
const PIPELINE_VERSION = 2;

function normalizeCurriculum(input) {
  input = input || {};
  return {
    version: CURRICULUM_VERSION,
    title: String(input.title == null ? '' : input.title).trim(),
    points: String(input.points == null ? '' : input.points).trim(),
    prerequisite: String(input.prerequisite == null ? '' : input.prerequisite).trim()
  };
}

function resetForTests() {
  rows.clear();
  loaded = false;
  loadPromise = null;
  schemaReady = false;
}

async function ensureSchema() {
  if (schemaReady || !isOpsDbEnabled()) return;
  await query(
    'CREATE TABLE IF NOT EXISTS ' + table('grammar_textbook_units') + ' (' +
      'unit_number INTEGER PRIMARY KEY,' +
      'curriculum JSONB,' +
      'document JSONB,' +
      'warnings JSONB,' +
      'pages JSONB,' +
      'updated_at TIMESTAMPTZ NOT NULL DEFAULT now()' +
    ')'
  );
  schemaReady = true;
}

function readFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE_PATH, 'utf8'));
    const list = Array.isArray(raw) ? raw : [];
    list.forEach((row) => {
      if (!row || !row.unitNumber) return;
      rows.set(Number(row.unitNumber), row);
    });
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('textbook store read failed', e.message);
  }
}

function writeFile() {
  fs.mkdirSync(path.dirname(FILE_PATH), { recursive: true });
  const list = Array.from(rows.values());
  fs.writeFileSync(FILE_PATH, JSON.stringify(list));
}

async function recoverFromJobs() {
  const result = await query(
    'SELECT DISTINCT ON ((result->>\'unitNumber\')::int) result ' +
      'FROM ' + table('grammar_clinic_jobs') + ' ' +
      "WHERE result->>'kind' = 'textbook' " +
      "AND jsonb_typeof(result->'document') = 'object' " +
      "ORDER BY (result->>'unitNumber')::int, updated_at DESC"
  );
  for (const found of result.rows) {
    const payload = found.result || {};
    const n = Number(payload.unitNumber);
    const doc = payload.document;
    if (!n || !doc || typeof doc !== 'object') continue;
    const existing = rows.get(n);
    if (existing && existing.hasDocument) continue;
    const row = existing || blankRow(n);
    row.document = doc;
    row.documentLoaded = true;
    row.hasDocument = true;
    row.warnings = payload.warnings || row.warnings || [];
    row.pages = payload.pages || row.pages || null;
    rows.set(n, row);
    try {
      await persist(n);
    } catch (e) {
      console.warn('textbook recover persist failed', n, e.message);
    }
  }
}

async function loadRows() {
  if (isOpsDbEnabled()) {
    try {
      await ensureSchema();
      const result = await query(
        'SELECT unit_number, curriculum, pages, (document IS NOT NULL) AS has_document, ' +
          "document->>'curriculum_version' AS doc_version, " +
          "document->>'pipeline_version' AS pipeline_version " +
          'FROM ' + table('grammar_textbook_units')
      );
      result.rows.forEach((row) => {
        rows.set(Number(row.unit_number), {
          unitNumber: Number(row.unit_number),
          curriculum: row.curriculum || null,
          document: null,
          documentLoaded: false,
          hasDocument: !!row.has_document,
          docVersion: row.doc_version || '',
          pipelineVersion: Number(row.pipeline_version) || 0,
          warnings: [],
          pages: row.pages || null,
          updatedAt: Date.now()
        });
      });
      try {
        await recoverFromJobs();
      } catch (e) {
        console.warn('textbook job recovery skipped', e.message);
      }
      loaded = true;
      return;
    } catch (e) {
      console.warn('textbook store db load failed', e.message);
    }
  }
  readFile();
  rows.forEach((row) => {
    row.documentLoaded = true;
    row.hasDocument = !!row.document;
  });
  loaded = true;
}

async function ensureLoaded() {
  if (loaded) return;
  if (!loadPromise) {
    loadPromise = loadRows().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

async function persist(unitNumber) {
  const row = rows.get(Number(unitNumber));
  if (!row) return;
  row.updatedAt = Date.now();
  if (isOpsDbEnabled()) {
    await ensureSchema();
    // Curriculum-only saves must not erase a document that is still in Postgres
    // and has not been loaded into this process.
    const keepStoredDocument = row.documentLoaded !== true;
    try {
      await query(
        'INSERT INTO ' + table('grammar_textbook_units') +
          ' (unit_number, curriculum, document, warnings, pages, updated_at) VALUES (' +
          '$1,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,to_timestamp($6/1000.0)' +
        ') ON CONFLICT (unit_number) DO UPDATE SET ' +
          'curriculum = EXCLUDED.curriculum, ' +
          'document = CASE WHEN $7::boolean THEN ' + table('grammar_textbook_units') + '.document ELSE EXCLUDED.document END, ' +
          'warnings = EXCLUDED.warnings, pages = EXCLUDED.pages, updated_at = EXCLUDED.updated_at',
        [
          row.unitNumber,
          row.curriculum ? JSON.stringify(row.curriculum) : null,
          row.document ? JSON.stringify(row.document) : null,
          JSON.stringify(row.warnings || []),
          row.pages ? JSON.stringify(row.pages) : null,
          row.updatedAt,
          keepStoredDocument
        ]
      );
    } catch (e) {
      console.error('textbook store db save failed', e.message);
      const err = new Error('단원을 데이터베이스에 저장하지 못했습니다.');
      err.statusCode = 503;
      throw err;
    }
    return;
  }
  writeFile();
}

async function saveCurriculum(unitNumber, input) {
  await ensureLoaded();
  const n = Number(unitNumber);
  const row = rows.get(n) || blankRow(n);
  row.curriculum = normalizeCurriculum(input);
  rows.set(n, row);
  await persist(n);
  return row.curriculum;
}

async function saveDocument(unitNumber, doc, extra) {
  await ensureLoaded();
  const n = Number(unitNumber);
  const row = rows.get(n) || blankRow(n);
  extra = extra || {};
  row.document = doc;
  row.documentLoaded = true;
  row.hasDocument = true;
  row.docVersion = doc && doc.curriculum_version != null ? String(doc.curriculum_version) : '';
  row.pipelineVersion = Number(doc && doc.pipeline_version) || 0;
  row.warnings = extra.warnings || [];
  row.pages = extra.pages || null;
  rows.set(n, row);
  await persist(n);
  return row;
}

async function getCurriculum(unitNumber) {
  await ensureLoaded();
  const row = rows.get(Number(unitNumber));
  return row ? row.curriculum : null;
}

async function getDocument(unitNumber) {
  await ensureLoaded();
  const n = Number(unitNumber);
  const row = rows.get(n);
  if (!row || !row.hasDocument) return null;
  if (row.documentLoaded) return row.document;
  if (!isOpsDbEnabled()) return row.document;
  const result = await query(
    'SELECT document, warnings FROM ' + table('grammar_textbook_units') + ' WHERE unit_number = $1',
    [n]
  );
  const found = result.rows[0];
  row.document = found ? found.document : null;
  row.warnings = found && found.warnings ? found.warnings : [];
  row.documentLoaded = true;
  return row.document;
}

async function listSaved() {
  await ensureLoaded();
  const saved = [];
  const stale = [];
  const overrides = {};
  rows.forEach((row) => {
    const hasDocument = !!(row.hasDocument || row.document);
    if (hasDocument) saved.push(row.unitNumber);
    if (row.curriculum && Number(row.curriculum.version) === CURRICULUM_VERSION) {
      overrides[row.unitNumber] = row.curriculum;
    }
    const docVersion = (row.document && row.document.curriculum_version) || row.docVersion || '';
    const pipeVersion = Number((row.document && row.document.pipeline_version) || row.pipelineVersion) || 0;
    if (hasDocument && (String(docVersion) !== String(CURRICULUM_VERSION) || pipeVersion < PIPELINE_VERSION)) {
      stale.push(row.unitNumber);
    }
  });
  return {
    savedUnits: saved.sort((a, b) => a - b),
    staleUnits: stale.sort((a, b) => a - b),
    overrides
  };
}

module.exports = {
  FILE_PATH,
  resetForTests,
  ensureLoaded,
  saveCurriculum,
  saveDocument,
  getCurriculum,
  getDocument,
  listSaved,
  normalizeCurriculum
};
