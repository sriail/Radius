/**
 * Shared utility functions for proxy operations
 */

/**
 * Detect the proxy prefix from the current location pathname
 * @returns The proxy prefix (/~/uv, /~/scramjet, or /)
 */
export function getProxyPrefix(): string {
    if (typeof window === "undefined" || typeof location === "undefined") {
        return "/";
    }

    const pathname = location.pathname;

    if (pathname.startsWith("/~/uv/")) {
        return "/~/uv";
    } else if (pathname.startsWith("/~/scramjet/")) {
        return "/~/scramjet";
    }

    return "/";
}

/**
 * Check if a URL is within a proxy context
 * @param url The URL to check
 * @returns true if the URL is proxied
 */
export function isProxiedUrl(url: string): boolean {
    return url.includes("/~/uv/") || url.includes("/~/scramjet/");
}
