import 'server-only';
import { after } from 'next/server';
import { flushMemories, saveMemory, type MemoryArea } from './agent-memory.ts';
import { mem0Settings } from './mem0.ts';
import { deskMemoryOwnerId } from './memory-owner.ts';
import { londonTime } from './studio-time.ts';
import { systemClient } from './supabase.ts';
import type { Agent } from './studio.ts';

/**
 * Records one owner approval for the whole desk. It never throws into the
 * approval action: the approval itself is already saved.
 */
export async function recordApproval(input: {
  ownerId: string;
  agent: Agent;
  area: MemoryArea;
  subject: string;
  subjectId: string | null;
  body: string;
}) {
  try {
    const db = systemClient();
    const body = `${input.body.replace(/\.$/, '')} on ${londonTime().date}.`;
    const saved = await saveMemory(db, body, {
      agent: input.agent,
      area: input.area,
      subject: input.subject,
      subjectId: input.subjectId,
      approval: 'approved',
      source: 'approval',
      sourceId: input.subjectId
    });
    if (saved.error) {
      console.error('Studio Desk approval memory could not be saved');
      return;
    }
    const settings = mem0Settings(process.env);
    if (settings) {
      const memoryOwner = (await deskMemoryOwnerId(db)) ?? input.ownerId;
      after(() => flushMemories(db, settings, memoryOwner));
    }
  } catch {
    console.error('Studio Desk approval memory could not be saved');
  }
}
