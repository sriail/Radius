/**
 * Storage Access API utilities
 * This module provides type-safe wrappers for the Storage Access API
 */

/**
 * Storage Access API types for proper TypeScript support
 */
export interface DocumentWithStorageAccess extends Document {
    requestStorageAccess(): Promise<void>;
    hasStorageAccess(): Promise<boolean>;
}

/**
 * Check if document supports Storage Access API (requestStorageAccess)
 */
export function supportsStorageAccess(doc: Document): doc is DocumentWithStorageAccess {
    return (
        "requestStorageAccess" in doc &&
        typeof (doc as DocumentWithStorageAccess).requestStorageAccess === "function"
    );
}

/**
 * Check if document supports hasStorageAccess
 */
export function supportsHasStorageAccess(doc: Document): doc is DocumentWithStorageAccess {
    return (
        "hasStorageAccess" in doc &&
        typeof (doc as DocumentWithStorageAccess).hasStorageAccess === "function"
    );
}
