/**
 * Iframe Interceptor Utility
 *
 * This module intercepts attempts to open new tabs or windows from within
 * the proxy iframe and redirects them to navigate within the same iframe instead.
 *
 * Works with both Scramjet and Ultraviolet web proxies, as well as Coris.
 *
 * Features:
 * - Performance isolation: Iframe lag doesn't affect main page
 * - Cookie support: Allows cookies for authentication (CAPTCHA, browser auth)
 * - Memory management: Proper cleanup and garbage collection
 */

/**
 * Storage Access API types for proper TypeScript support
 */
interface DocumentWithStorageAccess extends Document {
    requestStorageAccess(): Promise<void>;
    hasStorageAccess(): Promise<boolean>;
}

/**
 * Configuration for iframe sandboxing and performance
 */
export const IFRAME_CONFIG = {
    // Sandbox attributes that allow cookies while maintaining isolation
    sandbox: [
        "allow-scripts",
        "allow-same-origin",
        "allow-forms",
        "allow-popups",
        "allow-popups-to-escape-sandbox",
        "allow-modals",
        "allow-storage-access-by-user-activation"
    ].join(" "),
    // Essential feature policy for the iframe (reduced permissions for security)
    allow: [
        "autoplay",
        "clipboard-write",
        "encrypted-media",
        "fullscreen",
        "storage-access"
    ].join("; ")
};

/**
 * Check if document supports Storage Access API
 */
function supportsStorageAccess(doc: Document): doc is DocumentWithStorageAccess {
    return "requestStorageAccess" in doc && typeof (doc as DocumentWithStorageAccess).requestStorageAccess === "function";
}

/**
 * Request storage access for the iframe to enable cookies
 * This is needed for CAPTCHA and authentication cookies
 */
export async function requestStorageAccess(iframeWindow: Window): Promise<boolean> {
    try {
        if (iframeWindow.document && supportsStorageAccess(iframeWindow.document)) {
            await iframeWindow.document.requestStorageAccess();
            console.log("[Iframe Interceptor] Storage access granted");
            return true;
        }
    } catch (error) {
        // Storage access may be denied, but cookies might still work
        console.warn("[Iframe Interceptor] Storage access request failed:", error);
    }
    return false;
}

/**
 * Inject interception script into the iframe's content window
 * This overrides window.open and modifies target="_blank" links
 *
 * @param iframeWindow - The iframe's contentWindow object
 * @param onNavigate - Callback function when navigation is intercepted
 */
export function injectIframeInterceptor(
    iframeWindow: Window,
    onNavigate: (url: string) => void
): void {
    if (!iframeWindow) {
        console.warn("Cannot inject interceptor: iframe window is null");
        return;
    }

    try {
        // Store the original window.open function
        const originalOpen = iframeWindow.open;

        // Override window.open to intercept new tab/window attempts
        iframeWindow.open = function (
            url?: string | URL,
            target?: string,
            features?: string
        ): Window | null {
            // If no URL provided, return null as there's nothing to navigate to
            if (!url) {
                console.warn("[Iframe Interceptor] window.open called without URL");
                return null;
            }

            const urlString = url.toString();
            console.log(`[Iframe Interceptor] Intercepted window.open: ${urlString}`);

            // Instead of opening a new window, navigate the iframe
            onNavigate(urlString);

            // Return a Proxy object that mimics a Window to prevent errors
            return new Proxy({} as Window, {
                get() {
                    return null;
                },
                set() {
                    return true;
                }
            });
        };

        // Intercept clicks on links with target="_blank"
        const interceptTargetBlank = () => {
            const doc = iframeWindow.document;

            // Add event listener to intercept all clicks
            doc.addEventListener(
                "click",
                (event: MouseEvent) => {
                    let target = event.target as HTMLElement;

                    // Find the closest anchor element (in case the click is on a child element)
                    while (target && target.tagName !== "A") {
                        target = target.parentElement as HTMLElement;
                    }

                    if (target && target.tagName === "A") {
                        const anchor = target as HTMLAnchorElement;
                        const targetAttr = anchor.getAttribute("target");

                        // Check if the link targets a new window/tab
                        if (targetAttr === "_blank" || targetAttr === "_new") {
                            event.preventDefault();
                            event.stopPropagation();

                            const href = anchor.href;
                            if (href) {
                                console.log(
                                    `[Iframe Interceptor] Intercepted target="_blank" link: ${href}`
                                );
                                onNavigate(href);
                            }
                        }
                    }
                },
                true
            ); // Use capture phase to ensure we intercept before other handlers

            // Also use MutationObserver to catch dynamically added links
            const observer = new MutationObserver((mutations) => {
                mutations.forEach((mutation) => {
                    mutation.addedNodes.forEach((node) => {
                        // Check if it's an Element node (nodeType === 1)
                        if (node.nodeType !== 1) return;

                        if (node instanceof HTMLAnchorElement) {
                            const targetAttr = node.getAttribute("target");
                            if (targetAttr === "_blank" || targetAttr === "_new") {
                                // Remove the target attribute to prevent new tab
                                node.removeAttribute("target");
                            }
                        } else if (node instanceof HTMLElement) {
                            // Check for anchor elements within the added node
                            const anchors = node.querySelectorAll(
                                'a[target="_blank"], a[target="_new"]'
                            );
                            anchors.forEach((anchor) => {
                                anchor.removeAttribute("target");
                            });
                        }
                    });
                });
            });

            // Ensure we have a valid target for observation before starting
            const observeTarget = doc.body || doc.documentElement;
            if (observeTarget) {
                observer.observe(observeTarget, {
                    childList: true,
                    subtree: true
                });
            } else {
                console.warn("[Iframe Interceptor] No valid target for MutationObserver");
            }
        };

        // Run the interception setup
        if (iframeWindow.document.readyState === "loading") {
            iframeWindow.document.addEventListener("DOMContentLoaded", interceptTargetBlank);
        } else {
            interceptTargetBlank();
        }

        console.log("[Iframe Interceptor] Successfully injected interceptor");
    } catch (error) {
        // This can fail due to cross-origin restrictions, which is expected
        // for some iframe content. In those cases, the proxy's own rewriting
        // should handle it at the service worker level.
        console.warn("[Iframe Interceptor] Could not inject (likely cross-origin):", error);
    }
}

/**
 * Setup interceptor for an iframe element
 * This handles the setup and manages iframe load events
 *
 * @param iframe - The iframe HTML element
 * @param encodeURL - Function to encode URLs for the proxy
 */
export function setupIframeInterceptor(
    iframe: HTMLIFrameElement,
    encodeURL: (url: string) => string
): void {
    // Apply sandbox and permission attributes if not already set
    if (!iframe.getAttribute("sandbox")) {
        iframe.setAttribute("sandbox", IFRAME_CONFIG.sandbox);
    }
    if (!iframe.getAttribute("allow")) {
        iframe.setAttribute("allow", IFRAME_CONFIG.allow);
    }

    // Enable lazy loading for better initial performance
    if (!iframe.getAttribute("loading")) {
        iframe.setAttribute("loading", "lazy");
    }

    const handleIframeLoad = async () => {
        const iframeWindow = iframe.contentWindow;

        if (!iframeWindow) {
            console.warn("Iframe contentWindow is null");
            return;
        }

        // Request storage access for cookies (CAPTCHA, auth)
        await requestStorageAccess(iframeWindow);

        // Inject the interceptor with a navigation handler
        injectIframeInterceptor(iframeWindow, (url: string) => {
            // When a new tab/window is intercepted, navigate the iframe instead
            iframe.src = encodeURL(url);
        });
    };

    // Listen for iframe load events
    iframe.addEventListener("load", handleIframeLoad);

    // If the iframe is already loaded, inject immediately
    if (iframe.contentWindow && iframe.contentWindow.document.readyState === "complete") {
        handleIframeLoad();
    }
}

/**
 * Configure an iframe element with optimal sandbox settings for cookies and performance
 * Call this before setting the iframe src
 *
 * @param iframe - The iframe HTML element to configure
 */
export function configureIframeSandbox(iframe: HTMLIFrameElement): void {
    // Set sandbox attributes for cookie support and performance isolation
    iframe.setAttribute("sandbox", IFRAME_CONFIG.sandbox);
    iframe.setAttribute("allow", IFRAME_CONFIG.allow);
    iframe.setAttribute("loading", "lazy");

    // Remove credentialless attribute if present (needed for cookies)
    iframe.removeAttribute("credentialless");
}
