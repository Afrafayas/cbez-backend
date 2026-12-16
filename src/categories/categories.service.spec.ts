import { NotFoundException } from '@nestjs/common';
import { CategoriesService, categoryLookupWhere, isObjectId } from './categories.service';

/**
 * #29: a slug like "smartphones" reached a Prisma `id` filter and MongoDB answered
 * "Malformed ObjectID" (500). The fake Prisma below throws the same way for any non-ObjectId id.
 */
describe('CategoriesService: id or slug, never a malformed ObjectId (#29)', () => {
  const smartphones = { id: '6a9fdc9ce5ca3b8222d26ec0', name: 'Smartphones & Mobiles', slug: 'smartphones', image: null, specConfigJson: '[]' };
  const categories = [smartphones];

  const assertIdIsObjectId = (where: any) => {
    const ids = [where?.id, ...((where?.OR as any[]) || []).map((c) => c.id)].filter((v) => v !== undefined);
    for (const id of ids) {
      if (!/^[0-9a-fA-F]{24}$/.test(id)) {
        throw new Error(`Inconsistent column data: Malformed ObjectID: provided hex string representation must be exactly 12 bytes, instead got: "${id}"`);
      }
    }
  };
  const matches = (c: any, where: any) =>
    (where.OR as any[]).some(
      (cond) =>
        (cond.id !== undefined && cond.id === c.id) ||
        (cond.slug !== undefined && cond.slug === c.slug) ||
        (cond.name !== undefined && cond.name.equals.toLowerCase() === c.name.toLowerCase()),
    );

  const prisma = {
    category: {
      findUnique: jest.fn(async ({ where }) => {
        assertIdIsObjectId(where);
        return categories.find((c) => c.id === where.id) ?? null;
      }),
      findFirst: jest.fn(async ({ where }) => {
        assertIdIsObjectId(where);
        return categories.find((c) => matches(c, where)) ?? null;
      }),
      update: jest.fn(),
      delete: jest.fn(),
    },
  };
  const service = new CategoriesService(prisma as any, { uploadBase64Image: jest.fn() } as any);

  beforeEach(() => jest.clearAllMocks());

  it('isObjectId', () => {
    expect(isObjectId('6a9fdc9ce5ca3b8222d26ec0')).toBe(true);
    expect(isObjectId('smartphones')).toBe(false);
    expect(isObjectId('6a9fdc9ce5ca3b8222d26ec')).toBe(false);
    expect(isObjectId(undefined)).toBe(false);
  });

  it('categoryLookupWhere only filters by id for a valid ObjectId', () => {
    expect(categoryLookupWhere('smartphones').OR.some((c: any) => 'id' in c)).toBe(false);
    expect(categoryLookupWhere(smartphones.id).OR[0]).toEqual({ id: smartphones.id });
  });

  it('GET /categories/:id finds by id, by slug and by name', async () => {
    for (const key of [smartphones.id, 'smartphones', 'smartphones & mobiles']) {
      const res = await service.findOne(key);
      expect(res.data.category.slug).toBe('smartphones');
    }
  });

  it('GET /categories/:id with an unknown slug or id: 404, not 500', async () => {
    await expect(service.findOne('no-such-category')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.findOne('aaaaaaaaaaaaaaaaaaaaaaaa')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('GET /categories/:id/specifications works with the slug "smartphones"', async () => {
    const res = await service.getCategorySpecifications('smartphones');
    expect(res.categorySlug).toBe('smartphones');
    await expect(service.getCategorySpecifications('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('update / delete with a malformed id: 404, nothing written', async () => {
    await expect(service.update('smartphones', { name: 'X' } as any)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove('smartphones')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.category.update).not.toHaveBeenCalled();
    expect(prisma.category.delete).not.toHaveBeenCalled();
  });
});
