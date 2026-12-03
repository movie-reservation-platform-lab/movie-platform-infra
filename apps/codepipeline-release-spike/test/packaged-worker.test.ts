import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddressInfo } from 'node:net';
import { promisify } from 'node:util';

test('the deployed worker bundle reads the pinned record and claims its action over loopback', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 's2-worker-'));
  const claims: string[] = [];
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    claims.push(JSON.parse(Buffer.concat(parts).toString()).Key.experimentId.S);
    res.writeHead(200, { 'Content-Type': 'application/x-amz-json-1.0' });
    res.end('{}');
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const goodImage = 'ghcr.io/example/service@sha256:' + 'a'.repeat(64);
    const config = {
      experimentId: 's2-recommendation',
      region: 'eu-central-1',
      cluster: 'cluster',
      service: 'svc',
      recipeTaskDefinitionArn: 'recipe:1',
      containerName: 'recommendation',
      goodImage,
      badImage: goodImage.replace(/a+$/, 'b'.repeat(64)),
      stateTableName: 'receipts',
      probeAlarmName: 'probe',
    };
    const record = JSON.stringify({
      component: 'recommendation-service',
      environment: 'development',
      policy: 's2-v1',
      recipe: 'recipe:1',
      mode: 'revert',
      caseId: 'blocked',
      image: goodImage,
    });
    await writeFile(join(cwd, 'admission.json'), record);
    const attempt = '11111111-aaaa-bbbb-cccc-dddddddddddd';
    const bundle = join(__dirname, '../../../automation/harness-buy-check/cdk.out/s2-worker.js');
    const { stdout } = await promisify(execFile)(process.execPath, [bundle, 'watch'], {
      cwd,
      timeout: 8000,
      env: {
        ATTEMPT: attempt,
        TRIAL_RUNTIME_CONFIG: JSON.stringify(config),
        ADMISSION_HASH: createHash('sha256').update(record).digest('hex'),
        AWS_ACCESS_KEY_ID: 'dummy',
        AWS_SECRET_ACCESS_KEY: 'dummy',
        AWS_EC2_METADATA_DISABLED: 'true',
        AWS_ENDPOINT_URL_DYNAMODB: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
      },
    });
    expect(claims).toEqual(['claim#' + attempt + '#watch']);
    expect(stdout).toContain('withholding the watcher readiness receipt');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(cwd, { recursive: true, force: true });
  }
});
