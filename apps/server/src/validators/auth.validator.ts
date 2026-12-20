import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type {
  RegisterRequest,
  LoginRequest,
  RefreshTokenRequest,
  OidcExchangeRequest,
} from '@zen-send/dto';

export class RegisterDto implements RegisterRequest {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;
}

export class LoginDto implements LoginRequest {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class RefreshTokenDto implements RefreshTokenRequest {
  @IsString()
  refreshToken!: string;
}

export class OidcExchangeDto implements OidcExchangeRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  code!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._~-]{43,128}$/)
  verifier?: string;
}
