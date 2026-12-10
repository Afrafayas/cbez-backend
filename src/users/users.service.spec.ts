import * as bcrypt from 'bcrypt';
import { UsersService } from './users.service';

jest.mock('../shops/shop-profile.helper', () => ({
  formatUserModel: (user: any) => user,
  stripPlaceholderEmail: (email: any) => email,
}));

// Password rules on PUT /users/:id: only admin accounts may have a password.
describe('UsersService.update password rules', () => {
  let prisma: any;
  let service: UsersService;
  const stored: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin', password: 'old-admin-hash' },
    'cust-1': { id: 'cust-1', role: 'customer', password: null },
    'cust-legacy': { id: 'cust-legacy', role: 'customer', password: 'hash-of-cbez_otp_pass' },
    'seller-1': { id: 'seller-1', role: 'seller', password: null },
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(async ({ where }) => (where.id ? stored[where.id] ?? null : null)),
        update: jest.fn(async ({ where, data }) => ({ ...stored[where.id], ...data, shop: null })),
      },
      shop: { update: jest.fn() },
    };
    service = new UsersService(prisma);
  });

  it('admin can set a password (saved as a bcrypt hash)', async () => {
    await service.update('admin-1', { password: 'N3w-admin-pass' });
    const { data } = prisma.user.update.mock.calls[0][0];
    expect(data.password).not.toBe('N3w-admin-pass');
    expect(await bcrypt.compare('N3w-admin-pass', data.password)).toBe(true);
  });

  it.each(['cust-1', 'seller-1'])('%s sending a password → 400, nothing saved', async (id) => {
    await expect(service.update(id, { password: 'cbez_otp_pass' })).rejects.toThrow(
      'Only admin accounts can have a password',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('customer profile update clears an old password left from earlier sign-ups', async () => {
    await service.update('cust-legacy', { name: 'Asha' });
    expect(prisma.user.update.mock.calls[0][0].data.password).toBeNull();
  });

  it('changing an admin to customer clears the password', async () => {
    await service.update('admin-1', { role: 'customer' });
    expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({ role: 'customer', password: null });
  });

  it('a normal customer update does not touch the password field', async () => {
    await service.update('cust-1', { name: 'Ravi' });
    expect(prisma.user.update.mock.calls[0][0].data).not.toHaveProperty('password');
  });
});
