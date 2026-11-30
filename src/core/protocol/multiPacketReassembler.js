import {bytesToHex} from './hex';

// Android's MIDI API delivers complete SysEx packets without the BLE 8080
// timestamp. Pocket Master header fields are nibble-expanded pairs.
function readExpandedByte(packet, offset) {
  if (offset + 1 >= packet.length) return null;
  const high = packet[offset];
  const low = packet[offset + 1];
  if (high > 0x0f || low > 0x0f) return null;
  return (high << 4) | low;
}

function toEditorFrame(packet) {
  return bytesToHex(Uint8Array.from([0x80, 0x80, ...packet]));
}

export class MultiPacketReassembler {
  constructor() {
    this.responses = new Map();
  }

  reset() {
    this.responses.clear();
  }

  addPacket(input) {
    const packet = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
    if (packet.length < 10 || packet[0] !== 0xf0 || packet[packet.length - 1] !== 0xf7) return null;

    // Raw MIDI starts at F0 (the optional BLE 8080 timestamp is already gone):
    // CRC[1..2], total[3..4], packet index[5..6], payload length[7..8],
    // nibble-expanded payload[9..last-1].
    const checksum = readExpandedByte(packet, 1);
    const total = readExpandedByte(packet, 3);
    const current = readExpandedByte(packet, 5);
    const payloadLength = readExpandedByte(packet, 7);
    if (checksum === null || total === null || current === null || payloadLength === null) return null;
    if (total < 1 || total > 64 || current >= total) return null;

    const payload = packet.slice(9, -1);
    if (payload.length !== payloadLength * 2) return null;
    // Every logical payload byte is represented by two 4-bit MIDI bytes.
    for (const value of payload) if (value > 0x0f) return null;

    if (total === 1) {
      if (current !== 0) return null;
      return [toEditorFrame(packet)];
    }

    const id = packet[3] + '_' + packet[4];
    let response = this.responses.get(id);
    if (!response || response.total !== total) {
      response = {total, packets: new Map()};
      this.responses.set(id, response);
    }

    // A repeated packet zero means a new dump has started.
    if (current === 0 && response.packets.has(0)) {
      response = {total, packets: new Map()};
      this.responses.set(id, response);
    }
    response.packets.set(current, packet);

    if (response.packets.size < total) return null;
    const frames = [];
    for (let index = 0; index < total; index += 1) {
      const item = response.packets.get(index);
      if (!item) return null;
      frames.push(toEditorFrame(item));
    }
    this.responses.delete(id);
    return frames;
  }
}
