"""A small reader for everyday commands, for when Bedrock can't be reached.

It knows a fixed set of sentences and matches names word by word. It never guesses: if a name fits
several people it asks, and if it doesn't know the sentence it says what it does know.
"""

from __future__ import annotations

import re

from .hall import Hall, check, check_show

HELP = "I can seat someone at a table, keep people apart, find a warm seat, note who isn't coming, or tell you where someone sits."

_UNITS = [
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
]  # fmt: skip
_NUMBERS = {w: i for i, w in enumerate(_UNITS)}
_TENS = {w: i * 10 for i, w in enumerate(["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"], start=2)}
_FILLER = {"the", "my", "our", "please", "to", "at", "a", "an", "all", "of", "everyone", "in", "from", "guest", "guests", "members", "ji"}
_WARM = r"(?:warm|warmer) (?:seat|table|place)"
_COME = r"(?:coming|come|make it|attending|attend)"
_NOT = r"(?:is not|isn't|are not|aren't|can't|cannot|can not|won't|will not|not)"
_MUST_NOT = r"(?:should not|shouldn't|must not|mustn't|can't|cannot)"
_KIN = {"uncle", "aunt", "aunty", "auntie", "cousin", "friend", "brother", "sister"}
_NUMBERED = r"(?:table|number) (?:number )?[\w-]+"
_TABLE = rf"(?:the )?(?P<table>{_NUMBERED}|[\w' -]+ table)"


class Unclear(Exception):
    """What to ask the planner."""


def _digits(text: str) -> str:
    """"table twenty one" becomes "table 21"."""
    out: list[str] = []
    tens = None
    for word in text.split():
        if tens is not None:
            unit = _NUMBERS.get(word, 0)
            out.append(str(tens + unit if 0 < unit < 10 else tens))
            tens = None
            if 0 < unit < 10:
                continue
        if word in _TENS:
            tens = _TENS[word]
        else:
            out.append(str(_NUMBERS[word]) if word in _NUMBERS else word)
    if tens is not None:
        out.append(str(tens))
    return " ".join(out)


def _tidy(text: str) -> str:
    text = text.lower().replace("\u2019", "'").replace("twenty-", "twenty ").replace("thirty-", "thirty ")
    text = re.sub(r"[^\w' -]+", " ", text)
    text = re.sub(r"\b(can|could|would|will) you\b|\bplease\b|\bi want( you)? to\b|^(hey|ok|okay|so|and|now)\b", " ", text)
    return " ".join(text.split())


def _words(text: str) -> list[str]:
    text = re.sub(r"'s\b|'", "", text.lower().replace("\u2019", "'"))
    return [w for w in re.findall(r"\w+", text) if w not in _FILLER]


def _fits(asked: list[str], name: str) -> bool:
    """Every asked word starts a word of the name, so "dadi" finds "Dadiji"."""
    have = _words(name)
    return bool(asked) and all(any(h == w or (len(w) > 3 and h.startswith(w)) for h in have) for w in asked)


def _best(asked: list[str], items: list[dict]) -> list[dict]:
    hits = [i for i in items if _fits(asked, i["name"])]
    exact = [i for i in hits if set(_words(i["name"])) == set(asked)]
    whole = [i for i in hits if set(asked) <= set(_words(i["name"]))]
    return exact or whole or hits


def _tables_of(hall: Hall, item: dict) -> list[str]:
    """Where a guest or a family sits."""
    people = [item] if item["id"] in hall.guests else [hall.guests[g] for g in hall.family(item["id"])]
    return list(dict.fromkeys(g["tableId"] for g in people if g.get("tableId") in hall.tables))


def _which(hall: Hall, phrase: str, hits: list[dict]) -> Unclear:
    names = list(dict.fromkeys(h["name"] for h in hits))
    if len(names) == 1:
        seats = [hall.tables[t]["name"] for h in hits for t in _tables_of(hall, h)[:1]]
        if len(set(seats)) < 2:
            return Unclear(f"There are {len(hits)} entries called {names[0]}, and I can't tell them apart.")
        where = f"{', '.join(seats[:-1])} and {seats[-1]}" if len(seats) < 6 else "different tables"
        return Unclear(f"There is more than one {names[0]}, at {where}. Say which, like: the {names[0]} at {seats[0]}.")
    more = f", and {len(names) - 4} more" if len(names) > 4 else ""
    return Unclear(f"{phrase.strip().capitalize()} could be {', '.join(names[:4])}{more}. Say it again with the full name.")


def _one(hall: Hall, phrase: str) -> tuple[list[str], list[str]]:
    """Guest ids and party ids for one name, such as "Arjun Mehta" or "the Mehta family at table 7"."""
    parties, guests = list(hall.parties.values()), list(hall.guests.values())
    if m := re.fullmatch(rf"(.+?) (?:at|on|from) (?:the )?({_NUMBERED})", phrase.strip()):
        phrase, table = m[1], _table(hall, m[2])
        parties = [p for p in parties if table in _tables_of(hall, p)]
        guests = hall.at(table)
    asked = _words(phrase)
    # "my uncle Suresh" is on the list as Suresh, unless the list itself says uncle.
    listed = {w for i in (*parties, *guests) for w in _words(i["name"])}
    asked = [w for w in asked if w not in _KIN or w in listed]
    if "family" in asked:
        asked = [w for w in asked if w != "family"]
        hits = _best(asked, parties)
        if not hits:  # "my uncle Suresh's family": find the person, then their family
            homes = {g.get("partyId") for g in _best(asked, guests) if g.get("partyId") in hall.parties}
            hits = [hall.parties[p] for p in homes]
        if len(hits) == 1:
            return [], [hits[0]["id"]]
        if hits:
            raise _which(hall, phrase, hits)
        return [], []
    hits = _best(asked, guests)
    if len(hits) == 1:
        return [hits[0]["id"]], []
    if hits:
        raise _which(hall, phrase, hits)
    homes = _best(asked, parties)
    if len(homes) == 1:
        return [], [homes[0]["id"]]
    if homes:
        raise _which(hall, phrase, homes)
    return [], []


def _who(hall: Hall, phrase: str) -> tuple[list[str], list[str]]:
    guests, parties = _one(hall, phrase)
    if guests or parties:
        return guests, parties
    parts = [p for p in re.split(r"\band\b", phrase) if _words(p)]
    if len(parts) > 1:
        for part in parts:
            g, p = _one(hall, part)
            if not g and not p:
                raise Unclear(f"I can't find {part.strip()} on the guest list.")
            guests, parties = guests + g, parties + p
        return guests, parties
    raise Unclear(f"I can't find {phrase.strip()} on the guest list.")


def _table(hall: Hall, phrase: str) -> str:
    asked = re.sub(r"^(the )?(table|number) (number )?", "", phrase.strip())
    for t in hall.tables.values():
        name = t["name"].lower()
        if phrase.strip() in (name, t["id"].lower()) or asked in (name, t["id"].lower(), re.sub(r"^table ", "", name)):
            return t["id"]
    raise Unclear(f"There is no {phrase.strip() if 'table' in phrase else 'table ' + asked}.")


def _pair(guests: list[str], parties: list[str], prefix: str = "") -> dict:
    return {"otherGuestIds": guests, "otherPartyIds": parties} if prefix else {"guestIds": guests, "partyIds": parties}


def _change(hall: Hall, text: str) -> list[dict] | None:
    if text.startswith(("who ", "how ", "which ")):
        return None

    def who(phrase: str, other: str = "") -> dict:
        return _pair(*_who(hall, phrase), other)

    place = r"(?:seat|put|move|place|shift|sit)"
    if m := re.fullmatch(rf"(?:don't|do not|never) {place} (.+?) (?:with|next to|near|beside|at the same table as) (.+)", text):
        return [{"type": "keep_apart", **who(m[1]), **who(m[2], "other")}]
    if m := re.fullmatch(r"(?:keep|seat|put) (.+?) (?:away|apart|far|separate)(?: away)? from (.+)", text):
        return [{"type": "keep_apart", **who(m[1]), **who(m[2], "other")}]
    m = re.fullmatch(r"(?:keep|seat|put) (.+) and (.+?) (?:apart|separate|separately|at different tables)", text)
    m = m or re.fullmatch(rf"(.+) and (.+?) {_MUST_NOT} (?:sit|be) (?:together|at the same table|near each other)", text)
    if m:
        return [{"type": "keep_apart", **who(m[1]), **who(m[2], "other")}]
    if m := re.fullmatch(r"(.+ and .+?) can sit together(?: again)?", text):
        first, second = m[1].rsplit(" and ", 1)
        return [{"type": "keep_apart", "on": False, **who(first), **who(second, "other")}]
    if m := re.fullmatch(r"(keep|split|separate) (.*family(?: (?:at|on) table [\w-]+)?)(?: together| up)?", text):
        _, parties = _who(hall, m[2])
        return [{"type": "keep_family_together", "partyIds": parties, "on": m[1] == "keep"}]
    if m := re.fullmatch(rf"{place} (.+?) (?:somewhere warm|near (?:the |a )?(?:heater|fire|fireplace)|(?:at|in|on) a {_WARM})", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(rf"(?:give |find |get )?(.+?) (?:needs?|wants?|gets?|must have|should have)?\s*(?:a |to sit in a )?{_WARM}", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(r"(?:find |get )?(?:a )?warm (?:seat|table|place) for (.+)", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(r"(.+?) (?:needs?|uses?|is in|is using|will be in) (?:a )?(?:wheelchair|step-free table|step free table)", text):
        return [{"type": "need", "need": "wheelchair", **who(m[1])}]
    if m := re.fullmatch(rf"(.+?) {_NOT} {_COME}(?: anymore| any more)?", text):
        return [{"type": "attendance", "coming": False, **who(m[1])}]
    if m := re.fullmatch(rf"(.+?) (?:is|are|can|will|will be) {_COME}(?: after all| now)?", text):
        return [{"type": "attendance", "coming": True, **who(m[1])}]
    if m := re.fullmatch(r"(?:unpin|free|release) (.+)|let (.+?) (?:move|sit anywhere)", text):
        return [{"type": "unpin", **who(m[1] or m[2])}]
    m = re.fullmatch(rf"{place} (.+) (?:at|on|in|near|by|to|onto) {_TABLE}", text)
    m = m or re.fullmatch(rf"{place} (.+?) (?P<table>{_NUMBERED})", text)
    if m:
        return [{"type": "seat", "tableId": _table(hall, m["table"]), **who(m[1])}]
    if m := re.fullmatch(rf"{place} (.+?) (?:with|next to|near|beside|at the same table as) (.+)", text):
        people, host = who(m[1]), check(hall, [{"type": "unpin", **who(m[2])}])
        seats = {hall.guests[g].get("tableId") for a in host for g in a["guestIds"]} - {None}
        if len(seats) != 1:
            raise Unclear(f"{m[2].strip().capitalize()} sits at more than one table, or none yet. Say the table number instead.")
        return [{"type": "seat", "tableId": seats.pop(), **people}]
    return None


def _answer(hall: Hall, text: str) -> dict | None:
    asked = r"(?:where (?:is|are|does|do|will)|find|show(?: me)?|which table (?:is|are))"
    m = re.fullmatch(rf"{asked} (?!table\b)(.+?)(?: (?:sitting|sit|sits|seated|at|on))?", text)
    if m:
        guests, parties = _who(hall, m[1])
        people = [hall.guests[g] for a in check(hall, [{"type": "unpin", **_pair(guests, parties)}]) for g in a["guestIds"]]
        tables = list(dict.fromkeys(g["tableId"] for g in people if g.get("tableId") in hall.tables))
        name = hall.parties[parties[0]]["name"] if len(parties) == 1 and not guests else " and ".join(p["name"] for p in people[:3])
        if not tables:
            return {"reply": f"{name} has no seat in this plan.", "show": None}
        where = " and ".join(hall.tables[t]["name"] for t in tables[:4])
        single = {"guestId": people[0]["id"]} if len(people) == 1 else {"tableId": tables[0]}
        return {"reply": f"{name} {'are' if len(people) > 1 and not parties else 'is'} at {where}.", "show": check_show(hall, single)}
    if m := re.fullmatch(rf"(?:who (?:is|sits|are|all is)(?: sitting)? (?:at|on)|show(?: me)?|open) {_TABLE}", text):
        table = _table(hall, m["table"])
        names = [g["name"] for g in hall.at(table)]
        free = hall.seats_free(table)
        seats = f"{free} {'seat is' if free == 1 else 'seats are'} free"
        who = f"{', '.join(names)}. " if names else "Nobody yet. "
        return {"reply": f"{hall.tables[table]['name']}: {who}{seats.capitalize()}.", "show": {"tableId": table}}
    if re.search(r"\b(free|empty|left)\b", text) and "seat" in text:
        free = sum(hall.seats_free(t) for t in hall.tables)
        return {"reply": f"{free} seats are free.", "show": None}
    if re.fullmatch(r"how many (?:people|guests)(?: are)?(?: coming| seated| attending| there)?", text):
        seated = sum(1 for g in hall.guests.values() if g.get("tableId"))
        return {"reply": f"{seated} guests have a seat.", "show": None}
    return None


def read(message: str, hall: Hall) -> dict:
    text = _digits(_tidy(message))
    try:
        actions = check(hall, _change(hall, text))
        answer = None if actions else _answer(hall, text)
        if answer:
            return {"reply": answer["reply"], "actions": [], "show": answer["show"]}
    except Unclear as exc:
        return {"reply": str(exc), "actions": [], "show": None}
    return {"reply": "" if actions else HELP, "actions": actions, "show": None}
