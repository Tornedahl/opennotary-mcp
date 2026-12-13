#!/usr/bin/env python3
"""Innan något publiceras utåt: leta hemligheter i spårade filer OCH i hela historiken.

En nyckel som en gång hamnat i en commit finns där för alltid — en efterhandsborttagning
städar arbetskatalogen, inte historiken. Därför scannas både nuet och det förflutna.

    python3 ops/prepublish_secret_scan.py [repo]      # exit 1 = publicera INTE

Träffar delas i två klasser:
  BLOCK  — ser ut som en riktig hemlighet. Publicering stoppas.
  KÄNT   — publik testnyckel (Hardhat/Anvil konto #0 m.fl.) som vi medvetet använder.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

BLOCK = [
    ("privat nyckel (PEM)", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----")),
    ("AWS-nyckel", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub-token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b")),
    ("npm-token", re.compile(r"\bnpm_[A-Za-z0-9]{36}\b")),
    ("OpenAI/DeepSeek-liknande", re.compile(r"\bsk-[A-Za-z0-9]{32,}\b")),
    ("Slack-token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("JWT", re.compile(r"\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.")),
    ("hex tilldelad hemlig variabel",
     re.compile(r"(?i)\b[A-Z0-9_]*(?:PRIVATE_KEY|SECRET|API_KEY|MNEMONIC|SEED|PASSWORD|TOKEN)[A-Z0-9_]*\s*[:=]\s*['\"]?(?:0x)?[0-9a-fA-F]{40,}")),
    ("lång base64 tilldelad hemlig variabel",
     re.compile(r"(?i)\b[A-Z0-9_]*(?:SECRET|API_KEY|TOKEN|PASSWORD)[A-Z0-9_]*\s*[:=]\s*['\"][A-Za-z0-9+/]{40,}={0,2}")),
]

KNOWN_HEX = {
    # Hardhat/Anvil publika konto #0 (0x7E5F4552…395Bdf) — känd för alla, aldrig finansierad.
    # Används som dev-nyckel i facilitator/secrets.env.example och får därför passera.
    "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
}
KNOWN = [
    re.compile(r"\b(?:x{4,}|[X*]{6,}|REDACTED|PLACEHOLDER|\$\{[A-Z_]+\})\b"),
]

# Filer vars innehåll är certifikat/kedjor, inte hemligheter
ALLOW_PATH = re.compile(r"(?i)(cacert\.pem|tsa\.crt|\.example$|package-lock\.json|LICENSE|NOTICE|\.md$)")


def git(repo: Path, *args: str, check: bool = False) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True,
                          text=True, check=check).stdout


def scan_text(text: str, where: str, hits: list) -> None:
    for name, rx in BLOCK:
        for m in rx.finditer(text):
            frag = m.group(0)
            hexval = re.search(r"0x([0-9a-fA-F]{64})", frag)
            if hexval:
                h = hexval.group(1).lower()
                if h in KNOWN_HEX:
                    continue      # publik testnyckel, medvetet använd
                if re.fullmatch(r"0{8,}[0-9a-f]{0,56}", h):
                    continue      # platshållare (0x000…0001), inte en nyckel
            if any(k.search(frag) for k in KNOWN):
                continue
            hits.append((where, name, frag[:24] + "…"))


def main() -> int:
    repo = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
    if not (repo / ".git").exists():
        print(f"FEL: {repo} är inget git-repo")
        return 2
    hits: list = []

    tracked = [f for f in git(repo, "ls-files").splitlines() if f]
    for f in tracked:
        if ALLOW_PATH.search(f):
            continue
        try:
            scan_text((repo / f).read_text(errors="ignore"), f"fil:{f}", hits)
        except (OSError, UnicodeError):
            pass

    # historiken: alla diffar, alla grenar — en borttagen nyckel ligger kvar här
    for chunk in git(repo, "log", "--all", "-p", "--full-history", "-U0").split("\n@@ "):
        pass  # normalisera bort hunk-huvuden nedan
    history = git(repo, "log", "--all", "-p", "--full-history")
    current = "?"
    for line in history.splitlines():
        if line.startswith("commit "):
            current = line.split()[1][:7]
        elif line.startswith("+") and not line.startswith("+++"):
            scan_text(line, f"historik:{current}", hits)

    print(f"spårade filer: {len(tracked)}  ·  commits: {len(git(repo, 'rev-list', '--all').split())}")
    if not hits:
        print("RENT — inga hemligheter i nuet eller i historiken")
        return 0
    for where, name, frag in hits:
        print(f"BLOCK  {where:28} {name:34} {frag}")
    print(f"\n{len(hits)} träff(ar). Publicera INTE förrän de är borta ur historiken också.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
