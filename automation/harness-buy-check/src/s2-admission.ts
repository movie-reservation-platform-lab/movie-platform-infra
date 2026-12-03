import { createHash } from 'node:crypto';
import { exactKeys, object } from './json';
import type { RuntimeConfig } from './runtime-config';
import type { CaseId } from './run-case';

/** Match the exact operator-pinned record to the protected workload configuration. */
export function readAdmission(
  data: Buffer,
  hash: string,
  config: Pick<RuntimeConfig, 'goodImage' | 'badImage' | 'recipeTaskDefinitionArn'>,
): CaseId {
  if (createHash('sha256').update(data).digest('hex') !== hash) {
    throw new Error('admission content hash mismatch');
  }

  const record = object(JSON.parse(data.toString('utf8')));

  exactKeys(record, ['component', 'environment', 'policy', 'recipe', 'mode', 'caseId', 'image']);
  const id = record.caseId;

  if (
    (id !== 'good' && id !== 'bad' && id !== 'blocked') ||
    record.component !== 'recommendation-service' ||
    record.environment !== 'development' ||
    record.mode !== 'revert' ||
    record.policy !== 's2-v1' ||
    record.recipe !== config.recipeTaskDefinitionArn ||
    record.image !== (id === 'bad' ? config.badImage : config.goodImage)
  ) {
    throw new Error('admission outside approved S2 inputs');
  }

  return id;
}
