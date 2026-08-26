#!/usr/bin/env python3
"""Agent Session Analyzer: a dependency-free local session browser.

The first version intentionally keeps the storage layer small. It discovers
JSONL sessions written by Codex and Claude Code, normalizes the useful event
shapes, and keeps every unrecognized record available as raw JSON.
"""

from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import html
import json
import os
import re
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import parse_qs, urlparse


HOME = Path.home()
DEFAULT_PORT = 8765
MAX_EVENTS = 4000


def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_time(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        # Codex uses seconds in a few payloads, milliseconds in others.
        if value > 100_000_000_000:
            value /= 1000
        try:
            return datetime.fromtimestamp(value, timezone.utc).isoformat()
        except (OverflowError, OSError, ValueError):
            return None
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat()
    except ValueError:
        return None


def compact_text(value: Any, limit: int = 420) -> str:
    """Turn nested message content into readable text without losing data."""
    if value is None:
        return ""
    if isinstance(value, str):
        text = value
    elif isinstance(value, (int, float, bool)):
        text = str(value)
    elif isinstance(value, list):
        parts = [compact_text(item, limit) for item in value]
        text = "\n".join(part for part in parts if part)
    elif isinstance(value, dict):
        if isinstance(value.get("text"), str):
            text = value["text"]
        elif isinstance(value.get("content"), (str, list)):
            text = compact_text(value["content"], limit)
        elif isinstance(value.get("output"), (str, list, dict)):
            text = compact_text(value["output"], limit)
        else:
            text = json.dumps(value, ensure_ascii=False, indent=2, default=str)
    else:
        text = str(value)
    text = text.replace("\x00", "").strip()
    if len(text) > limit:
        return text[:limit].rstrip() + " …"
    return text


def full_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.replace("\x00", "")
    if isinstance(value, list):
        return "\n".join(filter(None, (full_text(item) for item in value)))
    if isinstance(value, dict):
        for key in ("text", "output", "content", "message", "result"):
            if key in value and isinstance(value[key], (str, list, dict)):
                result = full_text(value[key])
                if result:
                    return result
        return json.dumps(value, ensure_ascii=False, indent=2, default=str)
    return str(value)


def provider_for(path: Path) -> str:
    path_text = str(path)
    if ".codex" in path_text or "archived_sessions" in path_text:
        return "Codex"
    if ".claude" in path_text or "claude" in path_text.lower():
        return "Claude Code"
    return "Copilot"


def session_status(path: Path) -> str:
    """Classify the storage lifecycle without guessing from the timestamp."""
    archived_markers = {"archived_sessions", "archived", "archive"}
    return "archived" if any(part.lower() in archived_markers for part in path.parts) else "active"


def discover_paths() -> list[Path]:
    """Discover known JSONL stores; SESSION_ROOTS can add local test stores."""
    roots: list[Path] = [
        HOME / ".codex" / "archived_sessions",
        HOME / ".codex" / "sessions",
        HOME / ".claude" / "projects",
        HOME / ".config" / "github-copilot",
        HOME / "Library" / "Application Support" / "Code" / "User" / "globalStorage" / "github.copilot-chat",
    ]
    extra = os.environ.get("SESSION_ROOTS", "")
    if extra:
        roots.extend(Path(item).expanduser() for item in extra.split(os.pathsep) if item.strip())

    paths: set[Path] = set()
    for root in roots:
        try:
            if not root.exists():
                continue
            if root.is_file() and root.suffix.lower() in {".jsonl", ".json"}:
                paths.add(root)
                continue
            for path in root.rglob("*"):
                if path.is_file() and path.suffix.lower() in {".jsonl", ".json"}:
                    # Ignore editor databases and package files. JSONL is the
                    # primary format; JSON is opt-in only under a session-like name.
                    if path.suffix.lower() == ".json" and not any(
                        marker in path.name.lower() for marker in ("session", "chat", "conversation")
                    ):
                        continue
                    paths.add(path)
        except (OSError, PermissionError):
            continue
    return sorted(paths, key=lambda item: item.stat().st_mtime if item.exists() else 0, reverse=True)


def safe_json(value: Any) -> Any:
    try:
        json.dumps(value)
        return value
    except (TypeError, ValueError):
        return json.loads(json.dumps(value, default=str))


def preview_value(value: Any, depth: int = 0) -> Any:
    """Clip strings/containers before serializing them (important for prompts)."""
    if isinstance(value, str):
        return value if len(value) <= 5000 else value[:5000] + " …"
    if depth > 4:
        return compact_text(value, 1000)
    if isinstance(value, dict):
        items = list(value.items())
        result = {str(key): preview_value(item, depth + 1) for key, item in items[:80]}
        if len(items) > 80:
            result["_more_keys"] = len(items) - 80
        return result
    if isinstance(value, list):
        result = [preview_value(item, depth + 1) for item in value[:40]]
        if len(value) > 40:
            result.append(f"… {len(value) - 40} more items")
        return result
    return safe_json(value)


def trim_for_ui(value: Any, limit: int = 24000) -> Any:
    """Keep raw context useful without putting multi-megabyte prompts in the UI."""
    normalized = preview_value(value)
    try:
        serialized = json.dumps(normalized, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        return str(normalized)[:limit]
    if len(serialized) <= limit:
        return normalized
    return {
        "_truncated": True,
        "_note": "Original payload was clipped for the viewer.",
        "_preview": serialized[:limit] + " …",
    }


def event_timestamp(record: dict[str, Any]) -> str | None:
    for key in ("timestamp", "created_at", "updated_at", "time"):
        if key in record:
            parsed = parse_time(record[key])
            if parsed:
                return parsed
    payload = record.get("payload")
    if isinstance(payload, dict):
        for key in ("timestamp", "started_at", "ended_at", "created_at"):
            parsed = parse_time(payload.get(key))
            if parsed:
                return parsed
    return None


RAW_TIMESTAMP_RE = re.compile(rb'"(?:timestamp|created_at|updated_at|time)"\s*:\s*(?:"([^"]+)"|(-?\d+(?:\.\d+)?))')
ACTIVE_EVENT_GAP_SECONDS = 10 * 60


def timestamp_from_raw_line(raw_line: bytes) -> str | None:
    for match in RAW_TIMESTAMP_RE.finditer(raw_line):
        raw_value = match.group(1) or match.group(2)
        if raw_value:
            parsed = parse_time(raw_value.decode("utf-8", errors="replace"))
            if parsed:
                return parsed
    return None


def active_work_seconds(timestamps: Iterable[str]) -> int:
    instants: set[datetime] = set()
    for value in timestamps:
        parsed = parse_time(value)
        if not parsed:
            continue
        try:
            instants.add(datetime.fromisoformat(parsed))
        except ValueError:
            continue
    ordered = sorted(instants)
    return round(sum(min((later - earlier).total_seconds(), ACTIVE_EVENT_GAP_SECONDS)
                     for earlier, later in zip(ordered, ordered[1:])))


def content_blocks(message: Any) -> list[dict[str, Any]]:
    if isinstance(message, dict):
        content = message.get("content", message)
    else:
        content = message
    if isinstance(content, list):
        return [item for item in content if isinstance(item, dict)]
    if isinstance(content, dict):
        return [content]
    return []


def record_text(record: dict[str, Any]) -> str:
    payload = record.get("payload", record)
    if isinstance(payload, dict):
        if "message" in payload:
            return full_text(payload["message"])
        if "content" in payload:
            return full_text(payload["content"])
        for key in ("command", "cmd", "text", "output", "result"):
            if payload.get(key) is not None:
                return full_text(payload[key])
    if "message" in record:
        return full_text(record["message"])
    return ""


CONTEXT_MARKERS = (
    "<recommended_plugins>",
    "<environment_context>",
    "<permissions instructions>",
    "<skill_listing>",
    "<collaboration_mode>",
    "<ide_opened_file>",
)


def is_context_injection(text: str) -> bool:
    lowered = text.lower()
    return any(marker in lowered for marker in CONTEXT_MARKERS)


def number_value(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def normalize_token_usage(value: Any, *, context_window: Any = None, source: str = "") -> dict[str, Any] | None:
    if not isinstance(value, dict):
        return None
    input_tokens = number_value(value.get("input_tokens"))
    output_tokens = number_value(value.get("output_tokens"))
    cached_input_tokens = number_value(value.get("cached_input_tokens", value.get("cache_read_input_tokens")))
    reasoning_output_tokens = number_value(value.get("reasoning_output_tokens"))
    total_tokens = number_value(value.get("total_tokens"))
    if total_tokens is None and input_tokens is not None and output_tokens is not None:
        total_tokens = input_tokens + output_tokens
    if total_tokens is None and input_tokens is None and output_tokens is None:
        return None
    return {
        "input": input_tokens or 0,
        "output": output_tokens or 0,
        "cached_input": cached_input_tokens or 0,
        "reasoning_output": reasoning_output_tokens or 0,
        "total": total_tokens or 0,
        "context_tokens": total_tokens or 0,
        "context_window": number_value(context_window),
        "source": source,
    }


def token_usage_from_record(record: dict[str, Any]) -> dict[str, Any] | None:
    """Read usage fields from Codex token_count events and Claude messages."""
    payload = record.get("payload")
    if isinstance(payload, dict):
        info = payload.get("info")
        if isinstance(info, dict):
            context_window = info.get("model_context_window")
            total = info.get("total_token_usage")
            last = normalize_token_usage(info.get("last_token_usage"), context_window=context_window, source="Codex")
            usage = normalize_token_usage(total, context_window=context_window, source="Codex")
            if usage:
                if last:
                    usage["context_tokens"] = last.get("total", 0)
                return usage
            usage = last
            if usage:
                return usage
    message = record.get("message")
    if isinstance(message, dict):
        usage = normalize_token_usage(message.get("usage"), context_window=record.get("model_context_window"), source="Claude Code")
        if usage:
            return usage
    return normalize_token_usage(record.get("usage"), context_window=record.get("model_context_window"), source="Unknown")


def token_summary(observations: list[dict[str, Any]]) -> dict[str, Any]:
    if not observations:
        return {"available": False, "observations": 0}
    latest = observations[-1]
    context_window = latest.get("context_window")
    context_tokens = latest.get("context_tokens", latest.get("total", 0))
    context_percent = None
    if context_window and context_tokens is not None:
        context_percent = round(context_tokens / context_window * 100, 1)
    return {
        "available": True,
        "observations": len(observations),
        "input": latest.get("input", 0),
        "output": latest.get("output", 0),
        "cached_input": latest.get("cached_input", 0),
        "reasoning_output": latest.get("reasoning_output", 0),
        "total": latest.get("total", 0),
        "context_tokens": context_tokens,
        "context_window": context_window,
        "context_percent": context_percent,
        "source": latest.get("source", ""),
        "peak_total": max(item.get("total", 0) for item in observations),
    }


def session_readout(events: list[dict[str, Any]]) -> dict[str, str]:
    user_messages = [event.get("text", "").strip() for event in events if event.get("kind") == "user" and event.get("text", "").strip()]
    assistant_messages = [
        event.get("text", "").strip()
        for event in events
        if event.get("kind") == "assistant"
        and event.get("text", "").strip()
        and "reasoning" not in event.get("label", "").lower()
    ]
    return {
        "first_request": compact_text(user_messages[0], 520) if user_messages else "",
        "last_response": compact_text(assistant_messages[-1], 520) if assistant_messages else "",
    }


def metadata_from_record(record: dict[str, Any]) -> dict[str, str]:
    """Collect stable session context from Codex and Claude record shapes."""
    payload = record.get("payload") if isinstance(record.get("payload"), dict) else {}
    message = record.get("message") if isinstance(record.get("message"), dict) else {}
    values = {
        "workspace": payload.get("cwd") or record.get("cwd") or "",
        "model": payload.get("model") or record.get("model") or message.get("model") or "",
        "branch": payload.get("git_branch") or payload.get("gitBranch") or record.get("gitBranch") or record.get("git_branch") or "",
        "version": payload.get("cli_version") or record.get("version") or "",
        "origin": payload.get("originator") or record.get("entrypoint") or "",
        "source": payload.get("source") or record.get("source") or "",
    }
    return {
        key: str(value)
        for key, value in values.items()
        if value and isinstance(value, (str, int, float, bool))
    }


def subagent_from_record(record: dict[str, Any]) -> dict[str, Any]:
    """Extract Codex sub-agent metadata across known nesting variants."""
    def find(value: Any, depth: int = 0) -> dict[str, Any] | None:
        if depth > 4 or not isinstance(value, dict):
            return None
        candidate = value.get("subagent")
        if isinstance(candidate, dict):
            spawn = candidate.get("thread_spawn")
            if isinstance(spawn, dict):
                return spawn
            if any(key in candidate for key in (
                "parent_thread_id", "depth", "agent_path", "agent_nickname", "agent_role", "role",
            )):
                return candidate
        thread_spawn = value.get("thread_spawn")
        if isinstance(thread_spawn, dict):
            return thread_spawn
        for key in ("payload", "metadata", "info", "source"):
            found = find(value.get(key), depth + 1)
            if found:
                return found
        return None

    spawn = find(record)
    if not spawn:
        return {}

    info: dict[str, Any] = {}
    parent_thread_id = spawn.get("parent_thread_id") or spawn.get("parentThreadId")
    if parent_thread_id:
        info["parent_thread_id"] = str(parent_thread_id)
    raw_depth = spawn.get("depth")
    if raw_depth is not None:
        try:
            info["depth"] = max(1, int(raw_depth))
        except (TypeError, ValueError):
            info["depth"] = 1
    else:
        info["depth"] = 1
    for target, keys in {
        "agent_path": ("agent_path", "agentPath"),
        "agent_nickname": ("agent_nickname", "agentNickname"),
        "role": ("agent_role", "role"),
    }.items():
        value = next((spawn.get(key) for key in keys if spawn.get(key)), "")
        if value:
            info[target] = str(value)
    return info


SKILL_NAME_RE = re.compile(r"(?m)^\s*-\s+([A-Za-z0-9][A-Za-z0-9_.:-]*):")


def skill_names(value: Any) -> list[str]:
    if isinstance(value, dict):
        if isinstance(value.get("names"), list):
            value = value["names"]
        else:
            value = value.get("body", "")
    if isinstance(value, str):
        values: list[Any] = SKILL_NAME_RE.findall(value)
    elif isinstance(value, list):
        values = value
    else:
        values = []
    names: list[str] = []
    for item in values:
        if isinstance(item, dict):
            item = item.get("name")
        name = str(item).strip() if item is not None else ""
        if name and name not in names:
            names.append(name)
    return names


def skill_listing_from_record(record: dict[str, Any]) -> dict[str, Any] | None:
    """Extract structured skill listings without matching ordinary message text."""
    record_type = str(record.get("type", ""))
    detail: Any = None
    source = ""
    names: list[str] = []
    count: int | None = None
    if record_type == "attachment":
        attachment = record.get("attachment")
        if not isinstance(attachment, dict) or attachment.get("type") != "skill_listing":
            return None
        names = skill_names(attachment.get("names"))
        count = number_value(attachment.get("skillCount"))
        detail = attachment
        source = "attachment"
    elif record_type == "world_state":
        payload = record.get("payload")
        state = payload.get("state") if isinstance(payload, dict) else None
        if not isinstance(state, dict):
            return None
        for key in ("host_skills", "skills"):
            listing = state.get(key)
            extracted = skill_names(listing)
            if extracted:
                names = extracted
                detail = {"type": "skill_listing", "source": key, "names": names}
                source = key
                break
        if not names:
            return None
    elif record_type in {"event_msg", "response_item"}:
        payload = record.get("payload")
        if not isinstance(payload, dict) or payload.get("type") not in {"skill", "skills", "skill_listing"}:
            return None
        names = skill_names(payload.get("names") or payload.get("skills") or payload.get("content"))
        count = number_value(payload.get("skillCount"))
        detail = payload
        source = "payload"
        if not names and not count:
            return None
    else:
        return None
    return {
        "names": names,
        "count": count or len(names),
        "source": source,
        "detail": detail,
    }


def skill_event_from_record(record: dict[str, Any]) -> dict[str, Any] | None:
    listing = skill_listing_from_record(record)
    if not listing:
        return None
    names = listing["names"]
    count = listing["count"]
    text = ", ".join(names) if names else f"{count} skills available"
    label = f"Skills · {count} available" if count else "Skills"
    return new_event("skill", label, record, text=text, detail=listing["detail"])


def new_event(kind: str, label: str, record: dict[str, Any], *, role: str = "", text: str = "",
              detail: Any = None, event_time: str | None = None) -> dict[str, Any]:
    return {
        "kind": kind,
        "label": label,
        "role": role,
        "timestamp": event_time or event_timestamp(record),
        "text": text,
        "detail": trim_for_ui(detail) if detail is not None else None,
        # Message bodies already carry their useful text. Full raw payloads
        # are retained for unknown/meta records, where preservation matters.
        "raw": trim_for_ui(record) if kind in {"unknown", "meta"} else None,
    }


def parse_claude(record: dict[str, Any]) -> list[dict[str, Any]]:
    record_type = str(record.get("type", "unknown"))
    timestamp = event_timestamp(record)
    if record_type == "attachment":
        skill_event = skill_event_from_record(record)
        if skill_event:
            return [skill_event]
    if record_type in {"queue-operation", "file-history-snapshot"}:
        return [new_event("meta", record_type.replace("-", " "), record, detail=record, event_time=timestamp)]
    if record_type == "user":
        message = record.get("message", {})
        events: list[dict[str, Any]] = []
        blocks = content_blocks(message)
        block_text = []
        for block in blocks:
            block_type = block.get("type")
            if block_type == "tool_result":
                events.append(new_event("tool_output", "Tool output", record,
                                        text=full_text(block.get("content", block.get("output"))),
                                        detail=block, event_time=timestamp))
            elif block_type == "text":
                block_text.append(full_text(block.get("text", "")))
        if block_text or not blocks:
            events.insert(0, new_event("user", "User message", record, role="user",
                                       text="\n".join(filter(None, block_text)) or full_text(message),
                                       detail=message if not block_text else None, event_time=timestamp))
        return events
    if record_type == "assistant":
        message = record.get("message", {})
        events = []
        text_parts = []
        for block in content_blocks(message):
            block_type = block.get("type")
            if block_type == "tool_use":
                name = block.get("name") or "tool"
                kind = "execution" if str(name).lower() in {"bash", "shell", "exec", "exec_command"} else "tool_call"
                events.append(new_event(kind, f"{('Command' if kind == 'execution' else 'Tool call')} · {name}", record, role="assistant",
                                        text=compact_text(block.get("input")), detail=block, event_time=timestamp))
            elif block_type == "text":
                text_parts.append(full_text(block.get("text", "")))
        if text_parts or not events:
            events.insert(0, new_event("assistant", "Assistant response", record, role="assistant",
                                       text="\n".join(filter(None, text_parts)) or full_text(message),
                                       detail=message if not text_parts else None, event_time=timestamp))
        return events
    if record_type in {"progress", "system"}:
        text = record_text(record)
        return [new_event("execution" if "command" in text.lower() else "meta", record_type.title(),
                          record, text=text, detail=record, event_time=timestamp)]
    return [new_event("unknown", record_type or "unknown event", record,
                      text=record_text(record), detail=record, event_time=timestamp)]


def parse_codex(record: dict[str, Any]) -> list[dict[str, Any]]:
    outer_type = str(record.get("type", "unknown"))
    payload = record.get("payload")
    timestamp = event_timestamp(record)
    if outer_type == "world_state":
        skill_event = skill_event_from_record(record)
        if skill_event:
            return [skill_event]
    if outer_type == "session_meta":
        return [new_event("meta", "Session metadata", record, detail=payload or record, event_time=timestamp)]
    if outer_type == "turn_context":
        return [new_event("meta", "Turn context", record, detail=payload or record, event_time=timestamp)]
    if outer_type == "event_msg" and isinstance(payload, dict):
        payload_type = str(payload.get("type", "event"))
        if payload_type in {"user_message", "agent_message"}:
            # Codex writes a second bookkeeping event for messages already
            # present in response_item. Keep it as metadata without rendering
            # the same long message twice in the main timeline.
            return [new_event("meta", "Message event mirror", record, detail=payload, event_time=timestamp)]
        command = payload.get("command") or payload.get("cmd") or payload.get("command_line")
        if "exec" in payload_type or command:
            return [new_event("execution", payload_type.replace("_", " "), record,
                              text=full_text(command or payload.get("output") or payload),
                              detail=payload, event_time=timestamp)]
        if payload_type in {"task_started", "task_complete", "turn_aborted", "token_count"}:
            return [new_event("meta", payload_type.replace("_", " "), record,
                              text=record_text(record), detail=payload, event_time=timestamp)]
        return [new_event("unknown", f"event · {payload_type}", record,
                          text=record_text(record), detail=payload, event_time=timestamp)]
    if outer_type == "response_item" and isinstance(payload, dict):
        payload_type = str(payload.get("type", "response"))
        if payload_type in {"message", "assistant_message"}:
            role = str(payload.get("role", "assistant"))
            content = payload.get("content", "")
            text = full_text(content)
            context_message = role == "user" and is_context_injection(text)
            kind = "meta" if context_message else "user" if role == "user" else "assistant" if role == "assistant" else "meta"
            label = "Context injection" if context_message else f"{role.title()} message"
            return [new_event(kind, label, record, role=role, text=text,
                              detail=payload if not text else None, event_time=timestamp)]
        if payload_type in {"function_call", "custom_tool_call", "tool_call"}:
            name = payload.get("name") or payload.get("function", "tool")
            arguments = payload.get("arguments", payload.get("input", payload.get("command", "")))
            kind = "execution" if str(name).lower() in {"bash", "shell", "exec", "exec_command"} else "tool_call"
            return [new_event(kind, f"{('Command' if kind == 'execution' else 'Tool call')} · {name}", record,
                              text=compact_text(arguments), detail=payload, event_time=timestamp)]
        if payload_type in {"function_call_output", "custom_tool_call_output", "tool_output"}:
            output = payload.get("output", payload.get("result", payload))
            return [new_event("tool_output", "Tool output", record,
                              text=full_text(output), detail=payload, event_time=timestamp)]
        if payload_type in {"reasoning", "summary"}:
            return [new_event("assistant", payload_type.title(), record, role="assistant",
                              text=full_text(payload.get("summary") or payload.get("text") or payload),
                              detail=payload, event_time=timestamp)]
        return [new_event("unknown", f"response · {payload_type}", record,
                          text=record_text(record), detail=payload, event_time=timestamp)]
    if outer_type in {"response_item", "event_msg"}:
        return [new_event("unknown", outer_type, record, text=record_text(record), detail=payload,
                          event_time=timestamp)]
    return [new_event("unknown", outer_type or "unknown event", record,
                      text=record_text(record), detail=record, event_time=timestamp)]


def read_records(path: Path) -> Iterable[dict[str, Any]]:
    try:
        with path.open("r", encoding="utf-8", errors="replace") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    value = json.loads(line)
                    if isinstance(value, dict):
                        yield value
                except json.JSONDecodeError:
                    yield {"type": "invalid_json", "raw_line": line[:20000]}
    except (OSError, UnicodeError):
        return


def extract_strings(value: Any) -> Iterable[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from extract_strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from extract_strings(item)


FILE_RE = re.compile(
    r"(?<![\w])(?:/(?:Users|home|private|tmp|var)[^\s'\"`,;<>]+|(?:[\w.-]+/)+[\w.-]+\.(?:py|js|jsx|ts|tsx|json|md|css|html|sql|sh|yaml|yml|toml|go|rs|java|rb|swift|vue|svelte))(?![\w])"
)
COMMAND_RE = re.compile(r"(?:^|\s)(?P<command>(?:\$\s*)?(?:git|npm|pnpm|yarn|bun|python(?:3)?|pytest|pip|uv|node|curl|docker|make|cargo|go|find|rg|grep|sed|awk|ls|cd|mkdir|touch|cp|mv|rm)\b[^\n]*)", re.I)


def normalize_path(value: str) -> str:
    value = value.strip().strip("`'\"()[]{}")
    value = value.rstrip(".,:;")
    return value


def signals_for(events: list[dict[str, Any]]) -> dict[str, Any]:
    referenced: set[str] = set()
    modified: set[str] = set()
    referenced_counts: Counter[str] = Counter()
    modified_counts: Counter[str] = Counter()
    command_counts: Counter[str] = Counter()
    commands: list[str] = []
    for event in events:
        raw_preview = compact_text(event.get("raw"), 4000) if event.get("kind") == "unknown" else ""
        haystack = "\n".join(filter(None, [event.get("text", ""), full_text(event.get("detail")), raw_preview]))
        for match in FILE_RE.findall(haystack):
            path = normalize_path(match)
            if len(path) > 2:
                referenced.add(path)
                referenced_counts[path] += 1
        if event["kind"] == "execution":
            command_text = event.get("text", "").strip()
            if command_text and command_text not in commands:
                commands.append(command_text[:500])
                command_counts[command_text[:500]] += 1
        else:
            for match in COMMAND_RE.finditer(event.get("text", "")):
                command = match.group("command").strip()
                if command not in commands:
                    commands.append(command[:500])
                command_counts[command[:500]] += 1
        detail_text = full_text(event.get("detail")).lower()
        is_write = any(marker in detail_text for marker in ("edit", "write", "apply_patch", "patch", "delete", "replace", "create"))
        if event["kind"] in {"tool_call", "execution"} and is_write:
            for match in FILE_RE.findall(haystack):
                path = normalize_path(match)
                modified.add(path)
                modified_counts[path] += 1
    file_stats = {
        "modified": [{"path": path, "count": count} for path, count in modified_counts.most_common()],
        "referenced": [{"path": path, "count": count} for path, count in referenced_counts.most_common()],
    }
    return {
        "referenced_files": sorted(item for item in referenced if item),
        "modified_files": sorted(item for item in modified if item),
        "commands": commands[:100],
        "file_stats": file_stats,
        "command_stats": [{"command": command, "count": count} for command, count in command_counts.most_common(100)],
    }


def session_id(path: Path) -> str:
    return hashlib.sha1(str(path).encode("utf-8")).hexdigest()[:16]


SESSION_UUID_RE = re.compile(
    r"(?i)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"
)


def resume_id_for(provider: str, path: Path, records: list[dict[str, Any]]) -> str:
    """Find the native agent id used by a provider's resume command."""
    if provider == "Claude Code":
        return path.stem
    if provider != "Codex":
        return ""
    for record in records:
        if record.get("type") != "session_meta":
            continue
        payload = record.get("payload") if isinstance(record.get("payload"), dict) else {}
        for value in (
            payload.get("id"),
            payload.get("session_id"),
            payload.get("sessionId"),
            record.get("session_id"),
            record.get("id"),
        ):
            if value:
                return str(value)
    match = SESSION_UUID_RE.search(path.stem)
    return match.group(1) if match else ""


def claude_project_suffix(path: Path) -> str:
    """Return the project path below the machine-specific home directory."""
    project_key = path.parent.name.strip("-")
    parts = project_key.split("-")
    if len(parts) >= 3 and parts[0] in {"Users", "home"}:
        return "/".join(parts[2:])
    return ""


def claude_subagent_from_path(path: Path) -> dict[str, Any]:
    """Read Claude Code's sidecar metadata for a session under subagents/."""
    if path.parent.name != "subagents" or not path.parent.parent.name:
        return {}
    info: dict[str, Any] = {
        "parent_thread_id": path.parent.parent.name,
        "depth": 1,
    }
    meta_path = path.with_suffix(".meta.json")
    try:
        metadata = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        metadata = {}
    if isinstance(metadata, dict):
        role = metadata.get("agentType") or metadata.get("agent_type") or metadata.get("role")
        description = metadata.get("description")
        if role:
            info["role"] = str(role)
        if description:
            info["description"] = compact_text(description, 90)
    return info


def make_name(provider: str, path: Path, records: list[dict[str, Any]], subagent: dict[str, Any] | None = None) -> str:
    if subagent:
        return str(subagent.get("agent_nickname") or subagent.get("description") or subagent.get("role") or "Sub Agent")
    if provider == "Codex":
        for record in records[:20]:
            if record.get("type") == "session_meta":
                cwd = record.get("payload", {}).get("cwd") if isinstance(record.get("payload"), dict) else ""
                if cwd:
                    return Path(cwd).name or cwd
    if provider == "Claude Code":
        suffix = claude_project_suffix(path)
        if suffix:
            return suffix.replace("/", " / ")
        project = path.parent.name
        if project and project not in {"projects", "claude"}:
            return project.replace("-Users-", "").replace("-", " / ")
    for record in records:
        text = record_text(record).strip()
        if text:
            text = re.sub(r"<[^>]+>", "", text).strip()
            return (text[:58].rstrip() + " …") if len(text) > 58 else text
    return path.stem.replace("rollout-", "")


def parse_session(path: Path, include_events: bool = True) -> dict[str, Any]:
    provider = provider_for(path)
    events: list[dict[str, Any]] = []
    parser = parse_codex if provider == "Codex" else parse_claude
    first_records: list[dict[str, Any]] = []
    record_count = 0
    summary_event_count = 0
    summary_counts: dict[str, int] = {}
    usage_observations: list[dict[str, Any]] = []
    metadata: dict[str, str] = {}
    subagent: dict[str, Any] = claude_subagent_from_path(path) if provider == "Claude Code" else {}
    seen_skill_events: set[str] = set()
    activity_timestamps: list[str] = []
    for record in read_records(path):
        record_count += 1
        if len(first_records) < 20:
            first_records.append(record)
        record_timestamp = event_timestamp(record)
        if record_timestamp:
            activity_timestamps.append(record_timestamp)
        parsed_events = parser(record)
        unique_events: list[dict[str, Any]] = []
        for event in parsed_events:
            if event["kind"] == "skill":
                signature = json.dumps(event.get("detail") or event.get("text"), ensure_ascii=False, sort_keys=True, default=str)
                if signature in seen_skill_events:
                    continue
                seen_skill_events.add(signature)
            unique_events.append(event)
        parsed_events = unique_events
        metadata.update(metadata_from_record(record))
        discovered_subagent = subagent_from_record(record)
        if discovered_subagent:
            subagent.update(discovered_subagent)
        usage = token_usage_from_record(record)
        if usage:
            usage_observations.append(usage)
        summary_event_count += len(parsed_events)
        for event in parsed_events:
            summary_counts[event["kind"]] = summary_counts.get(event["kind"], 0) + 1
        if not include_events:
            # Summaries need counts and light signal extraction, not payloads.
            for event in parsed_events:
                event["detail"] = compact_text(event.get("detail"), 1000) if event.get("detail") else None
                event["raw"] = None
        if len(events) < MAX_EVENTS:
            events.extend(parsed_events[:MAX_EVENTS - len(events)])

    timestamps = [item["timestamp"] for item in events if item.get("timestamp")]
    stat = path.stat()
    resume_id = resume_id_for(provider, path, first_records)
    created = min(timestamps) if timestamps else datetime.fromtimestamp(stat.st_ctime, timezone.utc).isoformat()
    updated = max(timestamps) if timestamps else datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat()
    # A file can be copied after a session ends, so mtime is a useful fallback,
    # but never move a parsed event's timestamp backwards.
    file_updated = datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat()
    if file_updated > updated:
        updated = file_updated

    counts = {"user": 0, "assistant": 0, "tool_call": 0, "tool_output": 0, "execution": 0, "skill": 0, "unknown": 0, "meta": 0}
    counts.update(summary_counts)
    signals = signals_for(events)
    result = {
        "id": session_id(path),
        "resume_id": resume_id,
        "claude_project_suffix": claude_project_suffix(path) if provider == "Claude Code" else "",
        "name": make_name(provider, path, first_records, subagent),
        "provider": provider,
        "status": session_status(path),
        "path": str(path),
        "metadata": metadata,
        "subagent": {"is_subagent": bool(subagent), **subagent},
        "created_at": created,
        "updated_at": updated,
        "size": stat.st_size,
        "record_count": record_count,
        "event_count": summary_event_count,
        "work_seconds": active_work_seconds(activity_timestamps),
        "truncated": summary_event_count > len(events),
        "counts": counts,
        "tokens": token_summary(usage_observations),
        "readout": session_readout(events),
        **signals,
    }
    if include_events:
        result["events"] = [
            {**event, "id": index}
            for index, event in enumerate(events)
        ]
    return result


def quick_session_summary(path: Path) -> dict[str, Any]:
    """Build the sidebar index without decoding large prompt payloads."""
    provider = provider_for(path)
    stat = path.stat()
    first_records: list[dict[str, Any]] = []
    metadata: dict[str, str] = {}
    subagent: dict[str, Any] = claude_subagent_from_path(path) if provider == "Claude Code" else {}
    seen_skill_events: set[str] = set()
    activity_timestamps: list[str] = []
    record_count = 0
    counts = {"user": 0, "assistant": 0, "tool_call": 0, "tool_output": 0, "execution": 0, "skill": 0, "unknown": 0, "meta": 0}
    try:
        with path.open("rb") as handle:
            for raw_line in handle:
                record_count += 1
                record_timestamp = timestamp_from_raw_line(raw_line)
                if record_timestamp:
                    activity_timestamps.append(record_timestamp)
                if len(first_records) < 20 or any(marker in raw_line for marker in (b'"subagent"', b'"skill_listing"', b'"host_skills"')):
                    try:
                        record = json.loads(raw_line)
                        if isinstance(record, dict):
                            if len(first_records) < 20:
                                first_records.append(record)
                            metadata.update(metadata_from_record(record))
                            discovered_subagent = subagent_from_record(record)
                            if discovered_subagent:
                                subagent.update(discovered_subagent)
                            skill_event = skill_event_from_record(record)
                            if skill_event:
                                signature = json.dumps(skill_event.get("detail") or skill_event.get("text"), ensure_ascii=False, sort_keys=True, default=str)
                                if signature not in seen_skill_events:
                                    seen_skill_events.add(signature)
                                    counts["skill"] += 1
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        pass
                if provider == "Claude Code":
                    if b'"type":"user"' in raw_line:
                        counts["user"] += 1
                    elif b'"type":"assistant"' in raw_line:
                        counts["assistant"] += 1
                    if b'"tool_use"' in raw_line:
                        counts["tool_call"] += 1
                    if b'"tool_result"' in raw_line:
                        counts["tool_output"] += 1
                elif provider == "Codex":
                    if b'"type":"response_item"' in raw_line:
                        if b'"type":"message"' in raw_line:
                            role_key = b'"role":"user"'
                            counts["user" if role_key in raw_line else "assistant"] += 1
                        elif any(item in raw_line for item in (b'"function_call"', b'"custom_tool_call"', b'"tool_call"')):
                            counts["tool_call"] += 1
                        elif any(item in raw_line for item in (b'"function_call_output"', b'"custom_tool_call_output"', b'"tool_output"')):
                            counts["tool_output"] += 1
                    if b'"type":"event_msg"' in raw_line and b'"exec' in raw_line:
                        counts["execution"] += 1
    except (OSError, UnicodeError):
        pass
    timestamps = [event_timestamp(record) for record in first_records]
    timestamps = [item for item in timestamps if item]
    created = min(timestamps) if timestamps else datetime.fromtimestamp(stat.st_ctime, timezone.utc).isoformat()
    updated = max(datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(), max(timestamps, default=created))
    return {
        "id": session_id(path),
        "resume_id": resume_id_for(provider, path, first_records),
        "claude_project_suffix": claude_project_suffix(path) if provider == "Claude Code" else "",
        "name": make_name(provider, path, first_records, subagent),
        "provider": provider,
        "status": session_status(path),
        "path": str(path),
        "model": metadata.get("model", ""),
        "subagent": {"is_subagent": bool(subagent), **subagent},
        "created_at": created,
        "updated_at": updated,
        "size": stat.st_size,
        "record_count": record_count,
        "event_count": sum(counts.values()),
        "work_seconds": active_work_seconds(activity_timestamps),
        "truncated": False,
        "counts": counts,
        "referenced_files": [],
        "modified_files": [],
        "commands": [],
        "tokens": {"available": False, "observations": 0},
    }


def list_sessions() -> list[dict[str, Any]]:
    sessions = []
    for path in discover_paths():
        try:
            summary = quick_session_summary(path)
            sessions.append(summary)
        except (OSError, ValueError, KeyError):
            continue
    return sessions


def build_index() -> dict[str, Path]:
    return {session_id(path): path for path in discover_paths()}
