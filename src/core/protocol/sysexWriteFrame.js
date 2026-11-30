import {crc8Smbus, expandByte} from './hex';

// Sonicake write framing: 8080 F0 CRC TT SS LL PAYLOAD F7.
// Each real byte is nibble-expanded on the wire; CRC covers collapsed
// (real-byte) TT + SS + LL + payload, not the F0/SysEx envelope.
export function buildSysexWriteFrame(payloadBytes) {
  const payload = Array.from(payloadBytes, value => {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) throw new RangeError('Payload values must be bytes');
    return value;
  });
  if (payload.length > 0xff) throw new RangeError('Payload is too large for one frame');

  const header = [0x01, 0x00, payload.length];
  const crc = crc8Smbus([...header, ...payload]);
  const body = [
    'F0',
    ...[crc, ...header, ...payload].map(value => expandByte(value.toString(16).padStart(2, '0'))),
    'F7',
  ].join('');
  return `8080${body}`;
}

export function buildPresetFieldFrame(field, value) {
  if (![1, 2].includes(field)) throw new RangeError('Unknown preset field');
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new RangeError('Preset field value must be uint16');
  return buildSysexWriteFrame([0x11, 0x42, field, 0x20, 0x01, 0x00, value & 0xff, (value >>> 8) & 0xff]);
}
