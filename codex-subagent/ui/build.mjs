import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, 'dist');
fs.mkdirSync(outDir, { recursive: true });

const built = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'monitor.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
});

const jsCode = built.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const css = `
:root, [data-theme="light"] {
  color-scheme: light;
  --canvas: #faf7f2;
  --surface: #fffdf9;
  --surface-warm: #ebe4d8;
  --surface-subtle: #f4efe6;
  --bubble-ag: #f1ece2;
  --bubble-ag-border: #dfd6c7;
  --border: #e2d9cb;
  --border-soft: rgba(58, 46, 33, 0.09);
  --ink: #26211c;
  --ink-2: #5c5349;
  --ink-3: #847a6e;
  --clay: #c4623e;
  --clay-soft: rgba(196, 98, 62, 0.12);
  --ag-accent: #3b6ea5;
  --ag-soft: rgba(59, 110, 165, 0.11);
  --sage: #2f7d57;
  --sage-soft: rgba(47, 125, 87, 0.11);
  --amber: #b97014;
  --amber-soft: rgba(185, 112, 20, 0.12);
  --crimson: #c23b3b;
  --crimson-soft: rgba(194, 59, 59, 0.11);
  --code-bg: #f3eee5;
  --shadow-sm: 0 1px 2px rgba(45, 34, 22, 0.06);
  --shadow-pop: 0 10px 26px rgba(45, 34, 22, 0.12);
  --sans: var(--font-sans, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif);
  --serif: var(--font-sans, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif);
  --mono: "Cascadia Code", "JetBrains Mono", ui-monospace, Consolas, monospace;
}

[data-theme="dark"] {
  color-scheme: dark;
  --canvas: #111318;
  --surface: #171a21;
  --surface-warm: #212530;
  --surface-subtle: #14171d;
  --bubble-ag: #1b2232;
  --bubble-ag-border: #2a354d;
  --border: rgba(255, 255, 255, 0.10);
  --border-soft: rgba(255, 255, 255, 0.06);
  --ink: #e6e8ee;
  --ink-2: #9ca3b3;
  --ink-3: #6d7587;
  --clay: #38bdf8;
  --clay-soft: rgba(56, 189, 248, 0.14);
  --ag-accent: #60a5fa;
  --ag-soft: rgba(96, 165, 250, 0.14);
  --sage: #34d399;
  --sage-soft: rgba(52, 211, 153, 0.14);
  --amber: #f59e0b;
  --amber-soft: rgba(245, 158, 11, 0.15);
  --crimson: #f87171;
  --crimson-soft: rgba(248, 113, 113, 0.15);
  --code-bg: #0d1016;
  --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.30);
  --shadow-pop: 0 10px 26px rgba(0, 0, 0, 0.32);
}

[data-theme="dark"][data-host-theme="dark"] {
  --canvas: var(--color-background-primary, #111318);
  --surface: var(--color-background-secondary, #171a21);
  --surface-warm: var(--color-background-tertiary, #212530);
  --surface-subtle: var(--color-background-secondary, #14171d);
  --border: var(--color-border-primary, rgba(255, 255, 255, 0.10));
  --ink: var(--color-text-primary, #e6e8ee);
  --ink-2: var(--color-text-secondary, #9ca3b3);
  --ink-3: var(--color-text-tertiary, #6d7587);
}

* { box-sizing: border-box; }
html, body {
  margin: 0; padding: 0; height: 100%;
  background: var(--canvas); color: var(--ink);
  font-family: var(--sans); font-size: 13px; line-height: 1.58;
  -webkit-font-smoothing: antialiased;
}

.shell {
  display: grid;
  grid-template-columns: 244px minmax(0, 1fr);
  height: 100vh;
  overflow: hidden;
}
.compact-switcher { display: none; }
@media (max-width: 700px) {
  .shell { grid-template-columns: 1fr; }
  .sidebar { display: none; }
  .compact-switcher {
    display: flex; align-items: center; gap: 8px;
    padding: 7px 14px; border-bottom: 1px solid var(--border-soft);
    background: var(--surface-subtle);
  }
}

/* Sidebar: Brand + Search + Collapsible Project Groups */
.sidebar {
  background: var(--surface-subtle);
  border-right: 1px solid var(--border-soft);
  display: flex; flex-direction: column; overflow: hidden;
}
.side-brand {
  display: flex; align-items: center; gap: 8px;
  padding: 11px 12px 9px;
}
.brand-mark {
  display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; color: var(--ink-2); flex-shrink: 0;
}
.brand-mark .avatar-svg { width: 16px; height: 16px; }
.brand-title { font-size: 13.5px; font-weight: 600; color: var(--ink); letter-spacing: 0.01em; white-space: nowrap; }
.brand-ver {
  margin-left: auto; font-size: 10.5px; font-family: var(--mono);
  color: var(--ink-3); padding: 1px 5px; border-radius: 5px;
  background: var(--surface-warm);
}

.side-head { padding: 2px 11px 9px; }
.search-field { position: relative; display: flex; align-items: center; }
.search-icon { position: absolute; left: 9px; width: 13px; height: 13px; color: var(--ink-3); pointer-events: none; }
.ctrl-input {
  width: 100%; background: var(--surface-warm); color: var(--ink);
  border: 1px solid transparent; border-radius: 8px;
  padding: 6px 9px 6px 28px; font-size: 12px; font-family: inherit;
}
.ctrl-input::placeholder { color: var(--ink-3); }
.ctrl-input:focus { outline: none; background: var(--surface); border-color: var(--border); }
.ctrl-select {
  width: 100%; background: var(--surface-warm); color: var(--ink);
  border: 1px solid var(--border); border-radius: 8px;
  padding: 5px 9px; font-size: 12px; font-family: inherit;
}

.side-list { flex: 1; overflow-y: auto; padding: 2px 8px 14px; }
#side-groups { display: flex; flex-direction: column; gap: 5px; }
.proj-group { display: flex; flex-direction: column; }
.proj-head {
  display: flex; align-items: center; gap: 6px;
  padding: 5px 7px; border-radius: 8px; cursor: pointer;
  list-style: none; user-select: none;
  color: var(--ink-2); font-size: 12px; font-weight: 600;
}
.proj-head::-webkit-details-marker { display: none; }
.proj-head:hover { background: var(--surface-warm); color: var(--ink); }
.proj-chevron { width: 12px; height: 12px; color: var(--ink-3); flex-shrink: 0; transition: transform .15s ease; }
.proj-group[open] > .proj-head .proj-chevron { transform: rotate(90deg); }
.proj-folder { width: 13px; height: 13px; color: var(--clay); opacity: 0.88; flex-shrink: 0; }
.proj-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.proj-count {
  font-size: 10.5px; font-family: var(--mono); color: var(--ink-3);
  padding: 0 5px; border-radius: 999px; background: var(--surface-warm);
}
.proj-items {
  display: flex; flex-direction: column; gap: 2px;
  padding: 3px 0 2px 10px; margin-left: 10px;
  border-left: 1px solid var(--border-soft);
}
.side-item {
  width: 100%; text-align: left; cursor: pointer;
  padding: 6px 8px; border-radius: 8px;
  border: 1px solid transparent; background: transparent; color: var(--ink);
}
.side-item:hover { background: var(--surface-warm); }
.side-item.active { background: var(--surface); border-color: var(--border); box-shadow: var(--shadow-sm); }
.side-item-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.side-title { font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.side-meta { font-size: 10.5px; color: var(--ink-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.status-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
.status-dot.running { background: var(--clay); }
.status-dot.done { background: var(--sage); opacity: 0.65; }
.status-dot.err { background: var(--crimson); }
.empty-side { padding: 24px 10px; text-align: center; font-size: 12px; color: var(--ink-3); }

/* Chat Pane & Header */
.chat-pane { position: relative; display: flex; flex-direction: column; overflow: hidden; min-width: 0; background: var(--canvas); }
.chat-header {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 9px 16px; border-bottom: 1px solid var(--border-soft);
  background: var(--canvas); flex-shrink: 0;
}
.thread-meta { min-width: 0; flex: 1; }
.thread-title-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.thread-name { font-family: var(--serif); font-size: 14.5px; font-weight: 600; color: var(--ink); flex-shrink: 0; }
.thread-sep { color: var(--ink-3); font-size: 12px; }
.thread-label { font-size: 13px; color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.header-run-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--clay); flex-shrink: 0; }
.thread-id-row {
  display: flex; align-items: center; gap: 6px; margin-top: 3px; flex-wrap: wrap;
}
.tid-lbl { font-size: 10.5px; color: var(--ink-3); }
.tid-val {
  font-family: var(--mono); font-size: 11px; color: var(--ink-2);
  background: var(--surface-warm); border: 1px solid var(--border-soft);
  padding: 1px 6px; border-radius: 5px; user-select: all; word-break: break-all;
}
.copy-btn {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 1px 6px; border-radius: 5px; cursor: pointer;
  border: 1px solid var(--border); background: var(--surface);
  color: var(--ink-2); font-size: 10.5px; font-family: inherit;
}
.copy-btn:hover { border-color: var(--clay); color: var(--ink); }
.copy-btn svg { width: 11px; height: 11px; }
.thread-sub { font-size: 11px; color: var(--ink-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.header-controls { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
.follow-toggle {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 8px 3px 5px; border-radius: 999px;
  background: transparent; border: 1px solid transparent;
  color: var(--ink-2); font-size: 11.5px; cursor: pointer;
}
.follow-toggle:hover { background: var(--surface-warm); color: var(--ink); }
.toggle-track { width: 22px; height: 13px; border-radius: 999px; background: var(--border); position: relative; }
.toggle-thumb { position: absolute; top: 2px; left: 2px; width: 9px; height: 9px; border-radius: 50%; background: var(--surface); transition: transform .16s ease-out; }
.follow-toggle.is-on .toggle-track { background: var(--clay); }
.follow-toggle.is-on .toggle-thumb { transform: translateX(9px); }
.follow-toggle.is-on { color: var(--ink); }

.icon-btn {
  width: 26px; height: 26px; border-radius: 7px; border: 1px solid transparent;
  background: transparent; color: var(--ink-2); display: grid; place-items: center; cursor: pointer;
}
.icon-btn:hover { background: var(--surface-warm); color: var(--ink); }
.icon-btn svg { width: 14px; height: 14px; }

/* Quota Ring + Popover */
.quota-wrap { position: relative; display: inline-flex; align-items: center; }
.quota-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px 2px 4px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--border); background: var(--surface);
  color: var(--ink); font-size: 11px; font-weight: 600;
}
.quota-pill:hover { border-color: var(--clay); }
.q-ring .q-track { stroke: var(--border); }
.q-healthy .q-arc { stroke: var(--sage); }
.q-warn .q-arc { stroke: var(--amber); }
.q-danger .q-arc { stroke: var(--crimson); }
.q-muted .q-arc { stroke: var(--ink-3); }
.q-txt-healthy { color: var(--sage); }
.q-txt-warn { color: var(--amber); }
.q-txt-danger { color: var(--crimson); }
.q-bg-healthy { background: var(--sage); }
.q-bg-warn { background: var(--amber); }
.q-bg-danger { background: var(--crimson); }
.quota-pop {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 60; width: 252px;
  padding: 10px 12px; border-radius: 10px;
  background: var(--surface); border: 1px solid var(--border);
  box-shadow: var(--shadow-pop);
  opacity: 0; transform: translateY(-3px); visibility: hidden;
  transition: opacity .15s ease-out, transform .15s ease-out, visibility 0s .15s;
}
.quota-pop.is-visible { opacity: 1; transform: translateY(0); visibility: visible; transition-delay: 0s; }
.qp-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 8px; font-size: 12px; }
.qp-actions { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
.details-truncated { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qp-row { margin-bottom: 9px; }
.qp-row-top { display: flex; justify-content: space-between; font-size: 11.5px; margin-bottom: 3px; }
.qp-bar { height: 5px; border-radius: 999px; background: var(--surface-warm); overflow: hidden; }
.qp-fill { height: 100%; border-radius: 999px; }
.qp-sub { font-size: 10.5px; color: var(--ink-3); margin-top: 2px; }
.qp-foot { font-size: 10.5px; color: var(--ink-2); border-top: 1px solid var(--border-soft); padding-top: 6px; margin-top: 4px; }

/* Banners & Toast */
.toast {
  position: absolute; z-index: 65; right: 14px; bottom: 72px; max-width: calc(100% - 28px);
  padding: 6px 12px; font-size: 12px; border: 1px solid var(--border); border-radius: 8px;
  background: var(--surface); pointer-events: none; overflow-wrap: anywhere;
  opacity: 0; transform: translateY(4px); transition: opacity .15s ease-out, transform .15s ease-out;
}
.toast.is-visible { opacity: 1; transform: translateY(0); }
.toast-ok { background: var(--sage-soft); color: var(--sage); }
.toast-warn { background: var(--amber-soft); color: var(--amber); }
.toast-err { background: var(--crimson-soft); color: var(--crimson); }
.toast-info { background: var(--ag-soft); color: var(--ag-accent); }
.net-banner {
  display: flex; justify-content: space-between; align-items: center; gap: 10px;
  padding: 7px 16px; font-size: 12px; flex-shrink: 0; border-bottom: 1px solid var(--border-soft);
}
.nb-warn { background: var(--amber-soft); color: var(--amber); }
.nb-err { background: var(--crimson-soft); color: var(--crimson); }
.nb-msg { font-size: 11px; opacity: 0.9; margin-top: 2px; word-break: break-word; }

/* God-View Chat Feed */
.chat-scroll { flex: 1; overflow-y: auto; padding: 16px 16px 28px; }
.chat-feed { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 22px; }
.round-pair { display: flex; flex-direction: column; gap: 14px; }
.msg-row { display: flex; width: 100%; }
.msg-row.from-right { justify-content: flex-end; }
.msg-row.from-left { justify-content: flex-start; }
.msg-col { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ag-col { max-width: 88%; align-items: flex-end; }
.codex-col { width: 100%; max-width: 96%; align-items: flex-start; }

.speaker-line { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--ink-3); flex-wrap: wrap; }
.speaker-line.right { justify-content: flex-end; }
.avatar {
  width: 28px; height: 28px; border-radius: 999px;
  display: grid; place-items: center; flex-shrink: 0;
  background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow-sm);
}
.avatar-svg { width: 17px; height: 17px; display: block; }
.avatar-cx { color: var(--ink); }
.speaker-name { font-weight: 600; color: var(--ink-2); }
.round-tag { padding: 1px 7px; border-radius: 999px; font-size: 10.5px; background: var(--ag-soft); color: var(--ag-accent); font-weight: 500; }
.link-pill {
  padding: 1px 7px; border-radius: 999px; font-size: 10.5px; cursor: pointer;
  border: 1px solid var(--border); background: var(--surface); color: var(--ag-accent);
}
.model-tag { font-family: var(--mono); font-size: 10.5px; color: var(--ink-3); }
.speaker-time { font-family: var(--mono); font-size: 10.5px; color: var(--ink-3); }

/* Antigravity Prompt Bubble */
.bubble-dispatch {
  background: var(--bubble-ag); border: 1px solid var(--bubble-ag-border);
  border-radius: 14px 4px 14px 14px; padding: 10px 14px;
  color: var(--ink); width: 100%; box-shadow: var(--shadow-sm);
}
.more-prompt { margin-top: 7px; border-top: 1px solid var(--border); padding-top: 6px; }
.more-prompt summary { cursor: pointer; font-size: 11.5px; color: var(--ag-accent); font-weight: 500; list-style: none; user-select: none; }
.more-prompt summary::-webkit-details-marker { display: none; }
.prompt-full {
  margin: 7px 0 0; padding: 9px 11px; border-radius: 8px;
  background: var(--surface); border: 1px solid var(--border);
  font-family: var(--mono); font-size: 11.5px; line-height: 1.5;
  white-space: pre-wrap; word-break: break-word; color: var(--ink-2);
  max-height: 280px; overflow-y: auto;
}

/* Codex Execution Column & Trace Drawer */
.exec-content { width: 100%; padding-left: 34px; display: flex; flex-direction: column; gap: 8px; }
@media (max-width: 560px) { .exec-content { padding-left: 0; } }
.trace-drawer {
  border: 1px solid var(--border); border-radius: 11px;
  background: var(--surface-subtle); overflow: hidden;
}
.trace-drawer.is-running { border-color: var(--clay); background: var(--surface); }
.trace-summary {
  padding: 7px 11px; cursor: pointer; list-style: none;
  display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--ink-2); user-select: none;
}
.trace-summary::-webkit-details-marker { display: none; }
.trace-summary:hover { color: var(--ink); }
.trace-icon { color: var(--clay); display: inline-flex; align-items: center; }
.trace-label { flex: 1; font-weight: 500; }
.trace-chevron { font-size: 11px; color: var(--ink-3); transition: transform .15s; }
.trace-drawer[open] .trace-chevron { transform: rotate(180deg); }
.spinner {
  width: 11px; height: 11px; border-radius: 50%;
  border: 1.8px solid var(--clay-soft); border-top-color: var(--clay);
  animation: spin 0.8s linear infinite; display: inline-block;
}
@keyframes spin { to { transform: rotate(360deg); } }

.trace-body {
  padding: 6px 11px 10px; border-top: 1px solid var(--border-soft);
  display: flex; flex-direction: column; gap: 6px;
}
.step { display: flex; flex-direction: column; min-width: 0; }
.trace-events, .step-file_change { display: flex; flex-direction: column; gap: 6px; }
.trace-events:empty { display: none; }
.trace-mark { display: inline-block; }
.trace-drawer .spinner, .trace-drawer.is-running .trace-mark { display: none; }
.trace-drawer.is-running .spinner { display: inline-block; }
.step-note, .step-steer, .step-mcp {
  flex-direction: row; align-items: flex-start; gap: 7px;
  padding: 6px 9px; border-radius: 8px; background: var(--surface);
  border: 1px solid var(--border-soft); font-size: 12px; color: var(--ink-2);
}
.step-steer { border-color: var(--ag-accent); background: var(--ag-soft); color: var(--ink); }
.step-mcp { align-items: center; }
.step-compact {
  text-align: center; font-size: 11px; color: var(--amber);
  padding: 4px 8px; border-radius: 6px; background: var(--amber-soft); font-weight: 500;
}
.step-warn-box {
  padding: 6px 9px; border-radius: 8px; font-size: 11.5px;
  background: var(--amber-soft); color: var(--amber);
}
.step-icon { color: var(--ink-3); flex-shrink: 0; font-size: 12px; }
.step-text { flex: 1; min-width: 0; }
.step-plan { margin: 0; white-space: pre-wrap; font-family: inherit; font-size: 12px; }
.step-wait { font-size: 11.5px; color: var(--ink-3); padding: 3px 2px; }

.step-box { border: 1px solid var(--border-soft); border-radius: 8px; background: var(--surface); overflow: hidden; }
.step-box summary {
  padding: 5px 9px; cursor: pointer; list-style: none;
  display: flex; align-items: center; gap: 7px; font-size: 11.5px;
}
.step-box summary::-webkit-details-marker { display: none; }
.cmd-preview, .file-name {
  flex: 1; font-family: var(--mono); font-size: 11.5px; color: var(--ink);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.step-pill { padding: 1px 6px; border-radius: 999px; font-size: 10.5px; font-family: var(--mono); flex-shrink: 0; }
.st-ok { background: var(--sage-soft); color: var(--sage); }
.st-err { background: var(--crimson-soft); color: var(--crimson); }
.st-run, .st-warn { background: var(--amber-soft); color: var(--amber); }
.step-out {
  margin: 0; padding: 7px 9px; border-top: 1px solid var(--border-soft);
  background: var(--code-bg); font-family: var(--mono); font-size: 11px;
  white-space: pre-wrap; word-break: break-word; color: var(--ink-2);
  max-height: 220px; overflow-y: auto;
}
.file-kind { padding: 1px 6px; border-radius: 5px; font-size: 10.5px; font-weight: 600; flex-shrink: 0; }
.k-add { background: var(--sage-soft); color: var(--sage); }
.k-upd { background: var(--ag-soft); color: var(--ag-accent); }
.k-del { background: var(--crimson-soft); color: var(--crimson); }
.diff-hint { font-size: 10.5px; color: var(--ink-3); flex-shrink: 0; }
.diff-view {
  padding: 6px 0; border-top: 1px solid var(--border-soft);
  background: var(--code-bg); font-family: var(--mono); font-size: 11px;
  max-height: 250px; overflow: auto;
}
.diff-line { padding: 0 10px; white-space: pre; }
.diff-add { background: var(--sage-soft); color: var(--sage); }
.diff-del { background: var(--crimson-soft); color: var(--crimson); }
.diff-hunk { color: var(--ag-accent); font-weight: 600; }

/* Codex Reply Card & Markdown Typography */
.reply-card {
  background: var(--surface); border: 1px solid var(--border);
  border-radius: 12px; padding: 12px 15px; box-shadow: var(--shadow-sm);
}
.rich-body p { margin: 0 0 8px; }
.rich-body p:last-child { margin-bottom: 0; }
.md-h { font-weight: 600; margin: 10px 0 5px; color: var(--ink); }
.md-h1 { font-size: 15px; }
.md-h2 { font-size: 14px; }
.md-h3, .md-h4 { font-size: 13px; }
.inline-code {
  font-family: var(--mono); font-size: 11.5px; padding: 1px 5px; border-radius: 5px;
  background: var(--code-bg); border: 1px solid var(--border-soft); color: var(--ink);
}
.md-code {
  margin: 7px 0; padding: 9px 11px; border-radius: 8px;
  background: var(--code-bg); border: 1px solid var(--border-soft);
  font-family: var(--mono); font-size: 11.5px; overflow-x: auto;
}
.md-hr { border: none; border-top: 1px solid var(--border-soft); margin: 10px 0; }
.md-quote { margin: 6px 0; padding: 4px 10px; border-left: 3px solid var(--clay); color: var(--ink-2); background: var(--surface-subtle); border-radius: 0 6px 6px 0; }
.rich-list { margin: 4px 0 8px; padding-left: 18px; }
.rich-list li { margin: 2px 0; }
.nested-li { margin-left: 14px; }
.table-wrap { overflow-x: auto; margin: 7px 0; }
.md-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.md-table th, .md-table td { border: 1px solid var(--border); padding: 4px 8px; text-align: left; }
.md-table th { background: var(--surface-subtle); font-weight: 600; }

.touched-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border-soft); }
.touched-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 7px; font-family: var(--mono); font-size: 11px;
  background: var(--surface-subtle); border: 1px solid var(--border); color: var(--ink-2);
  cursor: pointer;
}
.touched-chip:hover { border-color: var(--clay); color: var(--ink); }
.chip-mark { color: var(--ag-accent); font-weight: 700; }
.chip-out { color: var(--sage); }
.chip-log { color: var(--ink-3); }

.thinking-line { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--ink-3); padding: 4px 2px; }

/* Bottom Control Dock */
.control-dock {
  flex-shrink: 0; border-top: 1px solid var(--border-soft);
  background: var(--surface-subtle); padding: 8px 14px;
  display: flex; flex-direction: column; gap: 6px;
}
.dock-row { display: flex; gap: 6px; align-items: center; }
.dock-input {
  flex: 1; min-width: 0; padding: 6px 10px; border-radius: 8px;
  border: 1px solid var(--border); background: var(--surface);
  color: var(--ink); font-size: 12.5px; font-family: inherit;
}
.dock-input:focus { outline: none; border-color: var(--clay); }
.btn {
  padding: 5px 11px; border-radius: 7px; cursor: pointer; font-size: 12px; font-weight: 600;
  border: 1px solid var(--border); background: var(--surface); color: var(--ink); white-space: nowrap;
}
.btn:hover:not(:disabled) { border-color: var(--clay); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-sm { padding: 3px 8px; font-size: 11px; }
.btn-primary { background: var(--clay); border-color: var(--clay); color: #fff; }
.btn-danger { background: var(--crimson); border-color: var(--crimson); color: #fff; }

.empty-chat { margin: auto; text-align: center; padding: 48px 20px; max-width: 420px; }
.empty-title { font-family: var(--serif); font-size: 16px; font-weight: 600; margin-bottom: 6px; }
.muted { font-size: 12.5px; color: var(--ink-3); }
.mono { font-family: var(--mono); }
[hidden] { display: none !important; }
.conversation { width: 100%; display: flex; flex-direction: column; }
@media (prefers-reduced-motion: reduce) {
  .proj-chevron, .trace-chevron, .toggle-thumb, .quota-pop, .toast { transition: none; }
  .spinner { animation: none; }
}
`;

const html = `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Codex Monitor</title>
  <style>${css}</style>
</head>
<body>
  <div id="root"></div>
  <script>${jsCode}</script>
</body>
</html>
`;

const outPath = path.join(outDir, 'monitor.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`Built ${outPath} (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB)`);
