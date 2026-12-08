import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadJsonConfig } from '../config/store.js';

const SERVER_SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'server',
  'main.js',
);

async function gatewayAlive(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(800),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * `fgc gemini` — jalankan Gemini CLI dengan env gateway yang selalu benar.
 * Gateway dimulai otomatis bila belum berjalan.
 */
export async function runGemini(args: string[] = []): Promise<void> {
  const config = loadJsonConfig();
  const port = config.port ?? 8317;

  if (!(await gatewayAlive(port))) {
    console.log('Gateway belum berjalan — memulai fgcd di background...');
    const child = spawn(process.execPath, [SERVER_SCRIPT, '--port', String(port)], {
      detached: true,
      stdio: 'ignore',
      env: process.env,
    });
    child.unref();
    for (let i = 0; i < 30 && !(await gatewayAlive(port)); i++) {
      await sleep(100);
    }
    if (!(await gatewayAlive(port))) {
      console.error('Gagal memulai gateway. Coba manual: fgcd');
      process.exit(1);
    }
    console.log(`Gateway aktif di http://127.0.0.1:${port}`);
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${port}`,
    GEMINI_API_KEY: 'fgc-local',
  };
  if (config.defaultModel) env.GEMINI_MODEL = config.defaultModel;

  const res = spawnSync('gemini', args, { stdio: 'inherit', env });
  if (res.error && (res.error as NodeJS.ErrnoException).code === 'ENOENT') {
    console.error("Perintah 'gemini' tidak ditemukan. Jalankan: fgc wire");
    process.exit(1);
  }
  process.exit(res.status ?? 0);
}
