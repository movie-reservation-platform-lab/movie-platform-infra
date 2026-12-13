import * as cdk from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as discovery from 'aws-cdk-lib/aws-servicediscovery';
import type { Construct } from 'constructs';

import { type EnvironmentConfig, WORKLOAD_AZ_COUNT } from './config/platform-config';
import { createEnvironmentResources, environmentZones } from './environment-resources';

interface SharedEnvironmentProps extends cdk.StackProps {
  readonly config: EnvironmentConfig;
}

function exportName(environment: EnvironmentConfig['environmentName'], key: string): string {
  return `MoviePlatform:${environment}:${key}`;
}

/** The listener remains usable even with no workloads attached. */
export class SharedEnvironmentStack extends cdk.Stack {
  public override get availabilityZones(): string[] {
    return environmentZones(this.region);
  }

  constructor(scope: Construct, id: string, props: SharedEnvironmentProps) {
    super(scope, id, props);
    const { config } = props;
    const { environmentName } = config;

    cdk.Tags.of(this).add('Project', 'golden-path-ecs-template');
    cdk.Tags.of(this).add('Platform', config.platformName);
    cdk.Tags.of(this).add('Environment', environmentName);

    const { vpc, cluster, listener, loadBalancer, albSecurityGroup, endpointSecurityGroup } =
      createEnvironmentResources(this, config);
    listener.addAction('Unmatched', { action: elbv2.ListenerAction.fixedResponse(404) });

    const namespace = cluster.addDefaultCloudMapNamespace({
      name: `${environmentName}.services`,
      type: discovery.NamespaceType.HTTP,
      useForServiceConnect: true,
    });

    const health = this.addEnvironmentHealth(environmentName, loadBalancer);
    const outputs = {
      VpcId: vpc.vpcId,
      WorkloadSubnet1Id: vpc.isolatedSubnets[0].subnetId,
      WorkloadSubnet2Id: vpc.isolatedSubnets[1].subnetId,
      WorkloadRouteTable1Id: vpc.isolatedSubnets[0].routeTable.routeTableId,
      WorkloadRouteTable2Id: vpc.isolatedSubnets[1].routeTable.routeTableId,
      EndpointSecurityGroupId: endpointSecurityGroup.securityGroupId,
      AlbSecurityGroupId: albSecurityGroup.securityGroupId,
      ClusterName: cluster.clusterName,
      HttpListenerArn: listener.listenerArn,
      LoadBalancerDnsName: loadBalancer.loadBalancerDnsName,
      ServiceConnectNamespaceArn: namespace.namespaceArn,
      EnvironmentHealthAlarmName: health.alarmName,
    };

    for (const [key, value] of Object.entries(outputs)) {
      new cdk.CfnOutput(this, key, { value, exportName: exportName(environmentName, key) });
    }
  }

  private addEnvironmentHealth(name: string, alb: elbv2.ApplicationLoadBalancer) {
    const metricOptions = { period: cdk.Duration.minutes(1), statistic: 'Sum' };
    const errorPolicy = {
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    };
    const errors = new cloudwatch.Alarm(this, 'LoadBalancerErrors', {
      ...errorPolicy,
      metric: alb.metrics.httpCodeElb(elbv2.HttpCodeElb.ELB_5XX_COUNT, metricOptions),
    });
    const rejected = new cloudwatch.Alarm(this, 'RejectedConnections', {
      ...errorPolicy,
      metric: alb.metrics.rejectedConnectionCount(metricOptions),
    });

    return new cloudwatch.CompositeAlarm(this, 'EnvironmentHealth', {
      compositeAlarmName: `${name}-environment-health`,
      alarmRule: cloudwatch.AlarmRule.anyOf(errors, rejected),
    });
  }
}

/** Import into consumer scope so CDK attaches ingress and forwarding rules to the workload. */
export function importEnvironment(
  scope: cdk.Stack,
  environment: EnvironmentConfig['environmentName'],
) {
  const read = (key: string) => cdk.Fn.importValue(exportName(environment, key));
  const vpc = ec2.Vpc.fromVpcAttributes(scope, 'EnvironmentVpc', {
    vpcId: read('VpcId'),
    availabilityZones: environmentZones(scope.region),
    isolatedSubnetIds: [read('WorkloadSubnet1Id'), read('WorkloadSubnet2Id')],
    isolatedSubnetRouteTableIds: [read('WorkloadRouteTable1Id'), read('WorkloadRouteTable2Id')],
    isolatedSubnetNames: ['workload'],
  });
  const cluster = ecs.Cluster.fromClusterAttributes(scope, 'EnvironmentCluster', {
    vpc,
    clusterName: read('ClusterName'),
    hasEc2Capacity: false,
  });
  const albSecurityGroup = ec2.SecurityGroup.fromSecurityGroupId(
    scope,
    'AlbSecurityGroup',
    read('AlbSecurityGroupId'),
    { mutable: false },
  );
  const endpointSecurityGroup = ec2.SecurityGroup.fromSecurityGroupId(
    scope,
    'EndpointSecurityGroup',
    read('EndpointSecurityGroupId'),
  );
  const listener = elbv2.ApplicationListener.fromApplicationListenerAttributes(
    scope,
    'HttpListener',
    {
      listenerArn: read('HttpListenerArn'),
      securityGroup: albSecurityGroup,
      defaultPort: 80,
    },
  );
  return {
    vpc,
    cluster,
    listener,
    albSecurityGroup,
    endpointSecurityGroup,
    taskSubnets: vpc.isolatedSubnets.slice(0, WORKLOAD_AZ_COUNT),
    serviceConnectNamespaceArn: read('ServiceConnectNamespaceArn'),
    loadBalancerDnsName: read('LoadBalancerDnsName'),
  };
}
