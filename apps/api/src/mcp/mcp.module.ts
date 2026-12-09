import { Module } from '@nestjs/common';
import { CollabModule } from '../collab/collab.module';
import { WorkModule } from '../work/work.module';
import { McpController } from './mcp.controller';
import { PrincipalsService } from './principals';

@Module({ imports: [WorkModule, CollabModule], controllers: [McpController], providers: [PrincipalsService] })
export class McpModule {}
