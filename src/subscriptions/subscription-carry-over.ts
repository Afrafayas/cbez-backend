/**
 * Plan change rules (#48): when the admin assigns a plan, it starts immediately and the shop
 * keeps the days left on its current active plan. Product slots: see calculatePlanChange.
 */
const DAY_MS = 86400000;

interface SubscriptionLike {
  planId?: string | null;
  status?: string | null;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  createdAt?: Date | string | null;
  /** The shop's own limit (includes slots carried over). Empty = use the plan's limit. */
  productLimit?: number | null;
  plan?: { productLimit: number; durationDays?: number | null } | null;
}

/** The limit that applies to the shop: its own limit if set, otherwise the plan's. */
export function getEffectiveProductLimit(sub?: SubscriptionLike | null): number {
  return sub?.productLimit ?? sub?.plan?.productLimit ?? 0;
}

/** End date of a subscription; old rows without one end at createdAt + plan duration. */
export function getSubscriptionEndDate(sub?: SubscriptionLike | null): Date | null {
  if (!sub) return null;
  if (sub.endDate) return new Date(sub.endDate);
  if (!sub.createdAt) return null;
  return new Date(new Date(sub.createdAt).getTime() + (sub.plan?.durationDays || 30) * DAY_MS);
}

export interface PlanChange {
  endDate: Date;
  /** Value to store: null = use the plan's own limit, so later plan edits still apply. */
  productLimit: number | null;
  effectiveProductLimit: number;
  carriedOverDays: number;
  carriedOverProducts: number;
  /** Renewal of the same active plan: the shop keeps its current limit. */
  limitUnchanged: boolean;
}

/**
 * End date: now + new duration + time left on the current active plan.
 *
 * Product limit:
 * - same plan, still active (renewal): the shop's current limit, unchanged
 * - different plan, current one active: slots the shop can still add = new plan limit + slots left
 *   of the current plan's own limit. Slots carried over earlier are not carried over again, so
 *   switching back and forth does not keep raising the limit.
 * - current plan expired, or no plan: the new plan's limit, nothing carried over
 */
export function calculatePlanChange(
  current: SubscriptionLike | null | undefined,
  newPlan: { id: string; productLimit: number; durationDays?: number | null },
  currentProductCount: number,
  now: Date,
): PlanChange {
  const currentEnd = getSubscriptionEndDate(current);
  const isActive = Boolean(current && current.status !== 'EXPIRED' && currentEnd && currentEnd > now);
  const remainingMs = isActive ? currentEnd!.getTime() - now.getTime() : 0;
  const limitUnchanged = isActive && current!.planId === newPlan.id;

  let productLimit: number | null = null;
  let carriedOverProducts = 0;
  if (limitUnchanged) {
    productLimit = current!.productLimit ?? null;
  } else if (isActive) {
    const ownLimit = Math.min(getEffectiveProductLimit(current), current!.plan?.productLimit ?? 0);
    carriedOverProducts = Math.max(0, ownLimit - currentProductCount);
    const limit = currentProductCount + newPlan.productLimit + carriedOverProducts;
    productLimit = limit === newPlan.productLimit ? null : limit;
  }

  return {
    endDate: new Date(now.getTime() + (newPlan.durationDays || 30) * DAY_MS + remainingMs),
    productLimit,
    effectiveProductLimit: productLimit ?? newPlan.productLimit,
    carriedOverDays: Math.ceil(remainingMs / DAY_MS),
    carriedOverProducts,
    limitUnchanged,
  };
}
