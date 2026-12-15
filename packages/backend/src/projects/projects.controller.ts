import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import {
  CompleteProjectDto,
  CreateProjectDto,
  ProjectListQueryDto,
  UpdateProjectDto,
  ReorderDto,
} from './dto/projects.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@UseGuards(JwtAuthGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post('reorder')
  reorder(
    @Request() req: { user: { id: string } },
    @Body() dto: ReorderDto,
  ) {
    return this.projectsService.reorder(req.user.id, dto.orderedIds);
  }

  @Post()
  create(
    @Request() req: { user: { id: string } },
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.create(req.user.id, dto);
  }

  @Get()
  findAll(@Request() req: { user: { id: string } }, @Query() query?: ProjectListQueryDto) {
    return this.projectsService.findAll(req.user.id, query?.view);
  }

  @Get(':id')
  findOne(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.projectsService.findOne(req.user.id, id);
  }

  @Patch(':id')
  update(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.update(req.user.id, id, dto);
  }

  // Soft delete: sets trashedAt
  @Delete(':id')
  remove(@Request() req: { user: { id: string } }, @Param('id') id: string) {
    return this.projectsService.remove(req.user.id, id);
  }

  @Post(':id/restore')
  restore(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.projectsService.restore(req.user.id, id);
  }

  @Post(':id/complete')
  complete(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
    @Body() dto: CompleteProjectDto,
  ) {
    return this.projectsService.complete(req.user.id, id, dto);
  }

  @Post(':id/duplicate')
  duplicate(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.projectsService.duplicate(req.user.id, id);
  }

  @Post(':id/next-copy')
  nextCopy(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.projectsService.nextCopy(req.user.id, id);
  }

  @Post(':id/skip')
  skip(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.projectsService.skip(req.user.id, id);
  }

  /** 标记已回顾（Mark Reviewed）。 */
  @Post(':id/review')
  markReviewed(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.projectsService.markReviewed(req.user.id, id);
  }

  @Post(':id/uncomplete')
  uncomplete(
    @Request() req: { user: { id: string } },
    @Param('id') id: string,
  ) {
    return this.projectsService.uncomplete(req.user.id, id);
  }
}