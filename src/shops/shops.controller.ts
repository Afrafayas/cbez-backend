import { Controller, Get, Post, Put, Patch, Delete, Body, Param, Query, UseGuards, Request, ForbiddenException } from '@nestjs/common';
import { isAdminRole } from '../auth/roles';
import { AuthGuard } from '@nestjs/passport';
import { ShopsService } from './shops.service';
import { CreateShopDto } from './dto/create-shop.dto';
import { AdminGuard } from '../auth/admin.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { redactResponseForViewer } from './shop-visibility';

@Controller('shops')
export class ShopsController {
  constructor(private readonly shopsService: ShopsService) { }

  // Only a seller (or an admin) has a shop. A customer gets 403 and no shop is created.
  @UseGuards(AuthGuard('jwt'))
  @Post('mine')
  async createOrUpdateMine(@Request() req: any, @Body() dto: CreateShopDto) {
    const role = String(req.user?.role || '').toLowerCase().trim();
    if (role !== 'seller' && !isAdminRole(role)) {
      throw new ForbiddenException('Only seller accounts can create or update a shop');
    }
    return this.shopsService.createOrUpdateForOwner(req.user.id, dto);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Get('stats')
  async getStats() {
    return this.shopsService.getStats();
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Get('pending')
  async findPending() {
    return this.shopsService.findPending();
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('verified')
  async findVerified(@Request() req: any) {
    return redactResponseForViewer(await this.shopsService.findVerified(), req.user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  async findAll(
    @Request() req: any,
    @Query('city') city?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return redactResponseForViewer(await this.shopsService.findAll({ city, category, search, status }), req.user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  async findOne(@Request() req: any, @Param('id') id: string) {
    return redactResponseForViewer(await this.shopsService.findOne(id), req.user);
  }

  @Get(':id/products')
  async findShopProducts(@Param('id') id: string) {
    return this.shopsService.findShopProducts(id);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Patch(':id/verify')
  async toggleVerify(
    @Param('id') id: string,
    @Body('verified') verified?: boolean,
    @Body() body?: any,
  ) {
    return this.shopsService.toggleVerify(id, verified, body);
  }

  // Admin, or the shop's own owner (ownership is checked in the service).
  @UseGuards(AuthGuard('jwt'))
  @Put(':id')
  async update(@Request() req: any, @Param('id') id: string, @Body() dto: any) {
    return this.shopsService.update(id, dto, req.user);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.shopsService.remove(id);
  }
}


