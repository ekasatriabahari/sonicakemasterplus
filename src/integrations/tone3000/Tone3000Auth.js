import {Linking} from 'react-native';
import {TONE3000_CONFIG} from './config';
import {Tone3000SecureStorage} from './Tone3000SecureStorage';
import {exchangeAuthorizationCode, refreshAccessToken} from './Tone3000Api';

const KEYS = {verifier: 'pkce_verifier', state: 'oauth_state', access: 'access_token', refresh: 'refresh_token', expires: 'expires_at'};
let refreshPromise = null;
const listeners = new Set();
const notify = () => listeners.forEach(listener => listener());
export const subscribeTone3000Auth = listener => {listeners.add(listener); return () => listeners.delete(listener);};

function assertConfigured() {
  if (!TONE3000_CONFIG.publishableKey || !TONE3000_CONFIG.publishableKey.startsWith('t3k_pub_')) {
    throw new Error('Tone3000 belum dikonfigurasi. Isi publishableKey di src/integrations/tone3000/config.js.');
  }
}

async function saveTokens(tokens) {
  if (!tokens?.access_token || !tokens?.refresh_token) throw new Error('TONE3000 mengembalikan token yang tidak lengkap.');
  const expiresAt = Date.now() + (Number(tokens.expires_in) || 0) * 1000;
  await Promise.all([
    Tone3000SecureStorage.set(KEYS.access, tokens.access_token),
    Tone3000SecureStorage.set(KEYS.refresh, tokens.refresh_token),
    Tone3000SecureStorage.set(KEYS.expires, expiresAt),
  ]);
}

async function clearTokens() {
  await Promise.all(Object.values(KEYS).map(key => Tone3000SecureStorage.remove(key)));
  notify();
}

export async function startTone3000Login() {
  assertConfigured();
  const pkce = await Tone3000SecureStorage.generatePkce();
  await Promise.all([
    Tone3000SecureStorage.set(KEYS.verifier, pkce.codeVerifier),
    Tone3000SecureStorage.set(KEYS.state, pkce.state),
  ]);
  const params = [
    ['client_id', TONE3000_CONFIG.publishableKey],
    ['redirect_uri', TONE3000_CONFIG.redirectUri],
    ['response_type', 'code'],
    ['code_challenge', pkce.codeChallenge],
    ['code_challenge_method', 'S256'],
    ['state', pkce.state],
    ['locale', TONE3000_CONFIG.locale],
  ];
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  await Linking.openURL(`https://www.tone3000.com/api/v1/oauth/authorize?${query}`);
}

export async function handleTone3000Redirect(url) {
  if (!url || !url.startsWith(TONE3000_CONFIG.redirectUri)) return false;
  const params = new URLSearchParams(url.split('?')[1] || '');
  const expectedState = await Tone3000SecureStorage.get(KEYS.state);
  if (!expectedState || params.get('state') !== expectedState) throw new Error('TONE3000 OAuth state mismatch. Silakan hubungkan ulang.');
  await Tone3000SecureStorage.remove(KEYS.state);
  const error = params.get('error');
  if (error) {
    await Tone3000SecureStorage.remove(KEYS.verifier);
    throw new Error(params.get('error_description') || error);
  }
  const code = params.get('code');
  const verifier = await Tone3000SecureStorage.get(KEYS.verifier);
  await Tone3000SecureStorage.remove(KEYS.verifier);
  if (!code || !verifier) throw new Error('Sesi login TONE3000 tidak lengkap. Silakan ulangi.');
  await saveTokens(await exchangeAuthorizationCode({code, codeVerifier: verifier}));
  notify();
  return true;
}

export async function getValidAccessToken() {
  const [access, refresh, expiry] = await Promise.all([
    Tone3000SecureStorage.get(KEYS.access),
    Tone3000SecureStorage.get(KEYS.refresh),
    Tone3000SecureStorage.get(KEYS.expires),
  ]);
  if (!access || !refresh) return null;
  if (Date.now() < Number(expiry || 0) - 60000) return access;
  if (!refreshPromise) {
    refreshPromise = refreshAccessToken(refresh)
      .then(async tokens => {await saveTokens(tokens); return tokens.access_token;})
      .catch(async error => {if (error.status === 400 || error.status === 401) await clearTokens(); throw error;})
      .finally(() => {refreshPromise = null;});
  }
  return refreshPromise;
}

export async function getTone3000Connection() {
  const token = await getValidAccessToken();
  return {connected: Boolean(token)};
}
export const disconnectTone3000 = clearTokens;
