"""Bedrock first, the simple reader when it can't be reached."""

from __future__ import annotations

from typing import Any

from . import basic, bedrock
from .hall import parse


def understand(body: Any, client=None) -> dict:
    """``{"reply", "actions", "show", "engine"}``. Raises ``BadRequest`` for a request that can't be used."""
    message, turns, hall = parse(body)
    try:
        return {**bedrock.ask(message, turns, hall, client), "engine": "bedrock"}
    except bedrock.Unavailable as exc:
        print(f"assistant: simple reader used, {exc}")
        return {**basic.read(message, hall), "engine": "basic"}
