"""Compact form for the large parts of the workflow state.

Step Functions passes at most 256 KB between states. A 2,000-guest request and
the plans of eight parallel searches don't fit as plain JSON, so each one
travels as compressed text (about a tenth of the size).
"""

from __future__ import annotations

import base64
import json
import zlib
from typing import Any


def pack(value: Any) -> str:
    return base64.b64encode(zlib.compress(json.dumps(value, separators=(",", ":")).encode("utf-8"))).decode("ascii")


def unpack(value: Any) -> Any:
    """Plain JSON passes through, so a step can also be run by hand with readable input."""
    return json.loads(zlib.decompress(base64.b64decode(value))) if isinstance(value, str) else value
