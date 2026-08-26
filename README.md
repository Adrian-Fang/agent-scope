# Agent Scope

> Scan. Inspect. Carry.

[English](README.md) · [简体中文](README.zh-CN.md)

Scan and explore coding agent sessions on your machine. Inspect timelines, subagents, tool calls and usage — then carry a session to another machine and pick up where you left off.

Agent Scope is a local, read-only viewer for coding-agent sessions. It does not require an account or a hosted service.

<p align="center">
  <img src="screenshots/overview.png" alt="Agent Scope overview" width="100%">
</p>

<p align="center"><sub>Overview dashboard with activity horizon, agent mix, model roster, and the work / span signal.</sub></p>

## Features

### Session inventory

- Automatically discover local Codex, Claude Code, and GitHub Copilot session files.
- Browse sessions by agent, status, model, workspace, and modification date.
- Distinguish active sessions, archived sessions, and sub-agent sessions.
- View aggregate activity, model usage, session size, event counts, and the estimated `work / span` ratio.

### Session inspection

- Inspect normalized session metadata, including workspace, model, branch, source, and agent role.
- Explore a chronological timeline of:
  - user messages;
  - assistant responses;
  - tool calls and tool outputs;
  - command execution;
  - skill listings;
  - provider-specific and unknown events.
- Search within a session and filter by event type.
- Open long event payloads in a focused detail dialog.
- Extract referenced files, modified files, and executed commands.
- Display token usage and context-window data when it is recorded by the source format.
- Preserve unknown event types instead of silently discarding them.

### Session handoff

The `Fork` flow helps move a session to another computer:

1. Download the original session file.
2. Transfer it using AirDrop, a shared folder, `scp`, or another trusted method.
3. Place it in the destination agent's native session directory.
4. Resume it with the provider's CLI, such as `codex resume <session_id>`.

It also supports a temporary browser handoff link for devices on the same network.

## Supported sources

The default scanner currently checks these locations:

| Source | Default locations | Status |
| --- | --- | --- |
| Codex | `~/.codex/archived_sessions`<br>`~/.codex/sessions` | Supported |
| Claude Code | `~/.claude/projects` | Supported |
| GitHub Copilot | `~/.config/github-copilot`<br>`~/Library/Application Support/Code/User/globalStorage/github.copilot-chat` | Experimental |

JSONL is the primary input format. JSON files are considered only when their filenames look session-related, such as `session`, `chat`, or `conversation`.

Agent session formats are provider-specific and may change without notice. The parser is intentionally tolerant and keeps unrecognized records available for inspection.

## Quick start

Requirements:

- Python 3.10 or later

```bash
git clone https://github.com/Adrian-Fang/agent-scope.git
cd agent-scope

python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

python main.py
```

Open <http://127.0.0.1:8765> in a browser.

The development server runs with Flask debug mode and reloads when source files change.

### Command-line options

```bash
python main.py --host 127.0.0.1 --port 8765
```

To make the browser handoff available to another computer on the local network:

```bash
python main.py --host 0.0.0.0
```

Use this only on a trusted network. The application does not provide authentication.

### Additional session roots

Set `SESSION_ROOTS` to add directories or individual JSONL/JSON files. Multiple paths use the platform path separator (`:` on macOS/Linux and `;` on Windows).

```bash
SESSION_ROOTS="/path/to/sessions:/path/to/export.jsonl" python main.py
```

## The `work / span` signal

The overview includes an owner-facing stress indicator:

```text
estimated active work time / total session span time
```

Active work time is estimated from event timestamps. Gaps longer than ten minutes are treated as idle time. The result is a lightweight heuristic, not a measurement of productivity, CPU usage, model quality, or human workload. Overlapping sessions and provider-specific timestamp behavior can affect the result.

The current labels are intentionally playful:

| Ratio | Label |
| --- | --- |
| `< 10%` | `Benevolent, agents breathe.` |
| `10–30%` | `Considerate, a healthy rhythm.` |
| `30–50%` | `Focused, a steady pace.` |
| `50–70%` | `Demanding, wheels stay hot.` |
| `≥ 70%` | `Tyrant, no time off.` |

## Privacy and security

- Session files are read locally; Agent Scope does not upload them to a cloud service.
- Indexing and browsing do not modify the source files.
- Session payloads may contain prompts, source paths, commands, credentials, or other sensitive information. Treat the application with the same care as the underlying files.
- The default bind address is `127.0.0.1`.
- Binding to `0.0.0.0` exposes the application to the local network and should be done only on a trusted network.
- Browser handoff links are stored in memory and expire after 30 minutes, but they are not an authentication mechanism.

## Project structure

```text
agent-scope/
├── app.py
├── main.py
├── session_analyzer.py
├── templates/
│   └── index.html
└── static/
    ├── app.js
    ├── style.css
    └── img/
```

| File | Responsibility |
| --- | --- |
| `app.py` | Flask application factory, local JSON API, downloads, and handoff links |
| `main.py` | Development server entry point and command-line options |
| `session_analyzer.py` | File discovery, provider detection, parsing, normalization, and statistics |
| `templates/index.html` | Page shell and static layout |
| `static/app.js` | Overview, session timeline, search, filtering, dialogs, and handoff UI |
| `static/style.css` | Visual system, responsive layout, and component styling |

## Development checks

There is currently no automated test suite. The smallest useful checks for a local change are:

```bash
python -m py_compile app.py main.py session_analyzer.py
node --check static/app.js
git diff --check
```

## Roadmap

- Mark or hide irrelevant events while preserving the original session.
- Compare an original session with a cleaned presentation.
- Analyze context-window composition and token growth over time.
- Add more provider adapters as their local formats become available.

## Project status

Agent Scope is an early local tool. Provider storage formats are not stable public APIs, so parsing behavior may need to evolve as Codex, Claude Code, and Copilot change their session files.
