"""Reads everyday commands and questions, with no model and no outside service.

It answers whenever Bedrock isn't connected. It knows the sentences planners use and matches names word by word. It never guesses: if a name fits
several people it asks, and if it doesn't know the sentence it says what it does know.
"""

from __future__ import annotations

import re
from difflib import get_close_matches

from .hall import MAX_NEW_GUESTS, Hall, check, check_show

HELP = (
    "I can seat or swap people, keep them apart, find a warm seat, add guests, note who isn't coming, "
    "count meals and tell you where someone sits. Try: seat someone at table 10."
)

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
_FIRE = r"(?:the |a )?(?:heater|heating|fire|fireplace)"
_SPLIT_UP = (
    r"(?:are fighting|fight|had a fight|have fought|hate each other|are not on good terms|(?:are not|aren't) talking|"
    r"(?:don't|do not|can't|cannot) (?:get along|stand each other|like each other))"
)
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
    text = re.sub(r"\b(can|could|would|will) you\b|\bplease\b|\bi (want|need)( you)? to\b|\b(let's|just|i think|thanks|thank you)\b", " ", text)
    text = re.sub(r"\bover (?=to\b)", "", text.strip())
    text = re.sub(r"^((hey|hi|hello|ok|okay|so|and|now)\b\s*)+", "", text.strip())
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


def _missing(hall: Hall, phrase: str) -> Unclear:
    """Nobody has this name. A slip of one letter gets a suggestion, never a guess."""
    names = {" ".join(_words(i["name"])): i["name"] for i in (*hall.parties.values(), *hall.guests.values())}
    near = get_close_matches(" ".join(_words(phrase)), names, n=1, cutoff=0.8)
    return Unclear(f"I can't find {phrase.strip()} on the guest list." + (f" Did you mean {names[near[0]]}?" if near else ""))


def _who(hall: Hall, phrase: str) -> tuple[list[str], list[str]]:
    guests, parties = _one(hall, phrase)
    if guests or parties:
        return guests, parties
    parts = [p for p in re.split(r"\band\b", phrase) if _words(p)]
    if len(parts) > 1:
        for part in parts:
            g, p = _one(hall, part)
            if not g and not p:
                raise _missing(hall, part)
            guests, parties = guests + g, parties + p
        return guests, parties
    raise _missing(hall, phrase)


def _people(hall: Hall, phrase: str) -> list[dict]:
    """The guests a phrase means, with families as their members."""
    return [hall.guests[g] for a in check(hall, [{"type": "unpin", **_pair(*_who(hall, phrase))}]) for g in a["guestIds"]]


def _seat_of(hall: Hall, phrase: str) -> str:
    """The one table these people share."""
    seats = {g.get("tableId") for g in _people(hall, phrase)} - {None}
    if len(seats) != 1:
        raise Unclear(f"{phrase.strip().capitalize()} sits at more than one table, or none yet. Say the table number instead.")
    return seats.pop()


def _home(hall: Hall, phrase: str) -> str:
    """The name of the family that new guests join: one on the list, or a new one."""
    guests, parties = _one(hall, phrase)
    home = parties[0] if parties else hall.guests[guests[0]].get("partyId") if guests else None
    if home in hall.parties:
        return hall.parties[home]["name"]
    near = _missing(hall, phrase)
    if "Did you mean" in str(near):
        raise near
    name = re.sub(r"^(the|a|my|our) ", "", phrase.strip()).title().replace("'S", "'s").replace("Family", "family")
    return name if "family" in name else f"{name} family"


def _add(hall: Hall, text: str) -> list[dict] | None:
    if m := re.fullmatch(rf"add (.+) (?:to|at|on) {_TABLE}", text):
        return [{"type": "seat", "tableId": _table(hall, m["table"]), **_pair(*_who(hall, m[1]))}]
    if m := re.fullmatch(r"add (\d+) (?:more |new |extra )?(?:guests?|people|persons?|members?|seats?) (?:to|for|from|in|with) (.+)", text):
        count, home = int(m[1]), _home(hall, m[2])
        if not 0 < count <= MAX_NEW_GUESTS:
            raise Unclear(f"I can add up to {MAX_NEW_GUESTS} guests at a time.")
        return [{"type": "add_guests", "family": home, "names": [f"Guest {n} of {home}" for n in range(1, count + 1)]}]
    if m := re.fullmatch(r"add (\D+) (?:to|from|in) (.*family)", text):
        names = [n.strip().title() for n in re.split(r"\band\b", m[1]) if n.strip()]
        return [{"type": "add_guests", "family": _home(hall, m[2]), "names": names}]
    return None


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
    if text.startswith(("who ", "how ", "which ", "what ", "where ", "is ", "are ", "has ", "have ", "did ", "does ")):
        return None
    if text.startswith("add "):
        return _add(hall, text)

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
    if m := re.fullmatch(rf"(.+) and (.+?) {_SPLIT_UP}", text):
        return [{"type": "keep_apart", **who(m[1]), **who(m[2], "other")}]
    if m := re.fullmatch(r"(?:swap|exchange|switch) (.+) (?:and|with) (.+)", text):
        one, two = _seat_of(hall, m[1]), _seat_of(hall, m[2])
        if one == two:
            raise Unclear(f"They already share {hall.tables[one]['name']}.")
        return [{"type": "seat", "tableId": two, **who(m[1])}, {"type": "seat", "tableId": one, **who(m[2])}]
    if m := re.fullmatch(r"(.+ and .+?) can sit together(?: again)?", text):
        first, second = m[1].rsplit(" and ", 1)
        return [{"type": "keep_apart", "on": False, **who(first), **who(second, "other")}]
    if m := re.fullmatch(r"(keep|split|separate) (.*family(?: (?:at|on) table [\w-]+)?)(?: together| up)?", text):
        _, parties = _who(hall, m[2])
        return [{"type": "keep_family_together", "partyIds": parties, "on": m[1] == "keep"}]
    by_fire = rf"(?:near|nearer|close|closer|next|by)(?: to)? {_FIRE}"
    warm = rf"(?:somewhere warm(?:er)?|{by_fire}|(?:at|in|on|to) a {_WARM}|away from the (?:door|entrance|cold))"
    if m := re.fullmatch(rf"(?:{place}|keep) (.+?) (?:{warm}|warm)", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(r"(.+?) (?:is|are|feels?|gets?|is feeling|are feeling|is getting)(?: too| very| always| so)? cold(?: easily)?", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(rf"(?:give |find |get )?(.+?) (?:needs?|wants?|gets?|must have|should have)?\s*(?:a |to sit in a )?{_WARM}", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(r"(?:find |get )?(?:a )?warm (?:seat|table|place) for (.+)", text):
        return [{"type": "need", "need": "warm", **who(m[1])}]
    if m := re.fullmatch(r"(.+?) (?:needs?|uses?|is in|is using|will be in) (?:a )?(?:wheelchair|step-free table|step free table)", text):
        return [{"type": "need", "need": "wheelchair", **who(m[1])}]
    if m := re.fullmatch(r"(.+?) (?:can't|cannot) (?:walk|climb)(?: .+)?", text):
        return [{"type": "need", "need": "wheelchair", **who(m[1])}]
    if m := re.fullmatch(r"(.+?) (?:has |have )?(?:cancell?ed|dropped out|backed out)|remove (.+) from the (?:guest )?list", text):
        return [{"type": "attendance", "coming": False, **who(m[1] or m[2])}]
    if m := re.fullmatch(rf"(.+?) {_NOT} (?:be )?(?:able to )?{_COME}(?: anymore| any more)?", text):
        return [{"type": "attendance", "coming": False, **who(m[1])}]
    if m := re.fullmatch(rf"(.+?) (?:is|are|can|will|will be) {_COME}(?: after all| now)?", text):
        return [{"type": "attendance", "coming": True, **who(m[1])}]
    if m := re.fullmatch(r"(?:unpin|free|release) (.+)|let (.+?) (?:move|sit anywhere)", text):
        return [{"type": "unpin", **who(m[1] or m[2])}]
    m = re.fullmatch(rf"{place} (.+) (?:at|on|in|near|by|to|onto) {_TABLE}", text)
    m = m or re.fullmatch(rf"{place} (.+?) (?P<table>{_NUMBERED})", text)
    if m:
        return [{"type": "seat", "tableId": _table(hall, m["table"]), **who(m[1])}]
    if m := re.fullmatch(rf"{place} (.+?) to (\d+)", text):
        return [{"type": "seat", "tableId": _table(hall, m[2]), **who(m[1])}]
    beside = r"(?:with|next to|near|beside|at the same table as)"
    if m := re.fullmatch(rf"{place} (.+?) {beside} (.+)", text):
        return [{"type": "seat", "tableId": _seat_of(hall, m[2]), **who(m[1])}]
    # "Ramesh should sit at table 10", "can Ramesh sit with Suresh", "Ramesh to table 10"
    modal = r"(?:can|should|must|will|has to|have to|wants? to|needs? to|would like to)"
    wish = rf"(?:can |could )?(.+?)(?: {modal})? (?:be|go|sit|move|be seated|sits|goes)"
    if m := re.fullmatch(rf"{wish} {beside} (.+)", text):
        return [{"type": "seat", "tableId": _seat_of(hall, m[2]), **who(m[1])}]
    if m := re.fullmatch(rf"{wish} (?:at|on|to|near|by) {_TABLE}", text) or re.fullmatch(rf"(.+?) (?:to|at) (?P<table>{_NUMBERED})", text):
        return [{"type": "seat", "tableId": _table(hall, m["table"]), **who(m[1])}]
    return None


_DIETS = {"v": ("eats Veg", "veg"), "j": ("eats Jain", "Jain"), "n": ("eats Non-veg", "non-veg")}


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _some(names: list[str]) -> str:
    return ", ".join(names[:5]) + (f" and {len(names) - 5} more" if len(names) > 5 else "")


def _facts(hall: Hall, text: str) -> dict | None:
    """Counts over the whole list: meals, replies and tables with room."""
    here = re.search(rf" (?:at|on|for) {_TABLE}$", text)
    table = _table(hall, here["table"]) if here and re.search(r"\d|head", here["table"]) else None
    people = hall.at(table) if table else [g for g in hall.guests.values() if g.get("rsvp") != "no"]
    place = f" at {hall.tables[table]['name']}" if table else ""
    show = {"tableId": table} if table else None
    if m := re.search(r"\bhow many (?:guests |people |of them )?(?:eat |want |are |need )?(non[- ]?veg\w*|veg\w*|jain)", text):
        need, label = _DIETS[m[1][0]]
        n = sum(1 for g in people if need in (g.get("needs") or []))
        return {"reply": f"{_count(n, 'guest', 'guests')}{place} {'wants' if n == 1 else 'want'} the {label} meal.", "show": show}
    silent = r"(?:hasn't|haven't|has not|have not|did not|didn't) (?:repl(?:y|ied)|answer(?:ed)?|respond(?:ed)?)"
    if re.fullmatch(rf"(?:who|how many(?: people| guests)?) {silent}(?: yet)?", text):
        waiting = [g["name"] for g in hall.guests.values() if g.get("rsvp") not in ("yes", "no")]
        if not waiting:
            return {"reply": "Everyone has replied.", "show": None}
        return {"reply": f"{_count(len(waiting), 'guest has', 'guests have')} not replied yet: {_some(waiting)}.", "show": None}
    if re.match(r"(?:which|what|any) tables? ", text) and re.search(r"\b(free|empty|space|room|seats?)\b", text):
        wanted = max(1, int(m[0])) if (m := re.search(r"\d+", text)) else 1
        roomy = sorted((t for t in hall.tables if hall.seats_free(t) >= wanted), key=lambda t: -hall.seats_free(t))
        if not roomy:
            return {"reply": f"No table has {_count(wanted, 'free seat', 'free seats')}.", "show": None}
        listed = [f"{hall.tables[t]['name']} has {hall.seats_free(t)}" for t in roomy]
        return {"reply": f"{_count(len(roomy), 'table has', 'tables have')} room. Free seats: {_some(listed)}.", "show": {"tableId": roomy[0]}}
    return None


def _answer(hall: Hall, text: str) -> dict | None:
    if facts := _facts(hall, text):
        return facts
    if m := re.fullmatch(r"who(?: else)? (?:is|are|sits)(?: sitting| seated)? (?:with|next to|beside|near) (.+)", text):
        people = _people(hall, m[1])
        table = _seat_of(hall, m[1])
        others = [g["name"] for g in hall.at(table) if g not in people]
        return {"reply": f"At {hall.tables[table]['name']}: {', '.join(others) or 'nobody else yet'}.", "show": {"tableId": table}}
    if m := re.fullmatch(r"(?:is|are) (.+?) (?:coming|attending)|(?:has|have|did) (.+?) (?:repl(?:y|ied)|answer(?:ed)?)(?: yet)?", text):
        people = _people(hall, m[1] or m[2])
        words = {"yes": "coming", "no": "not coming"}
        parts = [f"{g['name']} {'is ' + words[g['rsvp']] if g.get('rsvp') in words else 'has not replied yet'}" for g in people[:6]]
        return {"reply": f"{', '.join(parts)}.", "show": check_show(hall, {"guestId": people[0]["id"]}) if len(people) == 1 else None}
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
