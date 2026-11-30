import {NativeEventEmitter, NativeModules, PermissionsAndroid, Platform} from 'react-native';

const Native = NativeModules.PocketMidi;
const emitter = Native ? new NativeEventEmitter(Native) : null;

function ensureNative() {
  if (!Native || !emitter) {
    throw new Error('Pocket MIDI native module is not available. Rebuild the Android app after installing this version.');
  }
}

export async function requestMidiPermissions({ble = false} = {}) {
  if (Platform.OS !== 'android' || Platform.Version < 23) return true;
  const permissions = [];
  if (ble && Platform.Version >= 31) {
    permissions.push(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    );
  } else if (ble && Platform.Version <= 30) {
    permissions.push(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  }
  if (!permissions.length) return true;
  const result = await PermissionsAndroid.requestMultiple(permissions);
  return permissions.every(permission => result[permission] === PermissionsAndroid.RESULTS.GRANTED);
}

export const subscribeMidiData = callback => {
  ensureNative();
  return emitter.addListener('pocketMidiData', callback);
};
export const subscribeConnection = callback => {
  ensureNative();
  return emitter.addListener('pocketMidiConnection', callback);
};
export const subscribeBleDevices = callback => {
  ensureNative();
  return emitter.addListener('pocketMidiBleDevice', callback);
};

export async function listUsbMidiDevices() {
  ensureNative();
  return Native.listUsbDevices();
}
export async function connectUsbMidi(deviceId) {
  ensureNative();
  return Native.connectUsb(deviceId);
}
export async function startBleMidiScan() {
  ensureNative();
  const granted = await requestMidiPermissions({ble: true});
  if (!granted) throw new Error('Bluetooth permission was denied');
  return Native.startBleScan();
}
export async function stopBleMidiScan() {
  ensureNative();
  return Native.stopBleScan();
}
export async function connectBleMidi(address) {
  ensureNative();
  const granted = await requestMidiPermissions({ble: true});
  if (!granted) throw new Error('Bluetooth permission was denied');
  return Native.connectBle(address);
}
export async function sendMidiBytes(bytes) {
  ensureNative();
  return Native.sendSysEx(Array.from(bytes));
}
export async function disconnectMidi() {
  if (Native) return Native.disconnect();
  return false;
}
