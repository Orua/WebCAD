# S6 CAD delivery regression

The suite freezes five Chinese task prompts, source fingerprints and geometry gates. Run it against a pinned local WebCAD build with Playwright Edge and a Python installation providing OCP. Use a private output directory for browser screenshots, task decisions, page receipts, and generated project and STEP files.

| Environment | Value |
| --- | --- |
| `WEBCAD_TEST_URL` | Local candidate URL. Defaults to `http://127.0.0.1:18678/`. |
| `WEBCAD_DELIVERY_EXPECTED_BUILD` | Exact candidate `buildId` from `edition.json`. |
| `WEBCAD_PLAYWRIGHT_MODULE` | Project-approved Playwright module. The browser harness uses installed Edge. |
| `WEBCAD_ORACLE_PYTHON` | Executable for an existing Python environment with OCP. |
| `WEBCAD_DELIVERY_RECTANGLE_SOURCE` | Editable rectangle project whose SHA-256 matches `input/upgrade-cases.mjs`. |
| `WEBCAD_DELIVERY_FAIR_SOURCE` | Editable double-hole surface project whose SHA-256 matches `input/upgrade-cases.mjs`. |
| `WEBCAD_DELIVERY_MODEL_DECISIONS` | JSON with `source`, `suiteVersion: 1`, `model` and a `cases` map of task decisions. The decision file is required for the Page API path. |
| `WEBCAD_DELIVERY_OUTPUT` | Dedicated evidence directory for this run. |

From the WebCAD source directory run `node webcad-skills/benchmark/upgrade-run.mjs`. To run individual fixtures, append one or more of `flower moon frame rectangle fair`. Use `node scripts/agent-delivery-manual.mjs` with a second output directory for the interactive controls. The manual moon test scans all edges through the public analysis API and exercises the actual product-view locator and return controls. The manual rectangle uses the recorded starting state and drives the length change through the sketch dialog.

Use `source: "current-codex-session"` for decisions generated in the authorized active model session. Use `source: "framework-selftest"` for fixture or replay decisions. The caller supplies provenance explicitly. Execution records the task and decision fingerprints, browser build, source files, previews, commit receipts, cold project opens, and a separate native OCP process that reads only STEP bytes and the required baseline. These tests make zero provider calls.

The recovery smoke run `node scripts/agent-delivery-recovery.mjs` verifies actual browser idempotency and preserved partial commits, a host interruption after page acceptance, and file byte and geometry readback. `node scripts/agent-delivery-browser.mjs --preflight` checks live API identity, compatibility, action preparation and stale references.
