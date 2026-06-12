$ErrorActionPreference = "Stop"

$root = Resolve-Path (Join-Path $PSScriptRoot "..")
$release = Join-Path $root "release\roblox-codex-assistant-windows-x64"

& (Join-Path $PSScriptRoot "build-plugin.ps1")

Remove-Item -Recurse -Force $release -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $release | Out-Null

Copy-Item -Recurse (Join-Path $root "dist") $release
Copy-Item -Recurse (Join-Path $root "node_modules") $release
Copy-Item -Recurse (Join-Path $root "roblox-plugin") $release
Copy-Item -Recurse (Join-Path $root "scripts") $release
Copy-Item (Join-Path $root "README.md") $release
Copy-Item (Join-Path $root "SECURITY.md") $release
Copy-Item (Join-Path $root "CHANGELOG.md") $release
Copy-Item (Join-Path $root "config.schema.json") $release
Copy-Item (Join-Path $root "package.json") $release
Copy-Item (Join-Path $root "scripts\roblox-codex-assistant.cmd") $release

$zip = "$release.zip"
Remove-Item -Force $zip -ErrorAction SilentlyContinue
Compress-Archive -Path "$release\*" -DestinationPath $zip
Get-FileHash -Algorithm SHA256 $zip | ForEach-Object {
    "$($_.Hash.ToLower())  $(Split-Path $zip -Leaf)" | Set-Content "$zip.sha256"
}
