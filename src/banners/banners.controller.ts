                                                                                                                                                      import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AdminGuard } from '../auth/admin.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { redactShopHolderForViewer } from '../shops/shop-visibility';
import { BannersService } from './banners.service';
import { CreateBannerDto } from './dto/create-banner.dto';
import { UpdateBannerDto } from './dto/update-banner.dto';
import { ToggleBannerStatusDto } from './dto/toggle-banner-status.dto';
import { BannerFilterDto } from './dto/banner-filter.dto';

@Controller('banners')
export class BannersController {
  constructor(private readonly bannersService: BannersService) {}

  // Public endpoint for customer-facing active banners
  @UseGuards(OptionalJwtAuthGuard)
  @Get('active')
  async getActiveBanners(@Request() req: any, @Query('type') type?: string) {
    // Shop phone/WhatsApp are public (#36); only KYC/private shop data is removed for non-owners.
    const result: any = await this.bannersService.findActivePublic(type);
    return {
      ...result,
      data: (result.data || []).map((b: any) => redactShopHolderForViewer(b, req.user)),
    };
  }

  // Admin-only endpoints
  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Get()
  async getAllBanners(@Query() filter: BannerFilterDto) {
    return this.bannersService.findAllAdmin(filter);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Get(':id')
  async getBannerById(@Param('id') id: string) {
    return this.bannersService.findOne(id);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Post()
  async createBanner(@Body() dto: CreateBannerDto) {
    return this.bannersService.create(dto);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Put(':id')
  async updateBannerPut(@Param('id') id: string, @Body() dto: UpdateBannerDto) {
    return this.bannersService.update(id, dto);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Patch(':id')
  async updateBannerPatch(@Param('id') id: string, @Body() dto: UpdateBannerDto) {
    return this.bannersService.update(id, dto);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Patch(':id/status')
  async toggleBannerStatus(
    @Param('id') id: string,
    @Body() dto: ToggleBannerStatusDto,
  ) {
    return this.bannersService.toggleStatus(id, dto.isActive);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Delete(':id')
  async deleteBanner(@Param('id') id: string) {
    return this.bannersService.remove(id);
  }
}
