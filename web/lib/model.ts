import 'server-only';
import { monthlyTokenCap } from './config.ts';
import {
  buildModelRequest, estimateModelUsage, modelErrorReason, modelSupportsVision, readModelReply, resolveModelSettings,
  type ModelImageInput
} from './ai-providers.ts';
import { systemClient } from './supabase.ts';
import { VISION_IMAGES_PER_REQUEST, VISION_IMAGE_LIMIT, visionImageType } from './vision-image.ts';

export class ModelBudgetReached extends Error {}
export class ModelUnavailable extends Error {}

export async function generateText(
  taskId: string, system: string, content: string, maxTokens: number, json = true, images: ModelImageInput[] = []
): Promise<string> {
  const settings = resolveModelSettings(process.env);
  if (!settings) throw new Error('AI provider is not configured');
  if (images.length) {
    if (!modelSupportsVision(settings)) {
      throw new ModelUnavailable('The configured model cannot read images. Use DeepSeek deepseek-flash.');
    }
    if (images.length > VISION_IMAGES_PER_REQUEST) {
      throw new ModelUnavailable(`Send up to ${VISION_IMAGES_PER_REQUEST} images in one request.`);
    }
    for (const image of images) {
      if (!image.data.length) throw new ModelUnavailable('An image is empty.');
      if (image.data.length > VISION_IMAGE_LIMIT) throw new ModelUnavailable('Each image must be 12 MB or smaller.');
      if (visionImageType(image.data) !== image.mediaType) {
        throw new ModelUnavailable('Each image must be a valid JPEG, PNG or WebP file.');
      }
    }
  }
  const request = buildModelRequest(settings, system, content, maxTokens, json, images);
  const db = systemClient();
  const cap = monthlyTokenCap();
  const estimate = estimateModelUsage(system, content, maxTokens, images.length);
  const { data: reservation, error } = await db.rpc('studio_reserve_usage', { task: taskId, estimate, monthly_cap: cap });
  if (error) throw new Error('Model usage could not be reserved');
  if (!reservation) throw new ModelBudgetReached();

  let parsed: ReturnType<typeof readModelReply> = null;
  let reason = 'empty reply';
  let imageRefused = false;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const reply = await fetch(request.url, {
        method: 'POST',
        headers: request.headers,
        signal: AbortSignal.timeout(images.length ? 45_000 : 25_000),
        body: JSON.stringify(request.body)
      });
      if (!reply.ok) {
        const detail = await reply.json().then(modelErrorReason).catch(() => null);
        reason = `status ${reply.status}${detail ? ` (${detail})` : ''}`;
        if (images.length && reply.status === 400) {
          imageRefused = true;
          break;
        }
      } else {
        parsed = readModelReply(settings, await reply.json());
        if (parsed?.text) break;
        reason = 'empty reply';
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      reason = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'request failed';
      if (reason === 'timeout') break;
    }
    if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, 400));
  }
  if (!parsed?.text) {
    // A refused call produced no tokens, so its reservation must not count.
    const { error: releaseError } = await db.rpc('studio_release_usage', { reservation });
    if (releaseError) console.error('Studio Desk model reservation could not be released');
    console.error('Studio Desk model reply unavailable', { task: taskId, reason });
    throw new ModelUnavailable(imageRefused
      ? 'The model could not read the supplied images. Check they are JPEG, PNG or WebP under 12 MB and try again.'
      : 'AI produced no draft');
  }
  if (parsed.usage) {
    const { data: saved, error: usageError } = await db.rpc('studio_finish_usage', {
      reservation, input_count: parsed.usage.input, output_count: parsed.usage.output, monthly_cap: cap
    });
    if (!saved || usageError) console.error('Studio Desk model usage could not be finalised');
  } else {
    // BQ-21: a reply without a usage block must not keep a reservation open.
    // Release it so it does not count against the monthly cap forever.
    const { error: releaseError } = await db.rpc('studio_release_usage', { reservation });
    if (releaseError) console.error('Studio Desk model reservation could not be released');
  }
  return parsed.text.slice(0, 12000);
}

/** One small request for the Integrations page. It does not change the budget. */
export async function testModelConnection(): Promise<{ ok: boolean; message: string }> {
  const settings = resolveModelSettings(process.env);
  if (!settings) return { ok: false, message: 'No AI provider is configured. Save the provider, key and model, then deploy.' };
  const started = Date.now();
  try {
    // Plain text, not JSON: DeepSeek refuses json_object without the word
    // "json" in the prompt, and the test has no reason to ask for JSON.
    const request = buildModelRequest(settings, 'Reply with the single word OK.', 'Connection test.', 16, false);
    const reply = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify(request.body)
    });
    if (!reply.ok) {
      const reason = await reply.json().then(modelErrorReason).catch(() => null);
      return { ok: false, message: `${settings.label} returned error ${reply.status}${reason ? `: ${reason}` : ''}. Check the key, model, provider balance and base URL.` };
    }
    const parsed = readModelReply(settings, await reply.json());
    if (!parsed?.text) return { ok: false, message: `${settings.label} returned an empty reply. Try again.` };
    return { ok: true, message: `${settings.label} answered with ${settings.model} in ${Date.now() - started} ms.` };
  } catch {
    return { ok: false, message: `${settings.label} could not be reached. Check the provider status and base URL.` };
  }
}
