import 'server-only';
import { monthlyTokenCap } from './config';
import { buildModelRequest, readModelReply, resolveModelSettings } from './ai-providers';
import { systemClient } from './supabase';

export class ModelBudgetReached extends Error {}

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
  const reply = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify(request.body)
  });
  if (!reply.ok) throw new Error('AI request failed');
  const parsed = readModelReply(settings, await reply.json());
  if (parsed?.usage) {
    const { data: saved, error: usageError } = await db.rpc('studio_finish_usage', {
      reservation, input_count: parsed.usage.input, output_count: parsed.usage.output, monthly_cap: cap
    });
    if (!saved || usageError) console.error('Studio Desk model usage could not be finalised');
  }
  if (!parsed?.text) throw new Error('AI produced no draft');
  return parsed.text.slice(0, 12000);
}
