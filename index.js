#!/usr/bin/env node
// Notary — MCP server (stdio)
//
// Gör notaryn till ett verktyg i en agents verktygslåda. Betalning sker med x402/MPP:
// sätt PAYER_PRIVATE_KEY i miljön så signerar servern själv (EIP-3009, ingen gas krävs
// av betalaren). Utan nyckel anropas endpointen utan betalning, och 402-utmaningen
// returneras som text så värden kan avgöra själv.
//
//   NOTARY_URL=https://radxa-intranet.tail0b8c25.ts.net
//   PAYER_PRIVATE_KEY=0x…            (valfri; aktiverar automatisk betalning)

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = process.env.NOTARY_URL || "https://radxa-intranet.tail0b8c25.ts.net";

// Betalning: laddas bara om en nyckel finns, så servern fungerar även utan mppx.
let paidFetch = null;
async function getPaidFetch() {
  if (paidFetch !== null) return paidFetch;
  const key = process.env.PAYER_PRIVATE_KEY;
  if (!key) return (paidFetch = false);
  try {
    const [{ Mppx }, { charge }, { privateKeyToAccount }] = await Promise.all([
      import("mppx/client"),
      import("mppx/evm/client"),
      import("viem/accounts"),
    ]);
    const mppx = Mppx.create({ methods: [charge({ account: privateKeyToAccount(key) })] });
    paidFetch = (url, init) => mppx.fetch(url, init);
  } catch (e) {
    process.stderr.write(`payment disabled: ${e?.message ?? e}\n`);
    paidFetch = false;
  }
  return paidFetch;
}

async function call(pathname, { method = "GET", body } = {}) {
  const url = `${BASE}${pathname}`;
  const init = { method, headers: { "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const f = await getPaidFetch();
  const res = f ? await f(url, init) : await fetch(url, init);
  const text = await res.text();
  return { status: res.status, text };
}

function asResult(r) {
  return { content: [{ type: "text", text: r.text }], isError: r.status >= 400 };
}

const server = new McpServer({ name: "OpenNotary", version: "1.3.3" });

server.registerTool(
  "notarize",
  {
    title: "Timestamp a SHA-256 (paid, $0.01)",
    description:
      "Create a receipt proving a SHA-256 existed at a point in time: RFC 3161 token from an " +
      "independent authority plus the receipt's position in an append-only hash chain. " +
      "Requires payment (x402 v2, USDC on Base). Without a payment key the 402 challenge is returned.",
    inputSchema: {
      sha256: z.string().length(64).optional().describe("64 hex chars; omit if sending text"),
      text: z.string().optional().describe("Raw text, hashed server-side"),
    },
  },
  async (args) => asResult(await call("/notarize", { method: "POST", body: args })),
);

server.registerTool(
  "corroborate",
  {
    title: "Multi-authority corroboration (paid, $0.02)",
    description:
      "The same digest is stamped in parallel by every RFC 3161 authority that answers " +
      "(DigiCert, Sectigo, rfc3161.ai.moda). Each token is returned, so a verifier does not " +
      "have to trust one authority — or us — about when it happened. One chain position, " +
      "several witnesses.",
    inputSchema: {
      sha256: z.string().length(64).optional().describe("64 hex chars; omit if sending text"),
      text: z.string().optional().describe("Raw text, hashed server-side"),
    },
  },
  async (args) => asResult(await call("/corroborate", { method: "POST", body: args })),
);

server.registerTool(
  "seal",
  {
    title: "Watermark an object (paid, $0.05)",
    description:
      "Returns a self-contained seal bundle (opennotary.seal/1) to attach to a digital object: " +
      "the object digest, one RFC 3161 token per authority that answered, the chain position, " +
      "the current published anchor and step-by-step offline verification. Nothing is concealed " +
      "— a changed byte changes the digest and the seal fails visibly. Pass `nonce` for a " +
      "blinded seal: we then stamp sha256(sha256(object) || nonce) and never learn the object's " +
      "digest, which is the only safe option for sensitive material.",
    inputSchema: {
      sha256: z.string().length(64).optional().describe("64 hex chars; omit if sending text"),
      text: z.string().optional().describe("Raw text, hashed server-side"),
      nonce: z.string().optional().describe("Secret blinding nonce; reveal later to whoever you choose"),
      attestation: z
        .object({
          signer: z.string().describe("Who attests, in their own words"),
          public_key: z.string().describe("PEM SubjectPublicKeyInfo block"),
          signature: z.string().describe("Base64 DER ECDSA signature over SHA-256 of the canonical message"),
        })
        .optional()
        .describe(
          "Counterparty attestation: 'I, <signer>, attest this commitment'. The canonical message is " +
            "opennotary.attest/1\\ncommitment=<hex>\\nsigner=<signer>\\n — sign it and paste the signature. " +
            "The bundle reports verified true/false; we never sign for the customer.",
        ),
      meta: z
        .object({ name: z.string().optional(), bytes: z.number().optional() })
        .optional()
        .describe("Optional object metadata; never written to our chain records"),
    },
  },
  async (args) => asResult(await call("/seal", { method: "POST", body: args })),
);

server.registerTool(
  "heartbeat",
  {
    title: "Liveness proof (paid, $0.005)",
    description:
      "Same RFC 3161 receipt as notarize, named for the question 'was this agent alive and " +
      "unchanged at time T?'. Send the digest of your running state. Half the price of a " +
      "one-off stamp because heartbeats are frequent.",
    inputSchema: {
      sha256: z.string().length(64).optional().describe("64 hex chars; omit if sending text"),
      text: z.string().optional().describe("Raw heartbeat payload, hashed server-side"),
    },
  },
  async (args) => asResult(await call("/heartbeat", { method: "POST", body: args })),
);

server.registerTool(
  "delivery",
  {
    title: "Delivery proof (paid, $0.01)",
    description:
      "Same RFC 3161 receipt as notarize, named for delivery disputes. Fold recipient and send " +
      "time into your digest; the receipt then proves the delivered bytes existed at that moment.",
    inputSchema: {
      sha256: z.string().length(64).optional().describe("64 hex chars of sha256(payload || recipient || sent_at)"),
      text: z.string().optional().describe("Raw payload text, hashed server-side"),
    },
  },
  async (args) => asResult(await call("/delivery", { method: "POST", body: args })),
);

server.registerTool(
  "checkpoint",
  {
    title: "Seal an agent workflow checkpoint (paid, $0.01)",
    description:
      "Same receipt as notarize, named for workflow checkpoints. Send the digest of your state; " +
      "the label is never stored — fold anything you want bound into the digest.",
    inputSchema: {
      sha256: z.string().length(64),
      label: z.string().optional().describe("Your own name for this checkpoint (not stored)"),
    },
  },
  async (args) => asResult(await call("/checkpoint", { method: "POST", body: args })),
);

server.registerTool(
  "attest",
  {
    title: "Attest that a hash existed (paid, $0.01)",
    description:
      "Same receipt as notarize, named for attestations. External references must be folded " +
      "into your own digest: sha256(artifact || reference). Nothing but the hash reaches us.",
    inputSchema: {
      sha256: z.string().length(64),
      reference: z.string().optional().describe("Optional external id (not stored)"),
    },
  },
  async (args) => asResult(await call("/attest", { method: "POST", body: args })),
);

server.registerTool(
  "verify",
  {
    title: "Verify a receipt (free)",
    description: "Checks the RFC 3161 token offline-verifiable form and the hash chain position. Free, no key.",
    inputSchema: { id: z.string().describe("Receipt id, e.g. 28ca8ecfa1484d66") },
  },
  async ({ id }) => asResult(await call(`/verify/${encodeURIComponent(id)}`)),
);

server.registerTool(
  "receipts_by_hash",
  {
    title: "Find your receipts by the hash you submitted (free)",
    description:
      "Delivery guarantee: if a paid call timed out and you never saw the reply, the receipts " +
      "are still here, keyed by the hash you already know.",
    inputSchema: { sha256: z.string().length(64) },
  },
  async ({ sha256 }) => asResult(await call(`/receipts/${encodeURIComponent(sha256)}`)),
);

server.registerTool(
  "anchors",
  {
    title: "Externally published chain anchors (free)",
    description:
      "Hourly snapshots of the notary's chain head, each stamped to Bitcoin via OpenTimestamps. " +
      "The chain is unsigned, so an operator could rewrite it consistently; an anchor you keep " +
      "cannot be retracted. Save the .txt and its .ots, then verify offline with the ots tool.",
    inputSchema: {
      file: z.string().optional().describe("Fetch one anchor document (.txt or .txt.ots); omit for the list"),
    },
  },
  async ({ file }) => asResult(await call(file ? `/anchors/${encodeURIComponent(file)}` : "/anchors")),
);

server.registerTool(
  "receipt_document",
  {
    title: "Printable receipt document (free)",
    description: "Returns the URL of a print-ready document (save as PDF) for one receipt.",
    inputSchema: { id: z.string() },
  },
  async ({ id }) => ({
    content: [{ type: "text", text: `${BASE}/receipt/${encodeURIComponent(id)}/print` }],
  }),
);

server.registerTool(
  "ledger",
  {
    title: "Receipt ledger for one address (free while measured)",
    description:
      "CSV/JSON export of the rows belonging to a single paying address: date, serial, receipt id, " +
      "sha256, amount, tx, network, anchor. No payload is ever stored.",
    inputSchema: {
      address: z.string().describe("0x-prefixed 40-hex address"),
      depth: z.enum(["30d", "90d", "365d", "all"]).optional(),
      format: z.enum(["csv", "json"]).optional(),
      limit: z.number().int().max(1000).optional(),
    },
  },
  async ({ address, depth, format, limit }) => {
    const q = new URLSearchParams({ address });
    if (depth) q.set("depth", depth);
    if (format) q.set("format", format);
    if (limit) q.set("limit", String(limit));
    return asResult(await call(`/ledger?${q}`));
  },
);

server.registerTool(
  "stats",
  {
    title: "Is this service used? (free)",
    description: "Request counts by client family, challenge count and total sales — read before you trust a catalogue listing.",
    inputSchema: {},
  },
  async () => asResult(await call("/stats")),
);

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write(`notary MCP ready · ${BASE} · payment ${process.env.PAYER_PRIVATE_KEY ? "on" : "off"}\n`);
