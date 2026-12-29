(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VocabWorksheet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SAMPLE_WORDS = [
    'reluctant', 'scarce', 'immense', 'fragile', 'ancient', 'curious',
    'hesitate', 'magnificent', 'observe', 'precious', 'rapid', 'shelter',
    'vast', 'weary', 'whisper', 'blossom', 'approach', 'eager', 'journey', 'patient'
  ];

  var BANK = {
    reluctant: {
      passage: 'Mina stood at the edge of the dark shed. She was _______ to step inside, even though Leo said it was safe, because she still did not want to go first.',
      rationale: 'She did not want to go first, so the missing word means unwilling.'
    },
    scarce: {
      passage: 'The class needed dry leaves for the project, but after the rain they were _______. The students searched the whole yard and found only a few.',
      rationale: 'They found only a few, so the missing word means hard to find.'
    },
    immense: {
      passage: 'When they reached the old oak, it looked _______. The trunk was so wide that Mina and Leo together could not wrap their arms around it.',
      rationale: 'The trunk was too wide to hug, so the missing word means huge.'
    },
    fragile: {
      passage: 'Leo lifted the tiny glass bird with two hands. It was so _______ that one small bump could crack it.',
      rationale: 'One bump could crack it, so the missing word means easy to break.'
    },
    ancient: {
      passage: 'Under the ivy they found a stone carved with worn letters. The stone was _______ and much older than the school, even older than the town.',
      rationale: 'It was older than the town, so the missing word means very old.'
    },
    curious: {
      passage: 'A soft sound came from the box, and Mina leaned closer. She was _______ about what was inside and could not stop trying to find out.',
      rationale: 'She could not stop trying to find out, so the missing word means eager to learn.'
    },
    hesitate: {
      passage: 'The footbridge looked slippery from the rain. Leo started to _______, waiting a moment before he put his foot on the first board.',
      rationale: 'He waited before stepping, so the missing word means to pause before acting.'
    },
    magnificent: {
      passage: 'At the top of the hill the garden opened into color. It was _______ — so grand and beautiful that both friends stopped to stare.',
      rationale: 'It was grand and beautiful, so the missing word means wonderful to look at.'
    },
    observe: {
      passage: 'Their teacher had told them to _______ the ants before touching the hill. They were supposed to watch carefully and write down what the ants did.',
      rationale: 'They had to watch and write what they saw, so the missing word means to look closely.'
    },
    precious: {
      passage: 'Inside the tin was a photo of Mina’s grandmother. It was _______ to her, something she cared about more than any toy on her shelf.',
      rationale: 'She cared about it more than her toys, so the missing word means deeply valued.'
    },
    rapid: {
      passage: 'The creek had looked calm, but then the water turned _______. It rushed past the rocks so fast that a leaf disappeared in a second.',
      rationale: 'The leaf vanished in a second, so the missing word means very fast.'
    },
    shelter: {
      passage: 'Rain began to pound the path. They ran for _______ under the picnic roof, the one place that would keep them dry.',
      rationale: 'They ran to a place that would keep them dry, so the missing word means cover from the weather.'
    },
    vast: {
      passage: 'From the ridge they could see forest in every direction. It looked _______, almost too wide to cross before dark.',
      rationale: 'It looked too wide to cross, so the missing word means extremely large in area.'
    },
    weary: {
      passage: 'After the long climb, Mina’s legs felt heavy. She was _______, tired enough to sit on the nearest log.',
      rationale: 'She was tired enough to sit, so the missing word means worn out.'
    },
    whisper: {
      passage: 'Other classes were still nearby, so Leo did not use a loud voice. He had to _______ the next clue so only Mina could hear it.',
      rationale: 'Only Mina could hear him, so the missing word means to speak very softly.'
    },
    blossom: {
      passage: 'On the last bush a tight bud had started to _______. The petals were opening into a flower right in front of them.',
      rationale: 'The petals were opening into a flower, so the missing word means to bloom.'
    },
    approach: {
      passage: 'The bridge looked slippery, so Mina did not _______ it quickly. She moved toward it one careful step at a time.',
      rationale: 'She moved toward it, so the missing word means to come nearer.'
    },
    eager: {
      passage: 'Leo was _______ to open the box. He could hardly wait and kept asking if it was time.',
      rationale: 'He could hardly wait, so the missing word means very excited to begin.'
    },
    journey: {
      passage: 'The map showed a long _______ from the school to the ridge. The trip would take the whole afternoon.',
      rationale: 'It was a long trip, so the missing word means a journey from one place to another.'
    },
    patient: {
      passage: 'Mina stayed _______ while the tiny bud opened. She waited quietly and did not rush it.',
      rationale: 'She waited quietly, so the missing word means able to wait without rushing.'
    }
  };

  var POS = {
    reluctant: 'adjective', scarce: 'adjective', immense: 'adjective', fragile: 'adjective',
    ancient: 'adjective', curious: 'adjective', hesitate: 'verb', magnificent: 'adjective',
    observe: 'verb', precious: 'adjective', rapid: 'adjective', shelter: 'noun',
    vast: 'adjective', weary: 'adjective', whisper: 'verb', blossom: 'verb',
    approach: 'verb', eager: 'adjective', journey: 'noun', patient: 'adjective'
  };

  var STORY_TITLES = ['The Garden Mystery', 'A Day at the Creek', 'The Last Clue', 'Lights on the Ridge'];
  var STORY_LEADS = [
    'Mina and Leo had one quiet afternoon and a trail of clues.',
    'Farther along, they slowed down and read the scene around them.',
    'Before they headed back, every last idea had to fit.'
  ];

  function hashString(s) {
    var h = 2166136261;
    var str = String(s || '');
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(list, rng) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function hasHangul(s) {
    return /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(String(s || ''));
  }

  function parseWords(input) {
    var raw = Array.isArray(input) ? input.join(' ') : String(input || '');
    var bits = raw.split(/[\s,;|/]+/);
    var seen = {};
    var out = [];
    bits.forEach(function (bit) {
      var word = String(bit || '').trim().replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, '');
      if (!word || word.length > 32) return;
      if (!/^[A-Za-z][A-Za-z'-]*$/.test(word)) return;
      var key = word.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push(word);
    });
    return out;
  }

  function pickWords(words, count) {
    var list = parseWords(words);
    var n = Math.max(4, Math.min(20, parseInt(count, 10) || 12));
    return list.slice(0, Math.min(n, list.length));
  }

  function letterPlan(n, rng) {
    var letters = ['A', 'B', 'C', 'D'];
    var base = [];
    for (var i = 0; i < n; i++) base.push(letters[i % 4]);
    var plan = base.slice();
    for (var attempt = 0; attempt < 10; attempt++) {
      plan = shuffle(base, rng);
      var joined = plan.join('');
      var cycled = /^(ABCD)+$|^(BCDA)+$|^(CDAB)+$|^(DABC)+$/.test(joined);
      var run = /(.)\1\1\1/.test(joined);
      if (!cycled && !run) return plan;
    }
    if (plan.length > 3) {
      var swap = plan[1];
      plan[1] = plan[3];
      plan[3] = swap;
    }
    return plan;
  }

  function otherWords(words, word, rng, take) {
    var pool = [];
    var seen = {};
    words.forEach(function (w) {
      var key = String(w).toLowerCase();
      if (!key || key === String(word).toLowerCase() || seen[key]) return;
      seen[key] = true;
      pool.push(w);
    });
    return shuffle(pool, rng).slice(0, take);
  }

  function draftPassage(word) {
    return 'The next clue on Mina and Leo’s trail fit only one idea. They needed a word that matched the scene, and _______ was the one their notes described, while the other choices did not belong.';
  }

  function questionFor(word, words, rng, draft) {
    var entry = BANK[String(word).toLowerCase()];
    var passage = entry ? entry.passage : draftPassage(word);
    var rationale = entry
      ? entry.rationale
      : 'Review this item before printing. The offline writer did not have a saved context clue for this word.';
    var distractors = otherWords(words, word, rng, 3);
    return {
      word: word,
      passage: passage,
      distractors: distractors,
      rationale: rationale,
      draft: !entry || !!draft
    };
  }

  function placeChoices(item, letter) {
    var choices = [null, null, null, null];
    var idx = 'ABCD'.indexOf(letter);
    if (idx < 0) idx = 0;
    choices[idx] = item.word;
    var extras = item.distractors.slice();
    for (var i = 0; i < 4; i++) {
      if (choices[i]) continue;
      choices[i] = extras.shift() || item.word;
    }
    return {
      n: 0,
      word: item.word,
      passage: item.passage,
      choices: choices,
      answer: 'ABCD'.charAt(idx),
      rationale: item.rationale,
      draft: !!item.draft
    };
  }

  function secondPassage() {
    return 'Later that day the class met the idea in a new place. This time the clue pointed to _______, and the other words did not fit.';
  }

  function buildContext(words, rng) {
    var plan = letterPlan(words.length, rng);
    var seen = {};
    return words.map(function (word, i) {
      var item = questionFor(word, words, rng);
      var key = String(word).toLowerCase();
      if (seen[key]) {
        item.passage = secondPassage();
        item.rationale = 'This word is used again. The new clue still points to it.';
      }
      seen[key] = true;
      var q = placeChoices(item, plan[i]);
      q.n = i + 1;
      return q;
    });
  }

  function expandSetWords(words) {
    var list = parseWords(words);
    if (list.length >= 20) return list.slice(0, 20);
    if (list.length < 5) throw new Error('Paste at least 5 English words.');
    var mc = [];
    for (var i = 0; i < 10; i++) mc.push(list[i % list.length]);
    var story = [];
    var storySeen = {};
    var storyOrder = list.length > 10 ? list.slice(10).concat(list) : list.slice();
    for (var s = 0; s < storyOrder.length && story.length < 5; s++) {
      var storyKey = storyOrder[s].toLowerCase();
      if (storySeen[storyKey]) continue;
      storySeen[storyKey] = true;
      story.push(storyOrder[s]);
    }
    var sentences = [];
    var sentenceSeen = {};
    var sentenceOrder = (list.length >= 10 ? list.slice(5) : list.slice()).concat(list);
    for (var c = 0; c < sentenceOrder.length && sentences.length < 5; c++) {
      var sentenceKey = sentenceOrder[c].toLowerCase();
      if (sentenceSeen[sentenceKey]) continue;
      sentenceSeen[sentenceKey] = true;
      sentences.push(sentenceOrder[c]);
    }
    return mc.concat(story).concat(sentences);
  }

  function chunk(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  function buildStory(words, rng, startAt) {
    var title = STORY_TITLES[Math.floor(rng() * STORY_TITLES.length)];
    var groupSize = Math.max(1, Math.ceil(words.length / 3));
    var groups = chunk(words, groupSize).slice(0, 3);
    var n = (startAt || 1) - 1;
    var paragraphs = groups.map(function (group, gi) {
      var sentences = group.map(function (word) {
        n += 1;
        var entry = BANK[String(word).toLowerCase()];
        var sentence = entry ? entry.passage : draftPassage(word);
        return sentence.replace('_______', n + '. _______');
      });
      return (STORY_LEADS[gi] || STORY_LEADS[STORY_LEADS.length - 1]) + ' ' + sentences.join(' ');
    });
    var bank = shuffle(words, rng);
    if (bank.join('|').toLowerCase() === words.join('|').toLowerCase() && bank.length > 1) {
      bank.push(bank.shift());
    }
    return {
      title: title,
      paragraphs: paragraphs,
      answers: words.slice(),
      rationales: words.map(function (word) {
        var entry = BANK[String(word).toLowerCase()];
        return entry
          ? entry.rationale
          : 'Review this blank before printing. The offline writer did not have a saved clue for this word.';
      }),
      wordBank: bank,
      draft: words.some(function (word) { return !BANK[String(word).toLowerCase()]; })
    };
  }

  function storyBank(answers, pool, rng) {
    var answerKeys = {};
    (answers || []).forEach(function (word) { answerKeys[String(word).toLowerCase()] = true; });
    var extras = [];
    var seen = {};
    (pool || []).forEach(function (word) {
      var key = String(word).toLowerCase();
      if (!key || answerKeys[key] || seen[key]) return;
      seen[key] = true;
      extras.push(word);
    });
    extras = shuffle(extras, rng).slice(0, 3);
    var bank = shuffle((answers || []).concat(extras), rng);
    if (bank.join('|').toLowerCase() === (answers || []).join('|').toLowerCase() && bank.length > 1) {
      bank.push(bank.shift());
    }
    return bank;
  }

  function storyBankOk(bankWords, answers, pool) {
    if (!Array.isArray(bankWords) || !Array.isArray(answers) || !answers.length) return false;
    var answerKeys = {};
    answers.forEach(function (word) { answerKeys[String(word).toLowerCase()] = true; });
    var extraAvailable = {};
    (pool || []).forEach(function (word) {
      var key = String(word).toLowerCase();
      if (key && !answerKeys[key]) extraAvailable[key] = true;
    });
    if (bankWords.length !== answers.length + Math.min(3, Object.keys(extraAvailable).length)) return false;
    var seen = {};
    for (var i = 0; i < bankWords.length; i++) {
      var key = String(bankWords[i] || '').toLowerCase();
      if (!key || seen[key]) return false;
      seen[key] = true;
      if (!answerKeys[key] && !extraAvailable[key]) return false;
    }
    var covered = true;
    Object.keys(answerKeys).forEach(function (key) { if (!seen[key]) covered = false; });
    return covered;
  }

  function sampleSentence(word) {
    var entry = BANK[String(word).toLowerCase()];
    if (!entry) return 'The class used ' + word + ' while they talked about the lesson.';
    return entry.passage.replace('_______', word);
  }

  function generateSet(words, className, rng) {
    var mcWords = words.slice(0, 10);
    var storyWords = words.slice(10, 15);
    var sentenceWords = words.slice(15, 20);
    var story = buildStory(storyWords, rng, 11);
    var draftWords = words.filter(function (word) { return !BANK[word.toLowerCase()]; });
    var uniqueWords = {};
    words.forEach(function (word) { uniqueWords[word.toLowerCase()] = true; });
    var reused = Object.keys(uniqueWords).length < words.length;
    var notice = '';
    if (reused) notice = 'Some words are used more than once so the set still has 20 questions.';
    if (draftWords.length) {
      notice = (notice ? notice + ' ' : '') + 'Some words are not in the offline bank, so check those clues before you hand out the sheet.';
    }
    return {
      source: 'mock',
      mode: 'set',
      title: 'Vocabulary Test',
      instructions: 'Part A: circle the best word. Part B: fill each blank. Three words in the word bank are not used. Part C: write the part of speech and an example sentence.',
      className: className,
      words: words,
      reused: reused,
      notice: notice,
      questions: buildContext(mcWords, rng),
      storyTitle: story.title,
      wordBank: storyBank(story.answers, words, rng),
      paragraphs: story.paragraphs,
      answers: story.answers,
      rationales: story.rationales,
      sentences: sentenceWords.map(function (word, i) {
        var pos = POS[String(word).toLowerCase()] || '';
        return {
          n: 16 + i,
          word: word,
          partOfSpeech: pos || 'noun',
          sample: sampleSentence(word),
          rationale: pos
            ? 'Accept any sentence that uses the word correctly as ' + (/^[aeiou]/.test(pos) ? 'an ' : 'a ') + pos + '.'
            : 'Review the part of speech before printing. The offline writer did not have it saved.',
          draft: !pos
        };
      })
    };
  }

  var LEAD_TEACHER = 'Mr. Park';
  var GUEST_TEACHERS = ['Ms. Victoria', 'Ms. Ko', 'Mr. Lee', 'Ms. Eli', 'Ms. Luna', 'Ms. Brooks', 'Mr. Kwon'];
  var PLACEHOLDER_STUDENTS = ['Mina', 'Leo'];
  var TITLE_RE = /\b(?:Mr|Ms|Mrs|Miss|Dr)\.?\s+$/i;
  var PERSON_VERBS = {
    said: 1, asked: 1, cheered: 1, pulled: 1, handed: 1, squinted: 1, gave: 1, smiled: 1,
    laughed: 1, whispered: 1, shouted: 1, called: 1, told: 1, found: 1, looked: 1, ran: 1,
    walked: 1, held: 1, opened: 1, closed: 1, read: 1, wrote: 1, drew: 1, built: 1,
    helped: 1, watched: 1, waited: 1, started: 1, tried: 1, knew: 1, thought: 1, felt: 1,
    saw: 1, heard: 1, leaned: 1, lifted: 1, stayed: 1, stood: 1, sat: 1,
    pointed: 1, nodded: 1, grinned: 1, hurried: 1, climbed: 1, jumped: 1, carried: 1
  };
  var OBJECT_VERBS = {
    bobbed: 1, drifted: 1, sailed: 1, floated: 1, sank: 1, tipped: 1, rocked: 1, glided: 1
  };
  var NAME_STOP = {
    The: 1, A: 1, An: 1, When: 1, One: 1, Every: 1, In: 1, On: 1, At: 1, After: 1, Before: 1,
    Later: 1, Their: 1, They: 1, She: 1, He: 1, His: 1, Her: 1, This: 1, That: 1, Then: 1,
    Once: 1, Some: 1, Many: 1, Other: 1, Each: 1, Both: 1, From: 1, With: 1, Into: 1,
    Over: 1, Under: 1, Near: 1, Far: 1, Part: 1, Word: 1, Words: 1, Class: 1, Grade: 1,
    Monday: 1, Tuesday: 1, Wednesday: 1, Thursday: 1, Friday: 1, Saturday: 1, Sunday: 1,
    English: 1, Mr: 1, Ms: 1, Mrs: 1, Miss: 1, Dr: 1, And: 1, But: 1, For: 1, Not: 1,
    No: 1, Yes: 1, All: 1, Any: 1, Few: 1, Most: 1, More: 1, Less: 1, Than: 1, Then: 1,
    It: 1, Inside: 1, Under: 1, Toys: 1, Rain: 1, Other: 1, Farther: 1, During: 1,
    While: 1, Although: 1, Because: 1, If: 1, As: 1, So: 1, Now: 1, Here: 1, There: 1,
    These: 1, Those: 1, We: 1, You: 1, My: 1, Our: 1, Your: 1, Its: 1, Today: 1,
    Suddenly: 1, Finally: 1, Soon: 1, Both: 1, Two: 1, Three: 1, Cut: 1, Star: 1,
    Thanks: 1, Thank: 1, Please: 1, Look: 1, Come: 1, Stop: 1, Wait: 1, Let: 1,
    Boat: 1, Pond: 1, Dock: 1, Map: 1, Fog: 1, Wind: 1, Sail: 1, Sails: 1, Rope: 1,
    String: 1, Mist: 1, Breeze: 1, School: 1, Teacher: 1, Students: 1, Student: 1,
    Friend: 1, Friends: 1, Everyone: 1, Someone: 1, Outside: 1, Across: 1, Along: 1,
    Around: 1, Behind: 1, Toward: 1, Towards: 1, Without: 1, Next: 1, Last: 1, First: 1,
    Morning: 1, Afternoon: 1, Evening: 1, Night: 1, Thick: 1, Strong: 1, Tiny: 1,
    Little: 1, Gray: 1, Grey: 1, Quick: 1, Real: 1, Full: 1, Straight: 1
  };

  function cleanPersonName(value) {
    var text = String(value || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!text || hasHangul(text) || /vocabbooster/i.test(text)) return '';
    if (!/^[A-Za-z][A-Za-z .'-]{0,38}$/.test(text)) return '';
    return text;
  }

  function firstNameOf(full) {
    var parts = String(full || '').trim().split(/\s+/);
    return parts[0] || '';
  }

  function buildCast(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var cleaned = [];
    var seenFull = {};
    list.forEach(function (row) {
      var full = cleanPersonName(row && (row.name || row.studentName || row));
      if (!full) return;
      var key = full.toLowerCase();
      if (seenFull[key]) return;
      seenFull[key] = true;
      cleaned.push(full);
    });
    var firstCount = {};
    cleaned.forEach(function (full) {
      var first = firstNameOf(full).toLowerCase();
      firstCount[first] = (firstCount[first] || 0) + 1;
    });
    var students = cleaned.map(function (full) {
      var first = firstNameOf(full);
      return firstCount[first.toLowerCase()] > 1 ? full : first;
    }).filter(Boolean);
    return {
      students: students,
      leadTeacher: LEAD_TEACHER,
      guestTeachers: GUEST_TEACHERS.slice()
    };
  }

  function escapeRegExp(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function namePattern(name) {
    return new RegExp('\\b' + escapeRegExp(name) + '\\b');
  }

  function sheetText(sheet) {
    var bits = [];
    (sheet && sheet.questions || []).forEach(function (q) {
      if (q && q.passage) bits.push(q.passage);
      if (q && q.rationale) bits.push(q.rationale);
    });
    (sheet && sheet.paragraphs || []).forEach(function (p) { bits.push(p); });
    (sheet && sheet.rationales || []).forEach(function (p) { bits.push(p); });
    (sheet && sheet.sentences || []).forEach(function (item) {
      if (item && item.sample) bits.push(item.sample);
      if (item && item.rationale) bits.push(item.rationale);
    });
    if (sheet && sheet.storyTitle) bits.push(sheet.storyTitle);
    return bits.join('\n');
  }

  function countCastHits(sheet, cast) {
    var text = sheetText(sheet);
    var students = (cast && cast.students) || [];
    var found = [];
    var mentions = 0;
    students.forEach(function (name) {
      var re = new RegExp('\\b' + escapeRegExp(name) + '\\b', 'g');
      var hits = text.match(re);
      if (hits && hits.length) {
        found.push(name);
        mentions += hits.length;
      }
    });
    var lead = (cast && cast.leadTeacher) || LEAD_TEACHER;
    var guests = (cast && cast.guestTeachers) || GUEST_TEACHERS;
    var guestHits = guests.filter(function (name) { return namePattern(name).test(text); });
    return {
      students: found,
      studentMentions: mentions,
      lead: namePattern(lead).test(text),
      guests: guestHits
    };
  }

  function castLooksReady(sheet, cast) {
    var hits = countCastHits(sheet, cast);
    var students = (cast && cast.students) || [];
    if (students.length) {
      var needDistinct = Math.min(2, students.length);
      var needMentions = Math.min(3, students.length);
      if (hits.students.length < needDistinct || hits.studentMentions < needMentions) return false;
    }
    return !!hits.lead;
  }

  function theyPronouns(text) {
    var out = String(text || '');
    out = out.replace(/\bHerself\b/g, 'Themselves').replace(/\bherself\b/g, 'themselves');
    out = out.replace(/\bHimself\b/g, 'Themselves').replace(/\bhimself\b/g, 'themselves');
    out = out.replace(/\bShe\b/g, 'They').replace(/\bshe\b/g, 'they');
    out = out.replace(/\bHe\b/g, 'They').replace(/\bhe\b/g, 'they');
    out = out.replace(/\b(to|for|with|at|from|of|by)\s+Her\b(?!\s+[A-Za-z])/g, '$1 Them').replace(/\b(to|for|with|at|from|of|by)\s+her\b(?!\s+[A-Za-z])/g, '$1 them');
    out = out.replace(/\bHer\b/g, 'Their').replace(/\bher\b/g, 'their');
    out = out.replace(/\bHis\b/g, 'Their').replace(/\bhis\b/g, 'their');
    out = out.replace(/\bHim\b/g, 'Them').replace(/\bhim\b/g, 'them');
    out = out.replace(/\bThey was\b/g, 'They were').replace(/\bthey was\b/g, 'they were');
    out = out.replace(/\bThey is\b/g, 'They are').replace(/\bthey is\b/g, 'they are');
    out = out.replace(/\bThey has\b/g, 'They have').replace(/\bthey has\b/g, 'they have');
    out = out.replace(/\bThey does\b/g, 'They do').replace(/\bthey does\b/g, 'they do');
    out = out.replace(/\bThey doesn't\b/g, "They don't").replace(/\bthey doesn't\b/g, "they don't");
    out = out.replace(/\bThey wasn't\b/g, "They weren't").replace(/\bthey wasn't\b/g, "they weren't");
    return out;
  }

  function blockedNames(sheet) {
    var blocked = {};
    ((sheet && sheet.words) || []).forEach(function (word) {
      blocked[String(word || '').toLowerCase()] = true;
    });
    return blocked;
  }

  function sentenceStartAt(src, index) {
    if (index <= 0) return true;
    var before = src.slice(0, index).replace(/\s+$/g, '');
    return !before || /[.!?]$/.test(before);
  }

  function teacherTokens(cast) {
    var tokens = {};
    function add(full) {
      String(full || '').split(/\s+/).forEach(function (part) {
        var clean = String(part || '').replace(/\./g, '');
        if (!clean || /^(Mr|Ms|Mrs|Miss|Dr)$/i.test(clean)) return;
        tokens[clean.toLowerCase()] = true;
      });
    }
    add((cast && cast.leadTeacher) || LEAD_TEACHER);
    ((cast && cast.guestTeachers) || GUEST_TEACHERS).forEach(add);
    return tokens;
  }

  function knownStudents(cast) {
    var known = {};
    ((cast && cast.students) || []).forEach(function (name) {
      known[String(name || '').toLowerCase()] = true;
    });
    return known;
  }

  function precededByTitle(src, index) {
    return TITLE_RE.test(src.slice(Math.max(0, index - 8), index));
  }

  function precededByNamed(src, index) {
    return /\bnamed\s+$/i.test(src.slice(Math.max(0, index - 12), index));
  }

  function precededByPush(src, index) {
    return /\b(?:pushed|steered)\s+$/i.test(src.slice(Math.max(0, index - 16), index));
  }

  function verbAfter(src, match) {
    var after = src.slice(match.index + match[0].length);
    return ((after.match(/^\s+([A-Za-z]+)/) || [])[1] || '').toLowerCase();
  }

  function looksLikeObjectUse(src, match) {
    if (precededByNamed(src, match.index) || precededByPush(src, match.index)) return true;
    return !!OBJECT_VERBS[verbAfter(src, match)];
  }

  function looksLikePersonUse(src, match) {
    if (looksLikeObjectUse(src, match)) return false;
    if (/(?:'s|’s)$/.test(match[0])) return true;
    var verb = verbAfter(src, match);
    if (PERSON_VERBS[verb]) return true;
    var before = src.slice(Math.max(0, match.index - 28), match.index);
    if (/\b(?:handed|gave|told|asked|called|helped|watched|saw|heard|found)\s+$/i.test(before)) {
      return true;
    }
    if (sentenceStartAt(src, match.index) && verb && PERSON_VERBS[verb]) return true;
    return false;
  }

  function collectObjectNames(sheet) {
    var objects = {};
    eachCastText(sheet, function (text) {
      var src = String(text || '');
      var re = /\b([A-Z][a-z]{1,20})(?:'s|’s)?\b/g;
      var match;
      while ((match = re.exec(src))) {
        if (looksLikeObjectUse(src, match)) objects[match[1]] = true;
      }
      return text;
    });
    return objects;
  }

  function likelyPeople(text, blocked, cast, objects) {
    var src = String(text || '');
    var known = knownStudents(cast);
    var teachers = teacherTokens(cast);
    var found = [];
    var seen = {};
    var re = /\b([A-Z][a-z]{1,20})(?:'s|’s)?\b/g;
    var match;
    while ((match = re.exec(src))) {
      var name = match[1];
      if (NAME_STOP[name] || blocked[name.toLowerCase()] || known[name.toLowerCase()] || teachers[name.toLowerCase()]) continue;
      if (objects && objects[name]) continue;
      if (precededByTitle(src, match.index) || looksLikeObjectUse(src, match)) continue;
      if (!looksLikePersonUse(src, match) && PLACEHOLDER_STUDENTS.indexOf(name) < 0) continue;
      if (seen[name]) continue;
      seen[name] = true;
      found.push(name);
    }
    return found;
  }

  function replaceName(text, from, to) {
    return String(text || '').replace(new RegExp('\\b' + escapeRegExp(from) + '\\b', 'g'), to);
  }

  function replacePersonName(text, from, to) {
    var re = new RegExp('\\b' + escapeRegExp(from) + '\\b', 'g');
    return String(text || '').replace(re, function (matched, offset, src) {
      var fake = [matched];
      fake.index = offset;
      if (precededByTitle(src, offset) || looksLikeObjectUse(src, fake)) return matched;
      return to;
    });
  }

  function stripStudentTitles(text, students) {
    var next = String(text || '');
    (students || []).forEach(function (name) {
      if (!name) return;
      next = next.replace(new RegExp('\\b(?:Mr|Ms|Mrs|Miss)\\.?\\s+' + escapeRegExp(name) + '\\b', 'g'), name);
    });
    return next;
  }

  function restoreStudentObjects(text, students) {
    var next = String(text || '');
    (students || []).forEach(function (name) {
      if (!name) return;
      var n = escapeRegExp(name);
      next = next.replace(new RegExp('\\bnamed\\s+' + n + '\\b', 'g'), 'named Star');
      next = next.replace(new RegExp('\\bpushed\\s+' + n + '\\s+(away|toward|towards|sideways)\\b', 'g'), 'pushed the boat $1');
      next = next.replace(new RegExp('\\bsteered\\s+' + n + '\\b', 'g'), 'steered the boat');
      next = next.replace(new RegExp('\\b' + n + '\\s+(bobbed|drifted|sailed|floated|sank|tipped|rocked|glided)\\b', 'g'), function (all, verb, offset, src) {
        return (sentenceStartAt(src, offset) ? 'The boat' : 'the boat') + ' ' + verb;
      });
    });
    return next;
  }

  function repairCastText(text, cast) {
    var students = (cast && cast.students) || [];
    return restoreStudentObjects(stripStudentTitles(text, students), students);
  }

  function eachCastText(sheet, fn, visibleOnly) {
    (sheet.questions || []).forEach(function (q) {
      if (q && q.passage) q.passage = fn(q.passage, q);
      if (!visibleOnly && q && q.rationale) q.rationale = fn(q.rationale, q);
    });
    if (Array.isArray(sheet.paragraphs)) {
      sheet.paragraphs = sheet.paragraphs.map(function (p) { return fn(p); });
    }
    if (visibleOnly) return;
    if (Array.isArray(sheet.rationales)) {
      sheet.rationales = sheet.rationales.map(function (p) { return fn(p); });
    }
    (sheet.sentences || []).forEach(function (item) {
      if (item && item.sample) item.sample = fn(item.sample, item);
      if (item && item.rationale) item.rationale = fn(item.rationale, item);
    });
  }

  function visibleSheetText(sheet) {
    var bits = [];
    (sheet && sheet.questions || []).forEach(function (q) { if (q && q.passage) bits.push(q.passage); });
    (sheet && sheet.paragraphs || []).forEach(function (p) { bits.push(p); });
    return bits.join('\n');
  }

  function personalizeWorksheet(sheet, cast) {
    if (!sheet || !cast) return sheet;
    var students = (cast.students || []).slice();
    var lead = cast.leadTeacher || LEAD_TEACHER;
    var guests = (cast.guestTeachers || GUEST_TEACHERS).slice();
    var blocked = blockedNames(sheet);
    var mapping = {};
    var usedStudents = {};
    function takeStudent(preferredIndex) {
      if (!students.length) return '';
      if (preferredIndex != null && students[preferredIndex] && !usedStudents[students[preferredIndex]]) {
        usedStudents[students[preferredIndex]] = true;
        return students[preferredIndex];
      }
      for (var i = 0; i < students.length; i++) {
        if (!usedStudents[students[i]]) {
          usedStudents[students[i]] = true;
          return students[i];
        }
      }
      return students[Object.keys(mapping).length % students.length];
    }
    eachCastText(sheet, function (text) {
      return repairCastText(text, cast);
    });
    var objects = collectObjectNames(sheet);
    students.forEach(function (name) {
      if (namePattern(name).test(sheetText(sheet)) && !objects[name]) usedStudents[name] = true;
    });
    PLACEHOLDER_STUDENTS.forEach(function (placeholder, index) {
      if (namePattern(placeholder).test(sheetText(sheet)) && students.length) {
        mapping[placeholder] = takeStudent(index);
      }
    });
    var invented = [];
    var inventedSeen = {};
    eachCastText(sheet, function (text) {
      likelyPeople(text, blocked, cast, objects).forEach(function (person) {
        if (mapping[person] || inventedSeen[person] || knownStudents(cast)[person.toLowerCase()]) return;
        inventedSeen[person] = true;
        invented.push(person);
      });
      return text;
    });
    invented.forEach(function (person) {
      if (!students.length) return;
      mapping[person] = takeStudent();
    });
    eachCastText(sheet, function (text) {
      var next = String(text || '');
      var changed = false;
      Object.keys(mapping).forEach(function (from) {
        if (!mapping[from] || mapping[from] === from) return;
        if (!namePattern(from).test(next)) return;
        var replaced = replacePersonName(next, from, mapping[from]);
        if (replaced !== next) changed = true;
        next = replaced;
      });
      next = repairCastText(next, cast);
      return changed ? theyPronouns(next) : next;
    });
    if (!namePattern(lead).test(visibleSheetText(sheet))) {
      var placedLead = false;
      eachCastText(sheet, function (text) {
        if (placedLead) return text;
        if (/\b[Tt]heir teacher\b/.test(text) || /\b[Tt]he teacher\b/.test(text)) {
          placedLead = true;
          return String(text).replace(/\b[Tt]heir teacher\b/, lead).replace(/\b[Tt]he teacher\b/, lead);
        }
        return text;
      }, true);
      if (!placedLead) {
        eachCastText(sheet, function (text) {
          if (placedLead || !text) return text;
          placedLead = true;
          return lead + ' asked the class to read carefully. ' + text;
        }, true);
      }
    }
    var visibleGuests = guests.filter(function (name) { return namePattern(name).test(visibleSheetText(sheet)); });
    if (!visibleGuests.length && guests.length) {
      var guest = guests[Math.floor(Math.random() * guests.length)];
      if (sheet.paragraphs && sheet.paragraphs.length) {
        sheet.paragraphs[0] = guest + ' visited the class that morning. ' + sheet.paragraphs[0];
      } else if (sheet.questions && sheet.questions[0] && sheet.questions[0].passage) {
        sheet.questions[0].passage = guest + ' read the clue aloud. ' + sheet.questions[0].passage;
      }
    }
    eachCastText(sheet, function (text) {
      var next = repairCastText(text, cast);
      return students.length ? theyPronouns(next) : next;
    });
    return sheet;
  }

  function castPromptLines(cast, strong) {
    var students = (cast && cast.students) || [];
    var lead = (cast && cast.leadTeacher) || LEAD_TEACHER;
    var guests = (cast && cast.guestTeachers) || GUEST_TEACHERS;
    var lines = [
      'When a person appears, use these real classroom names in a coherent story. Keep each person in the same role from start to finish.',
      'Class teacher: ' + lead + '. Use ' + lead + ' in at least one item. Always keep the title Mr. with Park.',
      'Other teachers, only occasionally: ' + guests.join(', ') + '. Use one of them in one or two items, not more. Keep each teacher title exactly as given.',
      'Students are children. Never write Mr., Ms., Mrs., or Miss before a student name.',
      'Never use a student name as the name of a boat, pet, toy, or other object.',
      'Keep object names unchanged. A boat named Star stays Star for the whole story.',
      'Never replace an ordinary word such as Cut, Thanks, or Star with a person\'s name.'
    ];
    if (students.length) {
      lines.push('Class students, first names: ' + students.join(', ') + '.');
      lines.push('Across the worksheet, use several different names from this class list.');
      lines.push('Do not use students from other classes. Do not invent extra student names.');
      lines.push('If a student\'s gender is not given, repeat the name or use they/them. Do not guess Mr. or Ms. for a student.');
    } else {
      lines.push('No class roster was given. You may use ordinary first names for students.');
    }
    lines.push('Spell every classroom name exactly as given. For students, use they/them unless a pronoun is already clear. Never guess a student\'s gender from the name.');
    if (strong) {
      lines.push('The last draft left out the classroom names. This time, put the class student names and ' + lead + ' into the passages, story, and sample sentences.');
    }
    return lines;
  }

  function generateMock(opts) {
    opts = opts || {};
    var mode = opts.mode === 'story' ? 'story' : (opts.mode === 'set' ? 'set' : 'context');
    var className = String(opts.className || '').trim();
    var cast = opts.cast || null;
    if (mode === 'set') {
      var parsed = parseWords(opts.words);
      var mix = mulberry32(((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0));
      var setWords = expandSetWords(shuffle(parsed, mix));
      var setRng = mulberry32(hashString('set|' + setWords.join('|').toLowerCase() + '|' + Date.now()));
      var setSheet = generateSet(setWords, className, setRng);
      return cast ? personalizeWorksheet(setSheet, cast) : setSheet;
    }
    var words = pickWords(opts.words, opts.count);
    if (words.length < 4) {
      throw new Error('Paste at least 4 English words.');
    }
    var rng = mulberry32(hashString(mode + '|' + words.join('|').toLowerCase()));
    var draftWords = words.filter(function (word) { return !BANK[word.toLowerCase()]; });
    var notice = draftWords.length
      ? 'Some words are not in the offline bank, so check those clues before you hand out the sheet. A connected writer will replace them when it is available.'
      : '';
    if (mode === 'story') {
      var story = buildStory(words, rng);
      var storySheet = {
        source: 'mock',
        mode: 'story',
        title: story.title,
        instructions: 'Read the story. Fill each blank with a word from the Word Bank. Use every word once.',
        className: className,
        words: words,
        notice: notice,
        wordBank: story.wordBank,
        paragraphs: story.paragraphs,
        answers: story.answers,
        rationales: story.rationales
      };
      return cast ? personalizeWorksheet(storySheet, cast) : storySheet;
    }
    var contextSheet = {
      source: 'mock',
      mode: 'context',
      title: 'Words in Context',
      instructions: 'Read each passage. Circle the word that best completes the sentence.',
      className: className,
      words: words,
      notice: notice,
      questions: buildContext(words, rng)
    };
    return cast ? personalizeWorksheet(contextSheet, cast) : contextSheet;
  }

  function blankCount(text) {
    var matches = String(text || '').match(/_{3,}/g);
    return matches ? matches.length : 0;
  }

  function numberedBlanks(text) {
    var found = [];
    var re = /(\d+)\s*[\.\)]\s*_{2,}/g;
    var m;
    var src = String(text || '');
    while ((m = re.exec(src))) found.push(Number(m[1]));
    return found;
  }

  function sameWord(a, b) {
    return String(a || '').toLowerCase() === String(b || '').toLowerCase();
  }

  function wordsMatch(list, expected) {
    if (!Array.isArray(list) || list.length !== expected.length) return false;
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var key = String(list[i] || '').toLowerCase();
      if (!key || seen[key]) return false;
      seen[key] = true;
      var ok = expected.some(function (word) { return word.toLowerCase() === key; });
      if (!ok) return false;
    }
    return true;
  }

  function validateWorksheet(sheet, words) {
    var errors = [];
    if (!sheet || (sheet.mode !== 'context' && sheet.mode !== 'story' && sheet.mode !== 'set')) errors.push('mode');
    var expected = words || (sheet && sheet.words) || [];
    var blob = JSON.stringify(sheet || {});
    if (hasHangul(blob)) errors.push('language');
    if (sheet && sheet.mode === 'context') {
      var questions = sheet.questions || [];
      if (questions.length !== expected.length) errors.push('count');
      var used = {};
      questions.forEach(function (q) {
        if (!q || blankCount(q.passage) !== 1) errors.push('blank');
        if (!q.choices || q.choices.length !== 4) errors.push('choices');
        if (!q.answer || 'ABCD'.indexOf(q.answer) < 0) errors.push('answer');
        var correct = q.choices && q.choices['ABCD'.indexOf(q.answer)];
        if (!correct || !expected.some(function (w) { return sameWord(w, correct); })) errors.push('correct');
        if (correct && used[correct.toLowerCase()]) errors.push('repeat');
        if (correct) used[correct.toLowerCase()] = true;
        (q.choices || []).forEach(function (choice) {
          if (!expected.some(function (w) { return sameWord(w, choice); })) errors.push('distractor');
        });
        var unique = {};
        (q.choices || []).forEach(function (choice) { unique[String(choice).toLowerCase()] = true; });
        if (Object.keys(unique).length !== 4) errors.push('unique-choices');
      });
      if (Object.keys(used).length !== expected.length) errors.push('coverage');
    }
    if (sheet && sheet.mode === 'story') {
      var text = (sheet.paragraphs || []).join('\n');
      var nums = numberedBlanks(text);
      if (nums.length !== expected.length) errors.push('story-count');
      for (var i = 0; i < nums.length; i++) {
        if (nums[i] !== i + 1) errors.push('story-order');
      }
      if (!wordsMatch(sheet.answers, expected)) errors.push('story-answers');
      if (!wordsMatch(sheet.wordBank, expected)) errors.push('word-bank');
      if (sheet.answers && sheet.wordBank && sheet.answers.join('|').toLowerCase() === sheet.wordBank.join('|').toLowerCase() && expected.length > 1) {
        errors.push('bank-order');
      }
    }
    if (sheet && sheet.mode === 'set') {
      var mc = (sheet.words || []).slice(0, 10);
      var storyWords = (sheet.words || []).slice(10, 15);
      var sentenceWords = (sheet.words || []).slice(15, 20);
      if (mc.length !== 10 || storyWords.length !== 5 || sentenceWords.length !== 5) errors.push('set-size');
      var questions = sheet.questions || [];
      if (questions.length !== 10) errors.push('mc-count');
      var quota = {};
      mc.forEach(function (word) {
        var key = String(word).toLowerCase();
        quota[key] = (quota[key] || 0) + 1;
      });
      var used = {};
      questions.forEach(function (q, i) {
        if (!q || q.n !== i + 1 || blankCount(q.passage) !== 1) errors.push('mc-item');
        if (!q.choices || q.choices.length !== 4 || 'ABCD'.indexOf(q.answer) < 0) errors.push('mc-choices');
        var correct = q.choices && q.choices['ABCD'.indexOf(q.answer)];
        if (!correct || !mc.some(function (w) { return sameWord(w, correct); })) errors.push('mc-correct');
        if (correct) {
          var key = correct.toLowerCase();
          used[key] = (used[key] || 0) + 1;
          if (used[key] > (quota[key] || 0)) errors.push('mc-repeat');
        }
        var uniqueChoices = {};
        (q.choices || []).forEach(function (choice) { uniqueChoices[String(choice).toLowerCase()] = true; });
        if (Object.keys(uniqueChoices).length !== 4) errors.push('unique-choices');
      });
      var storyText = (sheet.paragraphs || []).join('\n');
      var nums = numberedBlanks(storyText);
      if (nums.length !== 5) errors.push('story-count');
      for (var s = 0; s < nums.length; s++) {
        if (nums[s] !== 11 + s) errors.push('story-order');
      }
      if (!wordsMatch(sheet.answers, storyWords)) errors.push('story-answers');
      if (!storyBankOk(sheet.wordBank, storyWords, sheet.words)) errors.push('word-bank');
      if (sheet.answers && sheet.wordBank && sheet.answers.join('|').toLowerCase() === sheet.wordBank.join('|').toLowerCase()) {
        errors.push('bank-order');
      }
      var sentences = sheet.sentences || [];
      if (sentences.length !== 5) errors.push('sentence-count');
      sentences.forEach(function (item, i) {
        if (!item || item.n !== 16 + i || !sameWord(item.word, sentenceWords[i])) errors.push('sentence-word');
        if (['noun', 'verb', 'adjective', 'adverb'].indexOf(item.partOfSpeech) < 0) errors.push('pos');
        if (!item.sample || !new RegExp('\\b' + String(item.word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(item.sample)) errors.push('sample');
      });
    }
    return { ok: errors.length === 0, errors: errors };
  }

  return {
    SAMPLE_WORDS: SAMPLE_WORDS,
    BANK: BANK,
    parseWords: parseWords,
    pickWords: pickWords,
    expandSetWords: expandSetWords,
    storyBank: storyBank,
    generateMock: generateMock,
    validateWorksheet: validateWorksheet,
    buildCast: buildCast,
    personalizeWorksheet: personalizeWorksheet,
    countCastHits: countCastHits,
    castLooksReady: castLooksReady,
    castPromptLines: castPromptLines,
    hasHangul: hasHangul,
    hashString: hashString,
    mulberry32: mulberry32,
    shuffle: shuffle,
    letterPlan: letterPlan
  };
});
