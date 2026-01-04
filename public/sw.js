importScripts("/vu/uv.bundle.js", "/vu/uv.config.js", "/marcs/scramjet.all.js");
importScripts(__uv$config.sw || "/vu/uv.sw.js");

const uv = new UVServiceWorker();

const { ScramjetServiceWorker } = $scramjetLoadWorker();
const sj = new ScramjetServiceWorker({
    // Enhanced configuration for better cookie and service worker support
    defaultFlags: {
        serviceworkers: true, // Enable service worker support
        captureErrors: true, // Better error handling
        syncxhr: true, // Support synchronous XHR for complex sites
        scramitize: true, // Better domain handling
        cleanErrors: false, // Keep error messages for debugging
        strictRewrites: false, // Allow flexible rewrites
        allowFailedIntercepts: true // Continue on failed intercepts
    }
});

// Enhanced CAPTCHA and Cloudflare verification support
// List of CAPTCHA and verification domains that need special handling
const CAPTCHA_DOMAINS = [
    "google.com/recaptcha",
    "www.google.com/recaptcha",
    "recaptcha.net",
    "www.recaptcha.net",
    "gstatic.com/recaptcha",
    "hcaptcha.com",
    "newassets.hcaptcha.com",
    "challenges.cloudflare.com",
    "cloudflare.com/cdn-cgi/challenge",
    "turnstile.cloudflare.com"
];

// Domains that use heavy cookies and complex browser services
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
    "spotify.com"
];

// Helper function to check if URL is CAPTCHA-related
function isCaptchaRequest(url) {
    const urlStr = url.toString().toLowerCase();
    return CAPTCHA_DOMAINS.some((domain) => urlStr.includes(domain));
}

// Helper function to check if URL is from a site with heavy cookies
function isHeavyCookieSite(url) {
    const urlStr = url.toString().toLowerCase();
    return HEAVY_COOKIE_DOMAINS.some((domain) => urlStr.includes(domain));
}

// Helper function to rewrite cookies in responses
function rewriteResponseCookies(response, requestUrl) {
    // Get Set-Cookie headers from the response
    const setCookieHeader = response.headers.get("set-cookie");

    if (!setCookieHeader) {
        return response;
    }

    try {
        // Parse the URL to get the proxy prefix
        const url = new URL(requestUrl);
        const pathname = url.pathname;
        let proxyPrefix = "/";

        // Determine which proxy is being used
        if (pathname.startsWith("/~/uv/")) {
            proxyPrefix = "/~/uv";
        } else if (pathname.startsWith("/~/scramjet/")) {
            proxyPrefix = "/~/scramjet";
        }

        // Rewrite the cookie
        const rewrittenCookie = rewriteCookie(
            setCookieHeader,
            requestUrl,
            location.host,
            proxyPrefix
        );

        // Create a new response with rewritten cookies
        const newHeaders = new Headers(response.headers);
        newHeaders.set("set-cookie", rewrittenCookie);

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders
        });
    } catch (error) {
        console.error("Error rewriting response cookies:", error);
        return response;
    }
}

// Helper function to rewrite a single cookie
function rewriteCookie(cookieString, targetUrl, proxyHost, proxyPrefix) {
    try {
        // Parse the cookie
        const parts = cookieString.split(";").map((p) => p.trim());
        const rewrittenParts = [];

        for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            const lowerPart = part.toLowerCase();

            // Rewrite domain attribute
            if (lowerPart.startsWith("domain=")) {
                rewrittenParts.push(`Domain=${proxyHost}`);
            }
            // Rewrite path attribute
            else if (lowerPart.startsWith("path=")) {
                const pathPrefix = "path=";
                const pathValue = part.substring(pathPrefix.length);
                const newPath = pathValue.startsWith(proxyPrefix)
                    ? pathValue
                    : proxyPrefix + pathValue;
                rewrittenParts.push(`Path=${newPath}`);
            }
            // Handle SameSite attribute
            else if (lowerPart.startsWith("samesite=")) {
                // Set to None for cross-origin contexts
                rewrittenParts.push("SameSite=None");
            }
            // Keep other attributes as-is
            else {
                rewrittenParts.push(part);
            }
        }

        // Ensure SameSite=None and Secure are set for proxied cookies
        const hasSameSite = rewrittenParts.some((p) => p.toLowerCase().startsWith("samesite="));
        const hasSecure = rewrittenParts.some((p) => p.toLowerCase() === "secure");

        if (!hasSameSite) {
            rewrittenParts.push("SameSite=None");
        }
        if (!hasSecure) {
            rewrittenParts.push("Secure");
        }

        return rewrittenParts.join("; ");
    } catch (error) {
        console.error("Error parsing/rewriting cookie:", error);
        return cookieString;
    }
}

// Helper function to ensure proper CAPTCHA handling
function enhanceCaptchaRequest(request) {
    // Clone the request to ensure all headers and properties are preserved
    const headers = new Headers(request.headers);

    // Ensure proper headers for CAPTCHA requests
    if (!headers.has("Accept")) {
        headers.set("Accept", "*/*");
    }

    // Preserve credentials for CAPTCHA cookies
    return new Request(request, {
        headers: headers,
        credentials: "include",
        mode: request.mode === "navigate" ? "same-origin" : request.mode
    });
}

// Enhanced request handler for heavy cookie sites
function enhanceHeavyCookieRequest(request) {
    const headers = new Headers(request.headers);

    // Ensure credentials are included for cookie persistence
    return new Request(request, {
        headers: headers,
        credentials: "include",
        cache: "no-cache" // Prevent caching issues with cookie-dependent content
    });
}

self.addEventListener("fetch", function (event) {
    event.respondWith(
        (async () => {
            try {
                await sj.loadConfig();

                const url = event.request.url;
                const isCaptcha = isCaptchaRequest(url);
                const isHeavyCookie = isHeavyCookieSite(url);

                // Safely check if this is a proxied request using optional chaining
                const uvPrefix =
                    (typeof __uv$config !== "undefined" && __uv$config?.prefix) || null;
                const isUvRequest = uvPrefix ? url.startsWith(location.origin + uvPrefix) : false;
                const isSjRequest = sj.route(event);
                const isProxiedRequest = isUvRequest || isSjRequest;

                // Enhanced handling for CAPTCHA and heavy cookie requests
                let request = event.request;
                if (isCaptcha) {
                    request = enhanceCaptchaRequest(event.request);
                } else if (isHeavyCookie) {
                    request = enhanceHeavyCookieRequest(event.request);
                }

                let response;
                if (isUvRequest) {
                    response = await uv.fetch(event);
                } else if (isSjRequest) {
                    response = await sj.fetch(event);
                } else {
                    response = await fetch(request);
                }

                // Rewrite cookies in proxied responses
                if (isProxiedRequest) {
                    response = rewriteResponseCookies(response, url);
                }

                // Inject interceptor script into proxied HTML responses
                if (isProxiedRequest) {
                    response = await injectInterceptorScript(response);
                }

                return response;
            } catch (error) {
                console.error("Service worker fetch error:", error);
                // Return a proper error response instead of failing silently
                return new Response("Service Worker Error", {
                    status: 500,
                    statusText: "Internal Service Worker Error",
                    headers: { "Content-Type": "text/plain" }
                });
            }
        })()
    );
});

// Script to inject into proxied pages to intercept new tab/window attempts
const INTERCEPTOR_SCRIPT = `
<script>
(function() {
    // Intercept window.open to prevent new tabs/windows from opening
    const originalOpen = window.open;
    window.open = function(url, target, features) {
        if (url) {
            console.log('[Proxy Interceptor] Redirecting window.open to same window:', url);
            // Navigate in the current window instead of opening a new one
            // The URL is already proxied at this point, so we can directly navigate
            window.location.href = url;
            
            // Return a Proxy that mimics a Window object for compatibility
            return new Proxy({}, {
                get: function() { return null; },
                set: function() { return true; }
            });
        }
        return null;
    };
    
    // Remove target="_blank" from all links
    function removeTargetBlank() {
        document.querySelectorAll('a[target="_blank"], a[target="_new"]').forEach(function(anchor) {
            anchor.removeAttribute('target');
        });
    }
    
    // Run on page load
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', removeTargetBlank);
    } else {
        removeTargetBlank();
    }
    
    // Watch for dynamically added links
    if (typeof MutationObserver !== 'undefined') {
        const observer = new MutationObserver(function(mutations) {
            mutations.forEach(function(mutation) {
                mutation.addedNodes.forEach(function(node) {
                    // Check if it's an Element node (nodeType === 1)
                    if (node.nodeType !== 1) return;
                    
                    if (node.tagName === 'A' && (node.getAttribute('target') === '_blank' || node.getAttribute('target') === '_new')) {
                        node.removeAttribute('target');
                    }
                    if (node.querySelectorAll) {
                        node.querySelectorAll('a[target="_blank"], a[target="_new"]').forEach(function(anchor) {
                            anchor.removeAttribute('target');
                        });
                    }
                });
            });
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
    }
})();
</script>
`;

// Helper function to inject script into HTML responses
async function injectInterceptorScript(response) {
    const contentType = response.headers.get("content-type") || "";

    // Only inject into HTML responses
    if (!contentType.includes("text/html")) {
        return response;
    }

    try {
        const text = await response.text();

        // Check if script was already injected to prevent duplicates
        if (text.includes("[Proxy Interceptor]")) {
            return new Response(text, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers
            });
        }

        // Inject the script just after opening tags
        // Handle both normal opening tags and self-closing tags
        let modifiedHtml = text;
        let injected = false;

        // Try to inject after <head> tag (normal or self-closing)
        if (!injected && /<head(\s[^>]*)?>/i.test(text)) {
            modifiedHtml = text.replace(/<head(\s[^>]*)?>/i, (match) => match + INTERCEPTOR_SCRIPT);
            injected = true;
        }

        // Fallback: inject after <body> tag (normal or self-closing)
        if (!injected && /<body(\s[^>]*)?>/i.test(text)) {
            modifiedHtml = text.replace(/<body(\s[^>]*)?>/i, (match) => match + INTERCEPTOR_SCRIPT);
            injected = true;
        }

        // Last resort: inject after <html> tag (normal or self-closing)
        if (!injected && /<html(\s[^>]*)?>/i.test(text)) {
            modifiedHtml = text.replace(/<html(\s[^>]*)?>/i, (match) => match + INTERCEPTOR_SCRIPT);
            injected = true;
        }

        // Return modified response
        return new Response(modifiedHtml, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
        });
    } catch (error) {
        console.error("Error injecting interceptor script:", error);
        return response;
    }
}

// Add error handling for service worker activation
self.addEventListener("activate", function (event) {
    event.waitUntil(
        (async () => {
            try {
                // Claim all clients to ensure the service worker takes control immediately
                await self.clients.claim();
            } catch (error) {
                console.error("Service worker activation error:", error);
            }
        })()
    );
});

// Add error handling for service worker installation
self.addEventListener("install", function (event) {
    // Skip waiting to activate immediately
    self.skipWaiting();
});
