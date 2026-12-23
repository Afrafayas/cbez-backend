import { BadRequestException } from '@nestjs/common';

/**
 * #46: optional "Charging Cycle" for Apple devices, stored in the product specs as
 * specs['Charging Cycle'] (no schema change). When present and not empty it must be a whole
 * number >= 0. Leaving it out (or empty) is always allowed, so existing clients are unaffected.
 */
export const CHARGING_CYCLE_KEY = 'Charging Cycle';

const isChargingCycleKey = (key: string) => key.toLowerCase().replace(/[^a-z]/g, '') === 'chargingcycle';

export function assertValidChargingCycle(specs: unknown): void {
  if (!specs || typeof specs !== 'object' || Array.isArray(specs)) return;
  for (const [key, value] of Object.entries(specs as Record<string, unknown>)) {
    if (!isChargingCycleKey(key)) continue;
    if (value === undefined || value === null || String(value).trim() === '') continue;
    const text = String(value).trim();
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
      throw new BadRequestException('Charging Cycle must be a whole number (0 or more)');
    }
  }
}
