import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { URL } from 'url';
import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.join(process.cwd(), '.env') });
dotenv.config({ path: path.join(process.cwd(), '../../.env') });
dotenv.config({ path: path.join(__dirname, '../../../../.env') });

function parseRedisUrl(urlStr: string) {
  try {
    const parsed = new URL(urlStr);
    return {
      host: parsed.hostname,
      port: parseInt(parsed.port || '6379', 10),
      username: parsed.username || undefined,
      password: parsed.password || undefined,
      db: parsed.pathname ? parseInt(parsed.pathname.substring(1) || '0', 10) : 0,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      skipVersionCheck: true,
      retryStrategy: (times: number) => (times > 2 ? null : Math.min(times * 500, 1500))
    };
  } catch {
    return {
      host: 'localhost',
      port: 6379,
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      skipVersionCheck: true,
      retryStrategy: () => null
    };
  }
}

const connection = parseRedisUrl(process.env.REDIS_URL || 'redis://localhost:6380');

@Global()
@Module({
  imports: [
    BullModule.forRoot({
      connection
    }),
    BullModule.registerQueue(
      { name: 'scan-queue' },
      { name: 'export-queue' }
    )
  ],
  exports: [BullModule]
})
export class QueueModule {}
