import { TaskCommandError } from './task-call';
import type { CaseId } from './run-case';
import type { RuntimeConfig } from './runtime-config';
import type { RuntimePorts, TaskResult } from './runtime-types';
import { createTaskAws } from './task-aws';
import { runTask } from './task-runtime';
import { TrialCheckError } from './trial-check-error';
import { assertWatchReady } from './watch';

const BLOCKED_READY_TIMEOUT_MS = 15_000;
const READY_TIMEOUT_MS = 240_000;

/** Claims one pipeline action and waits for its concurrent observer before the release. */
export async function runS2Action(
  step: 'watch' | 'release',
  caseId: CaseId,
  attempt: string,
  target: RuntimeConfig,
  ports: RuntimePorts,
): Promise<TaskResult> {
  const config = { ...target, watchAttemptId: attempt };

  // Same-execution stage retries must never consume a previous worker's receipt.
  await ports.call('dynamodb', 'update-item', {
    TableName: config.stateTableName,
    Key: { experimentId: { S: `claim#${attempt}#${step}` } },
    UpdateExpression: 'SET startedAt = :now',
    ConditionExpression: 'attribute_not_exists(experimentId)',
    ExpressionAttributeValues: { ':now': { N: String(ports.now()) } },
  });

  if (caseId === 'blocked' && step === 'watch') {
    return { exitCode: 0, reason: 'AC-01: withholding the watcher readiness receipt' };
  }

  if (step === 'release') {
    const observer = createTaskAws(config, caseId, ports);

    const timeout = caseId === 'blocked' ? BLOCKED_READY_TIMEOUT_MS : READY_TIMEOUT_MS;
    const deadline = ports.now() + timeout;

    for (;;) {
      try {
        assertWatchReady(await observer.watch(), ports.now());
        break;
      } catch (error) {
        if (
          !(error instanceof TrialCheckError) &&
          !(error instanceof TaskCommandError && error.transient)
        ) {
          throw error;
        }

        if (ports.now() >= deadline) {
          throw new Error(`watcher readiness deadline (${timeout / 1000}s): ${error.message}`, {
            cause: error,
          });
        }

        await ports.sleep(2000);
      }
    }
  }

  return runTask(step, caseId, config, ports);
}
