#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { MovieReservationWorkloadStack } from '../lib/infra-stack';
import { SharedEnvironmentStack } from '../lib/environment-stack';
import {
  resolveEnvironmentConfig,
  resolvePlatformConfig,
  resolveTopology,
} from '../lib/config/platform-config';

const app = new cdk.App();

const deploymentTarget = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
};

const topology = resolveTopology(app.node.tryGetContext('topology'));
const context = {
  allowedIngressPrefixListId: app.node.tryGetContext('allowedIngressPrefixListId'),
  applicationImageReference: app.node.tryGetContext('applicationImageReference'),
  applicationServiceVersion: app.node.tryGetContext('applicationServiceVersion'),
  reservationWebImageReference: app.node.tryGetContext('reservationWebImageReference'),
  reservationWebServiceVersion: app.node.tryGetContext('reservationWebServiceVersion'),
  reservationAgentImageReference: app.node.tryGetContext('reservationAgentImageReference'),
  reservationAgentServiceVersion: app.node.tryGetContext('reservationAgentServiceVersion'),
  reservationMcpImageReference: app.node.tryGetContext('reservationMcpImageReference'),
  reservationMcpServiceVersion: app.node.tryGetContext('reservationMcpServiceVersion'),
  recommendationMcpImageReference: app.node.tryGetContext('recommendationMcpImageReference'),
  recommendationMcpServiceVersion: app.node.tryGetContext('recommendationMcpServiceVersion'),
  recommendationServiceImageReference: app.node.tryGetContext(
    'recommendationServiceImageReference',
  ),
  recommendationServiceVersion: app.node.tryGetContext('recommendationServiceVersion'),
  auditEventBusArn: app.node.tryGetContext('auditEventBusArn'),
  auditPublishTimeoutMs: app.node.tryGetContext('auditPublishTimeoutMs'),
  enableEcsExec: app.node.tryGetContext('enableEcsExec'),
  enableTempo: app.node.tryGetContext('enableTempo'),
  metricsExportIntervalSeconds: app.node.tryGetContext('metricsExportIntervalSeconds'),
  demoAuthEnabled: app.node.tryGetContext('demoAuthEnabled'),
  demoAuthSecretArn: app.node.tryGetContext('demoAuthSecretArn'),
};

const platformConfig =
  topology === 'environment' ? undefined : resolvePlatformConfig(context, deploymentTarget);

const environment =
  topology === 'demo'
    ? undefined
    : new SharedEnvironmentStack(app, 'SharedEnvironmentStack', {
        env: deploymentTarget,
        config: platformConfig ?? resolveEnvironmentConfig(context, deploymentTarget),
      });

if (platformConfig) {
  const workload = new MovieReservationWorkloadStack(app, 'MovieReservationWorkloadStack', {
    env: deploymentTarget,
    platformConfig,
    useSharedEnvironment: environment !== undefined,
  });

  if (environment) {
    workload.addStackDependency(environment);
  }
}
