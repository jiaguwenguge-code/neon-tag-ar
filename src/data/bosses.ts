import type { BossDef, BossId, DroneDef, DroneType, WaveSpawnPlan } from '../types/game';

export const DRONES: Record<DroneType, DroneDef> = {
  scout: {
    type: 'scout',
    cnName: '疾风侦察机',
    baseHp: 55,
    speed: 1.55,
    fireInterval: 2.8,
    burstCount: 1,
    damage: 8,
    radius: 0.55,
    color: '#00F0FF',
    rewardBucks: 18,
    rewardXp: 25,
  },
  gunner: {
    type: 'gunner',
    cnName: '连发突击机',
    baseHp: 95,
    speed: 1.15,
    fireInterval: 2.5,
    burstCount: 3,
    damage: 7,
    radius: 0.68,
    color: '#FF7A00',
    rewardBucks: 28,
    rewardXp: 42,
  },
  titan: {
    type: 'titan',
    cnName: '重甲泰坦机',
    baseHp: 210,
    speed: 0.72,
    fireInterval: 3.1,
    burstCount: 2,
    damage: 14,
    radius: 0.92,
    color: '#FF2BD6',
    rewardBucks: 48,
    rewardXp: 70,
  },
};

export const BOSSES: BossDef[] = [
  {
    id: 'warden',
    name: 'Warden',
    cnName: '霓虹典狱长',
    title: '街区守卫核心',
    baseHp: 780,
    fireInterval: 2.4,
    burstCount: 5,
    damage: 11,
    color: '#00F0FF',
    accentColor: '#38BDF8',
    mechanic: '释放广角扇形激光封锁线，建议配合左右闪避与掩体拉扯。',
    scale: 1.55,
    rewardBucks: 180,
    rewardXp: 260,
    attackPattern: 'spread',
  },
  {
    id: 'barrage',
    name: 'Barrage',
    cnName: '弹幕狂潮',
    title: '火力压制矩阵',
    baseHp: 820,
    fireInterval: 1.65,
    burstCount: 6,
    damage: 9,
    color: '#FF3366',
    accentColor: '#FF7A00',
    mechanic: '高频连发倾泻霓虹弹雨，抓住换气冷却窗口爆发输出。',
    scale: 1.6,
    rewardBucks: 195,
    rewardXp: 285,
    attackPattern: 'barrage',
  },
  {
    id: 'grenadier',
    name: 'Grenadier',
    cnName: '彩弹爆破手',
    title: '抛射爆裂狂徒',
    baseHp: 860,
    fireInterval: 2.9,
    burstCount: 3,
    damage: 18,
    color: '#B8FF00',
    accentColor: '#FFD600',
    mechanic: '高抛投掷巨型爆裂彩弹，爆炸前出现高亮预警环，务必提前规避。',
    scale: 1.62,
    rewardBucks: 210,
    rewardXp: 300,
    attackPattern: 'lob',
  },
  {
    id: 'hydra',
    name: 'Hydra',
    cnName: '九头霓虹蛇',
    title: '裂变母体单元',
    baseHp: 900,
    fireInterval: 2.5,
    burstCount: 4,
    damage: 10,
    color: '#00FFA3',
    accentColor: '#22D3EE',
    mechanic: '血量跌破半数时裂变召唤微型追踪浮游体，优先集火本体。',
    scale: 1.72,
    rewardBucks: 225,
    rewardXp: 325,
    attackPattern: 'split',
  },
  {
    id: 'twins',
    name: 'Twins',
    cnName: '双子闪耀',
    title: '镜像协同战机',
    baseHp: 880,
    fireInterval: 2.2,
    burstCount: 4,
    damage: 11,
    color: '#FF2BD6',
    accentColor: '#00F0FF',
    mechanic: '施展左右镜像双线交叉射击，留意双向光束夹击。',
    scale: 1.5,
    rewardBucks: 235,
    rewardXp: 340,
    attackPattern: 'mirror',
  },
  {
    id: 'shade',
    name: 'Shade',
    cnName: '暗影幻涂',
    title: '光学迷彩潜行者',
    baseHp: 760,
    fireInterval: 2.7,
    burstCount: 3,
    damage: 14,
    color: '#A855F7',
    accentColor: '#6366F1',
    mechanic: '周期性启动光学隐身并闪烁瞬移，烟雾弹与闪光弹可打断潜行。',
    scale: 1.48,
    rewardBucks: 245,
    rewardXp: 355,
    attackPattern: 'stealth',
  },
  {
    id: 'hoarder',
    name: 'Hoarder',
    cnName: '宝箱掠夺者',
    title: '高速冲刺金库',
    baseHp: 960,
    fireInterval: 2.3,
    burstCount: 3,
    damage: 13,
    color: '#FFD600',
    accentColor: '#FF9E00',
    mechanic: '极速横向冲刺并喷洒高额悬赏彩币，命中弱点奖励更多 N 币！',
    scale: 1.68,
    rewardBucks: 310,
    rewardXp: 370,
    attackPattern: 'dash',
  },
  {
    id: 'vulture',
    name: 'Vulture',
    cnName: '霓虹秃鹫',
    title: '高空俯冲猎手',
    baseHp: 840,
    fireInterval: 2.6,
    burstCount: 3,
    damage: 16,
    color: '#FB7185',
    accentColor: '#F43F5E',
    mechanic: '在高空盘旋后高速俯冲突袭，俯冲瞬间头部核心暴露为暴击窗口。',
    scale: 1.58,
    rewardBucks: 255,
    rewardXp: 380,
    attackPattern: 'dive',
  },
  {
    id: 'camper',
    name: 'Camper',
    cnName: '激光狙击王',
    title: '超远距光束猎手',
    baseHp: 810,
    fireInterval: 3.3,
    burstCount: 1,
    damage: 28,
    color: '#38BDF8',
    accentColor: '#FF1E42',
    mechanic: '锁定阶段拉出鲜红瞄准射线，蓄满前打断或横向移动即可无伤躲过。',
    scale: 1.52,
    rewardBucks: 265,
    rewardXp: 395,
    attackPattern: 'snipe',
  },
  {
    id: 'cutlass',
    name: 'Cutlass',
    cnName: '霓虹刀锋',
    title: '光刃近战狂客',
    baseHp: 940,
    fireInterval: 2.1,
    burstCount: 2,
    damage: 21,
    color: '#FF1E42',
    accentColor: '#FF2BD6',
    mechanic: '高速逼近挥出弧形霓虹光刃波，使用霰弹或冰冷急冻反制压制。',
    scale: 1.64,
    rewardBucks: 275,
    rewardXp: 410,
    attackPattern: 'slash',
  },
  {
    id: 'boomer',
    name: 'Boomer',
    cnName: '派对爆裂王',
    title: '超载自爆领主',
    baseHp: 1080,
    fireInterval: 3.0,
    burstCount: 4,
    damage: 24,
    color: '#FF7A00',
    accentColor: '#FFD600',
    mechanic: '不断蓄能膨胀并释放环形彩弹冲击波，击破前保持中远距离输出。',
    scale: 1.82,
    rewardBucks: 320,
    rewardXp: 450,
    attackPattern: 'explode',
  },
];

const BOSS_MAP = new Map<BossId, BossDef>(BOSSES.map((b) => [b.id, b]));
const DEFAULT_BOSS_ORDER: BossId[] = BOSSES.map((b) => b.id);

export function getBossById(id: BossId): BossDef {
  return BOSS_MAP.get(id) ?? BOSSES[0];
}

export function createShuffledBossOrder(): BossId[] {
  const order: BossId[] = [...DEFAULT_BOSS_ORDER];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return order;
}

export function buildWavePlan(wave: number, bossOrder?: BossId[]): WaveSpawnPlan {
  const safeWave = Math.max(1, Math.floor(wave));
  const isBossWave = safeWave % 5 === 0;
  const order = bossOrder && bossOrder.length > 0 ? bossOrder : DEFAULT_BOSS_ORDER;

  const bossId = isBossWave
    ? order[Math.floor(safeWave / 5 - 1) % order.length]
    : undefined;

  // Smooth scaling supporting wave 1 through wave 100+
  const hpMultiplier = Number((1 + (safeWave - 1) * 0.085 + Math.floor((safeWave - 1) / 10) * 0.22).toFixed(2));
  const pairSpawn = safeWave >= 2;

  const drones: { type: DroneType; count: number; hpMultiplier: number }[] = [];

  if (safeWave === 1) {
    drones.push({ type: 'scout', count: 4, hpMultiplier });
  } else if (isBossWave) {
    const bossCycle = Math.floor(safeWave / 5);
    drones.push({ type: 'scout', count: Math.min(8, 2 + Math.floor(bossCycle / 2)), hpMultiplier });
    if (safeWave >= 10) {
      drones.push({ type: 'gunner', count: Math.min(6, 1 + Math.floor(bossCycle / 3)), hpMultiplier });
    }
    if (safeWave >= 25) {
      drones.push({ type: 'titan', count: Math.min(4, Math.floor(bossCycle / 5)), hpMultiplier });
    }
  } else {
    const scoutCount = Math.min(14, 3 + Math.floor(safeWave * 0.45));
    drones.push({ type: 'scout', count: scoutCount, hpMultiplier });

    if (safeWave >= 2) {
      const gunnerCount = Math.min(10, 1 + Math.floor((safeWave - 1) * 0.35));
      drones.push({ type: 'gunner', count: gunnerCount, hpMultiplier });
    }

    if (safeWave >= 4) {
      const titanCount = Math.min(6, 1 + Math.floor((safeWave - 4) / 4));
      drones.push({ type: 'titan', count: titanCount, hpMultiplier });
    }
  }

  const baseReward = 35 + safeWave * 9 + Math.floor(safeWave / 10) * 40;
  const bossBonus = bossId ? Math.round(getBossById(bossId).rewardBucks * 0.45 + safeWave * 2) : 0;
  const rewardBucks = baseReward + bossBonus;

  return {
    wave: safeWave,
    isBossWave,
    bossId,
    drones,
    pairSpawn,
    rewardBucks,
  };
}
