/**
 * Grade 4–5 vocabulary worksheets.
 * Uses Claude when ANTHROPIC_API_KEY is set, and the shared offline writer otherwise.
 */
const bank = require('../public/js/vocab-worksheet.js');
const { askClaude, isClaudeConfigured, teacherClaudeOptions } = require('./claudeService');
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');

const SYSTEM = [
  'You write English vocabulary worksheets for Grade 4–5 students (Lexile about 650L–850L).',
  'Output language is English only. Never use Korean or any other language.',
  'Tone: straightforward, engaging, and child-friendly. Themes may be school life, mysteries, science adventures, sports, or nature.',
  'Keep the story coherent. Students are children and never take Mr. or Ms. Teachers keep the titles given in the cast list. Do not use a student name for a boat, pet, or other object.',
  'Context clues must be clear (a synonym idea, cause and effect, or a contrast) but must not define the target word outright or use the target word anywhere except as the designated answer.',
  'Return ONLY valid JSON. No markdown fences and no commentary.'
].join(' ');

function cleanClassName(value) {
  const text = String(value || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!text || bank.hasHangul(text)) return '';
  return text;
}

function parseModelJson(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The writer did not return a worksheet.');
  return JSON.parse(raw.slice(start, end + 1));
}

function oneSentence(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || bank.hasHangul(clean)) return '';
  const match = clean.match(/^.*?[.!?](?=\s|$)/);
  return (match ? match[0] : clean).slice(0, 220);
}

function normalizeBlankToken(text) {
  return String(text || '')
    .replace(/\[\s*blank\s*\]|\(\s*blank\s*\)/gi, '_______')
    .replace(/_{2,}/g, '_______');
}

function wordPattern(word) {
  return new RegExp('\\b' + String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
}

function passageLeaks(passage, word) {
  const bare = normalizeBlankToken(passage).replace(/_{3,}/g, ' ');
  return wordPattern(word).test(bare);
}

function findListedWord(token, words) {
  const key = String(token || '').trim().toLowerCase();
  for (let i = 0; i < words.length; i++) {
    if (words[i].toLowerCase() === key) return words[i];
  }
  return '';
}

function finishContext(items, words, className, source) {
  const rng = bank.mulberry32(bank.hashString('letters|' + words.join('|').toLowerCase() + '|' + source));
  const plan = bank.letterPlan(words.length, rng);
  const byWord = {};
  items.forEach(function (item) {
    if (item && item.word) byWord[item.word.toLowerCase()] = item;
  });
  const questions = words.map(function (word, index) {
    const made = byWord[word.toLowerCase()] || fallbackItem(word, words, rng);
    const choices = [null, null, null, null];
    const slot = 'ABCD'.indexOf(plan[index]);
    choices[slot] = word;
    const distractors = (made.distractors || []).filter(function (choice) {
      return choice && choice.toLowerCase() !== word.toLowerCase();
    });
    const pool = words.filter(function (candidate) { return candidate.toLowerCase() !== word.toLowerCase(); });
    let cursor = 0;
    for (let i = 0; i < 4; i++) {
      if (choices[i]) continue;
      let next = '';
      while (cursor < distractors.length && !next) {
        const candidate = distractors[cursor++];
        if (choices.indexOf(candidate) === -1) next = candidate;
      }
      if (!next) {
        for (let p = 0; p < pool.length; p++) {
          if (choices.indexOf(pool[p]) === -1) {
            next = pool[p];
            break;
          }
        }
      }
      choices[i] = next || word;
    }
    return {
      n: index + 1,
      word: word,
      passage: made.passage,
      choices: choices,
      answer: 'ABCD'.charAt(slot),
      rationale: made.rationale,
      draft: !!made.draft
    };
  });
  const sheet = {
    source: source,
    mode: 'context',
    title: 'Words in Context',
    instructions: 'Read each passage. Circle the word that best completes the sentence.',
    className: className,
    words: words,
    notice: '',
    questions: questions
  };
  if (questions.some(function (q) { return q.draft; })) {
    sheet.notice = 'A few items used offline clues. Read those notes before you print.';
  }
  const check = bank.validateWorksheet(sheet, words);
  if (!check.ok) {
    const error = new Error('Context worksheet failed checks: ' + check.errors.join(', '));
    error.sheet = sheet;
    throw error;
  }
  return sheet;
}

function fallbackItem(word, words, rng) {
  const mock = bank.generateMock({ mode: 'context', words: words, count: words.length });
  const found = (mock.questions || []).filter(function (q) { return q.word.toLowerCase() === word.toLowerCase(); })[0];
  if (!found) {
    return {
      word: word,
      passage: 'The next clue on the trail fit only one idea. The scene matched _______, and the other words did not.',
      distractors: words.filter(function (candidate) { return candidate.toLowerCase() !== word.toLowerCase(); }).slice(0, 3),
      rationale: 'Review this item before printing.',
      draft: true
    };
  }
  const distractors = found.choices.filter(function (choice) { return choice.toLowerCase() !== word.toLowerCase(); });
  return {
    word: word,
    passage: found.passage,
    distractors: bank.shuffle(distractors, rng).slice(0, 3),
    rationale: found.rationale,
    draft: !!found.draft
  };
}

function normalizeContextPayload(payload, words) {
  const list = payload && (payload.questions || payload.items);
  if (!Array.isArray(list)) throw new Error('The writer left out the questions.');
  return list.map(function (row) {
    const word = findListedWord(row && (row.word || row.answerWord || row.correct), words);
    let passage = normalizeBlankToken(row && (row.passage || row.text || row.prompt));
    if (blankCountLocal(passage) > 1) {
      let seen = 0;
      passage = passage.replace(/_{3,}/g, function (token) {
        seen += 1;
        return seen === 1 ? token : '';
      }).replace(/\s{2,}/g, ' ').trim();
    }
    const rawDistractors = []
      .concat(row && row.distractors, row && row.choices)
      .filter(Boolean);
    const distractors = [];
    rawDistractors.forEach(function (choice) {
      const listed = findListedWord(choice, words);
      if (!listed || listed.toLowerCase() === word.toLowerCase()) return;
      if (distractors.some(function (have) { return have.toLowerCase() === listed.toLowerCase(); })) return;
      distractors.push(listed);
    });
    const rationale = oneSentence(row && (row.rationale || row.explanation || row.clue));
    const usable = word && blankCountLocal(passage) === 1 && !passageLeaks(passage, word) && rationale && !bank.hasHangul(passage);
    if (!usable) return null;
    return {
      word: word,
      passage: passage,
      distractors: distractors.slice(0, 3),
      rationale: rationale,
      draft: false
    };
  }).filter(Boolean);
}

function blankCountLocal(text) {
  const matches = String(text || '').match(/_{3,}/g);
  return matches ? matches.length : 0;
}

function numberPlainBlanks(paragraphs) {
  let n = 0;
  return (paragraphs || []).map(function (paragraph) {
    let text = normalizeBlankToken(paragraph);
    if (/(\d+)\s*[\.\)]\s*_{3,}/.test(text)) {
      text = text.replace(/(\d+)\s*[\.\)]\s*_{3,}/g, function (_all, num) {
        n = Math.max(n, Number(num));
        return Number(num) + '. _______';
      });
      return text;
    }
    return text.replace(/_{3,}/g, function () {
      n += 1;
      return n + '. _______';
    });
  });
}

function normalizeStoryPayload(payload, words, className) {
  const sourceParagraphs = Array.isArray(payload && payload.paragraphs)
    ? payload.paragraphs
    : String((payload && (payload.story || payload.passage)) || '').split(/\n\s*\n/);
  const paragraphs = numberPlainBlanks(sourceParagraphs.map(function (p) { return String(p || '').trim(); }).filter(Boolean));
  const answers = (payload && (payload.answers || payload.answerKey) || []).map(function (word) {
    return findListedWord(word, words);
  });
  const rationales = words.map(function (_word, index) {
    const row = payload && payload.rationales && payload.rationales[index];
    return oneSentence(row) || 'The sentences around this blank point to the missing word.';
  });
  let title = String((payload && payload.title) || 'The Garden Mystery').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!title || bank.hasHangul(title)) title = 'The Garden Mystery';
  const rng = bank.mulberry32(bank.hashString('bank|' + words.join('|').toLowerCase()));
  let wordBank = bank.shuffle(words, rng);
  const joined = paragraphs.join('\n');
  const leaked = words.some(function (word) {
    return wordPattern(word).test(joined.replace(/\d+\s*[\.\)]\s*_{3,}/g, ' '));
  });
  const sheet = {
    source: 'claude',
    mode: 'story',
    title: title,
    instructions: 'Read the story. Fill each blank with a word from the Word Bank. Use every word once.',
    className: className,
    words: words,
    notice: '',
    wordBank: wordBank,
    paragraphs: paragraphs,
    answers: answers,
    rationales: rationales
  };
  if (leaked || bank.hasHangul(joined)) throw new Error('The story used a target word outside a blank.');
  if (!answers.every(Boolean) || answers.length !== words.length) {
    throw new Error('The story answers did not match the word list.');
  }
  if (wordBank.join('|').toLowerCase() === answers.join('|').toLowerCase() && wordBank.length > 1) {
    wordBank = wordBank.slice(1).concat(wordBank[0]);
  }
  sheet.wordBank = wordBank;
  const check = bank.validateWorksheet(sheet, words);
  if (!check.ok) throw new Error('Story worksheet failed checks: ' + check.errors.join(', '));
  return sheet;
}

function withCastPrompt(lines, cast) {
  return lines.concat(['']).concat(bank.castPromptLines(cast || bank.buildCast([]))).join('\n');
}

function contextPrompt(words, cast) {
  return withCastPrompt([
    'Create a "Words in Context" worksheet for these target words, in this order:',
    words.join(', '),
    '',
    'Return JSON with this shape:',
    '{"questions":[{"word":"","passage":"","distractors":["","",""],"rationale":""}]}',
    '',
    'Rules:',
    '- One object per target word, in the same order. Each word is the correct answer exactly once.',
    '- passage is 2 or 3 natural sentences for Grade 4–5 readers.',
    '- The passage MUST contain the blank written exactly as _______ (seven underscores). Put that blank where the target word belongs. A passage without _______ is invalid.',
    '- Do not write the target word anywhere in the passage.',
    '- distractors is exactly 3 OTHER words from the same list. Do not invent words outside the list.',
    '- rationale is one sentence for the teacher explaining the context clue.',
    '- Example shape only: {"word":"luminous","passage":"The cave stayed dark until the lamp made the walls _______, bright enough for everyone to see.","distractors":["ancient","fragile","curious"],"rationale":"Bright enough to see points to a strong glow."}',
    '- Do not use the example word unless it is in the target list. No Korean.'
  ], cast);
}

function storyPrompt(words, cast) {
  return withCastPrompt([
    'Create a "Story Fill-in" cloze worksheet that uses each target word exactly once, in this order:',
    words.join(', '),
    '',
    'Return JSON with this shape:',
    '{"title":"","paragraphs":["",""],"answers":["word for blank 1"],"rationales":["one sentence per blank"]}',
    '',
    'Rules:',
    '- Write one cohesive Grade 4–5 story in 3 short paragraphs about school life, a mystery, a science adventure, sports, or nature.',
    '- Keep every character consistent. Students stay children with first names only. Teachers keep titles. Boats, pets, and objects keep their own names.',
    '- Put the blanks in order as 1. _______ then 2. _______ through the end. Write each blank exactly that way. There must be exactly ' + words.length + ' blanks.',
    '- answers must list the target words in blank order, which is the same order as the list above.',
    '- Do not print a word bank. Do not use any target word except inside its own blank.',
    '- Surround each blank with a clear context clue (synonym idea, cause and effect, or contrast) without defining the word outright.',
    '- rationales has one English sentence per blank for the teacher.',
    '- No Korean.'
  ], cast);
}

async function askForWorksheet(prompt) {
  const options = Object.assign({}, teacherClaudeOptions(), {
    systemInstruction: SYSTEM,
    maxOutputTokens: 8000,
    timeoutMs: 90000,
    temperature: 0.5
  });
  const result = await askClaude(prompt, [], options);
  if (!result || !result.ok) {
    throw new Error((result && result.error) || 'The writer could not make a worksheet.');
  }
  return parseModelJson(result.answer);
}

async function generateWithClaude(mode, words, className, cast) {
  const prompt = mode === 'story' ? storyPrompt(words, cast) : contextPrompt(words, cast);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const payload = await askForWorksheet(
        attempt === 0
          ? prompt
          : prompt + '\n\nThe last draft failed a check: ' + (lastError && lastError.message ? lastError.message : 'invalid JSON') + '\nReturn corrected JSON only.'
      );
      if (mode === 'story') return normalizeStoryPayload(payload, words, className);
      const items = normalizeContextPayload(payload, words);
      const have = {};
      items.forEach(function (item) { have[item.word.toLowerCase()] = true; });
      const missing = words.filter(function (word) { return !have[word.toLowerCase()]; });
      if (missing.length) {
        throw new Error('Each passage needs exactly one _______ blank. Fix: ' + missing.join(', '));
      }
      return finishContext(items, words, className, 'claude');
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('The writer could not make a worksheet.');
}

function sentencePrompt(words, cast) {
  return withCastPrompt([
    'For each target word, give the part of speech and one example sentence, in this order:',
    words.join(', '),
    '',
    'Return JSON with this shape:',
    '{"items":[{"word":"","partOfSpeech":"noun","sample":"","rationale":""}]}',
    '',
    'Rules:',
    '- One object per target word, in the same order.',
    '- partOfSpeech is exactly one of: noun, verb, adjective, adverb. Choose the part of speech a Grade 4–5 student should write.',
    '- sample is one natural Grade 4–5 sentence that uses the target word once. Do not start with "The word means".',
    '- rationale is one teacher sentence. Mention that other correct sentences are fine.',
    '- No Korean.'
  ], cast);
}

function cleanPos(value) {
  const text = String(value || '').toLowerCase();
  if (text.indexOf('adverb') >= 0 || /\badv\b/.test(text)) return 'adverb';
  if (text.indexOf('adjective') >= 0 || /\badj\b/.test(text)) return 'adjective';
  if (text.indexOf('verb') >= 0) return 'verb';
  if (text.indexOf('noun') >= 0) return 'noun';
  return '';
}

function normalizeSentences(payload, words) {
  const list = payload && (payload.items || payload.sentences || payload.questions);
  if (!Array.isArray(list)) throw new Error('The writer left out the example sentences.');
  const byWord = {};
  list.forEach(function (row) {
    const word = findListedWord(row && (row.word || row.target), words);
    const pos = cleanPos(row && (row.partOfSpeech || row.pos || row.part_of_speech));
    const sample = oneSentence(row && (row.sample || row.sentence || row.example));
    const rationale = oneSentence(row && (row.rationale || row.explanation)) || 'Accept any sentence that uses the word correctly.';
    if (!word || !pos || !sample || !wordPattern(word).test(sample) || bank.hasHangul(sample)) return;
    byWord[word.toLowerCase()] = {
      word: word,
      partOfSpeech: pos,
      sample: sample,
      rationale: rationale,
      draft: false
    };
  });
  const missing = words.filter(function (word) { return !byWord[word.toLowerCase()]; });
  if (missing.length) {
    throw new Error('Each sentence item needs a part of speech and a sample that uses the word. Fix: ' + missing.join(', '));
  }
  return words.map(function (word, index) {
    const item = byWord[word.toLowerCase()];
    item.n = 16 + index;
    return item;
  });
}

async function generateSentences(words, cast) {
  const prompt = sentencePrompt(words, cast);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const payload = await askForWorksheet(
        attempt === 0
          ? prompt
          : prompt + '\n\nThe last draft failed a check: ' + (lastError && lastError.message ? lastError.message : 'invalid JSON') + '\nReturn corrected JSON only.'
      );
      return normalizeSentences(payload, words);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('The writer could not make the sentence items.');
}

function shiftStoryNumbers(paragraphs, by) {
  return (paragraphs || []).map(function (paragraph) {
    return String(paragraph).replace(/(\d+)(\s*[\.\)]\s*_{3,})/g, function (_all, num, rest) {
      return String(Number(num) + by) + rest;
    });
  });
}

async function loadCastForClass(classId) {
  let rows = [];
  const id = cleanClassId(classId);
  if (id) {
    try {
      const { getEnrolledStudents } = require('./homeworkService');
      rows = await getEnrolledStudents(id);
    } catch (error) {
      console.error('vocab cast roster', error && error.message ? error.message : error);
    }
  }
  return bank.buildCast(rows);
}

function finishCast(sheet, cast) {
  return bank.personalizeWorksheet(sheet, cast || bank.buildCast([]));
}

async function generateSetSheet(words, className, cast) {
  const sheet = bank.generateMock({ mode: 'set', words: words, count: 20, className: className });
  const ordered = sheet.words || words;
  if (!isClaudeConfigured()) return finishCast(sheet, cast);
  const settled = await Promise.all([
    generateWithClaude('context', ordered.slice(0, 10), className, cast).then(function (part) {
      return { ok: true, part: part };
    }).catch(function (error) {
      return { ok: false, error: error };
    }),
    generateWithClaude('story', ordered.slice(10, 15), className, cast).then(function (part) {
      return { ok: true, part: part };
    }).catch(function (error) {
      return { ok: false, error: error };
    }),
    generateSentences(ordered.slice(15, 20), cast).then(function (items) {
      return { ok: true, items: items };
    }).catch(function (error) {
      return { ok: false, error: error };
    })
  ]);
  const notes = [];
  if (settled[0].ok) {
    sheet.questions = settled[0].part.questions;
  } else {
    notes.push('Part A used offline clues.');
    console.error('vocab set context', settled[0].error && settled[0].error.message ? settled[0].error.message : settled[0].error);
  }
  if (settled[1].ok) {
    sheet.storyTitle = settled[1].part.title;
    sheet.paragraphs = shiftStoryNumbers(settled[1].part.paragraphs, 10);
    sheet.answers = settled[1].part.answers;
    sheet.rationales = settled[1].part.rationales;
    sheet.wordBank = bank.storyBank(
      sheet.answers,
      words,
      bank.mulberry32(bank.hashString('extras|' + words.join('|').toLowerCase()))
    );
  } else {
    notes.push('Part B used offline clues.');
    console.error('vocab set story', settled[1].error && settled[1].error.message ? settled[1].error.message : settled[1].error);
  }
  if (settled[2].ok) {
    sheet.sentences = settled[2].items;
  } else {
    notes.push('Part C used offline clues.');
    console.error('vocab set sentences', settled[2].error && settled[2].error.message ? settled[2].error.message : settled[2].error);
  }
  const ready = settled.filter(function (part) { return part.ok; }).length;
  sheet.source = ready === 3 ? 'claude' : (ready ? 'mixed' : 'mock');
  const reuseNote = sheet.reused ? 'Some words are used more than once so the set still has 20 questions.' : '';
  sheet.notice = [notes.join(' '), reuseNote].filter(Boolean).join(' ');
  sheet.className = className;
  const check = bank.validateWorksheet(sheet, sheet.words);
  if (!check.ok) {
    console.error('vocab set checks', check.errors.join(', '));
    const fallback = bank.generateMock({ mode: 'set', words: ordered, count: 20, className: className });
    fallback.notice = 'The writer could not finish this list, so this copy uses the offline clues. Check any item that says to review it.';
    return finishCast(fallback, cast);
  }
  return finishCast(sheet, cast);
}

async function generateVocabWorksheet(body) {
  const input = body || {};
  const parsed = bank.parseWords(Array.isArray(input.words) ? input.words.join('\n') : (input.words || input.text || ''));
  if (parsed.length < 5) throw new Error('Paste at least 5 English words.');
  const words = bank.expandSetWords(parsed);
  const className = cleanClassName(input.className);
  const cast = await loadCastForClass(input.classId);
  if (input.preferMock === true || !isClaudeConfigured()) {
    return finishCast(bank.generateMock({ mode: 'set', words: words, count: 20, className: className }), cast);
  }
  return generateSetSheet(words, className, cast);
}

function sheetPersona(value) {
  return value === 'brooks' ? 'brooks' : 'mrpark';
}

function cleanClassId(value) {
  const id = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return null;
  return id;
}

function newSheetId() {
  return 'VW_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function sheetSummary(row) {
  const words = Array.isArray(row.words) ? row.words : [];
  return {
    id: row.id,
    title: row.title || 'Vocab worksheet',
    mode: row.mode === 'story' || row.mode === 'set' ? row.mode : 'context',
    className: row.class_name || '',
    wordCount: row.word_count || words.length || 0,
    preview: words.slice(0, 4).join(', '),
    createdAt: row.created_at || null
  };
}

async function saveVocabWorksheet(opts) {
  if (!isSupabaseEnabled()) return null;
  const worksheet = opts && opts.worksheet;
  if (!worksheet || (worksheet.mode !== 'context' && worksheet.mode !== 'story' && worksheet.mode !== 'set')) {
    throw new Error('There is no worksheet to save.');
  }
  const db = getSupabase();
  const words = Array.isArray(worksheet.words) ? worksheet.words : [];
  const createdAt = new Date().toISOString();
  const row = {
    id: newSheetId(),
    teacher_persona: sheetPersona(opts.persona),
    class_id: cleanClassId(opts.classId),
    class_name: String(worksheet.className || '').slice(0, 40),
    title: String(worksheet.title || 'Vocab worksheet').slice(0, 80),
    mode: worksheet.mode === 'story' || worksheet.mode === 'set' ? worksheet.mode : 'context',
    word_count: words.length,
    words: words,
    sheet: worksheet,
    created_at: createdAt
  };
  const { error } = await db.from('vocab_worksheets').insert(row);
  if (error) throw new Error(error.message || 'Could not save the worksheet.');
  return sheetSummary(row);
}

async function listVocabWorksheets(persona) {
  if (!isSupabaseEnabled()) return [];
  const db = getSupabase();
  const { data, error } = await db
    .from('vocab_worksheets')
    .select('id, title, mode, class_name, word_count, words, created_at')
    .eq('teacher_persona', sheetPersona(persona))
    .order('created_at', { ascending: false })
    .limit(80);
  if (error) throw new Error(error.message || 'Could not load saved sheets.');
  return (data || []).map(sheetSummary);
}

async function getVocabWorksheet(id, persona) {
  if (!isSupabaseEnabled()) return null;
  const sheetId = String(id || '').trim();
  if (!sheetId) throw new Error('That saved sheet was not found.');
  const db = getSupabase();
  const { data, error } = await db
    .from('vocab_worksheets')
    .select('sheet')
    .eq('id', sheetId)
    .eq('teacher_persona', sheetPersona(persona))
    .maybeSingle();
  if (error) throw new Error(error.message || 'Could not open that sheet.');
  if (!data || !data.sheet) return null;
  return data.sheet;
}

async function deleteVocabWorksheet(id, persona) {
  if (!isSupabaseEnabled()) return { ok: true };
  const sheetId = String(id || '').trim();
  if (!sheetId) throw new Error('That saved sheet was not found.');
  const db = getSupabase();
  const { error } = await db
    .from('vocab_worksheets')
    .delete()
    .eq('id', sheetId)
    .eq('teacher_persona', sheetPersona(persona));
  if (error) throw new Error(error.message || 'Could not remove that sheet.');
  return { ok: true };
}

module.exports = {
  generateVocabWorksheet,
  saveVocabWorksheet,
  listVocabWorksheets,
  getVocabWorksheet,
  deleteVocabWorksheet,
  cleanClassName
};
