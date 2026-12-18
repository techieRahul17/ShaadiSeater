# Shaadi Seating Solver

Seat 400 winter-wedding guests in seconds: grandparents warm and away from the
draughty door, wheelchair users at tables they can reach, and the two uncles who
can't share a table kept apart. When a family RSVPs late, it re-plans **without
reshuffling the room**: only a handful of guests move.

Built for **Winter Hacks** (WeMakeDevs × AWS Builder Center) on **AWS Lambda,
Step Functions, DynamoDB, API Gateway and Amplify**, all in `ap-south-1` (Mumbai).

## How it works

```
Browser (React on Amplify)
   │  POST /solve            → 202 {jobId}
   │  GET  /plan/{jobId}     → RUNNING … SOLVED {plan} | INFEASIBLE {problems}
   ▼
API Gateway ─► API Lambdas ─► Step Functions (Standard) ─────────────────────────┐
                                ValidateInput → CheckFeasibility → GreedySeed      │
                                → ParallelRefine (Map: N tries, best wins)         │
                                → VerifyAndSave ──► DynamoDB (versioned plans)     │
                                ↘ ReportProblems (invalid / impossible requests) ◄┘
```

The solver (`backend/src/seating/`) is pure Python with no dependencies:

1. **Validate**: reject duplicate guests, a guest in two families, unknown references. Keep-apart is made mutual.
2. **Feasibility**: enough seats? enough accessible seats? a family bigger than any table? a keep-together family that hides a keep-apart pair? Each failure names the exact shortfall.
3. **Greedy seed**: hardest guests first (wheelchair → warmth → families → singles), with a bounded eject-and-repair when tables are tight. Valid in milliseconds.
4. **Refine**: simulated annealing (move a unit, swap two units), N seeds in parallel via a Step Functions Map state, deterministic for the same input.
5. **Verify**: every hard rule re-checked by independent code before anything is saved or shown.

**Late RSVPs** add one cost term, *churn* (previously seated guests who change table),
weighted high and capped by `maxChurn`. A late grandparent left cold carries a flat
penalty, so she still gets a warm seat at the price of a few moves.

| Hard rules (never broken) | Soft goals (optimised) |
|---|---|
| table capacity · wheelchair → accessible table · keep-apart pairs · keep-together families · locked guests | warmth for elderly / warmth-priority guests · away from the door · soft families together · even table fill · low churn on re-solve |

## Quick start (local, no AWS needed)

```powershell
# backend: Python 3.13
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest                       # 129 tests
.venv\Scripts\python scripts\solve_local.py ..\data\seed\wedding_400.json --late ..\data\seed\late_family.json
.venv\Scripts\python scripts\dev_server.py           # local API on http://localhost:8787
```

```powershell
# frontend: Node 22+ (second terminal)
cd frontend
npm install
npm test
npm run dev                                          # http://localhost:5173
```

The local dev server implements the exact deployed API contract, so the UI works the
same against `localhost` and against AWS (switch with `VITE_API_URL`).

## Repository layout

```
contract/            Frozen API contract v1.0 (JSON Schema): the source of truth for A and B
data/seed/           Shared demo data: wedding_400.json, late_family.json, impossible.json
backend/
  src/seating/       The solver: models, validation, feasibility, cost, state, greedy, refine, verify, steps
  src/handlers/      Lambda entry points: api.py (HTTP), workflow.py (one per Step Functions state)
  src/common/        DynamoDB plan repository (versioned, conflict-safe), HTTP helpers
  scripts/           generate_seed.py, solve_local.py, dev_server.py
  tests/unit/        Fast tests per module
  tests/integration/ Seed-data end-to-end, moto-backed AWS, the real ASL run by a local interpreter, infra wiring
scripts/             PowerShell: setup-aws-tools, aws-env, smoke-test, package-frontend
infra/
  template.yaml      SAM: DynamoDB, 8 Lambdas, Step Functions, API Gateway
  statemachine/      solve.asl.json
frontend/            React + Vite + TypeScript: floor view, Solve, late-RSVP and impossible-request demos
```

## Tests

| Suite | What it proves |
|---|---|
| `backend/tests/unit` | Every edge case in the plan: duplicates, one-way keep-apart, over capacity, accessible shortfall, oversized families, contradictions, locks, the incremental cost always matching a from-scratch recompute, determinism, time budget, churn cap |
| `backend/tests/integration` | The 400-guest demo claims (seated in seconds, all three signature constraints, late family moves only a handful, cancellations move nobody, impossible request refused with reasons); DynamoDB versioning and conflicts via moto; **the real `solve.asl.json` executed against the real Lambda handlers** with the 256 KB payload limit checked; SAM template ↔ ASL ↔ handler wiring |
| `frontend/src/**/*.test.ts(x)` | API client polling, errors and latest-version lookup, plan helpers, floor view rendering |
| `scripts/smoke-test.ps1` | The deployed API end to end: solve, late RSVP, stale-save conflict, impossible request, errors |

CI (`.github/workflows/ci.yml`) runs the backend and frontend suites on every pull request. The smoke test is run by hand after a deploy.

## Deploy

You need an AWS account and an IAM user allowed to create the stack. From PowerShell in the repo root:

```powershell
.\scripts\setup-aws-tools.ps1      # once: AWS CLI + SAM CLI into .tools\ (no admin, nothing on C:)
. .\scripts\aws-env.ps1            # every new window
aws configure                       # once: deploy user's access key, region ap-south-1
cd infra; sam build; sam deploy; cd ..
.\scripts\smoke-test.ps1           # 13 checks against the live API
.\scripts\package-frontend.ps1     # frontend-dist.zip for Amplify "Deploy without Git"
```

Upload `frontend-dist.zip` in the Amplify console (**Create new app → Deploy without Git**), or connect the
repo with app root `frontend` and `VITE_API_URL` set to the `ApiUrl` stack output. Then redeploy the backend with
`AllowedOrigin` set to the Amplify URL to lock down CORS.

## Roadmap

v1 (this weekend) is the line we don't cross: core solve, floor view, the three
constraints, the stable late-RSVP re-solve and the infeasibility report.
Next: drag-a-guest repair, "why is this guest here", printable place cards,
guest self-RSVP links, a warmth heatmap, plan compare, weight sliders, a catering rollup.

## AI tools used

<!-- Required by the Winter Hacks rules: list every AI coding tool you used. -->
- Claude Code (Anthropic): scaffolding, solver, tests and infrastructure templates.
