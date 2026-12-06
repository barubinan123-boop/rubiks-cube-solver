// main.ts — Rubik's Cube solver for make.fun's
// "Build the best Rubik's Cube solver, 6 December 2026" bounty.
//
// A from-scratch two-phase (Kociemba) solver: IDA* search into the G1
// subgroup with combined (slice, twist) / (slice, flip) pruning tables,
// then an optimal in-G1 search with (corner, slice) / (edge, slice)
// pruning tables. Six whole-cube views are tried and the shortest
// solution wins. All budgets are node counts, never wall time, so two
// executions write byte-identical output.
//
// Usage (as the harness runs it): node main.ts
//   reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR), writes
//   /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
// Node 22 runs this file as-is (plain JavaScript, no imports beyond
// node built-ins, nothing installed).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face: U<->D, R<->L, F<->B

// The six face turns as cubie permutations and orientation deltas.
// A quarter turn of face f, clockwise as seen looking at that face.
// cp[i] = the cubie that moves to corner position i, co[i] = the
// orientation added there; same for edges. (The cube's move definition.)
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// The 18 moves: m = face * 3 + power (0 quarter, 1 half, 2 counter).
// MV_* tables are the face turns composed (power + 1) times.
const MV_CP = new Array(18);
const MV_CO = new Array(18);
const MV_EP = new Array(18);
const MV_EO = new Array(18);
const INV = new Array(18);
{
  const idCp = [0, 1, 2, 3, 4, 5, 6, 7];
  const idCo = [0, 0, 0, 0, 0, 0, 0, 0];
  const idEp = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const idEo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let f = 0; f < 6; f++) {
    let cp = idCp.slice();
    let co = idCo.slice();
    let ep = idEp.slice();
    let eo = idEo.slice();
    for (let p = 0; p < 3; p++) {
      const ncp = new Array(8);
      const nco = new Array(8);
      const nep = new Array(12);
      const neo = new Array(12);
      for (let i = 0; i < 8; i++) {
        ncp[i] = cp[CP[f][i]];
        nco[i] = (co[CP[f][i]] + CO[f][i]) % 3;
      }
      for (let i = 0; i < 12; i++) {
        nep[i] = ep[EP[f][i]];
        neo[i] = (eo[EP[f][i]] + EO[f][i]) & 1;
      }
      cp = ncp;
      co = nco;
      ep = nep;
      eo = neo;
      const m = f * 3 + p;
      MV_CP[m] = cp.slice();
      MV_CO[m] = co.slice();
      MV_EP[m] = ep.slice();
      MV_EO[m] = eo.slice();
      INV[m] = f * 3 + (2 - p);
    }
  }
}
const MOVE_NAME = [];
for (let m = 0; m < 18; m++) MOVE_NAME[m] = FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube in cubie form: cp/co (8 corners), ep/eo (12 edges).
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
const _tcp = new Array(8);
const _tco = new Array(8);
const _tep = new Array(12);
const _teo = new Array(12);
function applyMove(c, m) {
  const cpM = MV_CP[m];
  const coM = MV_CO[m];
  const epM = MV_EP[m];
  const eoM = MV_EO[m];
  const cp = c.cp;
  const co = c.co;
  const ep = c.ep;
  const eo = c.eo;
  for (let i = 0; i < 8; i++) {
    _tcp[i] = cp[cpM[i]];
    _tco[i] = (co[cpM[i]] + coM[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    _tep[i] = ep[epM[i]];
    _teo[i] = (eo[epM[i]] + eoM[i]) & 1;
  }
  for (let i = 0; i < 8; i++) {
    cp[i] = _tcp[i];
    co[i] = _tco[i];
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = _tep[i];
    eo[i] = _teo[i];
  }
}
function applyMoves(c, moves) {
  for (const m of moves) applyMove(c, m);
  return c;
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet layout (Kociemba order, faces U, R, F, D, L, B, nine each).
const FL = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [FL('U', 9), FL('R', 1), FL('F', 3)],
  [FL('U', 7), FL('F', 1), FL('L', 3)],
  [FL('U', 1), FL('L', 1), FL('B', 3)],
  [FL('U', 3), FL('B', 1), FL('R', 3)],
  [FL('D', 3), FL('F', 9), FL('R', 7)],
  [FL('D', 1), FL('L', 9), FL('F', 7)],
  [FL('D', 7), FL('B', 9), FL('L', 7)],
  [FL('D', 9), FL('R', 9), FL('B', 7)],
];
const EDGE_FACELET = [
  [FL('U', 6), FL('R', 2)],
  [FL('U', 8), FL('F', 2)],
  [FL('U', 4), FL('L', 2)],
  [FL('U', 2), FL('B', 2)],
  [FL('D', 6), FL('R', 8)],
  [FL('D', 2), FL('F', 8)],
  [FL('D', 4), FL('L', 8)],
  [FL('D', 8), FL('B', 8)],
  [FL('F', 6), FL('R', 4)],
  [FL('F', 4), FL('L', 6)],
  [FL('B', 6), FL('L', 4)],
  [FL('B', 4), FL('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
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
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---- Coordinates ----
// twist: corner orientation, 2187 values (base-3 over co[0..6]).
// flip: edge orientation, 2048 values (base-2 over eo[0..10]).
// slice: which 4 of the 12 edge positions hold the E-slice edges
// (FR, FL, BL, BR), 495 values (combinadic ranking).
// cornerPerm / edge8Perm: Lehmer code over the 8 corners / 8 U-D edges.
// slicePerm: Lehmer code over the 4 E-slice edges.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 4; k++) {
    CNK[n][k] = k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f & 1;
    s += eo[i];
    f >>= 1;
  }
  eo[11] = s & 1;
  return eo;
}
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return CNK[pos[0]][1] + CNK[pos[1]][2] + CNK[pos[2]][3] + CNK[pos[3]][4];
}
function sliceToPos(s) {
  let d = 3;
  while (d < 11 && CNK[d + 1][4] <= s) d++;
  let r = s - CNK[d][4];
  let c = 2;
  while (c + 1 < d && CNK[c + 1][3] <= r) c++;
  r -= CNK[c][3];
  let b = 1;
  while (b + 1 < c && CNK[b + 1][2] <= r) b++;
  r -= CNK[b][2];
  return [r, b, c, d];
}
function permToIndex(p) {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}
function cornerPermOf(cp) {
  return permToIndex(cp);
}
function edge8PermOf(ep) {
  return permToIndex(ep.slice(0, 8));
}
function slicePermOf(ep) {
  return permToIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}

// ---- Coordinate move tables (generated at startup) ----
const TWIST_N = 2187;
const FLIP_N = 2048;
const SLICE_N = 495;
const CP_N = 40320;
const EP8_N = 40320;
const SP_N = 24;
const twistMove = new Uint16Array(TWIST_N * 18);
const flipMove = new Uint16Array(FLIP_N * 18);
const sliceMove = new Uint16Array(SLICE_N * 18);
// Phase-2 moves only: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const cpMove = new Uint16Array(CP_N * 10);
const ep8Move = new Uint16Array(EP8_N * 10);
const spMove = new Uint8Array(SP_N * 10);

function buildMoveTables() {
  let c;
  for (let t = 0; t < TWIST_N; t++) {
    c = solvedCube();
    c.co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      applyMove(c, m);
      twistMove[t * 18 + m] = twistOf(c.co);
      applyMove(c, INV[m]);
    }
  }
  for (let f = 0; f < FLIP_N; f++) {
    c = solvedCube();
    c.eo = flipToEo(f);
    for (let m = 0; m < 18; m++) {
      applyMove(c, m);
      flipMove[f * 18 + m] = flipOf(c.eo);
      applyMove(c, INV[m]);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    const pos = sliceToPos(s);
    const posSet = new Set(pos);
    c = solvedCube();
    let u = 0;
    let v = 8;
    for (let i = 0; i < 12; i++) c.ep[i] = posSet.has(i) ? v++ : u++;
    for (let m = 0; m < 18; m++) {
      applyMove(c, m);
      sliceMove[s * 18 + m] = sliceOf(c.ep);
      applyMove(c, INV[m]);
    }
  }
  for (let p = 0; p < CP_N; p++) {
    c = solvedCube();
    c.cp = indexToPerm(p, 8);
    for (let j = 0; j < 10; j++) {
      applyMove(c, P2[j]);
      cpMove[p * 10 + j] = cornerPermOf(c.cp);
      applyMove(c, INV[P2[j]]);
    }
  }
  for (let p = 0; p < EP8_N; p++) {
    c = solvedCube();
    c.ep = indexToPerm(p, 8).concat([8, 9, 10, 11]);
    for (let j = 0; j < 10; j++) {
      applyMove(c, P2[j]);
      ep8Move[p * 10 + j] = edge8PermOf(c.ep);
      applyMove(c, INV[P2[j]]);
    }
  }
  for (let p = 0; p < SP_N; p++) {
    c = solvedCube();
    const sp = indexToPerm(p, 4);
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7, sp[0] + 8, sp[1] + 8, sp[2] + 8, sp[3] + 8];
    for (let j = 0; j < 10; j++) {
      applyMove(c, P2[j]);
      spMove[p * 10 + j] = slicePermOf(c.ep);
      applyMove(c, INV[P2[j]]);
    }
  }
}

// ---- Pruning tables (breadth-first search at startup) ----
// Phase 1: distance (in the (slice, twist) / (slice, flip) quotient) from
// the G1 coordinates. Every G1 cube shares slice = sliceOf(solved),
// twist = 0, flip = 0, so BFS from there gives a lower bound on the
// moves still needed to reach G1. Phase 2: distance to solved inside G1.
const SLICE_SOLVED = 494;
let sliceTwistPrun;
let sliceFlipPrun;
let cornerSlicePrun;
let edgeSlicePrun;

function bfsFill(table, size, start, next) {
  table.fill(255);
  const q = new Int32Array(size);
  let head = 0;
  let tail = 0;
  table[start] = 0;
  q[tail++] = start;
  while (head < tail) {
    const s = q[head++];
    const d = table[s] + 1;
    for (let k = 0; k < next.length; k++) {
      const ns = next[k](s);
      if (table[ns] === 255) {
        table[ns] = d;
        q[tail++] = ns;
      }
    }
  }
}

function buildPruneTables() {
  sliceTwistPrun = new Uint8Array(SLICE_N * TWIST_N);
  sliceFlipPrun = new Uint8Array(SLICE_N * FLIP_N);
  cornerSlicePrun = new Uint8Array(CP_N * SP_N);
  edgeSlicePrun = new Uint8Array(EP8_N * SP_N);
  const moves18 = [];
  for (let m = 0; m < 18; m++) {
    moves18.push(((s) => {
      const slice = (s / TWIST_N) | 0;
      const tw = s % TWIST_N;
      return sliceMove[slice * 18 + m] * TWIST_N + twistMove[tw * 18 + m];
    }));
  }
  bfsFill(sliceTwistPrun, SLICE_N * TWIST_N, SLICE_SOLVED * TWIST_N, moves18);
  const moves18f = [];
  for (let m = 0; m < 18; m++) {
    moves18f.push(((s) => {
      const slice = (s / FLIP_N) | 0;
      const fl = s % FLIP_N;
      return sliceMove[slice * 18 + m] * FLIP_N + flipMove[fl * 18 + m];
    }));
  }
  bfsFill(sliceFlipPrun, SLICE_N * FLIP_N, SLICE_SOLVED * FLIP_N, moves18f);
  const moves10c = [];
  for (let j = 0; j < 10; j++) {
    moves10c.push(((s) => {
      const cp = (s / SP_N) | 0;
      const sp = s % SP_N;
      return cpMove[cp * 10 + j] * SP_N + spMove[sp * 10 + j];
    }));
  }
  bfsFill(cornerSlicePrun, CP_N * SP_N, 0, moves10c);
  const moves10e = [];
  for (let j = 0; j < 10; j++) {
    moves10e.push(((s) => {
      const ep8 = (s / SP_N) | 0;
      const sp = s % SP_N;
      return ep8Move[ep8 * 10 + j] * SP_N + spMove[sp * 10 + j];
    }));
  }
  bfsFill(edgeSlicePrun, EP8_N * SP_N, 0, moves10e);
}

// ---- Search ----
// One node budget per cube, counted in DFS node visits. No wall clock
// is read anywhere, so the search is fully deterministic.
const budget = { nodes: 0, limit: 0 };
function nodeTick() {
  return ++budget.nodes <= budget.limit;
}
const DBG = !!process.env.SOLVER_DEBUG;
function dbg(...a) {
  if (DBG) console.error(...a);
}

const p1Stack = new Int32Array(32);
let p1Found = [];
let p1Collect = 6;

function dfs1(depth, limit, lastFace, lastLastFace, twist, flip, slice) {
  if (!nodeTick()) return 'abort';
  const h = Math.max(sliceTwistPrun[slice * TWIST_N + twist], sliceFlipPrun[slice * FLIP_N + flip]);
  if (h > limit - depth) return 'cut';
  if (depth === limit) {
    p1Found.push(Array.from(p1Stack.subarray(0, depth)));
    return p1Found.length >= p1Collect ? 'done' : 'ok';
  }
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (f === OPP[lastFace] && f < lastFace) continue;
    if (f === lastLastFace && OPP[f] === lastFace) continue;
    p1Stack[depth] = m;
    const r = dfs1(
      depth + 1,
      limit,
      f,
      lastFace,
      twistMove[twist * 18 + m],
      flipMove[flip * 18 + m],
      sliceMove[slice * 18 + m],
    );
    if (r === 'abort' || r === 'done') return r;
  }
  return 'ok';
}

const p2Stack = new Int32Array(32);
let p2Solution = null;

// Optimal in-G1 search (IDA*), but only up to `maxLimit`: a solution
// longer than that cannot improve the running best total, so it is not
// worth the nodes spent proving it. Node-capped per endpoint.
function dfs2opt(depth, limit, lastFace, lastLastFace, cp, ep8, sp) {
  if (!nodeTick()) return 'abort';
  const h = Math.max(cornerSlicePrun[cp * SP_N + sp], edgeSlicePrun[ep8 * SP_N + sp]);
  if (h > limit - depth) return 'cut';
  if (depth === limit) {
    p2Solution = Array.from(p2Stack.subarray(0, depth));
    return 'done';
  }
  for (let j = 0; j < 10; j++) {
    const m = P2[j];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (f === OPP[lastFace] && f < lastFace) continue;
    if (f === lastLastFace && OPP[f] === lastFace) continue;
    p2Stack[depth] = m;
    const r = dfs2opt(
      depth + 1,
      limit,
      f,
      lastFace,
      cpMove[cp * 10 + j],
      ep8Move[ep8 * 10 + j],
      spMove[sp * 10 + j],
    );
    if (r === 'abort' || r === 'done') return r;
  }
  return 'ok';
}

function solvePhase2Capped(cube, maxLimit, cap) {
  const cp = cornerPermOf(cube.cp);
  const ep8 = edge8PermOf(cube.ep);
  const sp = slicePermOf(cube.ep);
  const h0 = Math.max(cornerSlicePrun[cp * SP_N + sp], edgeSlicePrun[ep8 * SP_N + sp]);
  if (h0 > maxLimit) return null;
  const savedLimit = budget.limit;
  budget.limit = Math.min(budget.limit, budget.nodes + cap);
  const nodesBefore = budget.nodes;
  let out = null;
  for (let limit = h0; limit <= maxLimit; limit++) {
    p2Solution = null;
    const r = dfs2opt(0, limit, -1, -1, cp, ep8, sp);
    if (r === 'done' && p2Solution) {
      out = p2Solution;
      break;
    }
    if (r === 'abort') break;
  }
  budget.limit = savedLimit;
  stats.p2calls++;
  stats.p2nodes += budget.nodes - nodesBefore;
  if (out) stats.p2ok++;
  return out;
}
const stats = { p2calls: 0, p2nodes: 0, p2ok: 0 };

// ---- Whole-cube rotations (six views) ----
// Each facelet has a 3-D position and outward normal; a rotation is a
// signed permutation of the axes, applied to both.
const FACELET_POS = [];
const FACELET_NRM = [];
const FACE_NRM = [
  [0, 1, 0],
  [1, 0, 0],
  [0, 0, 1],
  [0, -1, 0],
  [-1, 0, 0],
  [0, 0, -1],
];
{
  for (let f = 0; f < 6; f++) {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        let p;
        let n;
        if (f === 0) {
          n = [0, 1, 0];
          p = [col - 1, 1, row - 1];
        } else if (f === 1) {
          n = [1, 0, 0];
          p = [1, 1 - row, 1 - col];
        } else if (f === 2) {
          n = [0, 0, 1];
          p = [col - 1, 1 - row, 1];
        } else if (f === 3) {
          n = [0, -1, 0];
          p = [col - 1, -1, 1 - row];
        } else if (f === 4) {
          n = [-1, 0, 0];
          p = [-1, 1 - row, col - 1];
        } else {
          n = [0, 0, -1];
          p = [1 - col, 1 - row, -1];
        }
        FACELET_POS.push(p);
        FACELET_NRM.push(n);
      }
    }
  }
}
function makeRotation(fn) {
  const perm = new Array(54);
  const faceMap = new Array(6);
  for (let i = 0; i < 54; i++) {
    const p2 = fn(FACELET_POS[i]);
    const n2 = fn(FACELET_NRM[i]);
    let j = -1;
    for (let k = 0; k < 54; k++) {
      const p = FACELET_POS[k];
      const n = FACELET_NRM[k];
      if (p[0] === p2[0] && p[1] === p2[1] && p[2] === p2[2] && n[0] === n2[0] && n[1] === n2[1] && n[2] === n2[2]) {
        j = k;
        break;
      }
    }
    perm[i] = j;
  }
  for (let f = 0; f < 6; f++) {
    const n2 = fn(FACE_NRM[f]);
    faceMap[f] = FACE_NRM.findIndex((n) => n[0] === n2[0] && n[1] === n2[1] && n[2] === n2[2]);
  }
  const invFace = new Array(6);
  for (let f = 0; f < 6; f++) invFace[faceMap[f]] = f;
  return { perm, faceMap, invFace };
}
const VIEWS = [
  { id: 0, rot: null }, // U up (as given)
  { id: 1, rot: makeRotation(([x, y, z]) => [x, z, -y]) }, // F up
  { id: 2, rot: makeRotation(([x, y, z]) => [-y, x, z]) }, // R up
  { id: 3, rot: makeRotation(([x, y, z]) => [x, -z, y]) }, // B up
  { id: 4, rot: makeRotation(([x, y, z]) => [y, -x, z]) }, // L up
  { id: 5, rot: makeRotation(([x, y, z]) => [x, -y, -z]) }, // D up
];
function rotateCube(cube, view) {
  // A whole-cube rotation moves each sticker to a new face AND renames
  // its colour to the face it now belongs to; only then is the result
  // a valid cube state (centres back in their home positions).
  const s = toFacelets(cube);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    out[view.rot.perm[i]] = FACES[view.rot.faceMap[FACES.indexOf(s[i])]];
  }
  return fromFacelets(out.join(''));
}
function mapMoveBack(m, view) {
  const f = (m / 3) | 0;
  return view.rot.invFace[f] * 3 + (m % 3);
}

// ---- Whole-cube solve ----
// One view: enumerate phase-1 solutions at increasing depth, and for
// each endpoint (cheapest lower bound first) run an optimal in-G1
// search. Updates the shared state with the best full solution found.
function solveView(cube, view, par, viewBudget, opts, state) {
  const maxExtraL1 = opts.maxExtraL1;
  const collect = opts.collect;
  const p2cap = opts.p2cap;
  const p2limit = opts.p2limit;
  budget.nodes = 0;
  budget.limit = viewBudget;
  const rotated = view.id === 0 ? cube : rotateCube(cube, view);
  if (!rotated) return 0;
  const tw = twistOf(rotated.co);
  const fl = flipOf(rotated.eo);
  const sl = sliceOf(rotated.ep);
  const h0 = Math.max(sliceTwistPrun[sl * TWIST_N + tw], sliceFlipPrun[sl * FLIP_N + fl]);
  if (h0 >= state.bestLen) return 0;
  dbg('view', view.id, 'h0', h0, 'bestLen', state.bestLen, 'viewBudget', viewBudget);
  for (let L1 = h0; L1 <= Math.min(h0 + maxExtraL1, state.bestLen - 1); L1++) {
    if (budget.nodes >= budget.limit) break;
    p1Found = [];
    p1Collect = collect;
    const r = dfs1(0, L1, -1, -1, tw, fl, sl);
    if (r === 'abort') break;
    dbg('  L1', L1, 'p1found', p1Found.length, 'nodes', budget.nodes);
    // Rank endpoints by their phase-2 lower bound, cheapest first.
    const ends = [];
    for (const p1 of p1Found) {
      const end = cloneCube(rotated);
      applyMoves(end, p1);
      const cp = cornerPermOf(end.cp);
      const ep8 = edge8PermOf(end.ep);
      const sp = slicePermOf(end.ep);
      const h2 = Math.max(cornerSlicePrun[cp * SP_N + sp], edgeSlicePrun[ep8 * SP_N + sp]);
      ends.push({ p1, end, h2 });
    }
    ends.sort((a, b) => a.h2 - b.h2);
    for (const { p1, end, h2 } of ends) {
      if (budget.nodes >= budget.limit) break;
      // Only a phase-2 that beats the current best total is wanted.
      const limit2 = state.bestLen === Infinity ? p2limit : state.bestLen - L1 - 1;
      if (limit2 < h2) continue;
      const p2 = solvePhase2Capped(end, limit2, p2cap);
      dbg('    p1', p1.map((m) => MOVE_NAME[m]).join(' '), 'h2', h2, 'p2', p2 ? p2.length : null, 'nodes', budget.nodes);
      if (p2 && L1 + p2.length < state.bestLen) {
        state.bestLen = L1 + p2.length;
        const full = p1.concat(p2);
        state.best = view.id === 0 ? full : full.map((m) => mapMoveBack(m, view));
      }
      if (state.bestLen <= par) break;
    }
    if (state.bestLen <= par) break;
  }
  return budget.nodes;
}

function solveCube(cube, par, cubeBudget, opts) {
  const maxExtraL1 = opts && opts.maxExtraL1 !== undefined ? opts.maxExtraL1 : 6;
  const collect = opts && opts.collect !== undefined ? opts.collect : 800;
  const p2cap = opts && opts.p2cap !== undefined ? opts.p2cap : 25000;
  const p2limit = opts && opts.p2limit !== undefined ? opts.p2limit : 14;
  const views = opts && opts.views !== undefined ? opts.views : VIEWS;
  const state = { best: null, bestLen: Infinity };
  const perView = Math.max(1, Math.floor(cubeBudget / 6));
  let used = 0;
  for (const view of views) {
    if (used >= cubeBudget) break;
    if (state.bestLen <= par) break;
    const vb = Math.min(perView, cubeBudget - used);
    used += solveView(cube, view, par, vb, { maxExtraL1, collect, p2cap, p2limit }, state);
    dbg('  view', view.id, 'done, used', used, 'bestLen', state.bestLen);
  }
  return state.best;
}

// Generous single-view retry, used only if the main search found nothing.
function solveCubeSafe(cube) {
  return solveCube(cube, 14, 3000000, { maxExtraL1: 5, collect: 1, p2cap: 500000, p2limit: 18, views: [VIEWS[0]] });
}

// ---- Entry point ----
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function main() {
  buildMoveTables();
  buildPruneTables();
  const ids = readdirSync(INPUT).sort();
  for (const id of ids) {
    const s = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(s);
    mkdirSync(join(OUTPUT, id), { recursive: true });
    if (!cube) {
      writeFileSync(join(OUTPUT, id, 'solution.txt'), '\n');
      continue;
    }
    let sol = solveCube(cube, 14, 12000000);
    if (!sol) sol = solveCubeSafe(cube);
    dbg(id, 'len', sol ? sol.length : null, 'p2calls', stats.p2calls, 'p2ok', stats.p2ok, 'p2nodes', stats.p2nodes);
    stats.p2calls = 0;
    stats.p2ok = 0;
    stats.p2nodes = 0;
    if (sol) {
      const check = cloneCube(cube);
      applyMoves(check, sol);
      if (!isSolved(check)) sol = null;
    }
    writeFileSync(join(OUTPUT, id, 'solution.txt'), sol ? sol.map((m) => MOVE_NAME[m]).join(' ') + '\n' : '\n');
  }
}

main();
