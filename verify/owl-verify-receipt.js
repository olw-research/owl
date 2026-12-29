#!/usr/bin/env node
// OWL receipt v2 strict verifier — offline, no dependencies.
// Usage: node owl-verify-receipt.js receipt.json
// Verifies: schema, Ed25519 signature, hash-chained events,
// initial prev derivation, event root, server key id.
// Honest scope: proves the receipt is internally consistent and
// unaltered since signing by the key it carries. It does not by
// itself prove OWL issued it (that needs a pinned/published server
// key), nor identity, mandate, or agreement text.
'use strict';
const fs = require('fs');
const crypto = require('crypto');

function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
function sha256hex(text) { return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex'); }
const HEX64 = /^[0-9a-f]{64}$/;
const HEX16 = /^[0-9a-f]{16}$/;

function verifyReceipt(r) {
  const errors = [];
  const fail = (m) => errors.push(m);
  if (!r || typeof r !== 'object' || Array.isArray(r)) return { ok: false, errors: ['receipt is not an object'] };

  // Schema
  if (r.v !== '0lw-receipt-v2') fail('v must be 0lw-receipt-v2');
  if (typeof r.protocol_version !== 'string' || !r.protocol_version) fail('protocol_version missing');
  if (typeof r.counting_rules !== 'string' || !r.counting_rules) fail('counting_rules missing');
  if (typeof r.room !== 'string' || !r.room) fail('room missing');
  if (r.room_id !== r.room) fail('room_id must equal room');
  if (!HEX64.test(r.room_parameters_hash || '')) fail('room_parameters_hash must be 64 hex');
  if (!Number.isInteger(r.budget) || r.budget < 1) fail('budget must be positive integer');
  if (!Number.isInteger(r.words_charged) || r.words_charged < 0 || r.words_charged > r.budget) fail('words_charged out of range');
  if (r.spent !== r.words_charged) fail('spent must equal words_charged');
  if (!Number.isInteger(r.bytes_charged) || r.bytes_charged < 0) fail('bytes_charged must be nonnegative integer');
  if (!Number.isInteger(r.final_event_sequence) || r.final_event_sequence < 0) fail('final_event_sequence invalid');
  if (typeof r.events_truncated !== 'boolean') fail('events_truncated must be boolean');
  if (!HEX64.test(r.message_event_root || '')) fail('message_event_root must be 64 hex');
  if (!Array.isArray(r.events) || r.events.length === 0) fail('events must be a nonempty array');
  if (!Array.isArray(r.agreement_commitments)) fail('agreement_commitments must be an array');
  for (const c of r.agreement_commitments || []) {
    if (!HEX16.test(c.seat || '')) fail('commitment seat tag must be 16 hex');
    if (!HEX64.test(c.commitment || '')) fail('commitment must be 64 hex');
  }
  if (typeof r.agreement_matched !== 'boolean') fail('agreement_matched must be boolean');
  if (!['none', 'open', 'accepted', 'lapsed'].includes(r.offer_state)) fail('offer_state invalid');
  if (r.offer_state === 'accepted' && !HEX64.test(r.offer_commitment || '')) fail('accepted offer needs 64-hex commitment');
  if (r.offer_state !== 'accepted' && r.offer_commitment !== null) fail('offer_commitment must be null unless accepted');
  if (!HEX16.test(r.server_key_id || '')) fail('server_key_id must be 16 hex');
  if (typeof r.closure_reason !== 'string' || !r.closure_reason) fail('closure_reason missing');
  if (r.reason !== r.closure_reason) fail('reason must equal closure_reason');
  if (Number.isNaN(Date.parse(r.closure_time || ''))) fail('closure_time must be a date');
  if (typeof r.sig !== 'string' || !r.sig) fail('sig missing');
  if (typeof r.receiptKey !== 'string' || !r.receiptKey) fail('receiptKey missing');
  if (errors.length) return { ok: false, errors };

  // Key id binds to the carried public key
  if (sha256hex(r.receiptKey).slice(0, 16) !== r.server_key_id) fail('server_key_id does not match receiptKey');

  // Signature over canonical body (sig + receiptKey excluded)
  const { sig, receiptKey, ...body } = r;
  let sigOk = false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(receiptKey, 'base64'), format: 'der', type: 'spki' });
    sigOk = crypto.verify(null, Buffer.from(canonical(body), 'utf8'), key, Buffer.from(sig, 'base64url'));
  } catch (e) { fail('signature verification error: ' + e.message); }
  if (!sigOk) fail('signature INVALID');

  // Event chain: contiguous seq, types, initial prev, links, root
  const initialPrev = sha256hex(r.protocol_version + ':' + r.room_parameters_hash);
  let prev = null;
  r.events.forEach((e, i) => {
    if (!e || typeof e !== 'object') { fail('event ' + i + ' not an object'); return; }
    if (e.seq !== i) fail('event seq gap at index ' + i);
    if (typeof e.type !== 'string' || !e.type) fail('event ' + i + ' type missing');
    if (!HEX64.test(e.prev || '')) fail('event ' + i + ' prev must be 64 hex');
    if (!HEX64.test(e.hash || '')) fail('event ' + i + ' hash must be 64 hex');
    if (i === 0 && e.prev !== initialPrev) fail('first event prev does not match derived initial prev');
    if (i > 0 && e.prev !== prev) fail('event ' + i + ' prev does not link to previous hash');
    const { hash, ...rest } = e;
    if (sha256hex(canonical(rest)) !== hash) fail('event ' + i + ' hash mismatch');
    prev = hash;
  });
  if (!r.events_truncated) {
    if (r.final_event_sequence !== r.events.length - 1) fail('final_event_sequence does not match event list');
    if (prev !== r.message_event_root) fail('message_event_root does not match final event hash');
  }
  const last = r.events[r.events.length - 1];
  if (last.type !== 'closure') fail('last event must be closure');

  return { ok: errors.length === 0, errors, signature: sigOk ? 'VALID' : 'INVALID', events: r.events.length };
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node owl-verify-receipt.js receipt.json'); process.exit(2); }
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = verifyReceipt(receipt);
  console.log(JSON.stringify(result, null, 2));
  console.log(result.ok ? 'RECEIPT VALID' : 'RECEIPT INVALID');
  process.exit(result.ok ? 0 : 1);
}
module.exports = { verifyReceipt, canonical, sha256hex };
