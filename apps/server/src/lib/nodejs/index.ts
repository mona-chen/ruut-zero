/**
 * Node.js implementations for Cloudflare Workers bindings
 * 
 * This module provides Node.js-compatible implementations of Cloudflare Workers
 * specific features like KV storage, Queues, and other bindings.
 * 
 * Uses Redis as the underlying storage layer for persistence.
 */

export { NodeKV } from './kv';
export { NodeQueue } from './queue';
export {
  snoozedEmailsKV,
  gmailProcessingThreadsKV,
  pendingEmailsStatusKV,
  pendingEmailsPayloadKV,
  scheduledEmailsKV,
} from './kv';
export {
  subscribeQueue,
  sendEmailQueue,
} from './queue';
