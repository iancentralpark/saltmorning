'use strict';

/**
 * Phase 2 — draft one concept unit from the curriculum.
 *
 * Order:
 *   outline (this lecture only; later lectures stay out)
 *   teach (note, concepts, writing)
 *   problems (concept check, basic, advanced + CSAT + reserve)
 *   cover (only if a planned keyword never appeared)
 *   Gemini blind solve (no answer key); Claude rewrites only the items that disagree
 *   deterministic lint
 *
 * `ask(stage, payload)` returns parsed JSON. The service passes a live
 * model; tests pass a stub.
 */

const BANNED = /인강|강의\s*시청|인강\s*필기|인강\s*받아쓰기|인강시청|인강\s*집중예문|노트필기표준|뼈대잡기|Ch\.?\s*0/i;

function reviewCounts(unit) {
  const heavy = [32, 66, 82, 100].indexOf(Number(unit && unit.number)) >= 0;
  const total = heavy ? 56 : 40;
  const conceptCheck = heavy ? 16 : 12;
  const basic = heavy ? 22 : 16;
  const advanced = total - conceptCheck - basic;
  return {
    concept_check: conceptCheck,
    basic,
    advanced,
    reserve: 4,
    total,
    heavy
  };
}

function targetCounts(unit) {
  if (unit && unit.preview) {
    return {
      concept_check: 4,
      basic: 6,
      advanced: 4,
      reserve: 2,
      total: 14,
      preview: true
    };
  }
  const title = String((unit && unit.title) || '');
  const points = String((unit && unit.points) || '');
  const split = /[①②③④⑤]/.test(title);
  const heavy = !split && /함정|통합|구별|대조|vs/i.test(title + points);
  const total = heavy ? 58 : (split ? 44 : 50);
  const conceptCheck = Math.max(8, Math.round(total * 0.22));
  const basic = Math.max(10, Math.round(total * 0.42));
  let advanced = total - conceptCheck - basic;
  if (advanced < 8) advanced = 8;
  return {
    concept_check: conceptCheck,
    basic,
    advanced,
    reserve: 6,
    total: conceptCheck + basic + advanced
  };
}

function buildContext(record, volume) {
  return {
    unit: {
      number: record.number,
      code: record.code,
      title: record.title,
      points: record.points,
      prerequisite: record.prerequisite,
      kind: record.kind,
      preview: !!record.preview,
      objective: record.objective || '',
      boundary: record.boundary || '',
      cycle: record.cycle || ''
    },
    volume: volume ? {
      volume: volume.volume,
      title: volume.title,
      goal: volume.goal
    } : null,
    earlier: [],
    later: []
  };
}

function attachNeighbors(ctx, units) {
  const mine = ctx.unit.number;
  const part = units.filter((u) => u.part === (units.find((x) => x.number === mine) || {}).part);
  ctx.earlier = part.filter((u) => u.number < mine).map(brief);
  ctx.later = part.filter((u) => u.number > mine && u.kind === 'concept').map(brief);
  return ctx;
}

function brief(u) {
  return { code: u.code, title: u.title, points: u.points };
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { /* continue */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (e2) { /* continue */ }
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(raw.slice(s, e + 1)); } catch (e3) { /* continue */ }
  }
  return null;
}

const RULES = [
  '학생용 문장에 인강, 강의 시청, 인강 필기, Ch.0, 노트필기표준, 뼈대잡기라는 말을 쓰지 마라.',
  '문체는 중등 참고서의 격식체다. ~요, ~에요, ~예요, ~해요, ~돼요, ~네요, ~죠, ~까요, ~군요를 쓰지 마라.',
  '설명은 ~다, ~이다, ~한다로 쓴다. 지시문은 ~하시오, ~쓰시오, ~고르시오로 쓴다.',
  '한 문장을 토막 내지 마라. 의미 단위로 이어 쓰되, 한 문단은 2문장 또는 3문장으로 끝내라.',
  'STEP 1은 문단이나 줄글이 아니다. step1_tables 배열만 쓴다. 표는 1개 또는 2개이고, 풀이 문장은 STEP 2에만 둔다.',
  'STEP 2 개념 설명은 문단마다 핵심 개념어 3개 이상 5개 이하를 {{blank:정답}}으로 뚫어라. 예: 주어가 하나이면 {{blank:단수}}이고 둘 이상이면 {{blank:복수}}이다. 문장 뼈대는 남겨 무엇을 쓸지 알게 하고, 빈칸 바로 뒤에 정답을 적지 마라.',
  '학생 페이지에 형광펜·별표·함정 표시를 하라고 적지 마라. 그 지시는 teacher_cue에만 둔다.',
  '빈칸 바로 뒤 괄호에 정답을 적지 마라.',
  '지시문과 영어 문장은 줄바꿈으로 나눈다. 한 줄에서 콜론으로 붙이지 마라.',
  '밑줄이 필요한 단어는 <u>단어</u>만 쓴다. {{target}}와 {{target:단어}}는 어떤 형태로도 쓰지 마라. 토큰은 {{hl:표시}}, {{blank:정답}}, {{symbol:star}}, {{symbol:trap}}만 쓴다. 토큰 바깥에 중괄호 코드를 남기지 마라.',
  '객관식 보기에 ①②③④⑤ 원문자를 쓰지 마라. 각 보기는 1) 2) 3) 4) 5)로 시작하라.',
  '영어는 대소문자를 지켜라. 문장 첫 글자는 대문자. 대명사 I는 항상 대문자. she, he, it은 문장 중간에서 소문자, 문장 처음에서만 대문자. 약어는 p.p.로 통일한다.',
  '예문 type은 printed 또는 lecture_only. lecture_only는 학생 페이지에서 빈 줄로 받아 적는다.',
  '이 강의보다 뒤에 있는 강의의 핵심은 설명·예문·문제로 가르치지 마라. 이름만 예고해도 된다.',
  '출력은 JSON 한 객체. 마크다운 금지.'
].join('\n');

function lessonBrief(ctx) {
  const unit = ctx.unit || {};
  const lines = [
    '교육과정 운영 기준:',
    '예문은 이미 배운 문장 구조로 쓴다. 아직 정식으로 배우지 않은 개념이 예문에 나오면 정답의 근거로 쓰지 않고, 이번 강의 목표의 필수 조건으로 요구하지 않는다.',
    '30강 미리보기는 용어와 형태를 보여 주는 노출이며, 이후 강의의 선행 지식으로 쓰지 않는다.',
    '연습은 기초 회상 20%, 이번 강의 적용 40%, 이전 개념과의 연결 20%, 오류 수정·문장 생성 20%를 기본으로 한다.',
    '이번 강의 명세:',
    unit.points || '',
    '선행 강의: ' + (unit.prerequisite || '')
  ];
  if (unit.preview) {
    lines.push('이 강의는 미리보기다. 정의, 규칙, 풀이 절차를 가르치지 마라. 앞으로 배울 구조가 문장에서 어떻게 보이는지만 보여 주고, 점수를 매기는 평가 문항으로 만들지 마라.');
  }
  if (unit.kind === 'review') {
    lines.push('복습 강의는 이전 강의를 번호 순서대로 다시 가르치지 않는다. 명세의 범위에서 성취 기준을 표본으로 뽑아 기억, 구별, 새 문장으로의 전이를 확인한다.');
  }
  return lines.join('\n');
}

function outlinePrompt(ctx) {
  return [
    '단원 개요만 작성하라. 본문과 문제는 쓰지 마라.',
    '이 강의의 학습 목표만 must 하위 항목으로 나눠라. 이번 강의에서 미루는 내용은 excluded에 넣어라.',
    '같은 Part의 다음 강의가 맡은 내용은 excluded에 넣어라.',
    lessonBrief(ctx),
    '',
    JSON.stringify(ctx, null, 2),
    '',
    '스키마: {"subpoints":[{"id":"s1","text":"...","keywords":["핵심어"]}],"excluded":["022강 ..."]}'
  ].join('\n');
}

function teachPrompt(ctx, subpoints, counts) {
  return [
    '개념 페이지 JSON을 작성하라. 문제 배열은 넣지 마라.',
    'STEP 1은 절대 줄글로 쓰지 마라. 단원 핵심을 step1_tables 1개 또는 2개로만 설계하라. be동사, 시제, 조동사, to부정사, 관계대명사도 같은 구조다. 주제마다 열 이름을 새로 정해라.',
    '각 표는 table_title, headers, rows를 가진다. headers는 3열 또는 4열. rows는 3행 이상 6행 이하다. 셀은 짧은 구, 공식, 예문 한 줄이다. 셀 안에 문단을 넣지 마라.',
    '형태·공식 칸과 의미 및 쓰임 칸은 학생이 강의를 보며 채우도록 핵심 키워드를 {{blank:정답}}으로 뚫어라. 한 행에 빈칸을 1개 이상 넣어라. 대표 예문 칸은 빈칸 없이 완전한 문장으로 둬라. 밑줄은 <u>단어</u>만 쓰고 {{target}}는 쓰지 마라.',
    '예시: {"step1_tables":[{"table_title":"to부정사의 3가지 용법","headers":["구분","형태·공식","의미 및 쓰임","대표 예문"],"rows":[["명사적 용법","to + {{blank:동사원형}} ({{blank:주어}}·목적어·보어)","~하는 것, ~하기","To study English is fun."],["형용사적 용법","명사 + to + {{blank:동사원형}}","~할, ~하는","I have a book to read."]]}]}',
    'note_example.lines는 비우거나 생략하라. 파이프 줄글로 표를 대신하지 마라.',
    '개념 카드 explanation은 문단마다 핵심 개념어 3개 이상 5개 이하를 {{blank:정답}}으로 뚫어라. 예: 주어가 하나이면 {{blank:단수}}이고 둘 이상이면 {{blank:복수}}이다. 카드 전체로 빈칸이 5개보다 적어도 문단마다 3개는 있어야 한다.',
    '개념 카드는 3개 또는 4개. 각 카드 explanation은 2~3문장의 문단 하나 또는 둘이다.',
    '각 카드에 printed 예문 1개, lecture_only 예문 1개만 넣어라.',
    '카드 설명은 노트의 문장을 다시 쓰지 마라. 노트는 골격, 카드는 그 골격의 뜻과 예문이다.',
    'self_sentence_prompt.prompts는 3개. 지시문은 격식체로 써라.',
    '하위 항목을 설명과 예문에 실제로 넣어라: ' + JSON.stringify(subpoints),
    '문항 수 계획은 참고만 하라: ' + JSON.stringify(counts),
    lessonBrief(ctx),
    '',
    JSON.stringify({ unit: ctx.unit, later: ctx.later, volume: ctx.volume }, null, 2)
  ].join('\n');
}

function chapterFocus(unit) {
  const u = unit || {};
  if (u.preview) return 'preview';
  if (u.kind === 'review') return 'review';
  const title = String(u.title || '');
  if (/오류|틀린|어법/.test(title)) return 'error';
  if (/변환|전환|수동|간접의문|도치/.test(title)) return 'transform';
  if (/구별|대조/.test(title)) return 'contrast';
  return 'form';
}

const FORMAT = {
  form: {
    concept_check: '1차 관문은 객관식 4지선다와 한 칸 빈칸을 함께 쓴다. 둘 다 나오고, 같은 형식끼리는 지시문을 맞춘다. OX, 영작, 대화, 삽입, 개수 세기는 넣지 마라.',
    basic: '2차 관문은 괄호 안 고르기와 단어 배열을 함께 쓴다. 같은 형식끼리는 지시문을 맞춘다. 대화, 삽입, 개수 세기, 네모 짝짓기는 넣지 마라.',
    advanced: '3차 관문은 영작과 틀린 곳 하나 고치기를 함께 쓴다. 영작은 한국어 한 문장이다. 수능 맛보기만 한 문단이다. 대화, 삽입, 개수 세기는 넣지 마라.'
  },
  contrast: {
    concept_check: '1차 관문은 구별하는 객관식과 괄호 안 둘 중 고르기를 함께 쓴다. 둘 다 나오게 하라. 대화, 삽입, 개수 세기는 넣지 마라.',
    basic: '2차 관문은 두 표현의 의미 차이를 고르는 문제와 빈칸을 함께 쓴다. 영작과 문단은 넣지 마라.',
    advanced: '3차 관문은 영작과 짧은 오류 고치기를 함께 쓴다. 수능 맛보기만 한 문단이다.'
  },
  transform: {
    concept_check: '1차 관문은 바르게 바꾼 문장을 고르는 객관식과 빈칸을 함께 쓴다. 둘 다 나오게 하라.',
    basic: '2차 관문은 문장 전환과 단어 배열을 함께 쓴다. 전환 지시문은 이 단원이 다루는 변환으로 맞춘다. 예: 다음 문장을 의문문으로 바꾸어 쓰시오. OX, 대화, 삽입, 개수 세기는 넣지 마라.',
    advanced: '3차 관문은 영작과 전환 결과를 고르는 객관식을 함께 쓴다. 수능 맛보기만 한 문단이다.'
  },
  error: {
    concept_check: '1차 관문은 바른 문장 객관식과 밑줄 친 어법 고르기를 함께 쓴다. 둘 다 나오게 하라.',
    basic: '2차 관문은 틀린 곳 하나 고치기와 틀린 문장을 찾는 객관식을 함께 쓴다. 개수 세기, 문장 삽입, 네모 짝짓기는 넣지 마라.',
    advanced: '3차 관문은 영작과 짧은 문장 오류 고치기를 함께 쓴다. 수능 맛보기는 한 문단을 읽고 어법을 묻는 문항이다.'
  },
  review: {
    concept_check: '1차 관문은 이번 범위의 객관식과 한 칸 빈칸을 함께 쓴다. 둘 다 나오게 하라.',
    basic: '2차 관문은 괄호 안 고르기, 단어 배열, 짧은 문장 전환을 함께 쓴다. 대화, 삽입, 개수 세기는 넣지 마라.',
    advanced: '3차 관문은 영작과 틀린 곳 고치기를 함께 쓴다. 수능 맛보기만 한 문단이다.'
  },
  preview: {
    concept_check: '미리보기는 객관식과 한 칸 빈칸만 쓴다. 둘 다 나오게 하라. 영작과 고쳐쓰기는 넣지 마라.',
    basic: '미리보기는 객관식과 괄호 안 고르기를 쓴다. 영작과 문단은 넣지 마라.',
    advanced: '미리보기는 객관식과 한 칸 빈칸만 쓴다. 수능 문단은 넣지 마라.'
  }
};

function formatPlan(unit, bucket) {
  const row = FORMAT[chapterFocus(unit)] || FORMAT.form;
  let plan = row[bucket] || row.concept_check;
  const title = String((unit && unit.title) || '');
  if (chapterFocus(unit) === 'form' && bucket === 'basic' && /부정|의문/.test(title)) {
    plan += ' 이 단원은 부정문과 의문문을 다루므로 짧은 문장 전환을 하나 더 넣어라.';
  }
  return plan;
}

function problemsPrompt(ctx, bucket, count, subpoints, opts) {
  opts = opts || {};
  const extra = bucket === 'advanced'
    ? (opts.csat
      ? 'items ' + count + '개에 더해 csat_preview 1개와 reserve 4개를 반드시 넣어라. csat_preview를 null로 두지 마라. 수능 맛보기는 지문 1개, 발문 1개, 선지 5개뿐이다. passage는 영어 5~8문장의 한 문단 하나이고, 두 번째 지문을 붙이지 마라. question에 passage를 다시 복사하지 마라. question은 한국어 발문과 선지 5줄뿐이다. 선지는 1) 2) 3) 4) 5)로 시작하고 원문자 ①②③④⑤를 쓰지 마라. 한 문장짜리 빈칸은 쓰지 마라. 기출의 연도, 시험 이름, 문항 번호를 정확히 기억할 때만 source_note에 그 세 가지를 적어라. 기억나지 않으면 지문을 직접 쓰고 source_note는 "수능 유형 연습 지문"으로 둬라. 없는 연도와 문항 번호를 만들지 마라. 유형 연계라는 말은 쓰지 마라.'
      : 'items ' + count + '개와 reserve 4개만 넣어라. csat_preview는 null로 둬라.')
    : 'items ' + count + '개만 넣어라.';
  return [
    '문제 묶음 "' + bucket + '"만 작성하라. 지시문은 격식체로 써라.',
    extra,
    '각 문항 필드: type, question, answer, explanation, wrong_note_guide.',
    '유형 이름은 학생에게 보여 주지 않는다. type은 내부 분류로만 적어라.',
    '한 관문에 열 가지 형식을 넣지 마라. 아래 형식은 그 관문에 둘 이상 나오게 하고, 한 형식으로만 채우지 마라. 같은 형식의 지시문은 맞춘다.',
    formatPlan(ctx.unit, bucket),
    '영작 문항은 조건1, 조건2, <조건>으로 나누지 마라. 한국어 문장 하나와 쓸 문법만 한 문장으로 지시하라. 예: \'우리는 지금 교실에 있나요?\'라는 문장을 올바른 be 동사를 사용하여 영작하시오.',
    '하위 항목: ' + JSON.stringify(subpoints.map((s) => s.text || s.keywords)),
    lessonBrief(ctx),
    '배제: ' + JSON.stringify(ctx.later),
    '',
    '스키마: {"items":[],"reserve":[],"csat_preview":null}',
    '3차 관문이면 csat_preview는 null이 아니라 객체다. passage는 영어 한 문단 하나다. question은 그 지문을 반복하지 않는 발문과 선지 5개다. source_note는 확인된 기출이거나 "수능 유형 연습 지문"이다. {{target}}는 쓰지 마라.'
  ].join('\n');
}

function blindPrompt(doc) {
  const items = listProblems(doc).map((p) => ({ id: p.id, type: p.type, question: p.question }));
  return [
    '정답과 해설은 주지 않는다. 각 문항을 풀어 answers에 {id, answer}만 넣어라.',
    '선지가 있으면 ①처럼 기호로 답하라. 각 원소는 id와 answer 필드를 가진다.',
    JSON.stringify({ items })
  ].join('\n');
}

function rewritePrompt(items) {
  return [
    '아래 문항은 출제 정답과 다시 푼 정답이 달랐다. 문항을 새로 써라. id는 유지하라.',
    '새 정답이 하나만 되게 하고, 정답을 문항 안에 노출하지 마라.',
    '원래 문항의 형식을 유지하라. 객관식은 객관식, 빈칸은 빈칸, 영작은 영작으로 다시 쓴다.',
    JSON.stringify({ items }),
    '스키마: {"items":[{"id":"","type":"","question":"","answer":"","explanation":"","wrong_note_guide":""}]}'
  ].join('\n');
}

function reviewSummaryPrompt(ctx) {
  return [
    '누적복습 단원이다. 새 문법을 가르치지 마라.',
    '이전 강의를 번호 순서대로 다시 설명하지 마라. 명세에 적힌 범위에서 성취 기준을 표본으로 뽑아 정리하라.',
    '이번 권에서 새로 다룬 개념은 monthUnits다. 명세가 더 앞선 강의를 포함하면 그 범위도 표본으로만 다룬다.',
    'STEP 1은 step1_tables 1개 또는 2개다. 줄글로 쓰지 마라. 이번 범위의 핵심 공식과 구별을 표로 묶어라. headers는 범위에 맞게 3열 또는 4열, rows는 4행 이상이다.',
    'concepts는 개념 단원 묶음 3개 또는 4개.',
    'STEP 1 표의 형태·공식과 의미 칸은 {{blank:정답}}으로 핵심어를 뚫어라. 대표 예문은 완전한 문장으로 둬라.',
    '각 카드 subtitle은 강 번호와 단원명. explanation은 이미 배운 내용의 짧은 회상이고, 문단마다 핵심 개념어 3개 이상 5개 이하를 {{blank:정답}}으로 뚫어라. 예문은 복습 문장이다. 밑줄은 <u>단어</u>만 쓴다.',
    'self_sentence_prompt는 틀린 문장을 다시 쓰는 지시와 칸 3개다.',
    '다음 달 이후의 문법은 넣지 마라.',
    '',
    JSON.stringify({
      unit: ctx.unit,
      monthUnits: ctx.monthUnits || [],
      scope: ctx.unit.prerequisite
    }, null, 2),
    lessonBrief(ctx)
  ].join('\n');
}

function coverPrompt(missing, doc) {
  return [
    '아래 하위 항목이 개념과 예문에 없다. 개념 카드나 예문을 보완한 concepts 배열 전체를 반환하라.',
    JSON.stringify(missing),
    JSON.stringify((doc.concepts || []).map((c) => ({ subtitle: c.subtitle, explanation: c.explanation })))
  ].join('\n');
}

function lintFixPrompt(issues, doc) {
  return [
    '아래 지적만 고쳐라. fixes에는 문항 id와 고친 필드, conceptFixes에는 개념 index와 고친 explanation.',
    JSON.stringify(issues),
    '스키마: {"fixes":[],"conceptFixes":[]}'
  ].join('\n');
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function cleanText(value, max) {
  let s = String(value == null ? '' : value).replace(/[ \t]+\n/g, '\n').trim();
  s = s.replace(/\{\{\s*target\s*[:：]\s*([\s\S]*?)\s*\}\}/g, '<u>$1</u>');
  s = s.replace(/\{\{\s*target\b[^}<]{0,80}/g, '');
  if (s.length <= max) return s;
  let cut = s.slice(0, max);
  const open = Math.max(cut.lastIndexOf('{{'), cut.lastIndexOf('<u>'));
  const close = Math.max(cut.lastIndexOf('}}'), cut.lastIndexOf('</u>'));
  if (open > close) cut = cut.slice(0, open).trim();
  return cut;
}

function sanitizeOutline(raw) {
  const subpoints = asArray(raw && raw.subpoints).map((sp, i) => ({
    id: cleanText(sp && sp.id, 24) || ('s' + (i + 1)),
    text: cleanText(sp && sp.text, 160),
    keywords: asArray(sp && sp.keywords).map((k) => cleanText(k, 40)).filter(Boolean).slice(0, 6)
  })).filter((sp) => sp.text || sp.keywords.length).slice(0, 8);
  const excluded = asArray(raw && raw.excluded).map((x) => cleanText(x, 120)).filter(Boolean).slice(0, 8);
  return { subpoints, excluded };
}

function sanitizeExample(ex) {
  const type = ex && ex.type === 'printed' ? 'printed' : 'lecture_only';
  return {
    type,
    en: cleanText(ex && ex.en, 240),
    ko: cleanText(ex && ex.ko, 180)
  };
}

function sanitizeConcept(raw) {
  return {
    subtitle: cleanText(raw && raw.subtitle, 80),
    explanation: cleanText(raw && raw.explanation, 700),
    teacher_cue: cleanText(raw && raw.teacher_cue, 320),
    examples: asArray(raw && raw.examples).map(sanitizeExample).filter((ex) => ex.en || ex.ko).slice(0, 4)
  };
}

function sanitizeProblem(raw, id) {
  return {
    id,
    type: cleanText(raw && raw.type, 24) || '단답형',
    question: cleanText(raw && raw.question, 800),
    answer: cleanText(raw && raw.answer, 400),
    explanation: cleanText(raw && raw.explanation, 500),
    wrong_note_guide: cleanText(raw && raw.wrong_note_guide, 240)
  };
}

function takeProblems(rawItems, prefix, count) {
  return asArray(rawItems).slice(0, count).map((item, i) => sanitizeProblem(item, prefix + '_' + (i + 1)));
}

function teachRoot(teach) {
  if (!teach || typeof teach !== 'object') return {};
  if (teach.document && typeof teach.document === 'object') {
    return Object.assign({}, teach, teach.document);
  }
  return teach;
}

function sanitizeStepTables(raw) {
  return asArray(raw).map((table) => {
    const headers = asArray(table && table.headers).map((cell) => cleanText(cell, 40)).filter(Boolean).slice(0, 5);
    const width = headers.length;
    const rows = asArray(table && table.rows).map((row) => {
      const cells = asArray(row).map((cell) => cleanText(cell, 180));
      while (cells.length < width) cells.push('');
      return cells.slice(0, width);
    }).filter((row) => row.some(Boolean)).slice(0, 8);
    return {
      table_title: cleanText(table && (table.table_title || table.title), 80),
      headers,
      rows
    };
  }).filter((table) => table.headers.length >= 2 && table.rows.length >= 1).slice(0, 2);
}

function assembleDoc(ctx, teach, buckets, counts) {
  teach = teachRoot(teach);
  const note = (teach && teach.note_example) || {};
  const rawConcepts = asArray(teach.concepts).length
    ? teach.concepts
    : asArray(teach.concept_cards || teach.cards);
  const advanced = buckets.advanced || {};
  const csatRaw = advanced.csat_preview || null;
  const doc = {
    unit_number: ctx.unit.number,
    part_title: ctx.volume ? ('Part ' + String(ctx.volume.volume).padStart(2, '0') + '. ' + ctx.volume.title) : '',
    title: ctx.unit.title,
    prerequisite_rule: [ctx.unit.prerequisite].concat(ctx.later.map((u) => u.code + '강 배제')).filter(Boolean).join(' / '),
    note_example: {
      title: cleanText(note.title, 80),
      lines: asArray(note.lines).map((line) => cleanText(line, 180)).filter(Boolean).slice(0, 12)
    },
    step1_tables: sanitizeStepTables((teach && teach.step1_tables) || note.step1_tables),
    concepts: asArray(rawConcepts).map(sanitizeConcept).filter((c) => c.subtitle || c.explanation).slice(0, 4),
    self_sentence_prompt: {
      instruction: cleanText(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.instruction, 240),
      prompts: asArray(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.prompts).map((p) => cleanText(p, 160)).filter(Boolean).slice(0, 3),
      grading_criteria: cleanText(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.grading_criteria, 240)
    },
    problems: {
      concept_check: takeProblems(buckets.concept_check && buckets.concept_check.items, 'cc', counts.concept_check),
      basic: takeProblems(buckets.basic && buckets.basic.items, 'bs', counts.basic),
      advanced: takeProblems(advanced.items, 'adv', counts.advanced),
      reserve: takeProblems(advanced.reserve, 'rsv', counts.reserve)
    }
  };
  if (csatRaw && (csatRaw.question || csatRaw.passage)) {
    doc.problems.csat_preview = {
      id: 'csat_1',
      source_note: cleanText(csatRaw.source_note, 80),
      passage: cleanText(csatRaw.passage, 1600),
      question: cleanText(csatRaw.question, 1200),
      answer: cleanText(csatRaw.answer, 300),
      explanation: cleanText(csatRaw.explanation, 400),
      high_school_bridge: cleanText(csatRaw.high_school_bridge, 240)
    };
  }
  return doc;
}

function listProblems(doc) {
  const problems = (doc && doc.problems) || {};
  return []
    .concat(asArray(problems.concept_check))
    .concat(asArray(problems.basic))
    .concat(asArray(problems.advanced))
    .concat(asArray(problems.reserve))
    .concat(problems.csat_preview ? [problems.csat_preview] : []);
}

function findProblem(doc, id) {
  const problems = doc.problems || {};
  const keys = ['concept_check', 'basic', 'advanced', 'reserve'];
  for (const key of keys) {
    const list = asArray(problems[key]);
    const index = list.findIndex((item) => item && item.id === id);
    if (index >= 0) return { key, index, item: list[index] };
  }
  if (problems.csat_preview && problems.csat_preview.id === id) {
    return { key: 'csat_preview', item: problems.csat_preview };
  }
  return null;
}

function applyProblemPatch(doc, patch) {
  if (!patch || !patch.id) return false;
  const found = findProblem(doc, patch.id);
  if (!found) return false;
  const next = Object.assign({}, found.item, sanitizeProblem(patch, patch.id));
  if (found.key === 'csat_preview') doc.problems.csat_preview = Object.assign({}, found.item, next);
  else doc.problems[found.key][found.index] = next;
  return true;
}

function applyConceptFixes(doc, fixes) {
  asArray(fixes).forEach((fix) => {
    const index = Number(fix && fix.index);
    if (!doc.concepts[index]) return;
    if (fix.explanation) doc.concepts[index].explanation = cleanText(fix.explanation, 700);
    if (fix.teacher_cue) doc.concepts[index].teacher_cue = cleanText(fix.teacher_cue, 320);
  });
}

function normAnswer(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[①②③④⑤]/g, (ch) => String('①②③④⑤'.indexOf(ch) + 1))
    .replace(/[^a-z0-9가-힣]+/g, '')
    .trim();
}

function sameAnswer(expected, given) {
  const a = normAnswer(expected);
  const b = normAnswer(given);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 8 && (a.includes(b) || b.includes(a))) return true;
  return false;
}

function mismatches(doc, solved) {
  const byId = new Map();
  asArray(solved && solved.answers).forEach((row) => {
    if (row && row.id) byId.set(String(row.id), row.answer);
  });
  const bad = [];
  listProblems(doc).forEach((item) => {
    if (!byId.has(item.id)) return;
    if (!sameAnswer(item.answer, byId.get(item.id))) {
      bad.push({
        id: item.id,
        type: item.type,
        question: item.question,
        printed_answer: item.answer,
        solved_answer: byId.get(item.id)
      });
    }
  });
  return bad;
}

function studentBlob(doc) {
  return JSON.stringify({
    note: doc.note_example,
    step1_tables: doc.step1_tables,
    concepts: (doc.concepts || []).map((c) => ({ subtitle: c.subtitle, explanation: c.explanation, examples: c.examples })),
    writing: doc.self_sentence_prompt,
    problems: doc.problems
  });
}

function missingSubpoints(doc, subpoints) {
  const blob = studentBlob(doc).toLowerCase();
  return asArray(subpoints).filter((sp) => {
    const keys = asArray(sp.keywords).map((k) => String(k).toLowerCase()).filter((k) => k.length >= 2);
    if (!keys.length) return false;
    return !keys.some((k) => blob.includes(k));
  });
}

function lintUnit(doc, counts) {
  const hard = [];
  const soft = [];
  const blob = studentBlob(doc);
  if (BANNED.test(blob)) hard.push('학생용 문장에 금지 표현이 있습니다.');
  if (/\{\{\s*target\b/.test(blob)) hard.push('{{target}} 표기가 남아 있습니다. 밑줄은 <u>단어</u>만 씁니다.');
  const concepts = asArray(doc.concepts);
  if (concepts.length < 3) hard.push('개념 카드가 3개보다 적습니다.');
  const groups = [
    ['concept_check', counts && counts.concept_check],
    ['basic', counts && counts.basic],
    ['advanced', counts && counts.advanced]
  ];
  groups.forEach(([key, want]) => {
    const list = asArray(doc.problems && doc.problems[key]);
    const floor = want ? Math.ceil(want * 0.7) : 1;
    if (list.length < floor) hard.push(key + ' 문항이 ' + list.length + '개입니다.');
    list.forEach((item) => {
      if (!item.question || !item.answer) hard.push((item.id || key) + ' 문항이 비어 있습니다.');
      if (item.question && /\{\{/.test(item.question) && !/\{\{\s*(hl|blank|symbol)\s*[:：]/.test(item.question)) {
        soft.push((item.id || key) + ' 문항에 깨진 표시가 있습니다.');
      }
      if (item.question && /[①②③④⑤⑥⑦⑧⑨⑩]/.test(item.question)) {
        soft.push((item.id || key) + ' 문항에 원문자가 있습니다.');
      }
      if (item.question && item.answer && leaksAnswer(item.question, item.answer)) {
        hard.push((item.id || key) + ' 문항에 정답이 드러납니다.');
      }
      if (item.question && /[가-힣].{0,24}:\s*[A-Z]/.test(item.question) && !item.question.includes('\n')) {
        soft.push((item.id || key) + ' 지시문과 영어가 한 줄에 있습니다.');
      }
    });
  });
  if (/(에요|예요|해요|돼요|하죠|네요|까요|지요|이죠|군요)/.test(blob)) soft.push('해요체가 남아 있습니다.');
  return { hard, soft };
}

function csatReady(raw) {
  const box = raw && (raw.csat_preview || raw.csatPreview);
  return !!(box && (box.question || box.passage));
}

async function ensureCsat(ask, system, prompt, current) {
  if (csatReady(current)) return current;
  const again = await ask('problems', {
    system,
    prompt: prompt + '\n직전 응답에 수능 맛보기가 없다. 기존 items는 유지하고 csat_preview 객체를 넣어라. passage는 영어 5~8문장의 한 문단 하나다. question에 지문을 다시 붙이지 마라. 선지는 5개이고 1) 2) 3) 4) 5)로 시작하라. 원문자와 {{target}}는 쓰지 마라. 기출을 정확히 기억하면 연도·시험·문항 번호를 적고, 아니면 source_note를 "수능 유형 연습 지문"으로 둬라.',
    bucket: 'advanced',
    count: 1
  });
  if (!csatReady(again)) return current;
  const next = Object.assign({}, current);
  next.csat_preview = again.csat_preview || again.csatPreview;
  if (!asArray(next.reserve).length && asArray(again.reserve).length) next.reserve = again.reserve;
  return next;
}

function leaksAnswer(question, answer) {
  const q = String(question || '');
  const a = String(answer || '').trim();
  if (a.length < 2) return false;
  if (q.includes('정답') && q.includes(a)) return true;
  const paren = q.match(/_{2,}[^\n]{0,8}[([（]\s*([^)\]）]{1,40})/);
  if (paren && normAnswer(paren[1]) === normAnswer(a)) return true;
  return false;
}

async function runDraft(ctx, ask, onProgress) {
  const report = onProgress || function () {};
  const counts = targetCounts(ctx.unit);
  report({ pct: 8, message: '개요를 나눕니다. 다음 강의 내용은 빼 둡니다.' });
  const outline = sanitizeOutline(await ask('outline', {
    system: '중등 영문법 단원 개요 편집자.\n' + RULES,
    prompt: outlinePrompt(ctx)
  }));

  report({ pct: 24, message: '개념 쪽을 씁니다.' });
  let teach = await ask('teach', {
    system: '중등 영문법 교재의 개념 쪽을 쓰는 편집자.\n' + RULES,
    prompt: teachPrompt(ctx, outline.subpoints, counts)
  });
  if (asArray(teachRoot(teach).concepts).length < 3) {
    report({ pct: 30, message: '개념 카드가 부족해 개념만 다시 씁니다.' });
    teach = await ask('teach', {
      system: '중등 영문법 교재의 개념 쪽을 쓰는 편집자.\n' + RULES,
      prompt: teachPrompt(ctx, outline.subpoints, counts)
        + '\nconcepts는 JSON 최상위 배열이고 반드시 4개다. 각 원소는 subtitle, explanation, teacher_cue, examples를 가진다.'
    });
  }

  report({ pct: 42, message: '문제를 씁니다.' });
  const buckets = {};
  const order = ['concept_check', 'basic', 'advanced'];
  for (let i = 0; i < order.length; i++) {
    const bucket = order[i];
    report({ pct: 42 + i * 8, message: bucket + ' 문항을 씁니다.' });
    const prompt = problemsPrompt(ctx, bucket, counts[bucket], outline.subpoints, {
      csat: bucket === 'advanced' && !ctx.unit.preview
    });
    const system = '중등 영문법 교재 문항 작성자.\n' + RULES;
    buckets[bucket] = await ask('problems', {
      system,
      prompt,
      bucket,
      count: counts[bucket]
    });
    if (bucket === 'advanced' && !ctx.unit.preview && !csatReady(buckets[bucket])) {
      report({ pct: 64, message: '수능 맛보기가 빠져 한 번 더 씁니다.' });
      buckets[bucket] = await ensureCsat(ask, system, prompt, buckets[bucket]);
    }
  }

  let doc = assembleDoc(ctx, teach, buckets, counts);
  const warnings = [];
  if (!ctx.unit.preview && !(doc.problems.csat_preview && (doc.problems.csat_preview.question || doc.problems.csat_preview.passage))) {
    warnings.push('3차 관문에 수능 맛보기가 없습니다.');
  }
  const missing = missingSubpoints(doc, outline.subpoints);
  if (missing.length) {
    report({ pct: 66, message: '개요에만 있고 본문에 없는 요소를 채웁니다.' });
    const covered = await ask('cover', {
      system: '빠진 문법 요소만 개념 카드에 보충하는 편집자.\n' + RULES,
      prompt: coverPrompt(missing, doc)
    });
    if (covered && Array.isArray(covered.concepts) && covered.concepts.length) {
      const next = covered.concepts.map(sanitizeConcept).filter((c) => c.subtitle || c.explanation).slice(0, 4);
      if (next.length >= 3 && next.length >= doc.concepts.length) doc.concepts = next;
      else warnings.push('빠진 요소 보충이 개념 카드를 줄여 원래 개념을 유지했습니다.');
    }
  }

  return verifyDraft(doc, counts, ask, report, warnings);
}

async function verifyDraft(doc, counts, ask, report, warnings) {
  report({ pct: 78, message: 'Gemini가 정답을 가리고 다시 풉니다.' });
  try {
    const solved = await ask('blind', {
      system: '정답을 보지 않고 중등 영문법 문항만 푸는 채점자. JSON만 반환하라.',
      prompt: blindPrompt(doc),
      items: listProblems(doc).map((p) => ({ id: p.id, type: p.type, question: p.question }))
    });
    const bad = mismatches(doc, solved).slice(0, 8);
    if (bad.length) {
      report({ pct: 90, message: '답이 갈린 문항 ' + bad.length + '개를 다시 씁니다.' });
      const rewritten = await ask('rewrite', {
        system: '답이 갈린 문항만 새로 쓰는 출제자.\n' + RULES,
        prompt: rewritePrompt(bad),
        items: bad
      });
      asArray(rewritten && rewritten.items).forEach((item) => applyProblemPatch(doc, item));
      warnings.push('다시 푼 답과 달라 교체한 문항 ' + bad.length + '개');
    }
  } catch (e) {
    if (e && e.code === 'SKIP_BLIND') warnings.push(e.message);
    else throw e;
  }

  let lint = lintUnit(doc, counts);
  if (lint.hard.length) {
    report({ pct: 94, message: '금지 표현과 정답 노출을 고칩니다.' });
    const fixed = await ask('lintfix', {
      system: '검수 지적만 고치는 편집자.\n' + RULES,
      prompt: lintFixPrompt(lint.hard, doc)
    });
    asArray(fixed && fixed.fixes).forEach((fix) => applyProblemPatch(doc, fix));
    applyConceptFixes(doc, fixed && fixed.conceptFixes);
    lint = lintUnit(doc, counts);
  }
  if (lint.hard.length) {
    const err = new Error(lint.hard.slice(0, 4).join(' '));
    err.statusCode = 502;
    throw err;
  }
  report({ pct: 97, message: '조판합니다.' });
  return {
    doc,
    warnings: warnings.concat(lint.soft),
    counts
  };
}

async function runReviewDraft(ctx, ask, onProgress) {
  const report = onProgress || function () {};
  const counts = reviewCounts(ctx.unit);
  report({ pct: 12, message: '이번 달 단원을 모아 정리합니다. 새 개념은 넣지 않습니다.' });
  let summary = await ask('review-summary', {
    system: '중등 영문법 누적복습 정리 편집자. 새 문법을 도입하지 마라.\n' + RULES,
    prompt: reviewSummaryPrompt(ctx)
  });
  if (asArray(teachRoot(summary).concepts).length < 3) {
    report({ pct: 22, message: '정리 카드가 부족해 다시 씁니다.' });
    const again = await ask('review-summary', {
      system: '중등 영문법 누적복습 정리 편집자. 새 문법을 도입하지 마라.\n' + RULES,
      prompt: reviewSummaryPrompt(ctx) + '\nconcepts는 최상위 배열로 4개다. 각 원소에 subtitle과 explanation을 넣어라.'
    });
    if (asArray(teachRoot(again).concepts).length >= 3) summary = again;
  }
  report({ pct: 36, message: '누적 문제를 씁니다. 명세에 적힌 범위만 출제합니다.' });
  const buckets = {};
  const order = ['concept_check', 'basic', 'advanced'];
  for (let i = 0; i < order.length; i++) {
    const bucket = order[i];
    const prompt = problemsPrompt(ctx, bucket, counts[bucket], [], {
      csat: bucket === 'advanced'
    }) + '\n이번 권의 개념 단원: ' + JSON.stringify(ctx.monthUnits || []);
    const system = '중등 영문법 누적복습 출제자. 지정된 선행 범위 밖 문법은 넣지 마라.\n' + RULES;
    buckets[bucket] = await ask('problems', {
      system,
      prompt,
      bucket,
      count: counts[bucket]
    });
    if (bucket === 'advanced' && !csatReady(buckets[bucket])) {
      report({ pct: 58, message: '수능 맛보기가 빠져 한 번 더 씁니다.' });
      buckets[bucket] = await ensureCsat(ask, system, prompt, buckets[bucket]);
    }
  }
  const doc = assembleDoc(ctx, summary, buckets, counts);
  doc.unit_kind = 'review';
  const warnings = [];
  if (!(doc.problems.csat_preview && (doc.problems.csat_preview.question || doc.problems.csat_preview.passage))) {
    warnings.push('3차 관문에 수능 맛보기가 없습니다.');
  }
  const checked = await verifyDraft(doc, counts, ask, report, warnings);
  checked.counts = counts;
  return checked;
}

module.exports = {
  BANNED,
  targetCounts,
  chapterFocus,
  formatPlan,
  teachPrompt,
  reviewSummaryPrompt,
  problemsPrompt,
  buildContext,
  attachNeighbors,
  extractJson,
  lintUnit,
  sameAnswer,
  runDraft,
  runReviewDraft,
  reviewCounts,
  sanitizeStepTables,
  assembleDoc,
  listProblems
};
