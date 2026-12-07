/**
 * Who may see which shop fields in public product/shop responses.
 *
 * - public  (guest):                    no contact details, no KYC; distance rounded to 1 km
 * - contact (any other logged-in user): + phone, WhatsApp, address, coordinates
 * - full    (admin or the shop's owner): everything, including KYC and owner contact
 */
export type ShopViewer = { id?: string | null; role?: string | null } | null | undefined;
export type ShopAccessLevel = 'public' | 'contact' | 'full';

const ADMIN_ROLES = ['admin', 'super_admin', 'superadmin'];

// Needed to Call / WhatsApp / get Directions. Logged-in users only.
export const SHOP_CONTACT_FIELDS = ['phone', 'whatsapp', 'address', 'latitude', 'longitude', 'lat', 'lng'] as const;

// KYC and other private business data. Admin and the shop's own owner only.
// (profileCompletion lists which KYC fields are missing; subscription* is the shop's billing state.)
export const SHOP_PRIVATE_FIELDS = [
  'aadhaarNumber',
  'panNumber',
  'gstNumber',
  'alternatePhone',
  'email',
  'subscription',
  'subscriptionPlanId',
  'queuedSubscriptions',
  'subscriptionUsage',
  'profileCompletion',
] as const;

export function getShopAccessLevel(viewer: ShopViewer, shopOwnerId?: string | null): ShopAccessLevel {
  if (!viewer || !viewer.id) return 'public';
  if (ADMIN_ROLES.includes(String(viewer.role || '').toLowerCase())) return 'full';
  if (shopOwnerId && String(shopOwnerId) === String(viewer.id)) return 'full';
  return 'contact';
}

const roundDistance = (value: unknown) =>
  typeof value === 'number' && !isNaN(value) ? Math.round(value) : value;

/** Returns a copy of a shop object with the fields this viewer may not see removed. */
export function redactShopForViewer<T>(shop: T, viewer: ShopViewer): T {
  if (!shop || typeof shop !== 'object') return shop;
  const source = shop as any;
  const level = getShopAccessLevel(viewer, source.ownerId);
  if (level === 'full') return shop;

  const out: any = { ...source };
  for (const key of SHOP_PRIVATE_FIELDS) delete out[key];
  if (out.owner && typeof out.owner === 'object') {
    // The owner's personal email, phone and location are private.
    out.owner = { id: out.owner.id, name: out.owner.name, role: out.owner.role };
  }

  if (level === 'public') {
    for (const key of SHOP_CONTACT_FIELDS) delete out[key];
    if ('distanceKm' in out) out.distanceKm = roundDistance(out.distanceKm);
  }
  return out;
}

/** Same as redactShopForViewer, for a product that embeds its shop (and maybe distanceKm). */
export function redactProductForViewer<T>(product: T, viewer: ShopViewer): T {
  if (!product || typeof product !== 'object') return product;
  const source = product as any;
  const out: any = { ...source };
  if (source.shop) {
    out.shop = redactShopForViewer(source.shop, viewer);
  }
  if ('distanceKm' in out && getShopAccessLevel(viewer, source.shop?.ownerId) === 'public') {
    out.distanceKm = roundDistance(out.distanceKm);
  }
  return out;
}

/** For a record that embeds a shop (follow, banner): redacts `record.shop`. */
export function redactShopHolderForViewer<T>(record: T, viewer: ShopViewer): T {
  const source = record as any;
  if (!source || typeof source !== 'object' || !source.shop) return record;
  return { ...source, shop: redactShopForViewer(source.shop, viewer) };
}

/** For a record that embeds a product (wishlist item): redacts `record.product` and its shop. */
export function redactProductHolderForViewer<T>(record: T, viewer: ShopViewer): T {
  const source = record as any;
  if (!source || typeof source !== 'object' || !source.product) return record;
  return { ...source, product: redactProductForViewer(source.product, viewer) };
}

/**
 * Applies redaction to service responses shaped `{ data: { ... } }`:
 * product(s), shop(s), wishlist item(s) (`items`, `wishlist`) and follow(s) (`follows`, `follow`).
 */
export function redactResponseForViewer<T>(response: T, viewer: ShopViewer): T {
  const res = response as any;
  if (!res || typeof res !== 'object' || !res.data || typeof res.data !== 'object') return response;
  const data = { ...res.data };
  if (Array.isArray(data.products)) data.products = data.products.map((p: any) => redactProductForViewer(p, viewer));
  if (data.product) data.product = redactProductForViewer(data.product, viewer);
  if (Array.isArray(data.shops)) data.shops = data.shops.map((s: any) => redactShopForViewer(s, viewer));
  if (data.shop) data.shop = redactShopForViewer(data.shop, viewer);
  if (Array.isArray(data.items)) data.items = data.items.map((i: any) => redactProductHolderForViewer(i, viewer));
  if (data.wishlist) data.wishlist = redactProductHolderForViewer(data.wishlist, viewer);
  if (Array.isArray(data.follows)) data.follows = data.follows.map((f: any) => redactShopHolderForViewer(f, viewer));
  if (data.follow) data.follow = redactShopHolderForViewer(data.follow, viewer);
  return { ...res, data };
}
