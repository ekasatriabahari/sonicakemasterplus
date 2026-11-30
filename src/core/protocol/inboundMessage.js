import {bytesToHex, normalizeHex} from './hex';

const KNOWN = new Map([
  ['8080F00B02000100000003010400080000F7', 'ACK'],
  ['8080F0070A000100000003010204050001F7', 'PRESET_MODIFIED'],
  ['8080F0070D000100000003010204050000F7', 'PRESET_SAVED'],
  ['8080F0030601050104000200000000F7', 'TERMINATOR'],
]);

export function classifyInbound(frameHex) {
  const hex = normalizeHex(frameHex);
  const knownType = KNOWN.get(hex);
  if (knownType) return {type: knownType, hex};
  if (hex.startsWith('8080F0') && hex.endsWith('F7') && hex.length >= 8) {
    return {type: 'DATA', hex};
  }
  return {type: 'MALFORMED', hex};
}

export function classifyInboundBytes(bytes) {
  return classifyInbound(bytesToHex(bytes));
}
