# opennotary-mcp

MCP server for a notary HTTP API: prove that a hash existed at a point in time.
Receipts carry an RFC 3161 timestamp token from an independent authority plus the
receipt's position in an append-only hash chain. Verification needs nothing from
the service — the token checks offline against the TSA's own CA.

Paid calls use **x402 v2 (USDC on Base)** or **MPP**. Verification, receipt lookup, print documents, the ledger export and the chain anchors are free.

**Trust model:** the service holds no signing key. Each receipt carries an RFC 3161
token signed by an independent time authority (DigiCert), verifiable offline against
that authority's own CA. The hash chain adds ordering, and it is *unsigned* — an
operator could rewrite it consistently — so the chain head is published hourly at
`/anchors` and stamped with OpenTimestamps. An anchor you keep cannot be retracted,
and if the chain ever disagrees with it, the anchor wins.

## Install

```bash
npx -y opennotary-mcp
```

Or add it to a host (Claude Desktop, Cursor, Hermes, any stdio MCP host):

```json
{
  "mcpServers": {
    "notary": {
      "command": "npx",
      "args": ["-y", "opennotary-mcp"],
      "env": {
        "NOTARY_URL": "https://radxa-intranet.tail0b8c25.ts.net",
        "PAYER_PRIVATE_KEY": "0x…"
      }
    }
  }
}
```

`PAYER_PRIVATE_KEY` is optional. With it, the server signs EIP-3009 authorisations
itself and pays automatically — **the payer needs no ETH for gas**, the facilitator
broadcasts. Without it, paid tools return the `402` challenge as text so the host or
the user can decide how to pay.

## Tools

| tool | price | what it does |
|---|---|---|
| `notarize` | $0.01 | timestamp one SHA-256 (or raw text) |
| `checkpoint` | $0.01 | same receipt, named for agent workflow checkpoints |
| `attest` | $0.01 | same receipt, named for attestations |
| `verify` | free | validity report: token, chain position, anchor status |
| `receipts_by_hash` | free | find your receipts by the hash you submitted |
| `receipt_document` | free | URL of a print-ready document (save as PDF) |
| `ledger` | free | CSV/JSON rows for one address: date, serial, tx, hash |
| `stats` | free | request counts and sales — check before trusting a listing |
| `anchors` | free | hourly chain-head snapshots, stamped to Bitcoin via OpenTimestamps |

Bulk pricing (up to 250 hashes in one payment) is available on the HTTP API:
`POST /notarize/bulk`, $0.24.

## What this is not

- Not proof of authorship, ownership, or that content is true — only that it existed.
- The payload never leaves your machine: only the SHA-256 reaches the service.
- Receipts are append-only and cannot be deleted. Plan for that before you buy.

## Notes for hosts

Two things worth knowing, both measured:

- Receipts are the only thing that matters: if a paid call times out, look the
  receipt up with `receipts_by_hash`. You are never charged for work that failed.
- Under load the price rises *before* a queue forms; the challenge carries
  `extra.congestionMultiplier`, so the price is always visible before signing.

MIT licensed — see [LICENSE](LICENSE). The HTTP API, the receipts and the OpenNotary
name are separate; this package is only the client.

Source: https://github.com/Tornedahl/opennotary-mcp
