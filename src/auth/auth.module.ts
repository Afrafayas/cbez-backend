import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { jwtModuleOptions } from './jwt-secret';

import { VerifiedSellerGuard } from './verified-seller.guard';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    // Secret from env only; the server fails to start if JWT_SECRET is missing.
    JwtModule.registerAsync(jwtModuleOptions),
  ],
  controllers: [AuthController],
  providers: [AuthService, OtpService, JwtStrategy, VerifiedSellerGuard],
  exports: [AuthService, OtpService, JwtStrategy, PassportModule, VerifiedSellerGuard],
})
export class AuthModule {}
