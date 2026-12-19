//! TicTacToe winners log — a Sierpinski WASM contract.
//!
//! Every finished game is recorded on chain. The contract verifies that the
//! board really is a win for the claimed winner before logging it.
//!
//! Host ABI (fixed by the node):
//!   memory[0..len]    caller `.sp` address (written by host_getCaller)
//!   memory[64..]      pipe-delimited args string (up to 192 bytes)
//!   memory[256..]     output buffer (NUL-terminated, max 256 bytes)
//!   memory[512..]     scratch (host_read results)
//!   memory[768..]     scratch 2
//!
//! Exports (no parameters; each reads the args at offset 64):
//!   record()  args: game_id|winner|loser|mark|board|ts
//!             mark: "X" or "O" (the winner's mark); board: 9 chars of X/O/-
//!             returns 0 and writes the game index to OUT; non-zero on error:
//!               2 = game_id already recorded, 3 = bad args,
//!               4 = board is not a win for `mark`, 5 = storage error
//!   total()   writes the number of recorded games
//!   wins()    args: address  → writes that address's win count
//!   get()     args: index    → writes the record `game_id|winner|loser|mark|board|recorder|ts`
//!
//! Storage keys:
//!   total       → u64 decimal count of games
//!   w:<index>   → record (the append-only winners log)
//!   g:<game_id> → index (duplicate-game guard)
//!   cw:<addr>   → win count for an address

extern "env" fn host_getCaller() i32;
extern "env" fn host_read(key_ptr: i32, key_len: i32, out_ptr: i32) i32;
extern "env" fn host_write(key_ptr: i32, key_len: i32, val_ptr: i32, val_len: i32) i32;

const OUT: usize = 256;
const SCRATCH: usize = 512;

// In wasm32 the whole 32-bit address space is valid memory, including 0
// (where the host writes the caller address). A Zig many-pointer may not be
// null, so derive it through a `*allowzero` first — same trick as the
// MyMeSRA/banking contracts (apps/lib/memory.zig).
fn ptr(offset: usize) [*]u8 {
    const p: *allowzero u8 = @ptrFromInt(offset);
    return @as([*]u8, @ptrCast(p));
}

fn cptr(offset: usize) [*]const u8 {
    const p: *allowzero const u8 = @ptrFromInt(offset);
    return @as([*]const u8, @ptrCast(p));
}

// ── args / output helpers ────────────────────────────────────────────────────

fn argsSlice() []const u8 {
    const a = cptr(64);
    var i: usize = 0;
    while (i < 192 and a[i] != 0) : (i += 1) {}
    return a[0..i];
}

fn getArg(n: usize) []const u8 {
    const args = argsSlice();
    var start: usize = 0;
    var count: usize = 0;
    var i: usize = 0;
    while (i < args.len) : (i += 1) {
        if (args[i] == '|') {
            if (count == n) return args[start..i];
            start = i + 1;
            count += 1;
        }
    }
    if (count == n) return args[start..args.len];
    return args[args.len..];
}

fn setOutput(s: []const u8) void {
    const out = ptr(OUT);
    const n = if (s.len < 255) s.len else 255;
    @memcpy(out[0..n], s[0..n]);
    out[n] = 0;
}

fn parseU64(s: []const u8) u64 {
    var n: u64 = 0;
    for (s) |c| {
        if (c < '0' or c > '9') break;
        n = n * 10 + (c - '0');
    }
    return n;
}

fn formatU64(n: u64, buf: []u8) []const u8 {
    if (n == 0) {
        buf[0] = '0';
        return buf[0..1];
    }
    var tmp: [20]u8 = undefined;
    var len: usize = 0;
    var v = n;
    while (v > 0) : (len += 1) {
        tmp[len] = '0' + @as(u8, @intCast(v % 10));
        v /= 10;
    }
    var i: usize = 0;
    while (i < len) : (i += 1) buf[i] = tmp[len - 1 - i];
    return buf[0..len];
}

// ── state helpers ────────────────────────────────────────────────────────────

fn readState(key: []const u8) ?[]const u8 {
    const r = host_read(@intCast(@intFromPtr(key.ptr)), @intCast(key.len), @intCast(SCRATCH));
    if (r <= 0) return null;
    return cptr(SCRATCH)[0..@intCast(r)];
}

fn writeState(key: []const u8, value: []const u8) bool {
    // Exported so the Zig WASM backend cannot DCE the host call.
    return __writeState_impl(
        @intCast(@intFromPtr(key.ptr)),
        @intCast(key.len),
        @intCast(@intFromPtr(value.ptr)),
        @intCast(value.len),
    ) == 0;
}

export fn __writeState_impl(kp: i32, kl: i32, vp: i32, vl: i32) i32 {
    return host_write(kp, kl, vp, vl);
}

fn getTotal() u64 {
    if (readState("total")) |v| return parseU64(v);
    return 0;
}

fn setTotal(n: u64) bool {
    var buf: [20]u8 = undefined;
    return writeState("total", formatU64(n, &buf));
}

/// Copy the caller `.sp` address (at memory offset 0, length from
/// `host_getCaller`) into `dst`; returns the number of bytes copied.
///
/// NOTE: the copy is a byte loop through a `*allowzero` pointer to a fixed
/// array. Building a `[]const u8` slice over address 0 and `@memcpy`-ing from
/// it gets elided by the Zig WASM backend (a many-pointer may not be null, so
/// the optimizer treats it as undefined and the caller comes out as zeros).
/// The byte loop through `*allowzero const [64]u8` compiles correctly.
fn copyCaller(dst: []u8) usize {
    const l = host_getCaller();
    if (l <= 0) return 0;
    const n: usize = @min(@as(usize, @intCast(l)), @min(dst.len, 64));
    const src: *allowzero const [64]u8 = @ptrFromInt(0);
    for (0..n) |i| dst[i] = src[i];
    return n;
}

// ── validation ────────────────────────────────────────────────────────────────

fn validGameId(id: []const u8) bool {
    if (id.len == 0 or id.len > 40) return false;
    for (id) |c| {
        const ok = (c >= 'a' and c <= 'z') or (c >= 'A' and c <= 'Z') or
            (c >= '0' and c <= '9') or c == '-' or c == '_';
        if (!ok) return false;
    }
    return true;
}

/// A player name, or an `.sp` address: 1..60 printable bytes (spaces allowed,
/// e.g. "Player X"), no pipe (the args separator) and no control bytes.
fn validName(a: []const u8) bool {
    if (a.len == 0 or a.len > 60) return false;
    for (a) |c| {
        if (c < 0x20 or c == '|' or c == 0x7f) return false;
    }
    // Reject a name that is only spaces.
    for (a) |c| {
        if (c != ' ') return true;
    }
    return false;
}

const LINES = [_][3]usize{
    .{ 0, 1, 2 }, .{ 3, 4, 5 }, .{ 6, 7, 8 },
    .{ 0, 3, 6 }, .{ 1, 4, 7 }, .{ 2, 5, 8 },
    .{ 0, 4, 8 }, .{ 2, 4, 6 },
};

fn hasLine(board: []const u8, mark: u8) bool {
    for (LINES) |ln| {
        if (board[ln[0]] == mark and board[ln[1]] == mark and board[ln[2]] == mark) return true;
    }
    return false;
}

fn validBoard(board: []const u8, mark: u8) bool {
    if (board.len != 9) return false;
    var m: usize = 0;
    var o: usize = 0;
    for (board) |c| {
        if (c == mark) m += 1 else if (c == 'X' or c == 'O') o += 1 else if (c != '-') return false;
    }
    if (m < 3) return false;
    // X moves first: the winner has the same number of marks as the other
    // player (O wins) or one more (X wins).
    if (m != o and m != o + 1) return false;
    const other: u8 = if (mark == 'X') 'O' else 'X';
    if (hasLine(board, other)) return false;
    return hasLine(board, mark);
}

// ── exports ────────────────────────────────────────────────────────────────────

/// Args: game_id|winner|loser|mark|board|ts
export fn record() i32 {
    const game_id = getArg(0);
    const winner = getArg(1);
    const loser = getArg(2);
    const mark_s = getArg(3);
    const board = getArg(4);
    const ts_s = getArg(5);

    if (!validGameId(game_id)) return 3;
    if (!validName(winner) or !validName(loser)) return 3;
    if (eql(winner, loser)) return 3;
    if (mark_s.len != 1 or (mark_s[0] != 'X' and mark_s[0] != 'O')) return 3;
    if (ts_s.len == 0 or ts_s.len > 20) return 3;
    const mark = mark_s[0];
    if (!validBoard(board, mark)) return 4;

    // Duplicate game id → reject.
    var gkey_buf: [64]u8 = undefined;
    const gkey = concat2("g:", game_id, &gkey_buf);
    if (readState(gkey) != null) return 2;

    const idx = getTotal();
    var idx_buf: [20]u8 = undefined;
    const idx_s = formatU64(idx, &idx_buf);
    var caller_buf: [64]u8 = undefined;
    const caller = caller_buf[0..copyCaller(&caller_buf)];

    // The append-only winners log: w:<idx>
    var wkey_buf: [32]u8 = undefined;
    const wkey = concat2("w:", idx_s, &wkey_buf);
    var rec_buf: [320]u8 = undefined;
    var p: usize = 0;
    p = append(&rec_buf, p, game_id);
    p = appendByte(&rec_buf, p, '|');
    p = append(&rec_buf, p, winner);
    p = appendByte(&rec_buf, p, '|');
    p = append(&rec_buf, p, loser);
    p = appendByte(&rec_buf, p, '|');
    p = append(&rec_buf, p, mark_s);
    p = appendByte(&rec_buf, p, '|');
    p = append(&rec_buf, p, board);
    p = appendByte(&rec_buf, p, '|');
    p = append(&rec_buf, p, caller);
    p = appendByte(&rec_buf, p, '|');
    p = append(&rec_buf, p, ts_s);
    if (!writeState(wkey, rec_buf[0..p])) return 5;
    if (!writeState(gkey, idx_s)) return 5;

    // Win counter per address: cw:<winner>
    var ckey_buf: [80]u8 = undefined;
    const ckey = concat2("cw:", winner, &ckey_buf);
    const prev_wins: u64 = if (readState(ckey)) |v| parseU64(v) else 0;
    var wbuf: [20]u8 = undefined;
    if (!writeState(ckey, formatU64(prev_wins + 1, &wbuf))) return 5;

    if (!setTotal(idx + 1)) return 5;

    setOutput(idx_s);
    return 0;
}

/// Writes the number of recorded games.
export fn total() i32 {
    var buf: [20]u8 = undefined;
    setOutput(formatU64(getTotal(), &buf));
    return 0;
}

/// Args: address → writes the win count for that address.
export fn wins() i32 {
    const addr = getArg(0);
    var buf: [20]u8 = undefined;
    var out: [20]u8 = undefined;
    var key_buf: [80]u8 = undefined;
    const key = concat2("cw:", addr, &key_buf);
    const n: u64 = if (readState(key)) |v| parseU64(v) else 0;
    setOutput(formatU64(n, &buf));
    _ = &out;
    return 0;
}

/// Args: index → writes `game_id|winner|loser|mark|board|recorder|ts`.
export fn get() i32 {
    const idx = getArg(0);
    var key_buf: [32]u8 = undefined;
    const key = concat2("w:", idx, &key_buf);
    if (readState(key)) |v| {
        setOutput(v);
        return 0;
    }
    return 1;
}

// ── tiny string helpers ────────────────────────────────────────────────────────

fn eql(a: []const u8, b: []const u8) bool {
    if (a.len != b.len) return false;
    for (a, 0..) |c, i| if (c != b[i]) return false;
    return true;
}

fn append(buf: []u8, p: usize, s: []const u8) usize {
    const n = @min(s.len, buf.len - p);
    @memcpy(buf[p..][0..n], s[0..n]);
    return p + n;
}

fn appendByte(buf: []u8, p: usize, c: u8) usize {
    if (p < buf.len) buf[p] = c;
    return p + 1;
}

fn concat2(a: []const u8, b: []const u8, buf: []u8) []const u8 {
    var p: usize = 0;
    p = append(buf, p, a);
    p = append(buf, p, b);
    return buf[0..p];
}
