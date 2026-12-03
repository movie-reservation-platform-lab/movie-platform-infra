import { execFileSync } from 'node:child_process';
import { createTaskAws } from './task-aws';
import { awaitServingTasks } from './s2-routing';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { readAdmission } from './s2-admission';
import { parseRuntimeConfig } from './runtime-config';
import { createTaskTransport } from './task-call';
import { probeEndpoint } from './probe';
import { runS2Action } from './s2-action';

export async function main(): Promise<number> {
  const step = process.argv[2];
  const attempt = process.env.ATTEMPT ?? '';

  if ((step !== 'watch' && step !== 'release') || !/^[a-f0-9-]{36}$/.test(attempt)) {
    throw new Error('invalid S2 worker invocation');
  }

  const rule = process.env.S2_RULE;

  if (step === 'release' && !rule) {
    throw new Error('missing protected listener rule');
  }

  const config = parseRuntimeConfig(JSON.parse(process.env.TRIAL_RUNTIME_CONFIG ?? 'null'));
  const record = await readFile('admission.json');
  const caseId = readAdmission(record, process.env.ADMISSION_HASH ?? '', config);

  console.log(JSON.stringify({ attempt, step, caseId, admission: process.env.ADMISSION_HASH }));
  const transport = createTaskTransport(config.region);

  const ports = {
    now: Date.now,
    sleep: (ms: number) => sleep(ms),
    call: transport.call,
    probe: (ip: string, path: '/ready' | '/recommendations') =>
      probeEndpoint(ip, path, async (url, options) => {
        const response = await fetch(url, options);

        console.log(JSON.stringify({ attempt, ip, path, status: response.status, at: Date.now() }));

        return response;
      }),
  };

  try {
    const result = await runS2Action(step, caseId, attempt, config, ports);

    console.log(JSON.stringify({ attempt, step, phase: 'runtime-result', ...result }));

    if (step === 'release' && (result.exitCode === 0 || result.reverted)) {
      const readElb = (args: string[]): unknown =>
        JSON.parse(
          execFileSync(
            'aws',
            ['elbv2', ...args, '--region', config.region, '--output', 'json', '--no-cli-pager'],
            { encoding: 'utf8', timeout: 30_000 },
          ),
        );

      const observer = createTaskAws(config, caseId, ports);

      const evidence = await awaitServingTasks(result, caseId, config.goodImage.split('@')[1], {
        ...ports,
        tasks: observer.tasks,
        rule: () => readElb(['describe-rules', '--rule-arns', rule!]),
        health: (group) => readElb(['describe-target-health', '--target-group-arn', group]),
      });

      console.log(JSON.stringify({ attempt, step, phase: 'routing-verified', ...evidence }));
    }

    return result.exitCode;
  } catch (error) {
    console.error(
      JSON.stringify({
        attempt,
        step,
        phase: 'action-failed',
        reason: error instanceof Error ? error.message : 'S2 worker failed',
      }),
    );

    throw error;
  } finally {
    transport.close();
  }
}

if (require.main === module) {
  void main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : 'S2 worker failed');
      process.exitCode = 1;
    });
}
