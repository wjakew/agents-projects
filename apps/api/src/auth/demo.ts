import type { AccountSetup, Role } from '@ap/shared';
import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../common/decorators';
import type { AppConfig } from '../config';

/**
 * Konto pokazowe (ADR-026) działa tylko na serwerze z DEMO_ACCOUNTS=true i nigdy dla administratora,
 * nawet gdyby flaga została w bazie po zmianie roli albo konfiguracji.
 */
export function isDemo(cfg: Pick<AppConfig, 'DEMO_ACCOUNTS'>, u: { demo: boolean; role: Role }): boolean {
  return cfg.DEMO_ACCOUNTS && u.demo && u.role !== 'admin';
}

/** Kolejny krok konfiguracji konta: najpierw własne hasło, potem TOTP (konto pokazowe go nie potrzebuje). */
export function accountSetup(
  mustChangePassword: boolean,
  totpEnabled: boolean,
  demo: boolean,
): AccountSetup | null {
  if (mustChangePassword) return 'password';
  return totpEnabled || demo ? null : 'totp';
}

/** Konto pokazowe dzielą osoby, którym je udostępniono: nikt nie może go przejąć ani zablokować innym. */
export function assertNotDemo(u: AuthUser, what: string) {
  if (u.demo) throw new ForbiddenException(`Na koncie pokazowym nie można ${what}.`);
}
