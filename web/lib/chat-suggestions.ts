import type { ChatMessage } from './chat.ts';
import type { ChatFollowUp } from './chat-followups.ts';

export const chatSuggestionLimit = 12;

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
 * Floating questions that sit above the chat box. They follow the live
 * follow-ups first, then the current conversation topic, then prompts that
 * help John remember work he may not have thought of yet.
 */
export function buildChatSuggestions({ messages, followUps = [], projectSelected = false }: {
  messages: Pick<ChatMessage, 'author' | 'body' | 'state'>[];
  followUps?: Pick<ChatFollowUp, 'kind'>[];
  projectSelected?: boolean;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (label: string) => {
    const prompt = label.trim();
    const key = prompt.toLowerCase();
    if (!key || seen.has(key) || out.length >= chatSuggestionLimit) return;
    seen.add(key);
    out.push(prompt);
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
