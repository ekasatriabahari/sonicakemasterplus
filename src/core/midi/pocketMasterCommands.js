import commandLibrary from '../../data/command_library.json';
import {MODULES} from '../../data/effectCatalog';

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

async function sendAcked(session, frame, label) {
  if (!session?.connected) throw new Error('Pocket Master is not connected');
  const ack = await session.sendAndWaitForAck(frame, 1200);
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
  setGlobalValue: (session, name, value) =>
    sendAcked(session, getGlobalValueFrame(name, value), `global setting ${name}`),
};
