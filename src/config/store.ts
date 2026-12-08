import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { GatewayConfig } from '../providers/types.js';

export const FGC_DIR = process.env.FGC_HOME
  ? path.join(process.env.FGC_HOME, '.fgc')
  : path.join(os.homedir(), '.fgc');
export const ENV_FILE = path.join(FGC_DIR, 'gateway.env');
export const JSON_FILE = path.join(FGC_DIR, 'gateway.json');
export const LOG_DIR = path.join(FGC_DIR, 'logs');

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function serializeEnvFile(entries: Record<string, string>): string {
  return (
    Object.entries(entries)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') + '\n'
  );
}

export function defaultConfig(): GatewayConfig {
  return {
    port: 8317,
    defaultModel: '',
    fallback: [],
    providers: {},
    custom: [],
  };
}

export function loadJsonConfig(): GatewayConfig {
  try {
    const raw = fs.readFileSync(JSON_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<GatewayConfig>;
    return { ...defaultConfig(), ...parsed };
  } catch {
    return defaultConfig();
  }
}

export function saveJsonConfig(config: GatewayConfig): void {
  fs.mkdirSync(FGC_DIR, { recursive: true });
  fs.writeFileSync(JSON_FILE, JSON.stringify(config, null, 2) + '\n');
}

export function loadEnv(): Record<string, string> {
  try {
    return parseEnvFile(fs.readFileSync(ENV_FILE, 'utf8'));
  } catch {
    return {};
  }
}

export function saveEnv(entries: Record<string, string>): void {
  fs.mkdirSync(FGC_DIR, { recursive: true });
  fs.writeFileSync(ENV_FILE, serializeEnvFile(entries), { mode: 0o600 });
}

export function readEnvValue(key: string): string | null {
  if (key === null) return null;
  const env = loadEnv();
  if (env[key]) return env[key];
  return process.env[key] ?? null;
}

export function writeEnvValue(key: string, value: string): void {
  const env = loadEnv();
  env[key] = value;
  saveEnv(env);
}

export function removeEnvValue(key: string): void {
  const env = loadEnv();
  delete env[key];
  saveEnv(env);
}

export function envValueTail(key: string): string {
  const value = readEnvValue(key);
  if (!value) return '';
  return value.length <= 4 ? '****' : `••••${value.slice(-4)}`;
}

export interface ConfigWatcher {
  close(): void;
}

export function watchConfig(onChange: () => void): ConfigWatcher {
  let timer: NodeJS.Timeout | null = null;
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, 250);
  };
  const watchers: Array<fs.FSWatcher> = [];
  for (const file of [ENV_FILE, JSON_FILE]) {
    try {
      const w = fs.watch(file, trigger);
      w.on('error', () => {});
      watchers.push(w);
    } catch {
      // file may not exist yet; ignore
    }
  }
  let dirWatcher: fs.FSWatcher | null = null;
  try {
    dirWatcher = fs.watch(FGC_DIR, (_event, filename) => {
      if (filename === 'gateway.env' || filename === 'gateway.json') trigger();
    });
    dirWatcher.on('error', () => {});
  } catch {
    // dir may not exist yet
  }
  return {
    close() {
      for (const w of watchers) w.close();
      dirWatcher?.close();
      if (timer) clearTimeout(timer);
    },
  };
}
