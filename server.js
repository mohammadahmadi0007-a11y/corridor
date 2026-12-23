const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;
// استفاده از /tmp برای جلوگیری از خطای EROFS در لیارا
const DB_FILE = process.env.DB_PATH || '/tmp/db.json';

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ساختار پیش‌فرض دیتابیس
function defaultDB() {
  return {
    users: {},
    games: {},
    queue: []
  };
}

let db = defaultDB();

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      db = JSON.parse(raw);
      if (!db.users) db.users = {};
    } else {
      saveDB();
    }
  } catch (err) {
    console.warn('Warning: could not load DB file, using in-memory DB:', err.message);
    db = defaultDB();
  }
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (err) {
    console.warn('Warning: could not save DB file:', err.message);
  }
}

loadDB();

// وضعیت سلامت سرور برای لیارا
app.get('/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// مدیریت کاربران و اتصال Socket.io
const rooms = {};
const waitingQueue = [];

function getOrCreateUser(userId, name) {
  const id = String(userId || 'guest_' + Math.random().toString(36).slice(2, 8));
  if (!db.users[id]) {
    db.users[id] = {
      id,
      name: name || 'بازیکن مهمان',
      coins: 500,
      gems: 5,
      xp: 0,
      level: 1,
      wins: 0,
      losses: 0,
      vip: false,
      avatar: '😎',
      theme: 'default',
      friends: [],
      createdAt: Date.now()
    };
    saveDB();
  } else if (name && db.users[id].name !== name) {
    db.users[id].name = name;
    saveDB();
  }
  return db.users[id];
}

function createInitialGameState(p1, p2, roomId) {
  return {
    roomId,
    turn: 0, // 0 = p1 (پایین به بالا), 1 = p2 (بالا به پایین)
    players: [
      { id: p1.id, name: p1.name, avatar: p1.avatar, r: 8, c: 4, walls: 10, goal: 0 },
      { id: p2.id, name: p2.name, avatar: p2.avatar, r: 0, c: 4, walls: 10, goal: 8 }
    ],
    walls: [], // { r, c, o: 'h' | 'v' }
    winner: null,
    startedAt: Date.now()
  };
}

function wallBlocks(walls, r1, c1, r2, c2) {
  for (const w of walls) {
    if (w.o === 'h') {
      if (r1 === w.r && r2 === w.r + 1 && (c1 === w.c || c1 === w.c + 1)) return true;
      if (r2 === w.r && r1 === w.r + 1 && (c1 === w.c || c1 === w.c + 1)) return true;
    } else if (w.o === 'v') {
      if (c1 === w.c && c2 === w.c + 1 && (r1 === w.r || r1 === w.r + 1)) return true;
      if (c2 === w.c && c1 === w.c + 1 && (r1 === w.r || r1 === w.r + 1)) return true;
    }
  }
  return false;
}

function hasPath(walls, startR, startC, goalRow) {
  const visited = Array.from({ length: 9 }, () => Array(9).fill(false));
  const q = [[startR, startC]];
  visited[startR][startC] = true;
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  while (q.length > 0) {
    const [r, c] = q.shift();
    if (r === goalRow) return true;
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9 && !visited[nr][nc]) {
        if (!wallBlocks(walls, r, c, nr, nc)) {
          visited[nr][nc] = true;
          q.push([nr, nc]);
        }
      }
    }
  }
  return false;
}

function isValidWall(state, r, c, o) {
  if (r < 0 || r > 7 || c < 0 || c > 7) return false;
  if (o !== 'h' && o !== 'v') return false;

  for (const w of state.walls) {
    if (w.r === r && w.c === c) return false;
    if (o === 'h' && w.o === 'h' && w.r === r && Math.abs(w.c - c) === 1) return false;
    if (o === 'v' && w.o === 'v' && w.c === c && Math.abs(w.r - r) === 1) return false;
  }

  const testWalls = [...state.walls, { r, c, o }];
  const p0 = state.players[0];
  const p1 = state.players[1];
  return hasPath(testWalls, p0.r, p0.c, p0.goal) && hasPath(testWalls, p1.r, p1.c, p1.goal);
}

io.on('connection', (socket) => {
  let currentUser = null;

  socket.on('auth', ({ userId, name }) => {
    currentUser = getOrCreateUser(userId, name);
    socket.userId = currentUser.id;
    socket.emit('auth_ok', {
      user: currentUser,
      leaderboard: Object.values(db.users)
        .sort((a, b) => (b.wins || 0) - (a.wins || 0))
        .slice(0, 20)
    });
  });

  socket.on('find_match', () => {
    if (!currentUser) return;
    if (waitingQueue.find((s) => s.id === socket.id)) return;

    if (waitingQueue.length > 0) {
      const oppSocket = waitingQueue.shift();
      if (!oppSocket.connected) {
        waitingQueue.push(socket);
        return;
      }
      const roomId = 'room_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
      const p1 = getOrCreateUser(oppSocket.userId);
      const p2 = getOrCreateUser(currentUser.id);
      const state = createInitialGameState(p1, p2, roomId);
      rooms[roomId] = state;

      oppSocket.join(roomId);
      socket.join(roomId);
      oppSocket.roomId = roomId;
      socket.roomId = roomId;

      oppSocket.emit('match_found', { roomId, you: 0, state });
      socket.emit('match_found', { roomId, you: 1, state });
    } else {
      waitingQueue.push(socket);
      socket.emit('waiting');
    }
  });

  socket.on('cancel_match', () => {
    const idx = waitingQueue.findIndex((s) => s.id === socket.id);
    if (idx !== -1) waitingQueue.splice(idx, 1);
  });

  socket.on('move', ({ roomId, r, c }) => {
    const state = rooms[roomId];
    if (!state || state.winner !== null) return;
    const pIdx = state.players.findIndex((p) => p.id === socket.userId);
    if (pIdx === -1 || pIdx !== state.turn) return;

    const p = state.players[pIdx];
    const opp = state.players[1 - pIdx];
    const dr = r - p.r;
    const dc = c - p.c;

    if (r < 0 || r > 8 || c < 0 || c > 8) return;
    if (r === opp.r && c === opp.c) return;

    let valid = false;
    // حرکت عادی یک‌خانه‌ای
    if (Math.abs(dr) + Math.abs(dc) === 1 && !wallBlocks(state.walls, p.r, p.c, r, c)) {
      valid = true;
    }
    // پرش مستقیم از روی حریف
    else if (
      Math.abs(dr) + Math.abs(dc) === 2 &&
      (dr === 0 || dc === 0) &&
      opp.r === p.r + dr / 2 &&
      opp.c === p.c + dc / 2 &&
      !wallBlocks(state.walls, p.r, p.c, opp.r, opp.c) &&
      !wallBlocks(state.walls, opp.r, opp.c, r, c)
    ) {
      valid = true;
    }

    if (!valid) return;

    p.r = r;
    p.c = c;

    if (p.r === p.goal) {
      state.winner = pIdx;
      const winUser = getOrCreateUser(p.id);
      const loseUser = getOrCreateUser(opp.id);
      winUser.wins = (winUser.wins || 0) + 1;
      winUser.coins = (winUser.coins || 0) + 100;
      winUser.xp = (winUser.xp || 0) + 50;
      winUser.level = Math.floor(winUser.xp / 200) + 1;
      loseUser.losses = (loseUser.losses || 0) + 1;
      saveDB();
    } else {
      state.turn = 1 - state.turn;
    }

    io.to(roomId).emit('game_update', state);
  });

  socket.on('place_wall', ({ roomId, r, c, o }) => {
    const state = rooms[roomId];
    if (!state || state.winner !== null) return;
    const pIdx = state.players.findIndex((p) => p.id === socket.userId);
    if (pIdx === -1 || pIdx !== state.turn) return;

    const p = state.players[pIdx];
    if (p.walls <= 0) return;
    if (!isValidWall(state, r, c, o)) return;

    state.walls.push({ r, c, o });
    p.walls -= 1;
    state.turn = 1 - state.turn;
    io.to(roomId).emit('game_update', state);
  });

  socket.on('buy_item', ({ type, itemId, price }) => {
    if (!currentUser) return;
    const user = getOrCreateUser(currentUser.id);
    if ((user.coins || 0) < price) {
      socket.emit('shop_error', 'سکه کافی نیست!');
      return;
    }
    user.coins -= price;
    if (type === 'avatar') user.avatar = itemId;
    if (type === 'theme') user.theme = itemId;
    if (type === 'vip') user.vip = true;
    saveDB();
    socket.emit('auth_ok', {
      user,
      leaderboard: Object.values(db.users)
        .sort((a, b) => (b.wins || 0) - (a.wins || 0))
        .slice(0, 20)
    });
  });

  socket.on('disconnect', () => {
    const idx = waitingQueue.findIndex((s) => s.id === socket.id);
    if (idx !== -1) waitingQueue.splice(idx, 1);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Quoridor server running on http://0.0.0.0:${PORT}`);
});
