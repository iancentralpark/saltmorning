'use strict';

const fs = require('fs');
const path = require('path');
const { isOpsDbEnabled, query, table } = require('../../db/pool');

const FILE_PATH = process.env.GRAMMAR_TEXTBOOK_STORE
  || path.join(__dirname, '..', '..', '..', '.data', 'grammar-textbook-units.json');

const rows = new Map();
let loaded = false;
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

function normalizeCurriculum(input) {
  input = input || {};
  return {
    title: String(input.title == null ? '' : input.title).trim(),
    points: String(input.points == null ? '' : input.points).trim(),
    prerequisite: String(input.prerequisite == null ? '' : input.prerequisite).trim()
  };
}

function resetForTests() {
  rows.clear();
  loaded = false;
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

async function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  if (isOpsDbEnabled()) {
    try {
      await ensureSchema();
      const result = await query(
        'SELECT unit_number, curriculum, pages, (document IS NOT NULL) AS has_document ' +
          'FROM ' + table('grammar_textbook_units')
      );
      result.rows.forEach((row) => {
        rows.set(Number(row.unit_number), {
          unitNumber: Number(row.unit_number),
          curriculum: row.curriculum || null,
          document: null,
          documentLoaded: false,
          hasDocument: !!row.has_document,
          warnings: [],
          pages: row.pages || null,
          updatedAt: Date.now()
        });
      });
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
}

async function persist(unitNumber) {
  const row = rows.get(Number(unitNumber));
  if (!row) return;
  row.updatedAt = Date.now();
  if (isOpsDbEnabled()) {
    try {
      await ensureSchema();
      await query(
        'INSERT INTO ' + table('grammar_textbook_units') +
          ' (unit_number, curriculum, document, warnings, pages, updated_at) VALUES (' +
          '$1,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,to_timestamp($6/1000.0)' +
        ') ON CONFLICT (unit_number) DO UPDATE SET ' +
          'curriculum = EXCLUDED.curriculum, document = EXCLUDED.document, ' +
          'warnings = EXCLUDED.warnings, pages = EXCLUDED.pages, updated_at = EXCLUDED.updated_at',
        [
          row.unitNumber,
          row.curriculum ? JSON.stringify(row.curriculum) : null,
          row.document ? JSON.stringify(row.document) : null,
          JSON.stringify(row.warnings || []),
          row.pages ? JSON.stringify(row.pages) : null,
          row.updatedAt
        ]
      );
      return;
    } catch (e) {
      console.warn('textbook store db save failed', e.message);
    }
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
  const overrides = {};
  rows.forEach((row) => {
    if (row.hasDocument || row.document) saved.push(row.unitNumber);
    if (row.curriculum) overrides[row.unitNumber] = row.curriculum;
  });
  return { savedUnits: saved.sort((a, b) => a - b), overrides };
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
