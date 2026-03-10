import { redis } from '../../env';

/**
 * Node.js implementation of Cloudflare Workers Queue
 * Uses Redis lists for message queuing
 */
export class NodeQueue<T> {
  private queueName: string;
  private processor?: (message: T) => Promise<void>;
  private isProcessing: boolean = false;

  constructor(queueName: string) {
    this.queueName = queueName;
  }

  /**
   * Send a message to the queue
   * Supports delaySeconds for delayed processing
   */
  async send(message: T, options?: { delaySeconds?: number }): Promise<void> {
    try {
      const messageData = {
        payload: message,
        createdAt: Date.now(),
        availableAt: options?.delaySeconds 
          ? Date.now() + (options.delaySeconds * 1000)
          : Date.now(),
      };

      // Store in Redis list
      await redis.lpush(this.queueName, JSON.stringify(messageData));
      
      console.log(`[NodeQueue] Message sent to ${this.queueName}`, { 
        hasDelay: !!options?.delaySeconds,
        delaySeconds: options?.delaySeconds 
      });
    } catch (error) {
      console.error(`[NodeQueue] Error sending message to ${this.queueName}:`, error);
      throw error;
    }
  }

  /**
   * Receive messages from the queue (for batch processing)
   */
  async receive(batchSize: number = 10): Promise<Array<{ id: string; body: T; timestamp: number }>> {
    try {
      const messages: Array<{ id: string; body: T; timestamp: number }> = [];
      const now = Date.now();

      // Get messages from the queue
      for (let i = 0; i < batchSize; i++) {
        const messageStr = await redis.rpop(this.queueName);
        if (!messageStr) break;

        const messageData = JSON.parse(messageStr);
        
        // Check if message is ready to be processed
        if (messageData.availableAt <= now) {
          messages.push({
            id: `${this.queueName}:${messageData.createdAt}:${i}`,
            body: messageData.payload,
            timestamp: messageData.createdAt,
          });
        } else {
          // Put it back if not ready yet
          await redis.lpush(this.queueName, messageStr);
          break;
        }
      }

      return messages;
    } catch (error) {
      console.error(`[NodeQueue] Error receiving messages from ${this.queueName}:`, error);
      return [];
    }
  }

  /**
   * Set up a message processor that continuously processes messages
   */
  setProcessor(processor: (message: T) => Promise<void>): void {
    this.processor = processor;
    this.startProcessing();
  }

  /**
   * Start processing messages from the queue
   */
  private startProcessing(): void {
    if (this.isProcessing || !this.processor) return;
    
    this.isProcessing = true;
    
    const processLoop = async () => {
      while (this.isProcessing) {
        try {
          const messages = await this.receive(1);
          
          if (messages.length > 0 && this.processor) {
            for (const message of messages) {
              try {
                await this.processor(message.body);
                console.log(`[NodeQueue] Processed message from ${this.queueName}`);
              } catch (error) {
                console.error(`[NodeQueue] Error processing message:`, error);
                // TODO: Implement retry logic or dead letter queue
              }
            }
          } else {
            // No messages, wait a bit before checking again
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        } catch (error) {
          console.error(`[NodeQueue] Error in processing loop:`, error);
          await new Promise(resolve => setTimeout(resolve, 5000));
        }
      }
    };

    // Start processing loop
    processLoop().catch(console.error);
  }

  /**
   * Stop processing messages
   */
  stopProcessing(): void {
    this.isProcessing = false;
  }

  /**
   * Get queue length
   */
  async size(): Promise<number> {
    try {
      return await redis.llen(this.queueName);
    } catch (error) {
      console.error(`[NodeQueue] Error getting queue size for ${this.queueName}:`, error);
      return 0;
    }
  }

  /**
   * Clear all messages from the queue
   */
  async clear(): Promise<void> {
    try {
      await redis.del(this.queueName);
    } catch (error) {
      console.error(`[NodeQueue] Error clearing queue ${this.queueName}:`, error);
    }
  }
}

// Create queue instances
export const subscribeQueue = new NodeQueue<{ connectionId: string; providerId: string }>('subscribe_queue');
export const sendEmailQueue = new NodeQueue<unknown>('send_email_queue');
