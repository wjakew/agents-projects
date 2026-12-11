import { Module } from '@nestjs/common';
import { SelfController } from './self.controller';
import { SelfService } from './self.service';

@Module({ controllers: [SelfController], providers: [SelfService], exports: [SelfService] })
export class SelfModule {}
