# Shaadi Seating

[![CI](https://github.com/techieRahul17/ShaadiSeater/actions/workflows/ci.yml/badge.svg)](https://github.com/techieRahul17/ShaadiSeater/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Seats a 400-guest winter wedding in seconds, absorbs a late RSVP without reshuffling the room, and when a guest list is impossible, finds the changes that make it work.

**Live app:** <https://shaadiseating.amplify.app>

Built for **Winter Hacks** (WeMakeDevs and AWS Builder Center) on AWS Lambda, Step Functions, DynamoDB, API Gateway and Amplify, with an assistant that is ready for Amazon Bedrock.

![Floor plan after a late family of six is added: nine guests moved, every constraint still met](assets/late-rsvp.png)

*The hall from above, after a late family of six is added. Each table's colour is its warmth, from cool blue at the door to amber at the fireplace. New guests are green, and arrows trace the nine who moved.*

## Contents

- [The problem](#the-problem)
- [What it does](#what-it-does)
- [Results](#results)
- [Getting started](#getting-started)
- [Using the app](#using-the-app)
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

### Fix the impossible

Sometimes no plan can exist: too many guests, or two rules that contradict each other. The app names the exact reason, and then looks for a way out. It puts together changes that would settle every reason at once, such as two more tables, an extra chair here and there, or letting one family use two tables. **It solves each one for real before offering it**, so every fix on the page is known to work. One click puts it in place and seats everyone.

![An impossible guest list is refused with two reasons, and three tested fixes are offered, each with a button to use it](assets/impossible-request.png)

### Plan the room

- **Seats everyone by the rules.** Capacity, step-free tables, families and keep-apart pairs are never broken. Elders get the warm tables.
- **Takes your own guest list.** Describe the hall, then fill in a short form for each family or upload a CSV.
- **Explains every seat.** Open a table to see who sits there and what they need, or highlight every warm seat, wheelchair user or keep-apart pair.

### Handle changes

- **Keeps the plan stable.** A late RSVP or a cancellation repairs the saved plan and moves as few people as possible.
- **Proves it.** One click plans the same list from scratch, without saving it, and shows how many guests each approach moves.
- **Ask me, like a person.** Type or say "Move Rahul to table 10". If sixteen guests are called Rahul, it asks which one, and "the one at table 37" is enough. It remembers the conversation, so "who is sitting with him?", "table 14 instead" and "Ramesh Chacha too" all work. Every change passes the same checks, and one click undoes it.
- **Moves by hand.** Drag a guest to another table. Their family comes along, tables that can't work are faded with the reason, and the solver makes room.

![The Ask me chat in the dark theme: it knows who "him" is, moves Suresh Mama to table 20, and refuses to seat the uncle he fights with beside him](assets/ask-me-dark.png)

### Talk to the guests

- **Invites on WhatsApp.** Each family gets a warm invitation with its own link. Their answer updates the seating and the meal counts by itself.
- **Counts the meals.** Veg, Jain and non-veg, in total and for each table, with a sheet for the kitchen.
- **Tells everyone their seat.** One message per family, with the families who moved first. At the entrance, guests scan one QR code and type their name.
- **Prints everything.** An A3 seating chart, an A to Z list, table cards, a kitchen sheet and a QR poster, plus a spreadsheet for the caterers.

### Built on AWS, and shows it

- **Live workflow.** While a plan is made, the page follows the Step Functions steps, their timings and the parallel searches.
- **Known cost.** A separate admin page estimates what each run cost, service by service. Planners and guests never see it.
- **Safe for teams.** Plans are versioned. If two planners save at once, the second is told instead of overwriting the first.

## Results

On the included demo wedding (40 tables, 432 seats, 400 invited, 388 attending), running locally on a laptop:

| Scenario | Result |
|---|---|
| Plan from scratch | All 388 guests seated in about 2.5 seconds |
| Guests who need warmth | 42 of 42 at a warm table away from the door |
| Wheelchair users | 2 of 2 at an accessible table |
| Late family of six | All six seated together, 9 of 388 existing guests moved |
| The same late family, planned from scratch | 367 of 388 existing guests would have moved |
| Impossible request, 16 guests over and two rules in conflict | Refused with both reasons, then three working fixes found in about 9 seconds |
| Estimated AWS cost of one plan, at these timings | About $0.0004, or $0.42 for 1,000 plans |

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

Open <http://localhost:5173> and take the tour:

1. Open the demo wedding and select **Seat everyone**. Watch the workflow steps complete one by one.
2. Select a table to see who sits there, or use **Find a guest** to look someone up.
3. Select **Add a late family**, then **Compare with starting again**, to see how few guests the repair moves.
4. Select **Ask me** in the bottom right corner, and type or say "Move Rahul to table 10". Tell it which Rahul, ask "Who is sitting with him?", then select **Undo**.
5. Drag a guest's seat to another table, and watch the solver make room.
6. Select **Ask on WhatsApp** and copy a family's link. Open it in a second window and send a reply. The first window updates by itself.
7. Select **Guest QR code**, then **Open the guest page**, and type a name such as Kamala.
8. Select **Download** to preview the printed sheets.
9. Select **Try an impossible list**. Read why it is refused, then select **Use this fix** on one of the fixes. It opens as a new event with everyone seated.
10. Open <http://localhost:5173/#/admin> to see what each run would cost on AWS.

The local server runs the same solver code as the cloud workflow and serves the same API. The assistant needs no AWS account: its built-in reader knows the sentences planners use. The server keeps plans in memory, so they are lost when it stops.

To run the solver with no server at all, from `backend`:

```powershell
.venv\Scripts\python scripts\solve_local.py ..\data\seed\wedding_400.json --late ..\data\seed\late_family.json
```

## Using the app

### Create an event

![Describing the hall: table sizes, entrance, heating and step-free tables, with a live preview](assets/create-event.png)

Select **Create event** and follow five steps: event details, hall and tables, guests, seating rules, review. The fireplace can be on the back, left or right wall, and the warmth of each row or column can be set by hand.

Add guests in either of two ways. **Fill in a form** takes one family at a time, with needs, meals, replies and plus-ones who have no name yet. **Upload a file** takes a CSV with one row per guest, and reports a mistake with its row number. Only `name` is required:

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

Each family answers on its own page, with no app and no sign-up. A cancellation frees the seat and moves nobody else.

### Print the result

![The printed A3 seating chart, with every name at its table](assets/printed-chart.png)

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

**Fixes for an impossible list** come from the reasons the checks give. The page turns each reason into possible changes, combines them so every reason is settled, leaves out changes that aren't needed, and sends each combination through the same workflow without saving it. Only a list that comes back solved is offered. If a fix uncovers another problem, the search goes on from there. The code is in [`frontend/src/lib/fixes.ts`](frontend/src/lib/fixes.ts).

**Late RSVPs** start from the saved plan and add a cost for each seated guest who changes table, capped by `maxChurn`. A late guest who needs warmth and would be left in the cold carries a larger penalty, so a grandmother who replies late still gets a warm seat at the price of a few moves.

**Replies from guests** go through the same workflow. If nobody needs a new seat, the repair is not allowed to move anyone. If two families reply at the same moment, the conditional write lets one through and the other is sent again on top of it, so neither answer is lost.

**The assistant** can only propose. A reader written for this app turns a sentence into a short list of changes such as "seat these guests at that table". It matches names word by word, never guesses, and suggests the right name after a spelling slip. The page keeps track of the conversation: it remembers the open question and who and where was last spoken of, and turns a short answer such as "the second one" or "him" into a whole sentence for the reader ([`conversation.ts`](frontend/src/lib/conversation.ts)). The rest is an ordinary late change: the same workflow, the same checks and the same versioned save. What the app says afterwards is read off the solved plan. With Amazon Bedrock connected, a model reads the sentence first, for wording the reader doesn't know. It gets the hall as a short list and can answer, ask back or call one tool, and the server drops anything that doesn't name a real guest and table. The code is in [`backend/src/assistant`](backend/src/assistant).

**Repeatable results.** The same request gives the same plan, because the random seeds are fixed and the search stops on an iteration count. A time budget acts as a safety net; if a slow machine reaches it, the plan is still valid but may differ between runs.

The weights are in [`backend/src/seating/cost.py`](backend/src/seating/cost.py).

### What a run costs

Step Functions is the largest part, because it charges for each state entered and the Lambda functions are short. The estimate in [`backend/src/common/pricing.py`](backend/src/common/pricing.py) uses on-demand prices for `ap-south-1` published on 10 December 2026. It ignores the free tier and leaves out logs, tracing, storage and site hosting. Nothing runs between plans, so an idle event only pays for its stored data.

Each fix tested for an impossible list is a run of its own, so finding three costs about as much as three plans.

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
| Frontend tests | Guest list files, hall layout, plan logic, the floor plan, fixes for impossible lists, creating an event, restoring a saved plan, adding guests, guest replies, the assistant, WhatsApp links and printing |
| Smoke test | A running API, from first solve to conflict handling ([`scripts/smoke-test.ps1`](scripts/smoke-test.ps1)) |

There are 264 backend tests and 177 frontend tests. [CI](.github/workflows/ci.yml) runs both suites, lints the Python code and the AWS template, type-checks and builds the frontend, and confirms the seed data matches its generator. The smoke test is run by hand after a deployment.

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
- Fixes are limited to changes in tables, chairs, step-free access, held seats, family rules and pinned guests. If none of those is enough, the app says so.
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
