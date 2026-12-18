# Contributing

## Set up

Follow [Getting started](README.md#getting-started) in the README. You need Python 3.13 and Node.js 22 or newer. No AWS account is required for development.

## Make a change

1. Branch from `main`: `feat/short-name` or `fix/short-name`.
2. Keep each commit to one change, with a [Conventional Commits](https://www.conventionalcommits.org) message such as `fix(solver): keep locked guests in place`.
3. Add or update a test. A bug fix needs a test that fails without it.
4. Run the checks below, then open a pull request. CI must be green before it is merged.

```powershell
cd backend
.venv\Scripts\python -m ruff check src tests scripts
.venv\Scripts\python -m pytest
```

```powershell
cd frontend
npm run typecheck
npm test
```

## Rules that keep the project working

- **The contract is frozen.** The backend and frontend are built independently against `contract/`. Change it only with the whole team's agreement, and update the schemas, `contract/README.md` and `frontend/src/api/types.ts` together.
- **Hard rules live in two places on purpose.** The search enforces them in `state.py`; `verify.py` re-checks them without sharing that code. A new hard rule needs both, plus a feasibility check if it can make a request impossible.
- **`backend/src/seating` stays free of AWS imports and third-party packages.** AWS code belongs in `handlers` and `common`.
- **Seed data is generated.** Edit `backend/scripts/generate_seed.py` and run it. CI fails if the JSON files do not match the script.
- **Never commit** credentials, `.env` files or real guest lists.
