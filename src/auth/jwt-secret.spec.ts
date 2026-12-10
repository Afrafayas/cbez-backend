import { Global, Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AuthModule } from './auth.module';
import { JwtStrategy } from './jwt.strategy';
import { getJwtSecret, JWT_SECRET_MISSING_MESSAGE } from './jwt-secret';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';

// Database and activity log are mocked; nothing connects anywhere.
@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: {} },
    { provide: ActivityLogsService, useValue: { log: jest.fn() } },
  ],
  exports: [PrismaService, ActivityLogsService],
})
class MockInfraModule {}

const bootAuthModule = () => Test.createTestingModule({ imports: [MockInfraModule, AuthModule] }).compile();

describe('JWT secret (env only, no fallback)', () => {
  const original = process.env.JWT_SECRET;

  // OtpService (part of AuthModule) starts a cleanup setInterval; fake timers stop it from
  // keeping Jest alive.
  beforeEach(() => jest.useFakeTimers());

  afterEach(() => {
    jest.useRealTimers();
    if (original === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = original;
  });

  it.each([undefined, '', '   '])('getJwtSecret throws a clear error when JWT_SECRET is %p', (value) => {
    if (value === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = value;
    expect(() => getJwtSecret()).toThrow(JWT_SECRET_MISSING_MESSAGE);
  });

  it('server startup (AuthModule) fails without JWT_SECRET, with the clear message', async () => {
    delete process.env.JWT_SECRET;
    await expect(bootAuthModule()).rejects.toThrow(JWT_SECRET_MISSING_MESSAGE);
  });

  it('JwtStrategy cannot be created without JWT_SECRET (no hard-coded fallback)', () => {
    delete process.env.JWT_SECRET;
    expect(() => new JwtStrategy({} as any)).toThrow(JWT_SECRET_MISSING_MESSAGE);
  });

  it('with JWT_SECRET set, AuthModule starts and signs tokens with that secret only', async () => {
    process.env.JWT_SECRET = 'spec-secret-value';
    const moduleRef = await bootAuthModule();

    const token = moduleRef.get(JwtService).sign({ sub: 'u1' });
    expect(new JwtService({ secret: 'spec-secret-value' }).verify(token).sub).toBe('u1');
    expect(() => new JwtService({ secret: 'cbez_super_secret_jwt_key_2026' }).verify(token)).toThrow();
    await moduleRef.close();
  });

  it('the error message never contains a secret value', () => {
    delete process.env.JWT_SECRET;
    try {
      getJwtSecret();
    } catch (err: any) {
      expect(err.message).toBe(JWT_SECRET_MISSING_MESSAGE);
      expect(err.message).not.toMatch(/cbez_super_secret/);
    }
  });
});
