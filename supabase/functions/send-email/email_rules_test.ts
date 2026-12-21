import { eq, is } from '../_test/assert.ts';
import { authorizeType, billingAlertEmail } from './email_rules.ts';

Deno.test('billing_alert is accepted from the service role only', () => {
  is(authorizeType('billing_alert', true), null);
  eq(authorizeType('billing_alert', false), { status: 403, error: 'Non autorisé' });
});

Deno.test('existing type rules are unchanged', () => {
  is(authorizeType('payment_failed', true), null);
  eq(authorizeType('payment_failed', false), { status: 403, error: 'Non autorisé' });
  is(authorizeType('contact', false), null);
  is(authorizeType('signup_welcome', false), null);
  eq(authorizeType('nope', false), { status: 400, error: 'Type inconnu' });
});

Deno.test('billingAlertEmail: kind and details rendered escaped, as plain text and a simple table', () => {
  const m = billingAlertEmail({
    email: 'alerts@example.test',
    details: { kind: 'refund_no_matching_grant', event: 'evt_1', charge: '<b>ch_1</b>', invoice: null, nested: { a: '"x" & y' } },
  })!;
  is(m.to, 'alerts@example.test');
  is(m.subject, '[Billing alert] refund_no_matching_grant');
  is(m.html.includes('<b>ch_1</b>'), false, 'no raw HTML from the payload');
  is(m.html.includes('&lt;b&gt;ch_1&lt;/b&gt;'), true);
  is(m.html.includes('\\&quot;x\\&quot; &amp; y'), true, 'nested values as escaped JSON');
  is(m.html.includes('"x"'), false);
  is(m.text.includes('charge: <b>ch_1</b>'), true, 'plain text keeps the raw value');
  is(m.text.includes('invoice: null'), true);
});

Deno.test('billingAlertEmail: invalid recipient or missing kind → null; the subject never carries markup or line breaks', () => {
  is(billingAlertEmail({ email: 'not-an-email', details: { kind: 'k' } }), null);
  is(billingAlertEmail({ email: 'a@example.test', details: {} }), null);
  is(billingAlertEmail({ email: 'a@example.test' }), null);
  const m = billingAlertEmail({ email: 'a@example.test', details: { kind: 'x\r\nBcc: y<i>' } })!;
  is(/[\r\n<>]/.test(m.subject), false);
});
