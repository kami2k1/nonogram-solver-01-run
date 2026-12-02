// Nonogram solver for make.fun's "Build the best nonogram solver, 2 December 2026"
// (competition nonogram-solver-01-run-20261202). One program answers all 10 instances
// of a set in one run: node /bot/main.ts, reading /input/<id>/puzzle.txt and writing
// /output/<id>/solution.txt (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the paths
// for local runs).
//
// Method: exact line solving (forward/backward DP over each row/column's block
// placements, to a fixed point), then probing (every unknown cell tried both ways;
// a value that contradicts is ruled out, cells both trials agree on are kept),
// then depth-first search with propagation at every node, branching on the first
// unknown cell of the line with the fewest unknown cells. All budgets are counted
// in line solves, never wall clock, so two executions write identical bytes.
//
// Budgets, by puzzle size (cells): small (<=1000) 20k, medium (<=2500) 150k,
// large (>2500) 35k line solves, with a 450k global cap across the set. The large
// puzzles of this competition's generator are probe-resistant (a full probe pass
// settles almost nothing), so they get a small budget; the medium ones are where
// probing + search pays. An unsolved puzzle is answered with its propagated
// partial grid (unknown cells empty): a valid answer in the stated format.
//
// Practice-set score (kit grade-local): 600,000 / 1,000,000 (6 of 10 solved);
// the house baseline line-guess 1.0.0 scores 200,000 on the same set.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Final nonogram solver: propagate + budgeted root probe + DFS (cheap branching).
// Deterministic: all budgets counted in line solves, never wall clock.
export const UNKNOWN = 0, FILLED = 1, EMPTY = 2;

export function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return { width, height, rows: lines.slice(1, 1 + height).map(clue), cols: lines.slice(1 + height, 1 + height + width).map(clue) };
}

export class Solver {
  constructor(puzzle, budget) {
    this.p = puzzle;
    this.W = puzzle.width; this.H = puzzle.height;
    this.budget = budget;
    this.work = 0;
    this.out = false;
    const maxL = Math.max(this.W, this.H);
    let maxK = 0;
    for (const c of [...puzzle.rows, ...puzzle.cols]) maxK = Math.max(maxK, c.length);
    this.maxL = maxL; this.maxK = maxK;
    this.fwd = new Uint8Array((maxK + 1) * (maxL + 1));
    this.bwd = new Uint8Array((maxK + 1) * (maxL + 2));
    this.canEmpty = new Uint8Array(maxL);
    this.fillMark = new Int32Array(maxL + 1);
    this.emptyBefore = new Int32Array(maxL + 1);
    this.filledBefore = new Int32Array(maxL + 1);
    this.lineBuf = new Int8Array(maxL);
    this.lineOut = new Int8Array(maxL);
    this.rowDirty = new Uint8Array(this.H);
    this.colDirty = new Uint8Array(this.W);
    this.grid = new Int8Array(this.W * this.H);
  }

  solveLine(line, clue, out) {
    const L = line.length, k = clue.length;
    const fwd = this.fwd, bwd = this.bwd, canEmpty = this.canEmpty, fillMark = this.fillMark;
    const emptyBefore = this.emptyBefore, filledBefore = this.filledBefore;
    this.work++;
    if (this.work > this.budget) { this.out = true; return false; }
    const W1 = L + 1, W2 = L + 2;
    fwd.fill(0, 0, (k + 1) * W1);
    bwd.fill(0, 0, (k + 1) * W2);
    for (let i = 0; i < L; i++) {
      emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
      filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    }
    for (let i = 0; i <= L; i++) fwd[i] = filledBefore[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1, prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        const s = i - len;
        if (!ok && s >= 0 && emptyBefore[i] - emptyBefore[s] === 0) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = filledBefore[L] - filledBefore[i] === 0 ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2, next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && emptyBefore[e] - emptyBefore[i] === 0) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    canEmpty.fill(0, 0, L);
    fillMark.fill(0, 0, L + 1);
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
      }
    }
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (emptyBefore[s + len] - emptyBefore[s] !== 0) continue;
        const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++; fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0, e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }

  propagate(grid, dirtyRows = null, dirtyCols = null) {
    const { W, H, p } = this;
    const rd = this.rowDirty, cd = this.colDirty;
    if (dirtyRows) rd.set(dirtyRows); else rd.fill(1);
    if (dirtyCols) cd.set(dirtyCols); else cd.fill(1);
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rd[y]) continue;
        rd[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) { this.lineBuf[x] = grid[y * W + x]; if (this.lineBuf[x] === UNKNOWN) unk++; }
        if (unk === 0) continue;
        if (!this.solveLine(this.lineBuf.subarray(0, W), p.rows[y], this.lineOut)) return this.out ? 'out' : 'contradiction';
        for (let x = 0; x < W; x++) if (this.lineOut[x] !== this.lineBuf[x]) { grid[y * W + x] = this.lineOut[x]; cd[x] = 1; more = true; }
      }
      for (let x = 0; x < W; x++) {
        if (!cd[x]) continue;
        cd[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) { this.lineBuf[y] = grid[y * W + x]; if (this.lineBuf[y] === UNKNOWN) unk++; }
        if (unk === 0) continue;
        if (!this.solveLine(this.lineBuf.subarray(0, H), p.cols[x], this.lineOut)) return this.out ? 'out' : 'contradiction';
        for (let y = 0; y < H; y++) if (this.lineOut[y] !== this.lineBuf[y]) { grid[y * W + x] = this.lineOut[y]; rd[y] = 1; more = true; }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return 'solved';
  }

  trial(grid, cell, value) {
    const g = grid.slice();
    g[cell] = value;
    const dr = new Uint8Array(this.H), dc = new Uint8Array(this.W);
    dr[(cell / this.W) | 0] = 1;
    dc[cell % this.W] = 1;
    const st = this.propagate(g, dr, dc);
    return { grid: g, status: st };
  }

  // Probing: line solve, then each unknown cell tried both ways; rule out
  // contradicting values, adopt cells both trials agree on. Bounded by budget.
  probe(grid) {
    let st = this.propagate(grid);
    if (st !== 'stuck') return st;
    for (let moved = true; moved;) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (this.out) return 'out';
        if (grid[cell] !== UNKNOWN) continue;
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
        if (this.out) return 'out';
        const b = this.trial(grid, cell, EMPTY);
        if (this.out) return 'out';
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return 'solved'; }
        let changed = false;
        if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
        else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
        else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) { grid[i] = a.grid[i]; changed = true; }
          }
          if (changed) {
            st = this.propagate(grid);
            if (st !== 'stuck') return st;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  // Branch cell: first unknown cell of the line (row or column) with the fewest
  // unknown cells. Cheap: one O(cells) scan.
  branchCell(grid) {
    const { W, H } = this;
    let best = -1, bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0, first = -1;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0, first = -1;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    return best;
  }

  // Full solve: probe at root, then DFS with propagation at each node.
  solve() {
    const grid = this.grid;
    const st = this.probe(grid);
    if (st === 'solved') return { solved: true, grid, work: this.work };
    if (st === 'contradiction' || st === 'out') return { solved: false, grid, work: this.work, out: st === 'out' };
    const stack = [];
    let cur = grid;
    for (;;) {
      const cell = this.branchCell(cur);
      if (cell < 0) return { solved: false, grid: cur, work: this.work };
      const g1 = cur.slice(); g1[cell] = FILLED;
      const g2 = cur.slice(); g2[cell] = EMPTY;
      stack.push(g2);
      cur = g1;
      for (;;) {
        const s2 = this.propagate(cur);
        if (s2 === 'solved') return { solved: true, grid: cur, work: this.work };
        if (s2 === 'stuck') break;
        if (stack.length === 0) return { solved: false, grid: this.grid, work: this.work, out: s2 === 'out' };
        cur = stack.pop();
      }
    }
  }
}

export function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}


const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const GLOBAL_BUDGET = 450000;
let spent = 0;

function budgetFor(cells) {
  if (cells <= 1000) return 20000;
  if (cells <= 2500) return 150000;
  return 35000;
}

for (const id of readdirSync(INPUT).sort()) {
  const text = readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8');
  const puzzle = readPuzzle(text);
  const cells = puzzle.width * puzzle.height;
  const budget = Math.min(budgetFor(cells), Math.max(0, GLOBAL_BUDGET - spent));
  const solver = new Solver(puzzle, budget);
  const result = solver.solve();
  spent += solver.work;
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(puzzle, result.grid));
}
