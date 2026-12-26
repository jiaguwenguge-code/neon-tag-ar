import type {
  PlayerProfile,
  RankTier,
  SeasonPassTierDef,
  SupplyCrateTier,
  SupplyDropOdds,
  SupplyDropReward,
} from '../types/game';
import { ASSETS } from './assets';
import {
  ATTACHMENTS,
  COSMETIC_SKINS,
  POWER_UPS,
  STARTER_ATTACHMENT_IDS,
  STARTER_SKIN_ID,
  STARTER_TAG_CARD_ID,
  STARTER_WEAPON_ID,
  TAG_CARDS,
  WEAPONS,
} from './weapons';

export const SUPPLY_CRATES: SupplyDropOdds[] = [
  {
    tier: 'common',
    cnName: '街区补给箱',
    cost: 150,
    imageUrl: ASSETS.crateStandard,
    accentColor: '#38BDF8',
    odds: { common: 65, rare: 27, epic: 7, legendary: 1 },
    description: '高性价比基础空投箱，含实用配件、涂鸦皮肤或 N 币补贴。',
  },
  {
    tier: 'rare',
    cnName: '电光优选箱',
    cost: 320,
    imageUrl: ASSETS.crateStandard,
    accentColor: '#00FFA3',
    odds: { common: 25, rare: 50, epic: 20, legendary: 5 },
    description: '稀有掉落几率翻倍，更容易开出冲锋枪、步枪与进阶配件。',
  },
  {
    tier: 'epic',
    cnName: '狂欢史诗箱',
    cost: 580,
    imageUrl: ASSETS.crateLegendary,
    accentColor: '#FF2BD6',
    odds: { common: 0, rare: 30, epic: 55, legendary: 15 },
    description: '保底稀有及以上品质，大幅提升史诗与传奇发射器获取概率。',
  },
  {
    tier: 'legendary',
    cnName: '冠军传奇箱',
    cost: 950,
    imageUrl: ASSETS.crateLegendary,
    accentColor: '#FFD600',
    odds: { common: 0, rare: 0, epic: 45, legendary: 55 },
    description: '派对殿堂级补给，半数以上概率直出传奇发射器、限定名片或涂装。',
  },
];

export const RANK_TIERS: RankTier[] = [
  {
    level: 1,
    id: 'neon_rookie',
    cnName: '霓虹新兵',
    minXp: 0,
    badgeColor: '#94A3B8',
    promotionBucks: 0,
  },
  {
    level: 5,
    id: 'street_tagger',
    cnName: '街头涂鸦手',
    minXp: 800,
    badgeColor: '#38BDF8',
    promotionBucks: 150,
  },
  {
    level: 10,
    id: 'splat_runner',
    cnName: '彩弹突击手',
    minXp: 2500,
    badgeColor: '#00FFA3',
    promotionBucks: 300,
  },
  {
    level: 18,
    id: 'prism_ace',
    cnName: '棱镜王牌',
    minXp: 6500,
    badgeColor: '#B8FF00',
    promotionBucks: 500,
  },
  {
    level: 28,
    id: 'neon_captain',
    cnName: '霓虹队长',
    minXp: 14000,
    badgeColor: '#FF2BD6',
    promotionBucks: 800,
  },
  {
    level: 38,
    id: 'party_master',
    cnName: '派对宗师',
    minXp: 26000,
    badgeColor: '#FF7A00',
    promotionBucks: 1200,
  },
  {
    level: 50,
    id: 'party_legend',
    cnName: '派对传奇',
    minXp: 45000,
    badgeColor: '#FFD600',
    promotionBucks: 2000,
  },
];

export const SEASON_PASS_TIERS: SeasonPassTierDef[] = [
  {
    level: 1,
    xpRequired: 200,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '100 N币', rarity: 'common', amount: 100 },
    eliteReward: { kind: 'skin', itemId: 'cyber_cyan', label: '赛博电青 涂装', rarity: 'common', amount: 1 },
  },
  {
    level: 2,
    xpRequired: 450,
    freeReward: { kind: 'powerup', itemId: 'flashbang', label: '闪光彩弹 x2', rarity: 'common', amount: 2 },
    eliteReward: { kind: 'nbucks', itemId: 'nbucks', label: '200 N币', rarity: 'rare', amount: 200 },
  },
  {
    level: 3,
    xpRequired: 750,
    freeReward: { kind: 'attachment', itemId: 'optic_reflex_neo', label: '霓虹环形红点', rarity: 'rare', amount: 1 },
    eliteReward: { kind: 'weapon', itemId: 'mongoose', label: '猫鼬冲锋', rarity: 'common', amount: 1 },
  },
  {
    level: 4,
    xpRequired: 1100,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '150 N币', rarity: 'common', amount: 150 },
    eliteReward: { kind: 'attachment', itemId: 'emitter_comp_pop', label: '彩爆制退喷口', rarity: 'rare', amount: 1 },
  },
  {
    level: 5,
    xpRequired: 1500,
    freeReward: { kind: 'powerup', itemId: 'frag', label: '爆彩手雷 x2', rarity: 'rare', amount: 2 },
    eliteReward: { kind: 'skin', itemId: 'acid_pop', label: '酸柠波普 涂装', rarity: 'rare', amount: 1 },
  },
  {
    level: 6,
    xpRequired: 1950,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '180 N币', rarity: 'rare', amount: 180 },
    eliteReward: { kind: 'attachment', itemId: 'grip_angled_glide', label: '疾风斜握把', rarity: 'rare', amount: 1 },
  },
  {
    level: 7,
    xpRequired: 2450,
    freeReward: { kind: 'powerup', itemId: 'smoke', label: '霓虹烟雾 x2', rarity: 'common', amount: 2 },
    eliteReward: { kind: 'weapon', itemId: 'onyx', label: '黑曜脉冲', rarity: 'rare', amount: 1 },
  },
  {
    level: 8,
    xpRequired: 3000,
    freeReward: { kind: 'attachment', itemId: 'cell_cryo_vent', label: '冰雾快冷核心', rarity: 'rare', amount: 1 },
    eliteReward: { kind: 'nbucks', itemId: 'nbucks', label: '350 N币', rarity: 'epic', amount: 350 },
  },
  {
    level: 9,
    xpRequired: 3600,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '220 N币', rarity: 'rare', amount: 220 },
    eliteReward: { kind: 'tagcard', itemId: 'toxic_splash', label: '荧光泼溅 名片', rarity: 'epic', amount: 1 },
  },
  {
    level: 10,
    xpRequired: 4250,
    freeReward: { kind: 'powerup', itemId: 'cooldown', label: '冰冷急冻 x3', rarity: 'rare', amount: 3 },
    eliteReward: { kind: 'skin', itemId: 'coral_rush', label: '珊瑚狂飙 涂装', rarity: 'epic', amount: 1 },
  },
  {
    level: 11,
    xpRequired: 4950,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '260 N币', rarity: 'rare', amount: 260 },
    eliteReward: { kind: 'attachment', itemId: 'emitter_choke_splash', label: '聚能收束管', rarity: 'epic', amount: 1 },
  },
  {
    level: 12,
    xpRequired: 5700,
    freeReward: { kind: 'attachment', itemId: 'laser_lime_snap', label: '酸柠瞬锁激光', rarity: 'rare', amount: 1 },
    eliteReward: { kind: 'weapon', itemId: 'squall', label: '暴风连喷', rarity: 'epic', amount: 1 },
  },
  {
    level: 13,
    xpRequired: 6500,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '320 N币', rarity: 'epic', amount: 320 },
    eliteReward: { kind: 'skin', itemId: 'obsidian_chrome', label: '黑曜液铬 涂装', rarity: 'epic', amount: 1 },
  },
  {
    level: 14,
    xpRequired: 7400,
    freeReward: { kind: 'powerup', itemId: 'frag', label: '爆彩手雷 x4', rarity: 'epic', amount: 4 },
    eliteReward: { kind: 'tagcard', itemId: 'solar_flare', label: '曜阳爆裂 名片', rarity: 'legendary', amount: 1 },
  },
  {
    level: 15,
    xpRequired: 8400,
    freeReward: { kind: 'nbucks', itemId: 'nbucks', label: '500 N币', rarity: 'legendary', amount: 500 },
    eliteReward: { kind: 'skin', itemId: 'solar_gold', label: '曜阳流金 涂装', rarity: 'legendary', amount: 1 },
  },
];

const RARITY_ORDER: SupplyCrateTier[] = ['common', 'rare', 'epic', 'legendary'];

const DUPLICATE_BUCKS_BY_RARITY: Record<SupplyCrateTier, number> = {
  common: 90,
  rare: 190,
  epic: 360,
  legendary: 680,
};

export function getRankForXp(xp: number): RankTier {
  const safeXp = Math.max(0, Number.isFinite(xp) ? xp : 0);
  let current = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (safeXp >= tier.minXp) {
      current = tier;
    } else {
      break;
    }
  }
  return current;
}

function rollRarity(odds: Record<SupplyCrateTier, number>): SupplyCrateTier {
  const roll = Math.random() * 100;
  let cumulative = 0;
  for (const r of RARITY_ORDER) {
    cumulative += odds[r];
    if (roll < cumulative) {
      return r;
    }
  }
  return 'common';
}

function collectUnownedPool(
  rarity: SupplyCrateTier,
  ownedWeapons: Set<string>,
  ownedAttachments: Set<string>,
  ownedSkins: Set<string>,
  ownedTagCards: Set<string>
): SupplyDropReward[] {
  const pool: SupplyDropReward[] = [];

  for (const w of WEAPONS) {
    if (w.rarity === rarity && !ownedWeapons.has(w.id)) {
      pool.push({ kind: 'weapon', itemId: w.id, label: w.cnName, rarity: w.rarity, amount: 1 });
    }
  }
  for (const a of ATTACHMENTS) {
    if (a.rarity === rarity && !ownedAttachments.has(a.id)) {
      pool.push({ kind: 'attachment', itemId: a.id, label: a.cnName, rarity: a.rarity, amount: 1 });
    }
  }
  for (const s of COSMETIC_SKINS) {
    if (s.rarity === rarity && !ownedSkins.has(s.id)) {
      pool.push({ kind: 'skin', itemId: s.id, label: `${s.cnName} 涂装`, rarity: s.rarity, amount: 1 });
    }
  }
  for (const t of TAG_CARDS) {
    if (t.rarity === rarity && !ownedTagCards.has(t.id)) {
      pool.push({ kind: 'tagcard', itemId: t.id, label: `${t.cnName} 名片`, rarity: t.rarity, amount: 1 });
    }
  }

  return pool;
}

export function rollSupplyCrate(
  tier: SupplyCrateTier,
  ownedWeaponIds: string[],
  ownedAttachmentIds: string[],
  ownedSkinIds: string[],
  ownedTagCardIds: string[]
): SupplyDropReward {
  const crate = SUPPLY_CRATES.find((c) => c.tier === tier) ?? SUPPLY_CRATES[0];
  const rolledRarity = rollRarity(crate.odds);

  const ownedWeapons = new Set(ownedWeaponIds);
  const ownedAttachments = new Set(ownedAttachmentIds);
  const ownedSkins = new Set(ownedSkinIds);
  const ownedTagCards = new Set(ownedTagCardIds);

  // First try exact rolled rarity
  let pool = collectUnownedPool(rolledRarity, ownedWeapons, ownedAttachments, ownedSkins, ownedTagCards);

  // If the exact rarity is fully collected, check nearby unowned rarities (prefer lower-to-higher without downgrading legendary unfairly)
  if (pool.length === 0) {
    const startIdx = RARITY_ORDER.indexOf(rolledRarity);
    for (let offset = 1; offset < RARITY_ORDER.length && pool.length === 0; offset++) {
      const upIdx = startIdx + offset;
      const downIdx = startIdx - offset;
      if (upIdx < RARITY_ORDER.length) {
        pool = collectUnownedPool(RARITY_ORDER[upIdx], ownedWeapons, ownedAttachments, ownedSkins, ownedTagCards);
      }
      if (pool.length === 0 && downIdx >= 0) {
        pool = collectUnownedPool(RARITY_ORDER[downIdx], ownedWeapons, ownedAttachments, ownedSkins, ownedTagCards);
      }
    }
  }

  // Duplicate-protection chance: 18% chance on common crates to grant tactical supplies if desired, otherwise unowned pool
  if (pool.length > 0 && !(tier === 'common' && rolledRarity === 'common' && Math.random() < 0.18)) {
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // Fallback reward: powerup bundle on common/rare, generous N-Bucks conversion on epic/legendary or full collection
  if (rolledRarity === 'common' && Math.random() < 0.5) {
    const pu = POWER_UPS[Math.floor(Math.random() * POWER_UPS.length)];
    return {
      kind: 'powerup',
      itemId: pu.id,
      label: `${pu.cnName} x2`,
      rarity: 'common',
      amount: 2,
    };
  }

  const bucks = DUPLICATE_BUCKS_BY_RARITY[rolledRarity];
  return {
    kind: 'nbucks',
    itemId: 'nbucks',
    label: `${bucks} N币`,
    rarity: rolledRarity,
    amount: bucks,
  };
}

export function createDefaultProfile(
  uid: string,
  displayName: string,
  photoURL: string
): PlayerProfile {
  const now = new Date().toISOString();
  const safeName = (displayName || '派对玩家').trim().slice(0, 40) || '派对玩家';
  const safePhoto =
    typeof photoURL === 'string' &&
    photoURL.length <= 512 &&
    (photoURL === '' || /^https:\/\/lh[3-6]\.googleusercontent\.com\/[^\s]+$/.test(photoURL))
      ? photoURL
      : '';

  return {
    uid: uid.slice(0, 128),
    displayName: safeName,
    photoURL: safePhoto,
    xp: 0,
    passXp: 0,
    rank: 1,
    nBucks: 500,
    elitePass: false,
    equippedWeaponId: STARTER_WEAPON_ID,
    equippedAttachments: {
      optic: 'optic_iron_holo',
      emitter: 'emitter_std',
      grip: 'grip_tact',
      laser: 'laser_cyan',
      cell: 'cell_std',
    },
    equippedSkinId: STARTER_SKIN_ID,
    equippedTagCardId: STARTER_TAG_CARD_ID,
    ownedWeaponIds: [STARTER_WEAPON_ID],
    ownedAttachmentIds: [...STARTER_ATTACHMENT_IDS],
    ownedSkinIds: [STARTER_SKIN_ID],
    ownedTagCardIds: [STARTER_TAG_CARD_ID],
    powerUpInventory: {
      flashbang: 3,
      frag: 3,
      smoke: 2,
      cooldown: 3,
    },
    bestWave: 0,
    totalTags: 0,
    matchesPlayed: 0,
    matchesWon: 0,
    claimedFreeTiers: [],
    claimedEliteTiers: [],
    lowFlashMode: false,
    projectileStyle: 'paintball',
    createdAt: now,
    updatedAt: now,
  };
}
