# Infrastructure Operations

This folder owns runbooks and operational notes for the standalone platform
infrastructure repository. Alarm response runbooks for on-call live in
[runbooks](../runbooks/README.md).

## Workload deployment status

**New demo deployments are paused.** The local operator accepts only a
single workload stack. The [offline synthesis commands](../../README.md#shared-environment)
now produce an environment alone or an environment and a workload. Keep the
assembly check enabled.

For old runs, use only the saved, reviewed assemblies and matching approved
cleanup procedure. The new workload imports the shared network. Removing it
alone leaves the ALB and interface endpoints running and billable.

Before [the first split rehearsal](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/107),
complete the six-service split and verify that the operator can review, deploy,
observe and clean up each stack in dependency order. Remove consumers before
their shared environment and its foundations. Live work needs separate approval.

## Runbooks

- [Historical audit demo](./audit-demo.md) covers the previous three-stack
  rehearsal, investigation and cleanup.
- [Historical private Tempo rehearsal](private-tempo.md) explains how to detach
  Grafana before removing its network access.
- [AWS Artifact Foundation Runbook](./aws-artifact-foundation.md): controlling
  path for the persistent ECR foundation, its deployment, verification,
  admission handoff, recovery, and guarded final cleanup.
- [Dedicated Audit Account Bootstrap](./audit-account-bootstrap.md): member-account
  ownership, private configuration, read-only targeting checks, delegated
  administration, budget boundary, and guarded CDK bootstrap.
- [Security Lake Firehose Feasibility](./security-lake-firehose-feasibility.md):
  offline verification, private custom-source handoff, live evidence, and
  teardown rules for the disposable ingestion checkpoint.
- [ECS Canary Deployment Alarm Spike](./ecs-canary-deployment-alarm-spike.md):
  separately approved live runs for issue #100's canary halt, rollback, and
  roll-forward experiment, with instruments and verified teardown.
- [Standalone-Account Identity Center And Grafana Access Bootstrap](./standalone-account-access-bootstrap.md):
  persistent Organization/Identity Center prerequisites, MFA-backed operator
  access, and the temporary-Admin-to-Editor Grafana workflow.
- [Historical AWS CDK deployment](./aws-cdk-deployment.md)
- [Container Admission Permissions](./container-admission-permissions.md): exact
  six-repository IAM boundary, pilot/v3 evidence prerequisites and independent
  trust-stack rollout.
- [Temporary Integrated AWS Demo Runbook](./temporary-integrated-demo.md):
  previous demo's artifact-copy and smoke background for six exact images,
  unified Grafana correlation, three-scenario smoke, and routine teardown.
- [Historical AWS demo checklist](./aws-demo-release-checklist.md)

## Operational Rules

- Do not deploy, destroy, or mutate AWS resources without explicit operator
  intent.
- Require `npm run preflight:aws` before each short group of AWS mutations, and
  verify the selected application image digest and ingress prefix list before
  deploy or destroy.
- Keep public CI credential-free. CI synths should use fake context and
  `--no-lookups`.
- Treat prefix-list entry changes as access-control changes even though they do
  not require a stack redeploy.
- Destroy disposable demo stacks promptly after testing to control cost.
- Preserve `ArtifactFoundationStack` during routine workload teardown. Use its
  separately guarded cleanup only for explicit final project cleanup.

## Smoke Checks

The repository owns deterministic smoke tooling for deployed observability:

- `npm run smoke:xray`
- `npm run smoke:managed-metrics`
- `npm run smoke:integrated-demo`

Run these only after a real deploy, with an explicit AWS profile and Region.
