import { Controller, Get, Put, Delete, Body, Param, Query, UseGuards, Request, ForbiddenException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto/update-user.dto';
import { AdminGuard } from '../auth/admin.guard';

const isAdmin = (user: any) => user?.role === 'admin';

/** Resolves ':id' ('me' = the caller) and allows only the user themself or an admin. */
function resolveSelfOrAdmin(req: any, id: string): string {
  const targetId = id === 'me' ? req.user?.id : id;
  if (!isAdmin(req.user) && String(targetId) !== String(req.user?.id)) {
    throw new ForbiddenException('You can only access your own account');
  }
  return targetId;
}

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Get()
  async findAll(@Query('role') role?: string, @Query('search') search?: string) {
    return this.usersService.findAll({ role, search });
  }

  @UseGuards(AuthGuard('jwt'))
  @Get(':id')
  async findOne(@Param('id') id: string, @Request() req: any) {
    return this.usersService.findOne(resolveSelfOrAdmin(req, id));
  }

  // The user themself or an admin. Only an admin may change a role.
  @UseGuards(AuthGuard('jwt'))
  @Put(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateUserDto, @Request() req: any) {
    const targetId = resolveSelfOrAdmin(req, id);
    const data: UpdateUserDto = { ...dto };
    if (!isAdmin(req.user) && data.role !== undefined) {
      if (data.role !== req.user.role) {
        throw new ForbiddenException('Only an admin can change a user role');
      }
      delete data.role;
    }
    return this.usersService.update(targetId, data);
  }

  @UseGuards(AuthGuard('jwt'), AdminGuard)
  @Delete(':id')
  async remove(@Param('id') id: string) {
    return this.usersService.remove(id);
  }
}
