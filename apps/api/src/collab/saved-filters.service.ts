import { type Db, savedFilters } from '@ap/db';
import type { SavedFilterDto } from '@ap/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { AuthUser } from '../common/decorators';
import { InjectDb } from '../db/db.module';
import { iso, isUniqueViolation } from '../work/common';

const MAX_FILTERS = 50;

/** Zapisane filtry listy zadań: prywatne, każdy widzi i usuwa tylko swoje. */
@Injectable()
export class SavedFiltersService {
  constructor(@InjectDb() private readonly db: Db) {}

  async list(user: AuthUser): Promise<SavedFilterDto[]> {
    const rows = await this.db
      .select()
      .from(savedFilters)
      .where(eq(savedFilters.ownerId, user.id))
      .orderBy(asc(savedFilters.name));
    return rows.map((r) => ({ id: r.id, name: r.name, query: r.query, createdAt: iso(r.createdAt) }));
  }

  async create(
    user: AuthUser,
    input: { name: string; query: Record<string, string> },
  ): Promise<SavedFilterDto> {
    const mine = await this.list(user);
    if (mine.length >= MAX_FILTERS) throw new ConflictException(`Najwyżej ${MAX_FILTERS} zapisanych filtrów`);
    const query = Object.fromEntries(Object.entries(input.query).filter(([, v]) => v));
    try {
      const [r] = await this.db
        .insert(savedFilters)
        .values({ ownerId: user.id, name: input.name, query })
        .returning();
      return { id: r!.id, name: r!.name, query: r!.query, createdAt: iso(r!.createdAt) };
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`Masz już filtr „${input.name}”`);
      throw e;
    }
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const r = await this.db
      .delete(savedFilters)
      .where(and(eq(savedFilters.id, id), eq(savedFilters.ownerId, user.id)))
      .returning({ id: savedFilters.id });
    if (!r.length) throw new NotFoundException('Nie znaleziono filtra');
  }
}
