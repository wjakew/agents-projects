import { Module } from '@nestjs/common';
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
  ],
  providers: [StorageService, AttachmentsService, ProjectsService, TasksService, NotesService, TrashService],
})
export class WorkModule {}
