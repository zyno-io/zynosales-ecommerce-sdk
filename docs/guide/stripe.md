# Stripe and order completion

The SDK creates and records Sales payment attempts but deliberately does not
bundle Stripe.js, render Elements, or handle card details. Your application owns
the payment UI; Stripe owns sensitive card input; Sales owns the cart and order.

## Install Stripe.js

```sh
yarn add @stripe/stripe-js
# or: npm install @stripe/stripe-js
```

## Load Stripe from runtime configuration

```ts
import { loadStripe } from '@stripe/stripe-js';

const stripeConfig = await storefront.getStripeConfiguration();
if (!stripeConfig) throw new Error('Card payment is not available.');

const stripePromise = stripeConfig.stripeAccount
    ? loadStripe(stripeConfig.publishableKey, {
        stripeAccount: stripeConfig.stripeAccount
    })
    : loadStripe(stripeConfig.publishableKey);

const stripe = await stripePromise;
if (!stripe) throw new Error('Stripe.js could not be loaded.');
```

`getStripeConfiguration()` returns `null` when cards are disabled or Sales has
not supplied a Stripe publishable key. Pass the connected account exactly when
Sales supplies one. Do not infer it from a host name or environment.

You can also derive the same options from a loaded storefront config:

```ts
import { stripeConfiguration } from '@zyno-io/zynosales-ecommerce-sdk';

const config = await storefront.getConfig();
const stripeConfig = stripeConfiguration(config);
```

## Begin a card payment

```ts
const setup = await storefront.checkout.beginCardPayment();
```

`beginCardPayment()` performs three things:

1. recovers an existing attempt when possible
2. runs `beforePayment` before a **new** attempt and refreshes the cart afterward
3. creates an idempotent Sales/Stripe payment setup for the current amount

It returns `CardCheckoutSetup`: a PaymentIntent setup for a positive balance,
or a `MembershipCardSetup` with `setupIntentId` for a recurring membership with
nothing due today. Both include `clientSecret`, `paymentAttemptId`, `amount`,
and the current cart response. Branch on `'setupIntentId' in setup`.

This widens the previous `CardPaymentSetup | null` return type. Applications
that read `paymentIntentId` must first narrow the returned setup as shown below.

If `setup` is `null`, the cart had nothing due and required no reusable card, so
Sales finalized it. Read the completed order from the checkout snapshot:

```ts
if (!setup) {
    const order = storefront.checkout.getSnapshot().order;
    showReceipt(order);
}
```

Zero-due completion still runs `afterOrderCompleted` once for that stored order.

## Mount your payment Element

```ts
if (!setup) throw new Error('This order does not require card payment.');

const elements = stripe.elements({
    clientSecret: setup.clientSecret
});

const paymentElement = elements.create('payment');
paymentElement.mount('#payment-element');
```

Never write the client secret to logs, analytics, URLs, application-wide render
state, or your own server response. Keep it within the payment view.

## Confirm with Stripe, then record with Sales

```ts
if ('setupIntentId' in setup) {
    const result = await stripe.confirmSetup({
        elements,
        confirmParams: { return_url: `${window.location.origin}/checkout/complete` },
        redirect: 'if_required'
    });
    if (result.error) {
        showPaymentError(result.error.message ?? 'Card setup could not be completed.');
        return;
    }
    const order = await storefront.checkout.completeMembershipCardSetup({
        paymentAttemptId: setup.paymentAttemptId,
        setupIntentId: setup.setupIntentId
    });
    showReceipt(order);
} else {
    const result = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: `${window.location.origin}/checkout/complete` },
        redirect: 'if_required'
    });
    if (result.error) {
        showPaymentError(result.error.message ?? 'Payment could not be authorized.');
        return;
    }
    const order = await storefront.checkout.completeCardPayment({
        paymentAttemptId: setup.paymentAttemptId,
        paymentIntentId: setup.paymentIntentId
    });
    showReceipt(order);
}
```

Call `completeCardPayment()` only after Stripe has authorized the PaymentIntent.
Call `completeMembershipCardSetup()` after Stripe confirms the SetupIntent.
Sales verifies the purchaser, accepted terms, and provider result before activating
the memberships and returning the order. On completion, the
SDK:

- clears the finished cart
- retains bounded order-recovery state in session storage
- updates the checkout snapshot with the public order
- runs `afterOrderCompleted` once for that stored order

## Handle a redirected or interrupted payment

On application startup and Stripe return routes, check for a finished payment
before restoring the cart:

```ts
import { ZynoSalesError } from '@zyno-io/zynosales-ecommerce-sdk';

await storefront.getConfig(); // With customer accounts, call customer.restore() instead.

try {
    const order = await storefront.checkout.recoverPayment();
    if (order) showReceipt(order);
} catch (error) {
    const noRecoverableCheckout = error instanceof ZynoSalesError
        && error.code === 'NO_ACTIVE_CART';

    if (!noRecoverableCheckout) throw error;
}

await storefront.cart.restore();
```

Zyno can complete an order before the customer returns to your site, and the
cart is gone once it does. If you restore the cart first, the SDK keeps the order
reference so `recoverPayment()` still finds the order. Don't change the cart
before recovering: that clears the reference.

`recoverPayment()` returns `null` when no paid order was found. For an account
cart, the original customer must be signed in; otherwise it raises
`CUSTOMER_SESSION_REQUIRED`. Show sign-in, then recover again before restoring
the cart.

Recovery checks for an already-paid order, then checks a persisted payment
attempt, including SetupIntent references. Authorized or recorded attempts are confirmed with Sales. Failed or
canceled attempt state is cleared. Repeated recovery is safe and does not rerun
the completion hook for the same stored order.

## Inspect or cancel an attempt

```ts
const attempt = await storefront.checkout.getPaymentAttempt(paymentAttemptId);

if (attempt.status === 'failed' || attempt.status === 'canceled') {
    showRetryButton();
}
```

Cancel an attempt the buyer no longer intends to use:

```ts
await storefront.checkout.cancelPaymentAttempt(paymentAttemptId);
```

Changing the cart, buyer, fulfillment, or discount invalidates local payment
recovery state. Start a new attempt after those changes.

## Read the completed order again

```ts
const order = await storefront.checkout.getOrder();
```

`getOrder()` uses the retained order capability and refreshes the completed
order from Sales. The capability itself is never exposed in snapshots.

## Security checklist

- Keep Stripe client secrets out of logs, analytics, and shared app state
- Do not send cart keys or order keys to third parties
- Use [server handoff](./server-handoff) only through trusted same-origin APIs
- Prefer `recoverPayment()` on return routes instead of replaying setup

## Next steps

- [Lifecycle hooks](./hooks)
- [State, recovery, and errors](./state-and-errors)
- [Server handoff](./server-handoff)
