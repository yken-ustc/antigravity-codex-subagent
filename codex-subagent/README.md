# Codex Subagent Plugin for Antigravity (`v1.0.9`)

## v1.0.9

- **完整回复不再被全局预算误伤**：`codex_app_snapshot` 改为仅向当前选中线程下发完整轮次（侧栏未选中会话仅传轻量摘要与检索文本），单轮回复上限提至 120K 字符，且预算超限时优先精简旧轮次 Diff/事件、保留完整回复；同时新增内联「加载完整回复」按需拉取工具（`codex_app_turn_detail`），在面板内直接查看完整回复，无需跳转原始 JSON 日志。
- **无痛切换 Codex 桌面端账号**：自动监测 `~/.codex/auth.json` 变更（仅 `stat` 元数据，不读取凭据）并在空闲时自动回收旧 `codex app-server`；空闲 3 分钟自动释放后台子进程且不再被 60s 配额检查静默拉起；配额弹层新增一键「释放进程 / 重连账号」按钮。
- **缓存优先的线程复用护栏**：`codex_run_task` 自动拦截同目录 6 小时内已有空闲可复用线程（`compaction_count < 2`）的误开新线程操作（除非显式 `force_new_thread: true`）；`codex_followup` 支持直接切换阶段 `profile`/`developer_instructions`，避免因探索转写稿或重启 MCP 重复读上下文。
- **浅暖色调 & 一键跳转桌面端**：浅色模式采用暖米白/浅亚麻配色且不受深色宿主变量污染；顶栏新增「在 Codex 打开」按钮直达 `codex://threads/<id>`。

## v1.0.8

- Monitor 保留页面、输入框和已渲染的历史轮次。展开时才生成命令输出、完整 Prompt 和 diff，后台面板暂停轮询。
- 快照使用版本和历史缓存，无变化时直接返回。详情受传输字节预算约束，裁剪不会改写审计日志。
- 运行中的流式回复及时显示，配额状态可独立更新。同步失败时保留已有会话。


将 Antigravity 升级为「主控（Orchestrator）」，通过本地 **`codex app-server`**（JSON-RPC 2.0 持久会话协议）编排任意指定的 OpenAI Codex 模型作为子代理执行任务，并内置**上帝视角实时协作面板 `Codex Monitor`**（按项目折叠归类、完整双人对话流呈现 Antigravity 派单 Prompt 与 Codex 执行轨迹/Diff/Markdown 回复、实时额度、网络波动预警、上下文压缩计数，并支持实时纠偏与中断）。

---

## 核心特性

- **原生 `codex app-server` 有状态 MCP**：告别冷启动 `codex exec` 与 Shell 引号转义，跨 Windows / macOS / Linux 原生运行，直接复用本机已有 Codex 登录态（无需额外 API Key）。
- **指定模型、推理档位与跨项目路由**：
  - `codex_list_models` 实时查询账号可用模型与 `effort` 档位；
  - `codex_list_projects` 读取 Codex Desktop 原生项目列表，支持在 `codex_run_task` 中直接按 Codex 项目名（`project`）派活。
- **符合人类习惯的同线程连贯工作流与压缩计数**：
  - 自动统计每条线程的上下文压缩次数（`compaction_count`），跨 MCP 重启持久化，并严格区分**当前会话活跃线程（`origin: "current"`）**与**历史线程（`origin: "historical"`）**；
  - 同一对话的任务流内（如有限元建模 → Abaqus 操作 → 提交超算 → 后处理 → 返工）持续复用同一条 Codex 线程，避免每个子步骤重开新线程，直到累计 **2 次上下文压缩**再打包核心背景切新线程；
  - 不会因为目录/主题相似就擅自跳回几天前的旧线程——只有用户明确指定继续历史任务时，才续跑旧线程或压缩其背景另起新线程；若桌面端占用锁，可选 `fork_if_locked: true` 无冲突分叉续跑。
- **网络波动 15 分钟耐心窗口与提前提醒**：
  - 默认容忍 15 分钟（900s）网络重连/波动，不草率中断；
  - 首次检测到 `waiting for network` / 重连告警时立即唤醒主控提醒用户，由用户决定是否提前中断，超时后再由主控处理。
- **实时可视化监控面板（`Codex Monitor`）**：
  - 支持在 Antigravity **右侧边栏 `+` 菜单** 和 **左侧导航栏** 打开；
  - **顶栏实时额度环形仪**：复用常驻 `app-server` 通道直查 5 小时 / 7 天周额度瓶颈剩余百分比与精确重置倒计时（支持点击刷新明细与推送更新，0 额外进程开销）；
  - 实时显示任务状态、压缩计数（`压缩 X/2`）、网络波动横幅、交付物摘要、命令流与 Diff；
  - 2.5 秒自动刷新（app 专用工具拉数，**对主控模型 0 token 消耗**），支持界面内实时纠偏、中断及回传主控对话。
- **工程可靠性与省 Token 护栏**：
  - 严格端到端单次调用时间预算（`<= 145s`，避免触发 Antigravity 180s MCP 超时）；
  - `output_file` 同目标串行原子写盘（仅在正式成功完成时写入，覆写已有文件前自动保留 `.bak` 备份）；
  - 线程 `release` / `resume` 串行锁，消除自动释放写入锁与紧随 `codex_followup` 的竞态；
  - 权限模式支持 `approval_mode: "auto_review"`（等价 `--approve-for-me`）与 `"never"`，支持 `enable_mcps` / `disable_mcps` 线程级精确控制。

---

## 安装前准备

1. 已安装 **Antigravity**；
2. 已安装 **Node.js**（推荐 v18+，`node` 在 `PATH` 中）；
3. 已安装并登录 **OpenAI Codex**（Codex Desktop App 或 Codex CLI，能够运行 `codex app-server`）。

---

## 快速安装

### Windows（PowerShell 7）
解压压缩包后，进入解压目录运行：
```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```
或手动将 `codex-subagent` 文件夹复制到：`%USERPROFILE%\.gemini\config\plugins\codex-subagent`

### macOS / Linux
解压压缩包后，进入解压目录运行：
```bash
bash ./install.sh
```
或手动将 `codex-subagent` 文件夹复制到：`~/.gemini/config/plugins/codex-subagent`

### 环境自检（推荐）
安装完成后可运行跨平台体检脚本，自动验证 Node、Codex 完整运行时、`~/.codex/skills` BOM 检查与真实 MCP stdio 握手：
```bash
node ~/.gemini/config/plugins/codex-subagent/scripts/doctor.mjs
```

### 生效与核验
1. Antigravity 会自动发现新插件；若当前窗口已打开，请在右上角 **`...` → `MCP Servers`** 刷新一次 `codex-subagent_codex_mcp`，或在 **Customizations** 页面确认 `Codex Subagent` 处于启用状态。
2. 在对话中对 Antigravity 说：
   - “列出我本地可用的 Codex 模型和项目”
   - “打开 Codex Monitor 面板”
   - “让 Codex 用 `<模型名>`（`high` 档）在 `<项目名>` 完成 xxx，相关后续在同一线程里继续”
3. 也可点击右侧边栏 **`+` → `Codex Monitor`** 或左侧导航栏 **`Codex Monitor`** 随时打开监控大盘。

---

## 研发与自测

- **运行自动化集成测试**（Mock `app-server`，不消耗账号额度）：
  ```bash
  node tests/test_mcp_server.mjs
  ```
- **发包前隐私与硬编码扫描**：
  ```bash
  node scripts/privacy-check.mjs
  ```
- **二次开发 UI**：`ui/dist/monitor.html` 已预构建好；如需修改界面，在 `ui/` 目录运行 `npm install && npm run build` 即可重新打包单文件 HTML。
- **审计日志与线程元数据位置**：
  - Windows：`%LOCALAPPDATA%\antigravity-codex-subagent\`（`threads_meta.json` 与 `logs\`）
  - macOS / Linux：`~/.local/share/antigravity-codex-subagent/`
