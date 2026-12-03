import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elb from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as cw from 'aws-cdk-lib/aws-cloudwatch';
import * as db from 'aws-cdk-lib/aws-dynamodb';
import * as logs from 'aws-cdk-lib/aws-logs';

/** Create the isolated two-task workload that both execution engines are evaluated against. */
export function createWorkload(stack: Stack, goodImage: string) {
  const vpc = new ec2.Vpc(stack, 'Vpc', {
    maxAzs: 2,
    natGateways: 1,
  });
  const cluster = new ecs.Cluster(stack, 'Cluster', { vpc, clusterName: 's2-recommendation' });
  const workerSg = new ec2.SecurityGroup(stack, 'WorkerNetwork', { vpc });
  const alb = new elb.ApplicationLoadBalancer(stack, 'Alb', { vpc, internetFacing: false });
  const listener = alb.addListener('Listener', {
    port: 80,
    open: false,
    defaultAction: elb.ListenerAction.fixedResponse(404),
  });
  const group = (id: string) =>
    new elb.ApplicationTargetGroup(stack, id, {
      vpc,
      port: 8082,
      protocol: elb.ApplicationProtocol.HTTP,
      targetType: elb.TargetType.IP,
      healthCheck: { path: '/ready', interval: Duration.seconds(15), healthyThresholdCount: 2 },
      deregistrationDelay: Duration.seconds(10),
    });
  const blue = group('Blue');
  const green = group('Green');
  const rule = new elb.ApplicationListenerRule(stack, 'Route', {
    listener,
    priority: 10,
    conditions: [elb.ListenerCondition.pathPatterns(['/*'])],
    action: elb.ListenerAction.forward([blue]),
  });
  const recipe = new ecs.FargateTaskDefinition(stack, 'Recipe', {
    family: 's2-recommendation',
    cpu: 256,
    memoryLimitMiB: 512,
  });
  const logGroup = new logs.LogGroup(stack, 'AppLogs', { removalPolicy: RemovalPolicy.DESTROY });
  recipe.addContainer('recommendation', {
    image: ecs.ContainerImage.fromRegistry(goodImage),
    environment: { PORT: '8082' },
    portMappings: [{ containerPort: 8082 }],
    logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: 'app' }),
  });
  const alarm = new cw.Alarm(stack, 'ProbeAlarm', {
    metric: new cw.Metric({
      namespace: 'MoviePlatform/ExperimentSandbox',
      metricName: 'ProbeFailure',
      dimensionsMap: { ExperimentId: 's2-recommendation' },
      period: Duration.seconds(10),
      statistic: 'Maximum',
    }),
    threshold: 1,
    evaluationPeriods: 1,
    treatMissingData: cw.TreatMissingData.BREACHING,
  });
  const service = new ecs.FargateService(stack, 'Service', {
    serviceName: 's2-recommendation',
    cluster,
    taskDefinition: recipe,
    desiredCount: 2,
    deploymentStrategy: ecs.DeploymentStrategy.CANARY,
    canaryConfiguration: { stepPercent: 10, stepBakeTime: Duration.minutes(5) },
    bakeTime: Duration.minutes(5),
    minHealthyPercent: 100,
    maxHealthyPercent: 200,
    deploymentAlarms: {
      alarmNames: [alarm.alarmName],
      behavior: ecs.AlarmBehavior.ROLLBACK_ON_ALARM,
    },
  });
  (service.node.defaultChild as ecs.CfnService).addPropertyOverride(
    'DeploymentConfiguration.Alarms.Enable',
    false,
  );
  service
    .loadBalancerTarget({
      containerName: 'recommendation',
      containerPort: 8082,
      alternateTarget: new ecs.AlternateTarget('Alternate', {
        alternateTargetGroup: green,
        productionListener: ecs.ListenerRuleConfiguration.applicationListenerRule(rule),
      }),
    })
    .attachToApplicationTargetGroup(blue);
  service.connections.allowFrom(workerSg, ec2.Port.tcp(8082));
  const table = new db.Table(stack, 'Receipts', {
    partitionKey: { name: 'experimentId', type: db.AttributeType.STRING },
    billingMode: db.BillingMode.PAY_PER_REQUEST,
    removalPolicy: RemovalPolicy.DESTROY,
  });
  for (const [name, value] of Object.entries({
    Recipe: recipe.taskDefinitionArn,
    Rule: rule.listenerRuleArn,
    ClusterName: cluster.clusterName,
    ServiceName: service.serviceName,
    BlueGroup: blue.targetGroupArn,
    GreenGroup: green.targetGroupArn,
    AlarmName: alarm.alarmName,
  })) {
    new CfnOutput(stack, name + 'Output', { value });
  }
  return { vpc, cluster, workerSg, recipe, service, alarm, table, rule, blue, green };
}
