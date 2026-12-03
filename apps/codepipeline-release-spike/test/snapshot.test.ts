import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('snapshot captures readbacks only in a private case directory', () => {
  const root = mkdtempSync(join(tmpdir(), 's2-snapshot-'));
  try {
    const scripts = join(root, 'movie-platform-infra/scripts');
    const cwd = join(root, 'movie-platform-environments/.local/s2-codepipeline/demo/good');
    mkdirSync(scripts, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    const script = join(scripts, 's2-workload-snapshot.sh');
    copyFileSync(join(__dirname, '../../../scripts/s2-workload-snapshot.sh'), script);
    const outputs = [
      'ClusterName',
      'ServiceName',
      'Rule',
      'BlueGroup',
      'GreenGroup',
      'AlarmName',
    ].map((name) => ({ OutputKey: name + 'Output', OutputValue: name }));
    writeFileSync(
      join(scripts, 'aws'),
      `#!/bin/sh
case "$*" in
 *"cloudformation describe-stacks"*) echo '${JSON.stringify(outputs)}';;
 *"ecs list-service-deployments"*) echo '{"serviceDeployments":[{"serviceDeploymentArn":"dep","createdAt":"today"}]}';;
 *"ecs list-tasks"*) echo '{"taskArns":["task-one","task-two"]}';;
 *"ecs describe-tasks"*"--tasks task-one task-two"*) echo '{"tasks":[]}';;
 *" describe-"*|*" list-task-definitions"*) echo '{}';;
 *) exit 5;;
esac\n`,
      { mode: 0o700 },
    );
    const env = {
      ...process.env,
      PATH: scripts + ':' + process.env.PATH,
      WORKLOAD_PROFILE: 'fake',
    };
    expect(() => execFileSync('bash', [script], { cwd: scripts, env, stdio: 'pipe' })).toThrow();
    execFileSync('bash', [script], { cwd, env });
    const [dir] = readdirSync(cwd);
    expect(readFileSync(join(cwd, dir, 'finished-at'), 'utf8')).toMatch(/Z/);
    expect(JSON.parse(readFileSync(join(cwd, dir, 'tasks.json'), 'utf8'))).toEqual({ tasks: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
