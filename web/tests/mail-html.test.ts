import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeEntities, htmlToText } from '../lib/mail-html.ts';

test('an HTML-only reply gives readable text with line breaks and decoded characters', () => {
  const html = '<html class="apple-mail-supports-explicit-dark-mode"><head><meta charset="utf-8"><style>p{color:red}</style></head>'
    + '<body dir="auto">Hi,<div>The budget is &pound;35,000 and it covers everything, from planning to furnishing.</div>'
    + '<div><br></div><div>Start date is 01/01/27&nbsp;&amp; target is 07/01/27&nbsp;&#8203;</div>'
    + '<div class="gmail_quote"><blockquote>On Dec 28, 2026, at 09:36, Own. Team wrote:<br>- What budget has been agreed?</blockquote></div>'
    + '<script>alert(1)</script></body></html>';
  const text = htmlToText(html);
  assert.equal(text, [
    'Hi,',
    'The budget is £35,000 and it covers everything, from planning to furnishing.',
    'Start date is 01/01/27 & target is 07/01/27',
    'On Dec 28, 2026, at 09:36, Own. Team wrote:',
    '- What budget has been agreed?'
  ].join('\n'));
  assert.ok(!text.includes('color:red'));
  assert.ok(!text.includes('alert(1)'));
});

test('HTML lists, tables and empty input stay safe', () => {
  assert.equal(htmlToText('<ul><li>Budget</li><li>Start date</li></ul>'), '- Budget\n- Start date');
  assert.equal(htmlToText('<table><tr><td>Rooms</td><td>Kitchen</td></tr></table>'), 'Rooms Kitchen');
  assert.equal(htmlToText('<p>One</p><p>Two &lt;three&gt; &#x26; &#39;four&#39;</p>'), 'One\nTwo <three> & \'four\'');
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(42), '');
  assert.equal(htmlToText('<p>   </p>'), '');
  assert.equal(decodeEntities('&unknown; &amp; &#0; &#xD800;').trim(), '&unknown; &');
});
