import { Logger } from '@nestjs/common';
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
      expect(fetchMock).not.toHaveBeenCalled();
      expect(prisma.user.update.mock.calls[0][0].data.token).toBe('123456');
    });
  });
});
