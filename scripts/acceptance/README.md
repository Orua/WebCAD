# Public Edge acceptance

Use Node 24 with the locked project dependencies, Playwright and Microsoft Edge.
Supply the full expected clean public build ID from the reviewed candidate
(`<40 hex commit>-public-src-<16 hex source ID>`). Use a dedicated, authorized
loopback server for that build. The runner does not start or stop a service.

## Run the 15 viewport checks

Set `E_APP_URL` to the loopback URL with a trailing slash. Set
`E_PLAYWRIGHT_ROOT` if Playwright is installed outside the project. Use a new
output directory and dedicated process temp directory for each parallel job.

```sh
node scripts/acceptance/run-legacy.mjs BUILD_ID NEW_OUTPUT_DIRECTORY
```

The runner checks edition.json before and after the run. Each application page
checks its own Page API build ID before it starts work. Each child uses a fresh
browser or an isolated temporary profile. The runner records raw child output,
paired start and end records in legacy.jsonl, per-check artifacts, and result.json.
Any incomplete run, failed check or malformed report blocks acceptance. The runner
does not retry failures or overwrite a prior run.

The two performance checks read display.frame, getPerformanceState() and
inspection.framePerformance from the public page. Edge DevTools timeline events
measure the duration of the recurring animation callback, excluding the observer.
A missing or ambiguous callback chain fails the check. Callback durations include
Edge callback overhead and should only be compared within the same run. The idle
tests retain the strict canvas equality, resource, drawing and CPU comparisons.

## Verify the evidence and propagate the exit code

```sh
node scripts/acceptance/verify.mjs BUILD_ID VERIFIED_DIRECTORY LEGACY_DIRECTORY [RETRY_DIRECTORY]
```

The package entry point is `npm run --silent test:acceptance -- BUILD_ID VERIFIED_DIRECTORY LEGACY_DIRECTORY [RETRY_DIRECTORY]`. Run `npm run test:release` for the release and evidence verifier unit tests.

Use this exit code as the overall browser gate. Save stdout to a new JSON report
and stderr separately. A nonzero exit blocks acceptance even if a wrapper script
exited successfully. A diagnostic for the original 24 checks alone is available
with `verify.mjs --verified-only BUILD_ID VERIFIED_DIRECTORY [RETRY_DIRECTORY]`.
It does not qualify the 15 viewport checks.

The original evidence directory contains browser.jsonl, geometry.jsonl,
delivery.jsonl, views.jsonl, each check's log, cards.json, driver.log (7 checks),
full.log (17 checks), and full.exit. The verifier cross-checks names, commands,
build IDs, paired records, statuses, exit codes, logs and selected receipts.
It retains reportedFullExit and actualFullExit alongside initial and retries.
Only the two known initial page.goto timeouts in sketch-snap and multi-view
qualify for a separate, later same-build retry. The retry directory must contain
views.jsonl covering exactly those failed checks, their passing logs and matching
view/E02-result.json or view/E05-quad-result.json artifacts. Unrecognized timeout
formats, changed commands, extra retries and assertion failures remain failures.
The verifier reads existing evidence without changing it. A replay does not run
the original 24 browser workflows or establish acceptance for another build.

## Regression tests

```sh
node --test --test-concurrency=1 tests/acceptance/audit.test.mjs tests/viewport-experience.test.mjs tests/experience-controls.test.mjs tests/performance-api.test.mjs tests/performance-viewport.test.mjs tests/view-contract.test.mjs
```
