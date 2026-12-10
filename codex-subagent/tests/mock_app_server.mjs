#!/usr/bin/env node
/**
 * Deterministic mock `codex app-server --stdio` for integration testing.
 * Supports configurable behaviors triggered via prompt directives:
 * - [RACE_OUTPUT]: emits turn/started BEFORE replying to turn/start
 * - [FAIL_TURN]: completes turn with status='failed'
 * - [SLOW_TURN]: stays inProgress until interrupted or timeout
 * - [NETWORK_STALL]: emits error(willRetry:true, waiting for network), then recovers on steer
 * - [COMPACT_ONCE] / [COMPACT_TWICE]: emits contextCompaction items
 * - [LOCK_THREAD]: next thread/resume fails with active writer lock error
 */

import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let nextThread = 1;
let nextTurn = 1;
const threads = new Map();
const lockedThreads = new Set();
const unsubscribeDelayMs = Number(process.env.MOCK_UNSUBSCRIBE_DELAY_MS || 40);
const resumeLog = [];

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function notify(method, params) {
  send({ jsonrpc: '2.0', method, params });
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyErr(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const msg = JSON.parse(trimmed);
  if (msg.id === undefined) return;
  const { id, method, params = {} } = msg;

  if (method === 'initialize') {
    reply(id, { serverInfo: { name: 'mock-codex-app-server', version: '0.171.0-mock' } });
    return;
  }

  if (method === 'model/list') {
    reply(id, {
      data: [
        {
          id: 'gpt-6.2-sol',
          model: 'gpt-6.2-sol',
          displayName: 'gpt-6.2-sol',
          isDefault: true,
          hidden: false,
          defaultReasoningEffort: 'medium',
          supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }]
        }
      ]
    });
    return;
  }

  if (method === 'project/list') {
    const mockRoot = process.env.MOCK_PROJECT_ROOT || process.cwd();
    reply(id, {
      data: [
        {
          id: 'proj-demo-1',
          name: 'DemoProj',
          roots: [{ path: mockRoot }]
        }
      ],
      nextCursor: null
    });
    return;
  }

  if (method === 'account/rateLimits/read') {
    reply(id, {
      accountId: 'acc-mock-1',
      ordinaryUsageAllowed: true,
      rateLimits: {
        limitId: 'codex',
        planType: 'plus',
        primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
        secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 86400 }
      },
      rateLimitResetCredits: { availableCount: 2 }
    });
    return;
  }

  if (method === 'thread/start') {
    const tid = `th-mock-${process.pid}-${nextThread++}`;
    threads.set(tid, {
      id: tid,
      cwd: params.cwd,
      model: params.model || 'gpt-6.2-sol',
      approvalPolicy: params.approvalPolicy || 'never',
      config: params.config || null,
      turns: []
    });
    reply(id, {
      thread: { id: tid },
      model: params.model || 'gpt-6.2-sol',
      reasoningEffort: 'medium',
      cwd: params.cwd
    });
    return;
  }

  if (method === 'thread/name/set') {
    const t = threads.get(params.threadId);
    if (t) t.name = params.name;
    reply(id, { ok: true });
    return;
  }

  if (method === 'thread/unsubscribe') {
    setTimeout(() => {
      reply(id, { status: 'unsubscribed' });
    }, unsubscribeDelayMs);
    return;
  }

  if (method === 'thread/resume') {
    resumeLog.push({ threadId: params.threadId, approvalPolicy: params.approvalPolicy });
    if (lockedThreads.has(params.threadId)) {
      replyErr(id, -32000, `Thread ${params.threadId} already has an active writer`);
      return;
    }
    const t = threads.get(params.threadId) || { id: params.threadId, cwd: params.cwd || process.cwd(), model: 'gpt-6.2-sol' };
    if (params.approvalPolicy) t.approvalPolicy = params.approvalPolicy;
    reply(id, {
      thread: { id: t.id },
      cwd: params.cwd || t.cwd,
      model: params.model || t.model,
      approvalPolicyPreserved: params.approvalPolicy === undefined
    });
    return;
  }

  if (method === 'thread/fork') {
    const newId = `th-fork-${nextThread++}`;
    const parent = threads.get(params.threadId) || { cwd: process.cwd(), model: 'gpt-6.2-sol' };
    threads.set(newId, { id: newId, cwd: params.cwd || parent.cwd, model: params.model || parent.model });
    reply(id, {
      thread: { id: newId },
      cwd: params.cwd || parent.cwd,
      model: params.model || parent.model
    });
    return;
  }

  if (method === 'turn/start') {
    const tid = params.threadId;
    const turnId = `turn-mock-${process.pid}-${nextTurn++}`;
    const text = (params.input || []).map((i) => i.text || '').join('\n');

    if (text.includes('[LOCK_NEXT]')) {
      lockedThreads.add(tid);
    }

    const emitWork = () => {
      if (text.includes('[SLOW_TURN]')) {
        notify('item/agentMessage/delta', { threadId: tid, turnId, itemId: 'm1', delta: 'Working slowly...' });
        return;
      }

      if (text.includes('[NETWORK_STALL]')) {
        setTimeout(() => {
          notify('error', {
            threadId: tid,
            turnId,
            willRetry: true,
            error: {
              message: 'waiting for network: stream disconnected',
              codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 503 } }
            }
          });
        }, 30);
        return;
      }

      if (text.includes('[COMPACT_ONCE]')) {
        notify('item/completed', {
          threadId: tid,
          turnId,
          item: { id: `cmp-${turnId}-1`, type: 'contextCompaction' }
        });
      }
      if (text.includes('[COMPACT_TWICE]')) {
        notify('item/completed', {
          threadId: tid,
          turnId,
          item: { id: `cmp-${turnId}-1`, type: 'contextCompaction' }
        });
        notify('item/completed', {
          threadId: tid,
          turnId,
          item: { id: `cmp-${turnId}-2`, type: 'contextCompaction' }
        });
      }

      if (text.includes('[SPARSE_QUOTA_PUSH]')) {
        notify('account/rateLimits/updated', {
          rateLimits: {
            primary: { usedPercent: 55, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 1800 }
          }
        });
      }

      if (text.includes('[FAIL_TURN]')) {
        notify('item/agentMessage/delta', { threadId: tid, turnId, itemId: 'm1', delta: 'partial broken delta' });
        notify('turn/completed', {
          threadId: tid,
          turn: { id: turnId, status: 'failed', durationMs: 25, error: { message: 'simulated failure' } }
        });
        return;
      }

      const finalText = text.includes('[RACE_OUTPUT]') ? 'FORMAL_RACE_OUTPUT_OK' : `DONE: ${text.slice(0, 40)}`;
      notify('item/completed', {
        threadId: tid,
        turnId,
        item: { id: `msg-${turnId}`, type: 'agentMessage', phase: 'final_answer', text: finalText }
      });
      notify('turn/completed', {
        threadId: tid,
        turn: { id: turnId, status: 'completed', durationMs: 30 }
      });
    };

    if (text.includes('[RACE_OUTPUT]')) {
      // Emit turn/started AND complete BEFORE replying to turn/start RPC!
      notify('turn/started', { threadId: tid, turn: { id: turnId, status: 'inProgress' } });
      emitWork();
      setTimeout(() => {
        reply(id, { turn: { id: turnId, status: 'inProgress' } });
      }, 30);
    } else {
      reply(id, { turn: { id: turnId, status: 'inProgress' } });
      notify('turn/started', { threadId: tid, turn: { id: turnId, status: 'inProgress' } });
      setTimeout(emitWork, 20);
    }
    return;
  }

  if (method === 'turn/steer') {
    reply(id, { turnId: params.expectedTurnId });
    // Simulate recovery from network stall and completion
    setTimeout(() => {
      notify('item/agentMessage/delta', {
        threadId: params.threadId,
        turnId: params.expectedTurnId,
        itemId: 'm-rec',
        delta: 'Recovered after steer!'
      });
      notify('item/completed', {
        threadId: params.threadId,
        turnId: params.expectedTurnId,
        item: { id: 'm-rec-done', type: 'agentMessage', phase: 'final_answer', text: 'Recovered and completed.' }
      });
      notify('turn/completed', {
        threadId: params.threadId,
        turn: { id: params.expectedTurnId, status: 'completed', durationMs: 120 }
      });
    }, 25);
    return;
  }

  if (method === 'turn/interrupt') {
    reply(id, { ok: true });
    setTimeout(() => {
      notify('turn/completed', {
        threadId: params.threadId,
        turn: { id: params.turnId, status: 'interrupted', durationMs: 50 }
      });
    }, 20);
    return;
  }

  replyErr(id, -32601, `Mock unsupported method: ${method}`);
});
