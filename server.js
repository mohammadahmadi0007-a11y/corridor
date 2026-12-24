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
// userId -> socket
const onlineUsers = new Map();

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
  const ids = Array.from(onlineUsers.keys());
  io.emit('online_users', ids);
}

io.on('connection', (socket) => {
  socket.userId = null;
  socket.playerName = 'Player';
  socket.avatarId = 0;

  socket.on('auth', ({ userId, name, avatarId }) => {
    socket.userId = userId || socket.id;
    socket.playerName = name || 'Player';
    socket.avatarId = typeof avatarId === 'number' ? avatarId : 0;
    onlineUsers.set(socket.userId, socket);
    broadcastPresence();
  });

  // جایزه ۵۰ سکه‌ای دعوت خودکار از طریق لینک
  socket.on('referral_joined', ({ inviterId, newUserId }) => {
    if (!inviterId || inviterId === newUserId) return;
    const inviterSocket = onlineUsers.get(inviterId);
    if (inviterSocket) {
      inviterSocket.emit('referral_reward', { amount: 50, from: newUserId });
    }
  });

  // ========== سیستم دوستان ==========
  socket.on('friend_request', ({ toUserId, from }) => {
    const target = onlineUsers.get(toUserId);
    if (target) {
      target.emit('friend_request_received', { from });
    }
  });

  socket.on('friend_accept', ({ toUserId, by }) => {
    const target = onlineUsers.get(toUserId);
    if (target) {
      target.emit('friend_accepted', { friend: by });
    }
  });

  // ========== دعوت به بازی اختصاصی (لابی دوستان) ==========
  socket.on('invite_friend_game', ({ toUserId, from }) => {
    const target = onlineUsers.get(toUserId);
    if (target && target.connected) {
      target.emit('game_invite_received', { from });
    } else {
      socket.emit('invite_error', { msg: 'این دوست الان آنلاین نیست.' });
    }
  });

  socket.on('accept_friend_game', ({ inviterId, accepter }) => {
    const p1 = onlineUsers.get(inviterId);
    const p2 = socket;
    if (!p1 || !p1.connected) {
      socket.emit('invite_error', { msg: 'دوستت آفلاین شده است.' });
      return;
    }

    const roomId = `priv_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    p1.join(roomId);
    p2.join(roomId);

    const state = {
      turn: 0,
      winner: null,
      walls: [],
      players: [
        { id: p1.id, userId: p1.userId, name: p1.playerName || 'Player 1', avatar: p1.avatarId || 0, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: 1200 },
        { id: p2.id, userId: p2.userId, name: accepter?.name || p2.playerName || 'Player 2', avatar: accepter?.avatar ?? p2.avatarId ?? 0, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: 1200 }
      ]
    };

    rooms[roomId] = state;
    p1.emit('match_found', { roomId, you: 0, state });
    p2.emit('match_found', { roomId, you: 1, state });
  });

  // جستجوی حریف رندوم آنلاین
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
          { id: p1.id, userId: p1.userId, name: p1.playerName || 'Player 1', avatar: p1.avatarId || 0, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: 1200 },
          { id: p2.id, userId: p2.userId, name: p2.playerName || 'Player 2', avatar: p2.avatarId || 0, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: 1200 }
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

  socket.on('move', ({ roomId, r, c }) => {
    const st = rooms[roomId];
    if (!st || st.winner !== null) return;
    const p = st.players[st.turn];
    if (p.id !== socket.id) return;

    p.r = r;
    p.c = c;
    if (p.r === p.goal) st.winner = st.turn;
    else st.turn = 1 - st.turn;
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
    if (waitingPlayer && waitingPlayer.id === socket.id) waitingPlayer = null;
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
