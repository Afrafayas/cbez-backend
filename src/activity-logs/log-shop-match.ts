/**
 * Decides whether an activity log belongs to a shop (bug #38).
 *
 * ActivityLog has no shopId column, so ownership has to be read from the log's
 * `details` text. Earlier code matched any shop name or product name as a substring,
 * so Shop A ("iPhone 15") saw Shop B's logs ("iPhone 15 Pro"). This helper only
 * accepts exact evidence:
 *  1. If the text contains any ObjectId, the log belongs to the shop only when one of
 *     those IDs is the shop's ID or one of its product IDs.
 *  2. If the text has no ObjectId (older WhatsApp/call/location logs), the quoted
 *     shop name must equal the shop's name exactly (case-insensitive).
 */

export interface LogShopScope {
  id: string;
  name: string;
  products?: { id: string; name: string }[];
}

export interface LogShopMatch<P> {
  relevant: boolean;
  /** The shop's product the log is about, matched by ID or exact name. */
  product: P | null;
}

const OBJECT_ID = /\b[0-9a-f]{24}\b/gi;

const SHOP_NAME_PATTERNS = [
  /\(Shop:\s*"([^"]+)"/gi,
  /listed by\s+"([^"]+)"/gi,
  /\bshop:?\s+"([^"]+)"/gi,
];

const PRODUCT_NAME_PATTERN = /\b(?:product|service):?\s*"([^"]+)"/i;

const norm = (s?: string | null) => (s || '').trim().toLowerCase();

export function extractObjectIds(details: string): string[] {
  return (details.match(OBJECT_ID) || []).map((id) => id.toLowerCase());
}

export function extractQuotedShopNames(details: string): string[] {
  const names: string[] = [];
  for (const pattern of SHOP_NAME_PATTERNS) {
    for (const m of details.matchAll(pattern)) {
      if (m[1]) names.push(norm(m[1]));
    }
  }
  return names;
}

export function matchLogToShop<P extends { id: string; name: string }>(
  details: string | null | undefined,
  shop: { id: string; name: string; products?: P[] },
): LogShopMatch<P> {
  const text = details || '';
  const products = shop.products || [];
  const shopId = norm(shop.id);

  const byExactName = (): P | null => {
    const title = text.match(PRODUCT_NAME_PATTERN)?.[1];
    if (!title) return null;
    return products.find((p) => norm(p.name) === norm(title)) || null;
  };

  const ids = extractObjectIds(text);
  if (ids.length > 0) {
    for (const id of ids) {
      const product = products.find((p) => norm(p.id) === id);
      if (product) return { relevant: true, product };
    }
    if (ids.includes(shopId)) {
      return { relevant: true, product: byExactName() };
    }
    return { relevant: false, product: null };
  }

  const shopName = norm(shop.name);
  if (shopName && extractQuotedShopNames(text).includes(shopName)) {
    return { relevant: true, product: byExactName() };
  }

  return { relevant: false, product: null };
}
