"""Command-line entry point for Agent Session Analyzer."""

from __future__ import annotations

import argparse

from web_app import app


DEFAULT_PORT = 8765


def main() -> None:
    parser = argparse.ArgumentParser(description="Browse local Codex / Claude Code agent sessions")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Port (default: {DEFAULT_PORT})")
    args = parser.parse_args()

    print(f"Agent Session Analyzer listening at http://{args.host}:{args.port}")
    print("Scanning: ~/.codex/archived_sessions, ~/.codex/sessions, ~/.claude/projects")
    app.run(host=args.host, port=args.port, debug=False, use_reloader=False)


if __name__ == "__main__":
    main()
