"""Tiny request builders: ``req(tables=[tbl("T1", 4)], guests=[gst("A")])``."""

from __future__ import annotations

FAST = {"tries": 2, "seed": 7, "iterations": 3000, "timeBudgetMs": 5000, "maxChurn": 12}


def tbl(tid: str, capacity: int = 10, warmth: int = 5, accessible: bool = False, zone: str = "hall") -> dict:
    return {"id": tid, "capacity": capacity, "warmth": warmth, "accessible": accessible, "zone": zone}


def gst(gid: str, party: str | None = None, **kw) -> dict:
    g = {"id": gid, "name": kw.pop("name", f"Guest {gid}"), "partyId": party, "rsvp": kw.pop("rsvp", "yes")}
    g.update(kw)
    return g


def pty(pid: str, keep_together: bool = True, **kw) -> dict:
    return {"id": pid, "name": kw.pop("name", f"Party {pid}"), "keepTogether": keep_together, **kw}


def req(tables=(), guests=(), parties=(), **kw) -> dict:
    return {
        "eventId": kw.pop("eventId", "test-event"),
        "mode": kw.pop("mode", "full"),
        "baseVersion": kw.pop("baseVersion", 0),
        "tables": list(tables),
        "parties": list(parties),
        "guests": list(guests),
        "options": kw.pop("options", dict(FAST)),
        **kw,
    }
