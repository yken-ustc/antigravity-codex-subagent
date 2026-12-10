# Install codex-subagent v1.0.9 plugin for Google Antigravity (Windows)
$ErrorActionPreference = "Stop"
$Src = Join-Path $PSScriptRoot "codex-subagent"
$Dst = Join-Path $env:USERPROFILE ".gemini\config\plugins\codex-subagent"
if (-not (Test-Path $Src)) { throw "Missing codex-subagent folder next to install.ps1" }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Dst) | Out-Null
if (Test-Path $Dst) { Remove-Item -Recurse -Force $Dst }
Copy-Item -Recurse -Force $Src $Dst
Write-Host "[OK] Installed codex-subagent v1.0.9 to $Dst"
Write-Host "Running environment doctor..."
node (Join-Path $Dst "scripts\doctor.mjs")
