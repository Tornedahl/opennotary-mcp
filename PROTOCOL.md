# OpenNotary — protokollet

Detta dokument beskriver **beviset**, inte tjänsten. Det är publicerat så att en kund,
en revisor eller en annan operatör kan kontrollera våra bevis utan att köra vår kod, och
så att vem som helst kan bygga en kompatibel implementation.

Allt här är avsiktligt tråkigt: fasta fältnamn, fasta regler, ingen tolkning.

---

## 1. Åtaganden

| Byggsten | Definition |
|---|---|
| objekt-digest | `sha256(bytes)` — 64 gemena hextecken |
| blinded commitment | `sha256(sha256(bytes) ‖ nonce)` där `nonce` är kundens hemliga sträng |
| kedjepost | `chain_hash = sha256(prev_chain_hash ‖ seq ‖ doc_sha256 ‖ …)` |
| Merkle-löv | `(seq, chain_hash)` |
| Merkle-rot | binär rot över alla löv i kedjan |
| ankarpost | `{root, fromSeq, toSeq, count, timestamp}` |

`nonce` lämnar aldrig kunden. Servern ser endast commitment. Originalets digest finns
därför **inte** i kedjan i blinded läge, och kan inte bekräftas genom gissning.

## 2. Kvittot

```json
{ "id": "133eac8d9d1a4ac2", "seq": 936, "sha256": "<hex>",
  "chain_hash": "<hex>", "prev_chain_hash": "<hex>",
  "tsa": {...}, "corroboration": [{ "tsa": "...", "tsr": "<base64 DER>", "tsq": "<base64 DER>" }],
  "corroborated_by": 3 }
```

- En post per digest, inte en per tidsstämpelmyndighet. `corroboration[]` bär **alla**
  svar; `corroborated_by` är antalet som svarade. En tyst myndighet sänker antalet,
  aldrig kvittot.
- `tsr` är en RFC 3161 `TimeStampResp` (DER, base64) och `tsq` dess förfrågan — båda
  behövs för att kunna verifiera i efterhand.

## 3. Bundlen

```json
{ "format": "opennotary.seal/1",
  "mode": "plain" | "blinded",
  "commitment": "<hex>",            // det som stämplades (i blinded: commitment)
  "object": { "sha256": "<hex>" },  // endast i plain
  "receipt": { ... },               // avsnitt 2
  "inclusion": { "leaf": "<hex>", "index": 936, "size": 936,
                 "root": "<hex>", "path": ["<hex>", ...] },
  "anchor": { "root": "<hex>", "fromSeq": 0, "toSeq": 936, "count": 937,
              "timestamp": "...", "published": true },
  "bitcoin": { "ots": true, "status": "pending" | "confirmed", "block": null },
  "attestation": { ... },           // avsnitt 5, valfri
  "does_not_prove": ["authorship", "truth of the underlying claim", "identity of the holder"] }
```

`does_not_prove` ska finnas kvar i varje bundle. Ett bevis som inte säger vad det inte
bevisar är en inbjudan till överdrift.

## 4. Verifieringsregler

Fyra kontroller, i denna ordning. Alla måste gå igenom.

1. **Digest.** `plain`: `sha256(bytes) == object.sha256`. `blinded`:
   `sha256(sha256(bytes) ‖ nonce) == commitment`. Kunden tillhandahåller `nonce`.
2. **Kedjeposition.** Vik `inclusion.path` från `leaf` med `index` som riktning;
   resultatet måste vara `inclusion.root`, och `leaf` måste vara `sha256(seq ‖ chain_hash)`
   för kvittots `seq`/`chain_hash`.
3. **Ankare.** En publicerad ankarpost måste bära `inclusion.root` med
   `fromSeq <= seq <= toSeq`. Roten är publicerad utanför bundlen (se avsnitt 6) —
   en rot som bara finns i svaret bevisar ingenting efteråt.
4. **Tidsstämplar.** Varje `tsr` verifieras mot sin myndighets certifikatkedja
   (`openssl ts -verify`), och `tsq` måste vara den förfrågan som gav `tsr`.

Utfall: `ok`, `fel` eller `ej kontrollerad`. **`ej kontrollerad` är ett giltigt svar** och
får aldrig fyllas med optimism — ett Bitcoin-ankare som ännu inte ligger i en bekräftad
block är `pending`, inte `ok`.

Referensimplementation: `opennotary-verify` (npm), exitkod 1 vid minsta avvikelse.

## 5. Motpartsattestation (valfri)

Kanoniskt meddelande, exakt dessa tre rader och avslutande nyrad:

```
opennotary.attest/1
commitment=<commitment>
signer=<namn>
```

Signaturen är ECDSA över SHA-256 av meddelandet, DER-kodad och base64-kodad. Bundlen bär:

```json
"attestation": { "signer": "...", "algorithm": "ECDSA over SHA-256 (DER signature, base64)",
                 "message": "<exakt meddelandet>", "verified": true,
                 "verify_with": "openssl dgst -sha256 -verify pub.pem -signature sig.der msg.txt" }
```

`verified` sätts av operatören vid mottagandet och är ett **påstående som kunden själv kan
kontrollera** med raden i `verify_with`. Vi signerar aldrig åt kunden.

## 6. Vad som publiceras utanför bundlen

- `/merkle/root` — aktuell rot, `size`, tidpunkt.
- `/anchors` — varje ankarpost, append-only.
- `/chain/head` — `seq` + `chain_hash`, så att en kund kan upptäcka om historiken ändrats
  bakåt (en ändrad post ger ett annat huvud).

En kund som arkiverar `/chain/head` med jämna mellanrum äger ett oberoende vittnesbörd om
att kedjan inte skrivits om. Det kostar ingenting och kräver inget förtroende för oss.

## 7. Vad protokollet inte är

- Inte ett bevis om **vem** som höll objektet, eller om innehållet är sant.
- Inte ett krav på vår tjänst: en bundle ska gå att verifiera i en byrålåda om tio år.
- Inte oföränderligt av sig självt: oföränderligheten kommer från att roten publicerats
  utanför oss (Bitcoin via OpenTimestamps, och på sikt ett register on-chain).

Licens: Apache 2.0. Namnet OpenNotary är inte licensierat — en kompatibel implementation
får inte presentera sig som OpenNotary.
