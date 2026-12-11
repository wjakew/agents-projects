import { timingSafeEqual } from 'node:crypto';
import { type Db, principals, users } from '@ap/db';
import {
  avatarColorFor,
  type OnboardingAdminInput,
  type OnboardingStatusDto,
  onboardingAdminSchema,
} from '@ap/shared';
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Logger,
  Module,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { count, sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { authLimit } from '../auth/auth.controller';
import { hashPassword } from '../auth/password';
import { type NewSession, SESSION_COOKIE, SessionService } from '../auth/session.service';
import { clientMeta, Public } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';

/** Klucz blokady doradczej: dwa równoległe kreatory nie utworzą dwóch „pierwszych” administratorów. */
const LOCK_KEY = 0x61705f31;

/**
 * Pierwsze uruchomienie: gdy w bazie nie ma żadnego konta, kreator w przeglądarce tworzy administratora.
 * Po utworzeniu pierwszego konta endpoint jest zamknięty na zawsze.
 */
@Injectable()
export class OnboardingService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  private readonly log = new Logger('Onboarding');

  async status(): Promise<OnboardingStatusDto> {
    const [r] = await this.db.select({ n: count() }).from(users);
    return { needsAdmin: !r?.n, tokenRequired: !!this.cfg.SETUP_TOKEN };
  }

  private tokenOk(given: string | undefined) {
    const want = this.cfg.SETUP_TOKEN;
    if (!want) return true;
    const a = Buffer.from(given ?? '');
    const b = Buffer.from(want);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async createAdmin(input: OnboardingAdminInput, meta: { ip: string | null; userAgent: string | null }) {
    if (!this.tokenOk(input.token)) {
      this.log.warn(`onboarding.bad_token ip=${meta.ip ?? '-'}`);
      throw new ForbiddenException({
        detail: 'Nieprawidłowy token konfiguracji (SETUP_TOKEN)',
        errors: [{ path: 'token', message: 'Nieprawidłowy token' }],
      });
    }
    const passwordHash = await hashPassword(input.password);
    return this.db.transaction(async (tx): Promise<NewSession> => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`);
      const [r] = await tx.select({ n: count() }).from(users);
      if (r?.n) throw new ConflictException('Aplikacja jest już skonfigurowana. Zaloguj się.');
      const [p] = await tx
        .insert(principals)
        .values({ kind: 'user', displayName: input.name, avatarColor: avatarColorFor(input.email) })
        .returning({ id: principals.id });
      await tx.insert(users).values({ id: p!.id, email: input.email, passwordHash, role: 'admin' });
      await this.audit.record(tx, {
        type: 'user.created',
        actorId: p!.id,
        objectType: 'user',
        objectId: p!.id,
        data: { email: input.email, role: 'admin', via: 'onboarding' },
      });
      this.log.log(`onboarding.admin_created user=${p!.id} ip=${meta.ip ?? '-'}`);
      // Sesja od razu, ale w trybie konfiguracji: następny krok to TOTP.
      return this.sessions.create(p!.id, meta, tx);
    });
  }
}

@Controller('onboarding')
export class OnboardingController {
  constructor(
    private readonly onboarding: OnboardingService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Get()
  status(): Promise<OnboardingStatusDto> {
    return this.onboarding.status();
  }

  @Public()
  @authLimit()
  @Post('admin')
  @HttpCode(201)
  async createAdmin(
    @Body(new ZodPipe(onboardingAdminSchema)) body: OnboardingAdminInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ status: 'ok' }> {
    const s = await this.onboarding.createAdmin(body, clientMeta(req));
    res.cookie(SESSION_COOKIE, s.token, this.sessions.cookieOptions(s.expiresAt));
    return { status: 'ok' };
  }
}

@Module({ controllers: [OnboardingController], providers: [OnboardingService] })
export class OnboardingModule {}
