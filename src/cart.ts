import type { ZynoSalesClient } from './client';
import { toPublicError, type PublicError, ZynoSalesError } from './errors';
import type { ZynoSalesStorage } from './storage';
import { SerialQueue } from './queue';
import { parseCartReference, type AccountCartReference, type CartReference, type GuestCartReference } from './references';
import type { Cart, CartItemInput, CartResponse, CartServerAccess, CartSnapshot } from './types';

type CartMutationListener = () => void;
type CartLostListener = (reference: CartReference) => void;

/** Persistent, serialized cart state for one storefront instance. */
export class CartSession {
    private readonly listeners = new Set<(snapshot: CartSnapshot) => void>();
    private readonly client: ZynoSalesClient;
    private readonly storage: ZynoSalesStorage;
    private readonly automaticPromotions: boolean;
    private storageKey: string;
    private reference: CartReference | null = null;
    private cart: Cart | null = null;
    private busy = false;
    private lastError: PublicError | null = null;
    private readonly queue: SerialQueue;
    private mutationListener?: CartMutationListener;
    private lostListener?: CartLostListener;

    public constructor(options: { client: ZynoSalesClient; storage: ZynoSalesStorage; storageKey: string; queue?: SerialQueue; automaticPromotions?: boolean }) {
        this.client = options.client;
        this.storage = options.storage;
        this.automaticPromotions = options.automaticPromotions !== false;
        this.storageKey = options.storageKey;
        this.queue = options.queue ?? new SerialQueue();
        this.reference = this.readReference();
    }

    /** Returns the latest render-safe cart snapshot. */
    public getSnapshot(): CartSnapshot {
        return {
            cart: this.cart,
            hasCart: this.reference !== null,
            mode: this.reference?.mode ?? null,
            customerPolicy: this.reference?.mode === 'account'
                ? {
                    policyId: this.reference.scope.policyId,
                    policyRevision: this.reference.scope.policyRevision,
                    orderHistoryScope: this.reference.scope.orderHistoryScope
                }
                : null,
            isBusy: this.busy,
            lastError: this.lastError
        };
    }

    /** Subscribes to render-safe cart changes. Capability values are never included. */
    public subscribe(listener: (snapshot: CartSnapshot) => void): () => void {
        this.listeners.add(listener);
        listener(this.getSnapshot());
        return () => this.listeners.delete(listener);
    }

    /** Restores the persisted cart, clearing it when its capability is stale. */
    public restore(): Promise<CartSnapshot> {
        return this.enqueue(() => this.restoreInternal());
    }

    /** Reads the cart from Sales without creating a new cart. */
    public refresh(): Promise<CartSnapshot> {
        return this.restore();
    }

    /** Re-evaluates automatic prices. Review the returned cart before accepting payment. */
    public refreshPricing(): Promise<CartSnapshot> {
        return this.enqueue(async () => {
            if (!this.reference) return this.getSnapshot();
            if (!this.cart) await this.restoreInternal();
            if (!this.reference || !this.cart) return this.getSnapshot();
            const revision = this.cart.pricingRevision;
            if (revision === undefined) return this.restoreInternal();
            this.setBusy(true);
            try {
                const response = await this.client.refreshPricing(this.reference.cartId, this.reference.cartKey, { expectedPricingRevision: revision });
                this.accept(response);
                this.notifyMutation();
                return this.getSnapshot();
            } catch (error) {
                if (error instanceof ZynoSalesError && error.status === 409 && this.reference) {
                    try { await this.restoreInternal(); } catch { /* Preserve the original conflict. */ }
                }
                this.setError(error);
                throw error;
            } finally {
                this.setBusy(false);
            }
        });
    }

    /** Replaces all cart line inputs. An empty list abandons the open cart. */
    public setItems(items: CartItemInput[]): Promise<CartSnapshot> {
        return this.enqueue(async () => this.replaceItems(items));
    }

    /** Adds a product to the cart, merging the same product/notes combination when possible. */
    public add(item: CartItemInput): Promise<CartSnapshot> {
        return this.enqueue(async () => {
            if (this.reference && !this.cart) {
                await this.restoreInternal();
                if (!this.reference) throw new ZynoSalesError('Your saved cart is no longer available.', { status: 404, code: 'NO_ACTIVE_CART' });
            }
            const current = this.cart ? this.toItemInputs() : [];
            const existing = current.find(
                candidate => (!item.selectionId || candidate.selectionId === item.selectionId)
                    && candidate.productId === item.productId && (candidate.notes ?? null) === (item.notes ?? null)
                    && (!item.membership || (candidate.membership?.pricingTierId ?? null) === (item.membership.pricingTierId ?? null))
            );
            if (existing) {
                if (existing.membership || item.membership) {
                    current[current.indexOf(existing)] = { ...existing, ...item, membership: item.membership ?? existing.membership };
                } else existing.qty += item.qty;
            } else {
                current.push({ ...item });
            }
            return this.replaceItems(current);
        });
    }

    /** Updates an existing server cart item's quantity. A zero quantity removes it. */
    public setQuantity(input: { cartItemId: string; qty: number }): Promise<CartSnapshot> {
        return this.enqueue(async () => {
            const items = this.toItemInputs(input.cartItemId, input.qty);
            return this.replaceItems(items);
        });
    }

    /** Removes an existing server cart item. */
    public remove(input: { cartItemId: string }): Promise<CartSnapshot> {
        return this.setQuantity({ cartItemId: input.cartItemId, qty: 0 });
    }

    /** Abandons the current cart and removes its local capability. */
    public abandon(): Promise<void> {
        return this.enqueue(async () => {
            if (!this.reference) return;
            const reference = this.reference;
            this.setBusy(true);

            try {
                if (!this.cart) await this.restoreInternal();
                const revision = this.cart?.pricingRevision;
                if (revision === undefined) await this.client.abandonCart(reference.cartId, reference.cartKey);
                else await this.client.abandonCart(reference.cartId, reference.cartKey, revision);
                this.clearInternal();
                this.notifyMutation();
            } catch (error) {
                if (isCapabilityLost(error)) {
                    this.clearInternal();
                    this.notifyMutation();
                } else {
                    if (error instanceof ZynoSalesError && error.status === 409) {
                        try { await this.restoreInternal(); } catch { /* Preserve the original conflict. */ }
                    }
                    this.setError(error);
                    throw error;
                }
            } finally {
                this.setBusy(false);
            }
        });
    }

    /** Clears local cart state without issuing an API call. */
    public clear(): void {
        this.clearInternal();
    }

    /** @internal Clears this tab's cart but removes shared storage only if it still holds the same capability. */
    public clearIfCurrentReferenceUnchanged(): void {
        const reference = this.reference;
        if (!reference) return;
        let stored: CartReference | null = null;
        try {
            stored = parseCartReference(this.storage.getItem(this.storageKey));
        } catch {
            // If storage cannot be checked, leave any potentially newer cart reference intact.
        }
        this.reference = null;
        this.cart = null;
        this.lastError = null;
        if (stored && sameCartReference(stored, reference)) {
            try {
                this.storage.removeItem(this.storageKey);
            } catch {
                // The in-memory capability has already been dropped.
            }
        }
        this.emit();
    }

    /** Runs a same-origin server handoff with the current cart capability. */
    /**
     * Provides cart capability access for one trusted merchant-server call.
     * Treat the returned key as a secret and refresh the cart after server mutations.
     */
    public withServerAccess<T>(callback: (access: CartServerAccess) => Promise<T> | T): Promise<T> {
        const reference = this.requireReference();
        return Promise.resolve(callback({ cartId: reference.cartId, cartKey: reference.cartKey }));
    }

    /** @internal Accepts an authoritative cart response from another SDK layer. */
    public accept(response: CartResponse): void {
        const nextReference = referenceFromResponse(response, this.reference);
        this.reference = nextReference;
        this.persistReference(nextReference);
        this.cart = response.cart;
        this.lastError = null;
        this.emit();
    }

    /** @internal Returns current capabilities for generated Sales calls. */
    public requireReference(): CartReference {
        if (!this.reference) throw new ZynoSalesError('There is no active cart.', { code: 'NO_ACTIVE_CART' });
        return this.reference;
    }

    /** @internal Changes the storage key once the storefront identity is known. */
    public setStorageKey(storageKey: string): void {
        if (this.storageKey === storageKey) return;

        const oldStorageKey = this.storageKey;
        const oldReference = this.reference;
        this.storageKey = storageKey;
        const scopedReference = this.readReference();
        if (scopedReference) {
            this.reference = scopedReference;
            if (oldReference?.cartId !== scopedReference.cartId) this.cart = null;
        } else if (this.reference) {
            this.persistReference(this.reference);
        }
        this.storage.removeItem(oldStorageKey);
        this.emit();

        if (oldReference && scopedReference && oldReference.cartId !== scopedReference.cartId) {
            this.notifyMutation();
        }
    }

    /** @internal Adds a callback invoked after authoritative cart mutations. */
    public setMutationListener(listener: CartMutationListener): void {
        this.mutationListener = listener;
    }

    /** @internal Adds a callback invoked before a cart Sales no longer serves is cleared. A paid cart ends this way. */
    public setLostListener(listener: CartLostListener): void {
        this.lostListener = listener;
    }

    /** @internal Runs another SDK layer inside cart mutation serialization. */
    public runExclusive<T>(operation: () => Promise<T>): Promise<T> {
        return this.queue.run(operation);
    }

    private async replaceItems(items: CartItemInput[]): Promise<CartSnapshot> {
        if (items.some(item => !item.productId || item.qty < 1 || !Number.isFinite(item.qty))) {
            throw new ZynoSalesError('Each cart item must have a productId and a quantity of at least one.', { code: 'INVALID_CART_ITEM' });
        }

        if (items.length === 0) {
            await this.abandonInternal();
            return this.getSnapshot();
        }

        if (this.reference && !this.cart) {
            await this.restoreInternal();
            if (!this.reference) throw new ZynoSalesError('Your saved cart is no longer available.', { status: 404, code: 'NO_ACTIVE_CART' });
        }
        const revision = this.cart?.pricingRevision;
        const revisioned = this.reference ? revision !== undefined : this.automaticPromotions;
        const selections = revisioned ? items.map(item => ({ ...item, selectionId: item.selectionId ?? createSelectionId() })) : items;

        this.setBusy(true);
        try {
            const response = this.reference
                ? await this.client.replaceItems(this.reference.cartId, this.reference.cartKey, { items: selections, ...(revision === undefined ? {} : { expectedPricingRevision: revision }) })
                : await this.client.createCart({ items: selections, ...(revisioned ? { expectedPricingRevision: 0 } : {}) });
            this.accept(response);
            this.notifyMutation();
            if (revisioned && (response.cart.pricingRevision === undefined || response.cart.items.some(item => !item.selectionId))) {
                throw new ZynoSalesError('Sales did not acknowledge revision-aware cart pricing. Update the server or disable automaticPromotions.', { status: 422, code: 'INVALID_SALES_RESPONSE' });
            }
            return this.getSnapshot();
        } catch (error) {
            if (isCapabilityLost(error)) this.clearLostCart();
            else {
                if (error instanceof ZynoSalesError && error.status === 409 && this.reference) {
                    try { await this.restoreInternal(); } catch { /* Preserve the original conflict. */ }
                }
                this.setError(error);
            }
            throw error;
        } finally {
            this.setBusy(false);
        }
    }

    private async restoreInternal(): Promise<CartSnapshot> {
        if (!this.reference) return this.getSnapshot();
        this.setBusy(true);

        try {
            const response = await this.client.getCart(this.reference.cartId, this.reference.cartKey);
            this.accept(response);
            return this.getSnapshot();
        } catch (error) {
            if (isCapabilityLost(error)) {
                this.clearLostCart();
                return this.getSnapshot();
            }
            this.setError(error);
            throw error;
        } finally {
            this.setBusy(false);
        }
    }

    private clearLostCart(): void {
        if (this.reference) this.lostListener?.(this.reference);
        this.clearInternal();
    }

    private async abandonInternal(): Promise<void> {
        if (!this.reference) {
            this.clearInternal();
            return;
        }
        const reference = this.reference;
        this.setBusy(true);
        try {
            if (!this.cart) await this.restoreInternal();
            const revision = this.cart?.pricingRevision;
            if (revision === undefined) await this.client.abandonCart(reference.cartId, reference.cartKey);
            else await this.client.abandonCart(reference.cartId, reference.cartKey, revision);
            this.clearInternal();
            this.notifyMutation();
        } catch (error) {
            if (isCapabilityLost(error)) {
                this.clearInternal();
                this.notifyMutation();
            } else {
                if (error instanceof ZynoSalesError && error.status === 409) {
                    try { await this.restoreInternal(); } catch { /* Preserve the original conflict. */ }
                }
                this.setError(error);
                throw error;
            }
        } finally {
            this.setBusy(false);
        }
    }

    private toItemInputs(targetId?: string, targetQuantity?: number): CartItemInput[] {
        if (!this.cart) throw new ZynoSalesError('Load the cart before changing an individual cart item.', { code: 'CART_NOT_LOADED' });

        return this.cart.items.flatMap(item => {
            const quantity = item.id === targetId ? targetQuantity : item.qty;
            if (!quantity || quantity < 1) return [];
            return [{ productId: item.product.id, qty: quantity, notes: item.notes, ...(item.selectionId ? { selectionId: item.selectionId } : {}),
                ...(item.membership ? { membership: { pricingTierId: item.membership.pricingTierId } } : {}) }];
        });
    }

    private enqueue<T>(operation: () => Promise<T>): Promise<T> {
        return this.queue.run(operation);
    }

    private readReference(): CartReference | null {
        const raw = this.storage.getItem(this.storageKey);
        const reference = parseCartReference(raw);
        if (reference && raw !== JSON.stringify(reference)) this.persistReference(reference);
        return reference;
    }

    private persistReference(reference: CartReference): void {
        this.storage.setItem(this.storageKey, JSON.stringify(reference));
    }

    private clearInternal(): void {
        this.reference = null;
        this.cart = null;
        this.lastError = null;
        this.storage.removeItem(this.storageKey);
        this.emit();
    }

    private setBusy(busy: boolean): void {
        this.busy = busy;
        this.emit();
    }

    private setError(error: unknown): void {
        this.lastError = toPublicError(error);
        this.emit();
    }

    private notifyMutation(): void {
        this.mutationListener?.();
    }

    private emit(): void {
        const snapshot = this.getSnapshot();
        for (const listener of this.listeners) listener(snapshot);
    }
}

function referenceFromResponse(response: CartResponse, existing: CartReference | null): CartReference {
    const cartKey = response.cartKey ?? existing?.cartKey;
    if (!cartKey) throw new ZynoSalesError('Sales did not return the cart capability required to continue checkout.', { code: 'INVALID_SALES_RESPONSE' });

    const customer = response.cart.customer;
    if (customer.bound) {
        if (!customer.policyId || customer.policyRevision === null || !customer.orderHistoryScope) {
            throw new ZynoSalesError('Sales returned incomplete account checkout state.', { code: 'INVALID_SALES_RESPONSE' });
        }
        const accountReference: AccountCartReference = {
            version: 2,
            mode: 'account',
            cartId: response.cartId,
            cartKey,
            scope: {
                policyId: customer.policyId,
                policyRevision: customer.policyRevision,
                orderHistoryScope: customer.orderHistoryScope
            }
        };
        if (existing?.mode === 'account' && (
            existing.scope.policyId !== accountReference.scope.policyId
            || existing.scope.policyRevision !== accountReference.scope.policyRevision
            || existing.scope.orderHistoryScope !== accountReference.scope.orderHistoryScope
        )) {
            throw new ZynoSalesError('The account cart policy changed. Resume it with its original customer session.', {
                status: 409,
                code: 'AUTH_POLICY_MISMATCH'
            });
        }
        return accountReference;
    }

    if (existing?.mode === 'account') throw new ZynoSalesError('Sales no longer reports the saved account binding.', { code: 'INVALID_SALES_RESPONSE' });
    const orderKey = response.orderKey ?? (existing?.mode === 'guest' ? existing.orderKey : undefined);
    if (!orderKey) throw new ZynoSalesError('Sales did not return the order capability required to continue guest checkout.', { code: 'INVALID_SALES_RESPONSE' });
    const guestReference: GuestCartReference = { version: 1, mode: 'guest', cartId: response.cartId, cartKey, orderKey };
    return guestReference;
}

function isCapabilityLost(error: unknown): boolean {
    return error instanceof ZynoSalesError && error.isCapabilityLost;
}

function sameCartReference(left: CartReference, right: CartReference): boolean {
    if (left.mode !== right.mode || left.cartId !== right.cartId || left.cartKey !== right.cartKey) return false;
    if (left.mode === 'guest' && right.mode === 'guest') return left.orderKey === right.orderKey;
    return left.mode === 'account' && right.mode === 'account'
        && left.scope.policyId === right.scope.policyId
        && left.scope.policyRevision === right.scope.policyRevision
        && left.scope.orderHistoryScope === right.scope.orderHistoryScope;
}

function createSelectionId(): string {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    throw new ZynoSalesError('The current runtime does not support crypto.randomUUID().', { code: 'UNSUPPORTED_RUNTIME' });
}
