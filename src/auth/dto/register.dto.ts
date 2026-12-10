import { IsEmail, IsNotEmpty, IsOptional, IsString, IsIn, IsNumber, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsValidPhone } from '../validators/is-valid-phone.validator';

export class RegisterDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined))
  @IsEmail({}, { message: 'Please provide a valid email address' })
  email?: string;

  // Accepted only so older clients that still send it do not get a 400. It is ignored:
  // customers and sellers never have a password (they log in with WhatsApp OTP).
  @IsOptional()
  @IsString()
  password?: string;

  @IsOptional()
  @IsString()
  name?: string;

  // Optional here (a token-authenticated register keeps the account's verified phone);
  // the service still rejects a missing phone. When a phone is sent it must be valid.
  @ValidateIf((o) => typeof o.phone !== 'string' || o.phone.trim() !== '')
  @IsOptional()
  @IsString()
  @IsValidPhone()
  phone?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.toLowerCase().trim() : value))
  // Public registration may only create customers or sellers. Admin accounts are never created here.
  @IsIn(['customer', 'seller'], { message: 'Role must be customer or seller' })
  role?: string;

  // --- Seller Shop Profile Fields ---
  @IsOptional()
  @IsString()
  shopName?: string;

  @IsOptional()
  @IsString()
  ownerName?: string;

  @IsOptional()
  @IsString()
  whatsapp?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  district?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  aadhaarNumber?: string;

  @IsOptional()
  @IsString()
  panNumber?: string;

  @IsOptional()
  @IsString()
  profileImage?: string;

  @IsOptional()
  @IsString()
  subscriptionPlanId?: string;

  @IsOptional()
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @IsNumber()
  longitude?: number;

  // --- Optional Seller Fields ---
  @IsOptional()
  @IsString()
  gstNumber?: string;

  @IsOptional()
  @IsString()
  websiteUrl?: string;

  @IsOptional()
  @IsString()
  businessHours?: string;

  @IsOptional()
  @IsString()
  businessDescription?: string;

  @IsOptional()
  @IsString()
  alternatePhone?: string;
}
