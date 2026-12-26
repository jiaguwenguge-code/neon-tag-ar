export type WeaponClass = 'pistol' | 'smg' | 'rifle' | 'shotgun' | 'heavy';

export type AttachmentSlot = 'optic' | 'emitter' | 'grip' | 'laser' | 'cell';

export type PowerUpId = 'flashbang' | 'frag' | 'smoke' | 'cooldown';

export type DroneType = 'scout' | 'gunner' | 'titan';

export type BossId =
  | 'warden'
  | 'barrage'
  | 'grenadier'
  | 'hydra'
  | 'twins'
  | 'shade'
  | 'hoarder'
  | 'vulture'
  | 'camper'
  | 'cutlass'
  | 'boomer';

export type SupplyCrateTier = 'common' | 'rare' | 'epic' | 'legendary';

export type GameMode = 'solo' | 'ffa' | 'teams';

export type ProjectileStyle = 'laser' | 'paintball';

export type TeamId = 'cyan' | 'lime' | 'ffa';

export interface WeaponDef {
  id: string;
  name: string;
  cnName: string;
  weaponClass: WeaponClass;
  rarity: SupplyCrateTier;
  damage: number;
  fireRate: number; // shots per second
  heatPerShot: number; // 0..100
  coolingRate: number; // heat dissipated per second
  range: number; // meters
  spread: number; // radians
  pellets: number;
  blastRadius: number; // 0 for hitscan/single, >0 for AoE
  recoil: number; // visual kick intensity
  tracerColor: string;
  paintColor: string;
  unlockCost: number; // N-Bucks
  description: string;
  classified?: boolean;
  barrelLength?: number;
  bodyScale?: [number, number, number];
}

export interface AttachmentModifiers {
  damageMult?: number;
  fireRateMult?: number;
  heatMult?: number;
  coolingMult?: number;
  spreadMult?: number;
  recoilMult?: number;
  rangeMult?: number;
  zoomFov?: number; // for optics
}

export interface AttachmentDef {
  id: string;
  slot: AttachmentSlot;
  name: string;
  cnName: string;
  rarity: SupplyCrateTier;
  compatibleClasses: WeaponClass[];
  unlockCost: number;
  description: string;
  modifiers: AttachmentModifiers;
  visualColor: string;
  visualStyle: string;
}

export type EquippedAttachments = Partial<Record<AttachmentSlot, string>>;

export interface CosmeticSkinDef {
  id: string;
  name: string;
  cnName: string;
  rarity: SupplyCrateTier;
  unlockCost: number;
  primaryColor: string;
  accentColor: string;
  emissiveColor: string;
  useGraffitiTexture?: boolean;
  description: string;
}

export interface TagCardDef {
  id: string;
  name: string;
  cnName: string;
  rarity: SupplyCrateTier;
  unlockCost: number;
  imageUrl: string;
  accentColor: string;
  tagline: string;
}

export interface PowerUpDef {
  id: PowerUpId;
  name: string;
  cnName: string;
  description: string;
  cooldownSec: number;
  durationSec: number;
  blastRadiusDeg: number; // spatial angle/radius
  shopCost: number;
  accentColor: string;
  hotkey: string;
}

export interface DroneDef {
  type: DroneType;
  cnName: string;
  baseHp: number;
  speed: number;
  fireInterval: number;
  burstCount: number;
  damage: number;
  radius: number;
  color: string;
  rewardBucks: number;
  rewardXp: number;
}

export interface BossDef {
  id: BossId;
  name: string;
  cnName: string;
  title: string;
  baseHp: number;
  fireInterval: number;
  burstCount: number;
  damage: number;
  color: string;
  accentColor: string;
  mechanic: string;
  scale: number;
  rewardBucks: number;
  rewardXp: number;
  attackPattern: 'spread' | 'barrage' | 'lob' | 'split' | 'mirror' | 'stealth' | 'dash' | 'dive' | 'snipe' | 'slash' | 'explode';
}

export interface WaveSpawnPlan {
  wave: number;
  isBossWave: boolean;
  bossId?: BossId;
  drones: { type: DroneType; count: number; hpMultiplier: number }[];
  pairSpawn: boolean;
  rewardBucks: number;
}

export interface SupplyDropReward {
  kind: 'nbucks' | 'weapon' | 'attachment' | 'skin' | 'tagcard' | 'powerup';
  itemId: string;
  label: string;
  rarity: SupplyCrateTier;
  amount: number;
}

export interface SupplyDropOdds {
  tier: SupplyCrateTier;
  cnName: string;
  cost: number;
  imageUrl: string;
  accentColor: string;
  odds: Record<SupplyCrateTier, number>; // percentages summing to 100
  description: string;
}

export interface SeasonPassTierDef {
  level: number;
  xpRequired: number;
  freeReward: SupplyDropReward;
  eliteReward: SupplyDropReward;
}

export interface RankTier {
  level: number;
  id: string;
  cnName: string;
  minXp: number;
  badgeColor: string;
  promotionBucks: number;
}

export interface PlayerProfile {
  uid: string;
  displayName: string;
  photoURL: string;
  xp: number;
  passXp: number;
  rank: number;
  nBucks: number;
  elitePass: boolean;
  equippedWeaponId: string;
  equippedAttachments: EquippedAttachments;
  equippedSkinId: string;
  equippedTagCardId: string;
  ownedWeaponIds: string[];
  ownedAttachmentIds: string[];
  ownedSkinIds: string[];
  ownedTagCardIds: string[];
  powerUpInventory: Record<PowerUpId, number>;
  bestWave: number;
  totalTags: number;
  matchesPlayed: number;
  matchesWon: number;
  claimedFreeTiers: number[];
  claimedEliteTiers: number[];
  lowFlashMode: boolean;
  projectileStyle: ProjectileStyle;
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  photoURL: string;
  xp: number;
  rank: number;
  totalTags: number;
  bestWave: number;
  matchesWon: number;
  equippedTagCardId: string;
  updatedAt: string;
}

export interface MatchLog {
  ownerId: string;
  mode: GameMode;
  projectileStyle: ProjectileStyle;
  waveReached: number;
  tags: number;
  deaths: number;
  damageDealt: number;
  placement: number; // 1 = winner
  rewardBucks: number;
  rewardXp: number;
  weaponId: string;
  roomCode: string;
  playedAt: string;
}

export interface RoomPlayerState {
  id: string;
  name: string;
  isBot: boolean;
  isHost: boolean;
  team: TeamId;
  ready: boolean;
  connected: boolean;
  shield: number;
  hp: number;
  maxShield: number;
  maxHp: number;
  alive: boolean;
  tags: number;
  deaths: number;
  score: number;
  azimuth: number; // -180..180 degrees relative to shared room north
  elevation: number; // -45..45 degrees
  weaponId: string;
  skinId: string;
  tagCardId: string;
  tagCardUrl: string;
  rank: number;
  projectileStyle: ProjectileStyle;
  blindedUntil: number;
  lastHitAt: number;
  respawnAt: number;
}

export interface RoomSummary {
  code: string;
  mode: Exclude<GameMode, 'solo'>;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  status: 'lobby' | 'playing' | 'ended';
}

export interface RoomState {
  code: string;
  mode: Exclude<GameMode, 'solo'>;
  status: 'lobby' | 'playing' | 'ended';
  hostId: string;
  maxPlayers: number;
  targetScore: number;
  timeLimitSec: number;
  remainingSec: number;
  equalizedGear: boolean;
  players: RoomPlayerState[];
  podium: RoomPlayerState[];
  winnerTeam?: TeamId | null;
  startedAt: number | null;
}

export interface ActiveRoomEffect {
  id: string;
  kind: 'flashbang' | 'frag' | 'smoke';
  ownerId: string;
  ownerName: string;
  azimuth: number;
  elevation: number;
  distance: number;
  createdAt: number;
  durationMs: number;
}

export type ClientWsMessage =
  | { type: 'auth'; idToken: string }
  | { type: 'deauth' }
  | { type: 'list_rooms' }
  | {
      type: 'create_room';
      mode: Exclude<GameMode, 'solo'>;
      equalizedGear?: boolean;
      player: Partial<RoomPlayerState> & { name: string };
    }
  | {
      type: 'join_room';
      code: string;
      player: Partial<RoomPlayerState> & { name: string };
    }
  | { type: 'leave_room' }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'switch_team'; team: TeamId }
  | { type: 'update_loadout'; weaponId: string; skinId: string; tagCardId: string; tagCardUrl: string; projectileStyle: ProjectileStyle }
  | { type: 'add_bot' }
  | { type: 'remove_bot'; botId?: string }
  | { type: 'start_match' }
  | { type: 'pose'; azimuth: number; elevation: number }
  | {
      type: 'fire';
      weaponId: string;
      azimuth: number;
      elevation: number;
      damage: number;
      visionConfidence: number;
      targetId?: string;
      projectileStyle: ProjectileStyle;
    }
  | {
      type: 'use_powerup';
      powerUpId: PowerUpId;
      azimuth: number;
      elevation: number;
      distance?: number;
    }
  | { type: 'chat'; text: string };

export type ServerWsMessage =
  | { type: 'welcome'; clientId: string; serverTime: number }
  | { type: 'rooms_list'; rooms: RoomSummary[] }
  | { type: 'room_state'; room: RoomState }
  | { type: 'left_room' }
  | { type: 'error'; message: string }
  | {
      type: 'shot_fired';
      shooterId: string;
      weaponId: string;
      azimuth: number;
      elevation: number;
      projectileStyle: ProjectileStyle;
      targetId?: string;
      hit: boolean;
    }
  | {
      type: 'hit_event';
      shooterId: string;
      shooterName: string;
      targetId: string;
      targetName: string;
      damage: number;
      shieldAfter: number;
      hpAfter: number;
      eliminated: boolean;
      shooterTagCardId: string;
      shooterTagCardUrl: string;
      shooterRank: number;
    }
  | { type: 'effect_spawned'; effect: ActiveRoomEffect; blindedPlayerIds?: string[] }
  | { type: 'match_started'; room: RoomState }
  | { type: 'match_ended'; room: RoomState }
  | { type: 'chat'; from: string; text: string; at: number };
