"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Cell, Outcome } from "@/lib/game";

const MARKS: Record<"X" | "O", string> = {
  X: "mark-x",
  O: "mark-o",
};

interface BoardProps {
  board: Cell[];
  outcome: Outcome;
  disabled: boolean;
  onPlay: (index: number) => void;
}

export function Board({ board, outcome, disabled, onPlay }: BoardProps) {
  const winning = new Set(outcome.line ?? []);
  return (
    <div className="mx-auto grid w-full max-w-[360px] grid-cols-3 gap-2.5">
      {board.map((cell, i) => (
        <Button
          key={i}
          type="button"
          variant="secondary"
          aria-label={`cell ${i + 1}${cell ? `, ${cell}` : ", empty"}`}
          disabled={disabled || cell !== null}
          onClick={() => onPlay(i)}
          className={cn(
            "relative aspect-square h-auto w-full rounded-2xl border border-border/80 text-5xl font-semibold tracking-tight transition",
            "hover:enabled:border-primary/50 hover:enabled:bg-secondary/80 disabled:opacity-100",
            cell === null && !disabled ? "cursor-pointer" : "",
            winning.has(i) && "border-primary bg-accent ring-2 ring-primary/60",
          )}
        >
          {cell ? (
            <span className={cn("font-sans leading-none", MARKS[cell])}>{cell}</span>
          ) : (
            <span className="text-muted-foreground/40 text-3xl leading-none">·</span>
          )}
        </Button>
      ))}
    </div>
  );
}
