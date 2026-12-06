// Rubik's Cube solver, written from scratch for rubiks-cube-solver-01-run-20261206.
//
// Approach: Herbert Kociemba's two-phase algorithm, implemented here in my own
// code from the algorithm's published description. Phase 1 drives the cube into
// the subgroup H = <U, D, R2, F2, L2, B2> (all corners and edges oriented, the
// four middle-slice edges in the slice) by iterative deepening with pruning
// tables; phase 2 finishes inside H with an optimal search over its ten moves.
// Unlike the house baseline, which stops at its first solution of at most 22
// moves, this solver keeps searching after the first solution and returns the
// shortest one it finds within a fixed node budget. The budget counts search
// nodes, never the wall clock, so two executions write the same bytes.
//
// Scoring reminder: a solution of `moves` earns 200 + 800 * min(1, par/moves)^2
// with par = scramble length - 2 (14..16 here), so every move under 22 counts.
//
// Node 22 runs this file directly (erasable TypeScript syntax only). Standard
// library only; no network, no clock, no randomness.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces in Kociemba order. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A cube is its cubies:
// cp/co for corners, ep/eo for edges. A face turn is a cubie permutation:
// cp[to] is the cubie that ends up at position `to`, co[to] the orientation
// it gains there (mod 3); ep/eo likewise (mod 2).
const FACES = 'URFDLB';
const BASIC = [
  // U: URF<-UBR, UFL<-URF, ULB<-UFL, UBR<-ULB ; UR<-UB, UF<-UR, UL<-UF, UB<-UL
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R: URF<-DFR, UBR<-URF, DRB<-UBR, DFR<-DRB ; UR<-FR, FR<-DR, DR<-BR, BR<-UR
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F: URF<-UFL, UFL<-DLF, DLF<-DFR, DFR<-URF ; UF<-FL, FR<-UF, DF<-FR, FL<-DF
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D: DFR<-DLF, DLF<-DBL, DBL<-DRB, DRB<-DFR ; DF<-DL, DR<-DF, DB<-DR, DL<-DB
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L: UFL<-ULB, ULB<-DBL, DBL<-DLF, DLF<-UFL ; UL<-BL, FL<-UL, DL<-FL, BL<-DL
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B: UBR<-DRB, ULB<-UBR, DBL<-ULB, DRB<-DBL ; UB<-BR, BL<-UB, DB<-BL, BR<-DB
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet numbers in the 54-letter string: face f occupies 9f..9f+8, row by row.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  reset(): Cube {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    return this;
  }
  clone(): Cube {
    return new Cube(this);
  }
  // Multiply by BASIC[face] `times` times (times 1..3 quarter turns).
  turnFace(face: number, times: number): Cube {
    const m = BASIC[face];
    for (let t = 0; t < times; t++) {
      const ncp = new Array(8);
      const nco = new Array(8);
      const nep = new Array(12);
      const neo = new Array(12);
      for (let to = 0; to < 8; to++) {
        const from = m.cp[to];
        ncp[to] = this.cp[from];
        nco[to] = (this.co[from] + m.co[to]) % 3;
      }
      for (let to = 0; to < 12; to++) {
        const from = m.ep[to];
        nep[to] = this.ep[from];
        neo[to] = (this.eo[from] + m.eo[to]) % 2;
      }
      this.cp = ncp;
      this.co = nco;
      this.ep = nep;
      this.eo = neo;
    }
    return this;
  }
  // Move number m: face m/3, power m%3 (0 quarter, 1 half, 2 counter-quarter).
  turn(m: number): Cube {
    return this.turnFace((m / 3) | 0, (m % 3) + 1);
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++)
      for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++)
      for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const c0 = s[CORNER_FACELET[i][ori]];
      const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
// A coordinate is one number for one aspect of the cube. Permutation
// coordinates use the combinatorial number system: for the pieces start..end
// (k+1 of them) among n positions, index = combRank * (k+1)! + lehmerRank,
// where combRank ranks the chosen positions and lehmerRank ranks the pieces
// in position order. get and set below are exact inverses.
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function fact(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function permGet(perm: number[], n: number, start: number, end: number): number {
  const k = end - start;
  const pos: number[] = [];
  for (let j = 0; j < n; j++) if (perm[j] >= start && perm[j] <= end) pos.push(j);
  let a = 0;
  for (let i = 0; i <= k; i++) a += cnk(pos[i], i + 1);
  let b = 0;
  for (let i = 0; i <= k; i++) {
    let c = 0;
    for (let j = i + 1; j <= k; j++) if (perm[pos[j]] < perm[pos[i]]) c++;
    b += c * fact(k - i);
  }
  return a * fact(k + 1) + b;
}
function permSet(perm: number[], n: number, start: number, end: number, index: number): void {
  const k = end - start;
  const f = fact(k + 1);
  let a = Math.floor(index / f);
  let b = index % f;
  const pos: number[] = new Array(k + 1);
  let rem = a;
  for (let i = k; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= rem) p++;
    pos[i] = p;
    rem -= cnk(p, i + 1);
  }
  const avail: number[] = [];
  for (let i = 0; i <= k; i++) avail.push(i);
  const seq: number[] = new Array(k + 1);
  for (let i = 0; i <= k; i++) {
    const d = Math.floor(b / fact(k - i));
    b %= fact(k - i);
    seq[i] = avail.splice(d, 1)[0];
  }
  for (let j = 0; j < n; j++) perm[j] = -1;
  for (let i = 0; i <= k; i++) perm[pos[i]] = start + seq[i];
  // Fill the untouched positions with the remaining pieces in order.
  const used = new Set<number>();
  for (let j = 0; j < n; j++) if (perm[j] !== -1) used.add(perm[j]);
  let next = 0;
  for (let j = 0; j < n; j++) {
    if (perm[j] !== -1) continue;
    while (used.has(next)) next++;
    perm[j] = next;
    used.add(next);
  }
}

const twistGet = (c: Cube): number => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + c.co[i];
  return v;
};
const twistSet = (c: Cube, v: number): void => {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    s += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
};
const flipGet = (c: Cube): number => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i];
  return v;
};
const flipSet = (c: Cube, v: number): void => {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    s += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
};
// FR, FL, BL, BR edges (8..11): index = slice-position rank * 24 + order rank.
const frToBrGet = (c: Cube): number => permGet(c.ep, 12, 8, 11);
const frToBrSet = (c: Cube, v: number): void => permSet(c.ep, 12, 8, 11, v);
// URF..DLF corners (0..5) among the 8 corner positions.
const urfToDlfGet = (c: Cube): number => permGet(c.cp, 8, 0, 5);
const urfToDlfSet = (c: Cube, v: number): void => permSet(c.cp, 8, 0, 5, v);
// UR..DF edges (0..5) among the 8 non-slice positions; only meaningful once
// the cube is in phase 2 (slice edges in the slice), which is exactly when
// this coordinate is read.
const urToDfGet = (c: Cube): number => permGet(c.ep, 8, 0, 5);
const urToDfSet = (c: Cube, v: number): void => {
  // Place the six edges among positions 0..7, then put the slice edges in
  // their home slots and the two remaining edges in the two free slots.
  const k = 5;
  const f = fact(k + 1);
  let a = Math.floor(v / f);
  let b = v % f;
  const pos: number[] = new Array(k + 1);
  let rem = a;
  for (let i = k; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= rem) p++;
    pos[i] = p;
    rem -= cnk(p, i + 1);
  }
  const avail: number[] = [0, 1, 2, 3, 4, 5];
  const seq: number[] = new Array(k + 1);
  for (let i = 0; i <= k; i++) {
    const d = Math.floor(b / fact(k - i));
    b %= fact(k - i);
    seq[i] = avail.splice(d, 1)[0];
  }
  const ep = new Array(12).fill(-1);
  for (let i = 0; i <= k; i++) ep[pos[i]] = seq[i];
  const rest = [6, 7, 8, 9, 10, 11];
  let ri = 0;
  for (let j = 0; j < 12; j++) if (ep[j] === -1) ep[j] = rest[ri++];
  c.ep = ep;
};
const cornerParity = (c: Cube): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Allowed next moves after a move of face `last` (6 = no previous move):
// never the same face twice, and opposite faces only in the order U D, R L, F B.
function nextMoves(moves: number[], last: number): number[] {
  return moves.filter((m) => {
    const f = (m / 3) | 0;
    return last === 6 || (f !== last && f !== last - 3);
  });
}
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last <= 6; last++) {
  NEXT1.push(nextMoves(ALL18, last));
  NEXT2.push(nextMoves(MOVES2, last));
}

const T: Record<string, Int32Array | Int8Array | Uint8Array> = {};
let SLICE_SOLVED = 0;

function buildMoveTable(size: number, get: (c: Cube) => number, set: (c: Cube, v: number) => void, moves: number[]): Int32Array {
  const table = new Int32Array(size * 18).fill(-1);
  const c = new Cube();
  for (let i = 0; i < size; i++) {
    c.reset();
    set(c, i);
    for (const m of moves) {
      const d = c.clone();
      d.turn(m);
      table[i * 18 + m] = get(d);
    }
  }
  return table;
}

function buildPruning(size: number, moves: number[], next: (i: number, m: number) => number, root = 0): Int8Array {
  const t = new Int8Array(size).fill(-1);
  t[root] = 0;
  let done = 1;
  for (let d = 0; done < size; d++) {
    for (let i = 0; i < size; i++) {
      if (t[i] !== d) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (j < 0 || j >= size) continue;
        if (t[j] === -1) {
          t[j] = d + 1;
          done++;
        }
      }
    }
  }
  return t;
}

export function initTables(): void {
  if ((T as Record<string, unknown>).ready) return;
  const solved = new Cube();
  SLICE_SOLVED = Math.floor(frToBrGet(solved) / 24);
  T.twist = buildMoveTable(N_TWIST, twistGet, twistSet, ALL18);
  T.flip = buildMoveTable(N_FLIP, flipGet, flipSet, ALL18);
  T.frToBr = buildMoveTable(N_FRTOBR, frToBrGet, frToBrSet, ALL18);
  T.urfToDlf = buildMoveTable(N_URFTODLF, urfToDlfGet, urfToDlfSet, ALL18);
  T.urToDf = buildMoveTable(N_URTODF, urToDfGet, urToDfSet, MOVES2);
  // Slice position (0..494) move table, derived from the FRtoBR table.
  const slicePos = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    const c = new Cube();
    frToBrSet(c, s * 24);
    for (const m of ALL18) {
      const d = c.clone();
      d.turn(m);
      slicePos[s * 18 + m] = Math.floor(frToBrGet(d) / 24);
    }
  }
  T.slicePos = slicePos;
  // Slice permutation (0..23) move table under phase-2 moves.
  const slicePerm = new Int32Array(24 * 18).fill(-1);
  for (let p = 0; p < 24; p++) {
    const c = new Cube();
    frToBrSet(c, SLICE_SOLVED * 24 + p);
    for (const m of MOVES2) {
      const d = c.clone();
      d.turn(m);
      slicePerm[p * 18 + m] = frToBrGet(d) % 24;
    }
  }
  T.slicePerm = slicePerm;
  // Corner parity move table.
  const parity = new Int32Array(2 * 18);
  for (let p = 0; p < 2; p++) {
    const c = new Cube();
    if (p === 1) {
      const t = c.cp[0];
      c.cp[0] = c.cp[1];
      c.cp[1] = t;
    }
    for (const m of ALL18) {
      const d = c.clone();
      d.turn(m);
      parity[p * 18 + m] = cornerParity(d);
    }
  }
  T.parity = parity;
  // Phase-1 pruning: (slice, twist) and (slice, flip). The solved state is
  // slice SLICE_SOLVED, twist/flip 0, so the BFS roots there, not at index 0.
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  T.prunTwist = buildPruning(N_SLICE * N_TWIST, ALL18, (i, m) => {
    const s = (i / N_TWIST) | 0;
    const tw = i % N_TWIST;
    return slicePos[s * 18 + m] * N_TWIST + twist[tw * 18 + m];
  }, SLICE_SOLVED * N_TWIST);
  T.prunFlip = buildPruning(N_SLICE * N_FLIP, ALL18, (i, m) => {
    const s = (i / N_FLIP) | 0;
    const fl = i % N_FLIP;
    return slicePos[s * 18 + m] * N_FLIP + flip[fl * 18 + m];
  }, SLICE_SOLVED * N_FLIP);
  // Phase-2 pruning: (slice perm, URFtoDLF, parity) and (slice perm, URtoDF, parity).
  const urf = T.urfToDlf as Int32Array;
  const urdf = T.urToDf as Int32Array;
  const sperm = T.slicePerm as Int32Array;
  const par = T.parity as Int32Array;
  T.prun2A = buildPruning(24 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const p = i % 2;
    const rest = (i / 2) | 0;
    const s = (rest / N_URFTODLF) | 0;
    const u = rest % N_URFTODLF;
    return (sperm[s * 18 + m] * N_URFTODLF + urf[u * 18 + m]) * 2 + par[p * 18 + m];
  });
  T.prun2B = buildPruning(24 * N_URTODF * 2, MOVES2, (i, m) => {
    const p = i % 2;
    const rest = (i / 2) | 0;
    const s = (rest / N_URTODF) | 0;
    const u = rest % N_URTODF;
    return (sperm[s * 18 + m] * N_URTODF + urdf[u * 18 + m]) * 2 + par[p * 18 + m];
  });
  (T as Record<string, unknown>).ready = true;
}

// Tables for testing tools (the solver itself only uses initTables + solveCube).
export function getTables(): Record<string, Int32Array | Int8Array | Uint8Array> {
  initTables();
  return T;
}

export const COORD = { twistGet, flipGet, frToBrGet, urfToDlfGet, cornerParity };
// Shortest solution found within `nodeBudget` search nodes (phase 1 + phase 2
// recursive calls). maxLength 22: the baseline's ceiling, kept so the search
// never returns a longer answer than the house baseline's worst.
export function solveCube(cube: Cube, nodeBudget: number, maxLength = 22): { moves: number[] | null; nodes: number } {
  initTables();
  const twist = T.twist as Int32Array;
  const flip = T.flip as Int32Array;
  const frToBr = T.frToBr as Int32Array;
  const urf = T.urfToDlf as Int32Array;
  const urdf = T.urToDf as Int32Array;
  const sperm = T.slicePerm as Int32Array;
  const par = T.parity as Int32Array;
  const prunTwist = T.prunTwist as Int8Array;
  const prunFlip = T.prunFlip as Int8Array;
  const prun2A = T.prun2A as Int8Array;
  const prun2B = T.prun2B as Int8Array;

  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const fr0 = frToBrGet(cube);
  const slice0 = Math.floor(fr0 / 24);

  const path = new Int8Array(48);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (fl: number, tw: number, sl: number): number =>
    Math.max(prunFlip[sl * N_FLIP + fl], prunTwist[sl * N_TWIST + tw]);
  const dist2 = (ud: number, uf: number, sp: number, pa: number): number =>
    Math.max(prun2B[(sp * N_URTODF + ud) * 2 + pa], prun2A[(sp * N_URFTODLF + uf) * 2 + pa]);

  function phase2(depth: number, togo: number, ud: number, uf: number, sp: number, pa: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(ud, uf, sp, pa) === 0;
    if (dist2(ud, uf, sp, pa) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          urdf[ud * 18 + m],
          urf[uf * 18 + m],
          sperm[sp * 18 + m],
          par[pa * 18 + m],
          (m / 3) | 0,
        )
      )
        return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    const c = cube.clone();
    for (let i = 0; i < d1; i++) c.turn(path[i]);
    const ud = urToDfGet(c);
    const uf = urfToDlfGet(c);
    const sp = frToBrGet(c) % 24;
    const pa = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(ud, uf, sp, pa);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, ud, uf, sp, pa, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, fl: number, tw: number, fr: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(fl, tw, Math.floor(fr / 24)) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, Math.floor(fr / 24)) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flip[fl * 18 + m], twist[tw * 18 + m], frToBr[fr * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, fr0, 6);
  return { moves: best, nodes: spent };
}

// Search nodes per cube. Fixed constant: two runs spend the same nodes and
// write the same bytes. Tuned on the practice set: 5M nodes scored 636,474
// (baseline 585,405) in ~4s; 50M scored 667,388 in ~26s; 80M scored only
// 672,250 in ~40s, so 50M is the point where extra search stops paying for
// the wall-clock risk on a 60-second budget (a timeout earns nothing).
const NODES_PER_CUBE = 50000000;

// ---------------------------------------------------------------- driver
function resolveOutputDir(): string {
  if (process.env.MAKEFUN_OUTPUT_DIR) return process.env.MAKEFUN_OUTPUT_DIR;
  if (existsSync('/output')) return '/output';
  return 'out';
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = resolveOutputDir();
  const ids = readdirSync(inputDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = Cube.fromFacelets(text);
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const { moves } = solveCube(cube, NODES_PER_CUBE);
    const dir = join(outputDir, id);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'solution.txt');
    writeFileSync(file, (moves ?? []).map(moveName).join(' ') + '\n');
    chmodSync(file, 0o644);
  }
}

if (process.argv[1]?.endsWith('main.ts')) main();
