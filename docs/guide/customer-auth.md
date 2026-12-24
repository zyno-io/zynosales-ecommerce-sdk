# Customer accounts

Let customers sign in, see their orders, and check out with their account using
`storefront.customer`. You build the forms and choose which sign-in options to
show. The SDK handles the requests and saved sign-in state. This works on a
static HTML site with your publishable key; you don't need your own server.

## Choose your sign-in options

Enable the options you want to offer when you create the storefront. These must
also be enabled in your storefront's Zyno settings.

```ts
import { createZynoSales } from '@zyno-io/zynosales-ecommerce-sdk';

const storefront = createZynoSales({
    publishableKey: 'zs_pk_...',
    customer: {
        options: {
            passwordLogin: true,
            otpLogin: true,
            createAccount: true,
            createPassword: true,
            changePasswordWithCurrent: true,
            setPasswordWithoutCurrent: true,
            passwordRecovery: true
        }
    }
});
```

Choose all seven options explicitly. The selection stays fixed while a customer
is signing in or using their account. If you need a different selection, sign
out with `customer.logout()` and start a new session with `customer.initialize()`.

## Welcome returning customers

Customer sign-in uses `localStorage` by default, so closing a tab doesn't erase
it. On each page, call `restore()` before showing account details. It checks the
saved session with Zyno and returns the customer's current sign-in state.

```ts
import { ZynoSalesError } from '@zyno-io/zynosales-ecommerce-sdk';

async function startCustomerSession() {
    const { customer, cart } = storefront;

    try {
        await customer.restore();
    } catch (error) {
        // A rejected session is already cleared. Anything else, such as being offline, can be retried.
        if (customer.getSnapshot().state !== 'expired') throw error;
    }

    const { state } = customer.getSnapshot();
    if (state !== 'uninitialized' && state !== 'expired') return;

    if (cart.getSnapshot().mode === 'account') {
        try {
            await customer.resumeCart();
            return;
        } catch (error) {
            const cannotResume = error instanceof ZynoSalesError
                && [401, 403, 404, 409].includes(error.status ?? 0);
            if (!cannotResume) throw error;
            await customer.logout(); // Removes the account cart from this browser.
        }
    }
    await customer.initialize();
}

await startCustomerSession();
// Use the snapshot's state to show sign-in or account features.
```

An account cart can be resumed for 24 hours after it's first attached. After
that, the customer needs a new cart, which is why the example starts fresh when
`resumeCart()` is rejected.

A customer can return in another tab or reopen the browser while their session
is still valid. Sessions currently expire after 30 minutes without activity or
12 hours after sign-in, whichever comes first. Account calls count as activity;
saving a session doesn't. Zyno also checks whether the session has been signed out or
revoked. You don't need an extra cookie to track validity.

For a storefront that should remember sign-in only in the current tab, pass
`customerStorage: window.sessionStorage` when creating the SDK. A custom
`ZynoSalesStorage` adapter is also supported. If browser storage is unavailable,
the SDK keeps sign-in in memory; `getSnapshot().persistence` reports `'memory'`,
and reloading the page requires signing in again.

Password-reset and invitation links use a separate, short-lived session stored
only in the current tab. They do not become a saved customer login. If
`restore()` returns `state: 'restricted'`, keep that account step open rather
than starting sign-in or resuming a cart.

## Sign in with a password

Once a session has been initialized, submit your sign-in form with:

```ts
await storefront.customer.passwordLogin({ email, password });
```

The SDK updates the customer snapshot when sign-in succeeds. Use
`customer.subscribe(...)` to update your account menu or checkout buttons.

## Sign in with an email code

Request a code when the customer submits their email, then verify the code they
enter:

```ts
const challenge = await storefront.customer.requestOtp(email);
// Keep challenge.challengeId for the code-entry form.

await storefront.customer.verifyOtp({
    challengeId: challenge.challengeId,
    code
});
```

Email-code sign-in gives the customer the same account access as password
sign-in. Codes expire after ten minutes and can be used once. Wait at least
60 seconds before requesting another; only the latest code works. Use a message
such as “If this email can sign in, we'll send you a code.”

## Create an account

Start by verifying the customer's email:

```ts
const registration = await storefront.customer.requestRegistration(email);
```

When they enter the code, submit it with their name and password:

```ts
await storefront.customer.completeRegistration({
    challengeId: registration.challengeId,
    code,
    name,
    password // Leave this out for an account that uses email codes only.
});
```

The password is optional only when `otpLogin` is on, and you can send one only
when both `createPassword` and `passwordLogin` are on. Otherwise the call raises
`AUTH_OPTION_DISABLED`.

If the password is rejected, let the customer choose another and call
`completeRegistration()` again with the same `challengeId` and `code`. The SDK
remembers the verified code for this page, and it stays valid for five minutes.
If you then get `INVALID_OR_EXPIRED_CODE`, request a new code.

The customer is signed in after registration succeeds. If Zyno can safely match
an existing contact, the account can include that contact's earlier orders.
Addresses shared by multiple contacts need help from the merchant before an
account can be created.

## Help customers reset a password

Send a recovery email from your “Forgot password?” form:

```ts
await storefront.customer.requestPasswordReset(email);
```

Show the same confirmation whether or not an account exists: “If we can reset
this account, we'll email you a link.” Requesting a link doesn't change the
password or sign the customer out.

Every account email link opens the return URL from your storefront's Zyno
settings with a fragment like `#token=…&purpose=password-reset`. Read both values
and remove the fragment before loading analytics or other third-party scripts:

```ts
const link = new URLSearchParams(location.hash.slice(1));
const token = link.get('token');
const purpose = link.get('purpose');
history.replaceState(null, '', location.pathname + location.search);
```

Use `purpose` to choose the step. Sending a token to the wrong method fails with
`INVALID_OR_EXPIRED_CODE`.

| `purpose` | Email link | Start | Finish |
| --- | --- | --- | --- |
| `password-reset` | Password reset | `exchangePasswordReset(token)` | `completePasswordReset(newPassword)` |
| `enroll-contact` | Account invitation | `exchangeEnrollment(token)` | `completeInvitation({ password })` |
| `verify-login-email` | Confirm a new login email | `exchangeLoginEmail(token)` | `completeLoginEmail()` |

Exchange the token only when the customer chooses to continue, because some email
scanners open links. For a password reset:

```ts
if (token && purpose === 'password-reset') {
    await storefront.customer.exchangePasswordReset(token);
}
```

If the link is rejected, the current session stays as it was. To offer a new
link, make sure a session is ready: if the state is `uninitialized` or
`expired`, call `customer.initialize()` before `requestPasswordReset(email)`.
Invitations and login-email links can only be sent again by the merchant.

Then submit their new password:

```ts
await storefront.customer.completePasswordReset(newPassword);
```

After the password changes, call `customer.initialize()` and show the normal
sign-in form again. Reset links
expire after 30 minutes and can be used once; after opening the recovery step,
the customer has five minutes to finish.

Invitations and login-email links work the same way. An invitation's password
follows the same rules as [registration](#create-an-account). Completing either
one doesn't sign the customer in. Call `customer.initialize()`, then show sign-in.

## Change a password while signed in

If the customer knows their current password:

```ts
await storefront.customer.replacePassword({ currentPassword, newPassword });
```

You can also offer an email code so they don't need the current password:

```ts
const challenge = await storefront.customer.requestPasswordProof();
await storefront.customer.verifyPasswordProof({
    challengeId: challenge.challengeId,
    code
});
await storefront.customer.replacePassword({ newPassword });
```

This second option must be enabled for the session. A recent email-code sign-in
also allows it for five minutes. Any password change signs the customer out, so
call `customer.initialize()` and ask them to sign in again.

## Check out with an account

After sign-in, attach the current cart when the customer chooses to use their
account:

```ts
await storefront.customer.bindCart();
```

Then use the usual [checkout](./checkout) and [payment](./stripe) methods. The
cart keeps its contents, and signing in again to the same account doesn't
restart a payment already in progress. Once attached, that cart belongs to the
account; switching accounts requires a new cart.

If checkout was interrupted, restore customer sign-in first, then check the
payment result, then restore the cart:

```ts
async function continueCheckout() {
    try {
        const order = await storefront.checkout.recoverPayment();
        if (order) showReceipt(order);
    } catch (error) {
        if (!(error instanceof ZynoSalesError)) throw error;
        if (error.code === 'CUSTOMER_SESSION_REQUIRED') {
            showSignIn(); // Call continueCheckout() again after sign-in.
            return;
        }
        if (error.code !== 'NO_ACTIVE_CART') throw error; // NO_ACTIVE_CART: nothing to recover.
    }

    try {
        await storefront.cart.restore();
    } catch (error) {
        const newSignIn = error instanceof ZynoSalesError && error.status === 401
            && storefront.customer.getSnapshot().state === 'authenticated';
        if (!newSignIn) throw error;
        await storefront.customer.bindCart(); // Reconnects the cart to the new sign-in.
    }
}

await storefront.getConfig();
try {
    await startCustomerSession();
} catch (error) {
    showAccountsUnavailable(error); // Guest checkout still works.
}
await continueCheckout();
```

A new sign-in, such as after a password change, can't open an account cart until
`bindCart()` reconnects it. The cart's contents and any payment stay as they
were.

If sign-in has expired, `startCustomerSession()` calls `resumeCart()`. Show your
sign-in form, then call `continueCheckout()` once the customer signs in. This
lets the original customer finish that checkout.

A resumed session covers only that cart, and its state stays `cart-resume` even
after the order completes. To open the full account or order history, finish the
order, then call `customer.logout()` and `customer.initialize()` and show
sign-in. `logout()` also removes the account cart from this browser, so warn the
customer if checkout isn't finished.

Use the same cart-resume flow if a different session for the same account cannot
read a cart with a payment in progress. Recover or cancel the original payment
through the resumed session. Once that payment settles, you can bind a regular
session to the cart.

## Show order history

```ts
const orders = await storefront.customer.getOrders({ limit: 20 });
const firstOrder = orders.items[0];

if (firstOrder) {
    const order = await storefront.customer.getOrder(firstOrder.id);
    // Render the order details and status in your UI.
}
```

Zyno returns orders belonging to the signed-in customer's account. Your
storefront settings decide whether the list includes online orders only or
orders from all sales channels. Use `orders.nextCursor` in the next `getOrders()`
call to load another page.

## Handle account errors

Failed account calls reject with a `ZynoSalesError` whose `code` tells you what
to show, such as `INVALID_OR_EXPIRED_CODE` or `PASSWORD_POLICY_VIOLATION`. See
[error codes](./error-codes#customer-account-codes) for the full list and an
example form handler.

To help customers choose an accepted password the first time, show the rules
from `(await storefront.getConfig()).customerAuth.passwordRequirements`.

When Zyno rejects the session in an account call, the SDK clears the saved
sign-in and reports `state: 'expired'`. If `cart.getSnapshot().mode` is still
`'account'`, offer `resumeCart()` along with a way to start a new cart. See
[account carts](./error-codes#account-carts).

## Sign out

```ts
await storefront.customer.logout();
```

Sign-out clears saved sign-in and asks Zyno to revoke the session. Other open
tabs stop using that saved sign-in too. A cart attached to the account is removed
from the active checkout, so the next customer starts with a new cart. A
completed account order is removed from the checkout snapshot too. The SDK
keeps a small payment-status reference for an interrupted account payment; it
can be checked explicitly after the original customer signs in again.

To show sign-in again on the same page, call `customer.initialize()` first. If
the revoke request fails, `logout()` rejects, but this browser is already signed
out.

## Connect your UI

`customer.getSnapshot()` and `customer.subscribe(...)` give you the current
state, available actions, expiry, and any error to display. Passwords, email
codes, session tokens, names, and addresses are never included in those
snapshots.

### Customer states

| `state` | Meaning | What to do next |
| --- | --- | --- |
| `uninitialized` | No saved session was found, or `restore()` hasn't run | Call `restore()`, then `initialize()` if it's still `uninitialized` |
| `anonymous` | A session is ready, but nobody is signed in | Show sign-in or registration |
| `authenticated` | The customer is signed in | Show account features |
| `cart-resume` | The session covers one account cart. It may still need sign-in | If `availableActions` includes `bindCart`, continue checkout. Otherwise show sign-in |
| `restricted` | A password reset, invitation, or login-email link is in progress | Show that step's form |
| `expired` | The session ended through sign-out, expiry, a password change, or another tab | Call `initialize()`, or `resumeCart()` for an account cart |

`availableActions` lists what the current session allows. Use it to decide which
buttons to show. Two values aren't
method names: `changePasswordWithCurrent` and `setPasswordWithoutCurrent` both
mean `replacePassword()`, with and without `currentPassword`.

### Method reference

Every method rejects with a `ZynoSalesError` on failure and updates `lastError`.
This table lists the codes specific to each one. Any call that reaches Zyno can
also fail with `AUTH_RATE_LIMITED`, `CUSTOMER_AUTH_UNAVAILABLE`,
`AUTH_OPTION_DISABLED` when that feature is off, a
[session code](./error-codes#session-and-storefront-settings), or a network
error.

| Method | Needs state | Returns | Codes to handle |
| --- | --- | --- | --- |
| `restore()` | Any | Snapshot | `REAUTHENTICATION_REQUIRED`, `AUTH_POLICY_MISMATCH` |
| `initialize()` | No valid saved session | Snapshot | `INVALID_CUSTOMER_OPTIONS`, `CUSTOMER_SESSION_EXISTS`, `AUTH_OPTION_DISABLED` |
| `passwordLogin({ email, password })` | `anonymous`, `cart-resume` | Snapshot | `INVALID_CREDENTIALS`, or `INVALID_OR_EXPIRED_CODE` for a malformed email |
| `requestOtp(email)` | `anonymous`, `cart-resume` | `{ challengeId, … }` | `INVALID_OR_EXPIRED_CODE` for a malformed email |
| `verifyOtp({ challengeId, code })` | `anonymous`, `cart-resume` | Snapshot | `INVALID_OR_EXPIRED_CODE` |
| `requestRegistration(email)` | `anonymous` | `{ challengeId, … }` | `INVALID_OR_EXPIRED_CODE` for a malformed email |
| `completeRegistration({ challengeId, code, name, password? })` | `anonymous` | Snapshot | `NAME_REQUIRED`, `INVALID_OR_EXPIRED_CODE`, `ENROLLMENT_SUPPORT_REQUIRED`, `AUTH_OPTION_DISABLED`, password codes |
| `requestPasswordReset(email)` | `anonymous`, `authenticated` | `{ accepted: true }` | `INVALID_OR_EXPIRED_CODE` for a malformed email |
| `exchangePasswordReset(token)` | Any | Snapshot | `INVALID_OR_EXPIRED_CODE` |
| `completePasswordReset(newPassword)` | `restricted` | Snapshot | `INVALID_OR_EXPIRED_CODE`, password codes |
| `exchangeEnrollment(token)`, `exchangeLoginEmail(token)` | Any | Snapshot | `INVALID_OR_EXPIRED_CODE` |
| `completeInvitation({ password? })` | `restricted` | Snapshot | `INVALID_OR_EXPIRED_CODE`, `AUTH_OPTION_DISABLED`, password codes |
| `completeLoginEmail()` | `restricted` | Snapshot | `INVALID_OR_EXPIRED_CODE` |
| `requestPasswordProof()` | `authenticated` | `{ challengeId, … }` | `CUSTOMER_SESSION_REQUIRED` |
| `verifyPasswordProof({ challengeId, code })` | `authenticated` | Nothing | `INVALID_OR_EXPIRED_CODE` |
| `replacePassword({ newPassword, currentPassword? })` | `authenticated` | Snapshot | `INVALID_CREDENTIALS`, `INVALID_OR_EXPIRED_CODE`, password codes |
| `bindCart()` | `authenticated`, or `cart-resume` after sign-in | Nothing | `NO_ACTIVE_CART`, `CUSTOMER_SESSION_REQUIRED`, status `409` when the cart changed or was attached with different sign-in settings, status `404` when it belongs to another customer |
| `resumeCart()` | Any, with an account cart | Snapshot | `NO_ACTIVE_CART`, `INVALID_CUSTOMER_SESSION_STATE`, status `404` or a session code when the cart can't be resumed |
| `getProfile()` | `authenticated` | [Profile](#showing-the-customer-s-name-email-and-addresses) | `CUSTOMER_SESSION_REQUIRED`, `INVALID_CUSTOMER_SESSION_STATE` |
| `getOrders({ cursor?, limit? })` | `authenticated` | `{ items, nextCursor }` | `CUSTOMER_SESSION_REQUIRED`, `INVALID_CUSTOMER_SESSION_STATE` |
| `getOrder(orderId)` | `authenticated`, or `cart-resume` after sign-in | Order | `CUSTOMER_SESSION_REQUIRED`, status `404` when the order isn't theirs |
| `logout()` | Any | Snapshot | Network errors; the browser is still signed out |

A method called in the wrong state raises `CUSTOMER_SESSION_REQUIRED` or
`INVALID_CUSTOMER_SESSION_STATE` without contacting Zyno and leaves the session
as it was. If the saved session has run out, it raises
`REAUTHENTICATION_REQUIRED` and the state becomes `expired`. “Password codes” are
`PASSWORD_POLICY_VIOLATION`, `PASSWORD_COMPROMISED`, and
`PASSWORD_CHECK_UNAVAILABLE`.

### Showing the customer's name, email, and addresses

Load the customer's details after they sign in, and again after `restore()`:

```ts
if (storefront.customer.getSnapshot().state === 'authenticated') {
    const profile = await storefront.customer.getProfile();
    showAccount(profile.displayName ?? profile.email, profile.email);
    showSavedAddresses(profile.addresses);
}
```

| Field | Type | What it contains |
| --- | --- | --- |
| `displayName`, `firstName`, `lastName` | `string \| null` | The customer's name |
| `email` | `string` | The verified email the customer signs in with |
| `emails` | Array | Every confirmed email |
| `addresses` | Array | Every confirmed postal address |

Each entry in `emails` has:

| Field | Type | What it contains |
| --- | --- | --- |
| `id` | `string` | Identifies this email. It can change when the email is edited |
| `email` | `string` | The email address |
| `type` | `'home' \| 'work' \| null` | Its label |
| `primary` | `boolean` | Whether it's the customer's main email |
| `login` | `boolean` | Whether the customer signs in with it |

Each entry in `addresses` has:

| Field | Type | What it contains |
| --- | --- | --- |
| `id` | `string` | Identifies this address. It can change when the address is edited |
| `type` | `'home' \| 'work' \| null` | Its label |
| `typeCustom` | `string \| null` | A custom label, when there is one |
| `street1`, `street2`, `city`, `state`, `zip` | `string \| null` | The address |
| `country` | `string \| null` | Two-letter country code |
| `primary` | `boolean` | Whether it's the customer's main address |

The types are exported as `ISalesEcommCustomerProfileResponse`,
`ISalesEcommCustomerProfileEmail`, and `ISalesEcommCustomerProfileAddress`.

**Only confirmed details are returned.** Unconfirmed emails and addresses are
never included, and neither are addresses checked only by a card payment. An
address the customer just entered at checkout usually won't appear. Either list
can be missing a `primary` entry, and `addresses` can be empty. Saved addresses
can have empty fields, so check them before using one for shipping.

The profile is read-only. The SDK has no method for changing a customer's name,
emails, or addresses.

`getProfile()` needs a full sign-in. After `resumeCart()`, the session covers
only that cart, so `getProfile()` raises `INVALID_CUSTOMER_SESSION_STATE`. To
show their details, finish the order, then
[start a regular session](#check-out-with-an-account).

If `getProfile()` fails, keep the rest of the page working:

```ts
try {
    showProfile(await storefront.customer.getProfile());
} catch (error) {
    clearProfile();
    if (storefront.customer.getSnapshot().state === 'expired') showSignIn();
    else showProfileUnavailable();
}
```

If another tab signs out while the profile or orders are loading, the call
rejects with `REAUTHENTICATION_REQUIRED` instead of returning the previous
customer's details.

The profile is never added to snapshots or browser storage. Keep it in page
state, don't log it or put it in URLs, and clear it when the customer signs out
or the session expires.

Pass passwords and codes straight from your forms to the SDK, then clear the
fields. Keep them out of logs, analytics, and URLs. Serve your storefront over
HTTPS and keep third-party scripts to the ones you need: scripts on the page
can access browser storage. Use a content security policy and render customer
input as text rather than HTML.
