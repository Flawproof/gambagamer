const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PAYTABLE = {
  W: { 3: 10, 4: 20, 5: 50 },
  H1: { 3: 10, 4: 20, 5: 50 },
  H2: { 3: 3, 4: 5, 5: 15 },
  H3: { 3: 2, 4: 3, 5: 10 },
  H4: { 3: 1, 4: 2, 5: 8 },
  L1: { 3: 0.5, 4: 1, 5: 5 },
  L2: { 3: 0.3, 4: 0.7, 5: 3 },
  L3: { 3: 0.3, 4: 0.7, 5: 3 },
  L4: { 3: 0.2, 4: 0.5, 5: 2 },
  L5: { 3: 0.1, 4: 0.3, 5: 1 },
};

const LINES = [
  [0, 0, 0, 0, 0], [1, 1, 1, 1, 1], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2], [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 1, 2, 1],
  [1, 2, 1, 0, 1], [0, 1, 1, 1, 2], [2, 1, 1, 1, 0], [0, 1, 0, 1, 2],
  [2, 1, 2, 1, 0], [1, 1, 0, 1, 1], [1, 1, 2, 1, 1], [0, 2, 1, 0, 2],
  [2, 0, 1, 2, 0], [0, 0, 2, 0, 0], [2, 2, 0, 2, 2], [1, 0, 0, 0, 1],
];

const FS_TRIGGERS_BASE = { 3: 8, 4: 12, 5: 15 };
const FS_RETRIGGER_MIN = Number(process.env.T_RETRIG_MIN ?? 3);
const FS_TRIGGERS_FREE = { 2: 3, 3: 5, 4: 8, 5: 12 };
const FS_MULT_WEIGHTS = process.env.T_MULT_LOW !== "0"
  ? { 2: 70, 3: 50, 4: 25, 5: 12, 10: 4 }
  : { 2: 60, 3: 80, 4: 50, 5: 20, 10: 15, 20: 10, 50: 5 };
const MULT_ADDITIVE = process.env.T_MULT_ADD !== "0";
const WINCAP = 5000;
const BONUS_COST = 100;

function loadReels(file) {
  const rows = fs.readFileSync(path.join(__dirname, "reels", file), "utf8")
    .trim().split("\n").map((r) => r.trim().split(","));
  const reels = [[], [], [], [], []];
  for (const row of rows) for (let i = 0; i < 5; i++) reels[i].push(row[i]);
  return reels;
}

function tuneReels(reels, { scatters = 0, wilds = 0, highs = 0 }) {
  const HIGH = ["H1", "H2", "H3", "H4"];
  return reels.map((strip, r) => {
    const s = strip.slice();
    const step = Math.floor(s.length / Math.max(1, scatters + wilds + highs + 1));
    let idx = 7 + r * 3;
    for (let i = 0; i < scatters; i++) { s[idx % s.length] = "S"; idx += step; }
    for (let i = 0; i < wilds; i++) { s[idx % s.length] = "W"; idx += step; }
    for (let i = 0; i < highs; i++) { s[idx % s.length] = HIGH[(i + r) % 4]; idx += step; }
    return s;
  });
}

const TUNING = {
  base: { scatters: Number(process.env.T_BASE_S ?? 2), wilds: Number(process.env.T_BASE_W ?? 3), highs: Number(process.env.T_BASE_H ?? 10) },
  free: { scatters: Number(process.env.T_FREE_S ?? 1), wilds: Number(process.env.T_FREE_W ?? 3), highs: Number(process.env.T_FREE_H ?? 4) },
};
const BASE_REELS = tuneReels(loadReels("BR0.csv"), TUNING.base);
const FREE_REELS = tuneReels(loadReels("FR0.csv"), TUNING.free);

function rint(n) {
  return crypto.randomInt(n);
}

function weightedPick(weights) {
  const entries = Object.entries(weights);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rint(total);
  for (const [v, w] of entries) {
    if (r < w) return Number(v);
    r -= w;
  }
  return Number(entries[0][0]);
}

function drawBoard(reels, opts = {}) {
  const board = [];
  for (let r = 0; r < 5; r++) {
    const strip = reels[r];
    const stop = rint(strip.length);
    const col = [];
    for (let row = 0; row < 3; row++) col.push({ sym: strip[(stop + row) % strip.length] });
    board.push(col);
  }
  if (opts.forceScatters) {
    const cols = [0, 1, 2, 3, 4].sort(() => Math.random() - 0.5).slice(0, opts.forceScatters);
    for (const c of cols) {
      for (const cell of board[c]) if (cell.sym === "S") continue;
      board[c][rint(3)].sym = "S";
    }
  }
  return board;
}

function assignMultipliers(board, inFreeGame) {
  for (const col of board)
    for (const cell of col)
      if (cell.sym === "W") cell.mult = inFreeGame ? weightedPick(FS_MULT_WEIGHTS) : 1;
}

function countScatters(board) {
  const pos = [];
  board.forEach((col, r) => col.forEach((cell, row) => {
    if (cell.sym === "S") pos.push([r, row]);
  }));
  return pos;
}

function evaluateLines(board, bet) {
  const wins = [];
  let total = 0;
  LINES.forEach((line, li) => {
    const cells = line.map((row, r) => board[r][row]);
    let baseSym = null;
    let kind = 0;
    const positions = [];
    for (let i = 0; i < 5; i++) {
      const s = cells[i].sym;
      if (s === "S") break;
      if (s === "W") {
        kind++;
        positions.push([i, line[i]]);
        continue;
      }
      if (baseSym === null) baseSym = s;
      if (s === baseSym) {
        kind++;
        positions.push([i, line[i]]);
      } else break;
    }
    const paySym = baseSym === null ? "W" : baseSym;
    let best = null;
    if (PAYTABLE[paySym] && PAYTABLE[paySym][Math.min(kind, 5)]) {
      best = { sym: paySym, kind, win: PAYTABLE[paySym][kind] };
    }
    if (baseSym !== null) {
      let wilds = 0;
      while (wilds < 5 && cells[wilds].sym === "W") wilds++;
      if (wilds >= 3 && PAYTABLE.W[wilds] && (!best || PAYTABLE.W[wilds] > best.win)) {
        best = { sym: "W", kind: wilds, win: PAYTABLE.W[wilds] };
      }
    }
    if (best) {
      let mult = 1;
      let addSum = 0;
      for (let i = 0; i < best.kind; i++)
        if (cells[i].sym === "W" && cells[i].mult > 1) {
          mult *= cells[i].mult;
          addSum += cells[i].mult;
        }
      if (MULT_ADDITIVE && addSum > 0) mult = addSum;
      const amount = best.win * bet * mult;
      total += amount;
      wins.push({
        line: li + 1, symbol: best.sym, kind: best.kind, mult,
        win: amount, positions: positions.slice(0, best.kind),
      });
    }
  });
  return { wins, total };
}

function spinOnce(reels, bet, inFreeGame, forceScatters) {
  const board = drawBoard(reels, { forceScatters });
  assignMultipliers(board, inFreeGame);
  const { wins, total } = evaluateLines(board, bet);
  const scatters = countScatters(board);
  return {
    board: board.map((col) => col.map((c) => ({ sym: c.sym, mult: c.mult || 1 }))),
    wins, win: total, scatters,
  };
}

function playRound(bet, buyBonus) {
  const events = [];
  let totalWin = 0;
  const cap = WINCAP * bet;

  const buyScatters = buyBonus ? weightedPick({ 3: 60, 4: 30, 5: 10 }) : 0;
  const base = spinOnce(BASE_REELS, bet, false, buyScatters);
  totalWin += base.win;
  events.push({ type: "baseSpin", ...base });

  const trig = FS_TRIGGERS_BASE[Math.min(base.scatters.length, 5)];
  if (base.scatters.length >= 3 && trig) {
    let spins = trig;
    events.push({ type: "freeSpinTrigger", spins, scatters: base.scatters });
    let i = 0;
    while (i < spins && totalWin < cap && spins < 200) {
      i++;
      const fs = spinOnce(FREE_REELS, bet, true, 0);
      totalWin += fs.win;
      const re = FS_TRIGGERS_FREE[Math.min(fs.scatters.length, 5)];
      let extra = 0;
      if (fs.scatters.length >= FS_RETRIGGER_MIN && fs.scatters.length >= 2 && re) {
        extra = re;
        spins += extra;
      }
      events.push({ type: "freeSpin", index: i, total: spins, extra, ...fs });
    }
  }

  if (totalWin > cap) {
    totalWin = cap;
    events.push({ type: "winCap", amount: cap });
  }
  return { events, totalWin };
}

app.post("/api/spin", (req, res) => {
  const bet = Number(req.body.bet);
  const buyBonus = Boolean(req.body.buyBonus);
  if (!Number.isFinite(bet) || bet <= 0 || bet > 1000) {
    return res.status(400).json({ error: "invalid bet" });
  }
  const cost = buyBonus ? bet * BONUS_COST : bet;
  const round = playRound(bet, buyBonus);
  res.json({ cost, ...round });
});

app.get("/api/config", (_req, res) => {
  res.json({ paytable: PAYTABLE, lines: LINES, wincap: WINCAP, bonusCost: BONUS_COST });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Neon Hearts demo running on :${PORT}`));
