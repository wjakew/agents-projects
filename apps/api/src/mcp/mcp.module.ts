import { Module } from '@nestjs/common';
import { WorkModule } from '../work/work.module';
import { McpController } from './mcp.controller';
import { PrincipalsService } from './principals';

@Module({ imports: [WorkModule], controllers: [McpController], providers: [PrincipalsService] })
export class McpModule {}
