import type { Db } from '@ap/db';
import {
  type ChangeRequestDto,
  type CommentDto,
  changeRequestListQuerySchema,
  createCommentSchema,
  type DiagramProposalPreviewDto,
  diagramThemeQuerySchema,
  type LabelDto,
  type LabelWithCountDto,
  markNotificationsSchema,
  type NotificationPageDto,
  notificationListQuerySchema,
  type RevertResultDto,
  type RevisionDto,
  rejectChangeRequestSchema,
  type SavedFilterDto,
  type SearchResultDto,
  savedFilterSchema,
  searchQuerySchema,
  updateCommentSchema,
  updateLabelSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { type Actor, AgentAllowed, type AuthUser, CurrentActor, CurrentUser } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { InjectDb } from '../db/db.module';
import { assertCan } from '../work/access';
import { DIAGRAM_KEY, KeyPipe, NOTE_KEY, PROJECT_KEY, TASK_KEY } from '../work/common';
import type { Maybe } from '../work/drafts.service';
import { LabelsService } from '../work/labels.service';
import { NotesService } from '../work/notes.service';
import { NotificationsService } from '../work/notifications.service';
import { ProjectsService } from '../work/projects.service';
import { RevisionsService } from '../work/revisions.service';
import { TasksService } from '../work/tasks.service';
import { CommentsService } from './comments.service';
import { ProposalsService } from './proposals.service';
import { RevertService } from './revert.service';
import { SavedFiltersService } from './saved-filters.service';
import { SearchService } from './search.service';

const taskKey = new KeyPipe(TASK_KEY);
const noteKey = new KeyPipe(NOTE_KEY);
const diagramKey = new KeyPipe(DIAGRAM_KEY);
const projectKey = new KeyPipe(PROJECT_KEY);
const revId = new ParseIntPipe({ errorHttpStatusCode: 404 });

@AgentAllowed()
@Controller()
export class CommentsController {
  constructor(private readonly svc: CommentsService) {}

  @Get('tasks/:key/comments')
  taskComments(@CurrentActor() a: Actor, @Param('key', taskKey) key: string): Promise<CommentDto[]> {
    return this.svc.list(a, 'task', key);
  }

  @Post('tasks/:key/comments')
  addTaskComment(
    @CurrentActor() a: Actor,
    @Param('key', taskKey) key: string,
    @Body(new ZodPipe(createCommentSchema)) b: { body: string },
  ): Promise<CommentDto> {
    return this.svc.create(a, 'task', key, b.body);
  }

  @Get('notes/:key/comments')
  noteComments(@CurrentActor() a: Actor, @Param('key', noteKey) key: string): Promise<CommentDto[]> {
    return this.svc.list(a, 'note', key);
  }

  @Post('notes/:key/comments')
  addNoteComment(
    @CurrentActor() a: Actor,
    @Param('key', noteKey) key: string,
    @Body(new ZodPipe(createCommentSchema)) b: { body: string },
  ): Promise<CommentDto> {
    return this.svc.create(a, 'note', key, b.body);
  }

  @Get('diagrams/:key/comments')
  diagramComments(@CurrentActor() a: Actor, @Param('key', diagramKey) key: string): Promise<CommentDto[]> {
    return this.svc.list(a, 'diagram', key);
  }

  @Post('diagrams/:key/comments')
  addDiagramComment(
    @CurrentActor() a: Actor,
    @Param('key', diagramKey) key: string,
    @Body(new ZodPipe(createCommentSchema)) b: { body: string },
  ): Promise<CommentDto> {
    return this.svc.create(a, 'diagram', key, b.body);
  }

  @Get('projects/:key/comments')
  projectComments(@CurrentActor() a: Actor, @Param('key', projectKey) key: string): Promise<CommentDto[]> {
    return this.svc.list(a, 'project', key);
  }

  @Post('projects/:key/comments')
  addProjectComment(
    @CurrentActor() a: Actor,
    @Param('key', projectKey) key: string,
    @Body(new ZodPipe(createCommentSchema)) b: { body: string },
  ): Promise<CommentDto> {
    return this.svc.create(a, 'project', key, b.body);
  }

  @Patch('comments/:id')
  update(
    @CurrentActor() a: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(updateCommentSchema)) b: { body: string },
  ): Promise<CommentDto> {
    return this.svc.update(a, id, b.body);
  }

  @Delete('comments/:id')
  @HttpCode(204)
  remove(@CurrentActor() a: Actor, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.svc.remove(a, id);
  }
}

/** Historia wersji opisu zadania, treści notatki i opisu projektu; przywrócenie to zwykła edycja. */
@AgentAllowed()
@Controller()
export class RevisionsController {
  constructor(
    private readonly revisions: RevisionsService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly projects: ProjectsService,
    @InjectDb() private readonly db: Db,
  ) {}

  private async task(a: Actor, key: string) {
    assertCan(a, 'tasks', 'read');
    return (await this.tasks.row(a, key)).id;
  }
  private async note(a: Actor, key: string) {
    assertCan(a, 'notes', 'read');
    return (await this.notes.row(a, key)).id;
  }
  private async project(a: Actor, key: string) {
    assertCan(a, 'projects', 'read');
    return (await this.projects.findForActor(this.db, a, key)).id;
  }

  @Get('tasks/:key/revisions')
  async taskRevisions(@CurrentActor() a: Actor, @Param('key', taskKey) key: string): Promise<RevisionDto[]> {
    return this.revisions.list('task', await this.task(a, key));
  }

  @Post('tasks/:key/revisions/:id/restore')
  async restoreTask(
    @CurrentActor() a: Actor,
    @Param('key', taskKey) key: string,
    @Param('id', revId) id: number,
  ): Promise<Maybe<unknown>> {
    const r = await this.revisions.get('task', await this.task(a, key), id);
    return this.tasks.update(a, key, { title: r.title, description: r.content });
  }

  @Get('notes/:key/revisions')
  async noteRevisions(@CurrentActor() a: Actor, @Param('key', noteKey) key: string): Promise<RevisionDto[]> {
    return this.revisions.list('note', await this.note(a, key));
  }

  @Post('notes/:key/revisions/:id/restore')
  async restoreNote(
    @CurrentActor() a: Actor,
    @Param('key', noteKey) key: string,
    @Param('id', revId) id: number,
  ): Promise<Maybe<unknown>> {
    const r = await this.revisions.get('note', await this.note(a, key), id);
    return this.notes.update(a, key, { title: r.title, body: r.content });
  }

  @Get('projects/:key/revisions')
  async projectRevisions(
    @CurrentActor() a: Actor,
    @Param('key', projectKey) key: string,
  ): Promise<RevisionDto[]> {
    return this.revisions.list('project', await this.project(a, key));
  }

  @Post('projects/:key/revisions/:id/restore')
  async restoreProject(
    @CurrentActor() a: Actor,
    @Param('key', projectKey) key: string,
    @Param('id', revId) id: number,
  ): Promise<Maybe<unknown>> {
    const r = await this.revisions.get('project', await this.project(a, key), id);
    return this.projects.update(a, key, { name: r.title, description: r.content });
  }
}

@AgentAllowed()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get()
  list(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(notificationListQuerySchema)) q: { unread: boolean; limit: number },
  ): Promise<NotificationPageDto> {
    return this.svc.list(a, q);
  }

  @Post('read')
  @HttpCode(200)
  read(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(markNotificationsSchema)) b: { ids?: string[]; all?: boolean },
  ): Promise<{ unread: number }> {
    return this.svc.markRead(a, b);
  }
}

@AgentAllowed()
@Controller('search')
export class SearchController {
  constructor(private readonly svc: SearchService) {}

  @Get()
  search(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(searchQuerySchema)) q: { q: string; limit: number },
  ): Promise<SearchResultDto[]> {
    return this.svc.search(a, q.q, q.limit);
  }
}

@AgentAllowed()
@Controller('labels')
export class LabelsController {
  constructor(private readonly svc: LabelsService) {}

  @Get()
  list(@CurrentActor() a: Actor): Promise<LabelWithCountDto[]> {
    return this.svc.list(a);
  }

  @Patch(':id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(updateLabelSchema)) b: { name?: string; color?: LabelDto['color'] },
  ): Promise<LabelDto> {
    return this.svc.update(u, id, b);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.svc.remove(u, id);
  }
}

@Controller('saved-filters')
export class SavedFiltersController {
  constructor(private readonly svc: SavedFiltersService) {}

  @Get()
  list(@CurrentUser() u: AuthUser): Promise<SavedFilterDto[]> {
    return this.svc.list(u);
  }

  @Post()
  create(
    @CurrentUser() u: AuthUser,
    @Body(new ZodPipe(savedFilterSchema)) b: { name: string; query: Record<string, string> },
  ): Promise<SavedFilterDto> {
    return this.svc.create(u, b);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.svc.remove(u, id);
  }
}

@AgentAllowed()
@Controller('proposals')
export class ProposalsController {
  constructor(private readonly svc: ProposalsService) {}

  @Get()
  list(
    @CurrentActor() a: Actor,
    @Query(new ZodPipe(changeRequestListQuerySchema))
    q: { status: 'pending' | 'accepted' | 'rejected' | 'failed' | 'all'; agent?: string },
  ): Promise<ChangeRequestDto[]> {
    return this.svc.list(a, q);
  }

  @Get('count')
  async count(@CurrentUser() u: AuthUser): Promise<{ pending: number }> {
    return { pending: await this.svc.pendingCount(u) };
  }

  @Get(':id')
  get(@CurrentActor() a: Actor, @Param('id', new ParseUUIDPipe()) id: string): Promise<ChangeRequestDto> {
    return this.svc.get(a, id);
  }

  /** Podgląd propozycji zmiany diagramu: SVG z obrysami dodanych, zmienionych i usuniętych elementów. */
  @Get(':id/preview')
  preview(
    @CurrentActor() a: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodPipe(diagramThemeQuerySchema)) q: { theme: 'light' | 'dark' },
  ): Promise<DiagramProposalPreviewDto> {
    return this.svc.diagramPreview(a, id, q.theme);
  }

  @Post(':id/accept')
  @HttpCode(200)
  accept(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ChangeRequestDto> {
    return this.svc.accept(u, id);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() u: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(rejectChangeRequestSchema)) b: { reason?: string },
  ): Promise<ChangeRequestDto> {
    return this.svc.reject(u, id, b.reason);
  }
}

@Controller('events')
export class RevertController {
  constructor(private readonly svc: RevertService) {}

  @Post(':seq/revert')
  @HttpCode(200)
  revert(
    @CurrentUser() u: AuthUser,
    @Param('seq', new ParseIntPipe({ errorHttpStatusCode: 404 })) seq: number,
  ): Promise<RevertResultDto> {
    return this.svc.revert(u, seq);
  }
}
