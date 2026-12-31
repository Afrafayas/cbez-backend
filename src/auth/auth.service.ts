import { Injectable, BadRequestException, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { formatUserModel } from '../shops/shop-profile.helper';
import { OtpService } from './otp.service';
import { ADMIN_ROLES, isAdminRole } from './roles';
import { normalizeShopCategory } from '../shops/shop-category';

const REGISTERABLE_ROLES = ['customer', 'seller'];

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private activityLogsService: ActivityLogsService,
    private otpService: OtpService,
  ) { }

  async sendOtp(phone: string, role = 'customer') {
    return this.otpService.sendOtp(phone, role);
  }

  async verifyOtpAndLogin(phone: string, otp: string, role?: string, ipAddress?: string | null, userAgent?: string | null) {
    const { user, phone: userPhone } = await this.otpService.verifyOtp(phone, otp, role);

    const token = this.generateToken(user.id, user.email || user.phone || user.id, user.role);

    await this.activityLogsService.log(
      user.id,
      'LOGIN',
      `Logged in via WhatsApp OTP (${user.role}) - Phone: ${user.phone || 'N/A'}`,
      ipAddress,
      userAgent,
    );

    const formattedUser = formatUserModel(user);
    const isNew = Boolean(user.isNew);

    return {
      user: formattedUser,
      token,
      isExistingUser: !isNew,
      isNewUser: isNew,
      requiresRegistration: isNew,
      success: true,
      message: isNew
        ? 'OTP verified. Please complete your registration details.'
        : 'OTP verified successfully.',
      data: {
        user: formattedUser,
        token,
        phone: user.phone || userPhone,
        role: user.role,
        isExistingUser: !isNew,
        isNewUser: isNew,
        requiresRegistration: isNew,
      },
    };
  }

  async register(dto: RegisterDto, ipAddress?: string | null, userAgent?: string | null, authHeader?: string | null) {
    const role = (dto.role || 'customer').toLowerCase().trim();
    // Defense in depth (RegisterDto also enforces this): never create or promote admins here.
    if (!REGISTERABLE_ROLES.includes(role)) {
      throw new BadRequestException('Role must be customer or seller');
    }
    let existingUser: any = null;

    // Customers and sellers never have a password (they log in with WhatsApp OTP), and this
    // endpoint registers only customers and sellers. A password sent by older clients is ignored.

    // An admin creating a dealer/shop on behalf of someone else (admin JWT).
    let isAdminCreate = false;

    // If Bearer token is provided, attempt to resolve user directly by ID or phone
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const tokenStr = authHeader.substring(7).trim();
      let decoded: any;
      try {
        decoded = this.jwtService.verify(tokenStr);
      } catch (err) {
        throw new UnauthorizedException('Invalid or expired token');
      }
      if (decoded?.sub) {
        const authUser = await this.prisma.user.findUnique({
          where: { id: decoded.sub },
          include: { shop: true },
        });
        if (authUser && ADMIN_ROLES.includes((authUser.role || '').toLowerCase())) {
          // Admin token: never treat the admin's own account as the registering user.
          isAdminCreate = true;
        } else if (authUser) {
          // Self-registration (e.g. OTP placeholder user completing signup). The token decides
          // which account is updated; its verified phone cannot be changed here.
          existingUser = authUser;
          if (authUser.phone) {
            dto.phone = authUser.phone;
          }
        }
      }
    }

    // Without a verified token of its own, a request may only create a brand-new account.
    // It must never update (or take over) an existing account found by phone or email.
    const mustBeNewAccount = !existingUser;

    // Only phone is strictly required for user registration
    if (!dto.phone || !dto.phone.trim()) {
      throw new BadRequestException('Phone number is required for registration');
    }

    if (role === 'seller') {
      const shopName = dto.shopName?.trim() || dto.name?.trim();
      if (!shopName) {
        throw new BadRequestException('Shop name is required for seller registration');
      }
      if (!dto.address || !dto.address.trim()) {
        throw new BadRequestException('Shop address is required for seller registration');
      }
    }

    // Check if user already exists by phone or email if not already resolved by token
    if (!existingUser && dto.phone) {
      const { phoneVariants, rawClean } = this.otpService.sanitizePhone(dto.phone);
      existingUser = await this.prisma.user.findFirst({
        where: {
          OR: [
            { phone: rawClean },
            { phone: { in: phoneVariants } },
          ],
        },
        include: { shop: true },
      });
      if (isAdminCreate && existingUser) {
        throw new BadRequestException(`This mobile number is already registered as a ${existingUser.role}.`);
      }
      if (mustBeNewAccount && existingUser) {
        throw new BadRequestException('This mobile number is already registered. Please log in with WhatsApp OTP.');
      }
    }

    const cleanEmail = dto.email && typeof dto.email === 'string' && dto.email.trim() !== '' ? dto.email.trim().toLowerCase() : null;

    if (!existingUser && cleanEmail) {
      existingUser = await this.prisma.user.findFirst({
        where: { email: cleanEmail },
        include: { shop: true },
      });
      if ((isAdminCreate || mustBeNewAccount) && existingUser) {
        throw new BadRequestException('Email is already registered');
      }
    }

    // If existing user has a different role, prevent conflicting registration
    if (existingUser && existingUser.role.toLowerCase() !== role.toLowerCase()) {
      throw new BadRequestException(`This mobile number is registered as a ${existingUser.role}.`);
    }

    // Check duplicate email across other users
    if (cleanEmail) {
      const existingEmail = await this.prisma.user.findFirst({
        where: {
          email: cleanEmail,
          ...(existingUser ? { id: { not: existingUser.id } } : {}),
        },
      });
      if (existingEmail) {
        throw new BadRequestException('Email is already registered');
      }
    }

    let shopCreateData: any = undefined;
    if (role === 'seller') {
      const ownerName = dto.ownerName?.trim() || dto.name?.trim() || 'Owner';
      const shopName = dto.shopName?.trim() || dto.name?.trim() || 'Shop';
      shopCreateData = {
        name: shopName,
        ownerName: ownerName,
        phone: dto.phone?.trim() || '',
        whatsapp: dto.whatsapp?.trim() || dto.phone?.trim() || '',
        address: dto.address?.trim() || '',
        city: dto.city?.trim() || 'Ernakulam',
        district: dto.district?.trim() || 'Ernakulam',
        country: dto.country?.trim() || 'India',
        aadhaarNumber: dto.aadhaarNumber?.trim() || null,
        panNumber: dto.panNumber?.trim() || null,
        profileImage: dto.profileImage?.trim() || null,
        category: normalizeShopCategory(dto.category) || 'Mobiles & Tablets',
        latitude: dto.latitude !== undefined && dto.latitude !== null && !isNaN(Number(dto.latitude)) ? Number(dto.latitude) : null,
        longitude: dto.longitude !== undefined && dto.longitude !== null && !isNaN(Number(dto.longitude)) ? Number(dto.longitude) : null,
        gstNumber: dto.gstNumber?.trim() || null,
        websiteUrl: dto.websiteUrl?.trim() || null,
        businessHours: dto.businessHours?.trim() || null,
        businessDescription: dto.businessDescription?.trim() || null,
        alternatePhone: dto.alternatePhone?.trim() || null,
      };
    }

    let user: any;
    if (existingUser) {
      // If seller exists but shop relation was not loaded, check shop collection directly
      if (role === 'seller' && !existingUser.shop) {
        existingUser.shop = await this.prisma.shop.findUnique({
          where: { ownerId: existingUser.id },
        });
      }

      // UPDATE existing user (who was created during sendOtp with isNew=true)
      const updateData: any = {
        name: dto.name || dto.ownerName || dto.shopName || existingUser.name || 'User',
        role: role,
        isNew: false,
      };
      // Only set email if explicitly provided to avoid MongoDB unique index null collision
      if (cleanEmail) {
        updateData.email = cleanEmail;
      }
      // Clear any password left from older sign-ups (e.g. the old default "cbez_otp_pass").
      if (existingUser.password) {
        updateData.password = null;
      }
      if (dto.phone) {
        updateData.phone = dto.phone.trim();
      }
      if (dto.latitude !== undefined && dto.latitude !== null && !isNaN(Number(dto.latitude))) {
        updateData.latitude = Number(dto.latitude);
      }
      if (dto.longitude !== undefined && dto.longitude !== null && !isNaN(Number(dto.longitude))) {
        updateData.longitude = Number(dto.longitude);
      }

      if (shopCreateData) {
        if (existingUser.shop) {
          updateData.shop = { update: shopCreateData };
        } else {
          updateData.shop = { create: shopCreateData };
        }
      }

      user = await this.prisma.user.update({
        where: { id: existingUser.id },
        data: updateData,
        include: {
          shop: {
            include: {
              subscription: { include: { plan: true } },
              _count: { select: { products: true } },
            },
          },
        },
      });
    } else {
      // Create user if not existing
      const createData: any = {
        password: null,
        name: dto.name || dto.ownerName || dto.shopName || 'User',
        role: role,
        isNew: false,
        latitude: dto.latitude !== undefined && dto.latitude !== null && !isNaN(Number(dto.latitude)) ? Number(dto.latitude) : null,
        longitude: dto.longitude !== undefined && dto.longitude !== null && !isNaN(Number(dto.longitude)) ? Number(dto.longitude) : null,
        ...(shopCreateData ? { shop: { create: shopCreateData } } : {}),
      };
      if (cleanEmail) {
        createData.email = cleanEmail;
      }
      if (dto.phone && dto.phone.trim()) {
        createData.phone = dto.phone.trim();
      }

      user = await this.prisma.user.create({
        data: createData,
        include: {
          shop: {
            include: {
              subscription: { include: { plan: true } },
              _count: { select: { products: true } },
            },
          },
        },
      });
    }

    // Do not auto-assign subscription plan during registration; plan must be assigned by Admin upon approval

    const token = this.generateToken(user.id, user.email || user.phone || user.id, user.role);

    // Log Activity
    await this.activityLogsService.log(
      user.id,
      existingUser ? 'UPDATE_PROFILE' : 'REGISTER',
      `Registration completed for ${user.role} account (${user.name}) - Email: ${user.email || 'N/A'}, Phone: ${user.phone || 'N/A'}`,
      ipAddress,
      userAgent,
    );

    const formattedUser = formatUserModel(user);
    return {
      success: true,
      message: 'User registered successfully',
      data: {
        user: formattedUser,
        token,
      },
    };
  }

  async login(dto: LoginDto, ipAddress?: string | null, userAgent?: string | null) {
    const cleanEmail = dto.email?.trim();
    const cleanPhone = dto.phone?.trim();

    if (!cleanEmail && !cleanPhone) {
      throw new BadRequestException('Please provide email or phone number to login');
    }

    const shopInclude = {
      include: {
        subscription: { include: { plan: true } },
        _count: { select: { products: true } },
      },
    };

    let user: any = null;

    // 1. If input is formatted as an email (contains '@')
    if (cleanEmail && cleanEmail.includes('@')) {
      user = await this.prisma.user.findFirst({
        where: { email: cleanEmail.toLowerCase() },
        include: { shop: shopInclude },
      });
    }

    // 2. If phone is provided, or cleanEmail was entered as a phone number
    const potentialPhone = cleanPhone || (!cleanEmail?.includes('@') ? cleanEmail : null);
    if (!user && potentialPhone) {
      const { phoneVariants, rawClean } = this.otpService.sanitizePhone(potentialPhone);
      user = await this.prisma.user.findFirst({
        where: {
          OR: [
            { phone: rawClean },
            { phone: { in: phoneVariants } },
          ],
        },
        include: { shop: shopInclude },
      });
    }

    // 3. Fallback check for email if not found yet
    if (!user && cleanEmail) {
      user = await this.prisma.user.findFirst({
        where: { email: cleanEmail.toLowerCase() },
        include: { shop: shopInclude },
      });
    }

    // Only admin accounts log in with a password; customers and sellers use WhatsApp OTP.
    // Every failure (unknown account, non-admin, no password, wrong password) gets the same
    // error, so the response never reveals whether an account exists or what role it has.
    // dto.role is accepted for older clients but ignored.
    const isAdminAccount = Boolean(user && isAdminRole(user.role));
    const isMatch = isAdminAccount && user.password
      ? await bcrypt.compare(dto.password, user.password)
      : false;
    if (!isMatch) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const token = this.generateToken(user.id, user.email || user.phone || user.id, user.role);

    await this.activityLogsService.log(
      user.id,
      'LOGIN',
      `Logged in ${user.role} account (${user.name}) - Email: ${user.email || 'N/A'}, Phone: ${user.phone || 'N/A'}`,
      ipAddress,
      userAgent,
    );

    const formattedUser = formatUserModel(user);
    return {
      success: true,
      message: 'Logged in successfully',
      data: {
        user: formattedUser,
        token,
      },
    };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        shop: {
          include: {
            subscription: { include: { plan: true } },
            _count: { select: { products: true } },
          },
        },
      },
    });
    if (!user) {
      throw new NotFoundException('User profile not found');
    }
    const formattedUser = formatUserModel(user);
    return {
      success: true,
      message: 'User profile fetched successfully',
      data: {
        user: formattedUser,
      },
    };
  }

  /**
   * New token without expiry for a user whose current token was already checked by the JWT guard (valid, not
   * expired, account still exists). Same payload as a login token; the role is the current one.
   */
  refreshToken(user: { id: string; email?: string | null; phone?: string | null; role: string }) {
    return {
      success: true,
      message: 'Token refreshed successfully',
      data: {
        token: this.generateToken(user.id, user.email || user.phone || user.id, user.role),
      },
    };
  }

  /** Login tokens never expire, for every role (#49, TL decision). */
  private generateToken(userId: string, identifier: string, role: string): string {
    return this.jwtService.sign({ sub: userId, identifier, role });
  }
}
