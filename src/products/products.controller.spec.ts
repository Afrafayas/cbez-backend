import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { UploadService } from '../upload/upload.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

// HTTP-level tests for product writes: real controller, guards, JwtStrategy and
// ProductsService. Only the database and side-effect services are mocked.
describe('ProductsController write access control', () => {
  const SECRET = 'products-spec-secret';
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;
  let prisma: any;

  const shops: Record<string, any> = {
    'shop-1': { id: 'shop-1', ownerId: 'owner-1', verified: true, name: 'Shop One' },
    'shop-2': { id: 'shop-2', ownerId: 'seller-2', verified: true, name: 'Shop Two' },
  };
  const users: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin', shop: null },
    'owner-1': { id: 'owner-1', role: 'seller', shop: shops['shop-1'] },
    'seller-2': { id: 'seller-2', role: 'seller', shop: shops['shop-2'] },
    'cust-1': { id: 'cust-1', role: 'customer', shop: null },
  };
  const productRow = () => ({
    id: 'p-1',
    name: 'iPhone',
    brand: 'Apple',
    category: 'Mobiles',
    price: 100,
    stock: 1,
    shopId: 'shop-1',
    shop: shops['shop-1'],
    specsJson: '{}',
    imagesJson: '[]',
  });

  const auth = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ sub: id, role: users[id].role })}` });
  const forged = { Authorization: `Bearer ${new JwtService({ secret: 'wrong' }).sign({ sub: 'admin-1', role: 'admin' })}` };

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    prisma = {
      user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) },
      shop: {
        findUnique: jest.fn(async ({ where }) =>
          where.id ? shops[where.id] ?? null : Object.values(shops).find((s) => s.ownerId === where.ownerId) ?? null,
        ),
        findFirst: jest.fn(async () => shops['shop-1']),
      },
      category: { findFirst: jest.fn(async () => null) },
      product: {
        findUnique: jest.fn(async ({ where }) => (where.id === 'p-1' ? productRow() : null)),
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }) => ({ ...productRow(), ...data, shop: shops[data.shopId] })),
        update: jest.fn(async ({ data }) => ({ ...productRow(), ...data })),
        delete: jest.fn(async () => productRow()),
      },
      wishlist: { deleteMany: jest.fn(async () => ({})) },
      lead: { deleteMany: jest.fn(async () => ({})) },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [ProductsController],
      providers: [
        ProductsService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
        { provide: ActivityLogsService, useValue: { log: jest.fn(async () => ({})) } },
        { provide: SubscriptionsService, useValue: { checkProductLimit: jest.fn(async () => true) } },
        { provide: UploadService, useValue: { uploadBase64Image: jest.fn(async (x: string) => x) } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  beforeEach(() => {
    prisma.product.create.mockClear();
    prisma.product.update.mockClear();
    prisma.product.delete.mockClear();
  });

  const http = () => request(app.getHttpServer());

  describe('DELETE /products/:id (shop owner or admin)', () => {
    it('no token → 401, nothing deleted', async () => {
      await http().delete('/products/p-1').expect(401);
      expect(prisma.product.delete).not.toHaveBeenCalled();
    });

    it('forged token → 401, nothing deleted', async () => {
      await http().delete('/products/p-1').set(forged).expect(401);
      expect(prisma.product.delete).not.toHaveBeenCalled();
    });

    it.each(['seller-2', 'cust-1'])('other user %s → 403, nothing deleted', async (u) => {
      await http().delete('/products/p-1').set(auth(u)).expect(403);
      expect(prisma.product.delete).not.toHaveBeenCalled();
    });

    it.each(['owner-1', 'admin-1'])('%s → deletes', async (u) => {
      await http().delete('/products/p-1').set(auth(u)).expect(200);
      expect(prisma.product.delete).toHaveBeenCalledWith({ where: { id: 'p-1' } });
    });
  });

  describe('PUT /products/:id (shop owner or admin)', () => {
    it('no token → 401', async () => {
      await http().put('/products/p-1').send({ name: 'X' }).expect(401);
      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it.each(['seller-2', 'cust-1'])('other user %s → 403', async (u) => {
      await http().put('/products/p-1').set(auth(u)).send({ name: 'Hijack' }).expect(403);
      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it('owner → updates, but cannot move the product to another shop', async () => {
      await http().put('/products/p-1').set(auth('owner-1')).send({ name: 'Renamed', shopId: 'shop-2' }).expect(200);
      const { data } = prisma.product.update.mock.calls[0][0];
      expect(data.name).toBe('Renamed');
      expect(data.shopId).toBeUndefined();
    });

    it('admin → updates, including shopId', async () => {
      await http().put('/products/p-1').set(auth('admin-1')).send({ name: 'A', shopId: 'shop-2' }).expect(200);
      const { data } = prisma.product.update.mock.calls[0][0];
      expect(data).toMatchObject({ name: 'A', shopId: 'shop-2' });
    });
  });

  describe('GET /products search: shop address matches for everyone (#36)', () => {
    const addressClause = { shop: { is: { address: { contains: 'MG', mode: 'insensitive' } } } };
    const searchedOrs = () => prisma.product.findMany.mock.calls.at(-1)[0].where.AND[0].OR;

    // One product whose shop is in Kochi, at "12 MG Road".
    const listedRow = () => ({ ...productRow(), shop: { ...shops['shop-1'], city: 'Kochi', address: '12 MG Road' } });

    beforeEach(() => {
      prisma.product.findMany.mockReset();
      prisma.product.findMany.mockImplementation(async () => [listedRow()]);
    });
    afterAll(() => prisma.product.findMany.mockImplementation(async () => []));

    it('guest: text search matches shop address and city', async () => {
      await http().get('/products?search=MG').expect(200);
      expect(searchedOrs()).toContainEqual(addressClause);
      expect(searchedOrs()).toContainEqual({ shop: { is: { city: { contains: 'MG', mode: 'insensitive' } } } });
    });

    it('invalid token: treated as guest (200), address still matched', async () => {
      await http().get('/products?search=MG').set(forged).expect(200);
      expect(searchedOrs()).toContainEqual(addressClause);
    });

    it.each(['cust-1', 'seller-2', 'owner-1', 'admin-1'])('logged-in %s: text search matches shop address', async (u) => {
      await http().get('/products?search=MG').set(auth(u)).expect(200);
      expect(searchedOrs()).toContainEqual(addressClause);
    });

    it('guest: locationSearch matches city and address', async () => {
      const byCity = await http().get('/products?locationSearch=kochi').expect(200);
      expect(byCity.body.data.products).toHaveLength(1);
      const byAddress = await http().get('/products?locationSearch=mg%20road').expect(200);
      expect(byAddress.body.data.products).toHaveLength(1);
    });

    it('logged-in: locationSearch also matches address', async () => {
      const res = await http().get('/products?locationSearch=mg%20road').set(auth('cust-1')).expect(200);
      expect(res.body.data.products).toHaveLength(1);
    });
  });

  describe('POST /products (verified seller or admin)', () => {
    const body = { name: 'Phone', brand: 'B', category: 'Mobiles', description: 'D', price: 10, stock: 1 };

    it('no token → 401', async () => {
      await http().post('/products').send(body).expect(401);
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('customer → 403', async () => {
      await http().post('/products').set(auth('cust-1')).send(body).expect(403);
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('seller → always created in their own shop, even if another shopId is sent', async () => {
      await http().post('/products').set(auth('seller-2')).send({ ...body, shopId: 'shop-1' }).expect(201);
      expect(prisma.product.create.mock.calls[0][0].data.shopId).toBe('shop-2');
    });

    it('admin → can create in a chosen shop', async () => {
      await http().post('/products').set(auth('admin-1')).send({ ...body, shopId: 'shop-2' }).expect(201);
      expect(prisma.product.create.mock.calls[0][0].data.shopId).toBe('shop-2');
    });
  });

  // #46: optional Charging Cycle (specs['Charging Cycle']) must be a whole number >= 0.
  describe('Charging Cycle (#46)', () => {
    const apple = { name: 'iPhone 15', brand: 'Apple', category: 'Smartphones & Mobiles', description: 'D', price: 10, stock: 1 };
    const savedSpecs = (call: any) => JSON.parse(call[0].data.specsJson);

    it.each([['245'], [245], ['0']])('create with %p → saved', async (value) => {
      await http().post('/products').set(auth('owner-1')).send({ ...apple, specs: { 'Charging Cycle': value } }).expect(201);
      expect(String(savedSpecs(prisma.product.create.mock.calls[0])['Charging Cycle'])).toBe(String(value));
    });

    it.each([['-1'], ['2.5'], ['abc'], [-3], [1.5]])('create with %p → 400, nothing saved', async (value) => {
      await http().post('/products').set(auth('owner-1')).send({ ...apple, specs: { 'Charging Cycle': value } }).expect(400);
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('create without it (or empty) → still fine', async () => {
      await http().post('/products').set(auth('owner-1')).send(apple).expect(201);
      await http().post('/products').set(auth('owner-1')).send({ ...apple, specs: { 'Charging Cycle': '' } }).expect(201);
    });

    it('update: valid saved, invalid → 400', async () => {
      await http().put('/products/p-1').set(auth('owner-1')).send({ specs: { 'Charging Cycle': '300' } }).expect(200);
      expect(savedSpecs(prisma.product.update.mock.calls[0])['Charging Cycle']).toBe('300');
      prisma.product.update.mockClear();
      await http().put('/products/p-1').set(auth('admin-1')).send({ specs: { 'Charging Cycle': '-5' } }).expect(400);
      expect(prisma.product.update).not.toHaveBeenCalled();
    });
  });
});
