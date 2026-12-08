import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'fgc-models-'));
process.env.FGC_HOME = process.env.HOME;

const { syncModelDefinitions } = await import('../cli/model-definitions.js');
const { geminiSettingsPath } = await import('../cli/gemini-settings.js');

const entries = [
  { id: 'groq/llama-3.3-70b', providerSlug: 'groq', providerLabel: 'Groq' },
  {
    id: 'deepseek/deepseek-chat',
    providerSlug: 'deepseek',
    providerLabel: 'DeepSeek',
  },
];

test('syncModelDefinitions writes FGC entries into settings.json', () => {
  const settingsFile = geminiSettingsPath();
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({ model: { name: 'groq/llama-3.3-70b' } }, null, 2),
  );

  const result = syncModelDefinitions(entries);
  assert.equal(result.count, 2);
  assert.equal(result.changed, true);
  assert.equal(result.file, settingsFile);

  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  assert.equal(settings.model.name, 'groq/llama-3.3-70b');
  const defs = settings.modelConfigs.modelDefinitions;
  assert.deepEqual(defs['groq/llama-3.3-70b'], {
    displayName: 'Groq · llama-3.3-70b',
    tier: 'custom',
    family: 'groq',
    isPreview: false,
    isVisible: true,
    features: { thinking: false, multimodalToolUse: true },
    dialogDescription: 'Groq',
  });
  assert.equal(defs['deepseek/deepseek-chat'].family, 'deepseek');
});

test('syncModelDefinitions removes stale FGC entries and preserves unknown ones', () => {
  const settingsFile = geminiSettingsPath();
  syncModelDefinitions([
    { id: 'groq/llama-3.3-70b', providerSlug: 'groq', providerLabel: 'Groq' },
  ]);

  const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  const defs = settings.modelConfigs.modelDefinitions;
  assert.ok(defs['groq/llama-3.3-70b']);
  assert.equal(defs['deepseek/deepseek-chat'], undefined);

  defs['user-own-model'] = {
    tier: 'custom',
    family: 'custom',
    isVisible: true,
  };
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));

  const second = syncModelDefinitions([
    { id: 'groq/llama-3.3-70b', providerSlug: 'groq', providerLabel: 'Groq' },
  ]);
  assert.equal(second.changed, false);
  const after = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
  assert.ok(after.modelConfigs.modelDefinitions['groq/llama-3.3-70b']);
  assert.ok(after.modelConfigs.modelDefinitions['user-own-model']);
});

test('syncModelDefinitions is idempotent', () => {
  const result = syncModelDefinitions([
    { id: 'groq/llama-3.3-70b', providerSlug: 'groq', providerLabel: 'Groq' },
  ]);
  assert.equal(result.changed, false);
  assert.equal(result.count, 1);
});
