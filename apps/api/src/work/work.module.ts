import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EventsController } from '../events/events.controller';
import { EventsService } from '../events/events.service';
import { StreamController } from '../realtime/stream.controller';
import { WebhooksController } from '../webhooks/webhooks.controller';
import { WebhooksService } from '../webhooks/webhooks.service';
import { AttachmentsService } from './attachments.service';
import { DiagramsController } from './diagrams.controller';
import { DiagramsService } from './diagrams.service';
import { DraftsService } from './drafts.service';
import { LabelsService } from './labels.service';
import { NotesService } from './notes.service';
import { NotificationsService } from './notifications.service';
import { ProjectsService } from './projects.service';
import { RevisionsService } from './revisions.service';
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
    DiagramsController,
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
    DiagramsService,
    TrashService,
    EventsService,
    WebhooksService,
    LabelsService,
    RevisionsService,
    NotificationsService,
    DraftsService,
  ],
  exports: [
    StorageService,
    ProjectsService,
    TasksService,
    NotesService,
    DiagramsService,
    AttachmentsService,
    EventsService,
    LabelsService,
    RevisionsService,
    NotificationsService,
    DraftsService,
  ],
})
export class WorkModule {}
