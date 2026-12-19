"use client";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { explorerContractUrl, type WinnerRecord } from "@/lib/chain";
import { parseBoard } from "@/lib/game";
import { shortenAddress } from "@/lib/utils";

function when(ts: number): string {
  if (!ts) return "—";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "—";
  }
}

function MiniBoard({ board }: { board: string }) {
  const cells = parseBoard(board);
  return (
    <div className="grid w-fit grid-cols-3 gap-[2px] rounded-md bg-border p-[2px]">
      {cells.map((c, i) => (
        <span
          key={i}
          className={
            "flex size-4 items-center justify-center rounded-[3px] bg-background text-[10px] font-semibold leading-none " +
            (c === "X" ? "mark-x" : c === "O" ? "mark-o" : "")
          }
        >
          {c ?? ""}
        </span>
      ))}
    </div>
  );
}

interface WinnersTableProps {
  records: WinnerRecord[];
  total: number;
  loading: boolean;
}

export function WinnersTable({ records, total, loading }: WinnersTableProps) {
  if (loading && records.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        Reading the winners log from the contract…
      </div>
    );
  }
  if (records.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        No winners yet. Win a game and your name goes on chain.
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-12">#</TableHead>
            <TableHead>Winner</TableHead>
            <TableHead className="hidden sm:table-cell">Loser</TableHead>
            <TableHead>Board</TableHead>
            <TableHead className="hidden md:table-cell">Recorder</TableHead>
            <TableHead className="text-right">When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((r) => (
            <TableRow key={r.index}>
              <TableCell className="font-mono tabular-nums text-muted-foreground">{r.index + 1}</TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <Badge variant={r.mark === "X" ? "default" : "outline"}>{r.mark}</Badge>
                  <span className="font-medium">{r.winner}</span>
                </div>
              </TableCell>
              <TableCell className="hidden sm:table-cell text-muted-foreground">{r.loser}</TableCell>
              <TableCell>
                <MiniBoard board={r.board} />
              </TableCell>
              <TableCell className="hidden md:table-cell font-mono text-xs text-muted-foreground">
                {r.recorder ? shortenAddress(r.recorder) : "—"}
              </TableCell>
              <TableCell className="text-right text-xs text-muted-foreground">{when(r.ts)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="mt-3 text-xs text-muted-foreground">
        {total > records.length
          ? `Showing the latest ${records.length} of ${total} recorded games.`
          : `${total} recorded game${total === 1 ? "" : "s"}.`}{" "}
        <a className="underline underline-offset-4 hover:text-foreground" href={explorerContractUrl()} target="_blank" rel="noreferrer">
          View the contract on the explorer
        </a>
        .
      </p>
    </div>
  );
}
