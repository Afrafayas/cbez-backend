import { Controller, Get, Post, Put, Delete, Body, Param, Query, UseGuards, Request } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { VerifiedSellerGuard } from '../auth/verified-seller.guard';
import { OptionalJwtAuthGuard } from '../auth/optional-jwt-auth.guard';
import { redactResponseForViewer } from '../shops/shop-visibility';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @UseGuards(AuthGuard('jwt'))
  @Get('mine')
  async findMine(@Request() req: any) {
    return this.productsService.findMine(req.user.id);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get()
  async findAll(
    @Request() req: any,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('brand') brand?: string,
    @Query('minPrice') minPrice?: number,
    @Query('maxPrice') maxPrice?: number,
    @Query('city') city?: string,
    @Query('sortBy') sortBy?: string,
    @Query('shopId') shopId?: string,
    @Query('lat') lat?: number,
    @Query('lng') lng?: number,
    @Query('latitude') latitude?: number,
    @Query('longitude') longitude?: number,
    @Query('radiusKm') radiusKm?: number,
    @Query('condition') condition?: string,
    @Query('inStockOnly') inStockOnly?: string,
    @Query('includeUnverified') includeUnverified?: string,
    @Query('verifiedOnly') verifiedOnly?: string,
    @Query('minRating') minRating?: number,
    @Query('maxBudget') maxBudget?: string,
    @Query('locationSearch') locationSearch?: string,
  ) {
    const result = await this.productsService.findAll({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      search,
      category,
      brand,
      minPrice: minPrice ? Number(minPrice) : undefined,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      city,
      sortBy,
      shopId,
      lat: lat ? Number(lat) : undefined,
      lng: lng ? Number(lng) : undefined,
      latitude: latitude ? Number(latitude) : undefined,
      longitude: longitude ? Number(longitude) : undefined,
      radiusKm: radiusKm ? Number(radiusKm) : undefined,
      condition,
      inStockOnly,
      includeUnverified,
      verifiedOnly,
      minRating: minRating ? Number(minRating) : undefined,
      maxBudget,
      locationSearch,
      // #36: shop address is public again, so search matches it for everyone.
      includeAddressInSearch: true,
    });
    return redactResponseForViewer(result, req.user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('category/:category')
  async findByCategory(@Request() req: any, @Param('category') category: string) {
    return redactResponseForViewer(await this.productsService.findByCategory(category), req.user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('brand/:brand')
  async findByBrand(@Request() req: any, @Param('brand') brand: string) {
    return redactResponseForViewer(await this.productsService.findByBrand(brand), req.user);
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get('shop/:shopId')
  async findByShop(
    @Request() req: any,
    @Param('shopId') shopId: string,
    @Query('inStockOnly') inStockOnly?: string,
  ) {
    // Optional (#44): inStockOnly=true returns only products with stock > 0. Default unchanged.
    return redactResponseForViewer(
      await this.productsService.findByShop(shopId, inStockOnly === 'true'),
      req.user,
    );
  }

  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  async findOne(@Request() req: any, @Param('id') id: string) {
    return redactResponseForViewer(await this.productsService.findOne(id), req.user);
  }

  @UseGuards(AuthGuard('jwt'), VerifiedSellerGuard)
  @Post()
  async create(@Request() req: any, @Body() dto: CreateProductDto) {
    return this.productsService.create(req.user.id, dto);
  }

  @UseGuards(AuthGuard('jwt'), VerifiedSellerGuard)
  @Put(':id')
  async update(@Request() req: any, @Param('id') id: string, @Body() dto: UpdateProductDto) {
    return this.productsService.update(id, req.user.id, dto);
  }

  // The product's shop owner or an admin (ownership is checked in the service).
  @UseGuards(AuthGuard('jwt'))
  @Delete(':id')
  async remove(@Request() req: any, @Param('id') id: string) {
    return this.productsService.remove(id, req.user);
  }
}
