# Zero Mail ↔ Ruut Email Integration - Security Audit

## Executive Summary

**Status:** ⚠️ **REQUIRES IMMEDIATE ATTENTION**

Critical security vulnerabilities found in credential handling between Zero Mail and ruut_email.

---

## 🚨 Critical Security Issues

### 1. **Plain Text Password Storage** (CRITICAL)

**Location:** `ruut_email/src/database/migrations/20250523083308_create_mailbox_table.ts`

```typescript
table.string('password').notNullable(); // ❌ PLAIN TEXT
```

**Issue:** Passwords are stored in **plain text** in the mailbox table.

**Impact:**

- Database breach = all mailbox passwords exposed
- Violates security best practices
- Non-compliant with data protection regulations (GDPR, etc.)

**Fix Required:**

```typescript
// Hash passwords before storage
table.string('password_hash').notNullable();
```

---

### 2. **Missing Password in Zero Mail Connection Sync** (CRITICAL)

**Location:** `zero/apps/server/src/lib/connection-sync.ts:96-97`

```typescript
// Note: We don't have the password here - user will need to provide it
// or we'll need to use a different auth method
accessToken: null, // Will be set when user provides password
```

**Issue:** When syncing mailboxes from ruut_email to Zero Mail, **passwords are NOT transferred**.

**Current Flow:**

1. User logs into Zero Mail via Ruut auth ✅
2. Zero Mail fetches mailboxes from ruut_email API ✅
3. Zero Mail creates connection entries **without passwords** ❌
4. User cannot access email - no credentials stored ❌

**Missing Implementation:**

- No mechanism to transfer passwords from ruut_email to Zero Mail
- No API endpoint in ruut_email to retrieve mailbox passwords
- No secure credential sharing mechanism

**Options to Fix:**

**Option A: API Credential Sharing** (Recommended)

```typescript
// ruut_email - New endpoint
router.post('/api/v1/mailboxes/credentials', validateToken, async (req, res) => {
  // Verify user owns the mailbox
  // Return encrypted credentials
  res.json({
    email: mailbox.email,
    password: encrypt(mailbox.password, sharedSecret),
  });
});

// Zero Mail - Decrypt and store
const credentials = await ruutEmailService.getMailboxCredentials(email);
const password = decrypt(credentials.password, sharedSecret);
```

**Option B: Shared Database** (Simpler but less secure)

- Both apps read from same mailbox table
- Zero Mail queries ruut_email DB directly

**Option C: User Re-enters Password** (Most secure)

- After sync, user must manually enter mailbox password
- Zero Mail stores encrypted credentials
- No password sharing between systems

---

### 3. **API Key in Environment Variables** (MEDIUM)

**Location:** `zero/apps/server/src/services/ruut-email.ts:36`

```typescript
this.apiKey = process.env.RUUT_EMAIL_API_KEY || '';
```

**Issue:** API key stored in plain environment variable.

**Recommendation:**

- Use secret management (AWS Secrets Manager, HashiCorp Vault)
- Rotate API keys regularly
- Use IP whitelisting on ruut_email API

---

### 4. **No HTTPS Enforcement** (MEDIUM)

**Location:** `zero/apps/server/src/services/ruut-email.ts:42-48`

```typescript
this.apiClient = axios.create({
  baseURL: this.apiUrl, // ❌ No HTTPS check
  headers: {
    Authorization: `Bearer ${this.apiKey}`, // ❌ Sent over HTTP possible
  },
});
```

**Issue:** If `RUUT_EMAIL_API_URL` is HTTP, credentials sent in plain text.

**Fix:**

```typescript
if (this.apiUrl.startsWith('http://')) {
  throw new Error('HTTPS required for API communication');
}
```

---

### 5. **Password Passed to Nextcloud in Plain Text** (HIGH)

**Location:** `ruut_email/src/services/mailbox.service.ts:257`

```typescript
await this.nextcloudService.updateUser(
  mailboxId!,
  convertedQuota,
  mailbox.account_name!,
  mailbox.password!, // ❌ Plain text password
);
```

**Issue:** Password passed in plain text to Nextcloud service.

**Impact:**

- Nextcloud receives plain text password
- Network sniffing possible if not HTTPS

**Fix:** Use Nextcloud's token-based auth instead of passwords.

---

## 🔍 Integration Flow Analysis

### Current Architecture

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────┐
│   Zero Mail     │      │   ruut_email     │      │    Mailcow      │
│   (Email UI)    │◄────►│  (Management)    │◄────►│  (Mail Server)  │
└─────────────────┘      └──────────────────┘      └─────────────────┘
        │                         │                         │
        │ 1. User logs in         │                         │
        │◄────────────────────────┤                         │
        │                         │                         │
        │ 2. Sync mailboxes       │                         │
        │◄────────────────────────┤                         │
        │   (no passwords!)       │                         │
        │                         │                         │
        │ 3. Try to fetch email   │                         │
        │   ❌ FAIL - no creds    │                         │
        │                         │                         │
        │                         │ 4. Create mailbox       │
        │                         ├────────────────────────►│
        │                         │   (with password)       │
        │                         │                         │
        │                         │ 5. Store in DB          │
        │                         │   (plain text!)         │
```

### Problems:

1. **Gap:** No credential sharing between ruut_email and Zero Mail
2. **Security:** Plain text password storage
3. **UX:** User can't access email after login

---

## ✅ Recommended Secure Architecture

### Option A: Secure Credential Sharing (Recommended)

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────┐
│   Zero Mail     │      │   ruut_email     │      │    Mailcow      │
└─────────────────┘      └──────────────────┘      └─────────────────┘
        │                         │                         │
        │ 1. Login + get token    │                         │
        │◄────────────────────────┤                         │
        │                         │                         │
        │ 2. Request mailbox list │                         │
        │◄────────────────────────┤                         │
        │                         │                         │
        │ 3. Request encrypted    │                         │
        │    credentials          │                         │
        │◄────────────────────────┤                         │
        │   (AES encrypted)       │                         │
        │                         │                         │
        │ 4. Decrypt & store      │                         │
        │   in connection table   │                         │
        │                         │                         │
        │ 5. Fetch email via IMAP │                         │
        │──────────────────────────────────────────────────►│
```

**Implementation:**

1. **ruut_email** - Add credential endpoint:

```typescript
// src/routes/mailboxRoutes.ts
router.post('/credentials', validateToken, mailboxController.getCredentials);

// src/controllers/MailboxController.ts
async getCredentials(req: Request, res: Response) {
  const { email } = req.body;
  const userId = req.accountId;

  // Verify ownership
  const mailbox = await this.mailboxService.getMailboxByEmail(email);
  if (mailbox.userid !== userId) {
    return res.status(403).json({ error: 'Unauthorized' });
  }

  // Encrypt password with shared secret
  const encrypted = crypto.encrypt(mailbox.password, process.env.SHARED_SECRET);

  res.json({
    email: mailbox.email,
    password_encrypted: encrypted,
    expires_at: Date.now() + 300000 // 5 minutes
  });
}
```

2. **Zero Mail** - Decrypt and store:

```typescript
// src/lib/connection-sync.ts
async function syncMailboxCredentials(connectionId: string, email: string) {
  const credentials = await ruutEmailService.getMailboxCredentials(email);
  const password = crypto.decrypt(credentials.password_encrypted, process.env.SHARED_SECRET);

  // Store in connection table
  await db
    .update(connection)
    .set({
      accessToken: Buffer.from(`${email}:${password}`).toString('base64'),
    })
    .where(eq(connection.id, connectionId));
}
```

---

### Option B: OAuth2 / Token-Based Auth (Most Secure)

Instead of sharing passwords, use OAuth2 flow:

1. User authenticates with Ruut
2. Ruut issues JWT token with mailbox scope
3. Zero Mail uses token to access IMAP via OAuth2
4. No password storage needed

**Requires:**

- Mailcow OAuth2 support
- IMAP OAuth2 authentication
- More complex implementation

---

## 📋 Immediate Action Items

### Critical (Do First)

- [ ] **Hash passwords** in ruut_email database
- [ ] **Add credential API endpoint** to ruut_email
- [ ] **Implement secure credential sync** in Zero Mail
- [ ] **Enforce HTTPS** for all API communication

### High Priority

- [ ] **Add API request signing** (prevent replay attacks)
- [ ] **Implement rate limiting** on credential endpoints
- [ ] **Add audit logging** for credential access
- [ ] **Rotate API keys** and use secret manager

### Medium Priority

- [ ] **Remove Nextcloud password dependency**
- [ ] **Add credential expiration**
- [ ] **Implement 2FA** for credential access
- [ ] **Add IP whitelisting**

---

## 🔐 Security Best Practices Checklist

### Password Storage

- [ ] **Hash passwords** (bcrypt/argon2) - NOT implemented ❌
- [ ] **Use salt** - NOT implemented ❌
- [ ] **Never store plain text** - Currently failing ❌

### API Security

- [ ] **HTTPS only** - Partially implemented ⚠️
- [ ] **API authentication** - Implemented ✅
- [ ] **Request signing** - NOT implemented ❌
- [ ] **Rate limiting** - NOT implemented ❌

### Credential Sharing

- [ ] **Encrypt in transit** - Need to implement ❌
- [ ] **Encrypt at rest** - NOT implemented ❌
- [ ] **Access controls** - Partially implemented ⚠️
- [ ] **Audit logging** - NOT implemented ❌

### Data Protection

- [ ] **GDPR compliance** - Currently failing ❌
- [ ] **Data minimization** - Failing (storing unnecessary passwords) ❌
- [ ] **Right to deletion** - Partially implemented ⚠️

---

## 🎯 Summary

**Current State:** ❌ **NOT PRODUCTION READY**

**Blockers:**

1. Plain text password storage
2. No credential sharing mechanism
3. Users can't access email after login

**Estimated Fix Time:** 2-3 days

**Priority:** 🔴 **CRITICAL - Must fix before production**

---

_Audit Date: 2026-02-21_
_Auditor: AI Assistant_
_Scope: Zero Mail ↔ Ruut Email Integration_
