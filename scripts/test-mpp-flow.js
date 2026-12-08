/**
 * Demonstration of the machine-payment (MPP) purchase, as an AI agent would see it.
 *
 * It finds a product, asks to buy it at POST /api/mpp/purchase, and prints the
 * 402 payment request. It stops there and charges nothing: paying needs a real
 * Stripe Shared Payment Token from a wallet (see MPP_X402_IMPLEMENTATION.md).
 *
 *   node scripts/test-mpp-flow.js
 *   BASE_URL=https://a-ok.ai node scripts/test-mpp-flow.js
 */

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

// The five-cent digital sticker exists to exercise the protocol: nothing ships, so no
// size or address is needed. Any other product works too, with a size and shipping.
const PREFERRED_HANDLE = 'a-ok-machine-payable-sticker';

// Only used if the order ships (a physical product).
const DEMO_SHIPPING = {
  name: 'Demo Agent',
  address: { line1: '1 Main St', city: 'Portland', state: 'OR', postal_code: '97201', country: 'US' },
};

function optionValue(variant, name) {
  return (variant.options || []).find((option) => option.name.toLowerCase() === name)?.value;
}

async function runDemo() {
  console.log(`Starting MPP demonstration at ${BASE_URL}...`);

  // 1. Discover products. The catalog gives each product's handle, which the purchase needs.
  console.log('\nStep 1: Discovering products for agents...');
  const catalogRes = await fetch(`${BASE_URL}/api/mpp/catalog`);
  const catalog = await catalogRes.json();
  const products = catalog.products || [];
  if (products.length === 0) {
    console.error('No products found in the agent catalog.');
    return;
  }

  const product = products.find((p) => p.handle === PREFERRED_HANDLE) || products[0];
  const variant = product.variants.find((v) => v.available) || product.variants[0];
  const size = optionValue(variant, 'size');
  const isDigital = (product.tags || []).some((tag) => tag.toLowerCase() === 'digital');
  console.log(`Found product: ${product.title} (${variant.title}), $${variant.price}`);

  const order = {
    items: [{ handle: product.handle, variantId: variant.id, quantity: 1, ...(size ? { size } : {}) }],
    ...(isDigital ? {} : { shipping: DEMO_SHIPPING }),
    agentId: 'mpp-demo-script',
  };

  // 2. Ask to buy, with no payment yet: the shop answers 402 with a payment request.
  console.log('\nStep 2: Asking to buy without payment...');
  const buyRes = await fetch(`${BASE_URL}/api/mpp/purchase`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(order),
  });
  console.log(`Response status: ${buyRes.status} ${buyRes.statusText}`);

  if (buyRes.status !== 402) {
    console.error('Expected a 402 response. Body:', await buyRes.text());
    return;
  }

  const challenge = await buyRes.json();
  console.log('Received 402 Payment Required.');
  console.log(`Payment request id: ${challenge.id}`);
  console.log(`Amount: ${challenge.amount} cents ${challenge.currency}`);
  console.log(`WWW-Authenticate: ${buyRes.headers.get('WWW-Authenticate')}`);

  // 3. What a real agent does next. Not done here, since it would charge a card.
  console.log('\nStep 3 (not run): get a Stripe Shared Payment Token for this payment request from a wallet,');
  console.log('then send the same body again to POST /api/mpp/purchase with the header');
  console.log('  Authorization: Payment <base64url of {"challenge":"<id>","payload":{"spt":"spt_..."}}>');
  console.log('and the shop answers 200 with the order.');
}

runDemo().catch((error) => {
  console.error('Error during demo:', error.message);
  process.exitCode = 1;
});
