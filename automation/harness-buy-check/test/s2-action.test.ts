import { TaskCommandError } from '../src/task-call';
import type { RuntimePorts } from '../src/runtime-types';
import { runS2Action } from '../src/s2-action';
import { rolloutConfig, timedEcsRollout } from './fixtures/timed-ecs-rollout';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test.each(['good', 'bad', 'blocked'] as const)('concurrent S2 actions: %s', async (caseId) => {
  const owner = 'pipeline-attempt';
  const trial = timedEcsRollout(caseId === 'bad' ? 'bad' : 'good', owner);
  let firstRead = true;
  const claims = new Set<string>();
  const calls: string[] = [];

  const ports: RuntimePorts = {
    ...trial.ports,
    call: async (...request) => {
      calls.push(request[1]);

      if (
        request[1] === 'update-item' &&
        request[2].ConditionExpression === 'attribute_not_exists(experimentId)'
      ) {
        const key = request[2].Key!.experimentId.S!;

        if (claims.has(key)) {
          throw new Error('duplicate claim');
        }

        claims.add(key);

        return {};
      }

      if (caseId === 'good' && firstRead && request[1] === 'get-item') {
        firstRead = false;
        throw new TaskCommandError('get-item', true);
      }

      if (caseId === 'blocked' && request[1] === 'get-item') {
        expect(request[2].Key!.experimentId.S).toBe(owner + '#blocked#watch');

        return {};
      }

      return trial.ports.call(...request);
    },
  };

  const release = runS2Action('release', caseId, owner, rolloutConfig, ports);
  const watch = runS2Action('watch', caseId, owner, rolloutConfig, ports);
  const settled = Promise.allSettled([release, watch]);

  await jest.advanceTimersByTimeAsync(46 * 60_000);
  const [result, observer] = await settled;

  expect(claims.size).toBe(2);

  if (caseId === 'blocked') {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: new Error('watcher readiness deadline (15s): watcher receipt absent'),
    });

    expect(calls).not.toContain('register-task-definition');
    expect(calls).not.toContain('update-service');
  } else {
    expect(result).toMatchObject({
      status: 'fulfilled',
      value: { exitCode: caseId === 'bad' ? 1 : 0, reverted: caseId === 'bad' },
    });

    expect(observer).toMatchObject({
      status: 'fulfilled',
      value: { exitCode: caseId === 'bad' ? 1 : 0 },
    });

    expect(trial.state()).toBe(caseId === 'bad' ? 'ROLLBACK_SUCCESSFUL' : 'SUCCESSFUL');
  }

  await expect(runS2Action('release', caseId, owner, rolloutConfig, ports)).rejects.toThrow(
    'duplicate claim',
  );
});

test('a ready S2 watcher exits if the release never starts', async () => {
  const trial = timedEcsRollout('good', 'orphan');

  const ports: RuntimePorts = {
    ...trial.ports,
    call: async (...request) => {
      if (request[1] === 'update-item' && request[2].ConditionExpression) {
        return {};
      }

      return trial.ports.call(...request);
    },
  };

  const result = Promise.allSettled([runS2Action('watch', 'good', 'orphan', rolloutConfig, ports)]);

  await jest.advanceTimersByTimeAsync(11 * 60_000);

  expect((await result)[0]).toMatchObject({
    status: 'rejected',
    reason: new Error('no S2 candidate observed within ten minutes'),
  });
});

test.each(['malformed', 'denied'])('readiness fails closed immediately on %s', async (kind) => {
  const trial = timedEcsRollout('good', 'owner');
  let reads = 0;

  const ports: RuntimePorts = {
    ...trial.ports,
    call: async (...request) => {
      if (request[1] === 'update-item' && request[2].ConditionExpression) {
        return {};
      }

      if (request[1] === 'get-item') {
        reads++;

        if (kind === 'denied') {
          throw new TaskCommandError('get-item');
        }

        return { Item: { ready: 'wrong' } };
      }

      return trial.ports.call(...request);
    },
  };

  const result = Promise.allSettled([
    runS2Action('release', 'good', 'owner', rolloutConfig, ports),
  ]);

  await jest.advanceTimersByTimeAsync(30_000);
  expect((await result)[0].status).toBe('rejected');
  expect(reads).toBe(1);
  expect(trial.state()).toBe('BASELINE');
});
