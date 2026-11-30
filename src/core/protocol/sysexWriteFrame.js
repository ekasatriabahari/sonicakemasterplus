import {collapseNibbles, crc8Smbus, expandByte, hexToBytes, normalizeHex} from './hex';

// Build a write frame from a payload of real bytes. Payload is nibble-expanded
// before it is placed in the frame; CRC is computed over the collapsed payload.
export function buildSysexWriteFrame(payloadBytes) {
  const payload = Array.from(payloadBytes, byte => expandByte((byte & 0xff).toString(16).padStart(2, '0'))).join('');
  const crc = crc8Smbus(hexToBytes(collapseNibbles(payload)));
  return `8080F0${expandByte(crc.toString(16).padStart(2, '0'))}0001000001030101${payload}F7`;
}

export function buildPresetFieldFrame(field, value) {
  if (![1, 2].includes(field)) throw new RangeError('Unknown preset field');
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new RangeError('Preset field value must be uint16');
  return buildSysexWriteFrame([0x11, 0x42, field, 0x20, 0x01, 0x00, value & 0xff, (value >>> 8) & 0xff]);
}
