import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { createSpike } from '../lib/spike';

const deliveryAccount = '111111111111',
  workAccount = '222222222222';
const repo = 'ghcr.io/movie-reservation-platform-lab/movie-recommendation-service@sha256:';
const { work, delivery } = createSpike(
  new App(),
  deliveryAccount,
  workAccount,
  repo + '1'.repeat(64),
  repo + '2'.repeat(64),
);
const pipeline = Template.fromStack(delivery);
const workload = Template.fromStack(work);

test('manual V2 executions consume one admission and start both workload actions in parallel', () => {
  const [resource] = Object.values(pipeline.findResources('AWS::CodePipeline::Pipeline'));
  const props = resource.Properties;
  expect(props).toMatchObject({
    PipelineType: 'V2',
    ExecutionMode: 'QUEUED',
    Variables: [{ Name: 'AdmissionHash' }],
  });
  expect(props.ArtifactStore.EncryptionKey.Type).toBe('KMS');
  expect(props.Stages[0].Actions[0].Configuration.PollForSourceChanges).toBe(false);
  expect(props.Stages[1].Actions.map((a: { Name: string }) => a.Name)).toEqual([
    'watch',
    'release',
  ]);
  for (const action of props.Stages[1].Actions) {
    expect(action.RunOrder).toBe(1);
    expect(action.InputArtifacts).toEqual([{ Name: 'Admission' }]);
    expect(JSON.stringify(action.RoleArn)).toContain(workAccount);
    expect(action.Configuration.EnvironmentVariables).toContain(
      '#{codepipeline.PipelineExecutionId}',
    );
  }
  pipeline.hasResourceProperties('AWS::Events::Rule', {
    EventPattern: { source: ['aws.codepipeline'] },
  });
});

test('two private workers use protected commands and independent roles; only release can mutate ECS', () => {
  const workers = Object.values(workload.findResources('AWS::CodeBuild::Project'));
  expect(workers).toHaveLength(2);
  const roles = new Set<string>();
  for (const worker of workers) {
    const p = worker.Properties;
    const roleId = p.ServiceRole['Fn::GetAtt'][0];
    roles.add(roleId);
    expect(p.VpcConfig.Subnets).toHaveLength(2);
    expect(JSON.stringify(p.Source.BuildSpec)).toContain('/tmp/s2-worker.cjs');
    const policies = Object.values(workload.findResources('AWS::IAM::Policy')).filter((item) =>
      item.Properties.Roles.some((r: { Ref: string }) => r.Ref === roleId),
    );
    const text = JSON.stringify(policies);
    expect(text.includes('ecs:UpdateService')).toBe(p.Name.endsWith('-release'));
    expect(text.includes('iam:PassRole')).toBe(p.Name.endsWith('-release'));
    expect(text.includes('cloudwatch:PutMetricData')).toBe(p.Name.endsWith('-watch'));
  }
  expect(roles.size).toBe(2);
});

test('workload matches the Harness traffic, bake, alarm and task-count baseline', () => {
  workload.hasResourceProperties('AWS::ECS::Service', {
    DesiredCount: 2,
    DeploymentConfiguration: {
      Strategy: 'CANARY',
      CanaryConfiguration: { CanaryPercent: 10, CanaryBakeTimeInMinutes: 5 },
      BakeTimeInMinutes: 5,
      Alarms: { Enable: false, Rollback: true, AlarmNames: Match.anyValue() },
    },
  });
  workload.hasResourceProperties('AWS::CloudWatch::Alarm', {
    Period: 10,
    Threshold: 1,
    TreatMissingData: 'breaching',
  });
});

test('cross-account build roles trust the pipeline and worker writes use the runtime key formats', () => {
  const [pipe] = Object.values(pipeline.findResources('AWS::CodePipeline::Pipeline'));
  const actions = pipe.Properties.Stages[1].Actions;
  const roleNames = Object.values(workload.findResources('AWS::IAM::Role'));
  for (const action of actions) {
    const role = roleNames.find(
      (r) =>
        r.Properties.RoleName && JSON.stringify(action.RoleArn).includes(r.Properties.RoleName),
    )!;
    const pipelineRole = Object.values(pipeline.findResources('AWS::IAM::Role')).find((r) =>
      JSON.stringify(r.Properties.AssumeRolePolicyDocument).includes('codepipeline.amazonaws.com'),
    )!;
    const [trust] = role.Properties.AssumeRolePolicyDocument.Statement;
    expect(JSON.stringify(trust.Condition.ArnEquals['aws:PrincipalArn'])).toContain(
      pipelineRole.Properties.RoleName,
    );
  }
  for (const project of Object.values(workload.findResources('AWS::CodeBuild::Project'))) {
    const policies = Object.values(workload.findResources('AWS::IAM::Policy')).filter((p) =>
      p.Properties.Roles.some(
        (r: { Ref: string }) => r.Ref === project.Properties.ServiceRole['Fn::GetAtt'][0],
      ),
    );
    const statements = policies.flatMap((p) => p.Properties.PolicyDocument.Statement);
    const keys = statements.find((s) => s.Action === 'dynamodb:UpdateItem').Condition[
      'ForAllValues:StringLike'
    ]['dynamodb:LeadingKeys'];
    expect(keys).toEqual(
      project.Properties.Name.endsWith('-watch')
        ? ['claim#*#watch', '*#good#watch', '*#bad#watch']
        : ['claim#*#release'],
    );
    const denies = statements.filter(
      (s) => s.Effect === 'Deny' && s.Action === 'kms:Decrypt' && s.Resource === '*',
    );
    const join = (...parts: unknown[]) => ({ 'Fn::Join': ['', parts] });
    const bucket = (suffix: unknown) => join('arn:', { Ref: 'AWS::Partition' }, suffix);
    expect(denies.map((s) => s.Condition)).toEqual(
      expect.arrayContaining([
        {
          StringNotEquals: {
            'kms:ViaService': join('s3.eu-central-1.', { Ref: 'AWS::URLSuffix' }),
          },
        },
        {
          StringNotLike: {
            'kms:EncryptionContext:aws:s3:arn': [
              bucket(':s3:::s2-release-artifacts-111111111111-eu-central-1'),
              bucket(':s3:::s2-release-artifacts-111111111111-eu-central-1/*'),
              bucket(':s3:::cdk-hnb659fds-assets-222222222222-eu-central-1'),
              bucket(
                expect.stringMatching(
                  /^:s3:::cdk-hnb659fds-assets-222222222222-eu-central-1\/[0-9a-f]{64}\.js$/,
                ),
              ),
            ],
          },
        },
      ]),
    );
  }
});
