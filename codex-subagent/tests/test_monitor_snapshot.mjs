
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../server/codex_subagent_mcp.mjs', import.meta.url), 'utf8');
const core = source.slice(source.indexOf('const MAX_CALL_BUDGET_SEC'), source.indexOf('const codex ='));
const quota = { available: true, stale: false, bottleneck: { remainingPercent: 80 }, windows: [], error: null };

function setup(logs) {
  let now = Date.parse('2026-01-01T00:00:00Z');
  const counts = { directory: 0, stat: 0, read: 0 };
  const files = new Map(logs.map((log, index) => [
    path.join('monitor-fixture', 'antigravity-codex-subagent', 'logs', index + '.json'),
    { json: JSON.stringify(log), mtimeMs: index },
  ]));
  const mockFs = {
    mkdirSync() {},
    existsSync: (file) => files.has(file),
    readdirSync(dir) {
      counts.directory += 1;
      return [...files.keys()].filter((key) => path.dirname(key) === dir).map((key) => path.basename(key));
    },
    statSync(file) {
      counts.stat += 1;
      const { json, mtimeMs } = files.get(file);
      return { size: Buffer.byteLength(json), mtimeMs };
    },
    readFileSync(file) {
      counts.read += 1;
      return files.get(file).json;
    },
    writeFileSync(file, json) {
      files.set(file, { json, mtimeMs: now });
    },
    renameSync(from, to) {
      files.set(to, files.get(from));
      files.delete(from);
    }
  };
  class TestDate extends Date {
    static now() { return now; }
    constructor(value = now) { super(value); }
  }
  const context = {
    fs: mockFs, process: { env: { CODEX_SUBAGENT_DATA_DIR: 'monitor-fixture' }, stderr: process.stderr },
    path, Date: TestDate, crypto, Buffer, SERVER_VERSION: '1.0.9', setTimeout, clearTimeout
  };
  const client = vm.runInNewContext(core + '\nnew CodexAppServerClient();', context);
  client.setQuotaState({ ...quota, updatedAtMs: now });
  return {
    client, counts, files,
    reset: () => Object.assign(counts, { directory: 0, stat: 0, read: 0 }),
    advance: (ms) => { now += ms; }
  };
}

const wireBytes = (data) => Buffer.byteLength(JSON.stringify({
  jsonrpc: '2.0', id: 1,
  result: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false }
})) + 1;

const history = Array.from({ length: 120 }, (_, n) => ({
  threadId: 't' + n, turnId: 'v' + n, status: 'completed', label: 'T' + n,
  startedAt: '2026-01-01T00:00:00Z', events: []
}));
{
  const { client, counts, files, reset, advance } = setup(history);
  const first = client.buildMonitorSnapshot();
  assert.deepEqual(counts, { directory: 1, stat: 120, read: 60 });
  reset();
  const normalStringify = client.monitorJsonCost;
  client.monitorJsonCost = () => assert.fail('Matching fingerprint must not serialize a snapshot');
  const unchanged = client.buildMonitorSnapshot({ lastFingerprint: first.fingerprint });
  assert.equal(unchanged.changed, false);
  assert.deepEqual(counts, { directory: 0, stat: 0, read: 0 });
  client.monitorJsonCost = normalStringify;
  console.log('[PASS] Matching fingerprint: 0 directory scans, 0 stat calls, 0 log reads, 0 snapshot serializations.');

  const changed = [...files.values()].at(-1);
  changed.json = JSON.stringify({ ...history.at(-1), label: 'External log update' });
  reset();
  assert.equal(client.buildMonitorSnapshot({ lastFingerprint: first.fingerprint }).changed, false);
  assert.deepEqual(counts, { directory: 0, stat: 0, read: 0 });
  advance(25_001);
  const external = client.buildMonitorSnapshot({ lastFingerprint: first.fingerprint });
  assert.equal(external.changed, true);
  assert.ok(external.sessions.some((row) => row.label === 'External log update'));
  assert.deepEqual(counts, { directory: 1, stat: 120, read: 1 });
  reset();
  assert.equal(client.buildMonitorSnapshot({ lastFingerprint: external.fingerprint, force: true }).changed, true);
  assert.deepEqual(counts, { directory: 1, stat: 120, read: 0 });

  client.setQuotaState({ ...client.quotaState, error: 'Quota timed out' });
  const quotaOnly = client.buildMonitorSnapshot({ lastFingerprint: external.fingerprint });
  assert.equal(quotaOnly.quota_only, true);
  assert.equal(quotaOnly.quota.error, 'Quota timed out');
  assert.equal(quotaOnly.sessions, undefined);
  console.log('[PASS] External history TTL/force update and independent quota revision.');
}

{
  const large = Array.from({ length: 60 }, (_, n) => ({
    threadId: 't' + (n % 30), turnId: 'v' + n, status: 'completed', label: 'T' + n,
    startedAt: new Date(1750000000000 + n * 1000).toISOString(),
    prompt: 'P'.repeat(12000), agentMessages: [{ phase: 'final_answer', text: 'R'.repeat(20000) }],
    diff: 'D'.repeat(15000),
    events: [{ kind: 'command', output: 'O'.repeat(4000) },
      { kind: 'file_change', changes: [{ path: 'x', kind: 'update', diff: 'F'.repeat(8000) }] }]
  }));
  const { client } = setup(large);
  const snapshot = client.buildMonitorSnapshot();
  const publicResult = client.buildMonitorSnapshot({ legacy: true });
  const bytes = wireBytes(snapshot);
  assert.ok(bytes <= 600_000);
  // Selected thread keeps FULL untruncated replies without global-budget truncation!
  assert.equal(snapshot.history_truncated, undefined);
  assert.equal(snapshot.sessions.length, 30);
  const selected = snapshot.sessions.find((row) => row.thread_id === snapshot.selected_thread_id);
  assert.equal(selected.turns_loaded, true);
  assert.equal(selected.turns.length, 2);
  assert.equal(selected.turns[0].full_message.length, 20000);
  assert.equal(selected.turns[0].details_truncated, false);
  const unselected = snapshot.sessions.find((row) => row.thread_id !== snapshot.selected_thread_id);
  assert.equal(unselected.turns_loaded, false);
  assert.equal(unselected.turns.length, 0);
  assert.ok(unselected.search_text.length > 0);
  // Switching selected thread loads its complete untruncated replies immediately
  const switched = client.buildMonitorSnapshot({ selectedThreadId: unselected.thread_id });
  const switchedRow = switched.sessions.find((row) => row.thread_id === unselected.thread_id);
  assert.equal(switchedRow.turns_loaded, true);
  assert.equal(switchedRow.turns[0].full_message.length, 20000);
  // Direct turn detail lookup returns complete untruncated reply from log
  const fullDetail = client.getTurnDetail(unselected.thread_id, switchedRow.turns[0].turn_id);
  assert.equal(fullDetail.full_message.length, 20000);
  assert.equal(fullDetail.details_truncated, false);
  assert.equal(snapshot.session_threads, undefined);
  assert.equal(snapshot.recent_logs, undefined);
  const [first] = selected.turns;
  for (const key of ['commands', 'mcp_calls_summary', 'deliverables']) assert.equal(first[key], undefined);
  assert.equal(publicResult.session_threads.length, 0);
  assert.equal(publicResult.recent_logs.length, 30);
  assert.ok('commands' in publicResult.recent_logs[0]);
  assert.ok('mcp_calls_summary' in publicResult.recent_logs[0]);
  assert.ok('deliverables' in publicResult.recent_logs[0]);
  console.log('[PASS] Large fixture: ' + Buffer.byteLength(JSON.stringify(snapshot.sessions)) +
    ' grouped bytes, ' + bytes + ' full JSON-RPC bytes, selected thread keeps full 20k replies with 0 truncation.');
}

{
  const { client, counts, files, reset } = setup([]);
  client.buildMonitorSnapshot();
  client.getOrCreateThread('thread', { label: 'fixture' });
  const turn = client.getOrCreateTurn('thread', 'turn');
  for (let n = 0; n < 80; n++) {
    client.handleNotification('item/completed', {
      threadId: 'thread', turnId: 'turn',
      item: { type: 'fileChange', changes: ['x', 'y', 'z'].map((p) => ({ path: p, diff: 'D'.repeat(8000) })) }
    });
  }
  const original = JSON.stringify(turn.events);
  const view = client.buildMonitorSnapshot();
  assert.equal(view.history_truncated, true);
  assert.equal(wireBytes(view) <= 600_000, true);
  assert.equal(JSON.stringify(turn.events), original);
  client.persistTurnLog(turn);
  assert.equal(JSON.stringify(turn.events), original);
  assert.equal(JSON.parse(files.get(turn.logFile).json).events[0].changes[0].diff.length, 8000);
  reset();
  client.buildMonitorSnapshot();
  assert.deepEqual(counts, { directory: 0, stat: 0, read: 0 });
  assert.equal(turn.events[1].id, '1');
  client.handleNotification('item/completed', {
    threadId: 'thread', turnId: 'turn',
    item: { type: 'commandExecution', command: 'next' }
  });
  assert.equal(client.monitorEvents(turn)[0].id, '1');
  console.log('[PASS] Budget trimming preserves original and persisted event previews, with stable event IDs and incremental local cache.');
}

{
  const { client, advance } = setup([]);
  const addr = { threadId: 'thread', turnId: 'turn' };
  client.getOrCreateThread('thread', { label: 'fixture' });
  client.handleNotification('item/completed', {
    ...addr, item: { id: 'a', type: 'agentMessage', phase: 'commentary', text: 'old commentary' }
  });
  client.handleNotification('item/agentMessage/delta', { ...addr, itemId: 'b', delta: 'live reply' });
  assert.equal(client.buildMonitorSnapshot().sessions[0].turns[0].live_message, 'live reply');
  client.handleNotification('item/agentMessage/delta', { ...addr, itemId: 'c', delta: 'next item' });
  assert.equal(client.buildMonitorSnapshot().sessions[0].turns[0].live_message, 'next item');
  client.handleNotification('item/agentMessage/delta', { ...addr, itemId: 'c', delta: 'L'.repeat(3800) + 'tail' });
  assert.ok(client.buildMonitorSnapshot().sessions[0].turns[0].live_message.endsWith('tail'));
  const turn = client.threads.get('thread').turns.get('turn');
  client.recordNetworkStall(turn, 'test', true);
  client.markMonitorChanged(turn);
  const stalled = client.buildMonitorSnapshot();
  assert.ok(stalled.sessions[0].network_alert.started_at_ms);
  assert.equal(stalled.sessions[0].network_alert.elapsed_seconds, undefined);
  advance(2_000);
  assert.equal(client.buildMonitorSnapshot({ lastFingerprint: stalled.fingerprint }).changed, false);
  client.handleNotification('item/completed', {
    ...addr, item: { id: 'c', type: 'agentMessage', phase: 'final_answer', text: 'formal reply' }
  });
  turn.status = 'completed';
  client.markMonitorChanged(turn);
  assert.equal(client.buildMonitorSnapshot().sessions[0].turns[0].full_message, 'formal reply');
  let requests = 0;
  client.ensureReady = async () => {};
  client.request = async () => { requests++; return { data: [] }; };
  await client.listProjects();
  await client.listProjects();
  assert.equal(requests, 1);
  console.log('[PASS] Streaming delta, final answer, timestamp-based network wait, and cached empty projects.');
}

