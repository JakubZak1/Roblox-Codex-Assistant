$ErrorActionPreference = "Stop"

$root = Resolve-Path (Join-Path $PSScriptRoot "..")
$project = Join-Path $root "roblox-plugin\default.project.json"
$output = Join-Path $root "roblox-plugin\RobloxCodexAssistant.rbxm"

rojo build $project -o $output
Write-Host "Built Studio plugin: $output"
