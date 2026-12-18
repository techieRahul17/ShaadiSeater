"""Shared fixtures. Request builders live in ``builders.py``."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SEED_DIR = ROOT / "data" / "seed"
CONTRACT_DIR = ROOT / "contract"


@pytest.fixture(scope="session")
def _wedding_cache() -> dict:
    return json.loads((SEED_DIR / "wedding_400.json").read_text(encoding="utf-8"))


@pytest.fixture
def wedding(_wedding_cache) -> dict:
    """The 400-guest seed request (a fresh deep copy per test)."""
    data = copy.deepcopy(_wedding_cache)
    data["options"] = {**data["options"], "iterations": 6000, "tries": 2}
    return data


@pytest.fixture
def late_family() -> dict:
    return json.loads((SEED_DIR / "late_family.json").read_text(encoding="utf-8"))


@pytest.fixture
def impossible() -> dict:
    return json.loads((SEED_DIR / "impossible.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def schemas() -> dict:
    return {
        name: json.loads((CONTRACT_DIR / f"{name}.schema.json").read_text(encoding="utf-8"))
        for name in ("solve-request", "job-result")
    }


def pytest_collection_modifyitems(config, items):
    for item in items:
        if "integration" in item.path.parts:
            item.add_marker(pytest.mark.integration)
