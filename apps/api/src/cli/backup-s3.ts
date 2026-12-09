/**
 * Kopie zapasowe w S3: wysyłanie (z szyfrowaniem), pobieranie, lista, najnowsza kopia, retencja.
 * Działa w obrazie API (ma Node i @aws-sdk/client-s3), więc serwer nie potrzebuje aws-cli.
 *
 *   node dist/cli/backup-s3.js put <plik> <klucz>
 *   node dist/cli/backup-s3.js get <klucz> <plik>
 *   node dist/cli/backup-s3.js list [prefiks]
 *   node dist/cli/backup-s3.js latest <prefiks>
 *   node dist/cli/backup-s3.js prune <prefiks> <dni>
 *
 * Zmienne: BACKUP_S3_BUCKET, BACKUP_S3_ENDPOINT (puste = AWS), BACKUP_S3_REGION, BACKUP_S3_ACCESS_KEY,
 * BACKUP_S3_SECRET_KEY, BACKUP_S3_FORCE_PATH_STYLE, BACKUP_PASSPHRASE (szyfrowanie AES-256-GCM).
 * Osobny bucket (najlepiej osobne konto) niż pliki aplikacji: wyciek kluczy aplikacji nie kasuje kopii.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  openSync,
  readSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  type _Object,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const MAGIC = Buffer.from('APBK1');
const SALT = 16;
const IV = 12;
const TAG = 16;
const HEADER = MAGIC.length + SALT + IV;

const env = process.env;
const bucket = env.BACKUP_S3_BUCKET;

function client() {
  if (!bucket) throw new Error('Ustaw BACKUP_S3_BUCKET');
  return new S3Client({
    endpoint: env.BACKUP_S3_ENDPOINT || undefined,
    region: env.BACKUP_S3_REGION ?? 'us-east-1',
    forcePathStyle: env.BACKUP_S3_FORCE_PATH_STYLE !== 'false',
    credentials:
      env.BACKUP_S3_ACCESS_KEY && env.BACKUP_S3_SECRET_KEY
        ? { accessKeyId: env.BACKUP_S3_ACCESS_KEY, secretAccessKey: env.BACKUP_S3_SECRET_KEY }
        : undefined,
  });
}

/** Klucz z hasła: scrypt (N=2^15), osobna sól dla każdego pliku. */
const deriveKey = (pass: string, salt: Buffer) =>
  scryptSync(pass, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export async function encryptFile(src: string, dst: string, pass: string) {
  const salt = randomBytes(SALT);
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(pass, salt), iv);
  const out = createWriteStream(dst);
  out.write(Buffer.concat([MAGIC, salt, iv]));
  await pipeline(createReadStream(src), cipher, out, { end: false });
  await new Promise<void>((res, rej) =>
    out.end(cipher.getAuthTag(), (e?: Error | null) => (e ? rej(e) : res())),
  );
}

export function isEncrypted(file: string): boolean {
  const fd = openSync(file, 'r');
  const head = Buffer.alloc(MAGIC.length);
  readSync(fd, head, 0, MAGIC.length, 0);
  closeSync(fd);
  return head.equals(MAGIC);
}

export async function decryptFile(src: string, dst: string, pass: string) {
  const size = statSync(src).size;
  const fd = openSync(src, 'r');
  const head = Buffer.alloc(HEADER);
  const tag = Buffer.alloc(TAG);
  readSync(fd, head, 0, HEADER, 0);
  readSync(fd, tag, 0, TAG, size - TAG);
  closeSync(fd);
  const salt = head.subarray(MAGIC.length, MAGIC.length + SALT);
  const iv = head.subarray(MAGIC.length + SALT);
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(pass, salt), iv);
  decipher.setAuthTag(tag);
  // final() sprawdza tag: zmieniony lub ucięty plik albo złe hasło kończy się błędem.
  await pipeline(
    createReadStream(src, { start: HEADER, end: size - TAG - 1 }),
    decipher,
    createWriteStream(dst),
  );
}

async function listAll(prefix: string): Promise<_Object[]> {
  const s3 = client();
  const out: _Object[] = [];
  let token: string | undefined;
  do {
    const r = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
    );
    out.push(...(r.Contents ?? []));
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out.sort((a, b) => (a.Key ?? '').localeCompare(b.Key ?? ''));
}

async function put(file: string, key: string) {
  let src = file;
  if (env.BACKUP_PASSPHRASE) {
    src = `${file}.enc`;
    await encryptFile(file, src, env.BACKUP_PASSPHRASE);
  } else console.warn('UWAGA: BACKUP_PASSPHRASE nie jest ustawione, kopia nie jest szyfrowana');
  try {
    await client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: createReadStream(src),
        ContentLength: statSync(src).size,
        ContentType: 'application/octet-stream',
      }),
    );
    console.log(`Wysłano s3://${bucket}/${key} (${statSync(src).size} B)`);
  } finally {
    if (src !== file) unlinkSync(src);
  }
}

async function get(key: string, file: string) {
  const r = await client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const tmp = `${file}.download`;
  await pipeline(r.Body as Readable, createWriteStream(tmp));
  if (isEncrypted(tmp)) {
    if (!env.BACKUP_PASSPHRASE) throw new Error('Kopia jest zaszyfrowana: ustaw BACKUP_PASSPHRASE');
    await decryptFile(tmp, file, env.BACKUP_PASSPHRASE);
    unlinkSync(tmp);
  } else {
    await pipeline(createReadStream(tmp), createWriteStream(file));
    unlinkSync(tmp);
  }
  console.log(`Pobrano s3://${bucket}/${key} do ${file}`);
}

async function prune(prefix: string, days: number) {
  if (!prefix || !(days > 0)) throw new Error('Podaj prefiks i liczbę dni > 0');
  const cutoff = Date.now() - days * 86_400_000;
  const all = await listAll(prefix);
  // Najnowsza kopia zostaje zawsze, nawet jeśli backup dawno nie działał.
  const old = all.slice(0, -1).filter((o) => o.LastModified && o.LastModified.getTime() < cutoff);
  for (let i = 0; i < old.length; i += 1000) {
    await client().send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: old.slice(i, i + 1000).map((o) => ({ Key: o.Key })) },
      }),
    );
  }
  console.log(`Usunięto ${old.length} kopii starszych niż ${days} dni`);
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'put' && a && b) return put(a, b);
  if (cmd === 'get' && a && b) return get(a, b);
  if (cmd === 'list') {
    for (const o of await listAll(a ?? ''))
      console.log(`${o.LastModified?.toISOString()}\t${o.Size}\t${o.Key}`);
    return;
  }
  if (cmd === 'latest' && a) {
    const last = (await listAll(a)).at(-1);
    if (!last?.Key) throw new Error(`Brak kopii z prefiksem ${a}`);
    console.log(last.Key);
    return;
  }
  if (cmd === 'prune' && a && b) return prune(a, Number(b));
  console.error(
    'Użycie: backup-s3 put <plik> <klucz> | get <klucz> <plik> | list [prefiks] | latest <prefiks> | prune <prefiks> <dni>',
  );
  process.exitCode = 2;
}

if (require.main === module)
  main().catch((e: Error) => {
    console.error(`Błąd: ${e.message}`);
    process.exitCode = 1;
  });
