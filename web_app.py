"""Flask application and read-only API routes."""

from __future__ import annotations
from pathlib import Path
from flask import Flask, jsonify, render_template, request

from session_analyzer import build_index, iso_now, list_sessions, parse_session


def create_app() -> Flask:
    app = Flask(__name__, template_folder="templates", static_folder="static")
    session_index: dict[str, Path] = {}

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
        nonlocal session_index
        requested = request.args.get("id", "")
        if requested not in session_index:
            session_index = build_index()
        path = session_index.get(requested)
        if not path:
            return jsonify(error="Session not found. Refresh the index and try again."), 404
        try:
            return jsonify(parse_session(path))
        except (OSError, ValueError) as exc:
            return jsonify(error=f"Could not read session: {exc}"), 500

    return app


app = create_app()
