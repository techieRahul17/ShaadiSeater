"""API Gateway (REST, Lambda proxy) helpers."""

from __future__ import annotations

import json
import os
from typing import Any

MAX_BODY_BYTES = 250_000  # Step Functions input limit is 256 KB


def cors_headers() -> dict[str, str]:
    return {
        "Access-Control-Allow-Origin": os.environ.get("ALLOWED_ORIGIN", "*"),
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Content-Type": "application/json",
    }


def respond(status: int, body: Any) -> dict:
    return {"statusCode": status, "headers": cors_headers(), "body": json.dumps(body, separators=(",", ":"))}


def problem(status: int, code: str, message: str) -> dict:
    return respond(status, {"status": "ERROR", "problems": [{"code": code, "message": message, "severity": "error"}]})


def parse_json_body(event: dict) -> tuple[Any, dict | None]:
    """Returns ``(body, None)`` or ``(None, error_response)``."""
    raw = event.get("body")
    if raw is None:
        return None, problem(400, "INVALID_REQUEST", "Request body is required")
    if event.get("isBase64Encoded"):
        import base64

        raw = base64.b64decode(raw).decode("utf-8")
    if len(raw.encode("utf-8")) > MAX_BODY_BYTES:
        return None, problem(413, "TOO_LARGE", f"Request body must be under {MAX_BODY_BYTES // 1000} KB")
    try:
        return json.loads(raw), None
    except json.JSONDecodeError as exc:
        return None, problem(400, "INVALID_JSON", f"Body is not valid JSON: {exc.msg} (line {exc.lineno})")
