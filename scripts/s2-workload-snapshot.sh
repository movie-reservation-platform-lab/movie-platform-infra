#!/usr/bin/env bash
# Read a single AC-01/02/03 observation. Invoke in the private case directory.
set -euo pipefail
umask 077
if [[ ${1:-} == --help ]]; then
  echo 'WORKLOAD_PROFILE=<profile> s2-workload-snapshot.sh (from private .local/s2-codepipeline/<session>/<case>)'
  exit 0
fi
root=$(cd "$(dirname "$0")/../.." && pwd -P)
case "$(pwd -P)/" in
  "$root/movie-platform-environments/.local/s2-codepipeline/"*/*/) ;;
  *) echo 'Select the private environments case directory first.' >&2; exit 2 ;;
esac
: "${WORKLOAD_PROFILE:?set verified workload-development profile}"
snapshot=$(mktemp -d "snapshot-$(date -u +%Y%m%dT%H%M%SZ)-XXXX")
read_aws() {
  aws --profile "$WORKLOAD_PROFILE" --region eu-central-1 --no-cli-pager \
    --cli-connect-timeout 5 --cli-read-timeout 15 --output json "$@"
}
read_aws cloudformation describe-stacks --stack-name S2Workload \
  --query 'Stacks[0].Outputs' > "$snapshot/outputs.json"
output() {
  jq -er --arg key "$1" '.[] | select(.OutputKey == $key).OutputValue' "$snapshot/outputs.json"
}
cluster=$(output ClusterNameOutput)
service=$(output ServiceNameOutput)
rule=$(output RuleOutput)
blue=$(output BlueGroupOutput)
green=$(output GreenGroupOutput)
alarm=$(output AlarmNameOutput)
read_aws ecs describe-services --cluster "$cluster" --services "$service" > "$snapshot/service.json"
read_aws elbv2 describe-rules --rule-arns "$rule" > "$snapshot/route.json"
read_aws elbv2 describe-target-health --target-group-arn "$blue" > "$snapshot/blue.json"
read_aws elbv2 describe-target-health --target-group-arn "$green" > "$snapshot/green.json"
read_aws ecs list-service-deployments --cluster "$cluster" --service "$service" \
  --max-results 20 > "$snapshot/deployments.json"
latest=$(jq -er '.serviceDeployments | max_by(.createdAt).serviceDeploymentArn' "$snapshot/deployments.json")
read_aws ecs describe-service-deployments --service-deployment-arns "$latest" > "$snapshot/latest.json"
read_aws ecs list-tasks --cluster "$cluster" --service-name "$service" > "$snapshot/task-list.json"
mapfile -t tasks < <(jq -r '.taskArns[]' "$snapshot/task-list.json")
if (( ${#tasks[@]} )); then
  read_aws ecs describe-tasks --cluster "$cluster" --tasks "${tasks[@]}" > "$snapshot/tasks.json"
fi
read_aws ecs list-task-definitions --family-prefix s2-recommendation > "$snapshot/revisions.json"
read_aws cloudwatch describe-alarms --alarm-names "$alarm" > "$snapshot/alarm.json"
date -u +%FT%TZ > "$snapshot/finished-at"
