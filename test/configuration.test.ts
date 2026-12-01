import { describe, expect, it } from 'vitest';

import { resolveApiBase, storageNamespace } from '../src/configuration';
import { stripeConfiguration } from '../src/storefront';
import type { StorefrontConfig } from '../src/types';

describe('endpoint and Stripe configuration', () => {
    it('uses production by default and supports alpha without a URL override', () => {
        expect(resolveApiBase()).toBe('https://api.zyno.app/sales');
        expect(resolveApiBase('alpha')).toBe('https://api-alpha.zyno.dev/sales');
    });

    it('keeps the pre-gateway storage namespace for the built-in bases', () => {
        expect(storageNamespace(resolveApiBase(), 'tenant-1')).toBe(storageNamespace('https://sales.api.zyno.app', 'tenant-1'));
        expect(storageNamespace(resolveApiBase('alpha'), 'tenant-1')).toBe(storageNamespace('https://sales.api-alpha.zyno.dev', 'tenant-1'));
        expect(storageNamespace('http://localhost:3000', 'tenant-1')).toBe('zynosales:ecommerce:http%3A%2F%2Flocalhost%3A3000:tenant-1');
    });

    it('allows an explicit localhost override for development', () => {
        expect(resolveApiBase('production', 'http://localhost:39875/')).toBe('http://localhost:39875');
    });

    it('includes Stripe connected account only when Sales provides it', () => {
        const config: StorefrontConfig = {
            tenantId: 'tenant-1',
            currency: 'usd',
            payments: {
                cardEnabled: true,
                stripeEnvironment: 'live',
                stripePublishableKey: 'pk_test_123',
                stripeConnectedAccountId: 'acct_123'
            },
            capabilities: { addressVerification: true, shipping: true, discountCodes: true, pinnedBuyer: true },
            customerAuth: {
                enabled: false,
                policyId: null,
                policyRevision: null,
                options: null,
                passwordRequirements: { minimumLength: 10, maximumLength: 128, minimumCharacterClasses: 3 },
                orderHistoryScope: 'ecomm',
                orderHistoryConfigRevision: 1
            }
        };

        expect(stripeConfiguration(config)).toEqual({ publishableKey: 'pk_test_123', stripeAccount: 'acct_123' });
        expect(stripeConfiguration({
            ...config,
            payments: { ...config.payments, stripeConnectedAccountId: null }
        })).toEqual({ publishableKey: 'pk_test_123' });
    });
});
