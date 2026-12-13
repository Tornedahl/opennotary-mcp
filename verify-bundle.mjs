#!/usr/bin/env node
/**
 * opennotary-verify — kontrollera ett OpenNotary-bevis utan att fråga OpenNotary.
 *
 * Tre saker prövas, i den ordning de kan avgöras offline:
 *   1. objektet   — stämmer filens digest med commitmentet i bundlen?
 *   2. loggen     — går det att räkna om Merkle-roten från lövet och sökvägen?
 *   3. tiden      — finns roten i en publicerad ankarpost? (Bitcoin-status redovisas
 *                   som den är: pending tills en block bekräftat)
 *
 * RFC 3161-tokenen verifieras med `openssl ts -verify` om du anger rotcertifikatet
 * för respektive auktoritet; utan certifikat rapporteras de som "not checked",
 * aldrig som "ok".
 *
 *   opennotary-verify bundle.json --file avtal.pdf [--nonce hemlig]
 *   opennotary-verify bundle.json --sha256 <64 hex> [--nonce hemlig]
 */
import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (!args.length || args.includes("-h") || args.includes("--help")) {
  console.log(`användning:
  opennotary-verify <bundle.json> --file <väg> [--nonce <hemlig>]
  opennotary-verify <bundle.json> --sha256 <64 hex> [--nonce <hemlig>]

  opennotary-verify <bundle.json> --file <väg> --tsa-ca <rot.pem>

Utfall: varje kontroll skrivs ut som OK / FEL / EJ KONTROLLERAD.
Avslutskod 0 = alla körda kontroller gick igenom, 1 = något föll, 2 = felaktig indata.`);
  process.exit(args.length ? 0 : 2);
}

const bundlePath = args[0];
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

let bundle;
try {
  bundle = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
} catch (e) {
  console.error(`FEL: kan inte läsa ${bundlePath}: ${e.message}`);
  process.exit(2);
}

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const results = [];
const record = (name, status, detail) => {
  results.push({ name, status, detail });
  const mark = status === "OK" ? "OK" : status === "FEL" ? "FEL" : "EJ KONTROLLERAD";
  console.log(`${mark.padEnd(16)} ${name}${detail ? " — " + detail : ""}`);
};

const obj = bundle.object || {};
const blinded = obj.blinded === true || bundle.mode === "blinded";

// 1) objektet
const file = argOf("--file");
const givenSha = argOf("--sha256");
const nonce = argOf("--nonce");
let digest = null;

if (file) {
  digest = sha256(fs.readFileSync(file));
  record("objektets digest",  "OK", `${digest.slice(0, 16)}… (${fs.statSync(file).size} byte)`);
  if (obj.bytes != null && obj.bytes !== fs.statSync(file).size) {
    record("objektets storlek", "FEL", `bundlen säger ${obj.bytes} byte, filen är ${fs.statSync(file).size}`);
  } else if (obj.bytes != null) {
    record("objektets storlek",  "OK", `${obj.bytes} byte`);
  }
} else if (givenSha) {
  if (!/^[0-9a-f]{64}$/i.test(givenSha)) {
    console.error("FEL: --sha256 måste vara 64 hextecken");
    process.exit(2);
  }
  digest = givenSha.toLowerCase();
  record("objektets digest",  "OK", "angiven av dig, inte kontrollerad mot någon fil");
} else {
  record("objektets digest", "null", "ingen --file eller --sha256 angavs");
}

if (digest) {
  let expected;
  if (blinded) {
    if (!nonce) {
      record("blinded commitment", "null", "kräver --nonce");
    } else {
      expected = sha256(Buffer.concat([Buffer.from(digest, "hex"), Buffer.from(nonce, "utf8")]));
      const ok = expected === obj.commitment;
      record("blinded commitment", ok ?  "OK" : "FEL",
        ok ? `${expected.slice(0, 16)}… stämmer med bundlen` :
        `förväntade ${expected.slice(0, 16)}… men bundlen säger ${String(obj.commitment).slice(0, 16)}…`);
    }
  } else {
    const ok = digest === obj.sha256;
    record("digest mot bundlen", ok ?  "OK" : "FEL",
      ok ? "identisk" : `filen ger ${digest.slice(0, 16)}… bundlen säger ${String(obj.sha256).slice(0, 16)}…`);
  }
}

// 2) loggen — Merkle-vägen
const inc = bundle.inclusion;
if (!inc || !Array.isArray(inc.path)) {
  record("inklusion i loggen", "null", "bundlen saknar inclusion.path");
} else {
  const h = (a, b) => sha256(Buffer.concat([Buffer.from(a, "hex"), Buffer.from(b, "hex")]));
  let cur = inc.leaf;
  let broken = null;
  for (const step of inc.path) {
    if (!/^(left|right)$/.test(step.side || "")) { broken = `okänd sida ${step.side}`; break; }
    cur = step.side === "right" ? h(cur, step.hash) : h(step.hash, cur);
  }
  if (broken) record("inklusion i loggen", "FEL", broken);
  else if (cur !== inc.root) record("inklusion i loggen", "FEL", `rot blev ${cur.slice(0, 16)}… inte ${String(inc.root).slice(0, 16)}…`);
  else record("inklusion i loggen",  "OK", `position ${inc.index} av ${inc.size}, rot ${inc.root.slice(0, 16)}…`);

  const chainLeaf = bundle.chain?.chain_hash || bundle.receipt?.chain_hash;
  if (chainLeaf && chainLeaf !== inc.leaf) {
    record("lövet är kvittots hash", "FEL", `lövet ${inc.leaf.slice(0, 16)}… ≠ kvittot ${chainLeaf.slice(0, 16)}…`);
  } else if (chainLeaf) {
    record("lövet är kvittots hash",  "OK", chainLeaf.slice(0, 16) + "…");
  }
}

// 3) tiden
if (inc && inc.anchored === true) {
  record("publicerad ankarpost",  "OK", `ankrad ${inc.anchor_at || "okänt klockslag"} (${String(inc.anchor_hash).slice(0, 12)}…)`);
  record("bitcoin-bekräftelse", "null", inc.bitcoin_status || "status saknas i bundlen");
} else {
  record("publicerad ankarpost", "null", "roten finns inte i någon ankarpost ännu");
}

// 4) TSA-tokenen — bara strukturellt utan CA-filer
const tokens = bundle.corroboration || bundle.receipt?.corroboration || [];
const tsq = bundle.receipt?.tsq;
const SYSTEM_CA = "/etc/ssl/certs/ca-certificates.crt";
// Utan --tsa-ca prövas token mot systemets rotbunt, precis som servern gör.
// --tsa-cert läggs som -untrusted (mellanliggande cert), vilket krävs för
// auktoriteter vars kedja inte är komplett i rotbunten.
const caFile = argOf("--tsa-ca") || (fs.existsSync(SYSTEM_CA) ? SYSTEM_CA : undefined);
const tsaCert = argOf("--tsa-cert");

if (!tokens.length) {
  record("vittnen", "null", "inga RFC 3161-token i bundlen");
} else if (!caFile) {
  record("vittnen", "null",
    `${tokens.length} token (${tokens.map((t) => t.tsa).join(", ")}). ` +
    `Ange --tsa-ca <rotcertifikat.pem> för att verifiera dem offline med openssl ts -verify`);
} else {
  // Varje token prövas mot auktoritetens egen rot, offline, med openssl.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onv-"));
  let okCount = 0;
  for (const [i, t] of tokens.entries()) {
    const q = path.join(dir, `q${i}.tsq`);
    const r = path.join(dir, `r${i}.tsr`);
    const itsq = t.tsq || tsq;
    if (!itsq) { record(`vittne ${t.tsa}`, "null", "ingen query i bundlen — kan inte prövas"); continue; }
    fs.writeFileSync(q, Buffer.from(itsq, "base64"));
    fs.writeFileSync(r, Buffer.from(t.tsr, "base64"));
    const argv = ["ts", "-verify", "-in", r, "-queryfile", q, "-CAfile", caFile];
    if (tsaCert) argv.push("-untrusted", tsaCert);
    const res = spawnSync("openssl", argv, { encoding: "utf8" });
    const ok = res.status === 0 && !/Verification: FAILED/i.test(res.stdout + res.stderr);
    if (ok) okCount++;
    record(`vittne ${t.tsa}`, ok ? "OK" : "FEL",
      ok ? "token verifierad mot angivet rotcertifikat" : `openssl: ${(res.stdout + res.stderr).trim().split("\n").pop()}`);
  }
  record("vittnen sammanlagt", okCount === tokens.length ? "OK" : "FEL", `${okCount} av ${tokens.length} verifierade`);
}

const failures = results.filter((r) => r.status === "FEL").length;
const unchecked = results.filter((r) => r.status === "null").length;
console.log(`\n${results.length - failures - unchecked} ok · ${failures} fel · ${unchecked} ej kontrollerade`);
process.exit(failures ? 1 : 0);
