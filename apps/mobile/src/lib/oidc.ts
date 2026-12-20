import * as Crypto from 'expo-crypto';

export const MOBILE_OIDC_REDIRECT_URI = 'zensend://auth/callback';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function base64UrlEncode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      BASE64_ALPHABET[(n >> 18) & 63] +
      BASE64_ALPHABET[(n >> 12) & 63] +
      BASE64_ALPHABET[(n >> 6) & 63] +
      BASE64_ALPHABET[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += BASE64_ALPHABET[(n >> 18) & 63] + BASE64_ALPHABET[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out +=
      BASE64_ALPHABET[(n >> 18) & 63] +
      BASE64_ALPHABET[(n >> 12) & 63] +
      BASE64_ALPHABET[(n >> 6) & 63];
  }
  return out;
}

export async function createPkcePair(): Promise<{
  state: string;
  verifier: string;
  challenge: string;
}> {
  const state = base64UrlEncode(Crypto.getRandomBytes(32));
  const verifier = base64UrlEncode(Crypto.getRandomBytes(32));
  const digestBase64 = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    verifier,
    { encoding: Crypto.CryptoEncoding.BASE64 }
  );
  const challenge = digestBase64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { state, verifier, challenge };
}

export function parseOidcCallbackUrl(rawUrl: string): {
  state: string | null;
  code: string | null;
  error: string | null;
} {
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) {
    return { state: null, code: null, error: null };
  }
  const hashIndex = rawUrl.indexOf('#', qIndex);
  const query = hashIndex === -1 ? rawUrl.slice(qIndex + 1) : rawUrl.slice(qIndex + 1, hashIndex);
  const map: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = decodeURIComponent(eq === -1 ? part : part.slice(0, eq));
    const val = decodeURIComponent(eq === -1 ? '' : part.slice(eq + 1).replace(/\+/g, ' '));
    map[key] = val;
  }
  return {
    state: map.state ?? null,
    code: map.code ?? null,
    error: map.error ?? null,
  };
}

const OIDC_ERROR_TEXT: Record<string, string> = {
  OIDC_STATE: '登录已失效，请重新发起',
  OIDC_DENIED: '统一账号登录被拒绝。若账号已停用，请联系管理员',
  OIDC_UNAVAILABLE: '暂时无法连接统一账号服务，请稍后再试',
  OIDC_SUBJECT: '统一账号没有返回用户标识，请联系管理员检查 basic scope',
  OIDC_AUDIENCE: '统一账号令牌不能用于本系统，请联系管理员检查受众',
  OIDC_EMAIL_CONFLICT: '该邮箱已有 Zen Send 账号，请先用邮箱密码登录或在网页端绑定',
  OIDC_EMAIL_INVALID: '统一账号的邮箱无法使用，请联系管理员',
  OIDC_IDENTITY_TAKEN: '这个统一账号已经绑定了另一个用户',
  OIDC_IDENTITY_EXISTS: '当前用户已经绑定了另一个统一账号',
  OIDC_BIND_SESSION: '绑定需要保持登录，请重新登录后再试',
  RATE_LIMITED: '请求过于频繁，请稍后再试',
};

export function oidcErrorText(code: string | null): string {
  if (!code) return '统一账号登录没有完成';
  return OIDC_ERROR_TEXT[code] ?? '统一账号登录没有完成';
}
