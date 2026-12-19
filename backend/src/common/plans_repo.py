"""Plan storage. DynamoDB in the cloud, in-memory for local dev and tests.

Table ``Plans``: partition key ``eventId`` (S), sort key ``version`` (N).
Each solve writes version ``baseVersion + 1`` with a condition that it doesn't
exist yet, so if two planners solve from the same version, the second write is
rejected (``VersionConflict``) instead of silently overwriting the first.

The plan and request are stored zlib-compressed: a 2,000-guest request stays
well under DynamoDB's 400 KB item limit.
"""

from __future__ import annotations

import json
import threading
import time
import zlib
from typing import Any

from seating.steps import VersionConflict


def _pack(obj: Any) -> bytes:
    return zlib.compress(json.dumps(obj, separators=(",", ":")).encode("utf-8"))


def _unpack(blob: Any) -> Any:
    raw = blob.value if hasattr(blob, "value") else blob  # boto3 Binary or bytes
    return json.loads(zlib.decompress(bytes(raw)).decode("utf-8"))


def written_bytes(result: dict, request: dict) -> int:
    """How much saving this result wrote to the table. Nothing is saved without a plan, or in a dry run."""
    plan = result.get("plan")
    if result.get("status") != "SOLVED" or not plan or request.get("dryRun"):
        return 0
    return len(_pack(plan)) + len(_pack(request))


class DynamoPlanRepository:
    def __init__(self, table_name: str, dynamodb_resource: Any = None):
        if dynamodb_resource is None:
            import boto3

            dynamodb_resource = boto3.resource("dynamodb")
        self.table = dynamodb_resource.Table(table_name)

    def _item_to_record(self, item: dict) -> dict:
        return {
            "eventId": item["eventId"],
            "version": int(item["version"]),
            "createdAt": int(item.get("createdAt", 0)),
            "plan": _unpack(item["plan"]),
            "request": _unpack(item["request"]),
        }

    def latest(self, event_id: str) -> dict | None:
        from boto3.dynamodb.conditions import Key

        res = self.table.query(KeyConditionExpression=Key("eventId").eq(event_id), ScanIndexForward=False, Limit=1)
        items = res.get("Items", [])
        return self._item_to_record(items[0]) if items else None

    def get(self, event_id: str, version: int) -> dict | None:
        res = self.table.get_item(Key={"eventId": event_id, "version": version})
        item = res.get("Item")
        return self._item_to_record(item) if item else None

    def load_assignments(self, event_id: str, base_version: int) -> dict[str, str] | None:
        record = self.get(event_id, base_version) if base_version else self.latest(event_id)
        return record["plan"]["assignments"] if record else None

    def save(self, event_id: str, base_version: int, plan: dict, request: dict) -> int:
        from botocore.exceptions import ClientError

        version = base_version + 1
        try:
            self.table.put_item(
                Item={
                    "eventId": event_id,
                    "version": version,
                    "createdAt": int(time.time()),
                    "plan": _pack({**plan, "version": version}),
                    "request": _pack(request),
                },
                ConditionExpression="attribute_not_exists(version)",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                latest = self.latest(event_id)
                raise VersionConflict(latest["version"] if latest else version) from exc
            raise
        return version


class InMemoryPlanRepository:
    """Same interface, no AWS. Thread-safe for the local dev server."""

    def __init__(self) -> None:
        self._items: dict[tuple[str, int], dict] = {}
        self._lock = threading.Lock()

    def latest(self, event_id: str) -> dict | None:
        with self._lock:
            versions = [v for (e, v) in self._items if e == event_id]
            return json.loads(json.dumps(self._items[(event_id, max(versions))])) if versions else None

    def get(self, event_id: str, version: int) -> dict | None:
        with self._lock:
            item = self._items.get((event_id, version))
            return json.loads(json.dumps(item)) if item else None

    def load_assignments(self, event_id: str, base_version: int) -> dict[str, str] | None:
        record = self.get(event_id, base_version) if base_version else self.latest(event_id)
        return record["plan"]["assignments"] if record else None

    def save(self, event_id: str, base_version: int, plan: dict, request: dict) -> int:
        version = base_version + 1
        with self._lock:
            if (event_id, version) in self._items:
                latest = max(v for (e, v) in self._items if e == event_id)
                raise VersionConflict(latest)
            self._items[(event_id, version)] = {
                "eventId": event_id,
                "version": version,
                "createdAt": int(time.time()),
                "plan": json.loads(json.dumps({**plan, "version": version})),
                "request": json.loads(json.dumps(request)),
            }
        return version
