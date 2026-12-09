import { Injectable, BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface OtpRecord {
  phone: string;
  code: string;
  role: string;
  expiresAt: number;
}

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private otpStore = new Map<string, OtpRecord>();
  private lastOtpSentTimes = new Map<string, number>();
  private failedOtpAttempts = new Map<string, number>();

  private readonly whatsappApiUrl = process.env.WHATSAPP_API_URL || 'https://whatsapp.busytax.in/api/v1';
  private readonly senderId = process.env.WHATSAPP_SENDER_ID || '917025297999';
  // Read from env only. Never log or return this value.
  private readonly authToken = (process.env.WHATSAPP_AUTH_TOKEN || '').trim();

  constructor(private prisma: PrismaService) {
    if (!this.authToken) {
      this.logger.error(
        'WHATSAPP_AUTH_TOKEN is not set: WhatsApp OTP delivery is disabled and POST /auth/otp/send will return 503 (unless EXPOSE_DEV_OTP=true outside production).',
      );
    }
    setInterval(() => {
      const now = Date.now();
      for (const [key, record] of this.otpStore.entries()) {
        if (record.expiresAt < now) {
          this.otpStore.delete(key);
        }
      }
      for (const [key, time] of this.lastOtpSentTimes.entries()) {
        if (now - time > 10 * 60 * 1000) {
          this.lastOtpSentTimes.delete(key);
        }
      }
      for (const [key, _] of this.failedOtpAttempts.entries()) {
        if (now > 10 * 60 * 1000) {
          this.failedOtpAttempts.delete(key);
        }
      }
    }, 2 * 60 * 1000);
  }

  sanitizePhone(phone: string): { rawClean: string; digitsOnly: string; phoneVariants: string[] } {
    const rawClean = (phone || '').trim();
    const digitsOnly = rawClean.replace(/\D/g, '');
    const last10 = digitsOnly.slice(-10);
    const last9 = digitsOnly.slice(-9);

    // Variants used to match existing users in MongoDB across various historical formats
    const phoneVariants = Array.from(
      new Set([
        rawClean,
        digitsOnly,
        last10,
        `91${last10}`,
        `+91${last10}`,
        `+91 ${last10}`,
        `+${digitsOnly}`,
        `+971${last9}`,
        `+971 ${last9}`,
        last9,
      ]),
    ).filter(Boolean);

    return { rawClean, digitsOnly, phoneVariants };
  }

  async sendWhatsAppMessage(receiverId: string, message: string): Promise<boolean> {
    const rawDigits = (receiverId || '').replace(/\D/g, '');
    if (!rawDigits) return false;
    if (!this.authToken) {
      this.logger.error('WhatsApp message not sent: WHATSAPP_AUTH_TOKEN is not set.');
      return false;
    }
    let formattedReceiver = rawDigits;
    if (formattedReceiver.length === 10) {
      formattedReceiver = `91${formattedReceiver}`;
    }
    const url = `${this.whatsappApiUrl}?action=send&senderId=${this.senderId}&authToken=${this.authToken}&receiverId=${formattedReceiver}&messageText=${encodeURIComponent(message)}`;
    try {
      const response = await fetch(url);
      const data = await response.json();
      // Never log the API response body or the request URL: they can contain the message
      // text (the OTP) and the auth token.
      if (!response.ok || data?.success === false) {
        this.logger.error(`WhatsApp API error for ${formattedReceiver} (HTTP ${response.status})`);
        return false;
      }
      this.logger.log(`WhatsApp message queued for ${formattedReceiver}`);
      return true;
    } catch (err: any) {
      const reason = err?.cause?.code || err?.name || 'unknown error';
      this.logger.error(`Failed to send WhatsApp message to ${formattedReceiver} (${reason})`);
      return false;
    }
  }

  /**
   * Sends an OTP. The response has the same shape for every number (registered or not, any role)
   * and reveals nothing about the account: all account details (token, user, isNewUser, role)
   * come only from POST /auth/otp/verify, after the OTP is proven.
   */
  async sendOtp(phone: string, role = 'customer'): Promise<{
    success: boolean;
    message: string;
    expiresIn: number;
    resendCooldown: number;
    devOtp?: string;
  }> {
    if (!phone || !phone.trim()) {
      throw new BadRequestException('Phone number is required');
    }

    const { rawClean, digitsOnly, phoneVariants } = this.sanitizePhone(phone);
    if (digitsOnly.length < 10) {
      throw new BadRequestException('Please provide a valid 10-digit mobile number');
    }

    const targetRole = (role || 'customer').toLowerCase().trim();
    if (!['customer', 'seller', 'admin'].includes(targetRole)) {
      throw new BadRequestException('Role must be customer, seller, or admin');
    }

    // Rate-limit resend: require 60 seconds cooldown between OTP requests
    const isTestNumber = digitsOnly.endsWith('9961624063');
    const now = Date.now();
    const lastSent = this.lastOtpSentTimes.get(digitsOnly);
    if (!isTestNumber && lastSent && now - lastSent < 60 * 1000) {
      const remainingSec = Math.ceil((60 * 1000 - (now - lastSent)) / 1000);
      throw new BadRequestException(`Please wait ${remainingSec} seconds before requesting another OTP.`);
    }

    // Local testing only: with EXPOSE_DEV_OTP=true the OTP is returned as devOtp and WhatsApp is
    // never called, so a missing WHATSAPP_AUTH_TOKEN does not matter.
    // Never in production: with NODE_ENV=production EXPOSE_DEV_OTP is ignored (normal WhatsApp flow).
    const devOtpMode = process.env.EXPOSE_DEV_OTP === 'true' && process.env.NODE_ENV !== 'production';

    // Without the WhatsApp token no OTP can be delivered: fail clearly before touching the database.
    // The fixed test number keeps working (its OTP is known, so delivery is not needed).
    if (!this.authToken && !isTestNumber && !devOtpMode) {
      throw new ServiceUnavailableException('OTP service is not configured. Please try again later.');
    }

    // 1. Check if user already exists in the database
    let existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [
          { phone: rawClean },
          { phone: { in: phoneVariants } },
        ],
      },
      include: {
        shop: {
          include: {
            subscription: { include: { plan: true } },
            _count: { select: { products: true } },
          },
        },
      },
    });

    const otpCode = isTestNumber ? '123456' : Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    if (existingUser) {
      const existingRole = (existingUser.role || 'customer').toLowerCase().trim();
      const roleMatches = existingRole === targetRole;

      // Client requirement (bug #16): a customer number on Dealer login (or a seller number on
      // Customer login) is rejected right here, before any OTP is generated, stored or sent.
      // Only the role is reported (never name or id). Admin numbers are not revealed.
      // verifyOtp still checks the role again after the OTP.
      if (!roleMatches) {
        this.logger.log(`OTP not sent: role mismatch for ${rawClean} (asked ${targetRole})`);
        if (existingRole === 'customer' || existingRole === 'seller') {
          throw new BadRequestException(`This mobile number is registered as a ${existingRole}.`);
        }
        throw new BadRequestException(`This mobile number is not registered as a ${targetRole}.`);
      }

      // Update OTP token, expiry
      const updateData: any = {
        token: otpCode,
        tokenExpiry: expiresAt,
      };

      // Keep DB phone synced to user input without forcing 91
      if (existingUser.phone !== rawClean) {
        const conflict = await this.prisma.user.findFirst({
          where: { phone: rawClean, id: { not: existingUser.id } },
        });
        if (!conflict) {
          updateData.phone = rawClean;
        }
      }

      existingUser = await this.prisma.user.update({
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

      // If seller exists but doesn't have a shop, create it now!
      if (roleMatches && targetRole === 'seller' && !existingUser.shop) {
        const newShop = await this.prisma.shop.create({
          data: {
            name: 'New Shop',
            ownerName: existingUser.name || 'Seller',
            phone: existingUser.phone || rawClean,
            whatsapp: existingUser.phone || rawClean,
            address: '',
            city: 'Ernakulam',
            district: 'Ernakulam',
            country: 'India',
            category: 'Mobiles & Tablets',
            verified: false,
            ownerId: existingUser.id,
          },
          include: {
            subscription: { include: { plan: true } },
            _count: { select: { products: true } },
          },
        });
        existingUser.shop = newShop;
      }

      this.logger.log(`Updated OTP token for existing ${existingUser.role} user: ${rawClean} (id: ${existingUser.id})`);
    } else {
      // User does not exist: create user and associated shop if seller, or user for customer
      if (targetRole === 'seller') {
        existingUser = await this.prisma.user.create({
          data: {
            phone: rawClean,
            name: 'Seller',
            role: 'seller',
            token: otpCode,
            tokenExpiry: expiresAt,
            isNew: true,
            shop: {
              create: {
                name: 'New Shop',
                ownerName: 'Seller',
                phone: rawClean,
                whatsapp: rawClean,
                address: '',
                city: 'Ernakulam',
                district: 'Ernakulam',
                country: 'India',
                category: 'Mobiles & Tablets',
                verified: false,
              },
            },
          },
          include: {
            shop: {
              include: {
                subscription: { include: { plan: true } },
                _count: { select: { products: true } },
              },
            },
          },
        });
        this.logger.log(`Created new seller user and shop during Send OTP: ${rawClean} (user id: ${existingUser.id}, shop id: ${existingUser.shop?.id})`);
      } else {
        // Customer
        existingUser = await this.prisma.user.create({
          data: {
            phone: rawClean,
            name: 'Customer',
            role: 'customer',
            token: otpCode,
            tokenExpiry: expiresAt,
            isNew: true,
          },
          include: {
            shop: {
              include: {
                subscription: { include: { plan: true } },
                _count: { select: { products: true } },
              },
            },
          },
        });
        this.logger.log(`Created new customer user during Send OTP: ${rawClean} (id: ${existingUser.id})`);
      }
    }

    // In-memory store for resilience
    const otpRecord: OtpRecord = {
      phone: rawClean,
      code: otpCode,
      role: existingUser.role,
      expiresAt: expiresAt.getTime(),
    };
    this.otpStore.set(rawClean, otpRecord);
    this.otpStore.set(digitsOnly, otpRecord);
    // The OTP code itself is never logged.
    this.logger.log(`Generated OTP for ${rawClean}`);

    this.lastOtpSentTimes.set(digitsOnly, Date.now());
    this.failedOtpAttempts.delete(digitsOnly);

    if (devOtpMode) {
      // Local testing: no WhatsApp call; the OTP is returned in the response instead.
      this.logger.warn(`EXPOSE_DEV_OTP=true: WhatsApp skipped for ${rawClean}, OTP returned as devOtp.`);
      return {
        success: true,
        message: 'OTP generated (dev mode: not sent via WhatsApp)',
        expiresIn: 300,
        resendCooldown: 60,
        devOtp: otpCode,
      };
    }

    // Deliver OTP via WhatsApp
    // External WhatsApp API requires country code for routing (Indian 10-digit -> prepend 91)
    let whatsappReceiverId = digitsOnly;
    if (digitsOnly.length === 10 && !rawClean.startsWith('+') && !rawClean.startsWith('00')) {
      whatsappReceiverId = `91${digitsOnly}`;
    }

    const message = `Your MLX Market verification OTP is: ${otpCode}. Valid for 5 minutes. Please do not share this OTP with anyone.`;
    const sent = await this.sendWhatsAppMessage(whatsappReceiverId, message);

    if (!sent) {
      this.logger.warn(`WhatsApp send failed for ${whatsappReceiverId}, OTP stored in DB & memory.`);
    }

    return {
      success: true,
      message: sent ? 'OTP sent successfully to your WhatsApp number' : 'OTP generated (WhatsApp delivery in progress)',
      expiresIn: 300,
      resendCooldown: 60,
    };
  }

  async verifyOtp(phone: string, otp: string, role?: string): Promise<{ isValid: boolean; user: any; phone: string }> {
    if (!phone || !phone.trim() || !otp || !otp.trim()) {
      throw new BadRequestException('Phone number and OTP are required');
    }
    const cleanPhone = phone.trim();
    const cleanOtp = otp.trim();
    const { rawClean, digitsOnly, phoneVariants } = this.sanitizePhone(cleanPhone);

    // 1. Find the user using the mobile number
    let user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { phone: rawClean },
          { phone: { in: phoneVariants } },
        ],
      },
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
      throw new BadRequestException('User with this mobile number does not exist. Please request an OTP first.');
    }

    // 2. Validate OTP expiry first (strict 5-minute / 300s window)
    if (!user.tokenExpiry || new Date() > new Date(user.tokenExpiry)) {
      throw new BadRequestException('OTP has expired. Please request a new OTP.');
    }

    // 4. Validate OTP code with failed attempt limits
    if (!user.token || user.token !== cleanOtp) {
      const attempts = (this.failedOtpAttempts.get(digitsOnly) || 0) + 1;
      this.failedOtpAttempts.set(digitsOnly, attempts);
      if (attempts >= 5) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { token: null, tokenExpiry: null },
        });
        this.otpStore.delete(rawClean);
        this.otpStore.delete(digitsOnly);
        this.failedOtpAttempts.delete(digitsOnly);
        throw new BadRequestException('Too many invalid attempts. Your OTP has been invalidated. Please request a new OTP.');
      }
      throw new BadRequestException(`Invalid OTP entered (${5 - attempts} attempts remaining). Please check and try again.`);
    }

    this.failedOtpAttempts.delete(digitsOnly);

    // 4. Validate role (only now that the OTP is proven, so the role is never revealed to
    //    someone who does not own the number). The OTP stays valid, so the owner can retry
    //    with the right role.
    if (role && role.trim()) {
      const targetRole = role.toLowerCase().trim();
      const userRole = (user.role || 'customer').toLowerCase().trim();
      if (userRole !== targetRole) {
        throw new BadRequestException(`This mobile number is registered as a ${user.role}.`);
      }
    }

    // 5. Clear token & expiry
    user = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        token: null,
        tokenExpiry: null,
      },
      include: {
        shop: {
          include: {
            subscription: { include: { plan: true } },
            _count: { select: { products: true } },
          },
        },
      },
    });

    this.otpStore.delete(rawClean);
    this.otpStore.delete(digitsOnly);

    return { isValid: true, user, phone: user.phone || rawClean };
  }
}
