import {TONE3000_CONFIG} from './config';

const TOKEN_URL = `${TONE3000_CONFIG.baseUrl}/oauth/token`;

async function parseResponse(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error_description || body.message || body.error || `TONE3000 request failed (${response.status})`);
    error.status = response.status;
    error.code = body.error;
    throw error;
  }
  return body;
}

const formBody = values => Object.entries(values)
  .filter(([, value]) => value !== undefined && value !== null)
  .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  .join('&');

export async function exchangeAuthorizationCode({code, codeVerifier}) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: formBody({
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      redirect_uri: TONE3000_CONFIG.redirectUri,
      client_id: TONE3000_CONFIG.publishableKey,
    }),
  });
  return parseResponse(response);
}

export async function refreshAccessToken(refreshToken) {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: formBody({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: TONE3000_CONFIG.publishableKey,
    }),
  });
  return parseResponse(response);
}

export async function requestTone3000(path, accessToken, options = {}) {
  const response = await fetch(`${TONE3000_CONFIG.baseUrl}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? {'Content-Type': 'application/json'} : {}),
      ...options.headers,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  return parseResponse(response);
}
