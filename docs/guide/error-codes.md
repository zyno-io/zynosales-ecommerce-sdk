# Error codes

Failed SDK calls reject with a `ZynoSalesError`. When the failure has a stable
`code`, use it to decide what to show. The same code is on `lastError` in the
cart, checkout, and customer snapshots.

```ts
import { ZynoSalesError } from '@zyno-io/zynosales-ecommerce-sdk';

try {
    await storefront.customer.completeRegistration({ challengeId, code, name, password });
} catch (error) {
    if (!(error instanceof ZynoSalesError)) throw error;

    switch (error.code) {
        case 'INVALID_OR_EXPIRED_CODE':
            showCodeError('That code is incorrect or has expired.');
            break;
        case 'PASSWORD_POLICY_VIOLATION':
        case 'PASSWORD_COMPROMISED':
            showPasswordError(error.message);
            break;
        default:
            showFormError(error.message);
    }
}
```

`error.message` is readable text you can show as a fallback; it is never a raw
code. Wording can change, so don't compare messages in your code. Zyno can also
add codes, so always keep a default branch. The exported `ZynoSalesErrorCode`
type lists the codes below for editor completion.

## Customer account codes

Zyno returns these from `storefront.customer` calls. The session codes can also
come from cart, checkout, and order calls that use a signed-in customer.

### Sign-in and verification

| Code | Status | When it happens | What to do |
| --- | --- | --- | --- |
| `INVALID_CREDENTIALS` | 401 | The email or password is wrong, the account can't sign in, the current password is wrong in `replacePassword()`, or a different customer signed in to a resumed cart | Let the customer try again or reset their password. Don't say whether the account exists. For a resumed cart, also offer [a fresh start](#account-carts) |
| `INVALID_OR_EXPIRED_CODE` | 400 | A code, email link, or verification step is wrong, expired, already used, or replaced by a newer one. Also covers other rejected account input, such as a malformed email | Check the fields, then offer a new code or link. After five wrong tries a code stops working, even if entered correctly. During registration, also offer sign-in: an email that already has an account never receives a working code. For a resumed cart, also offer [a fresh start](#account-carts): only the original customer receives a code |
| `AUTH_RATE_LIMITED` | 429 | Too many attempts, or another email was requested within 60 seconds | Disable the button and ask the customer to wait. Don't retry automatically |
| `ENROLLMENT_SUPPORT_REQUIRED` | 409 | An account can't be created safely, for example because several contacts share the email | Direct the customer to the merchant for help |

In `replacePassword()` without a current password, `INVALID_OR_EXPIRED_CODE`
means the email verification is missing or its five minutes have passed. Start again with
`requestPasswordProof()`.

In `completeRegistration()`, a password error doesn't cost the customer their
code. Call it again with the same `challengeId` and `code` and a new password
within five minutes. Reloading the page loses the verified code; request a new
one.

### Passwords

| Code | Status | When it happens | What to do |
| --- | --- | --- | --- |
| `PASSWORD_POLICY_VIOLATION` | 400 | The password is too short, too long, or uses too few kinds of characters | Show the rules from `config.customerAuth.passwordRequirements` and ask for another password |
| `PASSWORD_COMPROMISED` | 400 | The password appears in a known data breach | Ask for a different password |
| `PASSWORD_CHECK_UNAVAILABLE` | 503 | The breach check couldn't run, so the password was not saved | Ask the customer to try again shortly |

`passwordRequirements` has `minimumLength`, `maximumLength`, and
`minimumCharacterClasses`. The character classes are lowercase letters,
uppercase letters, numbers, and symbols.

### Session and storefront settings

| Code | Status | When it happens | What to do |
| --- | --- | --- | --- |
| `REAUTHENTICATION_REQUIRED` | 401 | The session is missing, expired, or revoked, or it can't use the current account cart. The SDK also raises this when a saved session has expired or another tab changed it | [Start a new session](#start-a-new-session). If a cart call failed, see [account carts](#account-carts) |
| `AUTH_POLICY_MISMATCH` | 409 | The storefront's sign-in settings changed, or the session doesn't match the cart's settings. The SDK also raises this when saved state doesn't match | [Start a new session](#start-a-new-session). If a cart call failed, see [account carts](#account-carts) |
| `STOREFRONT_CONFIG_CHANGED` | 409 | The storefront's order-history settings changed after sign-in | [Start a new session](#start-a-new-session). If a cart call failed, see [account carts](#account-carts) |
| `AUTH_OPTION_DISABLED` | 403 | The account feature is off for this storefront or session. The SDK also raises this before sending a request | Hide that option. Compare your `customer.options` with `config.customerAuth.options` |
| `INVALID_CUSTOMER_SESSION_CONTEXT` | 403 | The session belongs to another kind of app and can't be used in a storefront | Call `customer.logout()`, then `initialize()` |
| `CUSTOMER_AUTH_UNAVAILABLE` | 503 | Customer accounts are temporarily unavailable | Ask the customer to try again shortly. Guest checkout can continue |

When Zyno returns one of the first three to a `storefront.customer` call other
than `bindCart()`, `resumeCart()`, or an email-link exchange, the SDK clears the saved sign-in and sets
`customer.getSnapshot().state` to `'expired'`. The same codes from a cart or
checkout call don't end the session, because it may only be the wrong session
for that cart.

#### Start a new session

1. Call `storefront.refreshConfig()`.
2. If the state isn't `expired`, call `customer.restore()`. It rejects and clears
   the session if Zyno no longer accepts it. If it succeeds, the session still
   works and you can stop here.
3. Call `customer.initialize()` and show sign-in.

### Account carts

Once a cart is attached to an account, signing in again with `initialize()`
isn't always enough to open it. If a cart or checkout call returns one of these
session codes and `cart.getSnapshot().mode` is `'account'`:

1. If the customer is already signed in with a full session, call
   `customer.bindCart()` to reconnect the cart. If that succeeds, stop here.
2. Call `customer.resumeCart()` and show sign-in for the original customer.
3. If `resumeCart()` fails with status `404` or with a session code, the cart can
   no longer be resumed. Start fresh as described next.

A `409` from `bindCart()` without a code has two causes. If the cart's `mode` is
`'account'`, it was attached with different sign-in settings, and retrying can't
help: continue from step 2. If it's `'guest'`, the cart changed: show the refreshed
cart and let the customer try again.

Always offer a “Not you?” or “Start a new cart” option. It should call
`customer.logout()`, which removes the account cart from this browser, then
`customer.initialize()`. Without it, a different customer can't sign in on that
browser.

## SDK codes

The SDK raises these itself, usually because a call was made too early or with
incomplete input. Most have no `status`. Fix the calling code rather than
showing them to customers, except where noted. `NAME_REQUIRED` and
`CART_PRICING_CHANGED` are meant for customers.

| Code | When it happens | What to do |
| --- | --- | --- |
| `NO_ACTIVE_CART` | The call needs a cart and there isn't one. Has status `404` when a saved cart was just found to be gone | Show an empty cart. From `recoverPayment()`, it means this browser has no payment to recover. Don't tell the customer the payment failed |
| `CART_NOT_LOADED` | The cart hasn't been loaded, or there isn't one to change | Call `cart.restore()` first, and only offer item changes when the snapshot has a `cart` |
| `INVALID_CART_ITEM` | An item has no `productId` or a quantity below one | Correct the item input |
| `CART_PRICING_CHANGED` | The total changed while `beforePayment` ran (status `409`) | Show the updated cart and ask the customer to confirm it |
| `PAYMENT_RECOVERY_REQUIRED` | An earlier payment from a different cart is still recorded in this tab | Don't start another payment automatically. Ask the customer to check for a receipt or contact the merchant about the earlier order. The next cart change clears the record, and payment can then start |
| `NAME_REQUIRED` | `completeRegistration()` was called with a blank name | Ask for the customer's name. The emailed code is still unused |
| `NO_COMPLETED_ORDER` | `checkout.getOrder()` was called with no active cart or completed order | Send the customer back to the store |
| `INVALID_CUSTOMER_OPTIONS` | The `customer.options` are missing, incomplete, or conflict with each other | Set all seven options and correct the combination |
| `CUSTOMER_SESSION_REQUIRED` | An account call, or payment recovery for an account cart, was made without a ready session or before the customer signed in | If the state is `anonymous`, show sign-in. Otherwise call `customer.restore()` first, then `initialize()`, or `resumeCart()` for an account cart. See [the startup example](./customer-auth#welcome-returning-customers) |
| `CUSTOMER_SESSION_EXISTS` | `initialize()` was called while a saved session is still valid | Call `customer.restore()` or `customer.logout()` first |
| `INVALID_CUSTOMER_SESSION_STATE` | The action doesn't fit the current session, such as signing in twice or opening the profile or order history while resuming a cart | Use `availableActions` in the customer snapshot to choose what to offer |
| `INVALID_SALES_RESPONSE` | Zyno's response was missing data the SDK needs. Has status `422` when automatic promotions aren't supported | For `422`, set `automaticPromotions: false`. Otherwise, contact support |
| `UNSUPPORTED_RUNTIME` | `crypto.randomUUID()` isn't available | Serve the page over HTTPS and use a supported browser |

Three setup mistakes throw a plain `Error` while creating the storefront: a
missing `publishableKey`, an `apiBase` that isn't HTTPS, and using the same
storage object for `storage` and `customerStorage`.

## Errors without a code

Many catalog, cart, discount, and payment rejections have only a `status` and a
message. Some failed requests have neither. Handle them by status:

| Status | Meaning | What to do |
| --- | --- | --- |
| None | No response was received; `isNetworkError` is `true` | Offer a retry. After a payment call, use `recoverPayment()` instead of paying again |
| 400 | The input or cart isn't acceptable, such as an invalid buyer email, an ineligible discount, or an expired shipping rate | Show `error.message` and let the customer correct it |
| 401 | The publishable key isn't valid | Check your SDK configuration |
| 403 | The key isn't allowed for this website or feature | Check the key's allowed origins and features |
| 404 | The cart, order, or product isn't available; `isCapabilityLost` is `true` | For a cart, start a new one. For a product, show a not-found page |
| 409 | The cart, price, shipping quote, or payment changed or is still processing | Show the refreshed cart and ask the customer to try again |
| 500 and above | Zyno is temporarily unavailable | Offer a retry. After a payment call, use `recoverPayment()` |

Snapshots describe every 404 as an unavailable cart. When you load products or
orders, handle the rejected error instead of showing `lastError.message`.

Stripe.js reports card errors through its own result, not as a
`ZynoSalesError`. See [Stripe and order completion](./stripe).

## Next steps

- [State, recovery, and errors](./state-and-errors)
- [Customer accounts](./customer-auth)
