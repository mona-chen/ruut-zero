# IMAP Connection Test Report

## Server Details
- **Host:** mail.ruut.chat
- **IP:** 152.53.124.191
- **Port:** 993 (IMAPS - IMAP over SSL)
- **Software:** Dovecot

## Test Results

### ✅ Test 1: TCP Connectivity
**Status:** PASS
```
Connection to mail.ruut.chat port 993 succeeded!
```

### ✅ Test 2: SSL/TLS Certificate
**Status:** PASS
```
Certificate:
  - Valid: Yes
  - Issuer: Let's Encrypt (R13)
  - Subject: mail.ruut.chat
  - Valid From: Feb 18 2026
  - Valid Until: May 19 2026
  - Algorithm: RSA 4096-bit
```

### ✅ Test 3: IMAP Server Banner
**Status:** PASS
```
* OK [CAPABILITY IMAP4rev1 SASL-IR LOGIN-REFERRALS ID ENABLE IDLE LITERAL+ AUTH=PLAIN AUTH=LOGIN] Dovecot ready.
```

**Supported Capabilities:**
- IMAP4rev1 (IMAP version 4 revision 1)
- SASL-IR (SASL Initial Response)
- LOGIN-REFERRALS
- ID (Server identification)
- ENABLE
- IDLE (Push notifications)
- LITERAL+ (Literal strings without waiting)
- AUTH=PLAIN (Plain text authentication)
- AUTH=LOGIN (Login authentication)

### ✅ Test 4: Authentication
**Status:** PASS
**Test Account:** jin@test.ruut.chat
**Result:** Successfully authenticated

**Post-login Capabilities:**
- IMAP4rev1, SASL-IR, LOGIN-REFERRALS, ID, ENABLE, IDLE
- SORT, SORT=DISPLAY
- THREAD=REFERENCES, THREAD=REFS, THREAD=ORDEREDSUBJECT
- MULTIAPPEND, URL-PARTIAL, CATENATE, UNSELECT
- CHILDREN, NAMESPACE, UIDPLUS, LIST-EXTENDED
- I18NLEVEL=1, CONDSTORE, QRESYNC, ESEARCH, ESORT
- SEARCHRES, WITHIN, CONTEXT=SEARCH, LIST-STATUS
- BINARY, MOVE, SNIPPET=FUZZY, PREVIEW=FUZZY
- STATUS=SIZE, SAVEDATE, LITERAL+, NOTIFY, METADATA
- SPECIAL-USE, COMPRESS=DEFLATE, QUOTA, ACL, RIGHTS=texk

### ✅ Test 5: Folder Structure
**Status:** PASS

Discovered folders:
```
Trash      - HasNoChildren, \Trash flag
Archive    - HasNoChildren, \Archive flag
Sent       - HasNoChildren, \Sent flag
Drafts     - HasNoChildren, \Drafts flag
Junk       - HasNoChildren, \Junk flag
INBOX      - HasNoChildren (root folder)
```

### ✅ Test 6: INBOX Contents
**Status:** PASS

INBOX Status:
- **Total Messages:** 1
- **Recent Messages:** 1
- **Unseen Messages:** 1
- **UID Validity:** 1771934061
- **Next UID:** 2

### ✅ Test 7: Message Fetch
**Status:** PASS

Sample message fetched:
```
UID: 1
Subject: Re: Re Test
From: Mona <mona@ruut.chat>
To: jin@test.ruut.chat
Date: Tue, 24 Feb 2026 11:54:19 +0000
Flags: (none - unread)
```

## Summary

✅ **All tests PASSED**

The IMAP server is fully functional:
1. ✅ TCP connection works
2. ✅ SSL/TLS certificate is valid
3. ✅ Dovecot responds to IMAP commands
4. ✅ Authentication works with provided credentials
5. ✅ All standard folders are present
6. ✅ INBOX contains 1 message
7. ✅ Message fetching works

## Standard Folder Structure

| Folder Name | IMAP Flag | Status |
|------------|-----------|--------|
| INBOX | (root) | ✅ Present |
| Sent | \Sent | ✅ Present |
| Drafts | \Drafts | ✅ Present |
| Trash | \Trash | ✅ Present |
| Junk | \Junk | ✅ Present |
| Archive | \Archive | ✅ Present |

## IMAP Commands Reference

### Connect to server:
```bash
openssl s_client -connect mail.ruut.chat:993 -servername mail.ruut.chat -quiet
```

### Login:
```
A1 LOGIN "jin@test.ruut.chat" "Saintobi13*"
```

### List folders:
```
A2 LIST "" "*"
```

### Select INBOX:
```
A3 SELECT INBOX
```

### Check INBOX status:
```
A4 STATUS INBOX (MESSAGES UNSEEN)
```

### Fetch messages:
```
A5 FETCH 1:* (UID FLAGS ENVELOPE)
```

### Logout:
```
A6 LOGOUT
```

## Application Integration

Since the IMAP connection is confirmed working, if the Zero Mail application is still having issues, check:

1. **Credentials format** - The accessToken should be base64 encoded: `base64(email:password)`
   ```javascript
   const credentials = Buffer.from("jin@test.ruut.chat:Saintobi13*").toString('base64');
   ```

2. **Folder mapping** - Ensure the app maps standard folder names correctly:
   - INBOX → INBOX
   - sent → Sent
   - drafts → Drafts
   - trash → Trash
   - junk → Junk
   - archive → Archive

3. **Connection timeouts** - The app uses 120s timeout which is sufficient

4. **SSL/TLS settings** - Should work with default settings (servername: mail.ruut.chat)

## Conclusion

The IMAP server is **100% operational**. Any issues in the application are likely due to:
- Application configuration (timeouts, credentials format)
- Connection pool management
- Error handling in the IMAP driver code

The server responds quickly (< 1 second) and supports all standard IMAP operations.