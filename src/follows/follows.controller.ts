import { Controller, Post, Delete, Get, Param, UseGuards, Request } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FollowsService } from './follows.service';
import { redactResponseForViewer } from '../shops/shop-visibility';

@Controller('follows')
export class FollowsController {
  constructor(private readonly followsService: FollowsService) {}

  @UseGuards(AuthGuard('jwt'))
  @Post(':shopId')
  async followShop(@Request() req: any, @Param('shopId') shopId: string) {
    return redactResponseForViewer(await this.followsService.followShop(req.user.id, shopId), req.user);
  }

  @UseGuards(AuthGuard('jwt'))
  @Delete(':shopId')
  async unfollowShop(@Request() req: any, @Param('shopId') shopId: string) {
    return this.followsService.unfollowShop(req.user.id, shopId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('my-shops')
  async getFollowedShops(@Request() req: any) {
    return redactResponseForViewer(await this.followsService.getFollowedShops(req.user.id), req.user);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('status/:shopId')
  async checkFollowStatus(@Request() req: any, @Param('shopId') shopId: string) {
    return this.followsService.checkFollowStatus(req.user.id, shopId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('shop-followers')
  async getShopFollowers(@Request() req: any) {
    return this.followsService.getShopFollowers(req.user.id);
  }
}
