import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BotDifficulty } from '../shared/types.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppConfig {
  server: {
    host: string;
    port: number;
    trustProxy: boolean;
    hideLanUrls: boolean;
    allowedOrigins: string[];
    staticCacheMaxAgeSec: number;
    immutableAssetsMaxAgeSec: number;
    shutdownGraceMs: number;
  };
  websocket: {
    maxPayloadBytes: number;
    maxTotalClients: number;
    maxClientsPerIp: number;
    heartbeatIntervalMs: number;
    backpressureDropBytes: number;
    backpressureCloseBytes: number;
    compression: {
      enabled: boolean;
      thresholdBytes: number;
      level: number;
    };
  };
  rateLimit: {
    msgWindowMs: number;
    msgMaxPerWindow: number;
    ipMsgWindowMs: number;
    ipMsgMaxPerWindow: number;
    joinRoomWindowMs: number;
    joinRoomMaxPerIp: number;
  };
  rooms: {
    maxRooms: number;
    schedulerIntervalMs: number;
    maxCatchUpSteps: number;
    disconnectGraceSec: number;
    privateRoomIdleTimeoutSec: number;
    quickMatchTimeoutSec: number;
  };
  protocol: {
    deltaSync: boolean;
    keyframeIntervalTicks: number;
    omitStaticFields: boolean;
    oneShotVfx: boolean;
  };
  bot: {
    defaultDifficulty: BotDifficulty;
  };
  replay: {
    enabled: boolean;
    maxInMemory: number;
    saveToDisk: boolean;
    saveDir: string;
    exposeApi: boolean;
  };
  logging: {
    structuredJson: boolean;
    level: LogLevel;
  };
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U>
    ? Array<U>
    : T[K] extends Record<string, unknown>
      ? DeepPartial<T[K]>
      : T[K];
};

export const DEFAULT_CONFIG: AppConfig = {
  server: {
    host: '0.0.0.0',
    port: 3000,
    trustProxy: false,
    hideLanUrls: false,
    allowedOrigins: [],
    staticCacheMaxAgeSec: 86400,
    immutableAssetsMaxAgeSec: 31536000,
    shutdownGraceMs: 5000
  },
  websocket: {
    maxPayloadBytes: 65536,
    maxTotalClients: 200,
    maxClientsPerIp: 16,
    heartbeatIntervalMs: 30000,
    backpressureDropBytes: 262144,
    backpressureCloseBytes: 2097152,
    compression: {
      enabled: false,
      thresholdBytes: 1024,
      level: 1
    }
  },
  rateLimit: {
    msgWindowMs: 1000,
    msgMaxPerWindow: 40,
    ipMsgWindowMs: 1000,
    ipMsgMaxPerWindow: 120,
    joinRoomWindowMs: 60000,
    joinRoomMaxPerIp: 30
  },
  rooms: {
    maxRooms: 128,
    schedulerIntervalMs: 16,
    maxCatchUpSteps: 4,
    disconnectGraceSec: 45,
    privateRoomIdleTimeoutSec: 600,
    quickMatchTimeoutSec: 60
  },
  protocol: {
    deltaSync: true,
    keyframeIntervalTicks: 20,
    omitStaticFields: true,
    oneShotVfx: true
  },
  bot: {
    defaultDifficulty: 'normal'
  },
  replay: {
    enabled: true,
    maxInMemory: 50,
    saveToDisk: false,
    saveDir: 'data/replays',
    exposeApi: true
  },
  logging: {
    structuredJson: true,
    level: 'info'
  }
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function readString(
  obj: Record<string, unknown> | undefined,
  key: string,
  fallback: string,
  pathLabel: string,
  allowEmpty = false
): string {
  if (!obj || obj[key] === undefined) return fallback;
  const val = obj[key];
  if (typeof val !== 'string' || (!allowEmpty && val.trim().length === 0)) {
    throw new Error(`Invalid config value at "${pathLabel}": expected non-empty string`);
  }
  return val;
}

function readBoolean(
  obj: Record<string, unknown> | undefined,
  key: string,
  fallback: boolean,
  pathLabel: string
): boolean {
  if (!obj || obj[key] === undefined) return fallback;
  const val = obj[key];
  if (typeof val !== 'boolean') {
    throw new Error(`Invalid config value at "${pathLabel}": expected boolean`);
  }
  return val;
}

function readInt(
  obj: Record<string, unknown> | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
  pathLabel: string
): number {
  if (!obj || obj[key] === undefined) return fallback;
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
    throw new Error(`Invalid config value at "${pathLabel}": expected integer in [${min}, ${max}]`);
  }
  return val;
}

function readStringArray(
  obj: Record<string, unknown> | undefined,
  key: string,
  fallback: string[],
  pathLabel: string
): string[] {
  if (!obj || obj[key] === undefined) return [...fallback];
  const val = obj[key];
  if (!Array.isArray(val) || !val.every((x) => typeof x === 'string')) {
    throw new Error(`Invalid config value at "${pathLabel}": expected string[]`);
  }
  return val.map((s) => s.trim()).filter((s) => s.length > 0);
}

function readSection(
  root: Record<string, unknown>,
  key: string
): Record<string, unknown> | undefined {
  if (root[key] === undefined) return undefined;
  if (!isPlainObject(root[key])) {
    throw new Error(`Invalid config section "${key}": expected object`);
  }
  return root[key] as Record<string, unknown>;
}

const VALID_DIFFICULTIES = new Set<BotDifficulty>(['easy', 'normal', 'hard']);
const VALID_LOG_LEVELS = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);

export function validateConfig(raw: unknown): AppConfig {
  if (raw === undefined) {
    return structuredClone(DEFAULT_CONFIG);
  }
  if (!isPlainObject(raw)) {
    throw new Error('Invalid config root: expected JSON object');
  }

  const srv = readSection(raw, 'server');
  const ws = readSection(raw, 'websocket');
  const wsComp = ws ? readSection(ws, 'compression') : undefined;
  const rl = readSection(raw, 'rateLimit');
  const rooms = readSection(raw, 'rooms');
  const proto = readSection(raw, 'protocol');
  const bot = readSection(raw, 'bot');
  const replay = readSection(raw, 'replay');
  const log = readSection(raw, 'logging');

  const backpressureDropBytes = readInt(
    ws,
    'backpressureDropBytes',
    DEFAULT_CONFIG.websocket.backpressureDropBytes,
    1024,
    64 * 1024 * 1024,
    'websocket.backpressureDropBytes'
  );
  const backpressureCloseBytes = readInt(
    ws,
    'backpressureCloseBytes',
    DEFAULT_CONFIG.websocket.backpressureCloseBytes,
    backpressureDropBytes,
    128 * 1024 * 1024,
    'websocket.backpressureCloseBytes'
  );

  const rawDifficulty = readString(
    bot,
    'defaultDifficulty',
    DEFAULT_CONFIG.bot.defaultDifficulty,
    'bot.defaultDifficulty'
  ) as BotDifficulty;
  if (!VALID_DIFFICULTIES.has(rawDifficulty)) {
    throw new Error(
      `Invalid config value at "bot.defaultDifficulty": expected "easy" | "normal" | "hard"`
    );
  }

  const rawLogLevel = readString(
    log,
    'level',
    DEFAULT_CONFIG.logging.level,
    'logging.level'
  ) as LogLevel;
  if (!VALID_LOG_LEVELS.has(rawLogLevel)) {
    throw new Error(
      `Invalid config value at "logging.level": expected "debug" | "info" | "warn" | "error"`
    );
  }

  return {
    server: {
      host: readString(srv, 'host', DEFAULT_CONFIG.server.host, 'server.host'),
      port: readInt(srv, 'port', DEFAULT_CONFIG.server.port, 0, 65535, 'server.port'),
      trustProxy: readBoolean(srv, 'trustProxy', DEFAULT_CONFIG.server.trustProxy, 'server.trustProxy'),
      hideLanUrls: readBoolean(
        srv,
        'hideLanUrls',
        DEFAULT_CONFIG.server.hideLanUrls,
        'server.hideLanUrls'
      ),
      allowedOrigins: readStringArray(
        srv,
        'allowedOrigins',
        DEFAULT_CONFIG.server.allowedOrigins,
        'server.allowedOrigins'
      ),
      staticCacheMaxAgeSec: readInt(
        srv,
        'staticCacheMaxAgeSec',
        DEFAULT_CONFIG.server.staticCacheMaxAgeSec,
        0,
        31536000,
        'server.staticCacheMaxAgeSec'
      ),
      immutableAssetsMaxAgeSec: readInt(
        srv,
        'immutableAssetsMaxAgeSec',
        DEFAULT_CONFIG.server.immutableAssetsMaxAgeSec,
        0,
        315360000,
        'server.immutableAssetsMaxAgeSec'
      ),
      shutdownGraceMs: readInt(
        srv,
        'shutdownGraceMs',
        DEFAULT_CONFIG.server.shutdownGraceMs,
        100,
        60000,
        'server.shutdownGraceMs'
      )
    },
    websocket: {
      maxPayloadBytes: readInt(
        ws,
        'maxPayloadBytes',
        DEFAULT_CONFIG.websocket.maxPayloadBytes,
        1024,
        16 * 1024 * 1024,
        'websocket.maxPayloadBytes'
      ),
      maxTotalClients: readInt(
        ws,
        'maxTotalClients',
        DEFAULT_CONFIG.websocket.maxTotalClients,
        1,
        50000,
        'websocket.maxTotalClients'
      ),
      maxClientsPerIp: readInt(
        ws,
        'maxClientsPerIp',
        DEFAULT_CONFIG.websocket.maxClientsPerIp,
        1,
        10000,
        'websocket.maxClientsPerIp'
      ),
      heartbeatIntervalMs: readInt(
        ws,
        'heartbeatIntervalMs',
        DEFAULT_CONFIG.websocket.heartbeatIntervalMs,
        1000,
        300000,
        'websocket.heartbeatIntervalMs'
      ),
      backpressureDropBytes,
      backpressureCloseBytes,
      compression: {
        enabled: readBoolean(
          wsComp,
          'enabled',
          DEFAULT_CONFIG.websocket.compression.enabled,
          'websocket.compression.enabled'
        ),
        thresholdBytes: readInt(
          wsComp,
          'thresholdBytes',
          DEFAULT_CONFIG.websocket.compression.thresholdBytes,
          0,
          1024 * 1024,
          'websocket.compression.thresholdBytes'
        ),
        level: readInt(
          wsComp,
          'level',
          DEFAULT_CONFIG.websocket.compression.level,
          0,
          9,
          'websocket.compression.level'
        )
      }
    },
    rateLimit: {
      msgWindowMs: readInt(
        rl,
        'msgWindowMs',
        DEFAULT_CONFIG.rateLimit.msgWindowMs,
        100,
        300000,
        'rateLimit.msgWindowMs'
      ),
      msgMaxPerWindow: readInt(
        rl,
        'msgMaxPerWindow',
        DEFAULT_CONFIG.rateLimit.msgMaxPerWindow,
        1,
        10000,
        'rateLimit.msgMaxPerWindow'
      ),
      ipMsgWindowMs: readInt(
        rl,
        'ipMsgWindowMs',
        DEFAULT_CONFIG.rateLimit.ipMsgWindowMs,
        100,
        300000,
        'rateLimit.ipMsgWindowMs'
      ),
      ipMsgMaxPerWindow: readInt(
        rl,
        'ipMsgMaxPerWindow',
        DEFAULT_CONFIG.rateLimit.ipMsgMaxPerWindow,
        1,
        50000,
        'rateLimit.ipMsgMaxPerWindow'
      ),
      joinRoomWindowMs: readInt(
        rl,
        'joinRoomWindowMs',
        DEFAULT_CONFIG.rateLimit.joinRoomWindowMs,
        1000,
        600000,
        'rateLimit.joinRoomWindowMs'
      ),
      joinRoomMaxPerIp: readInt(
        rl,
        'joinRoomMaxPerIp',
        DEFAULT_CONFIG.rateLimit.joinRoomMaxPerIp,
        1,
        10000,
        'rateLimit.joinRoomMaxPerIp'
      )
    },
    rooms: {
      maxRooms: readInt(rooms, 'maxRooms', DEFAULT_CONFIG.rooms.maxRooms, 1, 10000, 'rooms.maxRooms'),
      schedulerIntervalMs: readInt(
        rooms,
        'schedulerIntervalMs',
        DEFAULT_CONFIG.rooms.schedulerIntervalMs,
        4,
        100,
        'rooms.schedulerIntervalMs'
      ),
      maxCatchUpSteps: readInt(
        rooms,
        'maxCatchUpSteps',
        DEFAULT_CONFIG.rooms.maxCatchUpSteps,
        1,
        20,
        'rooms.maxCatchUpSteps'
      ),
      disconnectGraceSec: readInt(
        rooms,
        'disconnectGraceSec',
        DEFAULT_CONFIG.rooms.disconnectGraceSec,
        1,
        600,
        'rooms.disconnectGraceSec'
      ),
      privateRoomIdleTimeoutSec: readInt(
        rooms,
        'privateRoomIdleTimeoutSec',
        DEFAULT_CONFIG.rooms.privateRoomIdleTimeoutSec,
        5,
        86400,
        'rooms.privateRoomIdleTimeoutSec'
      ),
      quickMatchTimeoutSec: readInt(
        rooms,
        'quickMatchTimeoutSec',
        DEFAULT_CONFIG.rooms.quickMatchTimeoutSec,
        1,
        3600,
        'rooms.quickMatchTimeoutSec'
      )
    },
    protocol: {
      deltaSync: readBoolean(
        proto,
        'deltaSync',
        DEFAULT_CONFIG.protocol.deltaSync,
        'protocol.deltaSync'
      ),
      keyframeIntervalTicks: readInt(
        proto,
        'keyframeIntervalTicks',
        DEFAULT_CONFIG.protocol.keyframeIntervalTicks,
        1,
        1200,
        'protocol.keyframeIntervalTicks'
      ),
      omitStaticFields: readBoolean(
        proto,
        'omitStaticFields',
        DEFAULT_CONFIG.protocol.omitStaticFields,
        'protocol.omitStaticFields'
      ),
      oneShotVfx: readBoolean(
        proto,
        'oneShotVfx',
        DEFAULT_CONFIG.protocol.oneShotVfx,
        'protocol.oneShotVfx'
      )
    },
    bot: {
      defaultDifficulty: rawDifficulty
    },
    replay: {
      enabled: readBoolean(replay, 'enabled', DEFAULT_CONFIG.replay.enabled, 'replay.enabled'),
      maxInMemory: readInt(
        replay,
        'maxInMemory',
        DEFAULT_CONFIG.replay.maxInMemory,
        1,
        5000,
        'replay.maxInMemory'
      ),
      saveToDisk: readBoolean(
        replay,
        'saveToDisk',
        DEFAULT_CONFIG.replay.saveToDisk,
        'replay.saveToDisk'
      ),
      saveDir: readString(replay, 'saveDir', DEFAULT_CONFIG.replay.saveDir, 'replay.saveDir'),
      exposeApi: readBoolean(
        replay,
        'exposeApi',
        DEFAULT_CONFIG.replay.exposeApi,
        'replay.exposeApi'
      )
    },
    logging: {
      structuredJson: readBoolean(
        log,
        'structuredJson',
        DEFAULT_CONFIG.logging.structuredJson,
        'logging.structuredJson'
      ),
      level: rawLogLevel
    }
  };
}

export function resolveConfigPathFromArgv(argv: readonly string[] = process.argv.slice(2)): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--config' && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith('--config=')) {
      const val = arg.slice('--config='.length).trim();
      if (val) return val;
    }
  }
  return undefined;
}

export function findDefaultConfigPath(): string | null {
  const cwdPath = path.resolve(process.cwd(), 'config.json');
  if (fs.existsSync(cwdPath)) return cwdPath;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const parentPath = path.resolve(here, '../config.json');
  if (fs.existsSync(parentPath)) return parentPath;
  const grandParentPath = path.resolve(here, '../../config.json');
  if (fs.existsSync(grandParentPath)) return grandParentPath;
  return null;
}

export function loadConfig(explicitPath?: string): { config: AppConfig; configPath: string | null } {
  const targetPath = explicitPath ? path.resolve(explicitPath) : findDefaultConfigPath();
  if (!targetPath) {
    return { config: validateConfig(undefined), configPath: null };
  }
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Config file not found: ${targetPath}`);
  }
  const rawText = fs.readFileSync(targetPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse config JSON at "${targetPath}": ${detail}`);
  }
  return { config: validateConfig(parsed), configPath: targetPath };
}

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

export interface StructuredLogger {
  debug(event: string, data?: Record<string, unknown>): void;
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

export function createLogger(cfg: AppConfig['logging']): StructuredLogger {
  const minWeight = LOG_LEVEL_WEIGHT[cfg.level];

  const write = (level: LogLevel, event: string, data?: Record<string, unknown>): void => {
    if (LOG_LEVEL_WEIGHT[level] < minWeight) return;
    if (cfg.structuredJson) {
      const payload = JSON.stringify({
        ts: new Date().toISOString(),
        level,
        event,
        ...(data ?? {})
      });
      if (level === 'error') {
        console.error(payload);
      } else if (level === 'warn') {
        console.warn(payload);
      } else {
        console.log(payload);
      }
      return;
    }
    const suffix = data && Object.keys(data).length > 0 ? ` ${JSON.stringify(data)}` : '';
    const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${event}${suffix}`;
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (event, data) => write('debug', event, data),
    info: (event, data) => write('info', event, data),
    warn: (event, data) => write('warn', event, data),
    error: (event, data) => write('error', event, data)
  };
}
