import { JwtModuleAsyncOptions } from '@nestjs/jwt';

export const JWT_SECRET_MISSING_MESSAGE =
  'JWT_SECRET is not set. Set the JWT_SECRET environment variable before starting the server.';

/**
 * The JWT signing secret, from env only. There is no fallback: without it the server must not
 * start. The secret itself is never logged or included in an error.
 */
export function getJwtSecret(): string {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    throw new Error(JWT_SECRET_MISSING_MESSAGE);
  }
  return secret;
}

/**
 * Read when the module is initialised (after ConfigModule has loaded .env), not when this file
 * is imported. JwtModule.register({ secret: process.env.JWT_SECRET }) was evaluated at import
 * time, before .env was loaded.
 */
export const jwtModuleOptions: JwtModuleAsyncOptions = {
  useFactory: () => ({
    secret: getJwtSecret(),
    signOptions: { expiresIn: '7d' },
  }),
};
