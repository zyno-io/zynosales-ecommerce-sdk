/** @hidden */
export const SALES_API_BASES = {
    production: 'https://api.zyno.app/sales',
    alpha: 'https://api-alpha.zyno.dev/sales'
} as const;

/** @hidden */
export type ZynoSalesEnvironment = keyof typeof SALES_API_BASES;

/** @hidden */
export function resolveApiBase(environment: ZynoSalesEnvironment = 'production', apiBase?: string): string {
    const candidate = apiBase ?? SALES_API_BASES[environment];
    const parsed = new URL(candidate);
    const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

    if (parsed.protocol !== 'https:' && !isLocalHttp) {
        throw new Error('ZynoSales apiBase must use HTTPS, except for localhost development.');
    }

    return parsed.toString().replace(/\/$/, '');
}

/**
 * The built-in API bases moved behind the ZynoSuite API gateway in 0.4.1. Browser storage keeps the earlier bases as its
 * identity so carts and customer sign-ins saved by 0.4.0 and older survive the upgrade.
 *
 * @hidden
 */
const STORAGE_API_BASES: Readonly<Record<string, string>> = {
    'https://api.zyno.app/sales': 'https://sales.api.zyno.app',
    'https://api-alpha.zyno.dev/sales': 'https://sales.api-alpha.zyno.dev'
};

/** @hidden */
export function storageApiBase(apiBase: string): string {
    return STORAGE_API_BASES[apiBase] ?? apiBase;
}

/** Produces a storage-safe namespace that cannot collide across API bases or storefronts. */
export function storageNamespace(apiBase: string, tenantId?: string): string {
    const encodedBase = encodeURIComponent(storageApiBase(apiBase));
    const encodedTenant = tenantId ? encodeURIComponent(tenantId) : 'unresolved';
    return `zynosales:ecommerce:${encodedBase}:${encodedTenant}`;
}
