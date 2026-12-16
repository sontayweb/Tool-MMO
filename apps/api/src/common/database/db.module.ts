import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AccountSchema,
  ScanBatchSchema,
  ExportJobSchema,
  AuditLogSchema,
  UserSchema,
  RawAccountSchema,
  CheckerSessionSchema,
  WorkerHeartbeatSchema
} from '@arms/shared';
import { ApiKeySchema } from '../../modules/api-keys/schemas/api-key.schema.js';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'Account', schema: AccountSchema },
      { name: 'ScanBatch', schema: ScanBatchSchema },
      { name: 'ExportJob', schema: ExportJobSchema },
      { name: 'AuditLog', schema: AuditLogSchema },
      { name: 'User', schema: UserSchema },
      { name: 'RawAccount', schema: RawAccountSchema },
      { name: 'CheckerSession', schema: CheckerSessionSchema },
      { name: 'WorkerHeartbeat', schema: WorkerHeartbeatSchema },
      { name: 'ApiKey', schema: ApiKeySchema }
    ])
  ],
  exports: [MongooseModule]
})
export class DbModule {}
