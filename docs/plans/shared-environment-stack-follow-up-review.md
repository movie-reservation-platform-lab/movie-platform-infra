# Guided review of PR #130 · shared ECS environment

- Plan: [Follow-up](shared-environment-stack-follow-up.md) · [Original](shared-environment-stack.md)
- Research: [Code](../research/shared-environment-stack-codebase.md) · [AWS](../research/shared-environment-stack-external.md)
- Review status: complete
- Revision reviewed: `32118b4`, checked against `663ec9e` and the working-tree plan, 2026-12-13
- Current position: 5/5 decided, none deferred
- Test agreement: agreed for AC-01–06 on 2026-12-13
- Implementation authorization: given on 2026-12-13 for the offline follow-up and three review rounds. The user answered “yes” to starting implementation after the review. No AWS changes or merge.

## Queue

| # | ID | Topic | Question | Status | Depends on |
|---|---|---|---|---|---|
| 1 | Q-01 | Default topology | Retire the single-stack path now and pause new demo deployments until the full split? | decided | — |
| 2 | Q-02 | Development | Verify a second consumer offline or add a development CLI path? | decided | Q-01 |
| 3 | Q-03 | Networking | Keep today's one-zone task placement and S3 routing for the PoC? | decided | Q-01 |
| 4 | Q-05 | Service infrastructure ownership | Design for independently owned service infrastructure now and pilot a separate repo with the first service, or keep service infrastructure in this repo? | decided | Q-01–03 |
| 5 | Q-04 | Acceptance | Do AC-01–06 capture the required behavior and verification depth? | decided | Q-01–03, Q-05 |

## Decisions

2026-12-13 · The user set an internal developer platform serving common
developer needs as the design goal. Added the proposed internal consumer
example and AC-05 to the plan. Q-04 records test agreement.
This direction applies throughout the review.

### Q-01

2026-12-13 · The user accepted the revised recommendation to remove the
single-stack path in PR #130. Keeping two layouts would prolong a temporary
shortcut with no planned interim deployment. The user accepts the interruption
to new demo deployments provided it is properly documented. Sections 1, 5–8,
12–13, 16 and 18 reflect the decision. AC-06 checks the warning.

### Q-02

2026-12-13 · The user selected B, the recommended shared environment CLI.
This lets engineers reproduce development synthesis without editing a test.
Development workload support, provisioning foundations and adding other
environments remain out of scope. Sections 1, 3, 5–8, 12–13, 15 and 18
reflect the decision. AC-03 checks the CLI and environment isolation.

### Q-03

2026-12-13 · The user preferred A unless image pulls would still require an
S3 gateway route after a NAT change. A working NAT path can reach S3, so
the conditional choice resolves to A. Keep the existing PoC networking and
make the first subnet the only advertised task placement. The second is
available for other uses. Revisit outbound networking before the first live
split or expanding placement, whichever comes first. Sections 5–8, 11–15 and
18 and the AWS research note record the rationale and AC-04.

### Q-05

2026-12-13 · The user accepted D. Build on the working experiments and
prove each step before expanding to more services. PR #130 tests an
independent CDK consumer. #103 supplies the reusable service package.
Recommendation-service is the first candidate for a dedicated infrastructure
repository. Sections 2, 5–7, 12–15 and 18 reflect the decision. AC-05
covers the separate-app check only.

### Q-04

2026-12-13 · The user agreed to all six offline acceptance scenarios as
presented. Sections 5, 13, 17 and 20 record the agreement and handoff.
The plan checklist is complete. Test agreement does not authorize implementation
or establish that the revised scenarios have passed.

## Deferred

None.

## Unresolved points and assumptions

Foundation producers still use the demo prefix. NAT savings have not been
measured. No new repository or package
publication is part of this PR.

## Queue changes

2026-12-13 · Started review of the existing PR. No #103 implementation is in scope.

2026-12-13 · Revised the Q-01 recommendation after checking the planned first
deployment and the operator's assembly validation. Added AC-06 to Q-04 after
the user accepted Q-01 with the documentation condition. No change in queue size.
The intervening skill bundle update at `8fd6e6c` left the infrastructure unchanged.
The subsequent bundle pin at `663ec9e` also left the infrastructure unchanged.

2026-12-13 · Added Q-05 before Q-04 because service repository ownership
affects the consumer boundary in AC-05. Four questions became five.
