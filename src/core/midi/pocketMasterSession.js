import {TransactionQueue, waitForMessage} from './transactionQueue';
import {
  subscribeMidiData,
  subscribeConnection,
  sendMidiBytes,
  disconnectMidi,
  connectUsbMidi,
  connectBleMidi,
} from './pocketMidiNative';
import {classifyInbound} from '../protocol/inboundMessage';
import {usbFrameToWire, bleNotificationToUsbStyle} from '../protocol/framing';
import {bytesToHex} from '../protocol/hex';
import {MultiPacketReassembler} from '../protocol/multiPacketReassembler';

export class PocketMasterSession {
  constructor({onState = () => {}, onMessage = () => {}, onPresetChanged = () => {}} = {}) {
    this.onState = onState;
    this.onMessage = onMessage;
    this.onPresetChanged = onPresetChanged;
    this.transport = null;
    this.connected = false;
    this.queue = new TransactionQueue();
    this.reassembler = new MultiPacketReassembler();
    this.listeners = [];
    this.messageListeners = new Set();
    this.messageBus = {
      addListener: callback => {
        this.messageListeners.add(callback);
        return {remove: () => this.messageListeners.delete(callback)};
      },
    };
  }

  attach() {
    if (this.listeners.length) return;
    this.listeners.push(subscribeMidiData(event => this.handleData(event)));
    this.listeners.push(subscribeConnection(event => {
      this.connected = event.state === 'connected';
      if (!this.connected) this.queue.close();
      else this.queue.reopen();
      this.onState({connected: this.connected, transport: event.detail || this.transport, state: event.state});
    }));
  }

  handleData(event) {
    const raw = Uint8Array.from(event.bytes || []);
    const wireBytes = event.transport === 'ble' ? bleNotificationToUsbStyle(raw) : raw;
    if (!wireBytes.length || wireBytes[0] !== 0xf0) return;
    // Android MidiReceiver delivers raw MIDI SysEx (F0...F7). The Pocket
    // Master protocol catalog uses the USB-style 8080 prefix, so normalize
    // both USB and BLE inbound frames before classification.
    // Reassembler expects the raw SysEx wire frame (F0...F7). It adds
    // the 8080 protocol prefix itself after reassembly. Passing a prefixed
    // frame here makes it reject every response because byte 0 is 0x80.
    // PocketEdit handles BLE notifications as independent SysEx messages.
    // Its packet-count fields are part of the payload protocol, not BLE fragments.
    // USB responses, in contrast, use the split-packet reassembly path.
    const assembled = event.transport === 'ble'
      ? bytesToHex(Uint8Array.from([0x80, 0x80, ...wireBytes]))
      : this.reassembler.addPacket(wireBytes);
    if (assembled == null) return;
    const message = classifyInbound(assembled);
    if (message.type === 'MALFORMED') return;
    this.messageListeners.forEach(callback => callback(message));
    this.onMessage(message);
    if (message.type === 'PRESET_MODIFIED' || message.type === 'PRESET_SAVED') this.onPresetChanged(message);
  }

  async connectUsb(deviceId) {
    this.setTransport('usb');
    this.queue.reopen();
    await connectUsbMidi(deviceId);
    this.connected = true;
    this.onState({connected: true, transport: 'usb', state: 'connected'});
    return this.initializeDevice();
  }

  async connectBle(address) {
    this.setTransport('ble');
    this.queue.reopen();
    await connectBleMidi(address);
    this.connected = true;
    this.onState({connected: true, transport: 'ble', state: 'connected'});
    return this.initializeDevice();
  }

  async initializeDevice() {
    const result = {
      cloneNames: null,
      irNames: null,
      globalSettings: null,
      presetNames: [],
      currentPreset: null,
      presetState: [],
      errors: [],
    };
    const ble = this.transport === 'ble';
    const steps = [
      ['cloneNames', 'Membaca nama Clone', () => this.requestUserNames('clone', ble ? 4000 : 2500)],
      ['irNames', 'Membaca nama User IR', () => this.requestUserNames('ir', ble ? 4000 : 2500)],
      ['globalSettings', 'Membaca Global Settings', () => this.requestGlobalSettings(ble ? 4000 : 2500)],
      ['presetNames', 'Membaca 100 nama preset', () => this.requestPresetNames(ble ? 10000 : 5000)],
      ['currentPreset', 'Mendeteksi preset aktif', () => this.requestCurrentPreset(ble ? 4000 : 2500)],
      ['presetState', 'Membaca status, urutan, model dan parameter efek', () => this.requestPresetState(ble ? 6000 : 4000)],
    ];

    this.onState({
      connected: true,
      transport: this.transport,
      state: 'syncing',
      progress: {current: 0, total: steps.length, label: 'Menyiapkan komunikasi MIDI'},
    });

    for (let index = 0; index < steps.length; index += 1) {
      const [key, label, run] = steps[index];
      this.onState({
        connected: true,
        transport: this.transport,
        state: 'syncing',
        progress: {current: index, total: steps.length, label},
      });
      try {
        result[key] = await run();
        const empty = Array.isArray(result[key]) ? result[key].length === 0 : !result[key];
        if (empty) result.errors.push(key + ': tidak menerima data yang diharapkan.');
      } catch (error) {
        result.errors.push(key + ': ' + (error?.message || 'permintaan gagal'));
      }
    }

    this.onState({
      connected: true,
      transport: this.transport,
      state: result.errors.length ? 'ready_with_warnings' : 'ready',
      progress: {
        current: steps.length,
        total: steps.length,
        label: result.errors.length ? 'Sinkronisasi selesai dengan peringatan' : 'Sinkronisasi selesai',
      },
      initializationErrors: result.errors,
      initializationData: result,
    });
    return result;
  }

  setTransport(transport) {
    this.transport = transport;
  }

  async sendFrame(frameHex) {
    if (!this.connected) throw new Error('Pocket Master is not connected');
    // Android MidiManager already applies BLE-MIDI packetization; send plain SysEx on both transports.
    const bytes = usbFrameToWire(frameHex);
    return sendMidiBytes(bytes);
  }

  async sendAndWait(frameHex, selector, timeoutMs = 1200) {
    return this.queue.run(() => waitForMessage(
      this.messageBus,
      () => this.sendFrame(frameHex),
      selector,
      timeoutMs,
    ));
  }

  async sendAndWaitForAck(frameHex, timeoutMs = 1200) {
    const message = await this.sendAndWait(frameHex, item => item.type === 'ACK' ? item : null, timeoutMs);
    return Boolean(message);
  }

  async requestDataFrame(frameHex, timeoutMs = 1200) {
    return this.queue.run(() => waitForMessage(
      this.messageBus,
      () => this.sendFrame(frameHex),
      item => item.type === 'DATA' ? item : null,
      timeoutMs,
    ));
  }

  async collectDataFrames(frameHex, {
    timeoutMs = 3000,
    expectedCount = 1,
    stopOnTerminator = false,
    quietMs = 0,
  } = {}) {
    return this.queue.run(() => new Promise((resolve, reject) => {
      const frames = [];
      let settled = false;
      let timeout;
      let quietTimeout;
      let subscription;

      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearTimeout(quietTimeout);
        subscription?.remove();
        resolve(value);
      };

      timeout = setTimeout(() => finish(frames), timeoutMs);
      subscription = this.messageBus.addListener(message => {
        if (message.type === 'TERMINATOR') {
          if (stopOnTerminator) finish(frames);
          return;
        }
        if (message.type !== 'DATA') return;
        frames.push(message.hex);

        if (frames.length >= expectedCount) {
          finish(frames);
          return;
        }
        if (quietMs > 0) {
          clearTimeout(quietTimeout);
          quietTimeout = setTimeout(() => finish(frames), quietMs);
        }
      });

      Promise.resolve(this.sendFrame(frameHex)).catch(error => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearTimeout(quietTimeout);
        subscription?.remove();
        reject(error);
      });
    }));
  }

  async requestUserNames(kind = 'ir', timeoutMs = 3000) {
    const isClone = kind === 'clone';
    const frame = isClone
      ? '8080F0030500010000000201020204F7'
      : '8080F0020900010000000201020200F7';
    const signature = isClone ? '01020204' : '01020200';
    const response = await this.sendAndWait(
      frame,
      item => item.type === 'DATA' && item.hex.includes(signature) ? item : null,
      timeoutMs,
    );
    return response?.hex || null;
  }

  async requestGlobalSettings(timeoutMs = 3000) {
    const response = await this.sendAndWait(
      '8080F00B0900010000000201020100F7',
      item => item.type === 'DATA' ? item : null,
      timeoutMs,
    );
    return response?.hex || null;
  }

  async requestPresetNames(timeoutMs = 10000) {
    const frames = await this.collectDataFrames(
      '8080F0000E00010000000201020400F7',
      {
        timeoutMs,
        expectedCount: this.transport === 'ble' ? Number.MAX_SAFE_INTEGER : 1,
        stopOnTerminator: this.transport === 'ble',
        quietMs: this.transport === 'ble' ? 1500 : 0,
      },
    );
    return frames;
  }

  async requestCurrentPreset(timeoutMs = 3000) {
    const response = await this.sendAndWait(
      '8080F0000700010000000201020403F7',
      item => {
        if (item.type !== 'DATA' || item.hex.length < 34) return null;
        const first = parseInt(item.hex.slice(30, 32), 16);
        const second = parseInt(item.hex.slice(32, 34), 16);
        if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
        const index = parseInt(first.toString(16) + second.toString(16), 16);
        return index >= 0 && index <= 99 ? item : null;
      },
      timeoutMs,
    );
    return response?.hex || null;
  }

  async requestPresetState(timeoutMs = 5000) {
    const frames = await this.collectDataFrames(
      '8080F0000900010000000201020401F7',
      {
        timeoutMs,
        expectedCount: this.transport === 'ble' ? 5 : 1,
      },
    );

    // PocketEdit receives five independent BLE dump packets. USB returns one
    // large reassembled dump, which PocketEdit splits into the same five
    // logical packets before decoding effect signatures and parameter offsets.
    if (this.transport === 'usb' && frames.length === 1 && frames[0].length > 1622) {
      const dump = frames[0];
      const header = '8080F00706000100000000';
      const packets = [
        header + dump.slice(22, 422) + 'F7',
        header + dump.slice(422, 822) + 'F7',
        header + dump.slice(822, 1222) + 'F7',
        header + dump.slice(1222, 1622) + 'F7',
        header + dump.slice(1622),
      ];
      if (packets.some(packet => packet.length < 30 || !packet.endsWith('F7'))) {
        throw new Error('USB preset dump is incomplete or malformed');
      }
      return packets;
    }

    const expected = this.transport === 'ble' ? 5 : 1;
    if (frames.length !== expected) {
      throw new Error(`Preset dump incomplete: received ${frames.length}/${expected} packets`);
    }
    return frames;
  }

  async uploadChunks({chunks, context = 'ir', commitSignature, onProgress, ackTimeoutMs = 1200, ackRetries = 10, commitTimeoutMs = 6000}) {
    if (!Array.isArray(chunks) || chunks.length === 0) throw new Error('Upload contains no SysEx chunks');
    const contextFrame = context === 'clone'
      ? '8080F0030500010000000201020204F7'
      : '8080F0020900010000000201020200F7';
    return this.queue.run(async () => {
      const contextReply = await waitForMessage(
        this.messageBus,
        () => this.sendFrame(contextFrame),
        item => item.type === 'DATA' ? item : null,
        1800,
      );
      if (!contextReply) throw new Error('Device did not enter the upload context');

      for (let index = 0; index < chunks.length; index += 1) {
        let acknowledged = false;
        for (let attempt = 0; attempt < ackRetries && !acknowledged; attempt += 1) {
          const ack = await waitForMessage(
            this.messageBus,
            () => this.sendFrame(chunks[index]),
            item => item.type === 'ACK' ? item : null,
            ackTimeoutMs,
          );
          acknowledged = Boolean(ack);
        }
        if (!acknowledged) return 'noAck';
        if (onProgress) onProgress(index + 1, chunks.length);
      }

      const commit = await waitForMessage(
        this.messageBus,
        () => Promise.resolve(),
        item => item.type === 'DATA' && item.hex.includes(commitSignature) ? item : null,
        commitTimeoutMs,
      );
      const refresh = await waitForMessage(
        this.messageBus,
        () => this.sendFrame(contextFrame),
        item => item.type === 'DATA' ? item : null,
        1800,
      );
      if (!refresh) this.onMessage({type: 'WARNING', detail: 'Upload completed but slot names could not be refreshed'});
      return commit ? 'committed' : 'notCommitted';
    });
  }

  async disconnect() {
    this.queue.close();
    await disconnectMidi();
    this.connected = false;
    this.transport = null;
    this.reassembler.reset();
    this.onState({connected: false, state: 'disconnected'});
  }

  dispose() {
    this.listeners.forEach(listener => listener.remove());
    this.listeners = [];
    this.messageListeners.clear();
    this.disconnect().catch(() => {});
  }
}
