#!/usr/bin/env node
// Firebase predeploy guard (MyProbateCA). Runs before every deploy of the target it is attached to in firebase.json.
// Refuses (exit 1) when:
//   1. the project is not probate-california, or
//   2. mode "functions": the deploy does not name every function (`--only functions:<name>,functions:<name>`).
//      A bare `firebase deploy`, `--only functions` or `--only functions:` would delete or overwrite functions.
//   3. mode "none": this folder must never deploy this target at all.
//   4. mode "rules" (list B6 row OTH-104, 11/22/2026): firestore.rules or storage.rules in this folder is not, byte
//      for byte, the file on main of the main site repository at GitHub (origin main, fetched at that moment). The
//      guard also refuses whenever it cannot make that check: this folder is not a git checkout of its own, origin
//      is not the main site repository, or origin cannot be read. There is no switch to turn this off, for tests or
//      otherwise. So rules reach live only after they are on main: push first, then deploy. A put-back of rules is
//      made the same way: a revert commit on main first, then the deploy from a folder at main.
// The firebase command line is read from the parent processes (the CLI does not pass --only to hooks).
// If it cannot be found, the guard refuses (fails closed).
// Usage in firebase.json:  "predeploy": ["node \"$PROJECT_DIR/scripts/firebase-deploy-guard.cjs\" functions"]
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const EXPECTED_PROJECT = 'probate-california';
const mode = process.argv[2] || 'rules';
const fail = (msg) => { console.error(`\n*** DEPLOY REFUSED by scripts/firebase-deploy-guard.cjs: ${msg}\n`); process.exit(1); };

if (mode === 'none') fail('this folder must never deploy this target. Cloud Functions deploy only from the myprobateca-portal repo; rules only from probate-california.');

const project = process.env.GCLOUD_PROJECT || '';
if (project !== EXPECTED_PROJECT) fail(`project is "${project || '(unknown)'}", expected "${EXPECTED_PROJECT}". Use --project ${EXPECTED_PROJECT}.`);

function firebaseCommandLine() {
  let pid = process.ppid;
  for (let i = 0; i < 12 && pid > 1; i++) {
    let out = '';
    try { out = execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' }).trim(); } catch { return null; }
    const m = out.match(/^(\d+)\s+(.*)$/s);
    if (!m) return null;
    const cmd = m[2];
    if (!cmd.includes('firebase-deploy-guard') && /(^|[\/\s])firebase(\.js)?\s/.test(cmd) && /\sdeploy(\s|$)/.test(cmd)) return cmd;
    pid = Number(m[1]);
  }
  return null;
}

if (mode === 'functions') {
  const cmd = firebaseCommandLine();
  if (!cmd) fail('could not read the firebase command line to check --only. Deploy functions by name: firebase deploy --only functions:<name>,functions:<name> --project probate-california');
  const m = cmd.match(/--only(?:=|\s+)(\S+)/);
  if (!m) fail('functions deploy without --only. Name every function: --only functions:<name>,functions:<name>');
  const targets = m[1].replace(/^["']|["']$/g, '').split(',');
  const fnTargets = targets.filter(t => t === 'functions' || t.startsWith('functions:'));
  if (!fnTargets.length) fail('functions predeploy ran but --only names no functions.');
  const bad = fnTargets.filter(t => !/^functions:[A-Za-z0-9_-]+$/.test(t));
  if (bad.length) fail(`every function must be named; refused target(s): ${bad.join(', ')}`);
  console.log(`deploy guard OK: project ${project}, ${fnTargets.length} named function(s)`);
} else {
  const main = rulesEqualOriginMain();
  console.log(`deploy guard OK: project ${project}, firestore.rules and storage.rules equal origin main ${main}`);
}

// Mode "rules": both rules files must equal those on origin main of the main site repository. Refuses on any doubt.
function rulesEqualOriginMain() {
  const ROOT = path.resolve(__dirname, '..');
  const RULES_FILES = ['firestore.rules', 'storage.rules'];
  const MAIN_SITE = /^(https:\/\/([^@\/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)rozsagyenelaw\/probate-california(\.git)?\/?$/;
  const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  const git = (args, ms) => execFileSync('git', ['-C', ROOT, ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: ms || 20000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const why = (err) => String((err && err.stderr && err.stderr.toString()) || (err && err.message) || err).trim().split('\n').slice(-1)[0].replace(/https:\/\/[^@\/\s]+@/g, 'https://').slice(0, 200);

  let top;
  try { top = git(['rev-parse', '--show-toplevel']).toString().trim(); } catch (err) { fail(`rules deploy refused: this folder is not a git checkout, so its rules files cannot be compared with origin main (${why(err)}).`); }
  if (fs.realpathSync(top) !== fs.realpathSync(ROOT)) fail(`rules deploy refused: this folder is not a git checkout of its own (it lies inside ${top}), so its rules files cannot be compared with origin main.`);

  let url;
  try { url = git(['remote', 'get-url', 'origin']).toString().trim(); } catch (err) { fail(`rules deploy refused: this checkout has no origin, so its rules files cannot be compared with origin main (${why(err)}).`); }
  if (!MAIN_SITE.test(url)) fail('rules deploy refused: origin of this checkout is not the main site repository (github.com/rozsagyenelaw/probate-california).');

  let mainSha;
  try {
    git(['fetch', '--quiet', '--no-tags', 'origin', 'main'], 60000);
    mainSha = git(['rev-parse', 'FETCH_HEAD']).toString().trim();
  } catch (err) { fail(`rules deploy refused: origin main could not be read, so the rules files cannot be compared (${why(err)}).`); }

  for (const f of RULES_FILES) {
    let here; let there;
    try { here = fs.readFileSync(path.join(ROOT, f)); } catch (err) { fail(`rules deploy refused: ${f} could not be read in this folder.`); }
    try { there = git(['cat-file', 'blob', `${mainSha}:${f}`]); } catch (err) { fail(`rules deploy refused: ${f} could not be read on origin main ${mainSha.slice(0, 7)} (${why(err)}).`); }
    if (!here.equals(there)) {
      fail(`rules deploy refused: ${f} in this folder differs from the one on origin main ${mainSha.slice(0, 7)}.\n    this folder: sha256 ${sha256(here)}\n    origin main: sha256 ${sha256(there)}\n    Rules go live only after they are on main: push first, then deploy from a folder at main. A put-back is a revert on main first.`);
    }
  }
  return mainSha.slice(0, 7);
}
