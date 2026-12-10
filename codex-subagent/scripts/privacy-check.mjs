#!/usr/bin/env node
/**
 * Generic privacy & hardcoded-path scanner for codex-subagent releases.
 * Uses structural regexes (no personal strings hardcoded in this public script).
 * Optional local denylist: create `.privacy-deny` (one pattern per line) in plugin root.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..'));

const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', 'release']);
const SKIP_FILES = new Set(['privacy-check.mjs', '.privacy-deny', 'package-lock.json']);
const TEXT_EXTS = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.ps1', '.sh', '.svg', '.html', '.css', '.toml', '.yml', '.yaml']);

const ALLOW_USER_NAMES = new Set(['user', 'username', 'yourname', 'example', 'alice', 'bob', 'demo', 'runner', 'admin']);

const RULES = [
  {
    name: 'Hardcoded Windows user path',
    regex: /[A-Za-z]:\\+Users\\+([A-Za-z0-9._-]+)/g,
    checkMatch: (m) => !ALLOW_USER_NAMES.has((m[1] || '').toLowerCase())
  },
  {
    name: 'Hardcoded macOS/Linux user path',
    regex: /\/(?:Users|home)\/([A-Za-z0-9._-]+)/g,
    checkMatch: (m) => !ALLOW_USER_NAMES.has((m[1] || '').toLowerCase())
  },
  {
    name: 'Potential secret or API key',
    regex: /\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})\b/g,
    checkMatch: () => true
  },
  {
    name: 'Private key block',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
    checkMatch: () => true
  },
  {
    name: 'Personal email address',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    checkMatch: (m) => {
      const val = m[0].toLowerCase();
      return !(
        val.endsWith('@example.com') ||
        val.endsWith('@example.org') ||
        val.endsWith('@localhost') ||
        val.includes('noreply')
      );
    }
  }
];

// Load optional local-only custom deny patterns (never commit .privacy-deny)
const denyFile = path.join(ROOT, '.privacy-deny');
if (fs.existsSync(denyFile)) {
  const lines = fs
    .readFileSync(denyFile, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  for (const pat of lines) {
    RULES.push({
      name: `Custom deny pattern`,
      regex: new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
      checkMatch: () => true
    });
  }
}

const hits = [];
let scannedFiles = 0;

function scanFile(filePath) {
  const rel = path.relative(ROOT, filePath);
  const ext = path.extname(filePath).toLowerCase();
  if (!TEXT_EXTS.has(ext)) return;
  scannedFiles += 1;
  const content = fs.readFileSync(filePath, 'utf8');
  // Avoid scanning minified third-party vendor chunks inside monitor.html for false positives on URLs,
  // while still checking paths and secrets across the whole file.
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      let m;
      while ((m = rule.regex.exec(line)) !== null) {
        if (rule.checkMatch(m)) {
          hits.push({
            file: rel,
            line: i + 1,
            rule: rule.name,
            sample: m[0].slice(0, 60)
          });
        }
      }
    }
  }
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      scanFile(path.join(dir, entry.name));
    }
  }
}

walk(ROOT);

if (hits.length > 0) {
  console.error(`[FAIL] Privacy/hardcoded-path scan found ${hits.length} issue(s) across ${scannedFiles} files:`);
  for (const h of hits.slice(0, 30)) {
    console.error(`  - ${h.file}:${h.line} [${h.rule}] -> ${h.sample}`);
  }
  process.exit(1);
}

console.log(`[PASS] Privacy & hardcoded-path scan passed (${scannedFiles} files scanned, 0 hits).`);
