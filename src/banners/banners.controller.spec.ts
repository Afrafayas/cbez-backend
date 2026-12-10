import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { BannersController } from './banners.controller';
import { BannersService } from './banners.service';

describe('GET /banners/active: shop contact by viewer (HTTP)', () => {
  const SECRET = 'banners-spec-secret';
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;

  const users: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin' },
    'owner-1': { id: 'owner-1', role: 'seller' },
    'cust-1': { id: 'cust-1', role: 'customer' },
  };
  const auth = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ sub: id, role: users[id].role })}` });

  // Same shape as BannersService.findActivePublic (shop select: id, name, phone, whatsapp, city, district, profileImage).
  const banners = () => [
    {
      id: 'b-1',
      title: 'Sale',
      type: 'ads',
      shopId: 'shop-1',
      shop: { id: 'shop-1', name: 'Shop One', phone: '+919000000001', whatsapp: '919000000001', city: 'Kochi', district: 'Ernakulam', profileImage: null },
    },
    { id: 'b-2', title: 'Platform banner', type: 'banner', shopId: null, shop: null },
  ];
  const bannersService = { findActivePublic: jest.fn(async () => ({ success: true, count: 2, data: banners() })) };

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [BannersController],
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) } } },
        { provide: BannersService, useValue: bannersService },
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

  const http = () => request(app.getHttpServer());

  it('guest: 200, no phone/WhatsApp, still name and city; banners without a shop unchanged', async () => {
    const res = await http().get('/banners/active?type=ads').expect(200);
    expect(bannersService.findActivePublic).toHaveBeenLastCalledWith('ads');
    expect(res.body.count).toBe(2);
    const [withShop, noShop] = res.body.data;
    expect(withShop.shop).not.toHaveProperty('phone');
    expect(withShop.shop).not.toHaveProperty('whatsapp');
    expect(withShop.shop).toMatchObject({ id: 'shop-1', name: 'Shop One', city: 'Kochi' });
    expect(noShop).toEqual(banners()[1]);
  });

  it('invalid token: treated as guest (200, not 401)', async () => {
    const forged = new JwtService({ secret: 'wrong' }).sign({ sub: 'admin-1', role: 'admin' });
    const res = await http().get('/banners/active').set('Authorization', `Bearer ${forged}`).expect(200);
    expect(res.body.data[0].shop).not.toHaveProperty('phone');
  });

  it.each(['cust-1', 'owner-1', 'admin-1'])('logged-in %s: phone and WhatsApp included', async (u) => {
    const res = await http().get('/banners/active').set(auth(u)).expect(200);
    expect(res.body.data[0].shop).toMatchObject({ phone: '+919000000001', whatsapp: '919000000001' });
  });
});
