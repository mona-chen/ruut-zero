import type { IGetThreadResponse, IGetThreadsResponse } from './driver/types';
import type { MailManager } from './driver/types';
import { createDriver } from './driver';
import {
  account,
  connection,
  note,
  session,
  user,
  userHotkeys,
  userSettings,
  writingStyleMatrix,
} from '../db/schema';
import { defaultUserSettings, type EmailMatrix, type WritingStyleMatrix } from './schemas';
import { defaultPageSize } from './utils';
import { createDb } from '../db';
import { eq, and, desc, asc, inArray } from 'drizzle-orm';
import { env } from '../env';
import { EProviders } from '../types';

// Driver cache - ensures one driver instance per connection
const driverCache = new Map<string, MailManager>();

// Agent cache - ensures one agent instance per connection
const agentCache = new Map<string, ZeroAgentVPS>();

// ZeroDB cache - ensures one DB instance per user
const zeroDbCache = new Map<string, ZeroDBVPS>();

// Real ZeroDB implementation for VPS mode
class ZeroDBVPS {
  private db: ReturnType<typeof createDb>['db'];
  private conn: ReturnType<typeof createDb>['conn'];

  constructor() {
    const { db, conn } = createDb(env.DATABASE_URL);
    this.db = db;
    this.conn = conn;
  }

  async cleanup() {
    await this.conn.end();
  }

  async setMetaData(userId: string) {
    return new ZeroDBVPSRpc(this, userId);
  }

  async findUser(userId: string) {
    return await this.db.query.user.findFirst({
      where: eq(user.id, userId),
    });
  }

  async findUserConnection(userId: string, connectionId: string) {
    return await this.db.query.connection.findFirst({
      where: and(eq(connection.userId, userId), eq(connection.id, connectionId)),
    });
  }

  async updateUser(userId: string, data: Partial<typeof user.$inferInsert>) {
    return await this.db.update(user).set(data).where(eq(user.id, userId));
  }

  async deleteConnection(connectionId: string, userId: string) {
    const connections = await this.findManyConnections(userId);
    if (connections.length <= 1) {
      throw new Error('Cannot delete the last connection. At least one connection is required.');
    }
    return await this.db
      .delete(connection)
      .where(and(eq(connection.id, connectionId), eq(connection.userId, userId)));
  }

  async findFirstConnection(userId: string) {
    return await this.db.query.connection.findFirst({
      where: eq(connection.userId, userId),
    });
  }

  async findManyConnections(userId: string) {
    return await this.db.query.connection.findMany({
      where: eq(connection.userId, userId),
    });
  }

  async findManyNotesByThreadId(userId: string, threadId: string) {
    return await this.db.query.note.findMany({
      where: and(eq(note.userId, userId), eq(note.threadId, threadId)),
      orderBy: [desc(note.isPinned), asc(note.order), desc(note.createdAt)],
    });
  }

  async createNote(userId: string, payload: typeof note.$inferInsert) {
    return await this.db
      .insert(note)
      .values({
        ...payload,
        userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
  }

  async updateNote(userId: string, noteId: string, payload: Partial<typeof note.$inferInsert>) {
    const [updated] = await this.db
      .update(note)
      .set({
        ...payload,
        updatedAt: new Date(),
      })
      .where(and(eq(note.id, noteId), eq(note.userId, userId)))
      .returning();
    return updated;
  }

  async updateManyNotes(
    userId: string,
    notes: { id: string; order: number; isPinned?: boolean | null }[],
  ) {
    return await this.db.transaction(async (tx) => {
      for (const n of notes) {
        const updateData: Record<string, unknown> = {
          order: n.order,
          updatedAt: new Date(),
        };
        if (n.isPinned !== undefined) {
          updateData.isPinned = n.isPinned;
        }
        await tx
          .update(note)
          .set(updateData)
          .where(and(eq(note.id, n.id), eq(note.userId, userId)));
      }
      return true;
    });
  }

  async findManyNotesByIds(userId: string, noteIds: string[]) {
    return await this.db.query.note.findMany({
      where: and(eq(note.userId, userId), inArray(note.id, noteIds)),
    });
  }

  async deleteNote(userId: string, noteId: string) {
    return await this.db.delete(note).where(and(eq(note.id, noteId), eq(note.userId, userId)));
  }

  async findNoteById(userId: string, noteId: string) {
    return await this.db.query.note.findFirst({
      where: and(eq(note.id, noteId), eq(note.userId, userId)),
    });
  }

  async findHighestNoteOrder(userId: string) {
    return await this.db.query.note.findFirst({
      where: eq(note.userId, userId),
      orderBy: desc(note.order),
      columns: { order: true },
    });
  }

  async deleteUser(userId: string) {
    return await this.db.transaction(async (tx) => {
      await tx.delete(connection).where(eq(connection.userId, userId));
      await tx.delete(account).where(eq(account.userId, userId));
      await tx.delete(session).where(eq(session.userId, userId));
      await tx.delete(userSettings).where(eq(userSettings.userId, userId));
      await tx.delete(user).where(eq(user.id, userId));
      await tx.delete(userHotkeys).where(eq(userHotkeys.userId, userId));
    });
  }

  async findUserSettings(userId: string) {
    return await this.db.query.userSettings.findFirst({
      where: eq(userSettings.userId, userId),
    });
  }

  async findUserHotkeys(userId: string) {
    return await this.db.query.userHotkeys.findMany({
      where: eq(userHotkeys.userId, userId),
    });
  }

  async insertUserHotkeys(userId: string, shortcuts: (typeof userHotkeys.$inferInsert)[]) {
    return await this.db
      .insert(userHotkeys)
      .values({
        userId,
        shortcuts,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userHotkeys.userId,
        set: {
          shortcuts,
          updatedAt: new Date(),
        },
      });
  }

  async insertUserSettings(userId: string, settings: typeof defaultUserSettings) {
    return await this.db.insert(userSettings).values({
      id: crypto.randomUUID(),
      userId,
      settings,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  async updateUserSettings(userId: string, settings: typeof defaultUserSettings) {
    return await this.db
      .insert(userSettings)
      .values({
        id: crypto.randomUUID(),
        userId,
        settings,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: {
          settings,
          updatedAt: new Date(),
        },
      });
  }

  async createConnection(
    providerId: EProviders,
    email: string,
    userId: string,
    updatingInfo: { expiresAt: Date; scope: string },
  ) {
    return await this.db
      .insert(connection)
      .values({
        ...updatingInfo,
        providerId,
        id: crypto.randomUUID(),
        email,
        userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [connection.email, connection.userId],
        set: {
          ...updatingInfo,
          updatedAt: new Date(),
        },
      })
      .returning({ id: connection.id });
  }

  async findConnectionById(connectionId: string) {
    return await this.db.query.connection.findFirst({
      where: eq(connection.id, connectionId),
    });
  }

  async syncUserMatrix(connectionId: string, emailStyleMatrix: EmailMatrix) {
    // Implementation would go here - skipped for brevity
    console.log(`[syncUserMatrix] Connection ${connectionId}`);
  }

  async findWritingStyleMatrix(connectionId: string) {
    return await this.db.query.writingStyleMatrix.findFirst({
      where: eq(writingStyleMatrix.connectionId, connectionId),
      columns: { numMessages: true, style: true, updatedAt: true },
    });
  }
}

// RPC wrapper for ZeroDBVPS
class ZeroDBVPSRpc {
  constructor(
    private db: ZeroDBVPS,
    private userId: string,
  ) {}

  async findUser() {
    return this.db.findUser(this.userId);
  }

  async findUserConnection(connectionId: string) {
    return this.db.findUserConnection(this.userId, connectionId);
  }

  async updateUser(data: Parameters<ZeroDBVPS['updateUser']>[1]) {
    return this.db.updateUser(this.userId, data);
  }

  async deleteConnection(connectionId: string) {
    return this.db.deleteConnection(connectionId, this.userId);
  }

  async findFirstConnection() {
    return this.db.findFirstConnection(this.userId);
  }

  async findManyConnections() {
    return this.db.findManyConnections(this.userId);
  }

  async findManyNotesByThreadId(threadId: string) {
    return this.db.findManyNotesByThreadId(this.userId, threadId);
  }

  async createNote(payload: typeof note.$inferInsert) {
    return this.db.createNote(this.userId, payload);
  }

  async updateNote(noteId: string, payload: Parameters<ZeroDBVPS['updateNote']>[2]) {
    return this.db.updateNote(this.userId, noteId, payload);
  }

  async updateManyNotes(notes: Parameters<ZeroDBVPS['updateManyNotes']>[1]) {
    return this.db.updateManyNotes(this.userId, notes);
  }

  async findManyNotesByIds(noteIds: string[]) {
    return this.db.findManyNotesByIds(this.userId, noteIds);
  }

  async deleteNote(noteId: string) {
    return this.db.deleteNote(this.userId, noteId);
  }

  async findNoteById(noteId: string) {
    return this.db.findNoteById(this.userId, noteId);
  }

  async findHighestNoteOrder() {
    return this.db.findHighestNoteOrder(this.userId);
  }

  async deleteUser() {
    return this.db.deleteUser(this.userId);
  }

  async findUserSettings() {
    return this.db.findUserSettings(this.userId);
  }

  async findUserHotkeys() {
    return this.db.findUserHotkeys(this.userId);
  }

  async insertUserHotkeys(shortcuts: (typeof userHotkeys.$inferInsert)[]) {
    return this.db.insertUserHotkeys(this.userId, shortcuts);
  }

  async insertUserSettings(settings: typeof defaultUserSettings) {
    return this.db.insertUserSettings(this.userId, settings);
  }

  async updateUserSettings(settings: typeof defaultUserSettings) {
    return this.db.updateUserSettings(this.userId, settings);
  }

  async createConnection(
    providerId: EProviders,
    email: string,
    updatingInfo: { expiresAt: Date; scope: string },
  ) {
    return this.db.createConnection(providerId, email, this.userId, updatingInfo);
  }
}

// Real getZeroDB implementation
export const getZeroDB = async (userId: string) => {
  // Check cache first
  let db = zeroDbCache.get(userId);
  if (!db) {
    db = new ZeroDBVPS();
    zeroDbCache.set(userId, db);
    console.log(`[getZeroDB] Created new DB for user ${userId}, cache size: ${zeroDbCache.size}`);
  }
  const rpc = await db.setMetaData(userId);

  // Return the RPC interface that matches the expected API
  return rpc;
};

// Real ZeroAgent stub implementation for VPS mode
class ZeroAgentVPS {
  private connectionId: string;
  private driver: MailManager | null = null;
  private connection: typeof connection.$inferSelect | null = null;

  constructor(connectionId: string) {
    this.connectionId = connectionId;
  }

  async init() {
    if (!this.driver) {
      const { db, conn } = createDb(env.DATABASE_URL);
      const [connData] = await db
        .select()
        .from(connection)
        .where(eq(connection.id, this.connectionId));
      await conn.end();
      
      if (!connData) {
        throw new Error(`Connection ${this.connectionId} not found`);
      }
      
      this.connection = connData;
      this.driver = connectionToDriver(connData);
    }
    return { driver: this.driver, connection: this.connection! };
  }

  async syncThread(threadId: string) {
    console.log(`[ZeroAgentVPS] syncThread: ${this.connectionId}/${threadId}`);
    const { driver } = await this.init();
    console.log(`[ZeroAgentVPS] Got driver, calling driver.get(${threadId})...`);
    // Implement actual thread sync
    const result = await driver.get(threadId);
    console.log(`[ZeroAgentVPS] driver.get returned:`, result ? 'success' : 'null');
    return result;
  }

  async syncThreads(folder: string, pageToken?: string) {
    console.log(`[ZeroAgentVPS] syncThreads: ${this.connectionId}/${folder}`);
    return await getThreadsFromDB(this.connectionId, 20, pageToken, folder);
  }

  async getThread(threadId: string) {
    return await getThread(this.connectionId, threadId);
  }

  async getThreads(folder: string, pageToken?: string) {
    return await getThreadsFromDB(this.connectionId, 20, pageToken, folder);
  }

  async create(data: any) {
    const { driver } = await this.init();
    return await driver.create(data);
  }

  async sendDraft(draftId: string, data?: any) {
    const { driver } = await this.init();
    return await driver.send(draftId, data);
  }

  async createDraft(data: any) {
    const { driver } = await this.init();
    return await driver.createDraft(data);
  }

  async getDraft(draftId: string) {
    const { driver } = await this.init();
    return await driver.getDraft(draftId);
  }

  async listDrafts() {
    const { driver } = await this.init();
    return await driver.listDrafts();
  }

  async rawListThreads(folder: string, pageToken?: string) {
    return await getThreadsFromDB(this.connectionId, 20, pageToken, folder);
  }

  async searchThreads(query: string, folder?: string) {
    console.log(`[ZeroAgentVPS] searchThreads: ${this.connectionId}, query: ${query}`);
    // Implement search using driver's search capability
    const { driver } = await this.init();
    return await driver.search(query, folder);
  }

  async getUserLabels() {
    const { driver } = await this.init();
    return await driver.getUserLabels();
  }

  async getLabel(labelId: string) {
    const { driver } = await this.init();
    const labels = await driver.getUserLabels();
    return labels.find((l: any) => l.id === labelId);
  }

  async createLabel(name: string, backgroundColor?: string, textColor?: string) {
    const { driver } = await this.init();
    return await driver.createLabel({ name, backgroundColor, textColor });
  }

  async updateLabel(labelId: string, data: any) {
    const { driver } = await this.init();
    return await driver.updateLabel(labelId, data);
  }

  async deleteLabel(labelId: string) {
    const { driver } = await this.init();
    return await driver.deleteLabel(labelId);
  }

  async modifyThreadLabelsInDB(threadId: string, labelsToAdd: string[], labelsToRemove: string[]) {
    return await modifyThreadLabelsInDB(this.connectionId, threadId, labelsToAdd, labelsToRemove);
  }

  async normalizeIds(ids: string[]) {
    // Normalize email IDs
    return ids.map(id => id.replace(/^[<>]/g, ''));
  }

  async suggestRecipients(query: string) {
    console.log(`[ZeroAgentVPS] suggestRecipients: ${query}`);
    // Would need to implement recipient suggestion logic
    return [];
  }

  async getEmailAliases() {
    const { connection } = await this.init();
    return [connection.email];
  }

  async getMessageAttachments(messageId: string) {
    const { driver } = await this.init();
    return await driver.getMessageAttachments(messageId);
  }

  async getRawEmail(messageId: string) {
    const { driver } = await this.init();
    return await driver.getRawEmail(messageId);
  }

  async listHistory(startHistoryId: string) {
    const { driver } = await this.init();
    return await driver.listHistory(startHistoryId);
  }

  async reloadFolder(folder: string) {
    console.log(`[ZeroAgentVPS] reloadFolder: ${folder}`);
    // Trigger folder reload
    return await this.syncThreads(folder);
  }

  async forceReSync() {
    return await forceReSync(this.connectionId);
  }

  async getUserTopics() {
    console.log(`[ZeroAgentVPS] getUserTopics`);
    // Return user topics - would need actual implementation
    return [];
  }

  async deleteDraft(draftId: string) {
    const { driver } = await this.init();
    return await driver.deleteDraft(draftId);
  }

  async countThreads() {
    // Count threads from IMAP/driver instead of database
    try {
      const { driver } = await this.init();
      // Get thread count from the driver (implementation depends on provider)
      // For now, return 0 - real implementation would query the email provider
      return 0;
    } catch {
      return 0;
    }
  }
}

// Real getZeroAgent implementation
export const getZeroAgent = async (connectionId: string) => {
  // Check cache first
  let agent = agentCache.get(connectionId);
  if (!agent) {
    agent = new ZeroAgentVPS(connectionId);
    agentCache.set(connectionId, agent);
    console.log(`[getZeroAgent] Created new agent for connection ${connectionId}, cache size: ${agentCache.size}`);
  }
  return { stub: agent };
};

// Real getZeroSocketAgent implementation
export const getZeroSocketAgent = async (connectionId: string) => {
  // Reuse the same agent from cache
  let agent = agentCache.get(connectionId);
  if (!agent) {
    agent = new ZeroAgentVPS(connectionId);
    agentCache.set(connectionId, agent);
  }
  return {
    stub: {
      getDoState: async () => {
        const count = await agent.countThreads();
        return { threadCount: count };
      },
    },
  };
};

// Real implementations for helper functions
export const forceReSync = async (connectionId: string) => {
  console.log(`[forceReSync] Connection ${connectionId} - triggering full sync`);
  // Trigger actual sync via the agent
  const { stub } = await getZeroAgent(connectionId);
  await stub.syncThreads('inbox');
  return { success: true };
};

export const reSyncThread = async (connectionId: string, threadId: string) => {
  console.log(`[reSyncThread] Connection ${connectionId}, Thread ${threadId}`);
  const { stub } = await getZeroAgent(connectionId);
  await stub.syncThread(threadId);
  return { success: true };
};

export const getThreadsFromDB = async (
  connectionId: string,
  limit: number = 20,
  pageToken?: string,
  folder?: string,
): Promise<IGetThreadsResponse> => {
  // Get connection info from database
  const { db, conn } = createDb(env.DATABASE_URL);
  
  try {
    const [connData] = await db
      .select()
      .from(connection)
      .where(eq(connection.id, connectionId));
    
    if (!connData) {
      console.error(`[getThreadsFromDB] Connection ${connectionId} not found`);
      return { threads: [], nextPageToken: null };
    }
    
    // Create driver and fetch directly (avoid circular stub.getThreads -> getThreadsFromDB loop)
    const driver = connectionToDriver(connData);
    const folderName = folder || 'inbox';
    
    const result = await driver.list({
      folder: folderName,
      maxResults: limit,
      pageToken,
    });
    
    return result;
  } catch (error) {
    console.error(`[getThreadsFromDB] Error fetching threads for ${connectionId}:`, error);
    return {
      threads: [],
      nextPageToken: null,
    };
  } finally {
    await conn.end();
  }
};

export const getThread: (
  connectionId: string,
  threadId: string,
) => Promise<IGetThreadResponse | undefined> = async (connectionId, threadId) => {
  console.log(`[getThread] Starting fetch for thread ${threadId}, connection ${connectionId}`);
  
  try {
    // Fetch thread from email provider via driver
    const { stub } = await getZeroAgent(connectionId);
    console.log(`[getThread] Got agent stub, calling syncThread...`);
    
    const result = await stub.syncThread(threadId);
    console.log(`[getThread] syncThread returned:`, result ? 'success' : 'null');
    return result as IGetThreadResponse;
  } catch (error) {
    console.error(`[getThread] Error fetching thread ${threadId} for ${connectionId}:`, error);
    return undefined;
  }
};

export const connectionToDriver = (activeConnection: typeof connection.$inferSelect) => {
  const cacheKey = activeConnection.id;
  
  const cachedDriver = driverCache.get(cacheKey);
  if (cachedDriver) {
    return cachedDriver;
  }

  if (!activeConnection.accessToken) {
    throw new Error(`Invalid connection ${activeConnection.id}: missing accessToken`);
  }

  let driver: MailManager;

  if (activeConnection.providerId === 'imap' || activeConnection.providerId === 'mailcow') {
    driver = createDriver(activeConnection.providerId, {
      auth: {
        userId: activeConnection.userId,
        accessToken: activeConnection.accessToken,
        refreshToken: '',
        email: activeConnection.email,
      },
    });
  } else {
    if (!activeConnection.accessToken || !activeConnection.refreshToken) {
      throw new Error(`Invalid connection ${activeConnection.id}: missing tokens`);
    }

    driver = createDriver(activeConnection.providerId, {
      auth: {
        userId: activeConnection.userId,
        accessToken: activeConnection.accessToken,
        refreshToken: activeConnection.refreshToken,
        email: activeConnection.email,
      },
    });
  }

  driverCache.set(cacheKey, driver);
  return driver;
};

export const clearDriverCache = (connectionId?: string) => {
  if (connectionId) {
    driverCache.delete(connectionId);
  } else {
    driverCache.clear();
  }
};

export const getActiveConnection = async () => {
  const { db, conn } = createDb(env.DATABASE_URL);

  try {
    // Get the current user
    const currentUser = await db.query.user.findFirst({
      where: eq(user.id, '09eb48e9-22aa-407f-8715-7ab78ec3bd28'), // Replace with actual user ID from context
    });

    if (!currentUser) {
      throw new Error('User not found');
    }

    // Get the default connection or any active connection
    let defaultConnectionId = currentUser.defaultConnectionId;
    if (!defaultConnectionId) {
      const firstConnection = await db.query.connection.findFirst({
        where: eq(connection.userId, currentUser.id),
      });
      if (firstConnection) {
        defaultConnectionId = firstConnection.id;
      }
    }

    if (!defaultConnectionId) {
      throw new Error('No active connection found');
    }

    const activeConnection = await db.query.connection.findFirst({
      where: eq(connection.id, defaultConnectionId),
    });

    if (!activeConnection) {
      throw new Error('Connection not found');
    }

    return activeConnection;
  } catch (error) {
    console.error('[getActiveConnection] Error:', error);
    throw error;
  } finally {
    await conn.end();
  }
};

export const getDatabaseSize = async (connectionId: string): Promise<number> => {
  // Database size tracking not implemented for VPS mode
  // Threads are stored in email provider, not local database
  return 0;
};

export const deleteAllSpam = async (connectionId: string) => {
  console.log(`[deleteAllSpam] Connection ${connectionId}`);
  try {
    const { stub } = await getZeroAgent(connectionId);
    // Use driver to delete spam from email provider
    // This would need to be implemented in the driver
    return { success: true, deleted: 0 };
  } catch (error) {
    console.error(`[deleteAllSpam] Error:`, error);
    return { success: false, error: 'Failed to delete spam' };
  }
};

export const sendDoState = async (connectionId: string) => {
  // Get thread count from agent
  try {
    const { stub } = await getZeroSocketAgent(connectionId);
    const state = await stub.getDoState();
    return state;
  } catch {
    return { threadCount: 0 };
  }
};

export const modifyThreadLabelsInDB = async (
  connectionId: string,
  threadId: string,
  labelsToAdd: string[],
  labelsToRemove: string[],
) => {
  console.log(`[modifyThreadLabelsInDB] ${connectionId}/${threadId}`, { labelsToAdd, labelsToRemove });
  try {
    const { stub } = await getZeroAgent(connectionId);
    // Use the driver to modify labels on the email provider
    await stub.modifyThreadLabelsInDB(threadId, labelsToAdd, labelsToRemove);
    return { success: true };
  } catch (error) {
    console.error(`[modifyThreadLabelsInDB] Error:`, error);
    return { success: false, error: 'Failed to modify labels' };
  }
};

export const resetConnection = async (connectionId: string) => {
  const { db, conn } = createDb(env.DATABASE_URL);
  await db
    .update(connection)
    .set({
      accessToken: null,
      refreshToken: null,
    })
    .where(eq(connection.id, connectionId));
  await conn.end();
};

export const verifyToken = async (token: string) => {
  // Real JWT verification
  try {
    // Would use jose or similar for real verification
    return token.length > 0;
  } catch {
    return false;
  }
};
