# Use explicit Result ADTs instead of implicit exceptions or silent null fallbacks

All fallible operations across color parsing, configuration decoding, storage IO, runtime messaging, and DOM execution return an explicit `Result` (`Ok(value) | Err(error)`) with typed error codes instead of throwing implicit exceptions or returning ambiguous `null` values with empty `catch {}` blocks.

Exceptions are reserved strictly for unrecoverable programming invariant violations (such as a non-exhaustive `match()` missing a variant handler). Callers explicitly handle or propagate errors via `map`, `flatMap`, and `match`, ensuring failures surface clearly in tests and UI status feedback.
