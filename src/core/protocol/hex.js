const HEX_BYTE = /^[0-9A-F]{2}$/i;

export function normalizeHex(hex) {
  if (typeof hex !== 'string') throw new TypeError('hex must be a string');
  const value = hex.replace(/\\s+/g, '').toUpperCase();
  if (value.length % 2 !== 0) throw new Error('Hex string has odd length');
  if (!/^[0-9A-F]*$/.test(value)) throw new Error('Hex string contains invalid characters');
  return value;
}

export function hexToBytes(hex) {
  const value = normalizeHex(hex);
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function bytesToHex(bytes) {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

// Sonicake stores each data nibble in its own byte: 0C05 -> C5.
export function collapseNibbles(expandedHex) {
  const value = normalizeHex(expandedHex);
  let output = '';
  for (let i = 0; i < value.length; i += 2) {
    if (value[i] === '0') output += value[i + 1];
    else output += value.slice(i, i + 2);
  }
  return output;
}

export function expandByte(byteHex) {
  const value = normalizeHex(byteHex).padStart(2, '0');
  if (value.length !== 2) throw new Error('expandByte expects exactly one byte');
  return `0${value[0]}0${value[1]}`;
}

export function crc8Smbus(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte & 0xff;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) : (crc << 1);
      crc &= 0xff;
    }
  }
  return crc;
}

export function crc16Modbus(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte & 0xff;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? ((crc >>> 1) ^ 0xa001) : (crc >>> 1);
  }
  return crc & 0xffff;
}
