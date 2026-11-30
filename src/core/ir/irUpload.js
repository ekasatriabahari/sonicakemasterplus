import {crc8Smbus} from '../protocol/hex';

export const IR_DEVICE_RATE = 44100;
export const IR_DEVICE_TAPS = 512;
export const IR_NAME_MAX_CHARS = 10;
const FULL_SCALE = 0x7fffff;

function readTag(bytes, offset) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function readSample(view, offset, bits, format) {
  switch (bits) {
    case 8: return (view.getUint8(offset) - 128) / 128;
    case 16: return view.getInt16(offset, true) / 32768;
    case 24: {
      const raw = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
      return (raw & 0x800000 ? raw - 0x1000000 : raw) / 8388608;
    }
    case 32: return format === 3 ? view.getFloat32(offset, true) : view.getInt32(offset, true) / 2147483648;
    default: throw new Error(`WAV bit depth ${bits} is not supported`);
  }
}

export function parseWavMono(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) throw new Error('WAV file is too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readTag(bytes, 0) !== 'RIFF' || readTag(bytes, 8) !== 'WAVE') throw new Error('File is not RIFF/WAVE');

  let format = 1;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataSize = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const tag = readTag(bytes, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > bytes.length) throw new Error('WAV chunk extends beyond the file');
    if (tag === 'fmt ') {
      if (size < 16) throw new Error('WAV fmt chunk is incomplete');
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 40) format = view.getUint16(body + 24, true);
    } else if (tag === 'data') {
      dataOffset = body;
      dataSize = size;
    }
    offset = body + size + (size & 1);
  }
  if (dataOffset < 0) throw new Error('WAV data chunk is missing');
  if (![1, 3].includes(format)) throw new Error(`WAV encoding ${format} is not supported (PCM/IEEE float only)`);
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new Error('WAV channel count is invalid');
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new Error(`WAV sample rate ${sampleRate} Hz is unsupported`);
  if (![8, 16, 24, 32].includes(bits) || (format === 3 && bits !== 32)) throw new Error(`WAV bit depth ${bits} is unsupported`);

  const bytesPerSample = bits / 8;
  const frameSize = bytesPerSample * channels;
  const frameCount = Math.floor(dataSize / frameSize);
  if (frameCount < 1) throw new Error('WAV contains no audio samples');
  if (frameCount > 5000000) throw new Error('WAV is too large for safe IR conversion');
  const mono = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = readSample(view, dataOffset + frame * frameSize + channel * bytesPerSample, bits, format);
      sum += Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
    }
    mono[frame] = sum / channels;
  }
  return {sampleRate, mono};
}

function resampleLinear(source, fromRate, toRate) {
  if (fromRate === toRate || source.length === 0) return source;
  const outputLength = Math.round(source.length * toRate / fromRate);
  const output = new Float32Array(outputLength);
  for (let index = 0; index < outputLength; index += 1) {
    const position = index * fromRate / toRate;
    const low = Math.floor(position);
    const fraction = position - low;
    const a = source[low] ?? 0;
    const b = source[low + 1] ?? 0;
    output[index] = a + (b - a) * fraction;
  }
  return output;
}

export function wavToDeviceIrSamples(wavBytes) {
  const {sampleRate, mono} = parseWavMono(wavBytes);
  const resampled = resampleLinear(mono, sampleRate, IR_DEVICE_RATE);
  const samples = new Int32Array(IR_DEVICE_TAPS);
  for (let index = 0; index < IR_DEVICE_TAPS; index += 1) {
    const sample = resampled[index] ?? 0;
    samples[index] = Math.max(-FULL_SCALE, Math.min(FULL_SCALE, Math.round(sample * FULL_SCALE)));
  }
  return samples;
}

function asciiName(name) {
  const result = [];
  for (const char of String(name)) {
    const code = char.charCodeAt(0);
    if (code >= 0x20 && code < 0x7f && result.length < IR_NAME_MAX_CHARS) result.push(code);
  }
  return result;
}

export function buildIrUploadBlob({slot, name, samples}) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 4) throw new RangeError('IR slot must be between 0 and 4');
  if (!samples || samples.length !== IR_DEVICE_TAPS) throw new RangeError(`IR upload requires exactly ${IR_DEVICE_TAPS} samples`);
  const nameBytes = asciiName(name);
  const sampleOffset = 74;
  const blob = new Uint8Array(sampleOffset + IR_DEVICE_TAPS * 4);
  blob[0] = 0x11;
  blob[1] = 0x21;
  blob[6] = slot;
  blob[8] = 0x10;
  blob[9] = 0x0a;
  blob.set(nameBytes, 10);
  const view = new DataView(blob.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-FULL_SCALE, Math.min(FULL_SCALE, Number(samples[index]) || 0));
    view.setInt32(sampleOffset + index * 4, value, true);
  }
  return blob;
}

function nibblePair(value) {
  return [(value >>> 4) & 0x0f, value & 0x0f];
}

function bytesToHex(bytes) {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function buildSysexChunkFrames(blob, chunkSize = 19) {
  if (!(blob instanceof Uint8Array)) throw new TypeError('Upload blob must be Uint8Array');
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 255) throw new RangeError('Invalid chunk size');
  const total = Math.ceil(blob.length / chunkSize);
  if (total < 1 || total > 255) throw new RangeError('Upload has too many chunks');
  return Array.from({length: total}, (_, sequence) => {
    const part = blob.slice(sequence * chunkSize, Math.min((sequence + 1) * chunkSize, blob.length));
    const crc = crc8Smbus([total, sequence, part.length, ...part]);
    const bytes = [
      0xf0,
      ...nibblePair(crc),
      ...nibblePair(total),
      ...nibblePair(sequence),
      ...nibblePair(part.length),
      ...Array.from(part).flatMap(nibblePair),
      0xf7,
    ];
    return '8080' + bytesToHex(bytes);
  });
}

export function buildIrUploadFrames({slot, name, wavBytes}) {
  const samples = wavToDeviceIrSamples(wavBytes);
  const blob = buildIrUploadBlob({slot, name, samples});
  return buildSysexChunkFrames(blob);
}
