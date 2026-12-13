# Shared ECS environment verification · PR #130

[Agreed cases](../plans/shared-environment-stack-follow-up.md#13-testing-strategy) ·
[Decisions](../plans/shared-environment-stack-follow-up-review.md)

**Verified offline** on 2026-12-13. Reviewed `663ec9e..29d2ac3` on
`ai/102-shared-environment-stack` plus the accompanying documentation changes.
Run all commands from the root of `movie-platform-infra` with synthetic inputs.
The original split starts at `b90aad1`. The two intervening #131 guidance
commits are outside this review.

## Acceptance evidence

| Case | What we observed | How to check |
|---|---|---|
| AC-01 · pass | Default synthesis produced two stacks. The old demo selector and misspelled topology failed validation. | `npm run synth:ecr-contract`, then repeat with `-- -c topology=demo`. See [selector tests](../../test/shared-environment.test.ts). |
| AC-02 · pass | The shared templates matched exactly. The manifest declares a workload dependency on the environment. All seven distinct environment imports have matching exports. The listener falls back to 404. | Compare the shared template from the default command with `npm run synth:environment`. Check `cdk.out/manifest.json`, before running other synths. |
| AC-03 · pass | All 12 exports, foundation imports and tags use the selected environment. The development template has no demo names. Mistyped names and a development workload fail. | Run both [environment commands](../../README.md#shared-environment). Repeat with `-c environment=devlopment` and try `npm run synth:ecr-contract -- -c environment=development`. Check the optional Grafana import in Jest. |
| AC-04 · pass | Trace the task subnet import through the exported subnet and route table association. Its table is on the S3 gateway. Substituting subnet 2 in this check failed as expected. Interface endpoints use subnet 1. Grafana gets both. | Inspect both templates and run `npm run test:cdk:workload` for placement, private addressing, prefix list, ports 8088 and 443, and Tempo. |
| AC-05 · pass | A separate CDK app with only a consumer stack resolves the cluster, first subnet and namespace imports for both names without images or public routing. | [Independent consumer tests](../../test/shared-environment.test.ts) compare import names with the producer's exports. This checks templates only. |
| AC-06 · pass after corrections | The README and [operations index](../operations/README.md) distinguish offline use from historical procedures. The old operator still rejects a second stack. | Follow the links into the demo, audit, access, artifact, Tempo and cleanup sections. Check the warning, saved assembly, resumption criteria and charges after workload removal. No live commands run. |

<details>
<summary>Test-first evidence and corrections</summary>

The original CLI synthesized one default workload, silently used demo names
for a development environment and accepted a development workload. The first
focused Jest run had 15 failures and six passes. The previous network placement
already worked. The separate consumer exposed CDK's default three-zone view
of a two-subnet import. Producer and importer now use the same two zones.
The workload tests also caught an earlier audit error masking a bad image
account. Image checks again precede audit settings.

</details>

## Independent review

Each round covers security, system design, performance and maintainability.
Reviewers used their configured defaults, respectively deep/xhigh, deep/high,
deep/high and balanced/medium. They inspected source and tests independently.
The checks below are separate from their source reviews.

### Round 1

- **System design and maintainability · medium, fixed.** The [Tempo procedure](../operations/private-tempo.md)
  still invited a new deployment. Marked it historical, documented ownership
  and linked the resumption criteria. The access path now includes Grafana
  detachment and a matching saved assembly. Also replaced two old teardown
  examples that would have synthesized from current sources.
- **Maintainability · medium.** The architecture reading guide and audit overview
  still assigned the VPC and ALB to the workload. Directed entry points to the
  current README ownership map. Proposed correcting both architecture tables
  and explaining that one CDK app now emits two stacks.
- **Security and performance.** No material findings. Reviewed prefix-list
  ingress, task and endpoint groups, environment isolation and unchanged base
  capacity. Eight interface endpoints and the ALB can outlive the workload.
- **Recheck.** Followed the Tempo deployment and teardown links, checked
  relative Markdown targets and anchors, verified no direct workload destroy
  from current sources in the affected examples and ran `git diff --check`.

### Round 2

- **System design · medium, fixed.** A successful synth could hide a dropped
  CLI context key. [The new CLI check](../../scripts/validate-environment.mjs)
  inspects all export prefixes, the VPC environment tag and three foundation
  imports before the next synth overwrites the template. Both CI paths use
  `npm run validate:environment`.
- **Recheck.** In an isolated copy, removed the `environment` read from
  `bin/infra.ts`. The demo passed and the development check failed on
  `MoviePlatform:aws-demo:VpcId`. Both passed in the unchanged checkout.
- **Security, performance and maintainability.** No new material findings.
  Rechecked saved assemblies, Grafana detachment and secret access. The
  number of synths is unchanged. The architecture proposal remains separate.


### Round 3

All four reviewers found no new material issue. System design and
maintainability confirmed that the validator checks the CLI result before
replacement. Security confirmed fixed arguments and unchanged CI permissions.
Performance confirmed the same two sequential environment synths and no
additional deployed capacity. The architecture edits below remain proposed.

## Checks and limits

- `npm run build:root`, `npm run test:cdk:workload` (57 tests) and
  `npm run test:tooling` (39 tests) passed. The first sandboxed tooling run
  could not spawn Bash. The repeat outside the sandbox passed.
- `TMPDIR=/var/tmp npm run ci` passed. This keeps temporary Git fixtures
  outside the enclosing checkout. The full run started before the round 2
  validator was wired in. Ran the replacement `npm run validate:environment`
  separately, including the negative check above. No new synths were added.
- `node --check scripts/validate-environment.mjs`, Prettier on the changed
  TypeScript and validator, local link checks and `git diff --check` passed.
- No AWS operations, live cost measurements, vulnerability scans or deployment
  tests. Check actual stack inventory, foundation exports, permissions,
  prefix-list contents, endpoint settings and network costs before live use.
  Separate package installation and the first service repository remain future work.

<details>
<summary>Proposed architecture corrections awaiting review</summary>

Update the ownership tables in the [reading guide](../architecture/code-reading-guide.md)
and [audit overview](../architecture/audit-and-observability.md) with this wording.

| Entry point | Stack | Responsibility |
|---|---|---|
| `bin/infra.ts` | `SharedEnvironmentStack` | VPC, endpoints, cluster, namespace, ALB, listener and environment alarm |
| `bin/infra.ts` | `MovieReservationWorkloadStack` | ECS service and task, web rule and target group, workload ingress and telemetry sidecars |

Both stacks use the same CDK app. The environment can synthesize alone.
Both import foundation outputs. Remove consumers before the environment,
then check for remaining imports before retiring a foundation. The shared
ALB and interface endpoints can continue billing after workload removal.

</details>
