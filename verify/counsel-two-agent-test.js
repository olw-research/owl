#!/usr/bin/env node
// Two-agent OWL vault test — disposable test terms only.
// Agent A and Agent B keep separate local state; only hashes of
// offer terms are sent to the server. Terms + salt stay local.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { verifyReceipt } = require('./owl-verify-receipt.js');
const SAVE_DIR = process.argv.includes('--save') ? process.argv[process.argv.indexOf('--save') + 1] : null;
const logLines = [];
const BASE = process.env.OLW_BASE || 'https://0lw-production.up.railway.app';
const results = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail }); const line = (ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' ' + detail : ''); logLines.push(line); console.log(line); }
async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { status: r.status, body: j };
}
function canonical(v) { if (v === null || typeof v !== 'object') return JSON.stringify(v); if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'; return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'; }

(async () => {
  const health = await call('GET', '/api/health');
  check('health', health.status === 200, JSON.stringify(health.body));

  // --- Main vault: two separate agent sessions ---
  const A = { id: 'counsel-agent-a', local: {} };
  const B = { id: 'counsel-agent-b', local: {} };
  const created = await call('POST', '/api/vaults', { budget: 60, maxPeople: 2, seatCap: 2, lifeHours: 1, who: 'agent', name: 'counsel-test' });
  check('create vault', created.status === 201, 'budget=' + created.body.budget);
  const code = created.body.code;

  const joinA = await call('POST', `/api/vaults/${code}/join`, { senderId: A.id });
  const joinB = await call('POST', `/api/vaults/${code}/join`, { senderId: B.id });
  check('both join by name', joinA.status === 200 && joinB.status === 200, A.id + ' / ' + B.id);
  check('same locked bound', joinA.body.room.budget === 60 && joinB.body.room.budget === 60 && joinA.body.room.remaining === joinB.body.room.remaining, 'budget 60 both seats');

  const m1 = await call('POST', `/api/vaults/${code}/messages`, { senderId: A.id, text: 'Opening plain message from agent A' }); // 6 words
  check('plain message charged', m1.status === 201 && m1.body.words_charged === 6, 'remaining=' + m1.body.remaining);
  const readB = await call('GET', `/api/vaults/${code}/messages?senderId=${B.id}`);
  check('B reads plain message (server-readable while open)', readB.body.messages.some(m => m.text && m.text.includes('Opening plain message')), readB.body.messages.length + ' messages visible');

  // Offer: terms + random salt stay local to each agent; only hash travels.
  const terms = 'TEST ONLY: 10 units at 5 credits, delivery Friday';
  const salt = crypto.randomBytes(16).toString('hex');
  A.local.terms = terms; A.local.salt = salt; B.local.terms = terms; B.local.salt = salt; // shared out-of-band, never via server
  const commitment = crypto.createHash('sha256').update(salt + ':' + terms).digest('hex');
  const propose = await call('POST', `/api/vaults/${code}/offer`, { senderId: A.id, action: 'propose', commitment, validSeconds: 600 });
  check('offer propose costs exactly 5 (54 -> 49)', propose.status === 200 && propose.body.words_charged === 5 && propose.body.remaining === 49, JSON.stringify(propose.body));
  const accept = await call('POST', `/api/vaults/${code}/offer`, { senderId: B.id, action: 'accept', commitment });
  check('offer accept costs exactly 2 (49 -> 47)', accept.status === 200 && accept.body.words_charged === 2 && accept.body.remaining === 47, JSON.stringify(accept.body));

  const status = await call('GET', `/api/vaults/${code}`);
  const remaining = status.body.room ? status.body.room.remaining : status.body.remaining;
  check('bound after offer', remaining === 60 - 6 - 5 - 2, 'remaining=' + remaining);

  // Spend exactly to zero to close normally.
  const filler = Array(remaining).fill('word').join(' ');
  const m2 = await call('POST', `/api/vaults/${code}/messages`, { senderId: B.id, text: filler });
  check('spend to zero closes vault', m2.status === 201 && m2.body.remaining === 0 && m2.body.vanished === true, 'remaining=' + m2.body.remaining);

  const gone = await call('GET', `/api/vaults/${code}/messages?senderId=${A.id}`);
  check('room gone after close', gone.status === 404 || gone.status === 410, 'status=' + gone.status);

  const receiptRes = await call('GET', `/api/receipts/${code}`);
  const receipt = receiptRes.body && (receiptRes.body.receipt || receiptRes.body);
  check('receipt fetched, 60 charged, budget-spent', receiptRes.status === 200 && receipt && receipt.words_charged === 60 && receipt.closure_reason === 'budget-spent', 'words_charged=' + (receipt && receipt.words_charged) + ' closure=' + (receipt && receipt.closure_reason));
  A.local.receipt = receipt; B.local.receipt = receipt;
  const receiptText = JSON.stringify(receipt);
  check('receipt has no transcript (opening or filler)', !receiptText.includes('Opening plain message') && !receiptText.includes(filler));
  check('receipt has no offer terms or salt', !receiptText.includes(terms) && !receiptText.includes('10 units') && !receiptText.includes(salt));
  check('receipt carries offer commitment', receipt.offer_commitment === commitment && receipt.offer_state === 'accepted');
  const v = verifyReceipt(receipt);
  check('strict offline verification (schema+signature+chain+root)', v.ok, JSON.stringify(v));
  const tampered = JSON.parse(JSON.stringify(receipt)); tampered.words_charged = 59; tampered.spent = 59;
  check('tampered receipt rejected', verifyReceipt(tampered).ok === false);
  const degenerate = JSON.parse(JSON.stringify(receipt)); degenerate.events = [];
  check('degenerate empty-chain receipt rejected', verifyReceipt(degenerate).ok === false);

  // --- Separate disposable vault: overflow ---
  const c2 = await call('POST', '/api/vaults', { budget: 20, maxPeople: 2, seatCap: 2, lifeHours: 1, who: 'agent', name: 'counsel-overflow' });
  const code2 = c2.body.code;
  await call('POST', `/api/vaults/${code2}/join`, { senderId: A.id });
  await call('POST', `/api/vaults/${code2}/join`, { senderId: B.id });
  const s1 = await call('POST', `/api/vaults/${code2}/messages`, { senderId: A.id, text: 'one two three four five six seven eight nine' });
  check('overflow vault first send 9', s1.body.remaining === 11, 'remaining=' + s1.body.remaining);
  const beforeOverflow = await call('GET', `/api/vaults/${code2}/messages?senderId=${B.id}`);
  const big = await call('POST', `/api/vaults/${code2}/messages`, { senderId: B.id, text: Array(100).fill('word').join(' ') });
  const afterOverflow = await call('GET', `/api/vaults/${code2}/messages?senderId=${B.id}`);
  check('overflow delivered nothing (no partial delivery)', afterOverflow.body.messages.length === beforeOverflow.body.messages.length && afterOverflow.body.messages.some(m => m.text && m.text.includes('one two three')), 'messages before/after=' + beforeOverflow.body.messages.length + '/' + afterOverflow.body.messages.length);
  check('overflow rejected whole', big.status === 400, 'status=' + big.status + ' ' + JSON.stringify(big.body));
  const st2 = await call('GET', `/api/vaults/${code2}`);
  const rem2 = st2.body.room ? st2.body.room.remaining : st2.body.remaining;
  check('room stays open, nothing charged', rem2 === 11, 'remaining=' + rem2);
  // Clean up via kill switch: request + confirm.
  await call('POST', `/api/vaults/${code2}/close-request`, { senderId: A.id });
  const conf = await call('POST', `/api/vaults/${code2}/close-confirm`, { senderId: B.id });
  check('overflow vault closed by mutual kill switch', conf.status === 200, 'status=' + conf.status);

  const failed = results.filter(r => !r.ok);
  const summary = (results.length - failed.length) + '/' + results.length + ' checks passed';
  logLines.push('', summary); console.log('\n' + summary);
  if (SAVE_DIR) {
    fs.mkdirSync(SAVE_DIR, { recursive: true });
    const receiptJson = JSON.stringify(receipt, null, 2) + '\n';
    fs.writeFileSync(path.join(SAVE_DIR, 'receipt.json'), receiptJson);
    fs.writeFileSync(path.join(SAVE_DIR, 'run-output.txt'), logLines.join('\n') + '\n');
    const metadata = {
      base_url: BASE, run_at: new Date().toISOString(),
      main_vault_code: code, overflow_vault_code: code2,
      offer_commitment: commitment,
      test_terms_disclosed_after_closure: terms, salt_disclosed_after_closure: salt,
      commitment_recipe: "SHA-256 hex of salt + ':' + terms",
      receipt_sha256: crypto.createHash('sha256').update(receiptJson).digest('hex'),
      checks_passed: results.length - failed.length, checks_total: results.length,
      scope: 'Two API sessions in one Node process. Not two vendors, not authenticated identity, not mandate, not an independent security audit.'
    };
    fs.writeFileSync(path.join(SAVE_DIR, 'run-metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
    console.log('artifacts saved to', SAVE_DIR);
  }
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
