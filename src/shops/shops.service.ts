import { UploadService } from '../upload/upload.service';
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateShopDto } from './dto/create-shop.dto';
import { formatShopModel } from './shop-profile.helper';
import { SHOP_ALL_CATEGORIES, applyShopCategoryUpdate, normalizeShopCategory } from './shop-category';

@Injectable()
export class ShopsService {
  constructor(
    private prisma: PrismaService,
    private activityLogsService: ActivityLogsService,
    private subscriptionsService: SubscriptionsService,
    private uploadService: UploadService,
  ) { }

  private readonly shopInclude = {
    subscription: { include: { plan: true } },
    queuedSubscriptions: { include: { plan: true }, where: { status: 'QUEUED' } },
    owner: {
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        latitude: true,
        longitude: true,
      },
    },
    _count: {
      select: { products: true },
    },
  };

  async createOrUpdateForOwner(ownerId: string, dto: CreateShopDto) {
    const existing = await this.prisma.shop.findUnique({
      where: { ownerId },
    });

    const { email, ...shopFields } = dto;
    const data: any = applyShopCategoryUpdate({ ...shopFields });

    // Email belongs to the owner's account (Shop has no email column). Save it before the shop
    // is read back, so the returned shop's owner.email and profileCompletion include it.
    if (email) {
      const taken = await this.prisma.user.findFirst({
        where: { email, id: { not: ownerId } },
        select: { id: true },
      });
      if (taken) {
        throw new BadRequestException('This email is already used by another account.');
      }
      await this.prisma.user.update({ where: { id: ownerId }, data: { email } });
    }

    if (data.profileImage && typeof data.profileImage === 'string') {
      data.profileImage = await this.uploadService.uploadBase64Image(data.profileImage, 'shops');
    }
    if (data.latitude !== undefined) {
      data.latitude = data.latitude !== null && !isNaN(Number(data.latitude)) ? Number(data.latitude) : null;
    }
    if (data.longitude !== undefined) {
      data.longitude = data.longitude !== null && !isNaN(Number(data.longitude)) ? Number(data.longitude) : null;
    }

    if (data.latitude !== undefined || data.longitude !== undefined) {
      await this.prisma.user.update({
        where: { id: ownerId },
        data: {
          ...(data.latitude !== undefined ? { latitude: data.latitude } : {}),
          ...(data.longitude !== undefined ? { longitude: data.longitude } : {}),
        },
      });
    }

    if (existing) {
      const shop = await this.prisma.shop.update({
        where: { ownerId },
        data,
        include: this.shopInclude,
      });

      await this.prisma.user.update({
        where: { id: ownerId },
        data: { isNew: false },
      });

      await this.activityLogsService.log(ownerId, 'UPDATE_SHOP', `Updated shop profile "${shop.name}"`);
      return {
        success: true,
        message: 'Shop updated successfully',
        data: { shop: formatShopModel(shop) },
      };
    }

    const shop = await this.prisma.shop.create({
      data: {
        ...data,
        ownerId,
      },
      include: this.shopInclude,
    });

    await this.activityLogsService.log(ownerId, 'CREATE_SHOP', `Created shop profile "${shop.name}" (Pending Verification)`);
    return {
      success: true,
      message: 'Shop created successfully',
      data: { shop: formatShopModel(shop) },
    };
  }

  async findAll(query?: { city?: string; category?: string; search?: string; status?: string }) {
    const where: any = {};

    if (query?.status === 'pending' || query?.status === 'unverified') {
      where.verified = false;
    } else if (query?.status === 'verified') {
      where.verified = true;
    }

    if (query?.city) {
      where.city = { contains: query.city, mode: 'insensitive' };
    }

    if (query?.category) {
      // Shops with "All Categories" sell everything, so they match every category filter.
      const category = normalizeShopCategory(query.category);
      if (category) {
        where.category = category === SHOP_ALL_CATEGORIES ? category : { in: [category, SHOP_ALL_CATEGORIES] };
      }
    }

    if (query?.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { address: { contains: query.search, mode: 'insensitive' } },
        { city: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const shops = await this.prisma.shop.findMany({
      where,
      include: this.shopInclude,
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      message: 'Shops fetched successfully',
      data: {
        shops: shops.map((s) => formatShopModel(s)),
      },
    };
  }

  async findPending() {
    const shops = await this.prisma.shop.findMany({
      where: { verified: false },
      include: this.shopInclude,
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      message: 'Pending shops fetched successfully',
      data: { shops: shops.map((s) => formatShopModel(s)) },
    };
  }

  async findVerified() {
    const shops = await this.prisma.shop.findMany({
      where: { verified: true },
      include: this.shopInclude,
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      message: 'Verified shops fetched successfully',
      data: { shops: shops.map((s) => formatShopModel(s)) },
    };
  }

  async findOne(id: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { id },
      include: {
        ...this.shopInclude,
        products: true,
      },
    });

    if (!shop) {
      throw new NotFoundException(`Shop with ID ${id} not found`);
    }

    return {
      success: true,
      message: 'Shop fetched successfully',
      data: {
        shop: formatShopModel(shop),
      },
    };
  }

  async findShopProducts(shopId: string) {
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId } });
    if (!shop) {
      throw new NotFoundException(`Shop with ID ${shopId} not found`);
    }

    const products = await this.prisma.product.findMany({
      where: { shopId },
      orderBy: { createdAt: 'desc' },
    });

    const formattedProducts = products.map((p) => {
      let specs = {};
      let images: string[] = [];
      try { specs = JSON.parse(p.specsJson || '{}'); } catch (e) {}
      try { images = JSON.parse(p.imagesJson || '[]'); } catch (e) {}
      return {
        ...p,
        specs,
        images,
      };
    });

    return {
      success: true,
      message: `Products for shop "${shop.name}" fetched successfully`,
      data: {
        shopName: shop.name,
        products: formattedProducts,
      },
    };
  }

  async getStats() {
    const [totalShops, verifiedShops, pendingShops, totalProducts, totalLeads, totalUsers] = await Promise.all([
      this.prisma.shop.count(),
      this.prisma.shop.count({ where: { verified: true } }),
      this.prisma.shop.count({ where: { verified: false } }),
      this.prisma.product.count(),
      this.prisma.lead.count(),
      this.prisma.user.count(),
    ]);

    return {
      success: true,
      message: 'Admin statistics fetched successfully',
      data: {
        stats: {
          totalShops,
          verifiedShops,
          pendingShops,
          totalProducts,
          totalLeads,
          totalUsers,
        },
      },
    };
  }

  async toggleVerify(id: string, verified?: boolean, body?: any) {
    const shop = await this.prisma.shop.findUnique({ where: { id } });
    if (!shop) {
      throw new NotFoundException(`Shop with ID ${id} not found`);
    }

    const newStatus = verified !== undefined ? verified : !shop.verified;
    const updatedShop = await this.prisma.shop.update({
      where: { id },
      data: { verified: newStatus },
      include: this.shopInclude,
    });

    if (newStatus && body?.planId) {
      // Admin specified subscription plan and transaction in approval modal
      await this.subscriptionsService.assignPlanToShop({
        shopId: id,
        planId: body.planId,
        amount: body.amount !== undefined ? Number(body.amount) : undefined,
        transactionMode: body.transactionMode || 'UPI',
        transactionId: body.transactionId || null,
        notes: body.notes || 'Agent registration approval subscription',
        type: 'INITIAL_VERIFICATION',
        forceImmediate: true,
      });
    }

    if (shop.ownerId) {
      await this.activityLogsService.log(
        shop.ownerId,
        newStatus ? 'VERIFY_SHOP' : 'UNVERIFY_SHOP',
        `Shop "${updatedShop.name}" status updated to ${newStatus ? 'Verified' : 'Pending Verification'} by Admin${
          body?.transactionId ? ` (Txn: ${body.transactionId}, Mode: ${body.transactionMode || 'UPI'})` : ''
        }`,
      );
    }

    const reloadedShop = await this.prisma.shop.findUnique({
      where: { id },
      include: this.shopInclude,
    });

    return {
      success: true,
      message: `Shop "${updatedShop.name}" ${newStatus ? 'verified' : 'unverified'} successfully`,
      data: {
        shop: formatShopModel(reloadedShop || updatedShop),
      },
    };
  }

  async update(id: string, dto: any, requester: { id: string; role?: string }) {
    const existing = await this.prisma.shop.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Shop not found');
    }

    const isAdmin = requester?.role === 'admin';
    const isOwner = Boolean(requester?.id && existing.ownerId && String(existing.ownerId) === String(requester.id));
    if (!isAdmin && !isOwner) {
      throw new ForbiddenException('You can only update your own shop');
    }

    let data: any;
    if (isAdmin) {
      data = { ...dto };
    } else {
      // Owners may edit only their own profile fields (the same format as POST /shops/mine).
      // Anything admin-only (verified, isApproved, verificationStatus, verificationMessage,
      // rating, subscription fields, ownerId, ...) is rejected with 400, not silently applied.
      const ownerDto = plainToInstance(CreateShopDto, dto ?? {});
      const errors = await validate(ownerDto, { whitelist: true, forbidNonWhitelisted: true });
      if (errors.length > 0) {
        const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
        throw new BadRequestException(messages);
      }
      data = { ...ownerDto };
    }
    data = applyShopCategoryUpdate(data);
    if (data.profileImage && typeof data.profileImage === 'string' && data.profileImage.startsWith('data:image')) {
      data.profileImage = await this.uploadService.uploadBase64Image(data.profileImage, 'shops');
    }
    if (data.latitude !== undefined) {
      data.latitude = data.latitude !== null && !isNaN(Number(data.latitude)) ? Number(data.latitude) : null;
    }
    if (data.longitude !== undefined) {
      data.longitude = data.longitude !== null && !isNaN(Number(data.longitude)) ? Number(data.longitude) : null;
    }

    if (existing.ownerId) {
      await this.prisma.user.update({
        where: { id: existing.ownerId },
        data: {
          isNew: false,
          ...(data.latitude !== undefined ? { latitude: data.latitude } : {}),
          ...(data.longitude !== undefined ? { longitude: data.longitude } : {}),
        },
      });
    }

    const shop = await this.prisma.shop.update({
      where: { id },
      data,
      include: this.shopInclude,
    });

    return {
      success: true,
      message: 'Shop updated successfully',
      data: {
        shop: formatShopModel(shop),
      },
    };
  }

  async remove(id: string) {
    const existing = await this.prisma.shop.findUnique({
      where: { id },
      include: { owner: true },
    });
    if (!existing) {
      throw new NotFoundException(`Shop with ID ${id} not found`);
    }

    const ownerId = existing.ownerId;

    // 1. Clean up all products and their related records belonging to this shop
    const shopProducts = await this.prisma.product.findMany({
      where: { shopId: id },
      select: { id: true },
    });
    const productIds = shopProducts.map((p) => p.id);

    if (productIds.length > 0) {
      await this.prisma.wishlist.deleteMany({
        where: { productId: { in: productIds } },
      }).catch(() => {});

      await this.prisma.lead.deleteMany({
        where: { productId: { in: productIds } },
      }).catch(() => {});

      await this.prisma.product.deleteMany({
        where: { id: { in: productIds } },
      }).catch(() => {});
    }

    // 2. Clean up all shop-level related records (Leads, Subscriptions, Queues, Transactions, Banners, Follows)
    await this.prisma.lead.deleteMany({ where: { shopId: id } }).catch(() => {});
    await this.prisma.shopSubscription.deleteMany({ where: { shopId: id } }).catch(() => {});
    await this.prisma.shopSubscriptionQueue.deleteMany({ where: { shopId: id } }).catch(() => {});
    await this.prisma.transaction.deleteMany({ where: { shopId: id } }).catch(() => {});
    await this.prisma.banner.deleteMany({ where: { shopId: id } }).catch(() => {});
    await this.prisma.follow.deleteMany({ where: { shopId: id } }).catch(() => {});

    // 3. Delete the shop itself from database
    await this.prisma.shop.delete({ where: { id } });

    // 4. Delete the seller/owner user completely from database if assigned
    if (ownerId) {
      await this.prisma.activityLog.deleteMany({ where: { userId: ownerId } }).catch(() => {});
      await this.prisma.follow.deleteMany({ where: { userId: ownerId } }).catch(() => {});
      await this.prisma.wishlist.deleteMany({ where: { userId: ownerId } }).catch(() => {});
      await this.prisma.networkInquiry.deleteMany({ where: { userId: ownerId } }).catch(() => {});

      await this.prisma.user.delete({
        where: { id: ownerId },
      }).catch(() => {});
    }

    return {
      success: true,
      message: 'Shop, related products, and owner user deleted successfully from database',
      data: { id, ownerId },
    };
  }
}
