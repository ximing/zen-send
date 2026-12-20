import argon2 from 'argon2';
import bcrypt from 'bcryptjs';

/**
 * Hash new passwords with argon2id PHC parameters matching Keycloak unified account sync:
 * $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
 */
export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

/**
 * Verify password against both argon2id and legacy bcryptjs hashes.
 */
export async function verifyPassword(
  plain: string,
  hash: string | null | undefined
): Promise<boolean> {
  if (!hash) return false;
  if (hash.startsWith('$argon2')) {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }
  if (hash.startsWith('$2a$') || hash.startsWith('$2b$') || hash.startsWith('$2y$')) {
    try {
      return await bcrypt.compare(plain, hash);
    } catch {
      return false;
    }
  }
  return false;
}
