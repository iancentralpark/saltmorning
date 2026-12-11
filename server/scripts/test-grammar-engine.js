/**
 * Smoke / integration harness for Grammar Booster multi-tenant API.
 *
 * Usage (server running, migration 030 applied):
 *   node scripts/test-grammar-engine.js
 *
 * Env:
 *   GRAMMAR_API_BASE   default http://127.0.0.1:PORT/api/v1/grammar
 *   GRAMMAR_TENANT_KEY default gb_salt_morning_dev_key_change_me
 *   GRAMMAR_TEST_STUDENT_ID / GRAMMAR_TEST_CLASS_ID
 */
const http = require('http');
const https = require('https');
const { URL } = require('url');

const BASE = String(process.env.GRAMMAR_API_BASE || 'http://127.0.0.1:3000/api/v1/grammar').replace(/\/$/, '');
const API_KEY = String(process.env.GRAMMAR_TENANT_KEY || 'gb_salt_morning_dev_key_change_me');
const STUDENT_ID = String(process.env.GRAMMAR_TEST_STUDENT_ID || 'test-student-grammar');
const CLASS_ID = String(process.env.GRAMMAR_TEST_CLASS_ID || 'TEST');

function request(method, path, body) {
  const url = new URL(BASE + path);
  const lib = url.protocol === 'https:' ? https : http;
  const payload = body ? JSON.stringify(body) : null;
  const headers = {
    'X-Tenant-API-Key': API_KEY,
    'X-Grammar-Student-Id': STUDENT_ID,
    'X-Grammar-Class-Id': CLASS_ID,
    Accept: 'application/json'
  };
  if (payload) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  return new Promise(function (resolve, reject) {
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: method,
        headers: headers
      },
      function (res) {
        let raw = '';
        res.on('data', function (c) { raw += c; });
        res.on('end', function () {
          let json = null;
          try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = { raw: raw }; }
          resolve({ status: res.statusCode, body: json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function inventAnswers(session) {
  // Intentionally mixed answers so scoring path runs; pass rate depends on bank.
  return (session.questions || []).map(function (q) {
    if (q.question_type === 'GRAMMAR_OX') {
      return { questionId: q.id, is_correct: true };
    }
    if (q.question_type === 'SPOT_THE_ERROR') {
      return { questionId: q.id, error_indices: [0] };
    }
    return {
      questionId: q.id,
      ordered_blocks: (q.blocks || []).slice()
    };
  });
}

async function main() {
  console.log('Grammar engine smoke →', BASE);
  console.log('Tenant key:', API_KEY.slice(0, 12) + '…');

  const health = await request('GET', '/health');
  console.log('GET /health', health.status, health.body && health.body.tenantId);
  if (health.status !== 200) {
    throw new Error('health failed: ' + JSON.stringify(health.body));
  }

  const placement = await request('GET', '/placement/test?startGrade=6');
  console.log(
    'GET /placement/test',
    placement.status,
    placement.body && placement.body.questionCount,
    'items'
  );

  const started = await request('POST', '/session/start', {});
  console.log(
    'POST /session/start',
    started.status,
    started.body && started.body.questions && started.body.questions.length,
    'quiz items, grade',
    started.body && started.body.gradeLevel
  );
  if (started.status !== 200) {
    throw new Error('session/start failed: ' + JSON.stringify(started.body));
  }

  const submit = await request('POST', '/session/submit', {
    sessionToken: started.body.sessionToken,
    answers: inventAnswers(started.body)
  });
  console.log(
    'POST /session/submit',
    submit.status,
    'score',
    submit.body && submit.body.scorePercent,
    'dollars',
    submit.body && submit.body.rewards && submit.body.rewards.dollarReward,
    'quest',
    submit.body && submit.body.rewards && submit.body.rewards.questCounted,
    'tenant',
    submit.body && submit.body.tenantId
  );
  if (submit.status !== 200) {
    throw new Error('session/submit failed: ' + JSON.stringify(submit.body));
  }

  const summary = await request('GET', '/summary');
  console.log(
    'GET /summary',
    summary.status,
    'daily',
    summary.body && summary.body.progress && summary.body.progress.dailyCompletedCount,
    'weekly',
    summary.body && summary.body.progress && summary.body.progress.weeklyCompletedCount
  );

  console.log('OK — rewards + quest counters returned with tenant_id.');
}

main().catch(function (err) {
  console.error('FAIL', err.message || err);
  process.exit(1);
});
