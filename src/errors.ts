/** Codes Sales returns to the storefront, with the display-safe message the SDK uses for each. */
const SALES_ERROR_MESSAGES = {
    INVALID_CREDENTIALS: 'Those sign-in details are incorrect.',
    INVALID_OR_EXPIRED_CODE: 'That request is invalid or has expired. Check your details and try again.',
    REAUTHENTICATION_REQUIRED: 'Sign in to continue.',
    AUTH_OPTION_DISABLED: 'That account option is not available.',
    AUTH_POLICY_MISMATCH: 'Your sign-in is no longer valid for this store. Sign in again.',
    STOREFRONT_CONFIG_CHANGED: 'This store was updated. Sign in again.',
    INVALID_CUSTOMER_SESSION_CONTEXT: 'This sign-in cannot be used here. Sign in again.',
    ENROLLMENT_SUPPORT_REQUIRED: 'We could not create this account. Contact the store for help.',
    PASSWORD_POLICY_VIOLATION: 'That password does not meet the requirements.',
    PASSWORD_COMPROMISED: 'That password has appeared in a data breach. Choose a different one.',
    PASSWORD_CHECK_UNAVAILABLE: 'We could not check that password. Please try again.',
    AUTH_RATE_LIMITED: 'Too many attempts. Please wait and try again.',
    CUSTOMER_AUTH_UNAVAILABLE: 'Customer accounts are temporarily unavailable. Please try again.'
} as const;

/** Codes the SDK raises itself, without a Sales response. */
const SDK_ERROR_CODES = [
    'CART_NOT_LOADED',
    'CART_PRICING_CHANGED',
    'CUSTOMER_SESSION_EXISTS',
    'CUSTOMER_SESSION_REQUIRED',
    'INVALID_CART_ITEM',
    'INVALID_CUSTOMER_OPTIONS',
    'INVALID_CUSTOMER_SESSION_STATE',
    'INVALID_SALES_RESPONSE',
    'NAME_REQUIRED',
    'NO_ACTIVE_CART',
    'NO_COMPLETED_ORDER',
    'PAYMENT_RECOVERY_REQUIRED',
    'UNSUPPORTED_RUNTIME'
] as const;

/**
 * Every error code known to this SDK version. Sales can add codes, so keep a default branch when switching on one.
 * The error code guide explains when each occurs and how to handle it.
 */
export type ZynoSalesErrorCode = keyof typeof SALES_ERROR_MESSAGES | (typeof SDK_ERROR_CODES)[number];

/** @internal Every known code, used to keep the authored guide complete. */
export const KNOWN_ERROR_CODES: readonly ZynoSalesErrorCode[] = [
    ...(Object.keys(SALES_ERROR_MESSAGES) as Array<keyof typeof SALES_ERROR_MESSAGES>),
    ...SDK_ERROR_CODES
];

/** A browser-safe error returned by the ZynoSales SDK. */
export class ZynoSalesError extends Error {
    /** HTTP status when a response was received. */
    public readonly status?: number;

    /** Whether the stored cart or order capability can no longer be used. */
    public readonly isCapabilityLost: boolean;

    /** Stable error code. Many cart and checkout rejections have only a status and message. */
    public readonly code?: ZynoSalesErrorCode | (string & {});

    /** Whether no response was received, which is likely a transient transport failure. */
    public readonly isNetworkError: boolean;

    public constructor(message: string, options: { status?: number; code?: string; cause?: unknown } = {}) {
        super(message, options.cause === undefined ? undefined : { cause: options.cause });
        this.name = 'ZynoSalesError';
        this.status = options.status;
        this.code = options.code;
        this.isCapabilityLost = options.status === 404;
        this.isNetworkError = options.status === undefined && !isSdkErrorCode(options.code);
    }
}

/** A render-safe representation of an SDK error. */
export type PublicError = {
    /** Display-safe message suitable for checkout UI. */
    message: string;
    /** HTTP status when a response was received. */
    status?: number;
    /** Stable, non-secret business error code for UI flow selection. */
    code?: ZynoSalesErrorCode | (string & {});
    /**
     * - `network`: transport failure; local capability is usually retained
     * - `capability-lost`: cart/order capability is no longer valid
     * - `api`: validated business or request error, or an SDK call made in the wrong state
     */
    kind: 'api' | 'capability-lost' | 'network';
};

/** Converts unknown transport failures to errors that are safe to render. */
export function toZynoSalesError(error: unknown, status?: number): ZynoSalesError {
    if (error instanceof ZynoSalesError) return error;

    const message = messageFromErrorBody(error, status);
    const code = errorCode(error);
    return new ZynoSalesError(message, { status, code, cause: error });
}

/** Converts an SDK error to a display-safe error without capabilities, PII, or API internals. */
export function toPublicError(error: unknown): PublicError {
    const normalized = toZynoSalesError(error);
    if (normalized.isCapabilityLost) {
        return { kind: 'capability-lost', message: 'Your saved cart is no longer available.', status: normalized.status, code: normalized.code };
    }
    if (normalized.isNetworkError) {
        return { kind: 'network', message: 'We could not reach checkout. Please try again.', status: normalized.status, code: normalized.code };
    }
    return { kind: 'api', message: normalized.message, status: normalized.status, code: normalized.code };
}

function isSdkErrorCode(code: string | undefined): boolean {
    return (SDK_ERROR_CODES as readonly string[]).includes(code ?? '');
}

/** Sales sends a stable code as the whole `error` value, the same field that otherwise holds a readable message. */
function isErrorCode(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value);
}

function errorCode(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const record = error as Record<string, unknown>;
    const candidate = record.code ?? record.errorCode;
    if (typeof candidate === 'string') return candidate;
    return [record.error, record.message].find(isErrorCode);
}

function messageFromErrorBody(error: unknown, status?: number): string {
    const code = errorCode(error);
    const codeMessage = code !== undefined && Object.hasOwn(SALES_ERROR_MESSAGES, code)
        ? SALES_ERROR_MESSAGES[code as keyof typeof SALES_ERROR_MESSAGES]
        : undefined;
    if (status !== undefined && status >= 500) return codeMessage ?? 'Checkout is temporarily unavailable. Please try again.';

    if (typeof error === 'object' && error !== null) {
        const record = error as Record<string, unknown>;
        for (const key of ['message', 'error'] as const) {
            const value = record[key];
            if (typeof value === 'string' && value.length > 0 && !isErrorCode(value)) return value;
        }
    }

    return codeMessage ?? 'The request could not be completed.';
}
