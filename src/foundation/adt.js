/**
 * Tagged Algebraic Data Type (ADT) constructor and exhaustive `match()` interpreter.
 * Uses frozen plain objects — zero classes, zero inheritance.
 */

const TAG_REGISTRY = new Map();

export function defineAdt(typeName, variantSpecs) {
  const tags = Object.freeze(Object.keys(variantSpecs));
  TAG_REGISTRY.set(typeName, tags);

  const constructors = {};
  for (const tag of tags) {
    const buildPayload = variantSpecs[tag];
    constructors[tag] = (...args) => {
      const payload = typeof buildPayload === 'function' ? buildPayload(...args) : {};
      return Object.freeze({
        _type: typeName,
        _tag: tag,
        ...payload,
      });
    };
  }

  constructors._type = typeName;
  constructors._tags = tags;
  constructors.is = (value) => Boolean(value && value._type === typeName);
  return Object.freeze(constructors);
}

/**
 * Exhaustively matches an ADT value against a map of variant handlers.
 * Enforces that every variant declared for the ADT is handled unless `_` wildcard is explicitly provided.
 */
export function match(value, handlers) {
  if (!value || typeof value._tag !== 'string') {
    throw new TypeError(`match() expected a tagged ADT value, received: ${String(value)}`);
  }

  const knownTags = TAG_REGISTRY.get(value._type);
  const hasWildcard = typeof handlers._ === 'function';

  if (knownTags && !hasWildcard) {
    const missing = knownTags.filter((tag) => typeof handlers[tag] !== 'function');
    if (missing.length > 0) {
      throw new TypeError(
        `Non-exhaustive match for ADT "${value._type}": missing handler(s) for [${missing.join(', ')}]`
      );
    }
  }

  const handler = handlers[value._tag];
  if (typeof handler === 'function') {
    return handler(value);
  }
  if (hasWildcard) {
    return handlers._(value);
  }
  throw new TypeError(`Unhandled ADT variant "${value._type}.${value._tag}"`);
}
