import {MODULES, CHARACTER_MAP} from './effectCatalog';

const USB_DUMP_HEADER = '8080F00706000100000000';
const VOLUME_MARKER = '01020000040000';
const BPM_MARKER = '02020000040000';
const CHAIN_MARKER = '0A000000';

function readUint16LE(payload, payloadHex, marker) {
  const markerIndex = payloadHex.indexOf(marker);
  if (markerIndex < 0 || markerIndex % 2 !== 0) return null;
  const byteIndex = (markerIndex + marker.length) / 2;
  if (byteIndex + 3 >= payload.length) return null;
  const low = (Number.parseInt(payload[byteIndex], 16) << 4) | Number.parseInt(payload[byteIndex + 1], 16);
  const high = (Number.parseInt(payload[byteIndex + 2], 16) << 4) | Number.parseInt(payload[byteIndex + 3], 16);
  return (high << 8) | low;
}

function readFootswitchMask(dumpHex, byteOffset) {
  if ((byteOffset + 4) * 2 > dumpHex.length) return 0;
  const nibbleByte = index => Number.parseInt(dumpHex.slice(index * 2, index * 2 + 2), 16) || 0;
  const low = (nibbleByte(byteOffset) << 4) | nibbleByte(byteOffset + 1);
  const high = (nibbleByte(byteOffset + 2) << 4) | nibbleByte(byteOffset + 3);
  return low | (high << 8);
}

export function decodePresetState(dumpHex) {
  try {
    const hex = String(dumpHex).toUpperCase();
    if (hex.length < 422) return null;
    const packet = `${USB_DUMP_HEADER}${hex.slice(22, 422)}F7`;
    const packetBytes = packet.match(/.{2}/g) ?? [];
    const payload = packetBytes.slice(5, -1);
    const payloadHex = payload.join('');
    const volume = readUint16LE(payload, payloadHex, VOLUME_MARKER);
    const bpm = readUint16LE(payload, payloadHex, BPM_MARKER);

    const chainMarkerIndex = payloadHex.lastIndexOf(CHAIN_MARKER);
    if (chainMarkerIndex < 0) return null;
    const chainByteIndex = chainMarkerIndex / 2;
    const globalStateIndex = chainByteIndex - 10;
    const nibble1Index = chainByteIndex - 13;
    const nibble2Index = chainByteIndex - 12;
    if (globalStateIndex < 0 || nibble1Index < 0 || nibble2Index >= payload.length) return null;

    const globalState = Number.parseInt(payload[globalStateIndex], 16);
    const cloneMode = (globalState & 2) !== 0;
    const reverbOn = (globalState & 1) !== 0;
    const mainMask = Number.parseInt(payload[nibble1Index][1] + payload[nibble2Index][1], 16);
    const moduleStates = {};
    for (let id = 0; id <= 8; id += 1) {
      const name = MODULES[id];
      if (!name) continue;
      let enabled = id === 8 ? reverbOn : (mainMask & (1 << id)) !== 0;
      if (cloneMode && id === 4) enabled = true;
      moduleStates[name] = enabled;
    }

    const chainData = payload.slice(chainByteIndex + 4);
    const chainOrder = [];
    const seen = new Set();
    let hasNoiseReduction = false;
    for (let i = 0; i < chainData.length - 1 && chainOrder.length < 9; i += 1) {
      const id = Number.parseInt(chainData[i], 16);
      const name = MODULES[id];
      if (name && chainData[i + 1] === '00' && !seen.has(id)) {
        chainOrder.push(name);
        seen.add(id);
        if (id === 0) hasNoiseReduction = true;
        i += 1;
      }
    }
    if (!hasNoiseReduction && chainOrder.length < 9) chainOrder.unshift('NR');

    return {
      isCloneMode: cloneMode,
      presetVolume: volume ?? 75,
      presetBpm: bpm ?? 120,
      moduleStates,
      chainOrder,
      footswitchFs1Mask: readFootswitchMask(hex, 947),
      footswitchFs2Mask: readFootswitchMask(hex, 955),
    };
  } catch {
    return null;
  }
}

export function stripNameFrame(frameHex) {
  let hex = String(frameHex).toUpperCase();
  if (hex.startsWith('8080F0')) hex = hex.slice(6);
  else if (hex.startsWith('F0')) hex = hex.slice(2);
  if (hex.endsWith('F7')) hex = hex.slice(0, -2);
  return hex;
}

export function isValidNameBlock(block) {
  if (block.length !== 40) return false;
  let padding = false;
  let hasCharacter = false;
  for (let index = 0; index < 10; index += 1) {
    const code = block.slice(index * 4, index * 4 + 4).toUpperCase();
    if (padding) {
      if (code !== '0000') return false;
    } else if (!Object.prototype.hasOwnProperty.call(CHARACTER_MAP, code)) {
      return false;
    } else if (CHARACTER_MAP[code] == null) {
      padding = true;
    } else {
      hasCharacter = true;
    }
  }
  return hasCharacter;
}

function decodeNameBlock(block) {
  let name = '';
  for (let index = 0; index < block.length; index += 4) {
    const character = CHARACTER_MAP[block.slice(index, index + 4).toUpperCase()];
    if (character == null) break;
    name += character;
  }
  return name;
}

function decodeFixedNames(frameHex, {headerBytes, strideBytes, count}) {
  const payload = stripNameFrame(frameHex);
  return Array.from({length: count}, (_, index) => {
    const start = (headerBytes + strideBytes * index) * 2;
    const block = payload.slice(start, start + 40);
    return block.length === 40 && isValidNameBlock(block) ? decodeNameBlock(block) : '';
  });
}

export function decodePresetNames(frameHex) {
  const names = decodeFixedNames(frameHex, {headerBytes: 20, strideBytes: 40, count: 100});
  const result = {};
  names.forEach((name, index) => {
    if (!name) return;
    const bank = index < 50 ? 'P' : 'F';
    const number = (index % 50) + 1;
    result[`${bank}${String(number).padStart(2, '0')}`] = name;
  });
  return result;
}

export function decodeUserNames(frameHex, fallbackPrefix) {
  return decodeFixedNames(frameHex, {headerBytes: 22, strideBytes: 32, count: 5})
    .map((name, index) => name || `${fallbackPrefix} ${index + 1}`);
}

export function encodePresetName(name) {
  const reverse = new Map(Object.entries(CHARACTER_MAP)
    .filter(([, character]) => character != null)
    .map(([code, character]) => [character, code]));
  return Array.from({length: 10}, (_, index) => {
    if (index >= name.length) return '0000';
    return reverse.get(name[index]) ?? '0000';
  }).join('');
}
