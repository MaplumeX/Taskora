import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequirePatScope } from '../auth/pat-scope.decorator';
import {
  CreateSmartListDto,
  ReorderSmartListsDto,
  UpdateSmartListDto,
} from './dto/smart-lists.dto';
import { SmartListsService } from './smart-lists.service';

@UseGuards(JwtAuthGuard)
@Controller('smart-lists')
export class SmartListsController {
  constructor(private readonly smartListsService: SmartListsService) {}

  @Post('reorder')
  reorder(@Request() req: { user: { id: string } }, @Body() dto: ReorderSmartListsDto) {
    return this.smartListsService.reorder(req.user.id, dto.orderedIds);
  }

  @Post()
  create(@Request() req: { user: { id: string } }, @Body() dto: CreateSmartListDto) {
    return this.smartListsService.create(req.user.id, dto);
  }

  @Get()
  findAll(@Request() req: { user: { id: string } }) {
    return this.smartListsService.findAll(req.user.id);
  }

  @Get(':id/tasks')
  findTasks(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.smartListsService.findTasks(req.user.id, id);
  }

  @Get(':id')
  findOne(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.smartListsService.findOne(req.user.id, id);
  }

  @Patch(':id')
  update(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Body() dto: UpdateSmartListDto,
  ) {
    return this.smartListsService.update(req.user.id, id, dto);
  }

  @RequirePatScope('admin')
  @Delete(':id')
  remove(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.smartListsService.remove(req.user.id, id);
  }
}
