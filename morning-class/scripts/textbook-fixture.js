'use strict';

// Deterministic provider responses for the offline publication and layout checks.
function items(n, label) {
  const out = [];
  const buckets = {
    concept_check: ['harbor', 'cedar', 'river', 'glass', 'tomato', 'west', 'rainy', 'night', 'wooden', 'morning'],
    basic: ['silver', 'amber', 'maple', 'stone', 'meadow', 'north', 'sunny', 'winter', 'copper', 'golden'],
    advanced: ['cobalt', 'willow', 'canyon', 'marble', 'orchard', 'south', 'breezy', 'autumn', 'velvet', 'crystal'],
    reserve: ['granite', 'pine', 'valley', 'bronze', 'clover', 'east', 'misty', 'spring', 'linen', 'coral']
  };
  const objects = ['lanterns', 'bridges', 'markets', 'stairways', 'gardens', 'clocks', 'radios', 'ferries', 'maps', 'shells'];
  const places = ['pier', 'trail', 'stall', 'roof', 'vines', 'platform', 'lunch', 'harbor', 'desk', 'tide'];
  const subjects = {
    concept_check: ['Mina', 'Jinho', 'Sora', 'Doyun', 'Hana', 'Taeho', 'Yuna', 'Seojun', 'Jiwoo', 'Minho'],
    basic: ['Nora', 'Owen', 'Pia', 'Quinn', 'Rosa', 'Sam', 'Tina', 'Umar', 'Vera', 'Will'],
    advanced: ['Aria', 'Ben', 'Cleo', 'Dan', 'Eva', 'Finn', 'Gina', 'Hugo', 'Iris', 'Jack'],
    reserve: ['Kira', 'Liam', 'Maya', 'Noah', 'Olga', 'Paul', 'Rory', 'Sara', 'Theo', 'Zoe']
  }[label] || ['Kira', 'Liam', 'Maya', 'Noah'];
  const pool = buckets[label] || buckets.reserve;
  const verbs = { concept_check: 'explored', basic: 'sketched', advanced: 'studied', reserve: 'watched' }[label] || 'watched';
  for (let i = 0; i < n; i++) {
    const subj = subjects[i % subjects.length];
    const adj = pool[i % pool.length];
    const obj = objects[i % objects.length];
    const place = places[(i + (label ? label.length : 0)) % places.length];
    const scene = adj + ' ' + obj + ' beside the ' + place;
    if (label === 'advanced') {
      const kind = i % 4;
      out.push({
        type: ['문장 전환', '오류 수정', '서술형', '영작'][kind],
        question: [
          '다음 문장을 부정문으로 바꾸시오.\n' + subj + ' has noticed the ' + scene + '.',
          '오류를 바로잡아 쓰시오.\n' + subj + ' have painted the ' + scene + '.',
          '다음 문장을 의문문으로 쓰시오.\n' + subj + ' has visited the ' + scene + '.',
          '다음 우리말을 현재완료를 사용하여 영작하시오.\n' + subj + '는 ' + adj + ' ' + obj + '를 본 적이 있다.'
        ][kind],
        answer: [
          subj + ' has not noticed the ' + scene + '.',
          subj + ' has painted the ' + scene + '.',
          'Has ' + subj + ' visited the ' + scene + '?',
          subj + ' has seen the ' + adj + ' ' + obj + '.'
        ][kind],
        grading_criteria: 'have/has와 과거분사를 확인한다.',
        explanation: '주어가 3인칭 단수이므로 has를 쓰며 부정문에서는 뒤에 not을 둔다.',
        wrong_note_guide: '주어의 수와 부정어의 위치를 확인한다.'
      });
    } else if (i % 4 === 3) {
      out.push({
        type: '정오 판단',
        question: label + ' 판단 ' + (i + 1) + '. 맞으면 O, 틀리면 X를 쓰시오.\n' + subj + ' has spotted ' + scene + '.',
        answer: 'O',
        explanation: '현재완료는 has + 과거분사다.',
        wrong_note_guide: '주어와 has'
      });
    } else if (i % 4 === 1) {
      out.push({
        type: '객관식',
        question: label + ' 선택 ' + (i + 1) + '. 다음 중 경험 용법에 알맞은 것은?\n' + subj + ' _______ ' + scene + '.\n1) has visited\n2) visited\n3) visit\n4) visiting',
        answer: '1',
        explanation: 'once는 경험이라 has visited를 쓴다.',
        wrong_note_guide: 'once는 경험'
      });
    } else {
      out.push({
        type: i % 4 === 0 ? '단답형' : '빈칸 채우기',
        question: label + ' 단답 ' + (i + 1) + '. 빈칸에 알맞은 말을 쓰시오.\n' + subj + ' has ' + verbs + ' ' + scene + '.',
        answer: 'p.p.',
        explanation: '경험은 have/has + 과거분사다.',
        wrong_note_guide: '경험: ever, never'
      });
    }
  }
  return out;
}

function teach() {
  const concept = (n) => ({
    subtitle: n + '. 현재완료 ' + ['경험', '계속', '부정'][n - 1],
    explanation: [
      '현재완료의 형태는 {{blank:have / has + p.p.}}이다. 경험을 말할 때는 ever나 never와 함께 쓴다.',
      '과거부터 지금까지 이어지는 상태에는 {{blank:현재완료}}를 쓴다. 시작점 앞에는 {{blank:since}}를 쓴다.',
      '경험을 부정할 때에는 have와 과거분사 사이에 {{blank:never}}나 {{blank:not}}을 둔다.'
    ][n - 1],
    teacher_cue: '시간 단서를 먼저 확인한다.',
    examples: [
      { type: 'printed', en: ['I {{target:have visited}} Jeju.', 'She has lived here since 2015.', 'We have not tried it before.'][n - 1],
        ko: ['나는 제주에 가 본 적이 있다.', '그녀는 2015년부터 여기 살고 있다.', '우리는 전에 그것을 해 본 적이 없다.'][n - 1] },
      { type: 'lecture_only', en: ['They have tried ice skating.', 'I have known him for years.', 'She has never been abroad.'][n - 1],
        ko: ['그들은 스케이트를 타 본 적이 있다.', '나는 그를 여러 해 동안 알고 지냈다.', '그녀는 해외에 가 본 적이 없다.'][n - 1] },
      { type: 'lecture_only', en: ['Have you ever tried this?', 'We have lived here for a year.', 'He has never seen snow.'][n - 1],
        ko: ['이것을 해 본 적이 있니?', '우리는 여기서 일 년 동안 살고 있다.', '그는 눈을 본 적이 없다.'][n - 1] }
    ]
  });
  return {
    step1_tables: [{
      table_title: '현재완료 경험',
      headers: ['구분', '형태·공식', '의미 및 쓰임', '대표 예문'],
      rows: [
        ['경험', 'have / has + {{blank:과거분사}}', '한 일이 경험으로 남는다', 'I have visited Jeju.'],
        ['계속', 'have / has + {{blank:과거분사}}', '상태가 계속 이어진다', 'She has lived here since 2015.'],
        ['부정', 'have / has + {{blank:not}} + p.p.', '경험을 부정한다', 'I have not tried it.']
      ]
    }],
    note_example: {
      title: '현재완료 경험과 계속',
      lines: ['1. 공식 {{hl:have / has + p.p.}}', '2. 경험 ever, never', '3. 계속 for, since']
    },
    concepts: [concept(1), concept(2), concept(3)],
    common_mistakes: [
      { wrong: 'I has seen it.', correct: 'I have seen it.', reason: 'I에는 have를 쓴다.' },
      { wrong: 'He has eat it.', correct: 'He has eaten it.', reason: 'has 뒤에는 과거분사가 온다.' }
    ],
    self_sentence_prompt: {
      instruction: '경험과 계속으로 문장 3개를 쓰시오.',
      prompts: ['1) 경험', '2) 계속', '3) 과거'],
      model_answers: ['I have tried skiing.', 'I have lived here for years.', 'I have never tried sushi.'],
      grading_criteria: 'have/has와 for, since를 확인한다.'
    }
  };
}

// Review units plan one earlier unit per item; the author echoes it back.
function planned(prompt) {
  const line = String(prompt || '').match(/강 번호는 발문에 쓰지 마라\.\n(\[\[.*\]\])/);
  return line ? JSON.parse(line[1]).map((row) => row[0]) : [];
}

function declare(list, targets, fallback) {
  list.forEach((q, i) => { q.source_unit = targets[i] || fallback; });
  return list;
}

function fixtureAsk(stages = []) {
  const keys = new Map();
  let blindRounds = 0;
  return async (stage, payload) => {
    stages.push(stage);
    if (stage === 'outline') {
      return { subpoints: [{ id: 's1', text: '경험', keywords: ['경험', 'have'] }], excluded: ['022강 완료'] };
    }
    if (stage === 'teach') return teach();
    if (stage === 'problems') {
      const targets = planned(payload.prompt);
      const review = /review 문항은 JSON의 모든 문항/.test(payload.prompt);
      const made = items(payload.count, payload.bucket);
      if (payload.prompt.includes('4강 필수 조건')) {
        made.slice(0, 2).forEach((q) => { q.question = '다음 문장에서 단어 덩어리 경계를 표시하시오.\n' + q.question.split('\n').slice(1).join('\n'); });
      }
      if (review) declare(made, targets, 1);
      const prefix = { concept_check: 'cc', basic: 'bs', advanced: 'adv' }[payload.bucket];
      made.forEach((q, i) => keys.set(prefix + '_' + (i + 1), q.answer));
      if (payload.bucket === 'advanced') {
        const reserve = items(payload.prompt.includes('reserve 2개') ? 2 : 4, 'reserve');
        if (review) declare(reserve, [], 1);
        reserve.forEach((q, i) => keys.set('rsv_' + (i + 1), q.answer));
        keys.set('csat_1', '2');
        return {
          items: made,
          reserve,
          csat_preview: {
            source_note: '수능 유형 연습 지문',
            passage: 'We planted a tree in our yard. The oak (A) [grew / has grown] since that spring. My friends (B) [have / has] watered it every week since then. It (C) [has / have] never lost a branch. The leaves are green.',
            question: '다음 글의 괄호 안에서 어법상 알맞은 것을 고르시오.\n1) grew – have – has\n2) has grown – have – has\n3) grew – has – have\n4) has grown – has – has\n5) has grown – have – have',
            answer: '2',
            explanation: 'since는 계속이므로 has grown이다.',
            high_school_bridge: 'since와 현재완료 호응은 고등 어법으로 이어진다.',
            ...(review ? { source_unit: 1 } : {})
          }
        };
      }
      return { items: made };
    }
    if (stage === 'fact') throw new Error('full-draft fact pass should not run');
    if (stage === 'lintfix') return { fixes: [] };
    if (stage === 'blind') {
      blindRounds++;
      return {
        issues: [],
        answers: payload.items.map((item, index) => ({
          id: item.id,
          answer: blindRounds === 1 && index === 0 ? 'completely-wrong' : keys.get(item.id)
        }))
      };
    }
    if (stage === 'rewrite') {
      return {
        items: payload.items.map((item) => ({
          id: item.id,
          type: '단답형',
          question: '다시 쓴 ' + item.id + ' 문항이다. ' + item.id + '만의 항구 문장을 새로 쓴다.',
          answer: 'p.p.',
          explanation: '경험은 have/has + 과거분사다.',
          wrong_note_guide: '경험: ever, never'
        }))
      };
    }
    throw new Error('unexpected stage ' + stage);
  };
}

module.exports = { fixtureAsk, items, teach, planned, declare };
