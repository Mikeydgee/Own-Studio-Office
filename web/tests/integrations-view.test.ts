import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildIntegrationCards, cardsForGroup, cardStatusFor, integrationCatalog, nextStepFor,
  oneTimeSecretCopy, overviewCounts, overviewSentence, purposeGroups, saveDeployCheckSteps,
  suppressionConfirm, workerHealthCopy
} from '../lib/integrations-view.ts';

test('the catalog covers every purpose group once and sources only read env names', () => {
  const ids = integrationCatalog.map((card) => card.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const group of purposeGroups) {
    assert.ok(integrationCatalog.some((card) => card.group === group.id), `group ${group.id} has a card`);
  }
  for (const card of integrationCatalog) {
    assert.equal(card.purpose.endsWith('.'), true, `${card.id} has a one-line purpose`);
    for (const key of [...card.keys, ...(card.missing ?? [])]) {
      assert.match(key, /^[A-Z0-9_]+( \(.*\))?$/, `${card.id} lists an env name: ${key}`);
    }
  }
});

test('cards report connected, waiting for deploy, setup required and unavailable plainly', () => {
  const cards = buildIntegrationCards({
    configured: { supabase: true, model: true },
    waitingDeploy: { outbound: true },
    unavailable: { webhooks: true, delivery: true },
    detail: { model: 'Every agent uses DeepSeek with deepseek-flash.' }
  });
  const byId = Object.fromEntries(cards.map((card) => [card.id, card]));
  assert.equal(byId.supabase.status, 'connected');
  assert.equal(byId.supabase.statusLabel, 'Connected');
  assert.equal(byId.outbound.status, 'waiting-deploy');
  assert.match(byId.outbound.nextStep, /Deploy saved settings/);
  assert.equal(byId.enquiries.status, 'needs-owner');
  assert.match(byId.enquiries.nextStep, /OWN_SOURCE_DATABASE_URL/);
  assert.match(byId.enquiries.nextStep, /deploy and run the check/);
  assert.equal(byId.webhooks.status, 'unavailable');
  assert.match(byId.webhooks.nextStep, /20261212390000_webhook_retry\.sql/);
  assert.match(byId.delivery.nextStep, /20261212210000_mail_delivery\.sql/);
  assert.equal(byId.model.detail, 'Every agent uses DeepSeek with deepseek-flash.');
  assert.doesNotMatch(JSON.stringify(cards), /re_[A-Za-z0-9]|sb_secret_|whsec_/);
});

test('a switched-off feature reads Off, not setup required', () => {
  const cards = buildIntegrationCards({ off: { sync: true } });
  const sync = cards.find((card) => card.id === 'sync')!;
  assert.equal(sync.status, 'off');
  assert.equal(sync.statusLabel, 'Off');
  assert.match(sync.nextStep, /STUDIO_F04_MODE/);
  const counts = overviewCounts(cards);
  assert.equal(counts.off, 1);
  assert.match(overviewSentence(counts), /1 off/);
});

test('always-available record tools stay connected unless a read failed', () => {
  assert.equal(cardStatusFor(integrationCatalog.find((card) => card.id === 'exports')!, {}), 'connected');
  assert.equal(cardStatusFor(integrationCatalog.find((card) => card.id === 'exports')!, { unavailable: { exports: true } }), 'unavailable');
  assert.equal(
    nextStepFor(integrationCatalog.find((card) => card.id === 'usage')!, 'unavailable'),
    'This could not be read. Refresh and try again.'
  );
});

test('the overview counts each state and names the owner workload', () => {
  const cards = buildIntegrationCards({
    configured: { supabase: true, model: true },
    waitingDeploy: { outbound: true },
    unavailable: { webhooks: true }
  });
  const counts = overviewCounts(cards);
  assert.equal(counts.total, integrationCatalog.length);
  assert.equal(counts.connected, counts.total - counts.needsOwner - counts.waitingDeploy - counts.unavailable - counts.off);
  assert.equal(counts.waitingDeploy, 1);
  assert.equal(counts.unavailable, 1);
  const sentence = overviewSentence(counts);
  assert.match(sentence, new RegExp(`^${counts.connected} of ${counts.total} connected`));
  assert.match(sentence, /waiting for deploy/);
  assert.match(sentence, /unavailable/);
  assert.equal(overviewSentence({ total: 0, connected: 0, needsOwner: 0, waitingDeploy: 0, off: 0, unavailable: 0 }), 'No integrations are listed yet.');
  assert.equal(cardsForGroup(cards, 'email').every((card) => card.group === 'email'), true);
});

test('worker health copy stays plain and never claims health when data is missing', () => {
  const ready = workerHealthCopy({
    scheduled: true, state: 'healthy', lastAt: '2026-12-30T10:00:00.000Z', sentToday: 2, lastErrors: []
  });
  assert.equal(ready.label, 'Healthy');
  assert.equal(ready.tone, 'done');
  assert.match(ready.detail, /Last run 30 Dec 2026, 10:00/);
  assert.equal(ready.sentLine, '2 client emails sent today.');

  const unavailable = workerHealthCopy({ scheduled: true, state: 'unavailable', lastErrors: [] });
  assert.equal(unavailable.label, 'Unavailable');
  assert.equal(unavailable.tone, 'failed');
  assert.match(unavailable.detail, /could not be read/);
  assert.equal(unavailable.sentLine, 'Emails sent today: unavailable.');

  const failed = workerHealthCopy({ scheduled: true, state: 'failed', lastAt: 'bad', sentToday: 1, lastErrors: ['Client email delivery', 'Webhook delivery'] });
  assert.equal(failed.label, 'Needs attention');
  assert.equal(failed.detail, 'Last run time not recorded. Last error category: Client email delivery, Webhook delivery.');
  assert.equal(failed.sentLine, '1 client email sent today.');

  const stale = workerHealthCopy({ scheduled: true, state: 'stale', lastAt: '2026-12-29T09:15:00.000Z' });
  assert.equal(stale.label, 'Overdue');
  assert.match(stale.detail, /Check \/api\/cron/);

  const notScheduled = workerHealthCopy({ scheduled: false, state: 'healthy' });
  assert.equal(notScheduled.label, 'Setup required');
  assert.match(notScheduled.detail, /CRON_SECRET/);
});

test('the settings guide gives ordered save, deploy and check steps for every connection state', () => {
  const ready = saveDeployCheckSteps('ready', true);
  assert.deepEqual(ready.steps.map((step) => step.title), ['Save a change to Vercel', 'Deploy saved settings', 'Run the check']);
  assert.match(ready.steps[1].detail, /Choose Deploy saved settings/);
  assert.match(saveDeployCheckSteps('ready', false).steps[1].detail, /Deploy from source/);
  assert.deepEqual(saveDeployCheckSteps('needs-connection').steps.map((step) => step.title), [
    'Connect Vercel', 'Save a change to Vercel', 'Deploy saved settings', 'Run the check'
  ]);
  assert.match(saveDeployCheckSteps('old-deployment').steps[0].title, /current Desk deployment/);
  assert.match(saveDeployCheckSteps('unavailable').steps[0].detail, /STUDIO_VERCEL_TOKEN/);
});

test('one-time secrets warn clearly and suppression removal names the address', () => {
  const webhook = oneTimeSecretCopy('webhook');
  assert.match(webhook.warning, /shown once/);
  assert.match(webhook.warning, /old secret stops signing/);
  const token = oneTimeSecretCopy('token');
  assert.match(token.warning, /only a hash/);
  assert.match(token.copyLabel, /Copy/);
  const remove = suppressionConfirm('bounced@example.com', 'bounced');
  assert.match(remove.body, /bounced@example\.com/);
  assert.match(remove.body, /bounce/);
  assert.match(suppressionConfirm('spam@example.com', 'complained').body, /spam complaint/);
});
