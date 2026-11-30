import {NativeEventEmitter} from 'react-native';
import {TransactionQueue, waitForMessage} from './transactionQueue';
import {
  subscribeMidiData,
  subscribeConnection,
  sendMidiBytes,
  disconnectMidi,
} from './pocketMidiNative';
import {classifyInboundMessage} from '../protocol/inboundMessage';
import {usbFrameToWire, bleFrameToWire, bleNotificationToUsbStyle} from '../protocol/framing';
import {bytesToHex, hexToBytes} from '../protocol/hex';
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
    this.inbound = new NativeEventEmitter();
  }

  attach() {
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
    const hex = bytesToHex(normalized);
    const packet = this.reassembler.push(normalized);
    const completeHex = packet ? bytesToHex(packet) : hex;
    const message = classifyInboundMessage(completeHex);
    if (message) {
      this.onMessage(message);
      if (message.type === 'PRESET_MODIFIED' || message.type === 'PRESET_SAVED') this.onPresetChanged(message);
    }
  }

  setTransport(transport) {
    this.transport = transport;
  }

  async sendFrame(frameHex) {
    if (!this.connected) throw new Error('Pocket Master is not connected');
    const bytes = this.transport === 'ble' ? bleFrameToWire(frameHex) : usbFrameToWire(frameHex);
    return sendMidiBytes(bytes);
  }

  async transact(frameHex, selector, timeoutMs = 1200) {
    return this.queue.run(async () => waitForMessage(
      {addListener: callback => {
        const subscription = this.messageBus.addListener(callback);
        return subscription;
      }},
      () => this.sendFrame(frameHex),
      selector,
      timeoutMs,
    ));
  }

  async disconnect() {
    this.queue.close();
    await disconnectMidi();
    this.connected = false;
    this.transport = null;
    this.onState({connected: false, state: 'disconnected'});
  }

  dispose() {
    this.listeners.forEach(listener => listener.remove());
    this.listeners = [];
    this.disconnect().catch(() => {});
  }
}
