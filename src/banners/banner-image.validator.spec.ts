import { BadRequestException } from '@nestjs/common';
import { UploadController } from '../upload/upload.controller';
import { BannersService } from './banners.service';
import {
  BANNER_FILE_SIZE_MESSAGE,
  BANNER_TYPE_MESSAGE,
  bannerSizeMessage,
  isBannerFolder,
  isBannerSizeOk,
  validateBannerDataUrl,
  validateBannerImageBuffer,
} from './banner-image.validator';

// Smallest headers image-size can read.
const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8;
  b[25] = 2;
  return b;
};
const jpg = (w: number, h: number) => {
  const b = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  b.writeUInt16BE(h, 7);
  b.writeUInt16BE(w, 9);
  return b;
};
const gif = (w: number, h: number) => {
  const b = Buffer.alloc(13);
  b.write('GIF89a', 0, 'ascii');
  b.writeUInt16LE(w, 6);
  b.writeUInt16LE(h, 8);
  return b;
};
const dataUrl = (buf: Buffer, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`;

const expect400 = (fn: () => unknown, message: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    expect((e as BadRequestException).message).toBe(message);
    return;
  }
  throw new Error('expected a BadRequestException');
};

describe('banner image rule', () => {
  it('accepts the recommended, minimum and edge-of-tolerance sizes', () => {
    expect(isBannerSizeOk(1920, 800)).toBe(true);
    expect(isBannerSizeOk(1600, 667)).toBe(true);
    // #33: 1600 / 2.4 = 666.67 – the client's 1600 × 666 (ratio 2.402) must pass; one pixel less is too small.
    expect(isBannerSizeOk(1600, 666)).toBe(true);
    expect(isBannerSizeOk(1600, 665)).toBe(false);
    expect(isBannerSizeOk(2400, 1000)).toBe(true);
    // Tolerance is 2.4 ± 2% = 2.352 to 2.448.
    expect(isBannerSizeOk(1920, 785)).toBe(true); // 2.446
    expect(isBannerSizeOk(1920, 816)).toBe(true); // 2.353
    expect(isBannerSizeOk(1920, 784)).toBe(false); // 2.449
    expect(isBannerSizeOk(1920, 817)).toBe(false); // 2.350
  });

  it('rejects too small, wrong ratio and portrait images', () => {
    expect(isBannerSizeOk(1200, 500)).toBe(false); // right ratio, too small
    expect(isBannerSizeOk(1920, 1080)).toBe(false); // 16:9
    expect(isBannerSizeOk(1920, 780)).toBe(false); // 2.46
    expect(isBannerSizeOk(1920, 820)).toBe(false); // 2.34
    expect(isBannerSizeOk(1122, 1402)).toBe(false); // today's portrait banner
    expect(isBannerSizeOk(0, 0)).toBe(false);
  });

  it('validateBannerImageBuffer passes PNG and JPEG files of the right size', () => {
    expect(() => validateBannerImageBuffer(png(1920, 800), 'image/png')).not.toThrow();
    expect(() => validateBannerImageBuffer(jpg(1600, 667), 'image/jpeg')).not.toThrow();
    expect(() => validateBannerImageBuffer(jpg(1600, 666), 'image/jpeg')).not.toThrow();
  });

  it('gives the size message with the real width × height', () => {
    expect400(() => validateBannerImageBuffer(jpg(1122, 1402), 'image/jpeg'), bannerSizeMessage(1122, 1402));
    expect(bannerSizeMessage(1122, 1402)).toBe(
      'Banner image must be landscape 1920 × 800 px (minimum 1600 × 666, ratio 2.4:1). Your image is 1122 × 1402.',
    );
  });

  it('rejects other types (by MIME and by real content) and unreadable files', () => {
    expect400(() => validateBannerImageBuffer(gif(1920, 800), 'image/gif'), BANNER_TYPE_MESSAGE);
    expect400(() => validateBannerImageBuffer(gif(1920, 800)), BANNER_TYPE_MESSAGE); // no MIME given, content is GIF
    expect400(() => validateBannerImageBuffer(Buffer.from('not an image'), 'image/png'), BANNER_TYPE_MESSAGE);
    expect400(() => validateBannerImageBuffer(Buffer.alloc(0)), BANNER_TYPE_MESSAGE);
  });

  it('rejects files over 5 MB', () => {
    const big = Buffer.concat([png(1920, 800), Buffer.alloc(5 * 1024 * 1024)]);
    expect400(() => validateBannerImageBuffer(big, 'image/png'), BANNER_FILE_SIZE_MESSAGE);
  });

  it('validateBannerDataUrl checks data URLs and ignores http URLs', () => {
    expect(() => validateBannerDataUrl(dataUrl(png(1920, 800)))).not.toThrow();
    expect400(() => validateBannerDataUrl(dataUrl(png(800, 800))), bannerSizeMessage(800, 800));
    expect(() => validateBannerDataUrl('https://example.com/old-banner.jpg')).not.toThrow();
    expect400(() => validateBannerDataUrl('data:image/png;nope'), BANNER_TYPE_MESSAGE);
  });

  it('isBannerFolder', () => {
    expect(isBannerFolder('banners')).toBe(true);
    expect(isBannerFolder('Banners')).toBe(true);
    expect(isBannerFolder('products')).toBe(false);
    expect(isBannerFolder(undefined)).toBe(false);
  });
});

describe('upload endpoints: banner folder only', () => {
  const uploadService = {
    formatFileResponseAsync: jest.fn(async () => ({ url: 'https://s3/x.png' })),
    formatMultipleFilesResponseAsync: jest.fn(async () => ({ urls: ['https://s3/x.png'] })),
    uploadBase64Image: jest.fn(async () => 'https://s3/x.png'),
  };
  const controller = new UploadController(uploadService as any);
  const file = (buf: Buffer, mimetype = 'image/png') => ({ buffer: buf, mimetype, size: buf.length, originalname: 'a.png' }) as any;
  // Banner uploads are admin-only (#27); these tests are about the image check.
  const req = { user: { role: 'admin' } } as any;

  beforeEach(() => jest.clearAllMocks());

  it('single: rejects a wrong-size banner before uploading it', async () => {
    await expect(controller.uploadSingle([file(png(1600, 900))], req, 'banners')).rejects.toThrow(
      bannerSizeMessage(1600, 900),
    );
    expect(uploadService.formatFileResponseAsync).not.toHaveBeenCalled();
  });

  it('single: uploads a correct banner', async () => {
    await expect(controller.uploadSingle([file(png(1920, 800))], req, 'banners')).resolves.toMatchObject({ success: true });
    expect(uploadService.formatFileResponseAsync).toHaveBeenCalled();
  });

  it('single: other folders are not checked', async () => {
    await expect(controller.uploadSingle([file(png(500, 900))], req, 'products')).resolves.toMatchObject({ success: true });
  });

  it('base64 and multiple: banner folder is checked', async () => {
    await expect(controller.uploadBase64(req, dataUrl(png(800, 800)), 'banners')).rejects.toThrow(BadRequestException);
    await expect(controller.uploadBase64(req, undefined as any, 'banners', [dataUrl(png(800, 800))])).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.uploadMultiple([file(png(800, 800))], req, 'banners')).rejects.toThrow(BadRequestException);
    expect(uploadService.uploadBase64Image).not.toHaveBeenCalled();
    await expect(controller.uploadBase64(req, dataUrl(png(800, 800)), 'products')).resolves.toMatchObject({ success: true });
  });
});

describe('BannersService: image check on create/update', () => {
  const existing = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', type: 'banner', shopId: null, image: 'https://s3/old-portrait.jpg' };
  const prisma = {
    banner: {
      create: jest.fn(async ({ data }) => ({ id: 'new', ...data })),
      findFirst: jest.fn(async () => existing),
      update: jest.fn(async ({ data }) => ({ ...existing, ...data })),
    },
    shop: { findUnique: jest.fn() },
  };
  const uploadService = { uploadBase64Image: jest.fn(async () => 'https://s3/new.png') };
  const service = new BannersService(prisma as any, uploadService as any);

  beforeEach(() => jest.clearAllMocks());

  it('create: rejects a wrong-size base64 image and saves nothing', async () => {
    await expect(service.create({ title: 'T', type: 'banner', image: dataUrl(png(1600, 900)) })).rejects.toThrow(
      bannerSizeMessage(1600, 900),
    );
    expect(uploadService.uploadBase64Image).not.toHaveBeenCalled();
    expect(prisma.banner.create).not.toHaveBeenCalled();
  });

  it('create: accepts a correct base64 image and an already uploaded URL', async () => {
    await expect(service.create({ title: 'T', type: 'banner', image: dataUrl(png(1920, 800)) })).resolves.toMatchObject({
      success: true,
    });
    await expect(service.create({ title: 'T', type: 'banner', image: 'https://s3/up.png' })).resolves.toMatchObject({
      success: true,
    });
  });

  it('update: an old banner keeps its wrong-size image when the image is not changed', async () => {
    await expect(service.update(existing.id, { title: 'New title' })).resolves.toMatchObject({ success: true });
    await expect(service.update(existing.id, { title: 'New title', image: existing.image })).resolves.toMatchObject({
      success: true,
    });
  });

  it('update: a new wrong-size base64 image is rejected', async () => {
    await expect(service.update(existing.id, { image: dataUrl(png(800, 800)) })).rejects.toThrow(BadRequestException);
    expect(prisma.banner.update).not.toHaveBeenCalled();
  });
});
