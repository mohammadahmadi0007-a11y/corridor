const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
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
const BALE_BOT_USERNAME = (process.env.BALE_BOT_USERNAME || 'koridor_bazi_bot').replace(/^@/, '');
const PUBLIC_URL = process.env.PUBLIC_URL || 'https://mohammad007.liara.run';

const ONLINE_MIN_COINS = 30;
const BASE_START_COINS = 100;
const REFERRAL_REWARD = 30;
const RENAME_FIRST_COST = 50;
const RENAME_NEXT_COST = 75;
const DAILY_FREE_COINS = 10;
const ONLINE_WIN_COINS = 35;

const AVATAR_PRICES = {
  0: 0, 1: 50, 2: 60, 3: 70, 4: 80, 5: 90, 6: 100, 7: 110, 8: 120, 9: 150,
  10: 0, 11: 50, 12: 60, 13: 70, 14: 80, 15: 90, 16: 100, 17: 110, 18: 120, 19: 150
};

const COIN_PACKS = {
  200: { coins: 200, amountToman: 16000, vipDays: 0, name: 'بسته کوچک' },
  300: { coins: 300, amountToman: 21000, vipDays: 3, name: 'بسته متوسط' },
  400: { coins: 400, amountToman: 27000, vipDays: 7, name: 'بسته بزرگ' },
  500: { coins: 500, amountToman: 33000, vipDays: 15, name: 'بسته خیلی بزرگ' },
  600: { coins: 600, amountToman: 39000, vipDays: 20, name: 'بسته لاکچری' },
  1000: { coins: 1000, amountToman: 55000, vipDays: 30, name: 'بسته سلاطین' }
};

const VIP_PLANS = {
  30: { coins: 0, amountToman: 25000, vipDays: 30, name: 'اشتراک VIP ۳۰ روزه' }
};

const waitingPlayers = {};
const rooms = {};
const onlineUsers = new Map();
const playersDB = new Map();
const rewardedReferrals = new Set();
const pendingInvoices = new Map();

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function isVipActive(p) {
  return Boolean(p && p.vipUntil && p.vipUntil > Date.now());
}

function getVipRemainingDays(p) {
  if (!isVipActive(p)) return 0;
  return Math.ceil((p.vipUntil - Date.now()) / (1000 * 60 * 60 * 24));
}

function getOrCreatePlayer(userId, name, avatar) {
  if (!playersDB.has(userId)) {
    playersDB.set(userId, {
      userId,
      name: (name && typeof name === 'string' && name.trim()) ? name.trim().slice(0, 16) : '',
      avatar: typeof avatar === 'number' && AVATAR_PRICES[avatar] === 0 ? avatar : 0,
      ownedAvatars: [0, 10],
      coins: BASE_START_COINS,
      vipUntil: 0,
      renameCount: 0,
      lastFreeDate: '',
      referredBy: null,
      elo: 1000,
      wins: 0,
      losses: 0,
      xp: 0,
      level: 1
    });
  } else {
    const p = playersDB.get(userId);
    if (name && typeof name === 'string' && name.trim()) {
      p.name = name.trim().slice(0, 16);
    }
  }
  return playersDB.get(userId);
}

function serializeEconomy(p) {
  return {
    userId: p.userId,
    name: p.name,
    avatar: p.avatar,
    ownedAvatars: p.ownedAvatars,
    coins: p.coins,
    isVip: isVipActive(p),
    vipDays: getVipRemainingDays(p),
    renameCount: p.renameCount,
    lastFreeDate: p.lastFreeDate,
    elo: p.elo,
    wins: p.wins,
    losses: p.losses,
    xp: p.xp,
    level: p.level
  };
}

function emitEconomy(socket, p) {
  if (socket && p) socket.emit('economy_sync', serializeEconomy(p));
}

function xpNeededFor(lvl) {
  return 100 + (lvl - 1) * 20;
}

function addServerXp(p, amount) {
  if (!p || p.level >= 500) return false;
  p.xp += amount;
  let leveled = false;
  while (p.level < 500 && p.xp >= xpNeededFor(p.level)) {
    p.xp -= xpNeededFor(p.level);
    p.level += 1;
    leveled = true;
  }
  return leveled;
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

  const winReward = ONLINE_WIN_COINS + (isVipActive(w) ? Math.round(ONLINE_WIN_COINS * 0.1) : 0);
  w.coins += winReward;
  addServerXp(w, 40);
  addServerXp(l, 10);

  const wSock = onlineUsers.get(winnerId);
  const lSock = onlineUsers.get(loserId);
  if (wSock) emitEconomy(wSock, w);
  if (lSock) emitEconomy(lSock, l);
}

function getLeaderboardData() {
  return Array.from(playersDB.values())
    .filter(p => p.name && p.name.trim().length > 0 && p.name !== 'Player')
    .sort((a, b) => b.elo - a.elo || b.wins - a.wins)
    .slice(0, 50)
    .map(p => ({
      userId: p.userId,
      name: p.name,
      avatar: p.avatar,
      elo: p.elo,
      wins: p.wins,
      losses: p.losses
    }));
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

function applyVerifiedPayment(invoiceId) {
  const inv = pendingInvoices.get(invoiceId);
  if (!inv || inv.paid) return null;
  inv.paid = true;

  const p = getOrCreatePlayer(inv.userId);
  const bonus = inv.kind === 'coins' && isVipActive(p) ? Math.round(inv.coins * 0.1) : 0;
  const totalCoins = inv.coins + bonus;

  p.coins += totalCoins;
  if (inv.vipDays > 0) {
    const baseTime = Math.max(Date.now(), p.vipUntil || 0);
    p.vipUntil = baseTime + inv.vipDays * 24 * 60 * 60 * 1000;
  }

  const sock = onlineUsers.get(inv.userId);
  if (sock) {
    emitEconomy(sock, p);
    sock.emit('bale_payment_confirmed', {
      invoiceId,
      coins: totalCoins,
      vipDays: inv.vipDays,
      packName: inv.packName
    });
  }
  return serializeEconomy(p);
}

app.get('/api/bale/config', (req, res) => {
  res.json({
    ok: true,
    botUsername: BALE_BOT_USERNAME,
    publicUrl: PUBLIC_URL,
    paymentConfigured: Boolean(BALE_BOT_TOKEN && BALE_PROVIDER_TOKEN)
  });
});

app.post('/api/bale/create-invoice', async (req, res) => {
  try {
    const { userId, chatId, kind, packKey } = req.body || {};
    console.log('[INVOICE_REQ]', { userId, chatId, kind, packKey });

    if (!userId) return res.status(400).json({ ok: false, message: 'شناسه کاربر نامعتبر است.' });

    if (!BALE_BOT_TOKEN || !BALE_PROVIDER_TOKEN) {
      return res.status(503).json({
        ok: false,
        configured: false,
        message: 'پرداخت کیف پول بله فعال نیست. BALE_PROVIDER_TOKEN را در لیارا تنظیم کنید.'
      });
    }

    const spec = kind === 'vip' ? VIP_PLANS[String(packKey || '30')] : COIN_PACKS[Number(packKey)];
    if (!spec) return res.status(400).json({ ok: false, message: 'بسته انتخاب‌شده معتبر نیست.' });

    const targetChatId = chatId || (String(userId).startsWith('BALE_') ? String(userId).replace('BALE_', '') : '');
    if (!targetChatId) {
      console.log('[INVOICE_ERR] missing targetChatId for', userId);
      return res.status(400).json({ ok: false, message: 'لطفاً بازی را از داخل ربات بله باز کنید تا فاکتور ارسال شود.' });
    }

    const invoiceId = crypto.randomBytes(12).toString('hex');
    pendingInvoices.set(invoiceId, {
      invoiceId,
      userId: String(userId),
      kind: kind === 'vip' ? 'vip' : 'coins',
      coins: spec.coins,
      vipDays: spec.vipDays,
      packName: spec.name,
      paid: false,
      createdAt: Date.now()
    });

    const rialAmount = Math.round(spec.amountToman * 10);
    const payloadObj = {
      chat_id: Number(targetChatId) || targetChatId,
      title: spec.name,
      description: spec.coins > 0
        ? `خرید ${spec.coins} سکه${spec.vipDays ? ` + ${spec.vipDays} روز VIP` : ''}`
        : `فعال‌سازی ${spec.name}`,
      payload: JSON.stringify({ invoiceId }),
      provider_token: BALE_PROVIDER_TOKEN,
      currency: 'IRR',
      prices: [{ label: spec.name, amount: rialAmount }]
    };

    const response = await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendInvoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadObj)
    });

    const data = await response.json();
    console.log('[INVOICE_BALE_RES]', JSON.stringify(data));

    if (!data.ok) {
      pendingInvoices.delete(invoiceId);
      return res.status(400).json({ ok: false, message: data.description || 'خطا در ارسال فاکتور بله.' });
    }

    res.json({ ok: true, invoiceId, sentToChat: true, message: 'فاکتور پرداخت به چت ربات ارسال شد! آن را پرداخت کنید.' });
  } catch (err) {
    console.error('[INVOICE_EXCEPTION]', err);
    res.status(500).json({ ok: false, message: 'خطای ارتباط با سرور بله.' });
  }
});

app.post('/api/bale/webhook', async (req, res) => {
  try {
    const update = req.body || {};

    if (update.pre_checkout_query && BALE_BOT_TOKEN) {
      let ok = false;
      try {
        const parsed = JSON.parse(update.pre_checkout_query.invoice_payload || '{}');
        const inv = pendingInvoices.get(parsed.invoiceId);
        ok = Boolean(inv && !inv.paid);
      } catch (e) {}
      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/answerPreCheckoutQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pre_checkout_query_id: update.pre_checkout_query.id, ok })
      });
      return res.json({ ok: true });
    }

    const msg = update.message;
    if (msg && msg.successful_payment && BALE_BOT_TOKEN) {
      let invoiceId = '';
      try {
        const parsed = JSON.parse(msg.successful_payment.invoice_payload || '{}');
        invoiceId = parsed.invoiceId || '';
      } catch (e) {}

      const applied = applyVerifiedPayment(invoiceId);
      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chat.id,
          text: applied
            ? '✅ پرداخت شما تأیید شد! سکه‌ها و اشتراک به حساب شما اضافه شدند.'
            : '⚠️ پرداخت دریافت شد؛ در حال بررسی وضعیت فاکتور.'
        })
      });
      return res.json({ ok: true });
    }

    if (msg && typeof msg.text === 'string' && msg.text.startsWith('/start') && BALE_BOT_TOKEN) {
      const parts = msg.text.trim().split(/\s+/);
      const refParam = parts[1] ? `?ref=${encodeURIComponent(parts[1])}` : '';
      const webAppUrl = `${PUBLIC_URL}/${refParam}`;

      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chat.id,
          text: '🎮 به Quoridor Pro خوش آمدی! برای شروع بازی روی دکمه زیر بزن:',
          reply_markup: {
            inline_keyboard: [[{ text: '🚀 ورود به بازی', web_app: { url: webAppUrl } }]]
          }
        })
      });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[WEBHOOK_EXCEPTION]', err);
    res.status(500).json({ ok: false });
  }
});

io.on('connection', (socket) => {
  socket.userId = null;

  socket.on('auth', ({ userId, name }) => {
    const cleanId = String(userId || socket.id).slice(0, 64);
    socket.userId = cleanId;
    const p = getOrCreatePlayer(cleanId, name);
    onlineUsers.set(cleanId, socket);
    emitEconomy(socket, p);
    socket.emit('my_elo_update', { elo: p.elo, wins: p.wins, losses: p.losses });
    broadcastPresence();
  });

  socket.on('get_online_users', () => {
    socket.emit('online_users', Array.from(onlineUsers.keys()));
  });

  socket.on('get_leaderboard', () => {
    socket.emit('leaderboard_data', getLeaderboardData());
  });

  socket.on('claim_daily_free', () => {
    if (!socket.userId) return;
    const p = getOrCreatePlayer(socket.userId);
    const today = todayKey();
    if (p.lastFreeDate === today) {
      socket.emit('economy_error', { msg: 'سکه رایگان امروز قبلاً دریافت شده است.' });
      return;
    }
    p.lastFreeDate = today;
    p.coins += DAILY_FREE_COINS;
    emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: `+${DAILY_FREE_COINS} سکه رایگان امروز اضافه شد! 🎁` });
  });

  socket.on('buy_avatar', ({ avatarId }) => {
    if (!socket.userId) return;
    const id = Number(avatarId);
    if (!Object.prototype.hasOwnProperty.call(AVATAR_PRICES, id)) {
      socket.emit('economy_error', { msg: 'آواتار نامعتبر است.' });
      return;
    }
    const p = getOrCreatePlayer(socket.userId);
    if (p.ownedAvatars.includes(id) || AVATAR_PRICES[id] === 0) {
      if (!p.ownedAvatars.includes(id)) p.ownedAvatars.push(id);
      p.avatar = id;
      emitEconomy(socket, p);
      socket.emit('economy_notice', { msg: 'آواتار فعال شد ✅' });
      return;
    }
    const price = AVATAR_PRICES[id];
    if (p.coins < price) {
      socket.emit('economy_error', { msg: `سکه کافی نیست! (${price} سکه لازم است)` });
      return;
    }
    p.coins -= price;
    p.ownedAvatars.push(id);
    p.avatar = id;
    emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: 'آواتار خریداری و فعال شد 🎉' });
  });

  socket.on('rename_player', ({ name }) => {
    if (!socket.userId) return;
    const clean = String(name || '').trim().slice(0, 16);
    if (clean.length < 2) {
      socket.emit('economy_error', { msg: 'نام باید حداقل ۲ حرف باشد.' });
      return;
    }
    const p = getOrCreatePlayer(socket.userId);
    const cost = p.renameCount === 0 ? RENAME_FIRST_COST : RENAME_NEXT_COST;
    if (p.coins < cost) {
      socket.emit('economy_error', { msg: `سکه کافی نیست! (${cost} سکه لازم است)` });
      return;
    }
    p.coins -= cost;
    p.name = clean;
    p.renameCount += 1;
    emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: 'نام کاربری تغییر کرد ✅' });
  });

  socket.on('report_bot_win', ({ elo }) => {
    if (!socket.userId) return;
    const p = getOrCreatePlayer(socket.userId);
    const botElo = Number(elo) || 1275;
    const xpGain = botElo <= 950 ? 15 : botElo <= 1550 ? 25 : 35;
    addServerXp(p, xpGain);
    emitEconomy(socket, p);
  });

  socket.on('referral_joined', ({ inviterId, newUserId }) => {
    if (!inviterId || !newUserId || inviterId === newUserId) return;
    const pairKey = `${inviterId}:${newUserId}`;
    if (rewardedReferrals.has(pairKey)) return;

    const inviter = playersDB.get(inviterId);
    const invited = getOrCreatePlayer(newUserId);
    if (!inviter || invited.referredBy) return;

    rewardedReferrals.add(pairKey);
    invited.referredBy = inviterId;
    inviter.coins += REFERRAL_REWARD;
    invited.coins += REFERRAL_REWARD;

    const inviterSock = onlineUsers.get(inviterId);
    const invitedSock = onlineUsers.get(newUserId);
    if (inviterSock) {
      emitEconomy(inviterSock, inviter);
      inviterSock.emit('referral_reward', { amount: REFERRAL_REWARD, from: newUserId });
    }
    if (invitedSock) {
      emitEconomy(invitedSock, invited);
      invitedSock.emit('referral_reward', { amount: REFERRAL_REWARD, from: inviterId });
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
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!me || me.coins < ONLINE_MIN_COINS) {
      socket.emit('invite_error', { msg: `برای بازی آنلاین حداقل ${ONLINE_MIN_COINS} سکه لازم است.` });
      return;
    }
    const target = onlineUsers.get(toUserId);
    if (target && target.connected) {
      target.emit('game_invite_received', { from, timeMin: 5, side: side || 'random' });
    } else {
      socket.emit('invite_error', { msg: 'این دوست الان آنلاین نیست.' });
    }
  });

  socket.on('accept_friend_game', ({ inviterId, side }) => {
    const p1 = onlineUsers.get(inviterId);
    const p2 = socket;
    if (!p1 || !p1.connected || !p1.userId || !p2.userId) {
      socket.emit('invite_error', { msg: 'دوستت آفلاین شده است.' });
      return;
    }
    const d1 = getOrCreatePlayer(p1.userId);
    const d2 = getOrCreatePlayer(p2.userId);
    if (d1.coins < ONLINE_MIN_COINS || d2.coins < ONLINE_MIN_COINS) {
      socket.emit('invite_error', { msg: `هر دو بازیکن باید حداقل ${ONLINE_MIN_COINS} سکه داشته باشند.` });
      return;
    }

    const [blueP, redP] = assignSides(p1, p2, side);
    const roomId = `priv_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    blueP.join(roomId);
    redP.join(roomId);

    const bStats = getOrCreatePlayer(blueP.userId);
    const rStats = getOrCreatePlayer(redP.userId);

    const state = {
      turn: 0,
      winner: null,
      walls: [],
      timeMin: 5,
      players: [
        { id: blueP.id, userId: blueP.userId, name: bStats.name || 'Player', avatar: bStats.avatar, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: bStats.elo },
        { id: redP.id, userId: redP.userId, name: rStats.name || 'Player', avatar: rStats.avatar, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: rStats.elo }
      ]
    };

    rooms[roomId] = state;
    blueP.emit('match_found', { roomId, you: 0, state });
    redP.emit('match_found', { roomId, you: 1, state });
  });

  socket.on('find_match', ({ side = 'random' } = {}) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!me || me.coins < ONLINE_MIN_COINS) {
      socket.emit('match_error', { msg: `برای بازی آنلاین حتماً باید حداقل ${ONLINE_MIN_COINS} سکه داشته باشید.` });
      return;
    }

    const tc = '5';
    const queued = waitingPlayers[tc];

    if (queued && queued.id !== socket.id && queued.connected && queued.userId) {
      const qData = getOrCreatePlayer(queued.userId);
      if (qData.coins < ONLINE_MIN_COINS) {
        delete waitingPlayers[tc];
        waitingPlayers[tc] = socket;
        return;
      }

      const p1 = queued;
      const p2 = socket;
      delete waitingPlayers[tc];

      const [blueP, redP] = assignSides(p1, p2, side);
      const roomId = `room_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      blueP.join(roomId);
      redP.join(roomId);

      const bStats = getOrCreatePlayer(blueP.userId);
      const rStats = getOrCreatePlayer(redP.userId);

      const state = {
        turn: 0,
        winner: null,
        walls: [],
        timeMin: 5,
        players: [
          { id: blueP.id, userId: blueP.userId, name: bStats.name || 'Player', avatar: bStats.avatar, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: bStats.elo },
          { id: redP.id, userId: redP.userId, name: rStats.name || 'Player', avatar: rStats.avatar, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: rStats.elo }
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
      const wData = playersDB.get(winnerP.userId);
      const lData = playersDB.get(loserP.userId);
      const wSocket = onlineUsers.get(winnerP.userId);
      const lSocket = onlineUsers.get(loserP.userId);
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
