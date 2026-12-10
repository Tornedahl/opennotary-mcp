// Stdio-test: startar MCP-servern som en värd skulle göra och anropar verktygen.
// Körs med: node test/stdio.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const BASE = process.env.NOTARY_URL || "https://radxa-intranet.tail0b8c25.ts.net";

const transport = new StdioClientTransport({
  command: "node",
  args: ["index.js"],
  env: { ...process.env, NOTARY_URL: BASE },
  stderr: "inherit",
});

const client = new Client({ name: "stdio-test", version: "1.0.0" }, { capabilities: {} });
await client.connect(transport);

const { tools } = await client.listTools();
console.log("verktyg:", tools.map((t) => t.name).join(", "));

const show = (label, r, n = 140) => {
  const text = (r.content || []).map((c) => c.text || "").join(" ");
  console.log(`${label} [${r.isError ? "FEL" : "ok"}]: ${text.slice(0, n).replace(/\s+/g, " ")}`);
};

show("verify", await client.callTool({ name: "verify", arguments: { id: "ea56a7f39e474a4b" } }), 200);
show("stats", await client.callTool({ name: "stats", arguments: {} }), 260);
show("receipts_by_hash", await client.callTool({
  name: "receipts_by_hash",
  arguments: { sha256: "a5e6a6acb015364b0e2d242d006cda03ed91d893b11677ba75c6214b795783d2" },
}), 120);
show("ledger", await client.callTool({
  name: "ledger",
  arguments: { address: "0x7810E24C82C5933356E9aC4E2c257535f99f3CEE", depth: "30d", format: "csv" },
}), 200);
show("receipt_document", await client.callTool({ name: "receipt_document", arguments: { id: "ea56a7f39e474a4b" } }), 120);
// Betald route utan nyckel: ska ge 402-utmaningen som text, inte krascha.
show("notarize (utan nyckel)", await client.callTool({
  name: "notarize",
  arguments: { sha256: "d01680515247841d3eb04853486eaa7f0259695a10b8c99193bf773f9dafb633" },
}), 160);

await client.close();
console.log("stdio-test klart");
