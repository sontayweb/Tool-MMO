import { CanActivate, ExecutionContext, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { Request } from 'express';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Optional() @InjectModel('ApiKey') private readonly apiKeyModel?: Model<any>
  ) {}

  private timingSafeCompare(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();

    // 1. Master System API Key (x-arms-api-key — loaded strictly from process.env.ARMS_API_KEY)
    const apiKey = request.headers['x-arms-api-key'] as string;
    const configuredKey = process.env.ARMS_API_KEY || '';
    if (apiKey && configuredKey && this.timingSafeCompare(apiKey, configuredKey)) {
      (request as any).user = {
        username: 'GoogleSheets_Admin',
        role: 'OWNER',
        team: 'ALL'
      };
      return true;
    }

    // 2. Scoped External Service API Key (x-arms-service-key: arms_live_*)
    const serviceKey = (request.headers['x-arms-service-key'] as string) ||
      (apiKey && apiKey.startsWith('arms_live_') ? apiKey : '');
    if (serviceKey && serviceKey.startsWith('arms_live_') && this.apiKeyModel) {
      const keyHash = crypto.createHash('sha256').update(serviceKey).digest('hex');
      const keyDoc: any = await this.apiKeyModel.findOne({ key_hash: keyHash, status: 'ACTIVE' }).lean().exec();
      if (!keyDoc || Array.isArray(keyDoc)) {
        throw new UnauthorizedException('Khóa API dịch vụ không tồn tại hoặc đã bị thu hồi.');
      }
      if (keyDoc.expires_at && new Date() > new Date(keyDoc.expires_at)) {
        throw new UnauthorizedException('Khóa API dịch vụ đã hết hạn sử dụng.');
      }
      this.apiKeyModel.updateOne({ _id: keyDoc._id }, { $set: { last_used_at: new Date() } }).exec().catch(() => {});
      const hasWriteScope = Array.isArray(keyDoc.scopes) &&
        (keyDoc.scopes.includes('WRITE_ACCOUNTS') || keyDoc.scopes.includes('CONSUME_ACCOUNTS'));
      (request as any).user = {
        username: `apiKey:${keyDoc.name}`,
        role: hasWriteScope ? 'MANAGER' : 'VIEWER',
        team: 'ALL',
        scopes: keyDoc.scopes
      };
      return true;
    }

    // 3. JWT Bearer Token (or ?token= fallback for file downloads)
    const token = this.extractTokenFromHeader(request) || ((request.query as any)?.token as string | undefined);

    if (!token) {
      throw new UnauthorizedException('Yêu cầu xác thực. Token không tìm thấy.');
    }

    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: process.env.JWT_SECRET || 'fallback-secret-keys-for-arms-dev'
      });
      (request as any).user = payload;
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn.');
    }

    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
