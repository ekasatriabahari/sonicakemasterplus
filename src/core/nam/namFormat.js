export const SUPPORTED_NAM_FORMATS = [
  'NAM WaveNet standard (v0.5.x–v0.7.x)',
  'NAM WaveNet in Tone3000 v0.7.0 SlimmableContainer',
];

export class UnsupportedNamFormat extends Error {
  constructor(architecture) {
    super('Unsupported NAM architecture: ' + architecture);
    this.name = 'UnsupportedNamFormat';
    this.architecture = architecture;
  }
}

const FILM_KEYS = [
  'conv_pre_film','conv_post_film','input_mixin_pre_film','input_mixin_post_film',
  'activation_pre_film','activation_post_film','layer1x1_post_film','head1x1_post_film','film_params',
];

function activeFeature(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value.active === true;
  return value !== undefined && value !== null && value !== false;
}

function effectiveWaveNet(root) {
  if (root.architecture === 'WaveNet') return root;
  if (root.architecture !== 'SlimmableContainer') throw new UnsupportedNamFormat(root.architecture || 'unknown');
  const submodels = root.config?.submodels;
  let best = null;
  let bestValue = -Infinity;
  if (Array.isArray(submodels)) {
    for (const entry of submodels) {
      const model = entry?.model;
      const value = Number(entry?.max_value) || 0;
      if (model && model.architecture === 'WaveNet' && value >= bestValue) {
        best = model;
        bestValue = value;
      }
    }
  }
  if (!best) throw new UnsupportedNamFormat('SlimmableContainer (no WaveNet submodel)');
  return best;
}

function assertLayersSupported(wavenet) {
  const layers = wavenet.config?.layers;
  if (!Array.isArray(layers)) throw new UnsupportedNamFormat('WaveNet (missing layers)');
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object') continue;
    if (layer.gated === true || (Array.isArray(layer.gating_mode) && layer.gating_mode.some(mode => mode !== 'none'))) {
      throw new UnsupportedNamFormat('gated WaveNet');
    }
    if (layer.bottleneck != null && layer.bottleneck !== layer.channels) {
      throw new UnsupportedNamFormat('WaveNet with a bottleneck');
    }
    if (activeFeature(layer.head1x1) || activeFeature(layer.head_1x1_config)) {
      throw new UnsupportedNamFormat('WaveNet with a head 1x1');
    }
    if (FILM_KEYS.some(key => activeFeature(layer[key]))) {
      throw new UnsupportedNamFormat('WaveNet with FiLM conditioning');
    }
  }
}

export function validateNamText(namText) {
  let root;
  try {
    root = JSON.parse(String(namText));
  } catch {
    throw new UnsupportedNamFormat('unreadable (not valid .nam JSON)');
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new UnsupportedNamFormat('unreadable (not valid .nam JSON)');
  }
  const wavenet = effectiveWaveNet(root);
  assertLayersSupported(wavenet);
  return {
    supported: true,
    architecture: root.architecture,
    effectiveArchitecture: wavenet.architecture,
    layerCount: Array.isArray(wavenet.config?.layers) ? wavenet.config.layers.length : 0,
    supportedFormats: SUPPORTED_NAM_FORMATS,
  };
}

export function inspectNamError(error) {
  const message = String(error?.message || error || '').toLowerCase();
  return message.includes('unsupported') || message.includes('gated') ||
    message.includes('missing') || message.includes('not valid') ||
    message.includes('not supported');
}
