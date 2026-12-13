# What PR #130 actually separates

2026-12-13 · movie-platform-infra · `ai/102-shared-environment-stack` · clean at
`32118b4` against `ef06ac8` before this report.
[Issue #102](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/102)
asks whether a component can use a shared environment without owning its network.
[PR #130](https://github.com/movie-reservation-platform-lab/movie-platform-infra/pull/130)
implements that boundary offline. The six apps still share one task.

**Before the follow-up.** The table below describes the baseline at `32118b4`.
See [current synthesis commands](../../README.md#shared-environment) for the revised defaults.

**Result.** The environment template is identical with and without the workload.
The workload imports seven of its twelve exports. The environment still needs three
foundation exports in the default configuration. No live creation or removal was tested.

| What the operator selects | What CDK emits | Inputs |
|---|---|---|
| Default demo | One workload stack including the network | Six images pinned by digest |
| `topology=environment` | Shared environment only | Environment settings, no app images |
| `topology=split` | Shared environment plus one workload stack | Same six images as the demo |

<details>
<summary>Trace the ownership boundary from the CLI to the templates</summary>

1. [Entry point](../../bin/infra.ts#L18) and [configuration](../../lib/config/platform-config.ts#L61)
   reject unknown topologies. Only the environment path skips image parsing.
   The split assembly orders the workload after the environment.
2. [Resource factory](../../lib/environment-resources.ts#L28) runs at the owning
   stack's scope. The VPC has two public and two isolated subnets, zero NAT gateways,
   an internet-facing ALB restricted by prefix list and nine default endpoints.
   The default deployment places tasks and interface endpoints in the first
   isolated subnet. Only its route table gets the S3 gateway endpoint.
3. [Shared stack](../../lib/environment-stack.ts#L21) creates the cluster's HTTP
   namespace, a fixed 404 listener fallback and two ALB alarms combined with OR.
   It imports the ALB log bucket name, AMP workspace ARN and audit stream ARN from
   [foundation bindings](../../lib/stack-bindings.ts#L18).
4. [Consumer imports](../../lib/environment-stack.ts#L87) put the imported
   constructs in workload scope. [Ingress](../../lib/infra-stack.ts#L60)
   allows the ALB to reach web on 8088 and the task group to reach the endpoint
   group on 443. The [forwarding rule](../../lib/infra-stack.ts#L631) for
   `/*` at priority 50000, web target group and service belong to the workload.
   The service depends on the rule. Removing the consumer should leave the 404
   fallback. This last claim is inferred from the template.
5. The split workload imports the VPC ID, first subnet ID, both group IDs,
   cluster name, HTTP listener ARN and ALB DNS name. The second subnet ID,
   both route table IDs, namespace ARN and alarm name also have exports.
   The last two have no dedicated fields in the current import helper.

</details>

## What remains uncertain

| Evidence | Implication for review |
|---|---|
| [Demo synthesis](../../scripts/demo-workload.ts#L150) selects one stack. In the environments repository, `local_automation/local_demo/infra/assembly.py:35–55` rejects a second stack or stack dependency. `infra/review.py:79` validates before diff. | Switching the default blocks new demo deployments through that tool. Its current observation and cleanup assume one stack. Preserve the guard until the final operator is ready. |
| [#107](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/107) schedules the first smoke deployment after all components split. | No interim deployment is planned. This is sequencing evidence, not an inventory of live AWS resources. |
| [Configuration](../../lib/config/platform-config.ts#L401) returns `aws-demo`. The [test](../../test/shared-environment.test.ts#L29) overrides the environment name in memory. | Only producer naming is covered for development. The CLI, foundation producers and workload do not provide a complete development path. |
| [Endpoint selection](../../lib/environment-resources.ts#L130) depends on Tempo, ECS Exec and demo authentication. A split synth shares settings, independent synths can differ. | A workload may need an endpoint absent from an older environment. Check settings before live adoption. Exporting two subnets does not establish two-AZ task readiness. |
| [Environment health](../../lib/environment-stack.ts#L62) checks one-minute ALB errors and rejections, with missing counts treated as quiet. | An idle ALB cannot prove that a candidate served traffic. Measure requests in the later bake exercise before deciding whether a traffic generator is necessary. |

<details>
<summary>Verification at the PR head</summary>

From the infra root with installed CDK library 2.273.0, ran
`npm run test:cdk:workload` (47 tests across 4 suites),
`npm run synth:environment`, `npm run synth:split` and
`git diff --check ef06ac8...HEAD`. All passed. Both synths disable lookups.
A local Node comparison of the parsed shared templates found exact equality.
Checked all seven distinct environment imports against the twelve exports,
the workload dependency in the manifest and the ingress and listener resources.
These comparisons were manual checks. The [existing tests](../../test/shared-environment.test.ts)
cover selected outputs, ownership, naming, private ingress, Tempo and alarm composition.
They do not pin every export or compare the two CLI assemblies.

All five [GitHub CI jobs](https://github.com/movie-reservation-platform-lab/movie-platform-infra/actions/runs/49127433366)
reported success. The [original plan](../plans/shared-environment-stack.md) records
the earlier demo comparison and full local CI. Those two checks were not repeated
for this report. No credentials, account lookups or live AWS tests were needed.

</details>

See [AWS constraints](shared-environment-stack-external.md) and the
[proposed follow-up](../plans/shared-environment-stack-follow-up.md).
