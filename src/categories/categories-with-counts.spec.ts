import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../prisma/prisma.service';
import { UploadService } from '../upload/upload.service';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';

// #41: GET /categories/with-counts returns each category with the number of products customers
// can see (verified shop, stock > 0), counted in the database. GET /categories is unchanged.
describe('GET /categories/with-counts (#41)', () => {
  let app: INestApplication;

  const cat = (id: string, name: string) => ({ id, name, slug: name.toLowerCase(), image: null, specConfigJson: '[]' });
  const categories = [
    cat('c1', 'Accessories'),
    cat('c2', 'Smartphones & Mobiles'),
    cat('c3', 'Tablets'),
  ];
  const shops = [
    { id: 'shop-v', verified: true },
    { id: 'shop-u', verified: false },
  ];
  const products = [
    { category: 'Smartphones & Mobiles', stock: 3, shopId: 'shop-v' },
    { category: 'smartphones & mobiles', stock: 1, shopId: 'shop-v' }, // case differs: same category
    { category: 'Smartphones & Mobiles', stock: 0, shopId: 'shop-v' }, // out of stock
    { category: 'Smartphones & Mobiles', stock: 5, shopId: 'shop-u' }, // unverified shop
    { category: 'Accessories', stock: 2, shopId: 'shop-v' },
    { category: 'Tablets', stock: 0, shopId: 'shop-v' }, // only out of stock → 0
  ];

  // Fake Prisma groupBy: applies the where (stock > 0, shopId in) and counts per category string.
  const groupBy = jest.fn(async ({ where }: any) => {
    const map = new Map<string, number>();
    for (const p of products) {
      if (!(p.stock > where.stock.gt) || !where.shopId.in.includes(p.shopId)) continue;
      map.set(p.category, (map.get(p.category) || 0) + 1);
    }
    return Array.from(map, ([category, n]) => ({ category, _count: { _all: n } }));
  });
  const prisma = {
    category: {
      findMany: jest.fn(async () => categories),
      findFirst: jest.fn(async () => null),
    },
    shop: { findMany: jest.fn(async ({ where }: any) => shops.filter((s) => s.verified === where.verified)) },
    product: { groupBy, findMany: jest.fn(() => { throw new Error('must not load products'); }) },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CategoriesController],
      providers: [
        CategoriesService,
        { provide: PrismaService, useValue: prisma },
        { provide: UploadService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('counts only in-stock products from verified shops, per category (case-insensitive)', async () => {
    const res = await request(app.getHttpServer()).get('/categories/with-counts').expect(200);
    const counts = Object.fromEntries(res.body.data.categories.map((c: any) => [c.name, c.productCount]));
    expect(counts).toEqual({ Accessories: 1, 'Smartphones & Mobiles': 2, Tablets: 0 });
    expect(prisma.category.findFirst).not.toHaveBeenCalled(); // not routed to GET /categories/:id
  });

  it('keeps the normal category fields', async () => {
    const res = await request(app.getHttpServer()).get('/categories/with-counts').expect(200);
    expect(res.body.data.categories[0]).toMatchObject({ id: 'c1', name: 'Accessories', slug: 'accessories' });
    expect(res.body.data.categories[0]).toHaveProperty('specConfig');
  });

  it('counts in the database (groupBy), never by loading products', async () => {
    groupBy.mockClear();
    await request(app.getHttpServer()).get('/categories/with-counts').expect(200);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0].where).toEqual({ stock: { gt: 0 }, shopId: { in: ['shop-v'] } });
  });

  it('GET /categories is unchanged (no productCount)', async () => {
    const res = await request(app.getHttpServer()).get('/categories').expect(200);
    expect(res.body.data.categories[0]).not.toHaveProperty('productCount');
  });
});
