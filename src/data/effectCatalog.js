import commandLibrary from './command_library.json';
import effectLibrary from './effect_library.json';
import effectSignatures from './effect_signatures.json';
import deviceCapabilities from './device_capabilities.json';
import modules from './modules.json';
import parameterLocations from './algid_location_map.json';
import parameterValueLookup from './value_reverse_lookup.json';
import characterMap from './character_map.json';

const toNumericMap = source => Object.fromEntries(
  Object.entries(source).map(([key, value]) => [Number(key), value]),
);

export const MODULES = toNumericMap(modules);
export const EFFECTS = toNumericMap(effectLibrary);
export const COMMANDS = commandLibrary;
export const DEVICE_CAPABILITIES = deviceCapabilities;
export const EFFECT_SIGNATURES = effectSignatures;
export const PARAMETER_LOCATIONS = parameterLocations;
export const PARAMETER_VALUE_LOOKUP = parameterValueLookup;
export const CHARACTER_MAP = characterMap;

export function getModuleName(moduleId) {
  return MODULES[moduleId] ?? `MODULE ${moduleId}`;
}

export function getEffectDefinition(effectId) {
  return EFFECTS[effectId] ?? null;
}

export function getEffectChoices(moduleId, model = 'pocketMaster') {
  const available = COMMANDS.effectTypes?.[String(moduleId)] ?? {};
  const modelEffects = DEVICE_CAPABILITIES.models?.[model]?.effects;
  const allowed = modelEffects?.[String(moduleId)];
  return Object.keys(available)
    .map(Number)
    .filter(id => !allowed || allowed.includes(id))
    .sort((a, b) => a - b)
    .map(id => ({id, ...EFFECTS[id]}))
    .filter(effect => effect.name);
}

export function getEffectSignatureMap() {
  // effect_library.json is keyed by the hardware effect ID; individual
  // definition objects intentionally do not contain an "id" property.
  // Reading effect.id here produced an all-undefined lookup, so no effect
  // signature from the PocketEdit preset dump could ever resolve.
  const nameToId = new Map(
    Object.entries(EFFECTS).map(([id, effect]) => [effect.name, Number(id)]),
  );
  return Object.fromEntries(Object.entries(EFFECT_SIGNATURES).map(([moduleId, spec]) => [
    moduleId,
    {
      offset: spec.offset,
      length: spec.length,
      signatureToEffectId: Object.fromEntries(
        Object.entries(spec.signatures)
          .map(([signature, name]) => [signature.toUpperCase(), nameToId.get(name)])
          .filter(([, id]) => Number.isInteger(id)),
      ),
    },
  ]));
}

export function decodeSelectedEffects(dumpHex) {
  const hex = String(dumpHex).toUpperCase();
  if (hex.length < 822) return {};
  const packet = `8080F00706000100000000${hex.slice(422, 822)}F7`;
  const bytes = packet.match(/.{2}/g) ?? [];
  const selected = {0: 1}; // NR is a fixed Gate module.
  for (const [moduleId, spec] of Object.entries(getEffectSignatureMap())) {
    const signature = bytes.slice(spec.offset, spec.offset + spec.length).join('');
    const effectId = spec.signatureToEffectId[signature];
    if (effectId !== undefined) selected[moduleId] = effectId;
  }
  return selected;
}

export function decodeParameterValues(dumpHex, selectedEffects) {
  try {
    const hex = String(dumpHex).toUpperCase();
    if (hex.length < 1623) return {};
    const ranges = [[22, 422], [422, 822], [822, 1222], [1222, 1622], [1622, hex.length - 1]];
    const packets = ranges.map(([start, end]) => (
      `8080F00706000100000000${hex.slice(start, end)}F7`.match(/.{2}/g) ?? []
    ));
    const selected = {0: 1, ...selectedEffects};
    const output = {};
    for (const [moduleIdText, effectId] of Object.entries(selected)) {
      const moduleId = Number(moduleIdText);
      const definition = EFFECTS[effectId];
      if (!definition) continue;
      const values = {};
      for (const parameter of definition.alg ?? []) {
        const location = PARAMETER_LOCATIONS[`${moduleId}_${parameter.algId}`];
        if (!location) continue;
        const packet = packets[location.p];
        if (!packet || location.o < 0 || packet.length < location.o + 6) continue;
        const block = packet.slice(location.o, location.o + 6).join('').toUpperCase();
        if (Object.prototype.hasOwnProperty.call(PARAMETER_VALUE_LOOKUP, block)) {
          values[parameter.algId] = PARAMETER_VALUE_LOOKUP[block];
        }
      }
      if (Object.keys(values).length) output[moduleId] = values;
    }
    return output;
  } catch {
    return {};
  }
}

export function getEffectParameters(effectId) {
  const definition = getEffectDefinition(effectId);
  return definition?.alg ?? [];
}
