// NOTE: Do NOT import 'reflect-metadata' here - only in app.ts/index.ts
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  errors,
  jwtVerify,
  type JWTPayload,
} from 'jose';
import { Service } from 'typedi';
import type { Request, Response } from 'express';
import { logger } from '@zen-send/logger';
import type { OidcAccountResponse, OidcStatusResponse } from '@zen-send/dto';
import { DbService } from './db.service.js';
import { oidcIdentities, users, type UserRow } from '../db/schema.js';
import { generateUserId } from '../utils/id.js';
import {
  allowedAlgs,
  audienceIncludes,
  codeChallengeS256,
  decideEmail,
  displayNameFromClaims,
  endpointAllowed,
  idTokenAccepts,
  isMySqlUniqueViolation,
  isSyntheticEmail,
  keycloakCreatedUserId,
  keycloakPasswordCredential,
  oidcMobileCallbackUrl,
  oidcWebHashUrl,
  realmOf,
  registrationNames,
  resolveOidcConfig,
  resolveWebOrigin,
  sanitizeReturnTo,
  signCookiePayload,
  stateMatches,
  syntheticEmail,
  verifyCookiePayload,
  type NativeOidcRequest,
  type OidcConfig,
  type OidcEnv,
  type OidcErrorCode,
} from '../utils/oidc-logic.js';

export const OIDC_COOKIE = 'zen_send_oidc';
const COOKIE_TTL_SECONDS = 600;
const LOGIN_CODE_TTL_MS = 60 * 1000;
const MAX_PENDING_LOGIN_CODES = 1000;
const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 30;

export const OIDC_EMAIL_EXISTS_MESSAGE = '该邮箱已存在，请使用统一账号登录';
export const OIDC_PROVISION_FAILED_MESSAGE = '暂时无法开通统一账号，请稍后再试';

type Discovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  id_token_signing_alg_values_supported?: string[];
};

type Tx = {
  state: string;
  nonce: string;
  verifier: string;
  mode: 'login' | 'bind';
  bindUserId?: string;
  native?: NativeOidcRequest;
  returnTo: string;
  iat: number;
};

type PendingLoginCode = {
  userId: string;
  nativeChallenge?: string;
  expiresAt: number;
};

export class OidcProvisionError extends Error {
  constructor(
    public readonly status: 409 | 503,
    public readonly code: 'OIDC_EMAIL_EXISTS' | 'OIDC_PROVISION_FAILED',
    message: string
  ) {
    super(message);
    this.name = 'OidcProvisionError';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<globalThis.Response>;

function getCookieSecret(): string {
  return process.env.JWT_ACCESS_SECRET || 'access-secret-change-in-production';
}

function readProcessEnv(): OidcEnv {
  return {
    NODE_ENV: process.env.NODE_ENV,
    WEB_ORIGIN: process.env.WEB_ORIGIN,
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_CLIENT_SECRET: process.env.OIDC_CLIENT_SECRET,
    OIDC_REDIRECT_URI: process.env.OIDC_REDIRECT_URI,
    OIDC_AUDIENCE: process.env.OIDC_AUDIENCE,
    OIDC_SCOPES: process.env.OIDC_SCOPES,
  };
}

@Service()
export class OidcService {
  private discoveryCache: { issuer: string; doc: Discovery; at: number } | null = null;
  private readonly jwksByIssuer = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
  private adminToken: { value: string; exp: number } | null = null;
  private readonly pendingLoginCodes = new Map<string, PendingLoginCode>();
  private readonly rateLimitByIp = new Map<string, { count: number; resetAt: number }>();

  constructor(private dbService: DbService) {}

  private get db() {
    return this.dbService.getDb();
  }

  private getEnv(): OidcEnv {
    return readProcessEnv();
  }

  private getAdminCredentials(): { user: string; password: string } | null {
    const user = process.env.OIDC_ADMIN_USER?.trim();
    const password = process.env.OIDC_ADMIN_PASSWORD?.trim();
    if (!user || !password) return null;
    return { user, password };
  }

  private enabledConfig(): OidcConfig | null {
    const resolved = resolveOidcConfig(this.getEnv());
    return resolved.enabled ? resolved.config : null;
  }

  resetCaches(): void {
    this.discoveryCache = null;
    this.jwksByIssuer.clear();
    this.adminToken = null;
    this.pendingLoginCodes.clear();
    this.rateLimitByIp.clear();
  }

  logStartup(): void {
    const resolved = resolveOidcConfig(this.getEnv());
    if (resolved.enabled) {
      logger.info(
        {
          oidc: 'enabled',
          issuerHost: resolved.config.issuerHost,
          audience: resolved.config.audience,
          provision: this.getAdminCredentials() !== null,
        },
        'OIDC unified login enabled'
      );
      return;
    }
    if (resolved.error) {
      logger.error(
        { oidc: 'disabled', missing: resolved.missing },
        'OIDC configuration incomplete'
      );
      return;
    }
    logger.info({ oidc: 'disabled' }, 'OIDC unified login disabled');
  }

  status(): OidcStatusResponse {
    return { enabled: this.enabledConfig() !== null };
  }

  async account(userId: string): Promise<OidcAccountResponse> {
    const cfg = this.enabledConfig();
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      return {
        enabled: cfg !== null,
        linked: false,
        hasPassword: false,
        emailSynthetic: false,
      };
    }
    let linked = false;
    if (cfg) {
      const [row] = await this.db
        .select({ id: oidcIdentities.id })
        .from(oidcIdentities)
        .where(and(eq(oidcIdentities.userId, userId), eq(oidcIdentities.issuer, cfg.issuer)))
        .limit(1);
      linked = Boolean(row);
    }
    return {
      enabled: cfg !== null,
      linked,
      hasPassword: user.passwordHash != null,
      emailSynthetic: isSyntheticEmail(user.email),
    };
  }

  private getWebOriginFallback(): string {
    const cfg = this.enabledConfig();
    if (cfg) return cfg.webOrigin;
    return resolveWebOrigin(this.getEnv()) || 'http://localhost:5274';
  }

  failureLocation(
    mode: 'login' | 'bind',
    code?: OidcErrorCode,
    native?: NativeOidcRequest
  ): string {
    if (native) {
      return oidcMobileCallbackUrl(native.state, { error: code ?? 'OIDC_UNAVAILABLE' });
    }
    const origin = this.getWebOriginFallback();
    if (!code) {
      return oidcWebHashUrl(origin, mode === 'bind' ? '/settings' : '/login');
    }
    if (code === 'OIDC_BIND_SESSION') {
      return oidcWebHashUrl(origin, '/login', { oidc_error: 'OIDC_BIND_SESSION' });
    }
    if (mode === 'bind' || code === 'OIDC_IDENTITY_TAKEN' || code === 'OIDC_IDENTITY_EXISTS') {
      return oidcWebHashUrl(origin, '/settings', { oidc_error: code });
    }
    return oidcWebHashUrl(origin, '/login', { oidc_error: code });
  }

  clearOidcCookie(res: Response): void {
    res.cookie(OIDC_COOKIE, '', {
      httpOnly: true,
      path: '/api/auth/oidc',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 0,
    });
  }

  private writeOidcCookie(res: Response, tx: Tx): void {
    const signed = signCookiePayload(JSON.stringify(tx), getCookieSecret());
    res.cookie(OIDC_COOKIE, signed, {
      httpOnly: true,
      path: '/api/auth/oidc',
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: COOKIE_TTL_SECONDS * 1000,
    });
  }

  private readTx(req: Request): Tx | null {
    const rawCookie = (req.cookies as Record<string, unknown> | undefined)?.[OIDC_COOKIE];
    if (typeof rawCookie !== 'string' || rawCookie.length === 0) return null;
    const verified = verifyCookiePayload(rawCookie, getCookieSecret());
    if (!verified) return null;
    try {
      const tx = JSON.parse(verified) as Tx;
      if (tx.mode !== 'login' && tx.mode !== 'bind') return null;
      if (!tx.state || !tx.nonce || !tx.verifier || typeof tx.iat !== 'number') return null;
      if (tx.mode === 'bind' && (!tx.bindUserId || typeof tx.bindUserId !== 'string')) return null;
      if (tx.native !== undefined) {
        if (
          tx.native.client !== 'mobile' ||
          typeof tx.native.state !== 'string' ||
          typeof tx.native.challenge !== 'string'
        ) {
          return null;
        }
      }
      if (Date.now() / 1000 - tx.iat > COOKIE_TTL_SECONDS) return null;
      return tx;
    } catch {
      return null;
    }
  }

  private consumeRateLimit(ip: string | undefined): boolean {
    if (process.env.NODE_ENV === 'test') return true;
    const key = ip || 'unknown';
    const now = Date.now();
    const existing = this.rateLimitByIp.get(key);
    if (!existing || existing.resetAt <= now) {
      if (this.rateLimitByIp.size > 5000) {
        for (const [k, v] of this.rateLimitByIp.entries()) {
          if (v.resetAt <= now) this.rateLimitByIp.delete(k);
        }
      }
      this.rateLimitByIp.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
      return true;
    }
    if (existing.count >= RATE_LIMIT_MAX_ATTEMPTS) return false;
    existing.count += 1;
    return true;
  }

  private createLoginCode(userId: string, nativeChallenge?: string): string {
    const now = Date.now();
    for (const [code, entry] of this.pendingLoginCodes.entries()) {
      if (entry.expiresAt <= now) {
        this.pendingLoginCodes.delete(code);
      }
    }
    if (this.pendingLoginCodes.size >= MAX_PENDING_LOGIN_CODES) {
      const oldest = this.pendingLoginCodes.keys().next().value;
      if (oldest) this.pendingLoginCodes.delete(oldest);
    }
    const code = randomBytes(32).toString('base64url');
    this.pendingLoginCodes.set(code, {
      userId,
      ...(nativeChallenge ? { nativeChallenge } : {}),
      expiresAt: now + LOGIN_CODE_TTL_MS,
    });
    return code;
  }

  consumeLoginCode(code: string, verifier?: string): string | null {
    const entry = this.pendingLoginCodes.get(code);
    if (!entry) return null;
    this.pendingLoginCodes.delete(code);
    if (entry.expiresAt <= Date.now()) return null;
    if (entry.nativeChallenge) {
      if (typeof verifier !== 'string' || verifier.length < 43) return null;
      if (!stateMatches(entry.nativeChallenge, codeChallengeS256(verifier))) return null;
    }
    return entry.userId;
  }

  private async fetchJson(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<globalThis.Response> {
    return fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  private async discovery(cfg: OidcConfig): Promise<Discovery> {
    if (
      this.discoveryCache &&
      this.discoveryCache.issuer === cfg.issuer &&
      Date.now() - this.discoveryCache.at < DISCOVERY_TTL_MS
    ) {
      return this.discoveryCache.doc;
    }
    const response = await this.fetchJson(
      `${cfg.issuer}/.well-known/openid-configuration`,
      { headers: { accept: 'application/json' } },
      5000
    );
    if (!response.ok) throw new Error(`discovery ${response.status}`);
    const doc = (await response.json()) as Discovery;
    if (doc.issuer !== cfg.issuer) throw new Error('issuer_mismatch');
    for (const endpoint of [doc.authorization_endpoint, doc.token_endpoint, doc.jwks_uri]) {
      if (!endpointAllowed(endpoint, cfg.issuer)) throw new Error('endpoint');
    }
    this.discoveryCache = { issuer: cfg.issuer, doc, at: Date.now() };
    return doc;
  }

  private jwks(doc: Discovery) {
    const cached = this.jwksByIssuer.get(doc.jwks_uri);
    if (cached) return cached;
    const set = createRemoteJWKSet(new URL(doc.jwks_uri), {
      timeoutDuration: 5000,
      cooldownDuration: 30_000,
      cacheMaxAge: 600_000,
    });
    this.jwksByIssuer.set(doc.jwks_uri, set);
    return set;
  }

  private mapVerifyError(err: unknown): OidcErrorCode {
    if (err instanceof errors.JWTExpired) return 'OIDC_STATE';
    if (err instanceof errors.JWTClaimValidationFailed) {
      if (err.claim === 'aud') return 'OIDC_AUDIENCE';
      if (err.claim === 'exp' || err.claim === 'nbf') return 'OIDC_STATE';
      if (err.claim === 'iss') return 'OIDC_UNAVAILABLE';
    }
    return 'OIDC_AUDIENCE';
  }

  private async verifyToken(
    token: string,
    doc: Discovery,
    cfg: OidcConfig,
    audience: string
  ): Promise<{ payload: JWTPayload } | { error: OidcErrorCode; alg?: string }> {
    let alg: string | undefined;
    try {
      alg = decodeProtectedHeader(token).alg;
    } catch {
      return { error: 'OIDC_AUDIENCE' };
    }
    const algorithms = allowedAlgs(doc.id_token_signing_alg_values_supported);
    if (!alg || !algorithms.includes(alg)) {
      return { error: 'OIDC_AUDIENCE', ...(alg ? { alg } : {}) };
    }
    try {
      const verified = await jwtVerify(token, this.jwks(doc), {
        issuer: cfg.issuer,
        audience,
        algorithms,
        clockTolerance: 60,
      });
      return { payload: verified.payload };
    } catch (err) {
      return { error: this.mapVerifyError(err), alg };
    }
  }

  private async exchangeCode(
    doc: Discovery,
    cfg: OidcConfig,
    code: string,
    verifier: string
  ): Promise<{ access: string; id: string } | { error: OidcErrorCode }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: cfg.redirectUri,
      client_id: cfg.clientId,
      code_verifier: verifier,
      client_secret: cfg.clientSecret,
    });
    let response: globalThis.Response;
    try {
      response = await this.fetchJson(
        doc.token_endpoint,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            accept: 'application/json',
          },
          body,
        },
        10_000
      );
    } catch {
      return { error: 'OIDC_UNAVAILABLE' };
    }
    if (!response.ok) {
      let error = '';
      try {
        error = String(((await response.json()) as { error?: string }).error ?? '');
      } catch {
        error = '';
      }
      if (error === 'invalid_grant' || error === 'access_denied') return { error: 'OIDC_DENIED' };
      return { error: 'OIDC_UNAVAILABLE' };
    }
    const tokens = (await response.json()) as { access_token?: string; id_token?: string };
    if (!tokens.access_token || !tokens.id_token) return { error: 'OIDC_DENIED' };
    return { access: tokens.access_token, id: tokens.id_token };
  }

  private authorizeUrl(doc: Discovery, cfg: OidcConfig, tx: Tx): string {
    const url = new URL(doc.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('redirect_uri', cfg.redirectUri);
    url.searchParams.set('scope', cfg.scopes);
    url.searchParams.set('state', tx.state);
    url.searchParams.set('nonce', tx.nonce);
    url.searchParams.set('code_challenge', codeChallengeS256(tx.verifier));
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  async beginLogin(
    req: Request,
    res: Response,
    returnRaw?: string,
    native?: NativeOidcRequest
  ): Promise<string> {
    const cfg = this.enabledConfig();
    if (!cfg) {
      return native
        ? this.failureLocation('login', 'OIDC_UNAVAILABLE', native)
        : oidcWebHashUrl(this.getWebOriginFallback(), '/login');
    }
    if (!this.consumeRateLimit(req.ip)) {
      return this.failureLocation('login', 'RATE_LIMITED', native);
    }
    let doc: Discovery;
    try {
      doc = await this.discovery(cfg);
    } catch (err) {
      logger.warn(
        {
          oidcError: 'OIDC_UNAVAILABLE',
          issuerHost: cfg.issuerHost,
          reason:
            err instanceof Error && err.message === 'issuer_mismatch'
              ? 'issuer_mismatch'
              : 'discovery',
        },
        'OIDC discovery failed'
      );
      return this.failureLocation('login', 'OIDC_UNAVAILABLE', native);
    }
    const tx: Tx = {
      state: randomBytes(32).toString('base64url'),
      nonce: randomBytes(32).toString('base64url'),
      verifier: randomBytes(32).toString('base64url'),
      mode: 'login',
      ...(native ? { native } : {}),
      returnTo: sanitizeReturnTo(returnRaw, cfg.webOrigin) || '/',
      iat: Math.floor(Date.now() / 1000),
    };
    this.writeOidcCookie(res, tx);
    return this.authorizeUrl(doc, cfg, tx);
  }

  async beginBind(
    req: Request,
    res: Response,
    userId: string,
    returnRaw?: string
  ): Promise<{ authorizeUrl: string }> {
    const cfg = this.enabledConfig();
    if (!cfg) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', '统一登录未启用');
    }
    if (!this.consumeRateLimit(req.ip)) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', '请求过于频繁，请稍后再试');
    }
    const [current] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!current) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', '用户不存在');
    }
    const doc = await this.discovery(cfg);
    const tx: Tx = {
      state: randomBytes(32).toString('base64url'),
      nonce: randomBytes(32).toString('base64url'),
      verifier: randomBytes(32).toString('base64url'),
      mode: 'bind',
      bindUserId: current.id,
      returnTo: returnRaw ? sanitizeReturnTo(returnRaw, cfg.webOrigin) : '/settings',
      iat: Math.floor(Date.now() / 1000),
    };
    this.writeOidcCookie(res, tx);
    return { authorizeUrl: this.authorizeUrl(doc, cfg, tx) };
  }

  /** Same verified email is the same local account. Do not create a second user. */
  private async linkEmailAccount(
    cfg: OidcConfig,
    sub: string,
    email: string
  ): Promise<{ user: UserRow; jit: boolean } | { error: OidcErrorCode }> {
    const [owner] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!owner) return { error: 'OIDC_EMAIL_CONFLICT' };
    const [mine] = await this.db
      .select()
      .from(oidcIdentities)
      .where(and(eq(oidcIdentities.userId, owner.id), eq(oidcIdentities.issuer, cfg.issuer)))
      .limit(1);
    if (mine && mine.sub !== sub) return { error: 'OIDC_IDENTITY_EXISTS' };
    if (mine) return { user: owner, jit: false };
    const now = Math.floor(Date.now() / 1000);
    try {
      await this.db.insert(oidcIdentities).values({
        id: randomUUID(),
        userId: owner.id,
        issuer: cfg.issuer,
        sub,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      if (!isMySqlUniqueViolation(err)) throw err;
      const [raced] = await this.db
        .select()
        .from(oidcIdentities)
        .where(and(eq(oidcIdentities.issuer, cfg.issuer), eq(oidcIdentities.sub, sub)))
        .limit(1);
      if (raced?.userId === owner.id) return { user: owner, jit: false };
      return { error: 'OIDC_IDENTITY_TAKEN' };
    }
    return { user: owner, jit: false };
  }

  private async loginIdentity(
    cfg: OidcConfig,
    sub: string,
    claims: JWTPayload
  ): Promise<{ user: UserRow; jit: boolean } | { error: OidcErrorCode }> {
    const existing = await this.db
      .select()
      .from(oidcIdentities)
      .where(and(eq(oidcIdentities.issuer, cfg.issuer), eq(oidcIdentities.sub, sub)))
      .limit(1);
    const found = existing[0];
    if (found) {
      const [user] = await this.db.select().from(users).where(eq(users.id, found.userId)).limit(1);
      if (!user) return { error: 'OIDC_UNAVAILABLE' };
      return { user, jit: false };
    }

    const emailRaw = claims.email;
    const normalizedCandidate =
      typeof emailRaw === 'string' && emailRaw.trim().length > 0
        ? emailRaw.trim().toLowerCase()
        : null;
    const taken = normalizedCandidate
      ? (
          await this.db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, normalizedCandidate))
            .limit(1)
        ).length > 0
      : false;
    const decision = decideEmail(emailRaw, taken);
    if (decision.kind === 'invalid') return { error: 'OIDC_EMAIL_INVALID' };
    if (decision.kind === 'conflict') {
      return this.linkEmailAccount(cfg, sub, normalizedCandidate!);
    }

    const email = decision.kind === 'use' ? decision.email : syntheticEmail(cfg.issuer, sub);
    const nickname = displayNameFromClaims(claims.name, claims.preferred_username);
    const now = Math.floor(Date.now() / 1000);
    const newUserId = generateUserId();
    const newIdentityId = randomUUID();

    try {
      return await this.db.transaction(async (tx) => {
        const [again] = await tx
          .select()
          .from(oidcIdentities)
          .where(and(eq(oidcIdentities.issuer, cfg.issuer), eq(oidcIdentities.sub, sub)))
          .limit(1);
        if (again) {
          const [user] = await tx.select().from(users).where(eq(users.id, again.userId)).limit(1);
          if (!user) throw new Error('missing user');
          return { user, jit: false };
        }
        await tx.insert(users).values({
          id: newUserId,
          email,
          passwordHash: null,
          nickname,
          createdAt: now,
          updatedAt: now,
        });
        await tx.insert(oidcIdentities).values({
          id: newIdentityId,
          userId: newUserId,
          issuer: cfg.issuer,
          sub,
          createdAt: now,
          updatedAt: now,
        });
        const [created] = await tx.select().from(users).where(eq(users.id, newUserId)).limit(1);
        if (!created) throw new Error('insert user');
        return { user: created, jit: true };
      });
    } catch (err) {
      if (!isMySqlUniqueViolation(err)) throw err;
      const [raced] = await this.db
        .select()
        .from(oidcIdentities)
        .where(and(eq(oidcIdentities.issuer, cfg.issuer), eq(oidcIdentities.sub, sub)))
        .limit(1);
      if (raced) {
        const [user] = await this.db
          .select()
          .from(users)
          .where(eq(users.id, raced.userId))
          .limit(1);
        if (user) return { user, jit: false };
      }
      if (decision.kind === 'use') {
        return this.linkEmailAccount(cfg, sub, decision.email);
      }
      return { error: 'OIDC_EMAIL_CONFLICT' };
    }
  }

  private async bindIdentity(
    cfg: OidcConfig,
    sub: string,
    current: UserRow
  ): Promise<{ user: UserRow } | { error: OidcErrorCode }> {
    const [bySub] = await this.db
      .select()
      .from(oidcIdentities)
      .where(and(eq(oidcIdentities.issuer, cfg.issuer), eq(oidcIdentities.sub, sub)))
      .limit(1);
    if (bySub && bySub.userId !== current.id) return { error: 'OIDC_IDENTITY_TAKEN' };
    if (bySub) return { user: current };
    const [byUser] = await this.db
      .select()
      .from(oidcIdentities)
      .where(and(eq(oidcIdentities.userId, current.id), eq(oidcIdentities.issuer, cfg.issuer)))
      .limit(1);
    if (byUser) return { error: 'OIDC_IDENTITY_EXISTS' };
    const now = Math.floor(Date.now() / 1000);
    try {
      await this.db.insert(oidcIdentities).values({
        id: randomUUID(),
        userId: current.id,
        issuer: cfg.issuer,
        sub,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      if (!isMySqlUniqueViolation(err)) throw err;
      return { error: 'OIDC_IDENTITY_TAKEN' };
    }
    return { user: current };
  }

  async completeCallback(req: Request, res: Response): Promise<string> {
    const tx = this.readTx(req);
    this.clearOidcCookie(res);
    const cfg = this.enabledConfig();
    const mode = tx?.mode ?? 'login';
    const native = tx?.native;
    if (!cfg) {
      return native
        ? this.failureLocation('login', 'OIDC_UNAVAILABLE', native)
        : oidcWebHashUrl(this.getWebOriginFallback(), '/login');
    }

    const fail = (code: OidcErrorCode, extra: Record<string, unknown> = {}) => {
      logger.warn(
        { oidcError: code, issuerHost: cfg.issuerHost, mode, native: Boolean(native), ...extra },
        'OIDC callback failed'
      );
      return this.failureLocation(mode, code, native);
    };

    const query = req.query as { code?: unknown; state?: unknown; error?: unknown };
    if (!tx) return fail('OIDC_STATE');
    if (typeof query.error === 'string' && query.error.length > 0) {
      return fail('OIDC_DENIED', { error: query.error });
    }
    if (!stateMatches(tx.state, typeof query.state === 'string' ? query.state : undefined)) {
      return fail('OIDC_STATE');
    }
    if (typeof query.code !== 'string' || query.code.length === 0 || query.code.length > 2048) {
      return fail('OIDC_DENIED');
    }
    if (!this.consumeRateLimit(req.ip)) return fail('RATE_LIMITED');

    let doc: Discovery;
    try {
      doc = await this.discovery(cfg);
    } catch (err) {
      return fail('OIDC_UNAVAILABLE', {
        reason:
          err instanceof Error && err.message === 'issuer_mismatch'
            ? 'issuer_mismatch'
            : 'discovery',
      });
    }

    const tokens = await this.exchangeCode(doc, cfg, query.code, tx.verifier);
    if ('error' in tokens) return fail(tokens.error);

    const access = await this.verifyToken(tokens.access, doc, cfg, cfg.audience);
    if ('error' in access) return fail(access.error, { alg: access.alg, audOk: false });
    const sub = access.payload.sub;
    if (typeof sub !== 'string' || sub.length === 0) {
      return fail('OIDC_SUBJECT', { subPresent: false });
    }
    if (!audienceIncludes(access.payload.aud, cfg.audience)) {
      return fail('OIDC_AUDIENCE', { audOk: false });
    }

    const id = await this.verifyToken(tokens.id, doc, cfg, cfg.clientId);
    if ('error' in id) return fail(id.error, { alg: id.alg });
    const idError = idTokenAccepts({
      aud: id.payload.aud,
      clientId: cfg.clientId,
      nonce: id.payload.nonce,
      expectedNonce: tx.nonce,
      sub: id.payload.sub,
      accessSub: sub,
    });
    if (idError) return fail(idError);

    if (mode === 'bind') {
      if (!tx.bindUserId) return fail('OIDC_BIND_SESSION');
      const [current] = await this.db
        .select()
        .from(users)
        .where(eq(users.id, tx.bindUserId))
        .limit(1);
      if (!current) return fail('OIDC_BIND_SESSION');
      const linked = await this.bindIdentity(cfg, sub, current);
      if ('error' in linked) return fail(linked.error);
      logger.info(
        { oidcError: null, mode, jit: false, issuerHost: cfg.issuerHost },
        'OIDC bind succeeded'
      );
      return oidcWebHashUrl(cfg.webOrigin, tx.returnTo || '/settings', { oidc_bound: '1' });
    }

    const logged = await this.loginIdentity(cfg, sub, id.payload);
    if ('error' in logged) {
      return fail(
        logged.error,
        logged.error === 'OIDC_EMAIL_CONFLICT' ? { emailConflict: true } : {}
      );
    }
    logger.info(
      {
        oidcError: null,
        mode,
        jit: logged.jit,
        native: Boolean(native),
        issuerHost: cfg.issuerHost,
      },
      'OIDC login succeeded'
    );
    const loginCode = this.createLoginCode(logged.user.id, native?.challenge);
    if (native) {
      return oidcMobileCallbackUrl(native.state, { code: loginCode });
    }
    return oidcWebHashUrl(cfg.webOrigin, '/login', {
      oidc_code: loginCode,
      return: tx.returnTo !== '/' ? tx.returnTo : undefined,
    });
  }

  private async adminAccessToken(origin: string): Promise<string> {
    if (this.adminToken && this.adminToken.exp > Date.now() + 30_000) {
      return this.adminToken.value;
    }
    const creds = this.getAdminCredentials();
    if (!creds) throw new Error('missing admin credentials');
    const body = new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: creds.user,
      password: creds.password,
    });
    const response = await this.fetchJson(
      `${origin}/realms/master/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body,
      },
      10_000
    );
    if (!response.ok) throw new Error('admin token failed');
    const json = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) throw new Error('admin token empty');
    this.adminToken = {
      value: json.access_token,
      exp: Date.now() + (json.expires_in ?? 60) * 1000,
    };
    return json.access_token;
  }

  private async keycloakUsersByEmail(
    cfg: OidcConfig,
    email: string
  ): Promise<Array<{ id: string }>> {
    const { origin, realm } = realmOf(cfg.issuer);
    const token = await this.adminAccessToken(origin);
    const query = new URLSearchParams({ email, exact: 'true' });
    const response = await this.fetchJson(
      `${origin}/admin/realms/${encodeURIComponent(realm)}/users?${query}`,
      { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } },
      10_000
    );
    if (!response.ok) throw new Error(`lookup ${response.status}`);
    const rows = (await response.json()) as Array<{ id?: string }>;
    return rows.filter((row): row is { id: string } => typeof row.id === 'string');
  }

  private async deleteKeycloakUserStrict(
    origin: string,
    realm: string,
    id: string,
    token: string
  ): Promise<void> {
    const response = await this.fetchJson(
      `${origin}/admin/realms/${encodeURIComponent(realm)}/users/${encodeURIComponent(id)}`,
      { method: 'DELETE', headers: { authorization: `Bearer ${token}` } },
      10_000
    );
    if (!response.ok && response.status !== 404) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }
  }

  private async deleteSoleCreatedUser(
    cfg: OidcConfig,
    email: string,
    token: string
  ): Promise<void> {
    let matches: Array<{ id: string }>;
    try {
      matches = await this.keycloakUsersByEmail(cfg, email);
    } catch {
      return;
    }
    const id = matches.length === 1 ? matches[0]?.id : undefined;
    if (!id) return;
    const { origin, realm } = realmOf(cfg.issuer);
    await this.deleteKeycloakUserStrict(origin, realm, id, token);
  }

  /** When OIDC is on, refuse an email that already belongs to a Keycloak user. */
  async assertEmailAvailable(email: string): Promise<void> {
    const cfg = this.enabledConfig();
    if (!cfg) return;
    if (!this.getAdminCredentials()) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }
    let matches: Array<{ id: string }>;
    try {
      matches = await this.keycloakUsersByEmail(cfg, email);
    } catch {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }
    if (matches.length > 0) {
      throw new OidcProvisionError(409, 'OIDC_EMAIL_EXISTS', OIDC_EMAIL_EXISTS_MESSAGE);
    }
  }

  /**
   * Create the Keycloak user with the exact argon2id PHC hash and write the local identity row.
   * Caller must roll back the newly created local user if this throws.
   */
  async provisionRegistration(
    user: { id: string; email: string },
    passwordHash: string
  ): Promise<void> {
    const cfg = this.enabledConfig();
    if (!cfg) return;
    if (!this.getAdminCredentials()) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }
    const credential = keycloakPasswordCredential(passwordHash);
    if (!credential) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }
    const { origin, realm } = realmOf(cfg.issuer);
    const names = registrationNames(user.email);
    let token: string;
    try {
      token = await this.adminAccessToken(origin);
    } catch {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }

    let response: globalThis.Response;
    try {
      response = await this.fetchJson(
        `${origin}/admin/realms/${encodeURIComponent(realm)}/users`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            username: user.email,
            email: user.email,
            emailVerified: true,
            enabled: true,
            firstName: names.firstName,
            lastName: names.lastName,
            attributes: { [`${cfg.clientId}_user_id`]: [user.id] },
            credentials: [
              {
                type: 'password',
                temporary: false,
                secretData: credential.secretData,
                credentialData: credential.credentialData,
              },
            ],
          }),
        },
        10_000
      );
    } catch {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }

    if (response.status === 409) {
      throw new OidcProvisionError(409, 'OIDC_EMAIL_EXISTS', OIDC_EMAIL_EXISTS_MESSAGE);
    }
    if (response.status !== 201 && response.status !== 204) {
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }

    const location = response.headers.get('location') ?? '';
    const sub = keycloakCreatedUserId(location, origin, realm);
    if (!sub) {
      await this.deleteSoleCreatedUser(cfg, user.email, token);
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }

    const now = Math.floor(Date.now() / 1000);
    try {
      await this.db.insert(oidcIdentities).values({
        id: randomUUID(),
        userId: user.id,
        issuer: cfg.issuer,
        sub,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      await this.deleteKeycloakUserStrict(origin, realm, sub, token);
      if (err instanceof OidcProvisionError) throw err;
      throw new OidcProvisionError(503, 'OIDC_PROVISION_FAILED', OIDC_PROVISION_FAILED_MESSAGE);
    }
  }
}
