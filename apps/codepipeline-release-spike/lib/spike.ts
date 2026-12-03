import { join } from 'node:path';
import { App, CfnOutput, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as cp from 'aws-cdk-lib/aws-codepipeline';
import * as actions from 'aws-cdk-lib/aws-codepipeline-actions';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Asset } from 'aws-cdk-lib/aws-s3-assets';
import { createWorkers } from './projects';
import { createWorkload } from './workload';

export function createSpike(
  app: App,
  deliveryAccount: string,
  workloadAccount: string,
  goodImage: string,
  badImage: string,
) {
  if (
    ![deliveryAccount, workloadAccount].every((a) => /^\d{12}$/.test(a)) ||
    deliveryAccount === workloadAccount
  ) {
    throw new Error('expected distinct delivery and workload account IDs');
  }
  const image =
    /^ghcr\.io\/movie-reservation-platform-lab\/movie-recommendation-service@sha256:[0-9a-f]{64}$/;
  if (!image.test(goodImage) || !image.test(badImage) || goodImage === badImage) {
    throw new Error('expected distinct approved digest references');
  }
  const region = 'eu-central-1';
  // Pin the two scratch subnets for VPC construction and CodeBuild's subnet selection.
  app.node.setContext(`availability-zones:account=${workloadAccount}:region=${region}`, [
    'eu-central-1a',
    'eu-central-1b',
  ]);
  const work = new Stack(app, 'S2Workload', { env: { account: workloadAccount, region } });
  const delivery = new Stack(app, 'S2Delivery', { env: { account: deliveryAccount, region } });
  const asset = new Asset(work, 'ProtectedWorker', {
    path: join(__dirname, '../../../automation/harness-buy-check/cdk.out/s2-worker.js'),
  });
  const artifactBucketName = `s2-release-artifacts-${deliveryAccount}-${region}`;
  const projects = createWorkers(
    work,
    createWorkload(work, goodImage),
    goodImage,
    badImage,
    asset,
    artifactBucketName,
  );
  const disposable = {
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    enforceSSL: true,
    removalPolicy: RemovalPolicy.DESTROY,
    autoDeleteObjects: true,
  };
  const source = new s3.Bucket(delivery, 'Admissions', { ...disposable, versioned: true });
  const key = new kms.Key(delivery, 'ArtifactKey', {
    alias: 'alias/s2-recommendation-artifacts',
    removalPolicy: RemovalPolicy.DESTROY,
  });
  const artifacts = new s3.Bucket(delivery, 'Artifacts', {
    ...disposable,
    encryptionKey: key,
    bucketName: artifactBucketName,
  });
  const admissionHash = new cp.Variable({ variableName: 'AdmissionHash' });
  const pipeline = new cp.Pipeline(delivery, 'Pipeline', {
    pipelineName: 's2-recommendation',
    pipelineType: cp.PipelineType.V2,
    artifactBucket: artifacts,
    crossAccountKeys: true,
    executionMode: cp.ExecutionMode.QUEUED,
    variables: [admissionHash],
    restartExecutionOnUpdate: false,
  });
  const input = new cp.Artifact('Admission');
  pipeline.addStage({
    stageName: 'Input',
    actions: [
      new actions.S3SourceAction({
        actionName: 'PinnedRecord',
        bucket: source,
        bucketKey: 'recommendation/admission.zip',
        output: input,
        trigger: actions.S3Trigger.NONE,
      }),
    ],
  });
  pipeline.addStage({
    stageName: 'Release',
    actions: Object.entries(projects).map(
      ([name, project]) =>
        new actions.CodeBuildAction({
          actionName: name,
          project,
          input,
          runOrder: 1,
          environmentVariables: {
            ATTEMPT: { value: '#{codepipeline.PipelineExecutionId}' },
            ADMISSION_HASH: { value: admissionHash.reference() },
          },
        }),
    ),
  });
  const history = new logs.LogGroup(delivery, 'History', { removalPolicy: RemovalPolicy.DESTROY });
  new events.Rule(delivery, 'ExecutionEvents', {
    eventPattern: { source: ['aws.codepipeline'], detail: { pipeline: [pipeline.pipelineName] } },
    targets: [new targets.CloudWatchLogGroup(history)],
  });
  new CfnOutput(delivery, 'AdmissionBucket', { value: source.bucketName });
  new CfnOutput(delivery, 'EventHistory', { value: history.logGroupName });
  return { work, delivery };
}
