import { Module } from '@nestjs/common';
import { CollabModule } from '../collab/collab.module';
import { SelfModule } from '../self/self.module';
import { WorkModule } from '../work/work.module';
import { McpController } from './mcp.controller';

@Module({ imports: [WorkModule, CollabModule, SelfModule], controllers: [McpController] })
export class McpModule {}
