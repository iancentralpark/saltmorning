/**
 * Fetch English pronunciation audio for a headword.
 * Fast CDN sources first; dictionary API JSON only as fallback.
 */
const pronunciationsCache = new Map(); // word -> { buf, contentType, at }
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 500;

function normalizeWord(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9'\- ]/g, '')
    .slice(0, 64);
}

function fastAudioUrls(word) {
  const w = encodeURIComponent(word);
  const bare = word.replace(/[^a-z0-9']/g, '');
  return [
    'https://dict.youdao.com/dictvoice?audio=' + w + '&type=2',
    'https://ssl.gstatic.com/dictionary/static/sounds/20200429/' + bare + '--_us_1.mp3',
    'https://dict.youdao.com/dictvoice?audio=' + w + '&type=1'
  ];
}

function pickAudioUrls(entries, word) {
  const urls = [];
  const list = Array.isArray(entries) ? entries : [];
  list.forEach(function (entry) {
    const phonetics = entry && entry.phonetics;
    if (!Array.isArray(phonetics)) return;
    phonetics.forEach(function (p) {
      const a = p && p.audio;
      if (a && /^https?:\/\//i.test(String(a))) urls.push(String(a));
    });
  });
  const us = urls.filter(function (u) { return /[-_]us\./i.test(u) || /\/us\//i.test(u); });
  const rest = urls.filter(function (u) { return us.indexOf(u) < 0; });
  return us.concat(rest);
}

async function fetchBuffer(url, timeoutMs) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl && timeoutMs
    ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, timeoutMs)
    : null;
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'audio/mpeg,audio/*;q=0.9,*/*;q=0.8',
        'User-Agent': 'Mozilla/5.0 (compatible; MrParkVocabPronounce/1.2)'
      },
      redirect: 'follow',
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!res.ok) {
      const err = new Error('audio fetch ' + res.status);
      err.status = res.status;
      throw err;
    }
    const arr = Buffer.from(await res.arrayBuffer());
    if (!arr.length || arr.length < 200) throw new Error('empty audio');
    if (arr[0] === 0x3c /* < */) throw new Error('non-audio response');
    const contentType = String(res.headers.get('content-type') || 'audio/mpeg').split(';')[0];
    return { buf: arr, contentType: contentType || 'audio/mpeg' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchFirstAudio(urls, timeoutMs) {
  const list = (urls || []).filter(Boolean);
  if (!list.length) throw new Error('no audio urls');
  const tasks = list.map(function (url) {
    return fetchBuffer(url, timeoutMs).then(function (audio) {
      return { audio: audio, source: url };
    });
  });
  if (typeof Promise.any === 'function') {
    return Promise.any(tasks);
  }
  let lastErr = null;
  for (let i = 0; i < tasks.length; i++) {
    try {
      return await tasks[i];
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Could not fetch pronunciation audio.');
}

function cachePronunciation(word, audio) {
  if (pronunciationsCache.size >= CACHE_MAX) {
    const first = pronunciationsCache.keys().next().value;
    pronunciationsCache.delete(first);
  }
  pronunciationsCache.set(word, {
    buf: audio.buf,
    contentType: audio.contentType,
    at: Date.now()
  });
}

async function resolvePronunciation(wordRaw) {
  const word = normalizeWord(wordRaw);
  if (!word) {
    const err = new Error('word is required');
    err.status = 400;
    throw err;
  }

  const cached = pronunciationsCache.get(word);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { word: word, buf: cached.buf, contentType: cached.contentType, cached: true };
  }

  // Fast path: parallel CDN attempts (usually <1s).
  try {
    const fast = await fetchFirstAudio(fastAudioUrls(word), 4500);
    cachePronunciation(word, fast.audio);
    return {
      word: word,
      buf: fast.audio.buf,
      contentType: fast.audio.contentType,
      cached: false,
      source: fast.source
    };
  } catch (e) {
    /* fall through to dictionary API */
  }

  let entries = [];
  try {
    const dictUrl = 'https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word);
    const dictRes = await fetch(dictUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; MrParkVocabPronounce/1.2)' }
    });
    if (dictRes.ok) entries = await dictRes.json();
  } catch (e) {
    /* ignore */
  }

  const dictUrls = pickAudioUrls(entries, word);
  const lastErr = null;
  try {
    const picked = await fetchFirstAudio(dictUrls, 6000);
    cachePronunciation(word, picked.audio);
    return {
      word: word,
      buf: picked.audio.buf,
      contentType: picked.audio.contentType,
      cached: false,
      source: picked.source
    };
  } catch (e) {
    const err = e || lastErr || new Error('Could not fetch pronunciation audio.');
    err.status = 502;
    throw err;
  }
}

module.exports = {
  normalizeWord,
  resolvePronunciation
};
