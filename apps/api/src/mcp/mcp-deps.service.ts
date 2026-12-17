import { Injectable } from '@nestjs/common';
import { AgentsService } from '../agents/agents.service';
import { UsageService } from '../agents/usage.service';
import { ChatService } from '../chat/chat.service';
import { CommentsService } from '../collab/comments.service';
import { ProposalsService } from '../collab/proposals.service';
import { SearchService } from '../collab/search.service';
import { EventsService } from '../events/events.service';
import { ActivityService } from '../self/activity.service';
import { SelfService } from '../self/self.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { ArtifactsService } from '../work/artifacts.service';
import { AttachmentsService } from '../work/attachments.service';
import { DiagramsService } from '../work/diagrams.service';
import { LabelsService } from '../work/labels.service';
import { NotesService } from '../work/notes.service';
import { NotificationsService } from '../work/notifications.service';
import { PrincipalsService } from '../work/principals.service';
import { ProjectsService } from '../work/projects.service';
import { TasksService } from '../work/tasks.service';
import type { McpDeps } from './mcp-server';

/** Serwisy dla narzędzi MCP: te same dla zewnętrznych agentów (POST /mcp) i Agenta AI (ADR-029). */
@Injectable()
export class McpDepsService {
  constructor(
    private readonly agents: AgentsService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly notes: NotesService,
    private readonly diagrams: DiagramsService,
    private readonly attachments: AttachmentsService,
    private readonly events: EventsService,
    private readonly principals: PrincipalsService,
    private readonly usage: UsageService,
    private readonly comments: CommentsService,
    private readonly search: SearchService,
    private readonly notifications: NotificationsService,
    private readonly labels: LabelsService,
    private readonly proposals: ProposalsService,
    private readonly artifacts: ArtifactsService,
    private readonly self: SelfService,
    private readonly activity: ActivityService,
    private readonly webhooks: WebhooksService,
    private readonly chat: ChatService,
  ) {}

  deps(consumeWrite: () => Promise<boolean>): McpDeps {
    return {
      agents: this.agents,
      projects: this.projects,
      tasks: this.tasks,
      comments: this.comments,
      search: this.search,
      notifications: this.notifications,
      labels: this.labels,
      proposals: this.proposals,
      notes: this.notes,
      diagrams: this.diagrams,
      artifacts: this.artifacts,
      self: this.self,
      activity: this.activity,
      webhooks: this.webhooks,
      chat: this.chat,
      attachments: this.attachments,
      events: this.events,
      principals: this.principals,
      usage: this.usage,
      consumeWrite,
    };
  }
}
