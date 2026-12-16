import { BadRequestException } from '@nestjs/common';
import { imageSize } from 'image-size';

/**
 * Hero banner image rule. The banner box on the website has exactly this shape and the image is
 * never cropped, so the image must match it. Keep in sync with the admin panel
 * (MLX-Admin-Panel-latest/src/utils/bannerImageRule.ts).
 */
export const BANNER_IMAGE_RULE = {
  recommendedWidth: 1920,
  recommendedHeight: 800,
  minWidth: 1600,
  minHeight: 666, // 1600 / 2.4 = 666.67, rounded down so 1600 × 666 passes
  ratio: 2.4,
  ratioTolerance: 0.02, // ±2% → about 2.35 to 2.45
  maxBytes: 5 * 1024 * 1024,
  types: ['jpg', 'png', 'webp'] as const,
  mimeTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'],
};

export const BANNER_FOLDER = 'banners';

export function bannerSizeMessage(width: number, height: number): string {
  return `Banner image must be landscape 1920 × 800 px (minimum 1600 × 666, ratio 2.4:1). Your image is ${width} × ${height}.`;
}

export const BANNER_TYPE_MESSAGE = 'Banner image must be a JPG, PNG or WebP file.';
export const BANNER_FILE_SIZE_MESSAGE = 'Banner image must be 5 MB or smaller.';

/** True when width × height fits the banner rule (minimum size and 2.4:1 ratio ±2%). */
export function isBannerSizeOk(width: number, height: number): boolean {
  const { minWidth, minHeight, ratio, ratioTolerance } = BANNER_IMAGE_RULE;
  if (!width || !height || width < minWidth || height < minHeight) return false;
  const actual = width / height;
  return actual >= ratio * (1 - ratioTolerance) && actual <= ratio * (1 + ratioTolerance);
}

/** Throws a 400 with a clear message if the image file breaks the banner rule. */
export function validateBannerImageBuffer(buffer: Buffer, mimetype?: string): void {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestException(BANNER_TYPE_MESSAGE);
  }
  if (mimetype && !BANNER_IMAGE_RULE.mimeTypes.includes(mimetype.toLowerCase())) {
    throw new BadRequestException(BANNER_TYPE_MESSAGE);
  }
  if (buffer.length > BANNER_IMAGE_RULE.maxBytes) {
    throw new BadRequestException(BANNER_FILE_SIZE_MESSAGE);
  }

  let info: ReturnType<typeof imageSize>;
  try {
    info = imageSize(buffer);
  } catch {
    throw new BadRequestException(BANNER_TYPE_MESSAGE);
  }
  if (!info.type || !(BANNER_IMAGE_RULE.types as readonly string[]).includes(info.type)) {
    throw new BadRequestException(BANNER_TYPE_MESSAGE);
  }

  // EXIF orientation 5–8 means the photo is shown rotated 90°, so the visible width and height swap.
  const rotated = (info.orientation ?? 1) >= 5;
  const width = rotated ? info.height : info.width;
  const height = rotated ? info.width : info.height;
  if (!isBannerSizeOk(width, height)) {
    throw new BadRequestException(bannerSizeMessage(width, height));
  }
}

/** Same check for a `data:image/...;base64,...` string. Other strings (http URLs) are ignored. */
export function validateBannerDataUrl(value: string): void {
  if (typeof value !== 'string' || !value.startsWith('data:')) return;
  const match = value.match(/^data:([A-Za-z-+/.]+);base64,(.+)$/s);
  if (!match) {
    throw new BadRequestException(BANNER_TYPE_MESSAGE);
  }
  validateBannerImageBuffer(Buffer.from(match[2], 'base64'), match[1]);
}

export function isBannerFolder(folder?: string): boolean {
  return (folder || '').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() === BANNER_FOLDER;
}
