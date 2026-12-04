/**
 * Claude (Anthropic) chat for Virtual Mr. Park + Ask Genius.
 * Same return shape as geminiService: { ok, answer, model } / { ok:false, error }.
 */
const CLAUDE_MODEL = process.env.ANTHROPIC_MODEL || process.env.CLAUDE_MODEL || 'claude-sonnet-5';
const CLAUDE_FALLBACK_MODEL =
  process.env.ANTHROPIC_FALLBACK_MODEL || 'claude-haiku-4-5';

const CLASSROOM_SYSTEM_HINT =
  'You are a helpful assistant for an English classroom teacher (children and teens). ' +
  'Give clear, practical answers. When asked for lesson ideas, vocabulary, or explanations, ' +
  'keep them classroom-ready and age-appropriate. Be concise unless more detail is requested.';

let sdkPromise = null;

function getAiSdk() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import('ai'),
      import('@ai-sdk/anthropic')
    ]).then(function(mods) {
      return {
        generateText: mods[0].generateText,
        streamText: mods[0].streamText,
        createAnthropic: mods[1].createAnthropic
      };
    });
  }
  return sdkPromise;
}

function isClaudeConfigured() {
  return !!String(process.env.ANTHROPIC_API_KEY || '').trim();
}

function extractErrorMessage(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err.message) return String(err.message);
  if (err.cause && err.cause.message) return String(err.cause.message);
  if (err.data && err.data.error && err.data.error.message) return String(err.data.error.message);
  return String(err);
}

function sleep(ms) {
  return new Promise(function(resolve) {
    setTimeout(resolve, ms);
  });
}

function isQuotaError(errorMsg) {
  return /quota|rate limit|429|too many requests|overloaded_error/i.test(String(errorMsg || ''));
}

function isTransientClaudeError(errorMsg) {
  if (isQuotaError(errorMsg)) return false;
  return /overloaded|temporarily unavailable|503|529|UNAVAILABLE|high demand/i.test(
    String(errorMsg || '')
  );
}

let claudeCallsToday = 0;
let claudeCallsDayKey = '';

function pacificDateKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

function bumpClaudeCallCount() {
  const key = pacificDateKey();
  if (key !== claudeCallsDayKey) {
    claudeCallsDayKey = key;
    claudeCallsToday = 0;
  }
  claudeCallsToday += 1;
}

function getClaudeCallStats() {
  return { day: claudeCallsDayKey || pacificDateKey(), calls: claudeCallsToday };
}

function formatClaudeClientError(errorMsg, options) {
  const opts = options || {};
  const msg = String(errorMsg || '');
  const student = opts.audience === 'student';
  if (/overloaded|high demand|temporarily unavailable|529/i.test(msg)) {
    return student
      ? 'Oops, connection hiccup! Try typing that one more time.'
      : 'Ask Genius could not connect just now. Please try again in a moment.';
  }
  if (/authentication|invalid.*api.?key|401|unauthorized/i.test(msg)) {
    return student
      ? 'Oops, connection hiccup! Try typing that one more time.'
      : 'Ask Genius is not configured correctly (API key). Check ANTHROPIC_API_KEY on the server.';
  }
  if (/quota|rate limit|429|too many requests/i.test(msg)) {
    return student
      ? 'Oops, connection hiccup! Try typing that one more time.'
      : 'Ask Genius is busy right now. Please wait a moment and try again.';
  }
  if (/credit|billing|payment|insufficient/i.test(msg)) {
    return student
      ? 'Oops, connection hiccup! Please ask Real Mr. Park if it keeps happening.'
      : 'Claude billing/credits need attention in the Anthropic console.';
  }
  if (/timed out|timeout|AbortError/i.test(msg)) {
    return student
      ? 'Oops, connection hiccup! Try a shorter message one more time.'
      : 'Ask Genius timed out. Please try a shorter message.';
  }
  return student
    ? 'Oops, connection hiccup! Try typing that one more time.'
    : (msg || 'Could not get a response. Please try again.');
}

function buildContents(prompt, history) {
  const prior = Array.isArray(history) ? history : [];
  const contents = [];
  prior.forEach(function(msg) {
    const role = msg.role === 'assistant' || msg.role === 'model' ? 'assistant' : 'user';
    const body = String(msg.text || msg.content || '').trim();
    if (!body) return;
    contents.push({ role: role, content: body });
  });
  contents.push({ role: 'user', content: String(prompt || '').trim() });
  return contents;
}

function buildGenerateParams(apiKey, model, messages, opts) {
  const params = {
    model: null,
    system: opts.systemInstruction || CLASSROOM_SYSTEM_HINT,
    messages: messages,
    maxOutputTokens: opts.maxOutputTokens || 1200
  };
  // Claude Sonnet 5 ignores / rejects temperature — only set for models that accept it.
  if (opts.temperature != null && !/^claude-sonnet-5/i.test(String(model || ''))) {
    params.temperature = opts.temperature;
  }
  if (opts.timeoutMs > 0 && typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
    params.abortSignal = AbortSignal.timeout(opts.timeoutMs);
  }
  return getAiSdk().then(function(sdk) {
    const anthropic = sdk.createAnthropic({ apiKey: apiKey });
    params.model = anthropic(model);
    return { sdk: sdk, params: params };
  });
}

async function callClaudeOnce(apiKey, model, messages, opts) {
  bumpClaudeCallCount();
  try {
    const built = await buildGenerateParams(apiKey, model, messages, opts);
    const result = await built.sdk.generateText(built.params);
    const answer = String(result.text || '').trim();
    if (!answer) {
      return {
        ok: false,
        error: 'Claude returned an empty response.',
        transient: true
      };
    }
    return { ok: true, answer: answer, model: model, usage: result.usage || null };
  } catch (err) {
    const errMsg = extractErrorMessage(err);
    if (err && (err.name === 'AbortError' || /timed out|timeout/i.test(errMsg))) {
      return { ok: false, error: 'Claude request timed out.', status: 408 };
    }
    return {
      ok: false,
      error: errMsg,
      status: /429|529/.test(errMsg) ? 429 : undefined,
      transient: /503|529|UNAVAILABLE/i.test(errMsg) || isTransientClaudeError(errMsg)
    };
  }
}

async function askClaude(prompt, history, options) {
  const opts = options || {};
  const apiKey = String(process.env.ANTHROPIC_API_KEY || '').trim();
  const text = String(prompt || '').trim();
  if (!text) throw new Error('Enter a question.');
  if (!apiKey) {
    return { ok: false, fallbackWeb: true, error: 'Anthropic API key not configured on server.' };
  }

  const messages = buildContents(text, history);
  const models = [];
  if (opts.model) models.push(opts.model);
  if (Array.isArray(opts.fallbackModels)) {
    opts.fallbackModels.forEach(function(m) {
      if (m && models.indexOf(m) === -1) models.push(m);
    });
  }
  if (!models.length) models.push(CLAUDE_MODEL);

  let last = { ok: false, error: 'Claude API error.' };
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const callOpts = Object.assign({}, opts, { model: model });
    last = await callClaudeOnce(apiKey, model, messages, callOpts);
    if (last.ok) return last;

    const maxOverloadRetries = opts.overloadRetries || 0;
    for (let r = 0; r < maxOverloadRetries; r++) {
      const overloadHit = last.transient || isTransientClaudeError(last.error);
      if (!overloadHit) break;
      const delay = (opts.overloadRetryDelayMs || 3000) * (r + 1);
      await sleep(delay);
      last = await callClaudeOnce(apiKey, model, messages, callOpts);
      if (last.ok) return last;
    }

    const quota = isQuotaError(last.error);
    const overload = !quota && (last.transient || isTransientClaudeError(last.error));
    if (quota) {
      console.warn('[claude] quota', { model: model, error: String(last.error || '').slice(0, 240) });
      break;
    }
    const hasMoreModels = i < models.length - 1;
    if (hasMoreModels && overload) {
      const delay = opts.fallbackDelayMs != null ? opts.fallbackDelayMs : 500;
      if (delay > 0) await sleep(delay);
      continue;
    }
    if (!overload && !quota) break;
  }

  return { ok: false, error: formatClaudeClientError(last.error, opts) };
}

function teacherClaudeOptions() {
  const primary = process.env.TEACHER_CLAUDE_MODEL || CLAUDE_MODEL;
  const fallbacks = [CLAUDE_FALLBACK_MODEL].filter(function(m) {
    return m && m !== primary;
  });
  return {
    model: primary,
    fallbackModels: fallbacks,
    overloadRetries: 2,
    overloadRetryDelayMs: 3000,
    fallbackDelayMs: 500,
    timeoutMs: 45000,
    maxOutputTokens: 1200,
    temperature: 0.65,
    audience: 'teacher'
  };
}

function writeSse(res, payload) {
  res.write('data: ' + JSON.stringify(payload) + '\n\n');
}

async function streamAskClaude(res, prompt, history, options) {
  const opts = options || teacherClaudeOptions();
  const apiKey = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) {
    res.status(503).json({ ok: false, error: 'Claude is not configured.' });
    return;
  }

  const model = opts.model || CLAUDE_MODEL;
  const text = String(prompt || '').trim();
  if (!text) {
    res.status(400).json({ ok: false, error: 'prompt is required' });
    return;
  }

  try {
    const messages = buildContents(text, history);
    bumpClaudeCallCount();
    const built = await buildGenerateParams(apiKey, model, messages, opts);
    const result = built.sdk.streamText(built.params);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let full = '';
    for await (const delta of result.textStream) {
      if (!delta) continue;
      full += delta;
      writeSse(res, { text: delta });
    }

    const finalAnswer = String((await result.text) || full || '').trim();
    let extras = {};
    if (typeof opts.onComplete === 'function') {
      extras = opts.onComplete({ answer: finalAnswer, model: model }) || {};
    }
    writeSse(res, Object.assign({ done: true, answer: finalAnswer, model: model }, extras));
    res.end();
  } catch (err) {
    const errMsg = extractErrorMessage(err);
    const clientMsg = formatClaudeClientError(errMsg, opts);
    if (!res.headersSent) {
      res.status(502).json({ ok: false, error: clientMsg });
      return;
    }
    writeSse(res, { error: clientMsg, done: true });
    res.end();
  }
}

module.exports = {
  isClaudeConfigured,
  askClaude,
  streamAskClaude,
  formatClaudeClientError,
  teacherClaudeOptions,
  getClaudeCallStats,
  CLAUDE_MODEL,
  CLAUDE_FALLBACK_MODEL
};
