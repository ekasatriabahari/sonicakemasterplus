import AsyncStorage from '@react-native-async-storage/async-storage';
import RNFS from 'react-native-fs';
import {getValidAccessToken} from './Tone3000Auth';
import {requestTone3000} from './Tone3000Api';
import {validateNamText} from '../../core/nam/namFormat';

const LIBRARY_KEY = '@sonicake-master-plus/tone3000-library';
const LIBRARY_DIR = `${RNFS.DocumentDirectoryPath}/sonicake-master-plus/library`;

const queryString = values => Object.entries(values)
  .filter(([, value]) => value !== undefined && value !== null && value !== '')
  .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  .join('&');

const collection = response => {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.data?.data)) return response.data.data;
  if (Array.isArray(response?.models)) return response.models;
  if (Array.isArray(response?.items)) return response.items;
  return [];
};

async function authenticated(path) {
  const token = await getValidAccessToken();
  if (!token) throw new Error('Hubungkan akun TONE3000 terlebih dahulu.');
  return requestTone3000(path, token);
}

export async function searchTone3000({query = '', format, page = 1, pageSize = 20, architecture} = {}) {
  const params = queryString({query, page, page_size: pageSize, format, architecture});
  return authenticated('/tones/search?' + params);
}

export async function getLatestTone3000() {
  return authenticated('/tones/latest');
}

export async function getTone3000Models(toneId, architecture) {
  if (toneId === undefined || toneId === null || toneId === '') throw new Error('Tone ID tidak valid.');
  const params = queryString({tone_id: toneId, page: 1, page_size: 300, architecture});
  const response = await authenticated('/models?' + params);
  return {...(response && typeof response === 'object' ? response : {}), data: collection(response)};
}

export async function getTone3000Library() {
  try { return JSON.parse(await AsyncStorage.getItem(LIBRARY_KEY) || '[]'); }
  catch { return []; }
}

async function saveLibrary(items) {
  await AsyncStorage.setItem(LIBRARY_KEY, JSON.stringify(items));
}

export async function downloadTone3000Model(model, tone) {
  if (!model?.model_url) throw new Error('Model ini tidak menyediakan URL unduhan.');
  const token = await getValidAccessToken();
  if (!token) throw new Error('Hubungkan akun TONE3000 terlebih dahulu.');
  const format = String(model.format || model.file_format || tone?.format || '').toLowerCase();
  const extension = String(model.file_extension || model.extension || (format === 'nam' ? 'nam' : 'wav')).replace(/^\./, '').toLowerCase();
  const toneFormat = String(tone?.format || format).toLowerCase();
  if (!['nam', 'wav'].includes(extension)) throw new Error(`Format .${extension} belum didukung untuk download library.`);
  const rawName = String(model.name || tone?.title || `tone3000-model-${model.id}`)
    .replace(/[\\/:*?"<>|]/g, '_').trim();
  const suffix = '.' + extension;
  const baseName = rawName.toLowerCase().endsWith(suffix) ? rawName.slice(0, -suffix.length) : rawName;
  const fileName = `${Date.now()}-${baseName}.${extension}`;
  await RNFS.mkdir(LIBRARY_DIR);
  const destination = `${LIBRARY_DIR}/${fileName}`;
  const result = await RNFS.downloadFile({
    fromUrl: model.model_url,
    toFile: destination,
    headers: {Authorization: 'Bearer ' + token},
  }).promise;
  if (result.statusCode < 200 || result.statusCode >= 300) {
    if (await RNFS.exists(destination)) await RNFS.unlink(destination);
    throw new Error(`Unduhan TONE3000 gagal (HTTP ${result.statusCode}).`);
  }
  const stat = await RNFS.stat(destination);
  const isNam = extension === 'nam';
  let namValidation = null;
  if (isNam) {
    try {
      namValidation = validateNamText(await RNFS.readFile(destination, 'utf8'));
    } catch (error) {
      namValidation = {supported: false, error: error.message || 'Unsupported NAM format'};
    }
  }
  const item = {
    id: `tone3000-${model.id || Date.now()}-${Date.now()}`,
    name: model.name || tone?.title || baseName,
    fileName,
    path: destination,
    extension,
    type: isNam ? 'NAM' : (toneFormat === 'ir' ? 'IR' : 'WAV'),
    format: toneFormat,
    compatibility: isNam ? (namValidation?.supported ? 'NAM_SUPPORTED_NEEDS_CONVERSION' : 'NAM_UNSUPPORTED') : (toneFormat === 'ir' ? 'IR_NEEDS_VALIDATION' : 'AUDIO_ONLY'),
    namValidation,
    size: Number(stat.size) || 0,
    source: 'TONE3000',
    toneId: tone?.id || model.tone_id || null,
    modelId: model.id || null,
    sourceUrl: `https://www.tone3000.com/tones/${tone?.id || model.tone_id || ''}`,
    creator: tone?.user?.username || tone?.creator?.username || null,
    license: model.license || tone?.license || null,
    architecture: model.architecture_version || model.architecture || null,
    downloadedAt: new Date().toISOString(),
  };
  const current = await getTone3000Library();
  await saveLibrary([item, ...current]);
  return item;
}
