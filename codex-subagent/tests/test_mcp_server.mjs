#!/usr/bin/env node
/**
 * Automated end-to-end integration tests for codex-subagent MCP server v1.0.8
 * Uses tests/mock_app_server.mjs (no external deps, zero Codex quota consumed).
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(PLUGIN_ROOT, 'server', 'codex_subagent_mcp.mjs');
const MOCK_PATH = path.join(__dirname, 'mock_app_server.mjs');

function startMcpServer({ dataDir, projectRoot }) {
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: {
      ...process.env,
      CODEX_SUBAGENT_DATA_DIR: dataDir,
      CODEX_MOCK_SCRIPT: MOCK_PATH,
      MOCK_PROJECT_ROOT: projectRoot
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;
  let stderr = '';

  child.stderr.on('data', (d) => {
    stderr += d.toString('utf8');
  });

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
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`RPC timeout: ${method}\nstderr: ${stderr}`)), 10000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  const callTool = async (name, args = {}) => {
    const res = await rpc('tools/call', { name, arguments: args });
    const parsed = res.result?.structuredContent || JSON.parse(res.result.content[0].text);
    return { isError: Boolean(res.result?.isError), data: parsed };
  };

  const stop = () => {
    try {
      child.kill();
    } catch {
      // ignore
    }
  };

  return { rpc, callTool, stop };
}

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-subagent-test-'));
  const dataDir = path.join(tmpRoot, 'data');
  const projectRoot = path.join(tmpRoot, 'DemoProj');
  fs.mkdirSync(projectRoot, { recursive: true });

  let srv;
  try {
    srv = startMcpServer({ dataDir, projectRoot });
    // 1. Handshake, tools, and UI resource
    const init = await srv.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-runner', version: '1.0.0' }
    });
    assert.equal(init.result.serverInfo.version, '1.0.9');
    const toolsList = await srv.rpc('tools/list');
    const toolNames = toolsList.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes('codex_list_projects'));
    assert.ok(toolNames.includes('codex_app_refresh_quota'));
    assert.ok(toolNames.includes('codex_app_open_desktop'));
    assert.ok(toolNames.includes('codex_app_turn_detail'));
    assert.ok(toolNames.includes('codex_app_backend_control'));
    const badOpen = await srv.callTool('codex_app_open_desktop', { thread_id: 'bad id; rm -rf' });
    assert.equal(badOpen.isError, true);
    const openTool = toolsList.result.tools.find((t) => t.name === 'codex_open_monitor');
    assert.equal(openTool._meta['com.google.antigravity/ui'].entrypoints.length, 2);

    const resRead = await srv.rpc('resources/read', { uri: 'ui://codex-subagent/monitor.html' });
    assert.equal(resRead.result.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(resRead.result.contents[0].text.length > 10000);

    // 2. Native project/list routing + auto short label
    const projRes = await srv.callTool('codex_list_projects', {});
    assert.equal(projRes.isError, false);
    assert.equal(projRes.data.projects[0].name, 'DemoProj');

    // 3. P0-1: output_file race (turn/started + completed before turn/start RPC returns) + backup
    const outFile = path.join(projectRoot, 'report.md');
    fs.writeFileSync(outFile, 'ORIGINAL_CONTENT', 'utf8');
    const raceRes = await srv.callTool('codex_run_task', {
      project: 'DemoProj',
      prompt: '[RACE_OUTPUT] Generate clean summary report',
      output_file: outFile,
      wait_seconds: 10
    });
    assert.equal(raceRes.isError, false);
    assert.equal(raceRes.data.status, 'completed');
    assert.equal(raceRes.data.project, 'DemoProj');
    assert.ok(raceRes.data.label && raceRes.data.label.includes('RACE_OUTPUT'));
    assert.equal(fs.readFileSync(outFile, 'utf8'), 'FORMAL_RACE_OUTPUT_OK');
    assert.equal(fs.readFileSync(`${outFile}.bak`, 'utf8'), 'ORIGINAL_CONTENT');

    // 3b. Thread-reuse guard blocks accidental new thread in same cwd unless force_new_thread=true
    const guardHit = await srv.callTool('codex_run_task', {
      cwd: projectRoot,
      prompt: 'Accidental duplicate thread in same project',
      wait_seconds: 5
    });
    assert.equal(guardHit.isError, false);
    assert.equal(guardHit.data.blocked_by_reuse_guard, true);
    assert.ok(guardHit.data.reusable_threads.some((t) => t.thread_id === raceRes.data.thread_id));

    // 4. P0-1 safety: failed turn MUST NOT overwrite existing output_file
    const failRes = await srv.callTool('codex_run_task', {
      cwd: projectRoot,
      force_new_thread: true,
      prompt: '[FAIL_TURN] Simulate failure',
      output_file: outFile,
      wait_seconds: 10
    });
    assert.equal(failRes.data.status, 'failed');
    assert.equal(fs.readFileSync(outFile, 'utf8'), 'FORMAL_RACE_OUTPUT_OK');

    // 5. Compaction tracking + P0-2 serialized rapid followup right after auto-unsubscribe
    const cmp1 = await srv.callTool('codex_run_task', {
      cwd: projectRoot,
      force_new_thread: true,
      label: 'PersistThread',
      profile: 'fem',
      prompt: '[COMPACT_ONCE] First compaction pass',
      wait_seconds: 10
    });
    assert.equal(cmp1.data.compaction_count, 1);
    assert.equal(cmp1.data.thread_reuse_status, 'reuse_recommended');

    // Immediate followup while thread/unsubscribe may still be in flight (including stage profile shift)
    const cmp2 = await srv.callTool('codex_followup', {
      thread_id: cmp1.data.thread_id,
      profile: 'paper',
      developer_instructions: 'Keep symbols aligned with FEM stage.',
      prompt: '[COMPACT_ONCE] [SPARSE_QUOTA_PUSH] Second compaction pass',
      wait_seconds: 10
    });
    assert.equal(cmp2.isError, false);
    assert.equal(cmp2.data.compaction_count, 2);
    assert.equal(cmp2.data.thread_reuse_status, 'rotate_new_thread');

    // 6. Live quota refresh + sparse push merge
    const qRes = await srv.callTool('codex_app_refresh_quota', {});
    assert.equal(qRes.isError, false);
    assert.equal(qRes.data.quota.available, true);
    assert.equal(qRes.data.quota.planType, 'plus');
    assert.equal(qRes.data.quota.bottleneck.remainingPercent, 60); // secondary 40% used -> 60% rem
    assert.equal(qRes.data.quota.resetCreditsAvailable, 2);

    // 7. fork_if_locked behavior
    const lockRun = await srv.callTool('codex_run_task', {
      cwd: projectRoot,
      force_new_thread: true,
      prompt: '[LOCK_NEXT] Lock this thread for next resume',
      wait_seconds: 10
    });
    // Wait briefly so auto-unsubscribe completes and thread becomes unloaded
    await new Promise((r) => setTimeout(r, 120));
    const failLocked = await srv.callTool('codex_followup', {
      thread_id: lockRun.data.thread_id,
      prompt: 'Try locked without fork',
      wait_seconds: 5
    });
    assert.equal(failLocked.isError, true);
    const okForked = await srv.callTool('codex_followup', {
      thread_id: lockRun.data.thread_id,
      fork_if_locked: true,
      prompt: 'Continue on forked branch',
      wait_seconds: 10
    });
    assert.equal(okForked.isError, false);
    assert.equal(okForked.data.forked_from_thread_id, lockRun.data.thread_id);
    assert.notEqual(okForked.data.thread_id, lockRun.data.thread_id);

    // 8. Network stall early wake (15-min patience) + recovery via steer
    const netRun = await srv.callTool('codex_run_task', {
      cwd: projectRoot,
      force_new_thread: true,
      prompt: '[NETWORK_STALL] Test transient network stall',
      wait_seconds: 10
    });
    assert.equal(netRun.data.status, 'inProgress');
    assert.equal(netRun.data.network_alert?.active, true);
    assert.equal(netRun.data.network_alert?.patience_seconds, 900);
    assert.equal(netRun.data.network_alert?.recommended_action, 'notify_user_and_wait');

    await srv.callTool('codex_steer_task', {
      thread_id: netRun.data.thread_id,
      prompt: 'Keep going'
    });
    const netDone = await srv.callTool('codex_wait_task', {
      thread_id: netRun.data.thread_id,
      wait_seconds: 5
    });
    assert.equal(netDone.data.status, 'completed');
    assert.equal(netDone.data.network_alert?.active, false);
    assert.equal(netDone.data.network_alert?.recovered, true);

    // 8b. Verify God-view Monitor snapshot: per-selected-thread full turns, on-demand detail, backend release/reconnect
    const snap1 = await srv.callTool('codex_app_snapshot', { selected_thread_id: cmp1.data.thread_id });
    assert.equal(snap1.isError, false);
    assert.equal(snap1.data.changed, true);
    assert.ok(snap1.data.fingerprint);
    assert.equal(snap1.data.session_threads, undefined);
    assert.equal(snap1.data.recent_logs, undefined);
    assert.ok(Array.isArray(snap1.data.sessions) && snap1.data.sessions.length >= 3);
    const multiTurnSess = snap1.data.sessions.find((s) => s.thread_id === cmp1.data.thread_id);
    assert.ok(multiTurnSess, 'Multi-turn thread should be grouped as a single session');
    assert.equal(multiTurnSess.turns_loaded, true);
    assert.equal(multiTurnSess.turns.length, 2);
    assert.ok(multiTurnSess.turns[0].prompt.includes('[COMPACT_ONCE]'));
    assert.ok(multiTurnSess.turns[1].prompt.includes('Second compaction pass'));
    const unselectedSess = snap1.data.sessions.find((s) => s.thread_id === netRun.data.thread_id);
    assert.equal(unselectedSess.turns_loaded, false);
    assert.equal(unselectedSess.turns.length, 0);

    const snapSteer = await srv.callTool('codex_app_snapshot', { selected_thread_id: netRun.data.thread_id });
    const steerSess = snapSteer.data.sessions.find((s) => s.thread_id === netRun.data.thread_id);
    assert.ok(steerSess.turns[0].events.some((e) => e.kind === 'steer' && e.text === 'Keep going'));

    const turnDetail = await srv.callTool('codex_app_turn_detail', {
      thread_id: cmp1.data.thread_id,
      turn_id: multiTurnSess.turns[1].turn_id
    });
    assert.equal(turnDetail.isError, false);
    assert.equal(turnDetail.data.full_loaded, true);
    assert.ok(turnDetail.data.prompt.includes('Second compaction pass'));

    const snapUnchanged = await srv.callTool('codex_app_snapshot', {
      last_fingerprint: snapSteer.data.fingerprint,
      selected_thread_id: netRun.data.thread_id
    });
    assert.equal(snapUnchanged.data.changed, false);
    assert.equal(snapUnchanged.data.fingerprint, snapSteer.data.fingerprint);

    // 8c. Safe backend release & reconnect for account switching
    const relRes = await srv.callTool('codex_app_backend_control', { action: 'release' });
    assert.equal(relRes.isError, false);
    assert.equal(relRes.data.backend_state, 'paused');
    const recRes = await srv.callTool('codex_app_backend_control', { action: 'reconnect' });
    assert.equal(recRes.isError, false);
    assert.equal(recRes.data.backend_state, 'running');
    assert.equal(recRes.data.quota.available, true);

    const open = await srv.callTool('codex_open_monitor');
    assert.equal(open.isError, false);
    assert.ok(Array.isArray(open.data.session_threads));
    assert.ok(Array.isArray(open.data.recent_logs));
    assert.ok('deliverables' in open.data.session_threads.find((turn) => turn.thread_id === cmp1.data.thread_id));

    // 9. P0-3 deadline budget check on slow turn
    const t0 = Date.now();
    const slowRun = await srv.callTool('codex_run_task', {
      cwd: projectRoot,
      force_new_thread: true,
      prompt: '[SLOW_TURN] Do slow work',
      wait_seconds: 1
    });
    const elapsed = Date.now() - t0;
    assert.equal(slowRun.data.status, 'inProgress');
    assert.ok(elapsed < 4000, `Expected bounded wait ~1s, got ${elapsed}ms`);
    await srv.callTool('codex_interrupt_task', { thread_id: slowRun.data.thread_id });

    // 10. Restart MCP server and verify threads_meta.json persistence
    await new Promise((r) => setTimeout(r, 150));
    srv.stop();
    srv = startMcpServer({ dataDir, projectRoot });
    await srv.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-runner-2', version: '1.0.0' }
    });
    const listAfterRestart = await srv.callTool('codex_list_tasks', {});
    const persisted = listAfterRestart.data.session_threads.find((t) => t.thread_id === cmp1.data.thread_id);
    assert.ok(persisted, 'Persisted thread metadata should survive restart');
    assert.equal(persisted.label, 'PersistThread');
    assert.equal(persisted.origin, 'historical');
    assert.equal(persisted.compaction_count, 2);
    assert.equal(persisted.thread_reuse_status, 'rotate_new_thread');

    const persistedLowCompact = listAfterRestart.data.session_threads.find((t) => t.thread_id === raceRes.data.thread_id);
    assert.ok(persistedLowCompact, 'Persisted 0-compaction recent thread should remain reuse_recommended after restart');
    assert.equal(persistedLowCompact.origin, 'historical');
    assert.equal(persistedLowCompact.thread_reuse_status, 'reuse_recommended');

    console.log('[PASS] All 12 codex-subagent v1.0.9 integration test suites passed.');
  } finally {
    srv?.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
