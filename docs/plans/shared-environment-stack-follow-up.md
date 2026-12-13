# Review and harden the shared ECS environment · PR #130

Status: done

[Offline verification and three review rounds](../validation/shared-environment-stack.md)

Review record: [Guided review](shared-environment-stack-follow-up-review.md)

## 1. Summary

[The original implementation](shared-environment-stack.md) is already in
[PR #130](https://github.com/movie-reservation-platform-lab/movie-platform-infra/pull/130).
This proposal covers changes **before merge**. Treat the shared environment
as the first reusable building block of the internal developer platform.
All workloads will use the shared environment. Remove the single-stack demo
path in this PR. Allow engineers to synthesize the shared environment for
`development` without application images.

> **Operator impact once this change lands.** The current local demo tool
> rejects assemblies with two stacks. New demo deployments are paused.
> Use `npm run synth:environment` or `npm run synth:ecr-contract` for offline
> checks. Keep saved assemblies for historical cleanup. Resume live work only
> after the full service split and a verified deployment and cleanup procedure.

## 2. Goals

An engineer can tell which stack will be synthesized, what each stack owns
and which consumers must move before a shared resource can be replaced.
An internal API team can use the existing cluster and private network without
configuring a public route, supplying the demo's six images or editing the
shared stack. A web team can add a route in its own stack.
Prove this boundary in a separate CDK app before moving any service to
its own infrastructure repository.

## 3. Non-goals

No live AWS actions, PR merge, operator migration, service split, new account,
pipeline or traffic generator. No development workload or foundation provisioning,
staging or production configuration. Per-service ECS resources belong to #103.
No general-purpose infrastructure framework or configuration switches for
hypothetical exceptions.

## 4. Current state

See the [repository evidence](../research/shared-environment-stack-codebase.md)
and [AWS constraints](../research/shared-environment-stack-external.md).
The PR already passes offline checks. The demo operator rejects a second stack
before deployment. [#107](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/107)
requires the complete six-service split before the first live exercise.

```mermaid
flowchart LR
  F["Existing foundations"] -->|bucket, AMP, audit stream| E["Environment<br/>network, cluster, namespace<br/>listener with 404, ALB alarms"]
  E -->|named exports| W["Workload<br/>web rule, target group<br/>one service with six apps"]
  F -->|logs and telemetry| W
```

## 5. Requirements and assumptions

### Confirmed requirements

[Issue #102](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/102)
requires independent synthesis, one owner per shared resource, stable outputs and
environment-scoped names. The user requested guided review and three review rounds.
The internal developer platform should cover common developer needs with reusable
building blocks. Special cases can stay outside the standard path.

### Decisions

- **Decision (user, 2026-12-13)** · Design for reuse across the common cases.
  [Review context](shared-environment-stack-follow-up-review.md#decisions).
- **Decision (user, [Q-01](shared-environment-stack-follow-up-review.md#q-01))** ·
  Require a shared environment for every workload in PR #130. Document the
  temporary loss of new demo deployments wherever operators start or clean up
  a run. Keep the existing assembly validation intact.
- **Decision (user, [Q-02](shared-environment-stack-follow-up-review.md#q-02))** ·
  Support development through the shared environment CLI. Keep workload
  synthesis scoped to `aws-demo` until development foundations are ready.
- **Decision (user, [Q-03](shared-environment-stack-follow-up-review.md#q-03))** ·
  Keep the PoC network as is. Only the first isolated subnet supports tasks
  today. Revisit costs and routing before expanding placement or the first live
  split deployment, whichever comes first.
- **Decision (user, [Q-05](shared-environment-stack-follow-up-review.md#q-05))** ·
  Move incrementally toward dedicated service infrastructure repositories.
  The platform team owns shared resources and reusable constructs. Each service
  team will own its stack and pin the platform package version it consumes.

- **Decision (user, [Q-04](shared-environment-stack-follow-up-review.md#q-04))** ·
  All six [offline acceptance scenarios](#13-testing-strategy) are agreed.
  Implementation authorized on 2026-12-13 for this offline follow-up.

### Assumptions

No live workload needs an in-place migration. This follows the recorded
delivery design and has not been verified against AWS. Before any live work,
check for existing stacks and stop if the assumption is wrong.
Development foundation exports remain unverified. No change to those foundations
is included here.

### Open questions

None for this offline scope. The network cost comparison and development
foundations remain follow-up work before live use.

<details>
<summary>6–11 · Recommended boundaries and tradeoffs</summary>

## 6. Proposed design

**Decision (user, Q-01).** Make the split the only workload layout. Keep
environment-only synthesis. Remove the inline network and listener branches
from the workload and always import the environment. The six apps still share
one task until #104–107 move them out incrementally.

**Decision (user, Q-02).** Read `environment` in `bin/infra.ts` and validate
it in `lib/config/platform-config.ts`. Use the selected name for resource
names, environment tags, exports and every foundation import, including optional
Tempo references. Use the existing prefix mapping in `lib/stack-bindings.ts`.
The development template must not carry the demo workload's service tag.

**Decision (user, Q-03).** Leave the existing S3 gateway route, interface
endpoints and ECS task placement in the first zone. Keep both subnet IDs
for consumers such as Grafana. Do not introduce NAT or duplicate endpoints.
Check the selected task subnet against the actual S3 route table association.

**Decision (user, Q-05).** Establish ownership one step at a time.

| Step | Evidence before moving on |
|---|---|
| PR #130 | Web and a test-only internal API use the same environment helper. The API synthesizes in a separate CDK app without constructing the producer or importing demo workload code. |
| [#103](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/103) | Build the reusable ECS service package with typed inputs and independent tests. Keep deployable apps out of package dependencies. |
| First repository pilot | Verify a consumer can install the packaged interface outside this workspace. Start with recommendation-service, check that it can upgrade and deploy independently, then assess further extractions. |

See the [existing extraction criteria](../architecture/modular-cdk-repository-strategy.md#extraction-criteria).
Creating repositories or publishing packages is outside PR #130.

## 7. Alternatives considered

We ruled out keeping both layouts. An interim demo would require maintaining
two ownership models throughout the split. Removing
the old layout required moving tests to the correct owner now. The legacy
operator will reject new assemblies. Preserve its checks and saved teardown
records. Plan deployment, verification and cleanup for the final layout
before #107 goes live.

Q-02 chose the environment CLI because a test-only name override bypasses the
real configuration path. Full workload support would require matching foundation
producers and workload changes outside this PR.

Q-03 keeps the second subnet out of task placement. Adding its S3 route has
no gateway endpoint fee but serves no running task today. If NAT is selected,
retain S3 gateway routing for task subnets to avoid NAT processing fees on
regional image layers. The [AWS evidence](../research/shared-environment-stack-external.md)
explains why this is optional with NAT.

Separate stacks can live in one repository with independent pipelines.
Dedicated repositories give teams control over permissions and release cadence.
The pilot lets us measure versioning, upgrade and CI work before repeating it.

## 8. Interfaces

Keep `MoviePlatform:<environment>:<key>` names. Under Q-01,
default synthesis emits both stacks. Keep `topology=environment` and reject
`topology=demo` and typos. Remove the redundant split-only CI invocation.
Expose the existing namespace ARN through `importEnvironment` so an internal
consumer can use it without constructing an export name. The producer
already exports it. Keep demo image configuration outside the consumer API.
Expose the supported task subnet selection through the helper, so consumers
need not infer task readiness from the list of all isolated subnets.

Run `npm run synth:environment -- -c environment=development` from the infra
root. Accept `aws-demo` (default when omitted) and `development` for the
environment-only path. Reject unknown or empty values. If a workload is requested
with `environment=development`, fail before stack construction with guidance
to use the environment-only command. Never silently substitute demo settings.

## 9. Persistence

No data migration. Keep existing exports until their consumers have migrated.

## 10. Security

Use fake inputs and disabled lookups. Preserve prefix-list ingress, ALB to web
on 8088, tasks to endpoints on 443, isolated subnets and scoped endpoint policies.
Do not copy account details or operator records into the repository.

## 11. Reliability

An idle ALB can be quiet while every service is unavailable. Leave candidate
probes and request counts to the release gate. The future operator must reconcile
optional endpoint settings and remove consumers first. No multi-AZ availability
claim follows from exporting two subnet IDs. The current tasks and interface
endpoints share a single zone and its failure would interrupt the service.

</details>

## 12. Implementation steps

- [x] **Balanced** · Record existing behavior and write AC-01–02 tests first.
      The default currently omits the shared stack. Confirm that failure.
- [x] **Deep** · Simplify `bin/infra.ts`, topology parsing
      and `lib/infra-stack.ts`. Move network assertions from `test/infra.test.ts`
      to the shared stack. Keep workload, Tempo and ingress coverage. Align
      `package.json`, CI and `scripts/demo-workload.ts` synthesis tests with
      the new ownership. Keep the legacy operator's validation intact.
- [x] **Deep** · Start AC-03 with the development command and invalid selectors.
      Confirm the current CLI silently emits demo settings. Add parser and
      template assertions in `test/shared-environment.test.ts`, then wire the
      selector in `bin/infra.ts` and `lib/config/platform-config.ts`. Check
      shared tags in `lib/environment-resources.ts`. Exercise the development
      command offline in CI and inspect the output before another synth overwrites it.
- [x] **Deep** · Add AC-04–05 assertions in `test/shared-environment.test.ts`
      first. Characterize one-zone routing. Show that selecting the second
      subnet for a task would fail the route check. Confirm the helper lacks
      explicit task placement and the namespace ARN before adding them to
      `lib/environment-stack.ts` and using the selection in `lib/infra-stack.ts`.
      Synthesize the internal consumer in its own `cdk.App` and check its
      imports against the independently synthesized environment template.
- [x] **Deep** · Only if required by agreed behavior, fix the failing boundary in
      `lib/environment-stack.ts`, `lib/environment-resources.ts` or
      `lib/config/platform-config.ts`. Check for unintended workload changes.
- [x] **Balanced** · Follow the deployment and teardown links before editing.
      Record stale instructions, update the entry points in section 18 and
      verify AC-06. Update verification notes. Run the full checks.
      Validate against the agreed cases, then run three rounds of security, system
      design, performance and maintainability review. Record findings, address
      accepted items and recheck affected cases before the next round. Revalidate
      the final diff and leave the PR open.

## 13. Testing strategy

Test agreement: agreed for AC-01–06 on 2026-12-13 (Q-04).
Implementation authorization: given on 2026-12-13 for AC-01–06 and three review rounds.
Run from the infra root after `npm ci`. All scenarios are offline.

| ID | Action | Observable result | Baseline at `32118b4` |
|---|---|---|---|
| AC-01 | Synthesize the default with six pinned images and try the old demo selector and a typo | One environment and one consuming workload, no inline network. Both invalid selectors fail before stack construction. | Default still creates one stack and accepts demo |
| AC-02 | Synthesize environment without images and compare with default | Equal shared templates, one-way dependency, no shared service or web rule, fixed 404 fallback | Only explicit split passes today |
| AC-03 | Run the shared environment CLI for both names without images. Test invalid names and a development workload request. | Development names, tags, all 12 export keys and imports use the selected environment. Foundation references use `MoviePlatformDevelopment`. Unsupported requests fail with guidance. | CLI ignores the selector and tests override the name manually |
| AC-04 | Trace the task placement and S3 route tables in Jest. Check ingress and optional Tempo. | Only subnet 1 is selected for ECS and interface endpoints. Its route table uses the S3 gateway. Both subnets remain available to Grafana. No NAT or public task IP. Only intended groups connect on 8088 and 443. | Existing placement should pass. Explicit helper selection and exact route and group checks are missing. |
| AC-05 | Synthesize a test-only internal API in its own CDK app for each environment. Use the same helper as web and reference the cluster, task subnet and namespace in test outputs. | The app contains only its consumer stack. Imports match the selected producer. No demo images, producer instance, ALB rule, target group or public ingress are needed. | The helper lacks the namespace ARN and explicit task selection. |
| AC-06 | Follow the README and operations index links. Open each relevant runbook directly. | Before any legacy command, the reader sees why new demo deployments are paused, what works offline, which cleanup instructions apply to saved assemblies and when deployment can resume. | The README and operations index still present legacy deployment paths as current. |

AC-01–02 use `npm run synth:ecr-contract`, `npm run synth:environment`
and inspection of assemblies in `cdk.out`. Use `npm run synth:split` only
to characterize the PR before changes. AC-01 and
AC-03–05 use `npm run test:cdk:workload` and the shared environment suite.
For AC-03 run the command in section 8 and inspect the generated template
in `cdk.out/environment`. Check that a typo and
`npm run synth:ecr-contract -- -c environment=development` fail as intended.
AC-06 is a manual documentation walkthrough from the infra root. Check
the section 18 links and compare the offline commands with `package.json`.
Do not run deployment or teardown commands.
For missing coverage, a passing characterization on the existing PR is expected.
New behavior requires a failing test before a fix. Finish with `npm run build:root`,
`npm run ci` and `git diff --check`. No test implies a live teardown passed.

<details>
<summary>14–20 · Rollout, risks, review and handoff</summary>

## 14. Rollout

Stay offline through the component split. Mark legacy deployment and teardown
instructions as applying to old assemblies only. Revert the code change in Git
if needed. Before the first approved deployment, verify the final operator
can review, deploy, observe and clean up all intended stacks in dependency order.
The separate-app check proves that the stacks can synthesize independently.
External package installation and independent service deployment need later
evidence from the repository pilot.

**Network follow-up for the platform owner.** Before #107's live exercise or
before enabling another task subnet, compare the actual Frankfurt endpoint
set against NAT plus S3 gateway routing. Record hours, traffic, availability,
outbound restrictions and the selected design in the rollout plan. Recheck
ECR pulls, logs, audit and telemetry connectivity for each task subnet if
the design changes. The cost comparison is separate from this offline PR.

## 15. Risks and mitigations

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| Treating development synthesis as deployment readiness | High | Medium | Reject development workload synthesis and document missing foundations |
| Following old demo instructions with the new layout | High | Medium | Mark runbooks as historical and retain the operator's single-stack guard |
| Replacing a shared value in use | High | Medium | Add a new export, migrate consumers, then retire the old export |
| Treating both isolated subnets as ready for ECS | High | Medium | Use the supported placement from the helper and verify it in AC-04 |
| A service depends on platform source files outside its package | High | Medium | AC-05 checks the stack boundary now. Test a packaged consumer before extraction. |

## 16. Done criteria

The operator warning is visible at every affected entry point. Agreed
scenarios pass, three review rounds have recorded outcomes, material
findings are resolved or explicitly disclosed and the PR remains unmerged.

## 17. Review checklist

- [x] Scope, evidence, alternatives, security, reliability, rollout and checks described.
- [x] Settle design questions and agree observable scenarios with the engineer.
- [x] Check file targets, test-first sequence, verification commands, rollback,
      documentation impact and scope of the implementation handoff.
- [x] Confirm authorization before changing implementation or tests.

## 18. Docs impact

Put the warning in the root README, the operations index and the affected
workload sections of `docs/operations/{audit-demo,aws-cdk-deployment,temporary-integrated-demo,aws-demo-release-checklist}.md`.
Correct the workload cleanup references in `aws-artifact-foundation.md` and
`standalone-account-access-bootstrap.md`. Keep unrelated foundation guidance
current. Explain that deleting a workload alone leaves the shared environment
and its billable resources in place. Update the PR description before handoff.
Document the development command, its offline scope and the prerequisite
foundation exports in the README. Explain the single-zone PoC limitation,
the supported task subnet and the network review trigger. Include a short README
example showing what the platform supplies and what an internal or web
consumer adds. Link the extraction criteria and identify recommendation-service
as the first pilot. No deployed resources change. No ADR proposed. Contract tests live in
`test/shared-environment.test.ts`. Record review and validation in this plan or
linked notes.

## 19. As-built

[Verification and review outcomes](../validation/shared-environment-stack.md)
cover implementation `29d2ac3`. AC-01–06 passed offline. The workload imports
the environment, owns its web route and still runs six apps in one task.
Only the shared stack supports development. The CLI rejects the retired demo
selector. Explicit `topology=split` selects the same layout as the default.

Three additions followed from tests and review.

- A separate consumer assumed three zones for two subnets. Producer and
  importer now select the same two zones. Only the first supports tasks.
- Both CI paths use `npm run validate:environment` to check the real CLI
  output before it is overwritten. A successful synth alone missed a dropped
  selector.
- Added the historical-use warning to `private-tempo.md` and removed teardown
  examples that would have used today's app for an old deployment.

**Docs reconciliation.** Updated the README, operations index, all six named
runbooks in section 18, the additional Tempo runbook and the original plan.
The validation record proposes two architecture table corrections for review.
No ADR candidate. No live operator migration, networking redesign or package
publication was attempted.

## 20. Handoff

Review PR #130 before moving to the per-service construct in #103.
Keep new demo deployments paused. Revisit network costs and update the
operator before #107. Deployment and teardown need separate approval.

</details>
