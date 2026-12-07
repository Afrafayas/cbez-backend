import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { WishlistController } from '../wishlist/wishlist.controller';
import { WishlistService } from '../wishlist/wishlist.service';
import { FollowsController } from '../follows/follows.controller';
import { FollowsService } from '../follows/follows.service';

// Wishlist and follows return the shop embedded in each item. Only the shop's owner and
// admins may see its KYC/subscription data and the owner's personal contact details.
describe('wishlist & follows: shop data by viewer (HTTP)', () => {
  const SECRET = 'user-lists-spec-secret';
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

  // A raw Prisma shop row, as wishlist/follows include it.
  const rawShop = () => ({
    id: 'shop-1',
    ownerId: 'owner-1',
    name: 'Shop One',
    city: 'Kochi',
    phone: '+919000000001',
    whatsapp: '919000000001',
    address: '12 MG Road',
    latitude: 9.93,
    longitude: 76.26,
    aadhaarNumber: '123412341234',
    panNumber: 'ABCDE1234F',
    gstNumber: '32ABCDE1234F1Z5',
    alternatePhone: '+919000000002',
  });
  const product = () => ({ id: 'p-1', name: 'iPhone', shopId: 'shop-1', shop: rawShop() });

  const wishlistService = {
    getUserWishlist: jest.fn(async () => ({
      success: true,
      data: { count: 1, items: [{ id: 'w-1', productId: 'p-1', product: product() }], products: [product()] },
    })),
    toggleWishlist: jest.fn(async () => ({ success: true, data: { wishlist: { id: 'w-1', product: product() } } })),
    addToWishlist: jest.fn(async () => ({ success: true, data: { wishlist: { id: 'w-1', product: product() } } })),
    removeFromWishlist: jest.fn(),
    getWishlistIds: jest.fn(),
  };
  const followsService = {
    getFollowedShops: jest.fn(async () => ({
      success: true,
      data: { shops: [rawShop()], follows: [{ id: 'f-1', shopId: 'shop-1', shop: rawShop() }] },
    })),
    followShop: jest.fn(async () => ({ success: true, data: { follow: { id: 'f-1', shop: rawShop() } } })),
    unfollowShop: jest.fn(),
    checkFollowStatus: jest.fn(),
    getShopFollowers: jest.fn(),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [WishlistController, FollowsController],
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) } } },
        { provide: WishlistService, useValue: wishlistService },
        { provide: FollowsService, useValue: followsService },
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

  const KYC = ['aadhaarNumber', 'panNumber', 'gstNumber', 'alternatePhone'];

  const endpoints: Array<[string, 'get' | 'post', string, (b: any) => any[]]> = [
    ['GET /wishlist', 'get', '/wishlist', (b) => [...b.data.products.map((p: any) => p.shop), ...b.data.items.map((i: any) => i.product.shop)]],
    ['POST /wishlist/toggle/:id', 'post', '/wishlist/toggle/p-1', (b) => [b.data.wishlist.product.shop]],
    ['POST /wishlist/:id', 'post', '/wishlist/p-1', (b) => [b.data.wishlist.product.shop]],
    ['GET /follows/my-shops', 'get', '/follows/my-shops', (b) => [...b.data.shops, ...b.data.follows.map((f: any) => f.shop)]],
    ['POST /follows/:shopId', 'post', '/follows/shop-1', (b) => [b.data.follow.shop]],
  ];

  describe.each(endpoints)('%s', (_name, method, url, shopsOf) => {
    it('no token → 401', async () => {
      await request(app.getHttpServer())[method](url).expect(401);
    });

    it.each(['cust-1', 'seller-2'])('%s (not the owner): contact details, no KYC', async (u) => {
      const res = await request(app.getHttpServer())[method](url).set(auth(u));
      expect(res.status).toBeLessThan(300);
      const shops = shopsOf(res.body);
      expect(shops.length).toBeGreaterThan(0);
      for (const shop of shops) {
        expect(shop).toMatchObject({ phone: '+919000000001', whatsapp: '919000000001', address: '12 MG Road' });
        for (const k of KYC) expect(shop).not.toHaveProperty(k);
      }
    });

    it.each(['owner-1', 'admin-1'])('%s: full shop data', async (u) => {
      const res = await request(app.getHttpServer())[method](url).set(auth(u));
      expect(res.status).toBeLessThan(300);
      for (const shop of shopsOf(res.body)) {
        expect(shop).toMatchObject({ aadhaarNumber: '123412341234', gstNumber: '32ABCDE1234F1Z5' });
      }
    });
  });
});
