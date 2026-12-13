import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';

import {
  APPLICATION_COMPONENT_INPUTS,
  resolveEnvironmentConfig,
  resolvePlatformConfig,
  resolveTopology,
} from '../lib/config/platform-config';
import { SharedEnvironmentStack } from '../lib/environment-stack';
import { MovieReservationWorkloadStack } from '../lib/infra-stack';

const env = { account: '111111111111', region: 'eu-central-1' };
const context = {
  allowedIngressPrefixListId: 'pl-0123456789abcdef0',
  auditEventBusArn: 'arn:aws:events:eu-central-1:222222222222:event-bus/movie-platform-audit',
};
const imageInputs = Object.fromEntries(
  APPLICATION_COMPONENT_INPUTS.flatMap((input) => [
    [
      input.imageReferenceKey,
      `${env.account}.dkr.ecr.${env.region}.amazonaws.com/${input.repositoryName}@sha256:${'a'.repeat(64)}`,
    ],
    [input.serviceVersionKey, 'test'],
  ]),
);

function sharedTemplate(environmentName: 'aws-demo' | 'development' = 'aws-demo'): Template {
  const app = new cdk.App();
  const stack = new SharedEnvironmentStack(app, 'Shared', {
    env,
    config: { ...resolveEnvironmentConfig(context, env), environmentName },
  });
  const result = app.synth();
  expect(result.manifest.missing ?? []).toEqual([]);
  expect(result.stacks).toHaveLength(1);
  return Template.fromStack(stack);
}

function workloadTemplate(enableTempo = false): Template {
  return Template.fromStack(
    new MovieReservationWorkloadStack(new cdk.App(), 'Consumer', {
      env,
      platformConfig: resolvePlatformConfig({ ...context, ...imageInputs, enableTempo }, env),
      useSharedEnvironment: true,
    }),
  );
}

function exportNames(template: Template): string[] {
  return Object.values<{ Export: { Name: string } }>(template.toJSON().Outputs).map(
    (output) => output.Export.Name,
  );
}

test('the demo remains the default and an unknown topology fails closed', () => {
  expect(resolveTopology(undefined)).toBe('demo');
  expect(() => resolveTopology('splti')).toThrow('topology');
});

test('one owner per resource, even when the stacks are synthesized in separate apps', () => {
  const shared = sharedTemplate();
  const workload = workloadTemplate();
  for (const type of [
    'AWS::EC2::VPC',
    'AWS::ECS::Cluster',
    'AWS::ServiceDiscovery::HttpNamespace',
    'AWS::ElasticLoadBalancingV2::LoadBalancer',
    'AWS::ElasticLoadBalancingV2::Listener',
  ]) {
    shared.resourceCountIs(type, 1);
    workload.resourceCountIs(type, 0);
  }
  for (const type of [
    'AWS::ECS::TaskDefinition',
    'AWS::ECS::Service',
    'AWS::ElasticLoadBalancingV2::TargetGroup',
    'AWS::ElasticLoadBalancingV2::ListenerRule',
  ]) {
    shared.resourceCountIs(type, 0);
    workload.resourceCountIs(type, 1);
  }
  shared.resourceCountIs('AWS::EC2::NatGateway', 0);
  shared.resourceCountIs('AWS::EC2::Subnet', 4);
  shared.resourceCountIs('AWS::EC2::VPCEndpoint', 9);
  workload.resourceCountIs('AWS::EC2::VPCEndpoint', 0);
  workload.resourceCountIs('AWS::EC2::Subnet', 0);

  shared.hasResourceProperties('AWS::ECS::Cluster', {
    ServiceConnectDefaults: { Namespace: Match.anyValue() },
  });
  shared.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
    Port: 80,
    DefaultActions: [{ Type: 'fixed-response', FixedResponseConfig: { StatusCode: '404' } }],
  });
  shared.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    SourcePrefixListId: context.allowedIngressPrefixListId,
    FromPort: 80,
    ToPort: 80,
  });
  for (const template of [shared, workload]) {
    const standalone = Object.values(template.findResources('AWS::EC2::SecurityGroupIngress')).map(
      (rule) => rule.Properties,
    );
    const inline = Object.values(template.findResources('AWS::EC2::SecurityGroup')).flatMap(
      (group) => group.Properties.SecurityGroupIngress ?? [],
    );
    for (const rule of [...standalone, ...inline]) {
      expect(rule.CidrIp).toBeUndefined();
      expect(rule.CidrIpv6).toBeUndefined();
    }
  }
});

test('web forwarding, private tasks and endpoint access use the matching exports', () => {
  const shared = sharedTemplate();
  const workload = workloadTemplate();
  const exports = exportNames(shared);
  const fromShared = (key: string) => {
    const name = `MoviePlatform:aws-demo:${key}`;
    expect(exports).toContain(name);
    return { 'Fn::ImportValue': name };
  };
  workload.hasResourceProperties('AWS::ECS::Service', {
    Cluster: fromShared('ClusterName'),
    NetworkConfiguration: {
      AwsvpcConfiguration: {
        AssignPublicIp: 'DISABLED',
        Subnets: [fromShared('WorkloadSubnet1Id')],
      },
    },
    LoadBalancers: [
      Match.objectLike({ ContainerName: 'movie-reservation-web', ContainerPort: 8088 }),
    ],
  });
  workload.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
    VpcId: fromShared('VpcId'),
    HealthCheckPath: '/health',
    Port: 8088,
    TargetType: 'ip',
  });
  workload.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
    ListenerArn: fromShared('HttpListenerArn'),
    Actions: [Match.objectLike({ Type: 'forward' })],
  });
  const [routeId] = Object.keys(
    workload.findResources('AWS::ElasticLoadBalancingV2::ListenerRule'),
  );
  const [service] = Object.values(workload.findResources('AWS::ECS::Service'));
  expect(service.DependsOn).toContain(routeId);

  workload.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    GroupId: fromShared('EndpointSecurityGroupId'),
    FromPort: 443,
    ToPort: 443,
    SourceSecurityGroupId: Match.anyValue(),
  });
  workload.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    SourceSecurityGroupId: fromShared('AlbSecurityGroupId'),
    FromPort: 8088,
    ToPort: 8088,
  });
  workload.hasOutput('LoadBalancerDnsName', { Value: fromShared('LoadBalancerDnsName') });
  expect(exports).toContain('MoviePlatform:aws-demo:ServiceConnectNamespaceArn');
  expect(exports).toContain('MoviePlatform:aws-demo:EnvironmentHealthAlarmName');
});

test('the optional Tempo attachment uses the shared VPC and both private subnets', () => {
  const workload = workloadTemplate(true);
  workload.resourceCountIs('AWS::EC2::VPC', 0);
  workload.resourceCountIs('AWS::ECS::Cluster', 0);
  workload.resourceCountIs('AWS::ECS::Service', 2);
  workload.hasOutput('GrafanaVpcId', {
    Value: { 'Fn::ImportValue': 'MoviePlatform:aws-demo:VpcId' },
  });
  workload.hasOutput('GrafanaVpcSubnetIds', {
    Value: {
      'Fn::Join': [
        ',',
        [
          { 'Fn::ImportValue': 'MoviePlatform:aws-demo:WorkloadSubnet1Id' },
          { 'Fn::ImportValue': 'MoviePlatform:aws-demo:WorkloadSubnet2Id' },
        ],
      ],
    },
  });
});

test('each environment has distinct names and its health composite tracks both ALB signals', () => {
  for (const name of ['aws-demo', 'development'] as const) {
    const shared = sharedTemplate(name);
    const foundation = name === 'development' ? 'MoviePlatformDevelopment' : 'MoviePlatformAwsDemo';
    const rendered = JSON.stringify(shared.toJSON());
    for (const key of ['AlbAccessLogBucketName', 'AmpWorkspaceArn', 'AuditDeliveryStreamArn']) {
      expect(rendered).toContain(`${foundation}:${key}`);
    }
    if (name === 'development') {
      expect(rendered).not.toContain('MoviePlatformAwsDemo:');
    }
    for (const exported of exportNames(shared)) {
      expect(exported.startsWith(`MoviePlatform:${name}:`)).toBe(true);
    }
    shared.hasResourceProperties('AWS::ECS::Cluster', {
      ClusterName: `movie-reservation-platform-${name}`,
    });
    shared.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
      Name: `${name}-web`,
    });
    shared.hasResourceProperties('AWS::ServiceDiscovery::HttpNamespace', {
      Name: `${name}.services`,
    });
    shared.resourceCountIs('AWS::CloudWatch::CompositeAlarm', 1);
    const [health] = Object.values(shared.findResources('AWS::CloudWatch::CompositeAlarm'));
    expect(health.Properties.AlarmName).toBe(`${name}-environment-health`);
    const rule = JSON.stringify(health.Properties.AlarmRule);
    expect(rule).toContain(' OR ');
    for (const metric of ['HTTPCode_ELB_5XX_Count', 'RejectedConnectionCount']) {
      const alarms = shared.findResources('AWS::CloudWatch::Alarm', {
        Properties: Match.objectLike({
          Namespace: 'AWS/ApplicationELB',
          MetricName: metric,
          TreatMissingData: 'notBreaching',
          Dimensions: [Match.objectLike({ Name: 'LoadBalancer' })],
        }),
      });
      expect(Object.keys(alarms)).toHaveLength(1);
      expect(rule).toContain(Object.keys(alarms)[0]);
    }
  }
});
