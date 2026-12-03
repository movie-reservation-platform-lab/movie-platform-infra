# S2 operator runbook · recommendation-service in development

## Offline entry point

From the infra root with Node 24 and dependencies installed:

```sh
npm run validate:s2
npm run ci
```

The first command bundles the protected worker, exercises the three release cases with a simulated clock and delayed AWS responses, runs CDK assertions, and synthesizes two stacks using synthetic accounts and digests. Inspect `cdk.out/s2/S2Delivery.template.json` and `S2Workload.template.json`. Never deploy the fixture assembly. Offline results cover worker decisions and the pipeline definition. Actual IAM, traffic, timers, events and billing require the later engineer-operated sessions. [Reviewed plan](../plans/codepipeline-workload-release-spike.md)

## Before a live window

1. In the private environments checkout, create an ignored directory under `.local/s2-codepipeline/<session>/` with permissions restricted to the operator. Keep per-case source records, stack outputs, resource inventory, CloudTrail events, commands, console links and timestamps there. Use a different subdirectory for each attempt. Commit reviewed excerpts only to that private repository. Infra receives only the sanitized case/outcome summary.
2. Confirm both target profiles with STS and the private account records, Frankfurt, usable eu-central-1a and eu-central-1b zones, bootstrap version and deployment trust. Inventory existing stacks, project names, KMS aliases and retained resources. Check two simultaneous Linux CodeBuild slots, Fargate and VPC quotas, outbound GHCR and AWS API reachability. Confirm both approved linux/amd64 image manifests by digest. The fixed CodeBuild buildspec selects AWS Standard 7 / Node 22 and loads a content-addressed worker bundle. Record the CodeBuild image and build IDs alongside the pinned app images. Harness used a separately packaged task image. The protected worker asset uses the workload bootstrap bucket; confirm build-role access, the asset bucket write principals, and its encryption policy. Verify each worker can decrypt via S3 for the delivery artifact and the workload bundle, including S3 Bucket Key contexts. Capture watcher/build startup skew against the four-minute readiness limit. If trust or the bootstrap configuration needs changing, bring that specific diff to the operator.
3. Price one NAT gateway and its traffic/public IPv4, internal ALB, two baseline tasks and overlap, CodeBuild minutes for both workers, V2 action minutes, logs, S3 and KMS. The draft first-window ceiling is USD 5 incremental, allowing three hours including 30 minutes for teardown. Record the forecast and time remaining before each attempt.
4. For a real synth, use the workspace's `cdk` command with `-c deliveryAccount=...`, `-c workloadAccount=...`, `-c goodImage=...`, and `-c badImage=...`. Omit fixture mode. Store the actual cloud assembly and context outside infra, in the private session directory. The two workload zones are explicit so the app can synthesize with lookups disabled. Review the actual templates, trust, worker permissions and resource inventory. Obtain separate approval for provisioning, each execution or retry, and cleanup under #101.
5. Under deploy approval, provision S2Workload then S2Delivery with the verified deployment roles and the reviewed assembly. Capture stack outputs and baseline snapshot. The ALB is internal. The watcher samples tasks directly on port 8082. Listener weights and target health provide independent evidence of how service traffic would route. Startup intentionally leaves the named deployment alarm disabled until a fresh watcher has made the alarm OK. The protected release arms it before changing the service. Confirm two healthy baseline tasks on the expected revision/digest and no other active execution before each start.

For the approved targets, a synthesis from the infra root takes this form. Set the variables from the verified private records, including an absolute `SESSION_DIR` under the private environments checkout:

```sh
npm run cdk -w @movie-platform/codepipeline-release-spike -- synth --no-lookups \
  --output "$SESSION_DIR/assembly" -c deliveryAccount="$DELIVERY_ACCOUNT" \
  -c workloadAccount="$WORKLOAD_ACCOUNT" -c goodImage="$GOOD_IMAGE" -c badImage="$BAD_IMAGE"
```

## Prepare and submit one admission

Run in the private per-case directory. Set `CASE_ID` to `blocked`, `good` or `bad`, `IMAGE` to that case's approved full GHCR digest reference (blocked uses good), and `RECIPE` to the original **RecipeOutput** from S2Workload. Keep this recipe pinned across all three cases, even after ECS starts serving a newly registered revision. Set `BUCKET` from S2Delivery's **AdmissionBucket** output and `DELIVERY_PROFILE` to the verified delivery profile.

```sh
jq -n --arg caseId "$CASE_ID" --arg image "$IMAGE" --arg recipe "$RECIPE" \
  '{component:"recommendation-service",environment:"development",policy:"s2-v1",
    mode:"revert",caseId:$caseId,image:$image,recipe:$recipe}' > admission.json
zip -j admission.zip admission.json
record_hash=$(sha256sum admission.json | cut -d' ' -f1)
```

Use a fresh archive containing only admission.json. After authorization upload the object and start the pipeline with both its **S3 object version** and the hash of the **JSON bytes**. The source action has polling disabled. CodeBuild reads the admitted data and fetches its executable separately from the protected deployment asset.

```sh
version=$(aws --profile "$DELIVERY_PROFILE" --region eu-central-1 s3api put-object \
  --bucket "$BUCKET" --key recommendation/admission.zip --body admission.zip \
  --query VersionId --output text)
aws --profile "$DELIVERY_PROFILE" --region eu-central-1 codepipeline start-pipeline-execution \
  --name s2-recommendation \
  --source-revisions "actionName=PinnedRecord,revisionType=S3_OBJECT_VERSION_ID,revisionValue=$version" \
  --variables "name=AdmissionHash,value=$record_hash" > execution.json
```

Begin runtime observation **before** submission. Each CodeBuild action conditionally claims its execution ID once. For a retry, first reconcile the old builds, deployment, weights and tasks, then obtain approval for a new execution. Do not use retry-stage or start the projects directly. Canceling a build does not cancel an ECS deployment.

## Observe one run

If the release fails before a candidate appears, the S2 watcher exits after ten minutes on the baseline. Link that exit to the original release failure. The readiness wait retries transient AWS reads within its original deadline. Authorization and malformed observations fail immediately.

From the private case directory, use [the read-only snapshot command](../../scripts/s2-workload-snapshot.sh) for before/after readback and the routing timeline. For example, in a second terminal with `INFRA` pointing to this checkout and `WORKLOAD_PROFILE` exported:

```bash
for ((sample=0; sample<150; sample++)); do
  "$INFRA/scripts/s2-workload-snapshot.sh" || break
  sleep 5
done
```

Stop the loop after the terminal snapshot. Each timestamped directory contains the raw calls for one sample. A partial directory without `finished-at` identifies an interrupted sample. CloudTrail activity, alarm transition history and pipeline/build details still need separate capture.

Use the delivery profile for pipeline history and S2Delivery's **EventHistory** log group. With the workload profile, take timestamped snapshots before the run, during the 10% canary, on the full shift, through the five-minute bake and after settling. For the bad case, start polling before the first 5xx; a later terminal read cannot reconstruct earlier listener weights. Use the workload stack's output values and keep a UTC timestamp with each sample:

| Read | What to save |
|---|---|
| ECS describe-services, list-service-deployments and describe-service-deployments | Deployment identity, native lifecycle, alarm/rollback reason, recipe and task-definition pointers. |
| ELBv2 describe-rules on RuleOutput and describe-target-health on BlueGroupOutput and GreenGroupOutput | Forward weights and healthy target addresses. |
| ECS list-tasks for the service and describe-tasks for those ARNs | Task IDs, task-definition revisions, private addresses and the recommendation container's imageDigest. Join the IP and timestamp to watcher HTTP logs. |
| CloudWatch describe-alarm-history on AlarmNameOutput | Alarm transition times. Preserve the CodeBuild watch/release log streams and terminal JSON. |
| CodePipeline get-pipeline-execution and list-action-executions filtered by execution ID | Pinned source version, pipeline and action results, external build IDs. Join pipeline, stage and action EventBridge samples using execution ID and action execution ID as available. Use CodeBuild batch-get-builds for worker minutes. |

1. **AC-01 blocked.** The watcher deliberately withholds its receipt. Release readiness expires. Require the release log to show the 15-second readiness deadline and “watcher receipt absent”. Treat asset download, AWS authorization, and malformed-response errors as inconclusive. Then compare task-family revisions, deployment IDs and both serving tasks before/after, and check release-role CloudTrail activity for RegisterTaskDefinition and UpdateService. Delayed audit evidence leaves the case unverified until it arrives. Record the observed alarm state at rejection. Characterize stale receipts and other non-OK states offline.
2. **AC-02 good.** The worker waits for the current execution's receipt. Confirm probes on the new revision during canary and bake. The approved good image may equal the baseline image. Use revision plus task identity to attribute the responses. Require pipeline success, full routing to the two healthy new tasks and both digests matching admission.
3. **AC-03 bad.** Verify readiness stayed healthy and a candidate served a recommendation 5xx during active rollout. Require alarm history, failed pipeline/action, ECS rollback, restored routing and both original-revision tasks on the known-good digest. The protected release logs its runtime result before terminal routing verification. A runtime result followed by action-failed leaves routing unverified. Require the routing-verified event for terminal worker evidence. If it fails before verification, read runtime independently and record the incomplete worker evidence.

Give a second engineer only the AC-03 execution ID. Record elapsed time and links needed to identify admission/digest, failed signal/time, traffic split then, and serving digest afterward. Target ten minutes. Record action and build minutes separately, including parallel waits, resource lifetime and estimated cost. Label any later measured bill separately. Stop this session after the three comparison cases.

### Open the workload build from the delivery execution

In the delivery account, open the execution's Release stage and copy the provider link for the failed action (watch or release). The link identifies the region and build, but the browser can still be signed into delivery. In the AWS access portal, create a console shortcut with the workload account, your workload permission set, and that exact build link as the destination. Open the shortcut and verify the build ID against the action's external execution ID. Keep generated shortcuts with the private attempt record.

## Teardown and readback

Under separate cleanup approval, ensure both builds and any release have settled. Save the inventory, journal and event samples before destroying S2Delivery and then S2Workload. Compare the original inventory with readback from both accounts: pipeline, workers, receipt table, log groups, event rule, temporary roles/grants, buckets and versions, KMS key deletion state, VPC/NAT/ENIs, ALB/groups, services/tasks and cluster. Check dynamically registered task-definition revisions separately: enumerate the exact S2 family, confirm experiment ownership, deregister active spike revisions and record any pending deletion. Account for the content-addressed worker asset and any provider logs left in shared bootstrap resources. Remove only independently identified spike leftovers under approval. Keep pre-existing accounts and shared bootstrap resources. Record residual resources, deletion windows, costs and owner. Unverified items stay open.
