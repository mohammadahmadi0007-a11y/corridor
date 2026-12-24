const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const BALE_BOT_TOKEN = process.env.BALE_BOT_TOKEN || '';
const BALE_PROVIDER_TOKEN = process.env.BALE_PROVIDER_TOKEN || '';
const BALE_BOT_USERNAME = (process.env.BALE_BOT_USERNAME || 'koridor_bazi_bot').replace(/^@/, '');
const PUBLIC_URL = process.env.PUBLIC_URL || 'https://mohammad007.liara.run';

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'players.json');
const DB_SCHEMA_VERSION = 2;

const ONLINE_MATCH_COST = 15;
const BASE_START_COINS = 100;
const REFERRAL_REWARD = 30;
const RENAME_FIRST_COST = 50;
const RENAME_NEXT_COST = 75;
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
const socketToRoom = new Map();
const onlineUsers = new Map();
const playersDB = new Map();
const codeToUserId = new Map();
const usedNames = new Set();
const rewardedReferrals = new Set();
const pendingInvoices = new Map();

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateUniqueACode() {
  for (let i = 0; i < 2000; i++) {
    const letter = LETTERS[Math.floor(Math.random() * LETTERS.length)];
    const digits = String(Math.floor(10000 + Math.random() * 90000));
    const code = `${letter}${digits}`;
    if (!codeToUserId.has(code)) return code;
  }
  return `A${Date.now().toString().slice(-5)}`;
}

function normalizeNameKey(name) {
  return String(name || '').trim().toLowerCase();
}

function normalizeUserId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const upper = s.toUpperCase();
  if (codeToUserId.has(upper)) return codeToUserId.get(upper);
  if (/^BALE_\d+$/i.test(s)) return upper;
  if (/^\d+$/.test(s)) return `BALE_${s}`;
  return s.slice(0, 64);
}

function saveDB() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload = {
      version: DB_SCHEMA_VERSION,
      players: Array.from(playersDB.entries()),
      referrals: Array.from(rewardedReferrals)
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch (e) {
    console.error('[DB_SAVE_ERR]', e.message);
  }
}

function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      saveDB();
      return;
    }
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (raw.version !== DB_SCHEMA_VERSION) {
      try { fs.copyFileSync(DB_FILE, `${DB_FILE}.bak_${Date.now()}`); } catch (_) {}
      saveDB();
      return;
    }
    if (Array.isArray(raw.players)) {
      for (const [k, p] of raw.players) {
        if (!/^[A-Z]\d{5}$/.test(p.publicCode || '')) {
          p.publicCode = generateUniqueACode();
        }
        playersDB.set(k, p);
        codeToUserId.set(p.publicCode, k);
        if (p.name) usedNames.add(normalizeNameKey(p.name));
      }
    }
    if (Array.isArray(raw.referrals)) {
      for (const r of raw.referrals) rewardedReferrals.add(r);
    }
  } catch (e) {
    console.error('[DB_LOAD_ERR]', e.message);
  }
}
loadDB();

function isVipActive(p) {
  return Boolean(p && p.vipUntil && p.vipUntil > Date.now());
}

function getVipRemainingDays(p) {
  if (!isVipActive(p)) return 0;
  return Math.ceil((p.vipUntil - Date.now()) / (1000 * 60 * 60 * 24));
}

function getOrCreatePlayer(userId, name, avatar) {
  const key = normalizeUserId(userId);
  if (!playersDB.has(key)) {
    const code = generateUniqueACode();
    codeToUserId.set(code, key);
    const cleanName = (name && typeof name === 'string' && name.trim()) ? name.trim().slice(0, 16) : '';
    if (cleanName) usedNames.add(normalizeNameKey(cleanName));
    const rec = {
      userId: key,
      publicCode: code,
      name: cleanName,
      avatar: typeof avatar === 'number' && AVATAR_PRICES[avatar] === 0 ? avatar : 0,
      ownedAvatars: [0, 10],
      coins: BASE_START_COINS,
      vipUntil: 0,
      giftsReceived: [],
      renameCount: 0,
      referredBy: null,
      elo: 1000,
      wins: 0,
      losses: 0,
      xp: 0,
      level: 1
    };
    playersDB.set(key, rec);
    saveDB();
    return rec;
  }

  const p = playersDB.get(key);
  if (!/^[A-Z]\d{5}$/.test(p.publicCode || '')) {
    p.publicCode = generateUniqueACode();
    codeToUserId.set(p.publicCode, key);
    saveDB();
  }
  return p;
}

function serializeEconomy(p) {
  return {
    userId: p.userId,
    publicCode: p.publicCode,
    name: p.name,
    avatar: p.avatar,
    ownedAvatars: p.ownedAvatars,
    coins: p.coins,
    isVip: isVipActive(p),
    vipDays: getVipRemainingDays(p),
    giftsReceived: (p.giftsReceived || []).slice(-10),
    renameCount: p.renameCount,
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

function refreshRoomPlayersVip(room) {
  if (!room || !room.state || !Array.isArray(room.state.players)) return;
  for (const pl of room.state.players) {
    if (pl.isBot || !pl.userId) {
      pl.isVip = false;
      continue;
    }
    const dbPlayer = playersDB.get(pl.userId);
    pl.isVip = isVipActive(dbPlayer);
  }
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

function updateEloRatings(winnerSlot, room) {
  const winnerP = room.state.players[winnerSlot];
  const loserP = room.state.players[1 - winnerSlot];
  const winnerIsBot = Boolean(winnerP.isBot);
  const loserIsBot = Boolean(loserP.isBot);

  if (winnerIsBot) {
    if (!loserIsBot && loserP.userId) {
      const l = playersDB.get(loserP.userId);
      if (l) {
        l.losses += 1;
        addServerXp(l, 5);
        const lSock = onlineUsers.get(loserP.userId);
        if (lSock) {
          emitEconomy(lSock, l);
          lSock.emit('my_elo_update', { elo: l.elo, wins: l.wins, losses: l.losses });
        }
      }
    }
    saveDB();
    return { rewardCoins: 0, winnerIsBot: true };
  }

  const w = playersDB.get(winnerP.userId);
  if (!w) return { rewardCoins: 0, winnerIsBot: false };

  const winReward = ONLINE_WIN_COINS + (isVipActive(w) ? Math.round(ONLINE_WIN_COINS * 0.1) : 0);
  w.coins += winReward;
  w.wins += 1;
  addServerXp(w, 40);

  if (!loserIsBot && loserP.userId) {
    const l = playersDB.get(loserP.userId);
    if (l) {
      const K = 32;
      const expectedW = 1 / (1 + Math.pow(10, (l.elo - w.elo) / 400));
      const expectedL = 1 - expectedW;
      w.elo = Math.max(100, Math.round(w.elo + K * (1 - expectedW)));
      l.elo = Math.max(100, Math.round(l.elo + K * (0 - expectedL)));
      l.losses += 1;
      addServerXp(l, 10);
      const lSock = onlineUsers.get(loserP.userId);
      if (lSock) {
        emitEconomy(lSock, l);
        lSock.emit('my_elo_update', { elo: l.elo, wins: l.wins, losses: l.losses });
      }
    }
  }

  const wSock = onlineUsers.get(winnerP.userId);
  if (wSock) {
    emitEconomy(wSock, w);
    wSock.emit('my_elo_update', { elo: w.elo, wins: w.wins, losses: w.losses });
  }
  saveDB();
  return { rewardCoins: winReward, winnerIsBot: false };
}

function getLeaderboardData() {
  return Array.from(playersDB.values())
    .filter(p => p.name && p.name.trim().length > 0)
    .sort((a, b) => b.elo - a.elo || b.wins - a.wins)
    .slice(0, 50)
    .map(p => ({
      userId: p.userId,
      publicCode: p.publicCode,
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

function getValidMoves(st, pi) {
  const p = st.players[pi];
  const opp = st.players[1 - pi];
  const out = [];
  [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(([dr, dc]) => {
    const nr = p.r + dr, nc = p.c + dc;
    if (nr < 0 || nr > 8 || nc < 0 || nc > 8 || wallBlocks(st.walls, p.r, p.c, nr, nc)) return;
    if (nr === opp.r && nc === opp.c) {
      const jr = nr + dr, jc = nc + dc;
      if (jr >= 0 && jr <= 8 && jc >= 0 && jc <= 8 && !wallBlocks(st.walls, nr, nc, jr, jc)) out.push([jr, jc]);
    } else {
      out.push([nr, nc]);
    }
  });
  return out;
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

function runMidBotTurn(roomId) {
  const room = rooms[roomId];
  if (!room || room.finished) return;
  const st = room.state;
  if (st.winner !== null) return;
  const bi = st.turn;
  const botPlayer = st.players[bi];
  if (!botPlayer || !botPlayer.isBot) return;

  const hi = 1 - bi;
  const human = st.players[hi];
  const moves = getValidMoves(st, bi);

  let placedWall = false;
  if (botPlayer.walls > 0 && Math.random() < 0.55) {
    const hCur = shortestDist(st.walls, human.r, human.c, human.goal);
    const bCur = shortestDist(st.walls, botPlayer.r, botPlayer.c, botPlayer.goal);
    let best = null, bestScore = 0;
    for (let r = 0; r <= 7; r++) {
      for (let c = 0; c <= 7; c++) {
        for (const o of ['h', 'v']) {
          if (!canPlaceWall(st, r, c, o)) continue;
          const tw = [...st.walls, { r, c, o }];
          const hNew = shortestDist(tw, human.r, human.c, human.goal);
          const bNew = shortestDist(tw, botPlayer.r, botPlayer.c, botPlayer.goal);
          const score = (hNew - hCur) - (bNew - bCur) * 0.7;
          if (score > bestScore) { bestScore = score; best = { r, c, o }; }
        }
      }
    }
    if (best) {
      st.walls.push({ r: best.r, c: best.c, o: best.o, by: bi });
      botPlayer.walls--;
      st.turn = 1 - bi;
      placedWall = true;
    }
  }

  if (!placedWall && moves.length) {
    moves.sort((a, z) => shortestDist(st.walls, a[0], a[1], botPlayer.goal) - shortestDist(st.walls, z[0], z[1], botPlayer.goal));
    botPlayer.r = moves[0][0];
    botPlayer.c = moves[0][1];
    if (botPlayer.r === botPlayer.goal) {
      st.winner = bi;
      room.finished = true;
      updateEloRatings(bi, room);
    } else {
      st.turn = 1 - bi;
    }
  }

  refreshRoomPlayersVip(room);
  io.to(roomId).emit('game_update', { ...st, rewardCoins: 0, winnerIsBot: st.winner === bi });
}

function scheduleBotIfNeeded(roomId) {
  const room = rooms[roomId];
  if (!room || room.finished || !room.botTakeover) return;
  if (room.state.winner !== null) return;
  if (room.state.players[room.state.turn]?.isBot) {
    setTimeout(() => runMidBotTurn(roomId), 550);
  }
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

  if (inv.kind === 'vip_gift') {
    const recipient = playersDB.get(inv.recipientUserId);
    if (!recipient) return null;
    const baseTime = Math.max(Date.now(), recipient.vipUntil || 0);
    recipient.vipUntil = baseTime + inv.vipDays * 24 * 60 * 60 * 1000;
    const giftRecord = {
      fromUserId: inv.userId,
      fromCode: inv.senderCode,
      fromName: inv.senderName || inv.senderCode,
      vipDays: inv.vipDays,
      at: Date.now()
    };
    recipient.giftsReceived.push(giftRecord);
    saveDB();

    const recSock = onlineUsers.get(recipient.userId);
    if (recSock) {
      emitEconomy(recSock, recipient);
      recSock.emit('vip_gift_received', giftRecord);
    }
    const sender = playersDB.get(inv.userId);
    const senderSock = onlineUsers.get(inv.userId);
    if (sender && senderSock) emitEconomy(senderSock, sender);
    return { gift: true, recipientUserId: recipient.userId, recipientCode: recipient.publicCode };
  }

  const p = getOrCreatePlayer(inv.userId);
  const bonus = inv.kind === 'coins' && isVipActive(p) ? Math.round(inv.coins * 0.1) : 0;
  const totalCoins = inv.coins + bonus;
  p.coins += totalCoins;
  if (inv.vipDays > 0) {
    const baseTime = Math.max(Date.now(), p.vipUntil || 0);
    p.vipUntil = baseTime + inv.vipDays * 24 * 60 * 60 * 1000;
  }
  saveDB();

  const sock = onlineUsers.get(inv.userId);
  if (sock) {
    emitEconomy(sock, p);
    sock.emit('bale_payment_confirmed', { invoiceId, coins: totalCoins, vipDays: inv.vipDays, packName: inv.packName });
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
    const { userId, chatId, kind, packKey, recipientUserId } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, message: 'شناسه کاربر نامعتبر است.' });
    if (!BALE_BOT_TOKEN || !BALE_PROVIDER_TOKEN) {
      return res.status(503).json({ ok: false, configured: false, message: 'پرداخت کیف پول بله فعال نیست. BALE_PROVIDER_TOKEN را در لیارا تنظیم کنید.' });
    }

    const isGift = kind === 'vip_gift';
    const recipientKey = isGift ? normalizeUserId(recipientUserId) : '';
    const recipient = isGift ? playersDB.get(recipientKey) : null;
    if (isGift && !recipient) {
      return res.status(404).json({ ok: false, message: 'کاربری با این شناسه در بازی پیدا نشد.' });
    }

    const spec = (kind === 'vip' || isGift) ? VIP_PLANS[String(packKey || '30')] : COIN_PACKS[Number(packKey)];
    if (!spec) return res.status(400).json({ ok: false, message: 'بسته انتخاب‌شده معتبر نیست.' });

    const targetChatId = chatId || (String(userId).startsWith('BALE_') ? String(userId).replace('BALE_', '') : '');
    if (!targetChatId) return res.status(400).json({ ok: false, message: 'لطفاً بازی را از داخل ربات بله باز کنید تا فاکتور ارسال شود.' });

    const sender = getOrCreatePlayer(userId);
    const invoiceId = crypto.randomBytes(12).toString('hex');

    pendingInvoices.set(invoiceId, {
      invoiceId,
      userId: sender.userId,
      senderCode: sender.publicCode,
      senderName: sender.name || sender.publicCode,
      recipientUserId: recipient ? recipient.userId : '',
      recipientCode: recipient ? recipient.publicCode : '',
      kind: isGift ? 'vip_gift' : (kind === 'vip' ? 'vip' : 'coins'),
      coins: isGift ? 0 : spec.coins,
      vipDays: spec.vipDays,
      packName: isGift ? `هدیه ${spec.name} به ${recipient.publicCode}` : spec.name,
      paid: false,
      createdAt: Date.now()
    });

    const rialAmount = Math.round(spec.amountToman * 10);
    const payloadObj = {
      chat_id: Number(targetChatId) || targetChatId,
      title: isGift ? `هدیه VIP به ${recipient.publicCode}` : spec.name,
      description: isGift
        ? `ارسال ${spec.vipDays} روز اشتراک VIP برای ${recipient.name || recipient.publicCode} (${recipient.publicCode})`
        : (spec.coins > 0 ? `خرید ${spec.coins} سکه${spec.vipDays ? ` + ${spec.vipDays} روز VIP` : ''}` : `فعال‌سازی ${spec.name}`),
      payload: JSON.stringify({ invoiceId }),
      provider_token: BALE_PROVIDER_TOKEN,
      currency: 'IRR',
      prices: [{ label: isGift ? `هدیه VIP (${recipient.publicCode})` : spec.name, amount: rialAmount }]
    };

    const response = await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendInvoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadObj)
    });
    const data = await response.json();
    if (!data.ok) {
      pendingInvoices.delete(invoiceId);
      return res.status(400).json({ ok: false, message: data.description || 'خطا در ارسال فاکتور بله.' });
    }

    res.json({ ok: true, invoiceId, recipientCode: recipient ? recipient.publicCode : '', sentToChat: true, message: 'فاکتور پرداخت به چت ربات ارسال شد!' });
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
      const inv = pendingInvoices.get(invoiceId);
      const applied = applyVerifiedPayment(invoiceId);

      if (inv && inv.kind === 'vip_gift' && String(inv.recipientUserId).startsWith('BALE_')) {
        const recChatId = String(inv.recipientUserId).replace('BALE_', '');
        await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: Number(recChatId) || recChatId,
            text: `🎁 ${inv.senderName || inv.senderCode} (${inv.senderCode}) برای شما ${inv.vipDays} روز اشتراک VIP هدیه فرستاد!`
          })
        });
      }

      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chat.id,
          text: applied
            ? (inv?.kind === 'vip_gift'
              ? `✅ هدیه VIP با موفقیت برای ${applied.recipientCode} فعال شد!`
              : '✅ پرداخت شما تأیید شد! سکه‌ها و اشتراک به حساب شما اضافه شدند.')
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
          reply_markup: { inline_keyboard: [[{ text: '🚀 ورود به بازی', web_app: { url: webAppUrl } }]] }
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

  socket.on('register_player', ({ userId, name }) => {
    const cleanName = String(name || '').trim().slice(0, 16);
    if (cleanName.length < 2) {
      return socket.emit('register_error', { msg: 'نام کاربری باید حداقل ۲ حرف باشد.' });
    }
    const nameKey = normalizeNameKey(cleanName);
    const key = normalizeUserId(userId || socket.id);
    const existing = playersDB.get(key);

    for (const [k, p] of playersDB.entries()) {
      if (k !== key && normalizeNameKey(p.name) === nameKey) {
        return socket.emit('register_error', { msg: 'این نام کاربری قبلاً انتخاب شده است!' });
      }
    }

    const p = getOrCreatePlayer(key, cleanName);
    if (existing?.name && normalizeNameKey(existing.name) !== nameKey) {
      usedNames.delete(normalizeNameKey(existing.name));
    }
    p.name = cleanName;
    usedNames.add(nameKey);
    saveDB();

    socket.userId = p.userId;
    onlineUsers.set(p.userId, socket);
    socket.emit('register_ok', serializeEconomy(p));
    socket.emit('my_elo_update', { elo: p.elo, wins: p.wins, losses: p.losses });
    broadcastPresence();
  });

  socket.on('auth', ({ userId, name }) => {
    const key = normalizeUserId(userId || socket.id);
    const p = getOrCreatePlayer(key);
    socket.userId = p.userId;
    onlineUsers.set(p.userId, socket);
    emitEconomy(socket, p);
    socket.emit('my_elo_update', { elo: p.elo, wins: p.wins, losses: p.losses });
    broadcastPresence();
  });

  socket.on('get_online_users', () => socket.emit('online_users', Array.from(onlineUsers.keys())));
  socket.on('get_leaderboard', () => socket.emit('leaderboard_data', getLeaderboardData()));

  socket.on('buy_avatar', ({ avatarId }) => {
    if (!socket.userId) return;
    const id = Number(avatarId);
    if (!Object.prototype.hasOwnProperty.call(AVATAR_PRICES, id)) return socket.emit('economy_error', { msg: 'آواتار نامعتبر است.' });
    const p = getOrCreatePlayer(socket.userId);
    if (p.ownedAvatars.includes(id) || AVATAR_PRICES[id] === 0) {
      if (!p.ownedAvatars.includes(id)) p.ownedAvatars.push(id);
      p.avatar = id; saveDB(); emitEconomy(socket, p);
      return socket.emit('economy_notice', { msg: 'آواتار فعال شد ✅' });
    }
    const price = AVATAR_PRICES[id];
    if (p.coins < price) return socket.emit('economy_error', { msg: `سکه کافی نیست! (${price} سکه لازم است)` });
    p.coins -= price; p.ownedAvatars.push(id); p.avatar = id; saveDB(); emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: 'آواتار خریداری و فعال شد 🎉' });
  });

  socket.on('rename_player', ({ name }) => {
    if (!socket.userId) return;
    const clean = String(name || '').trim().slice(0, 16);
    if (clean.length < 2) return socket.emit('economy_error', { msg: 'نام باید حداقل ۲ حرف باشد.' });
    const nameKey = normalizeNameKey(clean);
    for (const [k, pl] of playersDB.entries()) {
      if (k !== socket.userId && normalizeNameKey(pl.name) === nameKey) {
        return socket.emit('economy_error', { msg: 'این نام کاربری قبلاً انتخاب شده است!' });
      }
    }
    const p = getOrCreatePlayer(socket.userId);
    const cost = p.renameCount === 0 ? RENAME_FIRST_COST : RENAME_NEXT_COST;
    if (p.coins < cost) return socket.emit('economy_error', { msg: `سکه کافی نیست! (${cost} سکه لازم است)` });
    if (p.name) usedNames.delete(normalizeNameKey(p.name));
    p.coins -= cost; p.name = clean; p.renameCount += 1;
    usedNames.add(nameKey);
    saveDB(); emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: 'نام کاربری تغییر کرد ✅' });
  });

  socket.on('report_bot_win', ({ elo }) => {
    if (!socket.userId) return;
    const p = getOrCreatePlayer(socket.userId);
    const botElo = Number(elo) || 1275;
    addServerXp(p, botElo <= 950 ? 15 : botElo <= 1550 ? 25 : 35);
    saveDB(); emitEconomy(socket, p);
  });

  socket.on('referral_joined', ({ inviterId, newUserId }) => {
    const invKey = normalizeUserId(inviterId);
    const newKey = normalizeUserId(newUserId);
    if (!invKey || !newKey || invKey === newKey) return;
    const pairKey = `${invKey}:${newKey}`;
    if (rewardedReferrals.has(pairKey)) return;
    const inviter = playersDB.get(invKey);
    const invited = getOrCreatePlayer(newKey);
    if (!inviter || invited.referredBy) return;
    rewardedReferrals.add(pairKey);
    invited.referredBy = invKey;
    inviter.coins += REFERRAL_REWARD;
    invited.coins += REFERRAL_REWARD;
    saveDB();
    const inviterSock = onlineUsers.get(invKey);
    const invitedSock = onlineUsers.get(newKey);
    if (inviterSock) { emitEconomy(inviterSock, inviter); inviterSock.emit('referral_reward', { amount: REFERRAL_REWARD, from: invited.publicCode }); }
    if (invitedSock) { emitEconomy(invitedSock, invited); invitedSock.emit('referral_reward', { amount: REFERRAL_REWARD, from: inviter.publicCode }); }
  });

  socket.on('friend_request', ({ toUserId, from }) => {
    const target = onlineUsers.get(normalizeUserId(toUserId));
    if (target) target.emit('friend_request_received', { from });
  });

  socket.on('friend_accept', ({ toUserId, by }) => {
    const target = onlineUsers.get(normalizeUserId(toUserId));
    if (target) target.emit('friend_accepted', { friend: by });
  });

  socket.on('invite_friend_game', ({ toUserId, from, side }) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!me || me.coins < ONLINE_MATCH_COST) return socket.emit('invite_error', { msg: `برای بازی آنلاین ${ONLINE_MATCH_COST} سکه لازم است.` });
    const target = onlineUsers.get(normalizeUserId(toUserId));
    if (target && target.connected) target.emit('game_invite_received', { from, side: side || 'random' });
    else socket.emit('invite_error', { msg: 'این دوست الان آنلاین نیست.' });
  });

  function createMatchRoom(p1, p2, side, prefix) {
    const d1 = getOrCreatePlayer(p1.userId);
    const d2 = getOrCreatePlayer(p2.userId);
    d1.coins -= ONLINE_MATCH_COST; d2.coins -= ONLINE_MATCH_COST;
    saveDB();
    emitEconomy(p1, d1); emitEconomy(p2, d2);

    const [blueP, redP] = assignSides(p1, p2, side);
    const roomId = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    blueP.join(roomId); redP.join(roomId);
    socketToRoom.set(blueP.id, roomId); socketToRoom.set(redP.id, roomId);

    const bStats = getOrCreatePlayer(blueP.userId);
    const rStats = getOrCreatePlayer(redP.userId);

    const state = {
      turn: 0, winner: null, walls: [], botTakeover: false,
      players: [
        { id: blueP.id, userId: blueP.userId, publicCode: bStats.publicCode, name: bStats.name || 'Player', avatar: bStats.avatar, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: bStats.elo, isBot: false, isVip: isVipActive(bStats) },
        { id: redP.id, userId: redP.userId, publicCode: rStats.publicCode, name: rStats.name || 'Player', avatar: rStats.avatar, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: rStats.elo, isBot: false, isVip: isVipActive(rStats) }
      ]
    };
    rooms[roomId] = { id: roomId, finished: false, botTakeover: false, state };
    blueP.emit('match_found', { roomId, you: 0, state });
    redP.emit('match_found', { roomId, you: 1, state });
  }

  socket.on('accept_friend_game', ({ inviterId, side }) => {
    const p1 = onlineUsers.get(normalizeUserId(inviterId));
    const p2 = socket;
    if (!p1 || !p1.connected || !p1.userId || !p2.userId) return socket.emit('invite_error', { msg: 'دوستت آفلاین شده است.' });
    const d1 = getOrCreatePlayer(p1.userId); const d2 = getOrCreatePlayer(p2.userId);
    if (d1.coins < ONLINE_MATCH_COST || d2.coins < ONLINE_MATCH_COST) return socket.emit('invite_error', { msg: `هر دو بازیکن باید حداقل ${ONLINE_MATCH_COST} سکه داشته باشند.` });
    createMatchRoom(p1, p2, side, 'priv');
  });

  socket.on('find_match', ({ side = 'random' } = {}) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!me || me.coins < ONLINE_MATCH_COST) return socket.emit('match_error', { msg: `برای بازی آنلاین ${ONLINE_MATCH_COST} سکه لازم است.` });
    const tc = 'random';
    const queued = waitingPlayers[tc];
    if (queued && queued.id !== socket.id && queued.connected && queued.userId) {
      const qData = getOrCreatePlayer(queued.userId);
      if (qData.coins < ONLINE_MATCH_COST) { delete waitingPlayers[tc]; waitingPlayers[tc] = socket; return; }
      delete waitingPlayers[tc];
      createMatchRoom(queued, socket, side, 'room');
    } else {
      for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
      waitingPlayers[tc] = socket;
    }
  });

  socket.on('cancel_match', () => { for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k]; });
  socket.on('leave_match', ({ roomId }) => handlePlayerExitRoom(socket, roomId));

  socket.on('move', ({ roomId, r, c }) => {
    const room = rooms[roomId];
    if (!room || room.finished) return;
    const st = room.state;
    if (st.winner !== null) return;
    const p = st.players[st.turn];
    if (p.id !== socket.id || p.isBot) return;
    p.r = r; p.c = c;
    let rewardCoins = 0, winnerIsBot = false;
    if (p.r === p.goal) {
      st.winner = st.turn; room.finished = true;
      const res = updateEloRatings(st.winner, room);
      rewardCoins = res.rewardCoins; winnerIsBot = res.winnerIsBot;
    } else st.turn = 1 - st.turn;
    refreshRoomPlayersVip(room);
    io.to(roomId).emit('game_update', { ...st, rewardCoins, winnerIsBot });
    scheduleBotIfNeeded(roomId);
  });

  socket.on('place_wall', ({ roomId, r, c, o }) => {
    const room = rooms[roomId];
    if (!room || room.finished) return;
    const st = room.state;
    if (st.winner !== null) return;
    const p = st.players[st.turn];
    if (p.id !== socket.id || p.isBot || p.walls <= 0) return;
    if (!canPlaceWall(st, r, c, o)) return;
    st.walls.push({ r, c, o, by: st.turn });
    p.walls--; st.turn = 1 - st.turn;
    refreshRoomPlayersVip(room);
    io.to(roomId).emit('game_update', { ...st, rewardCoins: 0, winnerIsBot: false });
    scheduleBotIfNeeded(roomId);
  });

  socket.on('quick_chat', ({ roomId, msg, isEmoji }) => socket.to(roomId).emit('quick_chat', { msg, isEmoji }));
  socket.on('post_chat', ({ roomId, name, msg }) => socket.to(roomId).emit('post_chat', { name, msg }));

  function handlePlayerExitRoom(sock, explicitRoomId) {
    const rId = explicitRoomId || socketToRoom.get(sock.id);
    socketToRoom.delete(sock.id);
    if (!rId) return;
    const room = rooms[rId];
    if (!room || room.finished) return;
    const st = room.state;
    const leavingSlot = st.players.findIndex(p => p.id === sock.id);
    if (leavingSlot === -1) return;
    const remainingPlayer = st.players[1 - leavingSlot];
    if (!remainingPlayer || remainingPlayer.isBot) { room.finished = true; return; }
    st.players[leavingSlot].isBot = true;
    st.players[leavingSlot].isVip = false;
    st.players[leavingSlot].name = 'ربات متوسط 🤖';
    st.players[leavingSlot].avatar = 'bot';
    st.botTakeover = true; room.botTakeover = true;
    const remSock = onlineUsers.get(remainingPlayer.userId);
    if (remSock) {
      remSock.emit('opponent_left_bot_takeover', { message: 'حریف بازیو ترک کرد — ادامه بازی با ربات متوسط 🤖' });
      remSock.emit('game_update', { ...st, rewardCoins: 0, winnerIsBot: false });
    }
    scheduleBotIfNeeded(rId);
  }

  socket.on('disconnect', () => {
    for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
    handlePlayerExitRoom(socket);
    if (socket.userId && onlineUsers.get(socket.userId)?.id === socket.id) {
      onlineUsers.delete(socket.userId);
      broadcastPresence();
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Quoridor Pro running on port ${PORT}`));
