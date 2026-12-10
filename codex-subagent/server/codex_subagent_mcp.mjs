#!/usr/bin/env node
/**
 * codex-subagent MCP Server v1.0.8 (stdio, zero external dependencies)
 *
 * Bridges Antigravity (orchestrator) <-> local `codex app-server --stdio` (stateful worker runtime).
 * Features:
 * - Explicit model & reasoning effort selection, native Codex project/list cross-project routing
 * - Persistent multi-turn thread reuse with context compaction tracking (rotate after 2 compactions)
 * - Network fluctuation patience tracking (default 15 min / 900s) with early alert payloads
 * - Serialized atomic output_file writing (with backup on overwrite) & thread release/resume locking
 * - Persistent thread metadata across MCP restarts & strict end-to-end call deadline budget (<= 145s)
 * - Live Codex account quota tracking via persistent app-server (`account/rateLimits/read` + push updates)
 * - Mid-turn steering, interruption, branching (fork / fork_if_locked), turn rollback (revert),
 *   local image attachments, orthogonal MCP enable/disable, and live Codex Monitor MCP App UI.
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SERVER_NAME = 'codex-subagent';
const SERVER_VERSION = '1.0.9';
const MCP_PROTOCOL_VERSION = '2024-11-05';
const MONITOR_URI = 'ui://codex-subagent/monitor.html';
const MONITOR_MIME = 'text/html;profile=mcp-app';
const MONITOR_HTML_PATH =
  process.env.CODEX_MONITOR_HTML ||
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'dist', 'monitor.html');

const MAX_CALL_BUDGET_SEC = 145;
const DEFAULT_NETWORK_PATIENCE_SEC = 900; // 15 minutes
const COMPACTION_ROTATE_THRESHOLD = 2;
const QUOTA_CACHE_TTL_MS = 60_000;
const QUOTA_STALE_MS = 5 * 60_000;
const HISTORY_SCAN_MS = 25_000;
const HISTORY_LOG_LIMIT = 60;
const SNAPSHOT_BUDGET_BYTES = 600_000;
const FULL_MESSAGE_CAP = 120_000;
const IDLE_BACKEND_MS = 3 * 60_000;
const RECENT_REUSE_WINDOW_MS = 6 * 3600_000;

const DATA_BASE =
  process.env.CODEX_SUBAGENT_DATA_DIR ||
  process.env.LOCALAPPDATA ||
  path.join(os.homedir(), '.local', 'share');
const STATE_DIR = path.join(DATA_BASE, 'antigravity-codex-subagent');
const LOG_DIR = path.join(STATE_DIR, 'logs');
const META_FILE = path.join(STATE_DIR, 'threads_meta.json');
fs.mkdirSync(LOG_DIR, { recursive: true });

let atomicSeq = 0;

function stderrLog(msg) {
  process.stderr.write(`[${SERVER_NAME}] ${msg}\n`);
}

function truncateText(text, maxLen = 8000) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n... [truncated ${text.length - maxLen} chars; see log_file for full content]`;
}

// ---------------------------------------------------------------------------
// Atomic file writes & per-target serialization
// ---------------------------------------------------------------------------
const fileWriteChains = new Map();

function enqueueFileWrite(targetPath, fn) {
  const key = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const prev = fileWriteChains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const settled = next.then(() => {}, () => {}).finally(() => {
    if (fileWriteChains.get(key) === settled) {
      fileWriteChains.delete(key);
    }
  });
  fileWriteChains.set(key, settled);
  return next;
}

function writeFileAtomicSync(targetPath, content, { backupExisting = false } = {}) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  let backupFile = null;
  if (backupExisting && fs.existsSync(targetPath)) {
    backupFile = `${targetPath}.bak`;
    try {
      fs.copyFileSync(targetPath, backupFile);
    } catch (err) {
      stderrLog(`Backup before overwrite failed for ${targetPath}: ${err.message}`);
      backupFile = null;
    }
  }
  const tmp = `${targetPath}.tmp.${process.pid}.${Date.now()}.${++atomicSeq}`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, targetPath);
  return { written: true, backupFile };
}

// ---------------------------------------------------------------------------
// Built-in worker profiles (injected as developerInstructions on thread start)
// ---------------------------------------------------------------------------
const PROFILE_INSTRUCTIONS = {
  general: [
    'You are acting as a delegated Codex worker subagent controlled by an orchestrator.',
    'Safety vs efficiency:',
    '- KEEP essential safety guards: back up existing config/key files before mutating them, isolate new outputs, verify final deliverable integrity, and never fabricate outputs or self-wipe configs.',
    '- AVOID wasteful defensive bloat: take the direct clean path and fail fast with clear error evidence; do not add speculative multi-layer fallbacks, redundant re-check loops, or unrequested wrapper/preview scripts.',
    'In your final message, concisely report: (1) what you did, (2) exact file paths created/modified, (3) observed verification results, and (4) any blockers.'
  ].join('\n'),

  fem: [
    'You are acting as a delegated FEM/Abaqus/MATLAB/Python engineering worker subagent controlled by an orchestrator.',
    'Hard rules:',
    '1. Essential safety (non-negotiable): NEVER overwrite or delete original experimental data, original .odb/.inp result files, failed-case logs (.dat/.msg/.sta/.log), or existing user configs without backing up first. Isolate new runs in dedicated folders.',
    '2. No wasteful defensive bloat: follow the direct engineering path; do not write speculative fallback layers, redundant base64 thumbnail re-checks, or unnecessary wrapper scripts that waste tokens and time. Fail fast with concrete log evidence if blocked.',
    '3. Long HPC/Slurm jobs: after submitting multi-hour cluster jobs, immediately return the Job ID and end your turn (so both agents hibernate at zero token cost). NEVER loop-sleep inside a turn waiting for hours-long runs.',
    '4. Encoding & MATLAB: UTF-8 (no BOM + LF for Linux/Slurm scripts). For MATLAB figures, ensure Visible="on", WindowStyle="normal", drawnow before savefig, and fixed physical view limits for contour comparisons.',
    '5. Verify deliverables once with real evidence (exit codes, .sta completion, numeric summaries, exact file paths).'
  ].join('\n'),

  paper: [
    'You are acting as a delegated academic manuscript editing worker subagent controlled by an orchestrator.',
    'Hard rules:',
    '1. Essential safety (non-negotiable): preserve scientific accuracy, original data values, units, statistical results, equations, and citation keys unless explicitly instructed to revise them. NEVER fabricate citations, DOIs, numbers, or claims. Never overwrite source manuscripts unless explicitly requested.',
    '2. Natural academic prose (anti-AI & anti-defensive writing): write plain, restrained, idiomatic academic English; avoid defensive hedging, stacked meta-signposting, choppy bullet-like short sentences, em-dash overuse, and buzzwords unless required by physics.',
    '3. No wasteful defensive bloat: edit only the requested sections/files cleanly without redundant extra QA wrapper scripts.',
    '4. Report concisely: (a) concrete changes by section, (b) verification checks run, and (c) open scientific issues for orchestrator/author review.'
  ].join('\n')
};

// ---------------------------------------------------------------------------
// Discover local codex binary (prefer complete bundles with codex-code-mode-host)
// ---------------------------------------------------------------------------
function resolveCodexBinary() {
  if (process.env.CODEX_BIN && fs.existsSync(process.env.CODEX_BIN)) {
    return path.normalize(process.env.CODEX_BIN);
  }

  const candidates = [];
  const addCandidate = (p) => {
    if (!p) return;
    const norm = path.normalize(p);
    if (fs.existsSync(norm)) candidates.push(norm);
  };

  const whichCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const res = spawnSync(whichCmd, ['codex'], { encoding: 'utf8', timeout: 3000 });
    if (res.status === 0 && res.stdout) {
      for (const line of res.stdout.split(/\r?\n/)) {
        addCandidate(line.trim());
      }
    }
  } catch {
    // ignore
  }

  const home = os.homedir();
  if (process.platform === 'win32') {
    const desktopBinRoot = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
    if (fs.existsSync(desktopBinRoot)) {
      try {
        for (const entry of fs.readdirSync(desktopBinRoot, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            addCandidate(path.join(desktopBinRoot, entry.name, 'codex.exe'));
          }
        }
      } catch {
        // ignore
      }
      addCandidate(path.join(desktopBinRoot, 'codex.exe'));
    }

    addCandidate(path.join(home, '.codex', 'plugins', '.plugin-appserver', 'codex.exe'));
    addCandidate(path.join(home, '.codex', '.sandbox-bin', 'codex.exe'));
    addCandidate(path.join(process.env.APPDATA || '', 'npm', 'codex.cmd'));
  } else {
    addCandidate('/Applications/Codex.app/Contents/Resources/codex');
    addCandidate('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
    addCandidate(path.join(home, 'Applications', 'Codex.app', 'Contents', 'Resources', 'codex'));
    addCandidate(path.join(home, '.codex', 'plugins', '.plugin-appserver', 'codex'));
    addCandidate(path.join(home, '.codex', '.sandbox-bin', 'codex'));
    addCandidate('/opt/homebrew/bin/codex');
    addCandidate('/usr/local/bin/codex');
    addCandidate(path.join(home, '.local', 'bin', 'codex'));
  }

  const unique = [...new Set(candidates)];
  if (unique.length === 0) {
    throw new Error(
      'Unable to locate local codex binary. Set CODEX_BIN env var or ensure codex is installed.'
    );
  }

  const hostName = process.platform === 'win32' ? 'codex-code-mode-host.exe' : 'codex-code-mode-host';
  const scored = unique.map((binPath) => {
    const dir = path.dirname(binPath);
    const hasHost = fs.existsSync(path.join(dir, hostName)) ? 1 : 0;
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(binPath).mtimeMs;
    } catch {
      // ignore
    }
    return { binPath, hasHost, mtimeMs };
  });

  scored.sort((a, b) => (b.hasHost - a.hasHost) || (b.mtimeMs - a.mtimeMs));
  return scored[0].binPath;
}

// ---------------------------------------------------------------------------
// Path, label, MCP config, and quota normalization helpers
// ---------------------------------------------------------------------------
function normalizeAbsPath(p) {
  let abs = path.resolve(String(p).trim());
  if (process.platform === 'win32' && /^[a-z]:/.test(abs)) {
    abs = abs[0].toUpperCase() + abs.slice(1);
  }
  return abs;
}

function samePath(a, b) {
  if (!a || !b) return false;
  const na = normalizeAbsPath(a);
  const nb = normalizeAbsPath(b);
  return process.platform === 'win32' ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function deriveShortLabel(promptText, cwd) {
  const raw = String(promptText || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s*/gm, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);

  if (raw) {
    const clean = raw
      .replace(/^[\-*•\d.)\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean) {
      return clean.length > 36 ? `${clean.slice(0, 35)}…` : clean;
    }
  }
  if (cwd) {
    return `Task (${path.basename(cwd)})`;
  }
  return 'Codex Task';
}

function resolveApprovalConfig(approvalMode) {
  if (approvalMode === 'auto_review') {
    return { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' };
  }
  return { approvalPolicy: 'never' };
}

function detectConfiguredCodexMcpServers() {
  const names = new Set();
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const cfgPath = path.join(codexHome, 'config.toml');
  try {
    if (!fs.existsSync(cfgPath)) return names;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*\[mcp_servers\.([A-Za-z0-9_-]+)\]\s*$/);
      if (m) names.add(m[1]);
    }
  } catch {
    // ignore
  }
  return names;
}

function buildThreadMcpConfig({ profile, keepAllMcps, enableMcps, disableMcps }) {
  const configured = detectConfiguredCodexMcpServers();
  const cfg = {};
  const enabledSet = new Set(Array.isArray(enableMcps) ? enableMcps.map((s) => String(s).trim()).filter(Boolean) : []);
  const disabledSet = new Set(Array.isArray(disableMcps) ? disableMcps.map((s) => String(s).trim()).filter(Boolean) : []);

  if (profile === 'paper' && !keepAllMcps) {
    for (const name of ['abaqus', 'rhino', 'matlab']) {
      if (!enabledSet.has(name) && configured.has(name)) {
        cfg[`mcp_servers.${name}.enabled`] = false;
      }
    }
  }

  for (const name of disabledSet) {
    if (configured.has(name)) {
      cfg[`mcp_servers.${name}.enabled`] = false;
    }
  }
  for (const name of enabledSet) {
    if (configured.has(name)) {
      cfg[`mcp_servers.${name}.enabled`] = true;
    }
  }

  return Object.keys(cfg).length > 0 ? cfg : null;
}

function resolvePromptText(prompt, promptFile) {
  let fileText = '';
  if (promptFile && String(promptFile).trim()) {
    const fp = normalizeAbsPath(promptFile);
    if (!fs.existsSync(fp)) {
      throw new Error(`prompt_file does not exist: ${fp}`);
    }
    fileText = fs.readFileSync(fp, 'utf8');
  }
  const p = prompt && String(prompt).trim() ? String(prompt) : '';
  if (p && fileText) return `${p}\n\n${fileText}`;
  return p || fileText;
}

function buildUserInput(prompt, images = []) {
  const items = [];
  if (prompt && String(prompt).trim().length > 0) {
    items.push({ type: 'text', text: String(prompt) });
  }
  if (Array.isArray(images)) {
    for (const imgPath of images) {
      if (typeof imgPath === 'string' && imgPath.trim()) {
        items.push({ type: 'localImage', path: normalizeAbsPath(imgPath) });
      }
    }
  }
  if (items.length === 0) {
    throw new Error('Either prompt or images must be provided.');
  }
  return items;
}

function buildSandboxPolicy(sandbox, cwd, writableRoots = [], networkAccess = false) {
  if (!sandbox) return undefined;
  if (sandbox === 'danger-full-access') {
    return { type: 'dangerFullAccess' };
  }
  if (sandbox === 'read-only') {
    return { type: 'readOnly', networkAccess: Boolean(networkAccess) };
  }
  const roots = [];
  if (cwd) roots.push(normalizeAbsPath(cwd));
  if (Array.isArray(writableRoots)) {
    for (const r of writableRoots) {
      if (typeof r === 'string' && r.trim()) {
        const abs = normalizeAbsPath(r);
        if (!roots.includes(abs)) roots.push(abs);
      }
    }
  }
  return {
    type: 'workspaceWrite',
    writableRoots: roots,
    networkAccess: Boolean(networkAccess)
  };
}

function isNetworkFluctuationEvent(method, params, messageText) {
  const errInfo = params?.error?.codexErrorInfo;
  if (errInfo && typeof errInfo === 'object') {
    if (
      'httpConnectionFailed' in errInfo ||
      'responseStreamConnectionFailed' in errInfo ||
      'responseStreamDisconnected' in errInfo ||
      'responseTooManyFailedAttempts' in errInfo
    ) {
      return true;
    }
  }
  if (errInfo === 'serverOverloaded') return true;
  if (method === 'error' && params?.willRetry === true) return true;
  return /waiting for network|reconnect|stream disconnected|connection failed|connection reset|econnreset|etimedout|socket hang up|network error|temporarily unavailable/i.test(
    String(messageText || '')
  );
}

function isWriterLockError(err) {
  const msg = String(err?.message || err || '');
  return /already has an active writer|writer lock|active writer/i.test(msg);
}

// ---------------------------------------------------------------------------
// Quota payload normalization & sparse merge
// ---------------------------------------------------------------------------
function formatWindowMeta(windowMins) {
  const mins = Number(windowMins || 0);
  if (!mins) return { key: 'window', label: '周期额度', shortLabel: '额度' };
  if (mins <= 360) {
    const hrs = Math.round(mins / 60) || 5;
    return { key: `${hrs}h`, label: `${hrs}小时额度`, shortLabel: `${hrs}h` };
  }
  if (mins >= 1440) {
    const days = Math.round(mins / 1440);
    return { key: days === 7 ? 'weekly' : `${days}d`, label: days === 7 ? '周额度 (7天)' : `${days}天额度`, shortLabel: `${days}d` };
  }
  const hrs = Math.round(mins / 60);
  return { key: `${hrs}h`, label: `${hrs}小时额度`, shortLabel: `${hrs}h` };
}

function normalizeRateWindow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const usedRaw = raw.usedPercent ?? raw.used_percent;
  if (typeof usedRaw !== 'number' || Number.isNaN(usedRaw)) return null;
  const windowMins = Number(raw.windowDurationMins ?? raw.window_minutes ?? 0);
  const resetsAtSec = raw.resetsAt ?? raw.resets_at ?? null;
  const usedPercent = Math.max(0, Math.min(100, Math.round(usedRaw * 10) / 10));
  const remainingPercent = Math.max(0, Math.min(100, Math.round((100 - usedPercent) * 10) / 10));
  const meta = formatWindowMeta(windowMins);
  return {
    key: meta.key,
    label: meta.label,
    shortLabel: meta.shortLabel,
    windowMinutes: windowMins,
    usedPercent,
    remainingPercent,
    resetsAtMs: resetsAtSec ? Number(resetsAtSec) * 1000 : null
  };
}

function normalizeQuotaPayload(res, prev = null, source = 'live') {
  const rl = res?.rateLimits || res?.rateLimitsByLimitId?.codex || (res?.primary || res?.secondary ? res : null);
  if (!rl || typeof rl !== 'object') return prev;

  const p = normalizeRateWindow(rl.primary);
  const s = normalizeRateWindow(rl.secondary);
  const mergedWindows = [];
  if (p) mergedWindows.push(p);
  if (s) mergedWindows.push(s);

  // If sparse update omitted one window, keep non-overlapping previous window
  if (mergedWindows.length === 0 && prev?.windows?.length) {
    mergedWindows.push(...prev.windows);
  }
  if (mergedWindows.length === 0) return prev;

  mergedWindows.sort((a, b) => (a.windowMinutes || 999999) - (b.windowMinutes || 999999));
  const bottleneck = mergedWindows.reduce(
    (min, cur) => (cur.remainingPercent < min.remainingPercent ? cur : min),
    mergedWindows[0]
  );

  const creditsRaw = rl.credits;
  const credits = creditsRaw
    ? {
        hasCredits: Boolean(creditsRaw.hasCredits ?? creditsRaw.has_credits),
        unlimited: Boolean(creditsRaw.unlimited),
        balance: String(creditsRaw.balance ?? '0')
      }
    : (prev?.credits ?? null);

  return {
    available: true,
    stale: false,
    source,
    accountId: res?.accountId ?? prev?.accountId ?? null,
    planType: rl.planType ?? rl.plan_type ?? prev?.planType ?? null,
    limitId: rl.limitId ?? rl.limit_id ?? prev?.limitId ?? 'codex',
    ordinaryUsageAllowed:
      res?.ordinaryUsageAllowed !== undefined && res?.ordinaryUsageAllowed !== null
        ? Boolean(res.ordinaryUsageAllowed)
        : (prev?.ordinaryUsageAllowed ?? null),
    spendControlReached:
      rl.spendControlReached !== undefined && rl.spendControlReached !== null
        ? Boolean(rl.spendControlReached)
        : (prev?.spendControlReached ?? false),
    resetCreditsAvailable:
      res?.rateLimitResetCredits?.availableCount !== undefined
        ? Number(res.rateLimitResetCredits.availableCount)
        : (prev?.resetCreditsAvailable ?? 0),
    bottleneck,
    windows: mergedWindows,
    credits,
    updatedAtMs: Date.now(),
    error: null
  };
}

// ---------------------------------------------------------------------------
// Stateful Codex App-Server Client
// ---------------------------------------------------------------------------
class CodexAppServerClient {
  constructor() {
    this.proc = null;
    this.codexBin = null;
    this.codexVersion = null;
    this.initialized = false;
    this.initPromise = null;
    this.nextRpcId = 1;
    this.pendingRpc = new Map(); // id -> { resolve, reject, timer }

    // Managed thread/turn state & serialization
    this.threads = new Map(); // threadId -> ThreadRecord
    this.turnWaiters = new Map(); // `${threadId}:${turnId}` -> Set<() => void>
    this.threadOpChains = new Map(); // threadId -> Promise

    // Cached project list & live quota state
    this.projectsCache = { list: [], fetchedAtMs: 0 };
    this.quotaState = {
      available: false,
      stale: false,
      source: 'none',
      accountId: null,
      planType: null,
      ordinaryUsageAllowed: null,
      spendControlReached: false,
      resetCreditsAvailable: 0,
      bottleneck: null,
      windows: [],
      credits: null,
      updatedAtMs: null,
      error: null
    };
    this.monitorEpoch = crypto.randomUUID().slice(0, 8);
    this.monitorRevision = 0;
    this.quotaRevision = 0;
    this.historyLogs = new Map();
    this.lastHistoryScanMs = null;
    this.turnViews = new WeakMap();
    this.turnViewRevision = 0;
    this.monitorSessions = null;
    this.quotaLastAttemptMs = 0;
    this.quotaInFlight = null;
    this.authSig = this.readCodexAuthSig();
    this.authEpoch = 0;
    this.backendPausedForAuth = false;
    this.lastBackendActivityMs = 0;
    this.idleBackendTimer = null;

    this.loadPersistedThreadsMeta();
  }

  codexAuthPath() {
    const home = typeof os !== 'undefined'
      ? os.homedir()
      : (process.env.USERPROFILE || process.env.HOME || '');
    const codexHome = process.env.CODEX_HOME || (home ? path.join(home, '.codex') : '');
    return codexHome ? path.join(codexHome, 'auth.json') : '';
  }

  // Stat-only signature of ~/.codex/auth.json (never reads credential contents).
  readCodexAuthSig() {
    const authPath = this.codexAuthPath();
    if (!authPath) return '';
    try {
      const st = fs.statSync(authPath);
      return `${Math.round(st.mtimeMs)}:${st.size}`;
    } catch {
      return '';
    }
  }

  hasActiveTurns() {
    for (const rec of this.threads.values()) {
      for (const turn of rec.turns.values()) {
        if (turn.status === 'inProgress') return true;
      }
    }
    return false;
  }

  backendStateLabel() {
    if (this.backendPausedForAuth) return 'paused';
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return 'running';
    return 'idle';
  }

  touchBackendActivity() {
    this.lastBackendActivityMs = Date.now();
    this.scheduleIdleRelease();
  }

  scheduleIdleRelease() {
    if (this.idleBackendTimer) clearTimeout(this.idleBackendTimer);
    if (!this.proc || this.proc.killed || this.proc.exitCode !== null) {
      this.idleBackendTimer = null;
      return;
    }
    this.idleBackendTimer = setTimeout(() => {
      this.idleBackendTimer = null;
      if (!this.proc || this.proc.killed || this.proc.exitCode !== null) return;
      if (this.hasActiveTurns()) {
        this.scheduleIdleRelease();
        return;
      }
      if (Date.now() - this.lastBackendActivityMs >= IDLE_BACKEND_MS) {
        this.shutdownBackend('idle_timeout', { pauseForAuth: false });
      } else {
        this.scheduleIdleRelease();
      }
    }, IDLE_BACKEND_MS + 1000);
    this.idleBackendTimer.unref?.();
  }

  shutdownBackend(reason = 'manual', { pauseForAuth = false } = {}) {
    if (pauseForAuth && this.hasActiveTurns()) {
      throw new Error('当前有正在执行的 Codex 任务，请先等待完成或点击中断，再释放后台进程。');
    }
    if (this.idleBackendTimer) {
      clearTimeout(this.idleBackendTimer);
      this.idleBackendTimer = null;
    }
    const child = this.proc;
    this.initialized = false;
    this.proc = null;
    if (child && !child.killed) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    for (const t of this.threads.values()) {
      t.loaded = false;
    }
    this.projectsCache = { list: [], fetchedAtMs: 0 };
    if (pauseForAuth) {
      this.backendPausedForAuth = true;
      this.quotaLastAttemptMs = 0;
      this.setQuotaState({
        ...this.quotaState,
        available: false,
        stale: false,
        source: 'paused',
        bottleneck: null,
        windows: [],
        error: '已释放后台进程，可在 Codex 桌面端安全切换账号；切完点「重连刷新」'
      });
    }
    stderrLog(`Backend app-server stopped (${reason})`);
    this.markMonitorChanged();
  }

  checkAuthSwitch() {
    const nextSig = this.readCodexAuthSig();
    if (nextSig === this.authSig) return false;
    this.authSig = nextSig;
    this.authEpoch += 1;
    this.projectsCache = { list: [], fetchedAtMs: 0 };
    this.quotaLastAttemptMs = 0;
    if (this.proc && !this.hasActiveTurns()) {
      this.shutdownBackend('auth_changed', { pauseForAuth: false });
    } else {
      this.markMonitorChanged();
    }
    return true;
  }

  isRecentReusable(rec) {
    if (!rec) return false;
    if ((rec.compactionCount || 0) >= COMPACTION_ROTATE_THRESHOLD) return false;
    const updatedMs = Date.parse(rec.updatedAt || rec.createdAt || '');
    if (!Number.isFinite(updatedMs)) return false;
    return Date.now() - updatedMs <= RECENT_REUSE_WINDOW_MS;
  }

  computeReuseStatus(rec, compactionCount = 0) {
    if (compactionCount >= COMPACTION_ROTATE_THRESHOLD) return 'rotate_new_thread';
    if (!rec) return 'historical_explicit_only';
    if (rec.origin !== 'historical' || this.isRecentReusable(rec)) return 'reuse_recommended';
    return 'historical_explicit_only';
  }

  markMonitorChanged(turn) {
    if (turn) this.turnViews.delete(turn);
    this.monitorRevision += 1;
  }

  setQuotaState(next) {
    if (JSON.stringify(this.quotaState) !== JSON.stringify(next)) {
      this.quotaState = next;
      this.quotaRevision += 1;
    }
    return this.quotaState;
  }

  addMonitorEvent(turn, event) {
    turn.events.push({ ...event, id: String(turn.events.length) });
  }

  runThreadOp(threadId, fn) {
    const prev = this.threadOpChains.get(threadId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.then(() => {}, () => {}).finally(() => {
      if (this.threadOpChains.get(threadId) === settled) {
        this.threadOpChains.delete(threadId);
      }
    });
    this.threadOpChains.set(threadId, settled);
    return next;
  }

  loadPersistedThreadsMeta() {
    try {
      if (!fs.existsSync(META_FILE)) return;
      const raw = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
      const list = Array.isArray(raw?.threads) ? raw.threads : [];
      for (const m of list) {
        if (!m?.threadId) continue;
        this.threads.set(m.threadId, {
          threadId: m.threadId,
          label: m.label || null,
          cwd: m.cwd || null,
          projectId: m.projectId || null,
          projectName: m.projectName || null,
          model: m.model || null,
          effort: m.effort || null,
          sandbox: m.sandbox || null,
          approvalMode: m.approvalMode || 'never',
          profile: m.profile || 'general',
          ephemeral: Boolean(m.ephemeral),
          loaded: false,
          origin: 'historical',
          authSig: m.authSig || '',
          createdAt: m.createdAt || new Date().toISOString(),
          updatedAt: m.updatedAt || m.createdAt || new Date().toISOString(),
          latestTurnId: m.latestTurnId || null,
          lastTurnStatus: m.lastTurnStatus || 'idle',
          lastLogFile: m.lastLogFile || null,
          compactionCount: Number(m.compactionCount || 0),
          compactionItemIds: new Set(),
          compactedTurns: new Set(),
          tokenUsage: m.tokenUsage || null,
          turns: new Map()
        });
      }
    } catch (err) {
      stderrLog(`Failed to load persisted threads metadata: ${err.message}`);
    }
  }

  persistThreadsMeta() {
    const items = [];
    for (const rec of this.threads.values()) {
      if (rec.ephemeral) continue;
      const latestTurn = rec.latestTurnId ? rec.turns.get(rec.latestTurnId) : null;
      items.push({
        threadId: rec.threadId,
        label: rec.label,
        cwd: rec.cwd,
        projectId: rec.projectId,
        projectName: rec.projectName,
        model: rec.model,
        effort: rec.effort,
        sandbox: rec.sandbox,
        approvalMode: rec.approvalMode,
        profile: rec.profile,
        ephemeral: false,
        authSig: rec.authSig || '',
        createdAt: rec.createdAt,
        updatedAt: rec.updatedAt || rec.createdAt,
        latestTurnId: rec.latestTurnId,
        lastTurnStatus: latestTurn?.status || rec.lastTurnStatus || 'idle',
        lastLogFile: latestTurn?.logFile || rec.lastLogFile || null,
        compactionCount: rec.compactionCount || 0,
        tokenUsage: rec.tokenUsage || null
      });
    }
    // Keep most recent 200 persisted thread metadata entries
    items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    const payload = JSON.stringify(
      { version: 1, updatedAt: new Date().toISOString(), threads: items.slice(0, 200) },
      null,
      2
    );
    enqueueFileWrite(META_FILE, () => {
      try {
        writeFileAtomicSync(META_FILE, payload, { backupExisting: false });
      } catch (err) {
        stderrLog(`Failed to persist threads metadata: ${err.message}`);
      }
    });
  }

  getOrCreateThread(threadId, meta = {}) {
    let rec = this.threads.get(threadId);
    const nowIso = new Date().toISOString();
    if (!rec) {
      rec = {
        threadId,
        label: meta.label || null,
        cwd: meta.cwd || null,
        projectId: meta.projectId || null,
        projectName: meta.projectName || null,
        model: meta.model || null,
        effort: meta.effort || null,
        sandbox: meta.sandbox || null,
        approvalMode: meta.approvalMode || 'never',
        profile: meta.profile || 'general',
        ephemeral: Boolean(meta.ephemeral),
        loaded: meta.loaded !== undefined ? Boolean(meta.loaded) : true,
        origin: meta.origin || 'current',
        authSig: meta.authSig !== undefined ? meta.authSig : this.authSig,
        createdAt: nowIso,
        updatedAt: nowIso,
        latestTurnId: null,
        lastTurnStatus: 'idle',
        lastLogFile: null,
        compactionCount: Number(meta.compactionCount || 0),
        compactionItemIds: new Set(),
        compactedTurns: new Set(),
        tokenUsage: null,
        turns: new Map()
      };
      this.threads.set(threadId, rec);
      this.markMonitorChanged();
    } else {
      if (meta.label !== undefined) rec.label = meta.label;
      if (meta.cwd !== undefined) rec.cwd = meta.cwd;
      if (meta.projectId !== undefined) rec.projectId = meta.projectId;
      if (meta.projectName !== undefined) rec.projectName = meta.projectName;
      if (meta.model !== undefined) rec.model = meta.model;
      if (meta.effort !== undefined) rec.effort = meta.effort;
      if (meta.sandbox !== undefined) rec.sandbox = meta.sandbox;
      if (meta.approvalMode !== undefined) rec.approvalMode = meta.approvalMode;
      if (meta.profile !== undefined) rec.profile = meta.profile;
      if (meta.ephemeral !== undefined) rec.ephemeral = Boolean(meta.ephemeral);
      if (meta.compactionCount !== undefined) rec.compactionCount = Number(meta.compactionCount);
      if (meta.loaded !== undefined) rec.loaded = Boolean(meta.loaded);
      else rec.loaded = true;
      if (meta.origin !== undefined) rec.origin = meta.origin;
      if (meta.authSig !== undefined) rec.authSig = meta.authSig;
      rec.updatedAt = nowIso;
      if (Object.keys(meta).length) {
        for (const turn of rec.turns.values()) this.turnViews.delete(turn);
        this.markMonitorChanged();
      }
    }
    return rec;
  }

  getOrCreateTurn(threadId, turnId, meta = {}) {
    const thread = this.getOrCreateThread(threadId);
    let turn = thread.turns.get(turnId);
    if (!turn) {
      turn = {
        threadId,
        turnId,
        status: meta.status || 'inProgress',
        model: meta.model || thread.model || null,
        effort: meta.effort || thread.effort || null,
        prompt: meta.prompt || '',
        promptFile: meta.promptFile || null,
        startedAt: new Date().toISOString(),
        startedAtMs: Date.now(),
        completedAt: null,
        durationMs: null,
        error: null,
        agentMessages: [],
        agentDeltaBuffer: '',
        agentDeltaItemId: null,
        planText: '',
        events: [],
        commands: [],
        fileChanges: [],
        webSearches: [],
        mcpCalls: [],
        warnings: [],
        diff: '',
        tokenUsage: null,
        logFile: null,
        outputFile: meta.outputFile || null,
        outputWritten: false,
        outputBackupFile: null,
        outputWriteError: null,
        compactionEvents: 0,
        networkPatienceSec:
          meta.networkPatienceSec != null
            ? Math.max(60, Number(meta.networkPatienceSec) || DEFAULT_NETWORK_PATIENCE_SEC)
            : DEFAULT_NETWORK_PATIENCE_SEC,
        networkStall: {
          active: false,
          startedAtMs: null,
          lastWarningAtMs: null,
          warningCount: 0,
          recoveredCount: 0,
          willRetry: false,
          lastMessage: null,
          alertedInitial: false,
          alertedExpired: false
        }
      };
      thread.turns.set(turnId, turn);
      thread.latestTurnId = turnId;
      this.markMonitorChanged(turn);
    } else {
      if (Object.keys(meta).length) this.markMonitorChanged(turn);
      // P0-1 fix: turn/started may arrive before turn/start RPC resolves, so always patch late metadata
      if (meta.model !== undefined && meta.model !== null) turn.model = meta.model;
      if (meta.effort !== undefined && meta.effort !== null) turn.effort = meta.effort;
      if (meta.prompt !== undefined && meta.prompt !== null && !turn.prompt) turn.prompt = meta.prompt;
      if (meta.promptFile !== undefined && meta.promptFile !== null) turn.promptFile = meta.promptFile;
      if (meta.networkPatienceSec !== undefined && meta.networkPatienceSec !== null) {
        turn.networkPatienceSec = Math.max(60, Number(meta.networkPatienceSec) || DEFAULT_NETWORK_PATIENCE_SEC);
      }
      if (meta.outputFile !== undefined && meta.outputFile !== null) {
        turn.outputFile = meta.outputFile;
        // If turn already completed before outputFile was attached, flush now safely
        if (turn.status === 'completed' && !turn.outputWritten) {
          this.scheduleOutputFileWrite(turn);
        }
      }
    }
    return turn;
  }

  notifyTurnWaiters(threadId, turnId) {
    const key = `${threadId}:${turnId}`;
    const waiters = this.turnWaiters.get(key);
    if (!waiters) return;
    for (const fn of waiters) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    waiters.clear();
    this.turnWaiters.delete(key);
  }

  markNetworkProgressResumed(turn) {
    if (!turn?.networkStall?.active) return;
    turn.networkStall.active = false;
    turn.networkStall.startedAtMs = null;
    turn.networkStall.recoveredCount += 1;
    turn.networkStall.alertedInitial = false;
    turn.networkStall.alertedExpired = false;
  }

  recordNetworkStall(turn, message, willRetry = false) {
    const ns = turn.networkStall;
    const now = Date.now();
    const isFreshOnset = !ns.active;
    ns.active = true;
    if (!ns.startedAtMs) ns.startedAtMs = now;
    ns.lastWarningAtMs = now;
    ns.warningCount += 1;
    ns.willRetry = Boolean(willRetry);
    ns.lastMessage = String(message || '').slice(0, 400);

    const elapsedSec = Math.floor((now - ns.startedAtMs) / 1000);
    // Wake waiters early once on fresh onset or once when 15-min patience expires
    if ((isFreshOnset && !ns.alertedInitial) || (elapsedSec >= turn.networkPatienceSec && !ns.alertedExpired)) {
      this.notifyTurnWaiters(turn.threadId, turn.turnId);
    }
  }

  buildNetworkAlert(turn, markNotified = false, includeTime = true) {
    const ns = turn?.networkStall;
    if (!ns) return null;
    if (!ns.active && ns.warningCount === 0) return null;
    if (!ns.active) {
      return {
        active: false,
        recovered: true,
        warning_count: ns.warningCount,
        recovered_count: ns.recoveredCount,
        last_warning: ns.lastMessage
      };
    }
    if (!includeTime) {
      return {
        active: true,
        started_at_ms: ns.startedAtMs,
        patience_seconds: turn.networkPatienceSec || DEFAULT_NETWORK_PATIENCE_SEC,
        warning_count: ns.warningCount,
        will_retry: ns.willRetry,
        last_warning: ns.lastMessage
      };
    }
    const now = Date.now();
    const elapsedSec = ns.startedAtMs ? Math.max(0, Math.floor((now - ns.startedAtMs) / 1000)) : 0;
    const patienceSec = turn.networkPatienceSec || DEFAULT_NETWORK_PATIENCE_SEC;
    const remainingSec = Math.max(0, patienceSec - elapsedSec);
    const exceeded = elapsedSec >= patienceSec;
    if (markNotified) {
      ns.alertedInitial = true;
      if (exceeded) ns.alertedExpired = true;
    }
    return {
      active: true,
      elapsed_seconds: elapsedSec,
      patience_seconds: patienceSec,
      remaining_seconds: remainingSec,
      warning_count: ns.warningCount,
      will_retry: ns.willRetry,
      last_warning: ns.lastMessage,
      recommended_action: exceeded ? 'patience_exceeded_handle_now' : 'notify_user_and_wait'
    };
  }

  async ensureReady(timeoutMs = 20000) {
    this.checkAuthSwitch();
    if (this.backendPausedForAuth) {
      this.backendPausedForAuth = false;
      this.markMonitorChanged();
    }
    if (this.initialized && this.proc && !this.proc.killed && this.proc.exitCode === null) {
      this.touchBackendActivity();
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      let spawnCmd;
      let spawnArgs;
      let env = {
        ...process.env,
        PYTHONIOENCODING: process.env.PYTHONIOENCODING || 'utf-8'
      };

      if (process.env.CODEX_MOCK_SCRIPT && fs.existsSync(process.env.CODEX_MOCK_SCRIPT)) {
        this.codexBin = process.env.CODEX_MOCK_SCRIPT;
        this.codexVersion = 'mock-app-server ' + SERVER_VERSION;
        spawnCmd = process.execPath;
        spawnArgs = [process.env.CODEX_MOCK_SCRIPT];
      } else {
        this.codexBin = resolveCodexBinary();
        try {
          const verRes = spawnSync(this.codexBin, ['--version'], {
            encoding: 'utf8',
            timeout: 5000
          });
          this.codexVersion = (verRes.stdout || verRes.stderr || '').trim();
        } catch {
          this.codexVersion = 'unknown';
        }
        const binDir = path.dirname(this.codexBin);
        env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ''}`;
        spawnCmd = this.codexBin;
        spawnArgs = ['app-server', '--stdio'];
      }

      this.markMonitorChanged();
      const child = spawn(spawnCmd, spawnArgs, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env,
        windowsHide: true
      });
      this.proc = child;

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => this.handleServerLine(line));

      child.stderr.on('data', (chunk) => {
        const txt = chunk.toString('utf8').trim();
        if (txt) stderrLog(`app-server stderr: ${txt.slice(0, 400)}`);
      });

      child.on('exit', (code, signal) => {
        stderrLog(`app-server exited (code=${code}, signal=${signal})`);
        if (this.proc !== child) return;
        this.initialized = false;
        this.proc = null;
        if (this.idleBackendTimer) {
          clearTimeout(this.idleBackendTimer);
          this.idleBackendTimer = null;
        }
        for (const t of this.threads.values()) {
          t.loaded = false;
        }
        for (const [id, pending] of this.pendingRpc.entries()) {
          clearTimeout(pending.timer);
          pending.reject(new Error(`codex app-server exited unexpectedly (code=${code}, signal=${signal})`));
          this.pendingRpc.delete(id);
        }
        for (const [key, waiters] of this.turnWaiters.entries()) {
          for (const fn of waiters) fn();
          waiters.clear();
          this.turnWaiters.delete(key);
        }
      });

      await this.request(
        'initialize',
        {
          clientInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          capabilities: { experimentalApi: true }
        },
        Math.min(20000, Math.max(5000, timeoutMs))
      );

      this.notify('initialized');
      this.initialized = true;
      this.authSig = this.readCodexAuthSig();
      this.touchBackendActivity();
      this.markMonitorChanged();
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  sendRaw(obj) {
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      throw new Error('codex app-server process is not running');
    }
    this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  notify(method, params) {
    const msg = { jsonrpc: '2.0', method };
    if (params !== undefined) msg.params = params;
    this.sendRaw(msg);
  }

  request(method, params, timeoutMs = 30000) {
    this.touchBackendActivity();
    return new Promise((resolve, reject) => {
      const id = this.nextRpcId++;
      const timer = setTimeout(() => {
        this.pendingRpc.delete(id);
        reject(new Error(`codex app-server RPC '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pendingRpc.set(id, { resolve, reject, timer });
      try {
        const msg = { jsonrpc: '2.0', id, method };
        if (params !== undefined) msg.params = params;
        this.sendRaw(msg);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  handleServerLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      stderrLog(`Non-JSON line from app-server: ${trimmed.slice(0, 200)}`);
      return;
    }

    if (msg.id !== undefined && !msg.method) {
      const pending = this.pendingRpc.get(msg.id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRpc.delete(msg.id);
        if (msg.error) {
          pending.reject(new Error(`codex app-server error (${msg.error.code}): ${msg.error.message}`));
        } else {
          pending.resolve(msg.result);
        }
      }
      return;
    }

    if (msg.id !== undefined && msg.method) {
      this.handleServerRequest(msg);
      return;
    }

    if (msg.method) {
      this.handleNotification(msg.method, msg.params || {});
    }
  }

  handleServerRequest(msg) {
    const method = msg.method;
    const params = msg.params || {};
    const threadId = params.threadId;
    const turnId = params.turnId;
    if (threadId && turnId) {
      const turn = this.getOrCreateTurn(threadId, turnId);
      turn.warnings.push(`Auto-declined interactive server request '${method}' in headless subagent mode.`);
      this.markMonitorChanged(turn);
    }

    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      this.sendRaw({ jsonrpc: '2.0', id: msg.id, result: { decision: 'decline' } });
    } else if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
      this.sendRaw({ jsonrpc: '2.0', id: msg.id, result: { decision: 'denied' } });
    } else if (method === 'item/permissions/requestApproval') {
      this.sendRaw({ jsonrpc: '2.0', id: msg.id, result: { permissions: {}, scope: 'turn' } });
    } else if (method === 'item/tool/requestUserInput') {
      this.sendRaw({ jsonrpc: '2.0', id: msg.id, result: { answers: {} } });
    } else {
      this.sendRaw({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Unsupported headless server request: ${method}` }
      });
    }
  }

  handleNotification(method, params) {
    try {
      if (method === 'account/rateLimits/updated') {
        const merged = normalizeQuotaPayload(params, this.quotaState.available ? this.quotaState : null, 'push');
        if (merged) this.setQuotaState(merged);
        return;
      }

      if (method === 'account/updated' || method === 'account/login/completed') {
        // Clear cached quota when account/auth changes
        this.setQuotaState({
          available: false,
          stale: false,
          source: 'none',
          accountId: null,
          planType: params?.planType || null,
          ordinaryUsageAllowed: null,
          spendControlReached: false,
          resetCreditsAvailable: 0,
          bottleneck: null,
          windows: [],
          credits: null,
          updatedAtMs: null,
          error: null
        });
        this.quotaLastAttemptMs = 0;
        return;
      }

      if (method === 'project/changed') {
        this.projectsCache.fetchedAtMs = 0;
        return;
      }

      if (method === 'thread/compacted') {
        const { threadId, turnId } = params;
        if (threadId) {
          const rec = this.getOrCreateThread(threadId);
          const key = turnId || `t_${Date.now()}`;
          if (!rec.compactedTurns.has(key)) {
            rec.compactedTurns.add(key);
            rec.compactionCount = (rec.compactionCount || 0) + 1;
            if (turnId) {
              const turn = this.getOrCreateTurn(threadId, turnId);
              turn.compactionEvents += 1;
            }
            for (const turn of rec.turns.values()) this.turnViews.delete(turn);
            this.markMonitorChanged();
            this.persistThreadsMeta();
          }
        }
        return;
      }

      if (method === 'turn/started') {
        const threadId = params.threadId;
        const turnObj = params.turn || {};
        if (threadId && turnObj.id) {
          const turn = this.getOrCreateTurn(threadId, turnObj.id, { status: 'inProgress' });
          turn.status = turnObj.status || 'inProgress';
        }
        return;
      }

      if (method === 'item/agentMessage/delta') {
        const { threadId, turnId, itemId, delta } = params;
        if (threadId && turnId && typeof delta === 'string') {
          const turn = this.getOrCreateTurn(threadId, turnId);
          this.markNetworkProgressResumed(turn);
          if (itemId && turn.agentDeltaItemId !== itemId) {
            turn.agentDeltaItemId = itemId;
            turn.agentDeltaBuffer = '';
          }
          turn.agentDeltaBuffer += delta;
          this.markMonitorChanged(turn);
        }
        return;
      }

      if (method === 'item/plan/delta') {
        const { threadId, turnId, delta } = params;
        if (threadId && turnId && typeof delta === 'string') {
          const turn = this.getOrCreateTurn(threadId, turnId);
          this.markNetworkProgressResumed(turn);
          turn.planText += delta;
          this.markMonitorChanged(turn);
        }
        return;
      }

      if (method === 'turn/diff/updated') {
        const { threadId, turnId, diff } = params;
        if (threadId && turnId && typeof diff === 'string') {
          const turn = this.getOrCreateTurn(threadId, turnId);
          this.markNetworkProgressResumed(turn);
          turn.diff = diff;
          this.markMonitorChanged(turn);
        }
        return;
      }

      if (method === 'thread/tokenUsage/updated') {
        const { threadId, turnId, tokenUsage } = params;
        if (threadId) {
          const thread = this.getOrCreateThread(threadId);
          thread.tokenUsage = tokenUsage || null;
          if (turnId) {
            const turn = this.getOrCreateTurn(threadId, turnId);
            turn.tokenUsage = tokenUsage || null;
          }
          for (const turn of thread.turns.values()) this.turnViews.delete(turn);
          this.markMonitorChanged();
        }
        return;
      }

      if (method === 'item/completed') {
        const { threadId, turnId, item } = params;
        if (!threadId || !turnId || !item) return;
        const thread = this.getOrCreateThread(threadId);
        const turn = this.getOrCreateTurn(threadId, turnId);
        this.markNetworkProgressResumed(turn);
        this.markMonitorChanged(turn);
        const type = item.type;

        if (type === 'contextCompaction') {
          const itemId = item.id || `cmp_${turnId}_${turn.compactionEvents}`;
          if (!thread.compactionItemIds.has(itemId)) {
            thread.compactionItemIds.add(itemId);
            thread.compactedTurns.add(turnId);
            thread.compactionCount = (thread.compactionCount || 0) + 1;
            for (const otherTurn of thread.turns.values()) this.turnViews.delete(otherTurn);
            turn.compactionEvents += 1;
            this.addMonitorEvent(turn, {
              kind: 'compaction',
              ts: new Date().toISOString(),
              count: thread.compactionCount
            });
            this.persistThreadsMeta();
          }
        } else if (type === 'agentMessage') {
          if (item.phase === 'commentary' && (!turn.agentDeltaItemId || item.id === turn.agentDeltaItemId)) {
            turn.agentDeltaBuffer = '';
            turn.agentDeltaItemId = null;
          }
          if (typeof item.text === 'string' && item.text.length > 0) {
            turn.agentMessages.push({
              id: item.id,
              phase: item.phase || null,
              text: item.text
            });
            if (item.phase === 'commentary') {
              this.addMonitorEvent(turn, {
                kind: 'commentary',
                ts: new Date().toISOString(),
                text: truncateText(item.text, 2000)
              });
            }
          }
        } else if (type === 'plan') {
          if (typeof item.text === 'string') {
            turn.planText = item.text;
          }
        } else if (type === 'commandExecution') {
          const cmdObj = {
            command: item.command || '',
            cwd: item.cwd || null,
            exitCode: item.exitCode ?? null,
            status: item.status || null,
            durationMs: item.durationMs ?? null,
            output: item.aggregatedOutput || ''
          };
          turn.commands.push(cmdObj);
          this.addMonitorEvent(turn, {
            kind: 'command',
            ts: new Date().toISOString(),
            cmd: String(cmdObj.command).replace(/\s+/g, ' ').trim().slice(0, 320),
            exit_code: cmdObj.exitCode,
            duration_s: cmdObj.durationMs != null ? Math.round((cmdObj.durationMs / 1000) * 10) / 10 : null,
            output: truncateText(cmdObj.output, 4000)
          });
        } else if (type === 'fileChange') {
          const changes = Array.isArray(item.changes) ? item.changes : [];
          const evChanges = [];
          for (const ch of changes) {
            const cKind = typeof ch.kind === 'object' ? (ch.kind?.type || 'update') : (ch.kind || ch.type || 'update');
            const cPath = ch.path || ch.filePath || null;
            turn.fileChanges.push({
              path: cPath,
              kind: cKind,
              status: item.status || null
            });
            if (cPath) {
              evChanges.push({
                path: cPath,
                kind: cKind,
                diff: truncateText(ch.diff || ch.unifiedDiff || ch.unified_diff || '', 8000)
              });
            }
          }
          if (evChanges.length > 0) {
            this.addMonitorEvent(turn, {
              kind: 'file_change',
              ts: new Date().toISOString(),
              changes: evChanges
            });
          }
        } else if (type === 'webSearch') {
          turn.webSearches.push({ query: item.query || '' });
        } else if (type === 'mcpToolCall') {
          const mcObj = {
            server: item.server || null,
            tool: item.tool || null,
            status: item.status || null,
            error: item.error || null
          };
          turn.mcpCalls.push(mcObj);
          this.addMonitorEvent(turn, {
            kind: 'mcp',
            ts: new Date().toISOString(),
            server: mcObj.server || 'mcp',
            tool: mcObj.tool || 'call',
            status: mcObj.status || 'completed',
            error: mcObj.error ? String(mcObj.error?.message || mcObj.error).slice(0, 300) : null
          });
        }
        return;
      }

      if (method === 'turn/completed') {
        const threadId = params.threadId;
        const turnObj = params.turn || {};
        if (!threadId || !turnObj.id) return;
        const turn = this.getOrCreateTurn(threadId, turnObj.id);
        turn.status = turnObj.status || 'completed';
        turn.completedAt = new Date().toISOString();
        turn.durationMs = turnObj.durationMs ?? null;
        turn.error = turnObj.error || null;
        if (turn.status === 'completed') {
          this.markNetworkProgressResumed(turn);
        }

        if (turn.agentMessages.length === 0 && Array.isArray(turnObj.items)) {
          for (const item of turnObj.items) {
            if (item && item.type === 'agentMessage' && typeof item.text === 'string') {
              turn.agentMessages.push({
                id: item.id,
                phase: item.phase || null,
                text: item.text
              });
            }
          }
        }

        const threadRec = this.threads.get(threadId);
        if (threadRec) {
          threadRec.lastTurnStatus = turn.status;
          threadRec.updatedAt = turn.completedAt;
        }

        this.persistTurnLog(turn);
        this.markMonitorChanged(turn);
        this.scheduleOutputFileWrite(turn);
        this.persistThreadsMeta();
        this.notifyTurnWaiters(threadId, turnObj.id);

        // Release exclusive thread writer lock cleanly through serialized thread queue
        if (threadRec && !threadRec.ephemeral) {
          this.releaseThread(threadId).catch((err) => {
            stderrLog(`Auto thread/unsubscribe failed for ${threadId}: ${err.message}`);
          });
        }
        return;
      }

      if (method === 'error' || method === 'warning' || method === 'guardianWarning') {
        const threadId = params.threadId;
        const turnId = params.turnId;
        const msg = params.message || params.error?.message || JSON.stringify(params);
        if (threadId && turnId) {
          const turn = this.getOrCreateTurn(threadId, turnId);
          turn.warnings.push(`[${method}] ${msg}`);
          this.markMonitorChanged(turn);
          if (isNetworkFluctuationEvent(method, params, msg)) {
            this.recordNetworkStall(turn, msg, Boolean(params.willRetry));
          }
        } else {
          stderrLog(`${method}: ${msg}`);
        }
      }
    } catch (err) {
      stderrLog(`Error handling notification '${method}': ${err.message}`);
    }
  }

  scheduleOutputFileWrite(turn) {
    if (!turn?.outputFile || turn.outputWritten) return;
    // P0-1 safety: only write output_file when turn succeeded with a formal non-empty agentMessage
    if (turn.status !== 'completed') return;
    const formalMsg =
      turn.agentMessages.length > 0
        ? String(turn.agentMessages[turn.agentMessages.length - 1].text || '')
        : '';
    if (!formalMsg.trim()) return;

    turn.outputWritten = true;
    const targetPath = turn.outputFile;
    enqueueFileWrite(targetPath, () => {
      try {
        const { backupFile } = writeFileAtomicSync(targetPath, formalMsg, { backupExisting: true });
        turn.outputBackupFile = backupFile;
        turn.outputWriteError = null;
      } catch (err) {
        turn.outputWritten = false;
        turn.outputWriteError = err.message;
        stderrLog(`Failed to write output_file ${targetPath}: ${err.message}`);
      }
    });
  }

  async flushPendingFileWrite(targetPath) {
    if (!targetPath) return;
    const key = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
    const pending = fileWriteChains.get(key);
    if (pending) {
      await pending;
    }
  }

  releaseThread(threadId) {
    return this.runThreadOp(threadId, async () => {
      const rec = this.threads.get(threadId);
      if (!this.initialized || !this.proc || this.proc.killed) {
        if (rec) rec.loaded = false;
        return { status: 'notLoaded' };
      }
      if (rec && !rec.loaded) {
        return { status: 'alreadyUnloaded' };
      }
      const res = await this.request('thread/unsubscribe', { threadId }, 10000);
      if (rec) rec.loaded = false;
      return res || { status: 'unsubscribed' };
    });
  }

  persistTurnLog(turn) {
    try {
      const thread = this.threads.get(turn.threadId);
      const safeThread = String(turn.threadId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeTurn = String(turn.turnId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const fp = path.join(LOG_DIR, `${safeThread}_${safeTurn}.json`);
      const payload = {
        ...turn,
        label: thread?.label || null,
        cwd: thread?.cwd || null,
        projectName: thread?.projectName || null,
        sandbox: thread?.sandbox || null,
        approvalMode: thread?.approvalMode || 'never',
        profile: thread?.profile || 'general',
        compactionCount: thread?.compactionCount || 0
      };
      writeFileAtomicSync(fp, JSON.stringify(payload, null, 2), { backupExisting: false });
      turn.logFile = fp;
      if (thread) thread.lastLogFile = fp;
      this.cacheHistoryLog(fp, fs.statSync(fp), payload);
    } catch (err) {
      stderrLog(`Failed to persist turn log: ${err.message}`);
    }
  }

  async waitForTurn(threadId, turnId, maxWaitMs) {
    const clampedMs = Math.max(0, Math.min(MAX_CALL_BUDGET_SEC * 1000, Number(maxWaitMs) || 0));
    const turn = this.getOrCreateTurn(threadId, turnId);
    if (turn.status !== 'inProgress' || clampedMs === 0) {
      if (turn.outputFile) await this.flushPendingFileWrite(turn.outputFile);
      return turn;
    }

    await new Promise((resolve) => {
      const key = `${threadId}:${turnId}`;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const set = this.turnWaiters.get(key);
        if (set) {
          set.delete(finish);
          if (set.size === 0) this.turnWaiters.delete(key);
        }
        resolve();
      };

      const timer = setTimeout(finish, clampedMs);
      let set = this.turnWaiters.get(key);
      if (!set) {
        set = new Set();
        this.turnWaiters.set(key, set);
      }
      set.add(finish);
    });

    if (turn.outputFile) await this.flushPendingFileWrite(turn.outputFile);
    return turn;
  }

  buildDeliverables(turn, uniqueFiles) {
    const failedCommands = (turn.commands || []).filter((c) => c.exitCode != null && c.exitCode !== 0).length;
    const deliverables = {
      files_changed_count: uniqueFiles.length,
      files_changed: uniqueFiles.slice(0, 20),
      commands_run: (turn.commands || []).length,
      commands_failed: failedCommands
    };
    if (turn.outputFile) {
      deliverables.output_file = turn.outputFile;
      deliverables.output_written = Boolean(turn.outputWritten);
      if (turn.outputBackupFile) deliverables.output_backup_file = turn.outputBackupFile;
      if (turn.outputWriteError) deliverables.output_write_error = turn.outputWriteError;
    }
    return deliverables;
  }

  formatTurnSummary(threadId, turnId, options = {}) {
    const includeDiff = options.includeDiff !== false;
    const includeCommandOutputs = Boolean(options.includeCommandOutputs);
    const verbose = Boolean(options.verbose);
    const thread = this.threads.get(threadId);
    const turn = thread?.turns.get(turnId);
    if (!turn) {
      throw new Error(`Unknown thread/turn: ${threadId} / ${turnId}`);
    }

    const isRunning = turn.status === 'inProgress';
    const finalMessage =
      turn.agentMessages.length > 0
        ? turn.agentMessages[turn.agentMessages.length - 1].text
        : turn.agentDeltaBuffer || '';

    const uniqueFiles = [];
    const seenFiles = new Set();
    for (const fc of turn.fileChanges) {
      if (fc.path && !seenFiles.has(fc.path)) {
        seenFiles.add(fc.path);
        uniqueFiles.push(fc.kind ? `${fc.kind}:${fc.path}` : fc.path);
      }
    }

    const cmdMaxLen = verbose ? 500 : (isRunning ? 140 : 180);
    const formatCmd = (c) => {
      const oneLine = String(c.command || '').replace(/\s+/g, ' ').trim();
      const entry = {
        cmd: oneLine.length > cmdMaxLen ? `${oneLine.slice(0, cmdMaxLen)}...` : oneLine,
        rc: c.exitCode
      };
      if (c.durationMs != null) entry.ms = c.durationMs;
      if ((includeCommandOutputs || verbose) && c.output) {
        entry.out = truncateText(c.output, verbose ? 2000 : 600);
      }
      return entry;
    };

    let selectedCmds;
    if (verbose) {
      selectedCmds = turn.commands.map(formatCmd);
    } else if (isRunning) {
      selectedCmds = turn.commands.slice(-3).map(formatCmd);
    } else {
      const failed = turn.commands.filter((c) => c.exitCode != null && c.exitCode !== 0);
      const tail = turn.commands.slice(-8);
      const merged = [...new Set([...failed.slice(-4), ...tail])];
      selectedCmds = merged.map(formatCmd);
    }

    const mcpCounts = {};
    for (const mc of turn.mcpCalls) {
      const k = `${mc.server || 'mcp'}.${mc.tool || 'call'}`;
      mcpCounts[k] = (mcpCounts[k] || 0) + 1;
    }

    const compactionCount = thread?.compactionCount || 0;
    const summary = {
      thread_id: turn.threadId,
      turn_id: turn.turnId,
      status: turn.status,
      model: turn.model,
      effort: turn.effort,
      compaction_count: compactionCount,
      thread_reuse_status:
        compactionCount >= COMPACTION_ROTATE_THRESHOLD ? 'rotate_new_thread' : 'reuse_recommended'
    };
    if (thread?.label) summary.label = thread.label;
    if (thread?.projectName) summary.project = thread.projectName;
    if (thread?.cwd) summary.cwd = thread.cwd;
    if (options.forkedFromThreadId) summary.forked_from_thread_id = options.forkedFromThreadId;
    if (turn.durationMs != null) summary.duration_ms = turn.durationMs;
    if (turn.error) summary.error = turn.error;

    if (finalMessage) {
      const maxMsg = isRunning ? 1500 : (turn.outputFile && !verbose ? 1500 : (verbose ? 16000 : 10000));
      summary.final_message = truncateText(finalMessage, maxMsg);
    }
    if (turn.outputFile) {
      summary.output_file = turn.outputFile;
      summary.output_written = Boolean(turn.outputWritten);
      if (turn.outputBackupFile) summary.output_backup_file = turn.outputBackupFile;
      if (turn.outputWriteError) summary.output_write_error = turn.outputWriteError;
    }

    summary.command_count = turn.commands.length;
    if (selectedCmds.length > 0) {
      summary.recent_commands = selectedCmds;
    }
    if (turn.mcpCalls.length > 0) {
      summary.mcp_call_count = turn.mcpCalls.length;
      summary.mcp_calls = mcpCounts;
    }
    if (uniqueFiles.length > 0) {
      summary.files_changed = uniqueFiles;
    }
    if (!isRunning) {
      summary.deliverables = this.buildDeliverables(turn, uniqueFiles);
    }

    const netAlert = this.buildNetworkAlert(turn, true);
    if (netAlert) {
      summary.network_alert = netAlert;
    }
    if (turn.warnings.length > 0) {
      summary.warnings = turn.warnings.slice(-5);
    }

    const tu = turn.tokenUsage || thread?.tokenUsage;
    if (tu?.total) {
      summary.tokens = {
        in: tu.total.inputTokens,
        cached: tu.total.cachedInputTokens,
        out: tu.total.outputTokens,
        last_ctx: tu.last?.totalTokens ?? null
      };
    }

    if (turn.logFile) summary.log_file = turn.logFile;

    if (includeDiff && turn.diff && (!isRunning || verbose)) {
      summary.diff_preview = truncateText(turn.diff, verbose ? 12000 : 6000);
    }

    if (isRunning) {
      if (netAlert?.active) {
        summary.hint =
          netAlert.recommended_action === 'patience_exceeded_handle_now'
            ? `Network stall exceeded ${netAlert.patience_seconds}s patience. Inform user and interrupt or retry.`
            : `Network fluctuation detected (${netAlert.elapsed_seconds}s / ${netAlert.patience_seconds}s patience). Notify user in main chat so they can decide early, and continue waiting up to ${netAlert.patience_seconds}s before interrupting.`;
      } else {
        summary.hint = `Still running. Call codex_wait_task (up to ${MAX_CALL_BUDGET_SEC}s), codex_steer_task, or codex_interrupt_task.`;
      }
    }

    return summary;
  }

  // ---- Quota & Project Discovery ----

  async refreshQuotaLive(timeoutMs = 5500) {
    if (this.quotaInFlight) return this.quotaInFlight;
    this.quotaLastAttemptMs = Date.now();
    this.quotaInFlight = (async () => {
      try {
        await this.ensureReady(Math.min(timeoutMs, 5000));
        const res = await this.request('account/rateLimits/read', {}, timeoutMs);
        const normalized = normalizeQuotaPayload(res, this.quotaState.available ? this.quotaState : null, 'live');
        if (normalized) {
          this.setQuotaState(normalized);
        } else {
          this.setQuotaState({
            ...this.quotaState,
            available: false,
            stale: false,
            source: 'unavailable',
            error: 'No rate limit windows returned (API key or unsupported plan)'
          });
        }
        return this.quotaState;
      } catch (err) {
        if (this.quotaState.available) {
          const age = Date.now() - (this.quotaState.updatedAtMs || 0);
          this.setQuotaState({
            ...this.quotaState,
            stale: age > QUOTA_STALE_MS,
            error: err?.message || String(err)
          });
        } else {
          this.setQuotaState({
            ...this.quotaState,
            available: false,
            stale: false,
            source: 'error',
            error: err?.message || String(err)
          });
        }
        return this.quotaState;
      } finally {
        this.quotaInFlight = null;
      }
    })();
    return this.quotaInFlight;
  }

  getQuotaFast() {
    this.checkAuthSwitch();
    if (this.backendPausedForAuth) {
      return this.quotaState;
    }
    const now = Date.now();
    const age = this.quotaState.updatedAtMs ? now - this.quotaState.updatedAtMs : Infinity;
    if (this.quotaState.available && age < QUOTA_CACHE_TTL_MS) {
      return this.quotaState;
    }
    // Only auto-refresh when app-server is already running (avoid respawning idle backend every 60s
    // and blocking Codex Desktop account switches). Initial cold fetch still runs once.
    const procRunning = Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null);
    const shouldAutoFetch = procRunning || (this.quotaLastAttemptMs === 0 && !this.quotaState.available);
    if (shouldAutoFetch && now - this.quotaLastAttemptMs >= QUOTA_CACHE_TTL_MS && !this.quotaInFlight) {
      this.refreshQuotaLive(5500).catch(() => {});
    }
    const stale = this.quotaState.available && age > QUOTA_STALE_MS;
    if (stale !== this.quotaState.stale) {
      return this.setQuotaState({ ...this.quotaState, stale });
    }
    return this.quotaState;
  }

  async listProjects(forceRefresh = false, timeoutMs = 15000) {
    const now = Date.now();
    if (!forceRefresh && this.projectsCache.fetchedAtMs > 0 && now - this.projectsCache.fetchedAtMs < 60_000) {
      return {
        project_count: this.projectsCache.list.length,
        projects: this.projectsCache.list
      };
    }
    await this.ensureReady(timeoutMs);
    const res = await this.request('project/list', {}, timeoutMs);
    const projects = (res?.data || []).map((p) => {
      const roots = (p.roots || [])
        .map((r) => (r?.path ? normalizeAbsPath(r.path) : null))
        .filter(Boolean);
      return {
        id: p.id,
        name: p.name || path.basename(roots[0] || p.id),
        primary_root: roots[0] || null,
        roots
      };
    });
    this.projectsCache = { list: projects, fetchedAtMs: now };
    return {
      project_count: projects.length,
      projects
    };
  }

  async resolveProjectTarget(projectQuery, explicitCwd, timeoutMs = 15000) {
    let projects = [];
    try {
      const res = await this.listProjects(false, timeoutMs);
      projects = res.projects || [];
    } catch {
      if (projectQuery) {
        throw new Error(`Unable to query Codex projects for '${projectQuery}'. Provide cwd directly.`);
      }
      return {
        cwd: explicitCwd ? normalizeAbsPath(explicitCwd) : null,
        projectId: null,
        projectName: null
      };
    }

    if (projectQuery && String(projectQuery).trim()) {
      const q = String(projectQuery).trim();
      const ql = q.toLowerCase();
      let matched =
        projects.find((p) => p.id === q) ||
        projects.find((p) => p.name.toLowerCase() === ql) ||
        null;
      if (!matched) {
        const partials = projects.filter((p) => p.name.toLowerCase().includes(ql));
        if (partials.length === 1) {
          matched = partials[0];
        } else if (partials.length > 1) {
          throw new Error(
            `Ambiguous Codex project '${q}'. Matches: ${partials.map((p) => `${p.name} (${p.primary_root})`).join(', ')}`
          );
        }
      }
      if (!matched) {
        throw new Error(
          `Codex project '${q}' not found. Available projects: ${projects.map((p) => p.name).join(', ') || '(none)'}`
        );
      }
      const targetCwd = explicitCwd ? normalizeAbsPath(explicitCwd) : matched.primary_root;
      if (!targetCwd) {
        throw new Error(`Codex project '${matched.name}' has no local root path configured.`);
      }
      return {
        cwd: targetCwd,
        projectId: matched.id,
        projectName: matched.name
      };
    }

    const absCwd = explicitCwd ? normalizeAbsPath(explicitCwd) : null;
    if (absCwd) {
      const matched = projects.find((p) => (p.roots || []).some((r) => samePath(r, absCwd)));
      if (matched) {
        return { cwd: absCwd, projectId: matched.id, projectName: matched.name };
      }
    }
    return { cwd: absCwd, projectId: null, projectName: null };
  }

  // ---- High-level Tool Operations ----

  async listModels(includeHidden = false) {
    await this.ensureReady();
    const res = await this.request('model/list', {
      limit: 100,
      includeHidden: Boolean(includeHidden)
    });
    const models = (res?.data || []).map((m) => ({
      model: m.model || m.id,
      display_name: m.displayName || m.model || m.id,
      is_default: Boolean(m.isDefault),
      hidden: Boolean(m.hidden),
      default_effort: m.defaultReasoningEffort || null,
      supported_efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort)
    }));
    return {
      codex_binary: this.codexBin,
      codex_version: this.codexVersion,
      model_count: models.length,
      models
    };
  }

  computeDeadlines(waitSeconds, defaultSec) {
    const now = Date.now();
    const reqSec = waitSeconds !== undefined ? Number(waitSeconds) : defaultSec;
    const clampedSec = Math.max(0, Math.min(MAX_CALL_BUDGET_SEC, Number.isFinite(reqSec) ? reqSec : defaultSec));
    const hardDeadlineMs = now + MAX_CALL_BUDGET_SEC * 1000;
    const waitDeadlineMs = now + clampedSec * 1000;
    const stepTimeout = (cap = 30000) => Math.max(5000, Math.min(cap, hardDeadlineMs - Date.now()));
    const remainingWaitMs = () => Math.max(0, Math.min(waitDeadlineMs, hardDeadlineMs) - Date.now());
    return { stepTimeout, remainingWaitMs };
  }

  findReusableThreadsForCwd(absCwd) {
    if (!absCwd) return [];
    const targetKey = process.platform === 'win32' ? absCwd.toLowerCase() : absCwd;
    const nowMs = Date.now();
    const matches = [];
    for (const rec of this.threads.values()) {
      if (rec.ephemeral || !rec.cwd) continue;
      const recKey = process.platform === 'win32' ? normalizeAbsPath(rec.cwd).toLowerCase() : normalizeAbsPath(rec.cwd);
      if (recKey !== targetKey) continue;
      if ((rec.compactionCount || 0) >= COMPACTION_ROTATE_THRESHOLD) continue;
      // Skip threads created under a different Codex account after account switch
      if (this.authSig && rec.authSig && rec.authSig !== this.authSig) continue;
      const latestTurn = rec.latestTurnId ? rec.turns.get(rec.latestTurnId) : null;
      const status = latestTurn?.status || rec.lastTurnStatus || 'idle';
      if (status === 'inProgress') continue;
      const updatedMs = Date.parse(rec.updatedAt || rec.createdAt || '');
      if (!Number.isFinite(updatedMs) || nowMs - updatedMs > RECENT_REUSE_WINDOW_MS) continue;
      matches.push({
        thread_id: rec.threadId,
        label: rec.label,
        project: rec.projectName || null,
        model: rec.model || null,
        effort: rec.effort || null,
        profile: rec.profile || 'general',
        compaction_count: rec.compactionCount || 0,
        age_minutes: Math.max(0, Math.round((nowMs - updatedMs) / 60000)),
        updated_at: rec.updatedAt || rec.createdAt
      });
    }
    matches.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    return matches.slice(0, 5);
  }

  async runTask(args) {
    const { stepTimeout, remainingWaitMs } = this.computeDeadlines(args.wait_seconds, 30);
    await this.ensureReady(stepTimeout(20000));

    if ((!args.cwd || !String(args.cwd).trim()) && (!args.project || !String(args.project).trim())) {
      throw new Error('Either cwd or project (Codex project name/ID) is required.');
    }

    const resolved = await this.resolveProjectTarget(args.project, args.cwd, stepTimeout(15000));
    const absCwd = resolved.cwd;
    if (!absCwd || !fs.existsSync(absCwd)) {
      throw new Error(`Working directory does not exist: ${absCwd}`);
    }

    if (!args.force_new_thread && !args.ephemeral) {
      const reusable = this.findReusableThreadsForCwd(absCwd);
      if (reusable.length > 0) {
        return {
          blocked_by_reuse_guard: true,
          reason:
            'Reusable idle Codex thread(s) with compaction_count < 2 already exist in this cwd (updated within 6h). Reusing preserves prompt cache and avoids redundant context reads.',
          cwd: absCwd,
          project: resolved.projectName || null,
          reusable_threads: reusable,
          recommended_action: `Call codex_followup(thread_id="${reusable[0].thread_id}", ...) to continue on the cached thread (supports changing model/effort/profile/developer_instructions on the same thread). Only re-call codex_run_task with force_new_thread: true if this task is genuinely unrelated or an explicit parallel worker.`
        };
      }
    }

    const promptText = resolvePromptText(args.prompt, args.prompt_file);
    const input = buildUserInput(promptText, args.images);
    const finalLabel =
      args.label && String(args.label).trim()
        ? String(args.label).trim()
        : deriveShortLabel(promptText, absCwd);

    const sandbox = args.sandbox || 'workspace-write';
    const approvalMode = args.approval_mode === 'auto_review' ? 'auto_review' : 'never';
    const approvalCfg = resolveApprovalConfig(approvalMode);
    const profile = args.profile || 'general';
    const baseProf = PROFILE_INSTRUCTIONS[profile] || PROFILE_INSTRUCTIONS.general;
    const developerInstructions = args.developer_instructions
      ? `${baseProf}\n\nAdditional orchestrator instructions:\n${args.developer_instructions}`
      : baseProf;

    const threadParams = {
      cwd: absCwd,
      sandbox,
      ...approvalCfg,
      developerInstructions,
      ephemeral: Boolean(args.ephemeral)
    };
    if (args.model) threadParams.model = String(args.model);

    const mcpConfig = buildThreadMcpConfig({
      profile,
      keepAllMcps: Boolean(args.keep_all_mcps),
      enableMcps: args.enable_mcps,
      disableMcps: args.disable_mcps
    });
    if (mcpConfig) {
      threadParams.config = mcpConfig;
    }

    const startRes = await this.request('thread/start', threadParams, stepTimeout(30000));
    const threadId = startRes?.thread?.id;
    if (!threadId) {
      throw new Error(`thread/start did not return thread.id: ${JSON.stringify(startRes)}`);
    }

    const actualModel = startRes.model || args.model || null;
    if (finalLabel && !args.ephemeral) {
      this.request('thread/name/set', { threadId, name: finalLabel }, 10000).catch(() => {});
    }
    this.getOrCreateThread(threadId, {
      label: finalLabel,
      cwd: absCwd,
      projectId: resolved.projectId,
      projectName: resolved.projectName,
      model: actualModel,
      effort: args.effort || startRes.reasoningEffort || null,
      sandbox,
      approvalMode,
      profile,
      ephemeral: Boolean(args.ephemeral),
      loaded: true
    });
    this.persistThreadsMeta();

    const turnParams = {
      threadId,
      input,
      cwd: absCwd,
      ...approvalCfg,
      sandboxPolicy: buildSandboxPolicy(
        sandbox,
        absCwd,
        args.writable_roots,
        args.network_access
      )
    };
    if (args.model) turnParams.model = String(args.model);
    if (args.effort) turnParams.effort = String(args.effort);
    if (!args.allow_computer_use) {
      turnParams.disabledPluginIds = [
        'computer-use@openai-bundled',
        'unified-computer-use@openai-bundled'
      ];
    }
    if (args.output_schema && typeof args.output_schema === 'object') {
      turnParams.outputSchema = args.output_schema;
    }

    const turnRes = await this.request('turn/start', turnParams, stepTimeout(30000));
    const turnId = turnRes?.turn?.id;
    if (!turnId) {
      throw new Error(`turn/start did not return turn.id: ${JSON.stringify(turnRes)}`);
    }

    this.getOrCreateTurn(threadId, turnId, {
      status: turnRes.turn.status || 'inProgress',
      model: args.model || actualModel,
      effort: args.effort || startRes.reasoningEffort || null,
      prompt: promptText,
      promptFile: args.prompt_file ? normalizeAbsPath(args.prompt_file) : null,
      outputFile: args.output_file ? normalizeAbsPath(args.output_file) : null,
      networkPatienceSec: args.network_patience_seconds ?? DEFAULT_NETWORK_PATIENCE_SEC
    });

    await this.waitForTurn(threadId, turnId, remainingWaitMs());

    return this.formatTurnSummary(threadId, turnId, {
      includeDiff: true,
      includeCommandOutputs: Boolean(args.include_command_outputs),
      verbose: Boolean(args.verbose)
    });
  }

  ensureThreadLoaded(threadId, overrides = {}, timeoutMs = 30000) {
    return this.runThreadOp(threadId, async () => {
      const rec = this.threads.get(threadId);
      if (rec && rec.loaded) {
        return rec;
      }
      const resumeParams = {
        threadId,
        excludeTurns: true
      };
      if (overrides.cwd) resumeParams.cwd = normalizeAbsPath(overrides.cwd);
      if (overrides.model) resumeParams.model = String(overrides.model);
      if (overrides.sandbox) resumeParams.sandbox = String(overrides.sandbox);
      // P0-2 fix: do NOT clobber existing thread approvalPolicy unless explicitly overridden
      if (overrides.approvalMode) {
        Object.assign(resumeParams, resolveApprovalConfig(overrides.approvalMode));
      }

      const res = await this.request('thread/resume', resumeParams, timeoutMs);
      const updated = this.getOrCreateThread(threadId, {
        cwd: res.cwd || overrides.cwd || rec?.cwd || null,
        model: res.model || overrides.model || rec?.model || null,
        sandbox: overrides.sandbox || rec?.sandbox || 'workspace-write',
        approvalMode: overrides.approvalMode || rec?.approvalMode || 'never',
        loaded: true
      });
      this.persistThreadsMeta();
      return updated;
    });
  }

  async followupTask(args) {
    const { stepTimeout, remainingWaitMs } = this.computeDeadlines(args.wait_seconds, 30);
    await this.ensureReady(stepTimeout(20000));
    if (!args.thread_id) throw new Error('thread_id is required.');

    let threadId = String(args.thread_id);
    let forkedFromThreadId = null;
    let rec;

    try {
      rec = await this.ensureThreadLoaded(
        threadId,
        {
          cwd: args.cwd,
          model: args.model,
          sandbox: args.sandbox,
          approvalMode: args.approval_mode
        },
        stepTimeout(30000)
      );
    } catch (err) {
      if (args.fork_if_locked && isWriterLockError(err)) {
        const forked = await this.forkThread({
          thread_id: threadId,
          model: args.model,
          cwd: args.cwd,
          sandbox: args.sandbox
        });
        forkedFromThreadId = threadId;
        threadId = forked.thread_id;
        rec = this.threads.get(threadId);
      } else {
        throw err;
      }
    }

    const absCwd = args.cwd ? normalizeAbsPath(args.cwd) : rec.cwd;
    const sandbox = args.sandbox || rec.sandbox || 'workspace-write';
    const approvalMode = args.approval_mode || rec.approvalMode || 'never';
    const approvalCfg = resolveApprovalConfig(approvalMode);
    rec.approvalMode = approvalMode;
    const rawPromptText = resolvePromptText(args.prompt, args.prompt_file);
    const stageDirectives = [];
    if (args.profile && PROFILE_INSTRUCTIONS[args.profile] && args.profile !== rec.profile) {
      stageDirectives.push(`[Stage discipline update -> ${args.profile}]: ${PROFILE_INSTRUCTIONS[args.profile]}`);
      rec.profile = args.profile;
    }
    if (args.developer_instructions && String(args.developer_instructions).trim()) {
      stageDirectives.push(`[Additional instructions]: ${String(args.developer_instructions).trim()}`);
    }
    const promptText = stageDirectives.length
      ? `${stageDirectives.join('\n')}\n\n${rawPromptText}`
      : rawPromptText;
    const input = buildUserInput(promptText, args.images);

    const turnParams = {
      threadId,
      input,
      ...approvalCfg
    };
    if (absCwd) turnParams.cwd = absCwd;
    if (args.model) {
      turnParams.model = String(args.model);
      rec.model = String(args.model);
    }
    if (args.effort) {
      turnParams.effort = String(args.effort);
      rec.effort = String(args.effort);
    }
    if (args.sandbox || args.writable_roots || args.network_access !== undefined) {
      turnParams.sandboxPolicy = buildSandboxPolicy(
        sandbox,
        absCwd,
        args.writable_roots,
        args.network_access
      );
      rec.sandbox = sandbox;
    }
    if (!args.allow_computer_use) {
      turnParams.disabledPluginIds = [
        'computer-use@openai-bundled',
        'unified-computer-use@openai-bundled'
      ];
    }
    if (args.output_schema && typeof args.output_schema === 'object') {
      turnParams.outputSchema = args.output_schema;
    }

    const turnRes = await this.request('turn/start', turnParams, stepTimeout(30000));
    const turnId = turnRes?.turn?.id;
    if (!turnId) {
      throw new Error(`turn/start failed: ${JSON.stringify(turnRes)}`);
    }

    this.getOrCreateTurn(threadId, turnId, {
      status: turnRes.turn.status || 'inProgress',
      model: args.model || rec.model,
      effort: args.effort || rec.effort,
      prompt: promptText,
      promptFile: args.prompt_file ? normalizeAbsPath(args.prompt_file) : null,
      outputFile: args.output_file ? normalizeAbsPath(args.output_file) : null,
      networkPatienceSec: args.network_patience_seconds ?? DEFAULT_NETWORK_PATIENCE_SEC
    });

    await this.waitForTurn(threadId, turnId, remainingWaitMs());

    return this.formatTurnSummary(threadId, turnId, {
      includeDiff: true,
      includeCommandOutputs: Boolean(args.include_command_outputs),
      verbose: Boolean(args.verbose),
      forkedFromThreadId
    });
  }

  async waitTask(args) {
    const { stepTimeout, remainingWaitMs } = this.computeDeadlines(args.wait_seconds, 45);
    await this.ensureReady(stepTimeout(20000));
    if (!args.thread_id) throw new Error('thread_id is required.');
    const threadId = String(args.thread_id);
    const rec = this.threads.get(threadId);
    const turnId = args.turn_id ? String(args.turn_id) : rec?.latestTurnId;

    if (!rec || !turnId || !rec.turns.has(turnId)) {
      const readRes = await this.request('thread/read', { threadId, includeTurns: true }, stepTimeout(20000));
      const t = readRes?.thread;
      if (!t) throw new Error(`Thread not found: ${threadId}`);
      const turns = Array.isArray(t.turns) ? t.turns : [];
      const last = turns[turns.length - 1] || null;
      return {
        thread_id: threadId,
        source: 'persisted_thread_read',
        status: last?.status || t.status || 'unknown',
        turn_id: last?.id || null,
        turn_count: turns.length,
        compaction_count: rec?.compactionCount || 0,
        thread_reuse_status:
          (rec?.compactionCount || 0) >= COMPACTION_ROTATE_THRESHOLD ? 'rotate_new_thread' : 'reuse_recommended',
        preview: t.preview || null
      };
    }

    await this.waitForTurn(threadId, turnId, remainingWaitMs());
    return this.formatTurnSummary(threadId, turnId, {
      includeDiff: args.include_diff !== false,
      includeCommandOutputs: Boolean(args.include_command_outputs),
      verbose: Boolean(args.verbose)
    });
  }

  async steerTask(args) {
    await this.ensureReady();
    if (!args.thread_id) throw new Error('thread_id is required.');
    const threadId = String(args.thread_id);
    const rec = this.threads.get(threadId);
    const expectedTurnId = args.turn_id ? String(args.turn_id) : rec?.latestTurnId;
    if (!expectedTurnId) {
      throw new Error('turn_id is required (no active turn tracked for this thread).');
    }
    const input = buildUserInput(args.prompt, args.images);
    const res = await this.request(
      'turn/steer',
      {
        threadId,
        expectedTurnId,
        input
      },
      20000
    );
    const activeTurn = rec?.turns?.get(expectedTurnId);
    if (activeTurn && args.prompt) {
      if (!Array.isArray(activeTurn.events)) activeTurn.events = [];
      this.addMonitorEvent(activeTurn, {
        kind: 'steer',
        ts: new Date().toISOString(),
        text: String(args.prompt).trim()
      });
      this.markMonitorChanged(activeTurn);
    }
    return {
      thread_id: threadId,
      turn_id: res?.turnId || expectedTurnId,
      steered: true
    };
  }

  async interruptTask(args) {
    await this.ensureReady();
    if (!args.thread_id) throw new Error('thread_id is required.');
    const threadId = String(args.thread_id);
    const rec = this.threads.get(threadId);
    const turnId = args.turn_id ? String(args.turn_id) : rec?.latestTurnId;
    if (!turnId) {
      throw new Error('turn_id is required (no active turn tracked for this thread).');
    }
    await this.request('turn/interrupt', { threadId, turnId }, 20000);
    return {
      thread_id: threadId,
      turn_id: turnId,
      interrupt_requested: true
    };
  }

  async forkThread(args) {
    await this.ensureReady();
    if (!args.thread_id) throw new Error('thread_id is required.');
    const parentId = String(args.thread_id);
    const parent = this.threads.get(parentId);
    const params = {
      threadId: parentId,
      excludeTurns: true
    };
    if (args.last_turn_id) params.lastTurnId = String(args.last_turn_id);
    if (args.model) params.model = String(args.model);
    if (args.cwd) params.cwd = normalizeAbsPath(args.cwd);
    if (args.sandbox) params.sandbox = String(args.sandbox);
    if (args.approval_mode) {
      Object.assign(params, resolveApprovalConfig(args.approval_mode));
    }

    const res = await this.request('thread/fork', params, 30000);
    const newId = res?.thread?.id;
    if (!newId) throw new Error(`thread/fork did not return thread.id: ${JSON.stringify(res)}`);

    const newLabel = args.label || (parent?.label ? `${parent.label}-fork` : null);
    if (newLabel) {
      this.request('thread/name/set', { threadId: newId, name: newLabel }, 10000).catch(() => {});
    }

    this.getOrCreateThread(newId, {
      label: newLabel,
      cwd: res.cwd || params.cwd || parent?.cwd || null,
      projectId: parent?.projectId || null,
      projectName: parent?.projectName || null,
      model: res.model || params.model || parent?.model || null,
      effort: parent?.effort || null,
      sandbox: params.sandbox || parent?.sandbox || 'workspace-write',
      approvalMode: args.approval_mode || parent?.approvalMode || 'never',
      profile: parent?.profile || 'general',
      compactionCount: parent?.compactionCount || 0,
      loaded: true
    });
    this.persistThreadsMeta();

    return {
      parent_thread_id: parentId,
      thread_id: newId,
      label: newLabel,
      model: res.model || null,
      cwd: res.cwd || null
    };
  }

  async revertTurn(args) {
    await this.ensureReady();
    if (!args.thread_id || !args.before_turn_id) {
      throw new Error('thread_id and before_turn_id are required.');
    }
    const threadId = String(args.thread_id);
    await this.ensureThreadLoaded(threadId);
    const res = await this.request(
      'thread/revert',
      {
        threadId,
        beforeTurnId: String(args.before_turn_id)
      },
      20000
    );
    return {
      thread_id: threadId,
      reverted_before_turn_id: String(args.before_turn_id),
      result: res || { ok: true }
    };
  }

  async listTasks(args = {}) {
    const active = [];
    const nowMs = Date.now();
    const recs = [...this.threads.values()].sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
    );
    for (const rec of recs) {
      const latestTurn = rec.latestTurnId ? rec.turns.get(rec.latestTurnId) : null;
      const cc = rec.compactionCount || 0;
      const origin = rec.origin || 'current';
      const updatedMs = Date.parse(rec.updatedAt || rec.createdAt || '') || nowMs;
      const ageHours = Math.round(((nowMs - updatedMs) / 3600000) * 10) / 10;
      const reuseStatus = this.computeReuseStatus(rec, cc);
      active.push({
        thread_id: rec.threadId,
        label: rec.label,
        project: rec.projectName || null,
        origin,
        age_hours: ageHours,
        model: rec.model,
        effort: rec.effort,
        cwd: rec.cwd,
        sandbox: rec.sandbox,
        profile: rec.profile,
        turn_count: rec.turns.size,
        latest_turn_id: rec.latestTurnId,
        latest_status: latestTurn?.status || rec.lastTurnStatus || 'idle',
        compaction_count: cc,
        thread_reuse_status: reuseStatus,
        updated_at: rec.updatedAt || rec.createdAt
      });
    }

    const out = { session_threads: active };
    if (args.include_persisted) {
      await this.ensureReady();
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      const res = await this.request('thread/list', { limit }, 20000);
      out.persisted_threads = (res?.data || []).map((t) => ({
        thread_id: t.id,
        name: t.name || null,
        preview: truncateText(t.preview || '', 200),
        cwd: t.cwd || null,
        updated_at: t.updatedAt || null
      }));
    }
    return out;
  }

  monitorEvents(turn) {
    if (Array.isArray(turn.events) && turn.events.length) {
      const start = Math.max(0, turn.events.length - 80);
      return turn.events.slice(start).map((event, index) =>
        event.id == null ? { ...event, id: String(start + index) } : event
      );
    }
      // Backwards compatibility for pre-v1.0.7 persisted audit logs
      const evs = [];
      for (const mc of turn.mcpCalls || []) {
        evs.push({
          kind: 'mcp',
          ts: turn.startedAt || '',
          server: mc.server || 'mcp',
          tool: mc.tool || 'call',
          status: mc.status || 'completed',
          error: mc.error ? String(mc.error?.message || mc.error).slice(0, 240) : null
        });
      }
      for (const c of turn.commands || []) {
        evs.push({
          kind: 'command',
          ts: turn.startedAt || '',
          cmd: String(c.command || '').replace(/\s+/g, ' ').trim().slice(0, 280),
          exit_code: c.exitCode ?? null,
          duration_s: c.durationMs != null ? Math.round((c.durationMs / 1000) * 10) / 10 : null,
          output: truncateText(c.output || '', 2000)
        });
      }
      if ((turn.fileChanges || []).length > 0) {
        evs.push({
          kind: 'file_change',
          ts: turn.completedAt || turn.startedAt || '',
          changes: (turn.fileChanges || [])
            .map((f) => ({
              path: typeof f === 'string' ? f.replace(/^[a-z]+:/i, '') : (f.path || ''),
              kind: typeof f === 'string' ? 'update' : (f.kind || 'update'),
              diff: ''
            }))
            .filter((x) => x.path)
        });
      }
    return evs.map((event, index) => ({ ...event, id: String(index) })).slice(-80);
  }

  formatTurnForUi(thread, turn) {
    const messages = turn.agentMessages || [];
    const formalMsg = messages.findLast((msg) => msg?.phase !== 'commentary' && msg?.text)?.text || '';
    const finalMsg = formalMsg || turn.agentDeltaBuffer || messages.at(-1)?.text || '';
    const liveText = turn.agentDeltaBuffer || formalMsg;
    const livePreview = liveText.length > 3500 ? '\u2026\n' + liveText.slice(-3498) : liveText;
    const tu = turn.tokenUsage || thread?.tokenUsage;
    const uniqueFiles = [...new Set((turn.fileChanges || [])
      .map((f) => typeof f === 'string' ? f : (f?.path ? (f.kind ? f.kind + ':' + f.path : f.path) : null))
      .filter(Boolean))];
    const compactionCount = thread?.compactionCount ?? turn.compactionCount ?? 0;

    return {
      thread_id: turn.threadId,
      turn_id: turn.turnId,
      view_version: this.monitorEpoch + ':' + (++this.turnViewRevision),
      label: thread?.label || turn.label || null,
      project: thread?.projectName || turn.projectName || null,
      status: turn.status,
      model: turn.model || thread?.model || null,
      effort: turn.effort || thread?.effort || null,
      cwd: thread?.cwd || turn.cwd || null,
      sandbox: thread?.sandbox || turn.sandbox || null,
      approval_mode: thread?.approvalMode || turn.approvalMode || 'never',
      profile: thread?.profile || turn.profile || 'general',
      compaction_count: compactionCount,
      thread_reuse_status:
        compactionCount >= COMPACTION_ROTATE_THRESHOLD ? 'rotate_new_thread' : 'reuse_recommended',
      prompt: truncateText(turn.prompt || '', 20000),
      prompt_file: turn.promptFile || null,
      started_at: turn.startedAt || null,
      started_at_ms: turn.startedAtMs || (turn.startedAt ? Date.parse(turn.startedAt) : null),
      completed_at: turn.completedAt || null,
      duration_ms: turn.durationMs ?? null,
      plan_text: truncateText(turn.planText || '', 3000),
      live_message: turn.status === 'inProgress' ? livePreview : truncateText(finalMsg, 3500),
      full_message: truncateText(turn.status === 'inProgress' ? formalMsg : finalMsg, FULL_MESSAGE_CAP),
      details_truncated: Boolean((turn.status === 'inProgress' ? formalMsg : finalMsg).length > FULL_MESSAGE_CAP),
      events: this.monitorEvents(turn),
      command_count: (turn.commands || []).length,
      mcp_call_count: (turn.mcpCalls || []).length,
      files_changed: uniqueFiles,
      network_alert: this.buildNetworkAlert(turn, false, false),
      warnings: (turn.warnings || []).slice(-10),
      diff_preview: truncateText(turn.diff || '', 15000),
      tokens: tu?.total
        ? {
            in: tu.total.inputTokens,
            cached: tu.total.cachedInputTokens,
            out: tu.total.outputTokens,
            last_ctx: tu.last?.totalTokens ?? null
          }
        : null,
      log_file: turn.logFile || null,
      output_file: turn.outputFile || null
    };
  }

  // The public open tool keeps its pre-1.0.8 turn fields.
  legacyTurnFields(turn, files) {
    const mcpCounts = {};
    for (const mc of turn.mcpCalls || []) {
      const key = (mc.server || 'mcp') + '.' + (mc.tool || 'call');
      mcpCounts[key] = (mcpCounts[key] || 0) + 1;
    }
    return {
      commands: (turn.commands || []).slice(-30).map((c) => ({
        cmd: String(c.command || '').replace(/\s+/g, ' ').trim().slice(0, 240),
        rc: c.exitCode ?? null,
        ms: c.durationMs ?? null
      })),
      mcp_calls_summary: mcpCounts,
      deliverables: this.buildDeliverables(turn, files)
    };
  }

  cacheHistoryLog(fp, stat, data) {
    if (!data?.threadId || !data?.turnId) return;
    const view = this.formatTurnForUi(null, { ...data, logFile: fp });
    this.historyLogs.set(fp, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      view,
      legacy: this.legacyTurnFields(data, view.files_changed)
    });
    if (this.historyLogs.size > HISTORY_LOG_LIMIT) {
      const oldest = [...this.historyLogs].reduce((a, b) => a[1].mtimeMs <= b[1].mtimeMs ? a : b);
      this.historyLogs.delete(oldest[0]);
    }
    this.markMonitorChanged();
  }

  refreshHistoryLogs(force) {
    const now = Date.now();
    if (!force && this.lastHistoryScanMs !== null && now - this.lastHistoryScanMs < HISTORY_SCAN_MS) return;
    this.lastHistoryScanMs = now;

    let entries;
    try {
      entries = fs.readdirSync(LOG_DIR)
        .filter((name) => name.endsWith('.json'))
        .flatMap((name) => {
          const fp = path.join(LOG_DIR, name);
          try {
            return [{ fp, stat: fs.statSync(fp) }];
          } catch (err) {
            if (err.code !== 'ENOENT') throw err;
            return [];
          }
        })
        .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
        .slice(0, HISTORY_LOG_LIMIT);
    } catch (err) {
      stderrLog('Unable to scan Monitor history: ' + err.message);
      return;
    }

    const recent = new Set(entries.map(({ fp }) => fp));
    for (const fp of this.historyLogs.keys()) {
      if (!recent.has(fp)) {
        this.historyLogs.delete(fp);
        this.markMonitorChanged();
      }
    }
    for (const { fp, stat } of entries) {
      const cached = this.historyLogs.get(fp);
      if (cached?.mtimeMs === stat.mtimeMs && cached.size === stat.size) continue;
      try {
        this.cacheHistoryLog(fp, stat, JSON.parse(fs.readFileSync(fp, 'utf8')));
      } catch {
        // A malformed or concurrently replaced log may be retried on the next scan.
      }
    }
  }

  collectMonitorSessions() {
    const turnsByThread = new Map();
    const addTurnEntry = (view) => {
      let turns = turnsByThread.get(view.thread_id);
      if (!turns) turnsByThread.set(view.thread_id, turns = new Map());
      turns.set(view.turn_id, view);
    };

    for (const { view } of this.historyLogs.values()) addTurnEntry(view);
    for (const rec of this.threads.values()) {
      for (const turn of rec.turns.values()) {
        let view = this.turnViews.get(turn);
        if (!view) {
          view = this.formatTurnForUi(rec, turn);
          this.turnViews.set(turn, view);
        }
        addTurnEntry(view);
      }
    }

    const sessions = [];
    for (const [tid, turnMap] of turnsByThread.entries()) {
      const rec = this.threads.get(tid) || null;
      const turns = [...turnMap.values()].sort((a, b) =>
        String(a.started_at || '').localeCompare(String(b.started_at || ''))
      );
      if (turns.length === 0) continue;
      const latest = turns[turns.length - 1];
      const cwd = rec?.cwd || latest.cwd || '';
      const project =
        rec?.projectName ||
        latest.project ||
        (cwd ? path.basename(cwd) : '未分类项目');
      const compactionCount = rec?.compactionCount ?? latest.compaction_count ?? 0;
      const updatedAt = latest.completed_at || latest.started_at || rec?.updatedAt || rec?.createdAt || null;

      const searchSnippets = turns.slice(-4).map((t) =>
        `${String(t.prompt || '').slice(0, 180)} ${String(t.full_message || t.live_message || '').slice(0, 180)}`
      ).join(' ');
      const searchText = [project, cwd, rec?.label || latest.label || '', latest.model || rec?.model || '', tid, searchSnippets]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .slice(0, 1400);

      sessions.push({
        thread_id: tid,
        label: rec?.label || latest.label || deriveShortLabel(turns[0]?.prompt, cwd),
        project,
        cwd,
        origin: rec?.origin || 'historical',
        model: latest.model || rec?.model || null,
        effort: latest.effort || rec?.effort || null,
        profile: rec?.profile || latest.profile || 'general',
        sandbox: rec?.sandbox || latest.sandbox || null,
        approval_mode: rec?.approvalMode || latest.approval_mode || 'never',
        status: latest.status || 'completed',
        compaction_count: compactionCount,
        thread_reuse_status: this.computeReuseStatus(rec, compactionCount),
        turn_count: turns.length,
        latest_turn_id: latest.turn_id,
        updated_at: updatedAt,
        tokens: latest.tokens || null,
        network_alert: latest.network_alert || null,
        search_text: searchText,
        turns_loaded: true,
        turns
      });
    }

    sessions.sort((a, b) => {
      if (a.status === 'inProgress' && b.status !== 'inProgress') return -1;
      if (b.status === 'inProgress' && a.status !== 'inProgress') return 1;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    });

    return sessions.slice(0, 30);
  }

  legacySnapshotSessions(sessions) {
    const historyByTurn = new Map([...this.historyLogs.values()].map(({ view, legacy }) =>
      [view.thread_id + ':' + view.turn_id, legacy]
    ));
    const alertWithTime = (alert) => {
      if (!alert?.active) return alert;
      const elapsed = Math.max(0, Math.floor((Date.now() - alert.started_at_ms) / 1000));
      return {
        ...alert,
        elapsed_seconds: elapsed,
        remaining_seconds: Math.max(0, alert.patience_seconds - elapsed),
        recommended_action: elapsed >= alert.patience_seconds
          ? 'patience_exceeded_handle_now' : 'notify_user_and_wait'
      };
    };
    return sessions.map((session) => {
      const rec = this.threads.get(session.thread_id);
      return {
        ...session,
        network_alert: alertWithTime(session.network_alert),
        turns: session.turns.map((view) => {
          const turn = rec?.turns.get(view.turn_id);
          const fields = turn ? this.legacyTurnFields(turn, view.files_changed)
            : historyByTurn.get(view.thread_id + ':' + view.turn_id);
          return {
            ...view,
            ...fields,
            live_message: view.live_message || truncateText(view.full_message, 3500),
            full_message: turn?.status === 'inProgress'
              ? truncateText(turn.agentDeltaBuffer || view.full_message, 20000) : view.full_message,
            network_alert: alertWithTime(view.network_alert)
          };
        })
      };
    });
  }

  limitMonitorSnapshot(snapshot, legacy) {
    const attachLegacyArrays = () => {
      if (!legacy) return;
      snapshot.session_threads = [];
      snapshot.recent_logs = [];
      for (const session of snapshot.sessions) {
        const list = session.origin === 'current' || session.status === 'inProgress'
          ? snapshot.session_threads : snapshot.recent_logs;
        list.push(session.turns.at(-1));
      }
    };
    // Reserve JSON-RPC and result envelope space. The private text fallback contains the same
    // data as structuredContent, with extra JSON escaping for its string representation.
    const jsonCost = (value) => this.monitorJsonCost(value, legacy);
    const fits = () => {
      attachLegacyArrays();
      return jsonCost(snapshot) <= SNAPSHOT_BUDGET_BYTES - 1024;
    };
    if (fits()) return snapshot;

    snapshot.history_truncated = true;
    snapshot.sessions = snapshot.sessions.map((session) => ({ ...session, turns: [...session.turns] }));
    const oldest = snapshot.sessions.flatMap((session) => session.turns.map((turn, index) => ({
      session, turn, index
    }))).sort((a, b) =>
      Number(a.turn.status === 'inProgress') - Number(b.turn.status === 'inProgress') ||
      String(a.turn.started_at || '').localeCompare(String(b.turn.started_at || ''))
    );
    let excess = jsonCost(snapshot) - (SNAPSHOT_BUDGET_BYTES - 1024);
    // Stage 1: trim heavy events/diffs on oldest turns FIRST, preserving complete full_message replies.
    for (const { session, turn, index } of oldest) {
      if (excess <= 0) break;
      if (!turn.events?.length && !turn.diff_preview && !turn.plan_text) continue;
      const lighter = {
        ...turn,
        view_version: turn.view_version + ':lite',
        events: [],
        warnings: [],
        plan_text: '',
        diff_preview: '',
        details_truncated: true
      };
      session.turns[index] = lighter;
      const weight = legacy && index === session.turns.length - 1 ? 2 : 1;
      excess -= weight * (jsonCost(turn) - jsonCost(lighter));
    }

    // Stage 2: only if full_message text alone still overflows budget, shorten older turns (keep generous 4k preview).
    if (!fits()) {
      excess = jsonCost(snapshot) - (SNAPSHOT_BUDGET_BYTES - 1024);
      for (const { session, index } of oldest) {
        if (excess <= 0) break;
        const turn = session.turns[index];
        const reduced = {
          ...turn,
          view_version: turn.view_version + ':summary',
          prompt: truncateText(turn.prompt, 600),
          live_message: turn.status === 'inProgress' ? turn.live_message.slice(-2000) : truncateText(turn.live_message, 2000),
          full_message: truncateText(turn.full_message, 4000),
          events: [],
          warnings: [],
          plan_text: '',
          diff_preview: '',
          files_changed: [],
          details_truncated: true
        };
        session.turns[index] = reduced;
        const weight = legacy && index === session.turns.length - 1 ? 2 : 1;
        excess -= weight * (jsonCost(turn) - jsonCost(reduced));
      }
    }

    if (!fits()) {
      // Keep the latest turn in each session. Drop old rows only when summaries cannot fit.
      for (const session of snapshot.sessions) session.turns = session.turns.slice(-1);
      while (!fits() && snapshot.sessions.length) snapshot.sessions.pop();
      if (!fits()) {
        snapshot.quota = null;
        snapshot.codex_binary = truncateText(snapshot.codex_binary, 1024);
        snapshot.codex_version = truncateText(snapshot.codex_version, 1024);
      }
    }
    return snapshot;
  }

  monitorJsonCost(value, legacy = false) {
    const json = JSON.stringify(value);
    return Buffer.byteLength(json) + (legacy ? 0 : Buffer.byteLength(JSON.stringify(json)));
  }

  getTurnDetail(threadId, turnId) {
    const tid = String(threadId || '').trim();
    const uid = String(turnId || '').trim();
    if (!tid || !uid) throw new Error('thread_id and turn_id are required.');

    let sourceTurn = this.threads.get(tid)?.turns.get(uid) || null;
    let logFile = sourceTurn?.logFile || null;

    if (!sourceTurn) {
      for (const [fp, entry] of this.historyLogs.entries()) {
        if (entry.view.thread_id === tid && entry.view.turn_id === uid) {
          logFile = fp;
          break;
        }
      }
      if (!logFile) {
        const directPath = path.join(LOG_DIR, `${tid}_${uid}.json`);
        if (fs.existsSync(directPath)) logFile = directPath;
      }
      if (logFile && fs.existsSync(logFile)) {
        sourceTurn = JSON.parse(fs.readFileSync(logFile, 'utf8'));
      }
    }

    if (!sourceTurn) {
      throw new Error(`Turn detail not found for ${tid} / ${uid}`);
    }

    const messages = sourceTurn.agentMessages || [];
    const formalMsg = messages.findLast((msg) => msg?.phase !== 'commentary' && msg?.text)?.text || '';
    const fullMessage = formalMsg || sourceTurn.agentDeltaBuffer || messages.at(-1)?.text || '';
    const uniqueFiles = [...new Set((sourceTurn.fileChanges || [])
      .map((f) => typeof f === 'string' ? f : (f?.path ? (f.kind ? f.kind + ':' + f.path : f.path) : null))
      .filter(Boolean))];

    return {
      thread_id: tid,
      turn_id: uid,
      view_version: `${this.monitorEpoch}:detail:${++this.turnViewRevision}`,
      prompt: String(sourceTurn.prompt || ''),
      full_message: fullMessage,
      live_message: fullMessage,
      plan_text: String(sourceTurn.planText || ''),
      events: this.monitorEvents(sourceTurn),
      diff_preview: truncateText(sourceTurn.diff || '', 40000),
      files_changed: uniqueFiles,
      warnings: (sourceTurn.warnings || []).slice(-10),
      log_file: logFile || sourceTurn.logFile || null,
      details_truncated: false,
      full_loaded: true
    };
  }

  async backendControl(action) {
    if (action === 'release') {
      this.shutdownBackend('user_release_for_account_switch', { pauseForAuth: true });
      return {
        ok: true,
        action: 'release',
        backend_state: this.backendStateLabel(),
        quota: this.quotaState
      };
    }
    if (action === 'reconnect') {
      this.backendPausedForAuth = false;
      this.checkAuthSwitch();
      if (this.proc && !this.hasActiveTurns()) {
        this.shutdownBackend('user_reconnect', { pauseForAuth: false });
      }
      await this.ensureReady(12000);
      const quota = await this.refreshQuotaLive(6000);
      this.markMonitorChanged();
      return {
        ok: true,
        action: 'reconnect',
        backend_state: this.backendStateLabel(),
        quota
      };
    }
    throw new Error(`Unknown backend action: ${action}`);
  }

  buildMonitorSnapshot({ lastFingerprint = '', force = false, legacy = false, selectedThreadId = '' } = {}) {
    this.checkAuthSwitch();
    this.refreshHistoryLogs(force);
    const quota = this.getQuotaFast();
    const backendState = this.backendStateLabel();

    if (this.monitorSessions?.revision !== this.monitorRevision) {
      this.monitorSessions = { revision: this.monitorRevision, sessions: this.collectMonitorSessions() };
    }
    const allSessions = this.monitorSessions.sessions;
    const requested = typeof selectedThreadId === 'string' ? selectedThreadId.trim() : '';
    const resolvedSelectedId = legacy
      ? 'legacy'
      : (allSessions.some((s) => s.thread_id === requested)
        ? requested
        : (allSessions.find((s) => s.status === 'inProgress')?.thread_id || allSessions[0]?.thread_id || ''));

    const monitorVersion = `${this.monitorEpoch}:${this.monitorRevision}:${resolvedSelectedId}:${backendState}`;
    const fingerprint = `${monitorVersion}:${this.quotaRevision}`;
    if (!legacy && !force && lastFingerprint === fingerprint) {
      return { changed: false, fingerprint };
    }
    if (!legacy && !force && typeof lastFingerprint === 'string' && lastFingerprint.startsWith(monitorVersion + ':')) {
      const update = { changed: true, quota_only: true, fingerprint, quota, backend_state: backendState };
      if (this.monitorJsonCost(update) > SNAPSHOT_BUDGET_BYTES - 1024) update.quota = null;
      return update;
    }

    const projectedSessions = legacy
      ? this.legacySnapshotSessions(allSessions)
      : allSessions.map((session) => (
        session.thread_id === resolvedSelectedId
          ? { ...session, turns_loaded: true }
          : { ...session, turns_loaded: false, turns: [] }
      ));

    const snapshot = this.limitMonitorSnapshot({
      changed: true,
      fingerprint,
      server_version: SERVER_VERSION,
      codex_version: this.codexVersion || null,
      codex_binary: this.codexBin || null,
      backend_state: backendState,
      selected_thread_id: legacy ? null : resolvedSelectedId,
      updated_at: new Date().toISOString(),
      quota,
      sessions: projectedSessions
    }, legacy);
    if (legacy && snapshot.history_truncated) snapshot.fingerprint = 'open:' + fingerprint;
    return snapshot;
  }
}

const codex = new CodexAppServerClient();

// ---------------------------------------------------------------------------
// MCP Tool Definitions
// ---------------------------------------------------------------------------
const TOOLS = [
  {
    name: 'codex_list_models',
    description:
      'List all locally available OpenAI Codex models and their supported reasoning efforts from the live codex app-server.',
    inputSchema: {
      type: 'object',
      properties: {
        include_hidden: {
          type: 'boolean',
          description: 'Include hidden/legacy models if true (default false).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_list_projects',
    description:
      'List Codex Desktop projects (name, id, local root paths) from the live codex app-server so tasks can be routed directly by Codex project name.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: 'Bypass 60s cache and query project/list live (default false).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_run_task',
    description:
      'Spawn a new stateful Codex subagent thread and start executing a task. ALWAYS prefer codex_followup on an existing related thread in the same project/cwd until compaction_count >= 2 (even when shifting from exploration/FEM to derivation/paper writing/plotting). Includes an automatic reuse guard that returns reusable thread IDs unless force_new_thread is true.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Clear task brief: objective, input paths, constraints, acceptance criteria, and required report items. Optional if prompt_file is provided.'
        },
        prompt_file: {
          type: 'string',
          description: 'Optional UTF-8 file path containing a large task prompt/context pack.'
        },
        output_file: {
          type: 'string',
          description: 'Optional file path where formal final_message is written atomically on successful completion (backs up existing file as .bak).'
        },
        cwd: {
          type: 'string',
          description: 'Absolute working directory for the Codex worker. Optional if project is provided.'
        },
        project: {
          type: 'string',
          description: 'Optional Codex project name or ID from codex_list_projects (resolves primary root as cwd if cwd omitted).'
        },
        model: {
          type: 'string',
          description: 'Specific Codex model ID (use codex_list_models to see valid IDs). Omit to use default.'
        },
        effort: {
          type: 'string',
          description: 'Reasoning effort supported by the model (e.g. low, medium, high, xhigh, max, ultra).'
        },
        sandbox: {
          type: 'string',
          enum: ['read-only', 'workspace-write', 'danger-full-access'],
          description: 'Sandbox mode (default: workspace-write).'
        },
        approval_mode: {
          type: 'string',
          enum: ['never', 'auto_review'],
          description: 'Permission approval policy: never (default) or auto_review (Codex Guardian auto-reviews routine escalations).'
        },
        writable_roots: {
          type: 'array',
          items: { type: 'string' },
          description: 'Additional writable directories when sandbox is workspace-write.'
        },
        network_access: {
          type: 'boolean',
          description: 'Allow network access inside sandbox (default: false).'
        },
        profile: {
          type: 'string',
          enum: ['general', 'fem', 'paper'],
          description: 'Worker discipline preset: fem, paper, or general.'
        },
        developer_instructions: {
          type: 'string',
          description: 'Additional developer-level rules appended to the chosen profile.'
        },
        images: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional local image file paths attached to the prompt.'
        },
        output_schema: {
          type: 'object',
          description: 'Optional JSON Schema constraining Codex final response format.'
        },
        label: {
          type: 'string',
          description: 'Short human-readable task label (auto-generated from prompt if omitted).'
        },
        ephemeral: {
          type: 'boolean',
          description: 'If true, do not persist thread rollout to Codex disk history (default: false).'
        },
        wait_seconds: {
          type: 'number',
          description: 'End-to-end seconds to wait before returning (0-145, default 30). Use 0 for async dispatch.'
        },
        network_patience_seconds: {
          type: 'number',
          description: 'Patience window in seconds during transient network stalls before recommending interrupt (default: 900 = 15 min).'
        },
        include_command_outputs: {
          type: 'boolean',
          description: 'Include truncated command stdout/stderr (default: false).'
        },
        verbose: {
          type: 'boolean',
          description: 'Return full command list and larger diff instead of compact summary (default: false).'
        },
        keep_all_mcps: {
          type: 'boolean',
          description: 'When profile=paper, keep engineering MCPs (abaqus/rhino/matlab) enabled instead of pruning them.'
        },
        enable_mcps: {
          type: 'array',
          items: { type: 'string' },
          description: 'Explicitly enable specific configured Codex MCP servers for this thread.'
        },
        disable_mcps: {
          type: 'array',
          items: { type: 'string' },
          description: 'Explicitly disable specific configured Codex MCP servers for this thread.'
        },
        allow_computer_use: {
          type: 'boolean',
          description: 'Allow Codex Computer Use plugins (default: false).'
        },
        force_new_thread: {
          type: 'boolean',
          description: 'Bypass the same-cwd thread-reuse guard (default: false). Set true ONLY for a genuinely unrelated topic or an explicit parallel worker.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_followup',
    description:
      'Continue work on an existing Codex thread while preserving its full prompt cache and context (ALWAYS preferred for related follow-up tasks, stage transitions like exploration -> derivation -> paper writing -> review -> plotting, until compaction_count >= 2). Supports changing model/effort/profile/developer_instructions on the same thread and fork_if_locked.',
    inputSchema: {
      type: 'object',
      required: ['thread_id'],
      properties: {
        thread_id: {
          type: 'string',
          description: 'Existing Codex thread ID (automatically resumed if needed).'
        },
        fork_if_locked: {
          type: 'boolean',
          description: 'If true and the thread is locked by another writer (e.g. open in Codex Desktop), automatically fork and continue on the new branch (default: false).'
        },
        prompt: {
          type: 'string',
          description: 'Follow-up task, rework feedback, or next-step instructions. Optional if prompt_file is provided.'
        },
        prompt_file: {
          type: 'string',
          description: 'Optional UTF-8 file path containing follow-up brief/context.'
        },
        output_file: {
          type: 'string',
          description: 'Optional file path where formal final_message is written atomically on completion.'
        },
        approval_mode: {
          type: 'string',
          enum: ['never', 'auto_review'],
          description: 'Optional approval policy override (never or auto_review).'
        },
        model: {
          type: 'string',
          description: 'Optional model override for this and subsequent turns.'
        },
        effort: {
          type: 'string',
          description: 'Optional reasoning effort override for this and subsequent turns.'
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory override.'
        },
        sandbox: {
          type: 'string',
          enum: ['read-only', 'workspace-write', 'danger-full-access'],
          description: 'Optional sandbox override.'
        },
        writable_roots: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional additional writable roots.'
        },
        network_access: {
          type: 'boolean',
          description: 'Optional network access override.'
        },
        images: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional local image paths attached to the follow-up.'
        },
        output_schema: {
          type: 'object',
          description: 'Optional JSON Schema for structured output.'
        },
        wait_seconds: {
          type: 'number',
          description: 'End-to-end seconds to wait before returning (0-145, default 30).'
        },
        network_patience_seconds: {
          type: 'number',
          description: 'Patience window in seconds during transient network stalls (default: 900 = 15 min).'
        },
        include_command_outputs: {
          type: 'boolean',
          description: 'Include truncated command outputs (default: false).'
        },
        verbose: {
          type: 'boolean',
          description: 'Return full command list instead of compact summary (default: false).'
        },
        allow_computer_use: {
          type: 'boolean',
          description: 'Allow Codex Computer Use plugins (default: false).'
        },
        profile: {
          type: 'string',
          enum: ['general', 'fem', 'paper'],
          description: 'Optional stage discipline shift (e.g. fem -> paper) applied on the same cached thread without starting a new thread.'
        },
        developer_instructions: {
          type: 'string',
          description: 'Optional additional stage instructions prepended for this turn on the same cached thread.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_wait_task',
    description:
      'Wait up to wait_seconds (<=145s) for a running Codex turn to complete or return early on fresh network-stall alert so orchestrator can notify the user. Set wait_seconds=0 for an instant progress snapshot.',
    inputSchema: {
      type: 'object',
      required: ['thread_id'],
      properties: {
        thread_id: { type: 'string', description: 'Codex thread ID.' },
        turn_id: { type: 'string', description: 'Optional turn ID (defaults to latest turn on thread).' },
        wait_seconds: {
          type: 'number',
          description: 'Seconds to wait (0-145, default 45). Use 0 for instant snapshot.'
        },
        include_diff: {
          type: 'boolean',
          description: 'Include unified diff preview on completion (default: true).'
        },
        include_command_outputs: {
          type: 'boolean',
          description: 'Include truncated command outputs (default: false).'
        },
        verbose: {
          type: 'boolean',
          description: 'Return full command list and larger diff (default: false).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_steer_task',
    description:
      'Inject live mid-flight guidance into a currently running Codex turn without interrupting or restarting it.',
    inputSchema: {
      type: 'object',
      required: ['thread_id', 'prompt'],
      properties: {
        thread_id: { type: 'string', description: 'Codex thread ID.' },
        turn_id: { type: 'string', description: 'Active turn ID (defaults to latest tracked turn).' },
        prompt: { type: 'string', description: 'Mid-flight correction or constraint to inject.' },
        images: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional local image paths.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_interrupt_task',
    description: 'Interrupt/cancel a running Codex turn cleanly.',
    inputSchema: {
      type: 'object',
      required: ['thread_id'],
      properties: {
        thread_id: { type: 'string', description: 'Codex thread ID.' },
        turn_id: { type: 'string', description: 'Active turn ID (defaults to latest tracked turn).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_fork_thread',
    description:
      'Fork an existing Codex thread into a new independent branch (e.g., for A/B revisions or alternative parameter studies, optionally switching models).',
    inputSchema: {
      type: 'object',
      required: ['thread_id'],
      properties: {
        thread_id: { type: 'string', description: 'Source Codex thread ID.' },
        last_turn_id: { type: 'string', description: 'Optional turn ID to fork through (inclusive).' },
        model: { type: 'string', description: 'Optional model for the forked thread.' },
        cwd: { type: 'string', description: 'Optional working directory for the forked thread.' },
        sandbox: {
          type: 'string',
          enum: ['read-only', 'workspace-write', 'danger-full-access']
        },
        approval_mode: {
          type: 'string',
          enum: ['never', 'auto_review']
        },
        label: { type: 'string', description: 'Optional label for the new forked thread.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_revert_turn',
    description:
      'Revert Codex thread history before a bad turn (excludes before_turn_id and any later turns from conversation history). Note: check filesystem/git state separately if files were modified.',
    inputSchema: {
      type: 'object',
      required: ['thread_id', 'before_turn_id'],
      properties: {
        thread_id: { type: 'string', description: 'Codex thread ID.' },
        before_turn_id: { type: 'string', description: 'Turn ID to exclude along with all subsequent turns.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_list_tasks',
    description:
      'List tracked Codex subagent threads (persisted across restarts) with compaction_count and thread_reuse_status so orchestrator can reuse contextual threads until 2 compactions, and optionally list persisted Codex threads.',
    inputSchema: {
      type: 'object',
      properties: {
        include_persisted: {
          type: 'boolean',
          description: 'Also query persisted threads from Codex history (default: false).'
        },
        limit: {
          type: 'number',
          description: 'Maximum persisted threads to return (1-50, default 20).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'codex_open_monitor',
    title: 'Codex Monitor',
    description:
      'Open or refresh the interactive Codex Monitor dashboard in the Antigravity side pane (also accessible from the side pane "+" menu and left sidebar) with live Codex quota, network-stall alerts, compaction counters, commands, diffs, and steer/interrupt controls.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    },
    _meta: {
      ui: { resourceUri: MONITOR_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Codex Monitor' },
          { type: 'global', title: 'Codex Monitor' }
        ]
      }
    }
  },
  {
    name: 'codex_app_snapshot',
    description: 'Internal app-only snapshot tool for Codex Monitor UI (supports incremental fingerprint polling and per-selected-thread full turns).',
    inputSchema: {
      type: 'object',
      properties: {
        last_fingerprint: { type: 'string' },
        force: { type: 'boolean', description: 'Rescan the local history and return a full snapshot.' },
        selected_thread_id: { type: 'string', description: 'Selected thread ID whose full turns should be included.' }
      },
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  {
    name: 'codex_app_turn_detail',
    description: 'Internal app-only tool to load complete untruncated reply/prompt/events for a specific turn directly inside Codex Monitor.',
    inputSchema: {
      type: 'object',
      required: ['thread_id', 'turn_id'],
      properties: {
        thread_id: { type: 'string' },
        turn_id: { type: 'string' }
      },
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  {
    name: 'codex_app_backend_control',
    description: 'Internal app-only tool to release or reconnect the background codex app-server process for safe Codex Desktop account switching.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['release', 'reconnect'] }
      },
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  {
    name: 'codex_app_refresh_quota',
    description: 'Internal app-only live quota refresh tool for Codex Monitor UI.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  {
    name: 'codex_app_steer',
    description: 'Internal app-only steer tool for Codex Monitor UI.',
    inputSchema: {
      type: 'object',
      required: ['thread_id', 'prompt'],
      properties: {
        thread_id: { type: 'string' },
        turn_id: { type: 'string' },
        prompt: { type: 'string' }
      },
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  {
    name: 'codex_app_interrupt',
    description: 'Internal app-only interrupt tool for Codex Monitor UI.',
    inputSchema: {
      type: 'object',
      required: ['thread_id'],
      properties: {
        thread_id: { type: 'string' },
        turn_id: { type: 'string' }
      },
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  },
  {
    name: 'codex_app_open_desktop',
    description: 'Internal app-only tool to open a Codex thread in Codex Desktop via codex:// deep link.',
    inputSchema: {
      type: 'object',
      required: ['thread_id'],
      properties: {
        thread_id: { type: 'string' }
      },
      additionalProperties: false
    },
    _meta: {
      ui: { visibility: ['app'] }
    }
  }
];

// ---------------------------------------------------------------------------
// MCP JSON-RPC 2.0 Stdio Server Loop
// ---------------------------------------------------------------------------
function sendMcp(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendMcpResult(id, result) {
  sendMcp({ jsonrpc: '2.0', id, result });
}

function sendMcpError(id, code, message) {
  sendMcp({ jsonrpc: '2.0', id, error: { code, message } });
}

function openThreadInCodexDesktop(threadId) {
  const id = String(threadId || '').trim();
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)) {
    throw new Error('Invalid thread_id for Codex deep link.');
  }
  const url = `codex://threads/${id}`;
  const cmd = process.platform === 'win32'
    ? 'explorer.exe'
    : process.platform === 'darwin'
      ? 'open'
      : 'xdg-open';
  const child = spawn(cmd, [url], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return { opened: true, thread_id: id, url };
}

async function handleToolCall(name, args) {
  switch (name) {
    case 'codex_list_models':
      return await codex.listModels(args?.include_hidden);
    case 'codex_list_projects':
      return await codex.listProjects(Boolean(args?.refresh));
    case 'codex_run_task':
      return await codex.runTask(args || {});
    case 'codex_followup':
      return await codex.followupTask(args || {});
    case 'codex_wait_task':
      return await codex.waitTask(args || {});
    case 'codex_steer_task':
      return await codex.steerTask(args || {});
    case 'codex_interrupt_task':
      return await codex.interruptTask(args || {});
    case 'codex_fork_thread':
      return await codex.forkThread(args || {});
    case 'codex_revert_turn':
      return await codex.revertTurn(args || {});
    case 'codex_list_tasks':
      return await codex.listTasks(args || {});
    case 'codex_open_monitor':
      return codex.buildMonitorSnapshot({ legacy: true });
    case 'codex_app_snapshot':
      return codex.buildMonitorSnapshot({
        lastFingerprint: args?.last_fingerprint,
        force: args?.force === true,
        selectedThreadId: args?.selected_thread_id || ''
      });
    case 'codex_app_turn_detail':
      return codex.getTurnDetail(args?.thread_id, args?.turn_id);
    case 'codex_app_backend_control':
      return await codex.backendControl(args?.action);
    case 'codex_app_refresh_quota':
      codex.backendPausedForAuth = false;
      return { quota: await codex.refreshQuotaLive(6000), backend_state: codex.backendStateLabel() };
    case 'codex_app_steer':
      return await codex.steerTask(args || {});
    case 'codex_app_interrupt':
      return await codex.interruptTask(args || {});
    case 'codex_app_open_desktop':
      return openThreadInCodexDesktop(args?.thread_id);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleMcpMessage(msg) {
  const { id, method, params } = msg;

  if (id === undefined) {
    return;
  }

  try {
    if (method === 'initialize') {
      sendMcpResult(id, {
        protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false }
        },
        serverInfo: {
          name: SERVER_NAME,
          version: SERVER_VERSION
        }
      });
      return;
    }

    if (method === 'ping') {
      sendMcpResult(id, {});
      return;
    }

    if (method === 'tools/list') {
      sendMcpResult(id, { tools: TOOLS });
      return;
    }

    if (method === 'resources/list') {
      sendMcpResult(id, {
        resources: [
          {
            uri: MONITOR_URI,
            name: 'Codex Monitor',
            description: 'Interactive live monitor and control panel for local Codex subagents.',
            mimeType: MONITOR_MIME,
            _meta: { ui: { prefersBorder: false } }
          }
        ]
      });
      return;
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (uri !== MONITOR_URI) {
        sendMcpError(id, -32602, `Unknown resource URI: ${uri}`);
        return;
      }
      let html;
      try {
        html = fs.readFileSync(MONITOR_HTML_PATH, 'utf8');
      } catch (err) {
        sendMcpError(id, -32603, err.code === 'ENOENT'
          ? `Monitor UI bundle not found at ${MONITOR_HTML_PATH}` : err.message);
        return;
      }
      sendMcpResult(id, {
        contents: [
          {
            uri: MONITOR_URI,
            mimeType: MONITOR_MIME,
            text: html,
            _meta: { ui: { prefersBorder: false } }
          }
        ]
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const resultObj = await handleToolCall(toolName, toolArgs);
        if (toolName === 'codex_open_monitor') {
          const running = (resultObj.session_threads || []).filter((t) => t.status === 'inProgress').length;
          const compact = {
            monitor_opened: true,
            active_running: running,
            session_count: (resultObj.session_threads || []).length,
            recent_log_count: (resultObj.recent_logs || []).length,
            quota_remaining_pct: resultObj.quota?.bottleneck?.remainingPercent ?? null
          };
          sendMcpResult(id, {
            content: [{ type: 'text', text: JSON.stringify(compact) }],
            structuredContent: resultObj,
            isError: false
          });
        } else {
          sendMcpResult(id, {
            content: [{ type: 'text', text: JSON.stringify(resultObj) }],
            isError: false
          });
        }
      } catch (err) {
        sendMcpResult(id, {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ error: err?.message || String(err), tool: toolName })
            }
          ],
          isError: true
        });
      }
      return;
    }

    sendMcpError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    sendMcpError(id, -32603, err?.message || String(err));
  }
}

const stdinRl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
stdinRl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (err) {
    stderrLog(`Invalid JSON from MCP client: ${err.message}`);
    return;
  }
  handleMcpMessage(msg).catch((err) => {
    stderrLog(`Unhandled MCP error: ${err.message}`);
  });
});

function cleanup() {
  if (codex.proc && !codex.proc.killed) {
    try {
      codex.proc.terminate?.();
      codex.proc.kill();
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
stdinRl.on('close', cleanup);
