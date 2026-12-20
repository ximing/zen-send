// NOTE: Do NOT import 'reflect-metadata' here - only in app.ts/index.ts
import { eq } from 'drizzle-orm';
import { Service } from 'typedi';
import { DbService } from './db.service.js';
import { S3Service } from './s3.service.js';
import { OidcProvisionError, OidcService } from './oidc.service.js';
import { users, type UserRow } from '../db/schema.js';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  type TokenPayload,
} from '../utils/jwt.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { isMySqlUniqueViolation } from '../utils/oidc-logic.js';
import { logger } from '@zen-send/logger';
import { generateUserId } from '../utils/id.js';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  user?: {
    id: string;
    email: string;
    nickname?: string;
    avatarUrl?: string;
  };
}

export interface RegisterInput {
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

@Service()
export class AuthService {
  private invalidatedTokens = new Set<string>();

  constructor(
    private dbService: DbService,
    private s3Service: S3Service,
    private oidcService: OidcService
  ) {}

  private get db() {
    return this.dbService.getDb();
  }

  async hashPassword(password: string): Promise<string> {
    return hashPassword(password);
  }

  async verifyPassword(password: string, hash: string | null): Promise<boolean> {
    return verifyPassword(password, hash);
  }

  private generateTokens(
    payload: TokenPayload,
    user?: { id: string; email: string; nickname?: string; avatarUrl?: string }
  ): AuthTokens {
    const tokens: AuthTokens = {
      accessToken: signAccessToken(payload),
      refreshToken: signRefreshToken(payload),
    };
    if (user) {
      tokens.user = {
        id: user.id,
        email: user.email,
        nickname: user.nickname,
        avatarUrl: user.avatarUrl,
      };
    }
    return tokens;
  }

  private async buildUserTokens(user: UserRow): Promise<AuthTokens> {
    let avatarUrl: string | undefined;
    if (user.avatarKey) {
      try {
        avatarUrl = await this.s3Service.getPresignedInlineUrl(user.avatarKey);
      } catch {
        avatarUrl = undefined;
      }
    }

    return this.generateTokens(
      { userId: user.id },
      { id: user.id, email: user.email, nickname: user.nickname ?? undefined, avatarUrl }
    );
  }

  async issueTokensForUserId(userId: string): Promise<AuthTokens> {
    const result = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (result.length === 0) {
      throw new Error('User not found');
    }
    return this.buildUserTokens(result[0]);
  }

  async register(input: RegisterInput): Promise<AuthTokens> {
    const email = input.email.trim().toLowerCase();
    logger.info({ email }, 'Starting registration');
    const existingUser = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    logger.info({ existingUserCount: existingUser.length }, 'Checked existing user');

    if (existingUser.length > 0) {
      throw new AuthError('该邮箱已注册', 'DUPLICATE_USER');
    }

    // Check unified account realm BEFORE inserting local user
    await this.oidcService.assertEmailAvailable(email);

    logger.info('Hashing password');
    const passwordHash = await this.hashPassword(input.password);
    const id = generateUserId();
    const now = Math.floor(Date.now() / 1000);
    let inserted = false;

    try {
      logger.info({ id, now }, 'Inserting user');
      await this.db.insert(users).values({
        id,
        email,
        passwordHash,
        createdAt: now,
        updatedAt: now,
      });
      inserted = true;

      await this.oidcService.provisionRegistration({ id, email }, passwordHash);
    } catch (err) {
      if (inserted) {
        await this.db.delete(users).where(eq(users.id, id));
      }
      if (err instanceof AuthError || err instanceof OidcProvisionError) {
        throw err;
      }
      if (isMySqlUniqueViolation(err)) {
        throw new AuthError('该邮箱已注册', 'DUPLICATE_USER');
      }
      throw err;
    }

    // Session issuance intentionally outside the registration rollback block
    logger.info('Generating tokens');
    return this.generateTokens({ userId: id }, { id, email });
  }

  async login(input: LoginInput): Promise<AuthTokens> {
    const email = input.email.trim().toLowerCase();
    const result = await this.db.select().from(users).where(eq(users.email, email)).limit(1);

    if (result.length === 0) {
      throw new Error('Invalid credentials');
    }

    const user = result[0];
    if (!user.passwordHash) {
      throw new Error('Invalid credentials');
    }
    const isValid = await this.verifyPassword(input.password, user.passwordHash);

    if (!isValid) {
      throw new Error('Invalid credentials');
    }

    return this.buildUserTokens(user);
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    if (this.invalidatedTokens.has(refreshToken)) {
      throw new Error('Token has been invalidated');
    }

    const payload = verifyRefreshToken(refreshToken);

    if (!payload.userId) {
      throw new Error('Invalid refresh token');
    }

    const result = await this.db.select().from(users).where(eq(users.id, payload.userId)).limit(1);
    if (result.length === 0) {
      throw new Error('User not found');
    }
    return this.buildUserTokens(result[0]);
  }

  logout(refreshToken: string): void {
    this.invalidatedTokens.add(refreshToken);
  }
}
