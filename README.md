# Roblox Codex Assistant

Roblox Codex Assistant is a local-first developer tool for Rojo-based Roblox
projects. It uses the locally installed Codex CLI and the user's existing
ChatGPT/Codex login. It never asks for an OpenAI API key and does not send
telemetry.

The assistant can scan a project, plan features, generate or fix Luau code,
explain files, validate changes, show a complete diff, and safely accept or
revert an operation. A localhost backend and Roblox Studio plugin provide the
same workflow inside Studio.

The Studio-first alpha builds a cached local project index, selects focused
context for each request, explains features across related files, and can
propose a small curated set of Wally packages. Package installation always
requires separate approval before Codex may edit code.

## Safety Model

- Codex runs as an external command with `workspace-write` for edits and
  `read-only` for planning and explanations.
- Only configured source directories and text extensions may be changed.
- Every edit operation receives a byte-exact pre-run snapshot.
- Safety checks and validators run before approval.
- Hard blocks always revert automatically and cannot be overridden.
- A rejected, cancelled, interrupted, or failed operation is reverted.
- Historical revert refuses to overwrite files changed after the operation.
- Local history is stored outside the repository under the user's application
  data directory and is retained for up to 50 operations or 30 days.
- Project indexes and short accepted-operation memories are stored beside local
  history and never committed to the game repository.
- Only packages in the built-in curated Wally catalog can be proposed, and each
  installation requires explicit pre-edit approval.
- The Studio backend binds only to `127.0.0.1` and requires pairing.

Review generated code and test it in Roblox Studio before shipping it.

## Requirements

Required:

- Windows
- Node.js 20 or newer
- Git
- Codex CLI installed and logged in
- Rojo project with `default.project.json`
- Rojo when `rojoBuild` validation is configured as `required`

Optional:

- Selene
- StyLua
- Wally for curated dependency installation
- Roblox Studio and the included plugin

The assistant detects tools and provides guidance; it never installs them.

Set `ROBLOX_CODEX_DATA_DIR` to override the local history directory, for example
in isolated development or CI environments.

## Install From Source

```powershell
git clone <repository-url>
cd Roblox-Codex-Assistant
npm install
npm run build
npm link
roblox-codex-assistant doctor
```

## Install From GitHub Release

1. Download `roblox-codex-assistant-windows-x64.zip`.
2. Verify the accompanying SHA-256 checksum.
3. Extract the archive.
4. Run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/install.ps1
roblox-codex-assistant doctor
```

## Start From Zero

Prepare a Rojo project and Git repository:

```powershell
cd C:\Projects\my-roblox-game
git init
git add .
git commit -m "chore: initial project"
roblox-codex-assistant init
roblox-codex-assistant scan
roblox-codex-assistant doctor
```

Use read-only planning first:

```powershell
roblox-codex-assistant plan "Add a server-authoritative sprint system with stamina"
```

Generate the feature:

```powershell
roblox-codex-assistant generate "Add a server-authoritative sprint system with stamina"
```

The assistant will:

1. Scan the project and build Roblox-aware context.
2. Snapshot the project.
3. Run Codex CLI.
4. Show changed files and a full diff.
5. Run safety checks, Rojo build, Selene, and StyLua according to config.
6. Ask `Accept changes? [y/N]`.
7. Keep or revert the operation.

Test accepted changes with Rojo and Roblox Studio.

## Commands

```text
scan                         Scan the Rojo project.
doctor                       Check Node, Git, Codex, Rojo, validators, and Wally.
init                         Create roblox-codex-assistant.json.
plan <request>               Create a read-only implementation plan.
generate <request>           Generate a feature and review changes.
fix <request>                Debug a problem and review changes.
explain <file>               Explain one Luau file in read-only mode.
explain-feature <request>    Explain a feature across related project files.
validate                     Run static safety checks and configured validators.
status                       Show the active or most recent operation.
history                      List recent local operations.
show <operation-id>          Show stored operation details and diff.
revert <operation-id>        Safely revert an accepted historical operation.
serve [--port 32145]         Start the local Studio backend.
dependencies status          Show Wally setup and installed packages.
dependencies catalog         Show packages approved by the assistant.
dependencies init            Safely configure Wally and Rojo Packages mapping.
plugin install               Build and install the managed Studio plugin.
plugin update                Replace the managed Studio plugin.
plugin status                Show local plugin installation state.
plugin uninstall             Remove only the managed Studio plugin.
```

Use `--dry-run` to print a prompt without invoking Codex:

```powershell
roblox-codex-assistant --dry-run generate "Add a round timer"
```

Override the Codex executable when needed:

```powershell
roblox-codex-assistant --codex-command codex generate "Add a lobby"
```

For a machine-wide override, set the executable path in the environment:

```powershell
$env:ROBLOX_CODEX_COMMAND = "C:\path\to\codex.exe"
roblox-codex-assistant doctor
```

## Project Configuration

`roblox-codex-assistant init` creates:

```json
{
  "$schema": "https://github.com/roblox-codex-assistant/roblox-codex-assistant/releases/latest/download/config.schema.json",
  "sourceDirectories": ["src"],
  "ignoredPaths": ["src/Vendor"],
  "allowedExtensions": [".lua", ".luau", ".json", ".toml", ".md"],
  "validation": {
    "rojoBuild": "required",
    "selene": "optional",
    "stylua": "optional"
  },
  "safety": {
    "maxDeletedFiles": 4,
    "warnOnHttpService": true,
    "warnOnMarketplaceService": true
  },
  "dependencies": {
    "wally": {
      "enabled": true
    }
  }
}
```

Validator values are `required`, `optional`, or `disabled`.

- A failed or missing required validator blocks and reverts the operation.
- A failed or missing optional validator warns but allows manual approval.
- StyLua always runs with `--check`; it never rewrites code.
- Arbitrary validation commands are intentionally unsupported.

## Studio Plugin Workflow

1. Install or update the modular plugin:

```powershell
roblox-codex-assistant plugin install
```

2. Enable **Allow HTTP Requests** for the development place.
3. Start Rojo:

```powershell
rojo serve
```

4. Start the local assistant backend from the same project:

```powershell
roblox-codex-assistant serve
```

5. Open the plugin and enter the six-digit pairing code printed by the CLI.
6. Choose `plan`, `generate`, `fix`, `explain file`, or `explain feature`.
7. Review operation progress, focused context, changed files, per-file diff,
   safety findings, and validator results.
8. Approve or reject any curated dependency proposal before editing begins.
9. Accept, revert, or cancel from Studio.

The plugin never edits DataModel directly. Accepted filesystem changes reach
Studio through Rojo.

The supported alpha plugin source lives in `roblox-plugin/src/` and builds to
`RobloxCodexAssistant.rbxm` with `npm run plugin:build`. The legacy single-file
`plugin.lua` remains available only for manual experimentation.

## Local Backend API

The server listens only on `127.0.0.1`. After `POST /v1/pair`, authenticated
requests use `Authorization: Bearer <token>`.

```text
GET  /v1/health
GET  /v1/project
POST /v1/pair
POST /v1/operations
GET  /v1/operations/:id
GET  /v1/operations/:id/diff
POST /v1/operations/:id/accept
POST /v1/operations/:id/revert
POST /v1/operations/:id/cancel
POST /v1/operations/:id/dependency/approve
POST /v1/operations/:id/dependency/reject
GET  /v1/history
GET  /v1/dependencies/catalog
```

Requests are limited to 64 KB and only one operation may run per project.

## Development

```powershell
npm install
npm run build
npm test
npm run lint
npm run plugin:build
npm run dev -- scan
```

Tests use mock Codex runners and never invoke real Codex. CI runs build, tests,
and lint checks on Windows. Tags matching `v*` create a GitHub Release archive,
checksum, config schema, and plugin file.

## Limitations

- Safety checks are heuristic and cannot prove generated code is correct.
- Roblox gameplay behavior still requires Studio testing.
- The first officially supported platform is Windows.
- Focused context selection is heuristic; Codex may still inspect additional
  project files while running locally.
- Wally automation is intentionally limited to the built-in curated catalog.
