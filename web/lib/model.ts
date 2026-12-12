import 'server-only';
import { monthlyTokenCap } from './config';
import { buildModelRequest, readModelReply, resolveModelSettings } from './ai-providers';
import { systemClient } from './supabase';

export class ModelBudgetReached extends Error {}
export class ModelUnavailable extends Error {}

export async function generateText(taskId: string, system: string, content: string, maxTokens: number): Promise<string> {
  const settings = resolveModelSettings(process.env);
  if (!settings) throw new Error('AI provider is not configured');
  const db = systemClient();
  const cap = monthlyTokenCap();
  const estimate = Buffer.byteLength(system + content, 'utf8') + maxTokens + 2048;
  const { data: reservation, error } = await db.rpc('studio_reserve_usage', { task: taskId, estimate, monthly_cap: cap });
  if (error) throw new Error('Model usage could not be reserved');
  if (!reservation) throw new ModelBudgetReached();

  const request = buildModelRequest(settings, system, content, maxTokens);
  let parsed: ReturnType<typeof readModelReply> = null;
  let reason = 'empty reply';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const reply = await fetch(request.url, {
        method: 'POST',
        headers: request.headers,
        signal: AbortSignal.timeout(25_000),
        body: JSON.stringify(request.body)
      });
      if (!reply.ok) {
        reason = `status ${reply.status}`;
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
    console.error('Studio Desk model reply unavailable', { task: taskId, reason });
    throw new ModelUnavailable('AI produced no draft');
  }
  if (parsed.usage) {
    const { data: saved, error: usageError } = await db.rpc('studio_finish_usage', {
      reservation, input_count: parsed.usage.input, output_count: parsed.usage.output, monthly_cap: cap
    });
    if (!saved || usageError) console.error('Studio Desk model usage could not be finalised');
  }
  return parsed.text.slice(0, 12000);
}

/** One small request for the Integrations page. It does not change the budget. */
export async function testModelConnection(): Promise<{ ok: boolean; message: string }> {
  const settings = resolveModelSettings(process.env);
  if (!settings) return { ok: false, message: 'No AI provider is configured. Save the provider, key and model, then deploy.' };
  const started = Date.now();
  try {
    const request = buildModelRequest(settings, 'Reply with the single word OK.', 'Connection test.', 16);
    const reply = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify(request.body)
    });
    if (!reply.ok) return { ok: false, message: `${settings.label} returned an error (${reply.status}). Check the key, model and provider balance.` };
    const parsed = readModelReply(settings, await reply.json());
    if (!parsed?.text) return { ok: false, message: `${settings.label} returned an empty reply. Try again.` };
    return { ok: true, message: `${settings.label} answered with ${settings.model} in ${Date.now() - started} ms.` };
  } catch {
    return { ok: false, message: `${settings.label} could not be reached. Check the provider status and base URL.` };
  }
}
