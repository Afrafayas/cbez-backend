import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsController } from './activity-logs.controller';
import { ActivityLogsService } from './activity-logs.service';

// Bug #38: a seller sees only their own shop's customer logs; admins see all;
// customers see only their own. seller/customers takes the shop from the verified JWT.
describe('activity logs: scoped by the caller (HTTP)', () => {
  const SECRET = 'activity-logs-scope-spec-secret';
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;

  const SHOP_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const SHOP_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const PA1 = 'a1a1a1a1a1a1a1a1a1a1a1a1';
  const PB1 = 'b1b1b1b1b1b1b1b1b1b1b1b1';
  const SELLER_A = 'a0a0a0a0a0a0a0a0a0a0a0a0';
  const SELLER_B = 'b0b0b0b0b0b0b0b0b0b0b0b0';
  const ADMIN = 'adadadadadadadadadadadad';
  const CUST = 'c1c1c1c1c1c1c1c1c1c1c1c1';
  const CUST2 = 'c2c2c2c2c2c2c2c2c2c2c2c2';

  // Shop names and product names overlap on purpose: "Mobile" ⊂ "Mobile World", "iPhone 15" ⊂ "iPhone 15 Pro".
  const shops: any[] = [
    { id: SHOP_A, ownerId: SELLER_A, name: 'Mobile', verified: true, ownerName: 'A', city: 'Kochi', subscription: null,
      products: [{ id: PA1, name: 'iPhone 15', price: 1, category: 'Phones', brand: 'Apple', imagesJson: '[]', shopId: SHOP_A }] },
    { id: SHOP_B, ownerId: SELLER_B, name: 'Mobile World', verified: true, ownerName: 'B', city: 'Kochi', subscription: null,
      products: [{ id: PB1, name: 'iPhone 15 Pro', price: 1, category: 'Phones', brand: 'Apple', imagesJson: '[]', shopId: SHOP_B }] },
  ];
  const users: Record<string, any> = {
    [SELLER_A]: { id: SELLER_A, name: 'Seller A', role: 'seller', shop: shops[0] },
    [SELLER_B]: { id: SELLER_B, name: 'Seller B', role: 'seller', shop: shops[1] },
    [ADMIN]: { id: ADMIN, name: 'Admin', role: 'admin', shop: null },
    [CUST]: { id: CUST, name: 'Ravi', phone: '9000000001', role: 'customer', shop: null },
    [CUST2]: { id: CUST2, name: 'Anu', phone: '9000000002', role: 'customer', shop: null },
  };
  const at = (min: number) => new Date(Date.UTC(2026, 11, 19, 10, min));
  const logs: any[] = [
    { id: 'L1', userId: CUST, action: 'WHATSAPP_CLICK', createdAt: at(1),
      details: 'WhatsApp clicked for product: "iPhone 15 Pro" (Shop: "Mobile World"). Customer: Ravi (9000000001)' },
    { id: 'L2', userId: CUST, action: 'PRODUCT_CLICK', createdAt: at(2),
      details: `Clicked on product "iPhone 15 Pro" (ID: ${PB1}, Price: ₹1) listed by "Mobile World"` },
    { id: 'L3', userId: CUST, action: 'LOCATION_CLICK', createdAt: at(3),
      details: 'Location & Directions clicked for shop: "Mobile World" (Address: x, City: Kochi). Customer: Ravi (9000000001)' },
    { id: 'L4', userId: CUST, action: 'PRODUCT_CLICK', createdAt: at(4),
      details: `Clicked on product "iPhone 15" (ID: ${PA1}, Price: ₹1) listed by "Mobile"` },
    { id: 'L5', userId: CUST2, action: 'WHATSAPP_CLICK', createdAt: at(5),
      details: `WhatsApp clicked for product: "iPhone 15" (Shop: "Mobile", Shop ID: ${SHOP_A}). Customer: Anu (9000000002)` },
    { id: 'L6', userId: CUST, action: 'LOCATION_CLICK', createdAt: at(6),
      details: 'Location & Directions clicked for shop: "Mobile" (Address: y, City: Kochi). Customer: Ravi (9000000001)' },
    { id: 'L7', userId: CUST, action: 'WISHLIST', createdAt: at(0),
      details: 'Added product "Old Phone" listed by "Unknown Seller Shop" to Wishlist' },
  ].map((l) => ({ ...l, ipAddress: null, userAgent: null, user: users[l.userId] }));
  const leads: any[] = [
    { id: 'leadA', shopId: SHOP_A, productId: PA1, productName: 'iPhone 15', customerName: 'Manu', customerPhone: '9555555551', contactType: 'call', createdAt: at(7) },
    { id: 'leadB', shopId: SHOP_B, productId: PB1, productName: 'iPhone 15 Pro', customerName: 'Sam', customerPhone: '9555555552', contactType: 'call', createdAt: at(8) },
  ];

  const matchShopId = (shopId: any, id: string) => (typeof shopId === 'object' ? shopId.in.includes(id) : shopId === id);
  const prisma = {
    user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) },
    shop: {
      findUnique: jest.fn(async ({ where }) =>
        shops.find((s) => (where.id ? s.id === where.id : s.ownerId === where.ownerId)) ?? null),
      findMany: jest.fn(async ({ where }) => shops.filter((s) => s.ownerId === where.ownerId)),
    },
    product: { findMany: jest.fn(async () => []) },
    activityLog: {
      findMany: jest.fn(async ({ where } = {} as any) =>
        logs.filter((l) => (!where?.userId || l.userId === where.userId) && (!where?.action || where.action.in.includes(l.action)))),
    },
    lead: { findMany: jest.fn(async ({ where }) => leads.filter((l) => matchShopId(where.shopId, l.shopId))) },
  };

  const auth = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ sub: id, role: users[id].role })}` });
  const ids = (body: any) => body.data.logs.map((l: any) => l.id).sort();
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [ActivityLogsController],
      providers: [JwtStrategy, ActivityLogsService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  describe('GET /activity-logs/seller/customers', () => {
    it('seller A gets only Shop A logs and leads', async () => {
      const res = await request(server()).get('/activity-logs/seller/customers').set(auth(SELLER_A)).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L5', 'L6', 'leadA']);
      expect(res.body.data.shop.id).toBe(SHOP_A);
    });

    it('seller B gets only Shop B logs and leads', async () => {
      const res = await request(server()).get('/activity-logs/seller/customers').set(auth(SELLER_B)).expect(200);
      expect(ids(res.body)).toEqual(['L1', 'L2', 'L3', 'leadB']);
    });

    it('seller A passing their own shopId still works', async () => {
      const res = await request(server()).get(`/activity-logs/seller/customers?shopId=${SHOP_A}`).set(auth(SELLER_A)).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L5', 'L6', 'leadA']);
    });

    it("seller A passing Shop B's shopId still gets only Shop A (shopId ignored)", async () => {
      const res = await request(server()).get(`/activity-logs/seller/customers?shopId=${SHOP_B}`).set(auth(SELLER_A)).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L5', 'L6', 'leadA']);
      expect(res.body.data.shop.id).toBe(SHOP_A);
    });

    it('admin can pick any shop by shopId', async () => {
      const res = await request(server()).get(`/activity-logs/seller/customers?shopId=${SHOP_B}`).set(auth(ADMIN)).expect(200);
      expect(ids(res.body)).toEqual(['L1', 'L2', 'L3', 'leadB']);
    });

    it('customer gets 403, no token gets 401', async () => {
      await request(server()).get('/activity-logs/seller/customers').set(auth(CUST)).expect(403);
      await request(server()).get('/activity-logs/seller/customers').expect(401);
    });
  });

  // These two routes keep their old auth for now (token optional, unverified decode, query-ID
  // fallbacks) for the mobile app; requiring a verified token is bug #39. Sellers are still
  // scoped by exact matching.
  describe('GET /activity-logs', () => {
    it('admin sees all logs', async () => {
      const res = await request(server()).get('/activity-logs').set(auth(ADMIN)).expect(200);
      expect(ids(res.body)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']);
    });

    it('seller A sees only Shop A logs and leads', async () => {
      const res = await request(server()).get('/activity-logs').set(auth(SELLER_A)).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L5', 'L6', 'leadA']);
    });

    it('seller B sees only Shop B logs and leads', async () => {
      const res = await request(server()).get('/activity-logs').set(auth(SELLER_B)).expect(200);
      expect(ids(res.body)).toEqual(['L1', 'L2', 'L3', 'leadB']);
    });

    it('a customer sees only their own logs', async () => {
      const res = await request(server()).get('/activity-logs').set(auth(CUST2)).expect(200);
      expect(ids(res.body)).toEqual(['L5']);
    });

    it('no token: 401 (unchanged)', async () => {
      await request(server()).get('/activity-logs').expect(401);
    });

    it('no token with ?sellerId (old fallback, kept until #39): still only that seller\'s shop', async () => {
      const res = await request(server()).get(`/activity-logs?sellerId=${SELLER_A}`).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L5', 'L6', 'leadA']);
    });

    it('does not relabel an unknown shop as "Kochi Gadgets World"', async () => {
      const res = await request(server()).get('/activity-logs').set(auth(ADMIN)).expect(200);
      const l7 = res.body.data.logs.find((l: any) => l.id === 'L7');
      expect(l7.details).toContain('"Unknown Seller Shop"');
      expect(JSON.stringify(res.body)).not.toContain('Kochi Gadgets World');
    });
  });

  describe('GET /activity-logs/user/:userId', () => {
    it('admin sees all of the user\'s logs', async () => {
      const res = await request(server()).get(`/activity-logs/user/${CUST}`).set(auth(ADMIN)).expect(200);
      expect(ids(res.body)).toEqual(['L1', 'L2', 'L3', 'L4', 'L6', 'L7']);
    });

    it("seller A sees only the user's logs about Shop A", async () => {
      const res = await request(server()).get(`/activity-logs/user/${CUST}`).set(auth(SELLER_A)).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L6']);
    });

    it("seller B sees only the user's logs about Shop B", async () => {
      const res = await request(server()).get(`/activity-logs/user/${CUST}`).set(auth(SELLER_B)).expect(200);
      expect(ids(res.body)).toEqual(['L1', 'L2', 'L3']);
    });

    it('?currentUserId=<seller> without a token (old fallback, kept until #39): still strictly scoped', async () => {
      const res = await request(server()).get(`/activity-logs/user/${CUST}?currentUserId=${SELLER_A}`).expect(200);
      expect(ids(res.body)).toEqual(['L4', 'L6']);
    });
  });
});
