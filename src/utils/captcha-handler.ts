/**
 * Enhanced CAPTCHA and Cloudflare verification handler
 * This module ensures that reCAPTCHA, hCaptcha, and Cloudflare Turnstile
 * work seamlessly within the proxy environment with support for heavy cookies
 * and complex browser services
 */

import { IFRAME_CONFIG } from "./iframe-interceptor";
import { supportsStorageAccess, supportsHasStorageAccess } from "./storage-access";

/**
 * List of CAPTCHA and verification-related domains
 */
const CAPTCHA_DOMAINS = [
    "google.com",
    "recaptcha.net",
    "gstatic.com",
    "hcaptcha.com",
    "cloudflare.com",
    "challenges.cloudflare.com"
];

/**
 * List of domains known to use heavy cookies and complex browser services
 */
const HEAVY_COOKIE_DOMAINS = [
    "amazon.com",
    "ebay.com",
    "walmart.com",
    "google.com",
    "youtube.com",
    "facebook.com",
    "instagram.com",
    "twitter.com",
    "linkedin.com",
    "microsoft.com",
    "apple.com",
    "netflix.com",
    "spotify.com",
    "discord.com",
    "github.com",
    "reddit.com",
    "twitch.tv"
];

/**
 * Initialize CAPTCHA handlers on page load
 * This ensures that CAPTCHA widgets and heavy cookie sites can properly
 * communicate with their APIs and maintain session state
 */
export function initializeCaptchaHandlers() {
    if (typeof window === "undefined") return;

    // Ensure global CAPTCHA callbacks are accessible
    if (!window.___grecaptcha_cfg) {
        window.___grecaptcha_cfg = { clients: {} };
    }

    // Monitor for CAPTCHA iframe creation and ensure proper setup
    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            mutation.addedNodes.forEach((node) => {
                if (node instanceof HTMLIFrameElement) {
                    configureCaptchaIframe(node);
                }
            });
        });
    });

    // Start observing the document for changes
    observer.observe(document.documentElement, {
        childList: true,
        subtree: true
    });

    // Ensure cookies are properly handled for CAPTCHA tokens and heavy cookie sites
    enhanceCookieHandling();

    // Enhance fetch and XMLHttpRequest for CAPTCHA and heavy cookie requests
    enhanceNetworkRequests();

    // Add storage persistence for better cookie support
    enhanceStoragePersistence();

    // Request storage access for the main frame
    requestMainFrameStorageAccess();
}

/**
 * Configure a CAPTCHA iframe with proper sandbox and permissions
 */
function configureCaptchaIframe(iframe: HTMLIFrameElement): void {
    const src = iframe.src || "";

    // Check if this is a CAPTCHA iframe
    const isCaptchaIframe =
        src.includes("recaptcha") ||
        src.includes("hcaptcha") ||
        src.includes("challenges.cloudflare.com") ||
        src.includes("turnstile");

    if (isCaptchaIframe) {
        // Ensure the iframe has proper sandbox permissions for CAPTCHA
        if (iframe.sandbox && iframe.sandbox.length > 0) {
            // Add required permissions
            iframe.sandbox.add("allow-same-origin");
            iframe.sandbox.add("allow-scripts");
            iframe.sandbox.add("allow-forms");
            iframe.sandbox.add("allow-popups");
            iframe.sandbox.add("allow-storage-access-by-user-activation");
        }

        // Ensure credentials are included for CAPTCHA cookies
        if (iframe.getAttribute("credentialless") !== null) {
            iframe.removeAttribute("credentialless");
        }

        // Set allow attribute for storage access
        const currentAllow = iframe.getAttribute("allow") || "";
        if (!currentAllow.includes("storage-access")) {
            iframe.setAttribute(
                "allow",
                currentAllow ? `${currentAllow}; storage-access` : "storage-access"
            );
        }
    }
}

/**
 * Request storage access for the main frame to enable cookies
 */
async function requestMainFrameStorageAccess(): Promise<void> {
    try {
        if (supportsStorageAccess(document)) {
            // Check if we already have access
            let hasAccess = false;
            if (supportsHasStorageAccess(document)) {
                hasAccess = await document.hasStorageAccess();
            }
            if (!hasAccess) {
                // Request access (requires user gesture in some browsers)
                await document.requestStorageAccess();
                console.log("[CAPTCHA Handler] Storage access granted for main frame");
            }
        }
    } catch (error) {
        // Storage access may require user interaction, silently handle
        console.debug("[CAPTCHA Handler] Storage access not available:", error);
    }
}

/**
 * Enhance cookie handling to ensure CAPTCHA tokens and heavy cookies are properly stored
 */
function enhanceCookieHandling() {
    // Store original cookie descriptor
    const originalCookieDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");

    if (originalCookieDescriptor) {
        Object.defineProperty(document, "cookie", {
            get() {
                return originalCookieDescriptor.get?.call(this) || "";
            },
            set(value) {
                // Ensure SameSite=None and Secure for cookies in cross-origin contexts
                if (typeof value === "string") {
                    let cookieValue = value;

                    // Check if this is a CAPTCHA or important cookie
                    const isCaptchaCookie =
                        value.includes("_GRECAPTCHA") ||
                        value.includes("h-captcha") ||
                        value.includes("hCaptcha") ||
                        value.includes("cf_") ||
                        value.includes("__cf");
                    const isImportantCookie =
                        isCaptchaCookie ||
                        value.includes("session") ||
                        value.includes("auth") ||
                        value.includes("token") ||
                        value.includes("sid") ||
                        value.includes("SSID");

                    // For important cookies, ensure proper attributes
                    if (isImportantCookie) {
                        // Check if SameSite is already set
                        if (!value.includes("SameSite")) {
                            cookieValue += "; SameSite=None";
                        } else {
                            // Replace any existing SameSite value with None
                            cookieValue = cookieValue.replace(
                                /;\s*SameSite=[^;]*/gi,
                                "; SameSite=None"
                            );
                        }

                        // Ensure Secure flag is set (required for SameSite=None)
                        if (!value.includes("Secure")) {
                            cookieValue += "; Secure";
                        }

                        // Set domain to current host if not specified
                        if (!value.includes("Domain")) {
                            cookieValue += `; Domain=${location.hostname}`;
                        } else {
                            // Rewrite domain to current host
                            cookieValue = cookieValue.replace(
                                /;\s*Domain=[^;]*/gi,
                                `; Domain=${location.hostname}`
                            );
                        }

                        // Rewrite path to include proxy prefix if needed
                        const proxyPrefix = location.pathname.startsWith("/~/uv/")
                            ? "/~/uv"
                            : location.pathname.startsWith("/~/scramjet/")
                              ? "/~/scramjet"
                              : "/";

                        if (!value.includes("Path")) {
                            cookieValue += `; Path=${proxyPrefix}`;
                        } else if (proxyPrefix !== "/") {
                            // Ensure path includes proxy prefix
                            cookieValue = cookieValue.replace(/;\s*Path=([^;]*)/gi, (match, p1) => {
                                const path = p1.trim();
                                if (path.startsWith(proxyPrefix)) {
                                    return match;
                                }
                                return `; Path=${proxyPrefix}${path}`;
                            });
                        }
                    }

                    originalCookieDescriptor.set?.call(this, cookieValue);
                } else {
                    originalCookieDescriptor.set?.call(this, value);
                }
            },
            configurable: true
        });
    }
}

/**
 * Enhance network requests to properly handle CAPTCHA API calls and heavy cookie sites
 */
function enhanceNetworkRequests() {
    // Store original fetch
    const originalFetch = window.fetch;

    // Override fetch to ensure proper headers for CAPTCHA and heavy cookie requests
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
        const url =
            typeof input === "string"
                ? input
                : input instanceof Request
                  ? input.url
                  : input.toString();

        // Check if this is a CAPTCHA-related or heavy cookie site request
        const isCaptchaRequest = CAPTCHA_DOMAINS.some((domain) => url.includes(domain));
        const isHeavyCookieRequest = HEAVY_COOKIE_DOMAINS.some((domain) => url.includes(domain));

        if (isCaptchaRequest || isHeavyCookieRequest) {
            // Ensure credentials are included
            init = init || {};
            if (!init.credentials) {
                init.credentials = "include";
            }

            // Ensure proper headers
            init.headers = new Headers(init.headers);
            if (!init.headers.has("Accept")) {
                init.headers.set("Accept", "*/*");
            }

            // Add cache control for better performance while maintaining freshness
            if (!init.headers.has("Cache-Control") && !isCaptchaRequest) {
                init.headers.set("Cache-Control", "private, max-age=300");
            }
        }

        return originalFetch.call(this, input, init);
    };

    // Store original XMLHttpRequest
    const OriginalXHR = window.XMLHttpRequest;

    // Override XMLHttpRequest for CAPTCHA and heavy cookie requests
    window.XMLHttpRequest = function (this: XMLHttpRequest) {
        const xhr = new OriginalXHR();

        // Store original open method
        const originalOpen = xhr.open;
        xhr.open = function (method: string, url: string | URL, ...args: any[]) {
            const urlStr = url.toString();
            const isCaptchaRequest = CAPTCHA_DOMAINS.some((domain) => urlStr.includes(domain));
            const isHeavyCookieRequest = HEAVY_COOKIE_DOMAINS.some((domain) =>
                urlStr.includes(domain)
            );

            if (isCaptchaRequest || isHeavyCookieRequest) {
                // Ensure credentials are included
                xhr.withCredentials = true;
            }

            return originalOpen.call(this, method, url, ...args);
        };

        return xhr;
    } as any;

    // Copy static properties
    Object.setPrototypeOf(window.XMLHttpRequest, OriginalXHR);
    Object.setPrototypeOf(window.XMLHttpRequest.prototype, OriginalXHR.prototype);
}

/**
 * Enhance storage persistence for better cookie and session support
 */
function enhanceStoragePersistence() {
    // Request persistent storage for better data retention (silently)
    if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(() => {
            // Silently fail - not critical for functionality
        });
    }
}

/**
 * Global declaration for reCAPTCHA config
 */
declare global {
    interface Window {
        ___grecaptcha_cfg?: {
            clients: Record<string, any>;
            [key: string]: any;
        };
    }
}
