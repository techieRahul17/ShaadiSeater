"""Guests answer "are you coming?" and the saved plan is repaired around the answer.

``repair_request`` turns the latest saved plan plus some replies into an ordinary incremental
solve, so a reply goes through the same workflow and the same checks as any other change.
"""

from __future__ import annotations

from typing import Any

from seating.models import MODE_INCREMENTAL, RSVP_NO, RSVP_YES, Options

MAX_REPLIES = 50  # one family at a time
REPLY_VALUES = (RSVP_YES, RSVP_NO)

# Nobody new needs a seat, so there is nothing to search for and nobody may be moved.
KEEP_EVERYONE = {"tries": 1, "iterations": 0, "maxChurn": 0}
# Someone who had declined is coming after all. Set in full, because an earlier reply saved the settings above.
_DEFAULTS = Options()
MAKE_ROOM = {"tries": _DEFAULTS.tries, "iterations": _DEFAULTS.iterations, "maxChurn": _DEFAULTS.max_churn}


class ReplyError(ValueError):
    """The replies can't be used. The message is safe to show."""


def _compact(guest: dict) -> dict:
    """Leave out empty values, so a 2,000-guest list stays inside the request limit."""
    return {k: v for k, v in guest.items() if v not in (None, "", False) and v != []}


def repair_request(record: dict, replies: Any) -> dict | None:
    """The solve request for these replies, or ``None`` if they change nothing.

    ``record`` is the latest saved plan, ``replies`` maps guest id to "yes" or "no".
    """
    if not isinstance(replies, dict) or not replies:
        raise ReplyError("replies must map guest ids to yes or no")
    if len(replies) > MAX_REPLIES:
        raise ReplyError(f"At most {MAX_REPLIES} replies at a time")
    if any(v not in REPLY_VALUES for v in replies.values()):
        raise ReplyError("Every reply must be yes or no")

    saved = record["request"]
    known = {g["id"] for g in saved["guests"]}
    if not set(replies) <= known:
        raise ReplyError("This reply is for someone who is not on the guest list")

    seats = record["plan"]["assignments"]
    changed = False
    newcomer = False
    guests = []
    for g in saved["guests"]:
        answer = replies.get(g["id"])
        if answer and (g.get("rsvp") != answer or not g.get("replied")):
            changed = True
            newcomer |= answer == RSVP_YES and g["id"] not in seats
            g = {**g, "rsvp": answer, "replied": True}
        guests.append(_compact(g))
    if not changed:
        return None

    options = dict(saved.get("options") or {})
    options.update(MAKE_ROOM if newcomer else KEEP_EVERYONE)
    return {
        "eventId": record["eventId"],
        "mode": MODE_INCREMENTAL,
        "baseVersion": record["version"],
        "tables": saved["tables"],
        "parties": saved["parties"],
        "guests": guests,
        "previousAssignments": seats,
        "options": options,
    }
