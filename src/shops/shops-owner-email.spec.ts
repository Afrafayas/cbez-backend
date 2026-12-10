import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateShopDto } from './dto/create-shop.dto';
import { ShopsService } from './shops.service';

// Bug #22: the seller's email (entered in the shop profile) is saved on the owner's user
// account, so profileCompletion counts "Email Address". Prisma is mocked: nothing is written.
describe('ShopsService.createOrUpdateForOwner – owner email', () => {
  let prisma: any;
  let service: ShopsService;
  let ownerEmail: string | null;

  const existingShop = {
    id: 'shop-1',
    ownerId: 'owner-1',
    name: 'AUTOTEST Shop',
    ownerName: 'Owner',
    profileImage: 'img.png',
    address: '1 Road',
    city: 'Kochi',
    district: 'Ernakulam',
    country: 'India',
    aadhaarNumber: '123412341234',
    panNumber: 'ABCDE1234F',
    latitude: 9.9,
    longitude: 76.2,
    verified: false,
    subscription: null,
    queuedSubscriptions: [],
    _count: { products: 0 },
  };

  beforeEach(() => {
    ownerEmail = null;
    prisma = {
      shop: {
        findUnique: jest.fn().mockResolvedValue(existingShop),
        update: jest.fn(async ({ data }) => ({
          ...existingShop,
          ...data,
          owner: { id: 'owner-1', email: ownerEmail, role: 'seller' },
        })),
        create: jest.fn(),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn(async ({ data }) => {
          if (data.email !== undefined) ownerEmail = data.email;
          return { id: 'owner-1', ...data };
        }),
      },
    };
    const activityLogs = { log: jest.fn() };
    const upload = { uploadBase64Image: jest.fn() };
    service = new ShopsService(prisma, activityLogs as any, {} as any, upload as any);
  });

  it('saves the email on the owner account (not on the shop) and counts it in profileCompletion', async () => {
    const res: any = await service.createOrUpdateForOwner('owner-1', { email: 'seller@example.com' } as any);

    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'owner-1' }, data: { email: 'seller@example.com' } });
    expect(prisma.shop.update.mock.calls[0][0].data).not.toHaveProperty('email');
    const completion = res.data.shop.profileCompletion;
    expect(completion.completedFields).toContain('Email Address');
    expect(completion.missingFields).not.toContain('Email Address');
  });

  it('without email: completion does not count Email, and no email is written', async () => {
    const res: any = await service.createOrUpdateForOwner('owner-1', { city: 'Kochi' } as any);

    expect(prisma.user.update.mock.calls.some(([arg]: any) => arg.data.email !== undefined)).toBe(false);
    expect(res.data.shop.profileCompletion.missingFields).toContain('Email Address');
  });

  it('email used by another account → 400, nothing saved', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'someone-else' });

    await expect(
      service.createOrUpdateForOwner('owner-1', { email: 'taken@example.com' } as any),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.shop.update).not.toHaveBeenCalled();
  });

  it('DTO: trims email, empty means no change, invalid email → error', async () => {
    const trimmed = plainToInstance(CreateShopDto, { email: '  a@b.co ' });
    expect(trimmed.email).toBe('a@b.co');
    expect(await validate(trimmed)).toHaveLength(0);

    const empty = plainToInstance(CreateShopDto, { email: '' });
    expect(empty.email).toBeUndefined();
    expect(await validate(empty)).toHaveLength(0);

    const bad = await validate(plainToInstance(CreateShopDto, { email: 'not-an-email' }));
    expect(bad.map((e) => e.property)).toContain('email');
  });
});
