import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { Request, Response } from 'express';
import { OidcProvisionError, OidcService, OIDC_COOKIE } from './oidc.service.js';
import { AuthService } from './auth.service.js';
import { codeChallengeS256 } from '../utils/oidc-logic.js';
import { oidcIdentities, users, type OidcIdentityRow, type UserRow } from '../db/schema.js';
import type { DbService } from './db.service.js';
import type { S3Service } from './s3.service.js';

const ISSUER = 'https://super-agent-auth.aimo.plus/realms/aimo-plus-test';
const ORIGIN = 'http://localhost:5274';

type MemStore = {
  users: UserRow[];
  identities: OidcIdentityRow[];
  failIdentityInsert?: boolean;
};

function createMemDb(store: MemStore) {
  function extractPredicates(expr: unknown): Array<{ col: string; val: unknown }> {
    const result: Array<{ col: string; val: unknown }> = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const chunks = (node as { queryChunks?: unknown[] }).queryChunks;
      if (!Array.isArray(chunks)) return;
      let col: string | null = null;
      let val: unknown = undefined;
      let hasVal = false;
      for (const chunk of chunks) {
        if (chunk && typeof chunk === 'object') {
          if ('name' in chunk && typeof (chunk as { name?: unknown }).name === 'string') {
            col = (chunk as { name: string }).name;
          } else if ('value' in chunk && !Array.isArray((chunk as { value?: unknown }).value)) {
            val = (chunk as { value: unknown }).value;
            hasVal = true;
          } else if ('queryChunks' in chunk) {
            visit(chunk);
          }
        }
      }
      if (col && hasVal) {
        result.push({ col, val });
      }
    };
    visit(expr);
    return result;
  }

  function matchRows<T extends Record<string, unknown>>(rows: T[], whereExpr: unknown): T[] {
    const preds = extractPredicates(whereExpr);
    return rows.filter((row) => preds.every((p) => row[p.col] === p.val));
  }

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: (whereExpr: unknown) => ({
          limit: async (n: number) => {
            const list = table === users ? store.users : store.identities;
            return matchRows(list as unknown as Record<string, unknown>[], whereExpr).slice(0, n);
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: async (row: Record<string, unknown>) => {
        if (table === users) {
          if (store.users.some((u) => u.email === row.email)) {
            const err = new Error('Duplicate entry') as Error & { code: string };
            err.code = 'ER_DUP_ENTRY';
            throw err;
          }
          store.users.push({
            avatarKey: null,
            nickname: null,
            passwordHash: null,
            ...(row as unknown as UserRow),
          });
          return;
        }
        if (table === oidcIdentities) {
          if (store.failIdentityInsert) {
            throw new Error('simulated identity insert failure');
          }
          const dup = store.identities.some(
            (i) =>
              (i.issuer === row.issuer && i.sub === row.sub) ||
              (i.userId === row.userId && i.issuer === row.issuer)
          );
          if (dup) {
            const err = new Error('Duplicate entry') as Error & { code: string };
            err.code = 'ER_DUP_ENTRY';
            throw err;
          }
          store.identities.push(row as unknown as OidcIdentityRow);
        }
      },
    }),
    delete: (table: unknown) => ({
      where: async (whereExpr: unknown) => {
        const preds = extractPredicates(whereExpr);
        if (table === users) {
          store.users = store.users.filter((row) => {
            const rec = row as unknown as Record<string, unknown>;
            return !preds.every((p) => rec[p.col] === p.val);
          });
        } else if (table === oidcIdentities) {
          store.identities = store.identities.filter((row) => {
            const rec = row as unknown as Record<string, unknown>;
            return !preds.every((p) => rec[p.col] === p.val);
          });
        }
      },
    }),
    transaction: async <T>(fn: (tx: typeof db) => Promise<T>): Promise<T> => fn(db),
  };
  return db;
}

function makeMockRes() {
  const cookies: Record<string, string> = {};
  const res = {
    cookie(name: string, val: string) {
      cookies[name] = val;
      return res;
    },
  } as unknown as Response;
  return { res, cookies };
}

describe('OidcService & AuthService registration sync', () => {
  const envBackup: Record<string, string | undefined> = {};
  const originalFetch = globalThis.fetch;
  let store: MemStore;
  let oidcService: OidcService;
  let authService: AuthService;
  let privateKey: CryptoKey;
  let jwkPublic: Record<string, unknown>;

  const envKeys = [
    'NODE_ENV',
    'WEB_ORIGIN',
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET',
    'OIDC_REDIRECT_URI',
    'OIDC_AUDIENCE',
    'OIDC_ADMIN_USER',
    'OIDC_ADMIN_PASSWORD',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
  ];

  function enableOidc(withAdmin = true) {
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGIN = ORIGIN;
    process.env.OIDC_ISSUER = ISSUER;
    process.env.OIDC_CLIENT_ID = 'zen-send';
    process.env.OIDC_CLIENT_SECRET = '0123456789abcdef0123456789abcdef';
    process.env.OIDC_REDIRECT_URI = `${ORIGIN}/api/auth/oidc/callback`;
    process.env.OIDC_AUDIENCE = 'zen-send-api';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    if (withAdmin) {
      process.env.OIDC_ADMIN_USER = 'admin';
      process.env.OIDC_ADMIN_PASSWORD = 'admin-password';
    } else {
      delete process.env.OIDC_ADMIN_USER;
      delete process.env.OIDC_ADMIN_PASSWORD;
    }
  }

  beforeEach(async () => {
    for (const key of envKeys) {
      envBackup[key] = process.env[key];
      delete process.env[key];
    }
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwkPublic = { ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' };

    store = { users: [], identities: [] };
    const db = createMemDb(store);
    const dbService = { getDb: () => db } as unknown as DbService;
    const s3Service = {
      getPresignedInlineUrl: async (key: string) => `https://s3.example/${key}`,
    } as unknown as S3Service;

    oidcService = new OidcService(dbService);
    authService = new AuthService(dbService, s3Service, oidcService);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const key of envKeys) {
      if (envBackup[key] === undefined) delete process.env[key];
      else process.env[key] = envBackup[key];
    }
  });

  async function mockIdpFlow(
    claims: { sub: string; email?: string; name?: string },
    nonce: string
  ) {
    const accessToken = await new SignJWT({ sub: claims.sub })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience('zen-send-api')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    const idPayload: Record<string, unknown> = {
      sub: claims.sub,
      nonce,
    };
    if (claims.email !== undefined) idPayload.email = claims.email;
    if (claims.name !== undefined) idPayload.name = claims.name;

    const idToken = await new SignJWT(idPayload)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience('zen-send')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    globalThis.fetch = (async (input: string | URL | globalThis.Request) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/.well-known/openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`,
            token_endpoint: `${ISSUER}/protocol/openid-connect/token`,
            jwks_uri: `${ISSUER}/protocol/openid-connect/certs`,
            id_token_signing_alg_values_supported: ['RS256'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/protocol/openid-connect/certs')) {
        return new Response(JSON.stringify({ keys: [jwkPublic] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/protocol/openid-connect/token')) {
        return new Response(JSON.stringify({ access_token: accessToken, id_token: idToken }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
  }

  it('JIT-creates a user on first unified login and exchanges single-use code', async () => {
    enableOidc(false);
    await mockIdpFlow(
      { sub: 'kc-sub-1', email: 'Alice@Example.com', name: 'Alice' },
      'placeholder'
    );

    const { res: startRes, cookies } = makeMockRes();
    const startUrl = new URL(
      await oidcService.beginLogin({ ip: '127.0.0.1' } as Request, startRes, '/notes')
    );
    const state = startUrl.searchParams.get('state')!;
    const nonce = startUrl.searchParams.get('nonce')!;
    assert.equal(startUrl.searchParams.get('code_challenge_method'), 'S256');

    await mockIdpFlow({ sub: 'kc-sub-1', email: 'Alice@Example.com', name: 'Alice' }, nonce);

    const { res: cbRes } = makeMockRes();
    const redirect = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies[OIDC_COOKIE] },
        query: { state, code: 'auth-code-1' },
      } as unknown as Request,
      cbRes
    );

    assert.ok(redirect.startsWith(`${ORIGIN}/#/login?`));
    const hashQuery = new URLSearchParams(redirect.split('?')[1]);
    const oidcCode = hashQuery.get('oidc_code');
    assert.ok(oidcCode);
    assert.equal(hashQuery.get('return'), '/notes');

    assert.equal(store.users.length, 1);
    assert.equal(store.users[0].email, 'alice@example.com');
    assert.equal(store.users[0].passwordHash, null);
    assert.equal(store.users[0].nickname, 'Alice');
    assert.equal(store.identities.length, 1);
    assert.equal(store.identities[0].sub, 'kc-sub-1');

    // One-time exchange succeeds once, replay fails
    const userId = oidcService.consumeLoginCode(oidcCode!);
    assert.equal(userId, store.users[0].id);
    assert.equal(oidcService.consumeLoginCode(oidcCode!), null);
  });

  it('links unified login to an existing local account with the same email', async () => {
    enableOidc(false);
    store.users.push({
      id: 'u_existing_1',
      email: 'alice@example.com',
      passwordHash: '$2a$10$existinghash',
      avatarKey: null,
      nickname: 'OldName',
      createdAt: 100,
      updatedAt: 100,
    });

    await mockIdpFlow({ sub: 'kc-sub-existing', email: 'ALICE@example.com', name: 'NewName' }, 'n');
    const { res: startRes, cookies } = makeMockRes();
    const startUrl = new URL(
      await oidcService.beginLogin({ ip: '127.0.0.1' } as Request, startRes)
    );
    const state = startUrl.searchParams.get('state')!;
    const nonce = startUrl.searchParams.get('nonce')!;

    await mockIdpFlow(
      { sub: 'kc-sub-existing', email: 'ALICE@example.com', name: 'NewName' },
      nonce
    );

    const { res: cbRes } = makeMockRes();
    const redirect = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies[OIDC_COOKIE] },
        query: { state, code: 'auth-code-2' },
      } as unknown as Request,
      cbRes
    );

    const hashQuery = new URLSearchParams(redirect.split('?')[1]);
    const oidcCode = hashQuery.get('oidc_code');
    assert.ok(oidcCode);
    assert.equal(oidcService.consumeLoginCode(oidcCode!), 'u_existing_1');

    // Same user kept, password and nickname unchanged, identity attached
    assert.equal(store.users.length, 1);
    assert.equal(store.users[0].passwordHash, '$2a$10$existinghash');
    assert.equal(store.users[0].nickname, 'OldName');
    assert.equal(store.identities.length, 1);
    assert.equal(store.identities[0].userId, 'u_existing_1');
    assert.equal(store.identities[0].sub, 'kc-sub-existing');
  });

  it('rejects linking when the existing email user is already bound to a different sub', async () => {
    enableOidc(false);
    store.users.push({
      id: 'u_existing_2',
      email: 'bob@example.com',
      passwordHash: '$2a$10$hash',
      avatarKey: null,
      nickname: null,
      createdAt: 100,
      updatedAt: 100,
    });
    store.identities.push({
      id: 'id-1',
      userId: 'u_existing_2',
      issuer: ISSUER,
      sub: 'kc-sub-old',
      createdAt: 100,
      updatedAt: 100,
    });

    await mockIdpFlow({ sub: 'kc-sub-other', email: 'bob@example.com' }, 'n');
    const { res: startRes, cookies } = makeMockRes();
    const startUrl = new URL(
      await oidcService.beginLogin({ ip: '127.0.0.1' } as Request, startRes)
    );
    const state = startUrl.searchParams.get('state')!;
    const nonce = startUrl.searchParams.get('nonce')!;
    await mockIdpFlow({ sub: 'kc-sub-other', email: 'bob@example.com' }, nonce);

    const { res: cbRes } = makeMockRes();
    const redirect = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies[OIDC_COOKIE] },
        query: { state, code: 'auth-code-3' },
      } as unknown as Request,
      cbRes
    );

    assert.ok(redirect.includes('oidc_error=OIDC_IDENTITY_EXISTS'));
    assert.equal(store.identities.length, 1);
    assert.equal(store.identities[0].sub, 'kc-sub-old');
  });

  it('supports manual bind flow for logged-in users', async () => {
    enableOidc(false);
    store.users.push({
      id: 'u_bind_1',
      email: 'carol@example.com',
      passwordHash: '$2a$10$hash',
      avatarKey: null,
      nickname: null,
      createdAt: 100,
      updatedAt: 100,
    });

    await mockIdpFlow({ sub: 'kc-sub-bind', email: 'different@example.com' }, 'n');
    const { res: startRes, cookies } = makeMockRes();
    const { authorizeUrl } = await oidcService.beginBind(
      { ip: '127.0.0.1' } as Request,
      startRes,
      'u_bind_1'
    );
    const startUrl = new URL(authorizeUrl);
    const state = startUrl.searchParams.get('state')!;
    const nonce = startUrl.searchParams.get('nonce')!;
    await mockIdpFlow({ sub: 'kc-sub-bind', email: 'different@example.com' }, nonce);

    const { res: cbRes } = makeMockRes();
    const redirect = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies[OIDC_COOKIE] },
        query: { state, code: 'auth-code-bind' },
      } as unknown as Request,
      cbRes
    );

    assert.equal(redirect, `${ORIGIN}/#/settings?oidc_bound=1`);
    assert.equal(store.identities.length, 1);
    assert.equal(store.identities[0].userId, 'u_bind_1');
    assert.equal(store.identities[0].sub, 'kc-sub-bind');
  });

  it('returns 503 and does not insert local user if OIDC is enabled without admin credentials', async () => {
    enableOidc(false);
    await assert.rejects(
      () => authService.register({ email: 'new@example.com', password: 'password123' }),
      (err: unknown) =>
        err instanceof OidcProvisionError &&
        err.status === 503 &&
        err.message === '暂时无法开通统一账号，请稍后再试'
    );
    assert.equal(store.users.length, 0);
  });

  it('returns 409 when email already exists in Keycloak realm during registration', async () => {
    enableOidc(true);
    globalThis.fetch = (async (input: string | URL | globalThis.Request) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/realms/master/protocol/openid-connect/token')) {
        return new Response(JSON.stringify({ access_token: 'adm-tok', expires_in: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/admin/realms/aimo-plus-test/users?')) {
        return new Response(JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111' }]), {
          status: 200,
        });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    await assert.rejects(
      () => authService.register({ email: 'Taken@Example.com', password: 'password123' }),
      (err: unknown) =>
        err instanceof OidcProvisionError &&
        err.status === 409 &&
        err.message === '该邮箱已存在，请使用统一账号登录'
    );
    assert.equal(store.users.length, 0);
  });

  it('syncs new registration into Keycloak with argon2id PHC and links identity row', async () => {
    enableOidc(true);
    const createdUuid = '22222222-2222-4222-8222-222222222222';
    let postedBody: Record<string, unknown> | null = null;

    globalThis.fetch = (async (input: string | URL | globalThis.Request, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/realms/master/protocol/openid-connect/token')) {
        return new Response(JSON.stringify({ access_token: 'adm-tok', expires_in: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/admin/realms/aimo-plus-test/users?')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/admin/realms/aimo-plus-test/users') && init?.method === 'POST') {
        postedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(null, {
          status: 201,
          headers: {
            location: `https://super-agent-auth.aimo.plus/admin/realms/aimo-plus-test/users/${createdUuid}`,
          },
        });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    const tokens = await authService.register({
      email: 'Fresh@Example.com',
      password: 'password123',
    });

    assert.ok(tokens.accessToken);
    assert.equal(tokens.user?.email, 'fresh@example.com');
    assert.equal(store.users.length, 1);
    assert.equal(store.identities.length, 1);
    assert.equal(store.identities[0].userId, store.users[0].id);
    assert.equal(store.identities[0].sub, createdUuid);
    assert.ok(postedBody);
    const body = postedBody as {
      username: string;
      email: string;
      emailVerified: boolean;
      attributes: Record<string, string[]>;
      credentials: Array<{ type: string; secretData: string; credentialData: string }>;
    };
    assert.equal(body.username, 'fresh@example.com');
    assert.equal(body.email, 'fresh@example.com');
    assert.equal(body.emailVerified, true);
    assert.deepEqual(body.attributes['zen-send_user_id'], [store.users[0].id]);
    assert.equal(body.credentials[0].type, 'password');
    const credData = JSON.parse(body.credentials[0].credentialData) as { algorithm: string };
    assert.equal(credData.algorithm, 'argon2');
  });

  it('rolls back both Keycloak user and local user when oidc_identities insert fails', async () => {
    enableOidc(true);
    store.failIdentityInsert = true;
    const createdUuid = '33333333-3333-4333-8333-333333333333';
    let deletedUrl: string | null = null;

    globalThis.fetch = (async (input: string | URL | globalThis.Request, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/realms/master/protocol/openid-connect/token')) {
        return new Response(JSON.stringify({ access_token: 'adm-tok', expires_in: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/admin/realms/aimo-plus-test/users?')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith('/admin/realms/aimo-plus-test/users') && init?.method === 'POST') {
        return new Response(null, {
          status: 201,
          headers: {
            location: `https://super-agent-auth.aimo.plus/admin/realms/aimo-plus-test/users/${createdUuid}`,
          },
        });
      }
      if (init?.method === 'DELETE' && url.endsWith(`/users/${createdUuid}`)) {
        deletedUrl = url;
        return new Response(null, { status: 204 });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    await assert.rejects(
      () => authService.register({ email: 'rollback@example.com', password: 'password123' }),
      (err: unknown) => err instanceof OidcProvisionError && err.status === 503
    );

    assert.ok(deletedUrl);
    assert.equal(store.users.length, 0);
    assert.equal(store.identities.length, 0);
  });

  it('deletes sole Keycloak user and rolls back local user when Location header lacks UUID', async () => {
    enableOidc(true);
    const createdUuid = '44444444-4444-4444-8444-444444444444';
    let queryCount = 0;
    let deletedUrl: string | null = null;

    globalThis.fetch = (async (input: string | URL | globalThis.Request, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/realms/master/protocol/openid-connect/token')) {
        return new Response(JSON.stringify({ access_token: 'adm-tok', expires_in: 60 }), {
          status: 200,
        });
      }
      if (url.includes('/admin/realms/aimo-plus-test/users?')) {
        queryCount += 1;
        return new Response(JSON.stringify(queryCount === 1 ? [] : [{ id: createdUuid }]), {
          status: 200,
        });
      }
      if (url.endsWith('/admin/realms/aimo-plus-test/users') && init?.method === 'POST') {
        return new Response(null, { status: 201 });
      }
      if (init?.method === 'DELETE' && url.endsWith(`/users/${createdUuid}`)) {
        deletedUrl = url;
        return new Response(null, { status: 204 });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch;

    await assert.rejects(
      () => authService.register({ email: 'noloc@example.com', password: 'password123' }),
      (err: unknown) => err instanceof OidcProvisionError && err.status === 503
    );

    assert.ok(deletedUrl);
    assert.equal(store.users.length, 0);
  });

  it('completes native mobile PKCE OIDC flow via zensend:// deep link and enforces verifier', async () => {
    enableOidc(false);
    const mobileState = 'mobile_state_1234567890123456789012';
    const mobileVerifier = 'mobile_verifier_abcdefghijklmnopqrstuvwxyz_0123456789';
    const mobileChallenge = codeChallengeS256(mobileVerifier);

    await mockIdpFlow({ sub: 'kc-sub-mobile', email: 'Mobile@Example.com', name: 'Mob' }, 'n');
    const { res: startRes, cookies } = makeMockRes();
    const startUrl = new URL(
      await oidcService.beginLogin({ ip: '127.0.0.1' } as Request, startRes, undefined, {
        client: 'mobile',
        state: mobileState,
        challenge: mobileChallenge,
      })
    );
    const state = startUrl.searchParams.get('state')!;
    const nonce = startUrl.searchParams.get('nonce')!;
    await mockIdpFlow({ sub: 'kc-sub-mobile', email: 'Mobile@Example.com', name: 'Mob' }, nonce);

    const { res: cbRes } = makeMockRes();
    const redirect = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies[OIDC_COOKIE] },
        query: { state, code: 'auth-code-mobile' },
      } as unknown as Request,
      cbRes
    );

    assert.ok(redirect.startsWith('zensend://auth/callback?'));
    const params = new URLSearchParams(redirect.split('?')[1]);
    assert.equal(params.get('state'), mobileState);
    const loginCode = params.get('code');
    assert.ok(loginCode);

    // Valid verifier succeeds
    const userId = oidcService.consumeLoginCode(loginCode!, mobileVerifier);
    assert.equal(userId, store.users[0].id);
    assert.equal(store.users[0].email, 'mobile@example.com');

    // Second run: missing or wrong verifier is rejected and code is consumed
    const { res: startRes2, cookies: cookies2 } = makeMockRes();
    const startUrl2 = new URL(
      await oidcService.beginLogin({ ip: '127.0.0.1' } as Request, startRes2, undefined, {
        client: 'mobile',
        state: mobileState,
        challenge: mobileChallenge,
      })
    );
    await mockIdpFlow(
      { sub: 'kc-sub-mobile', email: 'Mobile@Example.com' },
      startUrl2.searchParams.get('nonce')!
    );
    const { res: cbRes2 } = makeMockRes();
    const redirect2 = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies2[OIDC_COOKIE] },
        query: { state: startUrl2.searchParams.get('state')!, code: 'auth-code-mobile-2' },
      } as unknown as Request,
      cbRes2
    );
    const loginCode2 = new URLSearchParams(redirect2.split('?')[1]).get('code')!;
    assert.equal(
      oidcService.consumeLoginCode(
        loginCode2,
        'wrong_verifier_abcdefghijklmnopqrstuvwxyz_0123456789'
      ),
      null
    );
    // Replay even with correct verifier fails because code was already consumed
    assert.equal(oidcService.consumeLoginCode(loginCode2, mobileVerifier), null);
  });

  it('redirects native mobile OIDC errors back to zensend://auth/callback', async () => {
    enableOidc(false);
    const mobileState = 'mobile_err_state_123456789012345678';
    const mobileChallenge = codeChallengeS256(
      'mobile_verifier_abcdefghijklmnopqrstuvwxyz_0123456789'
    );
    await mockIdpFlow({ sub: 'kc-sub-err', email: 'err@example.com' }, 'n');
    const { res: startRes, cookies } = makeMockRes();
    await oidcService.beginLogin({ ip: '127.0.0.1' } as Request, startRes, undefined, {
      client: 'mobile',
      state: mobileState,
      challenge: mobileChallenge,
    });

    const { res: cbRes } = makeMockRes();
    const redirect = await oidcService.completeCallback(
      {
        ip: '127.0.0.1',
        cookies: { [OIDC_COOKIE]: cookies[OIDC_COOKIE] },
        query: { error: 'access_denied' },
      } as unknown as Request,
      cbRes
    );

    assert.equal(redirect, `zensend://auth/callback?state=${mobileState}&error=OIDC_DENIED`);
  });
});
