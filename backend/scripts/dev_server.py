"""Local stand-in for the AWS API, so the frontend can be built without deploying.

    python scripts/dev_server.py            # http://localhost:8787

Implements the exact contract of the deployed API (schemas in contract/):
    POST /solve, GET /plan/{jobId}, GET /events/{eventId}/plan, POST /events/{eventId}/rsvp, POST /assistant
The assistant uses its simple reader here. To try Bedrock, set ASSISTANT_MODEL_ID, AWS_REGION and AWS credentials.
Solves run in a background thread so the frontend's polling loop is exercised
for real. Plans are kept in memory and lost on restart.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from assistant import understand  # noqa: E402
from assistant.hall import BadRequest  # noqa: E402
from common.http import MAX_BODY_BYTES, cors_headers  # noqa: E402
from common.plans_repo import InMemoryPlanRepository, written_bytes  # noqa: E402
from common.pricing import from_progress  # noqa: E402
from common.progress import LocalProgress  # noqa: E402
from common.replies import ReplyError, repair_request  # noqa: E402
from seating import run_pipeline  # noqa: E402

REPO = InMemoryPlanRepository()
JOBS: dict[str, dict] = {}
PROGRESS: dict[str, LocalProgress] = {}
JOBS_LOCK = threading.Lock()


def _run_job(job_id: str, body: dict, progress: LocalProgress) -> None:
    try:
        result = run_pipeline(body, previous_loader=REPO.load_assignments, saver=REPO.save, on_step=progress.on_step)
    except Exception as exc:  # mirror the state machine's SolverError branch
        progress.on_step("failed")
        result = {
            "status": "FAILED",
            "problems": [{"code": "INTERNAL_ERROR", "message": str(exc), "severity": "error"}],
            "warnings": [],
        }
    cost = from_progress(progress.snapshot(), written_bytes(result, body))
    with JOBS_LOCK:
        JOBS[job_id] = {"jobId": job_id, **result, "cost": cost}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        for k, v in cors_headers().items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _error(self, status: int, code: str, message: str) -> None:
        self._send(status, {"status": "ERROR", "problems": [{"code": code, "message": message, "severity": "error"}]})

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send(200, {})

    def do_POST(self) -> None:  # noqa: N802
        reply_to = re.fullmatch(r"/events/([^/]+)/rsvp", self.path)
        asking = self.path == "/assistant"
        if self.path.rstrip("/") != "/solve" and not reply_to and not asking:
            return self._error(404, "NOT_FOUND", self.path)
        length = int(self.headers.get("Content-Length", 0))
        if length > MAX_BODY_BYTES:
            return self._error(413, "TOO_LARGE", "Request body too large")
        try:
            body = json.loads(self.rfile.read(length) or b"null")
        except json.JSONDecodeError as exc:
            return self._error(400, "INVALID_JSON", exc.msg)
        if asking:
            try:
                return self._send(200, understand(body))
            except BadRequest as exc:
                return self._error(400, "INVALID_REQUEST", str(exc))
        if reply_to:
            record = REPO.latest(unquote(reply_to.group(1)))
            if not record:
                return self._error(404, "NOT_FOUND", "No saved plan")
            try:
                body = body if isinstance(body, dict) else {}
                body = repair_request(record, body.get("replies") or {}, body.get("meals"))
            except ReplyError as exc:
                return self._error(400, "INVALID_REPLY", str(exc))
            if not body:
                return self._send(200, {"status": "UNCHANGED"})
        if not isinstance(body, dict) or not body.get("eventId"):
            return self._error(400, "INVALID_REQUEST", "eventId is required")
        job_id = uuid.uuid4().hex
        progress = LocalProgress()
        with JOBS_LOCK:
            JOBS[job_id] = {"jobId": job_id, "status": "RUNNING"}
            PROGRESS[job_id] = progress
        threading.Thread(target=_run_job, args=(job_id, body, progress), daemon=True).start()
        self._send(202, {"jobId": job_id, "status": "RUNNING", "pollUrl": f"/plan/{job_id}"})

    def do_GET(self) -> None:  # noqa: N802
        if m := re.fullmatch(r"/plan/([0-9a-f]{32})", self.path):
            with JOBS_LOCK:
                job = JOBS.get(m.group(1))
                progress = PROGRESS.get(m.group(1))
            if not job:
                return self._error(404, "NOT_FOUND", "No such job")
            return self._send(200, {**job, "progress": progress.snapshot()} if progress else job)
        if m := re.fullmatch(r"/events/([^/]+)/plan", self.path):
            record = REPO.latest(unquote(m.group(1)))
            return self._send(200, record) if record else self._error(404, "NOT_FOUND", "No saved plan")
        if self.path == "/health":
            return self._send(200, {"ok": True})
        self._error(404, "NOT_FOUND", self.path)

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write(f"[dev-api] {self.address_string()} {fmt % args}\n")


def main() -> int:
    ap = argparse.ArgumentParser(description="Local stand-in for the AWS API")
    ap.add_argument("--port", type=int, default=8787)
    args = ap.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Local seating API on http://localhost:{args.port}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
