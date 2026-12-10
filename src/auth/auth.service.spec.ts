import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';

jest.mock('../shops/shop-profile.helper', () => ({
  formatUserModel: (user: any) => user,
}));

const SECRET = 'unit-test-secret';

describe('AuthService.register', () => {
  let jwtService: JwtService;
  let prisma: any;
  let service: AuthService;

  const sellerDto = (overrides: Record<string, any> = {}) => ({
    role: 'seller',
    name: 'Owner Name',
    ownerName: 'Owner Name',
    shopName: 'New Shop',
    phone: '9000000001',
    email: 'newshop@example.com',
    address: '1 Main Road',
    ...overrides,
  });

  const bearer = (payload: object, secret = SECRET) =>
    `Bearer ${new JwtService({ secret }).sign(payload, { expiresIn: '7d' })}`;

  const adminUser = { id: 'admin-1', role: 'admin', phone: '9999999999', email: 'admin@mlx.com', shop: null };

  beforeEach(() => {
    jwtService = new JwtService({ secret: SECRET, signOptions: { expiresIn: '7d' } });
    prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => ({ id: 'new-user', ...data, shop: data.shop?.create ?? null })),
        update: jest.fn(async ({ where, data }) => ({ id: where.id, ...data })),
      },
      shop: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const activityLogs: any = { log: jest.fn().mockResolvedValue(undefined) };
    const otpService: any = {
      sanitizePhone: (phone: string) => ({ rawClean: phone.trim(), digitsOnly: phone.trim(), phoneVariants: [phone.trim()] }),
    };
    service = new AuthService(prisma, jwtService, activityLogs, otpService);
  });

  it('admin token + new phone creates a new seller (does not touch the admin account)', async () => {
    prisma.user.findUnique.mockResolvedValue(adminUser);

    const result = await service.register(sellerDto() as any, null, null, bearer({ sub: 'admin-1', role: 'admin' }));

    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    const { data } = prisma.user.create.mock.calls[0][0];
    expect(data.role).toBe('seller');
    expect(data.phone).toBe('9000000001');
    expect(data.email).toBe('newshop@example.com');
    expect(data.shop.create.name).toBe('New Shop');
    expect(result.data.user.id).toBe('new-user');
  });

  it('#28: admin can register a shop with "All Categories"; no category still defaults', async () => {
    prisma.user.findUnique.mockResolvedValue(adminUser);
    const token = bearer({ sub: 'admin-1', role: 'admin' });

    await service.register(sellerDto({ category: 'All Categories' }) as any, null, null, token);
    expect(prisma.user.create.mock.calls.at(-1)[0].data.shop.create.category).toBe('All Categories');

    await service.register(sellerDto({ phone: '9000000002', email: 'b@example.com', category: 'all tech products' }) as any, null, null, token);
    expect(prisma.user.create.mock.calls.at(-1)[0].data.shop.create.category).toBe('All Categories');

    await service.register(sellerDto({ phone: '9000000003', email: 'c@example.com' }) as any, null, null, token);
    expect(prisma.user.create.mock.calls.at(-1)[0].data.shop.create.category).toBe('Mobiles & Tablets');
  });

  it('admin token + existing phone returns 400 with a clear message', async () => {
    prisma.user.findUnique.mockResolvedValue(adminUser);
    prisma.user.findFirst.mockImplementation(async ({ where }) =>
      where.OR ? { id: 'seller-9', role: 'seller', phone: '9000000001', shop: { id: 'shop-9' } } : null,
    );

    const call = service.register(sellerDto() as any, null, null, bearer({ sub: 'admin-1', role: 'admin' }));

    await expect(call).rejects.toThrow(BadRequestException);
    await expect(call).rejects.toThrow('This mobile number is already registered as a seller.');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('admin token + existing email returns 400 with a clear message', async () => {
    prisma.user.findUnique.mockResolvedValue(adminUser);
    prisma.user.findFirst.mockImplementation(async ({ where }) =>
      where.email ? { id: 'cust-3', role: 'customer', email: 'newshop@example.com', shop: null } : null,
    );

    const call = service.register(sellerDto() as any, null, null, bearer({ sub: 'admin-1', role: 'admin' }));

    await expect(call).rejects.toThrow(BadRequestException);
    await expect(call).rejects.toThrow('Email is already registered');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('forged token (wrong signature) returns 401', async () => {
    const forged = bearer({ sub: 'victim-1', role: 'customer' }, 'attacker-secret');

    await expect(service.register(sellerDto() as any, null, null, forged)).rejects.toThrow(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('malformed or expired token returns 401', async () => {
    await expect(service.register(sellerDto() as any, null, null, 'Bearer not-a-jwt')).rejects.toThrow(UnauthorizedException);

    const expired = `Bearer ${jwtService.sign({ sub: 'u1', role: 'customer' }, { expiresIn: -10 })}`;
    await expect(service.register(sellerDto() as any, null, null, expired)).rejects.toThrow(UnauthorizedException);
  });

  describe('admin roles cannot be registered', () => {
    const adminRoles = ['admin', 'super_admin', 'superadmin'];

    it.each(adminRoles)('no token + role %s is rejected', async (role) => {
      await expect(service.register(sellerDto({ role }) as any, null, null, null)).rejects.toThrow(BadRequestException);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it.each(['customer', 'seller'])('%s token + role admin is rejected (no self-promotion)', async (tokenRole) => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-1', role: tokenRole, phone: '9000000001', shop: null });

      await expect(
        service.register(sellerDto({ role: 'admin' }) as any, null, null, bearer({ sub: 'u-1', role: tokenRole })),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it.each(adminRoles)('RegisterDto validation rejects role %s', async (role) => {
      const errors = await validate(plainToInstance(RegisterDto, { phone: '9000000001', role }));
      expect(errors.map((e) => e.property)).toContain('role');
    });

    it.each(['customer', 'seller', 'Seller ', undefined])('RegisterDto validation accepts role %p', async (role) => {
      const errors = await validate(plainToInstance(RegisterDto, { phone: '9000000001', role }));
      expect(errors.map((e) => e.property)).not.toContain('role');
    });
  });

  it('customer registration without a token works as before', async () => {
    const result = await service.register(
      { role: 'customer', name: 'Ravi', phone: '9111111111' } as any,
      null,
      null,
      null,
    );

    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    const { data } = prisma.user.create.mock.calls[0][0];
    expect(data).toMatchObject({ role: 'customer', name: 'Ravi', phone: '9111111111' });
    expect(data.shop).toBeUndefined();
    expect(result.success).toBe(true);
  });

  it('seller registration without a token works as before', async () => {
    const result = await service.register(sellerDto() as any, null, null, null);

    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    const { data } = prisma.user.create.mock.calls[0][0];
    expect(data.role).toBe('seller');
    expect(data.shop.create).toMatchObject({ name: 'New Shop', address: '1 Main Road', phone: '9000000001' });
    expect(result.success).toBe(true);
  });

  describe('account takeover protection (no token = new accounts only)', () => {
    const victim = { id: 'victim-1', role: 'customer', phone: '9222222222', email: 'victim@example.com', isNew: false, shop: null };

    it.each([
      ['an existing account', victim],
      ['an OTP placeholder account (isNew)', { ...victim, isNew: true }],
    ])('no token + phone of %s → 400, nothing updated, no token issued', async (_label, existing) => {
      prisma.user.findFirst.mockImplementation(async ({ where }) => (where.OR ? existing : null));

      const call = service.register(
        { role: 'customer', name: 'Attacker', phone: '9222222222', password: 'hijacked1' } as any,
        null,
        null,
        null,
      );

      await expect(call).rejects.toThrow('This mobile number is already registered. Please log in with WhatsApp OTP.');
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('no token + existing seller phone → 400, shop untouched', async () => {
      prisma.user.findFirst.mockImplementation(async ({ where }) =>
        where.OR ? { id: 'seller-1', role: 'seller', phone: '9000000001', shop: { id: 'shop-1' } } : null,
      );

      await expect(service.register(sellerDto() as any, null, null, null)).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('no token + new phone but existing email → 400', async () => {
      prisma.user.findFirst.mockImplementation(async ({ where }) => (where.email ? victim : null));

      await expect(
        service.register({ role: 'customer', name: 'X', phone: '9333333333', email: 'victim@example.com' } as any, null, null, null),
      ).rejects.toThrow('Email is already registered');
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it("valid token updates only the token's own account, and cannot change its phone", async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'otp-user-2', role: 'customer', phone: '9444444444', isNew: true, shop: null });

      await service.register(
        { role: 'customer', name: 'Me', phone: '9222222222' } as any,
        null,
        null,
        bearer({ sub: 'otp-user-2', role: 'customer' }),
      );

      expect(prisma.user.findFirst).not.toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: expect.anything() }) }));
      const { where, data } = prisma.user.update.mock.calls[0][0];
      expect(where.id).toBe('otp-user-2');
      expect(data.phone).toBe('9444444444');
    });
  });

  describe('no passwords for customers and sellers', () => {
    it.each([
      ['customer', { role: 'customer', name: 'Ravi', phone: '9111111111' }],
      ['seller', sellerDto()],
    ])('%s registration with a password → account created without one', async (_role, dto) => {
      await service.register({ ...dto, password: 'cbez_otp_pass' } as any, null, null, null);
      expect(prisma.user.create.mock.calls[0][0].data.password).toBeNull();
    });

    it('admin Create Dealer Shop works without a password, and saves none', async () => {
      prisma.user.findUnique.mockResolvedValue(adminUser);

      const result = await service.register(sellerDto() as any, null, null, bearer({ sub: 'admin-1', role: 'admin' }));

      expect(result.success).toBe(true);
      const { data } = prisma.user.create.mock.calls[0][0];
      expect(data).toMatchObject({ role: 'seller', password: null });
    });

    it('admin Create Dealer Shop with a "Default Password" still saves none', async () => {
      prisma.user.findUnique.mockResolvedValue(adminUser);

      await service.register({ ...sellerDto(), password: 'Password123!' } as any, null, null, bearer({ sub: 'admin-1', role: 'admin' }));
      expect(prisma.user.create.mock.calls[0][0].data.password).toBeNull();
    });

    it('OTP user completing registration: an old password is cleared, a sent one is ignored', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'otp-3', role: 'seller', phone: '9555555555', isNew: true, password: 'old-hash', shop: null });

      await service.register({ ...sellerDto(), password: 'cbez_otp_pass' } as any, null, null, bearer({ sub: 'otp-3', role: 'seller' }));
      expect(prisma.user.update.mock.calls[0][0].data.password).toBeNull();
    });

    it('RegisterDto no longer rejects a short or empty password (it is ignored)', async () => {
      const errors = await validate(plainToInstance(RegisterDto, { phone: '9000000001', password: '' }));
      expect(errors.map((e) => e.property)).not.toContain('password');
    });
  });

  it('valid OTP placeholder-user token completes registration as before', async () => {
    const placeholder = { id: 'otp-user-1', role: 'customer', phone: '9123456789', isNew: true, name: null, shop: null };
    prisma.user.findUnique.mockResolvedValue(placeholder);

    const result = await service.register(
      { role: 'customer', name: 'Asha' } as any,
      null,
      null,
      bearer({ sub: 'otp-user-1', identifier: '9123456789', role: 'customer' }),
    );

    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
    const { where, data } = prisma.user.update.mock.calls[0][0];
    expect(where.id).toBe('otp-user-1');
    expect(data).toMatchObject({ name: 'Asha', role: 'customer', isNew: false, phone: '9123456789' });
    expect(result.success).toBe(true);
    expect(typeof result.data.token).toBe('string');
  });
});

describe('AuthService.login (password login is for admins only)', () => {
  const SECRET_KEY = 'unit-test-secret';
  let prisma: any;
  let otpService: any;
  let service: AuthService;
  const accounts: Record<string, any> = {};

  beforeAll(async () => {
    accounts['admin@mlx.com'] = { id: 'admin-1', role: 'admin', email: 'admin@mlx.com', name: 'Admin', password: await bcrypt.hash('Adm1n-pass', 4), shop: null };
    accounts['cust@example.com'] = { id: 'cust-1', role: 'customer', email: 'cust@example.com', name: 'C', password: await bcrypt.hash('cbez_otp_pass', 4), shop: null };
    accounts['seller@example.com'] = { id: 'seller-1', role: 'seller', email: 'seller@example.com', name: 'S', password: await bcrypt.hash('cbez_otp_pass', 4), shop: null };
    accounts['nopass@example.com'] = { id: 'cust-2', role: 'customer', email: 'nopass@example.com', name: 'N', password: null, shop: null };
  });

  beforeEach(() => {
    prisma = {
      user: { findFirst: jest.fn(async ({ where }) => (where.email ? accounts[where.email] ?? null : null)) },
    };
    otpService = {
      sanitizePhone: (phone: string) => ({ rawClean: phone, digitsOnly: phone, phoneVariants: [phone] }),
      verifyOtp: jest.fn(),
    };
    service = new AuthService(prisma, new JwtService({ secret: SECRET_KEY }), { log: jest.fn() } as any, otpService);
  });

  it('admin with the right password → logged in with a token', async () => {
    const res = await service.login({ email: 'admin@mlx.com', password: 'Adm1n-pass' } as any);
    expect(res.success).toBe(true);
    expect(typeof res.data.token).toBe('string');
    expect(res.data.user.role).toBe('admin');
  });

  it.each([
    ['admin, wrong password', 'admin@mlx.com', 'nope'],
    ['customer with "cbez_otp_pass"', 'cust@example.com', 'cbez_otp_pass'],
    ['seller with "cbez_otp_pass"', 'seller@example.com', 'cbez_otp_pass'],
    ['customer without a password', 'nopass@example.com', 'anything'],
    ['unknown email', 'nobody@example.com', 'anything'],
  ])('%s → the same generic "Invalid credentials"', async (_label, email, password) => {
    const error: any = await service.login({ email, password } as any).catch((e) => e);
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.message).toBe('Invalid credentials');
  });

  it('a role in the request does not reveal the account role', async () => {
    const error: any = await service.login({ email: 'seller@example.com', password: 'cbez_otp_pass', role: 'customer' } as any).catch((e) => e);
    expect(error.message).toBe('Invalid credentials');
  });

  it.each(['customer', 'seller'])('%s OTP login still works', async (role) => {
    otpService.verifyOtp.mockResolvedValue({ isValid: true, user: { id: `${role}-9`, role, phone: '9000000009', isNew: false, shop: null }, phone: '9000000009' });

    const res = await service.verifyOtpAndLogin('9000000009', '123456', role);

    expect(res.success).toBe(true);
    expect(typeof res.data.token).toBe('string');
    expect(res.data.role).toBe(role);
  });
});
