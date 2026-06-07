# Roblox Codex Assistant

`roblox-codex-assistant` is a local-first CLI helper for Roblox creators working in
Rojo projects. It uses the locally installed Codex CLI and the user's existing
ChatGPT/Codex login. It does **not** use the OpenAI API, request an API key, or
store credentials.

The MVP scans a Rojo project, builds Roblox-aware prompts, lets Codex propose
changes under `src/`, shows the resulting diff, checks it for risky patterns,
and asks before keeping anything.

## Requirements

- Node.js 20 or newer
- Codex CLI installed and logged in through your ChatGPT account
- A Rojo project with `default.project.json` and preferably `src/`
- Roblox Studio
- Git, strongly recommended for review and rollback

Confirm Codex is ready:

```bash
codex --version
codex exec --sandbox read-only "Reply with: Codex is ready"
```

## Installation

From this repository:

```bash
npm install
npm run build
npm link
```

Then open a terminal at the root of a Rojo project:

```bash
roblox-codex-assistant scan
```

You can also run the package without linking it:

```bash
npx roblox-codex-assistant scan
```

## Commands

### Scan a project

```bash
npx roblox-codex-assistant scan
```

Checks for `default.project.json`, scans useful files under `src/`, and reports
important Roblox folders such as `ServerScriptService`, `StarterPlayerScripts`,
`ReplicatedStorage`, `StarterGui`, and `Workspace`.

### Generate a feature

```bash
npx roblox-codex-assistant generate "Add a sprint system with stamina"
```

Codex receives compact project context and Roblox-specific safety rules. After
it finishes, the assistant shows changed files, a full per-run diff, safety
findings, and an `Accept changes? [y/N]` prompt.

### Fix a problem

```bash
npx roblox-codex-assistant fix "Fix this error: attempt to index nil with Humanoid"
```

The debugging prompt asks Codex to locate the likely files, identify the root
cause, and make a focused fix.

### Explain a Luau file

```bash
npx roblox-codex-assistant explain src/StarterPlayer/StarterPlayerScripts/SprintController.client.lua
```

The file is sent to Codex in a read-only sandbox. Codex explains client/server
placement, APIs, data flow, risks, and likely bugs without modifying files.

### Dry run

```bash
npx roblox-codex-assistant --dry-run generate "Add a round timer"
```

Dry-run mode prints the exact prompt and never invokes Codex. It is useful for
testing, prompt review, and automated checks.

## Example Workflow

```bash
cd my-rojo-game
git status
npx roblox-codex-assistant scan
npx roblox-codex-assistant generate "Add a server-authoritative coin pickup system"
# Review changed files, diff, and warnings.
# Enter y only when the proposed code is correct.
rojo serve
```

## Safety Model

This MVP is intentionally review-driven rather than autonomous:

- Codex runs as an external local command using the existing Codex CLI login.
- Generate and fix use Codex's `workspace-write` sandbox.
- Explain uses Codex's `read-only` sandbox.
- Prompts limit edits to `src/` and prohibit recursive Codex calls.
- The project is snapshotted before Codex runs.
- The assistant displays only the changes made during that run.
- Changes outside `src/`, `loadstring`, numeric asset-ID `require` calls, package
  changes, and mass deletion are blocked and reverted automatically.
- `HttpService`, `MarketplaceService`, and possible obfuscation produce warnings.
- A clean Git repository is rolled back with Git. Dirty or non-Git projects use
  the private pre-run snapshot so existing user work is preserved.
- The default confirmation is no. Non-interactive runs revert automatically.

Git is still strongly recommended. Commit or stash important work before using
any code-generation tool.

## Configuration

The executable can be changed with a CLI option or environment variable:

```bash
roblox-codex-assistant --codex-command codex generate "Add a lobby"
```

```bash
ROBLOX_CODEX_COMMAND=codex roblox-codex-assistant scan
```

For alternate Codex CLI syntax, set a JSON array of base arguments:

```bash
ROBLOX_CODEX_ARGS_JSON='["exec"]' roblox-codex-assistant generate "Add a lobby"
```

The default invocation sends the prompt over stdin to avoid command-length
limits and is equivalent to:

```bash
codex exec --sandbox workspace-write --skip-git-repo-check -
```

## Limitations

- Safety checks are heuristic and cannot prove generated code is secure.
- The tool does not run Roblox Studio, Rojo, or Luau static analysis.
- It cannot validate game behavior or Roblox API correctness automatically.
- Large and ignored files are not included in project context.
- Files over 10 MB may not be fully restorable by snapshot rollback.
- The Studio plugin is currently a UI-only scaffold.

## Roadmap

- Roblox Studio plugin integration
- Localhost backend connecting Studio to this CLI
- Visual diff and approval UI
- A smoother Rojo plugin workflow
- Better Luau parsing and static analysis
- Focused project tests and Roblox-aware validation commands

## Development

```bash
npm install
npm run build
npm run dev -- scan
```

The code is split into small TypeScript modules for scanning, prompt creation,
Codex invocation, diffing, safety checks, and rollback. No tests invoke Codex;
use `--dry-run` while developing automated checks.
