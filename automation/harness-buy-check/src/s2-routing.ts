import type { TaskResult } from './runtime-types';
import type { CaseId } from './run-case';
import { array, object, string } from './json';
import type { ObservedTask } from './task-aws';

/** Resolve the sole target group receiving traffic on the protected listener rule. */
export function servingGroup(value: unknown): string {
  const rules = array(object(value).Rules);

  if (rules.length !== 1) {
    throw new Error('expected one production rule');
  }

  const actions = array(object(rules[0]).Actions);

  if (actions.length !== 1 || object(actions[0]).Type !== 'forward') {
    throw new Error('expected one forward action');
  }

  const action = object(actions[0]);

  if (!action.ForwardConfig) {
    return string(action.TargetGroupArn);
  }

  const groups = array(object(action.ForwardConfig).TargetGroups).map((g) => object(g));

  const serving = groups.filter(
    (g) => g.Weight === undefined || (typeof g.Weight === 'number' && g.Weight > 0),
  );

  if (serving.length !== 1) {
    throw new Error('traffic is still split');
  }

  return string(serving[0].TargetGroupArn);
}

/** A terminal result requires both healthy listener targets to match the two observed ECS tasks. */
export function verifyServingTasks(
  value: unknown,
  tasks: ObservedTask[],
  revision: string,
  digest: string,
): void {
  const targets = array(object(value).TargetHealthDescriptions).map((t) => object(t));
  const ips = new Set(tasks.map((task) => task.ip));

  if (
    tasks.length !== 2 ||
    ips.size !== 2 ||
    tasks.some((task) => task.revision !== revision || task.digest !== digest) ||
    targets.length !== 2 ||
    targets.some(
      (t) =>
        object(t.TargetHealth).State !== 'healthy' ||
        object(t.Target).Port !== 8082 ||
        // Consume each task IP once so duplicate ALB targets cannot satisfy the pair.
        !ips.delete(string(object(t.Target).Id)),
    )
  ) {
    throw new Error('listener targets do not match both expected healthy tasks');
  }
}

/** Confirm the serving revision after convergence; a successful faulty promotion is a failed experiment. */
export async function awaitServingTasks(
  result: TaskResult,
  caseId: CaseId,
  goodDigest: string,
  ports: {
    now(): number;
    sleep(ms: number): Promise<void>;
    tasks(): Promise<ObservedTask[]>;
    rule(): unknown;
    health(group: string): unknown;
  },
) {
  if (caseId === 'bad' && !result.reverted) {
    throw new Error('faulty candidate passed without verified rollback');
  }

  const revision = result.reverted ? result.originalTaskDefinitionArn : result.revision;
  const digest = result.reverted ? result.observedOriginalDigest : goodDigest;

  if (!revision || !digest || digest !== goodDigest) {
    throw new Error('missing or unexpected terminal identity');
  }

  const deadline = ports.now() + 120_000;

  for (;;) {
    try {
      const group = servingGroup(ports.rule());
      const tasks = await ports.tasks();

      verifyServingTasks(ports.health(group), tasks, revision, digest);

      return { group, tasks, revision, digest };
    } catch (error) {
      if (ports.now() >= deadline) {
        throw error;
      }

      await ports.sleep(5000);
    }
  }
}
