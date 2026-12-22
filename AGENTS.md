# AGENTS.md

## Cursor Cloud specific instructions

This repo hosts several apps for Salt Academy / Mr. Park. Only the two Node
Express apps and the Python solver run locally; the root `Code.js` + `*.html`
and `_dollar_system/` are Google Apps Script projects that cannot run in this
environment (they deploy to Google via `clasp`). The `server/` Node API is the
local backend substitute for the root Apps Script UI.

### Services

| Service | Dir | Dev command | Port | Required creds to boot? |
|---------|-----|-------------|------|-------------------------|
| Mr. Park Class API + portals | `server/` | `npm run dev` | 8787 | No (see below) |
| Salt Morning Class portals | `morning-class/` | `npm run dev` | 8790 | No (see below) |
| Timetable solver (FastAPI + OR-Tools) | `morning-class/` | `npm run solver` | 8791 | No (optional service) |

Dev servers use `node --watch`, so they hot-reload on file changes. Health
checks: `GET /api/health` (both Node apps) and `GET /health` (solver).

### Non-obvious caveats

- Both Node apps **boot and serve their HTML pages without any credentials**;
  they only `console.warn` about missing Google/Supabase config. Any request
  that touches data (login, roster, attendance, vocab, messages) needs
  `GOOGLE_APPLICATION_CREDENTIALS` (a `server/service-account.json`) and/or
  `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`. Those secrets are not present in
  this environment, so expect data APIs to fail while the UI still renders.
- `.env` is **optional for local boot**: `src/config.js` in each app has default
  `PORT`/`SPREADSHEET_ID`. Copy `<app>/.env.example` to `<app>/.env` only when
  you need to set real credentials. `.env`, `service-account.json`, and
  `node_modules/` are gitignored.
- The timetable solver is only used by `/api/admin/timetable/*` in
  `morning-class`. The morning-class app runs fine without it.
- `server/` `npm start` runs a `prestart` hook (`scripts/build-public.js`) that
  regenerates `server/public/` from the repo-root Apps Script HTML. For local
  development use `npm run dev`, which serves the already-committed
  `server/public/` directly and skips that build step.
- There are **no automated tests and no lint/formatter configs** in this repo
  (no jest/mocha/vitest, no eslint/prettier, no CI). `npm run check-setup` in
  each Node app only validates that env/credentials are present.

### Setup references

- `server/README.md` and `server/SETUP-KO.md`: full server setup (Google Cloud
  service account, Supabase phases, Classroom OAuth).
- `server/docs/vocab-booster-multi-tenant.md`: shared multi-tenant Vocab Booster.
- Python solver deps: `morning-class/solver/requirements.txt`
  (`pip3 install -r morning-class/solver/requirements.txt`).

### Pull requests merge themselves

`.github/workflows/auto-merge-cursor-prs.yml` squash-merges any non-draft PR from a
`cursor/*` branch of this repo into `main` the moment it is opened (or pushed to,
reopened, or marked ready). So finish testing **before** opening the PR, and open it
as a draft when the owner should look first. If that workflow fails to start, merge
the tested PR into `main` yourself. PRs that change `.github/workflows/` cannot be
merged by the workflow and need the owner to merge by hand.

**Deploy every Salt Morning code change without asking.** Once the change is tested
and on `main`, run the production deploy below in the same turn. Do not wait for a
separate deploy request. Merging alone does not update saltmorning.study.

### Salt Morning production deploy (saltmorning.study)

**Live service (only this one):** Railway project `mrpark-class-api`
(`37e18dd4-072b-49df-ab3b-315e9ea29dcf`), service `salt-morning-class`
(`a77855e7-6d45-4bcb-8191-e68c1dc16147`), root directory `morning-class/`.

**Never use `railway up` for production.** It uploads the agent VM's local
folder and can overwrite the GitHub-connected deployment with a stale snapshot
(this caused the Aug 2026 rollbacks).

**Auth for agents:** Set Cursor secret `RAILWAY_API_TOKEN` to a **workspace API
token** for `iancentralpark's Projects` (create via Railway dashboard → Account
Settings → Tokens, or `apiTokenCreate` GraphQL mutation after `railway login`).
Workspace tokens cannot run `whoami`, so the deploy script uses GraphQL
`serviceInstanceDeploy` instead of the CLI. Do not set a stale `RAILWAY_TOKEN`
alongside it — an expired project token in the environment will break CLI calls.

**Correct deploy (from `morning-class/` after pushing to `main`):**

```bash
bash scripts/deploy-production.sh
```

Or manually (CLI login session only):

```bash
npx @railway/cli link -p 37e18dd4-072b-49df-ab3b-315e9ea29dcf -e production -s salt-morning-class
npx @railway/cli redeploy --from-source -y --service salt-morning-class
```

Verify: `GET /api/health` should include `gradesStorage` and `reportCardPrintVersion`.
Do **not** touch `server/` (Mr. Park Class API) when deploying Salt Morning.

### Mr. Park production deploy (mrpark.online)

**Live service:** Railway project `mrpark-class-api`
(`2488c038-0b92-4f59-b406-dc79a7f0386a`), service `mrpark-class-api`
(`6df79d56-a79e-4056-8a22-c7f566d158b1`), environment
`1a7b2964-9c89-4e35-98fa-d3a1c5df5ec6`, **root directory `server/`**.

**Why CER keeps vanishing:** other agents/`railway up` uploads from a stale
`/tmp` snapshot (often missing CER / newer Teacher tools) overwrite the live
service. Salt Morning already forbids this; Mr. Park must follow the same rule.

**Never use a bare `railway up` from a random folder** (especially
`/tmp/mrpark-app` or an old checkout). Prefer GitHub-source deploys of a
**known-good commit** (the SHA that contains CER + the boot guard). Do not call
`serviceInstanceDeploy(latestCommit: true)` while `main` lags production —
that redeployed an older `main` commit and briefly dropped the guard.

**GitHub App:** Railway reports `NO_INSTALLATION` for this project, so
watch/`deploymentTriggerCreate` still fail. Repo connect works for explicit
`commitSha` deploys; auto-deploy on push is off until the Railway GitHub App
is installed for `iancentralpark/saltmorning` on project
`2488c038-0b92-4f59-b406-dc79a7f0386a`. Until then, use the deploy script
(commitSha or `--snapshot`).

**Boot guard:** `server/railway.toml` startCommand runs
`node scripts/assert-fresh-deploy.js` before `npm start`. It refuses boots
older than the minimum `portalBuild`, or missing CER/notify files. Stale
uploads without that script also fail startCommand.

**Correct deploy (from `server/` after the change is pushed):**

```bash
bash scripts/deploy-production.sh
```

This deploys `git rev-parse HEAD` via GraphQL `commitSha` (not `latestCommit`).
Fallback when GitHub source is unavailable:

```bash
bash scripts/deploy-production.sh --snapshot
```

Verify: `GET https://mrpark.online/api/health` → `portalBuild` ≥ the build you
just shipped, and Teacher still exposes CER (`cerHomeworkBtn`).

Do **not** touch `morning-class/` when deploying Mr. Park.

### Magic Academy pets

A pet is not finished when it only exists on the live Railway upload. GitHub `main` deploys replace that upload. If the species row, egg migration, and `server/public/img/magic/pet/evo/` pictures are not on `main`, the next `main` deploy removes the pet and can crash rooms.

When a Magic Academy pet is added or restored, commit and push those files to `main` in the same turn, without waiting for a separate commit request. Include the `SPECIES` entry, the egg migration, and every still, walk, idle, and egg image. `server/scripts/assert-fresh-deploy.js` refuses to boot if a `SPECIES` pet is missing its pictures. Do not commit the rest of a dirty checkout just to ship a pet: put only the pet files on current `origin/main`.
