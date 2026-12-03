# REA evidence

## Identity

- REA package: `rea-agents@7.0.0`
- Runtime used for REA: ephemeral `node@24.22.1` (the host Node 24.19.0 was below REA's declared minimum)
- Target release: Notepad++ `v8.9.9.1`, commit `066c93ac06e2f8d59c5e5f442e60d8306b603163`
- Official portable archive SHA-256: `83202b830253c9011b3e89a9bafd0675eba19dd569165ef98b9ac1d699b06c83`
- Target `notepad++.exe` SHA-256: `2565e422748177dc53a47b780c5c66c4cb6d4a7bbf893f28c17b171f23874af1`
- Target format: PE32 x86, 7,794,672 bytes

## Question

For forward, case-sensitive literal **Find Next**, does reaching the end without wrap preserve the prior selection, and does enabling wrap retry from offset zero?

## Commands and evidence

Static target inspection:

```bash
npx -y --package node@24.22.1 --package rea-agents@7.0.0 \
  rea inspect-pe-imports /private/tmp/npp-portable/notepad++.exe --json
```

REA returned canonical Evidence ID `ev_89ed8902de19341bbfbf1c5ed5b82899d36fa90b58855e2ae77776f19750be73`, provider `rea-pe-imports` version `1`, confidence `observed`, authority `shipped-artifact`. It authenticated the target hash above and completely examined 21 DLLs / 627 imports, including `KERNEL32!WriteFile`, with imphash `5c62c0a5c5a387a8b269423fbd170b60`. This establishes the exact executable inspected but does not establish Find behavior.

Deep-analysis attempt:

```bash
npx -y --package node@24.22.1 --package rea-agents@7.0.0 \
  rea analyze /private/tmp/npp-portable/notepad++.exe --provider auto --json
```

Exact result category: `provider_unavailable` during `read_binary_inventory_summary`.

- Ghidra: not configured; `GHIDRA_INSTALL_DIR` unset and no `analyzeHeadless`.
- Hopper: launcher missing at `/Applications/Hopper Disassembler.app/Contents/MacOS/hopper`.
- IDA: `REA_IDA_MCP_CONFIG` not configured.
- Kuna: `REA_KUNA_COMMAND` not set; additionally the downloaded x86 PE is outside REA's verified Kuna x86-64 boundary.

`rea doctor --client codex --json` independently reported no available Ghidra, Hopper, IDA, or Kuna provider. The host had no Wine/Windows runtime, so original UI observation was also unavailable.

## Conclusion and limitation

REA was used on the hash-verified release executable and retained static PE identity/import evidence. It could not answer the behavioral question without a deep provider, and the native UI could not be run on this host. The expected selection behavior therefore comes from commit-pinned source: search begins at `cpMax`, retries from zero only when wrap is enabled, returns without selection mutation on failure, and selects the successful target. The rewrite's Playwright test proves its own behavior only; it is not presented as runtime-observed original parity.
