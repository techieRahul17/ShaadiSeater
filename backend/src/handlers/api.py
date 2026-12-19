"""HTTP API Lambdas behind API Gateway.

    POST /solve                  -> 202 {"jobId", "status": "RUNNING"}   starts the workflow
    GET  /plan/{jobId}           -> 200 {"status", "plan"?, "problems", "warnings", "progress"?}
    GET  /events/{eventId}/plan  -> 200 latest saved plan for the event (or 404)

Contract: contract/*.schema.json
"""

from __future__ import annotations

import json
import os
import re
import uuid
from functools import lru_cache

from common.http import parse_json_body, problem, respond
from common.plans_repo import DynamoPlanRepository
from common.progress import from_history

JOB_ID = re.compile(r"^[0-9a-f]{32}$")


@lru_cache(maxsize=1)
def _sfn():
    import boto3

    return boto3.client("stepfunctions")


@lru_cache(maxsize=1)
def _repo() -> DynamoPlanRepository:
    return DynamoPlanRepository(os.environ["PLANS_TABLE"])


def _execution_arn(job_id: str) -> str:
    sm_arn = os.environ["STATE_MACHINE_ARN"]
    return sm_arn.replace(":stateMachine:", ":execution:") + ":" + job_id


def _progress(client, arn: str) -> dict | None:
    """Which workflow step is running, from the execution history. Never fails the poll."""
    try:
        events: list[dict] = []
        kwargs = {"executionArn": arn, "maxResults": 1000, "includeExecutionData": False}
        while True:
            page = client.get_execution_history(**kwargs)
            events.extend(page.get("events", []))
            if not page.get("nextToken"):
                break
            kwargs["nextToken"] = page["nextToken"]
        return from_history(events)
    except Exception:  # missing permission, throttling: the plan matters more than the progress
        return None


def solve_handler(event: dict, context: object = None) -> dict:
    body, err = parse_json_body(event)
    if err:
        return err
    if not isinstance(body, dict):
        return problem(400, "INVALID_REQUEST", "Body must be a JSON object")
    if not isinstance(body.get("eventId"), str) or not body["eventId"].strip():
        return problem(400, "INVALID_REQUEST", "eventId is required")
    job_id = uuid.uuid4().hex
    _sfn().start_execution(
        stateMachineArn=os.environ["STATE_MACHINE_ARN"],
        name=job_id,
        # Keep Hindi, Tamil, ... names as UTF-8: \uXXXX escapes would double their size and could
        # push a request that passed the body-size check over the Step Functions input limit.
        input=json.dumps(body, separators=(",", ":"), ensure_ascii=False),
    )
    return respond(202, {"jobId": job_id, "status": "RUNNING", "pollUrl": f"/plan/{job_id}"})


def plan_handler(event: dict, context: object = None) -> dict:
    job_id = (event.get("pathParameters") or {}).get("jobId", "")
    if not JOB_ID.match(job_id):
        return problem(400, "INVALID_JOB_ID", "jobId must be the 32-character id returned by POST /solve")
    client = _sfn()
    arn = _execution_arn(job_id)
    try:
        desc = client.describe_execution(executionArn=arn)
    except client.exceptions.ExecutionDoesNotExist:
        return problem(404, "NOT_FOUND", f"No solve job {job_id}")

    status = desc["status"]
    if status == "RUNNING":
        body: dict = {"jobId": job_id, "status": "RUNNING"}
    elif status == "SUCCEEDED":
        body = {"jobId": job_id, **json.loads(desc.get("output") or "{}")}
    else:
        body = {
            "jobId": job_id,
            "status": "FAILED",
            "problems": [{"code": "WORKFLOW_" + status, "message": f"The solve workflow ended with {status}", "severity": "error"}],
            "warnings": [],
        }
    progress = _progress(client, arn)
    if progress:
        body["progress"] = progress
    return respond(200, body)


def latest_handler(event: dict, context: object = None) -> dict:
    event_id = (event.get("pathParameters") or {}).get("eventId", "")
    if not event_id:
        return problem(400, "INVALID_REQUEST", "eventId is required")
    record = _repo().latest(event_id)
    if record is None:
        return problem(404, "NOT_FOUND", f"No saved plan for event {event_id}")
    return respond(200, record)
