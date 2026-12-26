/**
 * Runtime Command Interpreter: decodes raw runtime messages into `RuntimeCommand` ADT
 * and dispatches exhaustively via `match()` — zero `if (msg.type === ...)` chains.
 */

import { match } from '../foundation/adt.js';
import { mapResult } from '../foundation/result.js';
import { decodeRuntimeCommand } from '../domain/protocol.js';

export function createRuntimeInterpreter(handlers) {
  function handleRawMessage(raw) {
    return mapResult(decodeRuntimeCommand(raw), (command) =>
      match(command, {
        PreviewBoost: ({ boost }) => handlers.onPreviewBoost(boost),
        ApplyBoost: ({ boost }) => handlers.onApplyBoost(boost),
        ResetBoost: () => handlers.onResetBoost(),
        QueryPageStatus: () => handlers.onQueryPageStatus(),
      })
    );
  }

  return Object.freeze({ handleRawMessage });
}
