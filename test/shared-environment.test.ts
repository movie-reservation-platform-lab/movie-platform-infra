import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';

import {
  APPLICATION_COMPONENT_INPUTS,
  resolveEnvironmentConfig,
  resolvePlatformConfig,
  resolveTopology,
} from '../lib/config/platform-config';
import { importEnvironment, SharedEnvironmentStack } from '../lib/environment-stack';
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

function sharedTemplate(
  environment: 'aws-demo' | 'development' = 'aws-demo',
  enableTempo = false,
): Template {
  const app = new cdk.App();
  const stack = new SharedEnvironmentStack(app, 'Shared', {
    env,
    config: resolveEnvironmentConfig({ ...context, environment, enableTempo }, env),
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
    }),
  );
}

function exportNames(template: Template): string[] {
  return Object.values<{ Export: { Name: string } }>(template.toJSON().Outputs).map(
    (output) => output.Export.Name,
  );
}

test('workload synthesis always uses the shared environment', () => {
  expect(resolveTopology(undefined)).toBe('split');
  expect(resolveTopology('environment')).toBe('environment');
  expect(() => resolveTopology('demo')).toThrow('topology');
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
  shared.resourceCountIs('AWS::EC2::SecurityGroupIngress', 1);
  workload.resourceCountIs('AWS::EC2::SecurityGroupIngress', 2);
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
  const [taskGroup] = service.Properties.NetworkConfiguration.AwsvpcConfiguration.SecurityGroups;
  expect(taskGroup).toEqual({ 'Fn::GetAtt': [expect.any(String), 'GroupId'] });

  workload.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    GroupId: fromShared('EndpointSecurityGroupId'),
    FromPort: 443,
    ToPort: 443,
    SourceSecurityGroupId: taskGroup,
    IpProtocol: 'tcp',
  });
  workload.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    GroupId: taskGroup,
    IpProtocol: 'tcp',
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
    const keys = [
      'VpcId',
      'WorkloadSubnet1Id',
      'WorkloadSubnet2Id',
      'WorkloadRouteTable1Id',
      'WorkloadRouteTable2Id',
      'EndpointSecurityGroupId',
      'AlbSecurityGroupId',
      'ClusterName',
      'HttpListenerArn',
      'LoadBalancerDnsName',
      'ServiceConnectNamespaceArn',
      'EnvironmentHealthAlarmName',
    ];
    expect(exportNames(shared).sort()).toEqual(
      keys.map((key) => `MoviePlatform:${name}:${key}`).sort(),
    );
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

test.each(['', 'prod', 'Development', 1, null])('rejects invalid environment %p', (environment) => {
  expect(() => resolveEnvironmentConfig({ ...context, environment }, env)).toThrow('environment');
});

test('development cannot silently synthesize the demo workload', () => {
  expect(() =>
    resolvePlatformConfig({ ...context, ...imageInputs, environment: 'development' }, env),
  ).toThrow('synth:environment');
});

test('optional development endpoints use only development foundations and tags', () => {
  const template = sharedTemplate('development', true);
  const json = JSON.stringify(template.toJSON());
  expect(json).toContain('MoviePlatformDevelopment:GrafanaDataAccessRoleArn');
  expect(json).not.toContain('MoviePlatformAwsDemo:');
  expect(json).not.toContain('movie-platform-demo');
  expect(json).not.toContain('aws-demo');
  template.hasResourceProperties('AWS::EC2::VPC', {
    Tags: Match.arrayWith([{ Key: 'Environment', Value: 'development' }]),
  });
});

test('only the first isolated subnet has the S3 route and interface endpoints', () => {
  const shared = sharedTemplate();
  const outputs = shared.toJSON().Outputs;
  for (const index of [1, 2]) {
    shared.hasResourceProperties('AWS::EC2::SubnetRouteTableAssociation', {
      SubnetId: outputs[`WorkloadSubnet${index}Id`].Value,
      RouteTableId: outputs[`WorkloadRouteTable${index}Id`].Value,
    });
  }
  expect(outputs.WorkloadSubnet1Id.Value).not.toEqual(outputs.WorkloadSubnet2Id.Value);
  expect(outputs.WorkloadRouteTable1Id.Value).not.toEqual(outputs.WorkloadRouteTable2Id.Value);
  shared.hasResourceProperties('AWS::EC2::VPCEndpoint', {
    VpcEndpointType: 'Gateway',
    ServiceName: Match.anyValue(),
    RouteTableIds: [outputs.WorkloadRouteTable1Id.Value],
  });
  const endpoints = Object.values(shared.findResources('AWS::EC2::VPCEndpoint'));
  const gateway = endpoints.find((e) => e.Properties.VpcEndpointType === 'Gateway');
  expect(JSON.stringify(gateway?.Properties.ServiceName)).toContain('.s3');
  for (const { Properties } of endpoints.filter(
    (e) => e.Properties.VpcEndpointType === 'Interface',
  )) {
    expect(Properties.SubnetIds).toEqual([outputs.WorkloadSubnet1Id.Value]);
    expect(Properties.SecurityGroupIds).toEqual([outputs.EndpointSecurityGroupId.Value]);
  }
});

test.each(['aws-demo', 'development'] as const)(
  'an independent internal API consumes %s without a web route',
  (name) => {
    const app = new cdk.App({ context: {} });
    const consumer = new cdk.Stack(app, 'InternalApi', { env });
    const bindings = importEnvironment(consumer, name);
    expect(bindings).toHaveProperty('serviceConnectNamespaceArn');
    expect(bindings.taskSubnets).toHaveLength(1);
    new cdk.CfnOutput(consumer, 'ClusterName', {
      value: bindings.cluster.clusterName,
    });
    new cdk.CfnOutput(consumer, 'WorkloadSubnet1Id', {
      value: bindings.taskSubnets[0].subnetId,
    });
    new cdk.CfnOutput(consumer, 'ServiceConnectNamespaceArn', {
      value: bindings.serviceConnectNamespaceArn,
    });

    const assembly = app.synth();
    expect(assembly.manifest.missing ?? []).toEqual([]);
    expect(assembly.stacks).toHaveLength(1);
    const template = Template.fromStack(consumer);
    const published = exportNames(sharedTemplate(name));
    for (const key of ['ClusterName', 'WorkloadSubnet1Id', 'ServiceConnectNamespaceArn']) {
      const expected = `MoviePlatform:${name}:${key}`;
      expect(published).toContain(expected);
      template.hasOutput(key, { Value: { 'Fn::ImportValue': expected } });
    }
    for (const type of [
      'AWS::EC2::VPC',
      'AWS::ECS::Cluster',
      'AWS::EC2::SecurityGroupIngress',
      'AWS::ElasticLoadBalancingV2::ListenerRule',
      'AWS::ElasticLoadBalancingV2::TargetGroup',
    ]) {
      template.resourceCountIs(type, 0);
    }
  },
);
