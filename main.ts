// Rubik's Cube solver for make.fun's rubiks-cube-solver-01 bounty.
//
// One run over the whole set, fully deterministic (no clock reads, no randomness:
// every search is bounded by fixed node budgets, so two executions write the same
// bytes). Per cube it runs Kociemba's two-phase search (phase 1 into the subgroup
// <U,D,R2,F2,L2,B2>, phase 2 inside it) in six variants - the three choices of
// which pair of faces the subgroup is built on, times the cube and its inverse -
// and keeps the shortest verified solution. The instances come from 16-18 move
// scrambles, so this lands near their optima and well ahead of a plain
// first-solution two-phase search. Coordinate move tables and BFS pruning tables
// are built at startup from the cube definition itself; nothing is read from
// outside the repository.
//
// The cube model and facelet order are the competition's (Kociemba's order,
// faces U, R, F, D, L, B; cubie conventions as in cubejs, MIT).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
const FACES = 'URFDLB';
// The six clockwise quarter turns as cubie permutations/orientation changes
// (corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// The 18 moves (face * 3 + power; power 0 quarter, 1 half, 2 counter-quarter) as flat tables.
const MCP = new Int8Array(18 * 8), MCO = new Int8Array(18 * 8), MEP = new Int8Array(18 * 12), MEO = new Int8Array(18 * 12);
{
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  const tcp = new Int8Array(8), tco = new Int8Array(8), tep = new Int8Array(12), teo = new Int8Array(12);
  for (let face = 0; face < 6; face++) {
    const b = BASIC[face];
    for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
    for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
    for (let power = 0; power < 3; power++) {
      for (let to = 0; to < 8; to++) { const from = b.cp[to]; tcp[to] = cp[from]; tco[to] = (co[from] + b.co[to]) % 3; }
      for (let to = 0; to < 8; to++) { cp[to] = tcp[to]; co[to] = tco[to]; }
      for (let to = 0; to < 12; to++) { const from = b.ep[to]; tep[to] = ep[from]; teo[to] = (eo[from] + b.eo[to]) % 2; }
      for (let to = 0; to < 12; to++) { ep[to] = tep[to]; eo[to] = teo[to]; }
      const m = face * 3 + power;
      for (let i = 0; i < 8; i++) { MCP[m * 8 + i] = cp[i]; MCO[m * 8 + i] = co[i]; }
      for (let i = 0; i < 12; i++) { MEP[m * 12 + i] = ep[i]; MEO[m * 12 + i] = eo[i]; }
    }
  }
}
function applyMoveTo(cp, co, ep, eo, m) {
  const tcp = new Int8Array(8), tco = new Int8Array(8), tep = new Int8Array(12), teo = new Int8Array(12);
  const b8 = m * 8, b12 = m * 12;
  for (let to = 0; to < 8; to++) { const from = MCP[b8 + to]; tcp[to] = cp[from]; tco[to] = (co[from] + MCO[b8 + to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = MEP[b12 + to]; tep[to] = ep[from]; teo[to] = (eo[from] + MEO[b12 + to]) % 2; }
  cp.set(tcp); co.set(tco); ep.set(tep); eo.set(teo);
}
function isSolved(cp, co, ep, eo) {
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}
function cloneCube(c) {
  return { cp: Int8Array.from(c.cp), co: Int8Array.from(c.co), ep: Int8Array.from(c.ep), eo: Int8Array.from(c.eo) };
}
function invertCube(c) {
  const inv = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  for (let i = 0; i < 8; i++) inv.cp[c.cp[i]] = i;
  for (let to = 0; to < 8; to++) inv.co[to] = (3 - c.co[inv.cp[to]]) % 3;
  for (let i = 0; i < 12; i++) inv.ep[c.ep[i]] = i;
  for (let to = 0; to < 12; to++) inv.eo[to] = c.eo[inv.ep[to]];
  return inv;
}
function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i], q = (m % 3) + 1, qi = (4 - q) % 4;
    out.push(((m / 3) | 0) * 3 + (qi - 1));
  }
  return out;
}

// ------------------------------------------------------------- facelet strings
const f9 = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EDGE_FACELET = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]], c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ------------------------------------------- whole-cube rotations of the net
// Each facelet gets a 3D position and an outward normal (x: R+, y: U+, z: F+),
// read off the net in the cube model's header. A rotation by a signed permutation
// matrix moves every sticker to the facelet with the rotated position and normal.
const FACELET_GEO = [];
{
  const put = (face, n, p) => { FACELET_GEO[9 * face + ((p[0] / 3) | 0) * 3 + (p[0] % 3)] = { p: p[1], n }; };
  const normals = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    put(0, normals[0], [r * 3 + c, [c - 1, 1, r - 1]]);       // U: F at the bottom of its picture
    put(1, normals[1], [r * 3 + c, [1, 1 - r, 1 - c]]);       // R: F at the left of its picture
    put(2, normals[2], [r * 3 + c, [c - 1, 1 - r, 1]]);       // F
    put(3, normals[3], [r * 3 + c, [c - 1, -1, 1 - r]]);      // D: F at the top of its picture
    put(4, normals[4], [r * 3 + c, [-1, 1 - r, c - 1]]);      // L: B at the left of its picture
    put(5, normals[5], [r * 3 + c, [1 - c, 1 - r, -1]]);      // B: R at the left of its picture
  }
}
function rotationPerm(M) {
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  const byKey = new Map();
  FACELET_GEO.forEach((g, i) => byKey.set(key(g.p, g.n), i));
  const perm = new Int8Array(54);
  FACELET_GEO.forEach((g, i) => { perm[i] = byKey.get(key(M(g.p), M(g.n))); });
  return perm;
}
const ROTATIONS = [
  { perm: rotationPerm((v) => v), name: 'UD' },
  { perm: rotationPerm(([x, y, z]) => [x, z, -y]), name: 'FB' }, // F/D become the solver's U/D
  { perm: rotationPerm(([x, y, z]) => [-y, x, z]), name: 'RL' }, // R/L become the solver's U/D
];
// Rotate a facelet string, then relabel its colours by the centres it now shows,
// so the result parses as an ordinary cube; also returns, per solver face, the
// original face a move on it turns.
function rotateAndRelabel(s, perm) {
  const t = new Array(54);
  for (let i = 0; i < 54; i++) t[perm[i]] = s[i];
  const centerOf = [];
  for (let f = 0; f < 6; f++) centerOf[f] = FACES.indexOf(t[9 * f + 4]);
  const relabel = new Array(54);
  for (let i = 0; i < 54; i++) relabel[i] = FACES[centerOf.indexOf(FACES.indexOf(t[i]))];
  return { s: relabel.join(''), faceMap: centerOf };
}

// ------------------------------------------------------------------ coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 12; k++) CNK[n].push(k === 0 ? 1 : n === 0 ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]); }
function rankPerm(p, n) {
  let r = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r += c * FACT[n - 1 - i]; }
  return r;
}
function unrankPerm(n, r, out) {
  const used = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const fct = FACT[n - 1 - i]; let c = (r / fct) | 0; r -= c * fct;
    for (let v = 0; v < n; v++) if (!used[v]) { if (c === 0) { out[i] = v; used[v] = 1; break; } c--; }
  }
  return out;
}
function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function sliceRankOf(ep) {
  // Colex rank of the 4 positions holding the slice edges (values 8..11).
  let r = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; r += CNK[i][k]; }
  return r;
}
// In this ranking the slice edges sitting in their own layer (positions 8..11)
// have rank C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494, not 0: BFS roots and goal tests
// use that home value.
const SLICE_HOME = 494;
function coordsOf(cube) {
  return { twist: twistOf(cube.co), flip: flipOf(cube.eo), slice: sliceRankOf(cube.ep) };
}

// ------------------------------------------------------------- move tables
function buildMoveTable(size, repOf, coordOf) {
  const table = new Uint16Array(size * 18);
  const cube = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  for (let c = 0; c < size; c++) {
    repOf(c, cube);
    for (let m = 0; m < 18; m++) {
      const save = { cp: Int8Array.from(cube.cp), co: Int8Array.from(cube.co), ep: Int8Array.from(cube.ep), eo: Int8Array.from(cube.eo) };
      applyMoveTo(cube.cp, cube.co, cube.ep, cube.eo, m);
      table[c * 18 + m] = coordOf(cube);
      cube.cp.set(save.cp); cube.co.set(save.co); cube.ep.set(save.ep); cube.eo.set(save.eo);
    }
  }
  return table;
}
const identityCube = (cube) => { for (let i = 0; i < 8; i++) { cube.cp[i] = i; cube.co[i] = 0; } for (let i = 0; i < 12; i++) { cube.ep[i] = i; cube.eo[i] = 0; } };
const twistMove = buildMoveTable(2187, (t, cube) => {
  identityCube(cube); let sum = 0;
  for (let i = 6; i >= 0; i--) { cube.co[i] = t % 3; sum += cube.co[i]; t = (t / 3) | 0; }
  cube.co[7] = (3 - (sum % 3)) % 3;
}, (cube) => twistOf(cube.co));
const flipMove = buildMoveTable(2048, (f, cube) => {
  identityCube(cube); let sum = 0;
  for (let i = 10; i >= 0; i--) { cube.eo[i] = f % 2; sum += cube.eo[i]; f = (f / 2) | 0; }
  cube.eo[11] = sum % 2;
}, (cube) => flipOf(cube.eo));
function sliceRepPositions(rank) {
  const pos = [0, 0, 0, 0]; let r = rank;
  for (let k = 4; k >= 1; k--) { let p = k - 1; while (CNK[p + 1][k] <= r) p++; pos[k - 1] = p; r -= CNK[p][k]; }
  return pos;
}
const sliceMove = buildMoveTable(495, (s, cube) => {
  identityCube(cube); const pos = sliceRepPositions(s);
  for (let i = 0; i < 12; i++) cube.ep[i] = -1;
  pos.forEach((p, k) => { cube.ep[p] = 8 + k; });
  let next = 0; for (let i = 0; i < 12; i++) if (cube.ep[i] === -1) cube.ep[i] = next++;
}, (cube) => sliceRankOf(cube.ep));
const cornerPermMove = buildMoveTable(40320, (c, cube) => {
  identityCube(cube); unrankPerm(8, c, cube.cp);
}, (cube) => rankPerm(cube.cp, 8));
// Phase-2-only coordinates (defined when the slice edges are home).
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
function buildP2MoveTable(size, repOf, coordOf) {
  const table = new Uint16Array(size * 18);
  const cube = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  for (let c = 0; c < size; c++) {
    repOf(c, cube);
    for (const m of P2MOVES) {
      const save = { cp: Int8Array.from(cube.cp), co: Int8Array.from(cube.co), ep: Int8Array.from(cube.ep), eo: Int8Array.from(cube.eo) };
      applyMoveTo(cube.cp, cube.co, cube.ep, cube.eo, m);
      table[c * 18 + m] = coordOf(cube);
      cube.cp.set(save.cp); cube.co.set(save.co); cube.ep.set(save.ep); cube.eo.set(save.eo);
    }
  }
  return table;
}
const udEdgePermMove = buildP2MoveTable(40320, (u, cube) => {
  identityCube(cube); unrankPerm(8, u, cube.ep);
}, (cube) => rankPerm(cube.ep, 8));
const slicePermMove = buildP2MoveTable(24, (p, cube) => {
  identityCube(cube); const perm = unrankPerm(4, p, new Int8Array(4));
  for (let k = 0; k < 4; k++) cube.ep[8 + k] = 8 + perm[k];
}, (cube) => rankPerm([cube.ep[8] - 8, cube.ep[9] - 8, cube.ep[10] - 8, cube.ep[11] - 8], 4));

// ------------------------------------------------------------- pruning tables
function bfs(size, start, step) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[start] = 0; queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++], d = dist[cur] + 1;
    for (let m = 0; m < 18; m++) {
      const ns = step(cur, m);
      if (ns >= 0 && dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
const pruneTwistSlice = bfs(2187 * 495, SLICE_HOME, (s, m) => {
  const t = (s / 495) | 0, sl = s % 495;
  return twistMove[t * 18 + m] * 495 + sliceMove[sl * 18 + m];
});
const pruneFlipSlice = bfs(2048 * 495, SLICE_HOME, (s, m) => {
  const f = (s / 495) | 0, sl = s % 495;
  return flipMove[f * 18 + m] * 495 + sliceMove[sl * 18 + m];
});
function bfsP2(size, step) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++], d = dist[cur] + 1;
    for (const m of P2MOVES) {
      const ns = step(cur, m);
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
const pruneCornerSliceP2 = bfsP2(40320 * 24, (s, m) => {
  const cp = (s / 24) | 0, sp = s % 24;
  return cornerPermMove[cp * 18 + m] * 24 + slicePermMove[sp * 18 + m];
});
const pruneUDEdgeSliceP2 = bfsP2(40320 * 24, (s, m) => {
  const ue = (s / 24) | 0, sp = s % 24;
  return udEdgePermMove[ue * 18 + m] * 24 + slicePermMove[sp * 18 + m];
});

// ------------------------------------------------------------------- searching
const AXIS = [0, 1, 2, 0, 1, 2];
function allowed(face, prevFace) {
  if (prevFace < 0) return true;
  if (AXIS[face] !== AXIS[prevFace]) return true;
  return face > prevFace; // same axis: only the increasing face order, never a repeat
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
function reduceMoves(moves) {
  const st = [];
  for (const m of moves) {
    const face = (m / 3) | 0; let q = (m % 3) + 1;
    if (st.length && ((st[st.length - 1] / 3) | 0) === face) {
      const top = st.pop(); q = ((top % 3) + 1 + q) % 4;
      if (q === 0) continue;
      st.push(face * 3 + (q - 1));
    } else st.push(m);
  }
  return st;
}
function verify(cube, moves) {
  const c = cloneCube(cube);
  for (const m of moves) applyMoveTo(c.cp, c.co, c.ep, c.eo, m);
  return isSolved(c.cp, c.co, c.ep, c.eo);
}
// Phase 1: enumerate solutions of exactly `depth` moves into G1; cb(path) may return true to stop.
function dfsPhase1(tw, fl, sl, depth, prevFace, path, budget, cb) {
  if (budget.left <= 0) return true;
  if (depth === 0) return (tw === 0 && fl === 0 && sl === SLICE_HOME) ? cb(path) : false;
  budget.left--;
  const h = Math.max(pruneTwistSlice[tw * 495 + sl], pruneFlipSlice[fl * 495 + sl]);
  if (h > depth) return false;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (!allowed(face, prevFace)) continue;
    path.push(m);
    const stop = dfsPhase1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth - 1, face, path, budget, cb);
    path.pop();
    if (stop) return true;
  }
  return false;
}
// Phase 2: first solution of exactly `depth` moves inside G1, or false.
function dfsPhase2(cperm, uep, sp, depth, prevFace, path, budget) {
  if (budget.left <= 0) return false;
  if (depth === 0) return cperm === 0 && uep === 0 && sp === 0;
  budget.left--;
  const h = Math.max(pruneCornerSliceP2[cperm * 24 + sp], pruneUDEdgeSliceP2[uep * 24 + sp]);
  if (h > depth) return false;
  for (const m of P2MOVES) {
    const face = (m / 3) | 0;
    if (!allowed(face, prevFace)) continue;
    path.push(m);
    if (dfsPhase2(cornerPermMove[cperm * 18 + m], udEdgePermMove[uep * 18 + m], slicePermMove[sp * 18 + m], depth - 1, face, path, budget)) return true;
    path.pop();
  }
  return false;
}
function phase2Coords(cube) {
  return {
    cperm: rankPerm(cube.cp, 8), uep: rankPerm(cube.ep, 8),
    sp: rankPerm([cube.ep[8] - 8, cube.ep[9] - 8, cube.ep[10] - 8, cube.ep[11] - 8], 4),
  };
}
// Two-phase search on one cube: returns a solution strictly shorter than
// `capLen` (or any solution when capLen is 99), the best it finds within the
// node budget, or null.
function twoPhase(cube, budget, capLen) {
  const co = coordsOf(cube);
  const lb1 = Math.max(pruneTwistSlice[co.twist * 495 + co.slice], pruneFlipSlice[co.flip * 495 + co.slice]);
  let best = null;
  for (let d1 = lb1; d1 <= 12; d1++) {
    if (best && d1 >= best.length) break;
    if (capLen <= d1) break;
    if (budget.left <= 0) break;
    const path = [];
    dfsPhase1(co.twist, co.flip, co.slice, d1, -1, path, budget, (p1) => {
      const c2 = cloneCube(cube);
      for (const m of p1) applyMoveTo(c2.cp, c2.co, c2.ep, c2.eo, m);
      const pc = phase2Coords(c2);
      const lb2 = Math.max(pruneCornerSliceP2[pc.cperm * 24 + pc.sp], pruneUDEdgeSliceP2[pc.uep * 24 + pc.sp]);
      const cap = Math.min(best ? best.length : 99, capLen, 23) - d1 - 1; // never chase totals over 22
      for (let d2 = lb2; d2 <= cap; d2++) {
        const p2 = [];
        if (dfsPhase2(pc.cperm, pc.uep, pc.sp, d2, -1, p2, budget)) {
          const cand = reduceMoves([...p1, ...p2]);
          if (!best || cand.length < best.length) best = cand;
          break;
        }
        if (budget.left <= 0) break;
      }
      return budget.left <= 0 || (best && best.length <= d1 + lb2);
    });
  }
  return best;
}

// ------------------------------------------------------------------------ main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const VARIANT_BUDGET = 2500000; // search nodes per variant (axis x direction)
const ids = readdirSync(I).sort();
for (const id of ids) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  let best = null;
  if (cube !== null && !isSolved(cube.cp, cube.co, cube.ep, cube.eo)) {
    const inv = invertCube(cube);
    const variants = [];
    for (const rot of ROTATIONS) for (const dir of [0, 1]) variants.push({ rot, dir });
    // The plain orientation first, its inverse second, then the other axes.
    variants.sort((a, b) => (ROTATIONS.indexOf(a.rot) * 2 + a.dir) - (ROTATIONS.indexOf(b.rot) * 2 + b.dir));
    for (const v of variants) {
      if (best && best.length <= 14) break;
      const src = v.dir === 0 ? cube : inv;
      const { s, faceMap } = rotateAndRelabel(toFacelets(src), v.rot.perm);
      const vc = fromFacelets(s);
      if (vc === null) continue;
      const budget = { left: VARIANT_BUDGET };
      const sol = twoPhase(vc, budget, best ? best.length : 99);
      if (!sol) continue;
      let mapped = sol.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));
      if (v.dir === 1) mapped = invertMoves(mapped);
      mapped = reduceMoves(mapped);
      if (verify(cube, mapped) && (!best || mapped.length < best.length)) best = mapped;
    }
  }
  const solution = best ?? (cube !== null && isSolved(cube.cp, cube.co, cube.ep, cube.eo) ? [] : []);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
}
