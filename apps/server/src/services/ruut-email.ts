/**
 * Ruut Email Service
 * Integrates with ruut_email API to fetch user mailboxes
 */

import axios, { AxiosInstance } from 'axios';

export interface RuutMailbox {
  id: number;
  email: string;
  account_name: string;
  status: string;
  quota: number;
  used?: number;
  enabled?: boolean;
  domain_id?: number;
  userid?: string;
}

export interface RuutDomain {
  id: number;
  url: string;
  status: string;
  max_quota: number;
  used_quota: number;
  total_mailboxes: number;
  used_mailboxes: number;
}

export class RuutEmailService {
  private readonly apiClient: AxiosInstance;
  private readonly apiUrl: string;
  private readonly apiKey: string;

  constructor() {
    this.apiUrl = process.env.RUUT_EMAIL_API_URL || '';
    this.apiKey = process.env.RUUT_EMAIL_API_KEY || '';

    if (!this.apiUrl) {
      throw new Error('RUUT_EMAIL_API_URL is not configured');
    }

    this.apiClient = axios.create({
      baseURL: this.apiUrl,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    });

    // Add response interceptor for error handling
    this.apiClient.interceptors.response.use(
      (response) => response,
      (error) => {
        console.error('[RuutEmailService] API Error:', {
          url: error.config?.url,
          status: error.response?.status,
          message: error.message,
        });
        throw error;
      },
    );
  }

  /**
   * Normalize ruut_email API responses that may be wrapped as
   * { status: 'success', data: {...} }.
   */
  private unwrapResponse<T>(payload: any): T | null {
    if (payload === null || payload === undefined) {
      return null;
    }
    if (payload && typeof payload === 'object' && 'data' in payload) {
      return payload.data as T;
    }
    return payload as T;
  }

  /**
   * Check if the service is properly configured
   */
  isConfigured(): boolean {
    return !!(this.apiUrl && this.apiKey);
  }

  /**
   * Get all mailboxes for a user
   * @param userId The user ID to fetch mailboxes for
   * @returns Array of mailboxes
   */
  async getUserMailboxes(userId: string): Promise<RuutMailbox[]> {
    try {
      const response = await this.apiClient.get(`/api/v1/mailboxes/user/${userId}`);
      const data = this.unwrapResponse<{ mailboxes?: RuutMailbox[] } | RuutMailbox[]>(response.data);
      if (Array.isArray(data)) {
        return data;
      }
      return data?.mailboxes || [];
    } catch (error: any) {
      console.error(
        `[RuutEmailService] Failed to get mailboxes for user ${userId}:`,
        error.message,
      );
      return [];
    }
  }

  /**
   * Get a specific mailbox by email address
   * @param email The email address to look up
   * @returns Mailbox details or null if not found
   */
  async getMailboxByEmail(email: string): Promise<RuutMailbox | null> {
    try {
      const response = await this.apiClient.get(`/api/v1/mailboxes/email/${email}`);
      const data = this.unwrapResponse<{ mailbox?: RuutMailbox } | RuutMailbox>(response.data);
      if (!data) return null;
      if ('mailbox' in (data as any)) {
        return (data as any).mailbox || null;
      }
      return data as RuutMailbox;
    } catch (error: any) {
      if (error.response?.status === 404) {
        return null;
      }
      console.error(`[RuutEmailService] Failed to get mailbox ${email}:`, error.message);
      throw error;
    }
  }

  /**
   * Get domain details
   * @param domainId The domain ID
   * @returns Domain details
   */
  async getDomain(domainId: number): Promise<RuutDomain | null> {
    try {
      const response = await this.apiClient.get(`/api/v1/domains/${domainId}`);
      const data = this.unwrapResponse<{ domain?: RuutDomain } | RuutDomain>(response.data);
      if (!data) return null;
      if ('domain' in (data as any)) {
        return (data as any).domain || null;
      }
      return data as RuutDomain;
    } catch (error: any) {
      console.error(`[RuutEmailService] Failed to get domain ${domainId}:`, error.message);
      return null;
    }
  }

  /**
   * Get all domains for a user
   * @param userId The user ID
   * @returns Array of domains
   */
  async getUserDomains(userId: string): Promise<RuutDomain[]> {
    try {
      const response = await this.apiClient.get(`/api/v1/domains/user/${userId}`);
      const data = this.unwrapResponse<{ domains?: RuutDomain[] } | RuutDomain[]>(response.data);
      if (Array.isArray(data)) {
        return data;
      }
      return data?.domains || [];
    } catch (error: any) {
      console.error(`[RuutEmailService] Failed to get domains for user ${userId}:`, error.message);
      return [];
    }
  }

  /**
   * Validate that a mailbox exists and belongs to the user
   * @param email The email to validate
   * @param userId The expected user ID
   * @returns True if valid
   */
  async validateMailbox(email: string, userId: string): Promise<boolean> {
    try {
      const mailbox = await this.getMailboxByEmail(email);
      return mailbox !== null && mailbox.userid === userId && mailbox.enabled !== false;
    } catch {
      return false;
    }
  }

  /**
   * Get encrypted credentials for a mailbox
   * @param email The mailbox email
   * @returns Encrypted credentials
   */
  async getMailboxCredentials(
    email: string,
    userId?: string,
  ): Promise<{ email: string; password_encrypted: string; expires_at: number } | null> {
    try {
      const response = await this.apiClient.post('/api/v1/credentials', { email, userId });

      if (response.data?.status === 'success') {
        return response.data.data;
      }

      return null;
    } catch (error: any) {
      console.error(`[RuutEmailService] Failed to get credentials for ${email}:`, error.message);
      return null;
    }
  }
}

// Export singleton instance
export const ruutEmailService = new RuutEmailService();
