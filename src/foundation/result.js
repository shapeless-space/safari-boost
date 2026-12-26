/**
 * Explicit Result<T, E> ADT for error handling without implicit exceptions.
 */

import { defineAdt, match } from './adt.js';

export const Result = defineAdt('Result', {
  Ok: (value) => ({ value }),
  Err: (error) => ({ error }),
});

export const Ok = Result.Ok;
export const Err = Result.Err;

export function isOk(result) {
  return Boolean(result && result._type === 'Result' && result._tag === 'Ok');
}

export function isErr(result) {
  return Boolean(result && result._type === 'Result' && result._tag === 'Err');
}

export function mapResult(result, fn) {
  return match(result, {
    Ok: ({ value }) => Ok(fn(value)),
    Err: () => result,
  });
}

export function flatMapResult(result, fn) {
  return match(result, {
    Ok: ({ value }) => fn(value),
    Err: () => result,
  });
}

export function mapError(result, fn) {
  return match(result, {
    Ok: () => result,
    Err: ({ error }) => Err(fn(error)),
  });
}

export function unwrapOr(result, fallback) {
  return match(result, {
    Ok: ({ value }) => value,
    Err: () => fallback,
  });
}

export function allResults(results) {
  const values = [];
  for (const r of results) {
    if (isErr(r)) return r;
    values.push(r.value);
  }
  return Ok(values);
}

export function tryCatchResult(fn, onThrow) {
  try {
    return Ok(fn());
  } catch (err) {
    return Err(onThrow(err));
  }
}

export async function tryCatchAsyncResult(fn, onThrow) {
  try {
    const val = await fn();
    return Ok(val);
  } catch (err) {
    return Err(onThrow(err));
  }
}
