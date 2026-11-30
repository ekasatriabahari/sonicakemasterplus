import {NativeModules} from 'react-native';

const {Tone3000SecureModule} = NativeModules;

function assertAvailable() {
  if (!Tone3000SecureModule) {
    throw new Error('Secure storage is unavailable. Rebuild the Android app after installing this version.');
  }
}

export const Tone3000SecureStorage = {
  generatePkce: async () => { assertAvailable(); return Tone3000SecureModule.generatePkce(); },
  set: async (key, value) => { assertAvailable(); return Tone3000SecureModule.setSecureValue(key, String(value)); },
  get: async key => { assertAvailable(); return Tone3000SecureModule.getSecureValue(key); },
  remove: async key => { assertAvailable(); return Tone3000SecureModule.removeSecureValue(key); },
};
