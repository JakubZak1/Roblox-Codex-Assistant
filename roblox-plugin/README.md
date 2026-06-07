# Roblox Studio Plugin Scaffold

`plugin.lua` creates a toolbar button and a small dock widget with a prompt box.
The **Send to Local Assistant** button currently shows CLI instructions only.

A future version will connect this panel to a local-only backend that can:

1. Receive a prompt from Studio.
2. Ask the CLI to scan the matching Rojo project.
3. Run Codex locally.
4. Return a diff for explicit review and approval.

No localhost communication or remote HTTP behavior is implemented in this MVP.
