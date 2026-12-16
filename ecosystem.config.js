const fs = require('fs');
const path = require('path');

/**
 * Load root .env once so every PM2 process (API, Worker, Web, Python Checker)
 * shares the exact same Single Source of Truth (MONGODB_URI=arms_v2, JWT_SECRET, ARMS_API_KEY).
 */
function loadRootEnv() {
  const envPath = path.join(__dirname, '.env');
  const parsed = {};
  if (!fs.existsSync(envPath)) return parsed;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    parsed[k] = v;
  }
  return parsed;
}

const rootEnv = loadRootEnv();
const sharedEnv = {
  NODE_ENV: 'production',
  PORT: rootEnv.PORT || process.env.PORT || '4000',
  MONGODB_URI: rootEnv.MONGODB_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/arms_v2',
  REDIS_URL: rootEnv.REDIS_URL || process.env.REDIS_URL || 'redis://localhost:6379',
  ENCRYPTION_KEY_BASE64: rootEnv.ENCRYPTION_KEY_BASE64 || process.env.ENCRYPTION_KEY_BASE64 || '',
  JWT_SECRET: rootEnv.JWT_SECRET || process.env.JWT_SECRET || '',
  JWT_EXPIRES_IN: rootEnv.JWT_EXPIRES_IN || process.env.JWT_EXPIRES_IN || '24h',
  ARMS_API_KEY: rootEnv.ARMS_API_KEY || process.env.ARMS_API_KEY || '',
  UPLOAD_MAX_MB: rootEnv.UPLOAD_MAX_MB || '100',
  EXPORT_MAX_ROWS: rootEnv.EXPORT_MAX_ROWS || '50000'
};

module.exports = {
  apps: [
    {
      name: 'arms-enterprise-api',
      cwd: __dirname,
      script: 'apps/api/dist/main.js',
      watch: false,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
      env: sharedEnv
    },
    {
      name: 'arms-enterprise-worker',
      cwd: __dirname,
      script: 'apps/worker/dist/main.js',
      watch: false,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
      env: sharedEnv
    },
    {
      name: 'arms-enterprise-web',
      cwd: path.join(__dirname, 'apps/web'),
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3000',
      watch: false,
      autorestart: true,
      max_restarts: 5,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_URL: `http://localhost:${sharedEnv.PORT}/api`
      }
    },
    {
      name: 'arms-shopee-checker',
      cwd: path.join(__dirname, 'apps/shopee-checker'),
      interpreter: 'python',
      script: 'shopee_arms_sync.py',
      args: '--concurrency 2 --delay 0.8',
      watch: false,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      env: {
        ARMS_API_URL: `http://localhost:${sharedEnv.PORT}/api`,
        ARMS_API_KEY: sharedEnv.ARMS_API_KEY,
        MONGODB_URI: sharedEnv.MONGODB_URI,
        ENCRYPTION_KEY_BASE64: sharedEnv.ENCRYPTION_KEY_BASE64
      }
    }
  ]
};
