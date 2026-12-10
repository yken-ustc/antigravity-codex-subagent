---
name: codex-subagent
description: >-
  Orchestrate local OpenAI Codex models as stateful subagents via `codex app-server` MCP
  with an interactive Codex Monitor UI (live quota, network-stall alerts, compaction tracking,
  cross-project routing). Use when delegating coding, FEM/Abaqus/MATLAB, or academic
  paper-editing tasks to a specific Codex model, monitoring live progress, verifying results,
  reusing contextual threads, or running parallel Codex workers.
---

# Codex Subagent Orchestrator Workflow (`v1.0.9`)

Antigravity acts as **main controller (主控)** supervising local **Codex workers** over `codex app-server` (JSON-RPC 2.0, serialized writer-lock release, idle auto-release & auth-switch detection, persisted thread metadata, and live **Codex Monitor** UI with full selected-thread replies & real-time quota).

## 5-Step Closed Loop

1. **Discover Models, Projects & Reusable Threads (`codex_list_models`, `codex_list_projects`, `codex_list_tasks`)**:
   - Confirm live model IDs and supported `effort` (`low`/`medium`/`high`/`xhigh`/`max`/`ultra`).
   - If the user targets a Codex Desktop project by name, call `codex_list_projects` and pass `project: "<name>"` to `codex_run_task`.
   - **Cache-First Thread Continuity Rule (Mandatory)**:
     - **Within the same research topic / manuscript / codebase task stream**—even across stage transitions (**exploration → derivation → FEM/coding → paper drafting → review/revision → plotting**), Antigravity compactions, or MCP restarts—**ALWAYS reuse the SAME Codex thread via `codex_followup`** until **`compaction_count >= 2`** (`thread_reuse_status: "rotate_new_thread"`).
     - `codex_followup` supports switching `model`, `effort`, `profile` (`fem`/`paper`/`general`), and `developer_instructions` right on the cached thread—**never** spawn a fresh `codex_run_task` just to change stage/profile!
     - `codex_run_task` enforces a same-`cwd` reuse guard for idle threads updated within 6 hours (`compaction_count < 2`). Pass `force_new_thread: true` **only** when starting a genuinely unrelated topic, running explicit parallel workers, rotating after `compaction_count >= 2`, or explicitly asked by the user.
     - **Stale multi-day threads (`historical_explicit_only`)**: do **NOT** silently auto-reuse them unless the user explicitly asks to continue that earlier task.
2. **Dispatch (`codex_followup` or `codex_run_task`) & Open Monitor (`codex_open_monitor`)**:
   - Pass `cwd` (or `project`), `model`, `effort`, `label` (auto-generated if omitted), `profile` (`fem`/`paper`/`general`), `sandbox`, and `approval_mode` (`never` default, or `auto_review`).
   - Fine-tune MCPs per thread with `enable_mcps` / `disable_mcps` (only affects servers configured in `~/.codex/config.toml`).
   - For large briefs or long outputs, pass `prompt_file` and/or `output_file` (written atomically only on successful completion with `.bak` backup if target exists).
   - Call `codex_open_monitor` for long or parallel runs so the user can watch live quota, compaction counter, commands, diffs, and steer/interrupt directly.
   - End-to-end call budget is strictly capped at `wait_seconds <= 145` (under Antigravity's 180s MCP timeout). Use `0` for async parallel dispatch.
3. **Monitor, Network Patience & Steer (`codex_wait_task`, `codex_steer_task`, `codex_interrupt_task`)**:
   - **Network Fluctuation Patience (15 min / 900s default)**: When `network_alert.active === true`, `codex_wait_task` wakes early on the first stall onset. **Do NOT immediately interrupt.** Proactively report the network fluctuation and elapsed time to the user in the main Antigravity chat so they can decide early; otherwise continue monitoring up to **15 minutes** (`network_patience_seconds: 900`) and handle/interrupt only when `recommended_action === "patience_exceeded_handle_now"` or when the user instructs.
   - Steer mid-flight with `codex_steer_task` if drifting.
4. **Independent QA Gate**:
   - Inspect `deliverables`, `recent_commands` (exit codes), `mcp_calls`, `files_changed`, `diff_preview` (or `log_file` / `output_file`), and workspace outputs directly.
5. **Iterate / Branch / Report**:
   - Related follow-up or defects → `codex_followup(thread_id, prompt=...)` (set `fork_if_locked: true` if Codex Desktop currently holds the writer lock).
   - After 2 context compactions (`compaction_count >= 2`) → start a fresh thread via `codex_run_task` with a short handoff summary.
   - A/B alternative → `codex_fork_thread(thread_id, ...)`.
   - Bad turn → `codex_revert_turn(thread_id, before_turn_id)`.

## Domain Guardrails

- **Essential safety vs. wasteful bloat**: Always keep real backups before editing configs/existing outputs, protect original ODBs/raw data/failed logs, and verify final deliverables once; forbid speculative multi-layer fallback code and redundant re-check loops.
- **FEM & HPC (`profile: "fem"`)**: For multi-hour Slurm/cluster jobs, Codex submits and immediately returns Job IDs (0-token hibernation); Antigravity checks periodically via `schedule`, then calls `codex_followup` when complete.
- **Paper (`profile: "paper"`)**: Auto-prunes `abaqus`/`rhino`/`matlab` MCPs (`keep_all_mcps: true` or `enable_mcps` to override); enforces plain, natural, restrained academic English. Audit diffs for untouched numbers, equations, and citations.
