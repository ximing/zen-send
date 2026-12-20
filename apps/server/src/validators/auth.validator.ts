import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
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
}
