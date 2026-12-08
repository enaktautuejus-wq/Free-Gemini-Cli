import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const WIRE_BLOCK_START = '# >>> fgc wire >>>';
const WIRE_BLOCK_END = '# <<< fgc wire <<<';

function geminiSettingsPath(): string {
  return path.join(os.homedir(), '.gemini', 'settings.json');
}

export { geminiSettingsPath };

export function wireSettings(): { changed: boolean; file: string } {
  const file = geminiSettingsPath();
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    settings = {};
  }
  const security = (settings['security'] as Record<string, unknown>) ?? {};
  const auth = (security['auth'] as Record<string, unknown>) ?? {};
  if (auth['selectedType'] !== 'gemini-api-key') {
    settings['security'] = {
      ...security,
      auth: { ...auth, selectedType: 'gemini-api-key' },
    };
    const privacy = (settings['privacy'] as Record<string, unknown>) ?? {};
    if (privacy['usageStatisticsEnabled'] === undefined) {
      settings['privacy'] = { ...privacy, usageStatisticsEnabled: false };
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    return { changed: true, file };
  }
  return { changed: false, file };
}

function shellRc(): string {
  const shell = process.env.SHELL ?? '/bin/bash';
  if (shell.includes('zsh')) return path.join(os.homedir(), '.zshrc');
  return path.join(os.homedir(), '.bashrc');
}

export function wireShellRc(port: number): { changed: boolean; file: string } {
  const file = shellRc();
  let content = '';
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    content = '';
  }
  const block = [
    WIRE_BLOCK_START,
    'export GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:' + port,
    'export GEMINI_API_KEY=fgc-local',
    WIRE_BLOCK_END,
  ].join('\n');
  if (content.includes(WIRE_BLOCK_START)) {
    if (content.includes(`127.0.0.1:${port}`)) return { changed: false, file };
    const re = new RegExp(`${WIRE_BLOCK_START}[\\s\\S]*?${WIRE_BLOCK_END}`);
    fs.writeFileSync(file, content.replace(re, block));
    return { changed: true, file };
  }
  fs.writeFileSync(file, (content ? content.replace(/\n*$/, '\n') : '') + block + '\n');
  return { changed: true, file };
}

export function geminiCliInstalled(): boolean {
  const res = spawnSync('which', ['gemini'], { encoding: 'utf8' });
  return res.status === 0 && (res.stdout ?? '').trim().length > 0;
}

export function installGeminiCli(): boolean {
  console.log('Gemini CLI tidak ditemukan. Menginstall @google/gemini-cli ...');
  const res = spawnSync('npm', ['install', '-g', '@google/gemini-cli'], {
    stdio: 'inherit',
  });
  return res.status === 0;
}

export async function runWire(port: number): Promise<void> {
  const settings = wireSettings();
  console.log(
    `${settings.changed ? 'Ditulis' : 'Sudah ada'}: ${settings.file} (auth=gemini-api-key, login Google dilewati)`,
  );
  const rc = wireShellRc(port);
  console.log(
    `${rc.changed ? 'Ditulis' : 'Sudah ada'}: ${rc.file} (GOOGLE_GEMINI_BASE_URL → 127.0.0.1:${port})`,
  );
  if (!geminiCliInstalled()) {
    const ok = installGeminiCli();
    if (!ok) {
      console.error('Install Gemini CLI gagal. Coba manual: npm i -g @google/gemini-cli');
      process.exitCode = 1;
      return;
    }
  } else {
    console.log('Gemini CLI: sudah terpasang');
  }
  console.log('\nSelesai. Jalankan: source ~/.bashrc && gemini');
}
