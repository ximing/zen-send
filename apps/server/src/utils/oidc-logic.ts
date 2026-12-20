import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const REQUIRED = [
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_REDIRECT_URI',
  'OIDC_AUDIENCE',
] as const;

const ASYMMETRIC = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
] as const;

const REDACTED_QUERY = new Set(['code', 'state', 'session_state', 'login_code', 'oidc_code']);

export const OIDC_CALLBACK_PATH = '/api/auth/oidc/callback';
export const MOBILE_OIDC_CALLBACK_URI = 'zensend://auth/callback';

export type NativeOidcRequest = {
  client: 'mobile';
  state: string;
  challenge: string;
};

const NATIVE_STATE_RE = /^[A-Za-z0-9._~-]{22,128}$/;
const NATIVE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;

export function parseNativeOidcParams(query: {
  client?: unknown;
  state?: unknown;
  challenge?: unknown;
}): NativeOidcRequest | null | 'invalid' {
  const hasClient = typeof query.client === 'string' && query.client.length > 0;
  const hasState = typeof query.state === 'string' && query.state.length > 0;
  const hasChallenge = typeof query.challenge === 'string' && query.challenge.length > 0;
  if (!hasClient && !hasState && !hasChallenge) return null;
  if (query.client !== 'mobile') return 'invalid';
  if (typeof query.state !== 'string' || !NATIVE_STATE_RE.test(query.state)) return 'invalid';
  if (typeof query.challenge !== 'string' || !NATIVE_CHALLENGE_RE.test(query.challenge)) {
    return 'invalid';
  }
  return {
    client: 'mobile',
    state: query.state,
    challenge: query.challenge,
  };
}

export function oidcMobileCallbackUrl(
  state: string,
  value: { code: string } | { error: OidcErrorCode }
): string {
  const params = new URLSearchParams({ state, ...value });
  return `${MOBILE_OIDC_CALLBACK_URI}?${params.toString()}`;
}

export type OidcEnv = {
  NODE_ENV?: string | undefined;
  WEB_ORIGIN?: string | undefined;
  OIDC_ISSUER?: string | undefined;
  OIDC_CLIENT_ID?: string | undefined;
  OIDC_CLIENT_SECRET?: string | undefined;
  OIDC_REDIRECT_URI?: string | undefined;
  OIDC_AUDIENCE?: string | undefined;
  OIDC_SCOPES?: string | undefined;
};

export type OidcConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  audience: string;
  scopes: string;
  issuerHost: string;
  webOrigin: string;
};

export type OidcResolution =
  | { enabled: true; config: OidcConfig }
  | { enabled: false; error: boolean; missing: string[] };

export type OidcErrorCode =
  | 'OIDC_STATE'
  | 'OIDC_DENIED'
  | 'OIDC_UNAVAILABLE'
  | 'OIDC_SUBJECT'
  | 'OIDC_AUDIENCE'
  | 'OIDC_EMAIL_CONFLICT'
  | 'OIDC_EMAIL_INVALID'
  | 'OIDC_IDENTITY_TAKEN'
  | 'OIDC_IDENTITY_EXISTS'
  | 'OIDC_BIND_SESSION'
  | 'RATE_LIMITED';

export type EmailDecision =
  | { kind: 'synthetic' }
  | { kind: 'invalid' }
  | { kind: 'conflict' }
  | { kind: 'use'; email: string };

function filled(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function httpsUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function resolveWebOrigin(env: Pick<OidcEnv, 'WEB_ORIGIN' | 'NODE_ENV'>): string {
  if (filled(env.WEB_ORIGIN)) {
    return env.WEB_ORIGIN.trim().replace(/\/$/, '');
  }
  return env.NODE_ENV === 'production' ? '' : 'http://localhost:5274';
}

export function resolveOidcConfig(env: OidcEnv): OidcResolution {
  const values: Record<(typeof REQUIRED)[number], string | undefined> = {
    OIDC_ISSUER: env.OIDC_ISSUER,
    OIDC_CLIENT_ID: env.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: env.OIDC_CLIENT_SECRET,
    OIDC_REDIRECT_URI: env.OIDC_REDIRECT_URI,
    OIDC_AUDIENCE: env.OIDC_AUDIENCE,
  };
  const missing = REQUIRED.filter((name) => !filled(values[name]));
  if (missing.length === REQUIRED.length && !filled(env.OIDC_SCOPES)) {
    return { enabled: false, error: false, missing: [] };
  }
  if (missing.length > 0) {
    return { enabled: false, error: true, missing: [...missing] };
  }

  const problems: string[] = [];
  const issuerRaw = values.OIDC_ISSUER!.trim().replace(/\/$/, '');
  const issuerUrl = httpsUrl(issuerRaw);
  if (!issuerUrl) problems.push('OIDC_ISSUER');

  const clientId = values.OIDC_CLIENT_ID!.trim();
  const clientSecret = values.OIDC_CLIENT_SECRET!.trim();
  const audience = values.OIDC_AUDIENCE!.trim();

  if (clientId === 'super-agent-native') problems.push('OIDC_CLIENT_ID');
  if (clientSecret.length < 16) problems.push('OIDC_CLIENT_SECRET');
  if (audience === 'super-agent-api') problems.push('OIDC_AUDIENCE');

  let redirect: URL | null = null;
  try {
    redirect = new URL(values.OIDC_REDIRECT_URI!.trim());
  } catch {
    redirect = null;
  }

  const webOrigin = resolveWebOrigin(env);
  if (!webOrigin) {
    problems.push('WEB_ORIGIN');
  }
  if (
    !redirect ||
    !webOrigin ||
    redirect.origin !== webOrigin ||
    redirect.pathname !== OIDC_CALLBACK_PATH ||
    redirect.search ||
    redirect.hash ||
    (env.NODE_ENV === 'production' && redirect.protocol !== 'https:')
  ) {
    problems.push('OIDC_REDIRECT_URI');
  }

  let scopes = 'openid profile email';
  if (filled(env.OIDC_SCOPES)) {
    const parts = env.OIDC_SCOPES.trim().split(/\s+/);
    if (
      !parts.includes('openid') ||
      !parts.includes('profile') ||
      !parts.includes('email') ||
      parts.includes('offline_access')
    ) {
      problems.push('OIDC_SCOPES');
    } else {
      scopes = parts.join(' ');
    }
  }

  if (problems.length > 0 || !issuerUrl || !redirect) {
    return { enabled: false, error: true, missing: [...new Set(problems)] };
  }

  return {
    enabled: true,
    config: {
      issuer: issuerUrl.toString().replace(/\/$/, ''),
      clientId,
      clientSecret,
      redirectUri: redirect.toString(),
      audience,
      scopes,
      issuerHost: issuerUrl.host,
      webOrigin,
    },
  };
}

export function sanitizeReturnTo(raw: string | undefined, webOrigin: string): string {
  if (!raw || raw.length > 512 || raw.includes('\\') || raw.startsWith('//')) return '/';
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return '/';
  let url: URL;
  try {
    url = new URL(raw, webOrigin);
  } catch {
    return '/';
  }
  if (url.origin !== webOrigin || url.pathname.startsWith('/api/auth/oidc')) return '/';
  return `${url.pathname}${url.search}`;
}

export function oidcWebHashUrl(
  webOrigin: string,
  hashPath: string,
  params?: Record<string, string | undefined>
): string {
  const cleanOrigin = webOrigin.replace(/\/$/, '');
  const cleanPath = hashPath.startsWith('/') ? hashPath : `/${hashPath}`;
  const search = new URLSearchParams();
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value.length > 0) {
        search.set(key, value);
      }
    }
  }
  const qs = search.toString();
  return qs ? `${cleanOrigin}/#${cleanPath}?${qs}` : `${cleanOrigin}/#${cleanPath}`;
}

export function syntheticEmail(issuer: string, sub: string): string {
  const hex = createHash('sha256').update(`${issuer}\n${sub}`).digest('hex');
  return `oidc.${hex}@users.zen-send.invalid`;
}

export function isSyntheticEmail(email: string): boolean {
  return email.startsWith('oidc.') && email.endsWith('@users.zen-send.invalid');
}

export function displayNameFromClaims(name: unknown, preferred: unknown): string | null {
  const pick = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const raw = pick(name) || pick(preferred);
  if (!raw) return null;
  // zen-send users.nickname is varchar(50)
  return [...raw].slice(0, 50).join('');
}

export function allowedAlgs(listed: readonly string[] | undefined): string[] {
  if (!listed || listed.length === 0) return ['RS256'];
  return listed.filter((alg): alg is (typeof ASYMMETRIC)[number] =>
    (ASYMMETRIC as readonly string[]).includes(alg)
  );
}

export function audienceIncludes(aud: unknown, expected: string): boolean {
  if (typeof aud === 'string') return aud === expected;
  return Array.isArray(aud) && aud.some((item) => item === expected);
}

export function stateMatches(expected: string, actual: string | undefined): boolean {
  if (!actual) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function codeChallengeS256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function endpointAllowed(endpoint: string, issuer: string): boolean {
  let target: URL;
  let root: URL;
  try {
    target = new URL(endpoint);
    root = new URL(issuer);
  } catch {
    return false;
  }
  if (target.protocol !== 'https:' || target.host !== root.host) return false;
  const base = root.pathname.endsWith('/') ? root.pathname : `${root.pathname}/`;
  return target.pathname === root.pathname || target.pathname.startsWith(base);
}

export function decideEmail(raw: unknown, emailTaken: boolean): EmailDecision {
  if (typeof raw !== 'string' || raw.trim().length === 0) return { kind: 'synthetic' };
  const email = raw.trim().toLowerCase();
  if (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { kind: 'invalid' };
  if (emailTaken) return { kind: 'conflict' };
  return { kind: 'use', email };
}

export function idTokenAccepts(input: {
  aud: unknown;
  clientId: string;
  nonce: unknown;
  expectedNonce: string;
  sub: unknown;
  accessSub: string;
}): OidcErrorCode | null {
  if (!audienceIncludes(input.aud, input.clientId)) return 'OIDC_AUDIENCE';
  if (typeof input.nonce !== 'string' || !stateMatches(input.expectedNonce, input.nonce)) {
    return 'OIDC_STATE';
  }
  if (typeof input.sub !== 'string' || input.sub.length === 0 || input.sub !== input.accessSub) {
    return 'OIDC_SUBJECT';
  }
  return null;
}

export function keycloakPasswordCredential(
  phc: string
): { secretData: string; credentialData: string } | null {
  const parts = phc.split('$');
  if (
    parts.length !== 6 ||
    parts[1] !== 'argon2id' ||
    parts[2] !== 'v=19' ||
    parts[3] !== 'm=19456,t=2,p=1'
  ) {
    return null;
  }
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const hash = Buffer.from(parts[5] ?? '', 'base64');
  if (salt.length === 0 || hash.length !== 32) return null;
  return {
    secretData: JSON.stringify({
      value: hash.toString('base64'),
      salt: salt.toString('base64'),
      additionalParameters: {},
    }),
    credentialData: JSON.stringify({
      hashIterations: 2,
      algorithm: 'argon2',
      additionalParameters: {
        hashLength: ['32'],
        memory: ['19456'],
        type: ['id'],
        version: ['1.3'],
        parallelism: ['1'],
      },
    }),
  };
}

const NAME_BANNED = new Set('<>&"\\$%!#?§;*/~|^=[]{}()'.split(''));

export function registrationNames(email: string): { firstName: string; lastName: string } {
  const local = email.split('@')[0] ?? '';
  const cleaned = [...local]
    .filter((ch) => !NAME_BANNED.has(ch) && ch.charCodeAt(0) >= 32)
    .join('')
    .trim();
  const name = cleaned.length > 0 ? [...cleaned].slice(0, 64).join('') : '用户';
  return { firstName: name, lastName: name };
}

export function realmOf(issuer: string): { origin: string; realm: string } {
  const url = new URL(issuer);
  const parts = url.pathname.split('/').filter((part) => part.length > 0);
  const realm = parts[0] === 'realms' ? parts[1] : undefined;
  if (!realm) throw new Error('Invalid OIDC realm in issuer');
  return { origin: url.origin, realm };
}

const KEYCLOAK_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function keycloakCreatedUserId(
  location: string,
  origin: string,
  realm: string
): string | null {
  try {
    const url = new URL(location);
    if (url.origin !== origin) return null;
    const path = decodeURIComponent(url.pathname).replace(/\/$/, '');
    const prefix = `/admin/realms/${realm}/users/`;
    if (!path.startsWith(prefix)) return null;
    const id = path.slice(prefix.length);
    return KEYCLOAK_USER_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function redactOidcUrl(url: string): string {
  const path = url.split('?')[0] ?? url;
  if (!path.startsWith('/api/auth/oidc')) return url;
  if (!url.includes('?')) return url;
  const query = url.slice(path.length + 1);
  const next = query
    .split('&')
    .filter((part) => part.length > 0)
    .map((part) => {
      const eq = part.indexOf('=');
      const key = decodeURIComponent(eq === -1 ? part : part.slice(0, eq));
      if (!REDACTED_QUERY.has(key)) return part;
      return `${eq === -1 ? part : part.slice(0, eq)}=[redacted]`;
    })
    .join('&');
  return next.length > 0 ? `${path}?${next}` : path;
}

export function signCookiePayload(payload: string, secret: string): string {
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = createHmac('sha256', `zen-send-oidc-cookie-v1:${secret}`)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyCookiePayload(cookieValue: string, secret: string): string | null {
  const dot = cookieValue.indexOf('.');
  if (dot <= 0 || dot === cookieValue.length - 1) return null;
  const encoded = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  const expected = createHmac('sha256', `zen-send-oidc-cookie-v1:${secret}`)
    .update(encoded)
    .digest('base64url');
  if (!stateMatches(expected, sig)) return null;
  try {
    return Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

export function isMySqlUniqueViolation(err: unknown): boolean {
  const check = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false;
    const rec = value as { code?: unknown; errno?: unknown; cause?: unknown };
    if (rec.code === 'ER_DUP_ENTRY' || rec.errno === 1062) return true;
    return rec.cause ? check(rec.cause) : false;
  };
  return check(err);
}
