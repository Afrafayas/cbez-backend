import { BadRequestException, INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { MulterModule } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { memoryStorage } from 'multer';
import request from 'supertest';
import { JwtStrategy } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { UploadController } from './upload.controller';
import { imageFileFilter } from './upload.module';
import { UploadService, isAllowedBase64ImageType } from './upload.service';

describe('/upload/*: login required, banners admin-only (HTTP)', () => {
  const SECRET = 'upload-spec-secret';
  const originalSecret = process.env.JWT_SECRET;
  const jwt = new JwtService({ secret: SECRET });
  let app: INestApplication;

  const users: Record<string, any> = {
    'admin-1': { id: 'admin-1', role: 'admin' },
    'seller-1': { id: 'seller-1', role: 'seller' },
    'cust-1': { id: 'cust-1', role: 'customer' },
  };
  const auth = (id: string) => ({ Authorization: `Bearer ${jwt.sign({ sub: id, role: users[id].role })}` });

  const fileResponse = { url: 'https://bucket/x.jpg', path: 'x', filename: 'x.jpg', originalName: 'x.jpg', mimetype: 'image/jpeg', size: 3, provider: 's3' };
  const uploadService = {
    formatFileResponseAsync: jest.fn(async () => fileResponse),
    formatMultipleFilesResponseAsync: jest.fn(async () => ({ urls: [fileResponse.url], files: [fileResponse] })),
    uploadBase64Image: jest.fn(async () => 'https://bucket/products/x.jpg'),
  };
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const DATA_URL = 'data:image/jpeg;base64,/9j/2Q==';

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        MulterModule.register({ storage: memoryStorage(), fileFilter: imageFileFilter }),
      ],
      controllers: [UploadController],
      providers: [
        JwtStrategy,
        { provide: PrismaService, useValue: { user: { findUnique: jest.fn(async ({ where }) => users[where.id] ?? null) } } },
        { provide: UploadService, useValue: uploadService },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  beforeEach(() => jest.clearAllMocks());

  const http = () => request(app.getHttpServer());

  it.each(['single', 'multiple', 'shop', 'product', 'category', 'brand'])(
    'POST /upload/%s without a token: 401, nothing uploaded',
    async (route) => {
      await http().post(`/upload/${route}`).attach('files', JPEG, 'a.jpg').expect(401);
      expect(uploadService.formatFileResponseAsync).not.toHaveBeenCalled();
      expect(uploadService.formatMultipleFilesResponseAsync).not.toHaveBeenCalled();
    },
  );

  it('POST /upload/base64 without a token: 401, nothing uploaded', async () => {
    await http().post('/upload/base64').send({ image: DATA_URL, folder: 'products' }).expect(401);
    expect(uploadService.uploadBase64Image).not.toHaveBeenCalled();
  });

  it('invalid token: 401', async () => {
    await http().post('/upload/base64').set({ Authorization: 'Bearer nope' }).send({ image: DATA_URL }).expect(401);
  });

  it('seller: product photos upload (base64 and file)', async () => {
    const res = await http().post('/upload/base64').set(auth('seller-1')).send({ image: DATA_URL, folder: 'products' }).expect(201);
    expect(res.body.data.url).toBe('https://bucket/products/x.jpg');
    await http().post('/upload/product').set(auth('seller-1')).attach('files', JPEG, 'a.jpg').expect(201);
    await http().post('/upload/single?folder=products').set(auth('seller-1')).attach('file', JPEG, 'a.jpg').expect(201);
  });

  it.each(['seller-1', 'cust-1'])('%s: banners folder is 403 on single, multiple and base64', async (id) => {
    await http().post('/upload/single?folder=banners').set(auth(id)).attach('file', JPEG, 'a.jpg').expect(403);
    await http().post('/upload/multiple?folder=banners').set(auth(id)).attach('files', JPEG, 'a.jpg').expect(403);
    await http().post('/upload/base64').set(auth(id)).send({ image: DATA_URL, folder: 'banners' }).expect(403);
    await http().post('/upload/base64').set(auth(id)).send({ images: [DATA_URL], folder: 'Banners' }).expect(403);
    expect(uploadService.formatFileResponseAsync).not.toHaveBeenCalled();
    expect(uploadService.uploadBase64Image).not.toHaveBeenCalled();
  });

  it('admin: banners folder passes the role check (then the banner size check applies)', async () => {
    // The 4-byte test JPEG is not a valid banner, so the banner validator answers 400, not 403.
    await http().post('/upload/single?folder=banners').set(auth('admin-1')).attach('file', JPEG, 'a.jpg').expect(400);
    await http().post('/upload/base64').set(auth('admin-1')).send({ image: DATA_URL, folder: 'banners' }).expect(400);
  });

  it('SVG files are rejected', async () => {
    await http()
      .post('/upload/single?folder=products')
      .set(auth('seller-1'))
      .attach('file', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { filename: 'a.svg', contentType: 'image/svg+xml' })
      .expect(400);
    expect(uploadService.formatFileResponseAsync).not.toHaveBeenCalled();
  });
});

describe('base64 uploads: images only, no SVG', () => {
  it('isAllowedBase64ImageType', () => {
    for (const t of ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'IMAGE/JPEG']) {
      expect(isAllowedBase64ImageType(t)).toBe(true);
    }
    for (const t of ['image/svg+xml', 'text/html', 'application/pdf', 'application/javascript', '']) {
      expect(isAllowedBase64ImageType(t)).toBe(false);
    }
  });

  it('uploadBase64Image rejects HTML and SVG before uploading; URLs pass through', async () => {
    const service = new UploadService();
    const html = `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    await expect(service.uploadBase64Image(html, 'products')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.uploadBase64Image(svg, 'products')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.uploadBase64Image('https://bucket/a.jpg', 'products')).resolves.toBe('https://bucket/a.jpg');
  });
});
