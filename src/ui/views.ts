import { ASSETS } from '../data/assets';
import {
  RANK_TIERS,
  SEASON_PASS_TIERS,
  SUPPLY_CRATES,
  getRankForXp,
} from '../data/progression';
import {
  ATTACHMENTS,
  COSMETIC_SKINS,
  POWER_UPS,
  TAG_CARDS,
  WEAPONS,
  computeEffectiveWeaponStats,
  getCompatibleAttachments,
  getSkinById,
  getTagCardById,
  getWeaponById,
} from '../data/weapons';
import type { StoredMatchLog } from '../services/firebase';
import type {
  AttachmentSlot,
  GameMode,
  LeaderboardEntry,
  PlayerProfile,
  PowerUpId,
  RoomPlayerState,
  RoomState,
  RoomSummary,
  SupplyCrateTier,
} from '../types/game';

export type AppView = 'lobby' | 'gunsmith' | 'drops' | 'pass' | 'combat' | 'podium';
export type GunsmithTab = 'weapons' | AttachmentSlot | 'skins' | 'tagcards';

export interface ActiveBossHud {
  name: string;
  hp: number;
  maxHp: number;
}

export interface TagCardPopupState {
  shooterName: string;
  shooterRank: number;
  tagCardUrl: string;
  eliminated: boolean;
}

export interface PodiumSummaryState {
  mode: GameMode;
  title: string;
  subtitle: string;
  placement: number;
  tags: number;
  deaths: number;
  waveReached: number;
  rewardBucks: number;
  rewardXp: number;
  players: RoomPlayerState[];
  winnerTeam?: string | null;
}

export interface UIState {
  view: AppView;
  profile: PlayerProfile;
  isSignedIn: boolean;
  userEmailLabel: string | null;
  gunsmithTab: GunsmithTab;
  weaponClassFilter: string;
  muted: boolean;
  cameraActive: boolean;
  gyroActive: boolean;
  adsActive: boolean;
  // Combat state
  combatMode: GameMode;
  wave: number;
  enemiesRemaining: number;
  shield: number;
  hp: number;
  heat: number;
  overheated: boolean;
  bossHud: ActiveBossHud | null;
  visionConfidence: number;
  visionMode: 'local-silhouette' | 'demo';
  reticleState: 'idle' | 'locked' | 'hit';
  powerUpCooldowns: Record<PowerUpId, number>;
  tagCardPopup: TagCardPopupState | null;
  matchTimerSec: number;
  soloTags: number;
  soloBucksEarned: number;
  // Multiplayer state
  wsConnected: boolean;
  rooms: RoomSummary[];
  currentRoom: RoomState | null;
  localPlayerId: string | null;
  chatLog: { from: string; text: string }[];
  // Cloud leaderboards & logs
  leaderboard: LeaderboardEntry[];
  matchHistory: StoredMatchLog[];
  podium: PodiumSummaryState | null;
}

export function escapeHtml(str: string): string {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const RARITY_COLOR: Record<SupplyCrateTier, string> = {
  common: '#8b9bb4',
  rare: '#00d2ff',
  epic: '#ff7a29',
  legendary: '#ffc93c',
};

const RARITY_LABEL: Record<SupplyCrateTier, string> = {
  common: '普通',
  rare: '稀有',
  epic: '史诗',
  legendary: '传奇',
};

const WEAPON_CLASS_LABEL: Record<string, string> = {
  all: '全部 (23)',
  pistol: '手枪 (4)',
  smg: '冲锋 (5)',
  rifle: '步枪 (9)',
  shotgun: '霰弹 (3)',
  heavy: '重型 (2)',
};

const GUNSMITH_TABS: { id: GunsmithTab; label: string }[] = [
  { id: 'weapons', label: '发射器' },
  { id: 'optic', label: '瞄准镜' },
  { id: 'emitter', label: '发射口' },
  { id: 'grip', label: '握把' },
  { id: 'laser', label: '激光器' },
  { id: 'cell', label: '电池' },
  { id: 'skins', label: '涂装' },
  { id: 'tagcards', label: '名片' },
];

export function renderTopBar(state: UIState): string {
  const rank = getRankForXp(state.profile.xp);
  const avatar = state.profile.photoURL
    ? `<img src="${escapeHtml(state.profile.photoURL)}" alt="" class="avatar-dot" referrerpolicy="no-referrer" />`
    : '';

  const navItem = (view: AppView, label: string) =>
    `<button type="button" class="nav-tab ${state.view === view ? 'active' : ''}" data-action="nav" data-view="${view}">${label}</button>`;

  return `
    <header class="top-bar">
      <div class="brand-cluster">
        <img src="${ASSETS.logoEmblem}" alt="霓虹派对 AR 标志" class="brand-logo-img" />
        <div>
          <div class="brand-title">霓虹派对 AR</div>
          <div class="brand-sub">NEON TAG AR</div>
        </div>
      </div>

      <nav class="nav-tabs" aria-label="主导航">
        ${navItem('lobby', '大厅')}
        ${navItem('gunsmith', '枪匠工坊')}
        ${navItem('drops', '补给箱')}
        ${navItem('pass', '赛季与榜')}
      </nav>

      <div class="status-cluster">
        <span class="stat-chip rank" title="当前军阶">Lv.${rank.level} ${escapeHtml(rank.cnName)}</span>
        <span class="stat-chip bucks" title="N币余额">◈ ${state.profile.nBucks.toLocaleString()}</span>
        <button type="button" class="btn btn-icon btn-sm" data-action="toggle-mute" aria-label="${state.muted ? '开启音效' : '静音'}">
          ${state.muted ? '🔇' : '🔊'}
        </button>
        <button type="button" class="btn btn-icon btn-sm" data-action="open-safety" aria-label="安全设置">
          🛡
        </button>
        ${
          state.isSignedIn
            ? `<button type="button" class="btn btn-secondary btn-sm" data-action="open-auth">${avatar}<span>${escapeHtml(state.profile.displayName)}</span></button>`
            : `<button type="button" class="btn btn-cyan btn-sm" data-action="open-auth">登录存档</button>`
        }
      </div>
    </header>
  `;
}

export function renderLobbyView(state: UIState): string {
  const weapon = getWeaponById(state.profile.equippedWeaponId);
  const stats = computeEffectiveWeaponStats(weapon, state.profile.equippedAttachments);
  const tagCard = getTagCardById(state.profile.equippedTagCardId);
  const style = state.profile.projectileStyle;

  return `
    <main class="page-shell">
      <section class="hero-banner" aria-label="游戏主视觉">
        <img src="${ASSETS.heroKeyArt}" alt="霓虹派对 AR 室内街头派对激战" class="hero-bg-img" />
        <div class="hero-scrim" aria-hidden="true"></div>
        <div class="hero-content">
          <h1 class="hero-title">手机就是你的霓虹发射器</h1>
          <p class="hero-copy">
            零外设实景激光与彩弹对战！原地转身瞄准，单人迎战 100 波无人机与 11 大 Boss，
            或创建 4 位房间码邀请好友面对面开启 4 人混战 / 3v3 团队对决。
          </p>
          <div class="hero-cta-row">
            <button type="button" class="btn btn-primary btn-lg" data-action="start-solo">
              单人闯关 (100 波)
            </button>
            <button type="button" class="btn btn-cyan btn-lg" data-action="open-room-modal">
              多人联机房间
            </button>
            <div class="style-toggle-row" role="group" aria-label="弹道特效风格">
              <button
                type="button"
                class="style-toggle-btn ${style === 'paintball' ? 'active' : ''}"
                data-action="set-style"
                data-style="paintball"
              >彩弹模式</button>
              <button
                type="button"
                class="style-toggle-btn laser ${style === 'laser' ? 'active' : ''}"
                data-action="set-style"
                data-style="laser"
              >激光模式</button>
            </div>
          </div>
        </div>
      </section>

      <div class="section-head">
        <h2>三大核心模式</h2>
        <span>激光与彩弹玩家可跨风格同局联机</span>
      </div>

      <div class="card-grid-container">
        <div class="mode-grid">
          <article class="surface-card interactive">
            <span class="mode-kicker lime">SOLO · 1-100 波</span>
            <h3>无人机与 11 大 Boss</h3>
            <p class="card-desc">
              第 2 波起无人机成对围攻，每 5 波随机顺序降临 11 位机制各异的 Boss
              （含狙击、分身、潜行、自爆核心）。击杀掉落 N币 与冷却补给。
            </p>
            <div class="meta-row">
              <span>最高纪录：第 ${state.profile.bestWave} 波</span>
              <span>免联网可玩</span>
            </div>
            <button type="button" class="btn btn-primary" data-action="start-solo">立即出击</button>
          </article>

          <article class="surface-card interactive">
            <span class="mode-kicker">FREE FOR ALL · 最多 4 人</span>
            <h3>4 人个人混战</h3>
            <p class="card-desc">
              各自为战抢夺淘汰数，命中对手后对方屏幕将弹出你的专属 Tag Card 名片。
              支持房主一键添加 AI 陪练，单人也能秒开热身！
            </p>
            <div class="meta-row">
              <span>目标 10 淘汰</span>
              <span>前 3 名登领奖台</span>
            </div>
            <button type="button" class="btn btn-cyan" data-action="quick-room" data-mode="ffa">创建混战房</button>
          </article>

          <article class="surface-card interactive">
            <span class="mode-kicker coral">TEAMS · 3v3 对决</span>
            <h3>红蓝阵营团队战</h3>
            <p class="card-desc">
              最多 6 人分成电青队 vs 酸柠队面对面攻防。闪光弹会致盲半径内所有玩家（含自己），
              破片彩弹手雷共享空间冲击波判定。
            </p>
            <div class="meta-row">
              <span>目标 20 淘汰</span>
              <span>4 位字母房间码</span>
            </div>
            <button type="button" class="btn btn-coral" data-action="quick-room" data-mode="teams">创建 3v3 房</button>
          </article>
        </div>
      </div>

      <div class="lobby-two-col">
        <section class="surface-card">
          <div class="row-wrap" style="justify-content: space-between;">
            <h3>当前装备与专属名片</h3>
            <button type="button" class="btn btn-secondary btn-sm" data-action="nav" data-view="gunsmith">去枪匠改装</button>
          </div>
          <div class="tagcard-preview">
            <img src="${escapeHtml(tagCard.imageUrl)}" alt="${escapeHtml(tagCard.cnName)}" />
            <div class="tagcard-caption">
              <span>${escapeHtml(tagCard.cnName)}</span>
              <span class="text-gold">${escapeHtml(weapon.cnName)} (${stats.damage} DMG)</span>
            </div>
          </div>
          <div class="meta-row">
            <span>射速 ${stats.fireRate}/秒</span>
            <span>散射 ${Math.round(stats.spread * 1000)}mrad</span>
            <span>已解锁武器 ${state.profile.ownedWeaponIds.length}/23</span>
          </div>
        </section>

        <section class="surface-card">
          <div class="row-wrap" style="justify-content: space-between;">
            <h3>生涯战绩</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-action="nav" data-view="pass">查看排行榜</button>
          </div>
          <div class="profile-summary-stats">
            <div class="kpi-cell">
              <div class="kpi-val text-lime">${state.profile.totalTags}</div>
              <div class="kpi-lbl">累计淘汰</div>
            </div>
            <div class="kpi-cell">
              <div class="kpi-val text-cyan">${state.profile.bestWave}</div>
              <div class="kpi-lbl">最高波次</div>
            </div>
            <div class="kpi-cell">
              <div class="kpi-val text-gold">${state.profile.matchesWon}</div>
              <div class="kpi-lbl">胜场</div>
            </div>
          </div>
          <p class="card-desc">
            提示：在电脑或无摄像头环境下会自动进入 3D 霓虹训练场，可用鼠标/触控拖拽或 WASD 方向键转身瞄准，点击开火。
            ${state.isSignedIn ? '已连接账号，战绩自动保存至云端。' : '当前为游客体验模式，点击右上角「登录存档」可保存进度并上榜。'}
          </p>
        </section>
      </div>
    </main>
  `;
}

export function renderGunsmithView(state: UIState): string {
  const weapon = getWeaponById(state.profile.equippedWeaponId);
  const stats = computeEffectiveWeaponStats(weapon, state.profile.equippedAttachments);

  let stripHtml = '';

  if (state.gunsmithTab === 'weapons') {
    const filtered =
      state.weaponClassFilter === 'all'
        ? WEAPONS
        : WEAPONS.filter((w) => w.weaponClass === state.weaponClassFilter);
    stripHtml = filtered
      .map((w) => {
        const owned = state.profile.ownedWeaponIds.includes(w.id);
        const equipped = state.profile.equippedWeaponId === w.id;
        return `
          <div class="item-tile ${equipped ? 'equipped' : ''}">
            <div class="item-tile-head">
              <span class="item-tile-title">${escapeHtml(w.cnName)}</span>
              <span class="rarity-dot" style="background:${RARITY_COLOR[w.rarity]}" title="${RARITY_LABEL[w.rarity]}"></span>
            </div>
            <div class="item-tile-sub">${escapeHtml(w.name)} · ${w.damage}伤 / ${w.fireRate}射速${w.blastRadius > 0 ? ' · AoE' : ''}</div>
            <button
              type="button"
              class="btn btn-sm ${equipped ? 'btn-primary' : owned ? 'btn-secondary' : 'btn-gold'}"
              data-action="${owned ? 'equip-weapon' : 'buy-weapon'}"
              data-id="${escapeHtml(w.id)}"
              ${equipped ? 'disabled' : ''}
            >
              ${equipped ? '已装备' : owned ? '装备' : `◈ ${w.unlockCost}`}
            </button>
          </div>
        `;
      })
      .join('');
  } else if (state.gunsmithTab === 'skins') {
    stripHtml = COSMETIC_SKINS.map((s) => {
      const owned = state.profile.ownedSkinIds.includes(s.id);
      const equipped = state.profile.equippedSkinId === s.id;
      const swatchBg = s.useGraffitiTexture
        ? `url('${ASSETS.blasterSkinGraffiti}') center/cover`
        : `linear-gradient(135deg, ${s.primaryColor}, ${s.accentColor})`;
      return `
        <div class="item-tile ${equipped ? 'equipped' : ''}">
          <div class="item-swatch" style="background:${swatchBg}"></div>
          <div class="item-tile-head">
            <span class="item-tile-title">${escapeHtml(s.cnName)}</span>
            <span class="rarity-dot" style="background:${RARITY_COLOR[s.rarity]}"></span>
          </div>
          <div class="item-tile-sub">${escapeHtml(s.description)}</div>
          <button
            type="button"
            class="btn btn-sm ${equipped ? 'btn-primary' : owned ? 'btn-secondary' : 'btn-gold'}"
            data-action="${owned ? 'equip-skin' : 'buy-skin'}"
            data-id="${escapeHtml(s.id)}"
            ${equipped ? 'disabled' : ''}
          >
            ${equipped ? '已涂装' : owned ? '使用' : `◈ ${s.unlockCost}`}
          </button>
        </div>
      `;
    }).join('');
  } else if (state.gunsmithTab === 'tagcards') {
    stripHtml = TAG_CARDS.map((t) => {
      const owned = state.profile.ownedTagCardIds.includes(t.id);
      const equipped = state.profile.equippedTagCardId === t.id;
      return `
        <div class="item-tile ${equipped ? 'equipped' : ''}">
          <img src="${escapeHtml(t.imageUrl)}" alt="${escapeHtml(t.cnName)}" class="item-tile-thumb" />
          <div class="item-tile-head">
            <span class="item-tile-title">${escapeHtml(t.cnName)}</span>
            <span class="rarity-dot" style="background:${RARITY_COLOR[t.rarity]}"></span>
          </div>
          <div class="item-tile-sub">${escapeHtml(t.tagline)}</div>
          <button
            type="button"
            class="btn btn-sm ${equipped ? 'btn-primary' : owned ? 'btn-secondary' : 'btn-gold'}"
            data-action="${owned ? 'equip-tagcard' : 'buy-tagcard'}"
            data-id="${escapeHtml(t.id)}"
            ${equipped ? 'disabled' : ''}
          >
            ${equipped ? '已佩戴' : owned ? '佩戴' : `◈ ${t.unlockCost}`}
          </button>
        </div>
      `;
    }).join('');
  } else {
    const slot = state.gunsmithTab as AttachmentSlot;
    const compatible = getCompatibleAttachments(weapon.weaponClass, slot);
    const list = compatible.length > 0 ? compatible : ATTACHMENTS.filter((a) => a.slot === slot);
    stripHtml = list
      .map((a) => {
        const isCompatible = a.compatibleClasses.includes(weapon.weaponClass);
        const owned = state.profile.ownedAttachmentIds.includes(a.id);
        const equipped = state.profile.equippedAttachments[slot] === a.id;
        return `
          <div class="item-tile ${equipped ? 'equipped' : ''}">
            <div class="item-tile-head">
              <span class="item-tile-title">${escapeHtml(a.cnName)}</span>
              <span class="rarity-dot" style="background:${a.visualColor}"></span>
            </div>
            <div class="item-tile-sub">${escapeHtml(a.description)}${isCompatible ? '' : '（当前枪型不兼容）'}</div>
            <button
              type="button"
              class="btn btn-sm ${equipped ? 'btn-primary' : owned ? 'btn-secondary' : 'btn-gold'}"
              data-action="${owned ? 'equip-attachment' : 'buy-attachment'}"
              data-slot="${slot}"
              data-id="${escapeHtml(a.id)}"
              ${equipped || (owned && !isCompatible) ? 'disabled' : ''}
            >
              ${equipped ? '已装配' : owned ? (isCompatible ? '通用装配' : '不兼容') : `◈ ${a.unlockCost}`}
            </button>
          </div>
        `;
      })
      .join('');
  }

  const classFilterRow =
    state.gunsmithTab === 'weapons'
      ? `<div class="row-wrap">${Object.entries(WEAPON_CLASS_LABEL)
          .map(
            ([k, lbl]) =>
              `<button type="button" class="btn btn-sm ${state.weaponClassFilter === k ? 'btn-cyan' : 'btn-ghost'}" data-action="filter-weapon-class" data-class="${k}">${lbl}</button>`,
          )
          .join('')}</div>`
      : '';

  return `
    <main class="page-shell gunsmith-shell" style="pointer-events: none;">
      <section class="gunsmith-top-panel">
        <div class="stack-sm">
          <div class="row-wrap">
            <h2>${escapeHtml(weapon.cnName)}</h2>
            <span class="text-muted">${escapeHtml(weapon.name)}</span>
          </div>
          <p class="card-desc" style="max-inline-size: 460px;">${escapeHtml(weapon.description)}（拖动画面可 360° 旋转检视武器与配件）</p>
        </div>
        <div class="gunsmith-weapon-stats">
          <div class="mini-stat"><span>伤害</span><strong class="text-lime">${stats.damage}${stats.pellets > 1 ? `×${stats.pellets}` : ''}</strong></div>
          <div class="mini-stat"><span>射速</span><strong>${stats.fireRate}/s</strong></div>
          <div class="mini-stat"><span>单发热度</span><strong class="text-gold">${stats.heatPerShot}</strong></div>
          <div class="mini-stat"><span>散热速度</span><strong class="text-cyan">${stats.coolingRate}/s</strong></div>
          <div class="mini-stat"><span>射程</span><strong>${stats.range}m</strong></div>
          <div class="mini-stat"><span>后坐力</span><strong>${stats.recoil}</strong></div>
        </div>
      </section>

      <div class="gunsmith-spacer" aria-hidden="true"></div>

      <section class="gunsmith-dock" aria-label="枪匠单行配件槽">
        <div class="gunsmith-cat-row">
          ${GUNSMITH_TABS.map(
            (t) =>
              `<button type="button" class="cat-pill ${state.gunsmithTab === t.id ? 'active' : ''}" data-action="gunsmith-tab" data-tab="${t.id}">${t.label}</button>`,
          ).join('')}
        </div>
        ${classFilterRow}
        <div class="gunsmith-strip">${stripHtml}</div>
      </section>
    </main>
  `;
}

export function renderDropsView(state: UIState): string {
  return `
    <main class="page-shell">
      <div class="section-head">
        <h2>补给箱空投（公示透明概率）</h2>
        <span>仅使用游戏内赚取的 N币 开启，零随机付费</span>
      </div>

      <div class="crate-grid">
        ${SUPPLY_CRATES.map((c) => {
          const canAfford = state.profile.nBucks >= c.cost;
          return `
            <article class="surface-card">
              <img src="${escapeHtml(c.imageUrl)}" alt="${escapeHtml(c.cnName)}" class="crate-img" />
              <div class="row-wrap" style="justify-content: space-between;">
                <h3>${escapeHtml(c.cnName)}</h3>
                <span class="text-gold" style="font-weight:700;">◈ ${c.cost}</span>
              </div>
              <p class="card-desc">${escapeHtml(c.description)}</p>
              <div class="odds-bar" aria-label="掉落概率条">
                <span style="width:${c.odds.common}%; background:${RARITY_COLOR.common};"></span>
                <span style="width:${c.odds.rare}%; background:${RARITY_COLOR.rare};"></span>
                <span style="width:${c.odds.epic}%; background:${RARITY_COLOR.epic};"></span>
                <span style="width:${c.odds.legendary}%; background:${RARITY_COLOR.legendary};"></span>
              </div>
              <div class="odds-list">
                <span>普通 ${c.odds.common}%</span>
                <span class="text-cyan">稀有 ${c.odds.rare}%</span>
                <span style="color:#ff7a29">史诗 ${c.odds.epic}%</span>
                <span class="text-gold">传奇 ${c.odds.legendary}%</span>
              </div>
              <button
                type="button"
                class="btn ${canAfford ? 'btn-gold' : 'btn-secondary'}"
                data-action="open-crate"
                data-tier="${c.tier}"
                ${canAfford ? '' : 'disabled'}
              >
                ${canAfford ? `开启 (◈ ${c.cost})` : `N币 不足 (${c.cost})`}
              </button>
            </article>
          `;
        }).join('')}
      </div>

      <div class="section-head">
        <h2>战术道具补给</h2>
        <span>对局中使用 Q / E / R / F 或屏幕按钮触发</span>
      </div>

      <div class="mode-grid">
        ${POWER_UPS.map((pu) => {
          const count = state.profile.powerUpInventory[pu.id] ?? 0;
          const canBuy = state.profile.nBucks >= pu.shopCost;
          return `
            <article class="surface-card">
              <div class="row-wrap" style="justify-content: space-between;">
                <h3>${escapeHtml(pu.cnName)} [${pu.hotkey}]</h3>
                <span class="stat-chip">库存 ${count}</span>
              </div>
              <p class="card-desc">${escapeHtml(pu.description)}</p>
              <div class="meta-row">
                <span>冷却 ${pu.cooldownSec}s</span>
                ${pu.durationSec > 0 ? `<span>持续 ${pu.durationSec}s</span>` : ''}
              </div>
              <button
                type="button"
                class="btn btn-cyan btn-sm"
                data-action="buy-powerup"
                data-id="${pu.id}"
                ${canBuy ? '' : 'disabled'}
              >
                补充 +2 (◈ ${pu.shopCost})
              </button>
            </article>
          `;
        }).join('')}
      </div>
    </main>
  `;
}

export function renderPassAndRankView(state: UIState): string {
  const rank = getRankForXp(state.profile.xp);
  const nextRank = RANK_TIERS.find((r) => r.minXp > state.profile.xp) ?? RANK_TIERS[RANK_TIERS.length - 1];
  const progressPct =
    nextRank.minXp <= rank.minXp
      ? 100
      : Math.min(100, Math.max(0, Math.round(((state.profile.xp - rank.minXp) / (nextRank.minXp - rank.minXp)) * 100)));

  return `
    <main class="page-shell">
      <section class="surface-card">
        <div class="row-wrap" style="justify-content: space-between;">
          <div>
            <h2>赛季 1 通行证 · 霓虹街头</h2>
            <p class="card-desc">所有通行证奖励完全透明固定展示，游玩对局积累通行证经验即可领取免费档。</p>
          </div>
          <span class="stat-chip rank">通行证 XP: ${state.profile.passXp}</span>
        </div>
        <div class="pass-grid">
          ${SEASON_PASS_TIERS.map((tier) => {
            const unlocked = state.profile.passXp >= tier.xpRequired;
            const freeClaimed = state.profile.claimedFreeTiers.includes(tier.level);
            const eliteClaimed = state.profile.claimedEliteTiers.includes(tier.level);
            return `
              <div class="pass-tier-card ${unlocked ? 'unlocked' : ''}">
                <div class="row-wrap" style="justify-content: space-between; font-size:0.8rem; font-weight:700;">
                  <span>第 ${tier.level} 级</span>
                  <span class="text-muted">${tier.xpRequired} XP</span>
                </div>
                <div class="pass-slot">
                  <span class="text-cyan">免费</span>
                  <strong>${escapeHtml(tier.freeReward.label)}</strong>
                  <button
                    type="button"
                    class="btn btn-sm ${freeClaimed ? 'btn-ghost' : unlocked ? 'btn-primary' : 'btn-secondary'}"
                    data-action="claim-pass-free"
                    data-level="${tier.level}"
                    ${!unlocked || freeClaimed ? 'disabled' : ''}
                  >${freeClaimed ? '已领取' : unlocked ? '领取' : '未解锁'}</button>
                </div>
                <div class="pass-slot elite">
                  <span class="text-gold">精英（买断预览）</span>
                  <strong>${escapeHtml(tier.eliteReward.label)}</strong>
                  <span class="text-muted" style="font-size:0.7rem;">${eliteClaimed ? '已领取' : state.profile.elitePass ? '可领' : '需授权解锁'}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <div class="lobby-two-col">
        <section class="surface-card">
          <div class="row-wrap" style="justify-content: space-between;">
            <h3>全球玩家军阶排行榜</h3>
            ${!state.isSignedIn ? `<button type="button" class="btn btn-cyan btn-sm" data-action="open-auth">登录后查看</button>` : ''}
          </div>
          <div class="stack-sm">
            <div class="row-wrap" style="justify-content: space-between; font-size:0.84rem;">
              <span>当前：<strong>${escapeHtml(rank.cnName)} (Lv.${rank.level})</strong></span>
              <span class="text-muted">${state.profile.xp} / ${nextRank.minXp} XP</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${progressPct}%"></div></div>
          </div>
          ${
            !state.isSignedIn
              ? `<p class="card-desc">请先登录账号以查看实时排行榜并同步你的排名。</p>`
              : state.leaderboard.length === 0
                ? `<p class="card-desc">暂无排行数据，快去完成一局 Solo 或多人派对抢占榜首！</p>`
                : `<div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>#</th><th>玩家</th><th>军阶</th><th>XP</th><th>淘汰</th></tr></thead>
                      <tbody>
                        ${state.leaderboard
                          .map((p, idx) => {
                            const r = getRankForXp(p.xp);
                            return `<tr>
                              <td>${idx + 1}</td>
                              <td>${escapeHtml(p.displayName)}</td>
                              <td>Lv.${r.level} ${escapeHtml(r.cnName)}</td>
                              <td class="text-gold">${p.xp}</td>
                              <td class="text-lime">${p.totalTags}</td>
                            </tr>`;
                          })
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
          }
        </section>

        <section class="surface-card">
          <h3>最近战绩记录</h3>
          ${
            !state.isSignedIn
              ? `<p class="card-desc">登录后自动归档你的单人波次与多人联机对局明细。</p>`
              : state.matchHistory.length === 0
                ? `<p class="card-desc">还没有历史对局记录。</p>`
                : `<div class="table-scroll">
                    <table class="data-table">
                      <thead><tr><th>模式</th><th>名次/波次</th><th>淘汰</th><th>奖励</th></tr></thead>
                      <tbody>
                        ${state.matchHistory
                          .map(
                            (m) => `<tr>
                              <td>${m.mode === 'solo' ? '单人' : m.mode === 'ffa' ? '混战' : '3v3'}</td>
                              <td>${m.mode === 'solo' ? `第 ${m.waveReached} 波` : `#${m.placement}`}</td>
                              <td class="text-lime">${m.tags}</td>
                              <td class="text-gold">+${m.rewardBucks}◈ / +${m.rewardXp}XP</td>
                            </tr>`,
                          )
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
          }
        </section>
      </div>
    </main>
  `;
}

export function renderCombatHud(state: UIState): string {
  const shieldPct = Math.max(0, Math.min(100, Math.round(state.shield)));
  const hpPct = Math.max(0, Math.min(100, Math.round(state.hp)));
  const heatPct = Math.max(0, Math.min(100, Math.round(state.heat)));
  const isMp = state.combatMode !== 'solo' && state.currentRoom;

  const statusPill = isMp
    ? `<span class="hud-pill">房间 ${escapeHtml(state.currentRoom!.code)} · ${Math.max(0, Math.ceil(state.currentRoom!.remainingSec))}s</span>`
    : `<span class="hud-pill text-lime">第 ${state.wave} 波 · 剩余 ${state.enemiesRemaining}</span>`;

  const bossBar = state.bossHud
    ? `<div class="hud-boss-bar">
        <div class="hud-boss-meta">
          <span>BOSS · ${escapeHtml(state.bossHud.name)}</span>
          <span>${Math.max(0, Math.ceil(state.bossHud.hp))} / ${Math.ceil(state.bossHud.maxHp)}</span>
        </div>
        <div class="hud-boss-track">
          <div class="hud-boss-fill" style="width:${Math.max(0, Math.min(100, (state.bossHud.hp / Math.max(1, state.bossHud.maxHp)) * 100))}%"></div>
        </div>
      </div>`
    : '';

  const tagCardHtml = state.tagCardPopup
    ? `<div class="tagcard-popup">
        <img src="${escapeHtml(state.tagCardPopup.tagCardUrl)}" alt="${escapeHtml(state.tagCardPopup.shooterName)} 名片" />
        <div class="tagcard-popup-info">
          <span class="text-coral">${state.tagCardPopup.eliminated ? '被淘汰 · ' : '受击 · '}${escapeHtml(state.tagCardPopup.shooterName)}</span>
          <span class="text-gold">Lv.${state.tagCardPopup.shooterRank}</span>
        </div>
      </div>`
    : '';

  return `
    <div class="combat-hud" aria-label="AR 战斗界面">
      <div class="hud-top">
        <div class="hud-cluster">
          ${statusPill}
          <span class="hud-pill text-gold">淘汰 ${isMp ? state.currentRoom!.players.find((p) => p.id === state.localPlayerId)?.tags ?? 0 : state.soloTags}</span>
          ${state.combatMode === 'solo' ? `<span class="hud-pill">◈ +${state.soloBucksEarned}</span>` : ''}
        </div>

        <div class="hud-cluster">
          <button type="button" class="btn btn-sm ${state.cameraActive ? 'btn-primary' : 'btn-secondary'}" data-action="toggle-camera">
            ${state.cameraActive ? '实景开' : '开启实景'}
          </button>
          <button type="button" class="btn btn-sm ${state.gyroActive ? 'btn-cyan' : 'btn-secondary'}" data-action="toggle-gyro">
            ${state.gyroActive ? '陀螺仪开' : '陀螺仪'}
          </button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="recenter">回正</button>
          <button type="button" class="btn btn-sm btn-coral" data-action="exit-combat">退出</button>
        </div>
      </div>

      ${state.combatMode === 'solo' ? `<div class="hud-compass" id="hud-compass" aria-label="敌方方位雷达"></div>` : ''}
      ${bossBar}
      ${tagCardHtml}

      <div class="reticle-center ${state.reticleState}" aria-hidden="true">
        <div class="reticle-ring"></div>
        <div class="reticle-hitmarker"></div>
        <div class="reticle-dot"></div>
      </div>

      ${
        state.cameraActive
          ? `<div class="vision-badge">${state.visionMode === 'local-silhouette' ? `端侧识别 ${Math.round(state.visionConfidence * 100)}% · 视频不出端` : '视觉校准中'}</div>`
          : `<div class="vision-badge" style="color:#d6e4f0;">点击画面射击 · 拖拽 / WASD 瞄准 · 空格连射</div>`
      }

      <div class="hud-bottom">
        <div class="vitals-panel">
          <div class="meter-row">
            <span class="text-cyan" style="inline-size:28px;">护盾</span>
            <div class="meter-bar"><div class="meter-fill shield" style="width:${shieldPct}%"></div></div>
            <span style="inline-size:28px; text-align:right;">${shieldPct}</span>
          </div>
          <div class="meter-row">
            <span class="text-lime" style="inline-size:28px;">生命</span>
            <div class="meter-bar"><div class="meter-fill hp" style="width:${hpPct}%"></div></div>
            <span style="inline-size:28px; text-align:right;">${hpPct}</span>
          </div>
          <div class="meter-row">
            <span class="${state.overheated ? 'text-coral' : 'text-gold'}" style="inline-size:28px;">${state.overheated ? '过热' : '热量'}</span>
            <div class="meter-bar"><div class="meter-fill heat ${state.overheated || heatPct > 78 ? 'hot' : ''}" style="width:${heatPct}%"></div></div>
            <span style="inline-size:28px; text-align:right;">${heatPct}</span>
          </div>
        </div>

        <div class="powerup-bar" aria-label="战术道具栏">
          ${POWER_UPS.map((pu) => {
            const qty = state.profile.powerUpInventory[pu.id] ?? 0;
            const cd = Math.ceil(state.powerUpCooldowns[pu.id] ?? 0);
            const disabled = qty <= 0 || cd > 0;
            return `<button
              type="button"
              class="pu-btn"
              data-action="use-powerup"
              data-id="${pu.id}"
              ${disabled ? 'disabled' : ''}
            >
              <strong>${cd > 0 ? `${cd}s` : pu.hotkey}</strong>
              <span>${escapeHtml(pu.cnName.slice(0, 2))} ×${qty}</span>
            </button>`;
          }).join('')}
        </div>

        <div class="fire-controls">
          <button type="button" class="ads-btn ${state.adsActive ? 'active' : ''}" data-action="toggle-ads">开镜</button>
          <button type="button" class="fire-btn" id="btn-combat-fire" data-action="fire-shot">开火</button>
        </div>
      </div>
    </div>
  `;
}

export function renderPodiumView(state: UIState): string {
  const p = state.podium;
  if (!p) return renderLobbyView(state);

  const podiumCards = p.players.slice(0, 3).map((pl, idx) => {
    const place = idx + 1;
    const medal = place === 1 ? '🥇' : place === 2 ? '🥈' : '🥉';
    return `
      <div class="podium-card place-${place}">
        <div style="font-size:2rem;">${medal}</div>
        <h3>${escapeHtml(pl.name)}</h3>
        <div class="text-lime" style="font-weight:700;">${pl.tags} 淘汰 / ${pl.deaths} 阵亡</div>
        <div class="text-muted">得分 ${pl.score}</div>
      </div>
    `;
  });

  return `
    <main class="page-shell podium-wrap">
      <div class="surface-card">
        <h1>${escapeHtml(p.title)}</h1>
        <p class="dialog-copy">${escapeHtml(p.subtitle)}</p>

        ${podiumCards.length > 0 ? `<div class="podium-grid">${podiumCards.join('')}</div>` : ''}

        <div class="profile-summary-stats" style="margin-block: 0.75rem;">
          <div class="kpi-cell">
            <div class="kpi-val text-lime">${p.mode === 'solo' ? `第 ${p.waveReached} 波` : `#${p.placement}`}</div>
            <div class="kpi-lbl">${p.mode === 'solo' ? '到达波次' : '最终名次'}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-val text-cyan">${p.tags}</div>
            <div class="kpi-lbl">淘汰数</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-val text-gold">+${p.rewardBucks} ◈</div>
            <div class="kpi-lbl">获得 N币 (+${p.rewardXp} XP)</div>
          </div>
        </div>

        <div class="hero-cta-row" style="justify-content:center; margin-top: 0.75rem;">
          <button type="button" class="btn btn-primary btn-lg" data-action="${p.mode === 'solo' ? 'start-solo' : 'open-room-modal'}">
            再来一局
          </button>
          <button type="button" class="btn btn-secondary btn-lg" data-action="nav" data-view="lobby">
            返回大厅
          </button>
        </div>
      </div>
    </main>
  `;
}

export function renderRoomDialogBody(state: UIState): string {
  const room = state.currentRoom;
  if (!room) {
    const roomsList =
      state.rooms.length === 0
        ? `<p class="card-desc">当前暂无公开房间，你可以立刻创建一局！</p>`
        : state.rooms
            .map(
              (r) => `
                <div class="room-player-row">
                  <div>
                    <strong>${escapeHtml(r.code)}</strong> · ${r.mode === 'ffa' ? '混战' : '3v3'}
                    <span class="text-muted">（房主 ${escapeHtml(r.hostName)} · ${r.playerCount}/${r.maxPlayers}）</span>
                  </div>
                  <button type="button" class="btn btn-cyan btn-sm" data-action="join-room" data-code="${escapeHtml(r.code)}" ${r.status !== 'lobby' ? 'disabled' : ''}>
                    ${r.status === 'lobby' ? '加入' : '对战中'}
                  </button>
                </div>
              `,
            )
            .join('');

    return `
      <div class="stack-md">
        <div class="row-wrap" style="justify-content: space-between;">
          <span class="stat-chip">${state.wsConnected ? '🟢 联机服务已连接' : '🟡 正在连接联机服务...'}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-action="refresh-rooms">刷新房间</button>
        </div>

        <div class="stack-sm">
          <h3>输入 4 位房间码加入</h3>
          <div class="row-wrap" style="flex-wrap: nowrap;">
            <input id="join-room-code-input" class="input-field" type="text" maxlength="4" placeholder="例如 TAGX" autocomplete="off" />
            <button type="button" class="btn btn-cyan" data-action="join-room-input">加入</button>
          </div>
        </div>

        <div class="stack-sm">
          <h3>创建私人派对房间</h3>
          <div class="row-wrap">
            <button type="button" class="btn btn-primary" data-action="create-room" data-mode="ffa">创建 4 人混战</button>
            <button type="button" class="btn btn-coral" data-action="create-room" data-mode="teams">创建 3v3 团队战</button>
          </div>
        </div>

        <div class="stack-sm">
          <h3>附近 / 公开房间</h3>
          <div class="room-player-list">${roomsList}</div>
        </div>
      </div>
    `;
  }

  const me = room.players.find((p) => p.id === state.localPlayerId);
  const isHost = room.hostId === state.localPlayerId;

  return `
    <div class="stack-md">
      <div class="row-wrap" style="justify-content: space-between;">
        <div>
          <div class="text-muted" style="font-size:0.78rem;">将下方 4 位房间码发给朋友</div>
          <div class="code-badge">${escapeHtml(room.code)}</div>
        </div>
        <div class="stack-sm" style="align-items: flex-end;">
          <span class="stat-chip">${room.mode === 'ffa' ? '个人混战 (≤4人)' : '3v3 团队战 (≤6人)'}</span>
          <span class="text-muted" style="font-size:0.78rem;">${room.players.length}/${room.maxPlayers} 名玩家</span>
        </div>
      </div>

      <div class="room-player-list">
        ${room.players
          .map((p) => {
            const teamTag =
              room.mode === 'teams'
                ? p.team === 'cyan'
                  ? '<span class="text-cyan">[电青队]</span>'
                  : '<span class="text-lime">[酸柠队]</span>'
                : '';
            return `
              <div class="room-player-row">
                <span>${teamTag} <strong>${escapeHtml(p.name)}</strong> ${p.isHost ? '👑' : ''} ${p.isBot ? '🤖' : ''}</span>
                <span class="${p.ready ? 'text-lime' : 'text-muted'}">${p.ready ? '已准备' : '准备中'}</span>
              </div>
            `;
          })
          .join('')}
      </div>

      <div class="row-wrap">
        <button type="button" class="btn btn-secondary btn-sm" data-action="toggle-ready">
          ${me?.ready ? '取消准备' : '我准备好了'}
        </button>
        ${
          room.mode === 'teams'
            ? `<button type="button" class="btn btn-cyan btn-sm" data-action="switch-team">切换队伍</button>`
            : ''
        }
        ${
          isHost
            ? `<button type="button" class="btn btn-secondary btn-sm" data-action="add-bot" ${room.players.length >= room.maxPlayers ? 'disabled' : ''}>+ 添加 AI 陪练</button>
               <button type="button" class="btn btn-secondary btn-sm" data-action="remove-bot">移除 AI</button>`
            : ''
        }
      </div>

      <div class="dialog-actions" style="justify-content: space-between;">
        <button type="button" class="btn btn-ghost" data-action="leave-room">退出房间</button>
        ${
          isHost
            ? `<button type="button" class="btn btn-primary btn-lg" data-action="start-mp-match">开始对战</button>`
            : `<span class="text-muted">等待房主开始...</span>`
        }
      </div>
    </div>
  `;
}

export function getSkinSwatchLabel(skinId: string): string {
  return getSkinById(skinId).cnName;
}
