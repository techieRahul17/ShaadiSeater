"""The AWS layer against moto (no real account needed): DynamoDB repo, API Lambdas,
and the real state machine definition driving the real workflow Lambdas."""

import json

import boto3
import jsonschema
import pytest
from moto import mock_aws

from asl_runner import load_definition, run
from cfn import load_template
from common.plans_repo import DynamoPlanRepository
from seating.steps import VersionConflict

REGION = "ap-south-1"
TABLE = "test-plans"


@pytest.fixture
def aws(monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)
    monkeypatch.setenv("PLANS_TABLE", TABLE)
    with mock_aws():
        props = load_template()["Resources"]["PlansTable"]["Properties"]
        boto3.client("dynamodb", region_name=REGION).create_table(
            TableName=TABLE,
            BillingMode=props["BillingMode"],
            AttributeDefinitions=props["AttributeDefinitions"],
            KeySchema=props["KeySchema"],
        )
        from handlers import api, workflow

        for fn in (api._sfn, api._repo, workflow._repo):
            fn.cache_clear()
        yield
        for fn in (api._sfn, api._repo, workflow._repo):
            getattr(fn, "cache_clear", lambda: None)()  # a test may have monkeypatched it


# ------------------------------------------------------------------ DynamoDB repository
def test_dynamo_repo_save_latest_get_and_conflict(aws):
    repo = DynamoPlanRepository(TABLE)
    assert repo.latest("e") is None
    assert repo.save("e", 0, {"assignments": {"A": "T1"}}, {"eventId": "e"}) == 1
    assert repo.save("e", 1, {"assignments": {"A": "T2"}}, {"eventId": "e"}) == 2
    latest = repo.latest("e")
    assert latest["version"] == 2 and latest["plan"]["assignments"] == {"A": "T2"} and latest["plan"]["version"] == 2
    assert repo.get("e", 1)["request"] == {"eventId": "e"}
    assert repo.load_assignments("e", 1) == {"A": "T1"}
    with pytest.raises(VersionConflict) as exc:
        repo.save("e", 1, {"assignments": {}}, {})
    assert exc.value.latest == 2


def test_dynamo_item_for_400_guests_fits_comfortably(aws, wedding):
    from seating import run_pipeline

    result = run_pipeline(wedding)
    repo = DynamoPlanRepository(TABLE)
    repo.save("demo-wedding", 0, result["plan"], wedding)
    item = boto3.client("dynamodb", region_name=REGION).get_item(
        TableName=TABLE, Key={"eventId": {"S": "demo-wedding"}, "version": {"N": "1"}}
    )["Item"]
    size = len(item["plan"]["B"]) + len(item["request"]["B"])
    assert size < 100_000, f"{size} bytes; DynamoDB items max out at 400 KB"


# ------------------------------------------------------------------ the state machine, end to end
def _lambdas():
    from handlers import workflow

    return {
        "${ValidateFunctionArn}": workflow.validate_handler,
        "${FeasibilityFunctionArn}": workflow.feasibility_handler,
        "${SeedFunctionArn}": workflow.seed_handler,
        "${RefineFunctionArn}": workflow.refine_handler,
        "${FinalizeFunctionArn}": workflow.finalize_handler,
    }


def test_state_machine_solves_saves_and_resolves(aws, wedding, late_family, schemas):
    trace: list = []
    out = run(load_definition(), wedding, _lambdas(), trace)
    jsonschema.validate(out, schemas["job-result"])
    assert out["status"] == "SOLVED" and out["version"] == 1
    assert [name for name, _ in trace if name != "input"][:3] == ["ValidateInput", "CheckFeasibility", "GreedySeed"]
    assert max(size for _, size in trace) < 256 * 1024

    stored = DynamoPlanRepository(TABLE).latest("demo-wedding")
    assert stored["plan"]["assignments"] == out["plan"]["assignments"]

    # Late RSVP: client sends only the new guest list + baseVersion; the previous plan comes from DynamoDB.
    resolve = {
        **wedding,
        "mode": "incremental",
        "baseVersion": 1,
        "parties": wedding["parties"] + late_family["parties"],
        "guests": wedding["guests"] + late_family["guests"],
    }
    out2 = run(load_definition(), resolve, _lambdas())
    assert out2["status"] == "SOLVED" and out2["version"] == 2
    assert 0 < out2["plan"]["stats"]["churn"] <= 12

    # A second planner still on v1 is rejected, not silently overwritten.
    stale = run(load_definition(), resolve, _lambdas())
    assert stale["status"] == "CONFLICT"

    # Planning from scratch, only to compare: far more people move, and v2 stays the saved plan.
    scratch = {**resolve, "mode": "full", "baseVersion": 0, "dryRun": True}
    jsonschema.validate(scratch, schemas["solve-request"])
    again = run(load_definition(), scratch, _lambdas())
    before = out["plan"]["assignments"]
    moved = sum(again["plan"]["assignments"][g] != t for g, t in before.items())
    assert again["status"] == "SOLVED" and moved > 10 * out2["plan"]["stats"]["churn"]
    assert DynamoPlanRepository(TABLE).latest("demo-wedding")["version"] == 2


def test_largest_event_fits_between_the_steps(aws):
    """2,000 guests and eight searches: the runner fails any state over the 256 KB Step Functions limit."""
    request = {
        "eventId": "large",
        "tables": [{"id": f"T{i:03}", "name": f"Table {i}", "capacity": 10, "warmth": i % 11, "accessible": i % 4 == 0} for i in range(220)],
        "parties": [{"id": f"P{i:03}", "name": f"Family {i}", "keepTogether": True} for i in range(400)],
        "guests": [{"id": f"G{i:04}", "name": f"Guest number {i}", "partyId": f"P{i // 5:03}", "rsvp": "yes"} for i in range(2000)],
        "options": {"tries": 8, "iterations": 200, "seed": 1, "timeBudgetMs": 1000},
    }
    trace = []
    out = run(load_definition(), request, _lambdas(), trace)
    assert out["status"] == "SOLVED" and out["plan"]["stats"]["seated"] == 2000
    assert DynamoPlanRepository(TABLE).latest("large")["request"]["guests"][0]["name"] == "Guest number 0"


def test_state_machine_reports_invalid_and_infeasible(aws, impossible, schemas):
    bad = run(load_definition(), {"eventId": "x", "tables": [], "guests": [{"id": "A"}, {"id": "A"}]}, _lambdas())
    assert bad["status"] == "INVALID" and bad["eventId"] == "x"
    jsonschema.validate(bad, schemas["job-result"])

    nope = run(load_definition(), impossible, _lambdas())
    assert nope["status"] == "INFEASIBLE"
    assert {p["code"] for p in nope["problems"]} == {"OVER_CAPACITY", "KEEP_APART_IN_FAMILY"}


def test_state_machine_turns_a_crash_into_a_clean_failure(aws, wedding, schemas):
    lambdas = _lambdas()

    def boom(_):
        raise RuntimeError("simulated Lambda crash")

    lambdas["${RefineFunctionArn}"] = boom
    out = run(load_definition(), wedding, lambdas)
    assert out["status"] == "FAILED"
    jsonschema.validate(out, schemas["job-result"])


# ------------------------------------------------------------------ API Lambdas
@pytest.fixture
def state_machine(aws, monkeypatch):
    sfn = boto3.client("stepfunctions", region_name=REGION)
    iam = boto3.client("iam", region_name=REGION)
    role = iam.create_role(RoleName="sfn", AssumeRolePolicyDocument="{}")["Role"]["Arn"]
    definition = json.dumps(load_definition()).replace("${", "arn:aws:lambda:ap-south-1:123456789012:function:").replace("Arn}", "")
    arn = sfn.create_state_machine(name="SolveStateMachine", definition=definition, roleArn=role)["stateMachineArn"]
    monkeypatch.setenv("STATE_MACHINE_ARN", arn)
    return arn


def test_post_solve_starts_an_execution(state_machine, wedding):
    from handlers.api import solve_handler

    res = solve_handler({"body": json.dumps(wedding)})
    assert res["statusCode"] == 202
    body = json.loads(res["body"])
    assert body["status"] == "RUNNING" and len(body["jobId"]) == 32
    execs = boto3.client("stepfunctions", region_name=REGION).list_executions(stateMachineArn=state_machine)["executions"]
    assert [e["name"] for e in execs] == [body["jobId"]]
    assert res["headers"]["Access-Control-Allow-Origin"]


def test_non_latin_names_do_not_inflate_the_workflow_input(state_machine):
    from handlers.api import solve_handler

    body = {"eventId": "e", "tables": [], "guests": [{"id": f"G{i}", "name": "\u0926\u093e\u0926\u0940 \u0936\u0930\u094d\u092e\u093e" * 5} for i in range(1000)]}
    raw = json.dumps(body, ensure_ascii=False)
    res = solve_handler({"body": raw})
    assert res["statusCode"] == 202
    sfn = boto3.client("stepfunctions", region_name=REGION)
    sent = sfn.describe_execution(executionArn=f"{state_machine.replace(':stateMachine:', ':execution:')}:{json.loads(res['body'])['jobId']}")["input"]
    assert json.loads(sent) == body
    assert len(sent.encode("utf-8")) <= len(raw.encode("utf-8"))


@pytest.mark.parametrize(
    "event,status",
    [
        ({"body": "{oops"}, 400),
        ({"body": "[]"}, 400),
        ({"body": json.dumps({"tables": []})}, 400),
        ({}, 400),
    ],
)
def test_post_solve_rejects_bad_bodies(state_machine, event, status):
    from handlers.api import solve_handler

    assert solve_handler(event)["statusCode"] == status


def test_get_plan_running_not_found_and_bad_id(state_machine, wedding):
    from handlers.api import plan_handler, solve_handler

    job = json.loads(solve_handler({"body": json.dumps(wedding)})["body"])["jobId"]
    running = plan_handler({"pathParameters": {"jobId": job}})
    assert running["statusCode"] == 200 and json.loads(running["body"])["status"] == "RUNNING"
    assert plan_handler({"pathParameters": {"jobId": "0" * 32}})["statusCode"] == 404
    assert plan_handler({"pathParameters": {"jobId": "../../etc"}})["statusCode"] == 400


def test_get_plan_maps_finished_executions(aws, monkeypatch, schemas):
    from handlers import api

    monkeypatch.setenv("STATE_MACHINE_ARN", "arn:aws:states:ap-south-1:123456789012:stateMachine:Solve")
    seen = {}

    class FakeSfn:
        class exceptions:  # noqa: N801
            class ExecutionDoesNotExist(Exception):
                pass

        def __init__(self, status, output=None):
            self.status, self.output = status, output

        def describe_execution(self, executionArn):  # noqa: N803
            seen["arn"] = executionArn
            return {"status": self.status, "output": self.output}

    job = "a" * 32
    result = {"status": "INFEASIBLE", "eventId": "e", "problems": [{"code": "X", "message": "m", "severity": "error"}], "warnings": []}
    monkeypatch.setattr(api, "_sfn", lambda: FakeSfn("SUCCEEDED", json.dumps(result)))
    body = json.loads(api.plan_handler({"pathParameters": {"jobId": job}})["body"])
    assert body == {"jobId": job, **result}
    assert seen["arn"] == f"arn:aws:states:ap-south-1:123456789012:execution:Solve:{job}"
    jsonschema.validate(body, schemas["job-result"])

    for status in ("FAILED", "TIMED_OUT", "ABORTED"):
        monkeypatch.setattr(api, "_sfn", lambda s=status: FakeSfn(s))
        body = json.loads(api.plan_handler({"pathParameters": {"jobId": job}})["body"])
        assert body["status"] == "FAILED" and body["problems"][0]["code"] == f"WORKFLOW_{status}"
        jsonschema.validate(body, schemas["job-result"])


def test_get_plan_reports_workflow_progress(aws, monkeypatch, schemas):
    from handlers import api

    monkeypatch.setenv("STATE_MACHINE_ARN", "arn:aws:states:ap-south-1:123456789012:stateMachine:Solve")
    t = 1_796_083_200.0  # boto3 gives datetimes; plain seconds work too
    history = [
        {"type": "TaskStateEntered", "timestamp": t, "stateEnteredEventDetails": {"name": "ValidateInput"}},
        {"type": "TaskStateExited", "timestamp": t + 0.1, "stateExitedEventDetails": {"name": "ValidateInput"}},
        {"type": "TaskStateEntered", "timestamp": t + 0.1, "stateEnteredEventDetails": {"name": "CheckFeasibility"}},
    ]
    pages = {None: (history[:2], "next"), "next": (history[2:], None)}
    asked = []

    class FakeSfn:
        class exceptions:  # noqa: N801
            class ExecutionDoesNotExist(Exception):
                pass

        def describe_execution(self, executionArn):  # noqa: N803
            return {"status": "RUNNING"}

        def get_execution_history(self, **kw):
            asked.append(kw)
            events, token = pages[kw.get("nextToken")]
            return {"events": events, **({"nextToken": token} if token else {})}

    monkeypatch.setattr(api, "_sfn", lambda: FakeSfn())
    body = json.loads(api.plan_handler({"pathParameters": {"jobId": "b" * 32}})["body"])
    assert body["status"] == "RUNNING"
    steps = {s["id"]: s["state"] for s in body["progress"]["steps"]}
    assert steps == {"validate": "done", "feasibility": "running", "seed": "waiting", "refine": "waiting", "verify": "waiting"}
    assert len(asked) == 2 and asked[0]["includeExecutionData"] is False
    jsonschema.validate(body, schemas["job-result"])


def test_get_plan_reports_the_cost_of_a_finished_run(aws, monkeypatch, schemas, wedding):
    from handlers import api

    monkeypatch.setenv("STATE_MACHINE_ARN", "arn:aws:states:ap-south-1:123456789012:stateMachine:Solve")
    result = run(load_definition(), wedding, _lambdas())
    history = [
        {"type": "TaskStateEntered", "timestamp": 100.0, "stateEnteredEventDetails": {"name": "ValidateInput"}},
        {"type": "TaskStateExited", "timestamp": 100.4, "stateExitedEventDetails": {"name": "ValidateInput"}},
    ]

    class FakeSfn:
        class exceptions:  # noqa: N801
            class ExecutionDoesNotExist(Exception):
                pass

        def describe_execution(self, executionArn):  # noqa: N803
            return {"status": "SUCCEEDED", "output": json.dumps(result), "input": json.dumps(wedding)}

        def get_execution_history(self, **kw):
            return {"events": history}

    monkeypatch.setattr(api, "_sfn", lambda: FakeSfn())
    body = json.loads(api.plan_handler({"pathParameters": {"jobId": "c" * 32}})["body"])
    jsonschema.validate(body, schemas["job-result"])
    by = {i["service"]: i for i in body["cost"]["items"]}
    assert by["dynamodb"]["quantity"] > 5 and 0 < body["cost"]["usd"] < 0.01


def test_get_plan_still_answers_when_the_history_cannot_be_read(aws, monkeypatch):
    from handlers import api

    monkeypatch.setenv("STATE_MACHINE_ARN", "arn:aws:states:ap-south-1:123456789012:stateMachine:Solve")

    class FakeSfn:
        class exceptions:  # noqa: N801
            class ExecutionDoesNotExist(Exception):
                pass

        def describe_execution(self, executionArn):  # noqa: N803
            return {"status": "RUNNING"}

        def get_execution_history(self, **kw):
            raise RuntimeError("AccessDenied")

    monkeypatch.setattr(api, "_sfn", lambda: FakeSfn())
    body = json.loads(api.plan_handler({"pathParameters": {"jobId": "c" * 32}})["body"])
    assert body == {"jobId": "c" * 32, "status": "RUNNING"}


def test_get_latest_plan(aws):
    from handlers.api import latest_handler

    assert latest_handler({"pathParameters": {"eventId": "nope"}})["statusCode"] == 404
    assert latest_handler({"pathParameters": {}})["statusCode"] == 400
    DynamoPlanRepository(TABLE).save("e", 0, {"assignments": {"A": "T1"}}, {"eventId": "e"})
    res = latest_handler({"pathParameters": {"eventId": "e"}})
    body = json.loads(res["body"])
    assert res["statusCode"] == 200 and body["version"] == 1 and body["plan"]["assignments"] == {"A": "T1"}


def test_rsvp_starts_a_repair_of_the_latest_plan(state_machine, wedding):
    from handlers import api

    def reply(body, event_id="demo-wedding"):
        return api.rsvp_handler({"pathParameters": {"eventId": event_id}, "body": json.dumps(body)})

    assert reply({"replies": {"G0001": "no"}})["statusCode"] == 404
    run(load_definition(), wedding, _lambdas())
    assert reply({"replies": {"G0001": "perhaps"}})["statusCode"] == 400
    assert reply(["no"])["statusCode"] == 400

    res = reply({"replies": {"G0001": "no"}})
    assert res["statusCode"] == 202
    job = json.loads(res["body"])["jobId"]
    sent = json.loads(api._sfn().describe_execution(executionArn=api._execution_arn(job))["input"])
    out = run(load_definition(), sent, _lambdas())
    assert out["status"] == "SOLVED" and out["version"] == 2 and out["plan"]["moved"] == []

    same = reply({"replies": {"G0001": "no"}})
    assert same["statusCode"] == 200 and json.loads(same["body"]) == {"status": "UNCHANGED"}
