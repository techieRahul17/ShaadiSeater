# API reference (contract v1.0)

The JSON Schemas in this folder are the source of truth, and the backend tests validate requests and responses against them.

- [`solve-request.schema.json`](solve-request.schema.json): the body of `POST /solve`
- [`job-result.schema.json`](job-result.schema.json): the body returned by `GET /plan/{jobId}`

The base URL is the `ApiUrl` output of the deployed stack, or `http://localhost:8787` for the local development server.

## POST /solve

Starts a solve and returns at once. The work runs in Step Functions.

```json
{
  "eventId": "demo-wedding",
  "mode": "full",
  "baseVersion": 0,
  "tables": [
    { "id": "T01", "name": "Table 1", "capacity": 10, "warmth": 9, "accessible": true, "zone": "fireplace", "x": 2, "y": 2 }
  ],
  "parties": [{ "id": "P001", "name": "Sharma family", "keepTogether": true }],
  "guests": [
    { "id": "G0001", "name": "Dadaji Sharma", "partyId": "P001", "elderly": true, "rsvp": "yes" },
    { "id": "G0002", "name": "Meera Sharma", "partyId": "P001", "rsvp": "yes" }
  ],
  "options": { "tries": 4, "seed": 42, "iterations": 60000, "timeBudgetMs": 8000, "maxChurn": 12 }
}
```

Only `eventId`, `tables` and `guests` are required.

| Field | Meaning |
|---|---|
| `mode` | `full` plans from scratch. `incremental` repairs the previous plan and moves as few guests as possible. |
| `baseVersion` | The plan version the client last saw, or `0` for a new event. The save is rejected if a newer version exists. |
| `tables[].warmth` | `0` (by the door) to `10` (by the fireplace). `7` and above counts as warm. |
| `tables[].zone` | Free text. `door` marks the draught zone. |
| `parties[].keepTogether` | `true` makes sitting together a hard rule. `false` makes it a preference. |
| `guests[].rsvp` | `yes`, `pending` (seated, flagged as tentative) or `no` (not seated). Defaults to `pending`. |
| `guests[].name` | Leave empty for an unnamed plus-one. The seat is held, and keep-apart rules on it are ignored. |
| `guests[].keepApart` | Guest ids. Listing the rule on one side is enough. |
| `guests[].locked`, `guests[].tableId` | Together, pin a guest to a table. |
| `seekWarmth` | Incremental mode only. Guest ids a warm seat was just asked for. Their current table doesn't hold them back as much, so a few extra guests may move. |
| `dryRun` | `true` solves and returns a plan but saves nothing, so `version` is only the number it would have had. Used to compare a repair with planning from scratch, and to test fixes for an impossible list. |
| `previousAssignments` | Incremental mode only. Maps guest id to table id. If omitted, the guests' `tableId` values are used, then the saved plan at `baseVersion`. |

| Response | When |
|---|---|
| `202` | Accepted: `{ "jobId": "...", "status": "RUNNING", "pollUrl": "/plan/..." }` |
| `400` | The body is missing, is not a JSON object, or has no `eventId` |
| `413` | The body is larger than 250 KB |

## GET /plan/{jobId}

Poll about every 700 ms until `status` is no longer `RUNNING`.

| `status` | Meaning | What the client should do |
|---|---|---|
| `RUNNING` | Still solving | Keep polling |
| `SOLVED` | `plan` holds the verified result and `version` its saved version | Show the plan |
| `INVALID` | The data is malformed: duplicates, unknown ids, wrong types | Show `problems` |
| `INFEASIBLE` | No valid plan is possible, or none could be found | Show `problems` |
| `CONFLICT` | Someone saved a newer version first | Load the latest plan and solve again |
| `FAILED` | Unexpected error | Let the user retry |

Every entry in `problems` and `warnings` has a `code`, a readable `message` and a `severity`, and may list `guestIds`, `tableIds` or `partyIds`.

The plan contains `assignments` (guest id to table id), `tables`, `moved`, `newlySeated`, `removed` and `stats`.

Any response may also carry `progress`, which says how far the workflow has got. Clients may ignore it.

```json
{
  "source": "step-functions",
  "steps": [
    { "id": "validate", "state": "done", "ms": 112 },
    { "id": "feasibility", "state": "done", "ms": 48 },
    { "id": "seed", "state": "done", "ms": 260 },
    { "id": "refine", "state": "running" },
    { "id": "verify", "state": "waiting" }
  ],
  "searches": { "total": 4, "done": 2 }
}
```

A step's `state` is `waiting`, `running`, `done`, `stopped` (it found a problem, so the workflow ended there), `skipped` or `failed`. `ms` is set once a step has finished. `searches` counts the parallel refine searches. The deployed API reads this from the Step Functions execution history, and the local server from the in-process pipeline; `source` says which.

A finished job may also carry `cost`: an estimate in US dollars of what the run cost, as a total and per service. It is worked out from the execution history (states entered, how long each Lambda ran) and from the size of the saved plan, at on-demand prices for `ap-south-1`. It ignores the free tier and leaves out logs, tracing, storage and hosting. The local server returns what the same run would cost on AWS with its own timings.

```json
{
  "usd": 0.000526,
  "region": "ap-south-1",
  "items": [
    { "service": "step-functions", "quantity": 12, "usd": 0.000342 },
    { "service": "lambda", "quantity": 14, "gbSeconds": 11.2, "usd": 0.000152 },
    { "service": "api-gateway", "quantity": 6, "usd": 0.000021 },
    { "service": "dynamodb", "quantity": 16, "usd": 0.000011 }
  ]
}
```

## GET /events/{eventId}/plan

Returns the latest saved plan as `{ "eventId", "version", "createdAt", "plan", "request" }`, or `404` if the event has none.

## POST /events/{eventId}/rsvp

Records replies from guests and repairs the latest saved plan around them, through the same workflow.

```json
{ "replies": { "G0001": "yes", "G0002": "no" }, "meals": { "G0001": "jain" } }
```

`meals` is optional: `veg`, `jain` or `nonveg` for guests who are coming. It can also be sent on its own for someone who already said yes.

| Response | When |
|---|---|
| `202` | Accepted: the same body as `POST /solve`. Poll `GET /plan/{jobId}`. |
| `200` | `{ "status": "UNCHANGED" }`: the guests had already given these answers |
| `400` | The replies are empty, more than 50, not `yes` or `no`, not a known meal, or name someone who is not on the list |
| `404` | The event has no saved plan |

If nobody needs a new seat, no other guest is moved. If a guest who had declined now says yes, the usual `maxChurn` of 12 applies. A job that ends in `CONFLICT` means another change was saved first: send the same replies again. Guests who answered are saved with `"replied": true`.

## POST /assistant

Turns what the planner said into seating changes. It changes nothing itself: the client applies the actions to its guest list and sends that to `POST /solve` as an incremental solve.

```json
{
  "message": "Seat Ramesh Chacha's family at table 10",
  "history": [{ "role": "user", "text": "..." }, { "role": "assistant", "text": "..." }],
  "tables": [{ "id": "T10", "name": "Table 10", "capacity": 12, "warmth": 4, "accessible": true, "zone": "center" }],
  "parties": [{ "id": "P004", "name": "Ramesh Chacha's family", "keepTogether": true }],
  "guests": [{ "id": "G0010", "name": "Ramesh Chacha", "partyId": "P004", "tableId": "T03", "rsvp": "yes", "needs": ["elderly"], "apartFrom": ["G0012"] }]
}
```

```json
{ "reply": "", "actions": [{ "type": "seat", "guestIds": ["G0010", "G0011"], "tableId": "T10" }], "show": null, "engine": "bedrock", "model": "global.anthropic.claude-opus-5-5" }
```

Either `actions` has something to do, or `reply` has an answer or a question to read out. `show` may name a `tableId` and `guestId` to point at.

| Action | Fields |
|---|---|
| `seat` | `guestIds`, `tableId`: pin them to that table |
| `unpin` | `guestIds`: let the solver choose again |
| `keep_apart` | `guestIds`, `otherIds`, `on` |
| `keep_family_together` | `partyId`, `on` |
| `need` | `guestIds`, `need` (`warm` or `wheelchair`), `on` |
| `attendance` | `guestIds`, `coming` |
| `add_guests` | `family`, `names` |

`engine` is `bedrock`, or `basic` when Bedrock could not be reached and a small built-in reader answered instead. `model` names the model that answered; with `basic`, `tried` lists each model and its AWS error code. Only ids from the request are ever returned. The response is `400` if the message is missing or longer than 500 characters.
