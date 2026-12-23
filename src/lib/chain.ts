/**
 * Chain wiring for the TicTacToe app.
 *
 * The site is a static export on Fractal (`https://tic-tac-toe.spcapp.dev`).
 * RPC goes same-origin to `/api/rpc` — the `fractal-host` Worker forwards that
 * path for site hosts to the Fractal RPC proxy (which injects the node bearer
 * and allow-lists the methods). No token lives in the browser.
 *
 * A visitor can sign in with TriWallet (`./wallet.ts`); the wallet then signs
 * the `callContract` that logs a win over the node's contract preimage. Without
 * a connected wallet, each browser falls back to a guest wallet (16-byte
 * entropy → v3 hybrid key, kept in localStorage) that signs the same call. The
 * contract does not care who the recorder is beyond storing the address in the
 * record.
 */
import {
  ContractClient,
  HdWallet,
  PQ_ALG,
  SierpinskiClient,
  signContractCallPq,
  signCallerAuthPq,
} from "@sierpinskichain/sdk";
import { TICTACTOE_CONTRACT } from "./contract-address";
import { signWithTriWallet, type TriWalletSession } from "./wallet";

const GUEST_KEY = "spc-ttt.wallet.v1";
const NONCE_KEY = "spc-ttt.wallet.nonce";

const isBrowser = typeof window !== "undefined";

/** Same-origin RPC base. The SDK appends `/rpc` → POST `/api/rpc/rpc`. */
function rpcBase(): string {
  return `${window.location.origin}/api/rpc`;
}

let cachedChainId: number | null = null;

/** The node's chain id (via `getNodeInfo`), cached for the page's lifetime. */
export async function chainId(): Promise<number> {
  if (cachedChainId !== null) return cachedChainId;
  const res = await rawRpc<{ chain_id?: number }>("getNodeInfo", {});
  const id = Number(res?.chain_id ?? 0);
  if (!id) throw new Error("the node did not report a chain id");
  cachedChainId = id;
  return id;
}

/** Direct JSON-RPC POST to the same-origin proxy (unwraps `.result`). */
export async function rawRpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${rpcBase()}/rpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error) throw new Error(json.error.message ?? `${method} failed`);
  return json.result as T;
}

function client(): ContractClient {
  return new ContractClient({ nodeUrl: rpcBase() });
}

// ── guest wallet ─────────────────────────────────────────────────────────────

function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export interface GuestWallet {
  wallet: HdWallet;
  address: string;
}

/** The browser's guest wallet: created on first use, persisted in localStorage. */
export function getGuestWallet(): GuestWallet | null {
  if (!isBrowser) return null;
  let hex = window.localStorage.getItem(GUEST_KEY);
  if (!hex) {
    const entropy = new Uint8Array(16);
    window.crypto.getRandomValues(entropy);
    hex = bytesToHex(entropy);
    window.localStorage.setItem(GUEST_KEY, hex);
  }
  const wallet = HdWallet.fromEntropy(hexToBytes(hex));
  return { wallet, address: wallet.address(0) };
}

/** Forget the guest wallet (a new identity is generated on the next call). */
export function resetGuestWallet(): void {
  if (isBrowser) {
    window.localStorage.removeItem(GUEST_KEY);
    window.localStorage.removeItem(NONCE_KEY);
    cachedChainId = null;
  }
}

/** Monotonic caller-auth nonce, persisted so reloads never reuse one. */
function nextNonce(): number {
  const last = Number(window.localStorage.getItem(NONCE_KEY) ?? "0");
  const n = Math.max(Date.now() * 1000, last + 1);
  window.localStorage.setItem(NONCE_KEY, String(n));
  return n;
}

// ── the winners log contract ─────────────────────────────────────────────────

export function contractAddress(): string {
  return TICTACTOE_CONTRACT;
}

export function explorerContractUrl(addr: string = TICTACTOE_CONTRACT): string {
  return `https://explorer.sierpinskichain.com/contract/${addr}`;
}

export function explorerAddressUrl(addr: string): string {
  return `https://explorer.sierpinskichain.com/address/${addr}`;
}

export interface WinnerRecord {
  index: number;
  gameId: string;
  winner: string;
  loser: string;
  mark: "X" | "O";
  board: string;
  recorder: string;
  ts: number;
}

function parseRecord(index: number, raw: string): WinnerRecord | null {
  const p = raw.split("|");
  if (p.length < 7) return null;
  const [gameId, winner, loser, mark, board, recorder, ts] = p;
  if (mark !== "X" && mark !== "O") return null;
  return { index, gameId, winner, loser, mark, board, recorder, ts: Number(ts) || 0 };
}

/** Read one contract KV key (`queryContract`). */
async function queryKey(key: string): Promise<string | null> {
  const r = await client().queryKey({ contract: TICTACTOE_CONTRACT, key });
  return r.found && r.value !== undefined ? r.value : null;
}

/**
 * Read the latest recorded wins from the contract: `total`, then `w:<i>` for
 * the most recent `limit` games (newest first).
 */
export async function fetchWinners(limit = 25): Promise<{ total: number; records: WinnerRecord[] }> {
  if (!TICTACTOE_CONTRACT) return { total: 0, records: [] };
  const totalRaw = await queryKey("total");
  const total = Number(totalRaw ?? "0") || 0;
  const records: WinnerRecord[] = [];
  for (let i = total - 1; i >= 0 && records.length < limit; i--) {
    const raw = await queryKey(`w:${i}`);
    if (!raw) continue;
    const rec = parseRecord(i, raw);
    if (rec) records.push(rec);
  }
  return { total, records };
}

export interface RecordWinInput {
  winner: string;
  loser: string;
  mark: "X" | "O";
  /** 9-char board string of X/O/- */
  board: string;
  /** Connected TriWallet account to sign with (falls back to the guest wallet). */
  wallet?: TriWalletSession | null;
}

function gameId(): string {
  // Unique per game: time + random suffix (the contract rejects duplicates).
  const rnd = Math.floor(Math.random() * 0xffffffff)
    .toString(36)
    .padStart(7, "0");
  return `${Date.now().toString(36)}-${rnd}`;
}

export interface RecordWinResult {
  accepted: boolean;
  txHash?: string;
  result?: string;
  error?: string;
}

/**
 * Log a finished game in the contract: `record(game_id|winner|loser|mark|board|ts)`
 * as the browser's guest wallet. The node verifies the signed caller envelope.
 */
export async function recordWin(input: RecordWinInput): Promise<RecordWinResult> {
  if (!TICTACTOE_CONTRACT) throw new Error("contract not deployed (run scripts/deploy-contract.ts)");
  const cid = await chainId();
  const args = [
    gameId(),
    input.winner,
    input.loser,
    input.mark,
    input.board,
    String(Date.now()),
  ].join("|");
  const ts = Date.now();
  const nonce = nextNonce();

  // Who signs: the connected TriWallet account, else the browser's guest wallet.
  type AuthFields = {
    caller_pubkey: string;
    caller_signature: string;
    caller_ts_ms: number;
    caller_nonce: number;
    caller_alg?: number;
    caller_sig_version?: number;
  };
  let caller: string;
  let auth: AuthFields;
  const tw = input.wallet;
  if (tw) {
    caller = tw.address;
    // TriWallet signs the exact contract-call preimage the node verifies:
    //   spc-contract-call-v1|{chain_id}|{contract_sp}|{method}|{args}|{ts}|{nonce}
    // and returns the hybrid envelope (Ed25519 ‖ ML-DSA-65) for v3 accounts.
    const message = `spc-contract-call-v1|${cid}|${TICTACTOE_CONTRACT}|record|${args}|${ts}|${nonce}`;
    const fields = await signWithTriWallet(tw, message);
    auth = { ...fields, caller_ts_ms: ts, caller_nonce: nonce };
  } else {
    const guest = getGuestWallet();
    if (!guest) throw new Error("no wallet");
    caller = guest.address;
    const key = guest.wallet.deriveAccount(0);
    auth = signContractCallPq(key, TICTACTOE_CONTRACT, "record", args, nonce, {
      chainId: BigInt(cid),
      alg: "mldsa65",
      timestampMs: ts,
    });
  }

  // `SierpinskiClient.rpc` directly (not ContractClient.callMethod): the
  // latter's compact() drops `caller_principal`, and the SDK then fills in
  // `caller_principal: 0` — which the node reads first and rejects as
  // "Missing caller principal". Send the acting address explicitly.
  const sdk = new SierpinskiClient({ nodeUrl: rpcBase() });
  const res = await sdk.rpc<{
    accepted: boolean;
    tx_hash?: string;
    result?: string;
    code?: number;
    error?: string;
  }>("callContract", {
    contract_address: TICTACTOE_CONTRACT,
    method: "record",
    args,
    caller,
    caller_principal: caller,
    ...auth,
  });
  if (!res.accepted) {
    return { accepted: false, error: res.error ?? `record failed (code ${res.code ?? "?"})`, result: res.result };
  }
  return { accepted: true, txHash: res.tx_hash, result: res.result };
}

/** Signed `createMultisig { reserved: "site" }`-style helper is NOT needed here. */

// Re-exported so callers can sign other calls (e.g. an operator script) if needed.
export { PQ_ALG, signCallerAuthPq };
