import {bytesToHex} from './hex';

// PocketEdit's USB WebMIDI path reconstructs transport-level multi-packet
// SysEx messages by concatenating each packet's payload (byte 9..F7).
// BLE is deliberately NOT passed through this reassembler: PocketEdit handles
// its BLE notifications one-by-one using sync-state flags.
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

    const total = (packet[3] << 4) | packet[4];
    const current = (packet[5] << 4) | packet[6];
    if (!Number.isInteger(total) || total < 1 || total > 128 || current >= total) return null;

    if (total === 1) return '8080' + bytesToHex(packet);

    // Match PocketEdit: packet [3:4] identifies the same USB dump; CRC varies
    // per packet and must never be used as the response key.
    const responseId = packet[3] + '_' + packet[4];
    let response = this.responses.get(responseId);
    if (!response || response.totalPackets !== total) {
      response = {totalPackets: total, packets: new Map()};
      this.responses.set(responseId, response);
    }

    if (current === 0 && response.packets.has(0)) {
      response = {totalPackets: total, packets: new Map()};
      this.responses.set(responseId, response);
    }
    response.packets.set(current, packet);

    if (response.packets.size < total) return null;
    const payload = [];
    for (let index = 0; index < total; index += 1) {
      const fragment = response.packets.get(index);
      if (!fragment) return null;
      for (let offset = 9; offset < fragment.length - 1; offset += 1) payload.push(fragment[offset]);
    }

    // Reproduce PocketEdit's synthetic single-packet frame exactly.
    const synthetic = new Uint8Array(payload.length + 10);
    synthetic[0] = 0xf0;
    synthetic[1] = packet[1];
    synthetic[2] = packet[2];
    synthetic[3] = 0x00;
    synthetic[4] = 0x01;
    synthetic[5] = 0x00;
    synthetic[6] = 0x00;
    synthetic[7] = 0x00;
    synthetic[8] = 0x00;
    synthetic.set(payload, 9);
    synthetic[synthetic.length - 1] = 0xf7;

    this.responses.delete(responseId);
    return '8080' + bytesToHex(synthetic);
  }
}
