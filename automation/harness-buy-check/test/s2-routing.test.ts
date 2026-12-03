import { awaitServingTasks, servingGroup, verifyServingTasks } from '../src/s2-routing';

const rules = (weights: number[]) => ({
  Rules: [
    {
      Actions: [
        {
          Type: 'forward',
          ForwardConfig: {
            TargetGroups: weights.map((Weight, i) => ({ TargetGroupArn: 'group' + i, Weight })),
          },
        },
      ],
    },
  ],
});

test('requires full routing to one target group', () => {
  expect(() => servingGroup(rules([90, 10]))).toThrow();
  expect(servingGroup(rules([0, 100]))).toBe('group1');
});

test('both routed healthy addresses must match the expected revision and digest', () => {
  const tasks = ['a', 'b'].map((ip) => ({ ip, arn: ip, revision: 'v2', digest: 'good' }));

  const health = {
    TargetHealthDescriptions: tasks.map((t) => ({
      Target: { Id: t.ip, Port: 8082 },
      TargetHealth: { State: 'healthy' },
    })),
  };

  expect(() => verifyServingTasks(health, tasks, 'v2', 'good')).not.toThrow();
  expect(() => verifyServingTasks(health, tasks, 'v1', 'good')).toThrow();
  health.TargetHealthDescriptions[1].Target.Id = 'a';
  expect(() => verifyServingTasks(health, tasks, 'v2', 'good')).toThrow();
});

test('terminal verification follows the rollback baseline and bounds retries', async () => {
  const tasks = ['a', 'b'].map((ip) => ({ ip, arn: ip, revision: 'original', digest: 'good' }));
  let now = 0;

  const ports = {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
    tasks: async () => tasks,
    rule: () => rules([0, 100]),
    health: () => ({
      TargetHealthDescriptions: tasks.map((t) => ({
        Target: { Id: t.ip, Port: 8082 },
        TargetHealth: { State: 'healthy' },
      })),
    }),
  };

  const result = {
    exitCode: 1,
    reason: 'reverted',
    revision: 'faulty',
    reverted: true,
    originalTaskDefinitionArn: 'original',
    observedOriginalDigest: 'good',
  };

  await expect(awaitServingTasks(result, 'bad', 'good', ports)).resolves.toMatchObject({
    revision: 'original',
  });

  await expect(
    awaitServingTasks({ ...result, reverted: false }, 'bad', 'good', ports),
  ).rejects.toThrow(/without verified rollback/);

  await expect(
    awaitServingTasks({ exitCode: 0, reason: 'pass', revision: 'original' }, 'good', 'good', ports),
  ).resolves.toMatchObject({ revision: 'original' });

  await expect(
    awaitServingTasks(result, 'bad', 'good', { ...ports, rule: () => rules([90, 10]) }),
  ).rejects.toThrow(/split/);

  expect(now).toBe(120_000);
});
