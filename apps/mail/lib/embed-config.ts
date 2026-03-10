/**
 * Shared configuration for IMAP embed mode authentication
 * Handles trusted origins and postMessage security settings
 */

// Determine if we're in development mode
const isDevelopment = typeof process !== 'undefined' && process.env?.NODE_ENV === 'development';

// Get allowed parent origins from environment variable (comma-separated)
// Falls back to empty array in production, localhost in development
const getAllowedParentOrigins = (): string[] => {
  const envOrigins = typeof process !== 'undefined' ? process.env?.NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS : undefined;

  if (envOrigins) {
    return envOrigins
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }

  // Default: localhost only in development
  if (isDevelopment) {
    return ['http://localhost:5173', 'http://localhost:3000'];
  }

  return [];
};

/**
 * Get the trusted origins for postMessage receive validation
 * Always includes current window origin
 */
export const getTrustedOrigins = (): string[] => {
  const origins = getAllowedParentOrigins();
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  if (currentOrigin && !origins.includes(currentOrigin)) {
    return [...origins, currentOrigin];
  }

  return origins;
};

/**
 * Get the target origin for postMessage sends
 * In development: uses wildcard '*' for flexibility
 * In production: uses specific parent origin if available, otherwise window.location.origin
 */
export const getPostMessageTargetOrigin = (): string => {
  // Always use wildcard in browser/iframe context for development
  // This allows communication regardless of the parent origin
  if (typeof window !== 'undefined') {
    // Check if we're in development mode or if process is not defined (browser env)
    if (isDevelopment || typeof process === 'undefined') {
      console.log('[embed-config] Using wildcard origin for postMessage');
      return '*';
    }
  }

  // In production, try to use a specific parent origin
  const allowedOrigins = getAllowedParentOrigins();

  // If we have exactly one allowed origin, use it
  if (allowedOrigins.length === 1) {
    return allowedOrigins[0]!;
  }

  // Otherwise default to current origin (safer than wildcard)
  return typeof window !== 'undefined' ? window.location.origin : '*';
};

/**
 * Session timeout for embed mode authentication (in milliseconds)
 */
export const EMBED_AUTH_TIMEOUT = 30000; // 30 seconds

/**
 * Check if running in embed mode
 */
export const isEmbedMode = (): boolean => {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  return url.searchParams.get('embed') === 'true';
};
