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
});
