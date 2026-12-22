#!/usr/bin/env node
/**
 * Railway startCommand gate for mrpark.online.
 *
 * Stale `railway up` snapshots from agent VMs have wiped CER / Teacher tools
 * before. This script refuses to boot unless the deploy includes the minimum
 * feature surface + portalBuild. Missing this file also fails startCommand,
 * so old uploads without the guard cannot replace a healthy deploy.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIN_PORTAL_BUILD = '2026-12-16.1';

function fail(msg) {
  console.error(`[assert-fresh-deploy] REFUSING BOOT: ${msg}`);
  process.exit(1);
}

function parseBuild(s) {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})\.(\d+)$/);
  if (!m) return null;
  return {
    y: Number(m[1]),
    mo: Number(m[2]),
    d: Number(m[3]),
    n: Number(m[4]),
    raw: m[0],
  };
}

function cmpBuild(a, b) {
  if (a.y !== b.y) return a.y - b.y;
  if (a.mo !== b.mo) return a.mo - b.mo;
  if (a.d !== b.d) return a.d - b.d;
  return a.n - b.n;
}

const routesPath = path.join(ROOT, 'src', 'routes.js');
if (!fs.existsSync(routesPath)) fail('missing src/routes.js');

const routes = fs.readFileSync(routesPath, 'utf8');
const buildMatch = routes.match(/portalBuild:\s*['"]([^'"]+)['"]/);
if (!buildMatch) fail('portalBuild not found in src/routes.js');

const got = parseBuild(buildMatch[1]);
const min = parseBuild(MIN_PORTAL_BUILD);
if (!got) fail(`unparseable portalBuild: ${buildMatch[1]}`);
if (cmpBuild(got, min) < 0) {
  fail(`portalBuild ${got.raw} is older than required ${min.raw} (stale snapshot?)`);
}

const requiredFiles = [
  'src/cerHomeworkService.js',
  'src/homeworkNotify.js',
  'src/oralDebriefBridge.js',
  'public/Teacher.html',
  'public/Student.html',
  'public/tools/cerhomework.html',
  'scripts/assert-fresh-deploy.js',
];
for (const rel of requiredFiles) {
  if (!fs.existsSync(path.join(ROOT, rel))) fail(`missing required file: ${rel}`);
}

const teacher = fs.readFileSync(path.join(ROOT, 'public', 'Teacher.html'), 'utf8');
for (const needle of [
  'cerHomeworkBtn',
  'adminOpenCerHomeworkBtn',
  'openCerHomeworkWindow',
  'dollarLogTabBalancesBtn',
  'setDollarLogTab',
]) {
  if (!teacher.includes(needle)) {
    fail(`Teacher.html missing expected marker: ${needle}`);
  }
}

if (!routes.includes('cerHomeworkService')) {
  fail('routes.js does not wire cerHomeworkService');
}

// A SPECIES entry without its pictures boots, then rooms crash or eggs 404.
// GitHub deploys of main replace CLI uploads, so every pet in SPECIES must ship in the repo.
const petSrc = fs.readFileSync(path.join(ROOT, 'src', 'gamePetService.js'), 'utf8');
const speciesBlock = petSrc.match(/const SPECIES = \{([\s\S]*?)\n\};/);
if (!speciesBlock) fail('SPECIES table not found in src/gamePetService.js');
const speciesIds = [...speciesBlock[1].matchAll(/^\s*([a-z0-9_]+):/gm)].map(function (m) { return m[1]; });
if (!speciesIds.length) fail('SPECIES table is empty');
const petDir = path.join(ROOT, 'public', 'img', 'magic', 'pet', 'evo');
for (const id of speciesIds) {
  const needed = ['egg_' + id + '.webp', id + '_5.webp', id + '_5_walk.webp', id + '_5_idle.webp'];
  for (let stage = 1; stage <= 4; stage++) {
    needed.push(id + '_' + stage + '.webp', id + '_' + stage + '_walk.webp');
  }
  for (const file of needed) {
    if (!fs.existsSync(path.join(petDir, file))) fail('missing pet image: public/img/magic/pet/evo/' + file);
  }
}

console.log(
  `[assert-fresh-deploy] ok portalBuild=${got.raw} (min=${min.raw}) CER+notify surface present`
);
