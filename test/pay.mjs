// Betalväg genom MCP: startar servern med PAYER_PRIVATE_KEY, köper en checkpoint
// och verifierar kvittot. Kostar $0.01 i riktiga USDC.
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const wallet = JSON.parse(fs.readFileSync(process.env.WALLET_PATH || "/home/daogeshi/.agentcash/wallet.json", "utf8"));
const BASE = process.env.NOTARY_URL || "https://radxa-intranet.tail0b8c25.ts.net";

const transport = new StdioClientTransport({
  command: "node",
  args: ["index.js"],
  env: { ...process.env, NOTARY_URL: BASE, PAYER_PRIVATE_KEY: wallet.privateKey },
  stderr: "inherit",
});
const client = new Client({ name: "pay-test", version: "1" }, { capabilities: {} });
await client.connect(transport);

const sha = process.env.HASH || (await import("node:crypto")).createHash("sha256")
  .update(`mcp-pay-${Date.now()}`).digest("hex");
console.log("hash:", sha);

const res = await client.callTool({ name: "checkpoint", arguments: { sha256: sha, label: "mcp-pay-test" } });
const text = (res.content || []).map((c) => c.text || "").join(" ");
console.log("checkpoint:", res.isError ? "FEL" : "ok", text.slice(0, 240));

let id = null;
try { id = JSON.parse(text).id; } catch { /* inte JSON */ }
if (id) {
  const v = await client.callTool({ name: "verify", arguments: { id } });
  console.log("verify:", (v.content || []).map((c) => c.text).join(" ").slice(0, 300));
}
await client.close();
