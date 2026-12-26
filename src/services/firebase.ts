import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { createDefaultProfile, getRankForXp } from '../data/progression';
import type {
  AttachmentSlot,
  EquippedAttachments,
  LeaderboardEntry,
  MatchLog,
  PlayerProfile,
  PowerUpId,
  ProjectileStyle,
  SupplyCrateTier,
  SupplyDropReward,
} from '../types/game';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
    }[];
  };
}

export interface GoogleSignInResult {
  user: User | null;
  needsBrowserOpen: boolean;
  standaloneUrl: string;
  errorMessage: string | null;
}

export interface StoredMatchLog extends MatchLog {
  id: string;
}

const VALID_ATTACHMENT_SLOTS: AttachmentSlot[] = ['optic', 'emitter', 'grip', 'laser', 'cell'];
const VALID_POWERUP_IDS: PowerUpId[] = ['flashbang', 'frag', 'smoke', 'cooldown'];
const GOOGLE_AVATAR_RE = /^https:\/\/lh[3-6]\.googleusercontent\.com\/[^\s]+$/;
const ISO_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}.*$/;
const inflightProfileLoads = new Map<string, Promise<PlayerProfile>>();
const POPUP_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/unauthorized-domain',
]);

function getStandaloneUrlWithoutRedirect(): string {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function normalizeLocalhostUrl(): string {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
    window.location.replace(url.toString());
  }
  return url.toString();
}

export function isEmbeddedIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  const standaloneUrl = getStandaloneUrlWithoutRedirect();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const credential = await signInWithPopup(auth, provider);
    return {
      user: credential.user,
      needsBrowserOpen: false,
      standaloneUrl,
      errorMessage: null,
    };
  } catch (err: unknown) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    if (POPUP_FALLBACK_CODES.has(code)) {
      const errorMessage =
        code === 'auth/unauthorized-domain'
          ? '当前域名尚未授权弹窗登录，请在独立浏览器窗口打开并登录 (Unauthorized domain).'
          : code === 'auth/popup-blocked'
            ? '登录弹窗被拦截，请点击下方按钮在浏览器中打开登录 (Popup blocked).'
            : '登录弹窗已关闭或被取消，请重试或在独立浏览器中打开登录 (Sign-in popup cancelled).';
      return {
        user: null,
        needsBrowserOpen: true,
        standaloneUrl,
        errorMessage,
      };
    }

    const fallbackMsg = err instanceof Error ? err.message : 'Google 登录失败，请稍后重试。';
    return {
      user: null,
      needsBrowserOpen: isEmbeddedIframe(),
      standaloneUrl,
      errorMessage: fallbackMsg,
    };
  }
}

export async function ensureSignedIn(): Promise<GoogleSignInResult> {
  const standaloneUrl = getStandaloneUrlWithoutRedirect();
  if (auth.currentUser) {
    return {
      user: auth.currentUser,
      needsBrowserOpen: false,
      standaloneUrl,
      errorMessage: null,
    };
  }
  return signInWithGoogle();
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuth(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

function clampNumber(val: unknown, min: number, max: number, fallback = min): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function clampInt(val: unknown, min: number, max: number, fallback = min): number {
  return Math.round(clampNumber(val, min, max, fallback));
}

function sanitizeId(val: unknown, fallback: string, maxLen = 40): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizePhotoUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (trimmed.length > 512) return '';
  if (trimmed === '' || GOOGLE_AVATAR_RE.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function tsToIso(val: unknown, fallback: string): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate?: unknown }).toDate === 'function') {
    const d = (val as { toDate: () => Date }).toDate();
    if (d instanceof Date && Number.isFinite(d.getTime())) {
      return d.toISOString();
    }
  }
  if (typeof val === 'string' && val.length >= 10 && val.length <= 40 && ISO_DATE_RE.test(val)) {
    return val;
  }
  return fallback;
}

function sanitizeIsoDate(val: unknown, fallback: string): string {
  return tsToIso(val, fallback);
}

function sanitizeUniqueStrings(arr: unknown, maxLen: number, itemMaxLen = 64): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, itemMaxLen);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxLen) break;
  }
  return out;
}

function sanitizeUniqueInts(arr: unknown, maxLen: number): number[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of arr) {
    const num = Math.trunc(Number(item));
    if (!Number.isFinite(num) || seen.has(num)) continue;
    seen.add(num);
    out.push(num);
    if (out.length >= maxLen) break;
  }
  return out;
}

function sanitizeAttachments(raw: unknown): EquippedAttachments {
  const result: EquippedAttachments = {};
  if (!raw || typeof raw !== 'object') return result;
  const src = raw as Record<string, unknown>;
  for (const slot of VALID_ATTACHMENT_SLOTS) {
    const value = src[slot];
    if (typeof value === 'string' && value.trim().length > 0) {
      result[slot] = value.trim().slice(0, 40);
    }
  }
  return result;
}

function sanitizePowerUpInventory(raw: unknown): Record<PowerUpId, number> {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result = {} as Record<PowerUpId, number>;
  for (const id of VALID_POWERUP_IDS) {
    result[id] = clampInt(src[id], 0, 999, 0);
  }
  return result;
}

function sanitizeProjectileStyle(raw: unknown): ProjectileStyle {
  return raw === 'laser' ? 'laser' : 'paintball';
}

function sanitizeProfileForWrite(profile: PlayerProfile, nowIso: string): PlayerProfile {
  const xp = clampInt(profile.xp, 0, 50_000_000, 0);
  const derivedRank = getRankForXp(xp).level;
  const rank = clampInt(derivedRank || profile.rank, 1, 50, 1);

  return {
    uid: sanitizeId(profile.uid, '', 128),
    displayName: sanitizeId(profile.displayName, '派对玩家', 40),
    photoURL: sanitizePhotoUrl(profile.photoURL),
    xp,
    passXp: clampInt(profile.passXp, 0, 50_000_000, 0),
    rank,
    nBucks: clampInt(profile.nBucks, 0, 10_000_000, 0),
    elitePass: Boolean(profile.elitePass),
    equippedWeaponId: sanitizeId(profile.equippedWeaponId, 'viper', 40),
    equippedAttachments: sanitizeAttachments(profile.equippedAttachments),
    equippedSkinId: sanitizeId(profile.equippedSkinId, 'graffiti_party', 40),
    equippedTagCardId: sanitizeId(profile.equippedTagCardId, 'neon_king', 40),
    ownedWeaponIds: sanitizeUniqueStrings(profile.ownedWeaponIds, 23, 40),
    ownedAttachmentIds: sanitizeUniqueStrings(profile.ownedAttachmentIds, 20, 64),
    ownedSkinIds: sanitizeUniqueStrings(profile.ownedSkinIds, 6, 40),
    ownedTagCardIds: sanitizeUniqueStrings(profile.ownedTagCardIds, 3, 40),
    powerUpInventory: sanitizePowerUpInventory(profile.powerUpInventory),
    bestWave: clampInt(profile.bestWave, 0, 500, 0),
    totalTags: clampInt(profile.totalTags, 0, 1_000_000, 0),
    matchesPlayed: clampInt(profile.matchesPlayed, 0, 1_000_000, 0),
    matchesWon: Math.min(
      clampInt(profile.matchesPlayed, 0, 1_000_000, 0),
      clampInt(profile.matchesWon, 0, 1_000_000, 0),
    ),
    claimedFreeTiers: sanitizeUniqueInts(profile.claimedFreeTiers, 15).filter((n) => n >= 1 && n <= 15),
    claimedEliteTiers: sanitizeUniqueInts(profile.claimedEliteTiers, 15).filter((n) => n >= 1 && n <= 15),
    lowFlashMode: Boolean(profile.lowFlashMode),
    projectileStyle: sanitizeProjectileStyle(profile.projectileStyle),
    createdAt: sanitizeIsoDate(profile.createdAt, nowIso),
    updatedAt: nowIso,
  };
}

function hydrateProfile(uid: string, raw: Partial<PlayerProfile>): PlayerProfile {
  const nowIso = new Date().toISOString();
  const base = createDefaultProfile(
    uid,
    typeof raw.displayName === 'string' ? raw.displayName : '派对玩家',
    typeof raw.photoURL === 'string' ? raw.photoURL : '',
  );
  const xp = clampInt(raw.xp ?? base.xp, 0, 50_000_000, 0);
  const matchesPlayed = clampInt(raw.matchesPlayed ?? base.matchesPlayed, 0, 1_000_000, 0);
  return {
    ...base,
    ...raw,
    uid,
    photoURL: sanitizePhotoUrl(raw.photoURL ?? base.photoURL),
    xp,
    passXp: clampInt(raw.passXp ?? base.passXp, 0, 50_000_000, 0),
    rank: clampInt(raw.rank ?? getRankForXp(xp).level, 1, 50, 1),
    nBucks: clampInt(raw.nBucks ?? base.nBucks, 0, 10_000_000, 0),
    bestWave: clampInt(raw.bestWave ?? base.bestWave, 0, 500, 0),
    totalTags: clampInt(raw.totalTags ?? base.totalTags, 0, 1_000_000, 0),
    matchesPlayed,
    matchesWon: Math.min(matchesPlayed, clampInt(raw.matchesWon ?? base.matchesWon, 0, 1_000_000, 0)),
    equippedAttachments: sanitizeAttachments(raw.equippedAttachments ?? base.equippedAttachments),
    powerUpInventory: sanitizePowerUpInventory(raw.powerUpInventory ?? base.powerUpInventory),
    ownedWeaponIds: sanitizeUniqueStrings(raw.ownedWeaponIds ?? base.ownedWeaponIds, 23, 40),
    ownedAttachmentIds: sanitizeUniqueStrings(
      raw.ownedAttachmentIds ?? base.ownedAttachmentIds,
      20,
      64,
    ),
    ownedSkinIds: sanitizeUniqueStrings(raw.ownedSkinIds ?? base.ownedSkinIds, 6, 40),
    ownedTagCardIds: sanitizeUniqueStrings(raw.ownedTagCardIds ?? base.ownedTagCardIds, 3, 40),
    claimedFreeTiers: sanitizeUniqueInts(raw.claimedFreeTiers ?? [], 15).filter((n) => n >= 1 && n <= 15),
    claimedEliteTiers: sanitizeUniqueInts(raw.claimedEliteTiers ?? [], 15).filter((n) => n >= 1 && n <= 15),
    lowFlashMode: Boolean(raw.lowFlashMode),
    projectileStyle: sanitizeProjectileStyle(raw.projectileStyle ?? base.projectileStyle),
    createdAt: tsToIso(raw.createdAt, nowIso),
    updatedAt: tsToIso(raw.updatedAt, nowIso),
  };
}

async function authFetch<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required.');
  }
  const token = await user.getIdToken();
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function apiSyncLeaderboard(): Promise<PlayerProfile | null> {
  if (!auth.currentUser) return null;
  try {
    const res = await authFetch<{ profile: PlayerProfile }>('/api/profile/sync-leaderboard', {});
    return hydrateProfile(auth.currentUser.uid, res.profile);
  } catch (err) {
    console.warn('Leaderboard sync skipped:', err);
    return null;
  }
}

export async function apiPurchase(payload: {
  kind: 'weapon' | 'attachment' | 'skin' | 'tagcard' | 'powerup' | 'crate';
  itemId?: string;
  crateTier?: SupplyCrateTier;
}): Promise<{ profile: PlayerProfile; reward: SupplyDropReward | null }> {
  const user = auth.currentUser;
  if (!user) throw new Error('请先登录后再解锁或开启补给箱');
  const res = await authFetch<{ profile: PlayerProfile; reward: SupplyDropReward | null }>(
    '/api/profile/purchase',
    payload as Record<string, unknown>,
  );
  return {
    profile: hydrateProfile(user.uid, res.profile),
    reward: res.reward ?? null,
  };
}

export async function apiClaimPass(
  level: number,
  track: 'free' | 'elite' = 'free',
): Promise<{ profile: PlayerProfile; reward: SupplyDropReward }> {
  const user = auth.currentUser;
  if (!user) throw new Error('请先登录后再领取通行证奖励');
  const res = await authFetch<{ profile: PlayerProfile; reward: SupplyDropReward }>(
    '/api/profile/claim-pass',
    { level, track },
  );
  return {
    profile: hydrateProfile(user.uid, res.profile),
    reward: res.reward,
  };
}

export async function apiUsePowerUp(
  powerUpId: PowerUpId,
): Promise<{ powerUpInventory: Record<PowerUpId, number> }> {
  const user = auth.currentUser;
  if (!user) throw new Error('请先登录后再使用战术道具');
  const res = await authFetch<{ powerUpInventory: Record<PowerUpId, number> }>(
    '/api/profile/use-powerup',
    { powerUpId },
  );
  return {
    powerUpInventory: sanitizePowerUpInventory(res.powerUpInventory),
  };
}

export async function apiStartSolo(
  weaponId: string,
  projectileStyle: ProjectileStyle,
): Promise<{ runId: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error('请先登录后再开启云端单人局');
  return authFetch<{ runId: string }>('/api/profile/start-solo', { weaponId, projectileStyle });
}

export async function apiCheckpointSolo(payload: {
  runId: string;
  waveCleared: number;
  tagsDelta: number;
  damageDelta: number;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  await authFetch<{ ok: boolean; verifiedWave: number }>(
    '/api/profile/checkpoint-solo',
    payload as unknown as Record<string, unknown>,
  );
}

export async function apiFinishSolo(payload: {
  runId: string;
  waveReached: number;
  tags: number;
  deaths: number;
  damageDealt: number;
}): Promise<{
  profile?: PlayerProfile;
  skipped?: boolean;
  rewardBucks: number;
  rewardXp: number;
  promotedToRank: number | null;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('请先登录后再保存战绩');
  const res = await authFetch<{
    profile?: PlayerProfile;
    skipped?: boolean;
    rewardBucks: number;
    rewardXp: number;
    promotedToRank: number | null;
  }>('/api/profile/finish-solo', payload as unknown as Record<string, unknown>);
  return {
    ...res,
    profile: res.profile ? hydrateProfile(user.uid, res.profile) : undefined,
  };
}

export async function reloadProfile(): Promise<PlayerProfile | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  const path = `players/${currentUser.uid}`;
  try {
    const snap = await getDoc(doc(db, 'players', currentUser.uid));
    if (!snap.exists()) return null;
    return hydrateProfile(currentUser.uid, snap.data() as Partial<PlayerProfile>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function loadOrCreateProfile(user: User): Promise<PlayerProfile> {
  const existing = inflightProfileLoads.get(user.uid);
  if (existing) return existing;

  const task = (async () => {
    const path = `players/${user.uid}`;
    const ref = doc(db, 'players', user.uid);

    let snap;
    try {
      snap = await getDoc(ref);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }

    let profile: PlayerProfile;
    if (snap.exists()) {
      profile = hydrateProfile(user.uid, snap.data() as Partial<PlayerProfile>);
    } else {
      const nowIso = new Date().toISOString();
      const initial = sanitizeProfileForWrite(
        createDefaultProfile(user.uid, user.displayName || '派对玩家', user.photoURL || ''),
        nowIso,
      );
      try {
        await setDoc(ref, {
          ...initial,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
      profile = initial;
    }

    // Best-effort sync to public /leaderboard/{uid} via Admin SDK
    const synced = await apiSyncLeaderboard();
    return synced ?? profile;
  })().finally(() => {
    inflightProfileLoads.delete(user.uid);
  });

  inflightProfileLoads.set(user.uid, task);
  return task;
}

export async function saveProfilePreferences(profile: PlayerProfile): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== profile.uid) {
    throw new Error('Authentication required: signed-in user must match profile UID to save.');
  }

  const path = `players/${profile.uid}`;

  // Strictly send only owner-mutable fields permitted by firestore.rules (photoURL is immutable)
  const patch = {
    displayName: sanitizeId(profile.displayName, '派对玩家', 40),
    lowFlashMode: Boolean(profile.lowFlashMode),
    projectileStyle: sanitizeProjectileStyle(profile.projectileStyle),
    equippedWeaponId: sanitizeId(profile.equippedWeaponId, 'viper', 40),
    equippedAttachments: sanitizeAttachments(profile.equippedAttachments),
    equippedSkinId: sanitizeId(profile.equippedSkinId, 'graffiti_party', 40),
    equippedTagCardId: sanitizeId(profile.equippedTagCardId, 'neon_king', 40),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'players', currentUser.uid), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  // Best-effort leaderboard card refresh for displayName / equippedTagCardId
  void apiSyncLeaderboard();
}

export function subscribeLeaderboard(
  cb: (entries: LeaderboardEntry[]) => void,
  onError?: (err: Error) => void,
): () => void {
  let unsubSnapshot: Unsubscribe | null = null;

  const stopSnapshot = () => {
    if (unsubSnapshot) {
      unsubSnapshot();
      unsubSnapshot = null;
    }
  };

  const unsubAuth = onAuthStateChanged(auth, (user) => {
    stopSnapshot();
    if (!user) {
      cb([]);
      return;
    }

    const q = query(collection(db, 'leaderboard'), orderBy('xp', 'desc'), limit(25));
    unsubSnapshot = onSnapshot(
      q,
      (snapshot) => {
        const nowIso = new Date().toISOString();
        const rows: LeaderboardEntry[] = snapshot.docs.map((d) => {
          const data = d.data() as Partial<LeaderboardEntry>;
          const xp = clampInt(data.xp, 0, 50_000_000, 0);
          return {
            uid: d.id,
            displayName: sanitizeId(data.displayName, '派对玩家', 40),
            photoURL: sanitizePhotoUrl(data.photoURL),
            xp,
            rank: clampInt(data.rank ?? getRankForXp(xp).level, 1, 50, 1),
            totalTags: clampInt(data.totalTags, 0, 1_000_000, 0),
            bestWave: clampInt(data.bestWave, 0, 500, 0),
            matchesWon: clampInt(data.matchesWon, 0, 1_000_000, 0),
            equippedTagCardId: sanitizeId(data.equippedTagCardId, 'neon_king', 40),
            updatedAt: tsToIso(data.updatedAt, nowIso),
          };
        });
        cb(rows);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'leaderboard');
        } catch (formatted) {
          if (onError && formatted instanceof Error) {
            onError(formatted);
          }
        }
      },
    );
  });

  return () => {
    stopSnapshot();
    unsubAuth();
  };
}

export async function loadMatchHistory(limitCount = 20): Promise<StoredMatchLog[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required to load match history.');
  }

  const safeLimit = clampInt(limitCount, 1, 50, 20);
  const q = query(
    collection(db, 'matchLogs'),
    where('ownerId', '==', currentUser.uid),
    limit(safeLimit),
  );

  try {
    const snap = await getDocs(q);
    const nowIso = new Date().toISOString();
    const entries: StoredMatchLog[] = snap.docs.map((d) => {
      const data = d.data() as MatchLog & { playedAt?: unknown };
      return {
        id: d.id,
        ...data,
        playedAt: tsToIso(data.playedAt, nowIso),
      };
    });
    entries.sort((a, b) => b.playedAt.localeCompare(a.playedAt));
    return entries.slice(0, safeLimit);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'matchLogs');
  }
}
