"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Hash,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  Trophy,
  Wallet,
} from "lucide-react";
import { Board } from "@/components/board";
import { WinnersTable } from "@/components/winners-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  contractAddress,
  explorerAddressUrl,
  explorerContractUrl,
  fetchWinners,
  getGuestWallet,
  recordWin,
  resetGuestWallet,
  type WinnerRecord,
} from "@/lib/chain";
import { EMPTY_BOARD, boardString, moveCount, nextMark, outcome, type Cell, type Mark } from "@/lib/game";
import { shortenAddress } from "@/lib/utils";
import {
  disconnectTriWallet,
  getTriWalletSession,
  initTriWallet,
  signInWithTriWallet,
  type TriWalletSession,
} from "@/lib/wallet";

type RecordState =
  | { status: "idle" }
  | { status: "recording" }
  | { status: "recorded"; index?: string; txHash?: string; gameNo: number }
  | { status: "error"; message: string };

const DEFAULT_NAMES: Record<Mark, string> = { X: "Player X", O: "Player O" };

export default function Home() {
  const [board, setBoard] = useState<Cell[]>(EMPTY_BOARD);
  const [names, setNames] = useState<Record<Mark, string>>(DEFAULT_NAMES);
  const [session, setSession] = useState({ x: 0, o: 0, draws: 0 });
  const [recordState, setRecordState] = useState<RecordState>({ status: "idle" });
  const [records, setRecords] = useState<WinnerRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingWinners, setLoadingWinners] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [guest, setGuest] = useState<string | null>(null);
  const [tw, setTw] = useState<TriWalletSession | null>(null);
  const [twConnecting, setTwConnecting] = useState(false);
  const [twError, setTwError] = useState<string | null>(null);

  const out = useMemo(() => outcome(board), [board]);
  const turn = nextMark(board);
  const finished = out.winner !== null || out.draw;
  const gameNoRef = useRef(0);
  const recordedFor = useRef<string | null>(null);

  // Guest wallet + connected TriWallet session (browser-only).
  useEffect(() => {
    initTriWallet();
    const g = getGuestWallet();
    setGuest(g?.address ?? null);
    setTw(getTriWalletSession());
  }, []);

  const connectWallet = async () => {
    setTwConnecting(true);
    setTwError(null);
    try {
      const session = await signInWithTriWallet();
      setTw(session);
    } catch (e) {
      setTwError(e instanceof Error ? e.message : String(e));
    } finally {
      setTwConnecting(false);
    }
  };

  const signOutWallet = () => {
    disconnectTriWallet();
    setTw(null);
  };

  const refreshWinners = useCallback(async () => {
    setLoadingWinners(true);
    setLoadError(null);
    try {
      const { total, records } = await fetchWinners(25);
      setTotal(total);
      setRecords(records);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingWinners(false);
    }
  }, []);

  useEffect(() => {
    void refreshWinners();
  }, [refreshWinners]);

  // Log the win on chain once per finished game.
  useEffect(() => {
    if (!out.winner || !contractAddress()) return;
    const key = boardString(board);
    if (recordedFor.current === key) return;
    recordedFor.current = key;
    const winnerMark = out.winner;
    const loserMark: Mark = winnerMark === "X" ? "O" : "X";
    const winner = names[winnerMark].trim() || DEFAULT_NAMES[winnerMark];
    const loser = names[loserMark].trim() || DEFAULT_NAMES[loserMark];
    gameNoRef.current += 1;
    const thisGame = gameNoRef.current;
    setRecordState({ status: "recording" });
    recordWin({ winner, loser, mark: winnerMark, board: key, wallet: tw })
      .then((res) => {
        if (!res.accepted) {
          setRecordState({ status: "error", message: res.error ?? "rejected by the contract" });
          return;
        }
        setRecordState({ status: "recorded", index: res.result, txHash: res.txHash, gameNo: thisGame });
        void refreshWinners();
      })
      .catch((e) => {
        setRecordState({ status: "error", message: e instanceof Error ? e.message : String(e) });
      });
  }, [out.winner, board, names, refreshWinners, tw]);

  const play = (i: number) => {
    if (finished || board[i] !== null) return;
    const next = board.slice();
    next[i] = turn;
    const o = outcome(next);
    if (o.winner) {
      const key = o.winner === "X" ? "x" : "o";
      setSession((s) => ({ ...s, [key]: s[key] + 1 }));
    } else if (o.draw) {
      setSession((s) => ({ ...s, draws: s.draws + 1 }));
    }
    setBoard(next);
  };

  const newGame = () => {
    setBoard(EMPTY_BOARD);
    recordedFor.current = null;
    setRecordState({ status: "idle" });
  };

  const resetSession = () => {
    setSession({ x: 0, o: 0, draws: 0 });
  };

  const retryRecord = () => {
    recordedFor.current = null;
    setBoard((b) => b.slice());
  };


  const statusLabel = out.winner
    ? `${names[out.winner].trim() || DEFAULT_NAMES[out.winner]} (${out.winner}) wins`
    : out.draw
      ? "Draw — no winner to log"
      : `${names[turn].trim() || DEFAULT_NAMES[turn]}'s turn (${turn})`;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-10 sm:px-6 lg:px-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">SPC Tic-Tac-Toe</h1>
            <Badge variant="secondary">testnet</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Every winner is logged in a smart contract on SierpinskiChain.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {contractAddress() ? (
            <a
              href={explorerContractUrl()}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 font-mono text-muted-foreground hover:text-foreground"
            >
              contract {shortenAddress(contractAddress())}
              <ExternalLink className="size-3" />
            </a>
          ) : (
            <Badge variant="outline">contract not deployed</Badge>
          )}
          {tw ? (
            <span className="inline-flex items-center gap-1">
              <a
                href={explorerAddressUrl(tw.address)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-accent px-2.5 py-1 font-mono text-foreground hover:border-primary"
                title="Signed in with TriWallet"
              >
                <Wallet className="size-3" />
                {shortenAddress(tw.address)}
                <ExternalLink className="size-3" />
              </a>
              <Button type="button" size="sm" variant="ghost" onClick={signOutWallet}>
                <LogOut className="size-3.5" /> Sign out
              </Button>
            </span>
          ) : (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => void connectWallet()} disabled={twConnecting}>
                {twConnecting ? <Loader2 className="size-3.5 animate-spin" /> : <LogIn className="size-3.5" />}
                Sign in with TriWallet
              </Button>
              {guest && (
                <a
                  href={explorerAddressUrl(guest)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 font-mono text-muted-foreground hover:text-foreground"
                  title="Guest wallet (used when no TriWallet account is signed in)"
                >
                  <Wallet className="size-3" />
                  guest {shortenAddress(guest)}
                  <ExternalLink className="size-3" />
                </a>
              )}
            </>
          )}
        </div>
      </header>
      {twError && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2 text-sm text-destructive">
          TriWallet sign-in failed: {twError}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {out.winner ? <Trophy className="size-5 text-primary" /> : <Hash className="size-5 text-muted-foreground" />}
              <span>{statusLabel}</span>
            </CardTitle>
            <CardDescription>
              {out.winner
                ? "The contract checked the board — a winning line for the winner."
                : out.draw
                  ? "Nine moves, no line. Start a new game."
                  : `Move ${moveCount(board) + 1} of 9 — click an empty square.`}
            </CardDescription>
            <CardAction>
              <Badge variant={turn === "X" ? "default" : "outline"}>
                {finished ? "game over" : `turn ${turn}`}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <Board board={board} outcome={out} disabled={finished} onPlay={play} />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="mark-x font-semibold">X</span>
                  <span className="text-muted-foreground">wins</span>
                  <span className="font-mono tabular-nums">{session.x}</span>
                </div>
                <Separator orientation="vertical" className="h-4" />
                <div className="flex items-center gap-2">
                  <span className="mark-o font-semibold">O</span>
                  <span className="text-muted-foreground">wins</span>
                  <span className="font-mono tabular-nums">{session.o}</span>
                </div>
                <Separator orientation="vertical" className="h-4" />
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">draws</span>
                  <span className="font-mono tabular-nums">{session.draws}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {finished && (
                  <Button type="button" onClick={newGame}>
                    <RotateCcw className="size-4" /> New game
                  </Button>
                )}
                <Button type="button" variant="ghost" onClick={resetSession}>
                  Reset score
                </Button>
              </div>
            </div>

            {out.winner && (
              <div
                className={
                  "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm " +
                  (recordState.status === "error"
                    ? "border-destructive/40 bg-destructive/5"
                    : recordState.status === "recorded"
                      ? "border-primary/40 bg-accent"
                      : "border-border bg-muted/50")
                }
              >
                <span className="mt-0.5">
                  {recordState.status === "recording" && <Loader2 className="size-4 animate-spin" />}
                  {recordState.status === "recorded" && <CheckCircle2 className="size-4 text-primary" />}
                  {recordState.status === "error" && <span className="font-semibold text-destructive">!</span>}
                  {recordState.status === "idle" && <span className="text-muted-foreground">…</span>}
                </span>
                <div className="min-w-0 flex-1">
                  {recordState.status === "recording" && (
                    <p>
                      Logging the winner in the contract —{" "}
                      {tw
                        ? "confirm the signature in TriWallet."
                        : "your browser signs the call as its guest wallet."}
                    </p>
                  )}
                  {recordState.status === "recorded" && (
                    <p>
                      <span className="font-medium">Winner logged on chain</span> as game #{(Number(recordState.index) || 0) + 1}.
                      {recordState.txHash && (
                        <>
                          {" "}
                          <span className="font-mono text-xs text-muted-foreground">
                            tx {recordState.txHash.slice(0, 12)}…
                          </span>
                        </>
                      )}
                    </p>
                  )}
                  {recordState.status === "error" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>Not logged: {recordState.message}</span>
                      <Button type="button" size="sm" variant="outline" onClick={retryRecord}>
                        Retry
                      </Button>
                      {!tw && (
                        <Button type="button" size="sm" variant="outline" onClick={() => void connectWallet()}>
                          <LogIn className="size-3.5" /> Sign in with TriWallet
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
          <CardFooter className="flex-col items-start gap-2 text-xs text-muted-foreground">
            <p>
              Contract logic: <span className="font-mono">record(game_id|winner|loser|mark|board|ts)</span> verifies the
              board has a winning line for <span className="font-mono">mark</span> and stores the entry under{" "}
              <span className="font-mono">w:&lt;n&gt;</span>.
            </p>
          </CardFooter>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Players</CardTitle>
              <CardDescription>Names stored with each win.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {(["X", "O"] as const).map((m) => (
                <div key={m} className="grid gap-1.5">
                  <Label htmlFor={`name-${m}`} className="flex items-center gap-2">
                    <span className={m === "X" ? "mark-x font-semibold" : "mark-o font-semibold"}>{m}</span>
                    <span className="text-muted-foreground text-xs">player name</span>
                  </Label>
                  <Input
                    id={`name-${m}`}
                    value={names[m]}
                    maxLength={40}
                    onChange={(e) => setNames((n) => ({ ...n, [m]: e.target.value }))}
                    placeholder={DEFAULT_NAMES[m]}
                  />
                </div>
              ))}
            </CardContent>
            <CardFooter className="flex-col items-start gap-2">
              <p className="text-xs text-muted-foreground">
                {tw ? (
                  <>
                    Wins are signed by <span className="font-mono">TriWallet</span>{" "}
                    {shortenAddress(tw.address)} — the contract records that address as the recorder.
                  </>
                ) : (
                  <>
                    Not signed in — wins are signed by your browser&apos;s guest wallet. Sign in
                    with TriWallet to record with your own address.
                  </>
                )}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  resetGuestWallet();
                  const g = getGuestWallet();
                  setGuest(g?.address ?? null);
                }}
                disabled={!!tw}
                title={tw ? "Sign out of TriWallet to use a guest wallet" : undefined}
              >
                New guest wallet
              </Button>
            </CardFooter>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Trophy className="size-5 text-primary" /> Winners on chain
            <Badge variant="secondary">{total}</Badge>
          </CardTitle>
          <CardDescription>
            Read straight from the contract&apos;s storage{total > 0 ? (
              <> (<span className="font-mono">w:0…w:{total - 1}</span>)</>
            ) : null}.
          </CardDescription>
          <CardAction>
            <Button type="button" size="sm" variant="outline" onClick={() => void refreshWinners()} disabled={loadingWinners}>
              {loadingWinners ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Refresh
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {loadError ? (
            <div className="py-8 text-center text-sm text-destructive">Could not read the winners log: {loadError}</div>
          ) : (
            <WinnersTable records={records} total={total} loading={loadingWinners} />
          )}
        </CardContent>
      </Card>

      <footer className="flex flex-col gap-2 pb-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <span>
          Hosted on Fractal — <span className="font-mono">tic-tac-toe.spcapp.dev</span>
        </span>
        <span>
          RPC via same-origin <span className="font-mono">/api/rpc</span> → Sierpinski testnet
        </span>
      </footer>
    </div>
  );
}
