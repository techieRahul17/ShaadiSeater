import json

import pytest

from assistant import basic, understand
from assistant.hall import MAX_PEOPLE, check, parse
from handlers import api

BODY = {
    "message": "Seat Ramesh Chacha's family at table 10",
    "tables": [
        {"id": "T10", "name": "Table 10", "capacity": 10, "warmth": 4},
        {"id": "T21", "name": "Table 21", "capacity": 10, "warmth": 9, "zone": "fireplace"},
        {"id": "HT", "name": "Head table", "capacity": 4, "warmth": 5},
    ],
    "parties": [
        {"id": "P1", "name": "Ramesh Chacha's family", "keepTogether": True},
        {"id": "P2", "name": "Mehta family"},
        {"id": "P3", "name": "Mehta family"},
    ],
    "guests": [
        {"id": "G1", "name": "Ramesh Chacha", "partyId": "P1", "tableId": "T21", "rsvp": "yes", "needs": ["eats Veg"]},
        {"id": "G2", "name": "Geeta Chachi", "partyId": "P1", "tableId": "T21", "rsvp": "yes", "needs": ["eats Veg"]},
        {"id": "G3", "name": "Arjun Mehta", "partyId": "P2", "tableId": "T10", "rsvp": "yes", "needs": ["wheelchair", "eats Jain"]},
        {"id": "G4", "name": "Neha Mehta", "partyId": "P3", "tableId": "T21", "rsvp": "pending"},
        {"id": "G5", "name": "Dadiji Kamala Sharma", "tableId": "T10", "rsvp": "yes", "apartFrom": ["G1"]},
        {"id": "G6", "name": "Suresh Iyer", "tableId": None, "rsvp": "no"},
    ],
}


def hall():
    return parse(BODY)[2]


def said(text):
    return basic.read(text, hall())


# ---- the simple reader ------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "action"),
    [
        ("Seat Ramesh Chacha's family at table 10.", {"type": "seat", "guestIds": ["G1", "G2"], "tableId": "T10"}),
        ("Please move my uncle Suresh to table number twenty one", {"type": "seat", "guestIds": ["G6"], "tableId": "T21"}),
        ("put Geeta Chachi and Neha Mehta on the head table", {"type": "seat", "guestIds": ["G2", "G4"], "tableId": "HT"}),
        ("Move the Mehta family from table 21 to table ten", {"type": "seat", "guestIds": ["G4"], "tableId": "T10"}),
        ("Seat Arjun Mehta with Neha Mehta", {"type": "seat", "guestIds": ["G3"], "tableId": "T21"}),
        ("Keep Ramesh Chacha and Suresh Iyer apart", {"type": "keep_apart", "guestIds": ["G1"], "otherIds": ["G6"], "on": True}),
        ("Don't seat Arjun Mehta next to Neha Mehta", {"type": "keep_apart", "guestIds": ["G3"], "otherIds": ["G4"], "on": True}),
        ("Arjun Mehta and Neha Mehta can sit together again", {"type": "keep_apart", "guestIds": ["G3"], "otherIds": ["G4"], "on": False}),
        ("Dadi needs a warm seat", {"type": "need", "guestIds": ["G5"], "need": "warm", "on": True}),
        ("Seat Dadiji near the heater", {"type": "need", "guestIds": ["G5"], "need": "warm", "on": True}),
        ("Neha Mehta uses a wheelchair", {"type": "need", "guestIds": ["G4"], "need": "wheelchair", "on": True}),
        ("Arjun Mehta can't come", {"type": "attendance", "guestIds": ["G3"], "coming": False}),
        ("Suresh is coming after all", {"type": "attendance", "guestIds": ["G6"], "coming": True}),
        ("Split Ramesh Chacha's family", {"type": "keep_family_together", "partyId": "P1", "on": False}),
        ("Could you shift Dadi over to ten please", {"type": "seat", "guestIds": ["G5"], "tableId": "T10"}),
        ("Can Ramesh Chacha's family sit at table 10?", {"type": "seat", "guestIds": ["G1", "G2"], "tableId": "T10"}),
        ("Ramesh Chacha should sit with Arjun Mehta", {"type": "seat", "guestIds": ["G1"], "tableId": "T10"}),
        ("Neha Mehta to table 10", {"type": "seat", "guestIds": ["G4"], "tableId": "T10"}),
        ("Ramesh Chacha and Suresh Iyer are not talking", {"type": "keep_apart", "guestIds": ["G1"], "otherIds": ["G6"], "on": True}),
        ("Dadi is feeling cold", {"type": "need", "guestIds": ["G5"], "need": "warm", "on": True}),
        ("Move Dadi closer to the fireplace", {"type": "need", "guestIds": ["G5"], "need": "warm", "on": True}),
        ("Geeta Chachi can't climb steps", {"type": "need", "guestIds": ["G2"], "need": "wheelchair", "on": True}),
        ("Ramesh Chacha's family has cancelled", {"type": "attendance", "guestIds": ["G1", "G2"], "coming": False}),
        ("Arjun Mehta won't be able to make it", {"type": "attendance", "guestIds": ["G3"], "coming": False}),
        ("Add Rohan and Tara Rao to Ramesh Chacha's family", {"type": "add_guests", "family": "Ramesh Chacha's family", "names": ["Rohan", "Tara Rao"]}),
        ("Add two guests from the Verma family", {"type": "add_guests", "family": "Verma family", "names": ["Guest 1 of Verma family", "Guest 2 of Verma family"]}),
        ("Let Ramesh Chacha sit anywhere", {"type": "unpin", "guestIds": ["G1"]}),
    ],
)
def test_everyday_commands(text, action):
    assert said(text) == {"reply": "", "actions": [action], "show": None}


def test_two_people_can_swap_tables():
    assert said("Swap Ramesh Chacha and Arjun Mehta")["actions"] == [
        {"type": "seat", "guestIds": ["G1"], "tableId": "T10"},
        {"type": "seat", "guestIds": ["G3"], "tableId": "T21"},
    ]


@pytest.mark.parametrize("text", ["Remove Ramesh Chacha from table 21", "Dadi should not sit at table 21", "Don't move Dadi to table 21", "Is Dadi at table 21?"])
def test_sentences_it_must_not_get_backwards(text):
    assert said(text)["actions"] == []


@pytest.mark.parametrize(
    ("text", "reply", "show"),
    [
        ("How many Jain meals do we need?", "1 guest wants the Jain meal.", None),
        ("How many vegetarians at table 21?", "2 guests at Table 21 want the veg meal.", {"tableId": "T21"}),
        ("Who hasn't replied yet?", "1 guest has not replied yet: Neha Mehta.", None),
        ("Which tables have free seats?", "3 tables have room. Free seats: Table 10 has 8, Table 21 has 7, Head table has 4.", {"tableId": "T10"}),
        ("Which table has 9 free seats?", "No table has 9 free seats.", None),
        ("Who is sitting with Neha Mehta?", "At Table 21: Ramesh Chacha, Geeta Chachi.", {"tableId": "T21"}),
        ("Is Suresh coming?", "Suresh Iyer is not coming.", None),
        ("Where is Dadi?", "Dadiji Kamala Sharma is at Table 10.", {"tableId": "T10", "guestId": "G5"}),
        ("Who is at table 10?", "Table 10: Arjun Mehta, Dadiji Kamala Sharma. 8 seats are free.", {"tableId": "T10"}),
        ("How many seats are free?", "19 seats are free.", None),
        ("Where is Suresh?", "Suresh Iyer has no seat in this plan.", None),
    ],
)
def test_questions_change_nothing(text, reply, show):
    assert said(text) == {"reply": reply, "actions": [], "show": show}


@pytest.mark.parametrize(
    ("text", "part"),
    [
        ("Seat Mehta at table 10", "Arjun Mehta, Neha Mehta"),
        ("The Mehta family is not coming", "at Table 10 and Table 21"),
        ("Seat Vikram at table 10", "can't find vikram"),
        ("Seat Arjun Mehta at table 99", "no table 99"),
        ("Seat Ramesh Chaacha at table 10", "Did you mean Ramesh Chacha?"),
        ("Add Rohan to the Mehta family", "at Table 10 and Table 21"),
        ("Sing me a song", basic.HELP),
    ],
)
def test_it_asks_instead_of_guessing(text, part):
    out = said(text)
    assert part in out["reply"] and out["actions"] == []


# ---- what is let through ----------------------------------------------------


def test_only_real_people_and_tables_get_through():
    raw = [
        {"type": "seat", "guestIds": ["G1", "nobody"], "tableId": "T10"},
        {"type": "seat", "guestIds": ["G1"], "tableId": "T99"},
        {"type": "seat", "guestIds": [], "tableId": "T10"},
        {"type": "delete_everything", "guestIds": ["G1"]},
        {"type": "need", "guestIds": ["G1"], "need": "gold"},
        {"type": "attendance", "guestIds": ["G1"], "coming": "no"},
        {"type": "add_guests", "family": "Verma\nfamily", "names": ["Ravi  Verma", " ", 7]},
        "seat",
    ]
    assert check(hall(), raw) == [
        {"type": "seat", "guestIds": ["G1"], "tableId": "T10"},
        {"type": "add_guests", "family": "Verma family", "names": ["Ravi Verma"]},
    ]
    assert check(hall(), "seat") == []


def test_one_sentence_cannot_empty_the_hall():
    big = {**BODY, "guests": [{"id": f"G{i}", "name": f"Guest {i}"} for i in range(MAX_PEOPLE + 1)]}
    everyone = [g["id"] for g in big["guests"]]
    assert check(parse(big)[2], [{"type": "attendance", "guestIds": everyone, "coming": False}]) == []


@pytest.mark.parametrize("change", [{"message": " "}, {"message": "x" * 501}, {"guests": "all"}, {"tables": [{"name": "no id"}]}])
def test_unusable_requests_are_refused(change):
    out = api.assistant_handler({"body": json.dumps({**BODY, **change})})
    assert out["statusCode"] == 400


# ---- Bedrock ----------------------------------------------------------------


class Model:
    """Answers like the Converse API and remembers what it was sent."""

    def __init__(self, *content, stop="end_turn", error=None):
        self.content, self.stop, self.error, self.sent, self.asked = list(content), stop, error, None, []

    def converse(self, **kwargs):
        self.sent = kwargs
        self.asked.append(kwargs["modelId"])
        if self.error and (not isinstance(self.error, dict) or kwargs["modelId"] in self.error):
            raise self.error[kwargs["modelId"]] if isinstance(self.error, dict) else self.error
        return {"stopReason": self.stop, "output": {"message": {"role": "assistant", "content": self.content}}, "usage": {"inputTokens": 1}}


def tool(name, given):
    return {"toolUse": {"toolUseId": "t1", "name": name, "input": given}}


@pytest.fixture(autouse=True)
def model_id(monkeypatch):
    monkeypatch.setenv("ASSISTANT_MODEL_ID", "global.anthropic.test")


def test_bedrock_changes_are_checked_and_its_words_are_not_used():
    actions = [{"type": "seat", "partyIds": ["P1"], "tableId": "T10"}]
    thinking = {"reasoningContent": {"reasoningText": {"text": "", "signature": "s"}}}
    model = Model(thinking, {"text": "Done!"}, tool("change_seating", {"actions": actions}), stop="tool_use")
    assert understand(BODY, model) == {
        "reply": "",
        "actions": [{"type": "seat", "guestIds": ["G1", "G2"], "tableId": "T10"}],
        "show": None,
        "engine": "bedrock",
        "model": "global.anthropic.test",
    }


def test_bedrock_answers_can_point_at_the_plan():
    model = Model({"text": "Dadi is at Table 10."}, tool("show_on_plan", {"guestId": "G5"}), stop="tool_use")
    out = understand(BODY, model)
    assert out["reply"] == "Dadi is at Table 10." and out["show"] == {"tableId": "T10", "guestId": "G5"}


def test_half_understood_changes_are_not_made():
    actions = [{"type": "seat", "guestIds": ["G1"], "tableId": "T10"}, {"type": "seat", "guestIds": ["G77"], "tableId": "T10"}]
    out = understand(BODY, Model(tool("change_seating", {"actions": actions}), stop="tool_use"))
    assert out["actions"] == [] and "couldn't match" in out["reply"]


def test_the_request_is_valid_for_converse():
    """boto3 checks the shape before it sends anything, so a typo shows up here and not in Lambda."""
    import boto3
    from botocore.stub import Stubber

    client = boto3.client("bedrock-runtime", region_name="ap-south-1", aws_access_key_id="x", aws_secret_access_key="x")
    answer = {
        "output": {"message": {"role": "assistant", "content": [{"text": "Hello."}]}},
        "stopReason": "end_turn",
        "usage": {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2},
        "metrics": {"latencyMs": 1},
    }
    with Stubber(client) as stub:
        stub.add_response("converse", answer)
        assert understand(BODY, client)["reply"] == "Hello."


def test_turns_alternate_and_the_hall_is_cached_first():
    history = [{"role": "assistant", "text": "Which Mehta?"}, {"role": "user", "text": "a"}, {"role": "user", "text": "b"}, {"role": "system", "text": "x"}]
    model = Model({"text": "ok"})
    understand({**BODY, "history": history}, model)
    sent = model.sent["messages"]
    assert [m["role"] for m in sent] == ["user", "assistant", "user"]
    assert "G5|Dadiji Kamala Sharma||T10|apart from G1" in sent[0]["content"][0]["text"]
    assert sent[0]["content"][1] == {"cachePoint": {"type": "default"}}
    assert [c["text"] for c in sent[2]["content"]] == ["a", "b", BODY["message"]]
    assert "toolChoice" not in model.sent["toolConfig"]  # forcing a tool is refused by newer models


@pytest.mark.parametrize(
    "model",
    [Model(error=RuntimeError("AccessDenied")), Model({"text": "cut"}, stop="max_tokens"), Model(stop="refusal"), Model()],
)
def test_the_simple_reader_steps_in_when_bedrock_cannot_answer(model):
    out = understand(BODY, model)
    assert out["engine"] == "basic" and out["actions"][0]["tableId"] == "T10"


def denied(message="Account 123456789012 has no subscription"):
    from botocore.exceptions import ClientError

    return ClientError({"Error": {"Code": "AccessDeniedException", "Message": message}}, "Converse")


def test_the_backup_model_answers_when_the_first_is_refused(monkeypatch):
    monkeypatch.setenv("ASSISTANT_BACKUP_MODEL_ID", "global.amazon.test")
    model = Model({"text": "<thinking>hm</thinking> Hello."}, error={"global.anthropic.test": denied()})
    out = understand(BODY, model)
    assert out["engine"] == "bedrock" and out["model"] == "global.amazon.test" and out["reply"] == "Hello."
    assert model.asked == ["global.anthropic.test", "global.amazon.test"]
    # These two are Claude's own; other models refuse them.
    assert "additionalModelRequestFields" not in model.sent and "cachePoint" not in str(model.sent["messages"])


def test_the_reason_is_reported_without_account_details(monkeypatch):
    monkeypatch.setenv("ASSISTANT_BACKUP_MODEL_ID", "global.amazon.test")
    out = understand(BODY, Model(error=denied()))
    assert out["tried"] == [{"model": m, "error": "AccessDeniedException"} for m in ("global.anthropic.test", "global.amazon.test")]
    assert "123456789012" not in json.dumps(out)


def test_two_slow_models_still_fit_in_one_request():
    from assistant import bedrock

    assert 2 * (bedrock.READ_TIMEOUT_S + 1) < 29


def test_without_a_model_the_handler_still_answers(monkeypatch):
    monkeypatch.delenv("ASSISTANT_MODEL_ID")
    out = api.assistant_handler({"body": json.dumps(BODY)})
    assert out["statusCode"] == 200 and json.loads(out["body"])["engine"] == "basic"


def test_replies_the_page_builds_on():
    """The page turns these replies into a conversation (frontend/src/lib/conversation.ts), so their wording is fixed."""
    people = [("A", "Rahul Kapoor", "T1"), ("B", "Rahul Kapoor", "T2"), ("C", "Rahul Ghosh", "T1")]
    body = {
        "tables": [{"id": "T1", "name": "Table 1", "capacity": 4}, {"id": "T2", "name": "Table 2", "capacity": 4}],
        "guests": [{"id": i, "name": n, "tableId": t} for i, n, t in people],
    }

    def reply(message: str) -> str:
        return basic.read(message, parse({**body, "message": message})[2])["reply"]

    assert reply("move rahul to table 2") == "Rahul could be Rahul Kapoor, Rahul Ghosh. Say it again with the full name."
    assert reply("move rahul kapoor to table 2").startswith("There is more than one Rahul Kapoor, at Table 1 and Table 2.")
    assert reply("move rahul gosh to table 2") == "I can't find rahul gosh on the guest list. Did you mean Rahul Ghosh?"
    assert reply("move zzz to table 2") == "I can't find zzz on the guest list."
    assert reply("move rahul ghosh to table 9") == "There is no table 9."
    assert reply("hmm").startswith("I can seat or swap people")
