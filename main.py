"""Command-line entry point for Agent Scope."""

from __future__ import annotations

import argparse

from app import app


DEFAULT_PORT = 8765


def main() -> None:
    parser = argparse.ArgumentParser(description="Scan and inspect local coding-agent sessions")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Port (default: {DEFAULT_PORT})")
    args = parser.parse_args()

    print(f"Agent Scope listening at http://{args.host}:{args.port}")
    print("Scanning: ~/.codex/archived_sessions, ~/.codex/sessions, ~/.claude/projects")
    app.run(host=args.host, port=args.port, debug=True, use_reloader=True)


if __name__ == "__main__":
    main()
