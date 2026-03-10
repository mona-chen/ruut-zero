#!/usr/bin/env node
/**
 * Simple IMAP Test Script
 * Tests basic IMAP connectivity using imapflow
 * 
 * Usage:
 *   node test-imap-simple.js
 * 
 * Make sure to set the password:
 *   export IMAP_PASSWORD="Saintobi13*"
 */

const { ImapFlow } = require('imapflow');

const IMAP_CONFIG = {
  host: 'mail.ruut.chat',
  port: 993,
  secure: true,
  auth: {
    user: 'jin@test.ruut.chat',
    pass: process.env.IMAP_PASSWORD || 'Saintobi13*',
  },
  logger: {
    info: (...args) => console.log('[IMAP]', ...args),
    debug: (...args) => console.log('[DEBUG]', ...args),
    warn: (...args) => console.warn('[WARN]', ...args),
    error: (...args) => console.error('[ERROR]', ...args),
  },
  connectionTimeout: 30000,
  greetingTimeout: 30000,
  socketTimeout: 60000,
  tls: {
    rejectUnauthorized: true,
    servername: 'mail.ruut.chat',
  },
};

async function testImap() {
  console.log('==========================================');
  console.log('IMAP Connection Test');
  console.log('==========================================');
  console.log('Host:', IMAP_CONFIG.host);
  console.log('Port:', IMAP_CONFIG.port);
  console.log('User:', IMAP_CONFIG.auth.user);
  console.log('');

  let client;
  
  try {
    // Test 1: Create connection
    console.log('Test 1: Creating IMAP connection...');
    client = new ImapFlow(IMAP_CONFIG);
    console.log('✅ Client created');

    // Test 2: Connect
    console.log('\nTest 2: Connecting...');
    await client.connect();
    console.log('✅ Connected successfully');

    // Test 3: List folders
    console.log('\nTest 3: Listing folders...');
    const folders = await client.list();
    console.log(`✅ Found ${folders.length} folders:`);
    folders.forEach(folder => {
      console.log(`  - ${folder.name} (${folder.path})`);
    });

    // Test 4: Select INBOX
    console.log('\nTest 4: Selecting INBOX...');
    const lock = await client.getMailboxLock('INBOX');
    try {
      console.log('✅ INBOX selected');
      const mailbox = client.mailbox;
      if (mailbox) {
        console.log(`  Messages: ${mailbox.exists}`);
        console.log(`  UID Validity: ${mailbox.uidValidity}`);
        console.log(`  Next UID: ${mailbox.uidNext}`);
      }

      // Test 5: List messages if any exist
      if (mailbox && mailbox.exists > 0) {
        console.log('\nTest 5: Fetching messages...');
        const seqSet = `1:${Math.min(5, mailbox.exists)}`; // First 5 messages
        const messages = [];
        
        for await (const message of client.fetch(seqSet, {
          uid: true,
          flags: true,
          envelope: true,
          headers: ['subject', 'from', 'date'],
        })) {
          messages.push(message);
        }

        console.log(`✅ Fetched ${messages.length} messages:`);
        messages.forEach((msg, i) => {
          const subject = msg.envelope?.subject || '(no subject)';
          const from = msg.envelope?.from?.[0]?.address || '(unknown)';
          console.log(`  ${i + 1}. ${subject} - ${from}`);
        });
      } else {
        console.log('\nTest 5: Skipped (no messages in INBOX)');
      }
    } finally {
      lock.release();
      console.log('✅ Released INBOX lock');
    }

    // Test 6: Close connection
    console.log('\nTest 6: Closing connection...');
    await client.close();
    console.log('✅ Connection closed');

    console.log('\n==========================================');
    console.log('✅ All tests passed!');
    console.log('==========================================');

  } catch (error) {
    console.error('\n❌ Test failed:', error.message);
    console.error('Error code:', error.code);
    console.error('Stack:', error.stack);
    
    if (client) {
      try {
        await client.close();
      } catch (closeErr) {
        // Ignore
      }
    }
    
    process.exit(1);
  }
}

// Run the test
testImap();
