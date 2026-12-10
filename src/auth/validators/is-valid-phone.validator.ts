import { ValidationOptions, ValidateBy, buildMessage } from 'class-validator';

export const INVALID_PHONE_MESSAGE = 'Enter a valid 10-digit mobile number';

/**
 * Indian numbers (no country code, 0 + 10 digits, 91 + 10 digits or +91 + 10 digits) must be
 * exactly 10 digits starting with 6–9. Other countries (+<code>, as offered by the website's
 * country picker) get a basic E.164 length check: 8–15 digits including the country code.
 */
export function isValidPhone(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^\+?[\d\s\-()]+$/.test(trimmed)) return false;

  const digits = trimmed.replace(/\D/g, '');
  const indian = /^[6-9]\d{9}$/;

  if (trimmed.startsWith('+')) {
    if (digits.startsWith('91')) return indian.test(digits.slice(2));
    return digits.length >= 8 && digits.length <= 15;
  }

  if (digits.length === 10) return indian.test(digits);
  if (digits.length === 11 && digits.startsWith('0'))
    return indian.test(digits.slice(1));
  if (digits.length === 12 && digits.startsWith('91'))
    return indian.test(digits.slice(2));
  return false;
}

export function IsValidPhone(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isValidPhone',
      validator: {
        validate: (value) => isValidPhone(value),
        defaultMessage: buildMessage(
          () => INVALID_PHONE_MESSAGE,
          validationOptions,
        ),
      },
    },
    validationOptions,
  );
}
