#!/usr/bin/env node
/**
 * Cross-platform Doctor script for codex-subagent plugin.
 * Verifies Node runtime, plugin bundle integrity, local Codex binary + code-mode host,
 * ~/.codex/skills YAML frontmatter BOM hygiene, and a real MCP stdio handshake.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');

let pass = 0;
let warn = 0;
let fail = 0;

function ok(msg) {
  console.log(`[PASS] ${msg}`);
  pass += 1;
}
function warning(msg) {
  console.log(`[WARN] ${msg}`);
  warn += 1;
}
function error(msg) {
  console.log(`[FAIL] ${msg}`);
  fail += 1;
}

function findCodexCandidates() {
  const out = [];
  const add = (p) => {
    if (p && fs.existsSync(p)) out.push(path.normalize(p));
  };
  if (process.env.CODEX_BIN) add(process.env.CODEX_BIN);

  const whichCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const r = spawnSync(whichCmd, ['codex'], { encoding: 'utf8', timeout: 3000 });
    if (r.status === 0 && r.stdout) {
      for (const l of r.stdout.split(/\r?\n/)) add(l.trim());
    }
  } catch {
    // ignore
  }

  const home = os.homedir();
  if (process.platform === 'win32') {
    const binRoot = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
    if (fs.existsSync(binRoot)) {
      try {
        for (const e of fs.readdirSync(binRoot, { withFileTypes: true })) {
          if (e.isDirectory()) add(path.join(binRoot, e.name, 'codex.exe'));
        }
      } catch {
        // ignore
      }
      add(path.join(binRoot, 'codex.exe'));
    }
    add(path.join(home, '.codex', 'plugins', '.plugin-appserver', 'codex.exe'));
    add(path.join(home, '.codex', '.sandbox-bin', 'codex.exe'));
  } else {
    add('/Applications/Codex.app/Contents/Resources/codex');
    add('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
    add('/opt/homebrew/bin/codex');
    add('/usr/local/bin/codex');
    add(path.join(home, '.local', 'bin', 'codex'));
  }
  return [...new Set(out)];
}

async function testMcpHandshake(serverScript) {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-subagent-doctor-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [serverScript], {
        env: { ...process.env, CODEX_SUBAGENT_DATA_DIR: tmpData },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      const rl = readline.createInterface({ input: child.stdout });
      const pending = new Map();
      let nextId = 1;
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('MCP stdio handshake timed out'));
      }, 10000);

      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        const msg = JSON.parse(trimmed);
        if (msg.id && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      });

      const rpc = (method, params = {}) =>
        new Promise((res) => {
          const id = nextId++;
          pending.set(id, res);
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });

      (async () => {
        const init = await rpc('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'doctor', version: '1.0.6' }
        });
        const tools = await rpc('tools/list');
        const resRead = await rpc('resources/read', { uri: 'ui://codex-subagent/monitor.html' });
        clearTimeout(timer);
        child.kill();
        resolve({
          serverVersion: init?.result?.serverInfo?.version,
          toolCount: tools?.result?.tools?.length || 0,
          htmlBytes: resRead?.result?.contents?.[0]?.text?.length || 0
        });
      })().catch((err) => {
        clearTimeout(timer);
        child.kill();
        reject(err);
      });
    });
  } finally {
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
}

async function main() {
  console.log('=== Codex Subagent Doctor ===');
  console.log(`Platform: ${process.platform} ${process.arch}`);
  console.log(`Plugin root: ${PLUGIN_ROOT}`);

  // 1. Node version
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 18) ok(`Node.js ${process.versions.node} (${process.execPath})`);
  else error(`Node.js ${process.versions.node} is too old (requires >= 18)`);

  // 2. Plugin files
  const reqFiles = [
    'plugin.json',
    'mcp_config.json',
    'server/codex_subagent_mcp.mjs',
    'ui/dist/monitor.html',
    'rules/AGENTS.md',
    'skills/codex-subagent/SKILL.md'
  ];
  const missing = reqFiles.filter((f) => !fs.existsSync(path.join(PLUGIN_ROOT, f)));
  if (missing.length === 0) {
    const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8'));
    ok(`Plugin files intact (version ${manifest.version})`);
  } else {
    error(`Missing plugin files: ${missing.join(', ')}`);
  }

  // 3. Codex binary + codex-code-mode-host
  const cands = findCodexCandidates();
  const hostName = process.platform === 'win32' ? 'codex-code-mode-host.exe' : 'codex-code-mode-host';
  const withHost = cands.filter((c) => fs.existsSync(path.join(path.dirname(c), hostName)));
  if (withHost.length > 0) {
    const ver = spawnSync(withHost[0], ['--version'], { encoding: 'utf8', timeout: 5000 });
    ok(`Codex complete runtime found: ${(ver.stdout || ver.stderr || '').trim()} (${withHost[0]})`);
  } else if (cands.length > 0) {
    warning(`Codex found (${cands[0]}) but sibling ${hostName} is missing; shell tool may fail.`);
  } else {
    error('No local Codex binary found in PATH or standard Desktop locations.');
  }

  // 4. Check ~/.codex/skills for UTF-8 BOM
  const skillsDir = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'skills');
  if (fs.existsSync(skillsDir)) {
    const bomFiles = [];
    try {
      for (const e of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const sm = path.join(skillsDir, e.name, 'SKILL.md');
        if (fs.existsSync(sm)) {
          const buf = fs.readFileSync(sm);
          if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
            bomFiles.push(sm);
          }
        }
      }
      if (bomFiles.length === 0) ok('~/.codex/skills YAML frontmatter BOM check passed');
      else warning(`UTF-8 BOM detected in Codex skills (may fail to load): ${bomFiles.join(', ')}`);
    } catch (err) {
      warning(`Could not scan ~/.codex/skills: ${err.message}`);
    }
  } else {
    ok('No ~/.codex/skills directory present (skipped)');
  }

  // 5. Real MCP stdio handshake
  const serverScript = path.join(PLUGIN_ROOT, 'server', 'codex_subagent_mcp.mjs');
  if (fs.existsSync(serverScript)) {
    try {
      const hs = await testMcpHandshake(serverScript);
      if (hs.toolCount >= 10 && hs.htmlBytes > 10000) {
        ok(`MCP stdio handshake passed (v${hs.serverVersion}, ${hs.toolCount} tools, Monitor UI ${(hs.htmlBytes / 1024).toFixed(1)} KB)`);
      } else {
        error(`MCP stdio handshake incomplete: ${JSON.stringify(hs)}`);
      }
    } catch (err) {
      error(`MCP stdio handshake failed: ${err.message}`);
    }
  }

  console.log(`\nSummary: PASS=${pass} WARN=${warn} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main();
