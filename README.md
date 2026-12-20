# Shaadi Seating

[![CI](https://github.com/techieRahul17/ShaadiSeater/actions/workflows/ci.yml/badge.svg)](https://github.com/techieRahul17/ShaadiSeater/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Seats a 400-guest winter wedding in seconds, and absorbs a late RSVP without reshuffling the room.

**Live app:** <https://shaadiseating.amplify.app>

Built for **Winter Hacks** (WeMakeDevs and AWS Builder Center) on AWS Lambda, Step Functions, DynamoDB, API Gateway and Amplify, with an assistant that is ready for Amazon Bedrock.

![Floor plan after a late family of six is added: nine guests moved, every constraint still met](assets/late-rsvp.png)

*The hall from above, after a late family of six is added. Each table's colour is its warmth, from cool blue at the door to amber at the fireplace. New guests are green, and arrows trace the nine who moved.*

## Contents

- [The problem](#the-problem)
- [What it does](#what-it-does)
- [Getting started](#getting-started)
- [Architecture](#architecture)
- [How the solver works](#how-the-solver-works)
- [API](#api)
- [Testing](#testing)
- [Deploying to AWS](#deploying-to-aws)
- [Project structure](#project-structure)
- [Limitations and roadmap](#limitations-and-roadmap)

## The problem

Seating a large winter wedding means satisfying everyone at once. Grandparents need to be near the fire and away from the draughty door. Wheelchair users need tables they can reach. Families want to sit together, and two particular uncles must not.

Then, the night before, another family of six says yes. Planning again from scratch would move hundreds of people who already know their table.

## What it does

- **Plans the whole room.** Seats every attending guest while respecting capacity, accessibility, families and keep-apart pairs.
- **Ask me: run the wedding by voice.** A chat in the corner of the plan. Press the microphone, or type: "Seat Ramesh Chacha's family at table 10", "Suresh Mama and Ramesh Chacha are not talking", "Add two guests to Ramesh Chacha's family", "How many Jain meals do we need?". It matches names to your guest list, asks when two people fit, and says aloud what really happened. The solver checks every rule before anyone moves, and one click undoes it.
- **Survives the wedding night.** One click rehearses everything going wrong: a family turns up unannounced, a table breaks, two guests fall out, someone hurts an ankle, and fog stops a train. The real solver fixes each one live on a copy of the plan, while the page counts by itself the rules broken, the guests without a seat and the people who had to move.
- **Opens the doors.** Watch every guest walk in and find their own chair, wheelchair users and elders first, in under 15 seconds.
- **Keeps the plan stable.** A late RSVP or a cancellation repairs the existing plan, moving as few people as possible and never more than a limit you set.
- **Proves the repair was worth it.** After a late change, one click plans the same list from scratch without saving it, and shows how many guests each approach moves.
- **Explains the impossible.** When no plan can exist, it names the exact reason and shortfall instead of quietly dropping a guest.
- **Takes your own guest list.** Describe the hall, then fill in a short form for each family or upload everyone as a CSV. A mistake in the file is reported with its row number.
- **Shows its work.** Open a table to see who sits there and what they need, or highlight every warm seat, wheelchair user or keep-apart pair on the floor plan.
- **Shows the cloud at work.** While a plan is made, the page follows the Step Functions workflow live: each step, how long it took, and the parallel searches finishing one by one. A refused list shows the exact step that stopped it.
- **Moves by hand, too.** Drag a guest, from their seat or the list, onto another table. Their family comes along, tables that can't work are faded with the reason, and the solver repairs the rest of the room around the choice. On a phone, use the Move button.
- **Asks who is coming.** Each family gets a warm WhatsApp invitation, worded for the occasion, with its own link, taps Coming or Not coming, and the seating updates by itself. A cancellation frees the seat and moves nobody else. The planner's page picks up the reply within seconds.
- **Counts the meals.** Guests choose veg, Jain or non-veg when they reply. The planner sees the totals and the plates for each table, and prints a one-page kitchen sheet or downloads a spreadsheet for the caterers. The counts follow every change to the seating.
- **Lets guests find their own seat.** One QR code, on screen or on a printed poster. A guest scans it, types their name and sees their table, who sits with them and where it is in the hall. No app, and the code never changes after a late RSVP.
- **Shares seats on WhatsApp.** Every family gets its own message and a link that opens straight on its seats. After a late change, the families with a new table come first and their message says so. The app never asks for phone numbers.
- **Knows what it costs.** A separate admin page lists each run with an estimate of its AWS cost, service by service, worked out from its own Step Functions history and the published Mumbai prices. Planners and guests never see it.
- **Prints the result.** An A3 seating chart, an A to Z list, a card for each table, a kitchen sheet and a QR poster for the entrance, plus a spreadsheet for the caterers.
- **Looks right day and night.** Light and dark themes on every page, phones included. It follows the device until you choose with the button in the top bar, and printed sheets always stay white.
- **Protects shared work.** Plans are versioned. If two planners solve from the same version, the second save is rejected rather than overwriting the first.

Results on the included demo wedding (40 tables, 432 seats, 400 invited, 388 attending), running locally on a laptop:

| Scenario | Result |
|---|---|
| Plan from scratch | All 388 guests seated in about 2.5 seconds |
| Guests who need warmth | 42 of 42 at a warm table away from the door |
| Wheelchair users | 2 of 2 at an accessible table |
| Late family of six | All six seated together, 9 of 388 existing guests moved |
| The same late family, planned from scratch | 367 of 388 existing guests would have moved |
| Impossible request | Refused, with both reasons listed |
| Estimated AWS cost of one plan, at these timings | About $0.0004, or $0.42 for 1,000 plans |

![The wedding night test: a broken table's guests are moved to other tables, with no rule broken and nobody left standing](assets/wedding-night.png)

![The doors open and guests walk to their own seats](assets/arrivals.png)

![The Ask me chat in the dark theme: it seats a family at table 10, says who else moved, and offers Undo](assets/ask-me-dark.png)

![An impossible request is refused: 16 guests over capacity, and a keep-together family containing a keep-apart pair](assets/impossible-request.png)

### Create your own event

![Describing the hall: table sizes, entrance, heating and step-free tables, with a live preview](assets/create-event.png)

Select **Create event** and follow five steps: event details, hall and tables, guests, seating rules, review. The fireplace can be on the back, left or right wall, and the warmth of each row or column can be set by hand.

Add guests in either of two ways. **Fill in a form** takes one family at a time, with needs, meals, replies and plus-ones who have no name yet. **Upload a file** takes a CSV with one row per guest, of which only `name` is required:

| Column | Values |
|---|---|
| `name` | The guest's name. May be blank if `family` is filled in, to hold a seat |
| `family` | Family or group name |
| `keep_together` | `yes` or `no`. Families stay at one table unless this is `no` |
| `elderly`, `wheelchair`, `warmth_priority` | `yes` or `no` |
| `keep_apart` | Names of guests who must not share the table, separated by `;` |
| `rsvp` | `yes`, `pending` or `no` |
| `meal` | `veg`, `jain` or `nonveg` |

Start from the [template](data/templates/guest-list-template.csv). Use **Add guests** later to fit more people into the saved plan.

### Ask the guests

<img src="assets/guest-reply.png" width="320" alt="A family's own page on a phone: who is coming, and veg, Jain or non-veg for each person">

Each family answers on its own page, and the seating and the meal counts follow.

### Print it

![The printed A3 seating chart, with every name at its table](assets/printed-chart.png)

## Getting started

You need [Python 3.13](https://www.python.org/downloads/) and [Node.js 22](https://nodejs.org/) or newer. No AWS account is required. Commands are for Windows PowerShell; on macOS or Linux, use `.venv/bin/python` in place of `.venv\Scripts\python`.

```powershell
git clone https://github.com/techieRahul17/ShaadiSeater.git
cd ShaadiSeater
```

Start the API in one terminal:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python scripts\dev_server.py
```

Start the interface in a second terminal, from the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173>, then:

1. Open the demo wedding and select **Seat everyone**. Watch the workflow steps complete one by one.
2. Select a table to see who sits there and what they need, or use **Find a guest** to look someone up.
3. Select **Add a late family** and follow the arrows to see how few guests move.
4. Select **Compare with starting again** to see how many would have moved without the repair.
5. Select **Try an impossible list** to see why it is refused, and which step refused it.
6. Select **Ask me** in the bottom right corner, and type or press the microphone in Chrome or Edge: "Seat Ramesh Chacha's family at table 10". Then select **Undo**.
7. Select **Watch them arrive**, then **Test the wedding night**. Neither changes the saved plan.
8. Drag a guest's seat to another table, and watch the solver make room.
9. Select **Ask on WhatsApp** and copy a family's link. Open it in a second window, choose **Not coming** for someone and a meal for the others, then send the reply. The first window updates by itself.
10. Select **WhatsApp**, then **Send seats**, to see each family's message. The families that moved are first.
11. Select **Guest QR code**, then **Open the guest page** and type a name, such as Kamala.
12. Select **Download** to preview the printed sheets.
13. Open <http://localhost:5173/#/admin> to see what each run would cost on AWS.

The local server runs the same solver code as the cloud workflow and serves the same API. The assistant needs no AWS account: its built-in reader knows the sentences planners use. The server keeps plans in memory, so they are lost when it stops.

To run the solver with no server at all, from `backend`:

```powershell
.venv\Scripts\python scripts\solve_local.py ..\data\seed\wedding_400.json --late ..\data\seed\late_family.json
```

## Architecture

```mermaid
flowchart LR
    UI["React app<br/>(Amplify Hosting)"] -->|"POST /solve<br/>GET /plan/{jobId}"| GW["API Gateway"]
    GW --> API["API Lambdas"]
    API -->|"start and check a solve"| SFN
    API -.->|"free speech (optional)"| BR["Amazon Bedrock"]
    API -->|"read latest plan"| DB[("DynamoDB<br/>versioned plans")]

    subgraph SFN["Step Functions workflow"]
        direction TB
        V["Validate input"] --> F["Check feasibility"]
        F --> G["Greedy seed"]
        G --> R["Refine in parallel<br/>(one Lambda per try)"]
        R --> S["Verify and save"]
        V -. "invalid" .-> P["Report problems"]
        F -. "impossible" .-> P
        G -. "cannot place" .-> P
    end

    S --> DB
```

| Service | Why it is here |
|---|---|
| **Step Functions** | Runs the solve as visible, retryable steps. The API reads the execution history so the page can show each step live. A Map state runs several searches in parallel and the best result wins. Guest lists and plans are compressed between steps to stay under its 256 KB limit, which a test enforces for 2,000 guests. |
| **Bedrock** (ready, optional) | Widens the assistant from everyday sentences to free speech, through the Converse API with tool use. It can only propose changes and never touches the plan itself. See [its status](#limitations-and-roadmap). |
| **Lambda** | Runs each step on arm64 with Python 3.13. The refine function gets a full vCPU. |
| **DynamoDB** | Stores every plan version. A conditional write rejects stale saves. |
| **API Gateway** | Exposes a small, throttled REST API. A solve returns a job id at once and the client polls for the result. |
| **Amplify Hosting** | Serves the static React build. |

Everything except the frontend hosting is defined in [`infra/template.yaml`](infra/template.yaml) and deploys to `ap-south-1` (Mumbai).

## How the solver works

The solver is plain Python with no third-party dependencies. It treats some rules as unbreakable and optimises the rest.

| Hard rules, never broken | Goals, optimised by weight |
|---|---|
| A table never exceeds its capacity | Guests who need warmth sit at warm tables |
| Wheelchair users sit at accessible tables | Those guests also stay away from the door |
| Keep-apart pairs never share a table | Friend groups stay together where possible |
| Keep-together families share one table | Tables fill evenly |
| Locked guests stay where they are | On a re-solve, seated guests stay put |

1. **Validate.** Reject duplicates, unknown references and guests listed in two families. Keep-apart rules are made mutual even if only one side declares them.
2. **Check feasibility.** Look for shortfalls and contradictions before seating anyone: too few seats, too few accessible seats, a family larger than any table, or a family that must sit together but contains a keep-apart pair.
3. **Seed.** Place the hardest guests first and make room by moving easy ones when tables are tight. This gives a valid plan to improve on.
4. **Refine.** Improve the plan with simulated annealing, moving or swapping groups between tables. Several searches run from different random seeds.
5. **Verify.** Re-check every hard rule with separate code that shares nothing with the search. A plan that fails is never saved or shown.

**Late RSVPs** start from the saved plan and add a cost for each seated guest who changes table, capped by `maxChurn`. A late guest who needs warmth and would be left in the cold carries a larger penalty, so a grandmother who replies late still gets a warm seat at the price of a few moves.

**Replies from guests** go through the same workflow. If nobody needs a new seat, the repair is not allowed to move anyone. If two families reply at the same moment, the conditional write lets one through and the other is sent again on top of it, so neither answer is lost.

**The assistant** can only propose. A reader written for this app turns a sentence into a short list of changes such as "seat these guests at that table". It matches names word by word, never guesses, and suggests the right name after a spelling slip. The rest is an ordinary late change: the same workflow, the same checks and the same versioned save. What the app says afterwards is read off the solved plan. With Amazon Bedrock connected, a model reads the sentence first, for wording the reader doesn't know. It gets the hall as a short list and can answer, ask back or call one tool, and the server drops anything that doesn't name a real guest and table. The code is in [`backend/src/assistant`](backend/src/assistant).

**Repeatable results.** The same request gives the same plan, because the random seeds are fixed and the search stops on an iteration count. A time budget acts as a safety net; if a slow machine reaches it, the plan is still valid but may differ between runs.

The weights are in [`backend/src/seating/cost.py`](backend/src/seating/cost.py).

### What a run costs

Step Functions is the largest part, because it charges for each state entered and the Lambda functions are short. The estimate in [`backend/src/common/pricing.py`](backend/src/common/pricing.py) uses on-demand prices for `ap-south-1` published on 10 December 2026. It ignores the free tier and leaves out logs, tracing, storage and site hosting. Nothing runs between plans, so an idle event only pays for its stored data.

Questions to the assistant are not part of the estimate. With Bedrock connected, it charges for them by the token, and the guest list is sent along each time, so that route has a much lower rate limit than the others.

The figures are on the admin page at `#/admin`. It covers the runs started from that browser and holds no guest data. Nothing in the app links to it, but it has no login.

## API

| Endpoint | Purpose |
|---|---|
| `POST /solve` | Start a solve and return a job id |
| `GET /plan/{jobId}` | Poll the job for its plan or its list of problems, how far the workflow has got, and what the run cost |
| `GET /events/{eventId}/plan` | Fetch the latest saved plan for an event |
| `POST /events/{eventId}/rsvp` | Record guests' replies and repair the latest plan around them |
| `POST /assistant` | Turn what the planner said into checked changes, or an answer |

A minimal request:

```json
{
  "eventId": "demo",
  "tables": [
    { "id": "T1", "capacity": 8, "warmth": 9, "accessible": true, "zone": "fireplace" },
    { "id": "T2", "capacity": 8, "warmth": 2, "zone": "door" }
  ],
  "guests": [
    { "id": "G1", "name": "Dadi", "elderly": true, "rsvp": "yes" },
    { "id": "G2", "name": "Ramesh", "keepApart": ["G3"], "rsvp": "yes" },
    { "id": "G3", "name": "Suresh", "rsvp": "yes" }
  ]
}
```

See the [API reference](contract/README.md) for every field, status and error, and the JSON Schemas beside it for the formal contract.

## Testing

```powershell
cd backend
.venv\Scripts\python -m pytest
```

```powershell
cd frontend
npm test
```

| Suite | Covers |
|---|---|
| Backend unit tests | Validation, feasibility, cost, search, verification, guest replies, the assistant and the edge cases of each |
| Backend integration tests | The 400-guest demo end to end, DynamoDB versioning against a mocked AWS, and the real Step Functions definition run locally against the real Lambda handlers |
| Frontend tests | Guest list files, hall layout, plan logic, the floor plan, creating an event, restoring a saved plan, adding guests, guest replies, the assistant, WhatsApp links and printing |
| Smoke test | A running API, from first solve to conflict handling ([`scripts/smoke-test.ps1`](scripts/smoke-test.ps1)) |

There are 263 backend tests and 154 frontend tests. [CI](.github/workflows/ci.yml) runs both suites, lints the Python code and the AWS template, type-checks and builds the frontend, and confirms the seed data matches its generator. The smoke test is run by hand after a deployment.

## Deploying to AWS

You need an AWS account and an IAM identity allowed to create the stack. Deployed resources may incur charges.

**1. Install the tools.** From the repository root in PowerShell, this installs the AWS and SAM CLIs into a local `.tools` folder without administrator rights:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup-aws-tools.ps1
```

**2. Load the tools and sign in.** Run the first command in every new PowerShell window. Run the second once, with region `ap-south-1`:

```powershell
. .\scripts\aws-env.ps1
aws configure
```

**3. Choose the assistant's models.** The defaults work without any setup where the account allows them. The assistant asks Claude Opus 5.5 first and Amazon Nova 2 Lite if Claude refuses. Claude is sold through AWS Marketplace, which needs a payment method that Marketplace accepts; Amazon's own models don't. To change either, add `AssistantModelId` or `AssistantBackupModelId` to `parameter_overrides` in `infra/samconfig.toml`. Without any model, the built-in reader does the work.

**4. Deploy the backend:**

```powershell
cd infra
sam build
sam deploy
cd ..
```

**5. Check the live API.** The second script says which model answers the assistant, or why none does and what to do:

```powershell
.\scripts\smoke-test.ps1
.\scripts\check-bedrock.ps1
```

**6. Publish the frontend.** This builds it against the deployed API and writes `frontend-dist.zip`:

```powershell
.\scripts\package-frontend.ps1
```

In the Amplify console, choose **Create new app**, then **Deploy without Git**, and upload the zip. To deploy on every push instead, connect the repository, set the app root to `frontend`, and set `VITE_API_URL` to the stack's `ApiUrl` output.

**7. Restrict cross-origin access.** In `infra/samconfig.toml`, change `AllowedOrigin` from `*` to your Amplify URL with no trailing slash, then repeat step 4.

To remove the backend, run `sam delete` from `infra`. This also deletes the saved plans.

## Project structure

```text
assets/               Screenshots used in this README
backend/
  src/seating/        The solver, with no AWS code
  src/assistant/      Plain words to seating changes: the reader, and the Bedrock connection
  src/handlers/       Lambda entry points for the API and the workflow
  src/common/         Plan storage and HTTP helpers
  scripts/            Local server, command-line solver, seed data generator
  tests/              Unit and integration tests
contract/             API reference and JSON Schemas
data/seed/            Demo wedding, late family and impossible request
data/templates/       Guest list template
frontend/             React, TypeScript and Vite
infra/                SAM template and Step Functions definition
scripts/              AWS setup, smoke test and frontend packaging
```

## Limitations and roadmap

Current limitations:

- The assistant on the live site uses its built-in reader. The Amazon Bedrock connection is built and tested against a stand-in, but has not run against a real model yet, because AWS has not enabled Bedrock for the hosting account. Once it does, no code change is needed.
- Plans are valid and good, but not proven optimal. The search is a heuristic, not an exact solver.
- In rare, very tight rooms the solver may fail to find a plan that does exist. It reports this as `COULD_NOT_PLACE`.
- There are no user accounts. Anyone with an event's link can read or update its plan. Event ids are random, but use made-up names until authentication is added.
- WhatsApp opens with the message written and the planner presses send. Sending automatically and reading typed replies would need a WhatsApp Business account.
- With Bedrock connected, the assistant sends guest names, families and needs to it. The default models may run in any AWS region. `in.anthropic.claude-sonnet-5` stays in India, with `AssistantBackupModelId` pointed at a model you allow. The browser turns speech into text, and some browsers use their maker's online service for that.
- Talking needs Chrome, Edge or Safari, and English. In other browsers the assistant works by typing.
- The list of events is kept in the browser that created them. A seated event opens on another device through its link.
- Guest lists are limited to 2,000 guests and 250 KB per request.

Planned next:

- Edit single guests and rules in the browser

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and the rules that keep the solver and the contract safe to change.

## AI tools used

Claude Code (Anthropic) was used for scaffolding, the solver, the frontend, tests, infrastructure templates and documentation. In the app itself, the assistant works without a model, and can use Claude or Amazon Nova once Bedrock is connected.

## Credits

- [Open Sans](https://github.com/googlefonts/opensans), used under the SIL Open Font License 1.1 and packaged by [Fontsource](https://fontsource.org).
- The interface follows the look of AWS's [Cloudscape](https://cloudscape.design) design system. It uses none of its code.
- [React](https://react.dev) and [Vite](https://vite.dev), used under the MIT License.
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, used under the MIT License. QR Code is a registered trademark of DENSO WAVE INCORPORATED.
- Every guest and family in the demo data is fictional.

## License

Released under the [MIT License](LICENSE).
