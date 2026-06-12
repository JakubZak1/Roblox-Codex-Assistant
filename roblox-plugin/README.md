# Roblox Studio Plugin

The modular Studio-first alpha client lives in `src/` and is built with Rojo.
It pairs with `roblox-codex-assistant serve`, starts
plan/generate/fix/explain-file/explain-feature operations, displays focused
context and operation phases, reviews diffs per file, handles curated
dependency approvals, and exposes history plus accept/revert/cancel actions.

## Usage

1. Enable **Allow HTTP Requests** in Roblox Studio for the development place.
2. Start `roblox-codex-assistant serve` in the matching Rojo project.
3. Build and install the managed plugin:

```powershell
npm run plugin:build
roblox-codex-assistant plugin install
```

4. Open the plugin in Studio.
5. Enter the six-digit pairing code printed by the CLI.
6. Start an operation and review its result before accepting it.

The backend listens only on `127.0.0.1`. The plugin never invokes Codex itself
and never edits the Roblox DataModel directly; accepted filesystem changes are
synchronized through Rojo.
