import { createApp } from './app.js';
import { ProviderRegistry } from '../providers/registry.js';
import { watchConfig, loadJsonConfig } from '../config/store.js';
import { invalidateCatalog } from '../providers/catalog.js';

export function startServer(portOverride?: number): void {
  const registry = new ProviderRegistry(loadJsonConfig());
  const config = registry.getConfig();
  const port = portOverride ?? Number(process.env.FGC_PORT ?? config.port ?? 8317);

  watchConfig(() => {
    registry.reload();
    for (const def of registry.listDefs()) invalidateCatalog(def.slug);
  });

  const app = createApp(registry);
  app.listen(port, '127.0.0.1', () => {
    console.log(`FGC gateway listening on http://127.0.0.1:${port}`);
    console.log(`Panel:   http://127.0.0.1:${port}/`);
    console.log(`Wire up: export GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:${port}`);
  });
  app.on('error', (err) => {
    console.error(`FGC gateway failed: ${err.message}`);
    process.exit(1);
  });
}
