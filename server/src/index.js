require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { bootstrapCredentials } = require('./bootstrapCredentials');
bootstrapCredentials();

const express = require('express');
const compression = require('compression');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { PORT } = require('./config');
const apiRoutes = require('./routes');
const { verifyTeacherToken, readTeacherTokenFromRequest } = require('./teacherAuth');
const { requirePlatformAdminPage } = require('./vocabPlatformAuth');

const app = express();

function isAllowedCorsOrigin(origin) {
  if (!origin) return true;
  if (origin === 'https://script.google.com') return true;
  if (/^https:\/\/[a-z0-9-]+-script\.googleusercontent\.com$/i.test(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/i.test(origin)) return true;
  // Student portal + API on the same Railway host
  if (/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.up\.railway\.app$/i.test(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.railway\.app$/i.test(origin)) return true;
  if (/^https:\/\/(www\.)?mrpark\.online$/i.test(origin)) return true;
  if (/^https:\/\/(www\.)?saltmorning\.study$/i.test(origin)) return true;
  // Vocab Booster embed hosts (comma list, or * for any https origin).
  const embedOrigins = process.env.VOCAB_EMBED_ORIGINS;
  if (embedOrigins === '*') {
    if (/^https:\/\//i.test(origin)) return true;
  } else if (embedOrigins) {
    if (embedOrigins.split(',').map((s) => s.trim()).filter(Boolean).includes(origin)) return true;
  }
  const corsOrigins = process.env.CORS_ORIGINS;
  if (corsOrigins) {
    return corsOrigins.split(',').map(s => s.trim()).filter(Boolean).includes(origin);
  }
  return true;
}

app.use(cors({
  origin(origin, callback) {
    if (isAllowedCorsOrigin(origin)) {
      callback(null, origin || true);
    } else {
      console.warn('CORS blocked origin:', origin);
      callback(null, false);
    }
  }
}));
// Bumped to fit large teacher-uploaded vocab word-bank batches, and base64-encoded
// novel/workbook PDFs for the Lesson Plan Generator.
app.use(express.json({ limit: '35mb' }));
// SSE streams (AI chat) must flush each event, so they are never compressed.
app.use(compression({
  filter: function (req, res) {
    if (/text\/event-stream/i.test(String(res.getHeader('Content-Type') || ''))) return false;
    // Pictures, music, and video are already compressed. Gzipping them pegs the one Node process.
    if (/\.(?:webp|png|jpe?g|gif|mp4|m4a|mp3|ogg|woff2?|wasm)$/i.test(req.path || '')) return false;
    return compression.filter(req, res);
  }
}));

const publicDir = path.join(__dirname, '..', 'public');

/** Long-cache hashed/static vendor assets; no-store for HTML/SW so deploys apply quickly. */
function setStaticCacheHeaders(res, filePath) {
  const rel = path.relative(publicDir, filePath).replace(/\\/g, '/');
  const base = path.basename(rel);
  const ext = path.extname(rel).toLowerCase();

  if (ext === '.html' || base === 'sw.js' || base === 'manifest.webmanifest' || base === 'offline.html') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return;
  }

  // Fingerprinted filenames only: long immutable cache. Plain /js/*.js names change in place.
  if (/\.[a-f0-9]{8,}\.(?:js|css|mjs)$/i.test(base) || /\.(?:png|jpg|jpeg|gif|webp|svg|ico|woff2?|wasm)$/i.test(ext)) {
    if (/^(js|css|assets)\//.test(rel) || /^(favicon|icon-|apple-touch|snail-mascot)/.test(base)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return;
    }
  }

  if (/^(js|css)\//.test(rel)) {
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    return;
  }

  // Game art / sounds: fresh for a day, then shown instantly from cache while the browser re-checks in the background.
  if (/^(img|audio|video)\//.test(rel)) {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=2592000');
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=3600');
}

app.use(express.static(publicDir, {
  etag: true,
  lastModified: true,
  setHeaders: setStaticCacheHeaders
}));

app.use('/api', apiRoutes);

app.get('/student', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'Student.html'));
});

app.get('/magic', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'MagicAcademy.html'));
});

function brooksTeacherBootScript() {
  return '<script id="brooks-page-boot">(function(){' +
    'window.TEACHER_PERSONA="brooks";' +
    'function person(){return "Ms. Brooks";}' +
    'function rewrite(v){return String(v==null?"":v).replace(/Mr\\. Park\'s/g,"Ms. Brooks\'s").replace(/Mr\\.Park\'s/g,"Ms. Brooks\'s").replace(/Mr\\. Park/g,"Ms. Brooks").replace(/Mr\\.Park/g,"Ms. Brooks");}' +
    'function brandNode(node){if(!node)return;if(node.nodeType===3){var n=rewrite(node.nodeValue);if(n!==node.nodeValue)node.nodeValue=n;return;}if(node.nodeType!==1||node.tagName==="SCRIPT"||node.tagName==="STYLE")return;["title","placeholder","aria-label"].forEach(function(a){if(!node.hasAttribute||!node.hasAttribute(a))return;var c=node.getAttribute(a),x=rewrite(c);if(x!==c)node.setAttribute(a,x);});for(var i=0;i<node.childNodes.length;i++)brandNode(node.childNodes[i]);}' +
    'function apply(){document.documentElement.classList.add("teacher-brooks");if(document.body)document.body.classList.add("teacher-brooks");document.title="Ms. Brooks\'s Class Attendance & Dollars";var apple=document.querySelector(\'meta[name="apple-mobile-web-app-title"]\');if(apple)apple.setAttribute("content","Ms. Brooks\'s Class");var h1=document.querySelector(".app-hero h1");if(h1)h1.textContent="Ms. Brooks\'s Class";var sub=document.querySelector(".app-hero .app-subtitle");if(sub)sub.textContent="Bright minds. Bold days.";var mt=document.querySelector(".teacher-mobile-header-title");if(mt)mt.textContent="Ms. Brooks Admin";document.querySelectorAll(\'[data-online-class-entry],#adminManageClassesBtn,#manageClassesBtn,[data-trigger-click="manageClassesBtn"]\').forEach(function(el){el.classList.add("d-none");});if(document.body)brandNode(document.body);}' +
    'var classPicked=false;' +
    'function selectOnlyClass(){if(classPicked)return;var box=document.getElementById("classButtonGroup");if(!box)return;var buttons=box.querySelectorAll(".class-btn");if(buttons.length!==1)return;classPicked=true;if(!buttons[0].classList.contains("is-active"))buttons[0].click();}' +
    'function boot(){apply();selectOnlyClass();if(window.__brooksBrandObserver||!document.body)return;var busy=false;var obs=new MutationObserver(function(recs){if(busy)return;busy=true;obs.disconnect();try{recs.forEach(function(rec){for(var i=0;i<rec.addedNodes.length;i++)brandNode(rec.addedNodes[i]);});selectOnlyClass();}finally{busy=false;if(document.body)obs.observe(document.body,{subtree:true,childList:true});}});window.__brooksBrandObserver=obs;obs.observe(document.body,{subtree:true,childList:true});}' +
    'if(typeof getToolPageUrl==="function"&&!getToolPageUrl.__brooks){var origTool=getToolPageUrl;window.getToolPageUrl=function(tool,params){var url=origTool(tool,params);if(String(url).indexOf("host=brooks")>=0)return url;return url+(url.indexOf("?")>=0?"&":"?")+"host=brooks";};window.getToolPageUrl.__brooks=true;}' +
    'if(typeof getPickStudentPool==="function"&&!getPickStudentPool.__brooks){var origPick=getPickStudentPool;window.getPickStudentPool=function(){return origPick().map(function(s){if(s&&(s.id==="__mr_park__"||s.name==="Mr. Park"))return Object.assign({},s,{name:person()});return s;});};window.getPickStudentPool.__brooks=true;}' +
    'if(typeof createStampMarkEl==="function"&&!createStampMarkEl.__brooks){var origStamp=createStampMarkEl;window.createStampMarkEl=function(){var el=origStamp.apply(this,arguments);if(el){var lines=el.querySelectorAll(".stamp-mark-line1");for(var i=0;i<lines.length;i++)lines[i].textContent=person();}return el;};window.createStampMarkEl.__brooks=true;}' +
    'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();' +
    '})();</script>';
}

function sendTeacherApp(req, res) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  const filePath = path.join(publicDir, 'Teacher.html');
  if (req.path !== '/brooks') {
    res.sendFile(filePath);
    return;
  }
  res.set('X-Teacher-Page', 'brooks');
  fs.readFile(filePath, 'utf8', function(err, html) {
    if (err) return res.status(500).send('Teacher page unavailable');
    if (html.indexOf('brooks-theme.css') < 0) {
      html = html.replace('</head>',
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700&family=Manrope:wght@500;600;700;800&display=swap">' +
        '<link rel="stylesheet" href="/css/brooks-theme.css"></head>');
    }
    if (html.indexOf('teacher-brooks') < 0) {
      html = html.replace('<body>', '<body class="teacher-brooks">');
    }
    if (html.indexOf('id="brooks-page-boot"') < 0) {
      html = html.replace('</body>', brooksTeacherBootScript() + '</body>');
    }
    res.type('html').send(html);
  });
}

function brooksRouletteHtml(html) {
  let out = String(html || '');
  out = out.replace(
    "const MR_PARK_LABEL = _rouletteParams.get('host') === 'brooks' ? 'Ms. Brooks' : 'Mr. Park';",
    "const MR_PARK_LABEL = 'Ms. Brooks';"
  );
  out = out.replace("const MR_PARK_LABEL = 'Mr. Park';", "const MR_PARK_LABEL = 'Ms. Brooks';");
  if (out.indexOf("e.id === 'mr_park'") < 0 && out.indexOf("id === 'mr_park'") < 0) {
    out = out.replace(
      "label: String(e.label || '').trim() || '—'",
      "label: (e.id === 'mr_park' ? MR_PARK_LABEL : (String(e.label || '').trim() || '—'))"
    );
  }
  out = out.replace(
    "return 'mrpark_roulette_wheel_v1_' + id;",
    "return 'mrpark_roulette_wheel_v1_' + id + '_brooks';"
  );
  return out;
}

function redirectTeacherLogin(req, res) {
  const next = encodeURIComponent(req.originalUrl || '/class');
  res.redirect('/teacher-login?next=' + next);
}

function requireTeacherPage(req, res, next) {
  const token = readTeacherTokenFromRequest(req);
  if (verifyTeacherToken(token)) return next();
  return redirectTeacherLogin(req, res);
}

function requireMrParkPage(req, res, next) {
  const session = verifyTeacherToken(readTeacherTokenFromRequest(req));
  if (!session) return redirectTeacherLogin(req, res);
  if (session.persona === 'brooks') return res.redirect('/brooks');
  return next();
}

function requireBrooksPage(req, res, next) {
  const session = verifyTeacherToken(readTeacherTokenFromRequest(req));
  if (!session) return redirectTeacherLogin(req, res);
  if (session.persona !== 'brooks') return res.redirect('/class');
  return next();
}

app.get('/teacher-login', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'TeacherLogin.html'));
});

app.get('/vocab-admin-login', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'VocabPlatformAdminLogin.html'));
});

app.get('/vocab-admin', requirePlatformAdminPage, (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'VocabPlatformAdmin.html'));
});

app.get('/class', requireMrParkPage, sendTeacherApp);

app.get('/teacher', requireMrParkPage, sendTeacherApp);

app.get('/brooks', requireBrooksPage, sendTeacherApp);

const TOOL_PAGES = {
  timer: 'timer.html',
  dice: 'dice.html',
  roulette: 'roulette.html',
  luckydraw: 'luckydraw.html',
  unluckydraw: 'unluckydraw.html',
  tntdice: 'tntdice.html',
  vocabtest: 'vocabtest.html',
  bookhomework: 'bookhomework.html',
  cerhomework: 'cerhomework.html'
};

app.get('/tools/:tool', requireTeacherPage, (req, res) => {
  const file = TOOL_PAGES[String(req.params.tool || '').toLowerCase()];
  if (!file) return res.status(404).send('Tool not found');
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  const filePath = path.join(publicDir, 'tools', file);
  const session = verifyTeacherToken(readTeacherTokenFromRequest(req));
  const brooksWheel = file === 'roulette.html' && session && session.persona === 'brooks';
  if (!brooksWheel) {
    res.sendFile(filePath);
    return;
  }
  fs.readFile(filePath, 'utf8', function(err, html) {
    if (err) return res.status(500).send('Tool unavailable');
    res.type('html').send(brooksRouletteHtml(html));
  });
});

app.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'Home.html'));
});

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
  console.warn('Warning: set GOOGLE_APPLICATION_CREDENTIALS or GOOGLE_SERVICE_ACCOUNT_JSON');
}
if (process.env.CLASSROOM_ON_NODE === 'true' && !process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
  console.warn('CLASSROOM_ON_NODE=true but GOOGLE_OAUTH_REFRESH_TOKEN missing. Run: npm run oauth-setup');
}

const http = require('http');
const { initRealtime } = require('./realtime');

const server = http.createServer(app);
initRealtime(server);

process.on('unhandledRejection', function (reason) {
  require('./gameErrorLog').record('unhandledRejection', reason);
});
process.on('uncaughtException', function (e) {
  require('./gameErrorLog').record('uncaughtException', e);
});

let shuttingDown = false;
process.on('SIGTERM', function () {
  if (shuttingDown) return;
  shuttingDown = true;
  const done = function () { process.exit(0); };
  setTimeout(done, 4000).unref();
  const rt = require('./gameRealtime');
  rt.announceRestart();
  rt.flushSessions().catch(function () {}).then(done);
});

server.listen(PORT, () => {
  console.log('Mr.Park Class API listening on http://localhost:' + PORT);
  const { isSupabaseEnabled } = require('./supabaseClient');
  console.log('[messages] storage =', isSupabaseEnabled() ? 'supabase' : 'google-sheets-legacy');
  if (isSupabaseEnabled()) {
    setImmediate(function() {
      const { warmSheetPortalLoginCache, canReadSheetPortalLogins } = require('./studentPasswordSync');
      const { getSupabase } = require('./supabaseClient');
      const { queryStudents } = require('./supabaseStudentColumns');
      const { reconcileSheetMessagesToSupabase } = require('./messageService');
      (async function() {
        try {
          const tasks = [queryStudents(getSupabase(), { orderBy: 'name' })];
          if (await canReadSheetPortalLogins()) {
            tasks.push(warmSheetPortalLoginCache());
          }
          await Promise.all(tasks);
          console.log('Portal caches warmed');
        } catch (e) {
          console.warn('Portal warmup:', e.message || e);
        }
        try {
          const result = await reconcileSheetMessagesToSupabase({ hours: 72 });
          if (result && result.upserted) {
            console.warn('[messages] boot reconcile upserted', result.upserted);
          } else {
            console.log('[messages] boot reconcile ok', result);
          }
        } catch (e) {
          console.warn('[messages] boot reconcile failed:', e.message || e);
        }
        try {
          const { ensureVocabBotEntities } = require('./vocabMessengerNotify');
          await ensureVocabBotEntities();
        } catch (e) {
          console.warn('[vocab-bot] ensure failed:', e.message || e);
        }
        try {
          const { resumePendingJobs } = require('./vocabWordGenService');
          await resumePendingJobs();
        } catch (e) {
          console.warn('[vocab-gen] resume-on-boot failed:', e.message || e);
        }
        try {
          const { startVocabDecayScheduler, startSkillDemoteScheduler } = require('./vocabPromotionService');
          startVocabDecayScheduler();
          startSkillDemoteScheduler();
        } catch (e) {
          console.warn('[vocab-decay] scheduler failed to start:', e.message || e);
        }
        try {
          require('./luckyDrawService').startMarketDayTicketSellScheduler();
        } catch (e) {
          console.warn('[market-day-sell] scheduler failed to start:', e.message || e);
        }
        try {
          require('./vocabEngagementService').startWeeklyLeagueScheduler();
        } catch (e) {
          console.warn('[weekly-league] scheduler failed to start:', e.message || e);
        }
        try {
          require('./homeworkService').startUncheckedHomeworkScheduler();
        } catch (e) {
          console.warn('[homework-autocheck] scheduler failed to start:', e.message || e);
        }
        const { cleanupExpiredAttachments } = require('./supabaseMessageService');
        const runAttachmentCleanup = function() {
          cleanupExpiredAttachments().then(function(result) {
            if (result && result.removed) console.log('[messages] expired attachments removed', result.removed);
          }).catch(function(e) {
            console.warn('[messages] attachment cleanup failed:', e.message || e);
          });
        };
        runAttachmentCleanup();
        setInterval(runAttachmentCleanup, 6 * 60 * 60 * 1000);
        setInterval(function() {
          reconcileSheetMessagesToSupabase({ hours: 6 }).then(function(result) {
            if (result && result.upserted) {
              console.warn('[messages] periodic reconcile upserted', result.upserted);
            }
          }).catch(function(e) {
            console.warn('[messages] periodic reconcile failed:', e.message || e);
          });
        }, 5 * 60 * 1000);
      })();
    });
  }
});

module.exports = app;
