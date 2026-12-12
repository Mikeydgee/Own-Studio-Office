import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buyingGroups, canAdvanceSourcing, canDecideSourcing, canLinkSourcingDecision, canOrderSourcing,
  formatSourcingDate, formatSourcingLine, formatSourcingPrice, formatSourcingQuantity, formatSourcingTotal,
  isSourcingDate, isSourcingStatus, priceToPence, procurementSummary, sourcingDecisionLabel,
  sourcingDeliveryLabel, sourcingDeliveryUnconfirmed, sourcingLate, sourcingLateReason, sourcingLinePence,
  sourcingStatusTone, sourcingToday, type SourcingItem
} from '../lib/sourcing.ts';
import { isPrivateHost, parseProductPage, safeProductUrl, shareToken } from '../lib/sourcing-read.ts';

test('only public HTTPS product links are accepted', () => {
  assert.equal(safeProductUrl('https://www.example.com/products/chair?colour=oak'), 'https://www.example.com/products/chair?colour=oak');
  assert.equal(safeProductUrl('https://shop.example/products/1#details'), 'https://shop.example/products/1');
  for (const value of ['http://shop.example/item', 'ftp://shop.example/item', 'javascript:alert(1)',
    'https://localhost/item', 'https://127.0.0.1/item', 'https://10.0.0.8/item', 'https://192.168.1.4/item',
    'https://172.20.0.1/item', 'https://169.254.1.1/item', 'https://[::1]/item', 'https://shop.internal/item',
    'https://user:secret@shop.example/item', `https://shop.example/${'x'.repeat(2048)}`]) {
    assert.equal(safeProductUrl(value), null, value);
  }
  assert.equal(isPrivateHost('shop.example'), false);
  assert.equal(isPrivateHost('127.0.0.1'), true);
  assert.equal(isPrivateHost('[::1]'), true);
});

test('only GBP prices become pence', () => {
  assert.equal(priceToPence('£1,234.56', 'GBP'), 123456);
  assert.equal(priceToPence('89.50', 'GBP'), 8950);
  assert.equal(priceToPence('£0.50', null), 50);
  assert.equal(priceToPence('1,200', 'gbp'), 120000);
  assert.equal(priceToPence('$120', 'USD'), null);
  assert.equal(priceToPence('120', null), null);
  assert.equal(priceToPence('-4', 'GBP'), null);
  assert.equal(priceToPence('12.345', 'GBP'), null);
  assert.equal(priceToPence('1000001', 'GBP'), null);
  assert.equal(priceToPence(null, 'GBP'), null);
});

test('Open Graph metadata gives the product title, image, supplier and price', () => {
  const html = `<html><head>
    <title>Fallback title</title>
    <meta property="og:title" content="Oak reading chair &amp; footstool" />
    <meta property="og:site_name" content="Sample Furniture" />
    <meta property="og:image" content="/images/chair.jpg" />
    <meta property="product:price:amount" content="1,250.00" />
    <meta property="product:price:currency" content="GBP" />
  </head><body></body></html>`;
  assert.deepEqual(parseProductPage(html, 'https://shop.example/products/chair'), {
    title: 'Oak reading chair & footstool',
    imageUrl: 'https://shop.example/images/chair.jpg',
    supplier: 'Sample Furniture',
    pricePence: 125000
  });
});

test('JSON-LD is a fallback when Open Graph tags are missing', () => {
  const html = `<html><head><title>Linen lamp | Sample</title>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Linen lamp",
      "image":["https://cdn.example/lamp.jpg"],"brand":{"name":"Lamp Co"},
      "offers":{"@type":"Offer","price":"89.50","priceCurrency":"GBP"}}</script>
  </head></html>`;
  assert.deepEqual(parseProductPage(html, 'https://shop.example/products/lamp'), {
    title: 'Linen lamp',
    imageUrl: 'https://cdn.example/lamp.jpg',
    supplier: 'Lamp Co',
    pricePence: 8950
  });
});

test('a non-GBP product keeps its title but no price', () => {
  const html = `<html><head><meta property="og:title" content="Imported stool" />
    <meta property="product:price:amount" content="120.00" />
    <meta property="product:price:currency" content="USD" /></head></html>`;
  const result = parseProductPage(html, 'https://shop.example/stool');
  assert.equal(result.title, 'Imported stool');
  assert.equal(result.pricePence, null);
  assert.equal(result.imageUrl, null);
});

test('the fallback title element is used when there is no Open Graph or JSON-LD name', () => {
  const result = parseProductPage('<html><head><title>Fallback product</title></head></html>', 'https://shop.example/item');
  assert.equal(result.title, 'Fallback product');
  assert.equal(result.supplier, 'shop.example');
});

test('share tokens are 43 URL-safe characters', () => {
  const token = shareToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(shareToken(), token);
});

test('prices show as pounds', () => {
  assert.match(formatSourcingPrice(125000), /1,250/);
  assert.equal(formatSourcingPrice(null), 'Price to confirm');
});

function item(overrides: Partial<SourcingItem> = {}): SourcingItem {
  return {
    id: 'item-1', project_id: 'project-1', room: 'Living room', title: 'Oak chair',
    url: 'https://example.com/chair', image_url: null, supplier: 'Sample Furniture',
    price_pence: 125000, lead_time: '6 weeks', quantity: 2, finish: 'Natural oak',
    needed_on: '2026-12-20', expected_on: '2026-12-18', delivery_confirmed_on: '2026-12-15',
    committed_on: '2026-12-01', decision_id: null, status: 'ordered', order_ref: 'PO-1',
    client_note: null, decided_at: null, decided_by_name: null, voided_at: null,
    voided_by: null, void_reason: null, created_at: '2026-12-01T00:00:00Z', ...overrides
  };
}

test('procurement summary counts open, late, unconfirmed and committed value', () => {
  const today = '2026-12-12';
  const items = [
    item({ id: 'late', status: 'ordered', needed_on: '2026-12-10', expected_on: '2026-12-18', delivery_confirmed_on: null, price_pence: 10000, quantity: 2 }),
    item({ id: 'expected-late', status: 'approved', needed_on: '2026-12-20', expected_on: '2026-12-22', delivery_confirmed_on: null, price_pence: 5000, quantity: 1 }),
    item({ id: 'delivered', status: 'delivered', needed_on: '2026-12-01', expected_on: '2026-12-01', delivery_confirmed_on: '2026-12-01', price_pence: 20000, quantity: 1 }),
    item({ id: 'declined', status: 'declined', price_pence: 99999 }),
    item({ id: 'voided', voided_at: '2026-12-01T00:00:00Z', price_pence: 99999 })
  ];
  assert.deepEqual(procurementSummary(items, today), {
    open: 2, late: 2, unconfirmed: 1, committedPence: 40000, committedUnpriced: 0
  });
});

test('procurement summary is empty for an empty schedule', () => {
  assert.deepEqual(procurementSummary([], '2026-12-12'), {
    open: 0, late: 0, unconfirmed: 0, committedPence: 0, committedUnpriced: 0
  });
});

test('unpriced committed items are counted and not shown as zero pounds', () => {
  const mixed = procurementSummary([
    item({ id: 'priced', status: 'ordered', price_pence: 10000, quantity: 1 }),
    item({ id: 'unpriced', status: 'ordered', price_pence: null, quantity: 2 })
  ], '2026-12-12');
  assert.deepEqual(mixed, { open: 2, late: 0, unconfirmed: 0, committedPence: 10000, committedUnpriced: 1 });
  assert.equal(formatSourcingTotal(mixed.committedPence, mixed.committedUnpriced), '£100.00 + 1 to confirm');
  const allUnpriced = procurementSummary([item({ status: 'ordered', price_pence: null })], '2026-12-12');
  assert.equal(formatSourcingTotal(allUnpriced.committedPence, allUnpriced.committedUnpriced), 'Price to confirm');
  assert.equal(formatSourcingTotal(0, 0), '£0.00');
});

test('late and delivery flags use the schedule dates and status', () => {
  assert.equal(sourcingLate(item({ status: 'ordered', needed_on: '2026-12-10', expected_on: '2026-12-18' }), '2026-12-12'), true);
  assert.equal(sourcingLate(item({ status: 'approved', needed_on: '2026-12-20', expected_on: '2026-12-22' }), '2026-12-12'), true);
  assert.equal(sourcingLate(item({ status: 'delivered', needed_on: '2026-12-10' }), '2026-12-12'), false);
  assert.equal(sourcingLate(item({ status: 'declined', needed_on: '2026-12-10' }), '2026-12-12'), false);
  assert.equal(sourcingDeliveryUnconfirmed(item({ status: 'ordered', delivery_confirmed_on: null })), true);
  assert.equal(sourcingDeliveryUnconfirmed(item({ status: 'ordered', delivery_confirmed_on: '2026-12-15' })), false);
  assert.equal(sourcingDeliveryUnconfirmed(item({ status: 'delivered', delivery_confirmed_on: null })), false);
  assert.equal(sourcingLateReason(item({ status: 'ordered', needed_on: '2026-12-10', expected_on: null }), '2026-12-12'), 'Needed-on-site date has passed.');
  assert.equal(sourcingLateReason(item({ status: 'approved', needed_on: '2026-12-20', expected_on: '2026-12-22' }), '2026-12-12'), 'Expected arrival is after the needed-on-site date.');
  assert.equal(sourcingLateReason(item({ status: 'delivered', needed_on: '2026-12-10' }), '2026-12-12'), null);
  assert.equal(sourcingDeliveryLabel(item({ status: 'ordered', delivery_confirmed_on: null })), 'Not confirmed');
  assert.equal(sourcingDeliveryLabel(item({ status: 'delivered', delivery_confirmed_on: null })), 'Delivered');
  assert.equal(sourcingDeliveryLabel(item({ status: 'installed', delivery_confirmed_on: null })), 'Installed');
  assert.equal(sourcingDeliveryLabel(item({ status: 'declined', delivery_confirmed_on: null })), 'Not ordered');
  assert.equal(sourcingDeliveryLabel(item({ status: 'ordered', delivery_confirmed_on: '2026-12-10' })), 'Confirmed 10 Dec 2026');
});

test('line totals multiply quantity and price', () => {
  assert.equal(sourcingLinePence({ price_pence: 1250, quantity: 3 }), 3750);
  assert.equal(sourcingLinePence({ price_pence: null, quantity: 3 }), null);
  assert.match(formatSourcingLine({ price_pence: 1250, quantity: 3 }), /37\.50/);
  assert.equal(formatSourcingLine({ price_pence: null, quantity: 3 }), 'Price to confirm');
  assert.equal(formatSourcingQuantity({ price_pence: 1250, quantity: 3 }), '3 × £12.50');
  assert.equal(formatSourcingQuantity({ price_pence: null, quantity: 3 }), '3 × price to confirm');
  assert.equal(formatSourcingTotal(0, 0), '£0.00');
  assert.equal(formatSourcingTotal(0, 1), 'Price to confirm');
  assert.equal(formatSourcingTotal(2500, 1), '£25.00 + 1 to confirm');
});

test('buying groups exclude declined and voided rows and total each supplier', () => {
  const groups = buyingGroups([
    item({ id: 'a', supplier: 'Alpha', price_pence: 1000, quantity: 2, needed_on: '2026-12-20' }),
    item({ id: 'b', supplier: 'Alpha', price_pence: 500, quantity: 1, needed_on: '2026-12-10' }),
    item({ id: 'c', supplier: null, price_pence: null, quantity: 1 }),
    item({ id: 'f', supplier: 'Alpha', price_pence: null, quantity: 1, needed_on: '2026-12-15' }),
    item({ id: 'd', supplier: 'Beta', status: 'declined' }),
    item({ id: 'e', supplier: 'Beta', voided_at: '2026-12-01T00:00:00Z' })
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].supplier, 'Alpha');
  assert.deepEqual(groups[0].items.map((row) => row.id), ['b', 'f', 'a']);
  assert.equal(groups[0].totalPence, 2500);
  assert.equal(groups[0].unpriced, 1);
  assert.equal(formatSourcingTotal(groups[0].totalPence, groups[0].unpriced), '£25.00 + 1 to confirm');
  assert.equal(groups[1].supplier, 'Supplier to confirm');
  assert.equal(groups[1].totalPence, 0);
  assert.equal(groups[1].unpriced, 1);
  assert.equal(formatSourcingTotal(groups[1].totalPence, groups[1].unpriced), 'Price to confirm');
  assert.deepEqual(buyingGroups([]), []);
});

test('procurement dates and status transitions are validated', () => {
  assert.equal(isSourcingDate('2026-12-12'), true);
  assert.equal(isSourcingDate('2026-02-30'), false);
  assert.equal(isSourcingDate('12/12/2026'), false);
  assert.equal(formatSourcingDate(null), 'To confirm');
  assert.match(formatSourcingDate('2026-12-20'), /20 Dec 2026/);
  assert.equal(sourcingToday(new Date('2026-12-12T12:00:00Z')), '2026-12-12');
  assert.equal(isSourcingStatus('delivered'), true);
  assert.equal(isSourcingStatus('cancelled'), false);
  assert.equal(canAdvanceSourcing('proposed', 'sample_ordered'), true);
  assert.equal(canAdvanceSourcing('sample_ordered', 'approved'), true);
  assert.equal(canAdvanceSourcing('approved', 'ordered'), true);
  assert.equal(canAdvanceSourcing('ordered', 'delivered'), true);
  assert.equal(canAdvanceSourcing('delivered', 'installed'), true);
  assert.equal(canAdvanceSourcing('installed', 'ordered'), false);
  assert.equal(canAdvanceSourcing('declined', 'approved'), false);
  assert.equal(sourcingStatusTone('declined'), 'failed');
  assert.equal(sourcingStatusTone('installed'), 'done');
  assert.equal(sourcingStatusTone('ordered'), 'review');
  assert.equal(sourcingStatusTone('proposed'), undefined);
  assert.equal(canDecideSourcing('proposed'), true);
  assert.equal(canDecideSourcing('sample_ordered'), true);
  assert.equal(canDecideSourcing('approved'), false);
  assert.equal(canOrderSourcing('approved'), true);
  assert.equal(canOrderSourcing('proposed'), false);
  assert.equal(canLinkSourcingDecision('open'), true);
  assert.equal(canLinkSourcingDecision('approved'), true);
  assert.equal(canLinkSourcingDecision('declined'), false);
  assert.equal(canLinkSourcingDecision('withdrawn'), false);
  assert.equal(sourcingDecisionLabel('approved'), 'Approved');
  assert.equal(sourcingDecisionLabel('ordered'), 'Approved');
  assert.equal(sourcingDecisionLabel('delivered'), 'Approved');
  assert.equal(sourcingDecisionLabel('installed'), 'Approved');
  assert.equal(sourcingDecisionLabel('declined'), 'Declined');
});
