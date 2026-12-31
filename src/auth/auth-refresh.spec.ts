import { Global, INestApplication, Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { AuthModule } from './auth.module';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';

// #49: login tokens without expiry and POST /auth/refresh, through the real JWT guard over HTTP.
// Database and activity log are mocked; nothing connects anywhere.
const SECRET = 'unit-test-secret';

const users: Record<string, any> = {
  'cust-1': { id: 'cust-1', role: 'customer', phone: '9000000001', email: null, shop: null },
  'seller-1': { id: 'seller-1', role: 'seller', phone: '9000000002', email: null, shop: null },
  'admin-1': { id: 'admin-1', role: 'admin', phone: null, email: 'admin@example.com', shop: null },
};

const prisma = {
  user: {
    findUnique: jest.fn(async ({ where }: any) => users[where.id] ?? null),
    create: jest.fn(),
    findFirst: jest.fn(async ({ where }: any) => Object.values(users).find((u) => u.email && u.email === where.email) ?? null),
  },
};

@Global()
@Module({
  providers: [
    { provide: PrismaService, useValue: prisma },
    { provide: ActivityLogsService, useValue: { log: jest.fn() } },
  ],
  exports: [PrismaService, ActivityLogsService],
})
class MockInfraModule {}

describe('Login tokens never expire, and POST /auth/refresh (#49)', () => {
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;

  const refresh = (token?: string) => {
    const req = request(app.getHttpServer()).post('/auth/refresh');
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const oldToken = (id: string, role: string, expiresIn: any = '7d') =>
    jwt.sign({ sub: id, identifier: users[id]?.phone || id, role }, { expiresIn });

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    users['admin-1'].password = await bcrypt.hash('Adm1n-pass', 4);
    // OtpService starts a cleanup setInterval that would keep Jest alive.
    const setIntervalSpy = jest.spyOn(global, 'setInterval').mockReturnValue(0 as any);
    const moduleRef = await Test.createTestingModule({ imports: [MockInfraModule, AuthModule] }).compile();
    setIntervalSpy.mockRestore();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  it.each([['customer', 'cust-1'], ['seller', 'seller-1']])('%s OTP login token has no exp claim', async (role, id) => {
    jest.spyOn(app.get(OtpService), 'verifyOtp').mockResolvedValueOnce({ user: users[id], phone: users[id].phone } as any);

    const res = await app.get(AuthService).verifyOtpAndLogin(users[id].phone, '123456', role);

    expect(jwt.verify(res.data.token)).toEqual({ sub: id, identifier: users[id].phone, role, iat: expect.any(Number) });
  });

  it.each(['customer', 'seller'])('%s register token has no exp claim', async (role) => {
    prisma.user.create.mockImplementationOnce(async ({ data }: any) => ({ id: 'new-1', ...data, shop: null }));

    const res = await app.get(AuthService).register({ role, name: 'AUTOTEST', shopName: 'AUTOTEST', phone: '9000000003', address: '1 Main Road' } as any);

    const payload = jwt.verify(res.data.token);
    expect(payload).toMatchObject({ sub: 'new-1', role });
    expect(payload.exp).toBeUndefined();
  });

  it('admin login token has no exp claim', async () => {
    const res = await app.get(AuthService).login({ email: 'admin@example.com', password: 'Adm1n-pass' } as any);
    expect(jwt.verify(res.data.token)).toEqual({ sub: 'admin-1', identifier: 'admin@example.com', role: 'admin', iat: expect.any(Number) });
  });

  it.each([
    ['customer', 'cust-1', '9000000001'],
    ['seller', 'seller-1', '9000000002'],
    ['admin', 'admin-1', 'admin@example.com'],
  ])('old 7-day %s token → new token without exp, same payload otherwise', async (role, id, identifier) => {
    const res = await refresh(oldToken(id, role));

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ success: true, message: 'Token refreshed successfully', data: { token: expect.any(String) } });
    expect(jwt.verify(res.body.data.token)).toEqual({ sub: id, identifier, role, iat: expect.any(Number) });
  });

  it('the new token works on a protected route', async () => {
    const { body } = await refresh(oldToken('cust-1', 'customer'));
    const me = await request(app.getHttpServer()).get('/auth/me').set('Authorization', `Bearer ${body.data.token}`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.id).toBe('cust-1');
  });

  it('the role comes from the account, not from the old token', async () => {
    const res = await refresh(oldToken('cust-1', 'admin'));
    expect(jwt.verify(res.body.data.token).role).toBe('customer');
  });

  it('a token without expiry can be refreshed too', async () => {
    const res = await refresh(jwt.sign({ sub: 'cust-1', identifier: '9000000001', role: 'customer' }));
    expect(res.status).toBe(201);
  });

  it.each([
    ['expired token', () => oldToken('cust-1', 'customer', -10)],
    ['deleted user', () => oldToken('deleted-1', 'customer')],
    ['wrong signature', () => new JwtService({ secret: 'other' }).sign({ sub: 'cust-1', role: 'customer' })],
    ['no token', () => undefined],
  ])('%s → 401', async (_label, token) => {
    const res = await refresh(token());
    expect(res.status).toBe(401);
    expect(res.body.data).toBeUndefined();
  });
});
