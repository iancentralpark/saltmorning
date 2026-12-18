'use strict';

/**
 * Draft a concept, preview or cumulative review. All editing precedes the
 * final independent solve. Nothing below the verification gate edits copy.
 *
 * `ask(stage, payload)` returns parsed JSON. The service passes a live
 * model; tests pass a stub.
 */

const { chapterFocus, formatPlan, reviewTargets, unitGuard, scopeFaults } = require('./pedagogy');
const {
  listProblems, sameAnswer, ruleQa, csatReady, csatFault, normalizeCsat, verifyQuestions, fixChoiceBrackets, restoreBracketWord
} = require('./verification');
const curriculum = require('./curriculum.json');
const PIPELINE_VERSION = 4;
const BUCKETS = ['concept_check', 'basic', 'advanced'];
const BANNED = /인강|강의\s*시청|노트필기표준|뼈대잡기|Ch\.?\s*0/i;

function reviewCounts(unit) {
  const heavy = [32, 66, 82, 100].indexOf(Number(unit && unit.number)) >= 0;
  return {
    concept_check: 8,
    basic: heavy ? 12 : 10,
    advanced: 9,
    reserve: 4,
    total: heavy ? 29 : 27,
    heavy
  };
}

function targetCounts(unit) {
  if (unit && unit.kind === 'review') return reviewCounts(unit);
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
  const conceptCheck = 8;
  const basic = 10;
  const advanced = heavy ? 10 : (split ? 8 : 9);
  return {
    concept_check: conceptCheck,
    basic,
    advanced,
    reserve: 4,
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
      mastery: record.mastery || '',
      focus: record.focus || '',
      boundary: record.boundary || '',
      cycle: record.cycle || '',
      guard: unitGuard(record)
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
  ctx.earlier = part.filter((u) => u.number < mine && !u.preview).map(brief);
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
  'STEP 02 개념 설명은 문장 뼈대와 단서를 남기고 핵심 용어만 {{blank:정답}}으로 표시한다. 예: 주어가 하나이면 {{blank:단수}}이고 둘 이상이면 {{blank:복수}}이다. 조사·서술어는 빈칸 밖에 둔다.',
  '학생 페이지에 형광펜·별표·함정 표시를 하라고 적지 마라. 그 지시는 teacher_cue에만 둔다.',
  '빈칸 바로 뒤 괄호에 정답을 적지 마라.',
  '지시문과 영어 문장은 줄바꿈으로 나눈다. 한 줄에서 콜론으로 붙이지 마라.',
  '밑줄이 필요한 단어는 <u>단어</u>만 쓴다. {{target}}와 {{target:단어}}는 어떤 형태로도 쓰지 마라. 토큰은 {{hl:표시}}, {{blank:정답}}, {{symbol:star}}, {{symbol:trap}}만 쓴다. 토큰 바깥에 중괄호 코드를 남기지 마라.',
  '객관식 보기에 ①②③④⑤ 원문자를 쓰지 마라. 각 보기는 1) 2) 3) 4) 5)로 시작하라.',
  '발문에 ( ① ), ( ② )처럼 괄호 안에 번호를 넣어 필기 칸을 막지 마라. 번호는 괄호 밖에 1) __________ 형태로 둬라.',
  '문제의 빈칸은 괄호 ( ) 없이 반드시 밑줄(_____)로만 표기하라. 영단어 보기 없이 한글 뜻 힌트만 준 빈칸(예: (신나게))은 금지다. 단어 배열은 어순이 하나로 고정되도록 반드시 한글 해석을 함께 적어라.',
  '"이 문장에서 동사(V)는 ( ① )이고"처럼 쓰지 마라. "다음 문장에서 동사(V)와 목적어(O)를 찾아 각각 쓰시오." 다음에 V: _____ / O: _____ 줄을 둬라.',
  '"같으면 같다, 다르면 다르다고 쓰시오"를 쓰지 마라. "같으면 O, 다르면 X를 쓰시오" 또는 "각각의 품사를 쓰시오"로 써라.',
  '단어 배열은 모든 단원에서 [ word / word / word ] 형식만 쓴다.',
  '밑줄이라는 말이 발문에 있으면 문장이나 보기에 <u>단어</u>를 반드시 넣어라.',
  '영어는 대소문자를 지켜라. 문장 첫 글자는 대문자. 대명사 I는 항상 대문자. she, he, it은 문장 중간에서 소문자, 문장 처음에서만 대문자. 약어는 p.p.로 통일한다.',
  '예문 type은 printed(대표 예문) 또는 lecture_only(강의 예문). lecture_only는 학생 페이지에 한글 해석만 보이고 학생이 한 줄에 영어를 받아 적는다.',
  '독자는 초등 5학년이다. 연필로 직접 쓰며 푼다. 정답과 모범 답안은 한 줄(95자 이내)에 쓸 수 있는 길이로 하고, 긴 복문·접속사 연결 문장을 쓰지 마라.',
  '이 강의보다 뒤에 있는 강의의 핵심은 설명·예문·문제로 가르치지 마라. 이름만 예고해도 된다.',
  '출력은 JSON 한 객체. 마크다운 금지.'
].join('\n');

function lessonBrief(ctx) {
  const unit = ctx.unit || {};
  const lines = [
    '교육과정 운영 기준:',
    '예문은 이미 배운 문장 구조로 쓴다. 아직 정식으로 배우지 않은 개념이 예문에 나오면 정답의 근거로 쓰지 않고, 이번 강의 목표의 필수 조건으로 요구하지 않는다.',
    '30강 미리보기는 용어와 형태를 보여 주는 노출이며, 이후 강의의 선행 지식으로 쓰지 않는다.',
    unit.preview ? '관찰하고 따라 적는 활동만 제시한다.' : '연습은 기초 회상 20%, 이번 강의 적용 40%, 이전 개념과의 연결 20%, 오류 수정·문장 생성 20%를 기본으로 한다.',
    '이번 강의 명세:',
    unit.points || '',
    '성취 기준(평가 비율이며 생성 개수는 items 지시를 따른다): ' + (unit.mastery || unit.objective || ''),
    '제외 범위: ' + (unit.boundary || ''),
    '선행 강의: ' + (unit.prerequisite || '')
  ];
  if (unit.guard) lines.push('이 강의의 절대 규칙(어기면 폐기된다):\n' + unit.guard);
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

function referenceBrief(unit) {
  return [
    'concepts의 각 카드는 subtitle, explanation, teacher_cue, examples를 가진다. 설명에는 필기할 핵심어를 최소 1개 남기되 짧은 문장에 빈칸 수를 억지로 늘리지 마라.',
    '카드마다 서로 다른 영어 예문 3개를 순서대로 쓴다: ① type="printed" 대표 예문 1개(영어와 한글 모두 인쇄됨), ② type="lecture_only" 강의 예문 2개(학생에게는 한글 해석만 보이고 영어는 학생이 연필로 받아 적음). 강의 예문 en은 4~7단어의 짧은 문장이고 문법 포인트가 한눈에 드러나야 하며 긴 복문은 금지다. 다른 카드의 예문도 반복하지 마라. 모두 en은 빈칸 없는 완전한 영어 문장, ko는 자연스러운 한글 해석이다.',
    'self_sentence_prompt는 instruction, prompts(짧은 지시문 3개), model_answers(같은 순서의 영어 모범 문장 3개), grading_criteria(확인할 핵심 요소) 필수다.',
    unit.preview
      ? '미리보기에서는 문장 속 형태를 관찰하고 따라 쓴다. 평가, 풀이 시범, 오류 비교는 생략한다.'
      : '풀이 시범(worked_examples)은 만들지 마라. 최상위 common_mistakes에 오개념 대조 2~3개 {wrong,correct,reason}를 넣어라. wrong과 correct는 차이가 명확한 영어 문장, reason은 왜 틀리는지 설명하는 짧은 한국어다. 연습 문제와 문장을 재사용하지 마라.'
  ].join('\n');
}

function teachPrompt(ctx, subpoints, counts) {
  return [
    '개념 페이지 JSON을 작성하라. 문제 배열은 넣지 마라.',
    'STEP 1은 절대 줄글로 쓰지 마라. 단원 핵심을 step1_tables 1개 또는 2개로만 설계하라. be동사, 시제, 조동사, to부정사, 관계대명사도 같은 구조다. 주제마다 열 이름을 새로 정해라.',
    '각 표는 table_title, headers, rows를 가진다. headers는 3열 또는 4열. rows는 3행 이상 6행 이하다. 셀은 짧은 구, 공식, 예문 한 줄이다. 셀 안에 문단을 넣지 마라.',
    '형태·공식 칸과 의미 및 쓰임 칸은 학생이 강의를 보며 채우도록 핵심 키워드를 {{blank:정답}}으로 뚫어라. 한 행의 빈칸은 1개 또는 2개다(3개 이상 금지). 첫 열(품사·구분)과 둘째 열(역할·형태)을 같은 행에서 함께 뚫지 마라. 대표 예문 칸은 빈칸 없이 완전한 문장으로 둬라. 밑줄은 <u>단어</u>만 쓰고 {{target}}는 쓰지 마라.',
    '예시: {"step1_tables":[{"table_title":"to부정사의 3가지 용법","headers":["구분","형태·공식","의미 및 쓰임","대표 예문"],"rows":[["명사적 용법","to + {{blank:동사원형}} (주어·목적어·보어)","~하는 것, ~하기","To study English is fun."],["형용사적 용법","명사 + to + {{blank:동사원형}}","~할, ~하는","I have a book to read."],["부사적 용법","to + {{blank:동사원형}}","~하기 위해서 (목적)","He ran to catch the bus."]]}]}',
    'note_example.lines는 비우거나 생략하라. 파이프 줄글로 표를 대신하지 마라.',
    '개념 카드는 3개 또는 4개. 각 카드 explanation은 2~3문장의 문단 하나 또는 둘이다.',
    referenceBrief(ctx.unit),
    '빈칸은 핵심 문법 용어와 공식 키워드만 뚫어라. 조사와 이다, 한다 같은 일반 서술어는 남기고, 문단과 공식 칸의 빈칸 글자 수는 그 글의 12% 이상 30% 이하로 맞춰라.',
    '카드 설명은 노트의 문장을 다시 쓰지 마라. 노트는 골격, 카드는 그 골격의 뜻과 예문이다.',
    '하위 항목을 설명과 예문에 실제로 넣어라: ' + JSON.stringify(subpoints),
    Number(ctx.unit && ctx.unit.number) === 6
      ? '6강 STEP 01 두 번째 표("형용사에서 부사 만들기")는 기본(-ly) 행을 3번 중복하지 말고 ① 기본(-ly), ② 자음+y(-ily), ③ 형태가 같은 말(fast, early, late), ④ 불규칙(good → well) 4가지 규칙이 각각 한 행씩 골고루 들어가게 작성하라.'
      : '',
    '문항 수 계획은 참고만 하라: ' + JSON.stringify(counts),
    lessonBrief(ctx),
    '',
    JSON.stringify({ unit: ctx.unit, later: ctx.later, volume: ctx.volume }, null, 2)
  ].join('\n');
}

function priorLines(items) {
  return asArray(items).map((item) => cleanText(item && item.question, 180)).filter(Boolean);
}

const CSAT_LINES = [
  'csat_preview는 지문 1개, 발문 1개, 선지 5개다. 주제·요지·제목·목적 독해 금지. 정답 근거는 이 단원 문법이다. 쉬운 어휘와 배운 구조만 쓴다.',
  'passage는 직접 쓴 영어 5~8문장의 한 문단이다. 두 번째 지문을 붙이지 마라. question은 지문을 복사하지 않고 한국어 어법 발문 + 1) 2) 3) 4) 5)로 시작하는 서로 다른 선지 5줄이다.',
  '형식 1: 지문에 (A) [is / are], (B) [go / goes], (C) [do / does]처럼 각 두 표현을 주고 선지는 그 표현을 A – B – C 순서로 묶는다. 형식 2: 지문의 ①<u>표현</u>부터 ⑤<u>표현</u> 중 어법상 틀린 하나를 묻고 각 선지에 해당 표현을 그대로 인용한다. 선택 괄호는 반드시 [ ]로 열고 닫는다.',
  'answer는 유일한 선지 번호, explanation은 판단 근거와 오답 해설, high_school_bridge는 한 줄이다. 기출·연도 추정 금지. source_note는 "수능 유형 연습 지문"이다.',
  '발문은 물음표로 끝내면 "고르시오"를 다시 붙이지 마라. 둘 중 하나만 쓴다.'
];

function csatBrief(ctx) {
  const unit = (ctx && ctx.unit) || {};
  const lines = CSAT_LINES.slice();
  if (Number(unit.number) === 5) {
    lines.push('이 강의는 형식 3을 쓴다: 지문의 ①<u>구</u>~⑤<u>구</u> 밑줄 다섯 곳 중 정확히 한 곳만 be동사 뒤 보어(C)이고 나머지 네 곳은 모두 일반동사 뒤 목적어(O)(또는 모두 수식어(M))가 되게 쓴다. 한 문장에 밑줄을 둘 이상 두지 마라. 발문 예: 다음 글의 밑줄 친 부분 중 보어(C)인 것은? 선지 1)~5)는 각 밑줄 표현을 그대로 인용한다. 해설에 다섯 밑줄의 성분을 모두 적어라. 문장 형식 이름과 두 목적어는 쓰지 마라.');
  }
  if (Number(unit.number) === 7) {
    lines.push('7강 수능 맛보기는 수 일치(looks/look)만 묻지 말고 감각동사(look/sound/taste/feel) 뒤 형용사 보어 vs 부사(bright/brightly, good/well, happy/happily 등)와 1·2형식 보어 구별을 핵심 정답 근거로 출제하라.');
  }
  if (unit.kind === 'review') {
    lines.push('csat_preview 객체에 source_unit(이 문항이 평가하는 강 번호, 1~' + (Number(unit.number) - 1) + ' 중 정수 하나)을 반드시 넣어라.');
  }
  return lines.join('\n');
}

const TYPE_POOL = {
  concept_check: ['객관식', '괄호 선택', '단답', '빈칸'],
  basic: ['객관식', '괄호 선택', '단답', '빈칸', '영작', '문장 고쳐 쓰기', '단어 배열'],
  advanced: ['문장 고쳐 쓰기', '영작', '단어 배열', '서술형', '단답', '괄호 선택']
};

// Models default to one catch-all label ("서술형"), so the prompt states a
// concrete spread instead of only forbidding repetition.
function typeQuota(bucket, count) {
  const pool = TYPE_POOL[bucket];
  if (!pool || !(count >= 4)) return '';
  const kinds = Math.min(pool.length, Math.max(3, Math.ceil(count / 2)));
  const share = pool.slice(0, kinds).map((name) => [name, 0]);
  for (let i = 0; i < count; i++) share[i % kinds][1]++;
  return '유형 분배(type 이름 그대로, 한 유형은 최대 ' + share[0][1] + '개): ' + share.map(([name, n]) => name + ' ' + n).join(', ') + '. 소재와 문법 포인트에 맞게 순서는 바꿔도 된다.';
}

function problemsPrompt(ctx, bucket, count, subpoints, opts) {
  opts = opts || {};
  const targets = reviewTargets(ctx, bucket, count);
  const extra = bucket === 'advanced'
    ? (ctx.unit.preview
      ? 'items ' + count + '개와 reserve 2개만 넣어라. csat_preview는 null로 둬라.'
      : 'items ' + count + '개와 별도로 reserve 4개, csat_preview 1개를 넣어라.\n' + csatBrief(ctx))
    : 'items ' + count + '개만 넣어라.';
  const prior = asArray(opts.prior);
  return [
    '문제 묶음 "' + bucket + '"만 작성하라. 지시문은 격식체로 써라.',
    extra,
    prior.length ? ('앞에서 이미 쓴 문장이다. 지시문은 통일하되 같은 영어 문장, 같은 영작, 소재만 바꾼 문장을 다시 쓰지 마라.\n' + JSON.stringify(prior)) : '',
    ctx.unit.preview
      ? '각 활동 필드: type, question, answer(표시된 표현 그대로), explanation(관찰할 점). 정오를 채점하거나 규칙을 적용하지 마라.'
      : '각 문항 필드: type, question, answer, explanation(정답 근거와 대표 오답 이유), wrong_note_guide. 번호 선지는 번호 하나만, 괄호 선택·빈칸은 표현만, 오류 수정은 고친 문장만, 이유는 explanation에 넣어라. 이유·까닭·두 문장의 의미 차이를 우리말 문장으로 설명·서술하게 하지 마라(의미 구별은 빈칸·괄호 선택·문장 고쳐 쓰기·영작·문장 전환처럼 영어 정답이 하나로 정해지는 문항으로 출제). 영작은 모범 문장 하나와 accepted_answers(다른 인정 답안 배열), grading_criteria(필수 표현 및 채점 기준)를 별도로 제공하라.',
    '완성된 문장은 끝에 문장부호를 붙인다. 복수의 답은 순서대로 쉼표와 공백으로 구분한다. 예비 문항도 items와 같은 구조다.',
    targets.length ? 'items의 각 문항은 순서대로 다음 강의의 성취 기준을 평가한다. 강 번호는 발문에 쓰지 마라.\n' +
      JSON.stringify(targets.map((n) => {
        const u = (ctx.monthUnits || []).find((x) => Number(x.code) === n) || curriculum.units[n - 1];
        return [n, u.title, u.mastery || u.objective];
      })) : '',
    targets.length ? 'items 배열의 i번째 문항의 source_unit은 아래 배열의 i번째 값과 정확히 같아야 한다(오름차순으로 다시 정렬하지 마라): ' + JSON.stringify(targets) : '',
    targets.length ? 'review 문항은 JSON의 모든 문항(items·reserve·csat_preview)에 source_unit(그 문항이 실제로 평가하는 강 번호 정수)을 넣어라. items는 위 순서의 강 번호와 정확히 같아야 하고, reserve는 범위 안의 강을 고른다. 한 문항은 한 강의 성취 기준만 평가한다.' : '',
    ctx.unit.preview ? '' : '유형 이름(type)은 객관식, 괄호 선택, 단답, 빈칸, 영작, 단어 배열, 문장 고쳐 쓰기, 서술형 중 하나로 일관되게 적어라. 영작·배열·고쳐 쓰기·서술형 정답은 95자 이내 한 줄이어야 한다(학생이 한 줄에 연필로 쓴다). 발문에 <보기>를 쓰면 반드시 "<보기>" 한 줄 다음에 보기 내용을 적어라. 같은 유형을 한 관문에서 절반 넘게 쓰지 마라.' ,
    ctx.unit.preview ? '' : typeQuota(bucket, count),
    '유형 이름은 학생에게 보여 주지 않는다. type은 내부 분류로만 적어라.',
    '한 관문에 열 가지 형식을 넣지 마라. 아래 형식은 그 관문에 둘 이상 나오게 하고, 한 형식으로만 채우지 마라. 같은 형식의 지시문은 맞춘다.',
    formatPlan(ctx.unit, bucket),
    Number(ctx.unit && ctx.unit.number) === 4 && (bucket === 'basic' || bucket === 'advanced')
      ? '4강 필수 조건: 이 관문에 단어 덩어리([the big dog], [in the park]처럼 경계 나누기·덩어리 찾기) 문항을 최소 2문항 넣어라.'
      : '',
    ctx.unit.preview ? '' : '영작 문항은 조건1, 조건2, <조건>으로 나누지 마라. 한국어 문장 하나와 쓸 문법만 한 문장으로 지시하라. 예: \'우리는 지금 교실에 있나요?\'라는 문장을 올바른 be 동사를 사용하여 영작하시오.',
    '하위 항목: ' + JSON.stringify(subpoints.map((s) => s.text || s.keywords)),
    lessonBrief(ctx),
    '배제: ' + JSON.stringify(ctx.later),
    '',
    bucket === 'advanced' && !ctx.unit.preview
      ? '스키마: {"items":[],"reserve":[],"csat_preview":{"passage":"","question":"","answer":"","explanation":"","high_school_bridge":"","source_note":""' + (ctx.unit.kind === 'review' ? ',"source_unit":0' : '') + '}}'
      : '스키마: {"items":[' + (ctx.unit.kind === 'review' ? '{"type":"","source_unit":0}' : '') + '],"reserve":[],"csat_preview":null}'
  ].join('\n');
}

function reviewSummaryPrompt(ctx) {
  return [
    '누적복습 단원이다. 새 문법을 가르치지 마라.',
    '이전 강의를 번호 순서대로 다시 설명하지 마라. 명세에 적힌 범위에서 성취 기준을 표본으로 뽑아 정리하라.',
    '이번 권에서 새로 다룬 개념은 monthUnits다. 명세가 더 앞선 강의를 포함하면 그 범위도 표본으로만 다룬다.',
    'STEP 1은 step1_tables 1개 또는 2개다. 줄글로 쓰지 마라. 각 표는 table_title(제목), headers(3~4열의 열 이름 배열), rows(4~6행의 셀 문자열 배열들)로 구성한다.',
    'concepts는 개념 단원 묶음 3개 또는 4개.',
    'STEP 1 표의 각 행마다 형태·공식이나 의미 칸에서 핵심 문법 용어를 1개 또는 2개(3개 이상 금지) {{blank:정답}}으로 뚫어라. 첫 열과 둘째 열을 같은 행에서 함께 뚫지 마라. 대표 예문 열에는 빈칸을 넣지 마라.',
    '각 카드 subtitle은 강 번호와 단원명. explanation은 이미 배운 내용의 짧은 회상이고, 핵심 문법 용어만 {{blank:정답}}으로 뚫어 빈칸 글자 수를 설명의 12% 이상 30% 이하로 맞춰라. 조사와 일반 서술어는 남긴다.',
    referenceBrief(ctx.unit),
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
    referenceBrief(doc),
    JSON.stringify({ title: doc.title, missing, concepts: doc.concepts })
  ].join('\n');
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function cleanText(value, max) {
  let s = restoreBracketWord(fixChoiceBrackets(String(value == null ? '' : value))).replace(/[ \t]+\n/g, '\n').trim();
  s = s.replace(/\{\{\s*target\s*[:：]\s*([^{}]*?)\s*\}\}/g, '<u>$1</u>');
  s = s.replace(/\{\{\s*(hl|blank|symbol)\s*[:：]\s*([^{}]*?)\s*\}\}/gi, (_, kind, term) => '{{' + kind.toLowerCase() + ':' + term + '}}');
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
  return {
    type: cleanText(ex && ex.type, 20),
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
  const source = Number(raw && raw.source_unit);
  return {
    id,
    ...(Number.isInteger(source) && source > 0 ? { source_unit: source } : {}),
    type: cleanText(raw && raw.type, 24),
    question: cleanText(raw && raw.question, 800),
    answer: cleanText(raw && raw.answer, 400),
    accepted_answers: textList(raw && raw.accepted_answers, 400, 6),
    grading_criteria: cleanText(raw && raw.grading_criteria, 240),
    explanation: cleanText(raw && raw.explanation, 500),
    wrong_note_guide: cleanText(raw && raw.wrong_note_guide, 240)
  };
}

function textList(values, maxLength, count) {
  return asArray(values).map((value) => cleanText(value, maxLength)).filter(Boolean).slice(0, count);
}

// Review items must declare which earlier unit they test. The planned target
// is the contract; the declared number is what the diagnosis guide prints.
function sourceFaults(ctx, bucket, count, items) {
  if (ctx.unit.kind !== 'review') return [];
  const targets = bucket === 'reserve' ? [] : reviewTargets(ctx, bucket, count);
  const faults = [];
  items.forEach((item, i) => {
    const declared = Number(item && item.source_unit);
    if (!Number.isInteger(declared) || declared < 1 || declared >= ctx.unit.number) {
      faults.push(bucket + ' ' + (i + 1) + '번 문항에 source_unit(1~' + (ctx.unit.number - 1) + ' 정수)이 없다.');
    } else if (targets[i] && declared !== targets[i]) {
      faults.push(bucket + ' ' + (i + 1) + '번 문항은 ' + targets[i] + '강을 평가해야 하는데 source_unit이 ' + declared + '이다.');
    }
  });
  return faults;
}

function takeProblems(ctx, buckets, counts, key, prefix) {
  const targets = key === 'reserve' ? [] : reviewTargets(ctx, key, counts[key]);
  const items = key === 'reserve' ? buckets.advanced && buckets.advanced.reserve : buckets[key] && buckets[key].items;
  return asArray(items).slice(0, counts[key]).map((item, i) => {
    const question = sanitizeProblem(item, prefix + '_' + (i + 1));
    if (targets[i]) question.review_unit = targets[i];
    return question;
  });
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
  const csatRaw = !ctx.unit.preview && advanced.csat_preview;
  const doc = {
    unit_number: ctx.unit.number,
    unit_kind: ctx.unit.kind,
    preview: !!ctx.unit.preview,
    part_title: ctx.volume ? ('Part ' + String(ctx.volume.volume).padStart(2, '0') + '. ' + ctx.volume.title) : '',
    title: ctx.unit.title,
    prerequisite_rule: [ctx.unit.prerequisite].concat(ctx.later.map((u) => u.code + '강 배제')).filter(Boolean).join(' / '),
    note_example: {
      title: cleanText(note.title, 80),
      lines: asArray(note.lines).map((line) => cleanText(line, 180)).filter(Boolean).slice(0, 12)
    },
    step1_tables: sanitizeStepTables((teach && teach.step1_tables) || note.step1_tables),
    concepts: asArray(rawConcepts).map(sanitizeConcept).filter((c) => c.subtitle || c.explanation).slice(0, 4),
    worked_examples: [],
    common_mistakes: ctx.unit.preview ? [] : asArray(teach.common_mistakes).slice(0, 3).map((item) => ({
      wrong: cleanText(item && item.wrong, 200),
      correct: cleanText(item && item.correct, 200),
      reason: cleanText(item && item.reason, 200)
    })),
    self_sentence_prompt: {
      instruction: cleanText(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.instruction, 240),
      prompts: textList(teach.self_sentence_prompt && teach.self_sentence_prompt.prompts, 160, 3),
      model_answers: textList(teach.self_sentence_prompt && teach.self_sentence_prompt.model_answers, 240, 3),
      grading_criteria: cleanText(teach && teach.self_sentence_prompt && teach.self_sentence_prompt.grading_criteria, 240)
    },
    problems: {
      concept_check: takeProblems(ctx, buckets, counts, 'concept_check', 'cc'),
      basic: takeProblems(ctx, buckets, counts, 'basic', 'bs'),
      advanced: takeProblems(ctx, buckets, counts, 'advanced', 'adv'),
      reserve: takeProblems(ctx, buckets, counts, 'reserve', 'rsv')
    }
  };
  if (csatRaw && (csatRaw.question || csatRaw.passage)) {
    const box = normalizeCsat({
      id: 'csat_1',
      source_note: '수능 유형 연습 지문',
      passage: cleanText(csatRaw.passage, 2400),
      question: cleanCsatQuestion(csatRaw.question, 2400),
      answer: cleanText(csatRaw.answer, 300),
      explanation: cleanText(csatRaw.explanation, 600),
      high_school_bridge: cleanText(csatRaw.high_school_bridge, 240),
      ...(Number.isInteger(Number(csatRaw.source_unit)) && Number(csatRaw.source_unit) > 0 ? { source_unit: Number(csatRaw.source_unit) } : {})
    });
    doc.problems.csat_preview = box;
  }
  return doc;
}

// Prefer complete 1)~5) lines over a mid-choice character cut. Truncating
// choice 5 made assembled manuscripts fail after a passing draft check.
function cleanCsatQuestion(value, max) {
  const choice = /^(?:[1-5]\)|[①②③④⑤])\s*/;
  const lines = String(value == null ? '' : value).replace(/\r\n/g, '\n').split('\n');
  const kept = [];
  let size = 0;
  for (const line of lines) {
    const next = cleanText(line, max);
    const cost = (kept.length ? 1 : 0) + next.length;
    if (size + cost > max) break;
    kept.push(next);
    size += cost;
  }
  while (kept.length && !choice.test(kept[kept.length - 1]) &&
      kept.some((line) => choice.test(line))) kept.pop();
  return kept.join('\n').trim();
}

function studentBlob(doc) {
  return JSON.stringify({
    note: doc.note_example,
    step1_tables: doc.step1_tables,
    common_mistakes: doc.common_mistakes,
    concepts: (doc.concepts || []).map((c) => ({ subtitle: c.subtitle, explanation: c.explanation, examples: c.examples })),
    writing: doc.self_sentence_prompt,
    problems: doc.problems
  });
}

function missingSubpoints(doc, subpoints) {
  const blob = JSON.stringify([doc.step1_tables, doc.concepts]).toLowerCase();
  return asArray(subpoints).filter((sp) => {
    const keys = asArray(sp.keywords).map((k) => String(k).toLowerCase()).filter((k) => k.length >= 2);
    if (!keys.length) return false;
    return !keys.some((k) => {
      if (blob.includes(k)) return true;
      const words = k.split(/[\s·,/]+/).filter((w) => w.length >= 2);
      return words.length > 1 && words.filter((w) => blob.includes(w)).length > words.length / 2;
    });
  });
}

function lintUnit(doc, counts) {
  const hard = blockingTeachFaults(doc);
  const soft = [];
  const blob = studentBlob(doc);
  if (BANNED.test(blob)) hard.push('학생용 문장에 금지 표현이 있습니다.');
  scopeFaults({ number: doc.unit_number }, [blob.replace(/"/g, ' ')]).forEach((why) => hard.push('학습 범위 위반 - ' + why));
  if (brokenMarkup(doc.problems)) hard.push('문제·해설에 잘못된 토큰이나 밑줄이 있습니다.');
  if (!!(doc.problems && doc.problems.csat_preview) === !!doc.preview) {
    hard.push(doc.preview ? '미리보기에는 수능 문항을 넣지 않습니다.' : '수능 맛보기 문항이 없습니다.');
  }
  if (doc.problems?.csat_preview && !doc.problems.csat_preview.explanation) hard.push('수능 맛보기 해설이 없습니다.');
  BUCKETS.concat('reserve').forEach((key) => {
    const list = asArray(doc.problems && doc.problems[key]);
    hard.push(...bucketFaults(key, list, counts && counts[key], doc.preview, doc.unit_number));
    list.forEach((item) => {
      if (!item.question || !item.answer || !item.explanation) hard.push((item.id || key) + ' 문항 또는 해설이 비어 있습니다.');
      if (/영작/.test(item.type) && !item.grading_criteria) hard.push(item.id + ' 영작 채점 기준이 없습니다.');
      if (item.question && /[①②③④⑤⑥⑦⑧⑨⑩]/.test(item.question)) {
        soft.push((item.id || key) + ' 문항에 원문자가 있습니다.');
      }
      if (item.question && /[가-힣].{0,24}:\s*[A-Z]/.test(item.question) && !item.question.includes('\n')) {
        soft.push((item.id || key) + ' 지시문과 영어가 한 줄에 있습니다.');
      }
    });
  });
  if (/(에요|예요|해요|돼요|하죠|네요|까요|지요|이죠|군요)/.test(blob)) soft.push('해요체가 남아 있습니다.');
  return { hard, soft };
}

function visibleText(text) {
  return String(text || '')
    .replace(/\{\{\s*(?:hl|blank|symbol)\s*[:：]\s*([^{}]+?)\s*\}\}/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, '');
}

function blankChars(text) {
  let n = 0;
  String(text || '').replace(/\{\{\s*blank\s*[:：]\s*([^{}]+?)\s*\}\}/g, (_, inner) => {
    n += String(inner || '').replace(/\s+/g, '').length;
    return '';
  });
  return n;
}

function blankRatio(text) {
  const total = visibleText(text).length;
  if (!total) return 0;
  return blankChars(text) / total;
}

function blankCount(text) {
  return (String(text || '').match(/\{\{\s*blank\s*[:：]/g) || []).length;
}

function unblank(text, keep) {
  let seen = 0;
  return String(text || '').replace(/\{\{\s*blank\s*[:：]\s*([^{}]+?)\s*\}\}/g, (token, inner) => (++seen > keep ? inner : token));
}

// A pencil-and-lecture note needs a clue in every row: at most two blanks, and
// the first (part-of-speech / category) column stays printed whenever any other
// cell in the row is blank.
function limitRowBlanks(row, headers) {
  const examples = exampleColumnIndexes(headers);
  let cells = asArray(row).map((cell) => String(cell || ''));
  const others = cells.reduce((sum, cell, col) => (col === 0 || examples.includes(col) ? sum : sum + blankCount(cell)), 0);
  if (others && blankCount(cells[0])) cells[0] = unblank(cells[0], 0);
  let left = 2;
  cells = cells.map((cell, col) => {
    if (examples.includes(col)) return unblank(cell, 0);
    const kept = Math.min(blankCount(cell), left);
    left -= kept;
    return unblank(cell, kept);
  });
  return cells;
}

function exampleColumnIndexes(headers) {
  const out = [];
  asArray(headers).forEach((header, index) => {
    if (/예문|example|sentence/i.test(String(header || ''))) out.push(index);
  });
  return out;
}

function brokenMarkup(value) {
  if (value && typeof value === 'object') return Object.values(value).some(brokenMarkup);
  if (typeof value !== 'string') return false;
  const plain = value.replace(/\{\{(?:blank|hl):[^{}\n]+\}\}|\{\{symbol:(?:star|trap)\}\}/g, '')
    .replace(/<u>[^<>]+<\/u>/g, '');
  return /[{}]|<\/?u>|&;/.test(plain) || /\{\{(?:blank|hl):\s*\}\}/.test(value);
}

// Keep the author's semantic choices. Trimming an excess blank restores
// exactly its text, never a regex match spanning two tokens. If the copy
// needs *more* blanks it goes back to the author, not a word-length heuristic.
function preserveCues(text) {
  return String(text || '').replace(/\{\{blank:([^{}\n]+?)\}\}/g, (_, raw) => {
    const term = raw.trim();
    if (/^(?:이다|한다|쓴다|된다|있다|없다|꾸미거나|그리고|또는|[은는이가을를와과])$/.test(term)) return term;
    const match = term.match(/^([가-힣]+(?:어|사|형|문|절|격|수|제|구|음|법|태|칭|치)|[A-Za-z]+)(으로|은|는|이|가|을|를|로|와|과)$/);
    return match ? '{{blank:' + match[1] + '}}' + match[2] : '{{blank:' + term + '}}';
  });
}

function fitBlankRatio(text) {
  const src = preserveCues(text);
  if (brokenMarkup(src)) return src;
  const budget = visibleText(src).length * 0.30;
  let kept = 0;
  return src.replace(/\{\{blank:([^{}\n]+)\}\}/g, (token, term) => {
    const size = visibleText(term).length;
    if (kept + size > budget) return term;
    kept += size;
    return token;
  });
}

function tableBody(table) {
  const examples = exampleColumnIndexes(table.headers);
  return asArray(table.rows).map((row) => asArray(row).filter((cell, col) => col > 0 && !examples.includes(col)).join('')).join('');
}

// Too many cues in a short table leaves nothing to read: drop the second blank
// of the busiest rows until the table is under the 30% cap.
function thinTableBlanks(table) {
  const examples = exampleColumnIndexes(table.headers);
  for (let guard = 0; guard < 40 && blankRatio(tableBody(table)) > 0.29; guard++) {
    const rows = asArray(table.rows);
    const target = rows.findIndex((row) => asArray(row).reduce((sum, cell, col) => (col > 0 && !examples.includes(col) ? sum + blankCount(cell) : sum), 0) > 1);
    if (target < 0) return;
    const cells = asArray(rows[target]).map((cell) => String(cell || ''));
    for (let col = cells.length - 1; col > 0; col--) {
      if (examples.includes(col) || !blankCount(cells[col])) continue;
      cells[col] = unblank(cells[col], blankCount(cells[col]) - 1);
      break;
    }
    rows[target] = cells;
  }
}

function repairTeachBlanks(teach) {
  const root = teachRoot(teach);
  for (const concept of asArray(root.concepts || root.concept_cards || root.cards)) {
    if (concept) concept.explanation = fitBlankRatio(concept.explanation);
  }
  for (const table of asArray(root.step1_tables)) {
    table.rows = asArray(table.rows).map((row) => limitRowBlanks(asArray(row).map(preserveCues), table.headers));
    thinTableBlanks(table);
  }
  return teach;
}

function blockingTeachFaults(teach) {
  // A low ratio after a targeted retry is advisory. A card with zero cues,
  // a broken token, or a blanked-out sentence is never publishable.
  return teachProblems(teach).filter((line) => !/빈칸 비율|\(권장\)/.test(line));
}

function lectureWords(sentence) {
  return String(sentence || '').replace(/<[^>]+>|\{\{[^}]*\}\}/g, ' ').replace(/[^A-Za-z0-9'\s-]/g, ' ').split(/\s+/).filter(Boolean).length;
}

function teachTexts(root) {
  const out = [];
  asArray(root.step1_tables).forEach((t) => out.push(t.table_title, ...asArray(t.headers), ...asArray(t.rows).flat()));
  asArray(root.concepts || root.concept_cards || root.cards).forEach((c) => {
    out.push(c && c.subtitle, c && c.explanation);
    asArray(c && c.examples).forEach((ex) => out.push(ex && ex.en, ex && ex.ko));
  });
  asArray(root.common_mistakes).forEach((m) => out.push(m && m.wrong, m && m.correct, m && m.reason));
  const w = root.self_sentence_prompt || {};
  out.push(w.instruction, ...asArray(w.prompts), ...asArray(w.model_answers));
  return out.filter(Boolean).map(String);
}

function teachProblems(teach) {
  const root = teachRoot(teach);
  const problems = [];
  scopeFaults({ number: root.unit_number }, teachTexts(root)).forEach((why) => problems.push('개념 페이지 범위 위반 - ' + why));
  const writing = root.self_sentence_prompt || {};
  if (!writing.instruction || !writing.grading_criteria || asArray(writing.prompts).length !== 3 ||
      asArray(writing.model_answers).length !== 3 || writing.model_answers.some((s) => !/[a-z]/i.test(s))) {
    problems.push('직접 쓰기 지시문·과제 3개·영어 모범 답안 3개·확인 기준이 필요하다.');
  }
  if (!root.preview) {
    const mistakes = asArray(root.common_mistakes);
    if (mistakes.length < 2 || mistakes.some((x) => !x.wrong || !x.correct || x.wrong === x.correct || !x.reason)) {
      problems.push('틀린 표현·바른 표현·이유를 갖춘 오개념 비교가 두 개 이상 필요하다.');
    }
  }
  const concepts = asArray(root.concepts || root.concept_cards || root.cards);
  if (brokenMarkup([concepts, root.step1_tables, root.common_mistakes, writing])) {
    problems.push('깨진 빈칸 토큰 또는 밑줄이 있다.');
  }
  if (concepts.length < 3) problems.push('개념 카드가 3개보다 적다.');
  const seenExamples = new Set();
  concepts.forEach((concept, index) => {
    const examples = asArray(concept && concept.examples);
    if (examples.length !== 3 || examples.some((ex, i) => !ex || ex.type !== (i < 1 ? 'printed' : 'lecture_only') ||
      !/[a-z]/i.test(visibleText(ex.en)) || !/[가-힣]/.test(ex.ko || '') || /\{\{blank:|_{3}/.test(ex.en))) {
      problems.push((index + 1) + '번 카드에 서로 다른 완전한 영어 예문과 해석이 필요하다(printed 대표 1개, lecture_only 강의 예문 2개 순서).');
    } else if (examples.slice(1).some((ex) => lectureWords(ex.en) < 3 || lectureWords(ex.en) > 8)) {
      problems.push((index + 1) + '번 카드 강의 예문은 4~7단어의 짧은 문장이어야 한다: ' +
        examples.slice(1).map((ex) => ex.en + '(' + lectureWords(ex.en) + ')').join(' / '));
    } else {
      if (examples.slice(1).some((ex) => lectureWords(ex.en) < 4 || lectureWords(ex.en) > 7)) {
        problems.push((index + 1) + '번 카드 강의 예문은 4~7단어가 권장이다(권장): ' +
          examples.slice(1).map((ex) => ex.en + '(' + lectureWords(ex.en) + ')').join(' / '));
      }
      for (const ex of examples) {
        const key = visibleText(ex.en).toLowerCase();
        if (seenExamples.has(key)) problems.push((index + 1) + '번 카드의 영어 예문이 중복된다: ' + ex.en);
        seenExamples.add(key);
      }
    }
    const ratio = blankRatio(concept && concept.explanation);
    if (!concept || !concept.subtitle || !ratio || ratio > 0.30) {
      problems.push((index + 1) + '번 카드에 제목과 단서를 남긴 핵심어 빈칸이 필요하다(최대 30%).');
    } else if (ratio < 0.12) {
      problems.push((index + 1) + '번 개념 설명의 빈칸 비율이 ' + Math.round(ratio * 100) + '%다. 12~30%로 맞춰라.');
    }
  });
  const tables = asArray(root.step1_tables);
  if (!tables.length) problems.push('STEP 1 구조화 표가 없다.');
  tables.forEach((table, tableIndex) => {
    const headers = asArray(table && table.headers);
    const examples = exampleColumnIndexes(headers);
    if (headers.length < 3 || headers.length > 4 || asArray(table.rows).length < 3) {
      problems.push('STEP 01 표는 3~4열, 3행 이상이어야 한다.');
    }
    let body = '';
    asArray(table && table.rows).forEach((row, rowIndex) => {
      if (!asArray(row).some((cell, col) => col > 0 && !examples.includes(col) && blankChars(cell))) {
        problems.push('STEP 01 표 ' + (tableIndex + 1) + '의 ' + (rowIndex + 1) + '행에 핵심어 빈칸이 없다.');
      }
      const counts = asArray(row).map((cell, col) => (examples.includes(col) ? 0 : blankCount(cell)));
      const rowBlanks = counts.reduce((a, b) => a + b, 0);
      if (rowBlanks > 2) problems.push('STEP 01 표 ' + (tableIndex + 1) + '의 ' + (rowIndex + 1) + '행 빈칸이 ' + rowBlanks + '개다. 한 행에 1~2개만 뚫어라.');
      if (counts[0] && rowBlanks > counts[0]) {
        problems.push('STEP 01 표 ' + (tableIndex + 1) + '의 ' + (rowIndex + 1) + '행은 첫 열과 다른 칸을 함께 뚫었다. 한 행에서 첫 열은 단서로 남겨라.');
      }
      asArray(row).forEach((cell, col) => {
        if (examples.indexOf(col) >= 0) {
          if (/\{\{\s*blank\s*[:：]/.test(String(cell || ''))) {
            problems.push('STEP 1 표 ' + (tableIndex + 1) + '의 ' + (rowIndex + 1) + '행 대표 예문에 빈칸이 있다.');
          }
          return;
        }
        if (col > 0) body += String(cell || '');
      });
    });
    const ratio = blankRatio(body);
    if (ratio > 0.30) {
      problems.push('STEP 01 표의 공식·의미 칸에 단서를 더 남겨라(빈칸 최대 30%).');
    } else if (body && ratio < 0.12) {
      problems.push('STEP 1 표 ' + (tableIndex + 1) + ' 공식·의미 칸의 빈칸 비율이 ' + Math.round(ratio * 100) + '%다. 12~30%로 맞춰라.');
    }
  });
  return problems;
}

function bucketFaults(key, items, count, preview, unitNumber) {
  const issues = [];
  if (!items.length || (count && items.length !== count)) issues.push(key + ' 문항 수 ' + items.length + '개 / 목표 ' + count + '개');
  const types = items.map((q) => String(q && q.type || '').trim());
  if (types.some((t) => !t)) issues.push(key + ' 문항 유형이 비었습니다.');
  if (key !== 'reserve' && count > 1 && new Set(types).size < 2) issues.push(key + ' 유형은 최소 두 가지여야 합니다.');
  if (!preview && key !== 'reserve' && items.length >= 8) {
    const tally = new Map();
    types.filter(Boolean).forEach((t) => tally.set(t, (tally.get(t) || 0) + 1));
    const cap = Number(unitNumber) === 7 ? 4 : Math.ceil(items.length * 0.5);
    const [worst, most] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
    if (most > cap) issues.push(key + ' 유형 "' + worst + '"이 ' + most + '개다. 한 유형은 최대 ' + cap + '개이며 서로 다른 유형을 섞어라.');
  }
  if (!preview) {
    const reasons = items.filter((q) => {
      const qs = String((q && q.question) || '');
      const ans = String((q && q.answer) || '').trim();
      const asksKoProse = /(?:이유|까닭|차이|비교)[^.\n?]{0,24}(?:서술|쓰시오|설명|말하시오|밝히시오)|(?:우리말|한국어)로\s*(?:설명|서술|쓰시오|적으시오|해석)|(?:서술|설명)하시오/.test(qs);
      const longKoOnlyAnswer = /[가-힣]/.test(ans) && !/[a-z]/i.test(ans) && ans.replace(/\s+/g, '').length >= 15;
      return asksKoProse || longKoOnlyAnswer;
    });
    if (reasons.length) issues.push(key + ' 이유·의미 차이를 우리말로 서술·설명시키는 문항이 있다. 빈칸·괄호 선택·오류 수정·영작·문장 전환처럼 영어 정답이 하나로 정해지는 문항으로 바꾸고 이유는 explanation에만 적어라.');
  }
  if (!preview && key === 'advanced' && items.some((q) => /객관식|[345]지선다/.test(q && q.type))) {
    issues.push('심화 관문은 단순 객관식 대신 서술·응용형을 사용합니다.');
  }
  if (!preview && Number(unitNumber) === 4 && (key === 'basic' || key === 'advanced')) {
    const chunkItems = items.filter((q) => /덩어리|경계/.test(String((q && q.question) || '') + ' ' + String((q && q.type) || '')));
    const need = key === 'basic' ? 2 : 1;
    if (chunkItems.length < need) {
      issues.push('4강 ' + key + ' 관문에 단어 덩어리(경계 나누기·덩어리 찾기) 문항이 ' + chunkItems.length + '개뿐입니다. 최소 2문항 이상 넣으십시오.');
    }
  }
  return issues;
}

function rejectDraft(issues) {
  if (issues.length) throw Object.assign(new Error(issues.slice(0, 4).join(' ')), { statusCode: 502 });
}

async function writeTeaching(ctx, counts, outline, ask, report) {
  const review = ctx.unit.kind === 'review';
  const stage = review ? 'review-summary' : 'teach';
  const brief = review ? reviewSummaryPrompt(ctx) : teachPrompt(ctx, outline.subpoints, counts);
  const system = '중등 영문법 참고서 편집자. 이번 학습 범위만 다룬다.\n' + RULES;
  let faults = [];
  let doc;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) report({ pct: 30, message: '개념·예문·표 빈칸 조건을 확인해 개념 쪽만 다시 씁니다.' });
    const prompt = brief + (attempt ? '\n다시 쓸 때 고칠 점: ' + faults.join(' ') : '');
    doc = assembleDoc(ctx, await ask(stage, { system, prompt }), {}, counts);
    repairTeachBlanks(doc);
    faults = teachProblems(doc);
    if (faults.some((s) => s.includes('핵심어 빈칸이 없다')) &&
        blockingTeachFaults(doc).every((s) => s.startsWith('STEP 01 표'))) {
      report({ pct: 32, message: '빈칸이 빠진 표의 핵심어만 다시 표시합니다.' });
      const repair = await ask(stage, { system, prompt: [
        '다음 표에서 첫 열과 예문을 제외한 각 행의 핵심 문법 용어를 1개 또는 2개 {{blank:정답}}으로 표시하라. 첫 열은 뚫지 마라.',
        '원래 글자·순서·예문은 바꾸지 말고 빈칸 비율 12~30%를 지켜라. {"step1_tables":[...]}만 반환하라.',
        faults.join(' '), JSON.stringify(doc.step1_tables)
      ].join('\n') });
      const tables = sanitizeStepTables(repair?.step1_tables);
      const withoutBlanks = (t) => JSON.stringify(t).replace(/\{\{blank:([^{}]+)\}\}/g, '$1');
      if (withoutBlanks(tables) === withoutBlanks(doc.step1_tables)) {
        doc.step1_tables = tables;
        repairTeachBlanks(doc);
        faults = teachProblems(doc);
      }
    }
    if (!faults.length || (attempt >= 1 && !blockingTeachFaults(doc).length)) break;
  }
  rejectDraft(blockingTeachFaults(doc));
  let missing = missingSubpoints(doc, outline.subpoints);
  for (let coverTry = 0; coverTry < 2 && missing.length; coverTry++) {
    report({ pct: 36, message: '개요에만 있고 본문에 없는 요소를 채웁니다.' });
    const covered = await ask('cover', {
      system,
      prompt: coverPrompt(missing, doc) + '\n' + lessonBrief(ctx) +
        (coverTry ? '\n아직 빠진 키워드: ' + missing.map((sp) => (sp.keywords || []).join(', ') || sp.text).join(' / ') : '')
    });
    doc.concepts = asArray(covered && covered.concepts).slice(0, 4).map(sanitizeConcept);
    repairTeachBlanks(doc);
    rejectDraft(blockingTeachFaults(doc));
    missing = missingSubpoints(doc, outline.subpoints);
  }
  if (missing.length) rejectDraft(['보충 후에도 개요의 필수 개념이 빠졌습니다.']);
  return doc;
}

async function ensureCsat(ask, system, ctx, report, current) {
  let box = normalizeCsat(current && (current.csat_preview || current.csatPreview || current));
  for (let attempt = 0; attempt < 4; attempt++) {
    if (csatReady(box)) return normalizeCsat(box.csat_preview || box);
    const fault = csatFault(box || {});
    report({ pct: 64, message: '수능 어법 지문과 선지만 다시 씁니다. (' + (attempt + 1) + '/4)' });
    const retry = await ask('problems', {
      system, bucket: 'advanced', count: 1,
      prompt: [
        'csat_preview 객체만 반환하라. {"csat_preview":{...}}',
        csatBrief(ctx),
        '직전 초안의 문제점: ' + fault,
        '직전 초안: ' + JSON.stringify(box || {}),
        Number(ctx.unit.number) === 5
          ? '형식 3만 사용하라. 지문에 ①<u>구</u>~⑤<u>구</u> 밑줄 다섯 곳을 두되, 정확히 한 곳만 be동사 뒤 보어(C)이고 나머지 네 곳은 모두 일반동사 뒤 목적어(O)이거나 모두 수식어(M)가 되게 하라. 발문: 다음 글의 밑줄 친 부분 중 보어(C)인 것은? (또는 나머지와 다른 것은?) 선지는 1)~5)로 각 밑줄 표현을 그대로 적고, 해설에 다섯 밑줄의 성분을 모두 적어라.'
          : '형식 1만 사용하라. 밑줄 없이 지문에 (A) [표현 / 표현], (B), (C)를 넣고 각 쌍에서 하나씩 골라 1) 표현 – 표현 – 표현 형태로 다섯 줄을 써라. 발문: 다음 글의 (A), (B), (C)에 들어갈 말로 어법상 가장 적절한 것을 고르시오.',
        lessonBrief(ctx)
      ].join('\n')
    });
    box = normalizeCsat(retry && (retry.csat_preview || retry.csatPreview || retry));
  }
  if (!csatReady(box)) rejectDraft(['수능 어법: ' + csatFault(box || {})]);
  return normalizeCsat(box.csat_preview || box);
}

async function writeProblems(ctx, counts, outline, teaching, ask, report) {
  const buckets = {};
  const prior = teaching.concepts.flatMap((c) => c.examples.map((ex) => ex.en));
  const system = '중등 영문법 교재 문항 작성자.\n' + RULES;
  for (const [index, bucket] of BUCKETS.entries()) {
    const count = counts[bucket];
    report({ pct: 42 + index * 8, message: bucket + ' 문항을 씁니다.' });
    const brief = problemsPrompt(ctx, bucket, count, outline.subpoints, { prior });
    let faults = [];
    let result;
    for (let attempt = 0; attempt < 2; attempt++) {
      const prompt = brief + (attempt ? '\n이 묶음만 다시 작성합니다: ' + faults.join(' ') : '');
      result = await ask('problems', { system, prompt, bucket, count });
      faults = bucketFaults(bucket, asArray(result && result.items), count, ctx.unit.preview, ctx.unit.number);
      faults.push(...sourceFaults(ctx, bucket, count, asArray(result && result.items)));
      if (bucket === 'advanced') {
        faults.push(...bucketFaults('reserve', asArray(result?.reserve), counts.reserve, ctx.unit.preview, ctx.unit.number));
        faults.push(...sourceFaults(ctx, 'reserve', counts.reserve, asArray(result?.reserve)));
      }
      if (!faults.length) break;
    }
    rejectDraft(faults);
    if (bucket === 'advanced' && !ctx.unit.preview) {
      result.csat_preview = await ensureCsat(ask, system, ctx, report, result.csat_preview);
    }
    buckets[bucket] = result;
    prior.push(...priorLines(result.items));
  }
  return buckets;
}

async function runDraft(ctx, ask, onProgress) {
  const report = onProgress || (() => {});
  const counts = targetCounts(ctx.unit);
  report({ pct: 8, message: '이번 강의의 성취 기준과 제외 범위를 정리합니다.' });
  const review = ctx.unit.kind === 'review';
  const outline = review ? { subpoints: [] } : sanitizeOutline(await ask('outline', {
    system: '중등 영문법 단원 개요 편집자.\n' + RULES, prompt: outlinePrompt(ctx)
  }));
  if (!review && !outline.subpoints.length) rejectDraft(['개요에 필수 개념이 없습니다.']);
  report({ pct: 24, message: '개념·예문과 필기용 모범 답안을 씁니다.' });
  const teaching = await writeTeaching(ctx, counts, outline, ask, report);
  const buckets = await writeProblems(ctx, counts, outline, teaching, ask, report);
  const doc = assembleDoc(ctx, teaching, buckets, counts);
  if (doc.problems.csat_preview && !csatReady(doc.problems.csat_preview)) {
    const system = '중등 영문법 교재 문항 작성자.\n' + RULES;
    doc.problems.csat_preview = {
      ...await ensureCsat(ask, system, ctx, report, doc.problems.csat_preview),
      id: 'csat_1'
    };
    if (!csatReady(doc.problems.csat_preview)) rejectDraft(['수능 어법 지문·선지 형식이 기준을 충족하지 않습니다.']);
  }
  report({ pct: 72, message: '문항 형식과 정답을 검수합니다.' });
  const verification = await verifyQuestions(doc, ctx, ask, report);
  const lint = lintUnit(doc, counts);
  rejectDraft(lint.hard);
  const examples = doc.concepts.flatMap((card) => card.examples);
  const qa = {
    ...verification,
    pipeline_version: PIPELINE_VERSION,
    total_questions: listProblems(doc).length,
    reserve_questions: doc.problems.reserve.length,
    step2_examples: examples.length,
    step2_representative: examples.filter((ex) => ex.type === 'printed').length,
    step2_lecture: examples.filter((ex) => ex.type === 'lecture_only').length,
    step2_concept_examples: doc.concepts.map((c) => c.examples.length),
    generated_at: new Date().toISOString()
  };
  doc.pipeline_version = PIPELINE_VERSION;
  doc.pipeline_qa = qa;
  report({ pct: 97, message: '검수를 마치고 조판합니다.' });
  return { doc, warnings: lint.soft.concat(teachProblems(doc)), counts, qa };
}

module.exports = {
  PIPELINE_VERSION,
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
  runReviewDraft: runDraft,
  reviewCounts,
  sanitizeStepTables,
  assembleDoc,
  listProblems,
  ruleQa,
  teachProblems,
  blockingTeachFaults,
  csatReady,
  blankRatio,
  fitBlankRatio,
  repairTeachBlanks
};
