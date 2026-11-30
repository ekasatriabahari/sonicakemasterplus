import commandLibrary from '../../data/command_library.json';
import {MODULES} from '../../data/effectCatalog';
import characterMap from '../../data/character_map.json';

function requireFrame(frame, description) {
  if (typeof frame !== 'string' || !frame.startsWith('8080F0') || !frame.endsWith('F7')) {
    throw new Error(`No Pocket Master command frame found for ${description}`);
  }
  return frame.toUpperCase();
}

export function getModuleStateFrame(moduleId, enabled) {
  const module = commandLibrary.moduleStates?.[String(moduleId)];
  return requireFrame(module?.[enabled ? 'on' : 'off'], `module ${moduleId} state`);
}

export function getEffectTypeFrame(moduleId, effectId) {
  const frame = commandLibrary.effectTypes?.[String(moduleId)]?.[String(effectId)];
  return requireFrame(frame, `module ${moduleId} effect ${effectId}`);
}

export function getParameterFrame(moduleId, parameterId, value) {
  const table = commandLibrary.parameters?.[String(moduleId)]?.[String(parameterId)];
  if (!table || typeof table !== 'object') throw new Error(`No parameter table for module ${moduleId}, parameter ${parameterId}`);
  const keys = Object.keys(table).filter(key => Number.isFinite(Number(key)));
  if (!keys.length) throw new Error('Parameter has no numeric value commands');
  const requested = Number(value);
  if (!Number.isFinite(requested)) throw new TypeError('Parameter value must be numeric');
  const selected = keys.reduce((best, key) => (
    Math.abs(Number(key) - requested) < Math.abs(Number(best) - requested) ? key : best
  ), keys[0]);
  return {frame: requireFrame(table[selected], `parameter ${moduleId}/${parameterId}=${selected}`), value: Number(selected)};
}

export function getChainOrderFrame(moduleIds) {
  if (!Array.isArray(moduleIds) || moduleIds.length !== 9 || new Set(moduleIds).size !== 9) {
    throw new Error('Pocket Master chain order must contain each of the nine modules exactly once');
  }
  const names = moduleIds.map(id => MODULES[id]);
  if (names.some(name => !name)) throw new Error('Chain contains an unknown Pocket Master module');
  const key = names.join('-');
  return requireFrame(commandLibrary.chainOrderCommands?.[key], `chain order ${key}`);
}

export function getPresetSelectFrame(presetId, bank = 'user') {
  const normalized = String(presetId).toUpperCase();
  const frames = commandLibrary.presetCommands?.[bank];
  return requireFrame(frames?.[normalized], `${bank} preset ${normalized}`);
}

export function getGlobalValueFrame(name, value) {
  const table = commandLibrary.globalCommands?.[name];
  return requireFrame(table?.[String(value)], `global setting ${name}=${value}`);
}


const characterCodes = Object.fromEntries(
  Object.entries(characterMap)
    .filter(([, character]) => character != null)
    .map(([code, character]) => [character, code]),
);

function encodePresetName(name) {
  const chars = String(name).split('');
  if (!chars.length || chars.length > 10) {
    throw new Error('Preset name must contain 1 to 10 characters');
  }
  const encoded = chars.map(character => {
    const code = characterCodes[character];
    if (!code) throw new Error(`Unsupported preset-name character: ${character}`);
    return code;
  });
  while (encoded.length < 10) encoded.push('0000');
  return encoded.join('');
}

function collapseNibbles(hex) {
  let output = '';
  for (let i = 0; i < hex.length; i += 2) output += hex[i + 1] ?? hex[i];
  return output;
}

function crc8Smbus(hex) {
  const bytes = hex.match(/.{2}/g) || [];
  let crc = 0;
  bytes.forEach(pair => {
    crc ^= parseInt(pair, 16);
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x80 ? (crc << 1) ^ 0x07 : crc << 1;
      crc &= 0xff;
    }
  });
  return crc.toString(16).toUpperCase().padStart(2, '0');
}

function expandByte(hex) {
  const value = hex.toUpperCase().padStart(2, '0');
  return `0${value[0]}0${value[1]}`;
}

export function getSavePresetFrame(slot, name) {
  if (!Number.isInteger(slot) || slot < 1 || slot > 50) {
    throw new Error('Save destination must be a User preset slot P01–P50');
  }
  const valueHex = (slot - 1).toString(16).padStart(2, '0');
  const presetBytes = `0${valueHex[0]}0${valueHex[1]}`;
  const template = '0001000001030101040a{PRESET_BYTES}000000000000{ENCODED_NAME}000000000000';
  const payload = template
    .replace('{PRESET_BYTES}', presetBytes)
    .replace('{ENCODED_NAME}', encodePresetName(name));
  const crc = crc8Smbus(collapseNibbles(payload));
  return `8080F0${expandByte(crc)}${payload.toUpperCase()}F7`;
}

async function sendAcked(session, frame, label, timeoutMs = 1200) {
  if (!session?.connected) throw new Error('Pocket Master is not connected');
  const ack = await session.sendAndWaitForAck(frame, timeoutMs);
  if (!ack) throw new Error(`Pocket Master did not ACK ${label}`);
  return true;
}

export const PocketMasterCommands = {
  setModuleState: (session, moduleId, enabled) =>
    sendAcked(session, getModuleStateFrame(moduleId, enabled), `module ${moduleId}`),
  setEffectType: (session, moduleId, effectId) =>
    sendAcked(session, getEffectTypeFrame(moduleId, effectId), `effect ${effectId}`),
  setParameter: async (session, moduleId, parameterId, value) => {
    const command = getParameterFrame(moduleId, parameterId, value);
    await sendAcked(session, command.frame, `parameter ${moduleId}/${parameterId}`);
    return command.value;
  },
  setChainOrder: (session, moduleIds) =>
    sendAcked(session, getChainOrderFrame(moduleIds), 'effect chain order'),
  selectPreset: (session, presetId, bank = 'user') =>
    sendAcked(session, getPresetSelectFrame(presetId, bank), `preset ${presetId}`),
  savePreset: (session, slot, name) =>
    sendAcked(session, getSavePresetFrame(slot, name), `save preset P${String(slot).padStart(2, '0')}`, 3000),
  setGlobalValue: (session, name, value) =>
    sendAcked(session, getGlobalValueFrame(name, value), `global setting ${name}`),
};
