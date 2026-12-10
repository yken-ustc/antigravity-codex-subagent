import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';

const VERSION = '1.0.9';
const app = new App({ name: 'Codex Monitor', version: VERSION }, {});
const state = {
  snapshot: null,
  sessions: [],
  quota: null,
  backendState: 'idle',
  lastFingerprint: '',
  selectedThreadId: null,
  autoFollow: true,
  searchQuery: '',
  theme: 'dark',
  userPinnedTheme: null,
  busyAction: false,
  refreshingQuota: false,
  backendBusy: false,
  quotaPopoverOpen: false,
  toast: null,
  toastTimer: null,
  capabilities: {},
  pollTimer: null,
  networkTimer: null,
  searchFrame: null,
  inFlight: null,
  queuedRefresh: false,
  queuedForce: false,
  connected: false,
  paused: false,
  disposed: false,
  syncError: '',
};

const AG_SVG = `<svg class="avatar-svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="M12 2.5C13.1 7.6 16.4 10.9 21.5 12C16.4 13.1 13.1 16.4 12 21.5C10.9 16.4 7.6 13.1 2.5 12C7.6 10.9 10.9 7.6 12 2.5Z" fill="url(#agGrad)"/>
  <defs><linearGradient id="agGrad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
    <stop stop-color="#60a5fa"/><stop offset="0.5" stop-color="#818cf8"/><stop offset="1" stop-color="#34d399"/>
  </linearGradient></defs>
</svg>`;

const CODEX_SVG = `<svg class="avatar-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"/>
</svg>`;

const SUN_SVG = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M15.3 4.7L14 6M6 14l-1.3 1.3"/></svg>`;
const MOON_SVG = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.2 12.1A6.5 6.5 0 0 1 7.9 3.8a6.5 6.5 0 1 0 8.3 8.3z"/></svg>`;
const REFRESH_SVG = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 10a6.5 6.5 0 1 1-1.6-4.3"/><path d="M16.5 3.5v3.2h-3.2"/></svg>`;

const COPY_SVG = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.2" y="5.2" width="8.3" height="8.3" rx="1.6"/><path d="M10.8 5.2V3.6A1.6 1.6 0 0 0 9.2 2H3.6A1.6 1.6 0 0 0 2 3.6v5.6a1.6 1.6 0 0 0 1.6 1.6h1.6"/></svg>`;
const OPEN_SVG = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5H13.5V6.5"/><path d="M7 9L13.5 2.5"/><path d="M12 9.5V12.2A1.3 1.3 0 0 1 10.7 13.5H3.8A1.3 1.3 0 0 1 2.5 12.2V5.3A1.3 1.3 0 0 1 3.8 4H6.5"/></svg>`;

async function copyText(text, label = '内容') {
  const val = String(text || '');
  if (!val) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(val);
      showToast(`已复制 ${label}`, 'ok');
      return;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = val;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(`已复制 ${label}`, 'ok');
  } catch {
    showToast(`复制失败，请手动选中复制: ${val}`, 'warn');
  }
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg, kind = 'info') {
  state.toast = { msg, kind };
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, 4000);
  renderToast();
}

function applyTheme(mode) {
  const next = mode === 'light' ? 'light' : 'dark';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    applyDocumentTheme(next);
  } catch {
    // ignore
  }
}

function fmtNum(n) {
  if (n == null || Number.isNaN(Number(n))) return '-';
  const v = Number(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
  return String(v);
}

function fmtDurSec(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

function fmtDur(ms, startedAt, status) {
  let val = ms;
  if (val == null && startedAt && status === 'inProgress') {
    val = Math.max(0, Date.now() - Date.parse(startedAt));
  }
  if (val == null) return '';
  return fmtDurSec(val / 1000);
}

function fmtClock(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${mo}-${da} ${hh}:${mm}`;
  } catch {
    return '';
  }
}

function fmtReset(ms) {
  if (!ms) return '-';
  const diff = Math.floor((Number(ms) - Date.now()) / 1000);
  const d = new Date(Number(ms));
  const clk = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff <= 0) return `即将重置 · ${clk}`;
  const days = Math.floor(diff / 86400);
  const hrs = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h 后 · ${clk}`;
  if (hrs > 0) return `${hrs}h ${mins}m 后 · ${clk}`;
  return `${Math.max(1, mins)}m 后 · ${clk}`;
}

function relPath(full, cwd) {
  if (!full) return '';
  if (!cwd) return full;
  const nf = String(full).replace(/\\/g, '/');
  const nc = String(cwd).replace(/\\/g, '/').replace(/\/$/, '');
  return nf.toLowerCase().startsWith(nc.toLowerCase() + '/') ? nf.slice(nc.length + 1) : full;
}

// ---------------- Lightweight GFM Markdown Renderer ----------------

function formatInline(raw) {
  const codes = [];
  let text = String(raw || '').replace(/`([^`]+)`/g, (_m, code) => {
    const idx = codes.length;
    codes.push(`<code class="inline-code">${esc(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  text = esc(text);
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<code class="inline-code">$1</code>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>');
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codes[Number(i)] || '');
  return text;
}

function isTableDivider(line) {
  const t = String(line || '').trim();
  return t.includes('-') && /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(t);
}

function splitTableRow(line) {
  return String(line || '')
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function formatRichText(text) {
  if (!text) return '';
  const lines = String(text).replace(/\r\n/g, '\n').trim().split('\n');
  const out = [];
  const listRe = /^(\s*)([-*•]|\d+\.)\s+(\S.*)$/;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i++];
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('```')) {
      const buf = [];
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i++]);
      }
      if (i < lines.length) i++;
      out.push(`<pre class="md-code"><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="md-hr"/>');
      continue;
    }

    const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      const lvl = Math.min(4, hm[1].length);
      out.push(`<div class="md-h md-h${lvl}">${formatInline(hm[2])}</div>`);
      continue;
    }

    if (trimmed.includes('|') && i < lines.length && isTableDivider(lines[i])) {
      const headers = splitTableRow(trimmed);
      i++;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitTableRow(lines[i++]));
      }
      const thHtml = headers.map((h) => `<th>${formatInline(h)}</th>`).join('');
      const tbHtml = rows
        .map((r) => `<tr>${headers.map((_h, ci) => `<td>${formatInline(r[ci] ?? '')}</td>`).join('')}</tr>`)
        .join('');
      out.push(`<div class="table-wrap"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${tbHtml}</tbody></table></div>`);
      continue;
    }

    if (trimmed.startsWith('>')) {
      const qLines = [trimmed.replace(/^>\s?/, '')];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i++].trim().replace(/^>\s?/, ''));
      }
      out.push(`<blockquote class="md-quote">${formatInline(qLines.join(' '))}</blockquote>`);
      continue;
    }

    let lm = line.match(listRe);
    if (lm) {
      const ordered = /^\d+\.$/.test(lm[2]);
      const tag = ordered ? 'ol' : 'ul';
      const items = [];
      while (true) {
        items.push(`<li${lm[1].length >= 2 ? ' class="nested-li"' : ''}>${formatInline(lm[3])}</li>`);
        if (i >= lines.length) break;
        lm = lines[i].match(listRe);
        if (!lm || (lm[1].length === 0 && /^\d+\.$/.test(lm[2]) !== ordered)) break;
        i++;
      }
      out.push(`<${tag} class="rich-list">${items.join('')}</${tag}>`);
      continue;
    }

    const para = [formatInline(trimmed)];
    while (i < lines.length) {
      const cur = lines[i];
      const ct = cur.trim();
      if (
        !ct ||
        ct.startsWith('```') ||
        ct.startsWith('>') ||
        /^(#{1,4})\s+/.test(ct) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(ct) ||
        listRe.test(cur) ||
        (ct.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
      ) {
        break;
      }
      para.push(formatInline(ct));
      i++;
    }
    out.push(`<p>${para.join('<br/>')}</p>`);
  }
  return out.join('');
}

function renderDiff(diff) {
  if (!diff) return '<div class="diff-line muted">(无逐行 diff)</div>';
  return String(diff)
    .split('\n')
    .map((ln) => {
      let cls = 'diff-line';
      if (ln.startsWith('@@')) cls += ' diff-hunk';
      else if (ln.startsWith('+') && !ln.startsWith('+++')) cls += ' diff-add';
      else if (ln.startsWith('-') && !ln.startsWith('---')) cls += ' diff-del';
      return `<div class="${cls}">${esc(ln)}</div>`;
    })
    .join('');
}

// ---------------- Live Quota Widget ----------------

function quotaTone(rem) {
  if (typeof rem !== 'number' || Number.isNaN(rem)) return 'muted';
  if (rem <= 20) return 'danger';
  if (rem <= 50) return 'warn';
  return 'healthy';
}

function toolData(result) {
  if (result?.structuredContent != null) return result.structuredContent;
  return result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : null;
}

function toolError(result, fallback) {
  try {
    return toolData(result)?.error || result?.content?.[0]?.text || fallback;
  } catch {
    return result?.content?.[0]?.text || fallback;
  }
}

const cachedSessionTurns = new Map();
const loadedTurnDetails = new Map();
const loadingTurns = new Set();

function mergeTurnDetail(session) {
  if (!session) return session;
  let turns = Array.isArray(session.turns) ? session.turns : [];
  if (session.turns_loaded !== false && turns.length > 0) {
    cachedSessionTurns.set(session.thread_id, turns);
  } else if (session.turns_loaded === false && cachedSessionTurns.has(session.thread_id)) {
    turns = cachedSessionTurns.get(session.thread_id);
  }
  const mergedTurns = turns.map((turn) => {
    const full = loadedTurnDetails.get(`${session.thread_id}:${turn.turn_id}`);
    return full ? { ...turn, ...full } : turn;
  });
  return { ...session, turns: mergedTurns };
}

function applySnapshotData(data) {
  if (!data || (!data.fingerprint && !Array.isArray(data.sessions))) return;
  if (state.snapshot && data.fingerprint && state.lastFingerprint === data.fingerprint) return;
  if (data.fingerprint) state.lastFingerprint = data.fingerprint;
  if (data.backend_state) state.backendState = data.backend_state;
  if (data.quota) state.quota = data.quota;
  if (data.changed !== false && Array.isArray(data.sessions)) {
    state.snapshot = data;
    state.sessions = data.sessions.map(mergeTurnDetail);
    const activeIds = new Set(state.sessions.map((s) => s.thread_id));
    for (const id of cachedSessionTurns.keys()) {
      if (!activeIds.has(id)) cachedSessionTurns.delete(id);
    }
    render();
  } else if (data.quota || data.backend_state) {
    renderQuota();
  }
}

function schedulePoll() {
  clearTimeout(state.pollTimer);
  if (state.connected && !state.paused && !state.disposed && !document.hidden) {
    state.pollTimer = setTimeout(() => fetchSnapshot(), 1500);
  }
}

function fetchSnapshot({ force = false, queue = false } = {}) {
  if (state.disposed || state.paused || document.hidden) return;
  if (state.inFlight) {
    if (queue || force) {
      state.queuedRefresh = true;
      state.queuedForce ||= force;
    }
    return state.inFlight;
  }
  clearTimeout(state.pollTimer);
  state.inFlight = (async () => {
    try {
      const args = state.lastFingerprint ? { last_fingerprint: state.lastFingerprint } : {};
      if (force) args.force = true;
      if (state.selectedThreadId) args.selected_thread_id = state.selectedThreadId;
      const result = await app.callServerTool({ name: 'codex_app_snapshot', arguments: args });
      if (result?.isError) throw new Error(toolError(result, '状态同步失败'));
      const data = toolData(result);
      if (state.disposed || state.paused) return;
      state.syncError = '';
      applySnapshotData(data);
      renderToast();
    } catch (err) {
      if (!state.disposed && !state.paused) {
        state.syncError = err.message || String(err);
        renderToast();
      }
    } finally {
      state.inFlight = null;
      if (state.queuedRefresh) {
        const nextForce = state.queuedForce;
        state.queuedRefresh = false;
        state.queuedForce = false;
        fetchSnapshot({ force: nextForce });
      } else {
        schedulePoll();
      }
    }
  })();
  return state.inFlight;
}

async function loadFullTurnDetail(threadId, turnId) {
  const key = `${threadId}:${turnId}`;
  if (!threadId || !turnId || loadingTurns.has(key)) return;
  loadingTurns.add(key);
  renderConversation(pickedSession(), true);
  try {
    const res = await app.callServerTool({
      name: 'codex_app_turn_detail',
      arguments: { thread_id: threadId, turn_id: turnId },
    });
    if (res?.isError) throw new Error(toolError(res, '读取完整回复失败'));
    const detail = toolData(res);
    if (detail) {
      loadedTurnDetails.set(key, detail);
      state.sessions = state.sessions.map((s) =>
        s.thread_id === threadId ? mergeTurnDetail(s) : s
      );
      renderConversation(pickedSession(), true);
      showToast('已加载本轮完整回复', 'ok');
    }
  } catch (err) {
    showToast(`加载完整回复失败: ${err.message || err}`, 'err');
  } finally {
    loadingTurns.delete(key);
    renderConversation(pickedSession(), true);
  }
}

async function toggleBackendControl() {
  if (state.backendBusy) return;
  const action = state.backendState === 'paused' ? 'reconnect' : 'release';
  state.backendBusy = true;
  renderQuota();
  try {
    const res = await app.callServerTool({
      name: 'codex_app_backend_control',
      arguments: { action },
    });
    if (res?.isError) throw new Error(toolError(res, '操作后台进程失败'));
    const data = toolData(res);
    if (data?.backend_state) state.backendState = data.backend_state;
    if (data?.quota) state.quota = data.quota;
    showToast(
      action === 'release'
        ? '已释放 Codex 后台进程，可在桌面端安全切换账号'
        : '已重连 Codex 后台并刷新当前账号额度',
      'ok'
    );
    await fetchSnapshot({ queue: true });
  } catch (err) {
    showToast(`${err.message || err}`, 'err');
  } finally {
    state.backendBusy = false;
    renderQuota();
  }
}

async function refreshQuotaLive() {
  if (state.refreshingQuota) return;
  state.refreshingQuota = true;
  renderQuota();
  try {
    const res = await app.callServerTool({
      name: 'codex_app_refresh_quota',
      arguments: {},
    });
    if (res?.isError) {
      throw new Error(toolError(res, '额度同步失败'));
    }
    const data = toolData(res);
    if (data?.backend_state) state.backendState = data.backend_state;
    if (data?.quota) {
      state.quota = data.quota;
      if (data.quota.available && data.quota.bottleneck) {
        showToast(`额度已同步 · 瓶颈剩余 ${Math.round(data.quota.bottleneck.remainingPercent)}%`, 'ok');
      } else {
        showToast(data.quota.error || '当前账号无可用周期额度', 'info');
      }
    }
  } catch (err) {
    showToast(`额度同步失败: ${err.message || err}`, 'err');
  } finally {
    state.refreshingQuota = false;
    renderQuota();
  }
}

async function doSteer(sess, text) {
  const prompt = (text || '').trim();
  if (!prompt) {
    showToast('请先输入纠偏指令', 'warn');
    return;
  }
  state.busyAction = true;
  renderControls();
  try {
    const res = await app.callServerTool({
      name: 'codex_app_steer',
      arguments: {
        thread_id: sess.thread_id,
        turn_id: sess.latest_turn_id || undefined,
        prompt,
      },
    });
    if (res?.isError) throw new Error(res?.content?.[0]?.text || 'steer failed');
    showToast('已注入实时纠偏指令（将在对话流中可见）', 'ok');
    await fetchSnapshot({ queue: true });
  } catch (err) {
    showToast(`纠偏失败: ${err.message || err}`, 'err');
  } finally {
    state.busyAction = false;
    renderControls();
  }
}

async function doInterrupt(sess) {
  state.busyAction = true;
  renderControls();
  try {
    const res = await app.callServerTool({
      name: 'codex_app_interrupt',
      arguments: {
        thread_id: sess.thread_id,
        turn_id: sess.latest_turn_id || undefined,
      },
    });
    if (res?.isError) throw new Error(res?.content?.[0]?.text || 'interrupt failed');
    showToast('已发送中断信号，等待 Codex 停止', 'warn');
    await fetchSnapshot({ queue: true });
  } catch (err) {
    showToast(`中断失败: ${err.message || err}`, 'err');
  } finally {
    state.busyAction = false;
    renderControls();
  }
}

async function sendToOrchestrator(text) {
  const msg = (text || '').trim();
  if (!msg) return;
  if (!state.capabilities?.message) {
    showToast('当前视图不支持直接回传主控对话，请切回侧栏或主对话操作', 'warn');
    return;
  }
  try {
    const res = await app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: msg }],
    });
    if (res?.isError) throw new Error(res?.error || '宿主拒绝了回传消息');
    showToast('已发送到 Antigravity 主控对话', 'ok');
  } catch (err) {
    showToast(`发送失败: ${err.message || err}`, 'err');
  }
}

async function openInCodexDesktop(threadId) {
  const id = String(threadId || '').trim();
  if (!id) return;
  const url = `codex://threads/${encodeURIComponent(id)}`;
  try {
    const res = await app.callServerTool({
      name: 'codex_app_open_desktop',
      arguments: { thread_id: id },
    });
    if (res?.isError) throw new Error(res?.content?.[0]?.text || 'open failed');
    showToast('已唤起 Codex 桌面端打开该线程', 'ok');
  } catch {
    await copyText(url, 'Codex 深链');
  }
}

async function openFileInPane(filePath) {
  if (!filePath) return;
  const normalized = String(filePath).replace(/\\/g, '/');
  const uri = normalized.startsWith('file://')
    ? normalized
    : `file:///${normalized.replace(/^\/+/, '')}`;
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      { parse: (v) => v }
    );
    if (res?.isError) showToast('当前视图不支持侧栏打开文件', 'warn');
  } catch {
    showToast(`路径: ${filePath}`, 'info');
  }
}


const dom = {};
const projectNodes = new Map();
const optionGroups = new Map();
const conversations = new Map();
const lazyDetails = new WeakMap();
const narrowPane = matchMedia('(max-width: 700px)');
let renderedSession = null;
let navigation = null;
let networkAlert = null;
let networkOverdue = null;

function setMarkup(node, html) {
  if (node.markup !== html) {
    node.innerHTML = html;
    node.markup = html;
  }
}

function setText(node, value) {
  const text = String(value ?? '');
  if (node.textContent !== text) node.textContent = text;
}

function makeNode(tag, html = '', className = '') {
  const el = document.createElement(tag);
  el.className = className;
  if (html) setMarkup(el, html);
  return el;
}

function syncRows(parent, nodes, items, keyOf, create, update) {
  const retained = new Set(items.map(keyOf));
  for (const [key, node] of nodes) {
    if (!retained.has(key)) {
      node.remove();
      nodes.delete(key);
    }
  }
  let cursor = parent.firstElementChild;
  for (const item of items) {
    const key = keyOf(item);
    let node = nodes.get(key);
    if (!node) {
      node = create(item);
      nodes.set(key, node);
    }
    update(node, item);
    if (node === cursor) cursor = cursor.nextElementSibling;
    else parent.insertBefore(node, cursor);
  }
}

function mount() {
  const root = document.getElementById('root');
  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="side-brand"><span class="brand-mark">${CODEX_SVG}</span><span class="brand-title">Codex Monitor</span><span class="brand-ver">v${VERSION}</span></div>
        <div class="side-head"><div class="search-field">
          <svg class="search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="M10.8 10.8L14 14"/></svg>
          <input id="side-search" class="ctrl-input" type="text" placeholder="搜索项目、会话或 Prompt…"/>
        </div></div>
        <div class="side-list"><div id="side-groups"></div><div id="empty-side" class="empty-side">暂无 Codex 协作会话</div></div>
      </aside>
      <section class="chat-pane">
        <header class="chat-header">
          <div id="thread-meta" class="thread-meta"></div>
          <div class="header-controls">
            <div class="quota-wrap">
              <button id="btn-quota-pill" class="quota-pill" title="查看 Codex 5h/7d 实时额度" aria-expanded="false"></button>
              <div id="quota-pop" class="quota-pop" inert aria-hidden="true">
                <div class="qp-head"><strong id="quota-title"></strong><span class="qp-actions"><button id="btn-backend-toggle" class="btn btn-sm" title="释放后台 codex 进程以便在桌面端切换账号"></button><button id="btn-quota-sync" class="btn btn-sm">刷新</button></span></div>
                <div id="quota-rows"></div>
              </div>
            </div>
            <button id="btn-follow" class="follow-toggle" title="自动选择运行会话，并在靠近底部时跟随">
              <span class="toggle-track"><span class="toggle-thumb"></span></span><span>跟随</span>
            </button>
            <button id="btn-theme" class="icon-btn"></button>
            <button id="btn-refresh" class="icon-btn" title="手动刷新">${REFRESH_SVG}</button>
          </div>
        </header>
        <div class="compact-switcher"><select id="sess-select" class="ctrl-select" aria-label="选择会话"></select></div>
        <div id="toast" class="toast" role="status"></div>
        <div id="net-banner" class="net-banner" hidden>
          <div><strong id="net-title"></strong> <span id="net-time"></span><div id="net-text" class="nb-msg"></div></div>
          <button id="btn-net-interrupt" class="btn btn-sm btn-danger">立即中断</button>
        </div>
        <div id="chat-scroll" class="chat-scroll"><div id="chat-feed" class="chat-feed"></div></div>
        <div id="control-dock" class="control-dock" hidden>
          <div id="steer-row" class="dock-row" hidden>
            <input id="steer-input" class="dock-input" type="text" placeholder="输入实时纠偏指令（直接注入 Codex）"/>
            <button id="btn-steer" class="btn btn-primary">发送纠偏</button><button id="btn-interrupt" class="btn btn-danger">中断</button>
          </div>
          <div id="orch-row" class="dock-row" hidden>
            <input id="orch-input" class="dock-input" type="text" placeholder="回传 Antigravity 宿主"/>
            <button id="btn-orch-send" class="btn">回传宿主</button>
          </div>
        </div>
      </section>
    </div>`;
  for (const el of root.querySelectorAll('[id]')) dom[el.id] = el;

  root.addEventListener('click', handleClick);
  root.addEventListener('toggle', (event) => {
    if (event.target.open) populateDetails(event.target);
  }, true);
  root.addEventListener('input', (event) => {
    if (event.target !== dom['side-search']) return;
    state.searchQuery = event.target.value;
    if (state.searchFrame !== null) return;
    state.searchFrame = requestAnimationFrame(() => {
      state.searchFrame = null;
      render();
    });
  });
  root.addEventListener('change', (event) => {
    if (event.target === dom['sess-select']) selectThread(event.target.value);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    if (event.target === dom['steer-input']) dom['btn-steer'].click();
    if (event.target === dom['orch-input']) dom['btn-orch-send'].click();
  });
  narrowPane.addEventListener('change', render);
}

function pickedSession() {
  return state.sessions.find((session) => session.thread_id === state.selectedThreadId);
}

function selectThread(id) {
  state.selectedThreadId = id || null;
  state.autoFollow = false;
  state.quotaPopoverOpen = false;
  render();
  const sess = pickedSession();
  if (state.connected && sess && sess.turns_loaded === false) {
    fetchSnapshot({ queue: true });
  }
}

function handleClick(event) {
  const button = event.target.closest('button');
  if (state.quotaPopoverOpen && !event.target.closest('.quota-wrap')) {
    state.quotaPopoverOpen = false;
    renderQuota();
  }
  if (!button) return;
  if (button.dataset.selectThread) {
    selectThread(button.dataset.selectThread);
    return;
  }
  if (button.dataset.openFile) {
    openFileInPane(button.dataset.openFile);
    return;
  }
  if (button.dataset.copyTid) {
    copyText(button.dataset.copyTid, 'Thread ID');
    return;
  }
  if (button.dataset.openCodex) {
    openInCodexDesktop(button.dataset.openCodex);
    return;
  }
  if (button.dataset.loadTurn) {
    const [tid, uid] = button.dataset.loadTurn.split('::');
    loadFullTurnDetail(tid, uid);
    return;
  }
  switch (button.id) {
    case 'btn-follow':
      state.autoFollow = !state.autoFollow;
      render();
      break;
    case 'btn-theme':
      state.userPinnedTheme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme(state.userPinnedTheme);
      renderHeader(pickedSession());
      break;
    case 'btn-refresh':
      fetchSnapshot({ force: true });
      break;
    case 'btn-quota-pill':
      state.quotaPopoverOpen = !state.quotaPopoverOpen;
      renderQuota();
      if (state.quotaPopoverOpen && !state.quota?.available && state.backendState !== 'paused') refreshQuotaLive();
      break;
    case 'btn-quota-sync':
      refreshQuotaLive();
      break;
    case 'btn-backend-toggle':
      toggleBackendControl();
      break;
    case 'btn-steer': {
      const session = pickedSession();
      if (session?.status === 'inProgress') doSteer(session, dom['steer-input'].value);
      break;
    }
    case 'btn-interrupt':
    case 'btn-net-interrupt': {
      const session = pickedSession();
      if (session?.status === 'inProgress') doInterrupt(session);
      break;
    }
    case 'btn-orch-send': {
      const session = pickedSession();
      const input = dom['orch-input'];
      const message = input.value.trim();
      if (session && message) {
        input.value = '';
        sendToOrchestrator(`[关于 Codex 线程 ${session.label || session.thread_id} (${session.thread_id.slice(0, 8)})] ${message}`);
      }
      break;
    }
  }
}

function renderQuota() {
  const quota = state.quota;
  const available = Boolean(quota?.available && quota.bottleneck);
  const remaining = available ? Math.round(quota.bottleneck.remainingPercent) : 0;
  const tone = available ? quotaTone(remaining) : 'muted';
  const circumference = 2 * Math.PI * 7.5;
  const offset = circumference * (1 - Math.max(0, Math.min(100, remaining)) / 100);
  const pill = dom['btn-quota-pill'];
  const paused = state.backendState === 'paused';
  const label = state.backendBusy ? '处理中'
    : state.refreshingQuota ? '同步中'
    : paused ? '已释放'
    : available ? `${remaining}% · ${quota.bottleneck.shortLabel || ''}${quota.stale ? ' (旧)' : ''}` : '额度 --';
  setMarkup(pill, `
    <svg class="q-ring q-${paused ? 'muted' : tone}" width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
      <circle class="q-track" cx="10" cy="10" r="7.5" fill="none" stroke-width="2.3"></circle>
      <circle class="q-arc" cx="10" cy="10" r="7.5" fill="none" stroke-width="2.3"
        stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"
        stroke-linecap="round" transform="rotate(-90 10 10)"></circle>
    </svg><span>${esc(label)}</span>`);
  const open = state.quotaPopoverOpen;
  const popover = dom['quota-pop'];
  popover.classList.toggle('is-visible', open);
  popover.inert = !open;
  popover.setAttribute('aria-hidden', String(!open));
  pill.setAttribute('aria-expanded', String(open));
  if (!open) return;
  const button = dom['btn-quota-sync'];
  button.disabled = state.refreshingQuota || state.backendBusy;
  setText(button, state.refreshingQuota ? '同步中…' : '刷新');
  const backendBtn = dom['btn-backend-toggle'];
  backendBtn.disabled = state.backendBusy || state.refreshingQuota;
  setText(backendBtn, state.backendBusy ? '处理中…' : (paused ? '重连账号' : '释放进程'));
  setText(dom['quota-title'], paused ? '后台已释放（可切账号）' : (quota?.stale ? 'Codex 额度（旧缓存）' : 'Codex 实时额度'));
  const rows = (quota?.windows || []).map((window) => {
    const tone = quotaTone(window.remainingPercent);
    return `<div class="qp-row">
      <div class="qp-row-top"><span>${esc(window.label)}</span><strong class="q-txt-${tone}">剩余 ${Math.round(window.remainingPercent)}%</strong></div>
      <div class="qp-bar"><div class="qp-fill q-bg-${tone}" style="width:${Math.max(0, Math.min(100, window.remainingPercent))}%"></div></div>
      <div class="qp-sub">已用 ${Math.round(window.usedPercent)}% · 重置 ${esc(fmtReset(window.resetsAtMs))}</div>
    </div>`;
  }).join('');
  const meta = [
    quota?.planType && `套餐 ${quota.planType}`,
    quota?.resetCreditsAvailable > 0 && `重置券 ${quota.resetCreditsAvailable}`,
    quota?.ordinaryUsageAllowed === false && '常规用量受限',
    quota?.updatedAtMs && `更新 ${fmtClock(quota.updatedAtMs)}`,
    quota?.error
  ].filter(Boolean).join(' · ');
  setMarkup(dom['quota-rows'], available
    ? rows + (meta ? `<div class="qp-foot">${esc(meta)}</div>` : '')
    : `<div class="muted">${esc(quota?.error || '暂无可用额度数据')}</div>`);
}

function renderToast() {
  const toast = state.toast || (state.syncError && { kind: 'err', msg: `刷新失败 · ${state.syncError}` });
  const node = dom.toast;
  if (toast) {
    node.className = `toast toast-${toast.kind} is-visible`;
    setText(node, toast.msg);
  } else {
    node.className = 'toast';
    setText(node, '');
  }
}

function projectGroups(sessions) {
  const groups = new Map();
  for (const session of sessions) {
    const name = session.project || '未归类项目';
    const key = (session.project || session.cwd || name).toLowerCase();
    if (!groups.has(key)) groups.set(key, { key, name, cwd: session.cwd, sessions: [] });
    groups.get(key).sessions.push(session);
  }
  return [...groups.values()];
}

function matchesSearch(session, query) {
  return Boolean(session.search_text && session.search_text.includes(query)) ||
    [session.project, session.cwd, session.label, session.model, session.thread_id].some(
      (text) => text?.toLowerCase().includes(query)
    ) || (session.turns || []).some((turn) =>
      [turn.prompt, turn.live_message, turn.full_message].some((text) => text?.toLowerCase().includes(query))
    );
}

function renderNavigation() {
  const query = state.searchQuery.trim().toLowerCase();
  const mode = narrowPane.matches;
  if (navigation?.sessions === state.sessions && navigation.query === query &&
      navigation.mode === mode && navigation.id === state.selectedThreadId &&
      navigation.follow === state.autoFollow) return;

  const filtered = query ? state.sessions.filter((session) => matchesSearch(session, query)) : state.sessions;
  const running = filtered.find((session) => session.status === 'inProgress');
  if ((state.autoFollow && running) || !filtered.some((session) => session.thread_id === state.selectedThreadId)) {
    state.selectedThreadId = (running || filtered[0])?.thread_id || null;
  }
  const groups = projectGroups(filtered);
  navigation = { sessions: state.sessions, query, mode, id: state.selectedThreadId, follow: state.autoFollow };
  if (mode) {
    const select = dom['sess-select'];
    syncRows(select, optionGroups, groups, (group) => group.key, () => {
      const node = makeNode('optgroup');
      node.items = new Map();
      return node;
    }, (node, group) => {
      node.label = `${group.name} (${group.sessions.length})`;
      syncRows(node, node.items, group.sessions, (session) => session.thread_id, () => makeNode('option'), (option, session) => {
        option.value = session.thread_id;
        setText(option, `${session.status === 'inProgress' ? '● ' : ''}${session.label || session.thread_id.slice(0, 12)} · ${session.turn_count}轮`);
      });
    });
    select.disabled = groups.length === 0;
    select.value = state.selectedThreadId || '';
    return;
  }

  dom['empty-side'].hidden = groups.length > 0;
  syncRows(dom['side-groups'], projectNodes, groups, (group) => group.key, (group) => {
    const node = makeNode('details', `<summary class="proj-head"><svg class="proj-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg><span class="proj-name"></span><span class="status-dot running" hidden></span><span class="proj-count"></span></summary><div class="proj-items"></div>`, 'proj-group');
    node.open = group === groups[0] || group.sessions.some((session) =>
      session.status === 'inProgress' || session.thread_id === state.selectedThreadId
    );
    node.items = new Map();
    return node;
  }, (node, group) => {
    const summary = node.firstElementChild;
    summary.title = group.cwd || group.name;
    setText(summary.querySelector('.proj-name'), group.name);
    setText(summary.querySelector('.proj-count'), group.sessions.length);
    summary.querySelector('.status-dot').hidden = !group.sessions.some((session) => session.status === 'inProgress');
    syncRows(node.lastElementChild, node.items, group.sessions, (session) => session.thread_id, (session) => {
      const button = makeNode('button', '<span class="side-item-head"><span class="side-title"></span><span class="status-dot"></span></span><span class="side-meta"></span>', 'side-item');
      button.dataset.selectThread = session.thread_id;
      return button;
    }, (button, session) => {
      const title = session.label || session.thread_id.slice(0, 12);
      const titleNode = button.querySelector('.side-title');
      setText(titleNode, title);
      titleNode.title = title;
      button.classList.toggle('active', session.thread_id === state.selectedThreadId);
      button.querySelector('.status-dot').className = `status-dot ${session.status === 'inProgress' ? 'running' : session.status === 'failed' ? 'err' : 'done'}`;
      setText(button.querySelector('.side-meta'), `${session.model || 'default'} · ${session.turn_count}轮${session.compaction_count ? ` · 压缩${session.compaction_count}/2` : ''} · ${fmtClock(session.updated_at)}`);
    });
  });
}

function renderHeader(session) {
  const title = dom['thread-meta'];
  if (!session) {
    setMarkup(title, `<div class="thread-name">Codex Monitor</div><div class="thread-sub">${esc(state.snapshot?.codex_version || '等待连接')}</div>`);
  } else {
    const t = session.tokens || {};
    const cache = t.in > 0 ? Math.round((100 * (t.cached || 0)) / t.in) : 0;
    const stats = [
      `${session.model || 'default'}${session.effort ? ` · ${session.effort}` : ''}`,
      `${session.turn_count || session.turns.length} 轮`,
      `压缩 ${session.compaction_count || 0}/2${session.compaction_count >= 2 ? '（建议换线）' : ''}`,
      (t.in || t.last_ctx) && `上下文 ${fmtNum(t.last_ctx || t.in)} · 缓存 ${cache}%`
    ].filter(Boolean);
    setMarkup(title, `<div class="thread-title-group" title="${esc(session.cwd || session.thread_id)}">
      <div class="thread-title-row"><span class="thread-name">${esc(session.project || '未归类项目')}</span><span class="thread-sep">/</span>
      <span class="thread-label" title="${esc(session.label || session.thread_id)}">${esc(session.label || session.thread_id.slice(0, 12))}</span>
      ${session.status === 'inProgress' ? '<span class="header-run-dot" title="执行中"></span>' : ''}</div>
      <div class="thread-id-row"><span class="tid-lbl">Thread ID</span><code class="tid-val">${esc(session.thread_id)}</code>
      <button id="btn-copy-tid" class="copy-btn" data-copy-tid="${esc(session.thread_id)}" title="复制 Thread ID">${COPY_SVG}<span>复制</span></button>
      <button id="btn-open-codex" class="copy-btn" data-open-codex="${esc(session.thread_id)}" title="在 Codex 桌面端打开该线程">${OPEN_SVG}<span>在 Codex 打开</span></button></div>
      <div class="thread-sub">${esc(stats.join(' · '))}</div></div>`);
  }
  dom['btn-follow'].classList.toggle('is-on', state.autoFollow);
  dom['btn-follow'].setAttribute('aria-pressed', String(state.autoFollow));
  const theme = dom['btn-theme'];
  theme.title = state.theme === 'dark' ? '切换浅色模式' : '切换深色模式';
  setMarkup(theme, state.theme === 'dark' ? SUN_SVG : MOON_SVG);
}

function renderControls(session = pickedSession()) {
  const running = session?.status === 'inProgress';
  const canMessage = Boolean(session && state.capabilities?.message);
  dom['control-dock'].hidden = !running && !canMessage;
  dom['steer-row'].hidden = !running;
  dom['orch-row'].hidden = !canMessage;
  dom['btn-net-interrupt'].hidden = !running;
  for (const id of ['steer-input', 'btn-steer', 'btn-interrupt', 'btn-net-interrupt']) {
    dom[id].disabled = state.busyAction;
  }
}


function detailsValue(details, kind, value) {
  let view = lazyDetails.get(details);
  if (!view) {
    view = { kind, value, mounted: undefined };
    lazyDetails.set(details, view);
  } else {
    view.value = value;
  }
  if (details.open && details.isConnected) populateDetails(details);
}

function populateDetails(details) {
  const view = lazyDetails.get(details);
  if (!view || view.value === view.mounted) return;
  view.mounted = view.value;
  const body = details.lastElementChild;
  if (view.kind === 'trace') {
    renderTrace(body, view.value);
  } else if (view.kind === 'diff') {
    const top = body.scrollTop;
    const left = body.scrollLeft;
    setMarkup(body, renderDiff(view.value));
    body.scrollTop = top;
    body.scrollLeft = left;
  } else {
    const top = body.scrollTop;
    setText(body, view.value);
    body.scrollTop = top;
  }
}

function createStep(kind) {
  const body = kind === 'diff' ? '<div class="diff-view"></div>' : '<pre class="step-out"></pre>';
  return makeNode('details', '<summary></summary>' + body, 'step-box');
}

function updateFileStep(node, diff, path, kind, label) {
  const type = String(kind || '').toLowerCase();
  const style = /add|create/.test(type) ? 'k-add' : /del/.test(type) ? 'k-del' : 'k-upd';
  setMarkup(node.firstElementChild, `<span class="file-kind ${style}">${label || (style === 'k-add' ? '新建' : style === 'k-del' ? '删除' : '修改')}</span>
    <span class="file-name">${esc(path)}</span><span class="diff-hint">查看差异 ›</span>`);
  detailsValue(node, 'diff', diff || '');
}

function renderEvent(node, event, cwd) {
  if (event.kind === 'command') {
    const details = node.firstElementChild;
    const rc = event.exit_code;
    setMarkup(details.firstElementChild, `<span class="step-icon mono">$</span>
      <span class="cmd-preview" title="${esc(event.cmd)}">${esc(event.cmd)}</span>
      <span class="step-pill ${rc == null ? 'st-run' : rc === 0 ? 'st-ok' : 'st-err'}">${rc == null ? '运行中' : rc === 0 ? '通过' : `退出 ${rc}`}${event.duration_s != null ? ` · ${event.duration_s}s` : ''}</span>`);
    detailsValue(details, 'text', event.output || '（无终端输出）');
  } else if (event.kind === 'file_change') {
    const files = (event.changes || []).map((file, index) => ({ file, index }));
    syncRows(node, node.files, files, ({ file, index }) => JSON.stringify([file.path, index]), () => createStep('diff'),
      (details, { file }) => updateFileStep(details, file.diff, relPath(file.path, cwd), file.kind));
  } else if (event.kind === 'commentary') {
    if (node.text !== event.text) {
      node.text = event.text;
      setMarkup(node, `<span class="step-icon">›</span><div class="step-text rich-body">${formatRichText(event.text)}</div>`);
    }
  } else if (event.kind === 'steer') {
    setMarkup(node, `<span class="step-icon">↪</span><div class="step-text"><strong>Antigravity 中途纠偏 · </strong>${esc(event.text)}</div>`);
  } else if (event.kind === 'compaction') {
    setText(node, `上下文自动压缩 · 累计 ${event.count || '?'}/2 次`);
  } else if (event.kind === 'mcp') {
    const bad = Boolean(event.error) || event.status === 'failed';
    setMarkup(node, `<span class="step-icon">◇</span><code class="cmd-preview">${esc(event.server || 'mcp')}.${esc(event.tool || 'call')}</code>
      <span class="step-pill ${bad ? 'st-err' : 'st-ok'}">${bad ? '失败' : '已调用'}</span>`);
  }
}

function renderTrace(body, { turn, cwd }) {
  if (!body.traceParts) {
    body.traceParts = {
      plan: makeNode('pre', '', 'step-plan'),
      events: makeNode('div', '', 'trace-events'),
      diff: createStep('diff'),
      warnings: makeNode('div', '', 'step step-warn-box'),
      waiting: makeNode('div', '', 'step-wait')
    };
    body.eventNodes = new Map();
    body.append(...Object.values(body.traceParts));
  }
  const parts = body.traceParts;
  const events = turn.events || [];
  const perFileDiff = events.some((event) => event.kind === 'file_change' && event.changes?.some((file) => file.diff));
  parts.plan.hidden = !turn.plan_text;
  setText(parts.plan, turn.plan_text);
  syncRows(parts.events, body.eventNodes, events, (event) =>
    event.id ?? [event.kind, event.ts, event.cmd, event.text, event.tool, event.count, event.changes?.[0]?.path].join(':'),
  (event) => {
    const node = makeNode('div', '', `step step-${event.kind === 'commentary' ? 'note' : event.kind === 'compaction' ? 'compact' : event.kind}`);
    if (event.kind === 'command') node.append(createStep('text'));
    if (event.kind === 'file_change') node.files = new Map();
    return node;
  }, (node, event) => renderEvent(node, event, cwd));
  parts.diff.hidden = !turn.diff_preview || perFileDiff;
  if (!parts.diff.hidden) updateFileStep(parts.diff, turn.diff_preview, '整体 Unified Diff', 'update', 'Diff');
  const warnings = turn.warnings || [];
  parts.warnings.hidden = warnings.length === 0;
  if (warnings.length) {
    setMarkup(parts.warnings, `<strong>警告（${warnings.length}）</strong>${warnings.map((warning) => `<div>${esc(warning)}</div>`).join('')}`);
  }
  parts.waiting.hidden = Boolean(events.length || turn.plan_text || turn.diff_preview || warnings.length || turn.status !== 'inProgress');
  setText(parts.waiting, '正在等待 Codex 报告执行步骤…');
}

function fileButtons(turn, cwd) {
  const files = (turn.files_changed || []).map((file) => {
    const clean = String(file).replace(/^[a-z]{2,}:/i, '');
    return `<button class="touched-chip" data-open-file="${esc(clean)}" title="${esc(clean)}"><span class="chip-mark">~</span><span>${esc(relPath(clean, cwd))}</span></button>`;
  });
  if (turn.output_file) {
    files.push(`<button class="touched-chip chip-out" data-open-file="${esc(turn.output_file)}">${esc(relPath(turn.output_file, cwd))}</button>`);
  }
  if (turn.log_file) {
    files.push(`<button class="touched-chip chip-log" data-open-file="${esc(turn.log_file)}">JSON 日志</button>`);
  }
  return files.join('');
}

function createRound(turn) {
  const node = makeNode('div', `<div class="msg-row from-right"><div class="msg-col ag-col">
    <div class="speaker-line right"><span class="prompt-meta"></span><span class="speaker-name">Antigravity</span>
      <span class="avatar avatar-ag" title="Antigravity">${AG_SVG}</span></div>
    <div class="bubble-dispatch"><div class="prompt-preview rich-body"></div>
      <details class="more-prompt" hidden><summary>查看完整 Prompt</summary><pre class="prompt-full"></pre></details>
    </div></div></div>
    <div class="msg-row from-left"><div class="msg-col codex-col">
    <div class="speaker-line"><span class="avatar avatar-cx" title="Codex">${CODEX_SVG}</span>
      <span class="speaker-name">Codex</span><span class="model-tag"></span></div>
    <div class="exec-content">
      <details class="trace-drawer" hidden>
        <summary class="trace-summary"><span class="trace-icon" aria-hidden="true"><span class="spinner"></span><span class="trace-mark">▤</span></span>
          <span class="trace-label"></span><span class="trace-chevron">⌄</span></summary>
        <div class="trace-body"></div>
      </details>
      <div class="turn-status step-pill" hidden></div>
      <div class="reply-card" hidden><div class="reply-body rich-body"></div><div class="touched-row" hidden></div></div>
      <div class="thinking-line" hidden>Codex 正在执行任务…</div>
      <div class="details-truncated muted" hidden></div>
    </div></div></div>`, 'round-pair');
  node.dataset.turnId = turn.turn_id;
  node.parts = {};
  for (const cls of ['prompt-meta', 'prompt-preview', 'more-prompt', 'model-tag', 'trace-drawer',
    'trace-label', 'turn-status', 'reply-card', 'reply-body', 'touched-row', 'thinking-line', 'details-truncated']) {
    node.parts[cls] = node.querySelector('.' + cls);
  }
  node.parts['trace-drawer'].open = turn.status === 'inProgress';
  return node;
}

function updateRound(node, turn, session, number) {
  const sameTurn = node.turn === turn || (turn.view_version && node.turn?.view_version === turn.view_version);
  const unchanged = sameTurn && node.cwd === session.cwd && node.sessionModel === session.model;
  if (unchanged && node.number === number) return;
  const parts = node.parts;
  const promptMeta = `<span class="speaker-time">${esc(fmtClock(turn.started_at))}</span>
    ${turn.prompt_file ? `<button class="link-pill" data-open-file="${esc(turn.prompt_file)}" title="${esc(turn.prompt_file)}">prompt_file</button>` : ''}
    <span class="round-tag">第 ${number} 轮委派</span>`;
  node.number = number;
  setMarkup(parts['prompt-meta'], promptMeta);
  if (unchanged) return;
  node.turn = turn;
  node.cwd = session.cwd;
  node.sessionModel = session.model;

  const prompt = turn.prompt || '';
  if (node.prompt !== prompt) {
    node.prompt = prompt;
    const leading = prompt.slice(0, 440).split('\n', 7);
    const isLong = prompt.length > 440 || leading.length > 6;
    const preview = isLong ? leading.slice(0, 6).join('\n') : prompt;
    setMarkup(parts['prompt-preview'], preview ? formatRichText(preview) : '<div class="muted">暂无此轮委派 Prompt</div>');
    parts['more-prompt'].hidden = !isLong;
    if (isLong) detailsValue(parts['more-prompt'], 'text', prompt);
  }

  setText(parts['model-tag'], `${turn.model || session.model || 'default'}${turn.effort ? ` · ${turn.effort}` : ''}`);
  const running = turn.status === 'inProgress';
  const status = turn.status === 'failed' ? '执行失败' : turn.status === 'interrupted' ? '已中断' : '';
  const trace = parts['trace-drawer'];
  const hasTrace = running || turn.plan_text || turn.events?.length || turn.warnings?.length || turn.diff_preview;
  trace.hidden = !hasTrace;
  trace.classList.toggle('is-running', running);
  parts['turn-status'].hidden = Boolean(hasTrace || !status);
  parts['turn-status'].className = `turn-status step-pill ${turn.status === 'failed' ? 'st-err' : 'st-warn'}`;
  setText(parts['turn-status'], status);
  if (hasTrace) {
    const summary = [
      status || (running ? '正在执行' : '历史执行'),
      turn.command_count > 0 && `${turn.command_count} 条命令`,
      turn.mcp_call_count > 0 && `${turn.mcp_call_count} 次 MCP`,
      turn.files_changed?.length > 0 && `${turn.files_changed.length} 个文件`,
      fmtDur(turn.duration_ms, turn.started_at, turn.status)
    ].filter(Boolean).join(' · ');
    setText(parts['trace-label'], summary);
    detailsValue(trace, 'trace', { turn, cwd: session.cwd });
  }

  const reply = running ? turn.live_message || turn.full_message : turn.full_message || turn.live_message;
  if (node.reply !== reply) {
    node.reply = reply;
    setMarkup(parts['reply-body'], formatRichText(reply));
  }
  const chips = fileButtons(turn, session.cwd);
  parts['reply-card'].hidden = !reply && !chips;
  parts['touched-row'].hidden = !chips;
  setMarkup(parts['touched-row'], chips);
  parts['thinking-line'].hidden = Boolean(reply || !running);
  parts['details-truncated'].hidden = !turn.details_truncated;
  if (turn.details_truncated) {
    const loadKey = `${turn.thread_id}:${turn.turn_id}`;
    const isLoading = loadingTurns.has(loadKey);
    const liteOnly = String(turn.view_version || '').endsWith(':lite');
    const hint = liteOnly ? '回复完整，过程日志/Diff 已折叠。' : '本轮回复与明细已精简。';
    const btnText = isLoading ? '加载中…' : (liteOnly ? '加载过程明细' : '加载完整回复');
    setMarkup(parts['details-truncated'],
      `<span>${hint}</span><button class="btn btn-sm" data-load-turn="${esc(turn.thread_id)}::${esc(turn.turn_id)}" ${isLoading ? 'disabled' : ''}>${btnText}</button>`);
  }
}

function renderConversation(session, forceRefresh = false) {
  if (!forceRefresh && session === renderedSession) return;
  const switched = session?.thread_id !== renderedSession?.thread_id;
  renderedSession = session;
  const feed = dom['chat-feed'];
  const scroller = dom['chat-scroll'];
  const nearBottom = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 64;
  const current = new Set(state.sessions.map((item) => item.thread_id));
  for (const id of conversations.keys()) {
    if (!current.has(id)) conversations.delete(id);
  }
  if (!session) {
    feed.replaceChildren(makeNode('div', '<div class="empty-title">暂无可查看的 Codex 会话</div>', 'empty-chat'));
    return;
  }
  if (session.turns_loaded === false && (!session.turns || session.turns.length === 0)) {
    feed.replaceChildren(makeNode('div', '<div class="muted">正在加载该会话完整内容…</div>', 'empty-chat'));
    return;
  }

  let conversation = conversations.get(session.thread_id);
  if (!conversation) {
    conversation = { node: makeNode('div', '', 'conversation'), rounds: new Map() };
    conversations.set(session.thread_id, conversation);
  }
  if (feed.firstElementChild !== conversation.node) feed.replaceChildren(conversation.node);
  const turns = session.turns || [];
  const offset = Math.max(0, (session.turn_count || turns.length) - turns.length);
  syncRows(conversation.node, conversation.rounds, turns.map((turn, i) => ({ turn, number: offset + i + 1 })),
    ({ turn }) => turn.turn_id, ({ turn }) => createRound(turn),
    (node, { turn, number }) => updateRound(node, turn, session, number));
  if (switched || (state.autoFollow && nearBottom)) scroller.scrollTop = scroller.scrollHeight;
}

function updateNetworkClock() {
  const alert = networkAlert;
  if (!alert?.active) return;
  const elapsed = alert.started_at_ms
    ? Math.max(0, Math.floor((Date.now() - alert.started_at_ms) / 1000)) : alert.elapsed_seconds || 0;
  const overdue = elapsed >= alert.patience_seconds;
  if (networkOverdue !== overdue) {
    networkOverdue = overdue;
    dom['net-banner'].className = `net-banner ${overdue ? 'nb-err' : 'nb-warn'}`;
    setText(dom['net-title'], overdue ? '网络等待已达耐心上限' : '网络波动，正在等待恢复');
  }
  setText(dom['net-time'], `已等待 ${fmtDurSec(elapsed)} / ${fmtDurSec(alert.patience_seconds)} · 告警 ${alert.warning_count} 次`);
}

function syncNetworkClock() {
  const running = networkAlert?.active && !document.hidden && !state.paused && !state.disposed;
  if (running) {
    updateNetworkClock();
    if (state.networkTimer === null) state.networkTimer = setInterval(updateNetworkClock, 1000);
  } else {
    clearInterval(state.networkTimer);
    state.networkTimer = null;
  }
}

function renderNetwork(session) {
  networkAlert = session?.network_alert;
  dom['net-banner'].hidden = !networkAlert?.active;
  dom['net-text'].hidden = !networkAlert?.last_warning;
  setText(dom['net-text'], networkAlert?.last_warning);
  syncNetworkClock();
}

function render() {
  renderNavigation();
  const session = pickedSession();
  renderHeader(session);
  renderQuota();
  renderToast();
  renderNetwork(session);
  renderControls(session);
  renderConversation(session);
}

function stopTimers() {
  clearTimeout(state.pollTimer);
  clearTimeout(state.toastTimer);
  clearInterval(state.networkTimer);
  state.networkTimer = null;
  if (state.searchFrame !== null) cancelAnimationFrame(state.searchFrame);
  state.searchFrame = null;
}

function resumeUpdates() {
  if (!state.disposed && !state.paused && !document.hidden) {
    syncNetworkClock();
    if (state.connected) fetchSnapshot({ queue: true });
  }
}

app.ontoolresult = (result) => {
  if (result?.isError || state.disposed || state.snapshot) return;
  try {
    applySnapshotData(toolData(result));
  } catch {
    // An ordinary tool result may contain non-JSON text.
  }
};

app.onhostcontextchanged = (context) => {
  if (context?.theme === 'light' || context?.theme === 'dark') {
    document.documentElement.setAttribute('data-host-theme', context.theme);
    if (!state.userPinnedTheme) {
      applyTheme(context.theme);
      renderHeader(pickedSession());
    }
  }
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
};

app.onteardown = () => {
  state.disposed = true;
  stopTimers();
  return {};
};

async function init() {
  applyTheme('dark');
  mount();
  render();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(state.pollTimer);
      syncNetworkClock();
    } else resumeUpdates();
  });
  window.addEventListener('pagehide', () => {
    state.paused = true;
    stopTimers();
    state.toast = null;
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      state.paused = false;
      render();
      resumeUpdates();
    }
  });
  await app.connect();
  if (state.disposed) return;
  state.capabilities = app.getHostCapabilities() || {};
  app.onhostcontextchanged(app.getHostContext());
  state.connected = true;
  renderControls();
  if (!document.hidden) await fetchSnapshot();
}

init().catch((err) => {
  state.syncError = err.message || String(err);
  if (dom.toast) renderToast();
});

