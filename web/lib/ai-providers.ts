import { cleanImageLabel, visionImageType, VISION_IMAGE_LIMIT, VISION_IMAGES_PER_REQUEST, VISION_TOKENS_PER_IMAGE, type VisionMediaType } from './vision-image.ts';

/**
 * Provider-neutral model settings.
 *
 * Claude keeps its native Messages API. Every other provider uses the OpenAI
 * Chat Completions shape, which DeepSeek, OpenCode, OpenRouter, Google, Groq,
 * Ollama and custom gateways all accept.
 */
export type AiWireFormat = 'anthropic' | 'openai';

export interface AiProviderPreset {
  label: string;
  format: AiWireFormat;
  baseUrl: string;
  defaultModel: string;
  maxTokensField: 'max_tokens' | 'max_completion_tokens';
  consoleUrl: string;
}

export const deepSeekFlashModel = 'deepseek-flash';

export const aiProviders = {
  anthropic: {
    label: 'Anthropic Claude', format: 'anthropic', baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-opus-5-5', maxTokensField: 'max_tokens', consoleUrl: 'https://console.anthropic.com/settings/keys'
  },
  openai: {
    label: 'OpenAI', format: 'openai', baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol', maxTokensField: 'max_completion_tokens', consoleUrl: 'https://platform.openai.com/api-keys'
  },
  deepseek: {
    label: 'DeepSeek', format: 'openai', baseUrl: 'https://api.deepseek.com',
    defaultModel: deepSeekFlashModel, maxTokensField: 'max_tokens', consoleUrl: 'https://platform.deepseek.com/api_keys'
  },
  opencode: {
    label: 'OpenCode Zen', format: 'openai', baseUrl: 'https://opencode.ai/inference/openai/v1',
    defaultModel: 'kimi-k3', maxTokensField: 'max_tokens', consoleUrl: 'https://opencode.ai/console'
  },
  openrouter: {
    label: 'OpenRouter', format: 'openai', baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-5.2', maxTokensField: 'max_tokens', consoleUrl: 'https://openrouter.ai/settings/keys'
  },
  google: {
    label: 'Google Gemini', format: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.8-flash', maxTokensField: 'max_tokens', consoleUrl: 'https://aistudio.google.com/app/apikey'
  },
  groq: {
    label: 'Groq', format: 'openai', baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b', maxTokensField: 'max_tokens', consoleUrl: 'https://console.groq.com/keys'
  },
  ollama: {
    label: 'Ollama (local network)', format: 'openai', baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'gpt-oss:20b', maxTokensField: 'max_tokens', consoleUrl: 'https://ollama.com/download'
  },
  custom: {
    label: 'Custom OpenAI-compatible endpoint', format: 'openai', baseUrl: '',
    defaultModel: '', maxTokensField: 'max_tokens', consoleUrl: ''
  }
} as const;

export type AiProvider = keyof typeof aiProviders;

const aliases: Record<string, AiProvider> = {
  claude: 'anthropic', anthropic: 'anthropic', openai: 'openai', chatgpt: 'openai',
  deepseek: 'deepseek', opencode: 'opencode', 'opencode-zen': 'opencode',
  openrouter: 'openrouter', google: 'google', gemini: 'google', groq: 'groq',
  ollama: 'ollama', custom: 'custom'
};

export function normaliseProvider(value: string | undefined): AiProvider | null {
  const key = value?.trim().toLowerCase().replaceAll('_', '-');
  return key ? aliases[key] ?? null : null;
}

export function isAiProvider(value: string): value is AiProvider {
  return normaliseProvider(value) !== null;
}

/** Accept HTTPS endpoints, and HTTP only on the local machine. */
export function aiBaseUrl(value: string): string | null {
  const text = value.trim();
  if (!text || text.length > 2048) return null;
  try {
    const url = new URL(text);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export interface ModelSettings {
  provider: AiProvider;
  label: string;
  format: AiWireFormat;
  baseUrl: string;
  model: string;
  apiKey: string;
  maxTokensField: AiProviderPreset['maxTokensField'];
  consoleUrl: string;
}

/**
 * Read the Desk's model settings. The original Anthropic variables still work,
 * so an existing deployment keeps drafting after it upgrades.
 */
export function resolveModelSettings(env: Record<string, string | undefined>): ModelSettings | null {
  const apiKey = env.STUDIO_AI_API_KEY?.trim();
  if (apiKey) {
    const requested = env.STUDIO_AI_PROVIDER?.trim();
    const provider = requested ? normaliseProvider(requested) : 'deepseek';
    if (!provider) return null;
    const preset = aiProviders[provider];
    const baseUrl = aiBaseUrl(env.STUDIO_AI_BASE_URL?.trim() || preset.baseUrl);
    const model = env.STUDIO_AI_MODEL?.trim() || preset.defaultModel;
    if (!baseUrl || !model) return null;
    return {
      provider, label: preset.label, format: preset.format, baseUrl, model, apiKey,
      maxTokensField: preset.maxTokensField, consoleUrl: preset.consoleUrl
    };
  }

  const deepSeekKey = env.DEEPSEEK_API_KEY?.trim();
  if (deepSeekKey) {
    const requested = env.STUDIO_AI_PROVIDER?.trim();
    if (requested && normaliseProvider(requested) !== 'deepseek') return null;
    const preset = aiProviders.deepseek;
    const baseUrl = aiBaseUrl(env.STUDIO_AI_BASE_URL?.trim() || preset.baseUrl);
    const model = env.STUDIO_AI_MODEL?.trim() || deepSeekFlashModel;
    if (!baseUrl || !model) return null;
    return {
      provider: 'deepseek', label: preset.label, format: preset.format, baseUrl, model,
      apiKey: deepSeekKey, maxTokensField: preset.maxTokensField, consoleUrl: preset.consoleUrl
    };
  }

  const legacyKey = env.ANTHROPIC_API_KEY?.trim();
  const legacyModel = env.ANTHROPIC_MODEL?.trim();
  if (!legacyKey || !legacyModel) return null;
  const preset = aiProviders.anthropic;
  return {
    provider: 'anthropic', label: preset.label, format: preset.format,
    baseUrl: preset.baseUrl, model: legacyModel, apiKey: legacyKey,
    maxTokensField: preset.maxTokensField, consoleUrl: preset.consoleUrl
  };
}

export interface ModelImageInput {
  mediaType: VisionMediaType;
  data: Buffer;
  label?: string;
}

export class VisionNotSupportedError extends Error {}

/** Conservative usage estimate for a text request, plus 1,100 tokens for each image. */
export function estimateModelUsage(system: string, content: string, maxTokens: number, imageCount = 0): number {
  return Buffer.byteLength(system + content, 'utf8') + maxTokens + 2048 + Math.max(0, imageCount) * VISION_TOKENS_PER_IMAGE;
}

/** Only DeepSeek Flash models in this build accept image content blocks. */
export function modelSupportsVision(settings: Pick<ModelSettings, 'provider' | 'model'>): boolean {
  return settings.provider === 'deepseek' && settings.model.trim().toLowerCase().startsWith('deepseek-flash');
}

function imageContent(images: ModelImageInput[]): { type: 'image_url'; image_url: { url: string; detail: 'original' } }[] {
  return images.map((image) => ({
    type: 'image_url' as const,
    image_url: { url: `data:${image.mediaType};base64,${image.data.toString('base64')}`, detail: 'original' as const }
  }));
}

export interface ModelRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export function buildModelRequest(
  settings: ModelSettings, system: string, content: string, maxTokens: number, json = true, images: ModelImageInput[] = []
): ModelRequest {
  if (images.length) {
    if (!modelSupportsVision(settings)) {
      throw new VisionNotSupportedError('The configured model cannot read images. Use DeepSeek deepseek-flash.');
    }
    if (images.length > VISION_IMAGES_PER_REQUEST) {
      throw new Error(`Send up to ${VISION_IMAGES_PER_REQUEST} images in one request.`);
    }
    for (const image of images) {
      if (!image.data.length) throw new Error('An image is empty.');
      if (image.data.length > VISION_IMAGE_LIMIT) throw new Error('Each image must be 12 MB or smaller.');
      if (visionImageType(image.data) !== image.mediaType) {
        throw new Error('Each image must be a valid JPEG, PNG or WebP file.');
      }
    }
  }
  if (settings.format === 'anthropic') {
    return {
      url: `${settings.baseUrl}/messages`,
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        'x-api-key': settings.apiKey
      },
      body: {
        model: settings.model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content }]
      }
    };
  }
  const labels = images.map((image, index) => `Image ${index + 1}${cleanImageLabel(image.label) ? ` - ${cleanImageLabel(image.label)}` : ''}`).join('\n');
  const userContent = images.length
    ? [{ type: 'text', text: labels ? `${labels}\n\n${content}` : content }, ...imageContent(images)]
    : content;
  return {
    url: `${settings.baseUrl}/chat/completions`,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${settings.apiKey}`
    },
    body: {
      model: settings.model,
      [settings.maxTokensField]: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
      // DeepSeek refuses json_object unless the prompt asks for JSON, so a plain
      // text request (the connection test) leaves the format out.
      ...(settings.provider === 'deepseek'
        ? { thinking: { type: 'disabled' }, ...(json ? { response_format: { type: 'json_object' } } : {}) }
        : {})
    }
  };
}

export interface ModelReply {
  text: string;
  usage?: { input: number; output: number };
}

/** The provider's own reason for a refused request, when its reply gives one. */
export function modelErrorReason(data: unknown): string | null {
  const message = record(record(data)?.error)?.message;
  return typeof message === 'string' && message.trim() ? message.trim().slice(0, 300) : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function tokenCount(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : undefined;
}

function usageReply(input: unknown, output: unknown, text: string): ModelReply {
  const inputTokens = tokenCount(input);
  const outputTokens = tokenCount(output);
  return {
    text,
    ...(inputTokens !== undefined && outputTokens !== undefined ? { usage: { input: inputTokens, output: outputTokens } } : {})
  };
}

export function readModelReply(settings: ModelSettings, data: unknown): ModelReply | null {
  const root = record(data);
  if (!root) return null;

  if (settings.format === 'anthropic') {
    const content = root.content;
    if (!Array.isArray(content)) return null;
    const text = content.map((part) => {
      const value = record(part);
      return value?.type === 'text' && typeof value.text === 'string' ? value.text : '';
    }).filter(Boolean).join('\n').trim();
    if (!text) return null;
    const usage = record(root.usage);
    return usageReply(usage?.input_tokens, usage?.output_tokens, text);
  }

  const choices = root.choices;
  const message = Array.isArray(choices) ? record(record(choices[0])?.message) : null;
  const content = message?.content;
  const text = typeof content === 'string' ? content.trim()
    : Array.isArray(content) ? content.map((part) => {
      const value = record(part);
      return typeof value?.text === 'string' ? value.text : '';
    }).filter(Boolean).join('\n').trim() : '';
  if (!text) return null;
  const usage = record(root.usage);
  return usageReply(usage?.prompt_tokens, usage?.completion_tokens, text);
}
