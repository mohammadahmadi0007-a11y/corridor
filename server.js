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
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.log');
const DB_FILE = path.join(DATA_DIR, 'players.json');
const DB_SCHEMA_VERSION = 4;

const ONLINE_MATCH_COST = 15;
const BASE_START_COINS = 100;
const REFERRAL_REWARD = 30;
const RENAME_FIRST_COST = 50;
const RENAME_NEXT_COST = 75;
const ONLINE_WIN_COINS = 35;

const ANNOUNCEMENT_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_CHAT_MSG_LEN = 30;
const MAX_DAILY_DM_PER_USER = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const SEASON_DURATION_MS = 30 * DAY_MS;

const PROFANITY_LIST = [
  'کیر', 'کوس', 'کسکش', 'جنده', 'بی ناموس', 'بیناموس', 'مادرجنده', 'حرومزاده', 'حرامزاده',
  'گاییدم', 'گاییدن', 'بگا', 'کون', 'کونی', 'ممه', 'سکس', 'سکسی', 'پورن', 'لاشی', 'دیوث',
  'پدرسگ', 'قرمساق', 'آشغال', 'عوضی', 'کثافت', 'حرومی', 'تخم سگ', 'خفه شو', 'گوه', 'عن',
  'fuck', 'shit', 'bitch', 'asshole', 'sex', 'porn', 'dick', 'pussy', 'slut', 'whore'
];

function containsProfanity(text) {
  const norm = String(text || '').toLowerCase().replace(/[\u200c\u200b\s._\-*]+/g, '');
  for (const w of PROFANITY_LIST) {
    const wn = w.toLowerCase().replace(/[\u200c\u200b\s._\-*]+/g, '');
    if (wn && norm.includes(wn)) return true;
  }
  return false;
}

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
  15: { coins: 0, amountToman: 20000, vipDays: 15, name: 'اشتراک VIP ۱۵ روزه' },
  30: { coins: 0, amountToman: 27000, vipDays: 30, name: 'اشتراک VIP ۳۰ روزه' },
  60: { coins: 0, amountToman: 37000, vipDays: 60, name: 'اشتراک VIP ۶۰ روزه' }
};

const waitingPlayers = {};
const rooms = {};
const socketToRoom = new Map();
const onlineUsers = new Map();
const playersDB = new Map();
const codeToUserId = new Map();
const usedNames = new Set();
const pendingNameLocks = new Set();
const pendingCodeLocks = new Set();
const rewardedReferrals = new Set();
const pendingInvoices = new Map();
const promoCodes = new Map();
const adminTokens = new Map();
const privateChats = new Map();
let maintenance = { enabled: false, message: 'بازی در حال بروزرسانی است؛ لطفاً کمی بعد تلاش کنید.' };
let announcements = [];

// تنظیمات مسابقه ماهانه تحت کنترل ادمین
let seasonConfig = {
  running: true,
  endsAt: Date.now() + SEASON_DURATION_MS,
  pausedRemainingMs: SEASON_DURATION_MS
};

function getSeasonRemainingMs() {
  if (!seasonConfig.running) return Math.max(0, Number(seasonConfig.pausedRemainingMs || 0));
  return Math.max(0, Number(seasonConfig.endsAt || 0) - Date.now());
}

function getSeasonPayload() {
  return {
    running: Boolean(seasonConfig.running),
    endsAt: seasonConfig.endsAt,
    remainingMs: getSeasonRemainingMs()
  };
}

function checkSeasonAutoReset() {
  if (!seasonConfig.running) return;
  if (Date.now() >= Number(seasonConfig.endsAt || 0)) {
    for (const p of playersDB.values()) {
      p.monthlyCups = 0;
      p.monthlyWins = 0;
      p.monthlyLosses = 0;
    }
    seasonConfig.endsAt = Date.now() + SEASON_DURATION_MS;
    saveDB();
    writeAudit('SEASON_AUTO_RESET', '30d cycle');
    io.emit('leaderboard_data_hint');
  }
}

function pruneAnnouncements() {
  const now = Date.now();
  const prevLen = announcements.length;
  announcements = announcements.filter(a => a && a.expiresAt > now);
  return announcements.length !== prevLen;
}

function pairKeyFor(uidA, uidB) {
  return [String(uidA), String(uidB)].sort().join('::');
}

function getOrCreateChatRecord(uidA, uidB) {
  const key = pairKeyFor(uidA, uidB);
  const now = Date.now();
  let rec = privateChats.get(key);
  if (!rec) {
    rec = { key, userA: String(uidA), userB: String(uidB), messages: [], counts: {}, resetAt: now + DAY_MS, ended: false };
    privateChats.set(key, rec);
  }
  if (rec.resetAt && now >= rec.resetAt) {
    rec.messages = []; rec.counts = {}; rec.resetAt = now + DAY_MS; rec.ended = false;
  }
  return rec;
}

function serializeChatFor(rec, viewerUid, peerUid) {
  const mySent = Number(rec.counts[viewerUid] || 0);
  const peerSent = Number(rec.counts[peerUid] || 0);
  return {
    peerId: peerUid, messages: rec.messages, mySent, peerSent,
    myRemaining: Math.max(0, MAX_DAILY_DM_PER_USER - mySent),
    peerRemaining: Math.max(0, MAX_DAILY_DM_PER_USER - peerSent),
    resetAt: rec.resetAt, ended: Boolean(rec.ended)
  };
}

function writeAudit(action, detail = '') {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_FILE, `${new Date().toISOString()} | ${action} | ${detail}\n`, 'utf8');
  } catch (_) {}
}

function isValidPublicCode(code) { return /^[A-Z]\d{5}$/.test(String(code || '').trim().toUpperCase()); }
function normalizeNameKey(name) { return String(name || '').replace(/\s+/g, ' ').trim().toLowerCase(); }

function isCodeTaken(code, excludeUserKey = '') {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return false;
  if (pendingCodeLocks.has(c)) return true;
  if (codeToUserId.has(c) && codeToUserId.get(c) !== excludeUserKey) return true;
  for (const [k, p] of playersDB.entries()) if (k !== excludeUserKey && p.publicCode === c) return true;
  return false;
}

function isNameTaken(nameKey, excludeUserKey = '') {
  if (!nameKey) return false;
  if (pendingNameLocks.has(nameKey)) return true;
  for (const [k, p] of playersDB.entries()) if (k !== excludeUserKey && normalizeNameKey(p.name) === nameKey) return true;
  return false;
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
    pruneAnnouncements();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = `${DB_FILE}.tmp`;
    const payload = {
      version: DB_SCHEMA_VERSION,
      players: Array.from(playersDB.entries()),
      referrals: Array.from(rewardedReferrals),
      promos: Array.from(promoCodes.entries()),
      maintenance,
      announcements,
      seasonConfig
    };
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (e) { console.error('[DB_SAVE_ERR]', e.message); }
}

function createBackupFile(tag = 'auto') {
  try {
    if (!fs.existsSync(DB_FILE)) return null;
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `players_${tag}_${stamp}.json`;
    fs.copyFileSync(DB_FILE, path.join(BACKUP_DIR, name));
    const files = fs.readdirSync(BACKUP_DIR).sort().reverse();
    for (const old of files.slice(30)) { try { fs.unlinkSync(path.join(BACKUP_DIR, old)); } catch (_) {} }
    return name;
  } catch (_) { return null; }
}

function rebuildIndexesFromRaw(raw) {
  playersDB.clear(); codeToUserId.clear(); usedNames.clear(); rewardedReferrals.clear(); promoCodes.clear();
  if (Array.isArray(raw.players)) {
    for (const [k, p] of raw.players) {
      p.banned = Boolean(p.banned);
      p.redeemedPromos = Array.isArray(p.redeemedPromos) ? p.redeemedPromos : [];
      p.totalCups = Number.isFinite(Number(p.totalCups)) ? Math.max(0, Math.floor(Number(p.totalCups))) : 0;
      p.monthlyCups = Number.isFinite(Number(p.monthlyCups)) ? Math.max(0, Math.floor(Number(p.monthlyCups))) : 0;
      p.monthlyWins = Number.isFinite(Number(p.monthlyWins)) ? Math.max(0, Math.floor(Number(p.monthlyWins))) : 0;
      p.monthlyLosses = Number.isFinite(Number(p.monthlyLosses)) ? Math.max(0, Math.floor(Number(p.monthlyLosses))) : 0;
      playersDB.set(k, p);
      if (p.publicCode) codeToUserId.set(p.publicCode, k);
      const nk = normalizeNameKey(p.name);
      if (nk) usedNames.add(nk);
    }
  }
  if (Array.isArray(raw.referrals)) for (const r of raw.referrals) rewardedReferrals.add(r);
  if (Array.isArray(raw.promos)) for (const [c, pr] of raw.promos) promoCodes.set(c, pr);
  if (raw.maintenance && typeof raw.maintenance === 'object') maintenance = { ...maintenance, ...raw.maintenance };
  if (Array.isArray(raw.announcements)) { announcements = raw.announcements; pruneAnnouncements(); }
  if (raw.seasonConfig && typeof raw.seasonConfig === 'object') {
    seasonConfig = {
      running: Boolean(raw.seasonConfig.running),
      endsAt: Number(raw.seasonConfig.endsAt || (Date.now() + SEASON_DURATION_MS)),
      pausedRemainingMs: Number(raw.seasonConfig.pausedRemainingMs || SEASON_DURATION_MS)
    };
  }
  checkSeasonAutoReset();
}

function loadDB() {
  try {
    if (!fs.existsSync(DB_FILE)) { saveDB(); return; }
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (raw.version !== DB_SCHEMA_VERSION) {
      try { fs.copyFileSync(DB_FILE, `${DB_FILE}.bak_v${raw.version || 0}_${Date.now()}`); } catch (_) {}
      saveDB(); return;
    }
    rebuildIndexesFromRaw(raw);
  } catch (e) { console.error('[DB_LOAD_ERR]', e.message); }
}
loadDB();
setInterval(() => createBackupFile('auto'), 6 * 60 * 60 * 1000);
setInterval(() => {
  checkSeasonAutoReset();
  if (pruneAnnouncements()) { saveDB(); io.emit('announcements_sync', announcements); }
}, 30 * 60 * 1000);

function isVipActive(p) { return Boolean(p && p.vipUntil && p.vipUntil > Date.now()); }
function getVipRemainingDays(p) { return isVipActive(p) ? Math.ceil((p.vipUntil - Date.now()) / 86400000) : 0; }
function getOrCreatePlayer(userId) { return playersDB.get(normalizeUserId(userId)) || null; }

function serializeEconomy(p) {
  return {
    userId: p.userId, publicCode: p.publicCode, name: p.name, avatar: p.avatar,
    ownedAvatars: p.ownedAvatars, coins: p.coins, isVip: isVipActive(p),
    vipDays: getVipRemainingDays(p), vipExpiresAt: isVipActive(p) ? Number(p.vipUntil) : 0,
    giftsReceived: (p.giftsReceived || []).slice(-10),
    renameCount: p.renameCount, elo: p.totalCups || 0, totalCups: p.totalCups || 0,
    monthlyCups: p.monthlyCups || 0, wins: p.wins, losses: p.losses,
    xp: p.xp, level: p.level, banned: Boolean(p.banned)
  };
}
function emitEconomy(socket, p) { if (socket && p) socket.emit('economy_sync', serializeEconomy(p)); }

function ensureNotBannedSocket(socket, p, eventTarget = 'economy_error') {
  if (!p || !p.banned) return true;
  const msg = 'حساب شما مسدود است.';
  socket.emit('account_banned', { msg, banned: true });
  socket.emit(eventTarget, { msg });
  try { socket.disconnect(true); } catch (_) {}
  return false;
}

function requireAdminAuth(req, res, next) {
  if (!ADMIN_PASSWORD) return res.status(503).json({ ok: false, message: 'ADMIN_PASSWORD تنظیم نشده است.' });
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const exp = adminTokens.get(token);
  if (!token || !exp || exp < Date.now()) return res.status(401).json({ ok: false, message: 'نشست نامعتبر است.' });
  next();
}

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ ok: false, message: 'ADMIN_PASSWORD تنظیم نشده است.' });
  const p = Buffer.from(String(req.body?.password || ''));
  const e = Buffer.from(ADMIN_PASSWORD);
  if (p.length !== e.length || !crypto.timingSafeEqual(p, e)) {
    writeAudit('ADMIN_LOGIN_FAIL', req.ip || '');
    return res.status(401).json({ ok: false, message: 'رمز عبور اشتباه است.' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  adminTokens.set(token, Date.now() + 12 * 3600 * 1000);
  writeAudit('ADMIN_LOGIN_OK', req.ip || '');
  res.json({ ok: true, token });
});

app.get('/api/admin/overview', requireAdminAuth, (req, res) => {
  pruneAnnouncements();
  checkSeasonAutoReset();
  const q = String(req.query.q || '').trim().toLowerCase();
  const filter = String(req.query.filter || 'all');
  const all = Array.from(playersDB.values());
  let totalCoins = 0, activeVip = 0, bannedCount = 0;
  for (const p of all) { totalCoins += Number(p.coins || 0); if (isVipActive(p)) activeVip++; if (p.banned) bannedCount++; }

  const list = all.filter(p => {
    const on = onlineUsers.has(p.userId);
    if (filter === 'online' && !on) return false;
    if (filter === 'vip' && !isVipActive(p)) return false;
    if (filter === 'banned' && !p.banned) return false;
    if (!q) return true;
    return String(p.name || '').toLowerCase().includes(q) || String(p.publicCode || '').toLowerCase().includes(q) || String(p.userId || '').toLowerCase().includes(q);
  }).sort((a, b) => (b.monthlyCups || 0) - (a.monthlyCups || 0) || (b.coins || 0) - (a.coins || 0)).slice(0, 250).map(p => ({ ...serializeEconomy(p), online: onlineUsers.has(p.userId) }));

  const activeRooms = Object.values(rooms).filter(r => !r.finished).map(r => ({
    id: r.id,
    players: r.state.players.map(pl => `${pl.name} (${pl.publicCode || 'BOT'})`),
    wallsCount: r.state.walls.length,
    botTakeover: Boolean(r.botTakeover)
  }));

  const dmList = Array.from(privateChats.values()).map(rec => {
    const [u1, u2] = rec.key.split('::');
    const p1 = playersDB.get(u1), p2 = playersDB.get(u2);
    return {
      key: rec.key, userA: u1, userB: u2,
      labelA: p1 ? `${p1.name} (${p1.publicCode})` : u1,
      labelB: p2 ? `${p2.name} (${p2.publicCode})` : u2,
      msgCount: rec.messages.length, messages: rec.messages.slice(-50),
      ended: Boolean(rec.ended), resetAt: rec.resetAt
    };
  });

  res.json({
    ok: true,
    stats: { totalPlayers: all.length, onlinePlayers: onlineUsers.size, activeRooms: activeRooms.length, activeVip, bannedCount, totalCoins },
    meta: { dbFile: DB_FILE, uptimeSec: process.uptime() },
    season: getSeasonPayload(),
    maintenance,
    players: list,
    promos: Array.from(promoCodes.values()),
    rooms: activeRooms,
    announcements,
    dms: dmList
  });
});

// کنترل کامل مسابقه ماهانه توسط ادمین
app.post('/api/admin/season', requireAdminAuth, (req, res) => {
  const { action, deltaDays, setDays } = req.body || {};
  if (action === 'pause') {
    if (seasonConfig.running) {
      seasonConfig.pausedRemainingMs = getSeasonRemainingMs();
      seasonConfig.running = false;
    }
    writeAudit('SEASON_PAUSE', `remMs=${seasonConfig.pausedRemainingMs}`);
  } else if (action === 'start') {
    if (!seasonConfig.running) {
      const rem = Math.max(60000, Number(seasonConfig.pausedRemainingMs || SEASON_DURATION_MS));
      seasonConfig.endsAt = Date.now() + rem;
      seasonConfig.running = true;
    }
    writeAudit('SEASON_START', `endsAt=${seasonConfig.endsAt}`);
  } else if (action === 'reset30') {
    for (const p of playersDB.values()) {
      p.monthlyCups = 0; p.monthlyWins = 0; p.monthlyLosses = 0;
    }
    seasonConfig.endsAt = Date.now() + SEASON_DURATION_MS;
    seasonConfig.pausedRemainingMs = SEASON_DURATION_MS;
    seasonConfig.running = true;
    writeAudit('SEASON_RESET_30D', 'manual');
  } else if (action === 'delta_days' && Number.isFinite(Number(deltaDays))) {
    const dMs = Number(deltaDays) * DAY_MS;
    if (seasonConfig.running) {
      seasonConfig.endsAt = Math.max(Date.now() + 3600000, Number(seasonConfig.endsAt || Date.now()) + dMs);
    } else {
      seasonConfig.pausedRemainingMs = Math.max(3600000, Number(seasonConfig.pausedRemainingMs || 0) + dMs);
    }
    writeAudit('SEASON_DELTA_DAYS', `delta=${deltaDays}`);
  } else if (action === 'set_days' && Number.isFinite(Number(setDays))) {
    const days = Math.max(1, Math.min(365, Number(setDays)));
    if (seasonConfig.running) seasonConfig.endsAt = Date.now() + days * DAY_MS;
    else seasonConfig.pausedRemainingMs = days * DAY_MS;
    writeAudit('SEASON_SET_DAYS', `days=${days}`);
  }
  saveDB();
  io.emit('season_sync', getSeasonPayload());
  res.json({ ok: true, season: getSeasonPayload() });
});

app.post('/api/admin/player/update', requireAdminAuth, (req, res) => {
  const { userId, coins, deltaCoins, addVipDays, setVipDays, banned, monthlyCups, deltaMonthlyCups, totalCups, deltaTotalCups } = req.body || {};
  const p = playersDB.get(String(userId || ''));
  if (!p) return res.status(404).json({ ok: false, message: 'کاربر یافت نشد.' });
  if (coins !== undefined && coins !== '' && Number.isFinite(Number(coins))) p.coins = Math.max(0, Math.floor(Number(coins)));
  if (deltaCoins !== undefined && deltaCoins !== '' && Number.isFinite(Number(deltaCoins))) p.coins = Math.max(0, Math.floor(p.coins + Number(deltaCoins)));

  if (monthlyCups !== undefined && monthlyCups !== '' && Number.isFinite(Number(monthlyCups))) p.monthlyCups = Math.max(0, Math.floor(Number(monthlyCups)));
  if (deltaMonthlyCups !== undefined && deltaMonthlyCups !== '' && Number.isFinite(Number(deltaMonthlyCups))) p.monthlyCups = Math.max(0, Math.floor((p.monthlyCups || 0) + Number(deltaMonthlyCups)));
  if (totalCups !== undefined && totalCups !== '' && Number.isFinite(Number(totalCups))) p.totalCups = Math.max(0, Math.floor(Number(totalCups)));
  if (deltaTotalCups !== undefined && deltaTotalCups !== '' && Number.isFinite(Number(deltaTotalCups))) p.totalCups = Math.max(0, Math.floor((p.totalCups || 0) + Number(deltaTotalCups)));

  if (setVipDays !== undefined && setVipDays !== '' && Number.isFinite(Number(setVipDays))) {
    const sd = Math.floor(Number(setVipDays));
    p.vipUntil = sd <= 0 ? 0 : Date.now() + sd * 86400000;
  } else if (addVipDays !== undefined && addVipDays !== '' && Number.isFinite(Number(addVipDays))) {
    const d = Number(addVipDays);
    if (d === 0) p.vipUntil = 0;
    else if (d > 0) p.vipUntil = Math.max(Date.now(), p.vipUntil || 0) + d * 86400000;
    else { const next = (p.vipUntil || 0) + d * 86400000; p.vipUntil = next <= Date.now() ? 0 : next; }
  }
  if (typeof banned === 'boolean') {
    p.banned = banned;
    if (banned) {
      for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.userId === p.userId) delete waitingPlayers[k];
      const s = onlineUsers.get(p.userId);
      if (s) {
        s.emit('account_banned', { msg: 'حساب شما مسدود شد.', banned: true });
        s.emit('economy_error', { msg: 'حساب شما مسدود شد.' });
        s.disconnect(true);
      }
    }
  }
  saveDB();
  writeAudit('PLAYER_UPDATE', `${p.userId} coins=${p.coins} mCups=${p.monthlyCups} tCups=${p.totalCups} vipDays=${getVipRemainingDays(p)} banned=${p.banned}`);
  const s = onlineUsers.get(p.userId); if (s && !p.banned) emitEconomy(s, p);
  res.json({ ok: true, player: serializeEconomy(p) });
});

app.delete('/api/admin/player/:userId', requireAdminAuth, (req, res) => {
  const key = decodeURIComponent(req.params.userId || '');
  const p = playersDB.get(key);
  if (!p) return res.status(404).json({ ok: false, message: 'کاربر یافت نشد.' });
  if (p.publicCode) codeToUserId.delete(p.publicCode);
  if (p.name) usedNames.delete(normalizeNameKey(p.name));
  playersDB.delete(key); saveDB();
  writeAudit('PLAYER_DELETE', key);
  const s = onlineUsers.get(key); if (s) { s.emit('require_registration'); s.userId = null; }
  res.json({ ok: true });
});

app.post('/api/admin/airdrop', requireAdminAuth, (req, res) => {
  pruneAnnouncements();
  const target = String(req.body?.target || 'all');
  const addCoins = Math.max(0, Math.floor(Number(req.body?.coins || 0)));
  const addVip = Math.floor(Number(req.body?.vipDays || 0));
  const msg = String(req.body?.message || '').trim();
  const bText = msg || `🎁 ایردراپ ویژه: ${addCoins ? `+${addCoins} سکه ` : ''}${addVip ? `+${addVip} روز VIP` : ''}`;
  const now = Date.now();
  const ann = { id: now, message: bText, createdAt: now, expiresAt: now + ANNOUNCEMENT_TTL_MS };
  announcements.unshift(ann);
  if (announcements.length > 30) announcements = announcements.slice(0, 30);

  let affected = 0;
  for (const p of playersDB.values()) {
    if (p.banned) continue;
    const isOn = onlineUsers.has(p.userId);
    if (target === 'online' && !isOn) continue;
    if (target === 'vip' && !isVipActive(p)) continue;
    if (addCoins > 0) p.coins += addCoins;
    if (addVip > 0) p.vipUntil = Math.max(Date.now(), p.vipUntil || 0) + addVip * 86400000;
    affected++;
    const s = onlineUsers.get(p.userId);
    if (s) { emitEconomy(s, p); s.emit('admin_broadcast', ann); s.emit('announcements_sync', announcements); }
  }
  saveDB();
  writeAudit('AIRDROP', `target=${target} affected=${affected} coins=${addCoins} vip=${addVip}`);
  res.json({ ok: true, affected, announcement: ann });
});

app.put('/api/admin/announcements/:id', requireAdminAuth, (req, res) => {
  const id = Number(req.params.id);
  const newMsg = String(req.body?.message || '').trim();
  if (!newMsg) return res.status(400).json({ ok: false, message: 'متن پیام نمی‌تواند خالی باشد.' });
  const ann = announcements.find(a => Number(a.id) === id);
  if (!ann) return res.status(404).json({ ok: false, message: 'اعلان یافت نشد.' });
  ann.message = newMsg.slice(0, 400);
  saveDB(); io.emit('announcements_sync', announcements); writeAudit('ANN_EDIT', `id=${id}`);
  res.json({ ok: true, announcement: ann });
});

app.delete('/api/admin/announcements/:id', requireAdminAuth, (req, res) => {
  const id = Number(req.params.id);
  announcements = announcements.filter(a => Number(a.id) !== id);
  saveDB(); io.emit('announcements_sync', announcements); writeAudit('ANN_DELETE', `id=${id}`);
  res.json({ ok: true });
});

app.delete('/api/admin/dm/:key', requireAdminAuth, (req, res) => {
  const key = decodeURIComponent(req.params.key || '');
  const rec = privateChats.get(key);
  if (!rec) return res.status(404).json({ ok: false, message: 'مکالمه یافت نشد.' });
  rec.messages = []; rec.ended = true;
  const [u1, u2] = key.split('::');
  const s1 = onlineUsers.get(u1), s2 = onlineUsers.get(u2);
  if (s1) { s1.emit('dm_state', serializeChatFor(rec, u1, u2)); s1.emit('dm_ended_notice', { peerId: u2, msg: 'این چت توسط مدیریت پاک و بسته شد.' }); }
  if (s2) { s2.emit('dm_state', serializeChatFor(rec, u2, u1)); s2.emit('dm_ended_notice', { peerId: u1, msg: 'این چت توسط مدیریت پاک و بسته شد.' }); }
  writeAudit('DM_CLEAR', key);
  res.json({ ok: true });
});

app.post('/api/admin/promo', requireAdminAuth, (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) return res.status(400).json({ ok: false, message: 'کد باید ۳ تا ۲۰ کاراکتر انگلیسی/عدد باشد.' });
  const hours = Number(req.body?.expiresHours || 0);
  const rec = {
    code, coins: Math.max(0, Math.floor(Number(req.body?.coins || 0))),
    vipDays: Math.max(0, Math.floor(Number(req.body?.vipDays || 0))),
    maxUses: Math.max(1, Math.floor(Number(req.body?.maxUses || 1))), usedCount: 0,
    expiresAt: hours > 0 ? Date.now() + hours * 3600000 : 0
  };
  promoCodes.set(code, rec); saveDB(); writeAudit('PROMO_CREATE', code);
  res.json({ ok: true, promo: rec });
});

app.delete('/api/admin/promo/:code', requireAdminAuth, (req, res) => {
  promoCodes.delete(decodeURIComponent(req.params.code || '').toUpperCase());
  saveDB(); writeAudit('PROMO_DELETE', req.params.code);
  res.json({ ok: true });
});

app.delete('/api/admin/room/:roomId', requireAdminAuth, (req, res) => {
  const id = decodeURIComponent(req.params.roomId || '');
  const rm = rooms[id];
  if (rm) { rm.finished = true; io.to(id).emit('match_error', { msg: 'اتاق توسط مدیریت بسته شد.' }); delete rooms[id]; }
  writeAudit('ROOM_CLOSE', id);
  res.json({ ok: true });
});

app.post('/api/admin/backup/create', requireAdminAuth, (req, res) => {
  const name = createBackupFile('manual'); writeAudit('BACKUP_MANUAL', name || 'err');
  res.json({ ok: Boolean(name), name });
});

app.get('/api/admin/backup/download', requireAdminAuth, (req, res) => {
  if (!fs.existsSync(DB_FILE)) return res.status(404).json({ ok: false });
  res.download(DB_FILE, `players_backup_${Date.now()}.json`);
});

app.get('/api/admin/backups', requireAdminAuth, (req, res) => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.json')).sort().reverse().map(name => {
    const st = fs.statSync(path.join(BACKUP_DIR, name));
    return { name, size: st.size, mtime: st.mtimeMs };
  });
  res.json({ ok: true, files });
});

app.post('/api/admin/backup/restore', requireAdminAuth, (req, res) => {
  const name = path.basename(String(req.body?.name || ''));
  const fp = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(fp)) return res.status(404).json({ ok: false, message: 'فایل بکاپ یافت نشد.' });
  const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
  if (!Array.isArray(raw.players)) return res.status(400).json({ ok: false, message: 'ساختار JSON معتبر نیست.' });
  createBackupFile('pre_restore'); rebuildIndexesFromRaw(raw); saveDB(); writeAudit('BACKUP_RESTORE', name);
  for (const [uid, s] of onlineUsers.entries()) { const p = playersDB.get(uid); if (p) emitEconomy(s, p); }
  res.json({ ok: true });
});

app.get('/api/admin/audit', requireAdminAuth, (req, res) => {
  if (!fs.existsSync(AUDIT_FILE)) return res.json({ ok: true, lines: [] });
  res.json({ ok: true, lines: fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').slice(-150).reverse() });
});

app.post('/api/admin/maintenance', requireAdminAuth, (req, res) => {
  maintenance = { enabled: Boolean(req.body?.enabled), message: String(req.body?.message || maintenance.message).slice(0, 200) };
  saveDB(); writeAudit('MAINTENANCE', JSON.stringify(maintenance));
  res.json({ ok: true, maintenance });
});

function refreshRoomPlayersVip(room) {
  if (!room || !room.state || !Array.isArray(room.state.players)) return;
  for (const pl of room.state.players) {
    if (pl.isBot || !pl.userId) { pl.isVip = false; continue; }
    pl.isVip = isVipActive(playersDB.get(pl.userId));
  }
}

function xpNeededFor(lvl) { return 100 + (lvl - 1) * 20; }

function addServerXp(p, amount) {
  if (!p || p.banned || p.level >= 500) return false;
  p.xp += amount;
  let leveled = false;
  while (p.level < 500 && p.xp >= xpNeededFor(p.level)) { p.xp -= xpNeededFor(p.level); p.level += 1; leveled = true; }
  return leveled;
}

function calcFairCupDelta(winnerCups, loserCups) {
  const wc = Number(winnerCups || 0), lc = Number(loserCups || 0);
  if (lc > wc) return 10;
  if (lc < wc) return 5;
  return 7;
}

function updateCupRatings(winnerSlot, room) {
  checkSeasonAutoReset();
  const winnerP = room.state.players[winnerSlot], loserP = room.state.players[1 - winnerSlot];
  if (winnerP.isBot) {
    if (!loserP.isBot && loserP.userId) {
      const l = playersDB.get(loserP.userId);
      if (l && !l.banned) {
        l.losses += 1; addServerXp(l, 5);
        const s = onlineUsers.get(loserP.userId);
        if (s) { emitEconomy(s, l); s.emit('my_elo_update', { elo: l.totalCups, totalCups: l.totalCups, monthlyCups: l.monthlyCups, wins: l.wins, losses: l.losses }); }
      }
    }
    saveDB(); return { rewardCoins: 0, cupDelta: 0, winnerIsBot: true };
  }
  const w = playersDB.get(winnerP.userId);
  if (!w || w.banned) return { rewardCoins: 0, cupDelta: 0, winnerIsBot: false };

  const winReward = ONLINE_WIN_COINS + (isVipActive(w) ? Math.round(ONLINE_WIN_COINS * 0.1) : 0);
  w.coins += winReward; w.wins += 1; addServerXp(w, 40);

  let cupDelta = 7;
  const seasonActive = Boolean(seasonConfig.running);
  if (!loserP.isBot && loserP.userId) {
    const l = playersDB.get(loserP.userId);
    if (l && !l.banned) {
      cupDelta = calcFairCupDelta(w.totalCups || 0, l.totalCups || 0);
      w.totalCups = (w.totalCups || 0) + cupDelta;
      l.totalCups = Math.max(0, (l.totalCups || 0) - cupDelta);
      l.losses += 1; addServerXp(l, 10);

      if (seasonActive && isVipActive(w)) { w.monthlyCups = (w.monthlyCups || 0) + cupDelta; w.monthlyWins = (w.monthlyWins || 0) + 1; }
      if (seasonActive && isVipActive(l)) { l.monthlyCups = Math.max(0, (l.monthlyCups || 0) - cupDelta); l.monthlyLosses = (l.monthlyLosses || 0) + 1; }

      const sl = onlineUsers.get(loserP.userId);
      if (sl) { emitEconomy(sl, l); sl.emit('my_elo_update', { elo: l.totalCups, totalCups: l.totalCups, monthlyCups: l.monthlyCups, wins: l.wins, losses: l.losses }); }
    }
  } else {
    w.totalCups = (w.totalCups || 0) + cupDelta;
    if (seasonActive && isVipActive(w)) { w.monthlyCups = (w.monthlyCups || 0) + cupDelta; w.monthlyWins = (w.monthlyWins || 0) + 1; }
  }

  const sw = onlineUsers.get(winnerP.userId);
  if (sw) { emitEconomy(sw, w); sw.emit('my_elo_update', { elo: w.totalCups, totalCups: w.totalCups, monthlyCups: w.monthlyCups, wins: w.wins, losses: w.losses }); }
  saveDB();
  return { rewardCoins: winReward, cupDelta, winnerIsBot: false };
}

function getLeaderboardData(viewerUserId) {
  checkSeasonAutoReset();
  const base = Array.from(playersDB.values()).filter(p => !p.banned && p.name && p.publicCode);
  const mapRow = (p, idx, isMonthly) => ({
    rank: idx + 1, userId: p.userId, publicCode: p.publicCode, name: p.name, avatar: p.avatar,
    isVip: isVipActive(p), vipExpiresAt: isVipActive(p) ? Number(p.vipUntil) : 0,
    cups: isMonthly ? (p.monthlyCups || 0) : (p.totalCups || 0),
    wins: isMonthly ? (p.monthlyWins || 0) : (p.wins || 0), losses: isMonthly ? (p.monthlyLosses || 0) : (p.losses || 0)
  });

  const monthlySorted = base.filter(p => isVipActive(p)).sort((a, b) => (b.monthlyCups || 0) - (a.monthlyCups || 0) || (b.monthlyWins || 0) - (a.monthlyWins || 0));
  const monthlyTop20 = monthlySorted.slice(0, 20).map((p, i) => mapRow(p, i, true));
  const myMonthly = viewerUserId ? (() => { const idx = monthlySorted.findIndex(p => p.userId === viewerUserId); return idx !== -1 ? mapRow(monthlySorted[idx], idx, true) : null; })() : null;

  const globalSorted = base.slice().sort((a, b) => (b.totalCups || 0) - (a.totalCups || 0) || (b.wins || 0) - (a.wins || 0));
  const globalTop20 = globalSorted.slice(0, 20).map((p, i) => mapRow(p, i, false));
  const myGlobal = viewerUserId ? (() => { const idx = globalSorted.findIndex(p => p.userId === viewerUserId); return idx !== -1 ? mapRow(globalSorted[idx], idx, false) : null; })() : null;

  return { season: getSeasonPayload(), monthly: { top: monthlyTop20, me: myMonthly }, global: { top: globalTop20, me: myGlobal } };
}

function wallBlocks(walls, r1, c1, r2, c2) {
  for (const w of walls) {
    if (w.o === 'h') { if (((r1 === w.r && r2 === w.r + 1) || (r2 === w.r && r1 === w.r + 1)) && (c1 === w.c || c1 === w.c + 1)) return true; }
    else { if (((c1 === w.c && c2 === w.c + 1) || (c2 === w.c && c1 === w.c + 1)) && (r1 === w.r || r1 === w.r + 1)) return true; }
  }
  return false;
}
function shortestDist(walls, sr, sc, goalRow) {
  const dist = Array.from({ length: 9 }, () => Array(9).fill(999)), q = [[sr, sc]]; dist[sr][sc] = 0;
  while (q.length) {
    const [r, c] = q.shift(); if (r === goalRow) return dist[r][c];
    for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 9 && nc >= 0 && nc < 9 && dist[nr][nc] === 999 && !wallBlocks(walls, r, c, nr, nc)) { dist[nr][nc] = dist[r][c] + 1; q.push([nr, nc]); }
    }
  }
  return 999;
}
function getValidMoves(st, pi) {
  const p = st.players[pi], opp = st.players[1 - pi], out = [];
  [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(([dr, dc]) => {
    const nr = p.r + dr, nc = p.c + dc;
    if (nr < 0 || nr > 8 || nc < 0 || nc > 8 || wallBlocks(st.walls, p.r, p.c, nr, nc)) return;
    if (nr === opp.r && nc === opp.c) { const jr = nr + dr, jc = nc + dc; if (jr >= 0 && jr <= 8 && jc >= 0 && jc <= 8 && !wallBlocks(st.walls, nr, nc, jr, jc)) out.push([jr, jc]); }
    else out.push([nr, nc]);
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
  return shortestDist(tw, st.players[0].r, st.players[0].c, 0) < 999 && shortestDist(tw, st.players[1].r, st.players[1].c, 8) < 999;
}
function runMidBotTurn(roomId) {
  const room = rooms[roomId]; if (!room || room.finished) return;
  const st = room.state; if (st.winner !== null) return;
  const bi = st.turn, botPlayer = st.players[bi]; if (!botPlayer || !botPlayer.isBot) return;
  const hi = 1 - bi, human = st.players[hi], moves = getValidMoves(st, bi);
  let placedWall = false;
  if (botPlayer.walls > 0 && Math.random() < 0.55) {
    const hCur = shortestDist(st.walls, human.r, human.c, human.goal), bCur = shortestDist(st.walls, botPlayer.r, botPlayer.c, botPlayer.goal);
    let best = null, bestScore = 0;
    for (let r = 0; r <= 7; r++) for (let c = 0; c <= 7; c++) for (const o of ['h', 'v']) {
      if (!canPlaceWall(st, r, c, o)) continue;
      const tw = [...st.walls, { r, c, o }];
      const score = (shortestDist(tw, human.r, human.c, human.goal) - hCur) - (shortestDist(tw, botPlayer.r, botPlayer.c, botPlayer.goal) - bCur) * 0.7;
      if (score > bestScore) { bestScore = score; best = { r, c, o }; }
    }
    if (best) { st.walls.push({ r: best.r, c: best.c, o: best.o, by: bi }); botPlayer.walls--; st.turn = 1 - bi; placedWall = true; }
  }
  if (!placedWall && moves.length) {
    moves.sort((a, z) => shortestDist(st.walls, a[0], a[1], botPlayer.goal) - shortestDist(st.walls, z[0], z[1], botPlayer.goal));
    botPlayer.r = moves[0][0]; botPlayer.c = moves[0][1];
    if (botPlayer.r === botPlayer.goal) { st.winner = bi; room.finished = true; updateCupRatings(bi, room); } else st.turn = 1 - bi;
  }
  refreshRoomPlayersVip(room);
  io.to(roomId).emit('game_update', { ...st, rewardCoins: 0, cupDelta: 0, winnerIsBot: st.winner === bi });
}
function scheduleBotIfNeeded(roomId) {
  const room = rooms[roomId]; if (!room || room.finished || !room.botTakeover || room.state.winner !== null) return;
  if (room.state.players[room.state.turn]?.isBot) setTimeout(() => runMidBotTurn(roomId), 550);
}
function broadcastPresence() { io.emit('online_users', Array.from(onlineUsers.keys())); }
function assignSides(p1, p2, s) { return s === 'blue' ? [p1, p2] : s === 'red' ? [p2, p1] : (Math.random() < 0.5 ? [p1, p2] : [p2, p1]); }

function tryApplyReferral(inviterRawId, newUserKey, isNew) {
  if (!isNew) return false;
  const invKey = normalizeUserId(inviterRawId);
  if (!invKey || !newUserKey || invKey === newUserKey) return false;
  const pair = `${invKey}:${newUserKey}`;
  if (rewardedReferrals.has(pair)) return false;
  const inviter = playersDB.get(invKey), invited = playersDB.get(newUserKey);
  if (!inviter || !invited || invited.referredBy || inviter.banned || invited.banned) return false;
  rewardedReferrals.add(pair); invited.referredBy = invKey;
  inviter.coins += REFERRAL_REWARD; invited.coins += REFERRAL_REWARD; saveDB();
  const s1 = onlineUsers.get(invKey), s2 = onlineUsers.get(newUserKey);
  if (s1) { emitEconomy(s1, inviter); s1.emit('referral_reward', { amount: REFERRAL_REWARD, from: invited.publicCode, role: 'inviter' }); }
  if (s2) { emitEconomy(s2, invited); s2.emit('referral_reward', { amount: REFERRAL_REWARD, from: inviter.publicCode, role: 'invited' }); }
  return true;
}

function applyVerifiedPayment(invoiceId) {
  const inv = pendingInvoices.get(invoiceId); if (!inv || inv.paid) return null;
  inv.paid = true;
  if (inv.kind === 'vip_gift') {
    const rec = playersDB.get(inv.recipientUserId); if (!rec) return null;
    rec.vipUntil = Math.max(Date.now(), rec.vipUntil || 0) + inv.vipDays * 86400000;
    const gr = { fromUserId: inv.userId, fromCode: inv.senderCode, fromName: inv.senderName || inv.senderCode, vipDays: inv.vipDays, at: Date.now() };
    rec.giftsReceived.push(gr); saveDB();
    const rs = onlineUsers.get(rec.userId); if (rs) { emitEconomy(rs, rec); rs.emit('vip_gift_received', gr); }
    const ss = onlineUsers.get(inv.userId), sp = playersDB.get(inv.userId); if (sp && ss) emitEconomy(ss, sp);
    return { gift: true };
  }
  const p = playersDB.get(inv.userId); if (!p) return null;
  const bonus = inv.kind === 'coins' && isVipActive(p) ? Math.round(inv.coins * 0.1) : 0;
  p.coins += inv.coins + bonus;
  if (inv.vipDays > 0) p.vipUntil = Math.max(Date.now(), p.vipUntil || 0) + inv.vipDays * 86400000;
  saveDB();
  const s = onlineUsers.get(inv.userId); if (s) { emitEconomy(s, p); s.emit('bale_payment_confirmed', { invoiceId, coins: inv.coins + bonus, vipDays: inv.vipDays, vipExpiresAt: isVipActive(p) ? Number(p.vipUntil) : 0, packName: inv.packName }); }
  return serializeEconomy(p);
}

app.get('/api/bale/config', (req, res) => res.json({ ok: true, botUsername: BALE_BOT_USERNAME, publicUrl: PUBLIC_URL, paymentConfigured: Boolean(BALE_BOT_TOKEN && BALE_PROVIDER_TOKEN), maintenance }));

app.post('/api/bale/create-invoice', async (req, res) => {
  try {
    const { userId, chatId, kind, packKey, recipientUserId } = req.body || {};
    if (!userId) return res.status(400).json({ ok: false, message: 'شناسه کاربر نامعتبر است.' });
    if (!BALE_BOT_TOKEN || !BALE_PROVIDER_TOKEN) return res.status(503).json({ ok: false, configured: false, message: 'پرداخت کیف پول بله فعال نیست.' });
    const sender = getOrCreatePlayer(userId);
    if (!sender) return res.status(404).json({ ok: false, message: 'ابتدا ثبت‌نام کنید.' });
    if (sender.banned) return res.status(403).json({ ok: false, message: 'حساب شما مسدود است.' });
    const isGift = kind === 'vip_gift';
    const recipient = isGift ? playersDB.get(normalizeUserId(recipientUserId)) : null;
    if (isGift && !recipient) return res.status(404).json({ ok: false, message: 'کاربر مقصد پیدا نشد.' });
    const spec = (kind === 'vip' || isGift) ? VIP_PLANS[String(packKey || '30')] : COIN_PACKS[Number(packKey)];
    if (!spec) return res.status(400).json({ ok: false, message: 'بسته نامعتبر است.' });
    const targetChatId = chatId || (String(userId).startsWith('BALE_') ? String(userId).replace('BALE_', '') : '');
    if (!targetChatId) return res.status(400).json({ ok: false, message: 'بازی را از داخل ربات بله باز کنید.' });
    const invoiceId = crypto.randomBytes(12).toString('hex');
    pendingInvoices.set(invoiceId, { invoiceId, userId: sender.userId, senderCode: sender.publicCode, senderName: sender.name || sender.publicCode, recipientUserId: recipient ? recipient.userId : '', recipientCode: recipient ? recipient.publicCode : '', kind: isGift ? 'vip_gift' : (kind === 'vip' ? 'vip' : 'coins'), coins: isGift ? 0 : spec.coins, vipDays: spec.vipDays, packName: isGift ? `هدیه ${spec.name} به ${recipient.publicCode}` : spec.name, paid: false, createdAt: Date.now() });
    const response = await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendInvoice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: Number(targetChatId) || targetChatId, title: isGift ? `هدیه VIP به ${recipient.publicCode}` : spec.name, description: isGift ? `ارسال ${spec.vipDays} روز VIP برای ${recipient.publicCode}` : (spec.coins > 0 ? `خرید ${spec.coins} سکه` : `فعال‌سازی ${spec.name}`), payload: JSON.stringify({ invoiceId }), provider_token: BALE_PROVIDER_TOKEN, currency: 'IRR', prices: [{ label: isGift ? `هدیه VIP (${recipient.publicCode})` : spec.name, amount: Math.round(spec.amountToman * 10) }] })
    });
    const data = await response.json();
    if (!data.ok) { pendingInvoices.delete(invoiceId); return res.status(400).json({ ok: false, message: data.description || 'خطا در ارسال فاکتور.' }); }
    res.json({ ok: true, invoiceId, sentToChat: true, message: 'فاکتور پرداخت به چت ربات ارسال شد!' });
  } catch (err) { res.status(500).json({ ok: false, message: 'خطای ارتباط با سرور بله.' }); }
});

app.post('/api/bale/webhook', async (req, res) => {
  try {
    const update = req.body || {};
    if (update.pre_checkout_query && BALE_BOT_TOKEN) {
      let ok = false;
      try { const parsed = JSON.parse(update.pre_checkout_query.invoice_payload || '{}'); ok = Boolean(pendingInvoices.get(parsed.invoiceId) && !pendingInvoices.get(parsed.invoiceId).paid); } catch (_) {}
      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/answerPreCheckoutQuery`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pre_checkout_query_id: update.pre_checkout_query.id, ok }) });
      return res.json({ ok: true });
    }
    const msg = update.message;
    if (msg && msg.successful_payment && BALE_BOT_TOKEN) {
      let invoiceId = '';
      try { invoiceId = JSON.parse(msg.successful_payment.invoice_payload || '{}').invoiceId || ''; } catch (_) {}
      const applied = applyVerifiedPayment(invoiceId);
      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: msg.chat.id, text: applied ? '✅ پرداخت تأیید شد.' : '⚠️ پرداخت دریافت شد.' }) });
      return res.json({ ok: true });
    }
    if (msg && typeof msg.text === 'string' && msg.text.startsWith('/start') && BALE_BOT_TOKEN) {
      const parts = msg.text.trim().split(/\s+/);
      const webAppUrl = `${PUBLIC_URL}/${parts[1] ? `?ref=${encodeURIComponent(parts[1])}` : ''}`;
      await fetch(`https://tapi.bale.ai/bot${BALE_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: msg.chat.id, text: '🎮 به Quoridor Pro خوش آمدی!', reply_markup: { inline_keyboard: [[{ text: '🚀 ورود به بازی', web_app: { url: webAppUrl } }]] } }) });
    }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ ok: false }); }
});

io.on('connection', (socket) => {
  socket.userId = null;

  socket.on('register_player', ({ userId, name, publicCode, inviterId }) => {
    const cleanName = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16);
    const cleanCode = String(publicCode || '').trim().toUpperCase();
    const key = normalizeUserId(userId || socket.id);
    if (cleanName.length < 2) return socket.emit('register_error', { msg: 'نام کاربری باید حداقل ۲ حرف باشد.' });
    if (!isValidPublicCode(cleanCode)) return socket.emit('register_error', { msg: 'شناسه باید یک حرف بزرگ انگلیسی و ۵ رقم باشد (مثلاً A12345).' });
    const existing = playersDB.get(key);
    if (existing?.banned) {
      socket.emit('account_banned', { msg: 'حساب شما مسدود است.', banned: true });
      socket.emit('register_error', { msg: 'حساب شما مسدود است.' });
      try { socket.disconnect(true); } catch (_) {}
      return;
    }
    if (existing && existing.publicCode && existing.publicCode !== cleanCode) return socket.emit('register_error', { msg: `شناسه شما (${existing.publicCode}) ثابت است.` });
    const nameKey = normalizeNameKey(cleanName);
    if (isNameTaken(nameKey, key)) return socket.emit('register_error', { msg: 'این نام کاربری قبلاً انتخاب شده است!' });
    if (isCodeTaken(cleanCode, key)) return socket.emit('register_error', { msg: 'این شناسه کاربری قبلاً ثبت شده است!' });
    pendingNameLocks.add(nameKey); pendingCodeLocks.add(cleanCode);
    try {
      pruneAnnouncements();
      if (!existing) {
        const rec = { userId: key, publicCode: cleanCode, name: cleanName, avatar: 0, ownedAvatars: [0, 10], coins: BASE_START_COINS, vipUntil: 0, giftsReceived: [], redeemedPromos: [], renameCount: 0, referredBy: null, elo: 0, totalCups: 0, monthlyCups: 0, monthlyWins: 0, monthlyLosses: 0, wins: 0, losses: 0, xp: 0, level: 1, banned: false };
        playersDB.set(key, rec); codeToUserId.set(cleanCode, key); usedNames.add(nameKey); saveDB();
        socket.userId = key; onlineUsers.set(key, socket);
        if (inviterId) tryApplyReferral(inviterId, key, true);
        const updated = playersDB.get(key);
        socket.emit('register_ok', serializeEconomy(updated));
        socket.emit('my_elo_update', { elo: updated.totalCups, totalCups: updated.totalCups, monthlyCups: updated.monthlyCups, wins: updated.wins, losses: updated.losses });
        if (maintenance.enabled) socket.emit('maintenance_mode', maintenance);
        socket.emit('announcements_sync', announcements);
        socket.emit('season_sync', getSeasonPayload());
        broadcastPresence();
      } else {
        if (existing.name && normalizeNameKey(existing.name) !== nameKey) usedNames.delete(normalizeNameKey(existing.name));
        existing.name = cleanName;
        if (!existing.publicCode) { existing.publicCode = cleanCode; codeToUserId.set(cleanCode, key); }
        usedNames.add(nameKey); saveDB();
        socket.userId = key; onlineUsers.set(key, socket);
        socket.emit('register_ok', serializeEconomy(existing));
        socket.emit('my_elo_update', { elo: existing.totalCups, totalCups: existing.totalCups, monthlyCups: existing.monthlyCups, wins: existing.wins, losses: existing.losses });
        if (maintenance.enabled) socket.emit('maintenance_mode', maintenance);
        socket.emit('announcements_sync', announcements);
        socket.emit('season_sync', getSeasonPayload());
        broadcastPresence();
      }
    } finally { pendingNameLocks.delete(nameKey); pendingCodeLocks.delete(cleanCode); }
  });

  socket.on('auth', ({ userId }) => {
    const key = normalizeUserId(userId || socket.id);
    const p = playersDB.get(key);
    if (!p || !p.publicCode || !p.name) return socket.emit('require_registration');
    if (!ensureNotBannedSocket(socket, p)) return;
    pruneAnnouncements(); checkSeasonAutoReset();
    socket.userId = p.userId; onlineUsers.set(p.userId, socket);
    emitEconomy(socket, p);
    socket.emit('announcements_sync', announcements);
    socket.emit('season_sync', getSeasonPayload());
    socket.emit('my_elo_update', { elo: p.totalCups || 0, totalCups: p.totalCups || 0, monthlyCups: p.monthlyCups || 0, wins: p.wins, losses: p.losses });
    if (maintenance.enabled) socket.emit('maintenance_mode', maintenance);
    broadcastPresence();
  });

  socket.on('get_announcements', () => { pruneAnnouncements(); socket.emit('announcements_sync', announcements); });

  socket.on('dm_open', ({ peerId }) => {
    if (!socket.userId) return;
    const me = getOrCreatePlayer(socket.userId);
    if (!ensureNotBannedSocket(socket, me)) return;
    const peerKey = normalizeUserId(peerId);
    if (!peerKey || peerKey === socket.userId) return;
    socket.emit('dm_state', serializeChatFor(getOrCreateChatRecord(socket.userId, peerKey), socket.userId, peerKey));
  });

  socket.on('dm_send', ({ peerId, msg }) => {
    if (!socket.userId) return;
    const me = getOrCreatePlayer(socket.userId);
    if (!ensureNotBannedSocket(socket, me)) return;
    if (!isVipActive(me)) return socket.emit('dm_error', { msg: 'برای چت خصوصی با دوستان باید اشتراک VIP فعال داشته باشید.' });
    const peerKey = normalizeUserId(peerId);
    if (!peerKey || peerKey === socket.userId) return;
    const clean = String(msg || '').replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return socket.emit('dm_error', { msg: 'متن پیام خالی است.' });
    if (clean.length > MAX_CHAT_MSG_LEN) return socket.emit('dm_error', { msg: `حداکثر طول پیام ${MAX_CHAT_MSG_LEN} کاراکتر است.` });
    if (containsProfanity(clean)) return socket.emit('dm_error', { msg: 'پیام شما حاوی کلمات نامناسب است و ارسال نشد.' });
    const rec = getOrCreateChatRecord(socket.userId, peerKey);
    const mySent = Number(rec.counts[socket.userId] || 0);
    if (mySent >= MAX_DAILY_DM_PER_USER) {
      rec.messages = []; rec.ended = true;
      socket.emit('dm_state', serializeChatFor(rec, socket.userId, peerKey));
      return socket.emit('dm_error', { msg: 'سقف ۲۰ پیام روزانه شما تکمیل شد. چت برای امروز بسته شد.' });
    }
    rec.ended = false; rec.counts[socket.userId] = mySent + 1;
    rec.messages.push({ from: socket.userId, fromName: me.name || me.publicCode, text: clean, at: Date.now() });
    if (rec.counts[socket.userId] >= MAX_DAILY_DM_PER_USER && Number(rec.counts[peerKey] || 0) >= MAX_DAILY_DM_PER_USER) { rec.messages = []; rec.ended = true; }
    socket.emit('dm_state', serializeChatFor(rec, socket.userId, peerKey));
    const peerSock = onlineUsers.get(peerKey);
    if (peerSock) { peerSock.emit('dm_state', serializeChatFor(rec, peerKey, socket.userId)); peerSock.emit('dm_incoming', { fromId: socket.userId, fromName: me.name || me.publicCode, text: clean }); }
  });

  socket.on('dm_end', ({ peerId }) => {
    if (!socket.userId) return;
    const peerKey = normalizeUserId(peerId);
    if (!peerKey) return;
    const rec = getOrCreateChatRecord(socket.userId, peerKey);
    rec.messages = []; rec.ended = true;
    socket.emit('dm_state', serializeChatFor(rec, socket.userId, peerKey));
    socket.emit('dm_ended_notice', { peerId: peerKey, msg: 'چت پایان یافت و تمام پیام‌ها پاک شدند.' });
    const peerSock = onlineUsers.get(peerKey);
    if (peerSock) { peerSock.emit('dm_state', serializeChatFor(rec, peerKey, socket.userId)); peerSock.emit('dm_ended_notice', { peerId: socket.userId, msg: 'طرف مقابل چت را پایان داد و تمام پیام‌ها پاک شدند.' }); }
  });

  socket.on('redeem_promo', ({ code }) => {
    if (!socket.userId) return;
    const p = getOrCreatePlayer(socket.userId);
    if (!ensureNotBannedSocket(socket, p)) return;
    const clean = String(code || '').trim().toUpperCase();
    if (!clean) return socket.emit('economy_error', { msg: 'لطفاً کد هدیه را وارد کنید.' });
    const pr = promoCodes.get(clean);
    if (!pr) return socket.emit('economy_error', { msg: 'کد هدیه معتبر نیست.' });
    if (pr.expiresAt && pr.expiresAt < Date.now()) return socket.emit('economy_error', { msg: 'مهلت این کد هدیه تمام شده است.' });
    if (pr.usedCount >= pr.maxUses) return socket.emit('economy_error', { msg: 'ظرفیت استفاده از این کد تکمیل شده است.' });
    p.redeemedPromos = Array.isArray(p.redeemedPromos) ? p.redeemedPromos : [];
    if (p.redeemedPromos.includes(clean)) return socket.emit('economy_error', { msg: 'شما قبلاً از این کد استفاده کرده‌اید.' });
    pr.usedCount += 1; p.redeemedPromos.push(clean);
    if (pr.coins > 0) p.coins += pr.coins;
    if (pr.vipDays > 0) p.vipUntil = Math.max(Date.now(), p.vipUntil || 0) + pr.vipDays * 86400000;
    saveDB(); emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: `✅ کد ${clean} فعال شد! ${pr.coins ? `+${pr.coins} سکه ` : ''}${pr.vipDays ? `+${pr.vipDays} روز VIP` : ''}` });
  });

  socket.on('get_online_users', () => socket.emit('online_users', Array.from(onlineUsers.keys())));
  socket.on('get_leaderboard', () => socket.emit('leaderboard_data', getLeaderboardData(socket.userId)));

  socket.on('buy_avatar', ({ avatarId }) => {
    if (!socket.userId) return;
    const id = Number(avatarId);
    if (!Object.prototype.hasOwnProperty.call(AVATAR_PRICES, id)) return socket.emit('economy_error', { msg: 'آواتار نامعتبر است.' });
    const p = getOrCreatePlayer(socket.userId);
    if (!ensureNotBannedSocket(socket, p)) return;
    if (p.ownedAvatars.includes(id) || AVATAR_PRICES[id] === 0) {
      if (!p.ownedAvatars.includes(id)) p.ownedAvatars.push(id);
      p.avatar = id; saveDB(); emitEconomy(socket, p); return socket.emit('economy_notice', { msg: 'آواتار فعال شد ✅' });
    }
    const price = AVATAR_PRICES[id];
    if (p.coins < price) return socket.emit('economy_error', { msg: `سکه کافی نیست! (${price} سکه لازم است)` });
    p.coins -= price; p.ownedAvatars.push(id); p.avatar = id; saveDB(); emitEconomy(socket, p);
    socket.emit('economy_notice', { msg: 'آواتار خریداری و فعال شد 🎉' });
  });

  socket.on('rename_player', ({ name }) => {
    if (!socket.userId) return;
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 16);
    if (clean.length < 2) return socket.emit('economy_error', { msg: 'نام باید حداقل ۲ حرف باشد.' });
    const nameKey = normalizeNameKey(clean);
    if (isNameTaken(nameKey, socket.userId)) return socket.emit('economy_error', { msg: 'این نام کاربری قبلاً انتخاب شده است!' });
    pendingNameLocks.add(nameKey);
    try {
      const p = getOrCreatePlayer(socket.userId);
      if (!ensureNotBannedSocket(socket, p)) return;
      const cost = p.renameCount === 0 ? RENAME_FIRST_COST : RENAME_NEXT_COST;
      if (p.coins < cost) return socket.emit('economy_error', { msg: `سکه کافی نیست! (${cost} سکه لازم است)` });
      if (p.name) usedNames.delete(normalizeNameKey(p.name));
      p.coins -= cost; p.name = clean; p.renameCount += 1; usedNames.add(nameKey); saveDB(); emitEconomy(socket, p);
      socket.emit('economy_notice', { msg: 'نام کاربری تغییر کرد ✅' });
    } finally { pendingNameLocks.delete(nameKey); }
  });

  socket.on('report_bot_win', ({ elo }) => {
    if (!socket.userId) return;
    const p = getOrCreatePlayer(socket.userId);
    if (!ensureNotBannedSocket(socket, p)) return;
    const botElo = Number(elo) || 1275;
    addServerXp(p, botElo <= 950 ? 15 : botElo <= 1550 ? 25 : 35);
    saveDB(); emitEconomy(socket, p);
  });

  socket.on('referral_joined', () => {});
  socket.on('friend_request', ({ toUserId, from }) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!ensureNotBannedSocket(socket, me)) return;
    const t = onlineUsers.get(normalizeUserId(toUserId)); if (t) t.emit('friend_request_received', { from });
  });
  socket.on('friend_accept', ({ toUserId, by }) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!ensureNotBannedSocket(socket, me)) return;
    const t = onlineUsers.get(normalizeUserId(toUserId)); if (t) t.emit('friend_accepted', { friend: by });
  });
  socket.on('invite_friend_game', ({ toUserId, from, side }) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!ensureNotBannedSocket(socket, me, 'invite_error')) return;
    if (!me || me.coins < ONLINE_MATCH_COST) return socket.emit('invite_error', { msg: `برای بازی آنلاین ${ONLINE_MATCH_COST} سکه لازم است.` });
    const t = onlineUsers.get(normalizeUserId(toUserId));
    if (t && t.connected) t.emit('game_invite_received', { from, side: side || 'random' });
    else socket.emit('invite_error', { msg: 'این دوست الان آنلاین نیست.' });
  });

  function createMatchRoom(p1, p2, side, prefix) {
    const d1 = getOrCreatePlayer(p1.userId), d2 = getOrCreatePlayer(p2.userId);
    if (!d1 || !d2 || d1.banned || d2.banned) return;
    d1.coins -= ONLINE_MATCH_COST; d2.coins -= ONLINE_MATCH_COST; saveDB();
    emitEconomy(p1, d1); emitEconomy(p2, d2);
    const [blueP, redP] = assignSides(p1, p2, side);
    const roomId = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    blueP.join(roomId); redP.join(roomId);
    socketToRoom.set(blueP.id, roomId); socketToRoom.set(redP.id, roomId);
    const bStats = getOrCreatePlayer(blueP.userId), rStats = getOrCreatePlayer(redP.userId);
    const state = {
      turn: 0, winner: null, walls: [], botTakeover: false,
      players: [
        { id: blueP.id, userId: blueP.userId, publicCode: bStats.publicCode, name: bStats.name || 'Player', avatar: bStats.avatar, r: 8, c: 4, walls: 10, goal: 0, color: 'blue', elo: bStats.totalCups || 0, isBot: false, isVip: isVipActive(bStats) },
        { id: redP.id, userId: redP.userId, publicCode: rStats.publicCode, name: rStats.name || 'Player', avatar: rStats.avatar, r: 0, c: 4, walls: 10, goal: 8, color: 'red', elo: rStats.totalCups || 0, isBot: false, isVip: isVipActive(rStats) }
      ]
    };
    rooms[roomId] = { id: roomId, finished: false, botTakeover: false, state };
    blueP.emit('match_found', { roomId, you: 0, state });
    redP.emit('match_found', { roomId, you: 1, state });
  }

  socket.on('accept_friend_game', ({ inviterId, side }) => {
    const p1 = onlineUsers.get(normalizeUserId(inviterId)), p2 = socket;
    if (!p1 || !p1.connected || !p1.userId || !p2.userId) return socket.emit('invite_error', { msg: 'دوستت آفلاین شده است.' });
    const d1 = getOrCreatePlayer(p1.userId), d2 = getOrCreatePlayer(p2.userId);
    if (!ensureNotBannedSocket(p2, d2, 'invite_error')) return;
    if (d1?.banned) return socket.emit('invite_error', { msg: 'حساب دعوت‌کننده مسدود است.' });
    if (!d1 || !d2 || d1.coins < ONLINE_MATCH_COST || d2.coins < ONLINE_MATCH_COST) return socket.emit('invite_error', { msg: `هر دو بازیکن باید حداقل ${ONLINE_MATCH_COST} سکه داشته باشند.` });
    createMatchRoom(p1, p2, side, 'priv');
  });

  socket.on('find_match', ({ side = 'random' } = {}) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!ensureNotBannedSocket(socket, me, 'match_error')) return;
    if (!me || me.coins < ONLINE_MATCH_COST) return socket.emit('match_error', { msg: `برای بازی آنلاین ${ONLINE_MATCH_COST} سکه لازم است.` });
    const tc = 'random', queued = waitingPlayers[tc];
    if (queued && queued.id !== socket.id && queued.connected && queued.userId) {
      const qData = getOrCreatePlayer(queued.userId);
      if (!qData || qData.banned) { delete waitingPlayers[tc]; waitingPlayers[tc] = socket; return; }
      if (qData.coins < ONLINE_MATCH_COST) { delete waitingPlayers[tc]; waitingPlayers[tc] = socket; return; }
      delete waitingPlayers[tc]; createMatchRoom(queued, socket, side, 'room');
    } else {
      for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
      waitingPlayers[tc] = socket;
    }
  });

  socket.on('cancel_match', () => { for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k]; });
  socket.on('leave_match', ({ roomId }) => handlePlayerExitRoom(socket, roomId));

  socket.on('move', ({ roomId, r, c }) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!ensureNotBannedSocket(socket, me, 'match_error')) return;
    const room = rooms[roomId]; if (!room || room.finished) return;
    const st = room.state; if (st.winner !== null) return;
    const p = st.players[st.turn]; if (p.id !== socket.id || p.isBot) return;
    p.r = r; p.c = c;
    let rewardCoins = 0, cupDelta = 0, winnerIsBot = false;
    if (p.r === p.goal) { st.winner = st.turn; room.finished = true; const res = updateCupRatings(st.winner, room); rewardCoins = res.rewardCoins; cupDelta = res.cupDelta; winnerIsBot = res.winnerIsBot; }
    else st.turn = 1 - st.turn;
    refreshRoomPlayersVip(room);
    io.to(roomId).emit('game_update', { ...st, rewardCoins, cupDelta, winnerIsBot });
    scheduleBotIfNeeded(roomId);
  });

  socket.on('place_wall', ({ roomId, r, c, o }) => {
    const me = socket.userId ? getOrCreatePlayer(socket.userId) : null;
    if (!ensureNotBannedSocket(socket, me, 'match_error')) return;
    const room = rooms[roomId]; if (!room || room.finished) return;
    const st = room.state; if (st.winner !== null) return;
    const p = st.players[st.turn]; if (p.id !== socket.id || p.isBot || p.walls <= 0 || !canPlaceWall(st, r, c, o)) return;
    st.walls.push({ r, c, o, by: st.turn }); p.walls--; st.turn = 1 - st.turn;
    refreshRoomPlayersVip(room);
    io.to(roomId).emit('game_update', { ...st, rewardCoins: 0, cupDelta: 0, winnerIsBot: false });
    scheduleBotIfNeeded(roomId);
  });

  socket.on('quick_chat', ({ roomId, msg, isEmoji }) => socket.to(roomId).emit('quick_chat', { msg, isEmoji }));
  socket.on('post_chat', ({ roomId, name, msg }) => socket.to(roomId).emit('post_chat', { name, msg }));

  function handlePlayerExitRoom(sock, explicitRoomId) {
    const rId = explicitRoomId || socketToRoom.get(sock.id);
    socketToRoom.delete(sock.id); if (!rId) return;
    const room = rooms[rId]; if (!room || room.finished) return;
    const st = room.state, leavingSlot = st.players.findIndex(p => p.id === sock.id);
    if (leavingSlot === -1) return;
    const remainingPlayer = st.players[1 - leavingSlot];
    if (!remainingPlayer || remainingPlayer.isBot) { room.finished = true; return; }
    st.players[leavingSlot].isBot = true; st.players[leavingSlot].isVip = false; st.players[leavingSlot].name = 'ربات متوسط 🤖'; st.players[leavingSlot].avatar = 'bot';
    st.botTakeover = true; room.botTakeover = true; refreshRoomPlayersVip(room);
    const remSock = onlineUsers.get(remainingPlayer.userId);
    if (remSock) { remSock.emit('opponent_left_bot_takeover', { message: 'حریف بازیو ترک کرد — ادامه بازی با ربات متوسط 🤖' }); remSock.emit('game_update', { ...st, rewardCoins: 0, cupDelta: 0, winnerIsBot: false }); }
    scheduleBotIfNeeded(rId);
  }

  socket.on('disconnect', () => {
    for (const k of Object.keys(waitingPlayers)) if (waitingPlayers[k]?.id === socket.id) delete waitingPlayers[k];
    handlePlayerExitRoom(socket);
    if (socket.userId && onlineUsers.get(socket.userId)?.id === socket.id) { onlineUsers.delete(socket.userId); broadcastPresence(); }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Quoridor Pro v4 + Admin Season Control running on port ${PORT}`));
