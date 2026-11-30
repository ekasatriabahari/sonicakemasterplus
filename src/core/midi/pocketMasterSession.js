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
    const assembled = this.reassembler.addPacket(wireBytes);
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
    const result = {session: null, preset: null, presetNames: null, irNames: null, cloneNames: null, errors: []};
    const ble = this.transport === 'ble';
    const steps = [
      ['session', 'Membuka sesi editor', () => this.enterEditSession(ble ? 3000 : 1800)],
      ['preset', 'Membaca preset aktif dan seluruh model efek', () => this.requestPresetState(ble ? 4000 : 2500)],
      ['presetNames', 'Membaca nama 100 preset', () => this.requestPresetNames(ble ? 6000 : 4000)],
      ['irNames', 'Membaca nama 5 slot IR', () => this.requestUserNames('ir', ble ? 3500 : 2200)],
      ['cloneNames', 'Membaca nama 5 slot Clone', () => this.requestUserNames('clone', ble ? 3500 : 2200)],
    ];
    this.onState({connected: true, transport: this.transport, state: 'syncing', progress: {current: 0, total: steps.length, label: 'Menyiapkan komunikasi MIDI'}});
    for (let index = 0; index < steps.length; index += 1) {
      const [key, label, run] = steps[index];
      this.onState({connected: true, transport: this.transport, state: 'syncing', progress: {current: index, total: steps.length, label}});
      try {
        result[key] = await run();
        if (!result[key]) result.errors.push(key + ': perangkat tidak mengirim respons.');
      } catch (error) {
        result.errors.push(key + ': ' + (error?.message || 'permintaan gagal'));
      }
    }
    this.onState({
      connected: true,
      transport: this.transport,
      state: result.errors.length ? 'ready_with_warnings' : 'ready',
      progress: {current: steps.length, total: steps.length, label: result.errors.length ? 'Sinkronisasi selesai dengan peringatan' : 'Sinkronisasi selesai'},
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

  async enterEditSession(timeoutMs = 1500) {
    const response = await this.requestDataFrame('8080F0050900010000000201020300F7', timeoutMs);
    return response?.hex || null;
  }

  async requestUserNames(kind = 'ir', timeoutMs = 1500) {
    const frame = kind === 'clone'
      ? '8080F0030500010000000201020204F7'
      : '8080F0020900010000000201020200F7';
    const response = await this.requestDataFrame(frame, timeoutMs);
    return response?.hex || null;
  }

  async requestPresetState(timeoutMs = 1500) {
    const response = await this.requestDataFrame('8080F0000900010000000201020401F7', timeoutMs);
    return response?.hex || null;
  }

  async requestPresetNames(timeoutMs = 4000) {
    const response = await this.requestDataFrame('8080F0000E00010000000201020400F7', timeoutMs);
    return response?.hex || null;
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
