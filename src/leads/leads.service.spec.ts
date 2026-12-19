import { LeadsService } from './leads.service';

// Bug #38: a lead must never be saved under a shop it does not belong to.
describe('LeadsService.create: shop attribution', () => {
  const SHOP_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';

  const build = (shop: any) => {
    const prisma: any = {
      shop: {
        findUnique: jest.fn(async () => shop),
        findFirst: jest.fn(async () => ({ id: 'ffffffffffffffffffffffff' })),
      },
      product: { findUnique: jest.fn(async () => null) },
      user: { findFirst: jest.fn(async () => null) },
      lead: {
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }) => ({ id: 'new-lead', ...data })),
      },
    };
    const activityLogs: any = { log: jest.fn(async () => null) };
    return { service: new LeadsService(prisma, activityLogs), prisma, activityLogs };
  };

  const dto = (shopId: string) => ({
    shopId,
    productName: 'iPhone 15',
    customerName: 'Ravi',
    customerPhone: '9000000001',
    contactType: 'whatsapp',
  });

  it('does not save a lead without a valid shop (no fallback to the first shop)', async () => {
    const { service, prisma } = build(null);
    const res = await service.create(dto('unknown') as any);
    expect(prisma.shop.findFirst).not.toHaveBeenCalled();
    expect(prisma.lead.create).not.toHaveBeenCalled();
    expect(res.success).toBe(true);
    expect(res.data.lead.id).toMatch(/^lead-/);
  });

  it("saves the lead under its own shop and writes the shop ID into the activity log", async () => {
    const { service, prisma, activityLogs } = build({ id: SHOP_A, name: 'Mobile', phone: '1', ownerId: 'o'.repeat(24) });
    await service.create(dto(SHOP_A) as any);
    expect(prisma.lead.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ shopId: SHOP_A }) }));
    expect(activityLogs.log.mock.calls[0][2]).toContain(`(Shop: "Mobile", Shop ID: ${SHOP_A})`);
  });
});
