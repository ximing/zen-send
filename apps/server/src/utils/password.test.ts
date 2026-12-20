import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { hashPassword, verifyPassword } from './password.js';
import { keycloakPasswordCredential } from './oidc-logic.js';

describe('password utility', () => {
  it('hashes new passwords with Keycloak-compatible argon2id PHC parameters', async () => {
    const hash = await hashPassword('secret-pass-123');
    assert.ok(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'));
    assert.ok(keycloakPasswordCredential(hash));
    assert.equal(await verifyPassword('secret-pass-123', hash), true);
    assert.equal(await verifyPassword('wrong-pass', hash), false);
  });

  it('continues verifying legacy bcryptjs password hashes', async () => {
    const legacyHash = await bcrypt.hash('legacy-pass', 10);
    assert.equal(await verifyPassword('legacy-pass', legacyHash), true);
    assert.equal(await verifyPassword('wrong-pass', legacyHash), false);
  });

  it('rejects null or empty hashes', async () => {
    assert.equal(await verifyPassword('anything', null), false);
    assert.equal(await verifyPassword('anything', undefined), false);
    assert.equal(await verifyPassword('anything', ''), false);
  });
});
