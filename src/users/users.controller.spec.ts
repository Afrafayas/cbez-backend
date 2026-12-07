import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

// HTTP-level tests: real controller, guards and JwtStrategy; UsersService is mocked.
describe('UsersController access control', () => {
  const SECRET = 'users-spec-secret';
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;

  const users: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin' },
    'cust-1': { id: 'cust-1', role: 'customer' },
    'cust-2': { id: 'cust-2', role: 'customer' },
    'seller-1': { id: 'seller-1', role: 'seller' },
  };
  const auth = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ sub: id, role: users[id].role })}` });
  const forged = { Authorization: `Bearer ${new JwtService({ secret: 'wrong' }).sign({ sub: 'admin-1', role: 'admin' })}` };

  const usersService = {
    findAll: jest.fn(async () => ({ success: true, data: { users: [] } })),
    findOne: jest.fn(async (id: string) => ({ success: true, data: { user: { id } } })),
    update: jest.fn(async (id: string) => ({ success: true, data: { user: { id } } })),
    remove: jest.fn(async (id: string) => ({ success: true, data: { id } })),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
      controllers: [UsersController],
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) } } },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    // Same validation as main.ts.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  beforeEach(() => jest.clearAllMocks());

  const http = () => request(app.getHttpServer());

  describe('GET /users (admin only)', () => {
    it('no token → 401', () => http().get('/users').expect(401));
    it('forged token → 401', () => http().get('/users').set(forged).expect(401));
    it.each(['cust-1', 'seller-1'])('%s → 403', (u) => http().get('/users').set(auth(u)).expect(403));
    it('admin → 200', async () => {
      await http().get('/users?role=seller').set(auth('admin-1')).expect(200);
      expect(usersService.findAll).toHaveBeenCalledWith({ role: 'seller', search: undefined });
    });
  });

  describe('GET /users/:id (self or admin)', () => {
    it('no token → 401', () => http().get('/users/cust-1').expect(401));
    it('other user → 403', async () => {
      await http().get('/users/cust-1').set(auth('cust-2')).expect(403);
      expect(usersService.findOne).not.toHaveBeenCalled();
    });
    it('self → 200', async () => {
      await http().get('/users/cust-1').set(auth('cust-1')).expect(200);
      expect(usersService.findOne).toHaveBeenCalledWith('cust-1');
    });
    it('"me" → own account', async () => {
      await http().get('/users/me').set(auth('cust-2')).expect(200);
      expect(usersService.findOne).toHaveBeenCalledWith('cust-2');
    });
    it('admin → any user', async () => {
      await http().get('/users/cust-1').set(auth('admin-1')).expect(200);
      expect(usersService.findOne).toHaveBeenCalledWith('cust-1');
    });
  });

  describe('PUT /users/:id (self or admin)', () => {
    it('no token → 401', async () => {
      await http().put('/users/cust-1').send({ name: 'X' }).expect(401);
      expect(usersService.update).not.toHaveBeenCalled();
    });
    it('other user → 403', async () => {
      await http().put('/users/cust-1').set(auth('cust-2')).send({ name: 'Hijack' }).expect(403);
      expect(usersService.update).not.toHaveBeenCalled();
    });
    it('self → updates own profile', async () => {
      await http().put('/users/cust-1').set(auth('cust-1')).send({ name: 'New', latitude: 9.9, longitude: 76.2 }).expect(200);
      expect(usersService.update).toHaveBeenCalledWith('cust-1', { name: 'New', latitude: 9.9, longitude: 76.2 });
    });
    it('self cannot change own role → 403', async () => {
      await http().put('/users/cust-1').set(auth('cust-1')).send({ role: 'admin' }).expect(403);
      await http().put('/users/seller-1').set(auth('seller-1')).send({ role: 'customer' }).expect(403);
      expect(usersService.update).not.toHaveBeenCalled();
    });
    it('self sending their current role → allowed, role ignored', async () => {
      await http().put('/users/cust-1').set(auth('cust-1')).send({ name: 'N', role: 'customer' }).expect(200);
      expect(usersService.update).toHaveBeenCalledWith('cust-1', { name: 'N' });
    });
    it.each(['isApproved', 'verified', 'isNew'])('unknown privileged field %s → 400', async (field) => {
      await http().put('/users/cust-1').set(auth('cust-1')).send({ [field]: true }).expect(400);
      expect(usersService.update).not.toHaveBeenCalled();
    });
    it('admin → can update any user, including role', async () => {
      await http().put('/users/cust-1').set(auth('admin-1')).send({ role: 'seller' }).expect(200);
      expect(usersService.update).toHaveBeenCalledWith('cust-1', { role: 'seller' });
    });
  });

  describe('DELETE /users/:id (admin only)', () => {
    it('no token → 401', () => http().delete('/users/cust-1').expect(401));
    it.each([
      ['other user', 'cust-2'],
      ['self', 'cust-1'],
      ['seller', 'seller-1'],
    ])('%s → 403', async (_label, u) => {
      await http().delete('/users/cust-1').set(auth(u)).expect(403);
      expect(usersService.remove).not.toHaveBeenCalled();
    });
    it('admin → deletes', async () => {
      await http().delete('/users/cust-1').set(auth('admin-1')).expect(200);
      expect(usersService.remove).toHaveBeenCalledWith('cust-1');
    });
  });
});
