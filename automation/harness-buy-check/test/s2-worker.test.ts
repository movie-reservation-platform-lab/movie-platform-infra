import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { main } from '../src/s2-worker';
import { runS2Action } from '../src/s2-action';
import { createTaskAws } from '../src/task-aws';
import { rolloutConfig } from './fixtures/timed-ecs-rollout';

jest.mock('node:fs/promises', () => ({
  ...jest.requireActual('node:fs/promises'),
  readFile: jest.fn(),
}));

jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  execFileSync: jest.fn(),
}));

jest.mock('../src/s2-action');
jest.mock('../src/task-aws');
const config = rolloutConfig;
const env = process.env;
const argv = process.argv;

afterEach(() => {
  process.env = env;
  process.argv = argv;
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each(['healthy', 'reverted', 'early failure', 'unexpected pass'])(
  'release evidence: %s',
  async (outcome) => {
    const bad = outcome === 'reverted' || outcome === 'unexpected pass';

    const record = Buffer.from(
      JSON.stringify({
        component: 'recommendation-service',
        environment: 'development',
        policy: 's2-v1',
        recipe: config.recipeTaskDefinitionArn,
        mode: 'revert',
        caseId: bad ? 'bad' : 'good',
        image: bad ? config.badImage : config.goodImage,
      }),
    );

    process.env = {
      ...env,
      S2_RULE: 'protected-rule',
      ATTEMPT: '11111111-aaaa-bbbb-cccc-dddddddddddd',
      TRIAL_RUNTIME_CONFIG: JSON.stringify(config),
      ADMISSION_HASH: createHash('sha256').update(record).digest('hex'),
    };

    process.argv = ['node', 's2-worker', 'release'];
    jest.mocked(readFile).mockResolvedValue(record);
    const reverted = outcome === 'reverted';
    const exitCode = outcome === 'early failure' || reverted ? 1 : 0;
    const digest = config.goodImage.split('@')[1];

    jest.mocked(runS2Action).mockResolvedValue({
      exitCode,
      reason: outcome,
      reverted,
      revision: 'new',
      originalTaskDefinitionArn: 'old',
      observedOriginalDigest: digest,
    });

    const tasks = ['a', 'b'].map((ip) => ({
      ip,
      arn: ip,
      revision: reverted ? 'old' : 'new',
      digest,
    }));

    jest.mocked(createTaskAws).mockImplementation((...args) => ({
      ...jest.requireActual('../src/task-aws').createTaskAws(...args),
      tasks: async () => tasks,
    }));

    jest
      .mocked(execFileSync)
      .mockReturnValueOnce(
        JSON.stringify({ Rules: [{ Actions: [{ Type: 'forward', TargetGroupArn: 'serving' }] }] }),
      )
      .mockReturnValueOnce(
        JSON.stringify({
          TargetHealthDescriptions: tasks.map((t) => ({
            Target: { Id: t.ip, Port: 8082 },
            TargetHealth: { State: 'healthy' },
          })),
        }),
      );

    const phases: string[] = [];

    const capture = (line: string) => {
      const phase = JSON.parse(line).phase;

      if (phase) {
        phases.push(phase);
      }
    };

    jest.spyOn(console, 'log').mockImplementation(capture);
    jest.spyOn(console, 'error').mockImplementation(capture);

    if (outcome === 'unexpected pass') {
      await expect(main()).rejects.toThrow(/without verified rollback/);
      expect(phases).toEqual(['runtime-result', 'action-failed']);
    } else {
      await expect(main()).resolves.toBe(exitCode);
    }

    if (reverted || outcome === 'healthy') {
      expect(phases).toEqual(['runtime-result', 'routing-verified']);

      expect(jest.mocked(execFileSync).mock.calls.map((c) => c[1])).toEqual([
        [
          'elbv2',
          'describe-rules',
          '--rule-arns',
          'protected-rule',
          '--region',
          config.region,
          '--output',
          'json',
          '--no-cli-pager',
        ],
        [
          'elbv2',
          'describe-target-health',
          '--target-group-arn',
          'serving',
          '--region',
          config.region,
          '--output',
          'json',
          '--no-cli-pager',
        ],
      ]);
    } else {
      expect(execFileSync).not.toHaveBeenCalled();
    }
  },
);
