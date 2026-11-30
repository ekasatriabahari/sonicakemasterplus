import {
  bytesToHex, collapseNibbles, crc8Smbus, crc16Modbus, expandByte, hexToBytes,
} from '../hex';
import {classifyInbound} from '../inboundMessage';
import {nativeMidiFrameToWire, usbFrameToWire, bleFrameToWire, bleNotificationToUsbStyle} from '../framing';
import {MultiPacketReassembler} from '../multiPacketReassembler';
import {buildPresetFieldFrame, buildSysexWriteFrame} from '../sysexWriteFrame';

describe('Sonicake protocol primitives', () => {
  test('converts hex and bytes without losing leading zeroes', () => {
    expect(bytesToHex(hexToBytes('00 0a Ff'))).toBe('000AFF');
    expect(() => hexToBytes('0G')).toThrow();
    expect(() => hexToBytes('ABC')).toThrow();
  });

  test('matches nibble expansion and collapse behavior', () => {
    expect(collapseNibbles('0C050A')).toBe('C5A');
    expect(expandByte('C5')).toBe('0C05');
    expect(expandByte('A')).toBe('000A');
  });

  test('matches standard CRC check vectors', () => {
    expect(crc8Smbus(hexToBytes('313233343536373839'))).toBe(0xf4);
    expect(crc16Modbus(hexToBytes('313233343536373839'))).toBe(0x4b37);
  });

  test('classifies the known ACK and generic data frames', () => {
    expect(classifyInbound('8080F00B02000100000003010400080000F7').type).toBe('ACK');
    expect(classifyInbound('8080F001020304F7').type).toBe('DATA');
    expect(classifyInbound('010203').type).toBe('MALFORMED');
  });

  test('applies different USB and BLE wire framing', () => {
    expect(bytesToHex(nativeMidiFrameToWire('8080F0000100F7'))).toBe('F0000100F7');
    expect(bytesToHex(usbFrameToWire('8080F0000100F7'))).toBe('F0000100F7');
    expect(bytesToHex(bleFrameToWire('8080F0000100F7'))).toBe('8080F0000100F7');
    expect(bytesToHex(bleNotificationToUsbStyle(hexToBytes('8080F0000100F7')))).toBe('F0000100F7');
  });

  test('keeps original nibble-expanded packets and reassembles in sequence order', () => {
    const reassembler = new MultiPacketReassembler();
    const second = hexToBytes('F007060002000100010304F7');
    const first = hexToBytes('F007060002000000010102F7');
    expect(reassembler.addPacket(second)).toBeNull();
    expect(reassembler.addPacket(first)).toEqual([
      '8080F007060002000000010102F7',
      '8080F007060002000100010304F7',
    ]);
  });

  test('accepts a single Pocket Master response with expanded payload length', () => {
    const reassembler = new MultiPacketReassembler();
    expect(reassembler.addPacket(hexToBytes('F0030500010000000201020204F7'))).toEqual([
      '8080F0030500010000000201020204F7',
    ]);
    expect(reassembler.addPacket(hexToBytes('F0030500010000000101020204F7'))).toBeNull();
  });

  test('builds standard write frames and validates preset fields', () => {
    const frame = buildSysexWriteFrame([0x11, 0x42, 0x01, 0x20, 0x01, 0x00, 0x4b, 0x00]);
    expect(frame.startsWith('8080F0')).toBe(true);
    expect(frame.endsWith('F7')).toBe(true);
    expect(buildPresetFieldFrame(1, 75)).toBe(frame);
    expect(() => buildPresetFieldFrame(9, 75)).toThrow();
    expect(() => buildPresetFieldFrame(1, -1)).toThrow();
  });
});
