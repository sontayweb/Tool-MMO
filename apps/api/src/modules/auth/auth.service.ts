import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { IUser } from '@arms/shared';
import { AuditService } from '../audit/audit.service.js';

export interface UserPayload {
  username: string;
  role: string;
  team: string;
  display_name?: string;
}

export function hashPasswordScrypt(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(plain: string, storedHash: string): boolean {
  if (!storedHash || !plain) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hexHash] = parts;
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  return storedHash === plain;
}

@Injectable()
export class AuthService {
  // Built-in seed presets for rapid local/dev usage (ONLY used if user does not exist in DB)
  private readonly defaultUsers = [
    { username: 'owner', password: 'password123', role: 'OWNER', team: 'ALL', display_name: 'Quản Lý Tổng (Owner)' },
    { username: 'manager', password: 'password123', role: 'MANAGER', team: 'ALL', display_name: 'Giám Sát Viên' },
    { username: 'nv_hanoi', password: 'password123', role: 'MEMBER', team: 'TEAM_HA_NOI', display_name: 'Nhân Viên Team Hà Nội' },
    { username: 'nv_tiktok', password: 'password123', role: 'MEMBER', team: 'TEAM_TIKTOK_US', display_name: 'Nhân Viên Team TikTok' },
    { username: 'viewer', password: 'password123', role: 'VIEWER', team: 'ALL', display_name: 'Khách Xem' },
    { username: 'auditor', password: 'password123', role: 'AUDITOR', team: 'ALL', display_name: 'Kiểm Toán Viên' }
  ];

  constructor(
    private readonly jwtService: JwtService,
    @InjectModel('User') private readonly userModel: Model<IUser>,
    private readonly auditService: AuditService
  ) {}

  async login(username: string, pass: string, ipAddress?: string) {
    if (!username || !pass) {
      throw new UnauthorizedException('Tên đăng nhập hoặc mật khẩu không chính xác');
    }
    const cleanUser = String(username).toLowerCase().trim();

    // 1. Check dynamic DB user first (including DISABLED check so disabled DB users never fall back to presets!)
    const dbUser = await this.userModel.findOne({ username: cleanUser }).exec();

    let finalRole = 'MEMBER';
    let finalTeam = 'ALL';
    let finalDisplayName = cleanUser;

    if (dbUser) {
      if (dbUser.status !== 'ACTIVE') {
        throw new UnauthorizedException('Tài khoản đã bị khóa hoặc vô hiệu hóa');
      }
      if (!verifyPasswordScrypt(pass, dbUser.password_hash)) {
        throw new UnauthorizedException('Tên đăng nhập hoặc mật khẩu không chính xác');
      }
      // Auto-upgrade legacy plaintext hash to scrypt on login
      if (!dbUser.password_hash.startsWith('scrypt$')) {
        dbUser.password_hash = hashPasswordScrypt(pass);
        await dbUser.save().catch(() => {});
      }
      finalRole = dbUser.role;
      finalTeam = dbUser.team || 'ALL';
      finalDisplayName = dbUser.display_name || dbUser.username;
    } else {
      const preset = this.defaultUsers.find(
        (u) => u.username === cleanUser && u.password === pass
      );
      if (!preset) {
        throw new UnauthorizedException('Tên đăng nhập hoặc mật khẩu không chính xác');
      }
      finalRole = preset.role;
      finalTeam = preset.team;
      finalDisplayName = preset.display_name;
    }

    const payload: UserPayload = { 
      username: cleanUser, 
      role: finalRole, 
      team: finalTeam,
      display_name: finalDisplayName 
    };

    // Ghi vết kiểm toán đăng nhập
    await this.auditService.record({
      action: 'AUTH_LOGIN',
      actor_id: cleanUser,
      actor_username: cleanUser,
      ip_address: ipAddress || '127.0.0.1',
      details: {
        role: finalRole,
        team: finalTeam,
        display_name: finalDisplayName
      }
    });
    
    return {
      access_token: await this.jwtService.signAsync(payload),
      user: {
        username: cleanUser,
        role: finalRole,
        team: finalTeam,
        display_name: finalDisplayName
      }
    };
  }

  async validateUser(payload: UserPayload) {
    return { 
      username: payload.username, 
      role: payload.role, 
      team: payload.team || 'ALL',
      display_name: payload.display_name 
    };
  }
}
