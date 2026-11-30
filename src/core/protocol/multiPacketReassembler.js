import {bytesToHex} from './hex';

// Reassembles the Sonicake USB split-packet format used by the source editor.
export class MultiPacketReassembler {
  constructor() {
    this.responses = new Map();
  }

  reset() {
    this.responses.clear();
  }

  addPacket(input) {
    const packet = input instanceof Uint8Array ? input : Uint8Array.from(input);
    if (packet.length < 7 || packet[0] !== 0xf0) return null;

    const total = (packet[3] << 4) | packet[4];
    const current = (packet[5] << 4) | packet[6];
    if (total <= 1) return bytesToHex(Uint8Array.from([0x80, 0x80, ...packet]));

    if (total > 64 || current >= total || packet.length < 10 || packet[packet.length - 1] !== 0xf7) {
      return null;
    }

    const id = `${packet[3]}_${packet[4]}`;
    let response = this.responses.get(id);
    if (!response) {
      response = {total, packets: new Map()};
      this.responses.set(id, response);
    }
    if (response.total !== total) {
      this.responses.delete(id);
      return null;
    }
    response.packets.set(current, packet);

    for (let index = 0; index < total; index += 1) {
      if (!response.packets.has(index)) return null;
    }

    const first = response.packets.get(0);
    const payload = [];
    for (let index = 0; index < total; index += 1) {
      const part = response.packets.get(index);
      payload.push(...part.slice(9, -1));
    }
    this.responses.delete(id);

    return bytesToHex(Uint8Array.from([
      0x80, 0x80, first[1], first[2], 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
      ...payload, 0xf7,
    ]));
  }
}
