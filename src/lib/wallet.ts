/**
 * TriWallet sign-in for the Tic-Tac-Toe app.
 *
 * "Sign in with TriWallet" opens the wallet popup, asks for the active account
 * together with a signed challenge (`spc_requestAccounts` with a challenge), and
 * keeps the returned address + PQ binding in localStorage. When a wallet is
 * connected, it signs the `callContract` that logs a win (`spc_signMessage`
 * over the node's contract preimage); otherwise the app falls back to its
 * browser-only guest wallet.
 *
 * A v3 account (44-char body) commits to the hybrid Ed25519 ‖ ML-DSA-65 key, so
 * the wallet also returns an ML-DSA binding (`pq`) over the same text. Both
 * halves are concatenated into the envelope the node verifies
 * (`caller_alg: 4`, `caller_sig_version: 3`).
 */
import {
  TRIWALLET_URL,
  connectToTriWallet,
  listenForWalletResponses,
  normalizeConnectResult,
  signMessageWithTriWallet,
} from "@sierpinskichain/sdk/triwallet";

const SESSION_KEY = "spc-ttt.triwallet.v1";

const isBrowser = typeof window !== "undefined";

export interface PqBinding {
  address?: string;
  alg?: number;
  pqPubkey?: string;
  pqSignature?: string;
}

export interface TriWalletSession {
  address: string;
  pubkey?: string;
  /** Hybrid algorithm id (4 = Ed25519 ‖ ML-DSA-65); present for v3 accounts. */
  alg?: number;
  pq?: PqBinding;
}

/** The caller-auth envelope fields the node expects for a signed call. */
export interface CallerAuthFields {
  caller_pubkey: string;
  caller_signature: string;
  caller_alg: number;
  caller_sig_version: number;
}

function strip0x(hex: string): string {
  return hex.startsWith("0x") ? hex.slice(2) : hex;
}

function isV3Address(address: string): boolean {
  const body = address.endsWith(".sp") ? address.slice(0, -3) : address;
  return body.length === 44;
}

function readSession(): TriWalletSession | null {
  if (!isBrowser) return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as TriWalletSession;
    if (!s || typeof s.address !== "string" || !s.address.endsWith(".sp")) return null;
    return s;
  } catch {
    return null;
  }
}

function writeSession(session: TriWalletSession | null): void {
  if (!isBrowser) return;
  if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else window.localStorage.removeItem(SESSION_KEY);
}

/** The connected TriWallet account (or null when signing in has not happened). */
export function getTriWalletSession(): TriWalletSession | null {
  return readSession();
}

let listenerStarted = false;

/** Mount the popup-response listener. Safe to call more than once. */
export function initTriWallet(): void {
  if (!isBrowser || listenerStarted) return;
  listenerStarted = true;
  listenForWalletResponses();
}

export function disconnectTriWallet(): void {
  writeSession(null);
}

/** Parse the raw `spc_requestAccounts` result, keeping the PQ binding. */
function parseConnect(raw: unknown): TriWalletSession | null {
  const normalized = normalizeConnectResult(raw);
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>;
    } catch {
      obj = null;
    }
  } else if (raw && typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  const rawPq = obj?.pq;
  const pq = rawPq && typeof rawPq === "object" ? (rawPq as PqBinding) : normalized.pq;
  const address =
    (typeof pq?.address === "string" ? pq.address : undefined) ??
    normalized.accountsDetailed?.[0]?.address ??
    normalized.accounts[0];
  if (!address) return null;
  return {
    address,
    pubkey: normalized.pubkey ?? normalized.accountsDetailed?.[0]?.pubkey,
    alg: pq?.alg,
    pq,
  };
}

/**
 * Open TriWallet, request the active account and a signed challenge proving
 * the user controls it. Stores the session and returns it.
 */
export async function signInWithTriWallet(): Promise<TriWalletSession> {
  if (!isBrowser) throw new Error("TriWallet sign-in needs a browser");
  initTriWallet();
  const challenge = `SPC Tic-Tac-Toe sign-in|${window.location.origin}|${Date.now()}|${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  const raw = await connectToTriWallet(TRIWALLET_URL, "spc_requestAccounts", ["", challenge]);
  const session = parseConnect(raw);
  if (!session) throw new Error("TriWallet returned no account");
  writeSession(session);
  return session;
}

/**
 * Build the caller-auth envelope fields from a wallet sign result. A v3
 * account returns the ML-DSA half alongside the Ed25519 half; since a v3
 * address commits to the full hybrid key, both halves are concatenated
 * (Ed25519 ‖ ML-DSA-65) and the envelope hints are attached. A v1/v2 account
 * signs with Ed25519 only.
 */
export function callerAuthFields(
  address: string,
  sign: { signature?: string; pubkey?: string; pq?: PqBinding },
): CallerAuthFields {
  const edPk = strip0x(sign.pubkey ?? "");
  const edSig = strip0x(sign.signature ?? "");
  if (!edPk || !edSig) throw new Error("TriWallet did not return a signature");
  const pq = sign.pq;
  if (
    isV3Address(address) &&
    (pq?.alg === 4 || pq?.alg === 5) &&
    pq?.pqPubkey &&
    pq?.pqSignature
  ) {
    return {
      caller_pubkey: edPk + strip0x(pq.pqPubkey),
      caller_signature: edSig + strip0x(pq.pqSignature),
      caller_alg: pq.alg,
      caller_sig_version: 3,
    };
  }
  return {
    caller_pubkey: edPk,
    caller_signature: edSig,
    caller_alg: 1,
    caller_sig_version: 1,
  };
}

/**
 * Ask TriWallet to sign `message` and return the caller-auth envelope fields
 * for `address`.
 */
export async function signWithTriWallet(
  session: TriWalletSession,
  message: string,
): Promise<CallerAuthFields> {
  initTriWallet();
  // `signMessageWithTriWallet` already normalizes the wallet's response
  // (signature, pubkey and, for v3 accounts, the ML-DSA `pq` binding).
  const sig = await signMessageWithTriWallet(message);
  return callerAuthFields(session.address, sig);
}
