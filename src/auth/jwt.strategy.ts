import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { getJwtSecret } from './jwt-secret';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      // New tokens have no expiry (#49); older ones that have one still follow it.
      ignoreExpiration: false,
      // Env only, no fallback: throws (and stops startup) if JWT_SECRET is missing.
      secretOrKey: getJwtSecret(),
    });
  }

  async validate(payload: any) {
    const userId = payload?.sub || payload?.id || payload?.userId;
    if (!userId) {
      throw new UnauthorizedException('Invalid token payload: missing user ID');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { shop: true },
    });

    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }

    // Exclude password hash from request user object
    const { password, ...userWithoutPassword } = user;
    return userWithoutPassword;
  }
}
