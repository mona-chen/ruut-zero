// Utility to handle navigation with embed parameter preservation

/**
 * Check if we're running in embed mode (inside iframe from ruut_email)
 */
export function isEmbedMode(): boolean {
  if (typeof window === 'undefined') return false;
  const url = new URL(window.location.href);
  return url.searchParams.get('embed') === 'true';
}

/**
 * Get the embed query parameter string for URLs
 * Returns '?embed=true' or '&embed=true' depending on if other params exist,
 * or empty string if not in embed mode
 */
export function getEmbedParam(existingParams: boolean = false): string {
  if (!isEmbedMode()) return '';
  return existingParams ? '&embed=true' : '?embed=true';
}

/**
 * Build a URL with embed parameter preserved
 * @param path - The base path (e.g., '/mail/inbox')
 * @param params - Optional query parameters object
 * @returns URL string with embed parameter if in embed mode
 */
export function buildUrl(path: string, params?: Record<string, string>): string {
  const baseUrl = typeof window !== 'undefined' 
    ? import.meta.env.VITE_PUBLIC_APP_URL 
    : '';
  
  const url = new URL(path, baseUrl);
  
  // Add provided params
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, value);
      }
    });
  }
  
  // Preserve embed mode
  if (isEmbedMode()) {
    url.searchParams.set('embed', 'true');
  }
  
  return url.toString();
}

/**
 * Navigate preserving embed parameter
 * Use this instead of navigate('/path') in React Router
 */
export function getNavigateUrl(path: string, params?: Record<string, string>): string {
  return buildUrl(path, params);
}

/**
 * For clientLoader redirects - preserves embed parameter
 */
export function getRedirectUrl(
  path: string, 
  requestUrl: URL, 
  additionalParams?: Record<string, string>
): string {
  const isEmbed = requestUrl.searchParams.get('embed') === 'true';
  const url = new URL(path, import.meta.env.VITE_PUBLIC_APP_URL);
  
  // Copy existing params except the ones we're setting
  requestUrl.searchParams.forEach((value, key) => {
    if (key !== 'embed') {
      url.searchParams.set(key, value);
    }
  });
  
  // Set embed if present
  if (isEmbed) {
    url.searchParams.set('embed', 'true');
  }
  
  // Add additional params
  if (additionalParams) {
    Object.entries(additionalParams).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
  }
  
  return url.toString();
}
