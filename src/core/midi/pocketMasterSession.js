import {TransactionQueue, waitForMessage} from './transactionQueue';
import {
  subscribeMidiData,
  subscribeConnection,
  sendMidiBytes,
  disconnectMidi,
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
    const normalized = event.transport === 'ble' ? bleNotificationToUsbStyle(raw) : raw;
    if (!normalized.length || normalized[0] !== 0xf0) return;
    const assembled = this.reassembler.addPacket(normalized);
    if (assembled == null) return;
    const message = classifyInbound(assembled);
    if (message.type === 'MALFORMED') return;
    this.messageListeners.forEach(callback => callback(message));
    this.onMessage(message);
    if (message.type === 'PRESET_MODIFIED' || message.type === 'PRESET_SAVED') this.onPresetChanged(message);
  }

  setTransport(transport) {
    this.transport = transport;
  }

  async sendFrame(frameHex) {
    if (!this.connected) throw new Error('Pocket Master is not connected');
    // Android MidiManager already applies BLE-MIDI packetization; send plain SysEx on both transports.\n    const bytes = usbFrameToWire(frameHex);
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
