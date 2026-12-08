import { Module } from '@nestjs/common';
import { EventsController } from '../events/events.controller';
import { EventsService } from '../events/events.service';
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
  controllers: [
    ProjectsController,
    TasksController,
    NotesController,
    AttachmentsController,
    TrashController,
    PrincipalsController,
    EventsController,
  ],
  providers: [
    StorageService,
    AttachmentsService,
    ProjectsService,
    TasksService,
    NotesService,
    TrashService,
    EventsService,
  ],
})
export class WorkModule {}
