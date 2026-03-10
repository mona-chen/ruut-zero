#!/bin/bash

# IMAP Connection Test Script
# Tests connectivity to mail.ruut.chat IMAP server

echo "=========================================="
echo "IMAP Connection Test for mail.ruut.chat"
echo "=========================================="
echo ""

# Configuration
IMAP_HOST="mail.ruut.chat"
IMAP_PORT="993"
TEST_EMAIL="jin@test.ruut.chat"
TEST_PASSWORD="${IMAP_TEST_PASSWORD:-test123}"  # Set via environment variable

echo "Host: $IMAP_HOST"
echo "Port: $IMAP_PORT"
echo "Email: $TEST_EMAIL"
echo ""

# Test 1: TCP Connectivity
echo "=========================================="
echo "Test 1: TCP Connectivity (Port 993)"
echo "=========================================="
timeout 5 bash -c "</dev/tcp/$IMAP_HOST/$IMAP_PORT" 2>/dev/null
if [ $? -eq 0 ]; then
    echo "✅ TCP connection to $IMAP_HOST:$IMAP_PORT successful"
else
    echo "❌ TCP connection to $IMAP_HOST:$IMAP_PORT failed"
    echo "   This could mean:"
    echo "   - Mail server is down"
    echo "   - Firewall blocking port 993"
    echo "   - Wrong hostname"
fi
echo ""

# Test 2: SSL/TLS Handshake
echo "=========================================="
echo "Test 2: SSL/TLS Handshake"
echo "=========================================="
echo "Testing SSL connection (timeout: 30s)..."
openssl s_client -connect $IMAP_HOST:$IMAP_PORT -servername $IMAP_HOST </dev/null 2>/dev/null | head -20 &
PID=$!
sleep 5
if kill -0 $PID 2>/dev/null; then
    echo "⚠️  SSL handshake taking longer than 5 seconds..."
    echo "   This is unusual. Normal handshake should complete in <1 second"
    kill $PID 2>/dev/null
    wait $PID 2>/dev/null
else
    wait $PID 2>/dev/null
    if [ $? -eq 0 ]; then
        echo "✅ SSL handshake successful"
    else
        echo "❌ SSL handshake failed"
    fi
fi
echo ""

# Test 3: IMAP Banner
echo "=========================================="
echo "Test 3: IMAP Server Banner"
echo "=========================================="
echo "Connecting via openssl to get IMAP banner..."
timeout 10 openssl s_client -connect $IMAP_HOST:$IMAP_PORT -servername $IMAP_HOST -quiet 2>/dev/null <<EOF | head -5
A1 LOGOUT
EOF
echo ""

# Test 4: List IMAP Folders (requires credentials)
echo "=========================================="
echo "Test 4: List IMAP Folders"
echo "=========================================="
if [ -z "$IMAP_TEST_PASSWORD" ]; then
    echo "⚠️  Skipping folder listing test"
    echo "   Set IMAP_TEST_PASSWORD environment variable to test authentication"
    echo "   Example: export IMAP_TEST_PASSWORD='your-password'"
else
    echo "Attempting to list folders..."
    timeout 30 openssl s_client -connect $IMAP_HOST:$IMAP_PORT -servername $IMAP_HOST -quiet 2>/dev/null <<EOF
A1 LOGIN "$TEST_EMAIL" "$TEST_PASSWORD"
A2 LIST "" "*"
A3 LOGOUT
EOF
    if [ $? -eq 0 ]; then
        echo "✅ Folder listing test completed"
    else
        echo "❌ Folder listing test failed or timed out"
    fi
fi
echo ""

# Test 5: Check INBOX message count
echo "=========================================="
echo "Test 5: Check INBOX Status"
echo "=========================================="
if [ -z "$IMAP_TEST_PASSWORD" ]; then
    echo "⚠️  Skipping INBOX status test"
    echo "   Set IMAP_TEST_PASSWORD environment variable"
else
    echo "Checking INBOX for messages..."
    timeout 30 openssl s_client -connect $IMAP_HOST:$IMAP_PORT -servername $IMAP_HOST -quiet 2>/dev/null <<EOF
A1 LOGIN "$TEST_EMAIL" "$TEST_PASSWORD"
A2 SELECT INBOX
A3 STATUS INBOX (MESSAGES UNSEEN)
A4 LOGOUT
EOF
    if [ $? -eq 0 ]; then
        echo "✅ INBOX status check completed"
    else
        echo "❌ INBOX status check failed or timed out"
    fi
fi
echo ""

# Test 6: Network Diagnostics
echo "=========================================="
echo "Test 6: Network Diagnostics"
echo "=========================================="
echo "DNS Resolution:"
nslookup $IMAP_HOST 2>/dev/null | grep -E "Address:|Name:" | head -3
echo ""
echo "Trace route (first 5 hops):"
traceroute -m 5 $IMAP_HOST 2>/dev/null | head -6 || echo "   traceroute not available or failed"
echo ""

# Summary
echo "=========================================="
echo "Summary"
echo "=========================================="
echo ""
echo "Common Issues:"
echo "1. 'Connection refused' - Dovecot service not running on Mailcow"
echo "2. 'Connection timeout' - Firewall blocking port 993"
echo "3. 'Authentication failed' - Wrong credentials"
echo "4. 'SSL handshake timeout' - TLS/SSL configuration issue"
echo ""
echo "To check Mailcow status:"
echo "  ssh root@mail.ruut.chat"
echo "  cd /opt/mailcow-dockerized"
echo "  docker-compose ps | grep dovecot"
echo "  docker-compose logs dovecot-mailcow | tail -50"
echo ""