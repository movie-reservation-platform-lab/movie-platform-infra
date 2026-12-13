import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Exercise bin/infra.ts too. A dropped context key can still synthesize a valid demo template.
for (const [environment, foundation] of [
  ['aws-demo', 'MoviePlatformAwsDemo'],
  ['development', 'MoviePlatformDevelopment'],
]) {
  const selector = environment === 'aws-demo' ? [] : ['--', '-c', 'environment=development'];
  execFileSync('npm', ['run', 'synth:environment', ...selector], { stdio: 'inherit' });

  // Check this result before the next synth reuses the output directory.
  const path = 'cdk.out/environment/SharedEnvironmentStack.template.json';
  const template = JSON.parse(readFileSync(path, 'utf8'));
  const outputs = Object.values(template.Outputs);
  assert.equal(outputs.length, 12);
  for (const output of outputs) {
    assert.ok(
      output.Export.Name.startsWith(`MoviePlatform:${environment}:`),
      `Expected ${environment} export, got ${output.Export.Name}`,
    );
  }
  const vpc = Object.values(template.Resources).find((r) => r.Type === 'AWS::EC2::VPC');
  const tag = vpc.Properties.Tags.find((t) => t.Key === 'Environment');
  assert.equal(tag?.Value, environment);

  const rendered = JSON.stringify(template);
  for (const key of ['AlbAccessLogBucketName', 'AmpWorkspaceArn', 'AuditDeliveryStreamArn']) {
    const name = `${foundation}:${key}`;
    assert.ok(rendered.includes(JSON.stringify({ 'Fn::ImportValue': name })), `Missing ${name}`);
  }
  console.log(`Verified ${environment} exports, VPC tag and foundation imports.`);
}
