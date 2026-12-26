import { buildWavePlan, createShuffledBossOrder, getBossById } from './data/bosses';
import {
  SEASON_PASS_TIERS,
  SUPPLY_CRATES,
  createDefaultProfile,
  getRankForXp,
} from './data/progression';
import {
  computeEffectiveWeaponStats,
  getAttachmentById,
  getPowerUpById,
  getSkinById,
  getTagCardById,
  getWeaponById,
} from './data/weapons';
import { NeonTagAREngine } from './game/arEngine';
import { soundEngine } from './game/audio';
import { createPlatformAdapter } from './platform/adapter';
import {
  apiCheckpointSolo,
  apiClaimPass,
  apiFinishSolo,
  apiPurchase,
  apiStartSolo,
  apiUsePowerUp,
  auth,
  isEmbeddedIframe,
  loadMatchHistory,
  loadOrCreateProfile,
  normalizeLocalhostUrl,
  reloadProfile,
  saveProfilePreferences,
  signInWithGoogle,
  signOutUser,
  subscribeAuth,
  subscribeLeaderboard,
} from './services/firebase';
import { multiplayerClient } from './services/multiplayer';
import type {
  AttachmentSlot,
  BossId,
  PowerUpId,
  ProjectileStyle,
  ServerWsMessage,
  SupplyCrateTier,
} from './types/game';
import {
  escapeHtml,
  renderCombatHud,
  renderDropsView,
  renderGunsmithView,
  renderLobbyView,
  renderPassAndRankView,
  renderPodiumView,
  renderRoomDialogBody,
  renderTopBar,
  type AppView,
  type GunsmithTab,
  type UIState,
} from './ui/views';
import './styles/index.css';

// Feature-detected progressive enhancement polyfills (Modern Web Guidance)
if (typeof HTMLButtonElement !== 'undefined' && !('commandForElement' in HTMLButtonElement.prototype)) {
  void import('invokers-polyfill');
}
if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
  void import('@oddbird/popover-polyfill');
}

const standaloneNormalized = normalizeLocalhostUrl();
const platform = createPlatformAdapter();
const engine = new NeonTagAREngine();

const uiRoot = document.getElementById('ui-root') as HTMLElement;
const stageEl = document.getElementById('three-stage') as HTMLElement;
const videoEl = document.getElementById('ar-camera-video') as HTMLVideoElement;
const flashOverlay = document.getElementById('vfx-flash-overlay') as HTMLElement;
const damageOverlay = document.getElementById('vfx-damage-overlay') as HTMLElement;
const splatLayer = document.getElementById('vfx-splat-layer') as HTMLElement;
const toastRegion = document.getElementById('toast-region') as HTMLElement;

const safetyDialog = document.getElementById('safety-dialog') as HTMLDialogElement;
const safetyLowFlashToggle = document.getElementById('safety-low-flash-toggle') as HTMLInputElement;
const authDialog = document.getElementById('auth-dialog') as HTMLDialogElement;
const authErrorBox = document.getElementById('auth-error-box') as HTMLElement;
const authBrowserFallback = document.getElementById('auth-browser-fallback') as HTMLElement;
const openStandaloneLink = document.getElementById('open-standalone-signin-link') as HTMLAnchorElement;
const btnGoogleSignIn = document.getElementById('btn-google-signin') as HTMLButtonElement;
const btnAuthClose = document.getElementById('btn-auth-close') as HTMLButtonElement;
const crateResultDialog = document.getElementById('crate-result-dialog') as HTMLDialogElement;
const crateResultBody = document.getElementById('crate-result-body') as HTMLElement;
const roomDialog = document.getElementById('room-dialog') as HTMLDialogElement;
const roomDialogBody = document.getElementById('room-dialog-body') as HTMLElement;
const btnRoomDialogClose = document.getElementById('btn-room-dialog-close') as HTMLButtonElement;

openStandaloneLink.href = standaloneNormalized;

// Light-dismiss fallback for <dialog closedby="any"> on browsers lacking closedBy (Safari)
function installDialogClosedByFallback(): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const isOutside = (e: PointerEvent, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dialog)) dialog.close();
    });
  }
}
installDialogClosedByFallback();

// ---------------------------------------------------------------------------
// State (signed-out visitors keep empty uid — no synthetic guest persistence)
// ---------------------------------------------------------------------------

const state: UIState = {
  view: 'lobby',
  profile: createDefaultProfile('', '派对游客', ''),
  isSignedIn: false,
  userEmailLabel: null,
  gunsmithTab: 'weapons',
  weaponClassFilter: 'all',
  muted: false,
  cameraActive: false,
  gyroActive: false,
  adsActive: false,
  combatMode: 'solo',
  wave: 1,
  enemiesRemaining: 0,
  shield: 100,
  hp: 100,
  heat: 0,
  overheated: false,
  bossHud: null,
  visionConfidence: 0,
  visionMode: 'demo',
  reticleState: 'idle',
  powerUpCooldowns: { flashbang: 0, frag: 0, smoke: 0, cooldown: 0 },
  tagCardPopup: null,
  matchTimerSec: 0,
  soloTags: 0,
  soloBucksEarned: 0,
  wsConnected: false,
  rooms: [],
  currentRoom: null,
  localPlayerId: null,
  chatLog: [],
  leaderboard: [],
  matchHistory: [],
  podium: null,
};

let bossOrder: BossId[] = createShuffledBossOrder();
let soloDeaths = 0;
let soloDamage = 0;
let soloXpEarned = 0;
let activeSoloRunId: string | null = null;
let soloStartSeq = 0;
let soloCpTags = 0;
let soloCpDamage = 0;
let waveTransitionTimer: number | null = null;
let fireHoldTimer: number | null = null;
let lastShotAt = 0;
let poseSyncTimer: number | null = null;
let cooldownTickTimer: number | null = null;
let tagCardTimer: number | null = null;
let flashTimer: number | null = null;
let damageFlashTimer: number | null = null;
let hitReticleTimer: number | null = null;
let unsubLeaderboard: (() => void) | null = null;
let mpWired = false;
let cloudSaveTimer: number | null = null;
let busyAction = false;

// ---------------------------------------------------------------------------
// Helpers: Toasts, VFX, Deferred Auth & Server-Authoritative Persistence
// ---------------------------------------------------------------------------

function showToast(msg: string): void {
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = msg;
  toastRegion.appendChild(item);
  try {
    if (!toastRegion.matches(':popover-open')) {
      toastRegion.showPopover();
    }
  } catch {
    toastRegion.classList.add(':popover-open');
  }
  window.setTimeout(() => {
    item.remove();
    if (toastRegion.children.length === 0) {
      try {
        toastRegion.hidePopover();
      } catch {
        toastRegion.classList.remove(':popover-open');
      }
    }
  }, 2400);
}

function triggerScreenFlash(opacity: number, durationMs: number): void {
  const safeOpacity = state.profile.lowFlashMode ? Math.min(0.42, opacity * 0.48) : Math.min(0.96, opacity);
  const safeDuration = state.profile.lowFlashMode ? Math.max(240, durationMs * 0.7) : Math.max(220, durationMs);
  flashOverlay.style.transition = 'opacity 0.06s linear';
  flashOverlay.style.opacity = String(safeOpacity);
  if (flashTimer !== null) window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    flashOverlay.style.transition = `opacity ${Math.max(400, safeDuration * 0.85)}ms ease-out`;
    flashOverlay.style.opacity = '0';
  }, 120);
}

function triggerDamageVignette(): void {
  damageOverlay.style.opacity = '0.9';
  if (damageFlashTimer !== null) window.clearTimeout(damageFlashTimer);
  damageFlashTimer = window.setTimeout(() => {
    damageOverlay.style.opacity = '0';
  }, 260);
}

function spawnScreenPaintSplat(): void {
  const splat = document.createElement('div');
  splat.className = 'screen-splat';
  const x = 18 + Math.random() * 64;
  const y = 18 + Math.random() * 64;
  const rot = Math.floor(Math.random() * 360);
  splat.style.left = `${x}%`;
  splat.style.top = `${y}%`;
  splat.style.setProperty('--rot', `${rot}deg`);
  splatLayer.appendChild(splat);
  window.setTimeout(() => splat.remove(), 1500);
}

function showTagCardOverlay(shooterName: string, shooterRank: number, tagCardUrl: string, eliminated: boolean): void {
  state.tagCardPopup = { shooterName, shooterRank, tagCardUrl, eliminated };
  if (state.view === 'combat') render();
  if (tagCardTimer !== null) window.clearTimeout(tagCardTimer);
  tagCardTimer = window.setTimeout(() => {
    state.tagCardPopup = null;
    if (state.view === 'combat') render();
  }, 1900);
}

function schedulePreferenceSave(): void {
  if (!state.isSignedIn || !state.profile.uid) return;
  if (cloudSaveTimer !== null) window.clearTimeout(cloudSaveTimer);
  cloudSaveTimer = window.setTimeout(() => {
    void saveProfilePreferences(state.profile).catch((err) => {
      console.warn('Preference save failed:', err);
    });
  }, 350);
}

async function promptSignInForSave(reason: string): Promise<boolean> {
  if (state.isSignedIn && state.profile.uid) return true;
  authErrorBox.hidden = true;
  authBrowserFallback.hidden = !isEmbeddedIframe();
  btnGoogleSignIn.textContent = '使用 Google 账号登录';
  const desc = document.getElementById('auth-dialog-desc');
  if (desc) desc.textContent = reason;

  const res = await signInWithGoogle();
  if (res.user) {
    state.profile = await loadOrCreateProfile(res.user);
    state.isSignedIn = true;
    showToast(`欢迎，${res.user.displayName || '派对玩家'}！已开启云端同步`);
    return true;
  }
  openStandaloneLink.href = res.standaloneUrl;
  if (res.needsBrowserOpen) authBrowserFallback.hidden = false;
  if (res.errorMessage) {
    authErrorBox.textContent = res.errorMessage;
    authErrorBox.hidden = false;
  }
  if (!authDialog.open) authDialog.showModal();
  return false;
}

async function refreshMatchHistory(): Promise<void> {
  if (!state.isSignedIn) return;
  try {
    state.matchHistory = await loadMatchHistory(20);
    if (state.view === 'pass') render();
  } catch (err) {
    console.warn('Failed to load match history:', err);
  }
}

function syncWeaponToEngine(): void {
  const weapon = getWeaponById(state.profile.equippedWeaponId);
  const skin = getSkinById(state.profile.equippedSkinId);
  engine.updateLoadout(weapon, state.profile.equippedAttachments, skin);
  engine.setLowFlashMode(state.profile.lowFlashMode);
}

function syncRoomLoadout(): void {
  if (!state.currentRoom) return;
  const tagCard = getTagCardById(state.profile.equippedTagCardId);
  multiplayerClient.updateLoadout({
    weaponId: state.profile.equippedWeaponId,
    skinId: state.profile.equippedSkinId,
    tagCardId: tagCard.id,
    tagCardUrl: tagCard.imageUrl,
    projectileStyle: state.profile.projectileStyle,
  });
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function updateStageMode(): void {
  const showStage = state.view === 'gunsmith' || state.view === 'combat';
  stageEl.classList.toggle('active', showStage);
  videoEl.classList.toggle('active', state.view === 'combat' && state.cameraActive);

  if (state.view === 'gunsmith') {
    engine.setMode('gunsmith');
    engine.setCameraActive(false);
    syncWeaponToEngine();
  } else if (state.view === 'combat') {
    engine.setMode('arena');
    engine.setCameraActive(state.cameraActive);
    syncWeaponToEngine();
  }
}

let lastRenderedView: AppView | null = null;
let radarTimer: number | null = null;
let stageTapStart: { x: number; y: number } | null = null;

function spawnDamagePopup(text: string, eliminated: boolean): void {
  const el = document.createElement('div');
  el.className = eliminated ? 'dmg-popup elim' : 'dmg-popup';
  el.textContent = text;
  const jitterX = (Math.random() - 0.5) * 44;
  const jitterY = (Math.random() - 0.5) * 28;
  el.style.left = `calc(50% + ${Math.round(jitterX)}px)`;
  el.style.top = `calc(46% + ${Math.round(jitterY)}px)`;
  splatLayer.appendChild(el);
  window.setTimeout(() => el.remove(), 750);
}

function updateRadarCompass(): void {
  if (state.view !== 'combat' || state.combatMode !== 'solo') return;
  const compass = document.getElementById('hud-compass');
  if (!compass) return;
  const blips = engine.getEnemyRadarBlips();
  compass.innerHTML = blips
    .map((b) => {
      const clamped = Math.max(-110, Math.min(110, b.relAz));
      const pct = 50 + (clamped / 110) * 46;
      return `<span class="compass-blip ${b.isBoss ? 'boss' : ''}" style="left:${pct.toFixed(1)}%"></span>`;
    })
    .join('');
}

function render(): void {
  const viewChanged = lastRenderedView !== state.view;
  lastRenderedView = state.view;
  if (viewChanged) {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }
  updateStageMode();

  if (state.view === 'combat') {
    uiRoot.innerHTML = renderCombatHud(state);
    updateRadarCompass();
    return;
  }

  let bodyHtml = '';
  if (state.view === 'lobby') bodyHtml = renderLobbyView(state);
  else if (state.view === 'gunsmith') bodyHtml = renderGunsmithView(state);
  else if (state.view === 'drops') bodyHtml = renderDropsView(state);
  else if (state.view === 'pass') bodyHtml = renderPassAndRankView(state);
  else if (state.view === 'podium') bodyHtml = renderPodiumView(state);

  uiRoot.innerHTML = `${renderTopBar(state)}${bodyHtml}`;
}

function updateRoomModal(): void {
  if (roomDialog.open) {
    roomDialogBody.innerHTML = renderRoomDialogBody(state);
  }
}

function patchCombatHudFast(): void {
  if (state.view !== 'combat') return;
  const shieldFill = uiRoot.querySelector('.meter-fill.shield') as HTMLElement | null;
  const hpFill = uiRoot.querySelector('.meter-fill.hp') as HTMLElement | null;
  const heatFill = uiRoot.querySelector('.meter-fill.heat') as HTMLElement | null;
  if (shieldFill) {
    const pct = Math.max(0, Math.min(100, Math.round(state.shield)));
    shieldFill.style.width = `${pct}%`;
    const num = shieldFill.parentElement?.nextElementSibling;
    if (num) num.textContent = String(pct);
  }
  if (hpFill) {
    const pct = Math.max(0, Math.min(100, Math.round(state.hp)));
    hpFill.style.width = `${pct}%`;
    const num = hpFill.parentElement?.nextElementSibling;
    if (num) num.textContent = String(pct);
  }
  if (heatFill) {
    const pct = Math.max(0, Math.min(100, Math.round(state.heat)));
    heatFill.style.width = `${pct}%`;
    heatFill.classList.toggle('hot', state.overheated || pct > 78);
    const label = heatFill.parentElement?.previousElementSibling;
    if (label) {
      label.textContent = state.overheated ? '过热' : '热量';
      label.className = state.overheated ? 'text-coral' : 'text-gold';
    }
    const num = heatFill.parentElement?.nextElementSibling;
    if (num) num.textContent = String(pct);
  }
  const bossFill = uiRoot.querySelector('.hud-boss-fill') as HTMLElement | null;
  if (bossFill && state.bossHud) {
    bossFill.style.width = `${Math.max(0, Math.min(100, (state.bossHud.hp / Math.max(1, state.bossHud.maxHp)) * 100))}%`;
    const span = uiRoot.querySelector('.hud-boss-meta span:last-child');
    if (span) span.textContent = `${Math.max(0, Math.ceil(state.bossHud.hp))} / ${Math.ceil(state.bossHud.maxHp)}`;
  }
  const badge = uiRoot.querySelector('.vision-badge');
  if (badge && state.cameraActive) {
    badge.textContent =
      state.visionMode === 'local-silhouette'
        ? `端侧识别 ${Math.round(state.visionConfidence * 100)}% · 视频不出端`
        : '视觉校准中';
  }
  const reticle = uiRoot.querySelector('.reticle-center');
  if (reticle) {
    reticle.classList.toggle('locked', state.reticleState === 'locked');
    reticle.classList.toggle('hit', state.reticleState === 'hit');
  }
}

// ---------------------------------------------------------------------------
// Engine Setup & Callbacks
// ---------------------------------------------------------------------------

try {
  engine.mount(stageEl, videoEl);
} catch (err) {
  console.error('3D WebGL engine failed to mount:', err);
}
engine.setCallbacks({
  onPlayerDamaged: (damage, sourceName, isBoss) => {
    if (state.view !== 'combat' || state.combatMode !== 'solo') return;
    soundEngine.playDamageTaken();
    platform.vibrate(isBoss ? [60, 40, 60] : 40);
    triggerDamageVignette();
    if (state.profile.projectileStyle === 'paintball') spawnScreenPaintSplat();

    const oldShield = state.shield;
    if (state.shield > 0) {
      const absorbed = Math.min(state.shield, damage);
      state.shield -= absorbed;
      const overflow = damage - absorbed;
      if (oldShield > 0 && state.shield === 0) soundEngine.playShieldBreak();
      state.hp = Math.max(0, state.hp - overflow);
    } else {
      state.hp = Math.max(0, state.hp - damage);
    }

    patchCombatHudFast();
    if (state.hp <= 0) {
      finishSoloRun(`被 ${sourceName} 淘汰`);
    }
  },
  onEnemyKilled: (evt) => {
    if (state.combatMode !== 'solo') return;
    soundEngine.playElimination();
    platform.vibrate([30, 20, 30]);
    state.soloTags += 1;
    state.soloBucksEarned += evt.rewardBucks;
    soloXpEarned += evt.rewardXp;
    if (evt.kind === 'boss') {
      state.bossHud = null;
      showToast(`击破 BOSS ${evt.name}！+${evt.rewardBucks} N币`);
    }
    state.enemiesRemaining = engine.getActiveEnemyCount();
    render();
  },
  onWaveCleared: () => {
    if (state.view !== 'combat' || state.combatMode !== 'solo') return;
    if (waveTransitionTimer !== null) return;
    soundEngine.playWaveClear();
    const wavePlan = buildWavePlan(state.wave, bossOrder);
    state.soloBucksEarned += wavePlan.rewardBucks;
    soloXpEarned += 35 + state.wave * 8;
    state.shield = Math.min(100, state.shield + 40);
    state.hp = Math.min(100, state.hp + 20);
    showToast(`第 ${state.wave} 波清除！奖励 +${wavePlan.rewardBucks} N币`);

    if (state.isSignedIn && activeSoloRunId) {
      const tagsDelta = Math.max(1, state.soloTags - soloCpTags);
      const damageDelta = Math.max(0, soloDamage - soloCpDamage);
      soloCpTags = state.soloTags;
      soloCpDamage = soloDamage;
      void apiCheckpointSolo({
        runId: activeSoloRunId,
        waveCleared: state.wave,
        tagsDelta,
        damageDelta,
      }).catch(() => {});
    }

    waveTransitionTimer = window.setTimeout(() => {
      waveTransitionTimer = null;
      if (state.view === 'combat' && state.combatMode === 'solo') {
        state.wave += 1;
        spawnSoloWave(state.wave);
      }
    }, 1400);
  },
  onPickupCollected: (evt) => {
    soundEngine.playUiClick();
    if (evt.kind === 'nbucks') {
      state.soloBucksEarned += evt.amount;
      showToast(`拾取 +${evt.amount} N币`);
    } else if (evt.kind === 'shield') {
      state.shield = Math.min(100, state.shield + evt.amount);
      showToast(`护盾充能 +${evt.amount}`);
    } else if (evt.kind === 'cooldown') {
      engine.resetHeat();
      soundEngine.playCooldownReset();
      showToast('拾取冷却核心，热量清零！');
    }
    patchCombatHudFast();
  },
  onFlashEffect: (evt) => {
    triggerScreenFlash(evt.opacity, evt.durationMs);
  },
  onHitFeedback: (info) => {
    soundEngine.playHit(info.eliminated);
    if (info.targetKind === 'drone' || info.targetKind === 'boss') {
      const dmgVal = Math.round(info.damage);
      soloDamage += dmgVal;
      spawnDamagePopup(info.eliminated ? `击破 -${dmgVal}` : `-${dmgVal}`, info.eliminated);
    }
    state.reticleState = 'hit';
    patchCombatHudFast();
    if (hitReticleTimer !== null) window.clearTimeout(hitReticleTimer);
    hitReticleTimer = window.setTimeout(() => {
      state.reticleState = 'idle';
      patchCombatHudFast();
    }, 150);
  },
  onVisionUpdate: (res) => {
    state.visionConfidence = res.confidence;
    state.visionMode = res.mode;
    if (res.confidence > 0.52 && state.reticleState === 'idle') {
      state.reticleState = 'locked';
    } else if (res.confidence <= 0.45 && state.reticleState === 'locked') {
      state.reticleState = 'idle';
    }
    patchCombatHudFast();
  },
  onAmmoHeatUpdate: (evt) => {
    if (evt.overheated && !state.overheated) {
      soundEngine.playOverheat();
      showToast('发射器过热！等待散热或按 F 冰冷急冻');
    }
    state.heat = evt.heat;
    state.overheated = evt.overheated;
    patchCombatHudFast();
  },
  onBossHpUpdate: (evt) => {
    if (evt.alive) {
      state.bossHud = { name: evt.name, hp: evt.hp, maxHp: evt.maxHp };
    } else {
      state.bossHud = null;
    }
    patchCombatHudFast();
  },
});

// ---------------------------------------------------------------------------
// Combat Actions: Solo & Multiplayer
// ---------------------------------------------------------------------------

function startSoloMode(): void {
  soundEngine.unlock();
  soundEngine.playUiClick();
  stopMpLoops();
  engine.clearEntities();
  engine.resetHeat();

  bossOrder = createShuffledBossOrder();
  state.combatMode = 'solo';
  state.view = 'combat';
  state.wave = 1;
  state.shield = 100;
  state.hp = 100;
  state.heat = 0;
  state.overheated = false;
  state.bossHud = null;
  state.soloTags = 0;
  state.soloBucksEarned = 0;
  state.powerUpCooldowns = { flashbang: 0, frag: 0, smoke: 0, cooldown: 0 };
  activeSoloRunId = null;
  const mySeq = ++soloStartSeq;
  soloCpTags = 0;
  soloCpDamage = 0;
  soloDeaths = 0;
  soloDamage = 0;
  soloXpEarned = 0;

  if (state.isSignedIn) {
    void apiStartSolo(state.profile.equippedWeaponId, state.profile.projectileStyle)
      .then((res) => {
        if (mySeq === soloStartSeq) activeSoloRunId = res.runId;
      })
      .catch((err) => {
        console.warn('Failed to start cloud solo session:', err);
      });
  }

  engine.recenter();
  spawnSoloWave(1);
  startCooldownTicker();
  if (radarTimer !== null) window.clearInterval(radarTimer);
  radarTimer = window.setInterval(updateRadarCompass, 140);
  render();
}

function spawnSoloWave(wave: number): void {
  const plan = buildWavePlan(wave, bossOrder);
  engine.setWaveMeta(wave);
  engine.clearEntities();

  if (plan.isBossWave && plan.bossId) {
    const boss = getBossById(plan.bossId);
    soundEngine.playBossWarning();
    showToast(`⚠ BOSS 来袭：${boss.cnName}（${boss.title}）`);
    engine.spawnBoss(plan.bossId, {
      azimuth: (Math.random() - 0.5) * 40,
      elevation: 6,
      distance: 10.5,
      hpMultiplier: 1 + (wave - 5) * 0.04,
    });
  }

  let idx = 0;
  const totalDrones = plan.drones.reduce((sum, g) => sum + g.count, 0);
  for (const group of plan.drones) {
    for (let i = 0; i < group.count; i++) {
      let baseAngle: number;
      if (wave === 1 && totalDrones <= 5) {
        // Place all Wave 1 drones in front so players engage immediately
        const step = totalDrones > 1 ? 84 / (totalDrones - 1) : 0;
        baseAngle = -42 + idx * step;
      } else {
        const pairOffset = plan.pairSpawn ? (idx % 2 === 0 ? -12 : 12) : 0;
        baseAngle = ((idx * 58) % 240) - 120 + pairOffset;
      }
      engine.spawnDrone(group.type, {
        azimuth: baseAngle,
        elevation: -2 + (idx % 3) * 5,
        distance: wave === 1 ? 8.2 + (idx % 2) * 1.1 : 8 + (idx % 4) * 1.4,
        hpMultiplier: group.hpMultiplier,
      });
      idx += 1;
    }
  }
  state.enemiesRemaining = engine.getActiveEnemyCount();
  render();
}

function finishSoloRun(reason: string): void {
  if (waveTransitionTimer !== null) {
    window.clearTimeout(waveTransitionTimer);
    waveTransitionTimer = null;
  }
  stopCombatLoops();
  engine.clearEntities();

  soloDeaths = 1;
  const estBucks = Math.min(2500, Math.max(40, state.wave * 30 + state.soloTags * 12));
  const estXp = Math.min(4000, Math.max(60, state.wave * 45 + state.soloTags * 20));
  const runId = activeSoloRunId;
  activeSoloRunId = null;

  state.podium = {
    mode: 'solo',
    title: `单人挑战结束 · 抵达第 ${state.wave} 波`,
    subtitle: reason,
    placement: 1,
    tags: state.soloTags,
    deaths: soloDeaths,
    waveReached: state.wave,
    rewardBucks: estBucks,
    rewardXp: estXp,
    players: [],
  };
  state.view = 'podium';
  render();

  if (state.isSignedIn && runId) {
    void apiFinishSolo({
      runId,
      waveReached: state.wave,
      tags: state.soloTags,
      deaths: soloDeaths,
      damageDealt: soloDamage,
    })
      .then((res) => {
        if (res.skipped) {
          if (state.podium) {
            state.podium.rewardBucks = 0;
            state.podium.rewardXp = 0;
          }
          showToast('对局时长过短，未计入奖励结算');
          render();
          return;
        }
        if (res.profile) {
          state.profile = res.profile;
        }
        if (state.podium) {
          state.podium.rewardBucks = res.rewardBucks;
          state.podium.rewardXp = res.rewardXp;
        }
        if (res.promotedToRank) {
          showToast(`晋升至 Lv.${res.promotedToRank}！奖励已发放`);
        }
        render();
        void refreshMatchHistory();
      })
      .catch((err) => {
        console.warn('Failed to record solo match:', err);
        showToast('云端战绩同步失败，请稍后重试');
      });
  } else if (!state.isSignedIn) {
    showToast('当前未登录：点击右上角「登录存档」可保存后续战绩与奖励');
  }
}

function fireSingleShot(): void {
  if (state.view !== 'combat') return;
  soundEngine.unlock();
  const weapon = getWeaponById(state.profile.equippedWeaponId);
  const stats = computeEffectiveWeaponStats(weapon, state.profile.equippedAttachments);
  const now = performance.now();
  const minIntervalMs = 1000 / Math.max(0.5, stats.fireRate);
  if (now - lastShotAt < minIntervalMs) return;

  const result = engine.fireShot(
    weapon,
    state.profile.projectileStyle,
    stats.damage,
    undefined,
    {
      spread: stats.spread,
      pellets: stats.pellets,
      range: stats.range,
      recoil: stats.recoil,
      heatPerShot: stats.heatPerShot,
      blastRadius: stats.blastRadius,
    },
  );

  if (!result.fired) return;
  lastShotAt = now;
  soundEngine.playShot(weapon.weaponClass, state.profile.projectileStyle);
  platform.vibrate(15);

  if (state.combatMode !== 'solo' && state.currentRoom) {
    const pose = engine.getPose();
    multiplayerClient.sendFire({
      weaponId: weapon.id,
      azimuth: pose.azimuth,
      elevation: pose.elevation,
      damage: stats.damage,
      visionConfidence: result.visionConfidence,
      targetId: result.targetPlayerId,
      projectileStyle: state.profile.projectileStyle,
    });
  }
}

function triggerPowerUpAction(id: PowerUpId): void {
  if (state.view !== 'combat') return;
  soundEngine.unlock();
  const qty = state.profile.powerUpInventory[id] ?? 0;
  if (qty <= 0 || state.powerUpCooldowns[id] > 0) return;

  const def = getPowerUpById(id);
  const pose = engine.getPose();
  state.profile.powerUpInventory[id] = Math.max(0, qty - 1);
  state.powerUpCooldowns[id] = def.cooldownSec;
  soundEngine.playPowerUp(id);
  platform.vibrate(id === 'frag' ? [50, 30, 80] : 30);

  if (state.combatMode === 'solo' && state.isSignedIn) {
    void apiUsePowerUp(id)
      .then((res) => {
        state.profile.powerUpInventory = res.powerUpInventory;
        if (state.view === 'combat') render();
      })
      .catch((err) => {
        state.profile.powerUpInventory[id] = qty;
        showToast(err instanceof Error ? err.message : '道具库存同步失败');
        if (state.view === 'combat') render();
      });
  }

  if (id === 'cooldown') {
    engine.resetHeat();
    state.heat = 0;
    state.overheated = false;
    showToast('已触发冰冷急冻：热量瞬间归零');
  } else if (id === 'frag') {
    engine.throwFragGrenade(pose.azimuth, pose.elevation, 9, state.combatMode === 'solo');
  } else if (id === 'smoke') {
    engine.deploySmoke(pose.azimuth, pose.elevation, 7.5, def.durationSec * 1000);
  } else if (id === 'flashbang') {
    engine.triggerFlashBang(0.92, state.profile.lowFlashMode);
    if (state.combatMode === 'solo') {
      showToast('闪光弹已引爆（包含投掷者致盲）');
    }
  }

  if (state.combatMode !== 'solo' && state.currentRoom) {
    multiplayerClient.sendPowerUp({
      powerUpId: id,
      azimuth: pose.azimuth,
      elevation: pose.elevation,
      distance: 9,
    });
  }

  render();
}

function startCooldownTicker(): void {
  if (cooldownTickTimer !== null) window.clearInterval(cooldownTickTimer);
  cooldownTickTimer = window.setInterval(() => {
    let changed = false;
    for (const k of ['flashbang', 'frag', 'smoke', 'cooldown'] as PowerUpId[]) {
      if (state.powerUpCooldowns[k] > 0) {
        state.powerUpCooldowns[k] = Math.max(0, state.powerUpCooldowns[k] - 1);
        changed = true;
      }
    }
    if (changed && state.view === 'combat') render();
  }, 1000);
}

function startPoseSync(): void {
  if (poseSyncTimer !== null) window.clearInterval(poseSyncTimer);
  poseSyncTimer = window.setInterval(() => {
    if (state.view === 'combat' && state.combatMode !== 'solo' && state.currentRoom) {
      const pose = engine.getPose();
      multiplayerClient.sendPose(pose.azimuth, pose.elevation);
    }
  }, 70);
}

function stopMpLoops(): void {
  if (poseSyncTimer !== null) {
    window.clearInterval(poseSyncTimer);
    poseSyncTimer = null;
  }
}

function stopCombatLoops(): void {
  stopMpLoops();
  if (fireHoldTimer !== null) {
    window.clearInterval(fireHoldTimer);
    fireHoldTimer = null;
  }
  if (cooldownTickTimer !== null) {
    window.clearInterval(cooldownTickTimer);
    cooldownTickTimer = null;
  }
  if (radarTimer !== null) {
    window.clearInterval(radarTimer);
    radarTimer = null;
  }
  if (waveTransitionTimer !== null) {
    window.clearTimeout(waveTransitionTimer);
    waveTransitionTimer = null;
  }
  engine.setAds(false);
  state.adsActive = false;
}

// ---------------------------------------------------------------------------
// Multiplayer Wiring
// ---------------------------------------------------------------------------

function ensureMultiplayerConnected(): void {
  if (!mpWired) {
    mpWired = true;
    multiplayerClient.onConnectionChange((connected) => {
      state.wsConnected = connected;
      updateRoomModal();
      if (connected) {
        if (auth.currentUser) {
          void auth.currentUser.getIdToken().then((t) => multiplayerClient.authenticate(t)).catch(() => {});
        }
        multiplayerClient.listRooms();
      }
    });
    multiplayerClient.onMessage(handleServerMessage);
  }
  multiplayerClient.connect();
}

function buildLocalPlayerPayload() {
  const tagCard = getTagCardById(state.profile.equippedTagCardId);
  return {
    name: state.profile.displayName || '派对玩家',
    weaponId: state.profile.equippedWeaponId,
    skinId: state.profile.equippedSkinId,
    tagCardId: tagCard.id,
    tagCardUrl: tagCard.imageUrl,
    rank: getRankForXp(state.profile.xp).level,
    projectileStyle: state.profile.projectileStyle,
  };
}

function handleServerMessage(msg: ServerWsMessage): void {
  switch (msg.type) {
    case 'welcome':
      state.localPlayerId = msg.clientId;
      break;
    case 'rooms_list':
      state.rooms = msg.rooms;
      updateRoomModal();
      break;
    case 'room_state': {
      state.currentRoom = msg.room;
      const me = msg.room.players.find((p) => p.id === state.localPlayerId);
      if (me && state.combatMode !== 'solo') {
        state.shield = me.shield;
        state.hp = me.hp;
      }
      if (msg.room.status === 'playing' && state.view === 'combat' && state.combatMode !== 'solo') {
        engine.syncRoomPlayers(msg.room.players, state.localPlayerId ?? '');
        patchCombatHudFast();
      }
      updateRoomModal();
      break;
    }
    case 'left_room':
      state.currentRoom = null;
      updateRoomModal();
      break;
    case 'error':
      showToast(msg.message);
      break;
    case 'match_started':
      state.currentRoom = msg.room;
      state.combatMode = msg.room.mode;
      state.view = 'combat';
      state.shield = 100;
      state.hp = 100;
      state.heat = 0;
      state.overheated = false;
      state.bossHud = null;
      state.powerUpCooldowns = { flashbang: 0, frag: 0, smoke: 0, cooldown: 0 };
      if (roomDialog.open) roomDialog.close();
      engine.clearEntities();
      engine.resetHeat();
      engine.syncRoomPlayers(msg.room.players, state.localPlayerId ?? '');
      startPoseSync();
      startCooldownTicker();
      showToast(`对局开始！房间 ${msg.room.code}`);
      render();
      break;
    case 'shot_fired': {
      if (msg.shooterId !== state.localPlayerId) {
        const w = getWeaponById(msg.weaponId);
        const shooter = state.currentRoom?.players.find((p) => p.id === msg.shooterId);
        engine.triggerRemoteShot(
          msg.azimuth,
          msg.elevation,
          msg.projectileStyle,
          w.tracerColor,
          shooter?.azimuth,
          shooter?.elevation,
        );
      }
      break;
    }
    case 'hit_event': {
      if (msg.targetId === state.localPlayerId) {
        state.shield = msg.shieldAfter;
        state.hp = msg.hpAfter;
        soundEngine.playDamageTaken();
        platform.vibrate(msg.eliminated ? [80, 40, 80] : 40);
        triggerDamageVignette();
        spawnScreenPaintSplat();
        showTagCardOverlay(msg.shooterName, msg.shooterRank, msg.shooterTagCardUrl, msg.eliminated);
        patchCombatHudFast();
      } else if (msg.shooterId === state.localPlayerId) {
        soundEngine.playHit(msg.eliminated);
        if (msg.eliminated) {
          soundEngine.playElimination();
          showToast(`淘汰 ${msg.targetName}！`);
        }
      }
      break;
    }
    case 'effect_spawned': {
      engine.spawnRemoteEffect(msg.effect);
      if (
        msg.effect.kind === 'flashbang' &&
        msg.blindedPlayerIds?.includes(state.localPlayerId ?? '')
      ) {
        soundEngine.playPowerUp('flashbang');
        triggerScreenFlash(0.95, msg.effect.durationMs || 2200);
      }
      break;
    }
    case 'match_ended': {
      stopCombatLoops();
      const me = msg.room.players.find((p) => p.id === state.localPlayerId);
      const sorted =
        msg.room.podium.length > 0
          ? msg.room.podium
          : [...msg.room.players].sort((a, b) => b.score - a.score);
      const placement = Math.max(1, sorted.findIndex((p) => p.id === state.localPlayerId) + 1);
      const won = placement === 1 || (msg.room.mode === 'teams' && me && msg.room.winnerTeam === me.team);
      const estBucks = won ? 220 : 110;
      const estXp = won ? 280 : 150;

      state.podium = {
        mode: msg.room.mode,
        title: won ? '🎉 派对冠军！' : `对局结算 · 第 ${placement} 名`,
        subtitle:
          msg.room.mode === 'teams'
            ? `获胜阵营：${msg.room.winnerTeam === 'cyan' ? '电青队' : '酸柠队'}`
            : `房间 ${msg.room.code} 结算完成`,
        placement,
        tags: me?.tags ?? 0,
        deaths: me?.deaths ?? 0,
        waveReached: 0,
        rewardBucks: estBucks,
        rewardXp: estXp,
        players: sorted,
        winnerTeam: msg.room.winnerTeam,
      };
      state.currentRoom = msg.room;
      state.view = 'podium';
      render();

      if (state.isSignedIn) {
        window.setTimeout(() => {
          void reloadProfile()
            .then((p) => {
              if (p) {
                state.profile = p;
                render();
              }
            })
            .catch((err) => {
              console.warn('Failed to reload settled MP profile:', err);
            });
          void refreshMatchHistory();
        }, 700);
      }
      break;
    }
    case 'chat':
      state.chatLog = [...state.chatLog.slice(-19), { from: msg.from, text: msg.text }];
      break;
  }
}

// ---------------------------------------------------------------------------
// Delegated UI Event Handlers
// ---------------------------------------------------------------------------

async function runPurchase(
  kind: 'weapon' | 'attachment' | 'skin' | 'tagcard' | 'powerup' | 'crate',
  itemId?: string,
  crateTier?: SupplyCrateTier,
): Promise<{ ok: boolean; profile?: typeof state.profile; reward?: { label: string; rarity: SupplyCrateTier } | null }> {
  if (busyAction) return { ok: false };
  const authed = await promptSignInForSave('登录账号后即可使用 N币 解锁装备、开启补给箱并云端保存收藏。');
  if (!authed) return { ok: false };

  busyAction = true;
  try {
    const res = await apiPurchase({ kind, itemId, crateTier });
    state.profile = res.profile;
    syncWeaponToEngine();
    syncRoomLoadout();
    return { ok: true, profile: res.profile, reward: res.reward };
  } catch (err) {
    showToast(err instanceof Error ? err.message : '操作失败，请稍后重试');
    return { ok: false };
  } finally {
    busyAction = false;
  }
}

document.addEventListener('click', async (ev) => {
  const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  if (!action || action === 'fire-shot') return;

  soundEngine.unlock();

  switch (action) {
    case 'nav': {
      const next = target.dataset.view as AppView;
      if (state.view === 'combat') stopCombatLoops();
      state.view = next;
      soundEngine.playUiClick();
      render();
      if (next === 'pass' && state.isSignedIn) void refreshMatchHistory();
      break;
    }
    case 'set-style': {
      const style = (target.dataset.style as ProjectileStyle) || 'paintball';
      state.profile.projectileStyle = style;
      soundEngine.playUiClick();
      syncRoomLoadout();
      schedulePreferenceSave();
      render();
      break;
    }
    case 'toggle-mute': {
      state.muted = !state.muted;
      soundEngine.setMuted(state.muted);
      render();
      break;
    }
    case 'open-safety': {
      safetyLowFlashToggle.checked = state.profile.lowFlashMode;
      safetyDialog.showModal();
      break;
    }
    case 'open-auth': {
      authErrorBox.hidden = true;
      authBrowserFallback.hidden = !isEmbeddedIframe();
      btnGoogleSignIn.textContent = state.isSignedIn ? '退出当前账号' : '使用 Google 账号登录';
      authDialog.showModal();
      break;
    }
    case 'start-solo':
      startSoloMode();
      break;
    case 'open-room-modal': {
      ensureMultiplayerConnected();
      if (auth.currentUser && multiplayerClient.isConnected) {
        void auth.currentUser.getIdToken().then((t) => multiplayerClient.authenticate(t)).catch(() => {});
      }
      roomDialogBody.innerHTML = renderRoomDialogBody(state);
      roomDialog.showModal();
      break;
    }
    case 'quick-room': {
      const mode = (target.dataset.mode as 'ffa' | 'teams') || 'ffa';
      ensureMultiplayerConnected();
      if (auth.currentUser && multiplayerClient.isConnected) {
        void auth.currentUser.getIdToken().then((t) => multiplayerClient.authenticate(t)).catch(() => {});
      }
      roomDialogBody.innerHTML = renderRoomDialogBody(state);
      roomDialog.showModal();
      multiplayerClient.createRoom(mode, buildLocalPlayerPayload(), false);
      break;
    }
    case 'refresh-rooms':
      multiplayerClient.listRooms();
      break;
    case 'create-room': {
      const mode = (target.dataset.mode as 'ffa' | 'teams') || 'ffa';
      multiplayerClient.createRoom(mode, buildLocalPlayerPayload(), false);
      break;
    }
    case 'join-room': {
      const code = target.dataset.code || '';
      if (code) multiplayerClient.joinRoom(code, buildLocalPlayerPayload());
      break;
    }
    case 'join-room-input': {
      const inp = document.getElementById('join-room-code-input') as HTMLInputElement | null;
      const code = (inp?.value || '').trim().toUpperCase();
      if (code.length !== 4) {
        showToast('请输入 4 位字母房间码');
        return;
      }
      multiplayerClient.joinRoom(code, buildLocalPlayerPayload());
      break;
    }
    case 'toggle-ready': {
      const me = state.currentRoom?.players.find((p) => p.id === state.localPlayerId);
      multiplayerClient.setReady(!me?.ready);
      break;
    }
    case 'switch-team': {
      const me = state.currentRoom?.players.find((p) => p.id === state.localPlayerId);
      multiplayerClient.switchTeam(me?.team === 'cyan' ? 'lime' : 'cyan');
      break;
    }
    case 'add-bot':
      multiplayerClient.addBot();
      break;
    case 'remove-bot':
      multiplayerClient.removeBot();
      break;
    case 'leave-room':
      multiplayerClient.leaveRoom();
      break;
    case 'start-mp-match':
      multiplayerClient.startMatch();
      break;
    case 'gunsmith-tab': {
      state.gunsmithTab = (target.dataset.tab as GunsmithTab) || 'weapons';
      soundEngine.playUiClick();
      render();
      break;
    }
    case 'filter-weapon-class': {
      state.weaponClassFilter = target.dataset.class || 'all';
      render();
      break;
    }
    case 'buy-weapon': {
      const w = getWeaponById(target.dataset.id || '');
      const res = await runPurchase('weapon', w.id);
      if (res.ok) {
        soundEngine.playCrateOpen(w.rarity);
        showToast(`已解锁并装备 ${w.cnName}`);
        render();
      }
      break;
    }
    case 'equip-weapon': {
      const id = target.dataset.id || '';
      if (state.profile.ownedWeaponIds.includes(id)) {
        state.profile.equippedWeaponId = id;
        soundEngine.playUiClick();
        syncWeaponToEngine();
        syncRoomLoadout();
        schedulePreferenceSave();
        render();
      }
      break;
    }
    case 'buy-attachment': {
      const att = getAttachmentById(target.dataset.id || '');
      if (!att) return;
      const res = await runPurchase('attachment', att.id);
      if (res.ok) {
        soundEngine.playCrateOpen(att.rarity);
        showToast(`已解锁通用配件 ${att.cnName}`);
        render();
      }
      break;
    }
    case 'equip-attachment': {
      const slot = target.dataset.slot as AttachmentSlot;
      const att = getAttachmentById(target.dataset.id || '');
      if (!att || att.slot !== slot || !state.profile.ownedAttachmentIds.includes(att.id)) return;
      state.profile.equippedAttachments[slot] = att.id;
      soundEngine.playUiClick();
      syncWeaponToEngine();
      schedulePreferenceSave();
      render();
      break;
    }
    case 'buy-skin': {
      const skin = getSkinById(target.dataset.id || '');
      const res = await runPurchase('skin', skin.id);
      if (res.ok) {
        soundEngine.playCrateOpen(skin.rarity);
        showToast(`已解锁涂装 ${skin.cnName}`);
        render();
      }
      break;
    }
    case 'equip-skin': {
      const id = target.dataset.id || '';
      if (state.profile.ownedSkinIds.includes(id)) {
        state.profile.equippedSkinId = id;
        soundEngine.playUiClick();
        syncWeaponToEngine();
        syncRoomLoadout();
        schedulePreferenceSave();
        render();
      }
      break;
    }
    case 'buy-tagcard': {
      const tc = getTagCardById(target.dataset.id || '');
      const res = await runPurchase('tagcard', tc.id);
      if (res.ok) {
        soundEngine.playCrateOpen(tc.rarity);
        showToast(`已解锁名片 ${tc.cnName}`);
        render();
      }
      break;
    }
    case 'equip-tagcard': {
      const id = target.dataset.id || '';
      if (state.profile.ownedTagCardIds.includes(id)) {
        state.profile.equippedTagCardId = id;
        soundEngine.playUiClick();
        syncRoomLoadout();
        schedulePreferenceSave();
        render();
      }
      break;
    }
    case 'open-crate': {
      const tier = (target.dataset.tier as SupplyCrateTier) || 'common';
      const crate = SUPPLY_CRATES.find((c) => c.tier === tier);
      if (!crate) return;
      const res = await runPurchase('crate', undefined, tier);
      if (res.ok && res.reward) {
        soundEngine.playCrateOpen(res.reward.rarity);
        crateResultBody.innerHTML = `
          <div class="stack-md" style="align-items:center; text-align:center;">
            <img src="${escapeHtml(crate.imageUrl)}" alt="" class="crate-img" />
            <div class="stat-chip rank">${escapeHtml(res.reward.rarity.toUpperCase())}</div>
            <h2>${escapeHtml(res.reward.label)}</h2>
            <p class="dialog-copy">已自动加入你的军械仓库</p>
          </div>
        `;
        crateResultDialog.showModal();
        render();
      }
      break;
    }
    case 'buy-powerup': {
      const id = target.dataset.id as PowerUpId;
      const pu = getPowerUpById(id);
      const res = await runPurchase('powerup', id);
      if (res.ok) {
        soundEngine.playUiClick();
        showToast(`补充 ${pu.cnName} ×2`);
        render();
      }
      break;
    }
    case 'claim-pass-free': {
      const level = Number(target.dataset.level);
      const tier = SEASON_PASS_TIERS.find((t) => t.level === level);
      if (!tier) return;
      const authed = await promptSignInForSave('登录账号即可领取赛季通行证免费奖励并同步进度。');
      if (!authed) return;
      try {
        const res = await apiClaimPass(level, 'free');
        state.profile = res.profile;
        soundEngine.playCrateOpen(res.reward.rarity);
        showToast(`已领取第 ${level} 级免费奖励：${res.reward.label}`);
        render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : '领取失败');
      }
      break;
    }
    case 'toggle-camera': {
      if (state.cameraActive) {
        platform.stopCamera();
        state.cameraActive = false;
        showToast('已切换回 3D 霓虹训练场');
      } else {
        const ok = await platform.startCamera(videoEl);
        state.cameraActive = ok;
        showToast(ok ? '已开启实景 AR 摄像头' : '摄像头不可用或被拒绝，保持 3D 训练场模式');
      }
      render();
      break;
    }
    case 'toggle-gyro': {
      if (state.gyroActive) {
        platform.stopGyro();
        state.gyroActive = false;
        showToast('已关闭陀螺仪');
      } else {
        const granted = await platform.requestGyroPermission();
        if (!granted) {
          showToast('当前设备未授权陀螺仪，可继续拖拽或用方向键瞄准');
        } else {
          platform.startGyro((sample) => engine.applyGyroSample(sample));
          state.gyroActive = true;
          showToast('已启用陀螺仪转身瞄准');
        }
      }
      render();
      break;
    }
    case 'recenter':
      engine.recenter();
      soundEngine.playUiClick();
      showToast('视角已回正');
      break;
    case 'toggle-ads':
      state.adsActive = !state.adsActive;
      engine.setAds(state.adsActive);
      render();
      break;
    case 'use-powerup':
      triggerPowerUpAction(target.dataset.id as PowerUpId);
      break;
    case 'exit-combat':
      stopCombatLoops();
      engine.clearEntities();
      if (state.combatMode !== 'solo' && state.currentRoom) {
        multiplayerClient.leaveRoom();
      }
      state.view = 'lobby';
      render();
      break;
  }
});

// Hold-to-fire support on fire button + quick tap-to-shoot on 3D canvas
document.addEventListener('pointerdown', (ev) => {
  const el = ev.target as HTMLElement | null;
  if (el?.closest('#btn-combat-fire')) {
    fireSingleShot();
    if (fireHoldTimer !== null) window.clearInterval(fireHoldTimer);
    fireHoldTimer = window.setInterval(() => fireSingleShot(), 85);
    return;
  }
  if (state.view === 'combat' && el && stageEl.contains(el)) {
    stageTapStart = { x: ev.clientX, y: ev.clientY };
  }
});
window.addEventListener('pointerup', (ev) => {
  if (fireHoldTimer !== null) {
    window.clearInterval(fireHoldTimer);
    fireHoldTimer = null;
  }
  if (stageTapStart && state.view === 'combat') {
    const dist = Math.hypot(ev.clientX - stageTapStart.x, ev.clientY - stageTapStart.y);
    stageTapStart = null;
    if (dist < 7) {
      fireSingleShot();
    }
  } else {
    stageTapStart = null;
  }
});
window.addEventListener('pointercancel', () => {
  if (fireHoldTimer !== null) {
    window.clearInterval(fireHoldTimer);
    fireHoldTimer = null;
  }
  stageTapStart = null;
});

// Desktop keyboard shortcuts during combat
window.addEventListener('keydown', (ev) => {
  if (state.view !== 'combat') return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    fireSingleShot();
  } else if (ev.code === 'KeyQ') triggerPowerUpAction('flashbang');
  else if (ev.code === 'KeyE') triggerPowerUpAction('frag');
  else if (ev.code === 'KeyR') triggerPowerUpAction('smoke');
  else if (ev.code === 'KeyF') triggerPowerUpAction('cooldown');
  else if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') {
    state.adsActive = true;
    engine.setAds(true);
    render();
  }
});
window.addEventListener('keyup', (ev) => {
  if (state.view === 'combat' && (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight')) {
    state.adsActive = false;
    engine.setAds(false);
    render();
  }
});

// Dialog Listeners
safetyDialog.addEventListener('close', () => {
  state.profile.lowFlashMode = safetyLowFlashToggle.checked;
  engine.setLowFlashMode(state.profile.lowFlashMode);
  platform.setStorage('neon_tag_safety_ack', '1');
  safetyDialog.returnValue = '';
  schedulePreferenceSave();
});

btnRoomDialogClose.addEventListener('click', () => roomDialog.close());
btnAuthClose.addEventListener('click', () => authDialog.close());

btnGoogleSignIn.addEventListener('click', async () => {
  if (state.isSignedIn) {
    await signOutUser();
    authDialog.close();
    showToast('已退出登录');
    return;
  }
  btnGoogleSignIn.disabled = true;
  authErrorBox.hidden = true;
  const res = await signInWithGoogle();
  btnGoogleSignIn.disabled = false;
  if (res.user) {
    authDialog.close();
    showToast(`欢迎回来，${res.user.displayName || '派对玩家'}！`);
  } else {
    openStandaloneLink.href = res.standaloneUrl;
    if (res.needsBrowserOpen) authBrowserFallback.hidden = false;
    if (res.errorMessage) {
      authErrorBox.textContent = res.errorMessage;
      authErrorBox.hidden = false;
    }
  }
});

// Auth & Cloud Data Lifecycle (all Firestore queries gated on onAuthStateChanged!)
subscribeAuth(async (user) => {
  unsubLeaderboard?.();
  unsubLeaderboard = null;

  if (!user) {
    if (state.view === 'combat') {
      stopCombatLoops();
      engine.clearEntities();
      state.view = 'lobby';
    }
    if (multiplayerClient.isConnected) {
      if (state.currentRoom) {
        multiplayerClient.leaveRoom();
      }
      multiplayerClient.deauthenticate();
    }
    state.isSignedIn = false;
    state.userEmailLabel = null;
    state.leaderboard = [];
    state.matchHistory = [];
    state.profile = createDefaultProfile('', '派对游客', '');
    syncWeaponToEngine();
    render();
    return;
  }

  state.isSignedIn = true;
  state.userEmailLabel = user.displayName || user.uid.slice(0, 6);
  if (multiplayerClient.isConnected) {
    void user.getIdToken().then((t) => multiplayerClient.authenticate(t)).catch(() => {});
  }
  try {
    state.profile = await loadOrCreateProfile(user);
    syncWeaponToEngine();
    render();
    unsubLeaderboard = subscribeLeaderboard((entries) => {
      state.leaderboard = entries;
      if (state.view === 'pass') render();
    });
    void refreshMatchHistory();
  } catch (err) {
    console.error('Failed loading cloud profile:', err);
    showToast('云端存档读取失败，请检查网络或重新登录');
  }
});

// Initial render + one-time safety modal
render();
if (platform.getStorage('neon_tag_safety_ack') !== '1') {
  safetyLowFlashToggle.checked = state.profile.lowFlashMode;
  safetyDialog.showModal();
}
