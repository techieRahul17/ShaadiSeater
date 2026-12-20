"""Generate the shared demo datasets in data/seed/.

    python scripts/generate_seed.py

Deterministic (fixed RNG seed), so every teammate gets byte-identical files.

Outputs
  wedding_400.json   40 tables, 400 guests: the grandparents, two wheelchair
                     users and the two uncles who must sit apart are baked in.
  late_family.json   a family of six who RSVP late (for the re-solve demo).
  impossible.json    an unsatisfiable request (for the "catch the impossible" demo).
"""

from __future__ import annotations

import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "seed"

SURNAMES = [
    "Sharma", "Iyer", "Mehta", "Reddy", "Nair", "Gupta", "Kapoor", "Menon", "Joshi", "Patel",
    "Rao", "Banerjee", "Chatterjee", "Desai", "Pillai", "Kulkarni", "Malhotra", "Bose", "Shetty", "Verma",
    "Agarwal", "Saxena", "Pandey", "Mishra", "Khanna", "Bhat", "Hegde", "Naidu", "Ghosh", "Sinha",
]
FIRST = [
    "Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Krishna", "Ishaan", "Rohan",
    "Ananya", "Diya", "Saanvi", "Aadhya", "Myra", "Kiara", "Isha", "Priya", "Meera", "Kavya",
    "Rahul", "Neha", "Pooja", "Karan", "Simran", "Varun", "Tanvi", "Nikhil", "Riya", "Siddharth",
    "Lakshmi", "Gauri", "Dev", "Nisha", "Manav", "Shreya", "Kabir", "Aisha", "Yash", "Zara",
]
ELDER = ["Dadaji", "Dadiji", "Nanaji", "Naniji", "Bade Papa", "Badi Mummy", "Thatha", "Paati", "Ajoba", "Aaji"]


def make_tables() -> list[dict]:
    """5 rows x 8 columns. Row 0 is by the door (cold, draughty); row 4 is by the fireplace."""
    row_warmth = [2, 4, 6, 8, 10]
    tables = []
    n = 0
    for row in range(5):
        for col in range(8):
            n += 1
            warmth = row_warmth[row] - (1 if col in (0, 7) and row < 4 else 0)
            tables.append(
                {
                    "id": f"T{n:02d}",
                    "name": f"Table {n}",
                    "capacity": 10 if row % 2 == 0 else 12,
                    "warmth": max(0, warmth),
                    "accessible": col in (3, 4) or (row == 0 and col == 2),  # near the ramp and the centre aisle
                    "zone": "door" if row == 0 and col < 4 else ("fireplace" if row == 4 else ("stage" if row == 3 and col in (3, 4) else "hall")),
                    "x": 2.0 + col * 3.0,
                    "y": 2.0 + row * 3.0,
                }
            )
    return tables


def make_guests(rng: random.Random) -> tuple[list[dict], list[dict]]:
    parties: list[dict] = []
    guests: list[dict] = []
    gid = 0

    def add_guest(party_id: str | None, name: str, **flags) -> str:
        nonlocal gid
        gid += 1
        g = {
            "id": f"G{gid:04d}",
            "name": name,
            "partyId": party_id,
            "elderly": False,
            "wheelchair": False,
            "warmthPriority": False,
            "keepApart": [],
            "rsvp": "yes",
        }
        g.update(flags)
        guests.append(g)
        return g["id"]

    # --- The named cast from the demo script --------------------------------
    parties.append({"id": "P001", "name": "Sharma family (groom's grandparents)", "keepTogether": True})
    add_guest("P001", "Dadaji Ramprasad Sharma", elderly=True)
    add_guest("P001", "Dadiji Kamala Sharma", elderly=True, warmthPriority=True)
    add_guest("P001", "Vikram Sharma")
    add_guest("P001", "Sunita Sharma")

    parties.append({"id": "P002", "name": "Iyer family (bride's grandmother)", "keepTogether": True})
    add_guest("P002", "Nani Saraswathi Iyer", elderly=True, wheelchair=True)  # needs accessible AND warm
    add_guest("P002", "Lakshmi Iyer")
    add_guest("P002", "Venkat Iyer")

    parties.append({"id": "P003", "name": "Mehta family", "keepTogether": True})
    add_guest("P003", "Arjun Mehta", wheelchair=True)
    add_guest("P003", "Neha Mehta")

    parties.append({"id": "P004", "name": "Ramesh Chacha's family", "keepTogether": True})
    ramesh = add_guest("P004", "Ramesh Chacha")
    add_guest("P004", "Geeta Chachi")
    parties.append({"id": "P005", "name": "Suresh Mama's family", "keepTogether": True})
    suresh = add_guest("P005", "Suresh Mama")
    add_guest("P005", "Usha Mami")
    add_guest("P005", "Rohit (Suresh's son)")
    # Listed one way only, on purpose: the solver must treat it as mutual.
    guests[[g["id"] for g in guests].index(ramesh)]["keepApart"] = [suresh]

    # --- Everyone else ------------------------------------------------------
    pid = 5
    target = 400
    friend_groups = 0
    while gid < target:
        pid += 1
        party_id = f"P{pid:03d}"
        surname = SURNAMES[pid % len(SURNAMES)]
        if friend_groups < 3 and pid % 17 == 0:
            # College friends: a soft group (keepTogether false) the solver tries to keep together.
            friend_groups += 1
            size = 14
            parties.append({"id": party_id, "name": f"College friends #{friend_groups}", "keepTogether": False})
            for _ in range(min(size, target - gid)):
                add_guest(party_id, f"{rng.choice(FIRST)} {rng.choice(SURNAMES)}")
            continue
        size = min(rng.choice([2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 7, 8]), target - gid)
        parties.append({"id": party_id, "name": f"{surname} family", "keepTogether": True})
        elders = 0
        if size >= 4 and rng.random() < 0.45:
            elders = rng.choice([1, 2])
        used: set[str] = set()
        for i in range(size):
            if i < elders:
                first = rng.choice(ELDER)
                name = f"{first} {surname}"
                flags = {"elderly": True}
            else:
                first = rng.choice(FIRST)
                name = f"{first} {surname}"
                flags = {}
                if rng.random() < 0.03:
                    flags["warmthPriority"] = True  # e.g. pregnant, recovering from flu
            while name in used:
                name = f"{rng.choice(FIRST)} {surname}"
            used.add(name)
            add_guest(party_id, name, **flags)

    # --- RSVP noise: decliners, the undecided, and nameless +1s -------------
    pool = [g for g in guests if g["partyId"] not in {"P001", "P002", "P003", "P004", "P005"}]
    rng.shuffle(pool)
    for g in pool[:12]:
        g["rsvp"] = "no"
    for g in pool[12:30]:
        g["rsvp"] = "pending"
    plus_ones = [g for g in pool[30:] if not g["elderly"]][:6]
    for g in plus_ones:
        g["name"] = ""  # a +1 with no name: seated as a held seat
    return parties, guests


def choose_meals(guests: list[dict], parties: list[dict]) -> None:
    """Families mostly eat alike. Own random numbers, so adding meals changed nobody's name or seat."""
    rng = random.Random(7)
    families = {p["id"] for p in parties if p["keepTogether"]}
    style = {p["id"]: rng.choices(["veg", "jain", "nonveg"], [50, 12, 38])[0] for p in parties}
    style.update(P001="veg", P002="veg", P003="jain", P004="nonveg", P005="veg")
    for g in guests:
        meal = style[g["partyId"]] if g["partyId"] in families else rng.choices(["veg", "jain", "nonveg"], [45, 10, 45])[0]
        if meal == "nonveg" and (g["elderly"] or rng.random() < 0.25):
            meal = "veg"
        if g["rsvp"] == "yes" and g["name"]:  # nobody has asked the others yet
            g["meal"] = meal


def main() -> int:
    rng = random.Random(2026)
    tables = make_tables()
    parties, guests = make_guests(rng)
    choose_meals(guests, parties)
    wedding = {
        "contractVersion": "1.0",
        "eventId": "demo-wedding",
        "mode": "full",
        "baseVersion": 0,
        "tables": tables,
        "parties": parties,
        "guests": guests,
        "options": {"tries": 4, "seed": 42, "iterations": 60000, "timeBudgetMs": 8000, "maxChurn": 12},
    }

    late_party = {"id": "P900", "name": "Kapoor family (late RSVP)", "keepTogether": True}
    late_guests = [
        {"id": "G9001", "name": "Naniji Pushpa Kapoor", "partyId": "P900", "elderly": True, "rsvp": "yes"},
        {"id": "G9002", "name": "Rajiv Kapoor", "partyId": "P900", "rsvp": "yes"},
        {"id": "G9003", "name": "Anjali Kapoor", "partyId": "P900", "rsvp": "yes"},
        {"id": "G9004", "name": "Kabir Kapoor", "partyId": "P900", "rsvp": "yes"},
        {"id": "G9005", "name": "Myra Kapoor", "partyId": "P900", "rsvp": "yes"},
        {"id": "G9006", "name": "Dev Kapoor", "partyId": "P900", "rsvp": "yes"},
    ]
    for g, meal in zip(late_guests, ["veg", "nonveg", "veg", "nonveg", "nonveg", "veg"], strict=True):
        g["meal"] = meal
    late = {"parties": [late_party], "guests": late_guests}

    impossible = json.loads(json.dumps(wedding))
    impossible["eventId"] = "demo-impossible"
    # The two uncles are now in one keep-together family: a contradiction.
    for g in impossible["guests"]:
        if g["partyId"] == "P005":
            g["partyId"] = "P004"
    impossible["parties"] = [p for p in impossible["parties"] if p["id"] != "P005"]
    # And 60 walk-ins push the hall over capacity.
    for i in range(60):
        impossible["guests"].append({"id": f"W{i + 1:03d}", "name": f"Walk-in {i + 1}", "partyId": None, "rsvp": "yes"})

    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in (("wedding_400.json", wedding), ("late_family.json", late), ("impossible.json", impossible)):
        path = OUT / name
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
        print(f"wrote {path.relative_to(ROOT)}")
    attending = sum(1 for g in guests if g["rsvp"] != "no")
    seats = sum(t["capacity"] for t in tables)
    print(f"{len(tables)} tables, {seats} seats, {len(guests)} guests ({attending} attending)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
