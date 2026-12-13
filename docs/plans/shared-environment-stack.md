# Shared ECS environment · infra [#102](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/102)

Status: done

Review record: [PR #130 follow-up](shared-environment-stack-follow-up-review.md).
**Historical implementation.** The [follow-up](shared-environment-stack-follow-up.md)
supersedes the demo default and the commands below. Use the [current offline checks](../../README.md#shared-environment).

## 1. Summary

Give the network and cluster a longer lifetime than the services using them.
Review the arrow direction first. The consumer can go away while the shared
listener keeps answering with a fixed 404.

```mermaid
flowchart LR
  F["Existing foundations<br/>audit archive, AMP, logs"] -->|exports| E["Environment<br/>VPC, endpoints, cluster, namespace<br/>ALB, HTTP listener, health alarm"]
  F -->|exports| W["Workload<br/>task, service, security group<br/>web target group and rule"]
  E -->|named exports| W
```

## 2. Goals

Synthesize the environment without application images. Attach the current
six-application workload through a stable contract. Keep application changes local.

## 3. Non-goals

No AWS operations, per-component services, or delivery pipeline. The development
bake needs 300 requests in ten minutes. Verify candidate traffic with the gate
before adding an always-on generator. No bake runs in this slice.

<details>
<summary>Design decisions, compatibility and risks</summary>

## 4. Current state

At `ef06ac8`, `lib/infra-stack.ts` creates both sides. The listener's default
forward references the task target group. The endpoint group accepts HTTPS
from the task group. Both edges would make the environment depend on the
workload if moved directly. `scripts/demo-workload.ts` selects one stack by
name and the operator tracks only that stack for cleanup.

## 5. Requirements and assumptions

The issue requires independent synthesis, unique owners and environment-scoped
names. Preserve the existing isolated subnets, prefix list, endpoint policies,
access logs and smoke outputs. The demo foundations have their own lifecycle.

## 6. Proposed design

Extract resource creation at the original stack scope to preserve logical IDs.
The environment publishes VPC and subnet identifiers, endpoint and ALB groups,
route table IDs, cluster, DNS, listener, namespace and alarm. Consumers import by environment.
Put endpoint ingress in the consumer alongside the task group. Let web claim a
low-precedence catch-all rule so specific routes can come later.

## 7. Alternatives considered

Passing live constructs is concise, but listener methods can create resources
inside the producer. Explicit exports make ownership visible and allow separate
synthesis. They also require consumer-first teardown. Replacing the demo outright
would require coordinating the operator's deployment and teardown list.

## 8. Interface

The root app accepts `topology=environment` or `topology=split`. Omitting the
key preserves the single-stack demo. `lib/config/platform-config.ts` rejects
unknown values. The shared stack exports `MoviePlatform:<environment>:<key>`.
See `lib/environment-stack.ts` for the names and `importEnvironment` for the
consumer. Shared and workload stacks must use the same account and Region.

The CLI continues to select `aws-demo`. The development fixture exercises name
isolation. Its `MoviePlatformDevelopment` foundation exports must exist before
a live rollout. Creating them falls outside this issue.

## 9. Persistence

No data migration. Moving existing physical resources between running stacks
is outside this exercise.

## 10. Security

Keep ALB ingress limited to the configured prefix list. Only the ALB can reach
web on 8088. Preserve private endpoints, restricted policies and no NAT.

## 11. Reliability

Start with ALB-generated 5xx and rejected connections. A missing error count is
quiet. A quiet load balancer cannot establish readiness, traffic volume or audit
health. Add component signals when their owners exist.

</details>

<details>
<summary>Implementation sequence and acceptance checks</summary>

## 12. Implementation steps

- [x] Characterize the demo and check the new contract in Jest (balanced, regression coverage).
- [x] Extract the resources and bindings in `lib/`, compose in `bin/infra.ts` (deep, network ownership).
- [x] Verify both templates, document the commands and run CI (balanced, integration).

## 13. Testing strategy

Run from the infra root. Contract tests use fake inputs with lookups disabled.

| ID | Action | Expected result | Baseline |
|---|---|---|---|
| AC-01 | `npm run synth:environment` without images | One VPC, cluster, namespace, ALB, listener and environment composite. No task, service or app rule | App requires six images |
| AC-02 | `npm run synth:split` and inspect both templates in Jest | One owner per resource, matching imports and exports, isolated names, web route and HTTPS ingress owned by the consumer | All resources in one template |
| AC-03 | Run `npm run test:cdk:workload` and `npm run synth:ecr-contract` | Demo paths, smoke outputs and network protections remain intact | 42 tests and default synth passed |

AC-01 and AC-02 follow #102. AC-03 characterizes the existing demo.
The assertions live in `test/shared-environment.test.ts` and the existing
workload and Tempo tests.

## 14. Rollout

Offline only. First live exercise requires the complete service split and
separate approval. Revert the PR before adoption if necessary.

## 15. Risks and mitigations

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| Reverse reference | Cannot remove a workload | High | Assert producer owns no service-specific rules |
| Mixed environments | Wrong target or alarm | Medium | Compare disjoint names and exact imports |
| Partial cleanup | Idle resources continue billing | Medium | Keep the split out of the existing operator |

## 16. Done criteria

Ownership tests, independent synthesis, compatibility checks and CI pass.

## 17. Review checklist

- [x] Inspect listener fallback, alarm coverage, group rules and export names.
- [x] Check the demo baseline and offline synth evidence.

## 18. Docs impact

Update the README entry point and keep the offline contract here. The deployed
architecture stays unchanged. No ADR candidate.

## 19. As-built

### Offline verification

**Verified offline** at `b90aad1` against `ef06ac8` from the infra root.
The original environment-only command failed on the missing application
image. Before the change the split command produced only the demo stack.

| Check | Result |
|---|---|
| AC-01 | The standalone template matches the environment template in the split assembly. |
| AC-02 | All seven shared imports have matching exports. The workload imports the shared listener. Its service depends on its web rule. The shared template contains no service, target group or forwarding rule. |
| AC-03 | All 47 focused tests passed. All 56 demo resources and 18 outputs matched after excluding CDK metadata. |

`npm run build:root`, both new synth scripts, the default offline synth,
`git diff --check` and the full `npm run ci` passed. For local CI, setting
`TMPDIR=/var/tmp` kept the experiment tests outside an existing Git worktree
in the default temporary directory.

Independent design review found an incoming dependency on demo foundations in the
development fixture. A failing assertion reproduced it. The foundation prefix
now follows the environment and the same assertion passes. The README documents
the offline commands. No deployment, routing, alarm transition or teardown
has been tested in AWS.

## 20. Handoff

For [#103](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/103),
start with `importEnvironment` and model recommendation-service. Assert the
task, alarm settings and running revision parameter before wiring a second
service. Keep the environment free of references to component resources.

</details>
