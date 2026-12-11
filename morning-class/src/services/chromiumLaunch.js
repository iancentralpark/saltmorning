'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const LOCAL_BROWSERS = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium'
];

function isUsableBrowser(candidate) {
  try {
    if (!candidate || !fs.existsSync(candidate)) return false;
    let real = candidate;
    try { real = fs.realpathSync(candidate); } catch (e) { /* keep */ }
    if (String(real).includes('/snap/')) return false;
    const st = fs.statSync(candidate);
    // Ubuntu's chromium-browser transitional package is a tiny snap wrapper script.
    if (st.size > 0 && st.size < 200000) {
      const head = fs.readFileSync(candidate, 'utf8').slice(0, 800);
      if (/snap/i.test(head) && /chromium/i.test(head)) return false;
    }
    return true;
  } catch (e) {
    return false;
  }
}

function localBrowserPath() {
  return LOCAL_BROWSERS.filter(Boolean).find(isUsableBrowser) || '';
}

function libDir() {
  return path.join(os.tmpdir(), 'al2023', 'lib');
}

/**
 * @sparticuz/chromium is built for Amazon Linux 2023. It only unpacks
 * libnspr4.so and the rest of that lib set on Lambda and Vercel. Railway
 * is Debian, so prefer an apt Chromium when present. The bundled binary
 * remains a fallback with AL2023 libs forced onto LD_LIBRARY_PATH.
 */
function markAmazonLinuxCompatible() {
  if (
    process.env.AWS_EXECUTION_ENV
    || process.env.AWS_LAMBDA_JS_RUNTIME
    || process.env.VERCEL
  ) return;
  process.env.AWS_EXECUTION_ENV = 'AWS_Lambda_nodejs20.x';
}

function preferBundledLibs() {
  const dir = libDir();
  const current = process.env.LD_LIBRARY_PATH || '';
  const parts = current.split(':').filter(Boolean);
  if (parts[0] === dir) return;
  process.env.LD_LIBRARY_PATH = [dir].concat(parts.filter((part) => part !== dir)).join(':');
}

async function ensureServerChromium(chromium) {
  markAmazonLinuxCompatible();
  preferBundledLibs();
  const nspr = path.join(libDir(), 'libnspr4.so');
  if (!fs.existsSync(nspr)) {
    const bin = path.join(os.tmpdir(), 'chromium');
    if (fs.existsSync(bin)) fs.rmSync(bin, { force: true });
  }
  const executablePath = await chromium.executablePath();
  preferBundledLibs();
  if (!fs.existsSync(nspr)) {
    const err = new Error('Chromium libraries did not unpack (libnspr4.so missing).');
    err.statusCode = 503;
    throw err;
  }
  return executablePath;
}

function isTargetClosed(err) {
  const msg = String((err && err.message) || err || '');
  return /target closed|session closed|browser has disconnected|protocol error/i.test(msg);
}

async function launchChromium(options) {
  options = options || {};
  let puppeteer;
  try {
    puppeteer = require('puppeteer-core');
  } catch (e) {
    const err = new Error('PDF 엔진이 없습니다. HTML을 연 뒤 브라우저 인쇄로 저장하세요.');
    err.statusCode = 503;
    throw err;
  }
  const local = options.skipLocal ? '' : localBrowserPath();
  const extraArgs = Array.isArray(options.args) ? options.args : [];
  if (local) {
    return puppeteer.launch({
      executablePath: local,
      headless: 'new',
      defaultViewport: options.defaultViewport,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--font-render-hinting=none',
        '--disable-gpu'
      ].concat(extraArgs)
    });
  }
  let chromium;
  try {
    chromium = require('@sparticuz/chromium');
  } catch (e) {
    const err = new Error('PDF 엔진이 없습니다. HTML을 연 뒤 브라우저 인쇄로 저장하세요.');
    err.statusCode = 503;
    throw err;
  }
  try {
    chromium.setGraphicsMode = false;
  } catch (e) { /* older builds */ }
  const executablePath = await ensureServerChromium(chromium);
  const headless = 'shell';
  const args = typeof puppeteer.defaultArgs === 'function'
    ? puppeteer.defaultArgs({ args: (chromium.args || []).concat(extraArgs), headless })
    : (chromium.args || []).concat(extraArgs);
  return puppeteer.launch({
    args,
    defaultViewport: options.defaultViewport || chromium.defaultViewport,
    executablePath,
    headless
  });
}

module.exports = {
  launchChromium,
  ensureServerChromium,
  libDir,
  isTargetClosed,
  localBrowserPath
};
