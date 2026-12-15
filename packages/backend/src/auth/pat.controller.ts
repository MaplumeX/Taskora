import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';
import {
  RequireAuthMode,
  RequirePatScope,
  type AuthenticatedRequestUser,
} from './pat-scope.decorator';
import { PatService } from './pat.service';
import { CreatePatDto } from './dto/pat.dto';

@UseGuards(JwtAuthGuard)
@Controller('auth/tokens')
export class PatController {
  constructor(private readonly patService: PatService) {}

  @RequireAuthMode('jwt')
  @Get()
  list(@Request() req: { user: AuthenticatedRequestUser }) {
    return this.patService.list(req.user.id);
  }

  @RequireAuthMode('jwt')
  @Post()
  create(@Request() req: { user: AuthenticatedRequestUser }, @Body() dto: CreatePatDto) {
    return this.patService.create(req.user.id, dto);
  }

  /** 允许当前 PAT 吊销其自身（用于 CLI `auth logout --revoke`），不能触及其他令牌。 */
  @RequirePatScope('read')
  @Post('revoke-current')
  @HttpCode(200)
  revokeCurrent(@Request() req: { user: AuthenticatedRequestUser }) {
    if (req.user.authType !== 'pat' || !req.user.patId) {
      throw new BadRequestException('Current credential is not a personal access token');
    }
    return this.patService.revoke(req.user.id, req.user.patId);
  }

  @RequireAuthMode('jwt')
  @Delete(':id')
  revoke(@Request() req: { user: AuthenticatedRequestUser }, @Param('id') id: string) {
    return this.patService.revoke(req.user.id, id);
  }
}
