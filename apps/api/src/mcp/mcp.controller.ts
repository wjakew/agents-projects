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
import { type Actor, AgentAllowed, type AuthedRequest, CurrentActor } from '../common/decorators';
import { keyTracker, perKey } from '../common/throttle';
import { type AppConfig, CONFIG } from '../config';
import { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from '../redis/throttler-storage';
import { McpDepsService } from './mcp-deps.service';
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
    private readonly mcpDeps: McpDepsService,
  ) {
    this.limiter = new RedisThrottlerStorage(redis);
  }

  @Post()
  async handle(@CurrentActor() actor: Actor, @Req() req: AuthedRequest, @Res() res: Response) {
    if (actor.kind !== 'agent') throw new ForbiddenException('Serwer MCP jest dla agentów: użyj klucza API');
    const tracker = keyTracker(req as unknown as Record<string, unknown>);
    const server = buildMcpServer(
      actor,
      this.mcpDeps.deps(async () => {
        const r = await this.limiter.increment(
          perKey(null, tracker, 'agentWrite'),
          60_000,
          this.cfg.AGENT_WRITE_RATE_LIMIT,
          60_000,
          'agentWrite',
        );
        return r.isBlocked;
      }),
    );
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
