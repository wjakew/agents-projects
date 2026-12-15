import {
  type AgentActivityDto,
  type AgentActivityQuery,
  type AgentHealthDto,
  agentActivityQuerySchema,
  type PermissionCheckQuery,
  type PermissionsReportDto,
  permissionCheckQuerySchema,
  type SkillBundleDto,
  type SkillVersionDto,
  type SkillVersionQuery,
  skillVersionQuerySchema,
} from '@ap/shared';
import { Controller, Get, Header, Query } from '@nestjs/common';
import { type Actor, AgentAllowed, CurrentActor } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { ActivityService } from './activity.service';
import { SelfService } from './self.service';

/**
 * Samosprawdzenie agenta (i człowieka): uprawnienia, stan usługi, skill.
 * GET /me (tożsamość) zostaje w MeController.
 */
@AgentAllowed()
@Controller()
export class SelfController {
  constructor(
    private readonly svc: SelfService,
    private readonly activity: ActivityService,
  ) {}

  /**
   * Skrzynka: wzmianki, powiadomienia, przypisane zadania, przeglądy, cudze zmiany przy moich obiektach
   * od kursora (?after=<nextCursor>), decyzje o propozycjach i następne kroki. Tylko odczyt.
   */
  @Get('me/activity')
  myActivity(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(agentActivityQuerySchema)) q: AgentActivityQuery,
  ): Promise<AgentActivityDto> {
    return this.activity.get(actor, q);
  }

  /** Macierz, zakres, limity i lista możliwości; ?check=tasks:update&object=WEB-12 sprawdza konkretną akcję. */
  @Get('me/permissions')
  permissions(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(permissionCheckQuerySchema)) q: PermissionCheckQuery,
  ): Promise<PermissionsReportDto> {
    return this.svc.permissions(actor, q);
  }

  /** Skill agenta jako markdown: aktualne instrukcje po zmianie uprawnień. */
  @Get('me/skill')
  @Header('Content-Type', 'text/markdown; charset=utf-8')
  skill(@CurrentActor() actor: Actor): Promise<string> {
    return this.svc.skill(actor);
  }

  /** Czy lokalny skill agenta jest aktualny: ?current=<zawartość pliku VERSION> (+ koduj jako %2B). */
  @Get('me/skill/version')
  skillVersion(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(skillVersionQuerySchema)) q: SkillVersionQuery,
  ): Promise<SkillVersionDto> {
    return this.svc.skillVersion(actor, q);
  }

  /** Pliki aktualnego skilla (bez .env i START_PROMPT.md) do nadpisania lokalnej kopii. */
  @Get('me/skill/bundle')
  skillBundle(@CurrentActor() actor: Actor): Promise<SkillBundleDto> {
    return this.svc.skillUpdate(actor);
  }

  /** Stan usługi z perspektywy agenta: baza, Redis, ważność klucza, ostrzeżenia. */
  @Get('health/agent')
  health(@CurrentActor() actor: Actor): Promise<AgentHealthDto> {
    return this.svc.health(actor);
  }
}
