/**
 * Tworzy pierwszego (lub kolejnego) administratora.
 * Użycie: pnpm admin:create --email anna@firma.pl --name "Anna Nowak"
 * Hasło: zmienna ADMIN_PASSWORD albo wygenerowane i wypisane jednorazowo.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createDb, events, principals, users } from '@ap/db';
import { avatarColorFor, emailSchema, nameSchema, passwordSchema } from '@ap/shared';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/password';

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { email: { type: 'string' }, name: { type: 'string' } },
  });
  const email = emailSchema.parse(values.email);
  const name = nameSchema.parse(values.name);
  const generated = !process.env.ADMIN_PASSWORD;
  const password = passwordSchema.parse(process.env.ADMIN_PASSWORD ?? randomBytes(15).toString('base64url'));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Brak DATABASE_URL');
  const { db, pool } = createDb(url, 1);
  try {
    const [exists] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(sql`lower(${users.email})`, email))
      .limit(1);
    if (exists) throw new Error(`Użytkownik ${email} już istnieje`);
    const passwordHash = await hashPassword(password);
    await db.transaction(async (tx) => {
      const [p] = await tx
        .insert(principals)
        .values({ kind: 'user', displayName: name, avatarColor: avatarColorFor(email) })
        .returning({ id: principals.id });
      await tx.insert(users).values({ id: p!.id, email, passwordHash, role: 'admin' });
      await tx.insert(events).values({
        type: 'user.created',
        actorId: null,
        objectType: 'user',
        objectId: p!.id,
        data: { email, role: 'admin', via: 'cli' },
      });
    });
    console.log(`Utworzono administratora ${name} <${email}>`);
    if (generated) console.log(`Hasło (pokazane tylko raz): ${password}`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
