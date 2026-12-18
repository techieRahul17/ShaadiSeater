"""A tiny interpreter for the subset of Amazon States Language our workflow uses.

It runs infra/statemachine/solve.asl.json against the real Lambda handlers, so
integration tests exercise the actual state wiring (paths, Choice rules, Map
fan-out, Catch) without deploying. Every state transition also checks the
256 KB Step Functions payload limit.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

ASL_PATH = Path(__file__).resolve().parents[3] / "infra" / "statemachine" / "solve.asl.json"
PAYLOAD_LIMIT = 256 * 1024


class PayloadTooLarge(AssertionError):
    pass


def load_definition() -> dict:
    return json.loads(ASL_PATH.read_text(encoding="utf-8"))


def _get(data: Any, path: str) -> Any:
    if path == "$":
        return data
    assert path.startswith("$."), path
    cur = data
    for part in path[2:].split("."):
        cur = cur[part]
    return cur


def _set(data: dict, path: str, value: Any) -> dict:
    if path == "$":
        return value
    out = copy.deepcopy(data)
    cur = out
    parts = path[2:].split(".")
    for part in parts[:-1]:
        cur = cur.setdefault(part, {})
    cur[parts[-1]] = value
    return out


def _resolve(template: Any, data: Any, ctx: dict) -> Any:
    if isinstance(template, dict):
        out = {}
        for k, v in template.items():
            if k.endswith(".$"):
                out[k[:-2]] = _get(ctx, "$" + v[2:]) if v.startswith("$$.") else _get(data, v)
            else:
                out[k] = _resolve(v, data, ctx)
        return out
    if isinstance(template, list):
        return [_resolve(v, data, ctx) for v in template]
    return template


def _check_size(data: Any, where: str, trace: list) -> None:
    size = len(json.dumps(data, separators=(",", ":")).encode("utf-8"))
    trace.append((where, size))
    if size > PAYLOAD_LIMIT:
        raise PayloadTooLarge(f"state payload after {where} is {size} bytes (> {PAYLOAD_LIMIT})")


def _choice(state: dict, data: Any) -> str:
    for rule in state["Choices"]:
        value = _get(data, rule["Variable"])
        if "BooleanEquals" in rule and value is rule["BooleanEquals"]:
            return rule["Next"]
    return state["Default"]


def run(definition: dict, data: Any, lambdas: dict[str, Callable[[Any], Any]], trace: list | None = None, ctx: dict | None = None) -> Any:
    """Run ``definition`` to completion. ``trace`` collects (state name, payload bytes)."""
    trace = trace if trace is not None else []
    ctx = ctx or {}
    name = definition["StartAt"]
    _check_size(data, "input", trace)
    while True:
        state = definition["States"][name]
        kind = state["Type"]
        if kind == "Task":
            params = _resolve(state["Parameters"], data, ctx)
            fn = lambdas[state["Parameters"]["FunctionName"]]
            try:
                result = {"Payload": json.loads(json.dumps(fn(params["Payload"])))}
            except Exception as exc:  # emulate Catch States.ALL
                catch = next((c for c in state.get("Catch", []) if "States.ALL" in c["ErrorEquals"]), None)
                if catch is None:
                    raise
                data = _set(data, catch.get("ResultPath", "$"), {"Error": type(exc).__name__, "Cause": str(exc)})
                name = catch["Next"]
                continue
            data = _get(result, state.get("OutputPath", "$"))
        elif kind == "Choice":
            name = _choice(state, data)
            continue
        elif kind == "Map":
            items = _get(data, state["ItemsPath"])
            results = []
            for i, item in enumerate(items):
                item_ctx = {"Map": {"Item": {"Value": item, "Index": i}}}
                selected = _resolve(state["ItemSelector"], data, item_ctx)
                try:
                    results.append(run(state["ItemProcessor"], selected, lambdas, trace, item_ctx))
                except PayloadTooLarge:
                    raise
                except Exception as exc:
                    catch = next((c for c in state.get("Catch", []) if "States.ALL" in c["ErrorEquals"]), None)
                    if catch is None:
                        raise
                    data = _set(data, catch.get("ResultPath", "$"), {"Error": type(exc).__name__, "Cause": str(exc)})
                    name = catch["Next"]
                    break
            else:
                data = _set(data, state.get("ResultPath", "$"), results)
                _check_size(data, name, trace)
                if state.get("End"):
                    return data
                name = state["Next"]
            continue
        elif kind == "Pass":
            if "Parameters" in state:
                data = _resolve(state["Parameters"], data, ctx)
        else:
            raise NotImplementedError(kind)
        _check_size(data, name, trace)
        if state.get("End"):
            return data
        name = state["Next"]
