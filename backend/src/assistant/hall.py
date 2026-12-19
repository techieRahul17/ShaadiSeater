"""What the assistant may know about an event, and the only changes it may ask for."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

MAX_MESSAGE = 500  # characters
MAX_TURNS = 6  # earlier messages sent along, so "the second one" makes sense
MAX_GUESTS = 2000
MAX_ACTIONS = 12
MAX_PEOPLE = 60  # per action: nobody should move half the hall by a slip of the tongue
MAX_NEW_GUESTS = 30
NEEDS = ("warm", "wheelchair")


class BadRequest(ValueError):
    """The request can't be used. The message is safe to show."""


@dataclass(frozen=True)
class Hall:
    tables: dict[str, dict]
    parties: dict[str, dict]
    guests: dict[str, dict]

    def family(self, party_id: str) -> list[str]:
        return [g["id"] for g in self.guests.values() if g.get("partyId") == party_id]

    def at(self, table_id: str) -> list[dict]:
        return [g for g in self.guests.values() if g.get("tableId") == table_id]

    def seats_free(self, table_id: str) -> int:
        return int(self.tables[table_id].get("capacity") or 0) - len(self.at(table_id))


def _text(value: Any, limit: int = 120) -> str:
    """One line, so a name can't pretend to be more than a name."""
    return " ".join(str(value or "").split())[:limit]


def _index(raw: Any, what: str) -> dict[str, dict]:
    if not isinstance(raw, list) or len(raw) > MAX_GUESTS:
        raise BadRequest(f"{what} must be a list of at most {MAX_GUESTS}")
    out = {}
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"].strip():
            raise BadRequest(f"Every entry in {what} needs an id")
        out[item["id"]] = {**item, "name": _text(item.get("name")) or item["id"]}
    return out


def parse(body: Any) -> tuple[str, list[dict], Hall]:
    """The message, the earlier turns and the hall."""
    if not isinstance(body, dict):
        raise BadRequest("Body must be a JSON object")
    message = _text(body.get("message"), MAX_MESSAGE + 1)
    if not message:
        raise BadRequest("message is required")
    if len(message) > MAX_MESSAGE:
        raise BadRequest(f"Keep it under {MAX_MESSAGE} characters")
    turns = []
    history = body.get("history")
    for turn in (history if isinstance(history, list) else [])[-MAX_TURNS:]:
        if isinstance(turn, dict) and turn.get("role") in ("user", "assistant") and _text(turn.get("text")):
            turns.append({"role": turn["role"], "text": _text(turn["text"], MAX_MESSAGE)})
    hall = Hall(_index(body.get("tables"), "tables"), _index(body.get("parties") or [], "parties"), _index(body.get("guests"), "guests"))
    return message, turns, hall


def _ids(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _people(hall: Hall, action: dict, guests: str, parties: str) -> list[str]:
    ids = [g for g in _ids(action.get(guests)) if g in hall.guests]
    for party in _ids(action.get(parties)):
        ids += hall.family(party)
    return list(dict.fromkeys(ids))


def check(hall: Hall, raw: Any) -> list[dict]:
    """Keep only well-formed changes about people and tables that exist. Families become their members."""
    out: list[dict] = []
    for action in (raw if isinstance(raw, list) else [])[:MAX_ACTIONS]:
        if not isinstance(action, dict):
            continue
        kind = action.get("type")
        if kind == "add_guests":
            names = [_text(n, 80) for n in _ids(action.get("names"))]
            names = [n for n in names if n][:MAX_NEW_GUESTS]
            if names:
                out.append({"type": kind, "family": _text(action.get("family"), 80), "names": names})
            continue
        if kind == "keep_family_together":
            for party in _ids(action.get("partyIds")):
                if party in hall.parties:
                    out.append({"type": kind, "partyId": party, "on": action.get("on") is not False})
            continue
        who = _people(hall, action, "guestIds", "partyIds")
        if not who or len(who) > MAX_PEOPLE:
            continue
        if kind == "seat" and action.get("tableId") in hall.tables:
            out.append({"type": kind, "guestIds": who, "tableId": action["tableId"]})
        elif kind == "unpin":
            out.append({"type": kind, "guestIds": who})
        elif kind == "keep_apart":
            others = [g for g in _people(hall, action, "otherGuestIds", "otherPartyIds") if g not in who]
            if others and len(others) <= MAX_PEOPLE:
                out.append({"type": kind, "guestIds": who, "otherIds": others, "on": action.get("on") is not False})
        elif kind == "need" and action.get("need") in NEEDS:
            out.append({"type": kind, "guestIds": who, "need": action["need"], "on": action.get("on") is not False})
        elif kind == "attendance" and isinstance(action.get("coming"), bool):
            out.append({"type": kind, "guestIds": who, "coming": action["coming"]})
    return out


def check_show(hall: Hall, raw: Any) -> dict | None:
    """Someone or some table to point at on the floor plan."""
    if not isinstance(raw, dict):
        return None
    guest = hall.guests.get(raw.get("guestId") or "")
    if guest and guest.get("tableId") in hall.tables:
        return {"tableId": guest["tableId"], "guestId": guest["id"]}
    return {"tableId": raw["tableId"]} if raw.get("tableId") in hall.tables else None
