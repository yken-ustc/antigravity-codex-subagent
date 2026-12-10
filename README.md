# Antigravity Codex Subagent

这是一个 Antigravity 插件。它通过本地 `codex app-server` 委派任务，支持续用 Codex 会话，并在 Codex Monitor 中显示回复、执行轨迹、Diff 和额度。

## 安装 v1.0.9 测试版

准备好 Antigravity、可从终端调用的 Node.js，以及已登录的 Codex。建议使用 Node.js 22 或 24。先在终端确认 `node --version` 和 `codex --version` 可运行。

从 GitHub Release 下载 `codex-subagent-v1.0.9.zip` 并解压。ZIP 可通过同一 Release 中的 `SHA256SUMS.txt` 校验。

如果已经安装旧版，请先备份 `~/.gemini/config/plugins/codex-subagent`。安装脚本会替换这个目录。若需要回退，退出 Antigravity 后恢复备份，再重新打开。

- Windows 在解压目录运行 `pwsh.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`。
- macOS 或 Linux 在解压目录运行 `bash ./install.sh`。

安装脚本会运行环境自检。回到 Antigravity 后刷新 MCP Servers，确认 Codex Subagent 已启用。更多用法与日志位置见[插件文档](codex-subagent/README.md)。

## 请优先验证

1. 在空白测试目录里列出可用 Codex 模型，并打开 Codex Monitor。
2. 委派一个简单的只读任务，检查面板能否显示回复，再在同一会话追加一句追问。
3. 遇到故障时提交 [Issue](https://github.com/yken-ustc/antigravity-codex-subagent/issues)。请附操作步骤、预期与实际结果，以及系统、Antigravity、Codex 和 Node.js 的版本。上传截图或日志片段前，请删去账号信息、私人路径、项目代码和会话内容。

插件使用本机已登录的 Codex 账号。实际执行任务会消耗该账号的额度。运行时会在本地记录任务提示、回复及执行轨迹。

第三方依赖许可见 [third-party](codex-subagent/third-party/README.md)。
