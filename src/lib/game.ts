export type Mark = "X" | "O";
export type Cell = Mark | null;

export const EMPTY_BOARD: Cell[] = Array(9).fill(null);

export const LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

export interface Outcome {
  winner: Mark | null;
  line: readonly [number, number, number] | null;
  draw: boolean;
}

/** Outcome of the current board: a winner + its line, a draw, or still playing. */
export function outcome(board: Cell[]): Outcome {
  for (const line of LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line, draw: false };
    }
  }
  const draw = board.every((c) => c !== null);
  return { winner: null, line: null, draw };
}

/** The mark that moves next (X starts). */
export function nextMark(board: Cell[]): Mark {
  const xs = board.filter((c) => c === "X").length;
  const os = board.filter((c) => c === "O").length;
  return xs === os ? "X" : "O";
}

/** Moves played so far. */
export function moveCount(board: Cell[]): number {
  return board.filter((c) => c !== null).length;
}

/** Board as the 9-char string the contract expects (`X`, `O`, `-`). */
export function boardString(board: Cell[]): string {
  return board.map((c) => c ?? "-").join("");
}

/** Parse a board string back into cells. */
export function parseBoard(s: string): Cell[] {
  return Array.from(s).map((c) => (c === "X" || c === "O" ? c : null));
}
