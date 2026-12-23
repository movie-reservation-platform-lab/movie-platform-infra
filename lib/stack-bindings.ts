import * as cdk from 'aws-cdk-lib';
import type { EnvironmentConfig } from './config/platform-config';

export const PLATFORM_NAME = 'movie-reservation-platform';

export const ENVIRONMENT_NAME = 'aws-demo';

export const EXPORT_PREFIX = 'MoviePlatformAwsDemo';

export const COMPONENTS = [
  'reservation-web',
  'reservation-agent',
  'reservation-mcp',
  'recommendation-mcp',
  'reservation-service',
  'recommendation-service',
] as const;

const foundationPrefixes = {
  'aws-demo': EXPORT_PREFIX,
  development: 'MoviePlatformDevelopment',
} satisfies Record<EnvironmentConfig['environmentName'], string>;

/** A missing development foundation must never fall back to the demo archive or workspace. */
export function importFoundationOutput(
  name: string,
  environment: EnvironmentConfig['environmentName'] = ENVIRONMENT_NAME,
): string {
  return cdk.Fn.importValue(`${foundationPrefixes[environment]}:${name}`);
}

export function foundationOutput(stack: cdk.Stack, name: string, value: string): void {
  new cdk.CfnOutput(stack, name, { value, exportName: `${EXPORT_PREFIX}:${name}` });
}
