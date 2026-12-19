#!/usr/bin/env bun
/**
 * Deploy the Tic-Tac-Toe winners-log WASM contract to SierpinskiChain and write
 * its address into `src/lib/contract-address.ts`.
 *
 *   bash contracts/build.sh          # build contracts/artifacts/tic-tac-toe.wasm
 *   bun scripts/deploy-contract.ts   # deploy with your Fractal wallet
 *
 * The deployer is the same wallet `fractal deploy` uses:
 *   - `FRACTAL_MNEMONIC` (12/24 words), or
 *   - `~/.fractal/wallet` (written by `npx @sierpinskichain/fractal login`).
 *
 * RPC defaults to the public Fractal proxy (`/api/rpc`); override with
 * `FRACTAL_RPC` (a node URL) and `FRACTAL_RPC_TOKEN` (bearer, if that node
 * requires one).
 *
 * The contract address is deterministic — the deployer's Ed25519 key and the
 * contract name are the inputs, so redeploying the same name from the same
 * wallet replaces the bytecode at the same address:
 *
 *   Base58(blake3("sierpinski-address-v3" ‖ alg 1 ‖ len(edPub) ‖ edPub
 *                 ‖ len(name) ‖ name)) padded to 44 chars + ".sp"
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HdWallet,
  addressToPrincipal,
  contractAddressV3,
  signCallerAuthPq,
  toPublicKeyBytes,
} from "@sierpinskichain/sdk";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const CONTRACT_NAME = "tic-tac-toe";
const WASM = resolve(ROOT, "contracts/artifacts/tic-tac-toe.wasm");
const MANIFEST = resolve(ROOT, "src/lib/contract-address.ts");

// The public Fractal RPC proxy injects the node bearer token server-side and
// allow-lists the reads, `callContract` and `deployContract`.
const RPC_URL = process.env.FRACTAL_RPC ?? "https://fractal.sierpinskichain.com/api/rpc";
// Optional bearer token when pointing FRACTAL_RPC at a node directly.
const BEARER = process.env.FRACTAL_RPC_TOKEN ?? "";

function deployer(): { wallet: HdWallet; address: string } {
  let mnemonic = process.env.FRACTAL_MNEMONIC?.trim();
  if (!mnemonic) {
    const file = process.env.FRACTAL_WALLET_FILE ?? resolve(homedir(), ".fractal", "wallet");
    if (existsSync(file)) mnemonic = readFileSync(file, "utf8").trim();
  }
  if (!mnemonic) {
    throw new Error(
      "no Fractal wallet — run `npx @sierpinskichain/fractal login` or set FRACTAL_MNEMONIC",
    );
  }
  const wallet = HdWallet.fromMnemonic(mnemonic.split(/\s+/), 3);
  if (!wallet) throw new Error("could not derive the wallet from the mnemonic");
  return { wallet, address: wallet.address(0) };
}

let rpcId = 0;
async function rpc<T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(BEARER ? { Authorization: `Bearer ${BEARER}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${text.slice(0, 200)}`);
  const json = JSON.parse(text) as { result?: T; error?: { message?: string } };
  if (json.error) throw new Error(`${method}: ${json.error.message ?? text.slice(0, 200)}`);
  return (json.result ?? (json as unknown as T)) as T;
}

async function main() {
  if (!existsSync(WASM)) {
    throw new Error(`missing ${WASM} — run \`bash contracts/build.sh\` first`);
  }
  const wasm = readFileSync(WASM).toString("base64");
  const d = deployer();
  const principal = addressToPrincipal(d.address);
  const edPub = toPublicKeyBytes(d.wallet.deriveAccount(0));
  const expected = contractAddressV3(1, edPub, CONTRACT_NAME);

  const info = await rpc<{ chain_id?: number }>("getNodeInfo", {});
  const chainId = Number(info.chain_id ?? 0);
  if (!chainId) throw new Error("getNodeInfo did not return a chain_id");
  console.log(`deployer  ${d.address}`);
  console.log(`chain_id  ${chainId}`);
  console.log(`expected  ${expected}`);

  const auth = signCallerAuthPq(
    d.wallet.deriveAccount(0),
    "deployContract",
    principal,
    Date.now() * 1000,
    { chainId: BigInt(chainId) },
  );
  const result = await rpc<{
    accepted: boolean;
    contract_address?: string;
    tx_hash?: string;
    error?: string;
  }>("deployContract", {
    name: CONTRACT_NAME,
    wasm,
    // No explicit `pubkey`: the node takes the Ed25519 key from the signed
    // caller envelope (`caller_pubkey` starts with the Ed25519 key).
    caller: d.address,
    caller_principal: d.address,
    ...auth,
  });
  if (!result.accepted) {
    throw new Error(`deployContract rejected: ${result.error ?? JSON.stringify(result)}`);
  }
  if (result.contract_address !== expected) {
    throw new Error(`node returned ${result.contract_address}, expected ${expected}`);
  }
  console.log(`deployed  ${CONTRACT_NAME} → ${expected} (tx ${result.tx_hash ?? "?"})`);

  writeFileSync(
    MANIFEST,
    `// Deployed Tic-Tac-Toe winners-log contract address on SierpinskiChain.\n` +
      `// Generated by scripts/deploy-contract.ts (deployer ${d.address}).\n` +
      `// Re-run the script instead of editing this file by hand.\n` +
      `export const TICTACTOE_CONTRACT = ${JSON.stringify(expected)};\n`,
  );
  console.log(`written   ${MANIFEST}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
