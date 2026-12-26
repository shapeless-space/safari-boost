/**
 * RuntimeCommand ADT and explicit Result codec for Popup <-> Content messaging.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok, flatMapResult } from '../foundation/result.js';
import { decodeBoost, encodeBoost } from './boost.js';

export const RuntimeCommand = defineAdt('RuntimeCommand', {
  PreviewBoost: (boost) => ({ boost }),
  ApplyBoost: (boost) => ({ boost }),
  ResetBoost: () => ({}),
  QueryPageStatus: () => ({}),
});

export const ProtocolError = defineAdt('ProtocolError', {
  InvalidMessage: (reason) => ({
    code: 'PROTOCOL_INVALID_MESSAGE',
    message: `Invalid runtime message: ${reason}`,
    reason,
  }),
  UnknownCommand: (type) => ({
    code: 'PROTOCOL_UNKNOWN_COMMAND',
    message: `Unknown runtime command: ${String(type)}`,
    type,
  }),
  DeliveryFailed: (message) => ({
    code: 'PROTOCOL_DELIVERY_FAILED',
    message: `Runtime message delivery failed: ${message}`,
  }),
});

export function encodeRuntimeCommand(command) {
  return match(command, {
    PreviewBoost: ({ boost }) => ({ type: 'PREVIEW_BOOST', boost: encodeBoost(boost) }),
    ApplyBoost: ({ boost }) => ({ type: 'APPLY_BOOST', boost: encodeBoost(boost) }),
    ResetBoost: () => ({ type: 'RESET_BOOST' }),
    QueryPageStatus: () => ({ type: 'GET_PAGE_STATUS' }),
  });
}

const DECODERS = Object.freeze({
  PREVIEW_BOOST: (raw) => flatMapResult(decodeBoost(raw.boost), (boost) => Ok(RuntimeCommand.PreviewBoost(boost))),
  APPLY_BOOST: (raw) => flatMapResult(decodeBoost(raw.boost), (boost) => Ok(RuntimeCommand.ApplyBoost(boost))),
  RESET_BOOST: () => Ok(RuntimeCommand.ResetBoost()),
  GET_PAGE_STATUS: () => Ok(RuntimeCommand.QueryPageStatus()),
});

export function decodeRuntimeCommand(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') {
    return Err(ProtocolError.InvalidMessage('Missing command type'));
  }
  const decode = DECODERS[raw.type];
  return decode ? decode(raw) : Err(ProtocolError.UnknownCommand(raw.type));
}
