# Movie Platform Infra

Standalone AWS CDK infrastructure for the Movie Reservation Platform Lab AWS
demo.

This repository owns platform infrastructure only. Application repositories
build, test, and publish immutable artifacts; this CDK app consumes application
images by private ECR digest and does not build sibling repository source during
synth or deployment.

Start with the [shared environment](#shared-environment) for current stack ownership.
The [code and test reading guide](docs/architecture/code-reading-guide.md) covers image admission.

## Shared environment

> **New demo deployments are paused.** The local demo tool rejects the new
> two-stack assembly. Run the offline checks below. Keep saved assemblies
> for approved cleanup of matching historical runs. Deleting a workload
> alone leaves the shared load balancer and interface endpoints billing.
> Resume deployments after the six-service split and validation of the
> [deployment and cleanup procedure](docs/operations/README.md#workload-deployment-status).

```mermaid
flowchart LR
  F["Audit and observability"] -->|supply foundation exports| E["Shared environment"]
  E -->|provides cluster and listener| W["Workload with web route"]
  E -->|provides cluster and namespace| I["Internal API test consumer"]
```

*The platform owns the shared network. Each consumer owns its own routes.*

Run from the repository root after `npm ci`. These commands use fake inputs
and disable AWS lookups. Each environment-only run replaces its previous output.

| Command | What to inspect |
|---|---|
| `npm run synth:environment` | `cdk.out/environment/SharedEnvironmentStack.template.json` without app images |
| `npm run synth:environment -- -c environment=development` | Development names and imports in the same file |
| `npm run synth:ecr-contract` | Both stack templates in `cdk.out/` using six pinned test images |
| `npm run validate:environment` | Check both CLI selections against their exports, VPC tags and foundation imports |
| `npm run test:cdk:workload` | Ownership, network access and a separate internal consumer for each environment |

<details>
<summary>How to consume the shared environment</summary>

Use `importEnvironment` once per consumer stack in the same account and Region.
The helper reads `MoviePlatform:<environment>:<key>` exports. An internal API
can reference the cluster, task subnets and Service Connect namespace without
creating a public route. The web workload also uses the listener and owns its
target group, forwarding rule and task access to the endpoints. See the
[independent consumer test](test/shared-environment.test.ts) and
[workload example](lib/infra-stack.ts).

Use `taskSubnets` for ECS. Only the first isolated subnet has the S3 route
for image pulls. Both subnets are available for Grafana. Tasks and interface
endpoints share one Availability Zone. Revisit endpoint costs, NAT and outbound
access before adding a task subnet or starting the first live split deployment.

The workload still targets `aws-demo`. The development environment needs
`MoviePlatformDevelopment` exports for `AlbAccessLogBucketName`,
`AmpWorkspaceArn`, `AuditDeliveryStreamArn` and, with Tempo,
`GrafanaDataAccessRoleArn`. The current foundation apps publish demo exports.
Development synthesis does not verify that those prerequisites exist.

</details>

## Next delivery work

See the [reviewed plan](docs/plans/shared-environment-stack-follow-up.md).
Pilot a dedicated infrastructure repository with recommendation-service after
[proving package consumption](docs/architecture/modular-cdk-repository-strategy.md#extraction-criteria).

- Build the [per-service construct](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/103), then split the recommendation pair, reservation MCP and agent, web, and reservation API in that order. Finish the full six-service shape before the first approved deployment.
- Use [CodePipeline V2 and CodeBuild](docs/plans/codepipeline-workload-release-spike.md) for releases. The [reusable pipeline](https://github.com/movie-reservation-platform-lab/movie-platform-infra/issues/108) comes after the gate contract and remaining deployment checks. The first target is recommendation-service in development.

<details>
<summary>Current stacks and resource ownership</summary>

## Current Stacks

The current CDK apps have separate lifecycle boundaries:

- `ArtifactFoundationStack` owns the six persistent, account-local ECR
  repositories used for admitted application image artifacts. Routine demo
  teardown must preserve this stack and its retained repositories. Cleanup
  inspection reads an explicit artifact destination catalog; it does not
  discover sibling repositories from the workspace.
- `SharedEnvironmentStack` owns the VPC, endpoints, cluster, namespace, ALB, listener and environment alarm.
- `MovieReservationWorkloadStack` owns the web rule, target group, task security group, ECS service and task definition.
- `ObservabilityStack` owns AMP, optional Grafana and operational log groups.
- The legacy audit-demo workspace's `AuditStack` owns Firehose, the S3 audit/ALB
  archives, CloudTrail and Athena.
- `SecurityLakeAuditIngestionStack` is a disposable, offline-tested checkpoint
  for JSON-to-Parquet conversion and Security Lake custom-source partitioning.
  It is not part of the stable audit-account stack.
- `GitHubOidcTrustStack` owns the GitHub provider and separate artifact-admission
  and workload-deployment entry roles.

The [historical private Tempo rehearsal](docs/operations/private-tempo.md)
adds native Grafana tracing while retaining AMP and X-Ray. It is disabled by
default and requires explicit AMG attach/detach steps before workload teardown.

The shared environment supplies a prefix-list-restricted HTTP listener with
a fixed 404 fallback, ALB access logs, isolated task networking without NAT,
and a health alarm for ALB-generated 5xx and rejected connections. A quiet
load balancer gives no evidence about application health or traffic volume.
The workload imports telemetry and audit foundation outputs separately.

The integrated task runs the Nginx frontend, deterministic reservation agent,
two MCP servers, two APIs, ADOT and the audit router. Only web port 8088
is registered with the ALB. This is a deadline demo shortcut, not the later
independently deployable topology.

The agent and both MCP health checks use Python's standard-library HTTP client,
matching their minimized production images, which no longer include `curl`.
When adopting those images, synthesize and review a fresh workload assembly so
the ECS health commands match the runtime.

</details>

## Useful Commands

The [experiment sandbox](automation/experiment-sandbox/README.md) and
[Harness trial tooling](automation/harness-buy-check/README.md) provide local
preparation for isolated delivery experiments. `npm run check:harness-trial`
runs credential-free policy, lifecycle, pipeline and synthetic infrastructure
checks. The CLI help commands below do not create resources. Live operation
requires a verified operator-owned target and the documented execution flags.
Use `npm run format:harness-trial` to format these four new workspaces;
`npm run format:check:harness-trial` checks them locally and in CI.
`npm run lint:harness-trial` runs ESLint on the same workspaces, and
`npm run lint:fix:harness-trial` applies its automatic fixes. Prettier owns
layout; ESLint enforces braces, one declaration per statement, and blank lines
between steps, which Prettier never adds.

Run commands from this repository root:

```bash
npm ci
npm run validate:aws-account-preflight
npm run check:harness-trial
npm run sandbox:experiment -- --help
npm run trial:harness -- --help
npm run validate:artifact-foundation-cleanup
npm run validate:artifact-copy
npm run build:artifact-copy-cli
npm run copy:artifact -- --help
npm run build
npm run test:cdk
npm run test:tooling
npm run validate:adot-image
npm run validate:audit-router
npm run validate:xray-smoke
npm run validate:managed-metrics-smoke
npm run validate:integrated-demo-smoke
npm run validate:grafana-dashboard
npm run synth:ecr-contract
npm run synth:environment
npm run synth:environment -- -c environment=development
npm run synth:artifact-foundation
npm run synth:audit
npm run synth:audit-account
npm run synth:security-lake-audit-ingestion
npm run synth:observability
npm run ci
```

`npm test` remains the convenience command for the root CDK/repository-tooling
Jest tests and now also invokes test scripts in npm workspaces. CI shows
reusable packages, operator automation, deployable apps/root infrastructure,
tooling, and offline synthesis as separate checks so a failure identifies the
owning boundary.

The repository is also the root of an npm workspace. Deployable composition
roots belong under `apps/*`, reusable capabilities under `packages/*`, and
operator or CI commands under `automation/*`.
The existing custom audit lake remains at
[`apps/legacy-audit-demo`](apps/legacy-audit-demo/README.md). The new
[`apps/audit-account`](apps/audit-account/README.md) composition root and
[`automation/audit-account-operator`](automation/audit-account-operator/README.md)
share reusable configuration and account-preflight packages. Package-local
commands are available alongside root compatibility commands. Run
`npm run validate:workspace-boundaries` to enforce the dependency direction:
apps and automation may consume packages, while those top-level layers remain
independent and packages never depend on either one.

The disposable
[`apps/security-lake-firehose-spike`](apps/security-lake-firehose-spike/README.md)
workspace validates the proposed managed ingestion path before it is promoted
into reusable infrastructure. Its offline synth uses fake source output; follow
the [feasibility runbook](docs/operations/security-lake-firehose-feasibility.md)
before any live action.

`npm run validate:artifact-copy` is credential-free and performs no registry
mutation. It validates strict single-manifest copy and existing-content
verification mechanics, the no-shell Skopeo adapter contract, and the sanitized
CLI boundary. The live invocation accepts a strict versioned request file and a
separate trusted `--skopeo-executable` argument through
`npm run copy:artifact`; candidate policy, operation selection, binary pinning,
trusted destination selection, credentials, and orchestration remain private
environment-repository work. See
[`automation/artifact-copy/README.md`](automation/artifact-copy/README.md) for
the request schema, credential-free compiled-runtime handoff, and stable exit
classifications.

`npm run synth:ecr-contract` uses a fake account, fake repository, and all-zero
digest with `--no-lookups`. It proves the CDK app accepts an immutable image
contract offline; it does not prove the image exists in AWS.

`npm run validate:artifact-foundation-cleanup` is credential-free. The live
read-only cleanup-readiness check is separate:

```bash
npm run cleanup:artifact-foundation
```

Follow the controlling
[artifact-foundation runbook](docs/operations/aws-artifact-foundation.md) before
deploying, verifying, or finally deleting the persistent foundation.

## AWS Operator Access

For the GitHub admission-role expansion and its independent rollout, see
[container admission permissions](docs/operations/container-admission-permissions.md).

Before a real AWS deployment, complete the
[standalone-account access bootstrap](docs/operations/standalone-account-access-bootstrap.md).
It creates the dedicated MFA-backed `movie-platform-demo` Identity Center
profile and the private target file used by the read-only safety gate.

```bash
export AWS_PROFILE=movie-platform-demo
export AWS_REGION=eu-central-1

aws sso login --profile "$AWS_PROFILE"
npm run preflight:aws
```

The preflight must pass before each short group of AWS mutations. Keep real
account and role values in the operator-owned JSON target outside Git. Follow
the [artifact-foundation runbook](docs/operations/aws-artifact-foundation.md)
for the persistent ECR boundary. New workload deployments remain
[paused](#shared-environment).

## Artifact Foundation Workflow

The foundation has its own CDK entrypoint and does not require workload context:

```bash
npm run cdk:foundation -- synth ArtifactFoundationStack --no-lookups
npm run preflight:aws
npm run cdk:foundation -- diff ArtifactFoundationStack

npm run preflight:aws
npm run cdk:foundation -- deploy ArtifactFoundationStack
```

The deploy command creates the persistent, termination-protected ECR
destinations. The private `movie-platform-environments` repository selects the
approved immutable GHCR candidates and hands their exact ECR digests to the
workload deployment. This repository does not build sibling application source.

Routine demo teardown must not run a foundation destroy command. Final project
cleanup uses the separate guarded workflow described in the
[artifact-foundation runbook](docs/operations/aws-artifact-foundation.md#guarded-final-cleanup).

## GitHub OIDC Trust Workflow

The GitHub trust roles have their own CDK entrypoint so changing private
workflow identities does not couple their lifecycle to the persistent artifact
repository or the disposable workload stack. The public repository contains
only fake test bindings:

```bash
npm run synth:github-oidc-trust
```

Real synthesis requires a private JSON file supplied at runtime:

```bash
npm run cdk -- \
  --app "npx ts-node --prefer-ts-exts bin/github-oidc-trust.ts" \
  synth GitHubOidcTrustStack \
  --no-lookups \
  -c githubOidcTrustConfigFile=/private/path/github-oidc-trust.json
```

The version-1 file provides the CDK bootstrap qualifier and separate exact
GitHub `subject`, repository name and immutable IDs, workflow name, `main` ref,
and GitHub Environment for admission and deployment. Both roles must belong to
the same repository and owner identities, while their workflows and GitHub
Environments must remain separate. The exact `subject` is copied as an opaque
claim so private configuration can use GitHub's supported subject formats.
Wildcards, placeholders, and non-main refs are rejected. Do not commit a real
file, account ID, repository name, or workflow identity here.

The admission role can authenticate to ECR and write/read only the six explicitly
approved, infra-owned container repositories listed in the
[admission runbook](docs/operations/container-admission-permissions.md).
Adding a foundation catalog entry does not automatically grant admission access.
The environment consumer owns evidence verification and current vulnerability
policy; evidence-version changes do not add AWS permissions. The deployment entry
role has no admission permission; it can assume only the selected account and Region's
exact modern CDK bootstrap roles. The bootstrap `CloudFormationExecutionRole`
still determines effective deployment authority and requires a separate live
policy review before use.

This repository currently validates and synthesizes the trust mechanics only.
Do not deploy or assume these roles without an explicit reviewed private
binding and user authorization.

## Application Image Contract

Standalone synth/deploy maps each environment release component's
`destinationImageReference` and `deploymentVersion` to a private-ECR image
reference and service-version context pair:

| Component | Image context | Version context |
| --- | --- | --- |
| Reservation service | `applicationImageReference` | `applicationServiceVersion` |
| Reservation web | `reservationWebImageReference` | `reservationWebServiceVersion` |
| Reservation agent | `reservationAgentImageReference` | `reservationAgentServiceVersion` |
| Reservation MCP | `reservationMcpImageReference` | `reservationMcpServiceVersion` |
| Recommendation MCP | `recommendationMcpImageReference` | `recommendationMcpServiceVersion` |
| Recommendation service | `recommendationServiceImageReference` | `recommendationServiceVersion` |

Every image reference must use its expected repository and be pinned by a
`sha256` digest. Mutable tags are rejected. All six references must encode the
same concrete account and Region supplied through `CDK_DEFAULT_ACCOUNT` and
`CDK_DEFAULT_REGION`. The environment release's `sourceVersion` remains
provenance and must not replace `deploymentVersion` at this boundary.

## Ingress Prefix List

The public ALB and Amazon Managed Grafana workspace both use the same
customer-managed IPv4 prefix list. Create and maintain that prefix list manually
in the target account and Region, then pass its ID with
`-c allowedIngressPrefixListId=<prefix-list-id>`.

Example creation for one trusted `/32`:

```bash
npm run preflight:aws

aws ec2 create-managed-prefix-list \
  --profile "$AWS_PROFILE" \
  --region "$AWS_REGION" \
  --prefix-list-name movie-reservation-platform-aws-demo-ingress \
  --address-family IPv4 \
  --max-entries 10 \
  --entries 'Cidr=<your-public-ip>/32,Description=developer-laptop'
```

To add another trusted `/32`, read the current version and modify the list:

```bash
npm run preflight:aws

aws ec2 describe-managed-prefix-lists \
  --profile "$AWS_PROFILE" \
  --region "$AWS_REGION" \
  --filters Name=prefix-list-name,Values=movie-reservation-platform-aws-demo-ingress \
  --query 'PrefixLists[0].{PrefixListId:PrefixListId,Version:Version}'

aws ec2 modify-managed-prefix-list \
  --profile "$AWS_PROFILE" \
  --region "$AWS_REGION" \
  --prefix-list-id "$ALLOWED_INGRESS_PREFIX_LIST_ID" \
  --current-version '<version>' \
  --add-entries 'Cidr=<new-public-ip>/32,Description=<operator-or-location>'
```

Updating prefix list entries changes who can reach the ALB and Grafana without
redeploying the CDK stack. Keep the list scoped to trusted `/32` entries; do
not add `0.0.0.0/0`.

## Workload CDK Workflow

Use the [offline commands](#shared-environment). The old `topology=demo`
selector is retired. The default emits a shared environment and a workload
that imports it. The environment-only command sets `topology=environment`.
Use the same endpoint options for both stacks.

## Smoke Tooling

These commands describe a previously approved integrated demo. They have
not been verified against the future six-service layout.

```bash
npm run smoke:integrated-demo -- \
  --base-url "$DEMO_BASE_URL" \
  --report .local/integrated-demo-smoke.json
```

Then run the deterministic trace smoke with the same AWS profile and Region:

```bash
AWS_PROFILE="$AWS_PROFILE" AWS_REGION="$AWS_REGION" \
  npm run smoke:xray -- --report /tmp/xray-smoke.json
```

Install `awscurl` once on the laptop, then run the managed-metrics smoke:

```bash
AWS_PROFILE="$AWS_PROFILE" AWS_REGION="$AWS_REGION" \
  npm run smoke:managed-metrics -- --report /tmp/managed-metrics-smoke.json
```

The Container Insights check uses the deployed ECS service name and separately
selects the reservation application container. AMP requests are terminated when
the remaining `MANAGED_METRICS_SMOKE_METRIC_TIMEOUT_SECONDS` budget expires;
a stalled request still produces an `amp_query` failure report.

## Teardown

For a historical demo, use its saved, reviewed assemblies and the matching
[cleanup procedure](docs/operations/audit-demo.md#6-stop-spending-drain-and-destroy-in-order)
with explicit approval. Never substitute newly synthesized templates.

The split requires removing workloads before the shared environment, and
the environment before its foundations. Verify the ALB and interface endpoints
separately. Preserve the CDK bootstrap, prefix list, identity configuration
and retained ECR repositories during routine cleanup. See the
[operations index](docs/operations/README.md#workload-deployment-status).

## Optional Context

Apply `-c enableEcsExec=true` consistently to both environment and workload synthesis.

`enableEcsExec=true` enables ECS Exec on the service, adds the private
`ssmmessages` endpoint, and grants the ECS task role permission to open the SSM
message channels used by Exec. It is off by default to avoid the additional
endpoint cost.

Application metric export defaults to 30 seconds. Use
`-c metricsExportIntervalSeconds=<5-300>` consistently across CDK commands to
test another cadence.

## Reference Docs

For service observability, see the [Grafana symptom alert setup](docs/operations/service-grafana.md)
and [service troubleshooting guide](docs/operations/sre-investigation.md).
The offline renderer creates a dashboard and paused rule; it does not configure
Grafana or grant access. Real alert firing/recovery requires the separate live checks.

- AWS CDK Developer Guide: https://docs.aws.amazon.com/cdk/v2/guide/home.html
- AWS CDK API Reference: https://docs.aws.amazon.com/cdk/api/v2/
- AWS CDK best practices: https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html
- AWS CDK bootstrapping: https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping.html
- AWS CDK testing: https://docs.aws.amazon.com/cdk/v2/guide/testing.html
- ECS Developer Guide: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html
