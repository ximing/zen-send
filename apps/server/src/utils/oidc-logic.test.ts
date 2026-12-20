import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decideEmail,
  idTokenAccepts,
  isMySqlUniqueViolation,
  isSyntheticEmail,
  keycloakCreatedUserId,
  keycloakPasswordCredential,
  oidcMobileCallbackUrl,
  oidcWebHashUrl,
  parseNativeOidcParams,
  redactOidcUrl,
  resolveOidcConfig,
  sanitizeReturnTo,
  signCookiePayload,
  syntheticEmail,
  verifyCookiePayload,
} from './oidc-logic.js';

const BASE_ENV = {
  NODE_ENV: 'development',
  WEB_ORIGIN: 'http://localhost:5274',
  OIDC_ISSUER: 'https://super-agent-auth.aimo.plus/realms/aimo-plus-test',
  OIDC_CLIENT_ID: 'zen-send',
  OIDC_CLIENT_SECRET: '0123456789abcdef0123456789abcdef',
  OIDC_REDIRECT_URI: 'http://localhost:5274/api/auth/oidc/callback',
  OIDC_AUDIENCE: 'zen-send-api',
};

describe('oidc-logic', () => {
  it('disables OIDC cleanly when all variables are empty', () => {
    const res = resolveOidcConfig({ NODE_ENV: 'development', WEB_ORIGIN: 'http://localhost:5274' });
    assert.deepEqual(res, { enabled: false, error: false, missing: [] });
  });

  it('reports missing variables when partially configured', () => {
    const res = resolveOidcConfig({
      NODE_ENV: 'development',
      WEB_ORIGIN: 'http://localhost:5274',
      OIDC_ISSUER: BASE_ENV.OIDC_ISSUER,
    });
    assert.equal(res.enabled, false);
    assert.equal(res.error, true);
    assert.deepEqual(res.missing, [
      'OIDC_CLIENT_ID',
      'OIDC_CLIENT_SECRET',
      'OIDC_REDIRECT_URI',
      'OIDC_AUDIENCE',
    ]);
  });

  it('accepts valid dev config and rejects http redirect in production', () => {
    const dev = resolveOidcConfig(BASE_ENV);
    assert.equal(dev.enabled, true);
    if (dev.enabled) {
      assert.equal(dev.config.clientId, 'zen-send');
      assert.equal(dev.config.audience, 'zen-send-api');
      assert.equal(dev.config.issuerHost, 'super-agent-auth.aimo.plus');
    }

    const prodHttp = resolveOidcConfig({ ...BASE_ENV, NODE_ENV: 'production' });
    assert.equal(prodHttp.enabled, false);
    if (!prodHttp.enabled) {
      assert.ok(prodHttp.missing.includes('OIDC_REDIRECT_URI'));
    }

    const prodHttps = resolveOidcConfig({
      ...BASE_ENV,
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://zs.aimo.plus',
      OIDC_REDIRECT_URI: 'https://zs.aimo.plus/api/auth/oidc/callback',
    });
    assert.equal(prodHttps.enabled, true);
  });

  it('rejects mismatched origin, reserved client/audience, and offline_access scope', () => {
    const badOrigin = resolveOidcConfig({
      ...BASE_ENV,
      OIDC_REDIRECT_URI: 'http://127.0.0.1:5274/api/auth/oidc/callback',
    });
    assert.equal(badOrigin.enabled, false);

    const reserved = resolveOidcConfig({
      ...BASE_ENV,
      OIDC_CLIENT_ID: 'super-agent-native',
      OIDC_AUDIENCE: 'super-agent-api',
      OIDC_SCOPES: 'openid profile email offline_access',
    });
    assert.equal(reserved.enabled, false);
    if (!reserved.enabled) {
      assert.ok(reserved.missing.includes('OIDC_CLIENT_ID'));
      assert.ok(reserved.missing.includes('OIDC_AUDIENCE'));
      assert.ok(reserved.missing.includes('OIDC_SCOPES'));
    }
  });

  it('decides email properly', () => {
    assert.deepEqual(decideEmail(undefined, false), { kind: 'synthetic' });
    assert.deepEqual(decideEmail('  ', false), { kind: 'synthetic' });
    assert.deepEqual(decideEmail('not-an-email', false), { kind: 'invalid' });
    assert.deepEqual(decideEmail('User@Example.com ', false), {
      kind: 'use',
      email: 'user@example.com',
    });
    assert.deepEqual(decideEmail('User@Example.com', true), { kind: 'conflict' });
  });

  it('builds synthetic email and detects it', () => {
    const email = syntheticEmail(BASE_ENV.OIDC_ISSUER, 'sub-1');
    assert.equal(isSyntheticEmail(email), true);
    assert.equal(isSyntheticEmail('real@example.com'), false);
  });

  it('validates id_token claims', () => {
    assert.equal(
      idTokenAccepts({
        aud: 'zen-send',
        clientId: 'zen-send',
        nonce: 'n1',
        expectedNonce: 'n1',
        sub: 'u1',
        accessSub: 'u1',
      }),
      null
    );
    assert.equal(
      idTokenAccepts({
        aud: 'wrong',
        clientId: 'zen-send',
        nonce: 'n1',
        expectedNonce: 'n1',
        sub: 'u1',
        accessSub: 'u1',
      }),
      'OIDC_AUDIENCE'
    );
    assert.equal(
      idTokenAccepts({
        aud: 'zen-send',
        clientId: 'zen-send',
        nonce: 'wrong',
        expectedNonce: 'n1',
        sub: 'u1',
        accessSub: 'u1',
      }),
      'OIDC_STATE'
    );
    assert.equal(
      idTokenAccepts({
        aud: 'zen-send',
        clientId: 'zen-send',
        nonce: 'n1',
        expectedNonce: 'n1',
        sub: 'u2',
        accessSub: 'u1',
      }),
      'OIDC_SUBJECT'
    );
  });

  it('converts argon2id PHC to Keycloak credential and rejects others', () => {
    const salt = Buffer.alloc(16, 1).toString('base64').replace(/=+$/, '');
    const hash = Buffer.alloc(32, 2).toString('base64').replace(/=+$/, '');
    const phc = `$argon2id$v=19$m=19456,t=2,p=1$${salt}$${hash}`;
    const cred = keycloakPasswordCredential(phc);
    assert.ok(cred);
    const secret = JSON.parse(cred.secretData) as { value: string; salt: string };
    assert.equal(secret.value, Buffer.alloc(32, 2).toString('base64'));
    assert.equal(secret.salt, Buffer.alloc(16, 1).toString('base64'));

    assert.equal(keycloakPasswordCredential('$2a$10$abcdefghijklmnopqrstuv'), null);
    assert.equal(
      keycloakPasswordCredential(`$argon2id$v=19$m=65536,t=3,p=4$${salt}$${hash}`),
      null
    );
  });

  it('extracts Keycloak created user UUID strictly from Location', () => {
    const uuid = '12345678-1234-4123-8123-123456789abc';
    assert.equal(
      keycloakCreatedUserId(
        `https://super-agent-auth.aimo.plus/admin/realms/aimo-plus-test/users/${uuid}`,
        'https://super-agent-auth.aimo.plus',
        'aimo-plus-test'
      ),
      uuid
    );
    assert.equal(
      keycloakCreatedUserId(
        `https://evil.example/admin/realms/aimo-plus-test/users/${uuid}`,
        'https://super-agent-auth.aimo.plus',
        'aimo-plus-test'
      ),
      null
    );
    assert.equal(
      keycloakCreatedUserId(
        'https://super-agent-auth.aimo.plus/admin/realms/aimo-plus-test/users/not-a-uuid',
        'https://super-agent-auth.aimo.plus',
        'aimo-plus-test'
      ),
      null
    );
  });

  it('signs and verifies OIDC cookie payloads safely', () => {
    const signed = signCookiePayload('{"state":"abc"}', 'secret-1');
    assert.equal(verifyCookiePayload(signed, 'secret-1'), '{"state":"abc"}');
    assert.equal(verifyCookiePayload(signed, 'wrong-secret'), null);
    assert.equal(verifyCookiePayload(`${signed}x`, 'secret-1'), null);
  });

  it('sanitizes returnTo, builds hash URLs, redacts URLs, and detects MySQL duplicate error', () => {
    assert.equal(sanitizeReturnTo('/notes', 'https://zs.aimo.plus'), '/notes');
    assert.equal(sanitizeReturnTo('https://evil.example/x', 'https://zs.aimo.plus'), '/');
    assert.equal(sanitizeReturnTo('//evil.example/x', 'https://zs.aimo.plus'), '/');
    assert.equal(sanitizeReturnTo('/api/auth/oidc/callback', 'https://zs.aimo.plus'), '/');

    assert.equal(
      oidcWebHashUrl('https://zs.aimo.plus', '/login', { oidc_code: 'abc', return: undefined }),
      'https://zs.aimo.plus/#/login?oidc_code=abc'
    );
    assert.equal(
      redactOidcUrl('/api/auth/oidc/callback?code=s1&state=s2&ok=1'),
      '/api/auth/oidc/callback?code=[redacted]&state=[redacted]&ok=1'
    );
    assert.equal(isMySqlUniqueViolation({ code: 'ER_DUP_ENTRY' }), true);
    assert.equal(isMySqlUniqueViolation({ cause: { errno: 1062 } }), true);
    assert.equal(isMySqlUniqueViolation({ code: 'OTHER' }), false);
  });

  it('validates native mobile OIDC params and builds mobile callback URLs', () => {
    assert.equal(parseNativeOidcParams({}), null);
    const state = 'a'.repeat(32);
    const challenge = 'b'.repeat(43);
    assert.deepEqual(parseNativeOidcParams({ client: 'mobile', state, challenge }), {
      client: 'mobile',
      state,
      challenge,
    });
    assert.equal(parseNativeOidcParams({ client: 'desktop', state, challenge }), 'invalid');
    assert.equal(parseNativeOidcParams({ client: 'mobile', state: 'short', challenge }), 'invalid');
    assert.equal(
      parseNativeOidcParams({ client: 'mobile', state, challenge: 'too-short' }),
      'invalid'
    );
    assert.equal(
      oidcMobileCallbackUrl(state, { code: 'c1' }),
      `zensend://auth/callback?state=${state}&code=c1`
    );
    assert.equal(
      oidcMobileCallbackUrl(state, { error: 'OIDC_DENIED' }),
      `zensend://auth/callback?state=${state}&error=OIDC_DENIED`
    );
  });
});
