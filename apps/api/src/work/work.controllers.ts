import type { Db } from '@ap/db';
import { agents, principals, users } from '@ap/db';
import {
  type AttachmentDto,
  type CreateNoteInput,
  type CreateProjectInput,
  type CreateTaskInput,
  createNoteSchema,
  createProjectSchema,
  createTaskSchema,
  INLINE_IMAGE_TYPES,
  MAX_ATTACHMENT_BYTES,
  type NoteDto,
  type NoteListItemDto,
  type NoteListQuery,
  noteListQuerySchema,
  PROJECT_STATUSES,
  type PrincipalRef,
  type ProjectDto,
  type TaskDetailDto,
  type TaskDto,
  type TaskListQuery,
  type TrashItemDto,
  type TrashType,
  taskListQuerySchema,
  type UpdateNoteInput,
  type UpdateProjectInput,
  type UpdateTaskInput,
  updateNoteSchema,
  updateProjectSchema,
  updateTaskSchema,
  uploadAttachmentSchema,
} from '@ap/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { asc, eq, or } from 'drizzle-orm';
import type { Response } from 'express';
import { type Actor, AgentAllowed, type AuthUser, CurrentActor, CurrentUser } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { InjectDb } from '../db/db.module';
import { assertCan } from './access';
import { AttachmentsService, type UploadedFile as File } from './attachments.service';
import { KeyPipe, NOTE_KEY, PROJECT_KEY, pref, TASK_KEY } from './common';
import type { Maybe } from './drafts.service';
import { NotesService } from './notes.service';
import { ProjectsService } from './projects.service';
import { TasksService } from './tasks.service';
import { TrashService } from './trash.service';

const projectKey = new KeyPipe(PROJECT_KEY);
const taskKey = new KeyPipe(TASK_KEY);
const noteKey = new KeyPipe(NOTE_KEY);

@AgentAllowed()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly svc: ProjectsService) {}

  @Get()
  list(@CurrentActor() u: Actor, @Query('status') status?: string): Promise<ProjectDto[]> {
    const s = PROJECT_STATUSES.find((x) => x === status);
    return this.svc.list(u, s);
  }

  @Post()
  create(
    @CurrentActor() u: Actor,
    @Body(new ZodPipe(createProjectSchema)) b: CreateProjectInput,
  ): Promise<Maybe<ProjectDto>> {
    return this.svc.create(u, b);
  }

  @Get(':key')
  get(@CurrentActor() u: Actor, @Param('key', projectKey) key: string): Promise<ProjectDto> {
    return this.svc.get(u, key);
  }

  @Get(':key/attachments')
  attachments(@CurrentActor() u: Actor, @Param('key', projectKey) key: string): Promise<AttachmentDto[]> {
    return this.svc.attachments(u, key);
  }

  @Patch(':key')
  update(
    @CurrentActor() u: Actor,
    @Param('key', projectKey) key: string,
    @Body(new ZodPipe(updateProjectSchema)) b: UpdateProjectInput,
  ): Promise<Maybe<ProjectDto>> {
    return this.svc.update(u, key, b);
  }

  @Delete(':key')
  @HttpCode(204)
  remove(@CurrentActor() u: Actor, @Param('key', projectKey) key: string): Promise<Maybe<void>> {
    return this.svc.remove(u, key);
  }
}

@AgentAllowed()
@Controller('tasks')
export class TasksController {
  constructor(private readonly svc: TasksService) {}

  @Get()
  list(
    @CurrentActor() u: Actor,
    @Query(new ZodPipe(taskListQuerySchema)) q: TaskListQuery,
  ): Promise<TaskDto[]> {
    return this.svc.list(u, q);
  }

  @Post()
  create(
    @CurrentActor() u: Actor,
    @Body(new ZodPipe(createTaskSchema)) b: CreateTaskInput,
  ): Promise<Maybe<TaskDetailDto>> {
    return this.svc.create(u, b);
  }

  @Get(':key')
  get(@CurrentActor() u: Actor, @Param('key', taskKey) key: string): Promise<TaskDetailDto> {
    return this.svc.get(u, key);
  }

  @Patch(':key')
  update(
    @CurrentActor() u: Actor,
    @Param('key', taskKey) key: string,
    @Body(new ZodPipe(updateTaskSchema)) b: UpdateTaskInput,
  ): Promise<Maybe<TaskDetailDto>> {
    return this.svc.update(u, key, b);
  }

  @Delete(':key')
  @HttpCode(204)
  remove(@CurrentActor() u: Actor, @Param('key', taskKey) key: string): Promise<Maybe<void>> {
    return this.svc.remove(u, key);
  }
}

@AgentAllowed()
@Controller('notes')
export class NotesController {
  constructor(private readonly svc: NotesService) {}

  @Get()
  list(
    @CurrentActor() u: Actor,
    @Query(new ZodPipe(noteListQuerySchema)) q: NoteListQuery,
  ): Promise<NoteListItemDto[]> {
    return this.svc.list(u, q);
  }

  @Post()
  create(
    @CurrentActor() u: Actor,
    @Body(new ZodPipe(createNoteSchema)) b: CreateNoteInput,
  ): Promise<Maybe<NoteDto>> {
    return this.svc.create(u, b);
  }

  @Get(':key')
  get(@CurrentActor() u: Actor, @Param('key', noteKey) key: string): Promise<NoteDto> {
    return this.svc.get(u, key);
  }

  @Patch(':key')
  update(
    @CurrentActor() u: Actor,
    @Param('key', noteKey) key: string,
    @Body(new ZodPipe(updateNoteSchema)) b: UpdateNoteInput,
  ): Promise<Maybe<NoteDto>> {
    return this.svc.update(u, key, b);
  }

  @Delete(':key')
  @HttpCode(204)
  remove(@CurrentActor() u: Actor, @Param('key', noteKey) key: string): Promise<Maybe<void>> {
    return this.svc.remove(u, key);
  }
}

/** RFC 5987: nazwa pliku z polskimi znakami w Content-Disposition. */
const disposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

@AgentAllowed()
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly svc: AttachmentsService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  upload(
    @CurrentActor() u: Actor,
    @UploadedFile() file: File | undefined,
    @Body(new ZodPipe(uploadAttachmentSchema)) b: {
      ownerType: 'project' | 'task' | 'note';
      ownerKey: string;
    },
  ): Promise<AttachmentDto> {
    return this.svc.upload(u, b.ownerType, b.ownerKey, file);
  }

  @Get(':id/content')
  async content(
    @CurrentActor() u: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ) {
    const { meta, obj } = await this.svc.content(u, id);
    const inline = INLINE_IMAGE_TYPES.includes(meta.mime);
    res.setHeader('Content-Type', inline ? meta.mime : 'application/octet-stream');
    res.setHeader('Content-Length', String(obj.size));
    res.setHeader('Content-Disposition', disposition(inline ? 'inline' : 'attachment', meta.fileName));
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    obj.body.on('error', () => res.destroy());
    obj.body.pipe(res);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentActor() u: Actor, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.svc.remove(u, id);
  }
}

const TRASH_TYPES = ['project', 'task', 'note', 'diagram', 'attachment'] as const;

@Controller('trash')
export class TrashController {
  constructor(private readonly svc: TrashService) {}

  @Get()
  list(): Promise<TrashItemDto[]> {
    return this.svc.list();
  }

  @Post(':type/:id/restore')
  @HttpCode(204)
  restore(
    @CurrentUser() u: AuthUser,
    @Param('type', new ParseEnumPipe(Object.fromEntries(TRASH_TYPES.map((t) => [t, t])))) type: TrashType,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    if (!TRASH_TYPES.includes(type)) throw new NotFoundException();
    return this.svc.restore(u, type, id);
  }
}

/** Osoby, którym można przypisać zadanie: aktywni użytkownicy i aktywni agenci. */
@AgentAllowed()
@Controller('principals')
export class PrincipalsController {
  constructor(@InjectDb() private readonly db: Db) {}

  @Get()
  async list(@CurrentActor() u: Actor): Promise<PrincipalRef[]> {
    assertCan(u, 'users', 'read');
    return this.db
      .select(pref(principals))
      .from(principals)
      .leftJoin(users, eq(users.id, principals.id))
      .leftJoin(agents, eq(agents.id, principals.id))
      .where(or(eq(agents.status, 'active'), eq(users.status, 'active')))
      .orderBy(asc(principals.displayName));
  }
}
