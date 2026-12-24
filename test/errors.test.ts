import { readFileSync, readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { KNOWN_ERROR_CODES, ZynoSalesError, toPublicError, toZynoSalesError } from '../src/errors';

describe('Sales error codes', () => {
    it('preserves stable business codes for UI flow selection', () => {
        const error = toZynoSalesError({ code: 'REAUTHENTICATION_REQUIRED', message: 'Sign in again.' }, 401);

        expect(error.code).toBe('REAUTHENTICATION_REQUIRED');
        expect(toPublicError(error)).toMatchObject({
            kind: 'api', status: 401, code: 'REAUTHENTICATION_REQUIRED', message: 'Sign in again.'
        });
    });

    it.each([
        ['INVALID_OR_EXPIRED_CODE', 400],
        ['PASSWORD_POLICY_VIOLATION', 400],
        ['CUSTOMER_AUTH_UNAVAILABLE', 503]
    ])('reads %s from the Sales error body and never shows it as the message', (code, status) => {
        const error = toZynoSalesError({ error: code }, status);

        expect(error).toMatchObject({ code, status, isNetworkError: false });
        expect(error.message).not.toContain(code);
        expect(toPublicError(error)).toEqual({ kind: 'api', code, status, message: error.message });
    });

    it('passes through codes added to Sales later without showing them', () => {
        const error = toZynoSalesError({ error: 'SOME_FUTURE_CODE' }, 400);

        expect(error.code).toBe('SOME_FUTURE_CODE');
        expect(error.message).toBe('The request could not be completed.');
    });

    it('keeps readable Sales messages and leaves their code unset', () => {
        const error = toZynoSalesError({ error: 'buyer email is invalid' }, 400);

        expect(error.message).toBe('buyer email is invalid');
        expect(error.code).toBeUndefined();
    });

    it('separates incorrect SDK calls from transport failures', () => {
        expect(toPublicError(new ZynoSalesError('There is no active cart.', { code: 'NO_ACTIVE_CART' }))).toEqual({
            kind: 'api', code: 'NO_ACTIVE_CART', status: undefined, message: 'There is no active cart.'
        });
        expect(toPublicError(new TypeError('Failed to fetch')).kind).toBe('network');
        expect(toPublicError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })).kind).toBe('network');
    });

    it('continues to treat only 404 as a lost capability', () => {
        expect(toZynoSalesError({ code: 'REAUTHENTICATION_REQUIRED' }, 401).isCapabilityLost).toBe(false);
        expect(toZynoSalesError({}, 404).isCapabilityLost).toBe(true);
    });

    it('documents every known code', () => {
        const guide = readFileSync(new URL('../docs/guide/error-codes.md', import.meta.url), 'utf8');
        expect(KNOWN_ERROR_CODES.filter(code => !guide.includes(`| \`${code}\` |`))).toEqual([]);
    });

    it('lists every guide page in the agent documentation index', () => {
        const index = readFileSync(new URL('../docs/public/llms.txt', import.meta.url), 'utf8');
        const pages = readdirSync(new URL('../docs/guide/', import.meta.url)).filter(name => name.endsWith('.md'));
        expect(pages.filter(name => !index.includes(`/docs/guide/${name})`))).toEqual([]);
    });

    it('documents every public customer method', () => {
        const guide = readFileSync(new URL('../docs/guide/customer-auth.md', import.meta.url), 'utf8');
        const reference = guide.slice(guide.indexOf('### Method reference'));
        const source = readFileSync(new URL('../src/customer.ts', import.meta.url), 'utf8');
        const methods = [...source.matchAll(/^    public (?:async )?(\w+)\(/gm)].map(match => match[1]!)
            .filter(name => !['constructor', 'getSnapshot', 'subscribe', 'setStorageKey'].includes(name));
        expect(methods.length).toBeGreaterThan(20);
        expect(methods.filter(name => !reference.includes(`\`${name}(`))).toEqual([]);
    });
});
