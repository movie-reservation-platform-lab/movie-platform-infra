import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';

import type { EnvironmentConfig } from './config/platform-config';
import { importFoundationOutput } from './stack-bindings';

export const AMP_REMOTE_WRITE_ACTIONS = ['aps:RemoteWrite'];
const STS_IDENTITY_ACTIONS = ['sts:GetCallerIdentity'];
export const XRAY_WRITE_ACTIONS = ['xray:PutTraceSegments', 'xray:PutTelemetryRecords'];

/** Producer and consumers must agree on the order of the two exported subnets,
 * even when a consumer has no cached account AZs or knows about more zones. */
export function environmentZones(region: string): string[] {
  return [cdk.Fn.select(0, cdk.Fn.getAzs(region)), cdk.Fn.select(1, cdk.Fn.getAzs(region))];
}

export function createEnvironmentResources(scope: cdk.Stack, platformConfig: EnvironmentConfig) {
  const vpc = new ec2.Vpc(scope, 'Vpc', {
    vpcName: `${platformConfig.environmentName}-vpc`,
    maxAzs: platformConfig.vpcMaxAzs,
    natGateways: 0,
    subnetConfiguration: [
      {
        name: 'public',
        subnetType: ec2.SubnetType.PUBLIC,
        cidrMask: 24,
      },
      {
        name: 'workload',
        subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
        cidrMask: 24,
      },
    ],
  });

  const workloadSubnets = vpc
    .selectSubnets({ subnetGroupName: 'workload' })
    .subnets.slice(0, platformConfig.workloadAzCount);

  if (workloadSubnets.length !== platformConfig.workloadAzCount) {
    throw new Error(
      `Expected ${platformConfig.workloadAzCount} workload subnet, found ${workloadSubnets.length}.`,
    );
  }

  const workloadSubnetSelection: ec2.SubnetSelection = {
    subnets: workloadSubnets,
  };

  const albSecurityGroup = new ec2.SecurityGroup(scope, 'AlbSecurityGroup', {
    vpc,
    description: 'Allows restricted HTTP ingress to the public ALB',
  });

  albSecurityGroup.addIngressRule(
    ec2.Peer.prefixList(platformConfig.allowedIngressPrefixListId),
    ec2.Port.tcp(80),
    'HTTP access restricted by customer-managed prefix list',
  );

  const endpointSecurityGroup = new ec2.SecurityGroup(scope, 'EndpointSecurityGroup', {
    vpc,
    description: 'Allows private ECS tasks to reach interface VPC endpoints',
  });

  const clusterName = `${platformConfig.platformName}-${platformConfig.environmentName}`;

  const cluster = new ecs.Cluster(scope, 'ApplicationCluster', {
    vpc,
    clusterName,
    containerInsightsV2: ecs.ContainerInsights.ENHANCED,
  });

  const loadBalancer = new elbv2.ApplicationLoadBalancer(scope, 'LoadBalancer', {
    vpc,
    internetFacing: true,
    crossZoneEnabled: true,
    loadBalancerName: `${platformConfig.environmentName}-web`,
    securityGroup: albSecurityGroup,
    vpcSubnets: {
      subnetType: ec2.SubnetType.PUBLIC,
    },
  });

  loadBalancer.setAttribute('access_logs.s3.enabled', 'true');

  loadBalancer.setAttribute(
    'access_logs.s3.bucket',
    importFoundationOutput('AlbAccessLogBucketName', platformConfig.environmentName),
  );

  loadBalancer.setAttribute('access_logs.s3.prefix', 'alb');

  addEndpoints(vpc, workloadSubnetSelection, endpointSecurityGroup, platformConfig);
  const listener = loadBalancer.addListener('HttpListener', {
    port: 80,
    protocol: elbv2.ApplicationProtocol.HTTP,
    open: false,
  });

  return {
    vpc,
    cluster,
    endpointSecurityGroup,
    albSecurityGroup,
    listener,
    loadBalancer,
  };
}

function addEndpoints(
  vpc: ec2.Vpc,
  workloadSubnetSelection: ec2.SubnetSelection,
  endpointSecurityGroup: ec2.SecurityGroup,
  platformConfig: EnvironmentConfig,
): void {
  const ampArn = importFoundationOutput('AmpWorkspaceArn', platformConfig.environmentName);
  const auditStreamArn = importFoundationOutput(
    'AuditDeliveryStreamArn',
    platformConfig.environmentName,
  );

  vpc.addGatewayEndpoint('S3Endpoint', {
    service: ec2.GatewayVpcEndpointAwsService.S3,
    subnets: [workloadSubnetSelection],
  });

  const interfaceEndpointProps = {
    subnets: workloadSubnetSelection,
    securityGroups: [endpointSecurityGroup],
    privateDnsEnabled: true,
    open: false,
  };

  vpc.addInterfaceEndpoint('EcrApiEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.ECR,
  });

  vpc.addInterfaceEndpoint('EcrDockerEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.ECR_DOCKER,
  });

  vpc.addInterfaceEndpoint('CloudWatchLogsEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS,
  });

  const xrayEndpoint = vpc.addInterfaceEndpoint('XRayEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.XRAY,
  });

  xrayEndpoint.addToPolicy(
    new iam.PolicyStatement({
      principals: [new iam.AnyPrincipal()],
      actions: XRAY_WRITE_ACTIONS,
      resources: ['*'],
    }),
  );

  if (platformConfig.enableTempo) {
    xrayEndpoint.addToPolicy(
      new iam.PolicyStatement({
        principals: [new iam.AnyPrincipal()],
        resources: ['*'],
        actions: [
          'xray:BatchGetTraces',
          'xray:GetGroups',
          'xray:GetInsight',
          'xray:GetInsightEvents',
          'xray:GetInsightImpactGraph',
          'xray:GetInsightSummaries',
          'xray:GetServiceGraph',
          'xray:GetTimeSeriesServiceStatistics',
          'xray:GetTraceGraph',
          'xray:GetTraceSummaries',
        ],
      }),
    );
  }

  const ampWorkspaceEndpoint = vpc.addInterfaceEndpoint('AmpWorkspaceEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.PROMETHEUS_WORKSPACES,
  });

  ampWorkspaceEndpoint.addToPolicy(
    new iam.PolicyStatement({
      principals: [new iam.AnyPrincipal()],
      actions: AMP_REMOTE_WRITE_ACTIONS,
      resources: [ampArn],
    }),
  );

  if (platformConfig.enableTempo) {
    ampWorkspaceEndpoint.addToPolicy(
      new iam.PolicyStatement({
        principals: [new iam.AnyPrincipal()],
        resources: [ampArn],
        actions: ['aps:QueryMetrics', 'aps:GetLabels', 'aps:GetMetricMetadata', 'aps:GetSeries'],
      }),
    );

    // AMG sends all data-source requests through its VPC attachment, not just Tempo.
    for (const [id, service] of [
      ['CloudWatchMetricsEndpoint', ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_MONITORING],
      ['Ec2Endpoint', ec2.InterfaceVpcEndpointAwsService.EC2],
      ['AmpControlEndpoint', ec2.InterfaceVpcEndpointAwsService.PROMETHEUS],
    ] as const) {
      vpc.addInterfaceEndpoint(id, { ...interfaceEndpointProps, service });
    }
  }

  const firehoseEndpoint = vpc.addInterfaceEndpoint('FirehoseEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.KINESIS_FIREHOSE,
  });

  firehoseEndpoint.addToPolicy(
    new iam.PolicyStatement({
      principals: [new iam.AnyPrincipal()],
      actions: ['firehose:PutRecordBatch'],
      resources: [auditStreamArn],
    }),
  );

  const eventBridgeEndpoint = vpc.addInterfaceEndpoint('EventBridgeEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.EVENTBRIDGE,
  });

  eventBridgeEndpoint.addToPolicy(
    new iam.PolicyStatement({
      principals: [new iam.AnyPrincipal()],
      actions: ['events:PutEvents'],
      resources: [platformConfig.auditPublisher.eventBusArn],
    }),
  );

  if (platformConfig.demoAuthEnabled) {
    const secretsEndpoint = vpc.addInterfaceEndpoint('SecretsManagerEndpoint', {
      ...interfaceEndpointProps,
      service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
    });

    secretsEndpoint.addToPolicy(
      new iam.PolicyStatement({
        principals: [new iam.AnyPrincipal()],
        actions: ['secretsmanager:GetSecretValue'],
        resources: [platformConfig.demoAuthSecretArn!],
      }),
    );
  }

  const stsEndpoint = vpc.addInterfaceEndpoint('StsEndpoint', {
    ...interfaceEndpointProps,
    service: ec2.InterfaceVpcEndpointAwsService.STS,
  });

  stsEndpoint.addToPolicy(
    new iam.PolicyStatement({
      principals: [new iam.AnyPrincipal()],
      actions: STS_IDENTITY_ACTIONS,
      resources: ['*'],
    }),
  );

  if (platformConfig.enableTempo) {
    stsEndpoint.addToPolicy(
      new iam.PolicyStatement({
        principals: [new iam.AnyPrincipal()],
        actions: ['sts:AssumeRole'],
        resources: [
          importFoundationOutput('GrafanaDataAccessRoleArn', platformConfig.environmentName),
        ],
      }),
    );
  }

  if (platformConfig.enableEcsExec) {
    vpc.addInterfaceEndpoint('SsmMessagesEndpoint', {
      ...interfaceEndpointProps,
      service: ec2.InterfaceVpcEndpointAwsService.SSM_MESSAGES,
    });
  }
}
