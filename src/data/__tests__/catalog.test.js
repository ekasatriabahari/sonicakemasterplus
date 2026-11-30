import {getEffectChoices, getEffectDefinition, getEffectParameters, getModuleName, decodeSelectedEffects, decodeParameterValues} from '../effectCatalog';
import {decodePresetState, decodePresetNames, decodeUserNames, encodePresetName, stripNameFrame} from '../presetCodec';

describe('Pocket Master reference catalog', () => {
  test('loads known module and effect definitions', () => {
    expect(getModuleName(3)).toBe('AMP');
    expect(getEffectDefinition(305).name).toBe('Brit 800');
    expect(getEffectParameters(305).length).toBeGreaterThan(0);
    expect(getEffectChoices(3).some(effect => effect.id === 305)).toBe(true);
  });

  test('returns safe defaults for incomplete preset dumps', () => {
    expect(decodeSelectedEffects('F0F7')).toEqual({});
    expect(decodeParameterValues('F0F7', {})).toEqual({});
    expect(decodePresetState('F0F7')).toBeNull();
  });

  test('encodes ten-character device preset name fields', () => {
    const encoded = encodePresetName('TEST');
    expect(encoded).toHaveLength(40);
    expect(encoded.slice(16)).toBe('000000000000000000000000');
  });

  test('strips the reassembled SysEx envelope', () => {
    expect(stripNameFrame('8080F0010203F7')).toBe('010203');
  });

  test('provides five fallback user slot names for an empty frame', () => {
    expect(decodeUserNames('8080F0F7', 'IR')).toEqual(['IR 1', 'IR 2', 'IR 3', 'IR 4', 'IR 5']);
  });

  test('returns no preset names when frame is too short', () => {
    expect(decodePresetNames('8080F0F7')).toEqual({});
  });
});
