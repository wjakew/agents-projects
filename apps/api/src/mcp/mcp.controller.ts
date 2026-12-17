import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  All,
  Controller,
  ForbiddenException,
  Inject,
  MethodNotAllowedException,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { AgentsService } from '../agents/agents.service';
import { UsageService } from '../agents/usage.service';
import { ChatService } from '../chat/chat.service';
import { CommentsService } from '../collab/comments.service';
import { ProposalsService } from '../collab/proposals.service';
import { SearchService } from '../collab/search.service';
import { type Actor, AgentAllowed, type AuthedRequest, CurrentActor } from '../common/decorators';
import { keyTracker, perKey } from '../common/throttle';
import { type AppConfig, CONFIG } from '../config';
import { EventsService } from '../events/events.service';
import { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from '../redis/throttler-storage';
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
import { buildMcpServer } from './mcp-server';

/**
 * Serwer MCP (Streamable HTTP, tryb bezstanowy): każde żądanie JSON-RPC to osobny serwer
 * z tożsamością agenta z nagłówka Authorization. Zmiany od ludzi agent pobiera get_changes_since
 * albo przez webhooki.
 */
@AgentAllowed()
@Controller('mcp')
export class McpController {
  private readonly limiter: RedisThrottlerStorage;

  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    redis: RedisService,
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
  ) {
    this.limiter = new RedisThrottlerStorage(redis);
  }

  @Post()
  async handle(@CurrentActor() actor: Actor, @Req() req: AuthedRequest, @Res() res: Response) {
    if (actor.kind !== 'agent') throw new ForbiddenException('Serwer MCP jest dla agentów: użyj klucza API');
    const tracker = keyTracker(req as unknown as Record<string, unknown>);
    const server = buildMcpServer(actor, {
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
      consumeWrite: async () => {
        const r = await this.limiter.increment(
          perKey(null, tracker, 'agentWrite'),
          60_000,
          this.cfg.AGENT_WRITE_RATE_LIMIT,
          60_000,
          'agentWrite',
        );
        return r.isBlocked;
      },
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  /** Tryb bezstanowy: bez strumienia GET i bez sesji do zamknięcia. */
  @All()
  other(): never {
    throw new MethodNotAllowedException('Serwer MCP przyjmuje tylko POST (Streamable HTTP, tryb bezstanowy)');
  }
}
