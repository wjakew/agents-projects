import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EventsController } from '../events/events.controller';
import { EventsService } from '../events/events.service';
import { StreamController } from '../realtime/stream.controller';
import { WebhooksController } from '../webhooks/webhooks.controller';
import { WebhooksService } from '../webhooks/webhooks.service';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactsService } from './artifacts.service';
import { AttachmentsService } from './attachments.service';
import { DiagramsController } from './diagrams.controller';
import { DiagramsService } from './diagrams.service';
import { DraftsService } from './drafts.service';
import { LabelsService } from './labels.service';
import { NotesService } from './notes.service';
import { NotificationsService } from './notifications.service';
import { PrincipalsService } from './principals.service';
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
    ArtifactsController,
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
    ArtifactsService,
    TrashService,
    EventsService,
    WebhooksService,
    LabelsService,
    RevisionsService,
    NotificationsService,
    DraftsService,
    PrincipalsService,
  ],
  exports: [
    WebhooksService,
    StorageService,
    ProjectsService,
    TasksService,
    NotesService,
    DiagramsService,
    ArtifactsService,
    AttachmentsService,
    EventsService,
    LabelsService,
    RevisionsService,
    NotificationsService,
    DraftsService,
    PrincipalsService,
  ],
})
export class WorkModule {}
