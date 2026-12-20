"""Catch deploy-time mistakes before `sam deploy` does: broken handler paths,
ASL placeholders with no substitution, missing IAM for a state."""

import importlib
import re

import pytest

from asl_runner import load_definition
from cfn import load_template
from common import pricing


@pytest.fixture(scope="module")
def template():
    return load_template()


def _functions(template):
    return {k: v for k, v in template["Resources"].items() if v["Type"] == "AWS::Serverless::Function"}


def test_every_handler_is_importable(template):
    for name, fn in _functions(template).items():
        module, func = fn["Properties"]["Handler"].rsplit(".", 1)
        assert callable(getattr(importlib.import_module(module), func)), name


def test_runtime_is_python_313_arm(template):
    g = template["Globals"]["Function"]
    assert g["Runtime"] == "python3.13" and g["Architectures"] == ["arm64"]
    assert g["CodeUri"] == "../backend/src"


def _placeholders(obj, found):
    if isinstance(obj, dict):
        for v in obj.values():
            _placeholders(v, found)
    elif isinstance(obj, list):
        for v in obj:
            _placeholders(v, found)
    elif isinstance(obj, str):
        found.update(re.findall(r"\$\{(\w+)\}", obj))
    return found


def test_every_asl_placeholder_is_substituted_and_invokable(template):
    sm = template["Resources"]["SolveStateMachine"]["Properties"]
    subs = sm["DefinitionSubstitutions"]
    used = _placeholders(load_definition(), set())
    assert used == set(subs), f"ASL uses {used}, template substitutes {set(subs)}"
    invokable = {p["LambdaInvokePolicy"]["FunctionName"]["Ref"] for p in sm["Policies"] if "LambdaInvokePolicy" in p}
    for value in subs.values():
        fn_logical_id = value["Fn::GetAtt"].split(".")[0]
        assert fn_logical_id in invokable, f"state machine cannot invoke {fn_logical_id}"


def test_every_state_is_reachable_and_terminates():
    asl = load_definition()
    states = asl["States"]
    seen, stack = set(), [asl["StartAt"]]
    while stack:
        name = stack.pop()
        if name in seen:
            continue
        seen.add(name)
        st = states[name]
        nxt = [st.get("Next"), st.get("Default")] + [c["Next"] for c in st.get("Choices", [])] + [c["Next"] for c in st.get("Catch", [])]
        stack.extend(n for n in nxt if n)
        if not any(nxt):
            assert st.get("End") is True, f"{name} is a dead end"
    assert seen == set(states), f"unreachable: {set(states) - seen}"


def test_api_routes_match_the_contract(template):
    routes = set()
    for fn in _functions(template).values():
        for ev in (fn["Properties"].get("Events") or {}).values():
            routes.add((ev["Properties"]["Method"].upper(), ev["Properties"]["Path"]))
    assert routes == {
        ("POST", "/solve"),
        ("GET", "/plan/{jobId}"),
        ("GET", "/events/{eventId}/plan"),
        ("POST", "/events/{eventId}/rsvp"),
        ("POST", "/assistant"),
    }


def test_refine_lambda_outlives_the_largest_time_budget(template, schemas):
    longest = schemas["solve-request"]["$defs"]["options"]["properties"]["timeBudgetMs"]["maximum"] / 1000
    assert template["Resources"]["RefineFunction"]["Properties"]["Timeout"] > longest


def test_public_api_is_throttled_and_gateway_errors_carry_cors(template):
    api = template["Resources"]["SeatingApi"]["Properties"]
    assert api["MethodSettings"][0]["ThrottlingRateLimit"] > 0
    for kind in ("DEFAULT_4XX", "DEFAULT_5XX"):
        assert "Access-Control-Allow-Origin" in api["GatewayResponses"][kind]["ResponseParameters"]["Headers"]


def test_assistant_may_only_call_the_model_and_is_throttled_harder(template):
    fn = template["Resources"]["ApiAssistantFunction"]["Properties"]
    (statement,) = [s for p in fn["Policies"] for s in p["Statement"]]
    assert statement["Action"] == "bedrock:InvokeModel"
    assert fn["Environment"]["Variables"]["ASSISTANT_MODEL_ID"] == {"Ref": "AssistantModelId"}
    assert fn["Environment"]["Variables"]["ASSISTANT_BACKUP_MODEL_ID"] == {"Ref": "AssistantBackupModelId"}
    for name in ("AssistantModelId", "AssistantBackupModelId"):
        assert re.fullmatch(template["Parameters"][name]["AllowedPattern"], template["Parameters"][name]["Default"])
    everyone, assistant = template["Resources"]["SeatingApi"]["Properties"]["MethodSettings"]
    assert assistant["ResourcePath"] == "/~1assistant" and assistant["ThrottlingRateLimit"] < everyone["ThrottlingRateLimit"]


def test_plans_table_keys_match_repository(template):
    keys = template["Resources"]["PlansTable"]["Properties"]["KeySchema"]
    assert [(k["AttributeName"], k["KeyType"]) for k in keys] == [("eventId", "HASH"), ("version", "RANGE")]


def test_no_secrets_in_infra_or_source():
    from pathlib import Path

    root = Path(__file__).resolve().parents[3]
    pattern = re.compile(r"(AKIA[0-9A-Z]{16}|aws_secret_access_key\s*=|-----BEGIN [A-Z ]*PRIVATE KEY-----)")
    offenders = []
    for folder in ("infra", "backend/src", "backend/scripts", "frontend/src", "data"):
        base = root / folder
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if path.is_file() and path.suffix in {".py", ".yaml", ".yml", ".json", ".toml", ".ts", ".tsx", ".js", ".env"}:
                if pattern.search(path.read_text(encoding="utf-8", errors="ignore")):
                    offenders.append(str(path.relative_to(root)))
    assert offenders == []


def test_cost_estimate_uses_the_real_memory_sizes(template):
    default = template["Globals"]["Function"]["MemorySize"]
    size = {n: r["Properties"].get("MemorySize", default) for n, r in template["Resources"].items() if r["Type"] == "AWS::Serverless::Function"}
    assert size["RefineFunction"] == pricing.REFINE_MEMORY_MB
    assert {size[f"{n}Function"] for n in ("Validate", "Feasibility", "Seed", "Finalize")} == {pricing.DEFAULT_MEMORY_MB}
    assert {size[f"Api{n}Function"] for n in ("Solve", "Plan", "Latest", "Rsvp", "Assistant")} == {pricing.API_MEMORY_MB}
