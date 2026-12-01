import {getEffectSignatureMap, EFFECT_SIGNATURES} from '../effectCatalog';

describe('Pocket Master effect signature decoding', () => {
  test('resolves every PocketEdit signature to a numeric effect ID', () => {
    const lookup = getEffectSignatureMap();

    for (const [moduleId, definition] of Object.entries(EFFECT_SIGNATURES)) {
      const resolved = lookup[moduleId]?.signatureToEffectId ?? {};
      expect(Object.keys(resolved)).toHaveLength(Object.keys(definition.signatures).length);
      Object.values(resolved).forEach(effectId => {
        expect(Number.isInteger(effectId)).toBe(true);
      });
    }
  });

  test('keeps the expected effect IDs for representative modules', () => {
    const lookup = getEffectSignatureMap();
    expect(lookup['1'].signatureToEffectId['0000000000000000']).toBe(101);
    expect(lookup['2'].signatureToEffectId['0000']).toBe(201);
    expect(lookup['3'].signatureToEffectId['030001']).toBe(301);
    expect(lookup['7'].signatureToEffectId['0000']).toBe(701);
    expect(lookup['8'].signatureToEffectId['0000']).toBe(801);
    expect(lookup['9'].signatureToEffectId['00']).toBe(901);
  });
});
