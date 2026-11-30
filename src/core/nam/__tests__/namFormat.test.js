import {validateNamText} from '../namFormat';

describe('NAM compatibility validator', () => {
  test('accepts a standard WaveNet model with supported layers', () => {
    const result = validateNamText(JSON.stringify({
      architecture: 'WaveNet',
      config: {layers: [{channels: 16, gating_mode: ['none']}]},
    }));
    expect(result.supported).toBe(true);
    expect(result.effectiveArchitecture).toBe('WaveNet');
  });

  test('selects the highest-quality WaveNet submodel from SlimmableContainer', () => {
    const result = validateNamText(JSON.stringify({
      architecture: 'SlimmableContainer',
      config: {submodels: [
        {max_value: 0.5, model: {architecture: 'WaveNet', config: {layers: []}}},
        {max_value: 1, model: {architecture: 'WaveNet', config: {layers: [{channels: 32}]}}},
      ]},
    }));
    expect(result.supported).toBe(true);
    expect(result.layerCount).toBe(1);
  });

  test('rejects unsupported architectures and gated WaveNet', () => {
    expect(() => validateNamText(JSON.stringify({architecture: 'LSTM'}))).toThrow('LSTM');
    expect(() => validateNamText(JSON.stringify({
      architecture: 'WaveNet',
      config: {layers: [{gated: true, channels: 16}]},
    }))).toThrow('gated WaveNet');
  });

  test('rejects invalid JSON', () => {
    expect(() => validateNamText('{invalid')).toThrow('unreadable');
  });
});
