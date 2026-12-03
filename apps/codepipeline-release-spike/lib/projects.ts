import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as build from 'aws-cdk-lib/aws-codebuild';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Asset } from 'aws-cdk-lib/aws-s3-assets';
import type { createWorkload } from './workload';

export function createWorkers(
  stack: Stack,
  target: ReturnType<typeof createWorkload>,
  goodImage: string,
  badImage: string,
  asset: Asset,
  artifactBucketName: string,
) {
  const { vpc, cluster, workerSg, recipe, service, alarm, table } = target;
  const config = {
    experimentId: 's2-recommendation',
    region: stack.region,
    cluster: cluster.clusterName,
    service: service.serviceName,
    recipeTaskDefinitionArn: recipe.taskDefinitionArn,
    containerName: 'recommendation',
    goodImage,
    badImage,
    stateTableName: table.tableName,
    probeAlarmName: alarm.alarmName,
  };
  function project(step: 'watch' | 'release') {
    const worker = new build.PipelineProject(stack, step, {
      projectName: 's2-recommendation-' + step,
      vpc,
      securityGroups: [workerSg],
      // Leave time for watcher startup, the runtime's 45-minute bound and terminal routing readback.
      timeout: Duration.minutes(55),
      queuedTimeout: Duration.minutes(5),
      environment: { buildImage: build.LinuxBuildImage.STANDARD_7_0 },
      logging: {
        cloudWatch: {
          logGroup: new logs.LogGroup(stack, step + 'Logs', {
            removalPolicy: RemovalPolicy.DESTROY,
          }),
        },
      },
      environmentVariables: {
        S2_RULE: { value: target.rule.listenerRuleArn },
        TRIAL_RUNTIME_CONFIG: { value: stack.toJsonString(config) },
      },
      buildSpec: build.BuildSpec.fromObject({
        version: '0.2',
        phases: {
          install: { 'runtime-versions': { nodejs: 22 } },
          build: {
            commands: [
              `aws s3 cp "${asset.s3ObjectUrl}" /tmp/s2-worker.cjs`,
              `node /tmp/s2-worker.cjs ${step}`,
            ],
          },
        },
      }),
    });
    asset.grantRead(worker);
    // CDK's cross-account artifact grant allows KMS decrypt on "*". Restrict
    // decrypt to S3 and the two input locations, including S3 Bucket Key contexts.
    const artifactArn = `arn:${stack.partition}:s3:::${artifactBucketName}`;
    for (const conditions of [
      { StringNotEquals: { 'kms:ViaService': `s3.${stack.region}.${stack.urlSuffix}` } },
      {
        StringNotLike: {
          'kms:EncryptionContext:aws:s3:arn': [
            artifactArn,
            artifactArn + '/*',
            asset.bucket.bucketArn,
            asset.bucket.arnForObjects(asset.s3ObjectKey),
          ],
        },
      },
    ]) {
      worker.addToRolePolicy(
        new iam.PolicyStatement({
          effect: iam.Effect.DENY,
          actions: ['kms:Decrypt'],
          resources: ['*'],
          conditions,
        }),
      );
    }
    const allow = (
      actions: string[],
      resources: string[],
      conditions?: iam.PolicyStatementProps['conditions'],
    ) => worker.addToRolePolicy(new iam.PolicyStatement({ actions, resources, conditions }));
    allow(['ecs:DescribeServices', 'ecs:ListServiceDeployments'], [service.serviceArn]);
    allow(['ecs:ListTasks'], ['*'], { ArnEquals: { 'ecs:cluster': cluster.clusterArn } });
    allow(
      ['ecs:DescribeTasks'],
      [
        stack.formatArn({
          service: 'ecs',
          resource: 'task',
          resourceName: cluster.clusterName + '/*',
        }),
      ],
    );
    allow(['cloudwatch:DescribeAlarms'], [alarm.alarmArn]);
    allow(['dynamodb:GetItem'], [table.tableArn]);
    const keys =
      step === 'watch' ? ['claim#*#watch', '*#good#watch', '*#bad#watch'] : ['claim#*#release'];
    allow(['dynamodb:UpdateItem'], [table.tableArn], {
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys },
    });
    if (step === 'watch') {
      allow(['cloudwatch:PutMetricData'], ['*'], {
        StringEquals: { 'cloudwatch:namespace': 'MoviePlatform/ExperimentSandbox' },
      });
    } else {
      allow(
        [
          'ecs:DescribeTaskDefinition',
          'elasticloadbalancing:DescribeRules',
          'elasticloadbalancing:DescribeTargetHealth',
        ],
        ['*'],
      );
      allow(['ecs:RegisterTaskDefinition'], ['*'], {
        StringEquals: { 'aws:RequestTag/ExperimentId': config.experimentId },
      });
      allow(
        ['ecs:TagResource'],
        [
          stack.formatArn({
            service: 'ecs',
            resource: 'task-definition',
            resourceName: recipe.family + ':*',
          }),
        ],
      );
      allow(['ecs:UpdateService'], [service.serviceArn]);
      allow(['iam:PassRole'], [recipe.taskRole.roleArn, recipe.obtainExecutionRole().roleArn], {
        StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' },
      });
    }
    return worker;
  }
  return { watch: project('watch'), release: project('release') };
}
