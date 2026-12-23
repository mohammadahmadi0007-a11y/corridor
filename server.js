const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingInterval: 10000,
  pingTimeout: 5000
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ==================== دیتابیس سبک (JSON) ====================
const DB_FILE = path.join(__dirname, 'db.json');

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const init = { nextId: 500, nextTableId: 100100, users: {} };
    fs.writeFileSync(DB_FILE, JSON.stringify(init, null, 2));
    return init;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const db = loadDB();

// ==================== کاتالوگ فروشگاه (آواتار و مهره) ====================
const SHOP_ITEMS = {
  pieces: [
    { id: 'default', icon: '⚪', name: 'ساده', price: 0 },
    { id: 'ir', icon: '🇮🇷', name: 'ایران', price: 150 },
    { id: 'ar', icon: '🇦🇷', name: 'آرژانتین', price: 150 },
    { id: 'br', icon: '🇧🇷', name: 'برزیل', price: 150 },
    { id: 'es', icon: '🇪🇸', name: 'اسپانیا', price: 150 },
    { id: 'de', icon: '🇩🇪', name: 'آلمان', price: 150 },
    { id: 'lion', icon: '🦁', name: 'شیر', price: 250 },
    { id: 'wolf', icon: '🐺', name: 'گرگ', price: 250 },
    { id: 'eagle', icon: '🦅', name: 'عقاب', price: 250 },
    { id: 'fire', icon: '🔥', name: 'آتش', price: 300 },
    { id: 'ninja', icon: '🥷', name: 'نینجا', price: 350 },
    { id: 'crown', icon: '👑', name: 'تاج', price: 500 },
    { id: 'dragon', icon: '🐉', name: 'اژدها', price: 600 },
    { id: 'diamond', icon: '💎', name: 'الماس', price: 700 }
  ],
  avatars: [
    { id: 'boy1', icon: '👦', name: 'پسرانه ۱', gender: 'm', price: 0 },
    { id: 'boy2', icon: '🧑', name: 'پسرانه ۲', gender: 'm', price: 0 },
    { id: 'girl1', icon: '👧', name: 'دخترانه ۱', gender: 'f', price: 0 },
    { id: 'girl2', icon: '👩', name: 'دخترانه ۲', gender: 'f', price: 0 },
    { id: 'boy_cool', icon: '😎', name: 'گیمر عینکی', gender: 'm', price: 150 },
    { id: 'boy_hoodie', icon: '🧔', name: 'کاپیتان', gender: 'm', price: 200 },
    { id: 'boy_prince', icon: '🤴', name: 'شاهزاده', gender: 'm', price: 400 },
    { id: 'girl_princess', icon: '👸', name: 'پرنسس', gender: 'f', price: 400 },
    { id: 'girl_fairy', icon: '🧚‍♀️', name: 'فرشته', gender: 'f', price: 300 },
    { id: 'girl_hero', icon: '🦸‍♀️', name: 'قهرمان', gender: 'f', price: 250 },
    { id: 'robot', icon: '🤖', name: 'ربات', gender: 'm', price: 250 },
    { id: 'cat', icon: '😺', name: 'گربه کیوت', gender: 'f', price: 200 }
  ],
  vipPlans: [
    { id: '1m', label: '۱ ماهه', days: 30, coinPrice: 600, tomanPrice: 19900 },
    { id: '2m', label: '۲ ماهه', days: 60, coinPrice: 1000, tomanPrice: 29900 },
    { id: '3m', label: '۳ ماهه', days: 90, coinPrice: 1400, tomanPrice: 39900 }
  ]
};

// اسامی ربات‌های ایرانی (اکثراً دخترانه برای بازی رندم)
const BOT_PROFILES = [
  { name: 'سارا', avatar: 'girl1', piece: 'ir' },
  { name: 'نازنین', avatar: 'girl_princess', piece: 'crown' },
  { name: 'مهسا', avatar: 'girl2', piece: 'fire' },
  { name: 'پریا', avatar: 'girl_fairy', piece: 'diamond' },
  { name: 'نیلوفر', avatar: 'cat', piece: 'default' },
  { name: 'آوا', avatar: 'girl_hero', piece: 'ar' },
  { name: 'باران', avatar: 'girl1', piece: 'br' },
  { name: 'ریحانه', avatar: 'girl2', piece: 'default' },
  { name: 'مبینا', avatar: 'girl_fairy', piece: 'lion' },
  { name: 'زهرا', avatar: 'girl1', piece: 'ir' },
  { name: 'آرش', avatar: 'boy_cool', piece: 'wolf' },
  { name: 'امیر', avatar: 'boy1', piece: 'de' }
];

// ==================== وضعیت‌های لحظه‌ای در حافظه ====================
const onlineSockets = {}; // { socketId: playerId }
const playerSockets = {}; // { playerId: socketId }
const matchQueue = []; // صف بازی رندم
const tables = {}; // میزهای اختصاصی VIP در لابی
const games = {}; // بازی‌های فعال { gameId: { ... } }
const randomTimers = {}; // تایمر ۵-۷ ثانیه‌ای ربات برای بازی رندم

// ==================== توابع کمکی ====================
function isVipActive(user) {
  return user && user.vipUntil && user.vipUntil > Date.now();
}

function getLevel(xp) {
  return Math.floor(xp / 100) + 1;
}

function sanitizeUser(user) {
  return {
    id: user.id,
    username: user.username,
    coins: user.coins,
    xp: user.xp,
    level: getLevel(user.xp),
    wins: user.wins,
    losses: user.losses,
    streak: user.streak || 0,
    maxStreak: user.maxStreak || 0,
    vipActive: isVipActive(user),
    vipUntil: user.vipUntil || 0,
    avatar: user.avatar || 'boy1',
    piece: user.piece || 'default',
    ownedAvatars: user.ownedAvatars || ['boy1', 'boy2', 'girl1', 'girl2'],
    ownedPieces: user.ownedPieces || ['default'],
    friends: user.friends || [],
    friendRequests: user.friendRequests || [],
    adsWatchedToday: getAdsWatchedToday(user)
  };
}

function getAdsWatchedToday(user) {
  const today = new Date().toISOString().slice(0, 10);
  if (user.adDate !== today) return 0;
  return user.adCount || 0;
}

function findUserByUsername(name) {
  const clean = String(name).trim().toLowerCase();
  return Object.values(db.users).find(u => u.username.toLowerCase() === clean);
}

function getRanking(forPlayerId) {
  const sorted = Object.values(db.users)
    .sort((a, b) => (b.wins - a.wins) || (b.xp - a.xp));

  const top20 = sorted.slice(0, 20).map((u, i) => ({
    rank: i + 1,
    id: u.id,
    username: u.username,
    wins: u.wins,
    level: getLevel(u.xp),
    avatar: u.avatar,
    vipActive: isVipActive(u),
    online: Boolean(playerSockets[u.id])
  }));

  let myRankInfo = null;
  const myIndex = sorted.findIndex(u => u.id === forPlayerId);
  if (myIndex >= 20) {
    const me = sorted[myIndex];
    myRankInfo = {
      rank: myIndex + 1,
      id: me.id,
      username: me.username,
      wins: me.wins,
      level: getLevel(me.xp),
      avatar: me.avatar,
      vipActive: isVipActive(me),
      online: true
    };
  }
  return { top20, myRankInfo };
}

function getPublicTables() {
  return Object.values(tables).map(t => ({
    id: t.id,
    hostId: t.hostId,
    hostName: t.hostName,
    hostAvatar: t.hostAvatar,
    hostLevel: t.hostLevel,
    hostVip: true,
    entry: t.entry,
    prize: t.entry * 2,
    minLevel: t.minLevel,
    status: t.status
  }));
}

function getFriendsPayload(user) {
  const list = (user.friends || [])
    .map(fid => db.users[fid])
    .filter(Boolean)
    .map(f => ({
      id: f.id,
      username: f.username,
      avatar: f.avatar,
      level: getLevel(f.xp),
      vipActive: isVipActive(f),
      online: Boolean(playerSockets[f.id])
    }));

  const requests = (user.friendRequests || [])
    .map(fid => db.users[fid])
    .filter(Boolean)
    .map(f => ({
      id: f.id,
      username: f.username,
      avatar: f.avatar,
      level: getLevel(f.xp)
    }));

  return { list, requests };
}

function notifyFriendsOnlineStatus(playerId, isOnline) {
  const user = db.users[playerId];
  if (!user || !user.friends) return;
  user.friends.forEach(fid => {
    const sid = playerSockets[fid];
    if (sid) {
      io.to(sid).emit('friendStatus', { id: playerId, online: isOnline });
    }
  });
}

// ==================== منطق بازی کوریدور ====================
const N = 9;

function createInitialGameState(p0, p1, entryCoins, isBotGame = false) {
  return {
    turn: 0,
    entryCoins,
    isBotGame,
    players: [
      { ...p0, r: 8, c: 4, walls: 10, color: '#3b82f6' },
      { ...p1, r: 0, c: 4, walls: 10, color: '#ef4444' }
    ],
    walls: [],
    winner: null,
    postChatAllowed: false,
    postChatEndsAt: 0
  };
}

function isBlocked(r1, c1, r2, c2, wallsList) {
  if (r2 < 0 || r2 >= N || c2 < 0 || c2 >= N) return true;
  for (const w of wallsList) {
    if (w.dir === 'h') {
      if (c1 === c2 && (c1 === w.c || c1 === w.c + 1)) {
        if ((r1 === w.r && r2 === w.r + 1) || (r2 === w.r && r1 === w.r + 1)) return true;
      }
    } else {
      if (r1 === r2 && (r1 === w.r || r1 === w.r + 1)) {
        if ((c1 === w.c && c2 === w.c + 1) || (c2 === w.c && c1 === w.c + 1)) return true;
      }
    }
  }
  return false;
}

function getValidMoves(state, idx) {
  const p = state.players[idx];
  const opp = state.players[1 - idx];
  const moves = [];
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const nr = p.r + dr, nc = p.c + dc;
    if (isBlocked(p.r, p.c, nr, nc, state.walls)) continue;
    if (nr === opp.r && nc === opp.c) {
      const jr = nr + dr, jc = nc + dc;
      if (!isBlocked(nr, nc, jr, jc, state.walls)) moves.push([jr, jc]);
      else {
        const sides = dr === 0 ? [[-1, 0], [1, 0]] : [[0, -1], [0, 1]];
        for (const [sr, sc] of sides) {
          if (!isBlocked(nr, nc, nr + sr, nc + sc, state.walls)) moves.push([nr + sr, nc + sc]);
        }
      }
    } else {
      moves.push([nr, nc]);
    }
  }
  return moves;
}

function shortestPathDist(state, idx, wallsList) {
  const start = state.players[idx];
  const goalRow = idx === 0 ? 0 : 8;
  const visited = new Set([`${start.r},${start.c}`]);
  const queue = [[start.r, start.c, 0]];
  while (queue.length > 0) {
    const [r, c, d] = queue.shift();
    if (r === goalRow) return d;
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nr = r + dr, nc = c + dc;
      const k = `${nr},${nc}`;
      if (nr >= 0 && nr < N && nc >= 0 && nc < N && !visited.has(k) && !isBlocked(r, c, nr, nc, wallsList)) {
        visited.add(k);
        queue.push([nr, nc, d + 1]);
      }
    }
  }
  return 999;
}

function canPlaceWall(state, r, c, dir) {
  if (r < 0 || r >= N - 1 || c < 0 || c >= N - 1) return false;
  for (const w of state.walls) {
    if (w.r === r && w.c === c) return false;
    if (w.dir === dir) {
      if (dir === 'h' && w.r === r && Math.abs(w.c - c) <= 1) return false;
      if (dir === 'v' && w.c === c && Math.abs(w.r - r) <= 1) return false;
    }
  }
  const nextWalls = [...state.walls, { r, c, dir }];
  return shortestPathDist(state, 0, nextWalls) < 999 && shortestPathDist(state, 1, nextWalls) < 999;
}

function finalizeGame(gameId, winnerIdx) {
  const game = games[gameId];
  if (!game || game.finished) return;
  game.finished = true;
  game.state.winner = winnerIdx;

  const entry = game.state.entryCoins;
  const p0 = game.state.players[0];
  const p1 = game.state.players[1];

  const updateStats = (p, won) => {
    if (p.isBot) return;
    const u = db.users[p.id];
    if (!u) return;
    if (won) {
      const bonus = isVipActive(u) ? Math.round(entry * 0.1) : 0;
      u.coins += entry + bonus;
      u.wins += 1;
      u.xp += 35;
      u.streak = (u.streak || 0) + 1;
      if (u.streak > (u.maxStreak || 0)) u.maxStreak = u.streak;
    } else {
      u.coins = Math.max(0, u.coins - entry);
      u.losses += 1;
      u.xp += 10;
      u.streak = 0;
    }
    const sid = playerSockets[u.id];
    if (sid) io.to(sid).emit('userUpdated', sanitizeUser(u));
  };

  updateStats(p0, winnerIdx === 0);
  updateStats(p1, winnerIdx === 1);
  saveDB();

  io.to(gameId).emit('gameEnded', {
    winnerIdx,
    state: game.state,
    isBotGame: game.state.isBotGame
  });
}

function scheduleBotMove(gameId) {
  const game = games[gameId];
  if (!game || game.finished || game.state.turn !== 1) return;

  const delay = 1500 + Math.floor(Math.random() * 2000);
  setTimeout(() => {
    const g = games[gameId];
    if (!g || g.finished || g.state.turn !== 1) return;
    const state = g.state;

    let didWall = false;
    if (state.players[1].walls > 0 && Math.random() < 0.35) {
      const opp = state.players[0];
      const wr = Math.min(7, Math.max(0, opp.r - 1));
      const wc = Math.min(7, Math.max(0, opp.c - (Math.random() < 0.5 ? 0 : 1)));
      if (canPlaceWall(state, wr, wc, 'h')) {
        state.walls.push({ r: wr, c: wc, dir: 'h' });
        state.players[1].walls -= 1;
        didWall = true;
      }
    }

    if (!didWall) {
      const moves = getValidMoves(state, 1);
      if (moves.length > 0) {
        let best = moves[0];
        let bestDist = 999;
        for (const [mr, mc] of moves) {
          const sim = {
            ...state,
            players: [state.players[0], { ...state.players[1], r: mr, c: mc }]
          };
          const d = shortestPathDist(sim, 1, state.walls);
          if (d < bestDist) {
            bestDist = d;
            best = [mr, mc];
          }
        }
        state.players[1].r = best[0];
        state.players[1].c = best[1];
      }
    }

    if (state.players[1].r === 8) {
      finalizeGame(gameId, 1);
    } else {
      state.turn = 0;
      io.to(gameId).emit('gameState', state);
    }
  }, delay);
}

// ==================== مدیریت اتصال‌های Socket.io ====================
io.on('connection', (socket) => {
  socket.emit('shopCatalog', SHOP_ITEMS);

  socket.on('auth', ({ playerId, deviceKey, refId }) => {
    let user = playerId && db.users[playerId] ? db.users[playerId] : null;
    if (!user && deviceKey) {
      user = Object.values(db.users).find(u => u.deviceKey === deviceKey);
    }

    if (user) {
      onlineSockets[socket.id] = user.id;
      playerSockets[user.id] = socket.id;
      notifyFriendsOnlineStatus(user.id, true);
      socket.emit('authSuccess', sanitizeUser(user));
      socket.emit('tablesUpdate', getPublicTables());
      socket.emit('friendsUpdate', getFriendsPayload(user));
    } else {
      socket.emit('needRegister', { refId: refId || null });
    }
  });

  socket.on('register', ({ username, deviceKey, avatar, refId }) => {
    const clean = String(username || '').trim();
    if (clean.length < 3 || clean.length > 16) {
      return socket.emit('authError', 'نام کاربری باید بین ۳ تا ۱۶ کاراکتر باشد.');
    }
    if (findUserByUsername(clean)) {
      return socket.emit('authError', 'این نام کاربری قبلاً انتخاب شده است!');
    }

    const newId = db.nextId++;
    let startCoins = 150;
    const inviter = refId && db.users[Number(refId)] ? db.users[Number(refId)] : null;
    if (inviter) {
      startCoins += 100;
      inviter.coins += 100;
      const invSid = playerSockets[inviter.id];
      if (invSid) {
        io.to(invSid).emit('toast', `🎉 کاربر ${clean} با لینک شما وارد شد! ۱۰۰ سکه هدیه گرفتید.`);
        io.to(invSid).emit('userUpdated', sanitizeUser(inviter));
      }
    }

    const user = {
      id: newId,
      username: clean,
      deviceKey: deviceKey || `dev_${Date.now()}_${Math.random()}`,
      coins: startCoins,
      xp: 0,
      wins: 0,
      losses: 0,
      streak: 0,
      maxStreak: 0,
      vipUntil: 0,
      avatar: avatar || 'boy1',
      piece: 'default',
      ownedAvatars: ['boy1', 'boy2', 'girl1', 'girl2'],
      ownedPieces: ['default'],
      friends: [],
      friendRequests: [],
      adDate: '',
      adCount: 0
    };

    db.users[newId] = user;
    saveDB();

    onlineSockets[socket.id] = newId;
    playerSockets[newId] = socket.id;
    socket.emit('authSuccess', sanitizeUser(user));
    socket.emit('tablesUpdate', getPublicTables());
    socket.emit('friendsUpdate', getFriendsPayload(user));
  });

  socket.on('changeUsername', (newName) => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    const clean = String(newName || '').trim();
    if (clean.length < 3 || clean.length > 16) {
      return socket.emit('toast', 'نام کاربری باید بین ۳ تا ۱۶ کاراکتر باشد.');
    }
    if (findUserByUsername(clean)) {
      return socket.emit('toast', 'این نام کاربری تکراری است!');
    }
    if (u.coins < 50) return socket.emit('toast', 'سکه کافی ندارید (هزینه تغییر نام: ۵۰ سکه).');

    u.coins -= 50;
    u.username = clean;
    saveDB();
    socket.emit('userUpdated', sanitizeUser(u));
    socket.emit('toast', '✅ نام کاربری با موفقیت تغییر کرد.');
  });

  socket.on('buyItem', ({ type, itemId }) => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    const list = type === 'avatar' ? SHOP_ITEMS.avatars : SHOP_ITEMS.pieces;
    const item = list.find(i => i.id === itemId);
    if (!item) return;

    const ownedKey = type === 'avatar' ? 'ownedAvatars' : 'ownedPieces';
    if (u[ownedKey].includes(itemId)) {
      u[type] = itemId;
      saveDB();
      return socket.emit('userUpdated', sanitizeUser(u));
    }

    if (u.coins < item.price) return socket.emit('toast', 'سکه کافی ندارید!');
    u.coins -= item.price;
    u[ownedKey].push(itemId);
    u[type] = itemId;
    saveDB();
    socket.emit('userUpdated', sanitizeUser(u));
    socket.emit('toast', `✅ ${item.name} خریداری و فعال شد.`);
  });

  socket.on('buyVip', (planId) => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    const plan = SHOP_ITEMS.vipPlans.find(p => p.id === planId);
    if (!plan) return;
    if (u.coins < plan.coinPrice) return socket.emit('toast', 'سکه کافی برای این بسته ندارید!');

    u.coins -= plan.coinPrice;
    const base = Math.max(u.vipUntil || 0, Date.now());
    u.vipUntil = base + plan.days * 24 * 60 * 60 * 1000;
    saveDB();
    socket.emit('userUpdated', sanitizeUser(u));
    socket.emit('toast', `👑 اشتراک VIP (${plan.label}) با موفقیت فعال شد!`);
  });

  socket.on('claimAdReward', () => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    const today = new Date().toISOString().slice(0, 10);
    if (u.adDate !== today) {
      u.adDate = today;
      u.adCount = 0;
    }
    if (u.adCount >= 3) return socket.emit('toast', 'سقف تماشای ویدیوی امروز پر شده است.');
    u.adCount += 1;
    u.coins += 50;
    saveDB();
    socket.emit('userUpdated', sanitizeUser(u));
    socket.emit('toast', '🎬 ۵۰ سکه هدیه به حساب شما اضافه شد!');
  });

  socket.on('getRanking', () => {
    const pid = onlineSockets[socket.id];
    socket.emit('rankingData', getRanking(pid));
  });

  socket.on('getFriends', () => {
    const u = db.users[onlineSockets[socket.id]];
    if (u) socket.emit('friendsUpdate', getFriendsPayload(u));
  });

  socket.on('sendFriendRequest', (targetId) => {
    const u = db.users[onlineSockets[socket.id]];
    const target = db.users[Number(targetId)];
    if (!u || !target || u.id === target.id) return;
    if (u.friends.includes(target.id)) return socket.emit('toast', 'این کاربر در لیست دوستان شماست.');
    if (!target.friendRequests.includes(u.id)) {
      target.friendRequests.push(u.id);
      saveDB();
    }
    const tSid = playerSockets[target.id];
    if (tSid) {
      io.to(tSid).emit('friendsUpdate', getFriendsPayload(target));
      io.to(tSid).emit('toast', `👥 درخواست دوستی از ${u.username} (#${u.id})`);
    }
    socket.emit('toast', '✅ درخواست دوستی ارسال شد.');
  });

  socket.on('respondFriendRequest', ({ fromId, accept }) => {
    const u = db.users[onlineSockets[socket.id]];
    const other = db.users[Number(fromId)];
    if (!u || !other) return;
    u.friendRequests = u.friendRequests.filter(id => id !== other.id);
    if (accept && !u.friends.includes(other.id)) {
      u.friends.push(other.id);
      if (!other.friends.includes(u.id)) other.friends.push(u.id);
      const oSid = playerSockets[other.id];
      if (oSid) {
        io.to(oSid).emit('friendsUpdate', getFriendsPayload(other));
        io.to(oSid).emit('toast', `🎉 ${u.username} درخواست دوستی شما را قبول کرد!`);
      }
    }
    saveDB();
    socket.emit('friendsUpdate', getFriendsPayload(u));
  });

  socket.on('findRandomGame', () => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    if (u.coins < 50) return socket.emit('toast', 'حداقل ۵۰ سکه برای ورود به بازی نیاز دارید.');

    const idx = matchQueue.indexOf(u.id);
    if (idx !== -1) matchQueue.splice(idx, 1);

    if (matchQueue.length > 0) {
      const oppId = matchQueue.shift();
      clearTimeout(randomTimers[oppId]);
      delete randomTimers[oppId];

      const opp = db.users[oppId];
      const oppSid = playerSockets[oppId];
      if (opp && oppSid) {
        const gameId = `game_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const state = createInitialGameState(
          { id: u.id, username: u.username, avatar: u.avatar, piece: u.piece, vipActive: isVipActive(u), isBot: false },
          { id: opp.id, username: opp.username, avatar: opp.avatar, piece: opp.piece, vipActive: isVipActive(opp), isBot: false },
          50,
          false
        );
        games[gameId] = { id: gameId, state, finished: false };
        socket.join(gameId);
        io.sockets.sockets.get(oppSid)?.join(gameId);
        socket.emit('gameStarted', { gameId, myIndex: 0, state });
        io.to(oppSid).emit('gameStarted', { gameId, myIndex: 1, state });
        return;
      }
    }

    matchQueue.push(u.id);
    socket.emit('searchingMatch');

    randomTimers[u.id] = setTimeout(() => {
      const qIdx = matchQueue.indexOf(u.id);
      if (qIdx === -1) return;
      matchQueue.splice(qIdx, 1);

      const bot = BOT_PROFILES[Math.floor(Math.random() * BOT_PROFILES.length)];
      const gameId = `bot_${Date.now()}_${u.id}`;
      const state = createInitialGameState(
        { id: u.id, username: u.username, avatar: u.avatar, piece: u.piece, vipActive: isVipActive(u), isBot: false },
        { id: -1, username: bot.name, avatar: bot.avatar, piece: bot.piece, vipActive: false, isBot: true },
        50,
        true
      );
      games[gameId] = { id: gameId, state, finished: false };
      socket.join(gameId);
      socket.emit('gameStarted', { gameId, myIndex: 0, state });
    }, 6000);
  });

  socket.on('startBotGame', () => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    const bot = BOT_PROFILES[Math.floor(Math.random() * BOT_PROFILES.length)];
    const gameId = `practice_${Date.now()}_${u.id}`;
    const state = createInitialGameState(
      { id: u.id, username: u.username, avatar: u.avatar, piece: u.piece, vipActive: isVipActive(u), isBot: false },
      { id: -1, username: `${bot.name} (ربات)`, avatar: bot.avatar, piece: bot.piece, vipActive: false, isBot: true },
      0,
      true
    );
    games[gameId] = { id: gameId, state, finished: false };
    socket.join(gameId);
    socket.emit('gameStarted', { gameId, myIndex: 0, state });
  });

  socket.on('getTables', () => socket.emit('tablesUpdate', getPublicTables()));

  socket.on('createTable', ({ entry, minLevel }) => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u) return;
    if (!isVipActive(u)) return socket.emit('toast', 'ساخت میز اختصاصی ویژه اشتراک VIP است.');
    const e = Math.min(500, Math.max(50, Number(entry) || 100));
    if (u.coins < e) return socket.emit('toast', 'موجودی سکه شما کمتر از ورودی میز است.');

    const tid = String(db.nextTableId++);
    tables[tid] = {
      id: tid,
      hostId: u.id,
      hostName: u.username,
      hostAvatar: u.avatar,
      hostLevel: getLevel(u.xp),
      entry: e,
      minLevel: Math.max(1, Number(minLevel) || 1),
      status: 'open',
      pendingUserId: null
    };
    io.emit('tablesUpdate', getPublicTables());
    socket.emit('tableCreated', tables[tid]);
  });

  socket.on('requestJoinTable', (tableId) => {
    const u = db.users[onlineSockets[socket.id]];
    const t = tables[String(tableId)];
    if (!u || !t) return socket.emit('toast', 'میز مورد نظر پیدا نشد.');
    if (t.hostId === u.id) return socket.emit('toast', 'این میز متعلق به خودتان است.');
    if (t.status !== 'open') return socket.emit('toast', 'یک بازیکن دیگر در حال تایید شدن است.');
    if (getLevel(u.xp) < t.minLevel) return socket.emit('toast', `حداقل سطح مجاز این میز ${t.minLevel} است.`);
    if (u.coins < t.entry) return socket.emit('toast', `برای ورود به این میز حداقل ${t.entry} سکه نیاز دارید.`);

    t.status = 'pending';
    t.pendingUserId = u.id;
    io.emit('tablesUpdate', getPublicTables());

    const hostSid = playerSockets[t.hostId];
    if (hostSid) {
      io.to(hostSid).emit('joinRequestReceived', {
        tableId: t.id,
        user: { id: u.id, username: u.username, avatar: u.avatar, level: getLevel(u.xp), vipActive: isVipActive(u) }
      });
    }
    socket.emit('toast', 'درخواست شما برای سازنده میز ارسال شد. منتظر تأیید...');
  });

  socket.on('respondJoinTable', ({ tableId, accept }) => {
    const u = db.users[onlineSockets[socket.id]];
    const t = tables[String(tableId)];
    if (!u || !t || t.hostId !== u.id || !t.pendingUserId) return;

    const guest = db.users[t.pendingUserId];
    const guestSid = playerSockets[t.pendingUserId];

    if (!accept || !guest || !guestSid) {
      t.status = 'open';
      t.pendingUserId = null;
      io.emit('tablesUpdate', getPublicTables());
      if (guestSid) io.to(guestSid).emit('toast', 'سازنده میز درخواست شما را رد کرد.');
      return;
    }

    delete tables[t.id];
    io.emit('tablesUpdate', getPublicTables());

    const gameId = `tbl_${t.id}_${Date.now()}`;
    const state = createInitialGameState(
      { id: u.id, username: u.username, avatar: u.avatar, piece: u.piece, vipActive: true, isBot: false },
      { id: guest.id, username: guest.username, avatar: guest.avatar, piece: guest.piece, vipActive: isVipActive(guest), isBot: false },
      t.entry,
      false
    );
    games[gameId] = { id: gameId, state, finished: false };
    socket.join(gameId);
    io.sockets.sockets.get(guestSid)?.join(gameId);
    socket.emit('gameStarted', { gameId, myIndex: 0, state });
    io.to(guestSid).emit('gameStarted', { gameId, myIndex: 1, state });
  });

  socket.on('inviteFriendToTable', ({ friendId, tableId }) => {
    const u = db.users[onlineSockets[socket.id]];
    const fSid = playerSockets[Number(friendId)];
    if (!u || !fSid) return socket.emit('toast', 'این دوست در حال حاضر آفلاین است.');
    io.to(fSid).emit('gameInvite', { fromName: u.username, tableId });
    socket.emit('toast', '✅ دعوت‌نامه برای دوستتان ارسال شد.');
  });

  socket.on('makeMove', ({ gameId, state }) => {
    const game = games[gameId];
    if (!game || game.finished) return;
    game.state = state;

    if (state.players[0].r === 0) return finalizeGame(gameId, 0);
    if (state.players[1].r === 8) return finalizeGame(gameId, 1);

    io.to(gameId).emit('gameState', state);
    if (state.isBotGame && state.turn === 1) {
      scheduleBotMove(gameId);
    }
  });

  socket.on('sendQuickChat', ({ gameId, text }) => {
    const u = db.users[onlineSockets[socket.id]];
    if (!u || !isVipActive(u)) return socket.emit('toast', 'چت داخل بازی ویژه اشتراک VIP است.');
    io.to(gameId).emit('quickChat', { senderId: u.id, username: u.username, text });
  });

  socket.on('requestPostChat', (gameId) => {
    const u = db.users[onlineSockets[socket.id]];
    const game = games[gameId];
    if (!u || !game || !isVipActive(u) || game.state.isBotGame) {
      return socket.emit('toast', 'چت ۵ دقیقه‌ای ویژه کاربر VIP در بازی‌های آنلاین است.');
    }
    socket.to(gameId).emit('postChatRequested', { fromName: u.username });
  });

  socket.on('respondPostChat', ({ gameId, accept }) => {
    const game = games[gameId];
    if (!game) return;
    if (accept) {
      const endsAt = Date.now() + 5 * 60 * 1000;
      game.state.postChatAllowed = true;
      game.state.postChatEndsAt = endsAt;
      io.to(gameId).emit('postChatStarted', { endsAt });
    } else {
      socket.to(gameId).emit('toast', 'حریف درخواست چت ۵ دقیقه‌ای را رد کرد.');
    }
  });

  socket.on('sendPostChatMsg', ({ gameId, text }) => {
    const u = db.users[onlineSockets[socket.id]];
    const game = games[gameId];
    if (!u || !game || !game.state.postChatAllowed || Date.now() > game.state.postChatEndsAt) return;
    io.to(gameId).emit('postChatMsg', { senderId: u.id, username: u.username, text: String(text).slice(0, 120) });
  });

  socket.on('disconnect', () => {
    const pid = onlineSockets[socket.id];
    delete onlineSockets[socket.id];
    if (pid && playerSockets[pid] === socket.id) {
      delete playerSockets[pid];
      notifyFriendsOnlineStatus(pid, false);
      const qIdx = matchQueue.indexOf(pid);
      if (qIdx !== -1) matchQueue.splice(qIdx, 1);
      if (randomTimers[pid]) {
        clearTimeout(randomTimers[pid]);
        delete randomTimers[pid];
      }
      let changed = false;
      for (const [tid, t] of Object.entries(tables)) {
        if (t.hostId === pid) {
          delete tables[tid];
          changed = true;
        }
      }
      if (changed) io.emit('tablesUpdate', getPublicTables());
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`✅ Quoridor Pro Server running on port ${PORT}`));
