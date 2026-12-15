'use strict';

const { createHash } = require('node:crypto');
const curriculum = require('./curriculum.json');
const draft = require('./draft');

// jsonb does not preserve JS property order. Arrays (questions, examples,
// etc.) are ordered and must not be sorted.
function digest(value) {
  const json = JSON.stringify(value, (_, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]));
  });
  return createHash('sha256').update(json).digest('hex');
}

function contentHash({ content_hash, publication_id, ...copy }) {
  return digest(copy);
}

function seal(doc, ctx, generationId, printedIds) {
  const printed = draft.targetCounts(ctx.unit).total + (ctx.unit.preview ? 0 : 1);
  if (printedIds.length !== printed || new Set(printedIds).size !== printed) {
    throw new Error(ctx.unit.code + '강 인쇄 문항 수가 다릅니다: ' + printedIds.length + '/' + printed);
  }
  doc.pipeline_qa.printed_questions = printed;
  doc.generation_id = generationId;
  doc.curriculum_version = curriculum.meta.version;
  doc.curriculum_hash = digest(ctx);
  doc.content_hash = contentHash(doc);
  if (!isCurrent(doc, ctx)) throw new Error(ctx.unit.code + '강 최종 검수 기록이 불완전합니다.');
}

function isCurrent(doc, ctx) {
  if (!doc || !doc.generation_id || doc.unit_number !== ctx.unit.number ||
      doc.pipeline_version !== draft.PIPELINE_VERSION || doc.curriculum_version !== curriculum.meta.version ||
      doc.curriculum_hash !== digest(ctx) || doc.content_hash !== contentHash(doc)) return false;
  const qa = doc.pipeline_qa;
  const items = draft.listProblems(doc);
  const counts = draft.targetCounts(ctx.unit);
  return !!qa && qa.pipeline_version === draft.PIPELINE_VERSION &&
    qa.rule_qa_passed === true && qa.rule_qa_remaining === 0 &&
    qa.gemini_skipped === false && qa.gemini_answered === items.length &&
    Array.isArray(qa.unresolved_ids) && !qa.unresolved_ids.length &&
    qa.total_questions === items.length && qa.printed_questions === counts.total + (ctx.unit.preview ? 0 : 1) &&
    !draft.lintUnit(doc, counts).hard.length && !draft.ruleQa(doc).length;
}

// New single-unit drafts are intentionally not part of a bound volume until
// all three editions have been checked together. Rebinding valid cache hits
// changes only publication_id; generation_id always records the actual run.
function assertVolume(records, contexts, snapshot, forceRunId) {
  const invalid = [];
  let publicationId;
  for (const record of records) {
    const doc = snapshot.get(record.number)?.document;
    if (!publicationId) publicationId = doc?.publication_id;
    if (!isCurrent(doc, contexts.get(record.number)) || !publicationId || doc.publication_id !== publicationId ||
        (forceRunId && doc.generation_id !== forceRunId)) invalid.push(record.code);
  }
  if (invalid.length || !publicationId) {
    throw Object.assign(new Error(invalid.join(', ') + '강이 누락되었거나 검수 버전·교육과정·출판 작업이 일치하지 않습니다. 이 달 책 만들기를 다시 실행하세요.'), { statusCode: 409 });
  }
  return publicationId;
}

module.exports = { digest, seal, isCurrent, assertVolume };
