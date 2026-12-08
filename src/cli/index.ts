import { runWire, wireShellRc, wireSettings } from './wire.js';
import { runDoctor } from './doctor.js';
import { runChat } from './chat.js';
import { runGemini } from './launch.js';
import { ProviderRegistry } from '../providers/registry.js';
import { loadJsonConfig } from '../config/store.js';
import { fetchModelCatalog } from '../providers/catalog.js';
import {
  collectFgcModels,
  syncModelDefinitions,
} from './model-definitions.js';

const USAGE = `FGC — Free Gemini CLI

Perintah:
  fgc gemini      Chat! (start gateway otomatis + env benar + model tersinkron)
  fgc wire        Suntikkan gateway ke Gemini CLI (sekali saja, auto-install CLI)
  fgc doctor      Diagnosa gateway, key provider, wire, dan sinkronisasi model
  fgc models      Daftar model gabungan semua provider
  fgc sync-models  Tulis model FGC ke dialog /model Gemini CLI
  fgc chat        REPL fallback tanpa Gemini CLI
  fgcd            Jalankan gateway saja (panel: http://127.0.0.1:8317)

Kelola API key & model dari panel web: http://127.0.0.1:8317/
`;

function gatewayPort(): number {
  return loadJsonConfig().port ?? 8317;
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const rest = process.argv.slice(3);
  switch (cmd) {
    case 'gemini':
    case 'go':
      await runGemini(rest);
      break;
    case 'wire':
      await runWire(gatewayPort(), loadJsonConfig().defaultModel || undefined);
      break;
    case 'wire-patch': {
      const s = wireSettings();
      const rc = wireShellRc(gatewayPort(), loadJsonConfig().defaultModel || undefined);
      console.log(`settings: ${s.file} (${s.changed ? 'updated' : 'unchanged'})`);
      console.log(`shell rc: ${rc.file} (${rc.changed ? 'updated' : 'unchanged'})`);
      break;
    }
    case 'doctor':
      await runDoctor();
      break;
    case 'models': {
      const registry = new ProviderRegistry(loadJsonConfig());
      for (const def of registry.listDefs()) {
        if (!registry.isEnabled(def.slug) || !registry.hasKey(def.slug)) continue;
        const rt = registry.runtime(def.slug);
        if (!rt) continue;
        const { models, error } = await fetchModelCatalog(rt);
        if (error) {
          console.error(`✗ ${def.slug}: ${error}`);
          continue;
        }
        console.log(`\n${def.label} (${def.slug}):`);
        for (const m of models) console.log(`  ${def.slug}/${m}`);
      }
      break;
    }
    case 'sync-models': {
      const registry = new ProviderRegistry(loadJsonConfig());
      const result = syncModelDefinitions(await collectFgcModels(registry));
      if (result.count === 0) {
        console.log('Belum ada model FGC \u2014 isi API key di panel web: http://127.0.0.1:8317/');
        break;
      }
      console.log(
        `${result.changed ? 'Disinkronkan' : 'Sudah ada'}: ${result.count} model FGC \u2192 ${result.file}`,
      );
      console.log('Restart chat via `fgc gemini` agar dialog /model memuat model baru.');
      break;
    }
    case 'chat':
      await runChat();
      break;
    case 'start':
    case 'serve': {
      const { startServer } = await import('../server/index.js');
      startServer();
      break;
    }
    default:
      console.log(USAGE);
      break;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
