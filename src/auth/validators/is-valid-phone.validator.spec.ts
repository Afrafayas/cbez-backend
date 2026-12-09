import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from '../dto/register.dto';
import { SendOtpDto } from '../dto/send-otp.dto';
import { VerifyOtpDto } from '../dto/verify-otp.dto';
import {
  INVALID_PHONE_MESSAGE,
  isValidPhone,
} from './is-valid-phone.validator';

describe('isValidPhone', () => {
  it.each([
    '9000000001',
    '6123456789',
    '+91 9000000001',
    '+919000000001',
    '919000000001',
    '09000000001',
    ' +91 98765 43210 ',
    '+91-98765-43210',
    '+971 501234567',
    '+1 4155552671',
  ])('accepts %s', (phone) => {
    expect(isValidPhone(phone)).toBe(true);
  });

  it.each([
    '900000000', // 9 digits (bug #25)
    '+91 900000000',
    '90000000012', // 11 digits
    '+91 90000000012',
    '5000000001', // Indian mobiles start with 6–9
    '+91 5000000001',
    '0000000000',
    '',
    '   ',
    '+91 ',
    'abc9000000001',
    '+1234567', // 7 digits, too short for E.164
    '+1234567890123456', // 16 digits, too long
  ])('rejects %s', (phone) => {
    expect(isValidPhone(phone)).toBe(false);
  });

  it('rejects non-strings', () => {
    expect(isValidPhone(9000000001)).toBe(false);
    expect(isValidPhone(null)).toBe(false);
    expect(isValidPhone(undefined)).toBe(false);
  });
});

describe('phone validation in auth DTOs', () => {
  const phoneErrors = async (cls: any, body: Record<string, any>) => {
    const errors = await validate(plainToInstance(cls, body));
    return errors.filter((e) => e.property === 'phone');
  };

  it('otp/send: 9-digit phone → error with a clear message', async () => {
    const errors = await phoneErrors(SendOtpDto, {
      phone: '+91 900000000',
      role: 'customer',
    });
    expect(errors).toHaveLength(1);
    expect(Object.values(errors[0].constraints!)).toContain(
      INVALID_PHONE_MESSAGE,
    );
  });

  it('otp/send: valid phone → no error', async () => {
    expect(
      await phoneErrors(SendOtpDto, { phone: '+91 9000000001' }),
    ).toHaveLength(0);
  });

  it('otp/verify: 9-digit phone → error', async () => {
    expect(
      await phoneErrors(VerifyOtpDto, { phone: '900000000', otp: '123456' }),
    ).toHaveLength(1);
  });

  it('otp/verify: valid phone → no error', async () => {
    expect(
      await phoneErrors(VerifyOtpDto, { phone: '9000000001', otp: '123456' }),
    ).toHaveLength(0);
  });

  it('register: 9-digit phone → error', async () => {
    expect(
      await phoneErrors(RegisterDto, { phone: '900000000', role: 'customer' }),
    ).toHaveLength(1);
  });

  it('register: valid phone or no phone → no phone error (service still requires it)', async () => {
    expect(
      await phoneErrors(RegisterDto, {
        phone: '+919000000001',
        role: 'seller',
      }),
    ).toHaveLength(0);
    expect(await phoneErrors(RegisterDto, { role: 'customer' })).toHaveLength(
      0,
    );
    expect(
      await phoneErrors(RegisterDto, { phone: '', role: 'customer' }),
    ).toHaveLength(0);
  });
});
