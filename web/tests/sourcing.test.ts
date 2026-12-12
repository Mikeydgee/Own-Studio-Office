import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatSourcingPrice, isPrivateHost, parseProductPage, priceToPence, safeProductUrl, shareToken
} from '../lib/sourcing.ts';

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
