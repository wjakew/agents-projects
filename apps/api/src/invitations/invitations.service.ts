import { type Db, invitations, principals, users } from '@ap/db';
import {
  type AcceptInvitationInput,
  avatarColorFor,
  type CreateInvitationInput,
  type InvitationDto,
  type InvitationPreviewDto,
} from '@ap/shared';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import { type NewSession, SessionService } from '../auth/session.service';
import { hashToken, newToken } from '../common/crypto';
import type { AuthUser } from '../common/decorators';
import { type AppConfig, CONFIG } from '../config';
import { InjectDb } from '../db/db.module';
import { MailService } from '../mail/mail.service';

export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
const lowerEmail = (col: typeof users.email | typeof invitations.email, email: string) =>
  eq(sql`lower(${col})`, email.toLowerCase());

@Injectable()
export class InvitationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    @Inject(CONFIG) private readonly cfg: AppConfig,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
  ) {}

  private link(token: string) {
    return `${this.cfg.WEB_ORIGIN}/invite/${token}`;
  }

  /** Oczekujące (także wygasłe, żeby admin mógł je wysłać ponownie). Przyjęte i odwołane znikają z listy. */
  async list(): Promise<InvitationDto[]> {
    const rows = await this.db
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        expiresAt: invitations.expiresAt,
        createdAt: invitations.createdAt,
        invitedBy: principals.displayName,
      })
      .from(invitations)
      .leftJoin(principals, eq(principals.id, invitations.invitedBy))
      .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .orderBy(desc(invitations.createdAt));
    const now = Date.now();
    return rows.map((r) => ({
      ...r,
      status: r.expiresAt.getTime() > now ? 'pending' : 'expired',
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async create(actor: AuthUser, input: CreateInvitationInput): Promise<InvitationDto> {
    const token = newToken();
    const id = await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(lowerEmail(users.email, input.email))
        .limit(1);
      if (existing) throw new ConflictException('Użytkownik z tym adresem e-mail już ma konto');
      // Nowe zaproszenie unieważnia poprzednie dla tego adresu.
      await tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            lowerEmail(invitations.email, input.email),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
          ),
        );
      const [inv] = await tx
        .insert(invitations)
        .values({
          email: input.email,
          role: input.role,
          tokenHash: hashToken(token),
          invitedBy: actor.id,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        })
        .returning({ id: invitations.id });
      await this.audit.record(tx, {
        type: 'invitation.created',
        actorId: actor.id,
        objectType: 'invitation',
        objectId: inv!.id,
        data: { email: input.email, role: input.role },
      });
      return inv!.id;
    });
    await this.mail.sendInvitation(input.email, actor.name, this.link(token));
    return this.get(id);
  }

  private async get(id: string): Promise<InvitationDto> {
    const inv = (await this.list()).find((i) => i.id === id);
    if (!inv) throw new NotFoundException('Nie znaleziono zaproszenia');
    return inv;
  }

  private async findOpen(id: string) {
    const [inv] = await this.db
      .select()
      .from(invitations)
      .where(and(eq(invitations.id, id), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .limit(1);
    if (!inv) throw new NotFoundException('Nie znaleziono zaproszenia');
    return inv;
  }

  async revoke(actor: AuthUser, id: string): Promise<void> {
    const inv = await this.findOpen(id);
    await this.db.transaction(async (tx) => {
      await tx.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, inv.id));
      await this.audit.record(tx, {
        type: 'invitation.revoked',
        actorId: actor.id,
        objectType: 'invitation',
        objectId: inv.id,
        data: { email: inv.email },
      });
    });
  }

  /** Nowy token i nowy termin ważności; stary link przestaje działać. */
  async resend(actor: AuthUser, id: string): Promise<InvitationDto> {
    const inv = await this.findOpen(id);
    const token = newToken();
    await this.db
      .update(invitations)
      .set({ tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_TTL_MS) })
      .where(eq(invitations.id, inv.id));
    await this.mail.sendInvitation(inv.email, actor.name, this.link(token));
    return this.get(inv.id);
  }

  private openByToken(token: string) {
    return and(
      eq(invitations.tokenHash, hashToken(token)),
      isNull(invitations.acceptedAt),
      isNull(invitations.revokedAt),
      gt(invitations.expiresAt, new Date()),
    );
  }

  async preview(token: string): Promise<InvitationPreviewDto> {
    const [inv] = await this.db.select().from(invitations).where(this.openByToken(token)).limit(1);
    if (!inv) throw new NotFoundException('Zaproszenie jest nieważne lub wygasło');
    return { email: inv.email, role: inv.role, expiresAt: inv.expiresAt.toISOString() };
  }

  async accept(
    token: string,
    input: AcceptInvitationInput,
    meta: { ip: string | null; userAgent: string | null },
  ): Promise<NewSession> {
    const passwordHash = await hashPassword(input.password);
    return this.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(invitations).where(this.openByToken(token)).for('update').limit(1);
      if (!inv) throw new NotFoundException('Zaproszenie jest nieważne lub wygasło');
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(lowerEmail(users.email, inv.email))
        .limit(1);
      if (existing) throw new ConflictException('Konto z tym adresem e-mail już istnieje');
      const [p] = await tx
        .insert(principals)
        .values({ kind: 'user', displayName: input.name, avatarColor: avatarColorFor(inv.email) })
        .returning({ id: principals.id });
      await tx.insert(users).values({ id: p!.id, email: inv.email, passwordHash, role: inv.role });
      await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, inv.id));
      await this.audit.record(tx, {
        type: 'user.created',
        actorId: inv.invitedBy,
        objectType: 'user',
        objectId: p!.id,
        data: { email: inv.email, role: inv.role, via: 'invitation' },
      });
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, p!.id));
      return this.sessions.create(p!.id, meta, tx);
    });
  }
}
