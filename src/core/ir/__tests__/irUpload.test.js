import {
  buildIrUploadBlob,
  buildIrUploadFrames,
  parseWavMono,
  wavToDeviceIrSamples,
} from '../irUpload';

function makePcmWav({sampleRate = 44100, samples = 600, value = 16384} = {}) {
  const dataSize = samples * 2;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  const writeTag = (offset, value) => {
    for (let index = 0; index < value.length; index += 1) bytes[offset + index] = value.charCodeAt(index);
  };
  writeTag(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeTag(8, 'WAVE');
  writeTag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeTag(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let index = 0; index < samples; index += 1) view.setInt16(44 + index * 2, value, true);
  return bytes;
}

describe('Pocket Master IR encoder', () => {
  test('parses PCM WAV and creates exactly 512 device samples', () => {
    const wav = makePcmWav();
    const parsed = parseWavMono(wav);
    const samples = wavToDeviceIrSamples(wav);
    expect(parsed.sampleRate).toBe(44100);
    expect(parsed.mono.length).toBe(600);
    expect(samples.length).toBe(512);
    expect(samples[0]).toBeGreaterThan(4000000);
  });

  test('builds the 2122-byte User IR blob and 112 chunk frames', () => {
    const wav = makePcmWav();
    const samples = wavToDeviceIrSamples(wav);
    const blob = buildIrUploadBlob({slot: 2, name: 'My Cabinet IR', samples});
    const frames = buildIrUploadFrames({slot: 2, name: 'My Cabinet IR', wavBytes: wav});
    expect(blob.length).toBe(2122);
    expect(blob[0]).toBe(0x11);
    expect(blob[1]).toBe(0x21);
    expect(blob[6]).toBe(2);
    expect(blob[8]).toBe(0x10);
    expect(blob[9]).toBe(0x0a);
    expect(frames).toHaveLength(112);
    expect(frames[0].startsWith('8080F0')).toBe(true);
    expect(frames[frames.length - 1].endsWith('F7')).toBe(true);
  });

  test('rejects malformed WAV and invalid slot', () => {
    expect(() => parseWavMono(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => buildIrUploadBlob({slot: 5, name: 'bad', samples: new Int32Array(512)})).toThrow();
  });
});
