import test from 'node:test';
import assert from 'node:assert/strict';

import { defineAdt, match } from '../../src/foundation/adt.js';
import {
  Err,
  Ok,
  allResults,
  flatMapResult,
  isErr,
  isOk,
  mapError,
  mapResult,
  tryCatchAsyncResult,
  tryCatchResult,
  unwrapOr,
} from '../../src/foundation/result.js';
import { compose, pipe } from '../../src/foundation/pipe.js';

test('defineAdt constructs frozen tagged variants and match dispatches exhaustively', () => {
  const Shape = defineAdt('Shape', {
    Circle: (radius) => ({ radius }),
    Rect: (width, height) => ({ width, height }),
  });

  const c = Shape.Circle(5);
  assert.equal(c._type, 'Shape');
  assert.equal(c._tag, 'Circle');
  assert.equal(Object.isFrozen(c), true);

  const area = match(c, {
    Circle: ({ radius }) => Math.PI * radius * radius,
    Rect: ({ width, height }) => width * height,
  });
  assert.ok(Math.abs(area - Math.PI * 25) < 1e-9);

  // Non-exhaustive match fails loudly as a programming invariant violation
  assert.throws(
    () => match(c, { Circle: () => 1 }),
    /Non-exhaustive match.*Rect/
  );
});

test('Result ADT supports Ok/Err composition, explicit error mapping, and exception containment', async () => {
  const doubled = pipe(
    Ok(21),
    (r) => mapResult(r, (n) => n * 2),
    (r) => flatMapResult(r, (n) => (n > 40 ? Ok(n) : Err({ code: 'TOO_SMALL' })))
  );
  assert.equal(isOk(doubled), true);
  assert.equal(unwrapOr(doubled, 0), 42);

  const failed = pipe(
    Err({ code: 'RAW_ERR', message: 'boom' }),
    (r) => mapResult(r, (n) => n + 1),
    (r) => mapError(r, (e) => ({ ...e, code: 'WRAPPED_ERR' }))
  );
  assert.equal(isErr(failed), true);
  assert.equal(failed.error.code, 'WRAPPED_ERR');
  assert.equal(unwrapOr(failed, 99), 99);

  const combinedOk = allResults([Ok(1), Ok(2), Ok(3)]);
  assert.deepEqual(unwrapOr(combinedOk, []), [1, 2, 3]);

  const combinedErr = allResults([Ok(1), Err({ code: 'BAD' }), Ok(3)]);
  assert.equal(isErr(combinedErr), true);
  assert.equal(combinedErr.error.code, 'BAD');

  const syncCaught = tryCatchResult(
    () => JSON.parse('{bad'),
    (err) => ({ code: 'JSON_PARSE', message: String(err.message) })
  );
  assert.equal(isErr(syncCaught), true);
  assert.equal(syncCaught.error.code, 'JSON_PARSE');

  const asyncCaught = await tryCatchAsyncResult(
    async () => {
      throw new Error('storage down');
    },
    (err) => ({ code: 'IO_FAIL', message: err.message })
  );
  assert.equal(isErr(asyncCaught), true);
  assert.equal(asyncCaught.error.code, 'IO_FAIL');
});

test('pipe and compose chain pure transformations cleanly', () => {
  const f = compose(
    (x) => x * 3,
    (x) => x + 2
  );
  assert.equal(f(4), 18);
  assert.equal(pipe(4, (x) => x + 2, (x) => x * 3), 18);
});
