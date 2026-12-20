// NOTE: Do NOT import 'reflect-metadata' here - only in app.ts/index.ts
import {
  Authorized,
  Body,
  CurrentUser,
  Get,
  HttpCode,
  HttpError,
  JsonController,
  Post,
  Req,
  Res,
} from 'routing-controllers';
import { Service } from 'typedi';
import type { Request, Response } from 'express';
import { logger } from '@zen-send/logger';
import { AuthService } from '../services/auth.service.js';
import { OidcProvisionError, OidcService } from '../services/oidc.service.js';
import { OidcExchangeDto } from '../validators/auth.validator.js';
import { parseNativeOidcParams } from '../utils/oidc-logic.js';
import { ResponseUtil } from '../utils/response.js';
import type { TokenPayload } from '../utils/jwt.js';

@JsonController('/api/auth/oidc')
@Service()
export class OidcController {
  constructor(
    private oidcService: OidcService,
    private authService: AuthService
  ) {}

  @Get('/status')
  status(@Res() res: Response) {
    return res.json(this.oidcService.status());
  }

  @Get('/start')
  async start(@Req() req: Request, @Res() res: Response) {
    const query = req.query as {
      return?: unknown;
      client?: unknown;
      state?: unknown;
      challenge?: unknown;
    };
    const returnTo = typeof query.return === 'string' ? query.return : undefined;
    const parsedNative = parseNativeOidcParams(query);
    if (parsedNative === 'invalid') {
      res.redirect(this.oidcService.failureLocation('login', 'OIDC_STATE'));
      return res;
    }
    try {
      const location = await this.oidcService.beginLogin(
        req,
        res,
        returnTo,
        parsedNative ?? undefined
      );
      res.redirect(location);
      return res;
    } catch (error) {
      logger.error({ err: error }, 'OIDC start failed');
      this.oidcService.clearOidcCookie(res);
      res.redirect(
        this.oidcService.failureLocation('login', 'OIDC_UNAVAILABLE', parsedNative ?? undefined)
      );
      return res;
    }
  }

  @Get('/callback')
  async callback(@Req() req: Request, @Res() res: Response) {
    try {
      const location = await this.oidcService.completeCallback(req, res);
      res.redirect(location);
      return res;
    } catch (error) {
      logger.error({ err: error }, 'OIDC callback failed');
      this.oidcService.clearOidcCookie(res);
      res.redirect(this.oidcService.failureLocation('login', 'OIDC_UNAVAILABLE'));
      return res;
    }
  }

  @Post('/exchange')
  @HttpCode(200)
  async exchange(@Body() dto: OidcExchangeDto) {
    const userId = this.oidcService.consumeLoginCode(dto.code, dto.verifier);
    if (!userId) {
      throw new HttpError(401, 'OIDC login code expired or invalid');
    }
    try {
      const tokens = await this.authService.issueTokensForUserId(userId);
      return ResponseUtil.success(tokens);
    } catch {
      throw new HttpError(401, 'OIDC login exchange failed');
    }
  }

  @Get('/account')
  @Authorized()
  async account(@CurrentUser() user: TokenPayload) {
    const data = await this.oidcService.account(user.userId);
    return ResponseUtil.success(data);
  }

  @Post('/bind/start')
  @Authorized()
  @HttpCode(200)
  async bindStart(@CurrentUser() user: TokenPayload, @Req() req: Request, @Res() res: Response) {
    const query = req.query as { return?: unknown };
    const returnTo = typeof query.return === 'string' ? query.return : undefined;
    try {
      const result = await this.oidcService.beginBind(req, res, user.userId, returnTo);
      return res.json(ResponseUtil.success(result));
    } catch (error) {
      if (error instanceof OidcProvisionError) {
        throw new HttpError(error.status, error.message);
      }
      logger.error({ err: error }, 'OIDC bind start failed');
      this.oidcService.clearOidcCookie(res);
      throw new HttpError(503, '暂时无法连接统一账号服务，请稍后再试');
    }
  }
}
