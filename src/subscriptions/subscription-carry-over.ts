/**
 * Plan change rules (#48): when the admin assigns a plan, it starts immediately and the shop
 * keeps the days and product slots it had left on its current plan.
 */
const DAY_MS = 86400000;

interface SubscriptionLike {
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
  /** Value to store: null when it equals the plan's own limit, so later plan edits still apply. */
  productLimit: number | null;
  effectiveProductLimit: number;
  carriedOverDays: number;
  carriedOverProducts: number;
}

/**
 * newEnd = now + new duration + time left on the current plan
 * slots the shop can still add = new plan limit + slots left on the current plan
 * An expired (or missing) plan carries over nothing.
 */
export function calculatePlanChange(
  current: SubscriptionLike | null | undefined,
  newPlan: { productLimit: number; durationDays?: number | null },
  currentProductCount: number,
  now: Date,
): PlanChange {
  const currentEnd = getSubscriptionEndDate(current);
  const isActive = Boolean(current && current.status !== 'EXPIRED' && currentEnd && currentEnd > now);

  const remainingMs = isActive ? currentEnd!.getTime() - now.getTime() : 0;
  const carriedOverProducts = isActive
    ? Math.max(0, getEffectiveProductLimit(current) - currentProductCount)
    : 0;

  const effectiveProductLimit = currentProductCount + newPlan.productLimit + carriedOverProducts;

  return {
    endDate: new Date(now.getTime() + (newPlan.durationDays || 30) * DAY_MS + remainingMs),
    productLimit: effectiveProductLimit === newPlan.productLimit ? null : effectiveProductLimit,
    effectiveProductLimit,
    carriedOverDays: Math.ceil(remainingMs / DAY_MS),
    carriedOverProducts,
  };
}
