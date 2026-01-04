/**
 * Cookie Rewrite Middleware for Proxy
 *
 * This middleware rewrites cookies from proxied sites to work correctly
 * in the proxy context by:
 * 1. Rewriting cookie domains to the proxy domain
 * 2. Rewriting cookie paths to include the proxy prefix
 * 3. Setting proper SameSite attributes for cross-origin contexts
 * 4. Handling special cases for CAPTCHA and verification domains
 */

import type { FastifyRequest, FastifyReply } from "fastify";

/**
 * Special domains that require specific cookie handling
 */
const CAPTCHA_DOMAINS = [
    "google.com",
    "recaptcha.net",
    "gstatic.com",
    "hcaptcha.com",
    "cloudflare.com",
    "turnstile.cloudflare.com"
];

/**
 * Parse a Set-Cookie header into its components
 */
interface CookieAttributes {
    name: string;
    value: string;
    domain?: string;
    path?: string;
    expires?: string;
    maxAge?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: string;
}

function parseCookie(cookieString: string): CookieAttributes {
    const parts = cookieString.split(";").map((part) => part.trim());
    const [nameValue, ...attributes] = parts;
    const [name, value] = nameValue.split("=");

    const cookie: CookieAttributes = {
        name: name.trim(),
        value: value || ""
    };

    for (const attr of attributes) {
        const [key, val] = attr.split("=").map((s) => s.trim());
        const lowerKey = key.toLowerCase();

        switch (lowerKey) {
            case "domain":
                cookie.domain = val;
                break;
            case "path":
                cookie.path = val;
                break;
            case "expires":
                cookie.expires = val;
                break;
            case "max-age":
                cookie.maxAge = val;
                break;
            case "secure":
                cookie.secure = true;
                break;
            case "httponly":
                cookie.httpOnly = true;
                break;
            case "samesite":
                cookie.sameSite = val;
                break;
        }
    }

    return cookie;
}

/**
 * Serialize a cookie object back to a Set-Cookie string
 */
function serializeCookie(cookie: CookieAttributes): string {
    let result = `${cookie.name}=${cookie.value}`;

    if (cookie.domain) {
        result += `; Domain=${cookie.domain}`;
    }
    if (cookie.path) {
        result += `; Path=${cookie.path}`;
    }
    if (cookie.expires) {
        result += `; Expires=${cookie.expires}`;
    }
    if (cookie.maxAge) {
        result += `; Max-Age=${cookie.maxAge}`;
    }
    if (cookie.secure) {
        result += "; Secure";
    }
    if (cookie.httpOnly) {
        result += "; HttpOnly";
    }
    if (cookie.sameSite) {
        result += `; SameSite=${cookie.sameSite}`;
    }

    return result;
}

/**
 * Check if a URL is a CAPTCHA-related domain
 */
function isCaptchaDomain(url: string): boolean {
    const urlLower = url.toLowerCase();
    return CAPTCHA_DOMAINS.some((domain) => urlLower.includes(domain));
}

/**
 * Rewrite a single cookie for the proxy context
 */
export function rewriteCookie(
    cookieString: string,
    targetUrl: string,
    proxyHost: string,
    proxyPrefix: string
): string {
    const cookie = parseCookie(cookieString);

    // Rewrite domain to the proxy domain
    if (cookie.domain) {
        // Remove leading dot if present
        const cleanDomain = cookie.domain.startsWith(".")
            ? cookie.domain.substring(1)
            : cookie.domain;

        // For CAPTCHA domains, we need to be more careful with domain rewriting
        if (isCaptchaDomain(targetUrl)) {
            // Keep the cookie domain as the proxy domain for CAPTCHA cookies
            cookie.domain = proxyHost;
        } else {
            // For regular cookies, set to proxy domain
            cookie.domain = proxyHost;
        }
    } else {
        // If no domain specified, set it to the proxy domain
        cookie.domain = proxyHost;
    }

    // Rewrite path to include proxy prefix
    if (cookie.path) {
        // Only rewrite if not already prefixed
        if (!cookie.path.startsWith(proxyPrefix)) {
            cookie.path = proxyPrefix + cookie.path;
        }
    } else {
        cookie.path = proxyPrefix + "/";
    }

    // Set SameSite attribute for cross-origin contexts
    // For proxied content, we need SameSite=None to allow cross-origin cookies
    if (!cookie.sameSite || cookie.sameSite.toLowerCase() !== "none") {
        cookie.sameSite = "None";
        // SameSite=None requires Secure flag
        cookie.secure = true;
    }

    return serializeCookie(cookie);
}

/**
 * Rewrite all Set-Cookie headers in a response
 */
export function rewriteSetCookieHeaders(
    setCookieHeaders: string | string[] | undefined,
    targetUrl: string,
    proxyHost: string,
    proxyPrefix: string
): string[] {
    if (!setCookieHeaders) {
        return [];
    }

    const cookies = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];

    return cookies.map((cookie) => rewriteCookie(cookie, targetUrl, proxyHost, proxyPrefix));
}
