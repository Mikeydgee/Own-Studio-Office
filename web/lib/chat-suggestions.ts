import type { ChatMessage } from './chat.ts';
import type { ChatFollowUp } from './chat-followups.ts';

/** A short pill that names a task, and the detailed message John sends when he clicks it. */
export interface ChatSuggestion {
  label: string;
  prompt: string;
}

/** How many pills one Robin Banks reply can offer. */
export const chatReplySuggestionLimit = 3;
export const chatSuggestionLimit = 12;
export const chatSuggestionLabelLimit = 60;
export const chatSuggestionPromptLimit = 600;

const suggestionLine = /^\s*(?:[-*•]\s*)?next\s*:\s*(.*)$/i;
const squash = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * Robin Banks adds hidden Next lines after a reply: a short task label, a
 * vertical bar, then the full message John can send next. The lines are
 * removed before John sees the reply, like the Memory and Question lines.
 */
export function parseChatSuggestionLines(raw: string): { text: string; suggestions: ChatSuggestion[] } {
  const suggestions: ChatSuggestion[] = [];
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    const match = suggestionLine.exec(line);
    if (!match) { kept.push(line); continue; }
    const bar = match[1].indexOf('|');
    if (bar < 0) continue;
    const label = squash(match[1].slice(0, bar)).slice(0, chatSuggestionLabelLimit);
    const prompt = squash(match[1].slice(bar + 1)).slice(0, chatSuggestionPromptLimit);
    if (!label || !prompt) continue;
    const key = prompt.toLowerCase();
    if (seen.has(key) || suggestions.length >= chatReplySuggestionLimit) continue;
    seen.add(key);
    suggestions.push({ label, prompt });
  }
  return { text: kept.join('\n').trim(), suggestions };
}

/** Stored suggestions are a small list of label and prompt pairs. Bad rows are skipped. */
export function readChatSuggestions(value: unknown): ChatSuggestion[] {
  if (!Array.isArray(value)) return [];
  const out: ChatSuggestion[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.label !== 'string' || typeof row.prompt !== 'string') continue;
    const label = squash(row.label).slice(0, chatSuggestionLabelLimit);
    const prompt = squash(row.prompt).slice(0, chatSuggestionPromptLimit);
    if (!label || !prompt) continue;
    const key = prompt.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, prompt });
    if (out.length >= chatReplySuggestionLimit) break;
  }
  return out;
}

const general = [
  'What needs my decision today?',
  'What have I forgotten this week?',
  'Which promises are overdue?',
  'Who is waiting on me?',
  'What should I do next?',
  'What needs my approval?',
  'What should I follow up on?'
];

const themes: { pattern: RegExp; prompts: string[] }[] = [
  { pattern: /\b(task|draft|review|approv|queue|handoff|failed)/i, prompts: [
    'What should I do with this draft?',
    'What needs my review or approval?'
  ] },
  { pattern: /\b(client|customer|email|reply|follow[- ]?up|chase|enquir)/i, prompts: [
    'Help me draft a client follow-up',
    'Who has not had a reply?'
  ] },
  { pattern: /\b(invoice|quote|payment|paid|money|cash|margin|expense|supplier bill)/i, prompts: [
    'What invoices are overdue?',
    'What is my cash position this month?',
    'Which quotes need chasing?'
  ] },
  { pattern: /\b(booking|consultation|site visit|calendar|diary|appointment)/i, prompts: [
    'Which bookings need confirming?',
    'What is in the diary this week?'
  ] },
  { pattern: /\b(project|room|design|supplier|delivery|install|sample)/i, prompts: [
    'What is next on the project?',
    'Which deliveries or samples are late?'
  ] },
  { pattern: /\b(deadline|overdue|block|wait|risk|late)/i, prompts: [
    'What is overdue or blocking work?',
    'What is at risk this week?'
  ] }
];

/**
 * Pills above the chat box. When Robin Banks's last reply offers next tasks,
 * the pills follow that reply. Without them, the list follows the live
 * follow-ups, the latest topic and prompts that help John remember work he may
 * not have thought of yet.
 */
export function buildChatSuggestions({ messages, followUps = [], projectSelected = false }: {
  messages: Pick<ChatMessage, 'author' | 'body' | 'state' | 'suggestions'>[];
  followUps?: Pick<ChatFollowUp, 'kind'>[];
  projectSelected?: boolean;
}): ChatSuggestion[] {
  const reply = messages.findLast((message) => message.author === 'michael' && message.state === 'sent');
  const suggested = readChatSuggestions(reply?.suggestions);
  if (suggested.length) return suggested;

  const out: ChatSuggestion[] = [];
  const seen = new Set<string>();
  const add = (label: string) => {
    const text = label.trim();
    const key = text.toLowerCase();
    if (!key || seen.has(key) || out.length >= chatSuggestionLimit) return;
    seen.add(key);
    out.push({ label: text, prompt: text });
  };

  const kinds = new Set(followUps.map((item) => item.kind));
  if (kinds.has('blocker')) add('What is blocking work right now?');
  if (kinds.has('decision')) add('What needs my decision today?');
  if (kinds.has('action')) add('What needs doing next?');

  const recent = messages
    .filter((message) => message.state === 'sent' && message.body.trim())
    .slice(-3).reverse();
  for (const message of recent) {
    for (const theme of themes) {
      if (!theme.pattern.test(message.body)) continue;
      for (const prompt of theme.prompts) add(prompt);
      break;
    }
  }

  if (projectSelected) {
    add('What is next on this project?');
    add('What is waiting on the client?');
  }

  for (const prompt of general) add(prompt);
  return out;
}
