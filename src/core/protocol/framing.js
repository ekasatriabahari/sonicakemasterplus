import {hexToBytes, bytesToHex, normalizeHex} from './hex';

export function nativeMidiFrameToWire(frameHex) {
  let hex = normalizeHex(frameHex);
  if (hex.startsWith('8080')) hex = hex.slice(4);
  if (!hex.startsWith('F0') || !hex.endsWith('F7')) throw new Error('USB frame must contain F0...F7 SysEx');
  return hexToBytes(hex);
}

// Android MidiInputPort handles BLE-MIDI timestamps itself, so both native
// USB and native BLE transports receive plain F0...F7 SysEx bytes.
export function usbFrameToWire(frameHex) {
  return nativeMidiFrameToWire(frameHex);
}

export function bleFrameToWire(frameHex) {
  const hex = normalizeHex(frameHex);
  if (!hex.startsWith('8080F0') || !hex.endsWith('F7')) throw new Error('BLE frame must contain 8080F0...F7');
  return hexToBytes(hex);
}

export function bleNotificationToUsbStyle(packet) {
  const bytes = packet instanceof Uint8Array ? packet : Uint8Array.from(packet);
  const start = bytes.indexOf(0xf0);
  return start > 0 ? bytes.slice(start) : bytes;
}

export function isSysExPacket(packet) {
  return packet instanceof Uint8Array && packet.length >= 7 && packet[0] === 0xf0;
}

export function wireBytesToHex(packet) {
  return bytesToHex(packet);
}
