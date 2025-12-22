/**
 * Storage Access API utilities
 * This module provides type-safe wrappers for the Storage Access API
 */

/**
 * Document with requestStorageAccess support
 */
export interface DocumentWithRequestStorageAccess extends Document {
    requestStorageAccess(): Promise<void>;
}

/**
 * Document with hasStorageAccess support
 */
export interface DocumentWithHasStorageAccess extends Document {
    hasStorageAccess(): Promise<boolean>;
}

/**
 * Document with full Storage Access API support
 */
export interface DocumentWithStorageAccess
    extends DocumentWithRequestStorageAccess,
        DocumentWithHasStorageAccess {}

/**
 * Check if document supports requestStorageAccess
 */
export function supportsStorageAccess(doc: Document): doc is DocumentWithRequestStorageAccess {
    return (
        "requestStorageAccess" in doc &&
        typeof (doc as DocumentWithRequestStorageAccess).requestStorageAccess === "function"
    );
}

/**
 * Check if document supports hasStorageAccess
 */
export function supportsHasStorageAccess(doc: Document): doc is DocumentWithHasStorageAccess {
    return (
        "hasStorageAccess" in doc &&
        typeof (doc as DocumentWithHasStorageAccess).hasStorageAccess === "function"
    );
}
