import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { appConfig } from '../config/env';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const url: string = req.url || '';

    // Health check is public
    if (url.startsWith('/api/health')) {
      return true;
    }

    if (appConfig.apiKeys.length === 0) {
      return true;
    }

    const headerKey =
      (req.headers['x-api-key'] as string) ||
      extractBearer(req.headers['authorization'] as string) ||
      (req.query?.api_key as string);

    if (!headerKey || !appConfig.apiKeys.includes(headerKey.trim())) {
      throw new UnauthorizedException('Invalid or missing API key');
    }

    return true;
  }
}

function extractBearer(auth?: string): string | undefined {
  if (!auth) return undefined;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m?.[1];
}
