import readline from 'node:readline/promises';
import { BUILTIN_PROVIDERS } from '../providers/builtin.js';
import {
  loadEnv,
  writeEnvValue,
  saveJsonConfig,
  loadJsonConfig,
} from '../config/store.js';
import { ProviderRegistry } from '../providers/registry.js';
import { fetchModelCatalog } from '../providers/catalog.js';

export async function runSetup(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('FGC setup — konfigurasi API key provider (kosongkan untuk skip)\n');

  const env = loadEnv();
  for (const def of BUILTIN_PROVIDERS) {
    if (!def.keyEnv) continue;
    const existing = env[def.keyEnv];
    const hint = existing ? ' [sudah diisi]' : '';
    const answer = (await rl.question(`${def.label} — ${def.keyEnv}${hint}: `)).trim();
    if (answer) writeEnvValue(def.keyEnv, answer);
  }

  const registry = new ProviderRegistry(loadJsonConfig());
  const withKeys = registry.listRuntime().filter((p) => p.enabled && (p.apiKey || !p.keyEnv));
  if (!withKeys.length) {
    console.log('\nTidak ada provider dengan key. Jalankan `fgc setup` lagi nanti.');
    rl.close();
    return;
  }

  console.log('\nMengambil daftar model untuk pemilihan default...');
  const first = withKeys[0];
  const { models, error } = await fetchModelCatalog(first);
  let defaultModel = '';
  if (models.length) {
    console.log(`\nModel ${first.label} (contoh 20 pertama):`);
    models.slice(0, 20).forEach((m, i) => console.log(`  [${i}] ${m}`));
    const pick = (await rl.question('Nomor model default (enter = skip): ')).trim();
    const idx = Number(pick);
    if (pick && Number.isInteger(idx) && models[idx]) {
      defaultModel = `${first.slug}/${models[idx]}`;
    }
  } else {
    console.log(`Gagal ambil katalog ${first.label}${error ? ` (${error})` : ''}`);
  }
  if (!defaultModel) {
    defaultModel = (await rl.question('Default model manual (mis. groq/llama-3.3-70b): ')).trim();
  }

  const fallbackInput = (
    await rl.question(
      'Fallback chain (pisahkan koma, mis. gemini/gemini-2.5-flash,groq/llama-3.3-70b): ',
    )
  ).trim();

  const config = registry.getConfig();
  if (defaultModel) config.defaultModel = defaultModel.replace(/^models\//, '');
  if (fallbackInput) {
    config.fallback = fallbackInput
      .split(',')
      .map((s) => s.trim().replace(/^models\//, ''))
      .filter(Boolean);
  }
  saveJsonConfig(config);

  console.log('\nSelesai. Config: ~/.fgc/gateway.json');
  console.log('Jalankan: fgcd  (server)  lalu  fgc wire  (suntikkan ke Gemini CLI)');
  rl.close();
}
