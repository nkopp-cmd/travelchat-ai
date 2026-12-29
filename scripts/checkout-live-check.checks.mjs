import assert from "node:assert/strict";
import { BILLING_CONTRACT, CHECKOUT_BODY, checkApi, checkStripePage, cookieHeader, parseEnv } from "./checkout-live-check.mjs";

// The check must stay on Pro monthly with a source the route accepts (pricing|preview|other), or it tests nothing real.
assert.deepEqual(CHECKOUT_BODY, { tier: "pro", billingCycle: "monthly", source: "other" });

assert.deepEqual(parseEnv('# c\nA=1\nB="two"\nC=\'3\'\nlower=x\n'), { A: "1", B: "two", C: "3" });
assert.equal(cookieHeader(["a=1; Path=/; HttpOnly", "b=2; Secure"]), "a=1; b=2");

const url = "https://checkout.stripe.com/g/pay/cs_live_abc123#frag";
assert.deepEqual(checkApi({ status: 200, contract: BILLING_CONTRACT, body: { url, sessionId: "cs_live_abc123" } }), []);
assert.deepEqual(checkApi({ status: 409, contract: BILLING_CONTRACT, body: { error: { code: "existing_subscription" } } }),
  ["checkout HTTP 409 existing_subscription"]);
assert.deepEqual(checkApi({ status: 200, contract: null, body: { url } }), ["billing contract header missing"]);
// A test-mode session on production means the live keys are gone.
assert.deepEqual(checkApi({ status: 200, contract: BILLING_CONTRACT, body: { url: "https://checkout.stripe.com/g/pay/cs_test_x" } }),
  ["no live Stripe checkout URL"]);

const good = "Back Try Pro 7 days free Then $9.00 per month starting December 7, 2026 Pro $9.00 / month after 7 days free Subtotal $9.00 Total after trial $9.00 Total due today\n$0.00";
assert.deepEqual(checkStripePage(good), []);
const euro = "Back Try Pro 7 days free Then €8.76 per month starting January 5, 2027 Pro €8.76 / month after 7 days free Subtotal €8.76 Apply Total after trial €8.76 Total due today €0.00";
assert.deepEqual(checkStripePage(euro), []);
assert.deepEqual(checkStripePage("Pro $9.00 / month Subtotal $9.00 Total due today $9.00"),
  ['Stripe page lacks "7 days free"', "Stripe page asks for $9.00 today, expected 0.00"]);
assert.match(checkStripePage(euro.replace("today €0.00", "today €8.76")).join(), /asks for €8\.76 today/);
assert.match(checkStripePage(euro.replaceAll("€8.76", "€87.60")).join(), /found: €87\.60/);
assert.match(checkStripePage(good.replaceAll("$9.00", "$19.00")).join(), /found: \$19\.00/);
assert.match(checkStripePage(good.replaceAll("$", "₩")).join(), /found: Total due today ₩0\.00/);
assert.equal(checkStripePage("").length, 3);
console.log("checkout-live-check checks: ok");
