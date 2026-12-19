import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { ProductsController } from '../products/products.controller';
import { ProductsService } from '../products/products.service';
import { ShopsController } from './shops.controller';
import { ShopsService } from './shops.service';
import { getShopAccessLevel, redactShopForViewer } from './shop-visibility';

const CONTACT = ['phone', 'whatsapp', 'address', 'latitude', 'longitude', 'lat', 'lng'];
const PRIVATE = [
  'aadhaarNumber',
  'panNumber',
  'gstNumber',
  'alternatePhone',
  'subscription',
  'subscriptionPlanId',
  'queuedSubscriptions',
  'subscriptionUsage',
  'profileCompletion',
];

const fullShop = () => ({
  id: 'shop-1',
  ownerId: 'owner-1',
  name: 'Shop One',
  city: 'Kochi',
  district: 'Ernakulam',
  verified: true,
  rating: 4.5,
  phone: '+919000000001',
  whatsapp: '919000000001',
  address: '12 MG Road',
  latitude: 9.93,
  longitude: 76.26,
  lat: 9.93,
  lng: 76.26,
  aadhaarNumber: '123412341234',
  panNumber: 'ABCDE1234F',
  gstNumber: '32ABCDE1234F1Z5',
  alternatePhone: '+919000000002',
  distanceKm: 3.6,
  subscription: { planId: 'plan-1', status: 'ACTIVE' },
  subscriptionPlanId: 'plan-1',
  queuedSubscriptions: [],
  subscriptionUsage: { productLimit: 10, currentProducts: 3 },
  profileCompletion: { completionPercentage: 80, missingFields: ['GST Number'] },
  owner: { id: 'owner-1', name: 'Owner', email: 'owner@example.com', phone: '+919000000003', role: 'seller', latitude: 9.9, longitude: 76.2 },
});

describe('getShopAccessLevel / redactShopForViewer', () => {
  it.each([
    [null, 'public'],
    [{ id: 'cust-1', role: 'customer' }, 'contact'],
    [{ id: 'seller-2', role: 'seller' }, 'contact'],
    [{ id: 'owner-1', role: 'seller' }, 'full'],
    [{ id: 'admin-1', role: 'admin' }, 'full'],
    [{ id: 'admin-2', role: 'super_admin' }, 'full'],
  ])('viewer %j → %s', (viewer, level) => {
    expect(getShopAccessLevel(viewer as any, 'owner-1')).toBe(level);
  });

  it('guest (#36): contact details and exact distance yes; KYC and owner contact no', () => {
    const out: any = redactShopForViewer(fullShop(), null);
    const full: any = fullShop();
    for (const k of CONTACT) expect(out[k]).toEqual(full[k]);
    for (const k of PRIVATE) expect(out).not.toHaveProperty(k);
    expect(out.owner).toEqual({ id: 'owner-1', name: 'Owner', role: 'seller' });
    expect(out.distanceKm).toBe(3.6);
    expect(out).toMatchObject({ id: 'shop-1', ownerId: 'owner-1', name: 'Shop One', city: 'Kochi', verified: true });
  });

  it('guest and other logged-in user get the same fields', () => {
    expect(redactShopForViewer(fullShop(), null)).toEqual(redactShopForViewer(fullShop(), { id: 'cust-1', role: 'customer' }));
  });

  it('other logged-in user: contact yes, KYC and owner contact no', () => {
    const out: any = redactShopForViewer(fullShop(), { id: 'cust-1', role: 'customer' });
    expect(out).toMatchObject({ phone: '+919000000001', whatsapp: '919000000001', address: '12 MG Road', latitude: 9.93, longitude: 76.26 });
    for (const k of PRIVATE) expect(out).not.toHaveProperty(k);
    expect(out.owner).toEqual({ id: 'owner-1', name: 'Owner', role: 'seller' });
    expect(out.distanceKm).toBe(3.6);
  });

  it('owner and admin: unchanged', () => {
    expect(redactShopForViewer(fullShop(), { id: 'owner-1', role: 'seller' })).toEqual(fullShop());
    expect(redactShopForViewer(fullShop(), { id: 'admin-1', role: 'admin' })).toEqual(fullShop());
  });

  it('does not mutate the input', () => {
    const shop = fullShop();
    redactShopForViewer(shop, null);
    expect(shop).toEqual(fullShop());
  });
});

describe('public product & shop GET endpoints (HTTP)', () => {
  const SECRET = 'visibility-spec-secret';
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;

  const users: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin' },
    'owner-1': { id: 'owner-1', role: 'seller' },
    'seller-2': { id: 'seller-2', role: 'seller' },
    'cust-1': { id: 'cust-1', role: 'customer' },
  };
  const auth = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ sub: id, role: users[id].role })}` });

  const product = () => ({ id: 'p-1', name: 'iPhone', shopId: 'shop-1', distanceKm: 3.6, shop: fullShop() });
  const productsService = {
    findAll: jest.fn(async () => ({ success: true, data: { products: [product()], total: 1, page: 1, limit: 1, totalPages: 1 } })),
    findOne: jest.fn(async () => ({ success: true, data: { product: product() } })),
    findByCategory: jest.fn(async () => ({ success: true, data: { products: [product()] } })),
    findByBrand: jest.fn(async () => ({ success: true, data: { products: [product()] } })),
    findByShop: jest.fn(async () => ({ success: true, data: { products: [product()] } })),
  };
  const shopsService = {
    findAll: jest.fn(async () => ({ success: true, data: { shops: [fullShop()] } })),
    findVerified: jest.fn(async () => ({ success: true, data: { shops: [fullShop()] } })),
    findOne: jest.fn(async () => ({ success: true, data: { shop: fullShop() } })),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [ProductsController, ShopsController],
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) } } },
        { provide: ProductsService, useValue: productsService },
        { provide: ShopsService, useValue: shopsService },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  // Each endpoint and how to get the shop objects out of its response.
  const endpoints: Array<[string, (body: any) => any[]]> = [
    ['/products', (b) => b.data.products.map((p: any) => p.shop)],
    ['/products/p-1', (b) => [b.data.product.shop]],
    ['/products/category/Mobiles', (b) => b.data.products.map((p: any) => p.shop)],
    ['/products/brand/Apple', (b) => b.data.products.map((p: any) => p.shop)],
    ['/products/shop/shop-1', (b) => b.data.products.map((p: any) => p.shop)],
    ['/shops', (b) => b.data.shops],
    ['/shops/verified', (b) => b.data.shops],
    ['/shops/shop-1', (b) => [b.data.shop]],
  ];

  describe.each(endpoints)('GET %s', (url, shopsOf) => {
    it('guest (#36): 200, contact details yes, no KYC or owner contact', async () => {
      const res = await request(app.getHttpServer()).get(url).expect(200);
      for (const shop of shopsOf(res.body)) {
        expect(shop).toMatchObject({ phone: '+919000000001', whatsapp: '919000000001', address: '12 MG Road', latitude: 9.93, longitude: 76.26 });
        for (const k of PRIVATE) expect(shop).not.toHaveProperty(k);
        expect(shop.owner).not.toHaveProperty('email');
        expect(shop.owner).not.toHaveProperty('phone');
        expect(shop.name).toBe('Shop One');
      }
    });

    it('invalid token: treated as guest (200, not 401, no KYC)', async () => {
      const forged = new JwtService({ secret: 'wrong' }).sign({ sub: 'admin-1', role: 'admin' });
      const res = await request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${forged}`).expect(200);
      for (const shop of shopsOf(res.body)) {
        expect(shop.phone).toBe('+919000000001');
        for (const k of PRIVATE) expect(shop).not.toHaveProperty(k);
        expect(shop.owner).not.toHaveProperty('email');
      }
    });

    it.each(['cust-1', 'seller-2'])('logged-in %s: contact details, but no KYC or owner contact', async (userId) => {
      const res = await request(app.getHttpServer()).get(url).set(auth(userId)).expect(200);
      for (const shop of shopsOf(res.body)) {
        expect(shop).toMatchObject({ phone: '+919000000001', whatsapp: '919000000001', address: '12 MG Road', latitude: 9.93 });
        for (const k of PRIVATE) expect(shop).not.toHaveProperty(k);
        expect(shop.owner).not.toHaveProperty('email');
        expect(shop.owner).not.toHaveProperty('phone');
      }
    });

    it.each(['owner-1', 'admin-1'])('%s: everything', async (userId) => {
      const res = await request(app.getHttpServer()).get(url).set(auth(userId)).expect(200);
      for (const shop of shopsOf(res.body)) {
        expect(shop).toMatchObject({ phone: '+919000000001', aadhaarNumber: '123412341234', panNumber: 'ABCDE1234F' });
        expect(shop.owner.email).toBe('owner@example.com');
      }
    });
  });

  it('exact distanceKm for guests and logged-in users (#36)', async () => {
    const guest = await request(app.getHttpServer()).get('/products').expect(200);
    expect(guest.body.data.products[0].distanceKm).toBe(3.6);
    expect(guest.body.data.products[0].shop.distanceKm).toBe(3.6);

    const cust = await request(app.getHttpServer()).get('/products').set(auth('cust-1')).expect(200);
    expect(cust.body.data.products[0].distanceKm).toBe(3.6);
  });

  it('product search matches shop address for guests too (#36)', async () => {
    await request(app.getHttpServer()).get('/products?search=MG').expect(200);
    expect(productsService.findAll).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'MG', includeAddressInSearch: true }));
  });

  it('pagination fields are passed through unchanged', async () => {
    const res = await request(app.getHttpServer()).get('/products').expect(200);
    expect(res.body.data).toMatchObject({ total: 1, page: 1, limit: 1, totalPages: 1 });
  });
});
