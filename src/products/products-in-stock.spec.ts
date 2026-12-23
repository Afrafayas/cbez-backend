import { ProductsService } from './products.service';

// #44: the website asks for in-stock products only. The filter runs in the database query,
// before the total and the page slice, so counts and pages stay correct. Default unchanged.
describe('ProductsService in-stock filtering', () => {
  const shop = { id: 'shop-1', name: 'Shop One', verified: true, city: 'Kochi' };
  const row = (id: string, stock: number, minutesAgo: number) => ({
    id,
    name: `Phone ${id}`,
    brand: 'Apple',
    category: 'Smartphones & Mobiles',
    description: '',
    price: 100,
    stock,
    specsJson: '{}',
    conditionJson: '{}',
    imagesJson: '[]',
    shopId: shop.id,
    shop,
    createdAt: new Date(Date.UTC(2026, 11, 23, 10, 60 - minutesAgo)),
  });
  const rows = [row('a', 2, 1), row('b', 0, 2), row('c', 1, 3), row('d', 0, 4), row('e', 5, 5)];

  // Applies the parts of a Prisma `where` these tests use: shopId and stock > 0.
  const applyWhere = (where: any = {}) =>
    rows.filter(
      (r) => (!where.shopId || r.shopId === where.shopId) && (where.stock === undefined || r.stock > where.stock.gt),
    );

  const build = () => {
    const prisma: any = {
      product: { findMany: jest.fn(async ({ where }) => applyWhere(where)) },
    };
    const service = new ProductsService(prisma, {} as any, {} as any, {} as any);
    return { service, prisma };
  };

  it('findByShop: default returns every product, in-stock or not', async () => {
    const { service, prisma } = build();
    const res = await service.findByShop('shop-1');
    expect(res.data.products.map((p: any) => p.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({ shopId: 'shop-1' });
  });

  it('findByShop: inStockOnly returns only stock > 0', async () => {
    const { service, prisma } = build();
    const res = await service.findByShop('shop-1', true);
    expect(res.data.products.map((p: any) => p.id).sort()).toEqual(['a', 'c', 'e']);
    expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({ shopId: 'shop-1', stock: { gt: 0 } });
  });

  it('findAll: inStockOnly filters in the query, so total and pages count in-stock products only', async () => {
    const { service, prisma } = build();
    const res: any = await service.findAll({ inStockOnly: 'true', page: 1, limit: 2 } as any);
    expect(prisma.product.findMany.mock.calls[0][0].where.stock).toEqual({ gt: 0 });
    expect(res.data.total).toBe(3);
    expect(res.data.totalPages).toBe(2);
    expect(res.data.products).toHaveLength(2);
    expect(res.data.products.every((p: any) => p.stock > 0)).toBe(true);
  });

  it('findAll: without inStockOnly the default is unchanged (out-of-stock included)', async () => {
    const { service, prisma } = build();
    const res: any = await service.findAll({ page: 1, limit: 10 } as any);
    expect(prisma.product.findMany.mock.calls[0][0].where.stock).toBeUndefined();
    expect(res.data.total).toBe(5);
  });
});
