# S2 workload release plan review

[Plan](codepipeline-workload-release-spike.md) · [Engine comparison](../../../docs/release-engine-decision.md) · [Harness baseline](../../../movie-platform-environments/docs/plans/evidence/harness-trial-results.md)

Review status: complete

Revision reviewed: working tree, 2026-11-22

Final position: 9/9 decided

Test agreement: agreed for AC-01 through AC-07

Implementation authorization: given (offline AC-01–03 app, tests and runbook, 2026-11-22)

| Position | ID | Topic and decision | Status | Depends on |
|---|---|---|---|---|
| 1 | Q-01 | Release input — replay a frozen admission or exercise the Git admission trigger live? | decided | |
| 2 | Q-02 | Comparability — what substitutes are acceptable if the exact Harness images are unavailable? | decided | Q-01 |
| 3 | Q-03 | First three runs — what evidence establishes rejection, healthy deployment and verified revert? | decided | Q-02 |
| 4 | Q-04 | Bake — is a transient alarm pulse sufficient, or must the candidate serve a bake-only fault? | decided | Q-03 |
| 5 | Q-05 | Halt — how may a human recover while a deployment alarm is still firing? | decided | Q-03 |
| 6 | Q-06 | Writer safety — what evidence permits the next writer after interruption or a competing infra update? | decided | Q-05 |
| 7 | Q-07 | Live window — which cases fit the proposed time and spending limits including cleanup? | decided | Q-03–06 |
| 8 | Q-08 | Engine decision — what operator evidence tips the choice between AWS and Harness? | decided | Q-07 |
| 9 | Q-09 | Acceptance — agree or amend the resulting test matrix? | decided | Q-01–08 |

## Decisions and open assumptions

The engineer already agreed to review workload releases first and infrastructure collision later. Both original GHCR manifests were verified by digest on 2026-11-22. No question has been deferred.

### Q-01 — Release input

2026-11-22 — The engineer accepted the recommendation to start AC-01 through AC-03 manually with a pinned admission record. This isolates release behavior for the Harness comparison. Git-triggered admission needs separate evidence. Updated the plan’s Decisions and AC-02.

### Q-02 — Image comparability

2026-11-22 — The engineer accepted a verified rebuild as fallback and suggested GHCR. Read-only manifest inspection matched both run-5 digests. Updated Decisions, Baseline and adapter, and AC-03 to reflect the intermittent fault.

### Q-03 — Release evidence

2026-11-22 — The engineer accepted the pipeline result plus the runtime evidence in each of the first three rows and asked to keep collection simple. Updated Decisions to use existing observations in one short attempt summary.

### Q-04 — Bake fault

2026-11-22 — The engineer agreed to use a controlled alarm pulse with the healthy candidate. Updated Decisions and AC-04 to specify the test input and its evidence boundary.

### Q-05 — Human recovery

2026-11-22 — The engineer confirmed the S1 break-glass conclusion. Updated Decisions and AC-05 to scope the human authorization and require independent restoration evidence.

### Q-06 — Writer safety

2026-11-22 — The engineer accepted manual clearance for this experiment. Updated Decisions and AC-07 to keep queued writes blocked through reconciliation or recovery and record who clears the lane.

### Q-07 — Live window

2026-11-22 — The engineer confirmed AC-01–03 as the first-session cutoff for direct comparison with Harness. Updated Decisions and preflight scope. Time and spending figures remain planning estimates pending forecast and live approval.

### Q-08 — Engine decision

2026-11-22 — The engineer accepted the ten-minute AWS diagnosis target. Updated Decisions with the evidence required and the limits of the historical Harness comparison.

### Q-09 — Acceptance

2026-11-22 — The engineer approved the seven-case matrix as written. The plan records test agreement separately from implementation authorization. The first offline slice is ready for authorization. Before any live run, verify account trust, probe connectivity, build concurrency, available artifacts and the spend forecast.

## Queue changes

2026-11-22 — Created the initial queue.
