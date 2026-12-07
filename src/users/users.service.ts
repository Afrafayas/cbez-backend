import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { formatUserModel, stripPlaceholderEmail } from '../shops/shop-profile.helper';
import { isAdminRole } from '../auth/roles';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  private readonly userInclude = {
    shop: {
      include: {
        subscription: { include: { plan: true } },
        _count: { select: { products: true } },
      },
    },
  };

  async findAll(query?: { role?: string; search?: string }) {
    const where: any = {};

    if (query?.role && query.role !== 'all') {
      where.role = query.role;
    }

    if (query?.search) {
      const search = query.search;
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
      ];
    }

    const users = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: this.userInclude,
    });

    return {
      success: true,
      message: 'Users fetched successfully',
      data: {
        users: users.map((u) => formatUserModel(u)),
      },
    };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: this.userInclude,
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    return {
      success: true,
      message: 'User fetched successfully',
      data: {
        user: formatUserModel(user),
      },
    };
  }

  async update(id: string, dto: UpdateUserDto) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    if (dto.email && dto.email !== stripPlaceholderEmail(existing.email)) {
      const emailTaken = await this.prisma.user.findUnique({ where: { email: dto.email } });
      if (emailTaken) {
        throw new BadRequestException('Email address is already in use');
      }
    }

    if (dto.phone && dto.phone !== existing.phone) {
      const phoneTaken = await this.prisma.user.findUnique({ where: { phone: dto.phone } });
      if (phoneTaken) {
        throw new BadRequestException('Phone number is already in use');
      }
    }

    const updateData: any = {
      ...(dto.name && { name: dto.name }),
      ...(dto.email && typeof dto.email === 'string' && dto.email.trim() ? { email: dto.email.trim().toLowerCase() } : {}),
      ...(dto.phone !== undefined && { phone: dto.phone }),
      ...(dto.role && { role: dto.role }),
      isNew: false,
    };

    // Only admin accounts may have a password. Customers and sellers log in with WhatsApp OTP,
    // so a password for them is rejected, and any old one is cleared (also when an admin
    // account is changed to customer/seller).
    const wantsPassword = Boolean(dto.password && dto.password.trim());
    if (isAdminRole(updateData.role ?? existing.role)) {
      if (wantsPassword) {
        updateData.password = await bcrypt.hash(dto.password as string, 10);
      }
    } else {
      if (wantsPassword) {
        throw new BadRequestException('Only admin accounts can have a password. Customers and sellers log in with WhatsApp OTP.');
      }
      if (existing.password) {
        updateData.password = null;
      }
    }

    if (dto.latitude !== undefined) {
      updateData.latitude = dto.latitude !== null && !isNaN(Number(dto.latitude)) ? Number(dto.latitude) : null;
    }
    if (dto.longitude !== undefined) {
      updateData.longitude = dto.longitude !== null && !isNaN(Number(dto.longitude)) ? Number(dto.longitude) : null;
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: updateData,
      include: this.userInclude,
    });

    // If seller has an associated shop, sync shop coordinates, address, and owner name
    if (user.shop && (updateData.latitude !== undefined || updateData.longitude !== undefined || dto.city !== undefined || dto.address !== undefined || dto.name !== undefined)) {
      await this.prisma.shop.update({
        where: { id: user.shop.id },
        data: {
          ...(updateData.latitude !== undefined ? { latitude: updateData.latitude } : {}),
          ...(updateData.longitude !== undefined ? { longitude: updateData.longitude } : {}),
          ...(dto.city ? { city: dto.city } : {}),
          ...(dto.address ? { address: dto.address } : {}),
          ...(dto.name ? { ownerName: dto.name } : {}),
        },
      });
    }

    return {
      success: true,
      message: 'User updated successfully',
      data: {
        user: formatUserModel(user),
      },
    };
  }

  async remove(id: string) {
    const existing = await this.prisma.user.findUnique({
      where: { id },
      include: { shop: true },
    });
    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    // 1. If user is a seller or owns a shop, delete the shop and all its products & relations completely
    const userShops = await this.prisma.shop.findMany({
      where: { ownerId: id },
      select: { id: true },
    });

    for (const shop of userShops) {
      const shopProducts = await this.prisma.product.findMany({
        where: { shopId: shop.id },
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

      await this.prisma.lead.deleteMany({ where: { shopId: shop.id } }).catch(() => {});
      await this.prisma.shopSubscription.deleteMany({ where: { shopId: shop.id } }).catch(() => {});
      await this.prisma.shopSubscriptionQueue.deleteMany({ where: { shopId: shop.id } }).catch(() => {});
      await this.prisma.transaction.deleteMany({ where: { shopId: shop.id } }).catch(() => {});
      await this.prisma.banner.deleteMany({ where: { shopId: shop.id } }).catch(() => {});
      await this.prisma.follow.deleteMany({ where: { shopId: shop.id } }).catch(() => {});

      await this.prisma.shop.delete({ where: { id: shop.id } }).catch(() => {});
    }

    // 2. Clean up user-level relations (ActivityLogs, Follows, Wishlists, NetworkInquiries)
    await this.prisma.activityLog.deleteMany({ where: { userId: id } }).catch(() => {});
    await this.prisma.follow.deleteMany({ where: { userId: id } }).catch(() => {});
    await this.prisma.wishlist.deleteMany({ where: { userId: id } }).catch(() => {});
    await this.prisma.networkInquiry.deleteMany({ where: { userId: id } }).catch(() => {});

    // 3. Delete the user
    await this.prisma.user.delete({
      where: { id },
    });

    return {
      success: true,
      message: 'User, corresponding shop, and products deleted successfully from database',
      data: { id },
    };
  }
}
