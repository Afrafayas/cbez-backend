import { BadRequestException } from '@nestjs/common';
import { CategoriesService } from '../categories/categories.service';
import { ShopsService } from './shops.service';
import {
  SHOP_ALL_CATEGORIES,
  applyShopCategoryUpdate,
  isAllCategoriesName,
  normalizeShopCategory,
} from './shop-category';

// #28: "All Categories" as a shop's primary category. Prisma is mocked: nothing is written.
describe('normalizeShopCategory', () => {
  it('maps every spelling of "all" (and the old "All Tech Products") to "All Categories"', () => {
    for (const v of ['All Categories', 'all categories', ' ALL ', 'All', 'all  categories', 'All Tech Products', 'ALL TECH PRODUCTS']) {
      expect(normalizeShopCategory(v)).toBe(SHOP_ALL_CATEGORIES);
    }
  });

  it('keeps a real category name, trimmed', () => {
    expect(normalizeShopCategory('  Mobiles & Tablets ')).toBe('Mobiles & Tablets');
    expect(normalizeShopCategory('Laptops & Computers')).toBe('Laptops & Computers');
    expect(normalizeShopCategory('Alliance Phones')).toBe('Alliance Phones'); // starts with "All" but isn't "all"
  });

  it('returns undefined for missing or blank values', () => {
    expect(normalizeShopCategory(undefined)).toBeUndefined();
    expect(normalizeShopCategory(null)).toBeUndefined();
    expect(normalizeShopCategory('   ')).toBeUndefined();
  });

  it('rejects non-text and over-long values', () => {
    expect(() => normalizeShopCategory(5)).toThrow(BadRequestException);
    expect(() => normalizeShopCategory(['Mobiles'])).toThrow(BadRequestException);
    expect(() => normalizeShopCategory('x'.repeat(101))).toThrow(BadRequestException);
  });

  it('applyShopCategoryUpdate: normalizes when sent, requires a value, ignores when absent', () => {
    expect(applyShopCategoryUpdate({ category: 'all' })).toEqual({ category: SHOP_ALL_CATEGORIES });
    expect(applyShopCategoryUpdate({ city: 'Kochi' })).toEqual({ city: 'Kochi' });
    expect(() => applyShopCategoryUpdate({ category: '' })).toThrow('Primary category is required.');
    expect(() => applyShopCategoryUpdate({ category: null })).toThrow('Primary category is required.');
  });

  it('isAllCategoriesName', () => {
    expect(isAllCategoriesName('All Categories')).toBe(true);
    expect(isAllCategoriesName('Mobiles & Tablets')).toBe(false);
    expect(isAllCategoriesName(undefined)).toBe(false);
  });
});

describe('ShopsService with "All Categories"', () => {
  const existingShop = { id: 'shop-1', ownerId: 'owner-1', name: 'AUTOTEST Shop', category: 'Mobiles & Tablets', _count: { products: 0 } };
  let prisma: any;
  let service: ShopsService;

  beforeEach(() => {
    prisma = {
      shop: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(existingShop),
        update: jest.fn(async ({ data }) => ({ ...existingShop, ...data })),
        create: jest.fn(),
      },
      user: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn(async ({ data }) => ({ id: 'owner-1', ...data })) },
    };
    service = new ShopsService(prisma, { log: jest.fn() } as any, {} as any, { uploadBase64Image: jest.fn() } as any);
  });

  const lastWhere = () => prisma.shop.findMany.mock.calls.at(-1)[0].where;

  it('GET /shops?category=X also returns "All Categories" shops', async () => {
    await service.findAll({ category: 'Mobiles & Tablets' });
    expect(lastWhere().category).toEqual({ in: ['Mobiles & Tablets', SHOP_ALL_CATEGORIES] });
  });

  it('GET /shops?category=All Categories returns only those shops; no category = no filter', async () => {
    await service.findAll({ category: 'all categories' });
    expect(lastWhere().category).toBe(SHOP_ALL_CATEGORIES);
    await service.findAll({});
    expect(lastWhere()).not.toHaveProperty('category');
  });

  it('admin update saves "All Categories" (any spelling) and rejects a blank category', async () => {
    const admin = { id: 'admin-1', role: 'admin' };
    await service.update('shop-1', { category: 'ALL' }, admin);
    expect(prisma.shop.update.mock.calls.at(-1)[0].data.category).toBe(SHOP_ALL_CATEGORIES);

    await expect(service.update('shop-1', { category: '  ' }, admin)).rejects.toThrow('Primary category is required.');
    await service.update('shop-1', { name: 'Renamed' }, admin);
    expect(prisma.shop.update.mock.calls.at(-1)[0].data).not.toHaveProperty('category');
  });

  it('owner update and POST /shops/mine map the old "All Tech Products" to "All Categories"', async () => {
    const owner = { id: 'owner-1', role: 'seller' };
    await service.update('shop-1', { category: 'All Tech Products' }, owner);
    expect(prisma.shop.update.mock.calls.at(-1)[0].data.category).toBe(SHOP_ALL_CATEGORIES);

    await service.createOrUpdateForOwner('owner-1', { category: 'All Tech Products' } as any);
    expect(prisma.shop.update.mock.calls.at(-1)[0].data.category).toBe(SHOP_ALL_CATEGORIES);
  });

  it('a real category is kept as sent', async () => {
    await service.update('shop-1', { category: ' Laptops & Computers ' }, { id: 'admin-1', role: 'admin' });
    expect(prisma.shop.update.mock.calls.at(-1)[0].data.category).toBe('Laptops & Computers');
  });
});

describe('CategoriesService: "All Categories" is reserved', () => {
  const prisma: any = { category: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() } };
  const service = new CategoriesService(prisma, { uploadBase64Image: jest.fn() } as any);

  it('cannot create or rename a category to "All Categories"', async () => {
    await expect(service.create({ name: 'All Categories' } as any)).rejects.toThrow(BadRequestException);
    await expect(service.update('c-1', { name: 'all' } as any)).rejects.toThrow(BadRequestException);
    expect(prisma.category.create).not.toHaveBeenCalled();
    expect(prisma.category.update).not.toHaveBeenCalled();
  });
});
