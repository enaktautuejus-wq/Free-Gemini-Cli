import readline from 'node:readline/promises';
import { loadJsonConfig } from '../config/store.js';
import { parseSse } from '../translate/sse.js';
import type { GeminiRequest, GeminiResponse } from '../types.js';

const BASE = `http://127.0.0.1:${process.env.FGC_PORT ?? 8317}`;

export async function runChat(): Promise<void> {
  const config = loadJsonConfig();
  let model = config.defaultModel;
  const contents: GeminiRequest['contents'] = [];

  console.log(`FGC chat (fallback REPL) — model: ${model ?? '(belum diatur)'}`);
  console.log('Perintah: /model <provider/model> · /exit\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    const line = (await rl.question('you> ')).trim();
    if (!line) continue;
    if (line === '/exit' || line === '/quit') break;
    if (line.startsWith('/model ')) {
      model = line.slice(7).trim().replace(/^models\//, '');
      console.log(`model → ${model}`);
      continue;
    }
    if (line === '/model') {
      console.log(`model saat ini: ${model ?? '(belum diatur)'}`);
      continue;
    }
    if (!model) {
      console.log('Model belum diatur. Jalankan fgc setup, atau: /model groq/llama-3.3-70b');
      continue;
    }

    contents.push({ role: 'user', parts: [{ text: line }] });
    process.stdout.write('fgc> ');
    try {
      const res = await fetch(
        `${BASE}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ contents: structuredClone(contents) }),
          signal: AbortSignal.timeout(180000),
        },
      );
      if (!res.ok || !res.body) {
        const text = await res.text().catch(() => '');
        console.log(`[error ${res.status}] ${text.slice(0, 300)}`);
        continue;
      }
      let full = '';
      for await (const event of parseSse(res.body)) {
        let data: GeminiResponse;
        try {
          data = JSON.parse(event.data) as GeminiResponse;
        } catch {
          continue;
        }
        for (const part of data.candidates?.[0]?.content?.parts ?? []) {
          if (typeof part.text === 'string') {
            full += part.text;
            process.stdout.write(part.text);
          }
        }
      }
      process.stdout.write('\n\n');
      if (full) contents.push({ role: 'model', parts: [{ text: full }] });
    } catch (err) {
      console.log(`\n[error] ${err instanceof Error ? err.message : err}`);
    }
  }
  rl.close();
}
