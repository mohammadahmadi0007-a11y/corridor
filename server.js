const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const BALE_BOT_TOKEN = process.env.BALE_BOT_TOKEN || '';
const BALE_PROVIDER_TOKEN = process.env.BALE_PROVIDER_TOKEN || '';
const ONLINE_MIN_COINS = 20;
const REFERRAL_REWARD = 30;

const waitingPlayers = {};
const rooms = {};
const onlineUsers = new Map();
const playersDB = new Map();
const rewardedReferrals = new Set();

function getOrCreatePlayer(userId, name, avatar) {
  if (!playersDB.has(userId)) {
    playersDB.set(userId, {
      userId,
      name: name || 'Player',
      avatar: typeof avatar === 'number' ? avatar : 0,
      elo: 1000,
      wins: 0,
      losses: 0
    });
  } else {
    const p = playersDB.get(userId);
    if (name) p.name = name;
    if (typeof avatar === 'number') p.avatar = avatar;
  }
  return playersDB.get(userId);
}

function updateEloRatings(winnerId, loserId) {
  const w = playersDB.get(winnerId);
  const l = playersDB.get(loserId);
  if (!w || !l) return;

  const K = 32;
  const expectedW = 1 / (1 + Math.pow(10, (l.elo - w.elo) / 400));
  const expectedL = 1 - expectedW;

  w.elo = Math.max(100, Math.round(w.elo + K * (1 - expectedW)));
  l.elo = Math.max(100, Math.round(l.elo + K * (0 - expectedL)));
  w.wins += 1;
  l.losses += 1;
}

function getLeaderboardData() {
  return Array.from(playersDB.values())
    .sort((a, b) => b.elo - a.elo || b.wins - a.wins)
    .slice(0, 50);
}

function wallBlocks(walls, r1, c1, r2, c2) {
  for (const w of walls) {
    if (w.o === 'h') {
      if (((r1 === w.r && r2 === w.r + 1) || (r2 === w.r && r1 === w.r + 1)) && (c1 === w.c || c1 === w.c + 1)) return true;
    } else {
      if (((c1 === w.c && c2 === w.c + 1) || (c2 === w.c && c1 === w.c + 1)) && (r1 === w.r || r1 === w.r + 1)) return true;
    }
  }
  return false;
}

function shortestDist(walls, sr, sc, goalRow) {
  const dist = Array.from({ length: 9 }, () => Array(9).fill(999));
  const q = [[sr, sc]];
  dist[sr][sc] = 0;
  while (q.length) {
    const [r, c] = q.shift();
    if (r === goalRow) return dist[r][c];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9 && dist[nr][nc] === 999 && !wallBlocks(walls, r, c, nr, nc)) {
        dist[nr][nc] = dist[r][c] + 1;
        q.push([nr, nc]);
      }
    }
  }
  return 999;
}

function canPlaceWall(st, r, c, o) {
  if (r < 0 || r > 7 || c < 0 || c > 7) return false;
  for (const w of st.walls) {
    if (w.r === r && w.c === c) return false;
    if (o === 'h' && w.o === 'h' && w.r === r && Math.abs(w.c - c) === 1) return false;
    if (o === 'v' && w.o === 'v' && w.c === c && Math.abs(w.r - r) === 1) return false;
  }
  const tw = [...st.walls, { r, c, o }];
  return shortestDist(tw, st.players[0].r, st.players[0].c, 0) < 999 &&
         shortestDist(tw, st.players[1].r, st.players[1].c, 8) < 999;
}

function broadcastPresence() {
  io.emit('online_users', Array.from(onlineUsers.keys()));
}

function assignSides(p1, p2, preferredSide) {
  if (preferredSide === 'blue') return [p1, p2];
  if (preferredSide === 'red') return [p2, p1];
  return Math.random() < 0.5 ? [p1, p2] : [p2, p1];
}

// Endpoint آماده‌سازی فاکتور بله (در صورت تنظیم توکن‌ها در لیارا)
app.post('/api/bale/create-invoice', async (req, res) => {
  try {
    const { userId, packName, amountToman, coins, vipDays } = req.body || {};
    if (!BALE_BOT_TOKEN || !BALE_PROVIDER_TOKEN) {
      return res.status(503).json({
        ok: false,
        configured: false,
        message: 'توکن کیف پول بله هنوز در لیارا تنظیم نشده است.'
      });
    }

    const payload = {
      userId,
      packName,
      coins,
      vipDays: vipDays || 0,
      ts: Date.now()
    };

    const rialAmount = Math.round((Number(amountToman) || 0) * 10);
    const response = await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/createInvoiceLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: packName || 'بسته سکه Quoridor Pro',
        description: `خرید ${coins} سکه${vipDays ? ` + ${vipDays} روز VIP` : ''}`,
        payload: JSON.stringify(payload),
        provider_token: BALE_PROVIDER_TOKEN,
        currency: 'IRR',
        prices: [{ label: packName || 'بسته سکه', amount: rialAmount }]
      })
    });

    const data = await response.json();
    if (!data.ok || !data.result) {
      return res.status(400).json({ ok: false, message: data.description || 'خطا در ساخت فاکتور بله' });
    }
    res.json({ ok: true, invoiceLink: data.result });
  } catch (err) {
    res.status(500).json({ ok: false, message: 'خطای ارتباط با سرور بله' });
  }
});

io.on('connection', (socket) => {
  socket.userId = null;
  socket.playerName = 'Player';
  socket.avatarId = 0;
  socket.coins = 100;

  socket.on('auth', ({ userId, name, avatarId, coins }) => {
    socket.userId = userId || socket.id;
    socket.playerName = name || 'Player';
    socket.avatarId = typeof avatarId === 'number' ? avatarId : 0;
    if (typeof coins === 'number' && !Number.isNaN(coins)) socket.coins = coins;

    const pData = getOrCreatePlayer(socket.userId, socket.playerName, socket.avatarId);
    onlineUsers.set(socket.userId, socket);
    socket.emit('my_elo_update', { elo: pData.elo, wins: pData.wins, losses: pData.losses });
    broadcastPresence();
  });

  socket.on('get_leaderboard', () => {
    socket.emit('leaderboard_data', getLeaderboardData());
  });

  // جایزه ۳۰ سکه‌ای دعوت اعضا برای هر دو طرف
  socket.on('referral_joined', ({ inviterId, newUserId }) => {
    if (!inviterId || !newUserId || inviterId === newUserId) return;
    const pairKey = `${inviterId}:${newUserId}`;
    if (rewardedReferrals.has(pairKey)) return;
    rewardedReferrals.add(pairKey);

    const inviterSocket = onlineUsers.get(inviterId);
    if (inviterSocket) {
      inviterSocket.coins = (inviterSocket.coins || 0) + REFERRAL_REWARD;
      inviterSocket.emit('referral_reward', { amount: REFERRAL_REWARD, from: newUserId });
    }
  });

  socket.on('friend_request', ({ toUserId, from }) => {
    const target = onlineUsers.get(toUserId);
    if (target) target.emit('friend_request_received', { from });
  });

  socket.on('friend_accept', ({ toUserId, by }) => {
    const target = onlineUsers.get(toUserId);
    if (target) target.emit('friend_accepted', { friend: by });
  });

  socket.on('invite_friend_game', ({ toUserId, from, timeMin, side }) => {
    if ((socket.coins ?? 0) < ONLINE_MIN_COINS) {
      socket.emit('invite_error', { msg: `برای بازی آنلاین حداقل ${ONLINE_MIN_COINS} سکه لازم است.` });
      return;
    }
    const target = onlineUsers.get(toUserId);
    if (target && target.connected) {
      target.emit('game_invite_received', { from, timeMin: timeMin || 4, side: side || 'random' });
    } else {
      socket.emit('invite_error', { msg: 'این دوست الان آنلاین نیست.' });
    }
  });

  socket.on('accept_friend_game', ({ inviterId, accepter, timeMin, side }) => {
    const p1 = onlineUsers.get(inviterId);
    const p2 = socket;
    if (!p1 || !p1.connected) {
      socket.emit('invite_error', { msg: 'دوستت آفلاین شده است.' });
      return;
    }
    if ((p1.coins ?? 0) < ONLINE_MIN_COINS || (p2.coins ?? 0) < ONLINE_MIN_COINS) {
      socket.emit('invite_error', { msg: `هر دو بازیکن باید حداقل ${ONLINE_MIN_COINS} سکه داشته باشند.` });
      return;
    }

    const [blueP, redP] = assignSides(p1, p2, side);
    const roomId = `priv_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    blueP.join(roomId);
    redP.join(roomId);

    const bStats = getOrCreatePlayer(blueP.userId, blueP.playerName, blueP.avatarId);
    const rStats = getOrCreatePlayer(redP.userId, redP.playerName, redP.avatarId);

    const state = {
      turn: 0,
      winner: null,
      walls: [],
      timeMin: parseInt(timeMin, 10) || 4,
      players: [
        { id: blueP.id, userId: blueP.userId, name: bStats.name, avatar: bStats.avatar, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: bStats.elo },
        { id: redP.id, userId: redP.userId, name: rStats.name, avatar: rStats.avatar, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: rStats.elo }
      ]
    };

    rooms[roomId] = state;
    blueP.emit('match_found', { roomId, you: 0, state });
    redP.emit('match_found', { roomId, you: 1, state });
  });

  socket.on('find_match', ({ timeMin = 4, side = 'random', coins } = {}) => {
    if (typeof coins === 'number') socket.coins = coins;
    if ((socket.coins ?? 0) < ONLINE_MIN_COINS) {
      socket.emit('match_error', { msg: `برای بازی آنلاین حتماً باید حداقل ${ONLINE_MIN_COINS} سکه داشته باشید.` });
      return;
    }

    const tc = String(timeMin);
    const queued = waitingPlayers[tc];

    if (queued && queued.id !== socket.id && queued.connected) {
      const p1 = queued;
      const p2 = socket;
      delete waitingPlayers[tc];

      const [blueP, redP] = assignSides(p1, p2, side);
      const roomId = `room_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      blueP.join(roomId);
      redP.join(roomId);

      const bStats = getOrCreatePlayer(blueP.userId, blueP.playerName, blueP.avatarId);
      const rStats = getOrCreatePlayer(redP.userId, redP.playerName, redP.avatarId);

      const state = {
        turn: 0,
        winner: null,
        walls: [],
        timeMin: parseInt(tc, 10) || 4,
        players: [
          { id: blueP.id, userId: blueP.userId, name: bStats.name, avatar: bStats.avatar, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: bStats.elo },
          { id: redP.id, userId: redP.userId, name: rStats.name, avatar: rStats.avatar, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: rStats.elo }
        ]
      };

      rooms[roomId] = state;
      blueP.emit('match_found', { roomId, you: 0, state });
      redP.emit('match_found', { roomId, you: 1, state });
    } else {
      for (const k of Object.keys(waitingPlayers)) {
        if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
      }
      waitingPlayers[tc] = socket;
    }
  });

  socket.on('cancel_match', () => {
    for (const k of Object.keys(waitingPlayers)) {
      if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
    }
  });

  socket.on('move', ({ roomId, r, c }) => {
    const st = rooms[roomId];
    if (!st || st.winner !== null) return;
    const p = st.players[st.turn];
    if (p.id !== socket.id) return;

    p.r = r;
    p.c = c;
    if (p.r === p.goal) {
      st.winner = st.turn;
      const winnerP = st.players[st.winner];
      const loserP = st.players[1 - st.winner];
      updateEloRatings(winnerP.userId, loserP.userId);
      const wSocket = onlineUsers.get(winnerP.userId);
      const lSocket = onlineUsers.get(loserP.userId);
      const wData = playersDB.get(winnerP.userId);
      const lData = playersDB.get(loserP.userId);
      if (wSocket && wData) wSocket.emit('my_elo_update', { elo: wData.elo, wins: wData.wins, losses: wData.losses });
      if (lSocket && lData) lSocket.emit('my_elo_update', { elo: lData.elo, wins: lData.wins, losses: lData.losses });
    } else {
      st.turn = 1 - st.turn;
    }
    io.to(roomId).emit('game_update', st);
  });

  socket.on('place_wall', ({ roomId, r, c, o }) => {
    const st = rooms[roomId];
    if (!st || st.winner !== null) return;
    const p = st.players[st.turn];
    if (p.id !== socket.id || p.walls <= 0) return;
    if (!canPlaceWall(st, r, c, o)) return;

    st.walls.push({ r, c, o, by: st.turn });
    p.walls--;
    st.turn = 1 - st.turn;
    io.to(roomId).emit('game_update', st);
  });

  socket.on('quick_chat', ({ roomId, msg, isEmoji }) => {
    socket.to(roomId).emit('quick_chat', { msg, isEmoji });
  });

  socket.on('post_chat', ({ roomId, name, msg }) => {
    socket.to(roomId).emit('post_chat', { name, msg });
  });

  socket.on('disconnect', () => {
    for (const k of Object.keys(waitingPlayers)) {
      if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
    }
    if (socket.userId && onlineUsers.get(socket.userId)?.id === socket.id) {
      onlineUsers.delete(socket.userId);
      broadcastPresence();
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Quoridor Pro running on port ${PORT}`);
});
