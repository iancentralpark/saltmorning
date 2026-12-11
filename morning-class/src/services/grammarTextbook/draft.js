'use strict';

/**
 * Phase 2 — draft one concept unit from the curriculum.
 *
 * Order:
 *   outline (this lecture only; later lectures stay out)
 *   teach (note, concepts, writing)
 *   problems (concept check, basic, advanced + CSAT + reserve)
 *   cover (only if a planned keyword never appeared)
 *   Claude fact-fix of flagged items
 *   Gemini blind solve; Claude rewrites items whose answers disagree
 *   deterministic lint
 *
 * `ask(stage, payload)` returns parsed JSON. The service passes a live
 * model; tests pass a stub.
 */

const BANNED = /인강|강의\s*시청|인강\s*필기|인강\s*받아쓰기|인강시청|인강\s*집중예문|노트필기표준|뼈대잡기|Ch\.?\s*0/i;

function reviewCounts(unit) {
  const heavy = [32, 66, 82, 100].indexOf(Number(unit && unit.number)) >= 0;
  const total = heavy ? 56 : 36;
  const conceptCheck = heavy ? 16 : 12;
  const basic = heavy ? 22 : 14;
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
  'STEP 1 노트는 뼈대와 핵심 용어만 적는다. 풀이 문장과 예문은 STEP 2에만 둔다. 같은 문장을 노트와 개념 설명에 반복하지 마라.',
  '학생 페이지에 형광펜을 치라고 적지 마라. 그 지시는 teacher_cue에만 둔다.',
  '받아 적는 칸은 {{blank:받아 적을 말}}이다. 한 개념 설명에 빈칸을 5개 이상 둔다. 공식, 용어, 대비되는 말, 예외 단어를 뚫고, 조사와 문장 전체를 뚫지 마라. 빈칸 하나는 1단어에서 6단어다.',
  '노트 줄마다 받아 적을 핵심어를 {{blank:}}로 하나 이상 둔다. {{hl:}}은 보이게 두는 강조이고, 같은 말을 hl과 blank에 동시에 넣지 마라.',
  '중요는 그 문장 끝에 {{symbol:star}}만 쓴다. 예외와 주의는 {{symbol:trap}}만 쓴다. 번개, 느낌표, 다른 기호 문자를 만들지 마라.',
  '빈칸 바로 뒤 괄호에 정답을 적지 마라.',
  '지시문과 영어 문장은 줄바꿈으로 나눈다. 한 줄에서 콜론으로 붙이지 마라.',
  '토큰은 {{hl:표시}}, {{blank:정답}}, {{target:밑줄}}, {{symbol:star}}, {{symbol:trap}}만 쓴다. 토큰 바깥에 중괄호 코드를 남기지 마라.',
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
    '형식은 주관식을 더 많이 쓴다. 개념확인은 전부 주관식, 기초는 주관식 3분의 2 이상, 실전은 주관식 절반 이상이다.',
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
    'note_example.lines는 6~8줄의 뼈대다. 공식, 용어, 대비만 적고 예문 풀이는 넣지 마라. 각 줄의 공식이나 용어는 {{blank:}}로 뚫어라.',
    '개념 카드는 3개 또는 4개. 각 카드 explanation은 2~3문장의 문단 하나 또는 둘이다. 각 explanation의 빈칸은 5개 이상이다.',
    '각 카드에 printed 예문 1개, lecture_only 예문 1개만 넣어라.',
    '카드 설명은 노트의 문장을 다시 쓰지 마라. 노트는 골격, 카드는 그 골격의 뜻과 예문이다.',
    '중요 규칙 문장 끝에는 {{symbol:star}}, 예외나 주의 문장 끝에는 {{symbol:trap}}을 단다.',
    'worked_examples는 정확히 3개다. level은 쉬움, 보통, 어려움을 각 1개. 각 원소는 level, question, solution이다.',
    'worked question은 설명 직후에 교사가 같이 푸는 문제다. 정답을 문제 안에 적지 마라.',
    'worked solution은 교사가 말로 푸는 4~6문장이다. 어느 단어를 먼저 보는지, 왜 그 형태가 되는지, 함정을 적는다. 각 solution의 핵심어 빈칸은 3개 이상이다.',
    'self_sentence_prompt.prompts는 3개. 지시문은 격식체로 써라.',
    '하위 항목을 설명과 예문에 실제로 넣어라: ' + JSON.stringify(subpoints),
    '문항 수 계획은 참고만 하라: ' + JSON.stringify(counts),
    lessonBrief(ctx),
    '',
    JSON.stringify({ unit: ctx.unit, later: ctx.later, volume: ctx.volume }, null, 2)
  ].join('\n');
}

function typeBrief(bucket) {
  if (bucket === 'concept_check') {
    return [
      '이 묶음은 짧은 주관식만 쓴다. 5지선다를 넣지 마라.',
      'type을 다음 가운데에서 고르고, 형태확인·문장빈칸·괄호선택·직역을 각각 2개 이상 넣어라.',
      '형태확인: 이번 문법의 형태나 이름을 쓰게 한다.',
      '문장빈칸: 영어 문장 안에 ______ 를 두고 한두 단어를 쓰게 한다.',
      '괄호선택: ( A / B ) 가운데 알맞은 것을 쓰게 한다. ①② 번호를 쓰지 마라.',
      '직역: 영어 문장을 단어 순서대로 한국어로 옮기게 한다. 지시문에 의역하지 말라고 적는다.'
    ].join('\n');
  }
  if (bucket === 'basic') {
    return [
      '주관식을 3분의 2 이상으로 한다. 객관식은 4개를 넘기지 마라.',
      '배열 2, 고쳐쓰기 2, 영작 2, 직역 1, 대화빈칸 1, 문장전환 1을 넣어라.',
      '배열: 단어 조각을 주고 영어 문장으로 쓰게 한다.',
      '고쳐쓰기: 틀린 한 부분을 찾아 고친 문장과 이유를 쓰게 한다.',
      '영작: 우리말과 조건을 주고 영어 문장을 쓰게 한다.',
      '대화빈칸: A/B 대화 2~4줄과 빈칸.',
      '문장전환: 같은 뜻을 이번 문법의 다른 형태로 바꾸게 한다.'
    ].join('\n');
  }
  return [
    '주관식을 절반 이상으로 한다.',
    '문단오류 1, 문단용법 1, 네모짝짓기 1, 틀린개수 1, 문장삽입 1, 영작 1, 고쳐쓰기 1을 넣어라.',
    '문단오류: 서로 이어진 영어 문단 4~6문장. 틀린 문장을 찾아 고치게 한다. 서로 관계없는 문장 나열은 문단이 아니다.',
    '문단용법: 서로 이어진 영어 문단에서, 형태는 같아도 쓰임이 다른 곳이나 이번 문법과 다른 쓰임을 찾게 한다.',
    '네모짝짓기: 본문에 (A)[가 / 나], (B)[가 / 나]를 넣고 알맞은 짝을 고르게 한다.',
    '틀린개수: 짧은 문장 다섯 개 가운데 틀린 개수.',
    '문장삽입: 문단, 넣을 문장, 위치 ①~⑤.',
    '객관식 발문은 중학 내신 말투로 쓴다. 다음 중, 윗글, 밑줄 친.'
  ].join('\n');
}

function csatBrief() {
  return [
    'csat_preview는 실제 기출 원문 하나다. 문장과 선지를 기억으로 지어내거나 변형하지 마라.',
    '연도, 시험, 문항 번호를 정확히 아는 기출만 써라. 이번 강의의 문법과 맞는 것만 고른다.',
    'source_note 형식은 다음 중 하나다.',
    '2024학년도 대학수학능력시험 영어 29번',
    '2023년 9월 고3 한국교육과정평가원 모의평가 29번',
    '2022년 11월 고1 전국연합학력평가 29번',
    '학년, 연도, 모의고사라면 월, 시험 이름, 문항 번호를 모두 넣어라.',
    '변형, 재구성, 유형 연계, 비슷한 문제라는 말을 쓰지 마라.',
    'passage는 그 문항의 영어 원문, question은 발문과 선지, answer는 그 시험의 정답이다.'
  ].join('\n');
}

function problemsPrompt(ctx, bucket, count, subpoints, opts) {
  opts = opts || {};
  const extra = bucket === 'advanced'
    ? (opts.csat
      ? 'items ' + count + '개에 더해 csat_preview 1개와 reserve 4개를 반드시 넣어라. csat_preview를 null로 두지 마라.\n' + csatBrief()
      : 'items ' + count + '개와 reserve 4개만 넣어라. csat_preview는 null로 둬라.')
    : 'items ' + count + '개만 넣어라.';
  return [
    '문제 묶음 "' + bucket + '"만 작성하라. 지시문은 격식체로 써라.',
    extra,
    '각 문항 필드: type, question, answer, explanation, wrong_note_guide.',
    'type은 내부 분류다. 학생에게 보일 문장에 유형 이름을 적지 마라.',
    'type 값은 형태확인, 문장빈칸, 괄호선택, 직역, 배열, 고쳐쓰기, 영작, 대화빈칸, 문장전환, 문단오류, 문단용법, 네모짝짓기, 틀린개수, 문장삽입, 객관식만 쓴다.',
    typeBrief(bucket),
    '하위 항목: ' + JSON.stringify(subpoints.map((s) => s.text || s.keywords)),
    lessonBrief(ctx),
    '배제: ' + JSON.stringify(ctx.later),
    '',
    '스키마: {"items":[],"reserve":[],"csat_preview":null}'
  ].join('\n');
}

function factPrompt(doc) {
  const items = listProblems(doc).map((p) => ({
    id: p.id,
    type: p.type,
    question: p.question,
    answer: p.answer,
    explanation: p.explanation
  }));
  return [
    '틀린 문항만 fixes에 넣어라. 맞는 문항은 넣지 마라.',
    '고칠 때는 그 문항의 type, question, answer, explanation, wrong_note_guide를 모두 다시 써라.',
    'id가 csat_1인 수능 맛보기는 실제 기출 원문이어야 한다. 출처의 연도·시험·문항 번호가 그 문장과 맞지 않거나 문장을 변형했으면, source_note, passage, question, answer를 아는 실제 기출로 다시 써라. 지어낸 출처는 남기지 마라.',
    '개념 설명이 틀리면 conceptFixes에 {index, explanation}만 넣어라.',
    '',
    JSON.stringify({
      concepts: (doc.concepts || []).map((c, i) => ({ index: i, subtitle: c.subtitle, explanation: c.explanation })),
      items
    })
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
    JSON.stringify({ items }),
    '스키마: {"items":[{"id":"","type":"","question":"","answer":"","explanation":"","wrong_note_guide":""}]}'
  ].join('\n');
}

function reviewSummaryPrompt(ctx) {
  return [
    '누적복습 단원이다. 새 문법을 가르치지 마라.',
    '이전 강의를 번호 순서대로 다시 설명하지 마라. 명세에 적힌 범위에서 성취 기준을 표본으로 뽑아 정리하라.',
    '이번 권에서 새로 다룬 개념은 monthUnits다. 명세가 더 앞선 강의를 포함하면 그 범위도 표본으로만 다룬다.',
    'note_example.lines는 8~12줄의 정리표. 각 줄의 핵심어는 {{blank:}}로 뚫어라. concepts는 개념 단원 묶음 3개 또는 4개.',
    '각 카드 subtitle은 강 번호와 단원명. explanation은 이미 배운 내용의 짧은 회상이고 빈칸은 5개 이상이다. 예문은 복습 문장이다.',
    '중요는 {{symbol:star}}, 예외와 주의는 {{symbol:trap}}이다.',
    'worked_examples는 쉬움, 보통, 어려움 각 1개다. solution은 같이 푸는 말 4~6문장이고 빈칸은 3개 이상이다.',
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
  return String(value == null ? '' : value).replace(/\s+\n/g, '\n').trim().slice(0, max);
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
    explanation: cleanText(raw && raw.explanation, 1100),
    teacher_cue: cleanText(raw && raw.teacher_cue, 320),
    examples: asArray(raw && raw.examples).map(sanitizeExample).filter((ex) => ex.en || ex.ko).slice(0, 4)
  };
}

function canonicalType(type) {
  const t = String(type || '').replace(/\s+/g, '');
  if (!t) return '단답형';
  if (/문단오류|지문오류|찾아고치|문단.*고치/.test(t)) return '문단오류';
  if (/문단용법|다른용법|이질|문단.*용법/.test(t)) return '문단용법';
  if (/형태/.test(t)) return '형태확인';
  if (/직역/.test(t)) return '직역';
  if (/배열|unscramble/i.test(t)) return '배열';
  if (/영작|작문/.test(t)) return '영작';
  if (/대화/.test(t)) return '대화빈칸';
  if (/네모|짝짓/.test(t)) return '네모짝짓기';
  if (/개수/.test(t)) return '틀린개수';
  if (/삽입/.test(t)) return '문장삽입';
  if (/전환/.test(t)) return '문장전환';
  if (/괄호/.test(t)) return '괄호선택';
  if (/빈칸/.test(t)) return '문장빈칸';
  if (/고쳐|오류|수정/.test(t)) return '고쳐쓰기';
  if (/객관/.test(t)) return '객관식';
  return cleanText(t, 12) || '단답형';
}

function sanitizeProblem(raw, id) {
  return {
    id,
    type: canonicalType(raw && raw.type),
    question: cleanText(raw && raw.question, 1600),
    answer: cleanText(raw && raw.answer, 500),
    explanation: cleanText(raw && raw.explanation, 700),
    wrong_note_guide: cleanText(raw && raw.wrong_note_guide, 240)
  };
}

function workedLevel(value) {
  const s = String(value || '').replace(/\s+/g, '');
  if (/쉬움|기초|easy/i.test(s)) return '쉬움';
  if (/어려움|심화|hard/i.test(s)) return '어려움';
  if (/보통|기본|medium/i.test(s)) return '보통';
  return '';
}

function takeWorked(raw) {
  const found = new Map();
  asArray(raw).forEach((item) => {
    const level = workedLevel(item && item.level);
    if (!level || found.has(level)) return;
    const question = cleanText(item && item.question, 500);
    const solution = cleanText(item && item.solution, 800);
    if (!question || !solution) return;
    found.set(level, { level, question, solution });
  });
  return ['쉬움', '보통', '어려움'].map((level) => found.get(level)).filter(Boolean);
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
    concepts: asArray(rawConcepts).map(sanitizeConcept).filter((c) => c.subtitle || c.explanation).slice(0, 4),
    self_sentence_prompt: {
      instruction: cleanText(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.instruction, 240),
      prompts: asArray(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.prompts).map((p) => cleanText(p, 160)).filter(Boolean).slice(0, 3),
      grading_criteria: cleanText(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.grading_criteria, 240)
    },
    worked_examples: takeWorked(teach && (teach.worked_examples || teach.workedExamples)),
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
      source_note: cleanText(csatRaw.source_note, 160),
      passage: cleanText(csatRaw.passage, 700),
      question: cleanText(csatRaw.question, 400),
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
  if (found.key === 'csat_preview') {
    doc.problems.csat_preview = Object.assign({}, found.item, next, {
      source_note: cleanText(patch.source_note || found.item.source_note, 160),
      passage: cleanText(patch.passage || found.item.passage, 700),
      high_school_bridge: cleanText(patch.high_school_bridge || found.item.high_school_bridge, 240)
    });
  } else doc.problems[found.key][found.index] = next;
  return true;
}

function applyConceptFixes(doc, fixes) {
  asArray(fixes).forEach((fix) => {
    const index = Number(fix && fix.index);
    if (!doc.concepts[index]) return;
    if (fix.explanation) doc.concepts[index].explanation = cleanText(fix.explanation, 1100);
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
      if (item.question && /\{\{/.test(item.question) && !/\{\{(hl|blank|target|symbol):/.test(item.question)) {
        soft.push((item.id || key) + ' 문항에 깨진 표시가 있습니다.');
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

function blankCount(text) {
  return (String(text || '').match(/\{\{\s*blank\s*:/gi) || []).length;
}

function teachGaps(teach) {
  const root = teachRoot(teach);
  const gaps = [];
  asArray(root.concepts).forEach((card, index) => {
    if (blankCount(card && card.explanation) < 4) gaps.push('개념 ' + (index + 1) + ' 빈칸이 적다');
  });
  const lines = asArray(root.note_example && root.note_example.lines);
  const lined = lines.filter((line) => blankCount(line) > 0).length;
  if (lines.length && lined < Math.min(4, lines.length)) gaps.push('노트 빈칸이 적다');
  const worked = takeWorked(root.worked_examples || root.workedExamples);
  ['쉬움', '보통', '어려움'].forEach((level) => {
    const hit = worked.find((item) => item.level === level);
    if (!hit) gaps.push('함께 풀어 보기 ' + level + '이 없다');
    else if (blankCount(hit.solution) < 3) gaps.push('함께 풀어 보기 ' + level + ' 풀이 빈칸이 적다');
  });
  return gaps;
}

function teachFixPrompt(teach, gaps) {
  const root = teachRoot(teach);
  return [
    '아래만 보강하라. 새 문법을 넣지 마라.',
    '각 개념 explanation의 핵심어 빈칸은 5개 이상. 노트 줄마다 핵심어 빈칸을 하나 이상.',
    'worked_examples는 쉬움, 보통, 어려움 각 1개. solution 빈칸은 3개 이상.',
    '중요는 {{symbol:star}}, 예외와 주의는 {{symbol:trap}}.',
    '부족한 곳: ' + gaps.join(', '),
    JSON.stringify({
      note_example: root.note_example || {},
      concepts: asArray(root.concepts).map((card) => ({
        subtitle: card.subtitle,
        explanation: card.explanation,
        teacher_cue: card.teacher_cue,
        examples: card.examples
      })),
      worked_examples: root.worked_examples || root.workedExamples || [],
      self_sentence_prompt: root.self_sentence_prompt || {}
    }),
    '스키마는 note_example, concepts, worked_examples, self_sentence_prompt를 가진 객체다.'
  ].join('\n');
}

function mergeTeach(base, extra) {
  const current = teachRoot(base);
  const next = teachRoot(extra);
  const merged = Object.assign({}, current);
  const nextConcepts = asArray(next.concepts);
  if (nextConcepts.length >= 3 && nextConcepts.length >= asArray(current.concepts).length) {
    merged.concepts = nextConcepts;
  }
  if (next.note_example && asArray(next.note_example.lines).length) merged.note_example = next.note_example;
  if (takeWorked(next.worked_examples || next.workedExamples).length >= takeWorked(current.worked_examples || current.workedExamples).length) {
    merged.worked_examples = next.worked_examples || next.workedExamples;
  }
  if (next.self_sentence_prompt) merged.self_sentence_prompt = next.self_sentence_prompt;
  return merged;
}

async function ensureTeach(ask, teach, report) {
  const gaps = teachGaps(teach);
  if (!gaps.length) return teach;
  report({ pct: 34, message: '설명 빈칸과 함께 풀어 보기를 채웁니다.' });
  const again = await ask('teach-fix', {
    system: '개념 쪽의 받아쓰기 칸과 예시 풀이만 보강하는 편집자.\n' + RULES,
    prompt: teachFixPrompt(teach, gaps)
  });
  return mergeTeach(teach, again);
}

const TYPE_NEED = {
  형태확인: 2,
  문장빈칸: 2,
  괄호선택: 2,
  직역: 2,
  배열: 2,
  고쳐쓰기: 2,
  영작: 2,
  문단오류: 1,
  문단용법: 1,
  대화빈칸: 1,
  문장전환: 1,
  네모짝짓기: 1,
  틀린개수: 1,
  문장삽입: 1
};

function typeNeed(counts) {
  const total = counts && counts.total ? counts.total : 50;
  if (total <= 20) {
    return {
      형태확인: 1,
      문장빈칸: 1,
      괄호선택: 1,
      직역: 1,
      배열: 1,
      영작: 1,
      고쳐쓰기: 1,
      문단오류: 1
    };
  }
  const need = Object.assign({}, TYPE_NEED);
  if (total <= 40) Object.keys(need).forEach((key) => { need[key] = 1; });
  return need;
}

function typeTally(doc) {
  const have = {};
  listProblems(doc).forEach((item) => {
    if (!item || item.id === 'csat_1') return;
    const key = canonicalType(item.type);
    have[key] = (have[key] || 0) + 1;
  });
  return have;
}

function missingTypes(doc, counts) {
  const need = typeNeed(counts);
  const have = typeTally(doc);
  return Object.keys(need)
    .filter((key) => (have[key] || 0) < need[key])
    .map((key) => key + ' ' + (have[key] || 0) + '/' + need[key]);
}

async function ensureTypes(doc, counts, ask, report, warnings) {
  const missing = missingTypes(doc, counts);
  if (!missing.length) return;
  report({ pct: 70, message: '빠진 문제 유형을 채웁니다.' });
  const pool = listProblems(doc)
    .filter((item) => item && item.id !== 'csat_1')
    .map((item) => ({ id: item.id, type: item.type, question: item.question, answer: item.answer }));
  const repaired = await ask('types', {
    system: '빠진 유형만 기존 객관식과 단답 문항을 바꿔 쓰는 출제자. 문항 수는 늘리지 마라.\n' + RULES,
    prompt: [
      '아래 유형이 모자란다. 다른 유형의 문항을 이 유형으로 바꿔 replacements에 넣어라. id는 유지한다.',
      '문단오류와 문단용법은 서로 이어진 영어 문단 4문장 이상이다.',
      '직역은 영어를 단어 순서대로 한국어로 옮기는 문항이다.',
      '배열은 단어 조각을 문장으로 다시 쓰는 문항이다.',
      missing.join(', '),
      JSON.stringify({ items: pool }),
      '스키마: {"replacements":[{"id":"","type":"","question":"","answer":"","explanation":"","wrong_note_guide":""}]}'
    ].join('\n')
  });
  asArray(repaired && (repaired.replacements || repaired.items)).forEach((item) => applyProblemPatch(doc, item));
  const still = missingTypes(doc, counts);
  if (still.length) warnings.push('아직 적은 유형: ' + still.join(', '));
}

function csatCitationOk(note) {
  const text = String(note || '');
  if (/변형|재구성|유형\s*연계|비슷|가상|예시/.test(text)) return false;
  if (!/(19|20)\d{2}/.test(text)) return false;
  if (!/(수능|수학능력시험|모의평가|모의고사|학력평가)/.test(text)) return false;
  if (!/\d+\s*번/.test(text)) return false;
  return true;
}

function csatReady(raw) {
  const box = raw && (raw.csat_preview || raw.csatPreview);
  return !!(box && (box.question || box.passage) && csatCitationOk(box.source_note));
}

async function ensureCsat(ask, system, prompt, current) {
  if (csatReady(current)) return current;
  const again = await ask('problems', {
    system,
    prompt: prompt + '\n직전 수능 맛보기는 없거나 출처가 약하다. 기존 items는 유지하고, 연도·시험 이름·문항 번호가 있는 기출 원문 csat_preview만 다시 넣어라. 변형이라고 쓰지 마라.\n' + csatBrief(),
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
  teach = await ensureTeach(ask, teach, report);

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
  } else if (!ctx.unit.preview && !csatCitationOk(doc.problems.csat_preview && doc.problems.csat_preview.source_note)) {
    warnings.push('수능 맛보기 출처에 연도, 시험 이름, 문항 번호가 없습니다.');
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
  await ensureTypes(doc, counts, ask, report, warnings);
  report({ pct: 74, message: 'Claude가 틀린 문항만 고칩니다.' });
  const fact = await ask('fact', {
    system: '틀린 문법과 틀린 정답만 고치는 검수자. 맞는 문항은 반환하지 마라.\n' + RULES,
    prompt: factPrompt(doc)
  });
  asArray(fact && fact.fixes).forEach((fix) => applyProblemPatch(doc, fix));
  applyConceptFixes(doc, fact && fact.conceptFixes);

  report({ pct: 84, message: 'Gemini가 정답을 가리고 다시 풉니다.' });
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
  summary = await ensureTeach(ask, summary, report);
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
  } else if (!csatCitationOk(doc.problems.csat_preview.source_note)) {
    warnings.push('수능 맛보기 출처에 연도, 시험 이름, 문항 번호가 없습니다.');
  }
  const checked = await verifyDraft(doc, counts, ask, report, warnings);
  checked.counts = counts;
  return checked;
}

module.exports = {
  BANNED,
  targetCounts,
  buildContext,
  attachNeighbors,
  extractJson,
  lintUnit,
  sameAnswer,
  runDraft,
  runReviewDraft,
  reviewCounts,
  assembleDoc,
  listProblems,
  csatCitationOk,
  canonicalType
};
