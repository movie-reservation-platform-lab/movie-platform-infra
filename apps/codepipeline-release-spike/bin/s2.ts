import { App } from 'aws-cdk-lib';
import { createSpike } from '../lib/spike';
const app = new App();
const fixture = app.node.tryGetContext('fixture') === 'true';
const repo = 'ghcr.io/movie-reservation-platform-lab/movie-recommendation-service@sha256:';
function value(name: string, sample: string): string {
  if (fixture) return sample;
  const input: unknown = app.node.tryGetContext(name);
  if (typeof input !== 'string') throw new Error('missing context ' + name);
  return input;
}
createSpike(
  app,
  value('deliveryAccount', '111111111111'),
  value('workloadAccount', '222222222222'),
  value('goodImage', repo + '1'.repeat(64)),
  value('badImage', repo + '2'.repeat(64)),
);
