import { Module } from '@nestjs/common';
import { WorkModule } from '../work/work.module';
import {
  CommentsController,
  LabelsController,
  NotificationsController,
  ProposalsController,
  RevertController,
  RevisionsController,
  SavedFiltersController,
  SearchController,
} from './collab.controllers';
import { CommentsService } from './comments.service';
import { ProposalsService } from './proposals.service';
import { RevertService } from './revert.service';
import { SavedFiltersService } from './saved-filters.service';
import { SearchService } from './search.service';

/** Faza 5: komentarze, powiadomienia, wyszukiwanie, etykiety, filtry, historia, propozycje agentów. */
@Module({
  imports: [WorkModule],
  controllers: [
    CommentsController,
    RevisionsController,
    NotificationsController,
    SearchController,
    LabelsController,
    SavedFiltersController,
    ProposalsController,
    RevertController,
  ],
  providers: [CommentsService, SearchService, SavedFiltersService, ProposalsService, RevertService],
  exports: [CommentsService, SearchService, ProposalsService],
})
export class CollabModule {}
