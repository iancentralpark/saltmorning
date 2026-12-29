require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { bootstrapCredentials } = require('./bootstrapCredentials');
bootstrapCredentials();

const http = require('http');
const express = require('express');
const cors = require('cors');
const path = require('path');
const { ensureOpsDbStarted } = require('./db/boot');
const { PORT } = require('./config');
const apiRoutes = require('./routes');
const { initRealtime } = require('./realtime');
const { ensureBellScheduleSheet } = require('./services/bellScheduleService');
const { ensureRequirementsSheet } = require('./services/timetableRequirementsService');
const { ensureTimetableSheet } = require('./services/timetableService');

const app = express();
// Deployed behind Railway's reverse proxy — trust the first hop so
// req.ip reflects the real client (needed for IP-based rate limiting).
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '1mb' }));
express.static.mime.define({ 'application/manifest+json': ['webmanifest'] });

// Legacy signature URLs → durable API (old cards pointed at ephemeral /uploads/)
app.get('/uploads/signatures/:file', (req, res) => {
  const file = String(req.params.file || '');
  const id = file.replace(/\.[^.]+$/, '');
  if (!id) return res.status(404).end();
  res.redirect(302, '/api/signatures/' + encodeURIComponent(id));
});

// Vocab + Reading Booster UI is owned by the Mr.Park engine: relay its live build so
// every Mr.Park update shows here too (Mr.Park serves /js and /css with a 5-min cache).
const VOCAB_UI_ASSETS = /^\/(js\/vocab-learn\.js|js\/vocab-mock-data\.js|css\/vocab-learn\.css|img\/(oli|livi)[a-z-]*\.png|img\/badges\/[a-z0-9_-]+\.webp)$/i;
app.get(VOCAB_UI_ASSETS, (req, res, next) => {
  const origin = require('./services/vocabEngineProxy').engineOrigin();
  if (!origin) return next();
  const qi = req.originalUrl.indexOf('?');
  res.redirect(302, origin + req.path + (qi >= 0 ? req.originalUrl.slice(qi) : ''));
});

const { uploadsRoot, isCustomUploadsRoot } = require('./uploadsPath');
if (isCustomUploadsRoot()) {
  // Volume or UPLOADS_ROOT outside public/ — still serve at /uploads/*
  app.use('/uploads', express.static(uploadsRoot(), { maxAge: '7d', etag: true }));
}

app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: '7d',
  etag: true,
  setHeaders(res, filePath) {
    if (/\.html$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
    // The lecture player is loaded by a versioned script tag. A 7-day cache on
    // the old URL kept the presenter listing blank answers under the table.
    if (/\/tools\/textbook-(?:board|studio)\.js$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
    if (/student-debrief\.html$/i.test(filePath)) {
      const { FRAME_ANCESTORS } = require('./services/debriefLaunchService');
      res.setHeader('Content-Security-Policy', 'frame-ancestors ' + FRAME_ANCESTORS);
    }
  }
}));

app.use('/api', apiRoutes);

app.get('/student', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'student.html'));
});

app.get('/parent', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'parent.html'));
});

app.get('/teacher', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'teacher.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'admin.html'));
});

app.get('/tools/jeopardy', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'jeopardy.html'));
});

app.get('/tools/item-bank', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'item-bank.html'));
});

app.get('/tools/vocabtest', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'vocabtest.html'));
});

app.get('/tools/grammar-clinic', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'grammar-clinic.html'));
});

app.use('/vendor/katex', express.static(path.join(__dirname, '..', 'node_modules', 'katex', 'dist')));

app.get('/tools/math-workbook', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'math-workbook.html'));
});

app.get('/tools/sat-bank', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'sat-bank.html'));
});

app.get(['/tools/syntax-lab', '/admin/syntax/workbook'], (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'syntax-lab.html'));
});

app.get('/tools/sat-tests', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'sat-tests.html'));
});

app.get('/tools/bible-slides', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'bible-slides.html'));
});

app.get('/tools/novel-study', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'novel-study.html'));
});

app.get('/tools/debrief-books', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'debrief-books.html'));
});

app.get('/tools/novel-project', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'novel-project.html'));
});

app.get('/tools/lms-lessons', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'lms-lessons.html'));
});

app.get('/essay/write', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'essay-write.html'));
});

app.get('/essay/review', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'essay-review.html'));
});

app.get('/tools/essay-markup', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, '..', 'public', 'tools', 'essay-markup.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.get('/debrief/launch', async (req, res) => {
  const debriefLaunch = require('./services/debriefLaunchService');
  res.setHeader('Content-Security-Policy', 'frame-ancestors ' + debriefLaunch.FRAME_ANCESTORS);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  try {
    const result = await debriefLaunch.openLaunch(String(req.query.ticket || ''));
    res.status(result.status).type('html').send(result.html);
  } catch (e) {
    console.error('GET /debrief/launch', e && e.message ? e.message : e);
    res.status(500).type('html').send(debriefLaunch.messagePage('Could not open Oral Debrief.'));
  }
});

const server = http.createServer(app);
initRealtime(server);
ensureOpsDbStarted()
  .then(() => require('./services/sat/satImportService').resumeOnBoot())
  .then(() => require('./services/sat/satSyntaxLabService').sweepInterrupted())
  .then(() => require('./services/grammarTextbook/service').upgradeVolumeOnBoot(1))
  .catch((e) => console.warn('Startup resume:', e.message));

server.listen(PORT, () => {
  console.log('Salt Morning Class listening on http://localhost:' + PORT);
  Promise.all([
    ensureTimetableSheet(),
    ensureBellScheduleSheet(),
    ensureRequirementsSheet()
  ]).catch((e) => console.warn('Timetable sheet init:', e.message));

  // Seed Principal + Head Teacher accounts when Sheets credentials are available.
  try {
    const { ensureLeadershipAccounts } = require('./services/adminService');
    const {
      processDueScheduledShares
    } = require('./services/reportCardWorkflowService');
    const { shareReportCardWithParents } = require('./services/reportCardService');

    ensureLeadershipAccounts()
      .then((r) => console.log('Leadership accounts ready:', r.principalId, r.headId))
      .catch((e) => console.warn('Leadership account seed:', e.message));

    const runDueShares = async () => {
      try {
        await processDueScheduledShares(async (w) => {
          await shareReportCardWithParents('system', w.classId, w.studentId, w.term, {
            bypassAccess: true,
            scheduledShareAt: ''
          });
        });
      } catch (e) {
        console.warn('Scheduled report-card share tick:', e.message);
      }
    };
    setInterval(runDueShares, 5 * 60 * 1000);
    setTimeout(runDueShares, 15000);
  } catch (e) {
    console.warn('Report-card workflow boot:', e.message);
  }
});

module.exports = app;
