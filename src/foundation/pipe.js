/**
 * Pure function composition primitives.
 */

export function pipe(initialValue, ...fns) {
  return fns.reduce((acc, fn) => fn(acc), initialValue);
}

export function compose(...fns) {
  return (initialValue) => fns.reduceRight((acc, fn) => fn(acc), initialValue);
}
