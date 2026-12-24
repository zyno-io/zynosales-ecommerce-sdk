# @zyno-io/zynosales-ecommerce-sdk

Framework-neutral TypeScript SDK for ZynoSales embedded ecommerce storefronts.

The package owns catalog reads, cart persistence, checkout workflows, payment
recovery, and lifecycle hooks. Your website owns rendering, routing, styling,
and Stripe Elements. Sales remains authoritative for money, tax, discounts,
shipping, and order status.

## Install

```sh
yarn add @zyno-io/zynosales-ecommerce-sdk
# or: npm install @zyno-io/zynosales-ecommerce-sdk
# or: pnpm add @zyno-io/zynosales-ecommerce-sdk
```

Requires Node.js 22+ for package tooling. Browser runtimes need `fetch`.

## Quick start

```ts
import { createZynoSales } from '@zyno-io/zynosales-ecommerce-sdk';

const storefront = createZynoSales({ publishableKey: 'zs_pk_...' });

const products = await storefront.catalog.getProducts();
// Load configuration before restoring saved state.
await storefront.getConfig();
await storefront.cart.restore();

const firstProduct = products[0];
if (firstProduct) {
    await storefront.cart.add({ productId: firstProduct.id, qty: 1 });
}

storefront.cart.subscribe(snapshot => {
    // Render snapshot.cart, snapshot.isBusy, and snapshot.lastError.
});
```

## What the SDK provides

| Surface | Responsibility |
| --- | --- |
| `storefront.catalog` | Product list/detail reads with an explicit in-memory list cache |
| `storefront.cart` | Create, restore, mutate, and abandon a persistent cart |
| `storefront.checkout` | Buyer, address, shipping, discounts, card setup, recovery |
| `storefront.customer` | Sign-in, saved sessions, profile details, order history, and account checkout |
| `storefront.getConfig()` | Runtime capabilities, currency, and Stripe browser settings |
| Hooks | `onCartChanged`, `beforePayment`, `afterOrderCompleted` |

It does **not** ship UI components, CSS, routing, Stripe.js, or checkout markup.

Membership products support tier selection, mixed carts, purchaser billing details,
recurring-term acceptance, and reusable card setup for free introductory periods.
`beginCardPayment()` returns `CardCheckoutSetup | null`; branch on `setupIntentId`
to choose Stripe's SetupIntent or PaymentIntent confirmation flow. See the
[checkout guide](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/checkout)
and [Stripe guide](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/stripe).

## Customer accounts

```ts
const { state } = await storefront.customer.restore();

if (state === 'authenticated') {
    const profile = await storefront.customer.getProfile();
    // profile.displayName, profile.email, profile.emails, profile.addresses
}
```

The profile contains only confirmed emails and addresses. It isn't kept in
snapshots or browser storage. See
[customer accounts](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/customer-auth)
for sign-in, every state and method, and account checkout.

## Handle errors

Failed calls reject with a `ZynoSalesError`. Branch on `error.code`, fall back to
`error.status`, and show `error.message` by default. Never compare messages.

```ts
import { ZynoSalesError } from '@zyno-io/zynosales-ecommerce-sdk';

try {
    await storefront.customer.passwordLogin({ email, password });
} catch (error) {
    if (!(error instanceof ZynoSalesError)) throw error;
    if (error.code === 'INVALID_CREDENTIALS') showSignInError(error.message);
    else if (error.isNetworkError) showRetry();
    else showFormError(error.message);
}
```

[Error codes](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/error-codes)
lists every code, when it happens, and what to do.

## Documentation

AI agents and other tools can start from the
[documentation index](https://zyno-io.github.io/zynosales-ecommerce-sdk/llms.txt).

- [Get started](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/)
- [Install and configure](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/installation)
- [Load products](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/products)
- [Create and manage a cart](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/cart)
- [Build checkout](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/checkout)
- [Customer accounts](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/customer-auth)
- [Stripe and order completion](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/stripe)
- [Lifecycle hooks](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/hooks)
- [State, recovery, and errors](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/state-and-errors)
- [Error codes](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/error-codes)
- [Server handoff](https://zyno-io.github.io/zynosales-ecommerce-sdk/guide/server-handoff)
- [API reference](https://zyno-io.github.io/zynosales-ecommerce-sdk/api/)

## Local development

```sh
yarn install
yarn test
yarn docs:dev
```

See `examples/vanilla-storefront` for a minimal call-sequence reference.

The API-reference Markdown under `docs/api/` and the built VitePress site are generated, ignored outputs. `yarn docs:build` creates both from the authored guides and public TypeScript entry points; documentation deployment builds them from a clean checkout.
