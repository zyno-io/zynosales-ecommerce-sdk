# State, recovery, and errors

The SDK separates safe render state from persisted capabilities. Understanding
that boundary makes reloads, retries, SSR, and error handling predictable.

## Cart snapshot

```ts
type CartSnapshot = {
    cart: Cart | null;
    hasCart: boolean;
    mode: 'guest' | 'account' | null;
    customerPolicy: { policyId: string; policyRevision: number; orderHistoryScope: 'ecomm' | 'all' } | null;
    isBusy: boolean;
    lastError: PublicError | null;
};
```

| Field | Meaning |
| --- | --- |
| `hasCart` | A persisted cart capability exists |
| `cart` | Last loaded authoritative cart, or `null` before restore |
| `mode` | `'account'` when the cart is attached to a customer account |
| `customerPolicy` | Sign-in settings an account cart was attached with |
| `isBusy` | Cart restoration or mutation is in flight |
| `lastError` | Safe to render; excludes capabilities and API internals |

## Checkout snapshot

```ts
type CheckoutSnapshot = {
    order: Order | null;
    paymentAttemptId: string | null;
    paymentAttemptStatus: string | null;
    isBusy: boolean;
    lastError: PublicError | null;
};
```

The completed public order remains available in the checkout snapshot after the
SDK clears its cart. A later cart mutation resets the completed order so the
same storefront instance can handle another purchase.

## Customer snapshot

`storefront.customer.getSnapshot()` reports the sign-in `state`,
`availableActions`, `expiresAt`, `idleExpiresAt`, `isBusy`, and `lastError`.
`idleExpiresAt` is the limit from the last sign-in or `restore()`; Zyno extends
it as the customer uses their account, so don't sign them out based on it. See
[customer states](./customer-auth#customer-states) for each value and what to do
next. Names, emails, and addresses are never in it; load them with
[`customer.getProfile()`](./customer-auth#showing-the-customer-s-name-email-and-addresses).

## Public errors

```ts
const snapshot = storefront.cart.getSnapshot();

switch (snapshot.lastError?.kind) {
    case 'network':
        showRetryMessage();
        break;
    case 'capability-lost':
        showCartExpiredMessage();
        break;
    case 'api':
        showCheckoutMessage(snapshot.lastError.message);
        break;
}
```

| `kind` | Typical cause | Local capability |
| --- | --- | --- |
| `network` | Transport failure; no HTTP status | Kept so the buyer can retry |
| `capability-lost` | Cart/order no longer valid (HTTP 404) | Cleared automatically |
| `api` | Validated business or request error, or an SDK call made in the wrong state | Depends on the operation |

Operations also reject with `ZynoSalesError` for imperative error handling:

```ts
import { ZynoSalesError } from '@zyno-io/zynosales-ecommerce-sdk';

try {
    await storefront.cart.refresh();
} catch (error) {
    if (error instanceof ZynoSalesError && error.isNetworkError) {
        showRetryButton();
    } else {
        throw error;
    }
}
```

`ZynoSalesError` exposes `code`, `status`, `isNetworkError`, and
`isCapabilityLost`. Use `code` to choose what the customer sees next, and look
up each one in [error codes](./error-codes).
Failed operations also update `lastError` on the relevant snapshot, so
subscription-driven UIs and `try/catch` paths stay aligned.

## Persistence defaults

| State | Default storage | Lifetime |
| --- | --- | --- |
| Cart and order capabilities | `localStorage` | Across browser reloads and sessions |
| Customer sign-in | `localStorage` | Across tabs and browser restarts, while the server session remains valid |
| Password reset and invitation steps | `sessionStorage` | Current tab; short-lived and never a saved login |
| Payment attempt recovery | `sessionStorage` | Current browser tab/session |
| Completed-order marker | `sessionStorage` | Current browser tab/session, bounded to one order |
| Product list cache | Memory | Current storefront instance |
| Runtime config cache | Memory | Current storefront instance |

Storage keys are isolated by API base and publishable key before configuration,
then by the Sales tenant once configuration is known. The SDK reconciles and
rekeys cart and payment state when `getConfig()` resolves.

When browser storage throws or is unavailable, the defaults fall back to memory.
Inject `ZynoSalesStorage` implementations to integrate a different synchronous
storage policy.

Customer sign-in is checked with Zyno on restore. Saved state cannot extend an
expired or revoked session. See [customer accounts](./customer-auth) for sign-in,
returning customers, and account checkout.

## Startup sequence

```ts
const config = await storefront.getConfig();
const cart = await storefront.cart.restore();

renderCapabilities(config.capabilities);
renderCart(cart.cart);
```

Loading configuration first scopes persisted state to the resolved storefront
tenant before cart restoration. Cart and checkout operations are serialized
internally per storefront instance.

On a Stripe return route, recover the payment before restoring the cart, as shown in
[Stripe and order completion](./stripe#handle-a-redirected-or-interrupted-payment).

## SSR behavior

Creating the SDK during SSR is safe: when `window` is absent, default storage is
in memory. That server instance cannot restore the browser's saved cart. Create
or reuse the browser storefront during hydration and call `cart.restore()`
there.

Do not serialize the SDK instance, cart access, client secrets, or storage
contents into HTML. Serialize only render-safe catalog/cart/order data that your
application intentionally exposes.

## Capability safety

Cart and order keys grant access; they are not identifiers. The SDK deliberately
omits them from snapshots and hooks other than the explicit `beforePayment`
handoff. Avoid reading or copying SDK storage directly. Use `withServerAccess()`
only for a short same-origin merchant-server request.

## Next steps

- [Error codes](./error-codes)
- [Server handoff](./server-handoff)
- [Lifecycle hooks](./hooks)

## Membership fulfillment

A public order’s membership lines include `membership.id`, `membership.status`,
and the accepted `membership.terms`. Render the returned status for membership
activation. `afterOrderCompleted` remains an order-completion hook; it does not
create memberships. Refresh the order when fulfillment is pending.

Payment recovery stores the intent kind and its identifier, including SetupIntent
references for free recurring starts. It never persists the Stripe client secret.
A confirmed payment whose local settlement is interrupted is retried through the
same durable attempt. Recover that attempt before starting another payment.
