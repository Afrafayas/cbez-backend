import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UploadService } from '../upload/upload.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { categorySpecifications } from './category-specifications';
import { isAllCategoriesName, SHOP_ALL_CATEGORIES } from '../shops/shop-category';

// "All Categories" is the shop value for "sells everything", so no real category may use that name.
function assertNotReservedCategoryName(name?: string) {
  if (name !== undefined && isAllCategoriesName(name)) {
    throw new BadRequestException(`"${name.trim()}" is reserved for shops that sell everything (${SHOP_ALL_CATEGORIES}).`);
  }
}

/** A MongoDB ObjectId (24 hex chars). Prisma throws "Malformed ObjectID" (a 500) for anything else in an id filter. */
export function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-fA-F]{24}$/.test(value);
}

/** Prisma filter for a category given by id, slug or name (any case). Only filters by id when it is a valid ObjectId. */
export function categoryLookupWhere(idOrSlugOrName: string) {
  const value = (idOrSlugOrName || '').trim();
  return {
    OR: [
      ...(isObjectId(value) ? [{ id: value }] : []),
      { slug: value },
      { name: { equals: value, mode: 'insensitive' as const } },
    ],
  };
}

@Injectable()
export class CategoriesService {
  constructor(
    private prisma: PrismaService,
    private uploadService: UploadService,
  ) {}

  private formatCategory(category: any) {
    let specConfig = [];
    try {
      specConfig = JSON.parse(category.specConfigJson || '[]');
    } catch (e) {
      specConfig = [];
    }

    return {
      id: category.id,
      name: category.name,
      slug: category.slug,
      image: category.image,
      specConfig: categorySpecifications(category.name, category.slug, specConfig),
      createdAt: category.createdAt,
      updatedAt: category.updatedAt,
    };
  }

  async create(dto: CreateCategoryDto) {
    assertNotReservedCategoryName(dto.name);
    const existing = await this.prisma.category.findUnique({
      where: { name: dto.name },
    });
    if (existing) {
      throw new BadRequestException(`Category "${dto.name}" already exists`);
    }

    const slug = dto.slug || dto.name.toLowerCase().replace(/\s+/g, '-');
    let categoryImage = dto.image || null;
    if (categoryImage && categoryImage.startsWith('data:')) {
      categoryImage = await this.uploadService.uploadBase64Image(categoryImage, 'categories');
    }

    const category = await this.prisma.category.create({
      data: {
        name: dto.name,
        slug,
        image: categoryImage,
        specConfigJson: JSON.stringify(dto.specConfig || []),
      },
    });
    return {
      success: true,
      message: 'Category created successfully',
      data: {
        category: this.formatCategory(category),
      },
    };
  }

  async findAll() {
    const categories = await this.prisma.category.findMany({
      orderBy: { name: 'asc' },
    });
    return {
      success: true,
      message: 'Categories fetched successfully',
      data: {
        categories: categories.map((c) => this.formatCategory(c)),
      },
    };
  }

  /** By id, or by slug/name (e.g. GET /categories/smartphones). */
  async findOne(id: string) {
    const category = await this.prisma.category.findFirst({
      where: categoryLookupWhere(id),
    });
    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }
    return {
      success: true,
      message: 'Category fetched successfully',
      data: {
        category: this.formatCategory(category),
      },
    };
  }

  async getCategorySpecifications(idOrSlugOrName: string) {
    const category = await this.prisma.category.findFirst({
      where: categoryLookupWhere(idOrSlugOrName),
    });

    if (!category) {
      throw new NotFoundException(`Category "${idOrSlugOrName}" not found`);
    }

    const formatted = this.formatCategory(category);
    return {
      success: true,
      categoryName: category.name,
      categorySlug: category.slug,
      data: {
        specifications: formatted.specConfig,
      },
    };
  }

  async update(id: string, dto: UpdateCategoryDto) {
    assertNotReservedCategoryName(dto.name);
    const existing = isObjectId(id) ? await this.prisma.category.findUnique({ where: { id } }) : null;
    if (!existing) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    const updateData: any = { ...dto };
    if (updateData.image && updateData.image.startsWith('data:')) {
      updateData.image = await this.uploadService.uploadBase64Image(updateData.image, 'categories');
    }
    if (dto.specConfig !== undefined) {
      updateData.specConfigJson = JSON.stringify(dto.specConfig);
      delete updateData.specConfig;
    }

    const category = await this.prisma.category.update({
      where: { id },
      data: updateData,
    });
    return {
      success: true,
      message: 'Category updated successfully',
      data: {
        category: this.formatCategory(category),
      },
    };
  }

  async remove(id: string) {
    const existing = isObjectId(id) ? await this.prisma.category.findUnique({ where: { id } }) : null;
    if (!existing) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }
    await this.prisma.category.delete({
      where: { id },
    });
    return {
      success: true,
      message: 'Category deleted successfully',
      data: { id },
    };
  }
}
