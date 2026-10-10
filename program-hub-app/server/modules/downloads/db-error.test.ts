import assert from 'node:assert/strict';
import test from 'node:test';

import { isUniqueConstraintError } from './db-error';

test('recognizes a unique violation wrapped by the query layer', () => {
  const databaseError = Object.assign(new Error('duplicate key'), { code: '23505' });
  const queryError = new Error('Failed query', { cause: databaseError });
  assert.equal(isUniqueConstraintError(queryError), true);
});

test('does not treat unrelated database errors as duplicate requests', () => {
  const databaseError = Object.assign(new Error('connection failed'), { code: '08006' });
  assert.equal(isUniqueConstraintError(new Error('Failed query', { cause: databaseError })), false);
});
