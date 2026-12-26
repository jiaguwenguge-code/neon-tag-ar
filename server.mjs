import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { Timestamp, getFirestore as getAdminFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, 'dist');

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const GOOGLE_AVATAR_RE = /^https:\/\/lh[3-6]\.googleusercontent\.com\/[^\s]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const apiRateLimits = new Map(); // key -> { lastAt, timestamps[] }
const ipCounts = new Map(); // remoteIp -> active WS connection count
const MAX_API_RATE_KEYS = 5000;
const MAX_ROOMS = 200;
const MAX_WS_CLIENTS = 500;
const MAX_WS_PER_IP = 12;
const POWERUP_COOLDOWNS_MS = {
  flashbang: 12000,
  frag: 10000,
  smoke: 14000,
  cooldown: 15000,
};

function checkApiRate(key, minIntervalMs, maxPerHour) {
  const now = Date.now();
  const hourAgo = now - 3600_000;
  let bucket = apiRateLimits.get(key);
  if (!bucket) {
    if (apiRateLimits.size >= MAX_API_RATE_KEYS) {
      const oldestKey = apiRateLimits.keys().next().value;
      if (oldestKey !== undefined) apiRateLimits.delete(oldestKey);
    }
    bucket = { lastAt: 0, timestamps: [] };
    apiRateLimits.set(key, bucket);
  }
  bucket.timestamps = bucket.timestamps.filter((t) => t > hourAgo);
  if (now - bucket.lastAt < minIntervalMs || bucket.timestamps.length >= maxPerHour) {
    return false;
  }
  bucket.lastAt = now;
  bucket.timestamps.push(now);
  return true;
}

function pruneApiRateLimits() {
  const hourAgo = Date.now() - 3600_000;
  for (const [key, bucket] of apiRateLimits.entries()) {
    bucket.timestamps = bucket.timestamps.filter((t) => t > hourAgo);
    if (bucket.timestamps.length === 0 && bucket.lastAt < hourAgo) {
      apiRateLimits.delete(key);
    }
  }
}

function isClientAuthed(client, now = Date.now()) {
  return Boolean(client && client.firebaseUid && client.authExpiresAt > now);
}

function starterVerifiedProfile() {
  return {
    rank: 1,
    ownedWeaponIds: ['viper'],
    ownedSkinIds: ['graffiti_party'],
    ownedTagCardIds: ['neon_king'],
  };
}

function resolveVerifiedLoadout(client, input, fallback = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const authed = isClientAuthed(client) && client.verifiedProfile;
  const vp = authed ? client.verifiedProfile : starterVerifiedProfile();

  const reqWeapon = typeof raw.weaponId === 'string' ? raw.weaponId.trim() : fallback.weaponId || 'viper';
  const weaponId =
    hasOwn(SERVER_WEAPONS, reqWeapon) && vp.ownedWeaponIds.includes(reqWeapon)
      ? reqWeapon
      : hasOwn(SERVER_WEAPONS, fallback.weaponId || '') && vp.ownedWeaponIds.includes(fallback.weaponId)
        ? fallback.weaponId
        : 'viper';

  const reqSkin = typeof raw.skinId === 'string' ? raw.skinId.trim() : fallback.skinId || 'graffiti_party';
  const skinId =
    hasOwn(SERVER_SKINS, reqSkin) && vp.ownedSkinIds.includes(reqSkin)
      ? reqSkin
      : hasOwn(SERVER_SKINS, fallback.skinId || '') && vp.ownedSkinIds.includes(fallback.skinId)
        ? fallback.skinId
        : 'graffiti_party';

  const reqCard = typeof raw.tagCardId === 'string' ? raw.tagCardId.trim() : fallback.tagCardId || 'neon_king';
  const tagCardId =
    hasOwn(SERVER_TAG_CARDS, reqCard) && vp.ownedTagCardIds.includes(reqCard)
      ? reqCard
      : hasOwn(SERVER_TAG_CARDS, fallback.tagCardId || '') && vp.ownedTagCardIds.includes(fallback.tagCardId)
        ? fallback.tagCardId
        : 'neon_king';

  return {
    weaponId,
    skinId,
    tagCardId,
    tagCardUrl: SERVER_TAG_CARDS[tagCardId].imageUrl,
    rank: vp.rank,
  };
}

async function loadVerifiedWsProfile(uid) {
  if (!adminDb || !uid) return starterVerifiedProfile();
  try {
    const snap = await adminDb.collection('players').doc(uid).get();
    if (!snap.exists) return starterVerifiedProfile();
    const p = normalizeFiniteProfile(snap.data());
    return {
      rank: Math.max(1, Math.min(50, Math.floor(Number(p.rank) || 1))),
      ownedWeaponIds: p.ownedWeaponIds.length > 0 ? p.ownedWeaponIds : ['viper'],
      ownedSkinIds: p.ownedSkinIds.length > 0 ? p.ownedSkinIds : ['graffiti_party'],
      ownedTagCardIds: p.ownedTagCardIds.length > 0 ? p.ownedTagCardIds : ['neon_king'],
    };
  } catch {
    return starterVerifiedProfile();
  }
}

function syncConnectedClientVerifiedProfile(uid, profile) {
  if (!uid || !profile) return;
  const vp = {
    rank: Math.max(1, Math.min(50, Math.floor(Number(profile.rank) || 1))),
    ownedWeaponIds: Array.isArray(profile.ownedWeaponIds) && profile.ownedWeaponIds.length > 0 ? profile.ownedWeaponIds : ['viper'],
    ownedSkinIds: Array.isArray(profile.ownedSkinIds) && profile.ownedSkinIds.length > 0 ? profile.ownedSkinIds : ['graffiti_party'],
    ownedTagCardIds: Array.isArray(profile.ownedTagCardIds) && profile.ownedTagCardIds.length > 0 ? profile.ownedTagCardIds : ['neon_king'],
  };
  for (const c of clients.values()) {
    if (c.firebaseUid === uid) {
      c.verifiedProfile = vp;
    }
  }
}

// Initialize Firebase Admin SDK via Cloud Run ADC (never relies on unverified tokens)
let firebaseCfg = null;
let adminAuth = null;
let adminDb = null;
try {
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    firebaseCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const adminApp =
      getApps().length > 0 ? getApps()[0] : initializeAdminApp({ projectId: firebaseCfg.projectId });
    adminAuth = getAdminAuth(adminApp);
    adminDb = getAdminFirestore(adminApp, firebaseCfg.firestoreDatabaseId);
  }
} catch (err) {
  console.warn('Firebase Admin initialization skipped:', err instanceof Error ? err.message : String(err));
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Excludes confusing I, O, 0, 1
const TICK_MS = 50; // 20Hz authoritative combat tick
const BROADCAST_EVERY_N_TICKS = 2; // 10Hz smooth room_state updates during play
const MIN_FIRE_COOLDOWN_MS = 60;
const MIN_POWERUP_COOLDOWN_MS = 350;
const MIN_CHAT_COOLDOWN_MS = 250;
const RESPAWN_DELAY_MS = 2500;
const FLASHBANG_DURATION_MS = 3200;
const FRAG_DURATION_MS = 1800;
const SMOKE_DURATION_MS = 7000;
const MAX_SHIELD = 100;
const MAX_HP = 100;

const MODE_CONFIG = {
  ffa: {
    maxPlayers: 4,
    targetScore: 10,
    timeLimitSec: 180,
  },
  teams: {
    maxPlayers: 6,
    targetScore: 20,
    timeLimitSec: 210,
  },
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
};

const BOT_PRESETS = [
  {
    name: 'VIPER-X',
    weaponId: 'viper',
    skinId: 'graffiti_party',
    tagCardId: 'neon_king',
    cardSlug: 'graffiti_viper',
    primary: '#00f5ff',
    accent: '#ff007a',
    bg: '#100720',
    tagline: 'ACID SPRAY',
    rank: 12,
    projectileStyle: 'paintball',
    damage: 19,
    fireIntervalMin: 1150,
    fireIntervalMax: 1850,
    accuracy: 0.56,
  },
  {
    name: 'KAIJU-99',
    weaponId: 'onyx',
    skinId: 'acid_pop',
    tagCardId: 'toxic_splash',
    cardSlug: 'graffiti_kaiju',
    primary: '#b4ff00',
    accent: '#ff6b00',
    bg: '#0b1812',
    tagline: 'STREET KING',
    rank: 18,
    projectileStyle: 'laser',
    damage: 22,
    fireIntervalMin: 1300,
    fireIntervalMax: 2100,
    accuracy: 0.54,
  },
  {
    name: 'MOCHI-AR',
    weaponId: 'volt',
    skinId: 'coral_rush',
    tagCardId: 'solar_flare',
    cardSlug: 'graffiti_mochi',
    primary: '#ff2bd6',
    accent: '#00f5ff',
    bg: '#1a0924',
    tagline: 'NEON POP',
    rank: 8,
    projectileStyle: 'paintball',
    damage: 16,
    fireIntervalMin: 1050,
    fireIntervalMax: 1700,
    accuracy: 0.50,
  },
  {
    name: 'GLITCH-7',
    weaponId: 'squall',
    skinId: 'obsidian_chrome',
    tagCardId: 'neon_king',
    cardSlug: 'graffiti_glitch',
    primary: '#ffd600',
    accent: '#8a2be2',
    bg: '#191306',
    tagline: 'FLASH MOB',
    rank: 24,
    projectileStyle: 'laser',
    damage: 26,
    fireIntervalMin: 1550,
    fireIntervalMax: 2350,
    accuracy: 0.52,
  },
  {
    name: 'SORA-TAG',
    weaponId: 'mongoose',
    skinId: 'cyber_cyan',
    tagCardId: 'toxic_splash',
    cardSlug: 'graffiti_sora',
    primary: '#38bdf8',
    accent: '#a3e635',
    bg: '#061524',
    tagline: 'HIGH VOLTAGE',
    rank: 15,
    projectileStyle: 'paintball',
    damage: 20,
    fireIntervalMin: 1200,
    fireIntervalMax: 1950,
    accuracy: 0.55,
  },
  {
    name: 'RIN-PULSE',
    weaponId: 'condor',
    skinId: 'solar_gold',
    tagCardId: 'solar_flare',
    cardSlug: 'graffiti_rin',
    primary: '#fb7185',
    accent: '#fde047',
    bg: '#210913',
    tagline: 'PARTY MVP',
    rank: 21,
    projectileStyle: 'laser',
    damage: 18,
    fireIntervalMin: 1100,
    fireIntervalMax: 1800,
    accuracy: 0.58,
  },
];

const BOT_CARD_MAP = new Map(BOT_PRESETS.map((preset) => [preset.cardSlug, preset]));

/** @type {Map<string, { id: string, ws: WebSocket, roomCode: string | null, lastFireAt: number, lastPowerUpAt: number, lastChatAt: number, isAlive: boolean }>} */
const clients = new Map();

/** @type {Map<string, object>} */
const rooms = new Map();

let clientSeq = 0;
let botSeq = 0;
let effectSeq = 0;

function clamp(val, min, max) {
  const num = Number(val);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function normalizeAzimuth(deg) {
  let a = Number(deg);
  if (!Number.isFinite(a)) return 0;
  a = ((a + 180) % 360 + 360) % 360 - 180;
  return a;
}

function angleDiffDeg(a, b) {
  return normalizeAzimuth(a - b);
}

function sanitizeText(input, maxLen, fallback = '') {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeProjectileStyle(style) {
  return style === 'paintball' ? 'paintball' : 'laser';
}

function sanitizeTeam(team, mode) {
  if (mode !== 'teams') return 'ffa';
  return team === 'lime' ? 'lime' : 'cyan';
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderBotCardSvg(preset) {
  const name = escapeXml(preset.name);
  const tagline = escapeXml(preset.tagline);
  const rank = escapeXml(`LV.${preset.rank}`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 180" width="480" height="180">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${preset.bg}"/>
      <stop offset="60%" stop-color="${preset.primary}" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="${preset.accent}" stop-opacity="0.55"/>
    </linearGradient>
    <linearGradient id="stroke" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${preset.primary}"/>
      <stop offset="100%" stop-color="${preset.accent}"/>
    </linearGradient>
  </defs>
  <rect width="480" height="180" rx="18" fill="url(#bg)"/>
  <path d="M-10,145 L140,20 L210,20 L60,145 Z" fill="${preset.primary}" fill-opacity="0.18"/>
  <path d="M290,180 L410,0 L460,0 L340,180 Z" fill="${preset.accent}" fill-opacity="0.24"/>
  <circle cx="405" cy="54" r="34" fill="${preset.primary}" fill-opacity="0.28"/>
  <circle cx="430" cy="72" r="14" fill="${preset.accent}" fill-opacity="0.65"/>
  <circle cx="372" cy="126" r="10" fill="${preset.primary}" fill-opacity="0.75"/>
  <rect x="6" y="6" width="468" height="168" rx="14" fill="none" stroke="url(#stroke)" stroke-width="5"/>
  <rect x="26" y="24" width="76" height="28" rx="8" fill="${preset.accent}"/>
  <text x="64" y="43" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="900" font-size="14" fill="#09070f">${rank}</text>
  <text x="116" y="43" font-family="system-ui, sans-serif" font-weight="800" font-size="13" letter-spacing="2" fill="${preset.primary}">${tagline}</text>
  <text x="26" y="114" font-family="system-ui, sans-serif" font-weight="900" font-style="italic" font-size="52" fill="#09070f" dx="4" dy="4">${name}</text>
  <text x="26" y="114" font-family="system-ui, sans-serif" font-weight="900" font-style="italic" font-size="52" fill="#ffffff">${name}</text>
  <text x="26" y="150" font-family="system-ui, sans-serif" font-weight="800" font-size="14" letter-spacing="3" fill="${preset.accent}">NEON TAG AR // AI RIVAL</text>
</svg>`;
}

function generateRoomCode() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let code = '';
    for (let i = 0; i < 4; i += 1) {
      code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `T${crypto.randomBytes(2).toString('hex').slice(0, 3).toUpperCase().replace(/[01IO]/g, 'X')}`;
}

function clonePlayer(p) {
  return {
    id: p.id,
    name: p.name,
    isBot: p.isBot,
    isHost: p.isHost,
    team: p.team,
    ready: p.ready,
    connected: p.connected,
    shield: Math.round(p.shield),
    hp: Math.round(p.hp),
    maxShield: p.maxShield,
    maxHp: p.maxHp,
    alive: p.alive,
    tags: p.tags,
    deaths: p.deaths,
    score: p.score,
    azimuth: Math.round(p.azimuth * 10) / 10,
    elevation: Math.round(p.elevation * 10) / 10,
    weaponId: p.weaponId,
    skinId: p.skinId,
    tagCardId: p.tagCardId,
    tagCardUrl: p.tagCardUrl,
    rank: p.rank,
    projectileStyle: p.projectileStyle,
    blindedUntil: p.blindedUntil,
    lastHitAt: p.lastHitAt,
    respawnAt: p.respawnAt,
  };
}

function serializeRoom(room) {
  return {
    code: room.code,
    mode: room.mode,
    status: room.status,
    hostId: room.hostId,
    maxPlayers: room.maxPlayers,
    targetScore: room.targetScore,
    timeLimitSec: room.timeLimitSec,
    remainingSec: Math.round(room.remainingSec * 10) / 10,
    equalizedGear: room.equalizedGear,
    players: room.players.map(clonePlayer),
    podium: room.podium.map(clonePlayer),
    winnerTeam: room.winnerTeam ?? null,
    startedAt: room.startedAt,
  };
}

function getRoomSummaries() {
  const order = { lobby: 0, playing: 1, ended: 2 };
  const list = [];
  for (const room of rooms.values()) {
    const host = room.players.find((p) => p.id === room.hostId);
    list.push({
      code: room.code,
      mode: room.mode,
      hostName: host?.name ?? 'HOST',
      playerCount: room.players.length,
      maxPlayers: room.maxPlayers,
      status: room.status,
    });
  }
  list.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.code.localeCompare(b.code));
  return list;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore transient send failures; dead sockets are cleaned up on close/ping
    }
  }
}

function sendError(ws, message) {
  sendJson(ws, { type: 'error', message });
}

function broadcastToRoom(room, payload) {
  const encoded = JSON.stringify(payload);
  for (const player of room.players) {
    if (player.isBot) continue;
    const client = clients.get(player.id);
    if (client && client.ws.readyState === WebSocket.OPEN) {
      try {
        client.ws.send(encoded);
      } catch {
        // Handled by socket close/heartbeat
      }
    }
  }
}

function countTeam(room, team) {
  return room.players.filter((p) => p.team === team).length;
}

function pickBalancedTeam(room) {
  if (room.mode !== 'teams') return 'ffa';
  return countTeam(room, 'cyan') <= countTeam(room, 'lime') ? 'cyan' : 'lime';
}

function buildHumanPlayer(client, raw, isHost, team) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const loadout = resolveVerifiedLoadout(client, input);
  return {
    id: client.id,
    name: sanitizeText(input.name, 40, 'AGENT'),
    isBot: false,
    isHost,
    team,
    ready: isHost ? true : Boolean(input.ready),
    connected: true,
    shield: MAX_SHIELD,
    hp: MAX_HP,
    maxShield: MAX_SHIELD,
    maxHp: MAX_HP,
    alive: true,
    tags: 0,
    deaths: 0,
    score: 0,
    azimuth: normalizeAzimuth(input.azimuth ?? 0),
    elevation: clamp(input.elevation ?? 0, -45, 45),
    weaponId: loadout.weaponId,
    skinId: loadout.skinId,
    tagCardId: loadout.tagCardId,
    tagCardUrl: loadout.tagCardUrl,
    rank: loadout.rank,
    projectileStyle: sanitizeProjectileStyle(input.projectileStyle),
    blindedUntil: 0,
    lastHitAt: 0,
    respawnAt: 0,
    damageDealt: 0,
    heat: 0,
    lastHeatAt: Date.now(),
    overheatedUntil: 0,
    powerUpNextAt: {},
    guestPowerUps: {},
  };
}

function addBotToRoom(room) {
  if (room.players.length >= room.maxPlayers) return null;
  const usedNames = new Set(room.players.map((p) => p.name));
  const preset =
    BOT_PRESETS.find((p) => !usedNames.has(p.name)) ||
    BOT_PRESETS[botSeq % BOT_PRESETS.length];
  botSeq += 1;
  const botId = `bot_${botSeq.toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const team = pickBalancedTeam(room);
  const spreadAzimuth = normalizeAzimuth((room.players.length * 90 + (Math.random() - 0.5) * 30));

  const bot = {
    id: botId,
    name: usedNames.has(preset.name) ? `${preset.name}-${botSeq}` : preset.name,
    isBot: true,
    isHost: false,
    team,
    ready: true,
    connected: true,
    shield: MAX_SHIELD,
    hp: MAX_HP,
    maxShield: MAX_SHIELD,
    maxHp: MAX_HP,
    alive: true,
    tags: 0,
    deaths: 0,
    score: 0,
    azimuth: spreadAzimuth,
    elevation: 0,
    weaponId: preset.weaponId,
    skinId: preset.skinId,
    tagCardId: preset.tagCardId,
    tagCardUrl: `/api/bot-card/${preset.cardSlug}.svg`,
    rank: preset.rank,
    projectileStyle: preset.projectileStyle,
    blindedUntil: 0,
    lastHitAt: 0,
    respawnAt: 0,
  };

  const now = Date.now();
  room.players.push(bot);
  room.botMeta.set(botId, {
    preset,
    targetId: null,
    nextFireAt: now + 1100 + Math.random() * 1400,
    turnSpeed: (Math.random() > 0.5 ? 1 : -1) * (24 + Math.random() * 26),
    phase: Math.random() * Math.PI * 2,
    nextRetargetAt: now + 1200 + Math.random() * 1800,
    nextDirFlipAt: now + 3000 + Math.random() * 3500,
  });

  return bot;
}

function removePlayerFromRoom(clientId, notifyLeaver) {
  const client = clients.get(clientId);
  const code = client?.roomCode;
  if (!code) return;

  const room = rooms.get(code);
  if (client) {
    client.roomCode = null;
  }
  if (!room) {
    if (notifyLeaver && client) sendJson(client.ws, { type: 'left_room' });
    return;
  }

  room.players = room.players.filter((p) => p.id !== clientId);

  if (notifyLeaver && client) {
    sendJson(client.ws, { type: 'left_room' });
  }

  const remainingHumans = room.players.filter((p) => !p.isBot && p.connected);
  if (remainingHumans.length === 0) {
    stopRoomLoop(room);
    rooms.delete(code);
    return;
  }

  if (room.hostId === clientId) {
    const newHost = remainingHumans[0];
    room.hostId = newHost.id;
    for (const p of room.players) {
      p.isHost = p.id === newHost.id;
    }
  }

  room.dirty = true;
  broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
}

function getTeamScores(room) {
  let cyan = 0;
  let lime = 0;
  for (const p of room.players) {
    if (p.team === 'cyan') cyan += p.tags;
    else if (p.team === 'lime') lime += p.tags;
  }
  return { cyan, lime };
}

function stopRoomLoop(room) {
  if (room.tickTimer) {
    clearInterval(room.tickTimer);
    room.tickTimer = null;
  }
}

function endMatch(room) {
  if (room.status === 'ended') return;
  stopRoomLoop(room);
  room.status = 'ended';

  const sorted = [...room.players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.tags !== a.tags) return b.tags - a.tags;
    if (a.deaths !== b.deaths) return a.deaths - b.deaths;
    if (a.isBot !== b.isBot) return a.isBot ? 1 : -1;
    return a.id.localeCompare(b.id);
  });

  room.podium = sorted.slice(0, 3).map(clonePlayer);

  if (room.mode === 'teams') {
    const { cyan, lime } = getTeamScores(room);
    if (cyan > lime) room.winnerTeam = 'cyan';
    else if (lime > cyan) room.winnerTeam = 'lime';
    else room.winnerTeam = null;
  } else {
    room.winnerTeam = 'ffa';
  }

  room.effects = [];
  room.dirty = false;
  broadcastToRoom(room, { type: 'match_ended', room: serializeRoom(room) });

  const nowEnd = Date.now();
  const humanPlayers = room.players.filter((p) => !p.isBot);
  const seenUids = new Set();
  const entries = [];
  for (const p of humanPlayers) {
    const c = clients.get(p.id);
    if (!isClientAuthed(c, nowEnd)) continue;
    if (seenUids.has(c.firebaseUid)) continue;
    seenUids.add(c.firebaseUid);
    const placement = Math.max(1, Math.min(6, sorted.findIndex((s) => s.id === p.id) + 1));
    entries.push({
      uid: c.firebaseUid,
      displayName: c.firebaseName || p.name || '派对玩家',
      picture: c.firebasePicture || '',
      team: p.team,
      tags: Math.max(0, Math.min(120, Math.floor(p.tags || 0))),
      deaths: Math.max(0, Math.min(100, Math.floor(p.deaths || 0))),
      damageDealt: Math.max(0, Math.min(200000, Math.floor(p.damageDealt || 0))),
      weaponId: room.equalizedGear ? 'viper' : hasOwn(SERVER_WEAPONS, p.weaponId) ? p.weaponId : 'viper',
      projectileStyle: p.projectileStyle === 'laser' ? 'laser' : 'paintball',
      placement,
    });
  }

  const snapshot = {
    code: room.code,
    mode: room.mode,
    startedAt: room.startedAt || nowEnd,
    endedAt: nowEnd,
    winnerTeam: room.winnerTeam,
    humanCount: humanPlayers.length,
    entries,
  };
  const matchId = crypto.randomUUID();
  room.settling = true;
  void settleMultiplayerMatch(matchId, snapshot).finally(() => {
    room.settling = false;
  });
}

function checkWinCondition(room) {
  if (room.status !== 'playing') return false;
  if (room.mode === 'teams') {
    const { cyan, lime } = getTeamScores(room);
    if (cyan >= room.targetScore || lime >= room.targetScore) {
      endMatch(room);
      return true;
    }
    return false;
  }
  for (const p of room.players) {
    if (p.tags >= room.targetScore) {
      endMatch(room);
      return true;
    }
  }
  return false;
}

function applyDamage(room, shooter, target, rawDamage, now) {
  if (!target.alive || room.status !== 'playing') return false;
  const damage = Math.round(clamp(rawDamage, 5, 120));

  const shieldAbsorbed = Math.min(target.shield, damage);
  target.shield = Math.max(0, target.shield - shieldAbsorbed);
  const hpDamage = damage - shieldAbsorbed;
  target.hp = Math.max(0, target.hp - hpDamage);
  target.lastHitAt = now;
  if (shooter && !shooter.isBot && shooter.id !== target.id) {
    shooter.damageDealt = (shooter.damageDealt || 0) + damage;
  }

  let eliminated = false;
  if (target.hp <= 0) {
    eliminated = true;
    target.alive = false;
    target.deaths += 1;
    target.respawnAt = now + RESPAWN_DELAY_MS;
    if (shooter && shooter.id !== target.id) {
      shooter.tags += 1;
      shooter.score += 1;
    }
  }

  broadcastToRoom(room, {
    type: 'hit_event',
    shooterId: shooter.id,
    shooterName: shooter.name,
    targetId: target.id,
    targetName: target.name,
    damage,
    shieldAfter: Math.round(target.shield),
    hpAfter: Math.round(target.hp),
    eliminated,
    shooterTagCardId: shooter.tagCardId,
    shooterTagCardUrl: shooter.tagCardUrl,
    shooterRank: shooter.rank,
  });

  room.dirty = true;
  checkWinCondition(room);
  return eliminated;
}

function isEnemy(room, a, b) {
  if (!a || !b || a.id === b.id) return false;
  if (room.mode === 'teams' && a.team === b.team) return false;
  return true;
}

function isLineObscuredBySmoke(room, azimuth, now) {
  for (const ef of room.effects) {
    if (ef.kind !== 'smoke') continue;
    if (now > ef.createdAt + ef.durationMs) continue;
    if (Math.abs(angleDiffDeg(azimuth, ef.azimuth)) <= 24) {
      return true;
    }
  }
  return false;
}

function tickRoom(room) {
  if (room.status !== 'playing') {
    stopRoomLoop(room);
    return;
  }

  const now = Date.now();
  const dt = Math.min(0.2, Math.max(0, (now - room.lastTickAt) / 1000));
  room.lastTickAt = now;
  room.tickCount += 1;

  room.remainingSec = Math.max(0, room.remainingSec - dt);
  if (room.remainingSec <= 0) {
    endMatch(room);
    return;
  }

  // Prune expired effects
  room.effects = room.effects.filter((ef) => now <= ef.createdAt + ef.durationMs);

  // Respawn dead players
  for (const p of room.players) {
    if (!p.alive && p.respawnAt > 0 && now >= p.respawnAt) {
      p.alive = true;
      p.shield = p.maxShield;
      p.hp = p.maxHp;
      p.blindedUntil = 0;
      p.respawnAt = 0;
      if (p.isBot) {
        p.azimuth = normalizeAzimuth(Math.random() * 360 - 180);
        p.elevation = (Math.random() - 0.5) * 14;
        const meta = room.botMeta.get(p.id);
        if (meta) {
          meta.nextFireAt = now + 900 + Math.random() * 900;
        }
      }
      room.dirty = true;
    }
  }

  // AI Bot updates
  for (const bot of room.players) {
    if (!bot.isBot || !bot.alive) continue;
    const meta = room.botMeta.get(bot.id);
    if (!meta) continue;

    // Blinded by Flashbang!
    if (now < bot.blindedUntil) {
      bot.azimuth = normalizeAzimuth(bot.azimuth + meta.turnSpeed * 2.2 * dt);
      bot.elevation = clamp(Math.sin(now * 0.008 + meta.phase) * 14, -45, 45);
      continue;
    }

    if (now >= meta.nextDirFlipAt) {
      meta.turnSpeed = (Math.random() > 0.5 ? 1 : -1) * (20 + Math.random() * 28);
      meta.nextDirFlipAt = now + 2600 + Math.random() * 3800;
    }

    const candidates = room.players.filter((p) => p.alive && isEnemy(room, bot, p));
    let target = candidates.find((p) => p.id === meta.targetId) || null;
    if (!target || now >= meta.nextRetargetAt) {
      if (candidates.length > 0) {
        // Favor nearby targets with occasional random swap
        const sorted = [...candidates].sort(
          (a, b) =>
            Math.abs(angleDiffDeg(bot.azimuth, a.azimuth)) -
            Math.abs(angleDiffDeg(bot.azimuth, b.azimuth)),
        );
        target = Math.random() < 0.72 ? sorted[0] : candidates[Math.floor(Math.random() * candidates.length)];
        meta.targetId = target.id;
      } else {
        target = null;
        meta.targetId = null;
      }
      meta.nextRetargetAt = now + 1800 + Math.random() * 2400;
    }

    if (target) {
      const diffAz = angleDiffDeg(target.azimuth, bot.azimuth);
      const maxStep = 68 * dt;
      const sway = Math.sin(now * 0.002 + meta.phase) * 18 * dt;
      const step = Math.max(-maxStep, Math.min(maxStep, diffAz)) + sway;
      bot.azimuth = normalizeAzimuth(bot.azimuth + step);

      const targetEl = clamp(target.elevation + Math.sin(now * 0.0017 + meta.phase) * 5, -35, 35);
      bot.elevation = clamp(bot.elevation + (targetEl - bot.elevation) * Math.min(1, dt * 3.2), -45, 45);

      if (now >= meta.nextFireAt && Math.abs(diffAz) <= 42) {
        const obscured = isLineObscuredBySmoke(room, target.azimuth, now);
        const hitChance = obscured ? meta.preset.accuracy * 0.35 : meta.preset.accuracy;
        const willHit = Math.random() < hitChance;
        const jitterAz = willHit ? (Math.random() - 0.5) * 6 : (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 18);
        const shotAz = normalizeAzimuth(target.azimuth + jitterAz);
        const shotEl = clamp(target.elevation + (Math.random() - 0.5) * (willHit ? 5 : 16), -45, 45);

        broadcastToRoom(room, {
          type: 'shot_fired',
          shooterId: bot.id,
          weaponId: bot.weaponId,
          azimuth: Math.round(shotAz * 10) / 10,
          elevation: Math.round(shotEl * 10) / 10,
          projectileStyle: bot.projectileStyle,
          targetId: willHit ? target.id : undefined,
          hit: willHit,
        });

        if (willHit) {
          applyDamage(room, bot, target, meta.preset.damage, now);
          if (room.status !== 'playing') return;
        }

        const interval =
          meta.preset.fireIntervalMin +
          Math.random() * (meta.preset.fireIntervalMax - meta.preset.fireIntervalMin);
        meta.nextFireAt = now + interval;
      }
    } else {
      bot.azimuth = normalizeAzimuth(bot.azimuth + meta.turnSpeed * dt);
      bot.elevation = clamp(Math.sin(now * 0.0012 + meta.phase) * 8, -45, 45);
    }
  }

  if (room.dirty || room.tickCount % BROADCAST_EVERY_N_TICKS === 0) {
    room.dirty = false;
    broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
  }
}

function startRoomLoop(room) {
  stopRoomLoop(room);
  room.lastTickAt = Date.now();
  room.tickCount = 0;
  room.tickTimer = setInterval(() => tickRoom(room), TICK_MS);
}

function findFireTarget(room, shooter, azimuth, elevation, requestedTargetId, visionConfidence) {
  const enemies = room.players.filter((p) => p.alive && isEnemy(room, shooter, p));
  if (enemies.length === 0) return null;

  const conf = clamp(visionConfidence, 0, 0.35);
  const coneAz = 16 + conf * 14;
  const coneEl = 20 + conf * 12;

  if (typeof requestedTargetId === 'string' && requestedTargetId) {
    const chosen = enemies.find((e) => e.id === requestedTargetId);
    if (chosen) {
      const deltaAz = Math.abs(angleDiffDeg(azimuth, chosen.azimuth));
      const deltaEl = Math.abs(elevation - chosen.elevation);
      if (deltaAz <= coneAz + 4 && deltaEl <= coneEl + 4) {
        return chosen;
      }
    }
  }

  let best = null;
  let bestDist = Infinity;

  for (const enemy of enemies) {
    const deltaAz = Math.abs(angleDiffDeg(azimuth, enemy.azimuth));
    const deltaEl = Math.abs(elevation - enemy.elevation);
    if (deltaAz <= coneAz && deltaEl <= coneEl) {
      const dist = Math.hypot(deltaAz, deltaEl);
      if (dist < bestDist) {
        bestDist = dist;
        best = enemy;
      }
    }
  }

  return best;
}

function handleClientMessage(client, rawData) {
  let msg;
  try {
    msg = JSON.parse(rawData.toString('utf8'));
  } catch {
    sendError(client.ws, 'Invalid JSON payload');
    return;
  }

  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
    sendError(client.ws, 'Missing message type');
    return;
  }

  const now = Date.now();
  if (now - (client.msgWindowAt || 0) >= 1000) {
    client.msgWindowAt = now;
    client.msgCount = 0;
  }
  client.msgCount = (client.msgCount || 0) + 1;
  if (client.msgCount > 65) {
    client.ws.close(1008, 'Rate limit exceeded');
    return;
  }
  if (client.msgCount > 35) {
    return;
  }

  switch (msg.type) {
    case 'auth': {
      if (now - (client.lastAuthAt || 0) < 2500) return;
      client.lastAuthAt = now;
      const token = typeof msg.idToken === 'string' ? msg.idToken.trim() : '';
      if (!adminAuth || !token) return;
      const epoch = (client.authEpoch || 0) + 1;
      client.authEpoch = epoch;
      adminAuth
        .verifyIdToken(token, true)
        .then(async (decoded) => {
          const expMs = Number(decoded.exp || 0) * 1000;
          if (!Number.isFinite(expMs) || expMs <= Date.now()) {
            throw new Error('Expired token');
          }
          const vp = await loadVerifiedWsProfile(decoded.uid);
          if (client.authEpoch !== epoch || client.ws.readyState !== WebSocket.OPEN) {
            return;
          }
          // Evict auth binding on any other active socket for the same UID
          for (const other of clients.values()) {
            if (other.id !== client.id && other.firebaseUid === decoded.uid) {
              other.authEpoch = (other.authEpoch || 0) + 1;
              other.firebaseUid = null;
              other.firebaseName = '';
              other.firebasePicture = '';
              other.authExpiresAt = 0;
              other.verifiedProfile = null;
            }
          }
          const pic = typeof decoded.picture === 'string' ? decoded.picture : '';
          client.firebaseUid = decoded.uid;
          client.firebaseName = sanitizeText(decoded.name || '', 40, '');
          client.firebasePicture = pic.length <= 512 && GOOGLE_AVATAR_RE.test(pic) ? pic : '';
          client.authExpiresAt = expMs;
          client.verifiedProfile = vp;

          // Sync existing room player loadout & rank against verified profile
          const activeRoom = client.roomCode ? rooms.get(client.roomCode) : null;
          if (activeRoom) {
            const p = activeRoom.players.find((pl) => pl.id === client.id);
            if (p) {
              const verified = resolveVerifiedLoadout(client, p, p);
              p.weaponId = verified.weaponId;
              p.skinId = verified.skinId;
              p.tagCardId = verified.tagCardId;
              p.tagCardUrl = verified.tagCardUrl;
              p.rank = verified.rank;
              activeRoom.dirty = true;
            }
          }
        })
        .catch(() => {
          if (client.authEpoch !== epoch) return;
          client.firebaseUid = null;
          client.firebaseName = '';
          client.firebasePicture = '';
          client.authExpiresAt = 0;
          client.verifiedProfile = null;
        });
      return;
    }

    case 'deauth': {
      client.authEpoch = (client.authEpoch || 0) + 1;
      client.firebaseUid = null;
      client.firebaseName = '';
      client.firebasePicture = '';
      client.authExpiresAt = 0;
      client.verifiedProfile = null;
      const activeRoom = client.roomCode ? rooms.get(client.roomCode) : null;
      if (activeRoom) {
        const p = activeRoom.players.find((pl) => pl.id === client.id);
        if (p) {
          p.weaponId = 'viper';
          p.skinId = 'graffiti_party';
          p.tagCardId = 'neon_king';
          p.tagCardUrl = SERVER_TAG_CARDS.neon_king.imageUrl;
          p.rank = 1;
          activeRoom.dirty = true;
        }
      }
      return;
    }

    case 'list_rooms': {
      sendJson(client.ws, { type: 'rooms_list', rooms: getRoomSummaries() });
      return;
    }

    case 'create_room': {
      if (rooms.size >= MAX_ROOMS) {
        sendError(client.ws, 'Server rooms at capacity');
        return;
      }
      if (client.roomCode) removePlayerFromRoom(client.id, false);
      const mode = msg.mode === 'teams' ? 'teams' : 'ffa';
      const cfg = MODE_CONFIG[mode];
      const code = generateRoomCode();
      const hostTeam = mode === 'teams' ? 'cyan' : 'ffa';
      const hostPlayer = buildHumanPlayer(client, msg.player, true, hostTeam);

      const room = {
        code,
        mode,
        status: 'lobby',
        settling: false,
        hostId: client.id,
        maxPlayers: cfg.maxPlayers,
        targetScore: cfg.targetScore,
        timeLimitSec: cfg.timeLimitSec,
        remainingSec: cfg.timeLimitSec,
        equalizedGear: Boolean(msg.equalizedGear),
        players: [hostPlayer],
        podium: [],
        winnerTeam: null,
        startedAt: null,
        effects: [],
        botMeta: new Map(),
        tickTimer: null,
        lastTickAt: now,
        tickCount: 0,
        dirty: false,
      };

      rooms.set(code, room);
      client.roomCode = code;
      sendJson(client.ws, { type: 'room_state', room: serializeRoom(room) });
      return;
    }

    case 'join_room': {
      const code = sanitizeText(msg.code, 8).toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendError(client.ws, `Room not found: ${code || 'UNKNOWN'}`);
        return;
      }

      if (client.roomCode === code) {
        sendJson(client.ws, { type: 'room_state', room: serializeRoom(room) });
        return;
      }

      if (room.status === 'ended') {
        sendError(client.ws, 'Match has already ended');
        return;
      }

      if (room.players.length >= room.maxPlayers) {
        sendError(client.ws, 'Room is full');
        return;
      }

      if (client.roomCode) removePlayerFromRoom(client.id, false);

      const team = pickBalancedTeam(room);
      const player = buildHumanPlayer(client, msg.player, false, team);
      if (room.status === 'playing') {
        player.ready = true;
      }
      room.players.push(player);
      client.roomCode = code;
      broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
      return;
    }

    case 'leave_room': {
      removePlayerFromRoom(client.id, true);
      return;
    }

    case 'set_ready': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const player = room.players.find((p) => p.id === client.id);
      if (!player) return;
      player.ready = Boolean(msg.ready);
      broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
      return;
    }

    case 'switch_team': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.mode !== 'teams' || room.status !== 'lobby') return;
      const player = room.players.find((p) => p.id === client.id);
      if (!player) return;
      const targetTeam = sanitizeTeam(msg.team, room.mode);
      if (player.team === targetTeam) return;
      const perTeamCap = Math.floor(room.maxPlayers / 2);
      if (countTeam(room, targetTeam) >= perTeamCap) {
        sendError(client.ws, 'Target team is full');
        return;
      }
      player.team = targetTeam;
      broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
      return;
    }

    case 'update_loadout': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const player = room.players.find((p) => p.id === client.id);
      if (!player) return;
      const verified = resolveVerifiedLoadout(client, msg, player);
      player.weaponId = verified.weaponId;
      player.skinId = verified.skinId;
      player.tagCardId = verified.tagCardId;
      player.tagCardUrl = verified.tagCardUrl;
      player.rank = verified.rank;
      if (typeof msg.projectileStyle === 'string') {
        player.projectileStyle = sanitizeProjectileStyle(msg.projectileStyle);
      }
      broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
      return;
    }

    case 'add_bot': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) {
        sendError(client.ws, 'Not in a room');
        return;
      }
      if (room.hostId !== client.id) {
        sendError(client.ws, 'Only the host can add bots');
        return;
      }
      if (room.status !== 'lobby') {
        sendError(client.ws, 'Cannot add bots during an active match');
        return;
      }
      if (!addBotToRoom(room)) {
        sendError(client.ws, 'Room is full');
        return;
      }
      broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
      return;
    }

    case 'remove_bot': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      if (room.hostId !== client.id) {
        sendError(client.ws, 'Only the host can remove bots');
        return;
      }
      if (room.status !== 'lobby') return;
      let idx = -1;
      if (typeof msg.botId === 'string' && msg.botId) {
        idx = room.players.findIndex((p) => p.isBot && p.id === msg.botId);
      } else {
        for (let i = room.players.length - 1; i >= 0; i -= 1) {
          if (room.players[i].isBot) {
            idx = i;
            break;
          }
        }
      }
      if (idx >= 0) {
        const [removed] = room.players.splice(idx, 1);
        room.botMeta.delete(removed.id);
        broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
      }
      return;
    }

    case 'start_match': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) {
        sendError(client.ws, 'Not in a room');
        return;
      }
      if (room.hostId !== client.id) {
        sendError(client.ws, 'Only the host can start the match');
        return;
      }
      if (room.status === 'playing') {
        sendError(client.ws, 'Match is already in progress');
        return;
      }
      if (room.settling) {
        sendError(client.ws, 'Settlement in progress');
        return;
      }

      // Auto-fill ready bots so a solo host or partial team gets a full lively match
      if (room.mode === 'teams') {
        while (room.players.length < room.maxPlayers) {
          if (!addBotToRoom(room)) break;
        }
      } else if (room.players.length < 2) {
        while (room.players.length < room.maxPlayers) {
          if (!addBotToRoom(room)) break;
        }
      }

      const count = room.players.length;
      room.players.forEach((p, idx) => {
        p.ready = true;
        p.shield = MAX_SHIELD;
        p.hp = MAX_HP;
        p.maxShield = MAX_SHIELD;
        p.maxHp = MAX_HP;
        p.alive = true;
        p.tags = 0;
        p.deaths = 0;
        p.score = 0;
        p.damageDealt = 0;
        p.heat = 0;
        p.lastHeatAt = now;
        p.overheatedUntil = 0;
        p.powerUpNextAt = {};
        p.guestPowerUps = {};
        p.blindedUntil = 0;
        p.lastHitAt = 0;
        p.respawnAt = 0;
        if (!p.isBot) {
          const pc = clients.get(p.id);
          if (pc) {
            const verified = resolveVerifiedLoadout(pc, p, p);
            p.weaponId = verified.weaponId;
            p.skinId = verified.skinId;
            p.tagCardId = verified.tagCardId;
            p.tagCardUrl = verified.tagCardUrl;
            p.rank = verified.rank;
          }
        } else {
          p.azimuth = normalizeAzimuth((idx * 360) / Math.max(1, count));
          p.elevation = 0;
          const meta = room.botMeta.get(p.id);
          if (meta) {
            meta.nextFireAt = now + 1200 + Math.random() * 1400;
            meta.targetId = null;
          }
        }
      });

      room.status = 'playing';
      room.remainingSec = room.timeLimitSec;
      room.startedAt = now;
      room.podium = [];
      room.winnerTeam = null;
      room.effects = [];
      room.dirty = false;

      startRoomLoop(room);
      broadcastToRoom(room, { type: 'match_started', room: serializeRoom(room) });
      return;
    }

    case 'pose': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const player = room.players.find((p) => p.id === client.id);
      if (!player) return;
      player.azimuth = normalizeAzimuth(msg.azimuth);
      player.elevation = clamp(msg.elevation, -45, 45);
      return;
    }

    case 'fire': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.status !== 'playing') return;
      const shooter = room.players.find((p) => p.id === client.id);
      if (!shooter || !shooter.alive) return;
      if (now < (shooter.blindedUntil || 0)) return;

      const activeWeaponId = room.equalizedGear
        ? 'viper'
        : hasOwn(SERVER_WEAPONS, shooter.weaponId)
          ? shooter.weaponId
          : 'viper';
      const w = SERVER_WEAPONS[activeWeaponId];
      const minIntervalMs = Math.max(65, Math.floor((1000 / w.fireRate) * 0.85));
      if (now - client.lastFireAt < minIntervalMs) return;

      // Server-authoritative heat & overheat simulation
      const dtSec = Math.max(0, Math.min(30, (now - (shooter.lastHeatAt || now)) / 1000));
      shooter.lastHeatAt = now;
      shooter.heat = Math.max(0, (shooter.heat || 0) - dtSec * w.coolingRate);
      if (now < (shooter.overheatedUntil || 0)) return;
      shooter.heat += w.heatPerShot;
      if (shooter.heat >= 100) {
        shooter.heat = 100;
        shooter.overheatedUntil = now + 2200;
      }

      client.lastFireAt = now;

      const damage = w.damage;
      const azimuth = normalizeAzimuth(msg.azimuth);
      const elevation = clamp(msg.elevation, -45, 45);
      const visionConfidence = clamp(msg.visionConfidence, 0, 0.35);
      const projectileStyle = msg.projectileStyle
        ? sanitizeProjectileStyle(msg.projectileStyle)
        : shooter.projectileStyle;

      shooter.azimuth = azimuth;
      shooter.elevation = elevation;
      shooter.projectileStyle = projectileStyle;

      const hitTarget = findFireTarget(
        room,
        shooter,
        azimuth,
        elevation,
        msg.targetId,
        visionConfidence,
      );

      broadcastToRoom(room, {
        type: 'shot_fired',
        shooterId: shooter.id,
        weaponId: activeWeaponId,
        azimuth: Math.round(azimuth * 10) / 10,
        elevation: Math.round(elevation * 10) / 10,
        projectileStyle,
        targetId: hitTarget?.id,
        hit: Boolean(hitTarget),
      });

      if (hitTarget) {
        applyDamage(room, shooter, hitTarget, damage, now);
      }
      return;
    }

    case 'use_powerup': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room || room.status !== 'playing') return;
      const owner = room.players.find((p) => p.id === client.id);
      if (!owner || !owner.alive) return;

      if (now - client.lastPowerUpAt < MIN_POWERUP_COOLDOWN_MS) return;

      const powerUpId = msg.powerUpId;
      if (!hasOwn(POWERUP_COOLDOWNS_MS, powerUpId)) {
        sendError(client.ws, 'Invalid powerUpId');
        return;
      }

      if (!owner.powerUpNextAt) owner.powerUpNextAt = {};
      if (now < (owner.powerUpNextAt[powerUpId] || 0)) {
        sendError(client.ws, '道具冷却中');
        return;
      }

      const prevNextAt = owner.powerUpNextAt[powerUpId] || 0;
      const cdMs = POWERUP_COOLDOWNS_MS[powerUpId];
      owner.powerUpNextAt[powerUpId] = now + cdMs;
      client.lastPowerUpAt = now;

      const azimuth = normalizeAzimuth(msg.azimuth);
      const elevation = clamp(msg.elevation, -45, 45);
      const distance = clamp(msg.distance ?? 6, 1, 25);

      const executePowerUp = () => {
        if (room.status !== 'playing' || !owner.alive) return;
        const execNow = Date.now();
        if (powerUpId === 'cooldown') {
          owner.heat = 0;
          owner.overheatedUntil = 0;
          owner.shield = Math.min(owner.maxShield, owner.shield + 25);
          room.dirty = true;
          broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
          return;
        }

        effectSeq += 1;
        const durationMs =
          powerUpId === 'flashbang'
            ? FLASHBANG_DURATION_MS
            : powerUpId === 'frag'
              ? FRAG_DURATION_MS
              : SMOKE_DURATION_MS;

        const effect = {
          id: `ef_${effectSeq.toString(36)}_${execNow.toString(36)}`,
          kind: powerUpId,
          ownerId: owner.id,
          ownerName: owner.name,
          azimuth: Math.round(azimuth * 10) / 10,
          elevation: Math.round(elevation * 10) / 10,
          distance: Math.round(distance * 10) / 10,
          createdAt: execNow,
          durationMs,
        };
        room.effects.push(effect);

        if (powerUpId === 'flashbang') {
          const blindedPlayerIds = [];
          for (const p of room.players) {
            if (!p.alive) continue;
            const deltaAz = Math.abs(angleDiffDeg(p.azimuth, azimuth));
            const deltaEl = Math.abs(p.elevation - elevation);
            const angDist = Math.hypot(deltaAz, deltaEl);
            // Flashbang blinds players inside blast radius (including thrower); block 180-deg spoof
            const insideBlast = angDist <= 75 || (distance <= 8 && angDist <= 105);
            if (insideBlast) {
              const falloff = distance <= 10 ? 1 : Math.max(0.55, 1 - angDist / 120);
              const blindMs = Math.round(FLASHBANG_DURATION_MS * falloff);
              p.blindedUntil = Math.max(p.blindedUntil, execNow + blindMs);
              blindedPlayerIds.push(p.id);
            }
          }
          broadcastToRoom(room, { type: 'effect_spawned', effect, blindedPlayerIds });
          room.dirty = true;
          broadcastToRoom(room, { type: 'room_state', room: serializeRoom(room) });
          return;
        }

        if (powerUpId === 'frag') {
          broadcastToRoom(room, { type: 'effect_spawned', effect });
          const enemies = room.players.filter((p) => p.alive && isEnemy(room, owner, p));
          for (const enemy of enemies) {
            const deltaAz = Math.abs(angleDiffDeg(enemy.azimuth, azimuth));
            const deltaEl = Math.abs(enemy.elevation - elevation);
            const angDist = Math.hypot(deltaAz, deltaEl);
            if (deltaAz <= 52 && deltaEl <= 45) {
              const proximity = Math.max(0, 1 - angDist / 72);
              const distanceScale = distance <= 14 ? 1 : Math.max(0.5, 1 - (distance - 14) / 20);
              const dmg = Math.round((28 + 44 * proximity) * distanceScale);
              applyDamage(room, owner, enemy, dmg, execNow);
              if (room.status !== 'playing') break;
            }
          }
          return;
        }

        // Smoke cloud
        broadcastToRoom(room, { type: 'effect_spawned', effect });
      };

      if (isClientAuthed(client, now) && adminDb) {
        const uid = client.firebaseUid;
        const playerRef = adminDb.collection('players').doc(uid);
        adminDb
          .runTransaction(async (tx) => {
            const snap = await tx.get(playerRef);
            if (!snap.exists) throw new Error('NO_PROFILE');
            const profile = normalizeFiniteProfile(snap.data());
            const cur = profile.powerUpInventory[powerUpId] || 0;
            if (cur <= 0) throw new Error('EMPTY');
            profile.powerUpInventory[powerUpId] = cur - 1;
            profile.updatedAt = Timestamp.now();
            tx.set(playerRef, profile);
          })
          .then(() => {
            executePowerUp();
          })
          .catch(() => {
            owner.powerUpNextAt[powerUpId] = prevNextAt;
            sendError(client.ws, '道具数量不足');
          });
      } else {
        // Unauthenticated guests get at most 1 demo use per power-up per match
        if (!owner.guestPowerUps) owner.guestPowerUps = {};
        if (owner.guestPowerUps[powerUpId]) {
          owner.powerUpNextAt[powerUpId] = prevNextAt;
          sendError(client.ws, '游客每局每类道具限体验 1 次');
          return;
        }
        owner.guestPowerUps[powerUpId] = true;
        executePowerUp();
      }
      return;
    }

    case 'chat': {
      const room = client.roomCode ? rooms.get(client.roomCode) : null;
      if (!room) return;
      const player = room.players.find((p) => p.id === client.id);
      if (!player) return;
      if (now - client.lastChatAt < MIN_CHAT_COOLDOWN_MS) return;
      client.lastChatAt = now;
      const text = sanitizeText(msg.text, 200);
      if (!text) return;
      broadcastToRoom(room, { type: 'chat', from: player.name, text, at: now });
      return;
    }

    default:
      sendError(client.ws, 'Unknown message type');
  }
}

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req, res) => {
  let totalPlayers = 0;
  for (const room of rooms.values()) {
    totalPlayers += room.players.filter((p) => !p.isBot && p.connected).length;
  }
  res.json({
    ok: true,
    service: 'neon-tag-ar',
    rooms: rooms.size,
    players: totalPlayers,
    time: Date.now(),
  });
});

app.get('/api/rooms', (_req, res) => {
  res.json(getRoomSummaries());
});

app.get('/api/bot-card/:cardFile', (req, res) => {
  const cardId = String(req.params.cardFile || '').replace(/\.svg$/i, '');
  const preset = BOT_CARD_MAP.get(cardId) || BOT_PRESETS[0];
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(renderBotCardSvg(preset));
});

// =========================================================================
// Server-Authoritative Economy, Progression & Leaderboard (Admin SDK)
// =========================================================================

const SERVER_WEAPONS = {
  viper: { cost: 0, rarity: 'common', cnName: '毒蛇手枪', damage: 20, fireRate: 5.5, heatPerShot: 7, coolingRate: 30 },
  onyx: { cost: 260, rarity: 'rare', cnName: '黑曜脉冲', damage: 28, fireRate: 4.6, heatPerShot: 9, coolingRate: 28 },
  volt: { cost: 520, rarity: 'epic', cnName: '伏特电弧', damage: 22, fireRate: 7.4, heatPerShot: 7.5, coolingRate: 31 },
  condor: { cost: 980, rarity: 'legendary', cnName: '秃鹰重炮', damage: 58, fireRate: 2.3, heatPerShot: 20, coolingRate: 24 },
  mongoose: { cost: 220, rarity: 'common', cnName: '猫鼬冲锋', damage: 13, fireRate: 10.5, heatPerShot: 4.4, coolingRate: 30 },
  piranha: { cost: 390, rarity: 'rare', cnName: '食人鱼连发', damage: 11, fireRate: 13.5, heatPerShot: 3.7, coolingRate: 31 },
  hornet: { cost: 480, rarity: 'rare', cnName: '大黄蜂针刺', damage: 15, fireRate: 10.0, heatPerShot: 4.5, coolingRate: 29 },
  locust: { cost: 720, rarity: 'epic', cnName: '蝗虫风暴', damage: 14, fireRate: 12.2, heatPerShot: 3.5, coolingRate: 34 },
  mantis: { cost: 1180, rarity: 'legendary', cnName: '螳螂双刃', damage: 20, fireRate: 9.6, heatPerShot: 5.2, coolingRate: 32 },
  gepard: { cost: 300, rarity: 'common', cnName: '猎豹步枪', damage: 25, fireRate: 6.2, heatPerShot: 6.5, coolingRate: 28 },
  stingray: { cost: 460, rarity: 'rare', cnName: '鳐鱼突击', damage: 22, fireRate: 7.8, heatPerShot: 5.6, coolingRate: 29 },
  rattler: { cost: 540, rarity: 'rare', cnName: '响尾连击', damage: 19, fireRate: 8.6, heatPerShot: 5.0, coolingRate: 30 },
  kodiak: { cost: 780, rarity: 'epic', cnName: '科迪亚克重步', damage: 36, fireRate: 4.5, heatPerShot: 9.2, coolingRate: 26 },
  osprey: { cost: 860, rarity: 'epic', cnName: '鱼鹰射手', damage: 44, fireRate: 3.4, heatPerShot: 11.5, coolingRate: 27 },
  bison: { cost: 820, rarity: 'epic', cnName: '野牛压制', damage: 27, fireRate: 6.9, heatPerShot: 4.8, coolingRate: 32 },
  longbow: { cost: 1350, rarity: 'legendary', cnName: '长弓狙击', damage: 92, fireRate: 1.5, heatPerShot: 24, coolingRate: 23 },
  kestrel: { cost: 1450, rarity: 'legendary', cnName: '红隼光脉', damage: 34, fireRate: 5.8, heatPerShot: 6.2, coolingRate: 30 },
  caracal: { cost: 2200, rarity: 'legendary', cnName: '狞猫机密原型', damage: 42, fireRate: 7.0, heatPerShot: 5.5, coolingRate: 35 },
  breaker: { cost: 340, rarity: 'common', cnName: '破浪霰弹', damage: 52, fireRate: 1.9, heatPerShot: 14, coolingRate: 27 },
  squall: { cost: 760, rarity: 'epic', cnName: '暴风连喷', damage: 46, fireRate: 3.1, heatPerShot: 11.5, coolingRate: 28 },
  warthog: { cost: 1260, rarity: 'legendary', cnName: '疣猪重喷', damage: 68, fireRate: 1.7, heatPerShot: 18, coolingRate: 25 },
  mammoth: { cost: 1120, rarity: 'epic', cnName: '猛犸机炮', damage: 48, fireRate: 2.2, heatPerShot: 16, coolingRate: 24 },
  havoc: { cost: 1780, rarity: 'legendary', cnName: '浩劫轰炸炮', damage: 76, fireRate: 1.25, heatPerShot: 25, coolingRate: 22 },
};

const SERVER_ATTACHMENTS = {
  optic_iron_holo: { slot: 'optic', cost: 0, rarity: 'common', cnName: '街头基础全息' },
  optic_reflex_neo: { slot: 'optic', cost: 180, rarity: 'rare', cnName: '霓虹环形红点' },
  optic_acog_party: { slot: 'optic', cost: 340, rarity: 'epic', cnName: '派对双倍棱镜' },
  optic_sniper_pulse: { slot: 'optic', cost: 560, rarity: 'legendary', cnName: '脉冲四倍狙镜' },
  emitter_std: { slot: 'emitter', cost: 0, rarity: 'common', cnName: '标准霓虹喷嘴' },
  emitter_comp_pop: { slot: 'emitter', cost: 220, rarity: 'rare', cnName: '彩爆制退喷口' },
  emitter_choke_splash: { slot: 'emitter', cost: 390, rarity: 'epic', cnName: '聚能收束管' },
  emitter_amp_overdrive: { slot: 'emitter', cost: 620, rarity: 'legendary', cnName: '过载增幅炮口' },
  grip_tact: { slot: 'grip', cost: 0, rarity: 'common', cnName: '防滑战术握把' },
  grip_angled_glide: { slot: 'grip', cost: 210, rarity: 'rare', cnName: '疾风斜握把' },
  grip_vert_anchor: { slot: 'grip', cost: 360, rarity: 'epic', cnName: '稳锚垂直握把' },
  grip_gyro_zero: { slot: 'grip', cost: 580, rarity: 'legendary', cnName: '陀螺零震握把' },
  laser_cyan: { slot: 'laser', cost: 0, rarity: 'common', cnName: '电光青指示器' },
  laser_lime_snap: { slot: 'laser', cost: 190, rarity: 'rare', cnName: '酸柠瞬锁激光' },
  laser_coral_flare: { slot: 'laser', cost: 370, rarity: 'epic', cnName: '珊瑚耀斑模块' },
  laser_prism_lock: { slot: 'laser', cost: 590, rarity: 'legendary', cnName: '棱镜智锁激光' },
  cell_std: { slot: 'cell', cost: 0, rarity: 'common', cnName: '标准霓虹电池' },
  cell_cryo_vent: { slot: 'cell', cost: 230, rarity: 'rare', cnName: '冰雾快冷核心' },
  cell_turbo_coil: { slot: 'cell', cost: 420, rarity: 'epic', cnName: '涡轮连射电芯' },
  cell_nova_core: { slot: 'cell', cost: 680, rarity: 'legendary', cnName: '超新星聚能芯' },
};

const SERVER_SKINS = {
  graffiti_party: { cost: 0, rarity: 'rare', cnName: '街头霓虹涂鸦' },
  cyber_cyan: { cost: 180, rarity: 'common', cnName: '赛博电青' },
  acid_pop: { cost: 320, rarity: 'rare', cnName: '酸柠波普' },
  coral_rush: { cost: 520, rarity: 'epic', cnName: '珊瑚狂飙' },
  solar_gold: { cost: 880, rarity: 'legendary', cnName: '曜阳流金' },
  obsidian_chrome: { cost: 640, rarity: 'epic', cnName: '黑曜液铬' },
};

const SERVER_TAG_CARDS = {
  neon_king: { cost: 0, rarity: 'rare', cnName: '霓虹王者', imageUrl: './assets/tag_card_neon_king.png' },
  toxic_splash: { cost: 420, rarity: 'epic', cnName: '荧光泼溅', imageUrl: './assets/tag_card_toxic_splash.png' },
  solar_flare: { cost: 780, rarity: 'legendary', cnName: '曜阳爆裂', imageUrl: './assets/tag_card_solar_flare.png' },
};

const SERVER_POWER_UPS = {
  flashbang: { cost: 60, cnName: '闪光彩弹' },
  frag: { cost: 85, cnName: '爆彩手雷' },
  smoke: { cost: 55, cnName: '霓虹烟雾' },
  cooldown: { cost: 70, cnName: '冰冷急冻' },
};

const SERVER_CRATES = {
  common: { cost: 150, odds: { common: 65, rare: 27, epic: 7, legendary: 1 } },
  rare: { cost: 320, odds: { common: 25, rare: 50, epic: 20, legendary: 5 } },
  epic: { cost: 580, odds: { common: 0, rare: 30, epic: 55, legendary: 15 } },
  legendary: { cost: 950, odds: { common: 0, rare: 0, epic: 45, legendary: 55 } },
};

const SERVER_RARITY_ORDER = ['common', 'rare', 'epic', 'legendary'];
const SERVER_DUP_BUCKS = { common: 90, rare: 190, epic: 360, legendary: 680 };

const SERVER_RANK_TIERS = [
  { level: 1, minXp: 0, promotionBucks: 0 },
  { level: 5, minXp: 800, promotionBucks: 150 },
  { level: 10, minXp: 2500, promotionBucks: 300 },
  { level: 18, minXp: 6500, promotionBucks: 500 },
  { level: 28, minXp: 14000, promotionBucks: 800 },
  { level: 38, minXp: 26000, promotionBucks: 1200 },
  { level: 50, minXp: 45000, promotionBucks: 2000 },
];

const SERVER_PASS_TIERS = {
  1: { xpRequired: 200, free: { kind: 'nbucks', itemId: 'nbucks', label: '100 N币', rarity: 'common', amount: 100 }, elite: { kind: 'skin', itemId: 'cyber_cyan', label: '赛博电青 涂装', rarity: 'common', amount: 1 } },
  2: { xpRequired: 450, free: { kind: 'powerup', itemId: 'flashbang', label: '闪光彩弹 x2', rarity: 'common', amount: 2 }, elite: { kind: 'nbucks', itemId: 'nbucks', label: '200 N币', rarity: 'rare', amount: 200 } },
  3: { xpRequired: 750, free: { kind: 'attachment', itemId: 'optic_reflex_neo', label: '霓虹环形红点', rarity: 'rare', amount: 1 }, elite: { kind: 'weapon', itemId: 'mongoose', label: '猫鼬冲锋', rarity: 'common', amount: 1 } },
  4: { xpRequired: 1100, free: { kind: 'nbucks', itemId: 'nbucks', label: '150 N币', rarity: 'common', amount: 150 }, elite: { kind: 'attachment', itemId: 'emitter_comp_pop', label: '彩爆制退喷口', rarity: 'rare', amount: 1 } },
  5: { xpRequired: 1500, free: { kind: 'powerup', itemId: 'frag', label: '爆彩手雷 x2', rarity: 'rare', amount: 2 }, elite: { kind: 'skin', itemId: 'acid_pop', label: '酸柠波普 涂装', rarity: 'rare', amount: 1 } },
  6: { xpRequired: 1950, free: { kind: 'nbucks', itemId: 'nbucks', label: '180 N币', rarity: 'rare', amount: 180 }, elite: { kind: 'attachment', itemId: 'grip_angled_glide', label: '疾风斜握把', rarity: 'rare', amount: 1 } },
  7: { xpRequired: 2450, free: { kind: 'powerup', itemId: 'smoke', label: '霓虹烟雾 x2', rarity: 'common', amount: 2 }, elite: { kind: 'weapon', itemId: 'onyx', label: '黑曜脉冲', rarity: 'rare', amount: 1 } },
  8: { xpRequired: 3000, free: { kind: 'attachment', itemId: 'cell_cryo_vent', label: '冰雾快冷核心', rarity: 'rare', amount: 1 }, elite: { kind: 'nbucks', itemId: 'nbucks', label: '350 N币', rarity: 'epic', amount: 350 } },
  9: { xpRequired: 3600, free: { kind: 'nbucks', itemId: 'nbucks', label: '220 N币', rarity: 'rare', amount: 220 }, elite: { kind: 'tagcard', itemId: 'toxic_splash', label: '荧光泼溅 名片', rarity: 'epic', amount: 1 } },
  10: { xpRequired: 4250, free: { kind: 'powerup', itemId: 'cooldown', label: '冰冷急冻 x3', rarity: 'rare', amount: 3 }, elite: { kind: 'skin', itemId: 'coral_rush', label: '珊瑚狂飙 涂装', rarity: 'epic', amount: 1 } },
  11: { xpRequired: 4950, free: { kind: 'nbucks', itemId: 'nbucks', label: '260 N币', rarity: 'rare', amount: 260 }, elite: { kind: 'attachment', itemId: 'emitter_choke_splash', label: '聚能收束管', rarity: 'epic', amount: 1 } },
  12: { xpRequired: 5700, free: { kind: 'attachment', itemId: 'laser_lime_snap', label: '酸柠瞬锁激光', rarity: 'rare', amount: 1 }, elite: { kind: 'weapon', itemId: 'squall', label: '暴风连喷', rarity: 'epic', amount: 1 } },
  13: { xpRequired: 6500, free: { kind: 'nbucks', itemId: 'nbucks', label: '320 N币', rarity: 'epic', amount: 320 }, elite: { kind: 'skin', itemId: 'obsidian_chrome', label: '黑曜液铬 涂装', rarity: 'epic', amount: 1 } },
  14: { xpRequired: 7400, free: { kind: 'powerup', itemId: 'frag', label: '爆彩手雷 x4', rarity: 'epic', amount: 4 }, elite: { kind: 'tagcard', itemId: 'solar_flare', label: '曜阳爆裂 名片', rarity: 'legendary', amount: 1 } },
  15: { xpRequired: 8400, free: { kind: 'nbucks', itemId: 'nbucks', label: '500 N币', rarity: 'legendary', amount: 500 }, elite: { kind: 'skin', itemId: 'solar_gold', label: '曜阳流金 涂装', rarity: 'legendary', amount: 1 } },
};

function getServerRankForXp(xp) {
  const safe = Math.max(0, Number.isFinite(xp) ? Math.floor(xp) : 0);
  let cur = SERVER_RANK_TIERS[0];
  for (const t of SERVER_RANK_TIERS) {
    if (safe >= t.minXp) cur = t;
    else break;
  }
  return cur;
}

function sanitizeGoogleAvatar(url) {
  return typeof url === 'string' && url.length <= 512 && GOOGLE_AVATAR_RE.test(url) ? url : '';
}

function serializeTimestampIso(val, fallbackIso) {
  if (val && typeof val.toDate === 'function') {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length >= 10) {
    return val;
  }
  return fallbackIso;
}

function serializeProfileForJson(profile) {
  const nowIso = new Date().toISOString();
  return {
    ...profile,
    createdAt: serializeTimestampIso(profile.createdAt, nowIso),
    updatedAt: serializeTimestampIso(profile.updatedAt, nowIso),
  };
}

function sumPromotionBonus(prevRank, newRank) {
  let bonus = 0;
  for (const t of SERVER_RANK_TIERS) {
    if (t.level > prevRank && t.level <= newRank) {
      bonus += t.promotionBucks;
    }
  }
  return bonus;
}

function makeServerStarterProfile(uid, displayName, photoURL, nowTs) {
  const safeName = sanitizeText(displayName || '派对玩家', 40) || '派对玩家';
  return {
    uid,
    displayName: safeName,
    photoURL: sanitizeGoogleAvatar(photoURL),
    xp: 0,
    passXp: 0,
    rank: 1,
    nBucks: 500,
    elitePass: false,
    equippedWeaponId: 'viper',
    equippedAttachments: {
      optic: 'optic_iron_holo',
      emitter: 'emitter_std',
      grip: 'grip_tact',
      laser: 'laser_cyan',
      cell: 'cell_std',
    },
    equippedSkinId: 'graffiti_party',
    equippedTagCardId: 'neon_king',
    ownedWeaponIds: ['viper'],
    ownedAttachmentIds: ['optic_iron_holo', 'emitter_std', 'grip_tact', 'laser_cyan', 'cell_std'],
    ownedSkinIds: ['graffiti_party'],
    ownedTagCardIds: ['neon_king'],
    powerUpInventory: { flashbang: 3, frag: 3, smoke: 2, cooldown: 3 },
    bestWave: 0,
    totalTags: 0,
    matchesPlayed: 0,
    matchesWon: 0,
    claimedFreeTiers: [],
    claimedEliteTiers: [],
    lowFlashMode: false,
    projectileStyle: 'paintball',
    createdAt: nowTs,
    updatedAt: nowTs,
  };
}

function buildLeaderboardEntry(profile, verifiedPicture, nowTs) {
  const safeAvatar =
    verifiedPicture !== undefined
      ? sanitizeGoogleAvatar(verifiedPicture)
      : sanitizeGoogleAvatar(profile.photoURL);
  return {
    uid: String(profile.uid || '').slice(0, 128),
    displayName: sanitizeText(profile.displayName || '派对玩家', 40, '派对玩家'),
    photoURL: safeAvatar,
    xp: Math.max(0, Math.min(50000000, Math.floor(Number(profile.xp) || 0))),
    rank: Math.max(1, Math.min(50, Math.floor(Number(profile.rank) || 1))),
    totalTags: Math.max(0, Math.min(1000000, Math.floor(Number(profile.totalTags) || 0))),
    bestWave: Math.max(0, Math.min(500, Math.floor(Number(profile.bestWave) || 0))),
    matchesWon: Math.max(0, Math.min(1000000, Math.floor(Number(profile.matchesWon) || 0))),
    equippedTagCardId: hasOwn(SERVER_TAG_CARDS, profile.equippedTagCardId)
      ? profile.equippedTagCardId
      : 'neon_king',
    updatedAt: nowTs,
  };
}

function serverRollCrate(tier, profile) {
  const def = hasOwn(SERVER_CRATES, tier) ? SERVER_CRATES[tier] : SERVER_CRATES.common;
  const r = crypto.randomInt(0, 10000) / 100;
  let cum = 0;
  let rolled = 'common';
  for (const key of SERVER_RARITY_ORDER) {
    cum += def.odds[key];
    if (r < cum) {
      rolled = key;
      break;
    }
  }
  const ownedW = new Set(profile.ownedWeaponIds || []);
  const ownedA = new Set(profile.ownedAttachmentIds || []);
  const ownedS = new Set(profile.ownedSkinIds || []);
  const ownedT = new Set(profile.ownedTagCardIds || []);

  const poolFor = (rarity) => {
    const out = [];
    for (const [id, v] of Object.entries(SERVER_WEAPONS)) {
      if (v.rarity === rarity && !ownedW.has(id)) out.push({ kind: 'weapon', itemId: id, label: v.cnName, rarity, amount: 1 });
    }
    for (const [id, v] of Object.entries(SERVER_ATTACHMENTS)) {
      if (v.rarity === rarity && !ownedA.has(id)) out.push({ kind: 'attachment', itemId: id, label: v.cnName, rarity, amount: 1 });
    }
    for (const [id, v] of Object.entries(SERVER_SKINS)) {
      if (v.rarity === rarity && !ownedS.has(id)) out.push({ kind: 'skin', itemId: id, label: `${v.cnName} 涂装`, rarity, amount: 1 });
    }
    for (const [id, v] of Object.entries(SERVER_TAG_CARDS)) {
      if (v.rarity === rarity && !ownedT.has(id)) out.push({ kind: 'tagcard', itemId: id, label: `${v.cnName} 名片`, rarity, amount: 1 });
    }
    return out;
  };

  let pool = poolFor(rolled);
  if (pool.length === 0) {
    const idx = SERVER_RARITY_ORDER.indexOf(rolled);
    for (let off = 1; off < SERVER_RARITY_ORDER.length && pool.length === 0; off++) {
      if (idx + off < SERVER_RARITY_ORDER.length) pool = poolFor(SERVER_RARITY_ORDER[idx + off]);
      if (pool.length === 0 && idx - off >= 0) pool = poolFor(SERVER_RARITY_ORDER[idx - off]);
    }
  }
  if (pool.length > 0 && !(tier === 'common' && rolled === 'common' && crypto.randomInt(0, 100) < 18)) {
    return pool[crypto.randomInt(0, pool.length)];
  }
  if (rolled === 'common' && crypto.randomInt(0, 100) < 50) {
    const ids = Object.keys(SERVER_POWER_UPS);
    const pid = ids[crypto.randomInt(0, ids.length)];
    return { kind: 'powerup', itemId: pid, label: `${SERVER_POWER_UPS[pid].cnName} x2`, rarity: 'common', amount: 2 };
  }
  const bucks = hasOwn(SERVER_DUP_BUCKS, rolled) ? SERVER_DUP_BUCKS[rolled] : 90;
  return { kind: 'nbucks', itemId: 'nbucks', label: `${bucks} N币`, rarity: rolled, amount: bucks };
}

function applyServerReward(profile, reward) {
  if (reward.kind === 'nbucks') {
    profile.nBucks = Math.min(10000000, profile.nBucks + reward.amount);
  } else if (reward.kind === 'weapon' && hasOwn(SERVER_WEAPONS, reward.itemId) && !profile.ownedWeaponIds.includes(reward.itemId)) {
    profile.ownedWeaponIds = [...profile.ownedWeaponIds, reward.itemId];
  } else if (reward.kind === 'attachment' && hasOwn(SERVER_ATTACHMENTS, reward.itemId) && !profile.ownedAttachmentIds.includes(reward.itemId)) {
    profile.ownedAttachmentIds = [...profile.ownedAttachmentIds, reward.itemId];
  } else if (reward.kind === 'skin' && hasOwn(SERVER_SKINS, reward.itemId) && !profile.ownedSkinIds.includes(reward.itemId)) {
    profile.ownedSkinIds = [...profile.ownedSkinIds, reward.itemId];
  } else if (reward.kind === 'tagcard' && hasOwn(SERVER_TAG_CARDS, reward.itemId) && !profile.ownedTagCardIds.includes(reward.itemId)) {
    profile.ownedTagCardIds = [...profile.ownedTagCardIds, reward.itemId];
  } else if (reward.kind === 'powerup' && hasOwn(SERVER_POWER_UPS, reward.itemId)) {
    profile.powerUpInventory[reward.itemId] = Math.min(999, (profile.powerUpInventory[reward.itemId] || 0) + reward.amount);
  }
}

function normalizeFiniteProfile(raw) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  const nBucks = Number(safe.nBucks);
  const xp = Number(safe.xp);
  const passXp = Number(safe.passXp);
  const matchesPlayed = Math.max(0, Math.min(1000000, Math.floor(Number(safe.matchesPlayed) || 0)));
  const matchesWon = Math.min(matchesPlayed, Math.max(0, Math.min(1000000, Math.floor(Number(safe.matchesWon) || 0))));
  const uniqStrings = (arr, maxLen, fallback) => {
    if (!Array.isArray(arr)) return fallback;
    const out = [];
    for (const v of arr) {
      if (typeof v === 'string' && v && !out.includes(v)) {
        out.push(v);
        if (out.length >= maxLen) break;
      }
    }
    return out.length > 0 ? out : fallback;
  };
  const uniqTiers = (arr) => {
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const v of arr) {
      const n = Math.trunc(Number(v));
      if (Number.isInteger(n) && n >= 1 && n <= 15 && !out.includes(n)) out.push(n);
    }
    return out;
  };
  const ownedWeaponIds = uniqStrings(safe.ownedWeaponIds, 23, ['viper']).filter((id) => hasOwn(SERVER_WEAPONS, id));
  if (ownedWeaponIds.length === 0) ownedWeaponIds.push('viper');
  const ownedAttachmentIds = uniqStrings(safe.ownedAttachmentIds, 20, ['optic_iron_holo', 'emitter_std', 'grip_tact', 'laser_cyan', 'cell_std']).filter((id) => hasOwn(SERVER_ATTACHMENTS, id));
  const ownedSkinIds = uniqStrings(safe.ownedSkinIds, 6, ['graffiti_party']).filter((id) => hasOwn(SERVER_SKINS, id));
  if (ownedSkinIds.length === 0) ownedSkinIds.push('graffiti_party');
  const ownedTagCardIds = uniqStrings(safe.ownedTagCardIds, 3, ['neon_king']).filter((id) => hasOwn(SERVER_TAG_CARDS, id));
  if (ownedTagCardIds.length === 0) ownedTagCardIds.push('neon_king');
  const equippedWeaponId = hasOwn(SERVER_WEAPONS, safe.equippedWeaponId) && ownedWeaponIds.includes(safe.equippedWeaponId)
    ? safe.equippedWeaponId
    : ownedWeaponIds[0];
  const equippedSkinId = hasOwn(SERVER_SKINS, safe.equippedSkinId) && ownedSkinIds.includes(safe.equippedSkinId)
    ? safe.equippedSkinId
    : ownedSkinIds[0];
  const equippedTagCardId = hasOwn(SERVER_TAG_CARDS, safe.equippedTagCardId) && ownedTagCardIds.includes(safe.equippedTagCardId)
    ? safe.equippedTagCardId
    : ownedTagCardIds[0];
  const rawAtt = safe.equippedAttachments && typeof safe.equippedAttachments === 'object' ? safe.equippedAttachments : {};
  const equippedAttachments = {};
  for (const slot of ['optic', 'emitter', 'grip', 'laser', 'cell']) {
    const val = rawAtt[slot];
    if (typeof val === 'string' && hasOwn(SERVER_ATTACHMENTS, val) && SERVER_ATTACHMENTS[val].slot === slot && ownedAttachmentIds.includes(val)) {
      equippedAttachments[slot] = val;
    }
  }
  const nowFallback = Timestamp.now();
  return {
    uid: typeof safe.uid === 'string' ? safe.uid.slice(0, 128) : '',
    displayName: sanitizeText(safe.displayName || '派对玩家', 40, '派对玩家'),
    photoURL: sanitizeGoogleAvatar(safe.photoURL),
    xp: Number.isFinite(xp) && xp >= 0 ? Math.min(50000000, Math.floor(xp)) : 0,
    passXp: Number.isFinite(passXp) && passXp >= 0 ? Math.min(50000000, Math.floor(passXp)) : 0,
    rank: Math.max(1, Math.min(50, Math.floor(Number(safe.rank) || 1))),
    nBucks: Number.isFinite(nBucks) && nBucks >= 0 ? Math.min(10000000, Math.floor(nBucks)) : 0,
    elitePass: Boolean(safe.elitePass),
    equippedWeaponId,
    equippedAttachments,
    equippedSkinId,
    equippedTagCardId,
    ownedWeaponIds,
    ownedAttachmentIds,
    ownedSkinIds,
    ownedTagCardIds,
    powerUpInventory: {
      flashbang: Math.max(0, Math.min(999, Math.floor(Number(safe.powerUpInventory?.flashbang) || 0))),
      frag: Math.max(0, Math.min(999, Math.floor(Number(safe.powerUpInventory?.frag) || 0))),
      smoke: Math.max(0, Math.min(999, Math.floor(Number(safe.powerUpInventory?.smoke) || 0))),
      cooldown: Math.max(0, Math.min(999, Math.floor(Number(safe.powerUpInventory?.cooldown) || 0))),
    },
    bestWave: Math.max(0, Math.min(500, Math.floor(Number(safe.bestWave) || 0))),
    totalTags: Math.max(0, Math.min(1000000, Math.floor(Number(safe.totalTags) || 0))),
    matchesPlayed,
    matchesWon,
    claimedFreeTiers: uniqTiers(safe.claimedFreeTiers),
    claimedEliteTiers: uniqTiers(safe.claimedEliteTiers),
    lowFlashMode: Boolean(safe.lowFlashMode),
    projectileStyle: safe.projectileStyle === 'laser' ? 'laser' : 'paintball',
    createdAt: safe.createdAt && typeof safe.createdAt.toMillis === 'function' ? safe.createdAt : nowFallback,
    updatedAt: safe.updatedAt && typeof safe.updatedAt.toMillis === 'function' ? safe.updatedAt : nowFallback,
  };
}

async function settleMultiplayerMatch(matchId, snapshot) {
  if (!adminDb || !snapshot || !Array.isArray(snapshot.entries)) return;
  const elapsedMs = snapshot.endedAt - snapshot.startedAt;
  if (elapsedMs < 20000) return;

  const nowTs = Timestamp.now();
  for (const entry of snapshot.entries) {
    if (!checkApiRate(`mp:${entry.uid}`, 20000, 20)) continue;

    const won =
      snapshot.mode === 'teams'
        ? Boolean(snapshot.winnerTeam && entry.team === snapshot.winnerTeam)
        : entry.placement === 1;

    let rewardBucks = 0;
    let rewardXp = 0;
    if (snapshot.humanCount >= 2) {
      rewardBucks = won ? 220 : 110;
      rewardXp = won ? 280 : 150;
    } else if (entry.tags >= 1) {
      // Bot-only match: reduced anti-farm rewards requiring at least 1 elimination
      rewardBucks = won ? 90 : 45;
      rewardXp = won ? 120 : 60;
    }
    if (rewardXp === 0) continue;

    const playerRef = adminDb.collection('players').doc(entry.uid);
    const lbRef = adminDb.collection('leaderboard').doc(entry.uid);
    const logRef = adminDb.collection('matchLogs').doc(`${matchId}_${entry.uid}`);

    try {
      await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(playerRef);
        const profile = snap.exists
          ? normalizeFiniteProfile(snap.data())
          : makeServerStarterProfile(entry.uid, entry.displayName, entry.picture, nowTs);

        const prevRank = getServerRankForXp(profile.xp).level;
        profile.nBucks = Math.min(10000000, profile.nBucks + rewardBucks);
        profile.xp = Math.min(50000000, profile.xp + rewardXp);
        profile.passXp = Math.min(50000000, profile.passXp + rewardXp);
        const nextRank = getServerRankForXp(profile.xp).level;
        if (nextRank > prevRank) {
          profile.nBucks = Math.min(10000000, profile.nBucks + sumPromotionBonus(prevRank, nextRank));
        }
        profile.rank = nextRank;
        profile.matchesPlayed = Math.min(1000000, (profile.matchesPlayed || 0) + 1);
        if (won) {
          profile.matchesWon = Math.min(profile.matchesPlayed, (profile.matchesWon || 0) + 1);
        }
        profile.totalTags = Math.min(1000000, (profile.totalTags || 0) + entry.tags);
        profile.updatedAt = nowTs;

        const matchLog = {
          ownerId: entry.uid,
          mode: snapshot.mode,
          projectileStyle: entry.projectileStyle,
          waveReached: 0,
          tags: entry.tags,
          deaths: entry.deaths,
          damageDealt: entry.damageDealt,
          placement: entry.placement,
          rewardBucks,
          rewardXp,
          weaponId: hasOwn(SERVER_WEAPONS, entry.weaponId) ? entry.weaponId : 'viper',
          roomCode: snapshot.code,
          playedAt: nowTs,
        };

        tx.set(playerRef, profile);
        tx.set(lbRef, buildLeaderboardEntry(profile, entry.picture, nowTs));
        tx.set(logRef, matchLog);
      });
    } catch (err) {
      console.error('MP settlement transaction error:', err instanceof Error ? err.message : 'unknown');
    }
  }
}

async function requireFirebaseUser(req, res) {
  if (!adminAuth || !adminDb) {
    res.status(503).json({ error: 'Cloud service unavailable' });
    return null;
  }
  const header = String(req.headers.authorization || '');
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Bearer token' });
    return null;
  }
  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty Bearer token' });
    return null;
  }
  try {
    return await adminAuth.verifyIdToken(token, true);
  } catch {
    res.status(401).json({ error: 'Invalid or expired auth token' });
    return null;
  }
}

app.post('/api/profile/sync-leaderboard', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  if (!checkApiRate(`sync_lb:${decoded.uid}`, 1000, 60)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const nowTs = Timestamp.now();
  const verifiedPic = sanitizeGoogleAvatar(decoded.picture || '');
  const playerRef = adminDb.collection('players').doc(decoded.uid);
  const lbRef = adminDb.collection('leaderboard').doc(decoded.uid);
  try {
    const profile = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(playerRef);
      const data = snap.exists
        ? normalizeFiniteProfile(snap.data())
        : makeServerStarterProfile(decoded.uid, decoded.name || '派对玩家', verifiedPic, nowTs);
      if (!snap.exists) tx.set(playerRef, data);
      tx.set(lbRef, buildLeaderboardEntry(data, verifiedPic, nowTs));
      return data;
    });
    res.json({ profile: serializeProfileForJson(profile) });
  } catch (err) {
    console.error('sync-leaderboard error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Failed to sync leaderboard' });
  }
});

app.post('/api/profile/purchase', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  if (!checkApiRate(`purchase:${decoded.uid}`, 300, 120)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const kind = req.body?.kind;
  if (typeof kind !== 'string') {
    return res.status(400).json({ error: '无效的商品参数' });
  }
  const itemId = typeof req.body?.itemId === 'string' ? req.body.itemId : '';
  if (kind !== 'crate' && !itemId) {
    return res.status(400).json({ error: '无效的商品参数' });
  }
  const crateTier = typeof req.body?.crateTier === 'string' ? req.body.crateTier : 'common';
  const nowTs = Timestamp.now();
  const verifiedPic = sanitizeGoogleAvatar(decoded.picture || '');
  const playerRef = adminDb.collection('players').doc(decoded.uid);
  const lbRef = adminDb.collection('leaderboard').doc(decoded.uid);

  try {
    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(playerRef);
      const profile = snap.exists
        ? normalizeFiniteProfile(snap.data())
        : makeServerStarterProfile(decoded.uid, decoded.name || '派对玩家', verifiedPic, nowTs);

      if (!Number.isFinite(profile.nBucks) || profile.nBucks < 0) {
        throw new Error('CORRUPT_BALANCE');
      }

      let reward = null;
      if (kind === 'weapon') {
        if (!hasOwn(SERVER_WEAPONS, itemId)) throw new Error('BAD_ITEM');
        const w = SERVER_WEAPONS[itemId];
        if (!profile.ownedWeaponIds.includes(itemId)) {
          if (profile.nBucks < w.cost) throw new Error('INSUFFICIENT_FUNDS');
          profile.nBucks -= w.cost;
          profile.ownedWeaponIds = [...profile.ownedWeaponIds, itemId];
        }
        profile.equippedWeaponId = itemId;
      } else if (kind === 'attachment') {
        if (!hasOwn(SERVER_ATTACHMENTS, itemId)) throw new Error('BAD_ITEM');
        const a = SERVER_ATTACHMENTS[itemId];
        if (!profile.ownedAttachmentIds.includes(itemId)) {
          if (profile.nBucks < a.cost) throw new Error('INSUFFICIENT_FUNDS');
          profile.nBucks -= a.cost;
          profile.ownedAttachmentIds = [...profile.ownedAttachmentIds, itemId];
        }
        profile.equippedAttachments[a.slot] = itemId;
      } else if (kind === 'skin') {
        if (!hasOwn(SERVER_SKINS, itemId)) throw new Error('BAD_ITEM');
        const s = SERVER_SKINS[itemId];
        if (!profile.ownedSkinIds.includes(itemId)) {
          if (profile.nBucks < s.cost) throw new Error('INSUFFICIENT_FUNDS');
          profile.nBucks -= s.cost;
          profile.ownedSkinIds = [...profile.ownedSkinIds, itemId];
        }
        profile.equippedSkinId = itemId;
      } else if (kind === 'tagcard') {
        if (!hasOwn(SERVER_TAG_CARDS, itemId)) throw new Error('BAD_ITEM');
        const t = SERVER_TAG_CARDS[itemId];
        if (!profile.ownedTagCardIds.includes(itemId)) {
          if (profile.nBucks < t.cost) throw new Error('INSUFFICIENT_FUNDS');
          profile.nBucks -= t.cost;
          profile.ownedTagCardIds = [...profile.ownedTagCardIds, itemId];
        }
        profile.equippedTagCardId = itemId;
      } else if (kind === 'powerup') {
        if (!hasOwn(SERVER_POWER_UPS, itemId)) throw new Error('BAD_ITEM');
        const curQty = profile.powerUpInventory[itemId] || 0;
        if (curQty + 2 > 999) throw new Error('INVENTORY_FULL');
        const p = SERVER_POWER_UPS[itemId];
        if (profile.nBucks < p.cost) throw new Error('INSUFFICIENT_FUNDS');
        profile.nBucks -= p.cost;
        profile.powerUpInventory[itemId] = curQty + 2;
      } else if (kind === 'crate') {
        if (!hasOwn(SERVER_CRATES, crateTier)) throw new Error('BAD_ITEM');
        const c = SERVER_CRATES[crateTier];
        if (profile.nBucks < c.cost) throw new Error('INSUFFICIENT_FUNDS');
        profile.nBucks -= c.cost;
        reward = serverRollCrate(crateTier, profile);
        applyServerReward(profile, reward);
      } else {
        throw new Error('BAD_KIND');
      }

      if (!Number.isFinite(profile.nBucks) || profile.nBucks < 0) {
        throw new Error('CORRUPT_BALANCE');
      }
      profile.updatedAt = nowTs;
      tx.set(playerRef, profile);
      tx.set(lbRef, buildLeaderboardEntry(profile, verifiedPic, nowTs));
      return { profile: serializeProfileForJson(profile), reward };
    });
    syncConnectedClientVerifiedProfile(decoded.uid, result.profile);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'INSUFFICIENT_FUNDS') return res.status(400).json({ error: 'N币不足' });
    if (msg === 'INVENTORY_FULL') return res.status(400).json({ error: '道具库存已达上限' });
    if (msg === 'BAD_ITEM' || msg === 'BAD_KIND' || msg === 'CORRUPT_BALANCE') {
      return res.status(400).json({ error: '无效的商品参数' });
    }
    console.error('purchase error:', msg || 'unknown');
    res.status(500).json({ error: 'Purchase transaction failed' });
  }
});

app.post('/api/profile/claim-pass', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  if (!checkApiRate(`claim_pass:${decoded.uid}`, 300, 60)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const level = req.body?.level;
  if (typeof level !== 'number' || !Number.isInteger(level) || !hasOwn(SERVER_PASS_TIERS, level)) {
    return res.status(400).json({ error: '无效的通行证等级' });
  }
  const rawTrack = req.body?.track;
  if (rawTrack !== 'free' && rawTrack !== 'elite') {
    return res.status(400).json({ error: '无效的通行证轨道参数' });
  }
  const tier = SERVER_PASS_TIERS[level];
  const nowTs = Timestamp.now();
  const verifiedPic = sanitizeGoogleAvatar(decoded.picture || '');
  const playerRef = adminDb.collection('players').doc(decoded.uid);
  const lbRef = adminDb.collection('leaderboard').doc(decoded.uid);

  try {
    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(playerRef);
      if (!snap.exists) throw new Error('NO_PROFILE');
      const profile = normalizeFiniteProfile(snap.data());
      if (profile.passXp < tier.xpRequired) throw new Error('LOCKED');

      let reward;
      if (rawTrack === 'elite') {
        if (!profile.elitePass) throw new Error('ELITE_REQUIRED');
        if (profile.claimedEliteTiers.includes(level)) throw new Error('ALREADY_CLAIMED');
        profile.claimedEliteTiers = [...profile.claimedEliteTiers, level];
        reward = tier.elite;
      } else {
        if (profile.claimedFreeTiers.includes(level)) throw new Error('ALREADY_CLAIMED');
        profile.claimedFreeTiers = [...profile.claimedFreeTiers, level];
        reward = tier.free;
      }
      applyServerReward(profile, reward);
      profile.updatedAt = nowTs;
      tx.set(playerRef, profile);
      tx.set(lbRef, buildLeaderboardEntry(profile, verifiedPic, nowTs));
      return { profile: serializeProfileForJson(profile), reward };
    });
    syncConnectedClientVerifiedProfile(decoded.uid, result.profile);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'LOCKED' || msg === 'ELITE_REQUIRED' || msg === 'ALREADY_CLAIMED' || msg === 'NO_PROFILE') {
      return res.status(400).json({ error: msg });
    }
    console.error('claim-pass error:', msg || 'unknown');
    res.status(500).json({ error: 'Claim failed' });
  }
});

app.post('/api/profile/use-powerup', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  if (!checkApiRate(`use_pu:${decoded.uid}`, 250, 180)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const powerUpId = req.body?.powerUpId;
  if (typeof powerUpId !== 'string' || !hasOwn(SERVER_POWER_UPS, powerUpId)) {
    return res.status(400).json({ error: '无效的道具 ID' });
  }
  const nowTs = Timestamp.now();
  const playerRef = adminDb.collection('players').doc(decoded.uid);
  try {
    const powerUpInventory = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(playerRef);
      if (!snap.exists) throw new Error('NO_PROFILE');
      const profile = normalizeFiniteProfile(snap.data());
      const cur = profile.powerUpInventory[powerUpId] || 0;
      if (cur <= 0) throw new Error('EMPTY');
      profile.powerUpInventory[powerUpId] = cur - 1;
      profile.updatedAt = nowTs;
      tx.set(playerRef, profile);
      return profile.powerUpInventory;
    });
    res.json({ powerUpInventory });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'EMPTY') return res.status(400).json({ error: '道具数量不足' });
    if (msg === 'NO_PROFILE') return res.status(404).json({ error: '存档不存在' });
    console.error('use-powerup error:', msg || 'unknown');
    res.status(500).json({ error: 'Failed to consume powerup' });
  }
});

app.post('/api/profile/start-solo', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  if (!checkApiRate(`solo_start:${decoded.uid}`, 3000, 30)) {
    return res.status(429).json({ error: '开局过于频繁，请稍候再试' });
  }

  const reqWeapon = typeof req.body?.weaponId === 'string' ? req.body.weaponId.trim() : 'viper';
  const projectileStyle = req.body?.projectileStyle === 'laser' ? 'laser' : 'paintball';
  let weaponId = 'viper';
  try {
    const snap = await adminDb.collection('players').doc(decoded.uid).get();
    const owned = snap.exists && Array.isArray(snap.data()?.ownedWeaponIds) ? snap.data().ownedWeaponIds : ['viper'];
    if (hasOwn(SERVER_WEAPONS, reqWeapon) && owned.includes(reqWeapon)) {
      weaponId = reqWeapon;
    }
  } catch {
    weaponId = 'viper';
  }

  const runId = crypto.randomUUID();
  const nowTs = Timestamp.now();
  const sessionRef = adminDb.collection('soloSessions').doc(decoded.uid);
  try {
    // Strictly one active solo session per UID (overwrites any previous unfinished run)
    await sessionRef.set({
      runId,
      uid: decoded.uid,
      weaponId,
      projectileStyle,
      verifiedWave: 1,
      verifiedTags: 0,
      verifiedDamage: 0,
      startedAt: nowTs,
      lastWaveAt: nowTs,
    });
    res.json({ runId });
  } catch (err) {
    console.error('start-solo error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Failed to create solo session' });
  }
});

app.post('/api/profile/checkpoint-solo', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  if (!checkApiRate(`solo_cp:${decoded.uid}`, 3500, 300)) {
    return res.status(429).json({ error: '波次上报过于频繁' });
  }
  const runId = typeof req.body?.runId === 'string' ? req.body.runId.trim() : '';
  const waveCleared = req.body?.waveCleared;
  if (
    !UUID_RE.test(runId) ||
    typeof waveCleared !== 'number' ||
    !Number.isInteger(waveCleared) ||
    waveCleared < 1 ||
    waveCleared > 100
  ) {
    return res.status(400).json({ error: '无效的波次校验参数' });
  }

  const sessionRef = adminDb.collection('soloSessions').doc(decoded.uid);
  try {
    const nextWave = await adminDb.runTransaction(async (tx) => {
      const sessionSnap = await tx.get(sessionRef);
      if (!sessionSnap.exists) throw new Error('BAD_SESSION');
      const session = sessionSnap.data();
      if (!session || session.uid !== decoded.uid || session.runId !== runId || session.verifiedWave !== waveCleared) {
        throw new Error('BAD_WAVE');
      }
      const lastMs =
        session.lastWaveAt && typeof session.lastWaveAt.toMillis === 'function'
          ? session.lastWaveAt.toMillis()
          : 0;
      if (Date.now() - lastMs < 3500) {
        throw new Error('TOO_FAST');
      }
      const tagsDelta = Math.round(clamp(Math.trunc(Number(req.body?.tagsDelta) || 1), 1, Math.min(30, 4 + waveCleared * 2)));
      const damageDelta = Math.round(clamp(Math.trunc(Number(req.body?.damageDelta) || 0), 0, tagsDelta * 1200 + waveCleared * 800));
      const updatedWave = Math.min(100, waveCleared + 1);
      tx.update(sessionRef, {
        verifiedWave: updatedWave,
        verifiedTags: Math.min(120, (Number(session.verifiedTags) || 0) + tagsDelta),
        verifiedDamage: Math.min(200000, (Number(session.verifiedDamage) || 0) + damageDelta),
        lastWaveAt: Timestamp.now(),
      });
      return updatedWave;
    });
    res.json({ ok: true, verifiedWave: nextWave });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'BAD_SESSION' || msg === 'BAD_WAVE' || msg === 'TOO_FAST') {
      return res.status(400).json({ error: '波次校验未通过' });
    }
    console.error('checkpoint-solo error:', msg || 'unknown');
    res.status(500).json({ error: 'Failed to checkpoint solo wave' });
  }
});

app.post('/api/profile/finish-solo', async (req, res) => {
  const decoded = await requireFirebaseUser(req, res);
  if (!decoded) return;
  // Rate-limit BEFORE reading or deleting the active session so 429 doesn't burn a valid run
  if (!checkApiRate(`solo_finish:${decoded.uid}`, 5000, 15)) {
    return res.status(429).json({ error: '结算过于频繁，请稍后再试' });
  }
  const runId = typeof req.body?.runId === 'string' ? req.body.runId.trim() : '';
  if (!UUID_RE.test(runId)) {
    return res.status(400).json({ error: '无效或已结算的对局会话' });
  }

  const nowTs = Timestamp.now();
  const verifiedPic = sanitizeGoogleAvatar(decoded.picture || '');
  const sessionRef = adminDb.collection('soloSessions').doc(decoded.uid);
  const playerRef = adminDb.collection('players').doc(decoded.uid);
  const lbRef = adminDb.collection('leaderboard').doc(decoded.uid);
  const logRef = adminDb.collection('matchLogs').doc(`solo_${runId}`);

  try {
    const result = await adminDb.runTransaction(async (tx) => {
      // ALL reads MUST execute before ANY writes in Firestore transactions
      const sessionSnap = await tx.get(sessionRef);
      const snap = await tx.get(playerRef);

      if (!sessionSnap.exists) throw new Error('BAD_SESSION');
      const session = sessionSnap.data();
      if (!session || session.uid !== decoded.uid || session.runId !== runId) {
        throw new Error('BAD_SESSION');
      }

      const startedMs =
        session.startedAt && typeof session.startedAt.toMillis === 'function'
          ? session.startedAt.toMillis()
          : Date.now();
      const elapsedSec = Math.max(0, (Date.now() - startedMs) / 1000);
      if (elapsedSec < 10) {
        tx.delete(sessionRef);
        return { skipped: true, rewardBucks: 0, rewardXp: 0, promotedToRank: null };
      }

      const rawDeaths = Number(req.body?.deaths);
      const deaths = Number.isFinite(rawDeaths) ? Math.max(0, Math.min(50, Math.trunc(rawDeaths))) : 1;
      const verifiedWaveCap = Math.max(1, Math.min(100, Number(session.verifiedWave) || 1));
      const verifiedTagsCap = Math.min(120, (Number(session.verifiedTags) || 0) + 8);
      const tags = Math.max(0, Math.min(120, Math.trunc(Number(req.body?.tags) || 0), verifiedTagsCap, 3 + Math.floor(elapsedSec * 0.8)));
      const waveReached = Math.max(
        1,
        Math.min(100, Math.trunc(Number(req.body?.waveReached) || 1), verifiedWaveCap, 1 + Math.floor(elapsedSec / 10)),
      );
      const damageCap = Math.min(200000, Math.max(400, tags * 1200 + waveReached * 600));
      const damageDealt = Math.max(0, Math.min(damageCap, Math.trunc(Number(req.body?.damageDealt) || 0)));

      const rewardBucks = Math.min(900, Math.max(25, waveReached * 22 + tags * 8));
      const rewardXp = Math.min(1500, Math.max(40, waveReached * 35 + tags * 14));

      const profile = snap.exists
        ? normalizeFiniteProfile(snap.data())
        : makeServerStarterProfile(decoded.uid, decoded.name || '派对玩家', verifiedPic, nowTs);

      const prevRank = getServerRankForXp(profile.xp).level;
      profile.nBucks = Math.min(10000000, profile.nBucks + rewardBucks);
      profile.xp = Math.min(50000000, profile.xp + rewardXp);
      profile.passXp = Math.min(50000000, profile.passXp + rewardXp);
      const nextRank = getServerRankForXp(profile.xp).level;
      let promotedToRank = null;
      if (nextRank > prevRank) {
        profile.nBucks = Math.min(10000000, profile.nBucks + sumPromotionBonus(prevRank, nextRank));
        promotedToRank = nextRank;
      }
      profile.rank = nextRank;
      profile.matchesPlayed = Math.min(1000000, (profile.matchesPlayed || 0) + 1);
      profile.totalTags = Math.min(1000000, (profile.totalTags || 0) + tags);
      if (waveReached > (profile.bestWave || 0)) {
        profile.bestWave = Math.min(500, waveReached);
      }
      profile.updatedAt = nowTs;

      const verifiedWeapon =
        hasOwn(SERVER_WEAPONS, session.weaponId) && profile.ownedWeaponIds.includes(session.weaponId)
          ? session.weaponId
          : 'viper';

      const matchLog = {
        ownerId: decoded.uid,
        mode: 'solo',
        projectileStyle: session.projectileStyle === 'laser' ? 'laser' : 'paintball',
        waveReached,
        tags,
        deaths,
        damageDealt,
        placement: 1,
        rewardBucks,
        rewardXp,
        weaponId: verifiedWeapon,
        roomCode: '',
        playedAt: nowTs,
      };

      // ALL writes executed after ALL reads
      tx.delete(sessionRef);
      tx.set(playerRef, profile);
      tx.set(lbRef, buildLeaderboardEntry(profile, verifiedPic, nowTs));
      tx.set(logRef, matchLog);
      return {
        profile: serializeProfileForJson(profile),
        matchLogId: logRef.id,
        rewardBucks,
        rewardXp,
        promotedToRank,
      };
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'BAD_SESSION') {
      return res.status(400).json({ error: '无效或已结算的对局会话' });
    }
    console.error('finish-solo error:', msg || 'unknown');
    res.status(500).json({ error: 'Failed to settle solo match' });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use(
  express.static(distDir, {
    index: false,
    setHeaders: (res, filePath) => {
      const ext = path.extname(filePath).toLowerCase();
      if (MIME_TYPES[ext]) {
        res.setHeader('Content-Type', MIME_TYPES[ext]);
      }
    },
  }),
);

// SPA fallback for non-/api non-/ws GET requests
app.get('*', (req, res) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const indexPath = path.join(distDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.sendFile(indexPath);
    return;
  }
  res.status(404).send('Build output not found. Run npm run build first.');
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const reqHost = req.headers.host || '';
      const isLocalDev =
        !process.env.K_SERVICE &&
        (parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1');
      if (parsedOrigin.host !== reqHost && !isLocalDev) {
        ws.close(1008, 'Forbidden origin');
        return;
      }
    } catch {
      ws.close(1008, 'Invalid origin');
      return;
    }
  }

  if (clients.size >= MAX_WS_CLIENTS) {
    ws.close(1013, 'Server busy');
    return;
  }

  const xff = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const remoteIp =
    (process.env.K_SERVICE && xff.length > 0 ? xff[xff.length - 1] : '') ||
    req.socket?.remoteAddress ||
    'unknown';
  const curIpCount = ipCounts.get(remoteIp) || 0;
  if (curIpCount >= MAX_WS_PER_IP) {
    ws.close(1008, 'Too many connections');
    return;
  }
  ipCounts.set(remoteIp, curIpCount + 1);

  clientSeq += 1;
  const clientId = `p_${clientSeq.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const client = {
    id: clientId,
    ws,
    remoteIp,
    roomCode: null,
    firebaseUid: null,
    firebaseName: '',
    firebasePicture: '',
    authExpiresAt: 0,
    authEpoch: 0,
    lastAuthAt: 0,
    msgWindowAt: Date.now(),
    msgCount: 0,
    verifiedProfile: null,
    lastFireAt: 0,
    lastPowerUpAt: 0,
    lastChatAt: 0,
    isAlive: true,
  };
  clients.set(clientId, client);

  sendJson(ws, { type: 'welcome', clientId, serverTime: Date.now() });

  ws.on('pong', () => {
    client.isAlive = true;
  });

  ws.on('message', (data) => {
    handleClientMessage(client, data);
  });

  ws.on('close', () => {
    client.authEpoch = (client.authEpoch || 0) + 1;
    removePlayerFromRoom(clientId, false);
    clients.delete(clientId);
    const left = (ipCounts.get(remoteIp) || 1) - 1;
    if (left <= 0) ipCounts.delete(remoteIp);
    else ipCounts.set(remoteIp, left);
  });

  ws.on('error', () => {
    // 'close' event will clean up client state
  });
});

const heartbeatTimer = setInterval(() => {
  pruneApiRateLimits();
  for (const client of clients.values()) {
    if (!client.isAlive) {
      client.ws.terminate();
      continue;
    }
    client.isAlive = false;
    try {
      client.ws.ping();
    } catch {
      client.ws.terminate();
    }
  }
}, 30000);

wss.on('close', () => {
  clearInterval(heartbeatTimer);
  for (const room of rooms.values()) {
    stopRoomLoop(room);
  }
});

function shutdown() {
  clearInterval(heartbeatTimer);
  for (const room of rooms.values()) {
    stopRoomLoop(room);
  }
  wss.close(() => {
    server.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(port, host, () => {
  console.log(`NEON TAG AR server running at http://localhost:${port}`);
});
