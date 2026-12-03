import { createHash } from 'node:crypto';
import { readAdmission } from '../src/s2-admission';

const good = 'ghcr.io/example/recommendation@sha256:' + '1'.repeat(64);
const bad = good.replace(/1+$/, '2'.repeat(64));
const config = { goodImage: good, badImage: bad, recipeTaskDefinitionArn: 'recipe:1' };

const bytes = (caseId: string, image: string) =>
  Buffer.from(
    JSON.stringify({
      component: 'recommendation-service',
      environment: 'development',
      policy: 's2-v1',
      recipe: 'recipe:1',
      mode: 'revert',
      caseId,
      image,
    }),
  );

const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');

test.each(['good', 'blocked', 'bad'])('accepts pinned %s admission', (caseId) => {
  const data = bytes(caseId, caseId === 'bad' ? bad : good);

  expect(readAdmission(data, hash(data), config)).toBe(caseId);
});

test('rejects changed bytes, arbitrary cases, or an unapproved image before AWS calls', () => {
  const data = bytes('good', good);

  expect(() => readAdmission(data, '0'.repeat(64), config)).toThrow();

  for (const invalid of [bytes('unknown', good), bytes('bad', good), bytes('good', bad)]) {
    expect(() => readAdmission(invalid, hash(invalid), config)).toThrow();
  }
});
