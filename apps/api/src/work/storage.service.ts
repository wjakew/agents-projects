import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { type AppConfig, CONFIG } from '../config';

export interface StoredObject {
  body: Readable;
  size: number;
}

/**
 * Przechowywanie plików. Sterownik "s3" (MinIO lokalnie, R2/S3 na produkcji) albo "fs" (dysk; testy, mały self-hosting).
 * Pliki zawsze przechodzą przez API, więc magazyn nie musi być publiczny.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly log = new Logger('Storage');
  private s3?: S3Client;

  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {
    if (cfg.STORAGE_DRIVER === 's3') {
      this.s3 = new S3Client({
        endpoint: cfg.S3_ENDPOINT,
        region: cfg.S3_REGION,
        forcePathStyle: cfg.S3_FORCE_PATH_STYLE,
        credentials:
          cfg.S3_ACCESS_KEY && cfg.S3_SECRET_KEY
            ? { accessKeyId: cfg.S3_ACCESS_KEY, secretAccessKey: cfg.S3_SECRET_KEY }
            : undefined,
      });
    }
  }

  async onModuleInit() {
    if (!this.s3) return;
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.cfg.S3_BUCKET }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: this.cfg.S3_BUCKET }));
      this.log.log(`Utworzono bucket ${this.cfg.S3_BUCKET}`);
    }
  }

  private fsPath(key: string) {
    const root = path.resolve(this.cfg.STORAGE_DIR);
    const p = path.resolve(root, key);
    if (!p.startsWith(root + path.sep)) throw new Error('Nieprawidłowy klucz pliku');
    return p;
  }

  async put(key: string, data: Buffer, mime: string): Promise<void> {
    if (this.s3) {
      await this.s3.send(
        new PutObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: key, Body: data, ContentType: mime }),
      );
      return;
    }
    const p = this.fsPath(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, data);
  }

  async get(key: string): Promise<StoredObject> {
    if (this.s3) {
      try {
        const r = await this.s3.send(new GetObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: key }));
        return { body: r.Body as Readable, size: Number(r.ContentLength ?? 0) };
      } catch {
        throw new NotFoundException('Plik nie istnieje w magazynie');
      }
    }
    const p = this.fsPath(key);
    const st = await stat(p).catch(() => null);
    if (!st) throw new NotFoundException('Plik nie istnieje w magazynie');
    return { body: createReadStream(p), size: st.size };
  }

  async delete(key: string): Promise<void> {
    if (this.s3) {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.cfg.S3_BUCKET, Key: key }));
      return;
    }
    await rm(this.fsPath(key), { force: true });
  }
}
