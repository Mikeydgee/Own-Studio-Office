import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aiBaseUrl, buildModelRequest, deepSeekFlashModel, estimateModelUsage, modelSupportsVision, readModelReply,
  resolveModelSettings, VisionNotSupportedError, type ModelImageInput
} from '../lib/ai-providers.ts';
import { integrationValues } from '../lib/integration-settings.ts';

test('model settings resolve for every provider family, including the legacy Anthropic keys', () => {
  const unconfiguredProvider = resolveModelSettings({ STUDIO_AI_API_KEY: 'sk-test-1234' });
  assert.ok(unconfiguredProvider);
  assert.equal(unconfiguredProvider.provider, 'deepseek');
  assert.equal(unconfiguredProvider.model, deepSeekFlashModel);
  assert.equal(unconfiguredProvider.model, 'deepseek-flash');
  assert.equal(unconfiguredProvider.maxTokensField, 'max_tokens');

  const deepseekKey = resolveModelSettings({ DEEPSEEK_API_KEY: 'sk-deepseek-1234' });
  assert.ok(deepseekKey);
  assert.equal(deepseekKey.provider, 'deepseek');
  assert.equal(deepseekKey.model, 'deepseek-flash');
  assert.equal(deepseekKey.apiKey, 'sk-deepseek-1234');
  assert.equal(resolveModelSettings({ DEEPSEEK_API_KEY: 'sk-deepseek-1234', STUDIO_AI_PROVIDER: 'openai' }), null);

  const deepseek = resolveModelSettings({
    STUDIO_AI_PROVIDER: 'deepseek', STUDIO_AI_API_KEY: 'sk-test-1234', STUDIO_AI_MODEL: 'deepseek-v4-pro'
  });
  assert.ok(deepseek);
  assert.equal(deepseek.format, 'openai');
  assert.equal(deepseek.baseUrl, 'https://api.deepseek.com');

  const opencode = resolveModelSettings({
    STUDIO_AI_PROVIDER: 'opencode', STUDIO_AI_API_KEY: 'oc-test-1234', STUDIO_AI_MODEL: 'kimi-k3'
  });
  assert.ok(opencode);
  assert.equal(buildModelRequest(opencode, 'system', 'content', 900).url,
    'https://opencode.ai/inference/openai/v1/chat/completions');

  const chatgpt = resolveModelSettings({ STUDIO_AI_PROVIDER: 'chatgpt', STUDIO_AI_API_KEY: 'sk-test-1234' });
  assert.ok(chatgpt);
  assert.equal(chatgpt.provider, 'openai');
  assert.equal(chatgpt.format, 'openai');
  assert.equal(chatgpt.model, 'gpt-6.2-sol');
  const openaiRequest = buildModelRequest(chatgpt, 'system', 'content', 900);
  assert.deepEqual(openaiRequest.headers.authorization, 'Bearer sk-test-1234');
  assert.equal(openaiRequest.body.max_completion_tokens, 900);
  assert.equal(Object.hasOwn(openaiRequest.body, 'thinking'), false);
  const deepseekRequest = buildModelRequest(deepseek, 'system', 'content', 900);
  assert.deepEqual(deepseekRequest.body.thinking, { type: 'disabled' });
  assert.deepEqual(deepseekRequest.body.response_format, { type: 'json_object' });
  // The connection test asks for plain text, which DeepSeek accepts without the word "json".
  const deepseekTest = buildModelRequest(deepseek, 'Reply with the single word OK.', 'Connection test.', 16, false);
  assert.equal(Object.hasOwn(deepseekTest.body, 'response_format'), false);
  assert.deepEqual(deepseekTest.body.thinking, { type: 'disabled' });

  const legacy = resolveModelSettings({ ANTHROPIC_API_KEY: 'sk-ant-test-1234', ANTHROPIC_MODEL: 'claude-test' });
  assert.ok(legacy);
  assert.equal(legacy.format, 'anthropic');
  const anthropicRequest = buildModelRequest(legacy, 'system', 'content', 900);
  assert.equal(anthropicRequest.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropicRequest.headers['x-api-key'], 'sk-ant-test-1234');
  assert.equal(anthropicRequest.body.system, 'system');
  assert.deepEqual(anthropicRequest.body.messages, [{ role: 'user', content: 'content' }]);

  assert.equal(resolveModelSettings({ STUDIO_AI_PROVIDER: 'custom', STUDIO_AI_API_KEY: 'sk-test-1234' }), null);
  assert.equal(resolveModelSettings({ STUDIO_AI_PROVIDER: 'unknown', STUDIO_AI_API_KEY: 'sk-test-1234' }), null);
});

test('a custom endpoint needs a safe URL', () => {
  assert.equal(aiBaseUrl('https://gateway.example.com/v1/'), 'https://gateway.example.com/v1');
  assert.equal(aiBaseUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  assert.equal(aiBaseUrl('http://gateway.example.com/v1'), null);
  assert.equal(aiBaseUrl('https://user:pass@gateway.example.com/v1'), null);
  assert.equal(aiBaseUrl('https://gateway.example.com/v1?key=1'), null);
  assert.equal(aiBaseUrl('not a url'), null);
  const custom = resolveModelSettings({
    STUDIO_AI_PROVIDER: 'custom', STUDIO_AI_API_KEY: 'local-test', STUDIO_AI_MODEL: 'my-model',
    STUDIO_AI_BASE_URL: 'https://gateway.example.com/v1'
  });
  assert.ok(custom);
  assert.equal(buildModelRequest(custom, 'system', 'content', 400).url, 'https://gateway.example.com/v1/chat/completions');
});

test('replies and usage are read from both wire formats', () => {
  const anthropic = resolveModelSettings({ ANTHROPIC_API_KEY: 'sk-ant-test-1234', ANTHROPIC_MODEL: 'claude-test' });
  const openai = resolveModelSettings({ STUDIO_AI_PROVIDER: 'groq', STUDIO_AI_API_KEY: 'gsk-test-1234', STUDIO_AI_MODEL: 'test-model' });
  assert.ok(anthropic && openai);
  assert.deepEqual(readModelReply(anthropic, {
    content: [{ type: 'text', text: ' hello ' }], usage: { input_tokens: 12, output_tokens: 3 }
  }), { text: 'hello', usage: { input: 12, output: 3 } });
  assert.deepEqual(readModelReply(openai, {
    choices: [{ message: { content: '{"summary":"ok"}' } }], usage: { prompt_tokens: 9, completion_tokens: 4 }
  }), { text: '{"summary":"ok"}', usage: { input: 9, output: 4 } });
  assert.deepEqual(readModelReply(openai, { choices: [{ message: { content: [{ type: 'text', text: 'parts' }] } }] }), { text: 'parts' });
  assert.equal(readModelReply(openai, { choices: [] }), null);
  assert.equal(readModelReply(openai, { choices: [{ message: { content: '   ' } }] }), null);
});

test('DeepSeek Flash accepts image blocks and other models are refused before use', () => {
  const flash = resolveModelSettings({ STUDIO_AI_PROVIDER: 'deepseek', STUDIO_AI_API_KEY: 'sk-test-1234' });
  const pro = resolveModelSettings({ STUDIO_AI_PROVIDER: 'deepseek', STUDIO_AI_API_KEY: 'sk-test-1234', STUDIO_AI_MODEL: 'deepseek-v4-pro' });
  const openai = resolveModelSettings({ STUDIO_AI_PROVIDER: 'openai', STUDIO_AI_API_KEY: 'sk-test-1234' });
  assert.ok(flash && pro && openai);
  assert.equal(modelSupportsVision(flash), true);
  assert.equal(modelSupportsVision({ provider: 'deepseek', model: 'deepseek-flash-2027' }), true);
  assert.equal(modelSupportsVision(pro), false);
  assert.equal(modelSupportsVision(openai), false);

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('image')]);
  const image: ModelImageInput = { mediaType: 'image/png', data: png, label: 'Kitchen corner' };
  const request = buildModelRequest(flash, 'system', 'What do you see?', 400, true, [image]);
  const messages = request.body.messages as { role: string; content: unknown }[];
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  assert.ok(Array.isArray(messages[1].content));
  const parts = messages[1].content as { type: string; text?: string; image_url?: { url: string; detail: string } }[];
  assert.equal(parts.length, 2);
  assert.equal(parts[0].type, 'text');
  assert.match(parts[0].text ?? '', /Image 1 - Kitchen corner/);
  assert.match(parts[0].text ?? '', /What do you see\?/);
  assert.equal(parts[1].type, 'image_url');
  assert.equal(parts[1].image_url?.url, `data:image/png;base64,${png.toString('base64')}`);
  assert.equal(parts[1].image_url?.detail, 'original');
  assert.deepEqual(request.body.thinking, { type: 'disabled' });
  assert.deepEqual(request.body.response_format, { type: 'json_object' });

  assert.throws(() => buildModelRequest(pro, 'system', 'content', 400, true, [image]), VisionNotSupportedError);
  assert.throws(() => buildModelRequest(flash, 'system', 'content', 400, true, [
    { ...image, data: Buffer.from('not an image')
  }] as ModelImageInput[]), /valid JPEG, PNG or WebP/);

  const text = estimateModelUsage('system', 'content', 400, 0);
  assert.equal(estimateModelUsage('system', 'content', 400, 2), text + 2200);
});

test('the model form accepts a provider and rejects unknown names or unsafe URLs', () => {
  const form = new FormData();
  form.set('STUDIO_AI_PROVIDER', 'deepseek');
  form.set('STUDIO_AI_API_KEY', 'sk-test-1234');
  form.set('STUDIO_AI_MODEL', 'deepseek-v4-pro');
  form.set('STUDIO_AI_BASE_URL', 'https://api.deepseek.com');
  form.set('STUDIO_MONTHLY_TOKEN_CAP', '250000');
  const parsed = integrationValues('model', form);
  assert.deepEqual(parsed.problems, []);
  assert.deepEqual(parsed.values.map(({ field, value }) => [field.key, value]), [
    ['STUDIO_AI_PROVIDER', 'deepseek'], ['STUDIO_AI_API_KEY', 'sk-test-1234'],
    ['STUDIO_AI_MODEL', 'deepseek-v4-pro'], ['STUDIO_AI_BASE_URL', 'https://api.deepseek.com'],
    ['STUDIO_MONTHLY_TOKEN_CAP', '250000']
  ]);
  form.set('STUDIO_AI_PROVIDER', 'not-a-provider');
  assert.equal(integrationValues('model', form).problems.length, 1);
  form.set('STUDIO_AI_PROVIDER', 'custom');
  form.set('STUDIO_AI_BASE_URL', 'http://remote.example.com/v1');
  assert.equal(integrationValues('model', form).problems.length, 1);
});
