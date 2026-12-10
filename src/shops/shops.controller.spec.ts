import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ShopsController } from './shops.controller';
import { ShopsService } from './shops.service';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { UploadService } from '../upload/upload.service';

// HTTP-level tests: real controller, guards (AuthGuard('jwt') + AdminGuard), JwtStrategy
// and ShopsService. Only the database and side-effect services are mocked.
describe('ShopsController access control', () => {
  const SECRET = 'shops-spec-secret';
  let app: INestApplication;
  let prisma: any;
  const jwt = new JwtService({ secret: SECRET });

  const users: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin', password: 'x', shop: null },
    'owner-1': { id: 'owner-1', role: 'seller', password: 'x', shop: { id: 'shop-1' } },
    'seller-2': { id: 'seller-2', role: 'seller', password: 'x', shop: { id: 'shop-2' } },
    'cust-1': { id: 'cust-1', role: 'customer', password: 'x', shop: null },
  };
  const shopRow = { id: 'shop-1', name: 'Shop One', ownerId: 'owner-1', verified: false, city: 'Kochi' };

  const tokenFor = (userId: string) => `Bearer ${jwt.sign({ sub: userId, role: users[userId].role })}`;

  const originalSecret = process.env.JWT_SECRET;

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    prisma = {
      user: {
        findUnique: jest.fn(async ({ where }) => users[where.id] ?? null),
        update: jest.fn(async () => ({})),
        delete: jest.fn(async () => ({})),
        count: jest.fn(async () => 4),
      },
      shop: {
        findUnique: jest.fn(async ({ where }) => (where.id === 'shop-1' ? { ...shopRow, owner: null } : null)),
        findMany: jest.fn(async () => []),
        update: jest.fn(async ({ data }) => ({ ...shopRow, ...data })),
        create: jest.fn(async ({ data }) => ({ id: 'shop-new', ...data })),
        delete: jest.fn(async () => shopRow),
        count: jest.fn(async () => 1),
      },
      product: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []), deleteMany: jest.fn(async () => ({})) },
      lead: { count: jest.fn(async () => 0), deleteMany: jest.fn(async () => ({})) },
      wishlist: { deleteMany: jest.fn(async () => ({})) },
      shopSubscription: { deleteMany: jest.fn(async () => ({})) },
      shopSubscriptionQueue: { deleteMany: jest.fn(async () => ({})) },
      transaction: { deleteMany: jest.fn(async () => ({})) },
      banner: { deleteMany: jest.fn(async () => ({})) },
      follow: { deleteMany: jest.fn(async () => ({})) },
      activityLog: { deleteMany: jest.fn(async () => ({})) },
      networkInquiry: { deleteMany: jest.fn(async () => ({})) },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [ShopsController],
      providers: [
        ShopsService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
        { provide: ActivityLogsService, useValue: { log: jest.fn() } },
        { provide: SubscriptionsService, useValue: { assignPlanToShop: jest.fn() } },
        { provide: UploadService, useValue: { uploadBase64Image: jest.fn() } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalSecret;
    }
  });

  beforeEach(() => {
    prisma.shop.update.mockClear();
    prisma.shop.create.mockClear();
    prisma.shop.delete.mockClear();
  });

  describe('POST /shops/mine (seller or admin only)', () => {
    it('no token → 401', async () => {
      await request(app.getHttpServer()).post('/shops/mine').send({ name: 'X' }).expect(401);
    });

    it('customer → 403, no shop created or changed', async () => {
      const res = await request(app.getHttpServer())
        .post('/shops/mine')
        .set('Authorization', tokenFor('cust-1'))
        .send({ name: 'My Shop', city: 'Kochi' })
        .expect(403);
      expect(res.body.message).toBe('Only seller accounts can create or update a shop');
      expect(prisma.shop.create).not.toHaveBeenCalled();
      expect(prisma.shop.update).not.toHaveBeenCalled();
    });

    it.each(['owner-1', 'admin-1'])('%s → allowed', async (userId) => {
      const res = await request(app.getHttpServer())
        .post('/shops/mine')
        .set('Authorization', tokenFor(userId))
        .send({ name: 'My Shop', city: 'Kochi' });
      expect(res.status).toBeLessThan(300);
      expect(prisma.shop.create.mock.calls.length + prisma.shop.update.mock.calls.length).toBe(1);
    });
  });

  const adminOnly: Array<[string, (r: any) => any]> = [
    ['GET /shops/stats', (r) => r.get('/shops/stats')],
    ['GET /shops/pending', (r) => r.get('/shops/pending')],
    ['PATCH /shops/:id/verify', (r) => r.patch('/shops/shop-1/verify').send({ verified: true })],
    ['DELETE /shops/:id', (r) => r.delete('/shops/shop-1')],
  ];

  describe.each(adminOnly)('%s (admin only)', (_name, call) => {
    it('no token → 401', async () => {
      await call(request(app.getHttpServer())).expect(401);
    });

    it('forged token → 401', async () => {
      const forged = `Bearer ${new JwtService({ secret: 'wrong' }).sign({ sub: 'admin-1', role: 'admin' })}`;
      await call(request(app.getHttpServer())).set('Authorization', forged).expect(401);
    });

    it.each(['cust-1', 'owner-1'])('non-admin user %s → 403', async (userId) => {
      await call(request(app.getHttpServer())).set('Authorization', tokenFor(userId)).expect(403);
    });

    it('admin → allowed', async () => {
      const res = await call(request(app.getHttpServer())).set('Authorization', tokenFor('admin-1'));
      expect(res.status).toBeLessThan(300);
    });
  });

  it('DELETE as non-admin never deletes', async () => {
    await request(app.getHttpServer()).delete('/shops/shop-1').set('Authorization', tokenFor('owner-1')).expect(403);
    expect(prisma.shop.delete).not.toHaveBeenCalled();
  });

  describe('PUT /shops/:id (admin or own owner)', () => {
    it('no token → 401', async () => {
      await request(app.getHttpServer()).put('/shops/shop-1').send({ name: 'X' }).expect(401);
      expect(prisma.shop.update).not.toHaveBeenCalled();
    });

    it.each(['seller-2', 'cust-1'])('other user %s → 403', async (userId) => {
      await request(app.getHttpServer())
        .put('/shops/shop-1')
        .set('Authorization', tokenFor(userId))
        .send({ name: 'Hijacked' })
        .expect(403);
      expect(prisma.shop.update).not.toHaveBeenCalled();
    });

    it('own owner → can edit profile fields', async () => {
      await request(app.getHttpServer())
        .put('/shops/shop-1')
        .set('Authorization', tokenFor('owner-1'))
        .send({ name: 'Renamed', city: 'Thrissur', gstNumber: '32ABCDE1234F1Z5', latitude: 10.5, longitude: 76.2 })
        .expect(200);
      const { data } = prisma.shop.update.mock.calls[0][0];
      expect(data).toMatchObject({ name: 'Renamed', city: 'Thrissur', gstNumber: '32ABCDE1234F1Z5', latitude: 10.5, longitude: 76.2 });
    });

    it.each([
      ['verified', { verified: true }],
      ['isApproved', { isApproved: true }],
      ['verificationStatus', { verificationStatus: 'APPROVED' }],
      ['verificationMessage', { verificationMessage: 'ok' }],
      ['rating', { rating: 5 }],
      ['subscriptionPlanId', { subscriptionPlanId: 'plan-gold' }],
      ['subscriptionExpiresAt', { subscriptionExpiresAt: '2099-01-01' }],
      ['ownerId', { ownerId: 'seller-2' }],
      ['id', { id: 'shop-2' }],
    ])('own owner sending admin-only field %s → 400, nothing saved', async (_field, body) => {
      await request(app.getHttpServer())
        .put('/shops/shop-1')
        .set('Authorization', tokenFor('owner-1'))
        .send({ name: 'Renamed', ...body })
        .expect(400);
      expect(prisma.shop.update).not.toHaveBeenCalled();
    });

    it('own owner with a wrongly typed field → 400', async () => {
      await request(app.getHttpServer())
        .put('/shops/shop-1')
        .set('Authorization', tokenFor('owner-1'))
        .send({ latitude: 'not-a-number' })
        .expect(400);
      expect(prisma.shop.update).not.toHaveBeenCalled();
    });

    it('admin → full access (including admin-only fields)', async () => {
      await request(app.getHttpServer())
        .put('/shops/shop-1')
        .set('Authorization', tokenFor('admin-1'))
        .send({ name: 'Admin Edit', verified: true, isApproved: true, rating: 4.5, verificationMessage: 'Checked' })
        .expect(200);
      const { data } = prisma.shop.update.mock.calls[0][0];
      expect(data).toMatchObject({ name: 'Admin Edit', verified: true, isApproved: true, rating: 4.5, verificationMessage: 'Checked' });
    });
  });

  it('public read endpoints stay public', async () => {
    await request(app.getHttpServer()).get('/shops').expect(200);
    await request(app.getHttpServer()).get('/shops/verified').expect(200);
  });
});
