# Security Policy

Roblox Codex Assistant is local-first and does not collect telemetry.

## Trust Boundaries

- Project files and their contents are treated as untrusted prompt data.
- Codex edit operations run with the Codex CLI `workspace-write` sandbox.
- Planning and explanation operations run read-only.
- The local backend binds only to `127.0.0.1`, limits request size, and requires
  a one-time pairing code before issuing a session token.
- Project configuration cannot define arbitrary shell commands.
- Hard safety blocks cannot be overridden.

## Reporting

Do not include private project code in a public report. Describe the issue with
a minimal reproduction and the affected version.
