import { Injectable } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { appConfig } from '../config/env';
import { sanitizeFilename } from './file-security';

@Injectable()
export class StorageService {
  private readonly rootDir: string;

  constructor() {
    this.rootDir = appConfig.storageDir;
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  saveBuffer(buffer: Buffer, originalName: string): string {
    const safeName = sanitizeFilename(originalName);
    const now = new Date();
    const subDir = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const uniqueName = `${crypto.randomUUID()}_${safeName}`;
    const relKey = path.posix.join(subDir, uniqueName);
    const fullPath = this.resolvePath(relKey);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, buffer);
    return relKey;
  }

  resolvePath(storageKey: string): string {
    const normalized = path.normalize(storageKey).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.resolve(this.rootDir, normalized);
    if (!fullPath.startsWith(path.resolve(this.rootDir))) {
      throw new Error('Invalid storage path (path traversal detected)');
    }
    return fullPath;
  }

  readBuffer(storageKey: string): Buffer {
    const fullPath = this.resolvePath(storageKey);
    return fs.readFileSync(fullPath);
  }

  exists(storageKey: string): boolean {
    try {
      return fs.existsSync(this.resolvePath(storageKey));
    } catch {
      return false;
    }
  }
}
