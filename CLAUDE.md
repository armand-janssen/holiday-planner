# Holiday Planner — notes for Claude

Solo project: one developer (Armand) + Claude. Work is tracked in GitHub Issues
and one GitHub Project board.

Two repos: the code, PRs and Actions are in the **public** `armand-janssen/holiday-planner`;
the issues and the Project board are in the **private** `armand-janssen/holiday-planner-tracker`.
Every `gh issue` call needs `-R armand-janssen/holiday-planner-tracker`, and every PR, commit
message and code comment is public: a PR for a security fix says what it changes, not
how the hole could be used. That detail goes in the issue.

The requirements live in `spec/requirements.md`. That file is the source of truth
for scope, FR/NFR numbers, data model and API. If code and spec disagree, say so
instead of silently picking one.

## Repo structure
- `/spec`     — requirements
- `/web`      — web frontend (responsive; there is no separate mobile app)
- `/api`      — backend (separate Node service)
- `/shared`   — code/types shared between web and api
- `/locales`  — translation files (`nl.json`, `en.json`)
- `/bruno`    — Bruno collection (API regression tests)
- `/e2e`      — Playwright end-to-end tests
- `/fake`     — fake external service used by the test stack (OpenRouteService, Photon, tiles, Nominatim, Wikidata)

## Stack
- Web: Next.js (TypeScript), Chakra UI, react-leaflet (client-side only, no SSR)
- API: Node.js (TypeScript), REST
- Database: PostgreSQL
- Routing: OpenRouteService API · Geocoding: Photon · Map tiles: OpenStreetMap
- Runtime: Docker. `docker-compose.yml` runs the whole app (web, api, database);
  `docker-compose.test.yml` runs the test setup (own database, own ports, external
  services stubbed). External ports are set in `.env` with defaults — never
  hard-code a host port.

## Testing
- **Unit:** Vitest in both `/web` and `/api`; React Testing Library for components.
- **Database:** tests in `/api` named `*.dbtest.ts` run against the PostgreSQL of the test
  stack (`npm run test:db`), for what no API path reaches, such as creating the first admin.
  They also need the `docker` CLI and `openssl`: the backup test starts throw-away containers.
- **API regression:** Bruno collection in `/bruno`, run from the command line.
  Covers every endpoint including permission checks (owner, writer, reader, non-member).
  The `overrides` under `@usebruno/cli` in `package.json` force patched versions of its
  vulnerable dependencies (tracker #189, #194). Remove each one once a Bruno CLI release ships it.
  Those of `css-what` and `domutils` break `cheerio` in scripts of the collection until
  `cheerio-select` supports `css-select` 7.
- **End-to-end:** Playwright in `/e2e`, including a phone-sized WebKit (iOS Safari) run.
- Tests never call the real external services (OpenRouteService, Photon, tile servers);
  use fixed test responses. Tests use a separate test database.
- Where tests run: unit tests locally while coding; Bruno and Playwright locally before
  opening a PR; all three suites on GitHub Actions on every push.
- New logic comes with a unit test. A new or changed endpoint comes with a Bruno request.
  A new user flow comes with a Playwright test.

## Branches and merging
- **Never commit or push to `main` directly.** All work goes on a branch and
  reaches `main` through a pull request. A direct push to `main` needs Armand's
  explicit OK for that specific push, every time; an earlier OK does not carry over.
- One branch and one PR per issue. PRs are squash-merged, and the branch is
  deleted after the merge.

## Before a PR is merged
A PR that changes application code or configuration (not docs-only or typo
fixes) may be merged only when all of these are true:
1. Unit, Bruno and Playwright tests have run locally and pass.
2. `/review` has run on the branch and has no critical findings left. It covers
   bugs, security and vulnerabilities, ticket fit, code quality and the tests.
   The review reports are posted as comments on the issue.
3. The GitHub Actions run on the PR is green.

Who merges:
- **In the factory** (`/factory implement`): a PR that meets all three is
  squash-merged without asking, and the next ticket starts.
- **Anywhere else:** report the test results and review outcome to Armand and
  merge only after he says yes.

Never merge with failing tests, open critical findings or a skipped review
without Armand's explicit OK. If a finding will not be fixed in this PR, create
an issue for it.

## How to work on a ticket
1. Read the issue first: `gh issue view <number> -R armand-janssen/holiday-planner-tracker`, and the spec it belongs to.
2. One issue per branch. Stay within its scope.
3. Branch name: `<number>-<area>-<short-name>`, e.g. `42-fe-trip-list`,
   cut from the current `main`.
4. Commit messages: short and imperative. The PR body contains
   `Fixes armand-janssen/holiday-planner-tracker#<number>`, so the squash merge closes the issue.
5. If you notice a bug or a follow-up task outside the scope, don't fix it —
   create an issue instead:
   `gh issue create -R armand-janssen/holiday-planner-tracker --title "[AREA] ..." --label "<type>,<area>" --body "..."`
6. When done, check every acceptance criterion in the issue and say which are met.

Issues reference the requirement numbers they implement (e.g. "FR-10, FR-14") and
have acceptance criteria as a checklist.

## Rules
- **Terminology:** a place where you sleep is a `stay` (never "camping" as the
  generic term); camping/hotel/b&b are stay types. An `option` is one of the places a stay can
  be, the `chosen` one is the one that counts (never "alternative" or "sub-stay").
  A stay can be `without dates` (Dutch: "zonder datum"; never "wish", "idea" or "draft").
- **i18n:** never hardcode user-facing text. Add the key to both `nl.json` and
  `en.json` in `/locales` and use the key. Fixed lists (stay types, travel
  modes, permissions) are stored as codes and translated in the UI. The POI categories are the
  exception: they are rows in the database, each with its name in both languages.
- **Theme:** use Chakra theme tokens, no hard-coded colors, so light and dark
  mode both work. The map keeps the light tiles in both modes.
- **UI components:** build screens from reusable components on top of Chakra UI;
  check for an existing component before making a new one.
- **External APIs:** only the backend calls OpenRouteService and Photon; API keys
  live in `.env` and never reach the frontend. Only free services.
- **Coordinates:** conversion between [lon, lat] (GeoJSON/ORS) and [lat, lon]
  (Leaflet) happens in one helper module, nowhere else.
- Shared logic goes in `/shared`, not copied between web and api.
- **Changelog:** a PR with new functionality adds an entry on top of `changelog.json`: one line, `nl` and `en`, for a user, no ticket or PR numbers; CI fills in the hash and date.

## Labels
- Type: `enhancement`, `bug`, `chore`, `idea`
- Area: `fe`, `be`, `i18n`

## Commands
All commands run from the repo root.
- Run everything: `cp .env.example .env` once, set `ADMIN_PASSWORD` in it (at least 10
  characters; the API refuses to start without it), then `docker compose up`.
  The status page is at `http://localhost:<WEB_PORT>/status` (admins, after login); the public
  check is `http://localhost:<WEB_PORT>/api/health` (`ok`, or 503 while the database is down).
- Start test setup: `docker compose -f docker-compose.test.yml up --build --wait`
  (stop and remove it: `docker compose -f docker-compose.test.yml down -v`).
  It runs next to the normal app on its own ports: web 3720, API 3721, fake external
  services 3722, database 3723; change them with `TEST_WEB_PORT`, `TEST_API_PORT`,
  `TEST_FAKE_PORT` and `TEST_DB_PORT` in `.env`. Its admin is `admin` / `test-admin-password`.
- A second test setup next to the first: give it its own project name and four ports in the
  shell, and the same five for the compose, `test:db`, `test:bruno` and `test:e2e` commands, e.g.
  `export COMPOSE_PROJECT_NAME=holiday-planner-test-b TEST_WEB_PORT=3740 TEST_API_PORT=3741 TEST_FAKE_PORT=3742 TEST_DB_PORT=3743`
  in its own terminal (the shell beats `.env`); `down -v` there removes only that copy.
  In that terminal a plain `docker compose` for the normal app also takes that project name, so
  don't run the normal app there.
- Install: `npm install`
- Unit tests: `npm test` (Vitest in shared, api, web and fake; one package: `npm test -w web`)
- Database tests: `npm run test:db` (the test setup must be running)
- Bruno tests: `npm run test:bruno` (the test setup must be running)
- Playwright tests: `npm run test:e2e` (the test setup must be running; once per machine:
  `npx playwright install chromium webkit`)
- Lint: `npm run lint` (ESLint, then the TypeScript check of every package)

## Agent skills

### Issue tracker

Issues and specs live in the GitHub Issues of `armand-janssen/holiday-planner-tracker` (`gh` CLI with `-R`). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created when needed. See `docs/agents/domain.md`.
