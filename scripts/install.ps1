$ErrorActionPreference = "Stop"

$installRoot = Join-Path $env:LOCALAPPDATA "Programs\roblox-codex-assistant"
$binRoot = Join-Path $installRoot "bin"

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
    throw "Node.js 20 or newer must be installed and available on PATH."
}
$nodeMajor = [int]((& node --version).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 20) {
    throw "Node.js 20 or newer is required."
}

Remove-Item -Recurse -Force $installRoot -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $installRoot | Out-Null
Copy-Item -Recurse -Force (Join-Path $PSScriptRoot "..\dist") $installRoot
Copy-Item -Recurse -Force (Join-Path $PSScriptRoot "..\node_modules") $installRoot
Copy-Item -Recurse -Force (Join-Path $PSScriptRoot "..\roblox-plugin") $installRoot
Copy-Item -Force (Join-Path $PSScriptRoot "..\README.md") $installRoot
Copy-Item -Force (Join-Path $PSScriptRoot "..\SECURITY.md") $installRoot
Copy-Item -Force (Join-Path $PSScriptRoot "..\CHANGELOG.md") $installRoot
Copy-Item -Force (Join-Path $PSScriptRoot "..\config.schema.json") $installRoot
$launcher = Join-Path $binRoot "roblox-codex-assistant.cmd"
New-Item -ItemType Directory -Force -Path $binRoot | Out-Null
$launcherContent = "@echo off`r`nnode `"$installRoot\dist\index.js`" %*`r`n"
Set-Content -Path $launcher -Value $launcherContent -Encoding ASCII

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$pathEntries = @($userPath -split ";" | Where-Object { $_ })
if ($pathEntries -notcontains $binRoot) {
    [Environment]::SetEnvironmentVariable("Path", (($pathEntries + $binRoot) -join ";"), "User")
}
$env:Path = "$binRoot;$env:Path"

Write-Host "Installed Roblox Codex Assistant."
Write-Host "Open a new terminal and run: roblox-codex-assistant doctor"
