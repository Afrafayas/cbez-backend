import { Controller, Post, Put, Patch, Get, Body, UseGuards, Request } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('otp/send')
  async sendOtp(@Body() dto: SendOtpDto) {
    return this.authService.sendOtp(dto.phone, dto.role);
  }

  @Post('otp/verify')
  async verifyOtp(@Body() dto: VerifyOtpDto, @Request() req: any) {
    const ipAddress =
      (req.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.ip ||
      null;
    const userAgent = (req.headers?.['user-agent'] as string) || null;
    return this.authService.verifyOtpAndLogin(dto.phone, dto.otp, dto.role, ipAddress, userAgent);
  }

  // Support PUT, PATCH, and POST for registration update
  @Put('register')
  async registerPut(@Body() dto: RegisterDto, @Request() req: any) {
    const ipAddress =
      (req.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.ip ||
      null;
    const userAgent = (req.headers?.['user-agent'] as string) || null;
    const authHeader = (req.headers?.authorization as string) || null;
    return this.authService.register(dto, ipAddress, userAgent, authHeader);
  }

  @Patch('register')
  async registerPatch(@Body() dto: RegisterDto, @Request() req: any) {
    const ipAddress =
      (req.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.ip ||
      null;
    const userAgent = (req.headers?.['user-agent'] as string) || null;
    const authHeader = (req.headers?.authorization as string) || null;
    return this.authService.register(dto, ipAddress, userAgent, authHeader);
  }

  @Post('register')
  async register(@Body() dto: RegisterDto, @Request() req: any) {
    const ipAddress =
      (req.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.ip ||
      null;
    const userAgent = (req.headers?.['user-agent'] as string) || null;
    const authHeader = (req.headers?.authorization as string) || null;
    return this.authService.register(dto, ipAddress, userAgent, authHeader);
  }

  @Post('login')
  async login(@Body() dto: LoginDto, @Request() req: any) {
    const ipAddress =
      (req.headers?.['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      req.ip ||
      null;
    const userAgent = (req.headers?.['user-agent'] as string) || null;
    return this.authService.login(dto, ipAddress, userAgent);
  }

  /** Swaps a valid, unexpired token (e.g. an old 7-day one) for one without expiry (#49). An invalid, expired or deleted-user token gets 401. */
  @UseGuards(AuthGuard('jwt'))
  @Post('refresh')
  refresh(@Request() req: any) {
    return this.authService.refreshToken(req.user);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('me')
  async getProfile(@Request() req: any) {
    return this.authService.getProfile(req.user.id);
  }
}
