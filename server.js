const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

let waitingPlayer = null;
const rooms = {};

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

io.on('connection', (socket) => {
  socket.userId = null;
  socket.playerName = 'Player';

  socket.on('auth', ({ userId, name }) => {
    socket.userId = userId || socket.id;
    socket.playerName = name || 'Player';
  });

  // جایزه ۵۰ سکه‌ای دعوت خودکار از طریق لینک (بله / تلگرام)
  socket.on('referral_joined', ({ inviterId, newUserId }) => {
    if (!inviterId || inviterId === newUserId) return;
    for (const [, s] of io.sockets.sockets) {
      if (s.userId === inviterId) {
        s.emit('referral_reward', { amount: 50, from: newUserId });
      }
    }
  });

  // جستجوی حریف آنلاین
  socket.on('find_match', () => {
    if (waitingPlayer && waitingPlayer.id !== socket.id && waitingPlayer.connected) {
      const p1 = waitingPlayer;
      const p2 = socket;
      waitingPlayer = null;

      const roomId = `room_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      p1.join(roomId);
      p2.join(roomId);

      const state = {
        turn: 0,
        winner: null,
        walls: [],
        players: [
          { id: p1.id, userId: p1.userId, name: p1.playerName || 'Player 1', r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: 1200 },
          { id: p2.id, userId: p2.userId, name: p2.playerName || 'Player 2', r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: 1200 }
        ]
      };

      rooms[roomId] = state;
      p1.emit('match_found', { roomId, you: 0, state });
      p2.emit('match_found', { roomId, you: 1, state });
    } else {
      waitingPlayer = socket;
    }
  });

  socket.on('cancel_match', () => {
    if (waitingPlayer && waitingPlayer.id === socket.id) {
      waitingPlayer = null;
    }
  });

  // حرکت مهره
  socket.on('move', ({ roomId, r, c }) => {
    const st = rooms[roomId];
    if (!st || st.winner !== null) return;
    const p = st.players[st.turn];
    if (p.id !== socket.id) return;

    p.r = r;
    p.c = c;
    if (p.r === p.goal) {
      st.winner = st.turn;
    } else {
      st.turn = 1 - st.turn;
    }
    io.to(roomId).emit('game_update', st);
  });

  // گذاشتن دیوار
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

  // چت آماده و ایموجی وسط بازی (مخصوص VIP)
  socket.on('quick_chat', ({ roomId, msg, isEmoji }) => {
    socket.to(roomId).emit('quick_chat', { msg, isEmoji });
  });

  // چت با حریف آخر بازی (مخصوص VIP)
  socket.on('post_chat', ({ roomId, name, msg }) => {
    socket.to(roomId).emit('post_chat', { name, msg });
  });

  socket.on('disconnect', () => {
    if (waitingPlayer && waitingPlayer.id === socket.id) {
      waitingPlayer = null;
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Quoridor Pro running on port ${PORT}`);
});
