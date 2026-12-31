import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { formatShopModel } from '../shops/shop-profile.helper';

// #48: an assigned plan starts immediately and keeps the days left; the product limit depends on the case.
// Real service, in-memory mocks only (no database).
const DAY = 86400000;
const NOW = new Date('2026-12-31T10:00:00.000Z');
const inDays = (n: number) => new Date(NOW.getTime() + n * DAY);

const FREE = { id: 'free', name: 'Free Starter Plan', productLimit: 55, durationDays: 365, price: 0, status: 'ACTIVE' };
const STANDARD = { id: 'std', name: 'Standard Store Plan', productLimit: 10, durationDays: 30, price: 499, status: 'ACTIVE' };
const PREMIUM = { id: 'pro', name: 'Premium Pro Plan', productLimit: 50, durationDays: 1825, price: 999, status: 'ACTIVE' };
const PLANS: Record<string, any> = { free: FREE, std: STANDARD, pro: PREMIUM };

function setup(opts: { sub?: any; products?: number; queue?: any[] } = {}) {
  const state = {
    sub: opts.sub
      ? { id: 'sub-1', shopId: 'shop-1', status: 'ACTIVE', startDate: inDays(-10), createdAt: inDays(-10), ...opts.sub }
      : null,
    products: opts.products ?? 0,
    queue: (opts.queue ?? []) as any[],
    transactions: [] as any[],
  };
  const withPlan = (row: any) => (row ? { ...row, plan: PLANS[row.planId] } : null);
  const shop = { id: 'shop-1', name: 'AUTOTEST Shop', ownerId: 'owner-1', verified: true, phone: null, owner: null };
  const prisma: any = {
    shop: { findUnique: jest.fn(async () => shop) },
    product: { count: jest.fn(async () => state.products) },
    subscriptionPlan: {
      findUnique: jest.fn(async ({ where }) => ({ ...PLANS[where.id], _count: { subscriptions: 0 } })),
      delete: jest.fn(async () => ({})),
    },
    transaction: {
      create: jest.fn(async ({ data }) => {
        state.transactions.push(data);
        return { id: 'txn-1', ...data };
      }),
    },
    shopSubscription: {
      findUnique: jest.fn(async () => withPlan(state.sub)),
      findMany: jest.fn(async () => (state.sub ? [{ ...withPlan(state.sub), shop }] : [])),
      upsert: jest.fn(async ({ create, update }) => {
        state.sub = state.sub ? { ...state.sub, ...update } : { id: 'sub-1', createdAt: NOW, ...create };
        return withPlan(state.sub);
      }),
      update: jest.fn(async ({ data }) => {
        state.sub = { ...state.sub, ...data };
        return withPlan(state.sub);
      }),
    },
    shopSubscriptionQueue: {
      create: jest.fn(async ({ data }) => {
        state.queue.push({ id: `q-${state.queue.length + 1}`, ...data });
        return data;
      }),
      findFirst: jest.fn(async ({ where }) => withPlan(state.queue.find((q) => q.status === where.status))),
      update: jest.fn(async ({ where, data }) => Object.assign(state.queue.find((q) => q.id === where.id), data)),
      count: jest.fn(async ({ where }) => state.queue.filter((q) => q.planId === where.planId).length),
    },
  };
  const otp: any = { sendWhatsAppMessage: jest.fn() };
  const logs: any = { log: jest.fn() };
  return { service: new SubscriptionsService(prisma, otp, logs), state, prisma };
}

describe('SubscriptionsService plan changes (#48)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  const assign = (service: SubscriptionsService, planId: string, extra: any = {}) =>
    service.assignPlanToShop({ shopId: 'shop-1', planId, ...extra });

  it('free -> paid: carries over 300 days and 25 products, starts immediately', async () => {
    const { service, state } = setup({ sub: { planId: 'free', endDate: inDays(300) }, products: 30 });
    const res = await assign(service, 'std', { amount: 499 });

    expect(res.data).toMatchObject({ queued: false, carriedOverDays: 300, carriedOverProducts: 25, productLimit: 65 });
    expect(state.sub).toMatchObject({ planId: 'std', status: 'ACTIVE', startDate: NOW, endDate: inDays(330), productLimit: 65 });
    expect(state.transactions).toHaveLength(1);
    expect(state.queue.filter((q) => q.status === 'QUEUED')).toHaveLength(0);
  });

  it('keeps the old plan as one REPLACED row with its dates and limit', async () => {
    const { service, state } = setup({ sub: { planId: 'free', endDate: inDays(300) }, products: 30 });
    await assign(service, 'std');

    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]).toMatchObject({ planId: 'free', status: 'REPLACED' });
    expect(state.queue[0].notes).toContain(`Start: ${inDays(-10).toISOString()}. End: ${inDays(300).toISOString()}`);
    expect(state.queue[0].notes).toContain('Product limit: 55, products listed: 30');
  });

  it.each([
    ['different plan', 'free'],
    ['same plan', 'std'],
  ])('expired, %s: plan limit only, no days (an earlier carried-over limit is dropped)', async (_name, planId) => {
    const { service, state } = setup({ sub: { planId, endDate: inDays(-1), productLimit: 65 }, products: 10 });
    const res = await assign(service, 'std');

    expect(res.data).toMatchObject({ carriedOverDays: 0, carriedOverProducts: 0, productLimit: 10, limitUnchanged: false });
    expect(state.sub).toMatchObject({ endDate: inDays(30), productLimit: null });
    await expect(service.checkProductLimit('shop-1')).rejects.toThrow(ForbiddenException);
  });

  it('a plan marked EXPIRED carries nothing over even with a future end date', async () => {
    const { service } = setup({ sub: { planId: 'free', status: 'EXPIRED', endDate: inDays(5) } });
    expect((await assign(service, 'std')).data).toMatchObject({ carriedOverDays: 0, carriedOverProducts: 0 });
  });

  it('no current plan: plain new plan, no history row, no stored limit', async () => {
    const { service, state } = setup({ products: 3 });
    const res = await assign(service, 'std');

    expect(res.data).toMatchObject({ carriedOverDays: 0, carriedOverProducts: 0, productLimit: 10 });
    expect(state.sub).toMatchObject({ planId: 'std', endDate: inDays(30), productLimit: null });
    expect(state.queue).toHaveLength(0);
  });

  it('downgrade: same rule', async () => {
    const { service, state } = setup({ sub: { planId: 'pro', endDate: inDays(100) }, products: 20 });
    await assign(service, 'std');
    // 30 slots left + 10 new = 40 more on top of 20 listed
    expect(state.sub).toMatchObject({ planId: 'std', endDate: inDays(130), productLimit: 60 });
  });

  it.each([
    ['plan limit', undefined, 10],
    ['earlier carried-over limit', 65, 65],
  ])('active renewal of the same plan: days added, limit unchanged on every renewal (%s)', async (_name, stored, limit) => {
    const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(12), productLimit: stored }, products: 7 });
    for (const [days, end] of [[12, 42], [42, 72]]) {
      const res = await assign(service, 'std');
      expect(res.data).toMatchObject({ carriedOverDays: days, carriedOverProducts: 0, productLimit: limit, limitUnchanged: true });
      expect(state.sub).toMatchObject({ endDate: inDays(end), productLimit: stored ?? null });
    }
    expect(state.queue[0].notes).toContain(`limit unchanged (${limit} products)`);
  });

  it('slots carried over earlier are not carried over again on a later change', async () => {
    const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(12), productLimit: 65 }, products: 40 });
    const res = await assign(service, 'pro');
    // Standard's own 10 slots are used up, so only Premium's 50 are added on top of 40 listed
    expect(res.data).toMatchObject({ carriedOverProducts: 0, productLimit: 90, limitUnchanged: false });
    expect(state.sub.productLimit).toBe(90);
  });

  it('Standard -> Premium -> Standard -> Premium: the limit stays 60', async () => {
    const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(12) }, products: 10 });
    for (const [planId, carried] of [['pro', 0], ['std', 40], ['pro', 0]] as const) {
      const res = await assign(service, planId);
      expect(res.data).toMatchObject({ carriedOverProducts: carried, productLimit: 60 });
      expect(state.sub).toMatchObject({ planId, productLimit: 60 });
    }
  });

  it('shop over its limit renewing the same active plan: limit unchanged, still cannot add', async () => {
    const { service } = setup({ sub: { planId: 'std', endDate: inDays(5) }, products: 18 });
    expect((await assign(service, 'std')).data).toMatchObject({ productLimit: 10, limitUnchanged: true });
    await expect(service.checkProductLimit('shop-1')).rejects.toThrow(ForbiddenException);
  });

  it('shop over its limit, different plan: no negative carry-over, can add the new plan limit', async () => {
    const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(5) }, products: 18 });
    const res = await assign(service, 'pro');
    expect(res.data).toMatchObject({ carriedOverProducts: 0, productLimit: 68 });

    state.products = 67;
    await expect(service.checkProductLimit('shop-1')).resolves.toMatchObject({ allowed: true, productLimit: 68 });
    state.products = 68;
    await expect(service.checkProductLimit('shop-1')).rejects.toThrow(ForbiddenException);
  });

  it('rounds a part day up for display but keeps the exact time', async () => {
    const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(2.5) } });
    expect((await assign(service, 'std')).data.carriedOverDays).toBe(3);
    expect(state.sub.endDate).toEqual(inDays(32.5));
  });

  it('shop approval (forceImmediate) carries nothing over and clears the stored limit', async () => {
    const { service, state } = setup({ sub: { planId: 'free', endDate: inDays(300), productLimit: 80 }, products: 30 });
    await assign(service, 'std', { forceImmediate: true, type: 'INITIAL_VERIFICATION' });
    expect(state.sub).toMatchObject({ planId: 'std', endDate: inDays(30), productLimit: null });
    expect(state.queue).toHaveLength(0);
  });

  it('old rows without the field fall back to the plan limit; usage shows the effective limit', async () => {
    const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(9) }, products: 4 });
    expect((await service.getShopSubscription('shop-1')).data.usage).toMatchObject({ productLimit: 10, remaining: 6 });

    state.sub.productLimit = 65;
    state.products = 30;
    expect((await service.getShopSubscription('shop-1')).data.usage).toMatchObject({
      productLimit: 65,
      remaining: 35,
      canAddProduct: true,
    });
    const usage = (productLimit?: number) =>
      (formatShopModel({ verified: true, subscription: { plan: STANDARD, endDate: inDays(9), productLimit } }, 30) as any)
        .subscriptionUsage;
    expect(usage(65)).toMatchObject({ productLimit: 65, remaining: 35, isLimitReached: false, canAddProduct: true });
    expect(usage()).toMatchObject({ productLimit: 10, remaining: 0, isLimitReached: true });
  });

  describe('existing queued plans', () => {
    const queued = () => [{ id: 'old', shopId: 'shop-1', planId: 'pro', durationDays: 1825, status: 'QUEUED' }];

    it('stay queued when a new plan is assigned', async () => {
      const { service, state } = setup({ sub: { planId: 'free', endDate: inDays(3) }, queue: queued() });
      await assign(service, 'std');
      expect(state.queue.find((q) => q.id === 'old').status).toBe('QUEUED');
      expect(state.sub.planId).toBe('std');
    });

    it.each(['hourly job', 'on read'])('activate after expiry with their own limit (%s)', async (via) => {
      const { service, state } = setup({ sub: { planId: 'std', endDate: inDays(-1), productLimit: 65 }, queue: queued() });
      if (via === 'on read') await service.getEffectiveSubscription('shop-1');
      else await service.processExpiringSubscriptionAlerts();
      expect(state.sub).toMatchObject({ planId: 'pro', endDate: inDays(1825), productLimit: null });
      expect(state.queue[0].status).toBe('ACTIVATED');
    });
  });

  it('a plan in the history cannot be deleted (clear 400 instead of a database error)', async () => {
    const { service, prisma } = setup({ queue: [{ id: 'h', planId: 'std', status: 'REPLACED' }] });
    await expect(service.deletePlan('std')).rejects.toThrow(BadRequestException);
    expect(prisma.subscriptionPlan.delete).not.toHaveBeenCalled();
  });
});
