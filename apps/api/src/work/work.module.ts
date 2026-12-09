import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EventsController } from '../events/events.controller';
import { EventsService } from '../events/events.service';
import { StreamController } from '../realtime/stream.controller';
import { WebhooksController } from '../webhooks/webhooks.controller';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AttachmentsService } from './attachments.service';
import { NotesService } from './notes.service';
import { ProjectsService } from './projects.service';
import { StorageService } from './storage.service';
import { TasksService } from './tasks.service';
import { TrashService } from './trash.service';
import {
  AttachmentsController,
  NotesController,
  PrincipalsController,
  ProjectsController,
  TasksController,
  TrashController,
} from './work.controllers';

@Module({
  imports: [AuthModule],
  controllers: [
    ProjectsController,
    TasksController,
    NotesController,
    AttachmentsController,
    TrashController,
    PrincipalsController,
    EventsController,
    StreamController,
    WebhooksController,
  ],
  providers: [
    StorageService,
    AttachmentsService,
    ProjectsService,
    TasksService,
    NotesService,
    TrashService,
    EventsService,
    WebhooksService,
  ],
  exports: [StorageService, ProjectsService, TasksService, NotesService, AttachmentsService, EventsService],
})
export class WorkModule {}
