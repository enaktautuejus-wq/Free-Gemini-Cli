import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'fgc-registry-'));
process.env.FGC_HOME = process.env.HOME;
fs.mkdirSync(path.join(process.env.HOME, '.fgc'), { recursive: true });
fs.writeFileSync(
  path.join(process.env.HOME, '.fgc', 'gateway.json'),
  JSON.stringify({
    port: 8317,
    defaultModel: 'groq/llama-3.3-70b',
    custom: [
      {
        slug: 'mockprov',
        label: 'Mock',
        type: 'openai-compat',
        baseUrl: 'http://127.0.0.1:1',
        keyEnv: 'FGC_CUSTOM_MOCKPROV_API_KEY',
        color: '#000',
      },
    ],
  }),
);

const { ProviderRegistry } = await import('../providers/registry.js');

test('resolveModel: namespaced known provider', () => {
  const r = new ProviderRegistry();
  assert.deepEqual(r.resolveModel('groq/llama-3.3-70b'), {
    slug: 'groq',
    model: 'llama-3.3-70b',
  });
  assert.deepEqual(r.resolveModel('models/groq/llama-3.3-70b'), {
    slug: 'groq',
    model: 'llama-3.3-70b',
  });
});

test('resolveModel: bare and unknown names fall back to defaultModel', () => {
  const r = new ProviderRegistry();
  assert.deepEqual(r.resolveModel('gemini-2.5-pro'), {
    slug: 'groq',
    model: 'llama-3.3-70b',
  });
  assert.deepEqual(r.resolveModel('unknown-slug/whatever'), {
    slug: 'groq',
    model: 'llama-3.3-70b',
  });
});

test('resolveModel: null when defaultModel missing or self-referential', () => {
  const r = new ProviderRegistry();
  r.getConfig().defaultModel = '';
  assert.equal(r.resolveModel('gemini-2.5-pro'), null);
  r.getConfig().defaultModel = 'nosuch/m';
  assert.equal(r.resolveModel('nosuch/m'), null);
});
