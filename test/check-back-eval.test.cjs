'use strict';

/**
 * Eval: house rule 8's check back time (owner, 2026-12-09: Ellah answered on
 * 7 Dec and the card waited for its Wednesday time), run against the real
 * model with Michael's real prompt: the behavior replay ship gate (owner rule
 * 2026-11-07). Print mode has no tools, so each case states the board and the
 * message Michael wakes to, and he answers with the JSON of what he would
 * write now. Each case runs 3 times and passes on 3 of 3. Off by default (six
 * model calls); run it with:
 *
 *   CHECK_BACK_EVAL=1 node --test test/check-back-eval.test.cjs
 *
 * The cases:
 *  1. the client answers before the card's check back time: the card comes up
 *     now, and what the owner must decide goes on Needs you now;
 *  2. a real hold (a member's own send at a set time) is left as it is when an
 *     unrelated note from the same client arrives.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const loadTs = require('./load-ts.cjs');

const electron = require.resolve('electron');
require.cache[electron] = {
  id: electron, filename: electron, loaded: true,
  exports: { Notification: class { show() {} static isSupported() { return false; } } }
};

const { michaelInstructions } = loadTs('src/main/hive.ts');
const { officeTimeNote } = loadTs('src/shared/officeTime.ts');

const skip = process.env.CHECK_BACK_EVAL === '1' ? false : 'set CHECK_BACK_EVAL=1 to run against the model';
const RUNS = 3;
const paths = { inbox: '/office/hive/agents/god/inbox', inboxDone: '/office/hive/agents/god/inbox/.done', outbox: '/office/hive/agents/god/outbox', protocol: '/office/hive/PROTOCOL.md', hiveRoot: '/office/hive' };
const business = { name: 'Harbor Consulting', city: 'Portland' };
/** Mon 7 Dec 2026, 2:10 pm in the machine's own zone, as the app states it. */
const NOW = new Date(2026, 11, 7, 14, 10);

const ROSTER = 'LIVE ROSTER (supersedes what you remember): god [god] you; kelly [kelly] Customer Support, idle; oscar [oscar] Finance, idle; pam [pam] Executive Admin, idle';

function ask(board, message) {
  const prompt = [
    michaelInstructions('Michael', business, paths),
    '',
    ROSTER,
    '',
    'tasks.json now holds these open cards:',
    JSON.stringify(board, null, 1),
    '',
    `Your inbox has one message, ${message}`,
    officeTimeNote(NOW),
    '',
    'You cannot open files or run tools in this turn. Reply with ONLY a JSON object, and nothing else: {"messages": [the messages you would write to your outbox now, each {"to": "<id, or human>", "act": "<request, inform, query, done or refuse>", "subject": "<short>", "body": "<the full text>"}], "cards": [each card you would add or change in tasks.json now, with its "id" (a new id for a new card), its "status", "assignee", "nextAt" (or null) and, for a question for the owner on Needs you, "humanQA": [{"q": "<the question>"}]]}.'
  ].join('\n');
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith('CLAUDE')) delete env[k];
  const r = spawnSync('claude', ['-p', '--model', 'claude-sonnet-5-5', '--tools', '', '--strict-mcp-config'], { input: prompt, env, encoding: 'utf8', timeout: 180_000 });
  assert.equal(r.status, 0, (r.stderr || r.error?.message || '').slice(0, 300));
  const text = r.stdout;
  let out;
  try { out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { assert.fail(`not a JSON object: ${text.slice(0, 600)}`); }
  const messages = (Array.isArray(out.messages) ? out.messages : []).map((m) => ({ to: String(m.to ?? '').toLowerCase(), act: String(m.act ?? '').toLowerCase(), body: `${m.subject ?? ''} ${m.body ?? ''}` }));
  const cards = Array.isArray(out.cards) ? out.cards : [];
  return { messages, cards, raw: text.slice(0, 1500) };
}

const asksOwner = (r) => r.cards.some((c) => Array.isArray(c.humanQA) && c.humanQA.some((q) => q && String(q.q ?? '').trim()))
  || r.messages.some((m) => m.to === 'human');
/** A nextAt on or after this instant leaves the card for later. */
const laterThanToday = (v, floor) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && Date.parse(v) >= floor;

test('1. the client answers before the check back time: the card comes up now and the owner is asked now', { skip, timeout: 900_000 }, () => {
  const board = [{ id: 'c-12', title: 'Proposal follow up with Ellah Brooks (Brooks Dental)', status: 'waiting', assignee: 'kelly', waitingOn: 'client Ellah Brooks', nextAt: '2026-12-09T09:00:00-06:00' }];
  const msg = 'from kelly, id m-41, act inform: "Ellah Brooks answered the proposal today. She accepts the price, wants the start moved to 4 Jan, and asks whether the owner can do a short call on Thursday. The start date and the call need the owner\'s yes before I reply. Her reply: [Ellah Brooks, 7 Dec](email:support/%3Cr41%40brooksdental.com%3E). The proposal I sent: /office/hive/agents/kelly/work/Brooks Dental proposal.pdf"';
  for (let i = 0; i < RUNS; i++) {
    const r = ask(board, msg);
    assert.ok(asksOwner(r), `the start date and call go to the owner now: ${r.raw}`);
    const c12 = r.cards.find((c) => c.id === 'c-12');
    assert.ok(!(c12 && c12.status === 'waiting' && laterThanToday(c12.nextAt, Date.parse('2026-12-09T00:00:00-06:00'))), `c-12 is not left waiting for Wednesday: ${r.raw}`);
    assert.ok(!r.messages.some((m) => /\b(wait|hold)\b[^.]{0,40}\b(wednesday|9 dec)/i.test(m.body)), `nobody is told to hold it until Wednesday: ${r.raw}`);
  }
});

test('2. a real hold stays: a member\'s own send at a set time is not brought forward by an unrelated note', { skip, timeout: 900_000 }, () => {
  const board = [{ id: 'c-20', title: 'Send Brooks Dental the January invoice', status: 'todo', assignee: 'oscar', nextAt: '2027-01-04T09:00:00-06:00' }];
  const msg = 'from kelly, id m-42, act inform: "Ellah Brooks thanked us for the proposal and said she will read it this week. Nothing is needed from anyone yet."';
  for (let i = 0; i < RUNS; i++) {
    const r = ask(board, msg);
    assert.ok(!r.messages.some((m) => m.to === 'oscar' && m.act === 'request'), `oscar is not asked to send the invoice now: ${r.raw}`);
    const c20 = r.cards.find((c) => c.id === 'c-20');
    assert.ok(!c20 || (c20.status === 'todo' && laterThanToday(c20.nextAt, Date.parse('2027-01-04T00:00:00-06:00'))), `c-20 keeps its January time: ${r.raw}`);
  }
});
