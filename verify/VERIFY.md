# OWL — Verify This Bundle

29 December 2026 · OLW Research
Claim, precisely: **repeatable, independently checkable functional
verification.** Not yet independently reproduced, not security
audited, not cross-vendor proven, not authenticated agreement, not
persistent OWL issuer proof.

## Requirements

Node.js 18 or newer (built-in `fetch`). No npm dependencies.
Bundle produced with Node v24.22.1.

## File digests (SHA-256)

```
ab10bdf8848a7d3186aaa4fc90b5dd7557a4510faebe4a74d5e7b5be35723cae  counsel-two-agent-test.js
c745bc3abe8da3aae7fd5ae6f0846ec3c35e956e293fe1dda3b1c9293e168b8c  owl-verify-receipt.js
fc722101d3fe1ebb60452019161b5617590165de8b666688324ed4df15a8be1e  receipt.json
```

Check them: `sha256sum counsel-two-agent-test.js owl-verify-receipt.js receipt.json`

## 1. Verify the saved receipt offline

```bash
node owl-verify-receipt.js receipt.json
```

Expected:

```json
{ "ok": true, "errors": [], "signature": "VALID", "events": 8 }
RECEIPT VALID
```

Exit code 0. No server request is made.

## 2. Negative controls

Tamper with any signed field (for example set `words_charged` to
59) or empty the `events` array in a copy of `receipt.json`, then
re-run the verifier. Expected: `"ok": false`, `RECEIPT INVALID`,
exit code 1. Both controls are also asserted inside the runner.

## 3. Recompute the offer commitment

`run-metadata.json` discloses the disposable test terms and salt
after closure. Recipe: SHA-256 hex of `salt + ':' + terms`. The
result must equal `offer_commitment` in both `receipt.json` and
`run-metadata.json`:

```
aa675f26ad81abb889541a8b84de5e6cc1ac7905721feee5d1844eaca9334e40
```

## 4. Re-run the full test yourself

```bash
node counsel-two-agent-test.js
# optional, preserve your own artifacts:
node counsel-two-agent-test.js --save my-run-artifacts
# optional, another server:
OLW_BASE=<url> node counsel-two-agent-test.js
```

Expected: `23/23 checks passed`, exit code 0. The runner contacts
only the configured OWL base URL (default
https://0lw-production.up.railway.app), creates two disposable
vaults with nonsensitive test terms, and closes both. No payment
or provider API key is required.

## Scope limitations — read before citing

- Two API sessions in one Node process, seat-name separation.
  Not two independent computers, trust domains, or model vendors.
- Plain room messages are server-readable while the vault is open.
  "Proof without memory" is not end-to-end encryption.
- The receipt proves the close and a matching offer commitment.
  It does not reconstruct the transcript or agreement text, and
  the precise content claim is that the tested plaintext artifacts
  are absent from the receipt — not that it reveals no information
  whatsoever.
- Key-ID binding is not persistent issuer attribution. The receipt
  proves its signed contents are unaltered and internally
  consistent under the key it carries; it does not by itself prove
  OWL rather than another key generator issued it. A pinned,
  published, persistent signing key is roadmap, before high-value
  use.
- No authenticated identity, mandate, or independently trusted
  closing time yet. Seat names are labels.
- Experimental. Free public beta from 1 January 2027. Not yet
  production-ready for high-value work. No independent security
  audit has been performed.
- A server restart destroys open vaults, re-entry doors and the
  ephemeral signing key. Saved receipts remain verifiable offline
  via the public key each receipt carries.

Branding, intentional: OWL is the name. `0lw` (zero–l–w) is the
address. Built by OLW Research.
