import { team, type Agent } from './studio.ts';

export const mailboxConfigKey = 'STUDIO_MAILBOX_CONFIG';
export const mailboxConfigLimit = 8000;
export const mailboxIds = ['enquiries', 'team'] as const;
export type MailboxPurpose = 'enquiry' | 'team';
export type MailboxId = typeof mailboxIds[number];

export interface Mailbox {
  id: string;
  label: string;
  address: string;
  purpose: MailboxPurpose;
  receive_agent: Agent;
  send_agents: Agent[];
  enabled: boolean;
}

const agents = Object.keys(team) as Agent[];
const idPattern = /^[a-z][a-z0-9_-]{1,31}$/;
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const labelPattern = /^[\p{L}\p{N} .,'&()\/+-]{1,78}$/u;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isAgent(value: unknown): value is Agent {
  return typeof value === 'string' && (agents as string[]).includes(value);
}

export function isMailboxId(value: unknown): value is MailboxId {
  return typeof value === 'string' && (mailboxIds as readonly string[]).includes(value);
}

/**
 * Parse the owner-managed mailbox route. The addresses and agent permissions
 * live in Vercel, never in the repository. Invalid input returns null so the
 * caller can fail closed instead of accepting a partial route.
 */
export function parseMailboxConfig(input: unknown): Mailbox[] | null {
  if (typeof input === 'string') {
    if (!input.trim() || input.length > mailboxConfigLimit) return null;
    try {
      input = JSON.parse(input);
    } catch {
      return null;
    }
  }
  const root = record(input);
  if (!root || (root.version !== undefined && root.version !== 1) || !Array.isArray(root.mailboxes)) return null;
  if (root.mailboxes.length > 8) return null;

  const ids = new Set<string>();
  const addresses = new Set<string>();
  const parsed: Mailbox[] = [];
  for (const value of root.mailboxes) {
    const item = record(value);
    if (!item) return null;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const address = typeof item.address === 'string' ? item.address.trim().toLowerCase() : '';
    const purpose = item.purpose;
    const receive = item.receive_agent;
    const send = item.send_agents;
    if (!idPattern.test(id) || ids.has(id)) return null;
    if (!label || !labelPattern.test(label)) return null;
    if (address.length > 254 || !emailPattern.test(address) || addresses.has(address)) return null;
    if (purpose !== 'enquiry' && purpose !== 'team') return null;
    if (!isAgent(receive)) return null;
    if (!Array.isArray(send) || send.length < 1 || send.length > agents.length) return null;
    const sendAgents: Agent[] = [];
    for (const agent of send) {
      if (!isAgent(agent) || sendAgents.includes(agent)) return null;
      sendAgents.push(agent);
    }
    if (typeof item.enabled !== 'boolean') return null;
    ids.add(id);
    addresses.add(address);
    parsed.push({
      id, label, address, purpose,
      receive_agent: receive,
      send_agents: sendAgents,
      enabled: item.enabled
    });
  }
  return parsed;
}

export function mailboxConfigFromEnv(env: NodeJS.ProcessEnv = process.env): Mailbox[] {
  return parseMailboxConfig(env[mailboxConfigKey]) ?? [];
}

export function serializeMailboxConfig(mailboxes: Mailbox[]): string {
  return JSON.stringify({ version: 1, mailboxes }, null, 2);
}

export function mailboxById(mailboxes: Mailbox[], id: string | null | undefined): Mailbox | null {
  return id ? mailboxes.find((mailbox) => mailbox.id === id) ?? null : null;
}

export function mailboxForAgent(mailboxes: Mailbox[], agent: Agent, preferredId?: string | null): Mailbox | null {
  const preferred = mailboxById(mailboxes, preferredId);
  if (preferred?.enabled && preferred.send_agents.includes(agent)) return preferred;
  return mailboxes.find((mailbox) => mailbox.enabled && mailbox.send_agents.includes(agent)) ?? null;
}

export function mailboxesForAgent(mailboxes: Mailbox[], agent: Agent): Mailbox[] {
  return mailboxes.filter((mailbox) => mailbox.enabled && mailbox.send_agents.includes(agent));
}

export function senderIdentity(mailbox: Mailbox): string {
  return `${mailbox.label} <${mailbox.address}>`;
}

export function bareAddress(value: string): string {
  return (value.match(/<([^<>]+)>\s*$/)?.[1] ?? value).trim().toLowerCase();
}

/** An address without a plus tag in its local part, for routing tagged replies. */
export function baseMailboxAddress(value: string): string {
  const address = bareAddress(value);
  const at = address.lastIndexOf('@');
  if (at < 1) return address;
  const local = address.slice(0, at);
  const plus = local.indexOf('+');
  return plus > 0 ? `${local.slice(0, plus)}${address.slice(at)}` : address;
}

export function matchMailbox(mailboxes: Mailbox[], recipients: string[]): Mailbox | null {
  const addresses = new Set(recipients.flatMap((recipient) => {
    const exact = bareAddress(recipient);
    return exact ? [exact, baseMailboxAddress(exact)] : [];
  }));
  return mailboxes.find((mailbox) => mailbox.enabled && addresses.has(mailbox.address)) ?? null;
}

export function mailboxPurposeLabel(purpose: MailboxPurpose): string {
  return purpose === 'enquiry' ? 'Customer enquiry' : 'Team inbox';
}
