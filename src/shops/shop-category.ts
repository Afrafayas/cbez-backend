import { BadRequestException } from '@nestjs/common';

/**
 * A shop's primary category is stored by name in Shop.category. This value means the shop sells
 * every category. Keep in sync with the admin panel and the user website (SHOP_ALL_CATEGORIES).
 */
export const SHOP_ALL_CATEGORIES = 'All Categories';

export const SHOP_CATEGORY_MAX_LENGTH = 100;

// Spellings that all mean "every category" ("All Tech Products" was the old seller-dashboard option).
const ALL_CATEGORY_ALIASES = ['all', 'all categories', 'all category', 'all tech products'];

export function isAllCategoriesName(value: unknown): boolean {
  return typeof value === 'string' && ALL_CATEGORY_ALIASES.includes(value.trim().replace(/\s+/g, ' ').toLowerCase());
}

/**
 * Cleans a shop category from a request.
 * - undefined / null / blank → undefined (the caller decides: default or "required" error)
 * - any spelling of "all" → "All Categories"
 * - otherwise the trimmed name
 * Throws 400 for a non-string or a name longer than 100 characters.
 */
export function normalizeShopCategory(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException('Primary category must be text.');
  }
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) return undefined;
  if (trimmed.length > SHOP_CATEGORY_MAX_LENGTH) {
    throw new BadRequestException(`Primary category must be at most ${SHOP_CATEGORY_MAX_LENGTH} characters.`);
  }
  return isAllCategoriesName(trimmed) ? SHOP_ALL_CATEGORIES : trimmed;
}

/**
 * For updates: when the request sends `category`, it must not be blank (Shop.category is required).
 * Returns the data with the category cleaned; leaves it untouched when not sent.
 */
export function applyShopCategoryUpdate<T extends Record<string, any>>(data: T): T {
  if (!data || !('category' in data) || data.category === undefined) return data;
  const category = normalizeShopCategory(data.category);
  if (!category) {
    throw new BadRequestException('Primary category is required.');
  }
  return { ...data, category };
}
