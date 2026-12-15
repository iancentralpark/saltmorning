'use strict';

// Use the print pipeline's clone, including legacy table conversion, example
// promotion and preview rules. Require lazily so service.js can use this module.
function normalize(doc) {
  return require('./service').normalizeUnit(doc);
}

// A supplied array means student view. Collect blanks in reading order,
// including repeated answers: each blank needs its own click.
function text(value, blanks) {
  return String(value ?? '')
    // Mark only the targeted occurrence (e.g. one of several "a"s).
    .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, blanks ? '【$1】' : '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\{\{\s*(hl|target|blank|symbol)\s*[:：]\s*([^{}]*?)\s*\}\}/gi,
      (_, kind, body) => {
        if (kind.toLowerCase() === 'symbol') return body.includes('star') ? '★' : '⚡';
        if (kind.toLowerCase() === 'blank' && blanks) {
          blanks.push(body);
          return '____';
        }
        return body;
      }).trim();
}

// Only soften Korean sentence endings in narration, never in a quotation,
// exercise, answer or the text shown on the board.
function spoken(value) {
  return text(value).replace(/[★⚡]/g, '').trim()
    .replace(/한다\.(?=\s|$)/g, '해요.')
    .replace(/된다\.(?=\s|$)/g, '돼요.')
    .replace(/쓴다\.(?=\s|$)/g, '써요.')
    .replace(/보낸다\.(?=\s|$)/g, '보내요.')
    .replace(/쓰인다\.(?=\s|$)/g, '쓰여요.')
    .replace(/([있없])다\.(?=\s|$)/g, '$1어요.');
}

function slide(pages, sourceKey, step, fields) {
  const page = pages?.[sourceKey];
  return {
    id: sourceKey, sourceKey, kind: 'content', blockType: 'USAGE',
    lines: [], examples: [], wrongRight: [], quiz: null, table: null,
    reveals: [], notes: '', page: Number.isInteger(page) && page > 0 ? page : null,
    step: `STEP 0${step}`, questionNumber: null, locked: false, hidden: false,
    ...fields
  };
}

// Prefer complete sentences. Treat markup as part of the surrounding word,
// so a blank and its Korean particle cannot land on different slides.
function chunks(value, max = 145) {
  const parts = [];
  const sentences = [];
  const words = String(value || '').match(/(?:\{\{[^{}]*\}\}|[^\s{]|\{)+/g) || [];
  let sentence = '';
  for (const word of words) {
    const symbol = /^[★⚡]$/.test(text(word));
    if (!symbol && sentence && (/[.!?][★⚡ ]*$/.test(text(sentence)) ||
        text(sentence + ' ' + word).length > max)) {
      sentences.push(sentence);
      sentence = '';
    }
    sentence = sentence ? `${sentence} ${word}` : word;
  }
  if (sentence) sentences.push(sentence);
  for (const next of sentences) {
    const combined = `${parts.at(-1)} ${next}`;
    if (parts.length && text(combined).length <= max) parts[parts.length - 1] = combined;
    else parts.push(next);
  }
  return parts;
}

function partLabel(index, total) {
  return total > 1 ? ` (${index + 1}/${total})` : '';
}

function noteSlides(unit, pages) {
  return unit.step1_tables.flatMap((note, i) => {
    const key = `note-${i}`;
    const groups = [];
    let size = 0;
    for (const row of note.rows) {
      const length = row.join('').length;
      if (!groups.length || groups.at(-1).length >= 4 || size + length > 270) {
        groups.push([]);
        size = 0;
      }
      groups.at(-1).push(row);
      size += length;
    }
    return groups.map((group, j) => {
      const reveals = [];
      const heading = text(note.table_title, reveals) || '한눈에 보는 핵심 정리';
      const headers = note.headers.map(cell => text(cell, reveals));
      const rows = group.map(row => row.map(cell => text(cell, reveals)));
      const read = group.map(row => {
        const [label, ...cells] = row.map(cell => text(cell));
        return `‘${label}’ 칸을 볼까요? ${cells.filter(Boolean).join(', ')}`;
      });
      return slide(pages, key, 1, {
        id: `${key}-part-${j}`, blockType: 'TABLE', heading: heading + partLabel(j, groups.length),
        table: { headers, rows }, reveals,
        script: [
          `표의 왼쪽부터 ${headers.join(', ')} 순서로 눈을 옮겨 보세요.`,
          reveals.length ? '빈칸은 다음 칸을 단서로 먼저 짐작해 보고, 한 칸씩 맞춰 봅시다.' : '',
          ...read,
          '이제 오른쪽을 가리고 첫 칸만 보고 나머지를 말해 볼까요?'
        ].filter(Boolean).join('\n')
      });
    });
  });
}

function conceptName(concept, index) {
  return text(concept.subtitle, []).replace(/^\d+\s*[.)]\s*/, '') || `개념 ${index + 1}`;
}

function conceptSlides(unit, pages) {
  return unit.concepts.flatMap((concept, i) => {
    const key = `concept-${i}`;
    const heading = conceptName(concept, i);
    const parts = chunks(concept.explanation);
    const slides = parts.map((part, j) => {
      const reveals = [];
      const line = text(part, reveals);
      const highlights = [...part.matchAll(/\{\{\s*hl\s*[:：]\s*([^{}]+)\}\}/gi)].map(m => m[1]);
      return slide(pages, key, 2, {
        id: `${key}-rule-${j}`, blockType: 'FORMULA', heading: heading + partLabel(j, parts.length),
        lines: [line], highlights, reveals, notes: text(concept.teacher_cue),
        script: [
          j ? '앞에서 본 내용과 이어서 읽어 볼게요.' : `이번에는 ‘${heading}’에 집중해 볼게요.`,
          highlights.length ? `교재에서 ‘${highlights.join('’, ‘')}’에 밑줄을 그어 보세요.` : '',
          reveals.length ? '빈칸 앞뒤를 읽고 어떤 말이 들어갈지 소리 내어 말해 보세요.' : '',
          reveals.length ? `앞에서부터 차례로 확인할게요. ${reveals.join(', ')}. 다 채웠으면 이어서 읽어 봅시다.` : '',
          spoken(part),
          j === parts.length - 1 ? '자, 이 내용을 자기 말로 한 번 설명해 볼까요?' : ''
        ].filter(Boolean).join('\n')
      });
    });
    const models = concept.examples.filter(ex => ex.type === 'printed');
    if (models.length) {
      const reveals = [];
      const examples = models.map(ex => ({ en: text(ex.en, reveals), ko: text(ex.ko, reveals) }));
      slides.push(slide(pages, key, 2, {
        id: `${key}-examples`, blockType: 'PAIR', heading: `대표 예문 · ${heading}`,
        examples, reveals,
        script: [
          '영어를 먼저 읽고 우리말과 연결해 볼게요.',
          ...models.map((ex, n) => `${n + 1}번, ${text(ex.en)} ${text(ex.ko)}`),
          `‘${heading}’에 해당하는 부분을 짚고, 그 부분만 힘주어 다시 읽어 볼까요?`
        ].join('\n')
      }));
    }
    const dictation = concept.examples.find(ex => ex.type === 'lecture_only');
    if (dictation) {
      const en = text(dictation.en);
      const ko = text(dictation.ko, []);
      slides.push(slide(pages, key, 2, {
        id: `${key}-dictation`, blockType: 'DICTATION', heading: '받아쓰기',
        lines: [dictation.repeat ? '두 번째 예문을 가리고 다시 쓰세요.' : ko || '잘 듣고 영어 문장을 쓰세요.'],
        reveals: [en],
        script: [
          dictation.repeat ? '두 번째 예문을 손으로 가려 주세요.' : '처음에는 연필을 내려놓고 뜻만 떠올리세요.',
          en, '이번에는 들으면서 적어 볼게요.', en,
          '다 썼나요? 이제 화면과 비교하고, 다르게 쓴 부분에 동그라미를 쳐 보세요.'
        ].join('\n')
      }));
    }
    return slides;
  });
}

function practiceSlides(unit, pages) {
  const slides = [];
  if (!unit.preview) {
    unit.worked_examples.forEach((item, i) => {
      const reveals = [];
      const lines = [text(item.question, reveals)];
      const steps = (item.steps || []).map((step, j) => `${j + 1}. ${text(step)}`);
      const answer = text(item.answer);
      slides.push(slide(pages, `worked-${i}`, 2, {
        blockType: 'WORKED', heading: `풀이 시범 ${i + 1}`, lines,
        reveals: [...steps, ...reveals, answer].filter(Boolean),
        script: ['제가 푸는 순서를 보여 드릴게요. 문제에서 무엇을 묻고 있나요?', ...steps,
          `그래서 답은 ‘${answer}’입니다. 풀이를 가리고 첫 단계부터 다시 말해 볼까요?`].join('\n')
      }));
    });
    unit.common_mistakes.forEach((item, i) => {
      const wrong = text(item.wrong, []);
      const right = text(item.correct || item.right);
      const reason = text(item.reason);
      slides.push(slide(pages, 'mistakes', 2, {
        id: `mistake-${i}`, blockType: 'TRAP', heading: `자주 틀리는 표현 ${i + 1}`,
        wrongRight: [{ wrong, right: '____' }], reveals: [right, reason].filter(Boolean),
        script: `‘${wrong}’에서 어디가 어색한가요? 바꿀 부분을 먼저 짚어 보세요.\n고친 문장을 들어 보세요. ${right} ${spoken(reason)}\n함께 다시 읽어 볼까요?`
      }));
    });
  }
  const box = unit.self_sentence_prompt;
  const prompts = box.prompts || [];
  const models = box.model_answers || [];
  if (box.instruction || prompts.length) {
    const heading = unit.preview ? '눈에 띄는 표현 기록하기' :
      unit.unit_kind === 'review' ? '틀린 문장 다시 쓰기' : '나만의 예문 만들기';
    const criteria = unit.preview ? '' : text(box.grading_criteria);
    const split = prompts.length > 1 && [box.instruction, ...prompts, ...models].join('').length > 340;
    const groups = split ? prompts.map((prompt, i) => ({ tasks: [prompt], answers: [models[i]] }))
      : [{ tasks: prompts, answers: models }];
    groups.forEach(({ tasks, answers }, i) => {
      const reveals = [];
      const lines = [box.instruction, ...tasks].map(line => text(line, reveals)).filter(Boolean);
      const examples = answers.map(answer => text(answer)).filter(Boolean);
      slides.push(slide(pages, 'writing', 2, {
        id: `writing-${i}`, blockType: 'TRANSFORM', heading: heading + partLabel(i, groups.length),
        lines, reveals: reveals.concat(examples), notes: criteria,
        script: [...lines, '잠깐 시간을 드릴게요. 다 썼으면 짝과 바꿔 읽어 보세요.',
          examples.length ? `교재의 예시와 비교해 볼까요? ${examples.join(' ')}` : '',
          criteria ? `서로 확인할 기준은 이거예요. ${criteria}` : '어떤 표현을 골랐는지 이야기해 볼까요?'
        ].filter(Boolean).join('\n')
      }));
    });
  }
  return slides;
}

// Split only a numbered choice sequence. Keep original punctuation, numbering,
// shared instructions and line breaks, so a picker item stands on its own.
function quizOf(question, reveals) {
  const source = text(question, reveals);
  const marks = [...source.matchAll(/[①-⑤❶-❺➀-➄⑴-⑸]|(?<=^|\s)(?:\([1-5]\)|[1-5]\)|[1-5]\.(?=\s))/g)];
  const choices = [];
  let prompt = source;
  const ordered = marks.every(([mark], i) =>
    '①❶➀⑴1'.split('').some(first => mark.includes(String.fromCharCode(first.charCodeAt(0) + i))));
  if (marks.length >= 2 && ordered && !/<조건>|\[조건\]/.test(source)) {
    prompt = source.slice(0, marks[0].index).trim();
    marks.forEach((m, i) => choices.push(source.slice(m.index, marks[i + 1]?.index).trim()));
  }
  return { prompt, choices };
}

function exercises(unit, pages, representative) {
  const { concept_check, basic, advanced, csat_preview: csat } = unit.problems;
  const slides = [];
  let number = 0;
  function group(items, step, label, isCsat = false) {
    // Sample across the printed range without renumbering. Prefer different
    // formats, then fill any remaining places with evenly spaced questions.
    const selected = new Set();
    const types = new Set();
    const positions = [0, Math.floor(items.length / 2), items.length - 1];
    for (const i of [...positions, ...items.keys()]) {
      if (items[i] && !types.has(items[i].type) && selected.size < 3) {
        selected.add(i);
        types.add(items[i].type);
      }
    }
    for (const i of positions) if (selected.size < 3) selected.add(i);
    items.forEach((q, i) => {
      number++;
      if (representative && !selected.has(i)) return;
      const key = isCsat ? 'csat' : String(q.id);
      const reveals = [];
      const lines = q.passage ? [text(q.passage, reveals)] : [];
      const quiz = quizOf(q.question, reveals);
      const answer = text(q.answer);
      const explanation = text(q.explanation);
      const alternatives = [...new Set((q.accepted_answers || []).map(a => text(a)))].filter(a => a && a !== answer);
      if (answer && !reveals.includes(answer)) reveals.push(answer);
      if (alternatives.length) reveals.push(`인정 답안: ${alternatives.join(' / ')}`);
      if (explanation) reveals.push(explanation);
      const strategy = isCsat ? '지문에서 선택을 결정하는 구절을 찾아 표시해 보세요.' :
        quiz.choices.length ? '보기마다 맞는지 따져 보고, 고르지 않은 보기 하나가 왜 안 되는지도 생각해 보세요.' :
        step === 4 ? '답을 쓰고 나서 발문의 조건과 하나씩 대조해 보세요.' :
          '답을 쓰기 전에 문장 안에서 단서가 되는 말을 짚어 보세요.';
      slides.push(slide(pages, key, step, {
        id: `question-${key}`, blockType: 'QUIZ', questionNumber: number,
        heading: `${label} · ${number}번`, lines, quiz, reveals,
        notes: [q.source_note, q.grading_criteria, q.wrong_note_guide, q.high_school_bridge]
          .map(note => text(note)).filter(Boolean).join('\n'),
        script: [
          `${number}번을 볼까요? ${quiz.prompt}`, strategy,
          answer ? `${number}번 ${unit.preview ? '관찰 예시' : '정답'}은 ‘${answer}’입니다.` : '',
          spoken(explanation), alternatives.length ? `‘${alternatives.join('’, ‘')}’도 가능해요.` : '',
          text(q.high_school_bridge || q.wrong_note_guide)
        ].filter(Boolean).join('\n')
      }));
    });
  }
  const useBasic = representative && basic.length >= 2;
  if (useBasic) number += concept_check.length;
  group(useBasic ? basic : concept_check.concat(basic), 3, unit.preview ? '표현 찾기' : '기초 훈련');
  group(advanced, 4, unit.preview ? '새 문장에서 찾기' : '응용 훈련');
  if (!unit.preview && (csat?.question || csat?.passage)) group([csat], 4, '수능 맛보기', true);
  return slides;
}

function questionSlides(doc, pages) {
  return exercises(normalize(doc), pages, false);
}

function buildDeck(doc, pages) {
  const unit = normalize(doc);
  const unitNumber = unit.unit_number;
  const title = text(unit.title, []) || `UNIT ${String(unitNumber).padStart(3, '0')}`;
  const review = unit.unit_kind === 'review';
  const mode = unit.preview ? '미리 보기' : review ? '누적 복습' : '핵심 개념';
  const focus = unit.concepts.map(conceptName);
  const first = unit.concepts[0]?.examples.find(ex => ex.type === 'printed');
  const hook = unit.preview ? '어떤 표현이 눈에 띄나요?' :
    review ? '어느 단원에서 본 표현일까요?' : '뜻을 결정하는 단서는 무엇일까요?';
  const slides = [
    slide(pages, 'hero', 1, {
      id: 'title', kind: 'title', blockType: null, heading: title,
      lines: [text(unit.part_title, []), `UNIT ${String(unitNumber).padStart(3, '0')} · ${mode}`].filter(Boolean),
      script: `오늘은 ‘${title}’ 시간이에요. ${unit.preview ? '처음 보는 말도 괜찮아요. 문장 속에서 눈에 익혀 봅시다.' :
        review ? '노트를 덮고 어디까지 기억나는지 확인해 볼게요.' : '수업이 끝나면 예문을 하나 들어 친구에게 설명해 볼 거예요.'}`
    }),
    slide(pages, first ? 'concept-0' : 'hero', 1, {
      id: 'hook', blockType: 'HOOK', heading: hook,
      lines: [first ? text(first.en, []) : focus[0] || title],
      reveals: [text(first?.ko), focus[0]].filter(Boolean),
      script: `${first ? `먼저 들어 보세요. ${text(first.en)}` : `‘${title}’에서 아는 말부터 찾아볼까요?`} ${hook}\n${text(first?.ko)} 지금 떠오른 생각을 적어 두고, 마지막에 다시 확인해 봅시다.`
    }),
    ...noteSlides(unit, pages), ...conceptSlides(unit, pages), ...practiceSlides(unit, pages),
    ...exercises(unit, pages, true),
    slide(pages, focus.length ? 'self-check' : 'hero', 4, {
      id: 'wrap', blockType: 'REVIEW', heading: `${mode} · 자기 점검`,
      lines: focus.length ? focus : [title],
      script: [
        unit.preview ? '처음에 눈에 띈 표현을 예문에서 다시 찾아보세요.' :
          review ? '틀린 문제 옆에 다시 볼 개념을 적어 봅시다.' : '처음에 적은 생각을 다시 볼까요? 지금은 어떻게 설명하겠어요?',
        ...focus.map(name => `‘${name}’에 맞는 예문이 떠오르나요?`),
        unit.preview ? '다음에 같은 표현을 만나면 오늘 본 문장과 비교해 보세요.' :
          '혼자 설명할 수 있는 항목에만 체크하고, 망설인 부분은 교재에서 다시 읽어 보세요.'
      ].join('\n')
    })
  ];
  return { title, unitNumber, slides };
}

module.exports = { buildDeck, questionSlides };
