"""Flask application and read-only API routes."""

from __future__ import annotations
from pathlib import Path
import secrets
import time

from flask import Flask, jsonify, render_template, request, send_file

from session_analyzer import build_index, iso_now, list_sessions, parse_session


def create_app() -> Flask:
    app = Flask(__name__, template_folder="templates", static_folder="static")
    session_index: dict[str, Path] = {}
    shares: dict[str, dict] = {}

    def session_path(requested: str) -> Path | None:
        nonlocal session_index
        if requested not in session_index:
            session_index = build_index()
        return session_index.get(requested)

    def target_path(path: Path, provider: str) -> str:
        if provider != "Codex":
            return ""
        try:
            relative = path.relative_to(Path.home())
        except ValueError:
            return str(path)
        return f"~/{relative.as_posix()}"

    def active_share(token: str) -> dict | None:
        share = shares.get(token)
        if not share:
            return None
        if share["expires_at"] <= time.time():
            shares.pop(token, None)
            return None
        return share

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/api/sessions")
    def sessions():
        nonlocal session_index
        session_index = build_index()
        return jsonify(sessions=list_sessions(), scanned_at=iso_now())

    @app.get("/api/session")
    def session_detail():
        requested = request.args.get("id", "")
        path = session_path(requested)
        if not path:
            return jsonify(error="Session not found. Refresh the index and try again."), 404
        try:
            return jsonify(parse_session(path))
        except (OSError, ValueError) as exc:
            return jsonify(error=f"Could not read session: {exc}"), 500

    @app.get("/api/session/download")
    def download_session():
        path = session_path(request.args.get("id", ""))
        if not path or not path.is_file():
            return jsonify(error="Session not found. Refresh the index and try again."), 404
        return send_file(path, as_attachment=True, download_name=path.name, mimetype="application/x-ndjson")

    @app.post("/api/share")
    def create_share():
        requested = str((request.get_json(silent=True) or {}).get("id", ""))
        path = session_path(requested)
        if not path:
            return jsonify(error="Session not found. Refresh the index and try again."), 404
        try:
            detail = parse_session(path, include_events=False)
        except (OSError, ValueError) as exc:
            return jsonify(error=f"Could not prepare session: {exc}"), 500
        token = secrets.token_urlsafe(12)
        expires_at = time.time() + 1800
        shares[token] = {
            "expires_at": expires_at,
            "path": str(path),
            "detail": {
                "id": detail["id"],
                "resume_id": detail.get("resume_id", ""),
                "claude_project_suffix": detail.get("claude_project_suffix", ""),
                "name": detail["name"],
                "provider": detail["provider"],
                "size": detail["size"],
                "filename": path.name,
                "target_path": target_path(path, detail["provider"]),
            },
        }
        return jsonify(token=token, expires_in=1800, **shares[token]["detail"])

    @app.get("/share/<token>")
    def share_page(token: str):
        if not active_share(token):
            return render_template("index.html"), 404
        return render_template("index.html", share_token=token)

    @app.get("/api/share/<token>")
    def share_detail(token: str):
        share = active_share(token)
        if not share:
            return jsonify(error="This share link has expired or is no longer available."), 404
        return jsonify(expires_in=max(0, int(share["expires_at"] - time.time())), **share["detail"])

    @app.get("/api/share/<token>/download")
    def download_shared_session(token: str):
        share = active_share(token)
        if not share:
            return jsonify(error="This share link has expired or is no longer available."), 404
        path = Path(share["detail"]["filename"])
        source_path = Path(share.get("path", "")) if share.get("path") else None
        if source_path is None or not source_path.is_file():
            return jsonify(error="The source session file is no longer available."), 404
        return send_file(source_path, as_attachment=True, download_name=path.name, mimetype="application/x-ndjson")

    return app


app = create_app()
