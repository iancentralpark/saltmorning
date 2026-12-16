'use strict';

const fs = require('fs');
const path = require('path');
const { isOpsDbEnabled, query, table, withTransaction } = require('../../db/pool');
const { PIPELINE_VERSION } = require('./draft');
const { isDeepStrictEqual } = require('node:util');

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

const CURRICULUM_VERSION = require('./curriculum.json').meta.version;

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

function writeFile(next = rows) {
  fs.mkdirSync(path.dirname(FILE_PATH), { recursive: true });
  const tmp = FILE_PATH + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(Array.from(next.values())));
  fs.renameSync(tmp, FILE_PATH);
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
    try {
      await query(
        'INSERT INTO ' + table('grammar_textbook_units') + ' AS u (unit_number,document,warnings,pages) ' +
        'VALUES ($1,$2::jsonb,$3::jsonb,$4::jsonb) ON CONFLICT (unit_number) DO UPDATE SET ' +
        'document=EXCLUDED.document,warnings=EXCLUDED.warnings,pages=EXCLUDED.pages WHERE u.document IS NULL',
        [n, JSON.stringify(doc), JSON.stringify(payload.warnings || []), JSON.stringify(payload.pages || null)]
      );
      rows.set(n, { ...(existing || blankRow(n)), document: doc, documentLoaded: true, hasDocument: true });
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
        'SELECT unit_number FROM ' + table('grammar_textbook_units') + ' WHERE document IS NOT NULL'
      );
      result.rows.forEach((row) => {
        rows.set(Number(row.unit_number), { hasDocument: true });
      });
      try {
        await recoverFromJobs();
      } catch (e) {
        console.warn('textbook job recovery skipped', e.message);
      }
      loaded = true;
      return;
    } catch (e) {
      // A failed production read is not an empty local book.
      throw Object.assign(new Error('교재 저장소를 읽지 못했습니다.'), { statusCode: 503, cause: e });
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

function cacheCommitted(changes) {
  if (!isOpsDbEnabled()) writeFile(new Map([...rows, ...changes]));
  for (const [n, row] of changes) rows.set(n, row);
}

async function saveCurriculum(unitNumber, input) {
  await ensureLoaded();
  const n = Number(unitNumber);
  const curriculum = normalizeCurriculum(input);
  if (isOpsDbEnabled()) {
    await query(
      'INSERT INTO ' + table('grammar_textbook_units') + ' (unit_number,curriculum) VALUES ($1,$2::jsonb) ' +
      'ON CONFLICT (unit_number) DO UPDATE SET curriculum=EXCLUDED.curriculum, updated_at=now()',
      [n, JSON.stringify(curriculum)]
    );
  }
  cacheCommitted([[n, { ...(rows.get(n) || blankRow(n)), curriculum, updatedAt: Date.now() }]]);
  return curriculum;
}

// One read snapshot for the entire volume, including teacher edits. Never
// assemble a book from independent (potentially stale) process cache hits.
async function snapshot(numbers) {
  await ensureLoaded();
  const result = new Map(numbers.map(Number).map((n) => [n, blankRow(n)]));
  if (isOpsDbEnabled()) {
    const data = await query(
      'SELECT unit_number, curriculum, document, warnings, pages FROM ' + table('grammar_textbook_units') +
      ' WHERE unit_number=ANY($1::int[])', [numbers]
    );
    for (const row of data.rows) {
      result.set(row.unit_number, {
        unitNumber: row.unit_number, curriculum: row.curriculum, document: row.document,
        warnings: row.warnings || [], pages: row.pages
      });
    }
  } else {
    for (const n of result.keys()) if (rows.has(n)) result.set(n, rows.get(n));
  }
  return result;
}

function checkUnchanged(current, previous) {
  if (previous && (!isDeepStrictEqual(current.curriculum, previous.curriculum) ||
      !isDeepStrictEqual(current.document, previous.document))) {
    throw Object.assign(new Error('생성 도중 교육과정이나 원고가 바뀌어 저장하지 않았습니다. 다시 시도하세요.'), { statusCode: 409 });
  }
}

async function saveDocuments(entries, before) {
  await ensureLoaded();
  const changes = new Map();
  for (const { unitNumber, document, warnings, pages } of entries) {
    const n = Number(unitNumber);
    if (!document || Number(document.unit_number) !== n || changes.has(n)) throw new Error('단원 번호 오류: ' + n);
    const original = (before && before.get(n)) || rows.get(n) || blankRow(n);
    changes.set(n, {
      ...original, document, documentLoaded: true, hasDocument: true, updatedAt: Date.now(),
      warnings: warnings || [], pages: pages || null
    });
  }
  if (isOpsDbEnabled()) {
    await withTransaction(async (client) => {
      const name = table('grammar_textbook_units');
      for (const [n, row] of changes) {
        await client.query('INSERT INTO ' + name + ' (unit_number) VALUES ($1) ON CONFLICT DO NOTHING', [n]);
        if (before) {
          const locked = await client.query('SELECT curriculum, document FROM ' + name + ' WHERE unit_number=$1 FOR UPDATE', [n]);
          checkUnchanged(locked.rows[0], before.get(n));
        }
        await client.query(
          'UPDATE ' + name + ' SET document=$2::jsonb,warnings=$3::jsonb,pages=$4::jsonb,updated_at=now() WHERE unit_number=$1',
          [n, JSON.stringify(row.document), JSON.stringify(row.warnings), JSON.stringify(row.pages)]
        );
      }
    });
  } else if (before) {
    for (const n of changes.keys()) checkUnchanged(rows.get(n) || blankRow(n), before.get(n));
  }
  cacheCommitted(changes);
  return changes;
}

async function saveDocument(unitNumber, doc, extra) {
  const result = await saveDocuments([{ ...extra, unitNumber, document: doc }]);
  return result.get(Number(unitNumber));
}

async function getCurriculum(unitNumber) {
  return (await snapshot([unitNumber])).get(Number(unitNumber)).curriculum;
}

async function getDocument(unitNumber) {
  return (await snapshot([unitNumber])).get(Number(unitNumber)).document;
}

async function listSaved() {
  await ensureLoaded();
  const saved = [];
  const stale = [];
  const overrides = {};
  const metadata = new Map();
  const list = isOpsDbEnabled() ? (await query(
    'SELECT unit_number AS "unitNumber", curriculum, pages, ' +
    "CASE WHEN document IS NOT NULL THEN jsonb_build_object(" +
    "'content_hash',document->'content_hash','generation_id',document->'generation_id'," +
    "'curriculum_version',document->'curriculum_version','pipeline_version',document->'pipeline_version'," +
    "'curriculum_hash',document->'curriculum_hash','publication_id',document->'publication_id') END AS document " +
    'FROM ' + table('grammar_textbook_units')
  )).rows : [...rows.values()];
  list.forEach((row) => {
    const hasDocument = !!row.document;
    metadata.set(row.unitNumber, {
      hasDocument, generationId: row.document?.generation_id, curriculum: row.curriculum, curriculumHash: row.document?.curriculum_hash,
      publicationId: row.document?.publication_id, contentHash: row.document?.content_hash, pages: row.pages
    });
    if (hasDocument) saved.push(row.unitNumber);
    if (row.curriculum && Number(row.curriculum.version) === CURRICULUM_VERSION) {
      overrides[row.unitNumber] = row.curriculum;
    }
    const docVersion = row.document?.curriculum_version;
    const pipeVersion = Number(row.document?.pipeline_version) || 0;
    if (hasDocument && (String(docVersion) !== String(CURRICULUM_VERSION) || pipeVersion !== PIPELINE_VERSION)) {
      stale.push(row.unitNumber);
    }
  });
  return {
    savedUnits: saved.sort((a, b) => a - b),
    staleUnits: stale.sort((a, b) => a - b),
    overrides,
    metadata
  };
}

module.exports = {
  FILE_PATH,
  resetForTests,
  ensureLoaded,
  saveCurriculum,
  saveDocument,
  saveDocuments,
  snapshot,
  getCurriculum,
  getDocument,
  listSaved,
  normalizeCurriculum
};
