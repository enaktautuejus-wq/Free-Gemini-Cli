import test from 'node:test';
import assert from 'node:assert/strict';
import {
  geminiToOpenAI,
  openAIToGeminiResponse,
  StreamTranslator,
} from '../translate/gemini-openai.js';
import { parseEnvFile } from '../config/store.js';

test('geminiToOpenAI: system instruction + text contents', () => {
  const out = geminiToOpenAI(
    {
      systemInstruction: { parts: [{ text: 'You are helpful.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'Halo' }] },
        { role: 'model', parts: [{ text: 'Hai!' }] },
        { role: 'user', parts: [{ text: 'Lanjut' }] },
      ],
    },
    'groq/llama-3.3-70b',
  );
  assert.equal(out.model, 'groq/llama-3.3-70b');
  assert.deepEqual(out.messages, [
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: 'Halo' },
    { role: 'assistant', content: 'Hai!' },
    { role: 'user', content: 'Lanjut' },
  ]);
});

test('geminiToOpenAI: tools and generationConfig mapping', () => {
  const out = geminiToOpenAI(
    {
      contents: [{ role: 'user', parts: [{ text: 'cuaca?' }] }],
      tools: [
        {
          functionDeclarations: [
            {
              name: 'get_weather',
              description: 'Get weather',
              parameters: {
                type: 'OBJECT',
                properties: { city: { type: 'STRING' } },
                required: ['city'],
              },
            },
          ],
        },
      ],
      generationConfig: { temperature: 0.5, topP: 0.9, maxOutputTokens: 256 },
    },
    'm',
  );
  assert.equal(out.tools?.length, 1);
  const fn = out.tools![0].function as Record<string, unknown>;
  assert.equal(fn.name, 'get_weather');
  const params = fn.parameters as Record<string, unknown>;
  assert.equal(params.type, 'object');
  assert.equal(out.temperature, 0.5);
  assert.equal(out.top_p, 0.9);
  assert.equal(out.max_tokens, 256);
});

test('geminiToOpenAI: functionCall/functionResponse round-trip', () => {
  const out = geminiToOpenAI(
    {
      contents: [
        { role: 'user', parts: [{ text: 'cuaca di Jakarta?' }] },
        {
          role: 'model',
          parts: [{ functionCall: { name: 'get_weather', args: { city: 'Jakarta' } } }],
        },
        {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: 'get_weather',
                response: { result: 'Panas 32C' },
              },
            },
          ],
        },
      ],
    },
    'm',
  );
  const assistant = out.messages[1];
  assert.equal(assistant.role, 'assistant');
  assert.equal(assistant.tool_calls?.[0].function?.name, 'get_weather');
  const callId = assistant.tool_calls?.[0].id;
  const toolMsg = out.messages[2];
  assert.equal(toolMsg.role, 'tool');
  assert.equal(toolMsg.tool_call_id, callId);
  assert.equal(toolMsg.content, JSON.stringify({ result: 'Panas 32C' }));
});

test('openAIToGeminiResponse: text + usage', () => {
  const out = openAIToGeminiResponse(
    {
      choices: [
        {
          message: { content: 'Halo dunia' },
          finish_reason: 'stop',
          index: 0,
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      model: 'x',
    },
    'groq/llama-3.3-70b',
  );
  assert.equal(out.candidates?.[0].content.parts[0].text, 'Halo dunia');
  assert.equal(out.candidates?.[0].finishReason, 'STOP');
  assert.equal(out.usageMetadata?.totalTokenCount, 15);
});

test('StreamTranslator: text streaming', () => {
  const t = new StreamTranslator('m');
  const c1 = t.push({ choices: [{ delta: { content: 'Hai' }, index: 0 }] });
  const c2 = t.push({ choices: [{ delta: { content: '!' }, index: 0 }] });
  const c3 = t.push({ choices: [{ delta: {}, finish_reason: 'stop', index: 0 }] });
  assert.equal(c1[0].candidates?.[0].content.parts[0].text, 'Hai');
  assert.equal(c2[0].candidates?.[0].content.parts[0].text, '!');
  assert.equal(c3[c3.length - 1].candidates?.[0].finishReason, 'STOP');
  assert.deepEqual(t.end(), []);
});

test('StreamTranslator: tool_call deltas assembled', () => {
  const t = new StreamTranslator('m');
  t.push({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 0, id: 'call_1', function: { name: 'get_weather', arguments: '' } }],
        },
      },
    ],
  });
  t.push({
    choices: [
      { delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":"Jakarta"}' } }] } },
    ],
  });
  const final = t.push({
    choices: [{ delta: {}, finish_reason: 'tool_calls', index: 0 }],
  });
  const toolChunk = final.find((c) =>
    c.candidates?.[0].content.parts.some((p) => p.functionCall),
  );
  assert.ok(toolChunk);
  assert.deepEqual(toolChunk.candidates?.[0].content.parts[0].functionCall?.args, {
    city: 'Jakarta',
  });
});

test('parseEnvFile: comments, quotes, entries', () => {
  const env = parseEnvFile(
    '# comment\nGROQ_API_KEY="abc"\nDEEPSEEK_API_KEY=xyz\nBAD LINE\n\nHF_TOKEN=\'quoted\'\n',
  );
  assert.equal(env.GROQ_API_KEY, 'abc');
  assert.equal(env.DEEPSEEK_API_KEY, 'xyz');
  assert.equal(env.HF_TOKEN, 'quoted');
  assert.equal(Object.keys(env).length, 3);
});
