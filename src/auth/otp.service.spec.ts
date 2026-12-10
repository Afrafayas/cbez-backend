import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { OtpService } from './otp.service';

// Unit tests for OtpService.sendOtp / verifyOtp. The database and the WhatsApp HTTP call are
// mocked: no real OTP is sent and nothing is written anywhere.
describe('OtpService', () => {
  const ENV_KEYS = ['EXPOSE_DEV_OTP', 'NODE_ENV', 'WHATSAPP_AUTH_TOKEN'] as const;
  const savedEnv: Record<string, string | undefined> = {};

  let prisma: any;
  let fetchMock: jest.Mock;

  const userWith = (overrides: Record<string, any> = {}) => ({
    id: 'u-1',
    phone: '9876543210',
    name: 'Existing',
    role: 'customer',
    isNew: false,
    token: null,
    tokenExpiry: null,
    shop: null,
    ...overrides,
  });

  const makeService = () => new OtpService(prisma);

  beforeEach(() => {
    jest.useFakeTimers();
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    delete process.env.EXPOSE_DEV_OTP;
    process.env.WHATSAPP_AUTH_TOKEN = 'test-whatsapp-token';

    prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => userWith({ id: 'new-1', ...data, shop: data.shop?.create ?? null })),
        update: jest.fn(async ({ where, data }) => userWith({ id: where.id, ...data })),
      },
      shop: { create: jest.fn(async ({ data }) => ({ id: 'shop-new', ...data })) },
    };

    fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ success: true }) }));
    (global as any).fetch = fetchMock;
  });

  afterEach(() => {
    jest.useRealTimers();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  describe('devOtp in the send response', () => {
    it('is not returned by default (even outside production)', async () => {
      process.env.NODE_ENV = 'development';
      const res: any = await makeService().sendOtp('9876543210', 'customer');
      expect(res.devOtp).toBeUndefined();
    });

    it('is not returned for any value other than "true"', async () => {
      process.env.EXPOSE_DEV_OTP = '1';
      const res: any = await makeService().sendOtp('9876543210', 'customer');
      expect(res.devOtp).toBeUndefined();
    });

    it('is returned only when EXPOSE_DEV_OTP=true', async () => {
      process.env.EXPOSE_DEV_OTP = 'true';
      const res: any = await makeService().sendOtp('9876543210', 'customer');
      expect(res.devOtp).toMatch(/^\d{6}$/);
    });

    it('EXPOSE_DEV_OTP=true → WhatsApp is not called, devOtp matches the stored OTP', async () => {
      process.env.EXPOSE_DEV_OTP = 'true';
      const res: any = await makeService().sendOtp('9123456789', 'customer');
      expect(fetchMock).not.toHaveBeenCalled();
      expect(res.success).toBe(true);
      expect(res.devOtp).toBe(prisma.user.create.mock.calls[0][0].data.token);
    });

    it('EXPOSE_DEV_OTP=true + missing WHATSAPP_AUTH_TOKEN → no 503, devOtp returned, WhatsApp not called', async () => {
      process.env.EXPOSE_DEV_OTP = 'true';
      delete process.env.WHATSAPP_AUTH_TOKEN;
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      const res: any = await makeService().sendOtp('9876543210', 'seller');

      expect(res.success).toBe(true);
      expect(res.devOtp).toMatch(/^\d{6}$/);
      expect(fetchMock).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('NODE_ENV=production + EXPOSE_DEV_OTP=true → ignored: WhatsApp is called, no devOtp', async () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPOSE_DEV_OTP = 'true';

      const res: any = await makeService().sendOtp('9876543210', 'customer');

      expect(res.success).toBe(true);
      expect(res.devOtp).toBeUndefined();
      expect(res.message).not.toMatch(/dev mode/i);
      expect(fetchMock).toHaveBeenCalled();
    });

    it('NODE_ENV=production + EXPOSE_DEV_OTP=true + missing WHATSAPP_AUTH_TOKEN → 503, no devOtp', async () => {
      process.env.NODE_ENV = 'production';
      process.env.EXPOSE_DEV_OTP = 'true';
      delete process.env.WHATSAPP_AUTH_TOKEN;
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(makeService().sendOtp('9876543210', 'customer')).rejects.toThrow(ServiceUnavailableException);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('send response reveals nothing about the account', () => {
    const SEND_KEYS = ['expiresIn', 'message', 'resendCooldown', 'success'];

    it.each([
      ['an unregistered number', null, 'customer'],
      ['a registered customer', userWith({ role: 'customer' }), 'customer'],
      ['an isNew placeholder', userWith({ role: 'customer', isNew: true }), 'customer'],
      ['a registered seller', userWith({ role: 'seller', shop: { id: 's-1' } }), 'seller'],
    ])('%s → only success, message, expiresIn, resendCooldown', async (_label, existing, role) => {
      prisma.user.findFirst.mockResolvedValue(existing);

      const res = await makeService().sendOtp('9876543210', role);

      expect(Object.keys(res).sort()).toEqual(SEND_KEYS);
      expect(res).toMatchObject({ success: true, expiresIn: 300, resendCooldown: 60 });
    });
  });

  describe('role mismatch is rejected at send, before any OTP (client requirement, bug #16)', () => {
    it.each([
      ['customer number on Dealer login', 'customer', 'seller', 'This mobile number is registered as a customer.'],
      ['seller number on Customer login', 'seller', 'customer', 'This mobile number is registered as a seller.'],
      ['admin number on Customer login (role not revealed)', 'admin', 'customer', 'This mobile number is not registered as a customer.'],
    ])('%s → 400 with the role message, no OTP stored or sent', async (_label, existingRole, askedRole, message) => {
      process.env.EXPOSE_DEV_OTP = 'true';
      prisma.user.findFirst.mockResolvedValue(
        userWith({ id: 'secret-id', name: 'Secret Name', role: existingRole, shop: existingRole === 'seller' ? { id: 's-1' } : null }),
      );

      const error: any = await makeService().sendOtp('9876543210', askedRole).catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.message).toBe(message);
      expect(error.message).not.toMatch(/secret-id|Secret Name/);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.shop.create).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a rejected mismatch does not start the resend cooldown', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(userWith({ role: 'customer' }));
      const service = makeService();
      await expect(service.sendOtp('9876543210', 'seller')).rejects.toThrow(BadRequestException);

      prisma.user.findFirst.mockResolvedValueOnce(userWith({ role: 'customer' }));
      await expect(service.sendOtp('9876543210', 'customer')).resolves.toMatchObject({ success: true });
    });

    it('registered seller without a shop still gets one when the role matches (unchanged)', async () => {
      prisma.user.findFirst.mockResolvedValue(userWith({ role: 'seller', shop: null }));

      await makeService().sendOtp('9876543210', 'seller');
      expect(prisma.shop.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('verifyOtp checks the role only after the OTP is proven', () => {
    const future = () => new Date(Date.now() + 60_000);

    it('wrong OTP + wrong role → "Invalid OTP" (the role is not revealed)', async () => {
      prisma.user.findFirst.mockResolvedValue(userWith({ role: 'seller', token: '111111', tokenExpiry: future() }));

      const error: any = await makeService().verifyOtp('9876543210', '999999', 'customer').catch((e) => e);
      expect(error.message).toMatch(/Invalid OTP/);
      expect(error.message).not.toMatch(/registered as|seller/);
    });

    it('correct OTP + wrong role → role error, OTP kept so the owner can retry with the right role', async () => {
      prisma.user.findFirst.mockResolvedValue(userWith({ role: 'seller', token: '111111', tokenExpiry: future() }));

      await expect(makeService().verifyOtp('9876543210', '111111', 'customer')).rejects.toThrow(
        'This mobile number is registered as a seller.',
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('correct OTP + right role → valid, OTP cleared', async () => {
      prisma.user.findFirst.mockResolvedValue(userWith({ role: 'seller', token: '111111', tokenExpiry: future() }));

      const res = await makeService().verifyOtp('9876543210', '111111', 'seller');
      expect(res.isValid).toBe(true);
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ token: null, tokenExpiry: null });
    });
  });

  describe('OTP codes never appear in logs', () => {
    const captureLogs = () =>
      (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
        jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
      );
    const allLogged = (spies: jest.SpyInstance[]) => spies.flatMap((s) => s.mock.calls.flat()).map(String).join('\n');
    const sentCode = () => prisma.user.update.mock.calls[0]?.[0]?.data?.token ?? prisma.user.create.mock.calls[0]?.[0]?.data?.token;

    it.each([
      ['successful send, API echoes the message', { ok: true, status: 200, body: { success: true, echo: 'MSG' } }],
      ['API error, body echoes the message', { ok: false, status: 400, body: { success: false, detail: 'MSG' } }],
    ])('%s → code not logged', async (_label, api) => {
      fetchMock.mockImplementation(async (url: string) => {
        const text = decodeURIComponent(String(url).split('messageText=')[1]);
        const body = JSON.parse(JSON.stringify(api.body).replace('MSG', text));
        return { ok: api.ok, status: api.status, json: async () => body };
      });
      prisma.user.findFirst.mockResolvedValue(userWith());
      const spies = captureLogs();

      await makeService().sendOtp('9876543210', 'customer');

      const code = sentCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(allLogged(spies)).not.toContain(code);
      expect(allLogged(spies)).not.toContain('test-whatsapp-token');
      spies.forEach((s) => s.mockRestore());
    });

    it('network failure → code and URL not logged', async () => {
      fetchMock.mockImplementation(async (url: string) => {
        throw Object.assign(new TypeError(`fetch failed for ${url}`), { cause: { code: 'ECONNREFUSED' } });
      });
      const spies = captureLogs();

      await makeService().sendOtp('9876543210', 'customer');

      const logged = allLogged(spies);
      expect(logged).not.toContain(sentCode());
      expect(logged).not.toContain('messageText');
      expect(logged).toContain('ECONNREFUSED');
      spies.forEach((s) => s.mockRestore());
    });

    it('new user (create path) → code not logged', async () => {
      const spies = captureLogs();
      await makeService().sendOtp('9123400000', 'seller');
      expect(allLogged(spies)).not.toContain(sentCode());
      spies.forEach((s) => s.mockRestore());
    });
  });

  describe('WhatsApp auth token comes from env only', () => {
    it('uses WHATSAPP_AUTH_TOKEN from env for delivery, and never logs it', async () => {
      const logSpies = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined));

      await makeService().sendOtp('9876543210', 'customer');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toContain('authToken=test-whatsapp-token');
      const logged = logSpies.flatMap((s) => s.mock.calls.flat()).map(String).join('\n');
      expect(logged).not.toContain('test-whatsapp-token');
      logSpies.forEach((s) => s.mockRestore());
    });

    it('missing token → 503 on send, nothing written, nothing sent', async () => {
      delete process.env.WHATSAPP_AUTH_TOKEN;
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const service = makeService();

      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('WHATSAPP_AUTH_TOKEN is not set'));
      await expect(service.sendOtp('9876543210', 'customer')).rejects.toMatchObject({ status: 503 });
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('the WhatsApp message names MLX Market', async () => {
      await makeService().sendOtp('9876543210', 'customer');
      const text = decodeURIComponent(String(fetchMock.mock.calls[0][0]).split('messageText=')[1]);
      expect(text).toMatch(/^Your MLX Market verification OTP is: \d{6}\./);
      expect(text).not.toMatch(/MLX DIRECT/i);
    });

    it('the old hard-coded token is gone from the service', () => {
      // Read the service source: no hard-coded fallback value may follow WHATSAPP_AUTH_TOKEN.
      const source = require('fs').readFileSync(require.resolve('./otp.service.ts'), 'utf8');
      expect(source).not.toMatch(/WHATSAPP_AUTH_TOKEN\s*\|\|\s*'[0-9a-f]{16,}'/);
    });

    it('missing token: the fixed test number still works (OTP 123456, no delivery attempted)', async () => {
      delete process.env.WHATSAPP_AUTH_TOKEN;
      prisma.user.findFirst.mockResolvedValue(userWith({ phone: '9961624063' }));
      const service = makeService();

      const res = await service.sendOtp('9961624063', 'customer');

      expect(res.success).toBe(true);
      expect(Object.keys(res).sort()).toEqual(['expiresIn', 'message', 'resendCooldown', 'success']);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(prisma.user.update.mock.calls[0][0].data.token).toBe('123456');
    });
  });
});
