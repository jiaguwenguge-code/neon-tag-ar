import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ASSETS } from '../data/assets';
import { DRONES, getBossById } from '../data/bosses';
import {
  computeEffectiveWeaponStats,
  getAttachmentById,
  getSkinById,
  getWeaponById,
} from '../data/weapons';
import type {
  ActiveRoomEffect,
  AttachmentDef,
  AttachmentSlot,
  BossDef,
  BossId,
  CosmeticSkinDef,
  DroneDef,
  DroneType,
  EquippedAttachments,
  ProjectileStyle,
  RoomPlayerState,
  TeamId,
  WeaponDef,
} from '../types/game';
import type { GyroSample } from '../platform/adapter';
import { LocalVisionTracker, type VisionResult } from './vision';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type EngineMode = 'arena' | 'gunsmith';

export interface HitTargetInfo {
  targetId: string;
  targetKind: 'drone' | 'boss' | 'player' | 'projectile' | 'pickup';
  damage: number;
  eliminated: boolean;
  distance: number;
  azimuth: number;
  elevation: number;
  screenX: number;
  screenY: number;
  hpAfter?: number;
  maxHp?: number;
  rewardBucks?: number;
  rewardXp?: number;
  bossId?: BossId;
  droneType?: DroneType;
}

export interface FireShotOptions {
  spread?: number;
  pellets?: number;
  range?: number;
  recoil?: number;
  heatPerShot?: number;
  blastRadius?: number;
  ignoreHeat?: boolean;
}

export interface FireShotResult {
  fired: boolean;
  overheated: boolean;
  heat: number;
  hits: HitTargetInfo[];
  targetPlayerId?: string;
  visionConfidence: number;
}

export interface SpawnDroneOptions {
  azimuth?: number;
  elevation?: number;
  distance?: number;
  hpMultiplier?: number;
  hp?: number;
}

export interface SpawnBossOptions {
  azimuth?: number;
  elevation?: number;
  distance?: number;
  hpMultiplier?: number;
  hp?: number;
}

export interface PickupEvent {
  id: string;
  kind: 'nbucks' | 'cooldown' | 'shield';
  amount: number;
  label: string;
}

export interface EnemyKilledEvent {
  id: string;
  kind: 'drone' | 'boss';
  droneType?: DroneType;
  bossId?: BossId;
  rewardBucks: number;
  rewardXp: number;
  name: string;
}

export interface FlashEffectEvent {
  opacity: number;
  durationMs: number;
  lowFlashMode: boolean;
}

export interface AmmoHeatEvent {
  heat: number;
  overheated: boolean;
  canFire: boolean;
}

export interface BossHpEvent {
  id: string;
  bossId: BossId;
  name: string;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export interface EngineCallbacks {
  onPlayerDamaged?: (damage: number, sourceName: string, isBoss: boolean) => void;
  onEnemyKilled?: (evt: EnemyKilledEvent) => void;
  onWaveCleared?: () => void;
  onPickupCollected?: (evt: PickupEvent) => void;
  onFlashEffect?: (evt: FlashEffectEvent) => void;
  onHitFeedback?: (info: HitTargetInfo) => void;
  onVisionUpdate?: (result: VisionResult) => void;
  onAmmoHeatUpdate?: (evt: AmmoHeatEvent) => void;
  onBossHpUpdate?: (evt: BossHpEvent) => void;
}

// ---------------------------------------------------------------------------
// Internal entities
// ---------------------------------------------------------------------------

interface EnemyEntity {
  id: string;
  kind: 'drone' | 'boss';
  droneType?: DroneType;
  bossId?: BossId;
  name: string;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  hitMesh: THREE.Mesh;
  telegraphRing: THREE.Mesh;
  hpSprite: THREE.Sprite;
  hpCanvas: HTMLCanvasElement;
  hpCtx: CanvasRenderingContext2D | null;
  hpTexture: THREE.CanvasTexture;
  sniperBeam?: THREE.Mesh;
  extraSpinGroups: THREE.Object3D[];
  stealthMaterials: THREE.MeshStandardMaterial[];
  hp: number;
  maxHp: number;
  damage: number;
  rewardBucks: number;
  rewardXp: number;
  color: string;
  accentColor: string;
  azimuth: number;
  elevation: number;
  distance: number;
  baseAzimuth: number;
  baseElevation: number;
  baseDistance: number;
  orbitSpeed: number;
  bobPhase: number;
  fireInterval: number;
  fireTimer: number;
  chargeTime: number;
  isCharging: boolean;
  burstCount: number;
  hitRadius: number;
  hasSplit: boolean;
  hitFlash: number;
  scale: number;
  attackPattern: BossDef['attackPattern'] | 'drone';
}

interface EnemyProjectile {
  id: string;
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  damage: number;
  sourceName: string;
  isBoss: boolean;
  life: number;
  maxLife: number;
  color: string;
  hitRadius: number;
}

interface LaserTracer {
  group: THREE.Group;
  life: number;
  maxLife: number;
  materials: THREE.MeshBasicMaterial[];
}

interface PlayerPaintball {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  t: number;
  duration: number;
  arcHeight: number;
  color: string;
  onArrive?: () => void;
}

interface PaintSplatDecal {
  sprite: THREE.Sprite;
  life: number;
  maxLife: number;
  baseScale: number;
}

interface Particle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  gravity: number;
  life: number;
  maxLife: number;
  spin: THREE.Vector3;
  startScale: number;
  endScale: number;
  material: THREE.MeshBasicMaterial;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
}

interface FragGrenade {
  mesh: THREE.Mesh;
  beaconMat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  fuse: number;
  targetPos: THREE.Vector3;
  applyDamage: boolean;
}

interface SmokeCloud {
  sprites: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; offset: THREE.Vector3; drift: THREE.Vector3; baseScale: number }[];
  life: number;
  maxLife: number;
}

interface PickupEntity {
  id: string;
  kind: 'nbucks' | 'cooldown' | 'shield';
  amount: number;
  label: string;
  group: THREE.Group;
  pos: THREE.Vector3;
  life: number;
  maxLife: number;
  bobPhase: number;
}

interface MultiplayerMarker {
  id: string;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  shieldRing: THREE.Mesh;
  shieldMat: THREE.MeshBasicMaterial;
  blindRing: THREE.Mesh;
  hitMesh: THREE.Mesh;
  labelSprite: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelCtx: CanvasRenderingContext2D | null;
  labelTexture: THREE.CanvasTexture;
  currentAzimuth: number;
  targetAzimuth: number;
  currentElevation: number;
  targetElevation: number;
  distance: number;
  team: TeamId;
  alive: boolean;
  lastTagKey: string;
}

interface BlasterAssembly {
  root: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  laserBeam: THREE.Mesh | null;
  heatMaterials: THREE.MeshStandardMaterial[];
  cellMaterial: THREE.MeshStandardMaterial | null;
  hopperLiquidMat: THREE.MeshStandardMaterial | null;
  ventPositions: THREE.Object3D[];
}

// ---------------------------------------------------------------------------
// Math & Canvas helpers
// ---------------------------------------------------------------------------

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const CAMERA_HEIGHT = 1.55;
const BASE_ARENA_FOV = 66;
const GUNSMITH_FOV = 42;
const TEAM_COLORS: Record<TeamId, string> = {
  cyan: '#00F0FF',
  lime: '#B8FF00',
  ffa: '#FF4F9A',
};

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function wrapAngleDeg(deg: number): number {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a < -180) a += 360;
  return a;
}

function lerpAngleDeg(current: number, target: number, alpha: number): number {
  const diff = wrapAngleDeg(target - current);
  return wrapAngleDeg(current + diff * alpha);
}

/**
 * Shared spherical convention:
 * - azimuth 0 faces -Z; +90 faces +X; -90 faces -X; +/-180 faces +Z.
 * - elevation + rises toward +Y; - tilts toward -Y.
 */
function anglesToDirection(azimuthDeg: number, elevationDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const az = azimuthDeg * DEG2RAD;
  const el = elevationDeg * DEG2RAD;
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), -Math.cos(az) * cosEl).normalize();
}

function anglesToPosition(
  azimuthDeg: number,
  elevationDeg: number,
  distance: number,
  originY = CAMERA_HEIGHT,
  out = new THREE.Vector3()
): THREE.Vector3 {
  anglesToDirection(azimuthDeg, elevationDeg, out);
  out.multiplyScalar(distance);
  out.y += originY;
  return out;
}

function vectorToAngles(vec: THREE.Vector3, originY = CAMERA_HEIGHT): { azimuth: number; elevation: number; distance: number } {
  const dx = vec.x;
  const dy = vec.y - originY;
  const dz = vec.z;
  const dist = Math.hypot(dx, dy, dz) || 1;
  const az = wrapAngleDeg(Math.atan2(dx, -dz) * RAD2DEG);
  const el = clamp(Math.asin(clamp(dy / dist, -1, 1)) * RAD2DEG, -85, 85);
  return { azimuth: az, elevation: el, distance: dist };
}

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createProceduralGraffitiTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1f1547');
    grad.addColorStop(0.5, '#2b1b59');
    grad.addColorStop(1, '#102446');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const colors = ['#00F0FF', '#FF2BD6', '#B8FF00', '#FFD600', '#FF3366'];
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      const x = ((i * 67) % w);
      const y = ((i * 93) % h);
      const r = 8 + (i % 5) * 7;
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, 40);
    ctx.lineTo(w, 120);
    ctx.moveTo(20, 220);
    ctx.lineTo(w, 160);
    ctx.stroke();
  });
}

function createProceduralSplatTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 98);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.92)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 78, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + (i % 2) * 0.16;
      const dist = 54 + (i % 3) * 22;
      const rad = 10 + (i % 4) * 5;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * dist, cy + Math.sin(a) * dist, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function createSmokeTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const g = ctx.createRadialGradient(cx, cy, 6, cx, cy, 62);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.45, 'rgba(220,200,255,0.55)');
    g.addColorStop(1, 'rgba(180,120,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function createLoftFloorTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#181034';
    ctx.fillRect(0, 0, w, h);

    // Subtle concrete texture noise lines
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 64; i++) {
      ctx.beginPath();
      ctx.moveTo(0, (i * 8) % h);
      ctx.lineTo(w, (i * 8) % h);
      ctx.stroke();
    }

    // Neon grid
    ctx.strokeStyle = 'rgba(0,240,255,0.34)';
    ctx.lineWidth = 3;
    const step = 64;
    for (let i = 0; i <= w; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }

    // Corner graffiti paint accents
    const dots = [
      { x: 128, y: 128, c: 'rgba(255,43,214,0.22)', r: 34 },
      { x: 384, y: 256, c: 'rgba(184,255,0,0.18)', r: 42 },
      { x: 256, y: 416, c: 'rgba(0,240,255,0.20)', r: 30 },
    ];
    for (const d of dots) {
      ctx.fillStyle = d.c;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function createDroneFallbackTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#252645';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#00F0FF';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = '#FF2BD6';
    for (let y = 32; y < h; y += 48) {
      ctx.fillRect(24, y, w - 48, 8);
    }
    ctx.fillStyle = '#B8FF00';
    ctx.fillRect(36, 120, 80, 14);
  });
}

function createGlowSpriteTexture(innerColor = '#ffffff'): THREE.CanvasTexture {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 60);
    g.addColorStop(0, innerColor);
    g.addColorStop(0.4, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function normalizeAttachments(
  attachments?: EquippedAttachments | (AttachmentDef | undefined)[]
): AttachmentDef[] {
  if (!attachments) return [];
  if (Array.isArray(attachments)) {
    return attachments.filter((a): a is AttachmentDef => Boolean(a));
  }
  const result: AttachmentDef[] = [];
  const slots: AttachmentSlot[] = ['optic', 'emitter', 'grip', 'laser', 'cell'];
  for (const slot of slots) {
    const id = attachments[slot];
    if (!id) continue;
    const found = getAttachmentById(id);
    if (found) result.push(found);
  }
  return result;
}

function attachmentsArrayToEquipped(attachments: AttachmentDef[]): EquippedAttachments {
  const map: EquippedAttachments = {};
  for (const att of attachments) {
    map[att.slot] = att.id;
  }
  return map;
}

// ---------------------------------------------------------------------------
// Main Engine
// ---------------------------------------------------------------------------

export class NeonTagAREngine {
  private callbacks: EngineCallbacks;
  private container: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private gltfLoader = new GLTFLoader();
  private textureLoader = new THREE.TextureLoader();

  // Cached textures
  private graffitiTex: THREE.Texture;
  private droneTex: THREE.Texture;
  private splatTex: THREE.Texture;
  private smokeTex: THREE.Texture;
  private glowTex: THREE.Texture;
  private floorTex: THREE.CanvasTexture;

  // Scene roots
  private arenaGroup = new THREE.Group();
  private entityGroup = new THREE.Group();
  private vfxGroup = new THREE.Group();
  private markersGroup = new THREE.Group();
  private viewmodelPivot = new THREE.Group();
  private gunsmithGroup = new THREE.Group();
  private gunsmithTurntable = new THREE.Group();
  private gunsmithRing: THREE.Mesh | null = null;
  private arenaAmbientParticles: THREE.Points | null = null;

  // Lights
  private arenaLights = new THREE.Group();
  private gunsmithLights = new THREE.Group();

  // State
  private mode: EngineMode = 'arena';
  private cameraActive = false;
  private lowFlashMode = false;
  private adsActive = false;
  private waveNumber = 1;
  private disposed = false;
  private rafId = 0;
  private lastFrameTime = 0;
  private elapsedSec = 0;

  // Aiming & controls
  private azimuth = 0; // -180..180
  private elevation = 0; // -45..45
  private gyroZeroAlpha: number | null = null;
  private gyroZeroBeta: number | null = null;
  private hasGyroInput = false;
  private gyroAzimuthOffset = 0;
  private gyroElevationOffset = 0;
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private keysPressed = new Set<string>();

  // Gunsmith orbit inspection
  private gunsmithYaw = -0.65;
  private gunsmithPitch = 0.16;
  private gunsmithYawVel = 0;
  private gunsmithZoom = 1;

  // Loadout & weapon rig
  private currentWeapon: WeaponDef;
  private currentAttachments: AttachmentDef[] = [];
  private currentSkin: CosmeticSkinDef;
  private viewmodelAssembly: BlasterAssembly | null = null;
  private gunsmithAssembly: BlasterAssembly | null = null;
  private externalWeaponTemplate: THREE.Group | null = null;

  // Firing / heat / recoil
  private heat = 0;
  private overheated = false;
  private lastShotAt = 0;
  private recoilKick = 0;
  private recoilPitch = 0;
  private recoilRoll = 0;
  private steamTimer = 0;
  private lastReportedHeat = -1;
  private lastReportedOverheat = false;

  // Gameplay entities
  private enemies = new Map<string, EnemyEntity>();
  private enemyProjectiles: EnemyProjectile[] = [];
  private laserTracers: LaserTracer[] = [];
  private paintballs: PlayerPaintball[] = [];
  private splatDecals: PaintSplatDecal[] = [];
  private particles: Particle[] = [];
  private shockwaves: ShockwaveRing[] = [];
  private grenades: FragGrenade[] = [];
  private smokeClouds: SmokeCloud[] = [];
  private pickups = new Map<string, PickupEntity>();
  private roomMarkers = new Map<string, MultiplayerMarker>();
  private hadEnemiesInWave = false;
  private entitySeq = 1;

  // Shared geometries for particles/VFX
  private sharedSphereGeo = new THREE.SphereGeometry(0.1, 10, 8);
  private sharedParticleGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private sharedRingGeo = new THREE.TorusGeometry(0.65, 0.055, 10, 32);

  // Vision
  private visionTracker = new LocalVisionTracker(75);
  private lastVisionEmit = 0;
  private latestVision: VisionResult = {
    confidence: 0.5,
    hasMotion: false,
    contrast: 0.5,
    targetBox: null,
    mode: 'demo',
  };

  // Raycasting helpers
  private raycaster = new THREE.Raycaster();
  private tempVecA = new THREE.Vector3();
  private tempVecB = new THREE.Vector3();
  private tempVecC = new THREE.Vector3();

  // Bound event listeners
  private onPointerDownBound = (e: PointerEvent) => this.handlePointerDown(e);
  private onPointerMoveBound = (e: PointerEvent) => this.handlePointerMove(e);
  private onPointerUpBound = () => this.handlePointerUp();
  private onWheelBound = (e: WheelEvent) => this.handleWheel(e);
  private onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private onKeyUpBound = (e: KeyboardEvent) => this.handleKeyUp(e);

  constructor(callbacks: EngineCallbacks = {}) {
    this.callbacks = callbacks;

    this.currentWeapon = getWeaponById('viper');
    this.currentSkin = getSkinById('graffiti_party');

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(BASE_ARENA_FOV, 16 / 9, 0.05, 120);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(0, CAMERA_HEIGHT, 0);

    // Prepare fallback procedural textures immediately so meshes look great frame 1
    this.graffitiTex = createProceduralGraffitiTexture();
    this.droneTex = createDroneFallbackTexture();
    this.splatTex = createProceduralSplatTexture();
    this.smokeTex = createSmokeTexture();
    this.glowTex = createGlowSpriteTexture('#ffffff');
    this.floorTex = createLoftFloorTexture();
    this.floorTex.wrapS = THREE.RepeatWrapping;
    this.floorTex.wrapT = THREE.RepeatWrapping;
    this.floorTex.repeat.set(6, 6);

    // Asynchronously swap in high-res generated PNG art assets when available
    this.loadArtTextures();

    // Build scene hierarchy
    this.scene.add(this.arenaLights);
    this.scene.add(this.gunsmithLights);
    this.scene.add(this.arenaGroup);
    this.scene.add(this.entityGroup);
    this.scene.add(this.vfxGroup);
    this.scene.add(this.markersGroup);
    this.scene.add(this.gunsmithGroup);

    // Attach first-person blaster viewmodel rig to camera
    this.camera.add(this.viewmodelPivot);
    this.scene.add(this.camera);

    this.setupLighting();
    this.buildLoftArena();
    this.buildGunsmithShowcase();
    this.rebuildBlasters();
    this.applyModeVisuals();
  }

  private loadArtTextures(): void {
    const safeLoad = (url: string, onLoad: (tex: THREE.Texture) => void) => {
      if (!url) return;
      this.textureLoader.load(
        url,
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
          onLoad(tex);
        },
        undefined,
        () => {
          // Keep procedural fallback texture gracefully
        }
      );
    };

    safeLoad(ASSETS.blasterSkinGraffiti, (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      const oldTex = this.graffitiTex;
      this.graffitiTex = tex;
      this.arenaGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = (obj as THREE.Mesh).material;
          if (m instanceof THREE.MeshStandardMaterial && m.map === oldTex) {
            m.map = tex;
            m.needsUpdate = true;
          }
        }
      });
      this.rebuildBlasters();
      oldTex.dispose();
    });

    safeLoad(ASSETS.droneBossTexture, (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      const oldTex = this.droneTex;
      this.droneTex = tex;
      // Update existing enemy meshes
      this.enemies.forEach((enemy) => {
        enemy.bodyGroup.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = (obj as THREE.Mesh).material;
            if (m instanceof THREE.MeshStandardMaterial && m.userData.useDroneTex) {
              m.map = tex;
              m.needsUpdate = true;
            }
          }
        });
      });
      oldTex.dispose();
    });

    safeLoad(ASSETS.paintSplatDecal, (tex) => {
      const oldTex = this.splatTex;
      this.splatTex = tex;
      for (const sp of this.splatDecals) {
        if (sp.sprite.material.map === oldTex) {
          sp.sprite.material.map = tex;
          sp.sprite.material.needsUpdate = true;
        }
      }
      oldTex.dispose();
    });
  }

  private setupLighting(): void {
    // Arena vibrant street-party lighting (no purple haze)
    const hemi = new THREE.HemisphereLight('#d6f6ff', '#101d28', 1.45);
    const key = new THREE.DirectionalLight('#fff8ed', 1.65);
    key.position.set(8, 16, 10);
    const cyanRim = new THREE.DirectionalLight('#00e5ff', 1.1);
    cyanRim.position.set(-10, 6, -8);
    const coralPoint = new THREE.PointLight('#ff4769', 2.4, 38, 1.35);
    coralPoint.position.set(9, 5, -9);
    const limePoint = new THREE.PointLight('#a8ff00', 2.0, 38, 1.35);
    limePoint.position.set(-9, 4, -8);
    const viewFill = new THREE.PointLight('#e0faff', 1.45, 9, 1.5);
    viewFill.position.set(0.4, 0.5, 0.2);
    this.camera.add(viewFill);
    this.arenaLights.add(hemi, key, cyanRim, coralPoint, limePoint);

    // Gunsmith showcase studio lights
    const gsHemi = new THREE.HemisphereLight('#eafaff', '#0d1520', 1.6);
    const gsKey = new THREE.DirectionalLight('#ffffff', 2.25);
    gsKey.position.set(2.5, 3.5, 3.2);
    const gsCyan = new THREE.PointLight('#00e5ff', 2.8, 14, 1.4);
    gsCyan.position.set(-2.4, 1.2, 1.4);
    const gsCoral = new THREE.PointLight('#ff4769', 2.2, 14, 1.4);
    gsCoral.position.set(2.4, 0.6, -1.8);
    const gsLime = new THREE.PointLight('#a8ff00', 1.8, 10, 1.5);
    gsLime.position.set(0, -1.2, 2.0);
    this.gunsmithLights.add(gsHemi, gsKey, gsCyan, gsCoral, gsLime);
  }

  private buildLoftArena(): void {
    // Sky dome gradient shell (obsidian + teal-cyan street spotlights)
    const skyTex = makeCanvasTexture(128, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#070b12');
      g.addColorStop(0.38, '#0c1926');
      g.addColorStop(0.55, '#102836');
      g.addColorStop(0.75, '#0b1824');
      g.addColorStop(1, '#080c12');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    const skyGeo = new THREE.SphereGeometry(52, 24, 16);
    const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false });
    this.arenaGroup.add(new THREE.Mesh(skyGeo, skyMat));

    // Synth-graffiti concrete floor
    const floorGeo = new THREE.CircleGeometry(30, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTex,
      roughness: 0.42,
      metalness: 0.25,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    this.arenaGroup.add(floor);

    // Center glowing neon spawn octagon ring
    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.7, 1.95, 8),
      new THREE.MeshBasicMaterial({ color: '#00F0FF', side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.02;
    this.arenaGroup.add(centerRing);

    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(6.8, 7.02, 48),
      new THREE.MeshBasicMaterial({ color: '#FF2BD6', side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.02;
    this.arenaGroup.add(outerRing);

    // Surrounding loft pillars + glowing neon vertical light tubes
    const neonPalette = ['#00F0FF', '#FF2BD6', '#B8FF00', '#FFD600'];
    const pillarGeo = new THREE.BoxGeometry(0.9, 9.5, 0.9);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: '#20183d',
      roughness: 0.65,
      metalness: 0.35,
    });
    const tubeGeo = new THREE.BoxGeometry(0.14, 7.6, 0.14);

    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const radius = 15.5;
      const px = Math.sin(angle) * radius;
      const pz = -Math.cos(angle) * radius;
      const color = neonPalette[i % neonPalette.length];

      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.position.set(px, 4.75, pz);
      pillar.lookAt(0, 4.75, 0);
      this.arenaGroup.add(pillar);

      const tube = new THREE.Mesh(
        tubeGeo,
        new THREE.MeshBasicMaterial({ color })
      );
      tube.position.set(px * 0.955, 4.2, pz * 0.955);
      tube.lookAt(0, 4.2, 0);
      this.arenaGroup.add(tube);

      // Graffiti accent banner panel hanging halfway up every other pillar pair
      if (i % 2 === 0) {
        const panel = new THREE.Mesh(
          new THREE.PlaneGeometry(4.2, 1.9),
          new THREE.MeshStandardMaterial({
            map: this.graffitiTex,
            color: '#d8e8ff',
            emissive: color,
            emissiveIntensity: 0.18,
            roughness: 0.4,
            side: THREE.DoubleSide,
          })
        );
        panel.position.set(Math.sin(angle) * 14.3, 6.9, -Math.cos(angle) * 14.3);
        panel.lookAt(0, 6.9, 0);
        this.arenaGroup.add(panel);
      }
    }

    // Overhead neon truss halo rings
    const hoopA = new THREE.Mesh(
      new THREE.TorusGeometry(14.8, 0.12, 10, 48),
      new THREE.MeshBasicMaterial({ color: '#00F0FF' })
    );
    hoopA.rotation.x = Math.PI / 2;
    hoopA.position.y = 8.9;
    this.arenaGroup.add(hoopA);

    const hoopB = new THREE.Mesh(
      new THREE.TorusGeometry(9.2, 0.08, 8, 40),
      new THREE.MeshBasicMaterial({ color: '#B8FF00' })
    );
    hoopB.rotation.x = Math.PI / 2;
    hoopB.position.y = 9.6;
    this.arenaGroup.add(hoopB);

    // Stylized street-party cover blocks / crate barriers
    const coverConfigs = [
      { az: -35, dist: 11.2, w: 2.2, h: 1.0, d: 0.7, c: '#FF2BD6' },
      { az: 38, dist: 11.4, w: 2.0, h: 0.95, d: 0.7, c: '#00F0FF' },
      { az: 120, dist: 11.6, w: 2.3, h: 1.05, d: 0.7, c: '#B8FF00' },
      { az: -125, dist: 11.8, w: 2.1, h: 1.0, d: 0.7, c: '#FFD600' },
    ];
    for (const cfg of coverConfigs) {
      const grp = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.w, cfg.h, cfg.d),
        new THREE.MeshStandardMaterial({ color: '#241b44', roughness: 0.5, metalness: 0.3 })
      );
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(cfg.w + 0.06, 0.1, cfg.d + 0.06),
        new THREE.MeshBasicMaterial({ color: cfg.c })
      );
      trim.position.y = cfg.h * 0.42;
      grp.add(box, trim);
      const p = anglesToPosition(cfg.az, 0, cfg.dist, cfg.h / 2);
      grp.position.copy(p);
      grp.lookAt(0, cfg.h / 2, 0);
      this.arenaGroup.add(grp);
    }

    // Floating party bokeh dust particles
    const count = 160;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const paletteColors = [
      new THREE.Color('#00F0FF'),
      new THREE.Color('#FF2BD6'),
      new THREE.Color('#B8FF00'),
      new THREE.Color('#FFD600'),
    ];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3 + Math.random() * 17;
      positions[i * 3] = Math.sin(a) * r;
      positions[i * 3 + 1] = 0.6 + Math.random() * 8.5;
      positions[i * 3 + 2] = -Math.cos(a) * r;
      const c = paletteColors[i % paletteColors.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    dustGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const dustMat = new THREE.PointsMaterial({
      size: 0.22,
      map: this.glowTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.arenaAmbientParticles = new THREE.Points(dustGeo, dustMat);
    this.arenaGroup.add(this.arenaAmbientParticles);
  }

  private buildGunsmithShowcase(): void {
    // Vibrant stylized backdrop sphere for gunsmith studio (no purple haze)
    const bgTex = makeCanvasTexture(128, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#090d14');
      g.addColorStop(0.52, '#10202e');
      g.addColorStop(1, '#0b121c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    const bgSphere = new THREE.Mesh(
      new THREE.SphereGeometry(20, 20, 14),
      new THREE.MeshBasicMaterial({ map: bgTex, side: THREE.BackSide, depthWrite: false })
    );
    this.gunsmithGroup.add(bgSphere);

    // Pedestal base turntable
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.32, 0.22, 48),
      new THREE.MeshStandardMaterial({ color: '#141b26', roughness: 0.32, metalness: 0.72 })
    );
    base.position.y = -0.62;
    this.gunsmithGroup.add(base);

    const innerDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.98, 0.04, 48),
      new THREE.MeshStandardMaterial({ color: '#1a2636', roughness: 0.26, metalness: 0.8 })
    );
    innerDisc.position.y = -0.49;
    this.gunsmithGroup.add(innerDisc);

    this.gunsmithRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.06, 0.025, 12, 64),
      new THREE.MeshBasicMaterial({ color: '#00F0FF' })
    );
    this.gunsmithRing.rotation.x = Math.PI / 2;
    this.gunsmithRing.position.y = -0.47;
    this.gunsmithGroup.add(this.gunsmithRing);

    const outerTickRing = new THREE.Mesh(
      new THREE.RingGeometry(1.38, 1.44, 48),
      new THREE.MeshBasicMaterial({ color: '#FF2BD6', side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
    );
    outerTickRing.rotation.x = -Math.PI / 2;
    outerTickRing.position.y = -0.71;
    this.gunsmithGroup.add(outerTickRing);

    this.gunsmithTurntable.position.set(0, 0.02, 0);
    this.gunsmithGroup.add(this.gunsmithTurntable);
  }

  // -------------------------------------------------------------------------
  // Blaster procedural construction (weapon class + skin + all 5 attachments)
  // -------------------------------------------------------------------------

  private buildBlasterAssembly(
    weapon: WeaponDef,
    attachments: AttachmentDef[],
    skin: CosmeticSkinDef,
    isGunsmith: boolean
  ): BlasterAssembly {
    const root = new THREE.Group();
    const muzzleAnchor = new THREE.Object3D();
    const heatMaterials: THREE.MeshStandardMaterial[] = [];
    const ventPositions: THREE.Object3D[] = [];

    if (this.externalWeaponTemplate) {
      const cloned = this.externalWeaponTemplate.clone(true);
      cloned.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = (obj as THREE.Mesh).material;
          if (m instanceof THREE.MeshStandardMaterial) {
            const copy = m.clone();
            copy.color.multiply(new THREE.Color(skin.primaryColor));
            (obj as THREE.Mesh).material = copy;
          }
        }
      });
      root.add(cloned);
      muzzleAnchor.position.set(0, 0.04, -0.58);
      root.add(muzzleAnchor);
      return {
        root,
        muzzleAnchor,
        laserBeam: null,
        heatMaterials,
        cellMaterial: null,
        hopperLiquidMat: null,
        ventPositions,
      };
    }

    const bodyScale = weapon.bodyScale ?? [1, 1, 1];
    const [sx, sy, sz] = bodyScale;
    const isPistol = weapon.weaponClass === 'pistol';
    const isSmg = weapon.weaponClass === 'smg';
    const isShotgun = weapon.weaponClass === 'shotgun';
    const isHeavy = weapon.weaponClass === 'heavy';

    const barrelLen = clamp(weapon.barrelLength ?? (isPistol ? 0.34 : isSmg ? 0.42 : isHeavy ? 0.68 : 0.56), 0.28, 0.85);
    const bodyLen = (isPistol ? 0.34 : isSmg ? 0.44 : isShotgun ? 0.52 : isHeavy ? 0.62 : 0.54) * sz;
    const bodyH = (isPistol ? 0.11 : isShotgun ? 0.145 : isHeavy ? 0.175 : 0.13) * sy;
    const bodyW = (isPistol ? 0.08 : isShotgun ? 0.115 : isHeavy ? 0.145 : 0.095) * sx;

    const primaryColor = new THREE.Color(skin.primaryColor || '#26234a');
    const accentColor = new THREE.Color(skin.accentColor || weapon.tracerColor || '#00F0FF');
    const emissiveColor = new THREE.Color(skin.emissiveColor || weapon.tracerColor || '#00F0FF');

    const bodyMat = new THREE.MeshStandardMaterial({
      color: skin.useGraffitiTexture ? primaryColor.clone().lerp(new THREE.Color('#ffffff'), 0.48) : primaryColor,
      map: skin.useGraffitiTexture ? this.graffitiTex : null,
      roughness: 0.32,
      metalness: 0.42,
    });

    const accentMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.26,
      metalness: 0.55,
      emissive: accentColor,
      emissiveIntensity: 0.18,
    });

    const darkFrameMat = new THREE.MeshStandardMaterial({
      color: '#17152a',
      roughness: 0.48,
      metalness: 0.72,
    });

    const glowPipeMat = new THREE.MeshStandardMaterial({
      color: emissiveColor,
      emissive: emissiveColor,
      emissiveIntensity: 1.5,
      roughness: 0.18,
      metalness: 0.2,
    });
    heatMaterials.push(glowPipeMat);

    // Main sculpted receiver body
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyLen), bodyMat);
    receiver.position.set(0, 0.02, -bodyLen * 0.18);
    root.add(receiver);

    // Upper shroud chamfer rail
    const topShroud = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.86, bodyH * 0.32, bodyLen * 0.92), accentMat);
    topShroud.position.set(0, 0.02 + bodyH * 0.56, -bodyLen * 0.18);
    root.add(topShroud);

    // Top tactical rail
    const rail = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.48, 0.018, bodyLen * 0.78), darkFrameMat);
    rail.position.set(0, 0.02 + bodyH * 0.76, -bodyLen * 0.18);
    root.add(rail);

    // Glowing side heat-indicator strips
    const stripGeo = new THREE.BoxGeometry(bodyW + 0.008, 0.016, bodyLen * 0.62);
    const sideStrip = new THREE.Mesh(stripGeo, glowPipeMat);
    sideStrip.position.set(0, 0.026, -bodyLen * 0.2);
    root.add(sideStrip);

    // Rear heat meter display facing the player
    const rearHeatBar = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.65, 0.022, 0.012), glowPipeMat);
    rearHeatBar.position.set(0, 0.03 + bodyH * 0.28, bodyLen * 0.32 + 0.008);
    root.add(rearHeatBar);

    // Barrel assembly adapting to class
    const barrelStartZ = -bodyLen * 0.66;
    const barrelEndZ = barrelStartZ - barrelLen * 0.78;
    const barrelMidZ = (barrelStartZ + barrelEndZ) * 0.5;
    const actualBarrelLen = Math.abs(barrelEndZ - barrelStartZ);

    if (isShotgun) {
      // Chunky twin-barrel + pump slide
      const tubeGeo = new THREE.CylinderGeometry(0.028, 0.028, actualBarrelLen, 16);
      tubeGeo.rotateX(Math.PI / 2);
      const topTube = new THREE.Mesh(tubeGeo, darkFrameMat);
      topTube.position.set(0, 0.048, barrelMidZ);
      const botTube = new THREE.Mesh(tubeGeo, bodyMat);
      botTube.position.set(0, -0.008, barrelMidZ + 0.02);
      const pump = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.92, 0.06, actualBarrelLen * 0.44), accentMat);
      pump.position.set(0, -0.012, barrelMidZ + 0.04);
      root.add(topTube, botTube, pump);
    } else if (isHeavy) {
      // Heavy rotating multi-barrel shroud / railgun
      const outerShroud = new THREE.Mesh(
        new THREE.BoxGeometry(bodyW * 0.96, bodyH * 0.72, actualBarrelLen * 0.95),
        bodyMat
      );
      outerShroud.position.set(0, 0.024, barrelMidZ + 0.02);
      root.add(outerShroud);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const bGeo = new THREE.CylinderGeometry(0.019, 0.019, actualBarrelLen * 1.05, 12);
        bGeo.rotateX(Math.PI / 2);
        const bMesh = new THREE.Mesh(bGeo, darkFrameMat);
        bMesh.position.set(Math.cos(a) * 0.028, 0.028 + Math.sin(a) * 0.026, barrelMidZ);
        root.add(bMesh);
      }
      const coilMat = glowPipeMat;
      for (let i = 0; i < 2; i++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.01, 10, 20), coilMat);
        ring.position.set(0, 0.025, barrelStartZ - actualBarrelLen * (0.3 + i * 0.36));
        root.add(ring);
      }
    } else {
      // Sleek barrel shroud + inner glowing core barrel
      const shroud = new THREE.Mesh(
        new THREE.BoxGeometry(bodyW * 0.68, bodyH * 0.56, actualBarrelLen * 0.85),
        bodyMat
      );
      shroud.position.set(0, 0.032, barrelMidZ + 0.03);
      const barrelGeo = new THREE.CylinderGeometry(0.021, 0.023, actualBarrelLen, 16);
      barrelGeo.rotateX(Math.PI / 2);
      const barrel = new THREE.Mesh(barrelGeo, darkFrameMat);
      barrel.position.set(0, 0.035, barrelMidZ);
      const glowTipRing = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.006, 8, 20), glowPipeMat);
      glowTipRing.position.set(0, 0.035, barrelEndZ + 0.015);
      root.add(shroud, barrel, glowTipRing);
    }

    // Vent anchors for overheat steam/sparks
    for (let i = 0; i < 2; i++) {
      const vent = new THREE.Object3D();
      vent.position.set(i === 0 ? -bodyW * 0.55 : bodyW * 0.55, 0.055, barrelMidZ);
      root.add(vent);
      ventPositions.push(vent);
    }

    // Translucent street-paintball hopper / energy chamber mounted off-axis
    const paintColor = new THREE.Color(weapon.paintColor || weapon.tracerColor || '#00F0FF');
    const hopperLiquidMat = new THREE.MeshStandardMaterial({
      color: paintColor,
      emissive: paintColor,
      emissiveIntensity: 0.72,
      roughness: 0.15,
      metalness: 0.1,
    });
    const hopperShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.028, 0.11, 14),
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.28,
        roughness: 0.08,
        metalness: 0.1,
      })
    );
    hopperShell.position.set(bodyW * 0.72, 0.075, -bodyLen * 0.05);
    hopperShell.rotation.z = -0.32;
    const hopperCore = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), hopperLiquidMat);
    hopperCore.position.copy(hopperShell.position);
    root.add(hopperShell, hopperCore);

    // Rear grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.58, 0.17, 0.068), darkFrameMat);
    grip.position.set(0, -0.095, bodyLen * 0.18);
    grip.rotation.x = 0.24;
    root.add(grip);

    // Rear stock for non-pistols
    if (!isPistol) {
      const stockLen = isSmg ? 0.16 : 0.26;
      const stock = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.56, 0.065, stockLen), darkFrameMat);
      stock.position.set(0, 0.015, bodyLen * 0.34 + stockLen * 0.45);
      const buttPad = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.62, 0.145, 0.036), accentMat);
      buttPad.position.set(0, -0.012, bodyLen * 0.34 + stockLen * 0.92);
      root.add(stock, buttPad);
    }

    // Attachment map lookup
    const attBySlot = new Map<AttachmentSlot, AttachmentDef>();
    for (const att of attachments) {
      attBySlot.set(att.slot, att);
    }

    // 1. OPTIC slot
    const optic = attBySlot.get('optic');
    if (optic) {
      const optColor = new THREE.Color(optic.visualColor || '#00F0FF');
      const opticGroup = new THREE.Group();
      opticGroup.position.set(0, 0.02 + bodyH * 0.78 + 0.02, -bodyLen * 0.12);
      const optMat = new THREE.MeshStandardMaterial({ color: '#1b1c30', roughness: 0.35, metalness: 0.8 });
      const lensMat = new THREE.MeshBasicMaterial({ color: optColor, transparent: true, opacity: 0.45, side: THREE.DoubleSide });
      const dotMat = new THREE.MeshBasicMaterial({ color: optColor });

      if (optic.visualStyle === 'scope' || optic.visualStyle === 'prism') {
        const tubeLen = optic.visualStyle === 'scope' ? 0.22 : 0.14;
        const tubeGeo = new THREE.CylinderGeometry(0.03, 0.034, tubeLen, 16);
        tubeGeo.rotateX(Math.PI / 2);
        const tube = new THREE.Mesh(tubeGeo, optMat);
        tube.position.y = 0.036;
        const frontRing = new THREE.Mesh(new THREE.TorusGeometry(0.033, 0.005, 8, 20), dotMat);
        frontRing.position.set(0, 0.036, -tubeLen * 0.5);
        const mount = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, tubeLen * 0.55), optMat);
        mount.position.y = 0.01;
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 16), lensMat);
        lens.position.set(0, 0.036, -tubeLen * 0.5 + 0.002);
        opticGroup.add(tube, frontRing, mount, lens);
      } else {
        // 'holo' or 'reflex'
        const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.018, 0.09), optMat);
        const hoodW = optic.visualStyle === 'holo' ? 0.068 : 0.052;
        const hoodH = optic.visualStyle === 'holo' ? 0.056 : 0.044;
        const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.008, hoodH, 0.055), optMat);
        leftWall.position.set(-hoodW * 0.45, hoodH * 0.5, 0);
        const rightWall = leftWall.clone();
        rightWall.position.x = hoodW * 0.45;
        const topWall = new THREE.Mesh(new THREE.BoxGeometry(hoodW, 0.008, 0.055), optMat);
        topWall.position.set(0, hoodH, 0);
        const glass = new THREE.Mesh(new THREE.PlaneGeometry(hoodW * 0.78, hoodH * 0.78), lensMat);
        glass.position.set(0, hoodH * 0.52, -0.01);
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 8), dotMat);
        dot.position.set(0, hoodH * 0.52, -0.01);
        opticGroup.add(basePlate, leftWall, rightWall, topWall, glass, dot);
      }
      root.add(opticGroup);
    }

    // 2. EMITTER slot (muzzle tip offset)
    let muzzleTipZ = barrelEndZ - 0.02;
    const emitter = attBySlot.get('emitter');
    if (emitter) {
      const emColor = new THREE.Color(emitter.visualColor || '#00F0FF');
      const emMat = new THREE.MeshStandardMaterial({
        color: '#201e3a',
        roughness: 0.3,
        metalness: 0.8,
        emissive: emColor,
        emissiveIntensity: 0.25,
      });
      const emGlow = new THREE.MeshBasicMaterial({ color: emColor });
      const emGroup = new THREE.Group();
      emGroup.position.set(0, 0.035, barrelEndZ);

      if (emitter.visualStyle === 'choke') {
        const coneGeo = new THREE.CylinderGeometry(0.044, 0.024, 0.11, 16);
        coneGeo.rotateX(Math.PI / 2);
        const cone = new THREE.Mesh(coneGeo, emMat);
        cone.position.z = -0.055;
        const tipRing = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.006, 8, 20), emGlow);
        tipRing.position.z = -0.105;
        emGroup.add(cone, tipRing);
        muzzleTipZ = barrelEndZ - 0.12;
      } else if (emitter.visualStyle === 'amplifier') {
        const barrelGeo = new THREE.CylinderGeometry(0.034, 0.028, 0.16, 16);
        barrelGeo.rotateX(Math.PI / 2);
        const body = new THREE.Mesh(barrelGeo, emMat);
        body.position.z = -0.08;
        for (let i = 0; i < 3; i++) {
          const coil = new THREE.Mesh(new THREE.TorusGeometry(0.04 + i * 0.003, 0.006, 8, 20), emGlow);
          coil.position.z = -0.035 - i * 0.045;
          emGroup.add(coil);
        }
        emGroup.add(body);
        muzzleTipZ = barrelEndZ - 0.17;
      } else if (emitter.visualStyle === 'compensator') {
        const comp = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.058, 0.1), emMat);
        comp.position.z = -0.05;
        const slot = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.014, 0.02), emGlow);
        slot.position.set(0, 0.014, -0.055);
        emGroup.add(comp, slot);
        muzzleTipZ = barrelEndZ - 0.11;
      } else {
        // 'standard' suppressor style
        const supGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.12, 16);
        supGeo.rotateX(Math.PI / 2);
        const sup = new THREE.Mesh(supGeo, emMat);
        sup.position.z = -0.06;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.005, 8, 20), emGlow);
        ring.position.z = -0.115;
        emGroup.add(sup, ring);
        muzzleTipZ = barrelEndZ - 0.13;
      }
      root.add(emGroup);
    }

    // 3. GRIP slot
    const gripAtt = attBySlot.get('grip');
    if (gripAtt) {
      const gColor = new THREE.Color(gripAtt.visualColor || '#FF2BD6');
      const gMat = new THREE.MeshStandardMaterial({ color: '#1b182e', roughness: 0.55, metalness: 0.45 });
      const gTrim = new THREE.MeshBasicMaterial({ color: gColor });
      const gGroup = new THREE.Group();
      gGroup.position.set(0, -bodyH * 0.46, barrelStartZ + 0.06);

      if (gripAtt.visualStyle === 'angled') {
        const wedge = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.052, 0.13), gMat);
        wedge.rotation.x = 0.52;
        wedge.position.y = -0.025;
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.012, 0.09), gTrim);
        stripe.rotation.x = 0.52;
        stripe.position.y = -0.025;
        gGroup.add(wedge, stripe);
      } else if (gripAtt.visualStyle === 'vertical') {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.13, 12), gMat);
        post.position.y = -0.065;
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.005, 8, 16), gTrim);
        band.rotation.x = Math.PI / 2;
        band.position.y = -0.105;
        gGroup.add(post, band);
      } else if (gripAtt.visualStyle === 'gyro') {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.01, 10, 20), gTrim);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = -0.04;
        const stem = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.08, 0.042), gMat);
        stem.position.y = -0.04;
        gGroup.add(ring, stem);
      } else {
        // 'tape'
        const wrap = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.024, 0.11), gTrim);
        wrap.position.y = -0.012;
        gGroup.add(wrap);
      }
      root.add(gGroup);
    }

    // 4. LASER slot (side module + glowing real beam ray!)
    let laserBeam: THREE.Mesh | null = null;
    const laserAtt = attBySlot.get('laser');
    if (laserAtt) {
      const lColor = new THREE.Color(laserAtt.visualColor || '#00F0FF');
      const moduleBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.036, 0.034, 0.12),
        new THREE.MeshStandardMaterial({ color: '#1a182d', roughness: 0.3, metalness: 0.8 })
      );
      moduleBox.position.set(-bodyW * 0.68, 0.018, barrelStartZ + 0.04);
      const diode = new THREE.Mesh(
        new THREE.SphereGeometry(0.01, 8, 8),
        new THREE.MeshBasicMaterial({ color: lColor })
      );
      diode.position.set(-bodyW * 0.68, 0.018, barrelStartZ - 0.022);
      root.add(moduleBox, diode);

      const beamLen = isGunsmith ? 0.95 : 16;
      const beamGeo = new THREE.CylinderGeometry(isGunsmith ? 0.003 : 0.0045, isGunsmith ? 0.003 : 0.007, beamLen, 6);
      beamGeo.rotateX(Math.PI / 2);
      const beamMat = new THREE.MeshBasicMaterial({
        color: lColor,
        transparent: true,
        opacity: isGunsmith ? 0.55 : 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      laserBeam = new THREE.Mesh(beamGeo, beamMat);
      laserBeam.position.set(-bodyW * 0.68, 0.018, barrelStartZ - 0.025 - beamLen * 0.5);
      root.add(laserBeam);
    }

    // 5. CELL slot (glowing side/bottom energy magazine)
    const cellAtt = attBySlot.get('cell');
    const cellColor = new THREE.Color(cellAtt?.visualColor || skin.emissiveColor || '#00F0FF');
    const cellMaterial = new THREE.MeshStandardMaterial({
      color: cellColor,
      emissive: cellColor,
      emissiveIntensity: 1.15,
      roughness: 0.18,
      metalness: 0.25,
    });
    heatMaterials.push(cellMaterial);

    const cellScale = cellAtt?.visualStyle === 'cell_nova' ? 1.35 : cellAtt?.visualStyle === 'cell_turbo' ? 1.18 : 1.0;
    const cellGroup = new THREE.Group();
    cellGroup.position.set(isPistol ? 0 : -0.005, -0.068, isPistol ? bodyLen * 0.14 : -bodyLen * 0.12);
    const cellCore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028 * cellScale, 0.028 * cellScale, 0.14 * cellScale, 14),
      cellMaterial
    );
    const cellCapTop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032 * cellScale, 0.032 * cellScale, 0.022, 14),
      darkFrameMat
    );
    cellCapTop.position.y = 0.065 * cellScale;
    const cellCapBot = cellCapTop.clone();
    cellCapBot.position.y = -0.065 * cellScale;
    cellGroup.add(cellCore, cellCapTop, cellCapBot);
    cellGroup.rotation.x = isPistol ? 0.24 : -0.14;
    if (cellAtt?.visualStyle === 'cell_cryo') {
      const cryoRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.034 * cellScale, 0.005, 8, 18),
        new THREE.MeshBasicMaterial({ color: '#80F8FF' })
      );
      cryoRing.rotation.x = Math.PI / 2;
      cellGroup.add(cryoRing);
    }
    root.add(cellGroup);

    // Set exact world muzzle anchor point
    muzzleAnchor.position.set(0, 0.035, muzzleTipZ);
    root.add(muzzleAnchor);

    return {
      root,
      muzzleAnchor,
      laserBeam,
      heatMaterials,
      cellMaterial,
      hopperLiquidMat,
      ventPositions,
    };
  }

  private rebuildBlasters(): void {
    // Clean old viewmodel rig
    if (this.viewmodelAssembly) {
      this.viewmodelPivot.remove(this.viewmodelAssembly.root);
      this.disposeObject3D(this.viewmodelAssembly.root);
      this.viewmodelAssembly = null;
    }
    if (this.gunsmithAssembly) {
      this.gunsmithTurntable.remove(this.gunsmithAssembly.root);
      this.disposeObject3D(this.gunsmithAssembly.root);
      this.gunsmithAssembly = null;
    }

    this.viewmodelAssembly = this.buildBlasterAssembly(
      this.currentWeapon,
      this.currentAttachments,
      this.currentSkin,
      false
    );
    this.viewmodelPivot.add(this.viewmodelAssembly.root);

    this.gunsmithAssembly = this.buildBlasterAssembly(
      this.currentWeapon,
      this.currentAttachments,
      this.currentSkin,
      true
    );
    this.gunsmithAssembly.root.scale.setScalar(1.95);
    this.gunsmithTurntable.add(this.gunsmithAssembly.root);

    if (this.gunsmithRing) {
      (this.gunsmithRing.material as THREE.MeshBasicMaterial).color.set(
        this.currentSkin.emissiveColor || this.currentWeapon.tracerColor || '#00F0FF'
      );
    }
  }

  // -------------------------------------------------------------------------
  // Enemies: 3 Drones + 11 Distinct Boss Silhouettes
  // -------------------------------------------------------------------------

  private createHpSprite(
    name: string,
    hp: number,
    maxHp: number,
    accent: string,
    isBoss: boolean
  ): {
    sprite: THREE.Sprite;
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D | null;
    texture: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = isBoss ? 320 : 200;
    canvas.height = isBoss ? 68 : 42;
    const ctx = canvas.getContext('2d');
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.drawHpBar(ctx, canvas.width, canvas.height, name, hp, maxHp, accent, isBoss);

    const mat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(isBoss ? 2.4 : 1.35, isBoss ? 0.52 : 0.28, 1);
    return { sprite, canvas, ctx, texture };
  }

  private drawHpBar(
    ctx: CanvasRenderingContext2D | null,
    w: number,
    h: number,
    name: string,
    hp: number,
    maxHp: number,
    accent: string,
    isBoss: boolean
  ): void {
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const ratio = clamp(hp / Math.max(1, maxHp), 0, 1);

    ctx.fillStyle = 'rgba(10, 8, 26, 0.78)';
    ctx.beginPath();
    ctx.roundRect(6, isBoss ? 26 : 16, w - 12, isBoss ? 26 : 18, 8);
    ctx.fill();

    ctx.fillStyle = ratio < 0.3 ? '#FF3366' : accent;
    ctx.beginPath();
    ctx.roundRect(10, isBoss ? 30 : 20, Math.max(0, (w - 20) * ratio), isBoss ? 18 : 10, 5);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(6, isBoss ? 26 : 16, w - 12, isBoss ? 26 : 18, 8);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = isBoss ? 'bold 18px sans-serif' : 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, w / 2, isBoss ? 14 : 9);
  }

  private makeEnemyArmorMat(colorHex: string, useDroneTex = true): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex).lerp(new THREE.Color('#2a2346'), 0.48),
      map: useDroneTex ? this.droneTex : null,
      roughness: 0.34,
      metalness: 0.58,
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: 0.16,
    });
    mat.userData.useDroneTex = useDroneTex;
    return mat;
  }

  private buildDroneMesh(def: DroneDef): {
    bodyGroup: THREE.Group;
    extraSpin: THREE.Object3D[];
    stealthMats: THREE.MeshStandardMaterial[];
  } {
    const bodyGroup = new THREE.Group();
    const extraSpin: THREE.Object3D[] = [];
    const armorMat = this.makeEnemyArmorMat(def.color, true);
    const glowMat = new THREE.MeshBasicMaterial({ color: def.color });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#18142e', roughness: 0.45, metalness: 0.72 });

    if (def.type === 'scout') {
      // Sleek winged dart
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.05, 6), armorMat);
      nose.rotation.x = Math.PI / 2;
      const wings = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.42), armorMat);
      wings.position.z = -0.18;
      const wingTrimL = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.1, 0.08), glowMat);
      wingTrimL.position.set(-0.42, 0, -0.34);
      const wingTrimR = wingTrimL.clone();
      wingTrimR.position.x = 0.42;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), glowMat);
      eye.position.set(0, 0.02, 0.36);
      const jetRing = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.035, 8, 20), glowMat);
      jetRing.position.z = -0.52;
      bodyGroup.add(nose, wings, wingTrimL, wingTrimR, eye, jetRing);
      extraSpin.push(jetRing);
    } else if (def.type === 'gunner') {
      // Twin-turret quad-rotor hover frame
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), armorMat);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.16, 0.36), darkMat);
      const podGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.65, 10);
      podGeo.rotateX(Math.PI / 2);
      const podL = new THREE.Mesh(podGeo, armorMat);
      podL.position.set(-0.62, -0.05, 0.16);
      const podR = podL.clone();
      podR.position.x = 0.62;
      const muzzleL = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), glowMat);
      muzzleL.position.set(-0.62, -0.05, 0.5);
      const muzzleR = muzzleL.clone();
      muzzleR.position.x = 0.62;
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 0.12), glowMat);
      visor.position.set(0, 0.08, 0.38);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.03, 8, 24), glowMat);
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 0.38;
      bodyGroup.add(core, bar, podL, podR, muzzleL, muzzleR, visor, halo);
      extraSpin.push(halo);
    } else {
      // Titan armored hex fortress
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.92, 6), armorMat);
      const reactor = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 12), glowMat);
      reactor.position.set(0, 0.06, 0.62);
      const shieldOrbit = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.75, 0.1), armorMat);
        plate.position.set(Math.sin(a) * 1.02, 0, Math.cos(a) * 1.02);
        plate.lookAt(0, 0, 0);
        const edge = new THREE.Mesh(new THREE.BoxGeometry(0.59, 0.08, 0.12), glowMat);
        edge.position.copy(plate.position);
        edge.position.y = 0.36;
        edge.lookAt(0, 0.36, 0);
        shieldOrbit.add(plate, edge);
      }
      const topCrown = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.05, 8, 6), glowMat);
      topCrown.rotation.x = Math.PI / 2;
      topCrown.position.y = 0.56;
      bodyGroup.add(hull, reactor, shieldOrbit, topCrown);
      extraSpin.push(shieldOrbit);
    }

    return { bodyGroup, extraSpin, stealthMats: [armorMat] };
  }

  private buildBossMesh(def: BossDef): {
    bodyGroup: THREE.Group;
    extraSpin: THREE.Object3D[];
    stealthMats: THREE.MeshStandardMaterial[];
  } {
    const bodyGroup = new THREE.Group();
    const extraSpin: THREE.Object3D[] = [];
    const armorMat = this.makeEnemyArmorMat(def.color, true);
    const accentArmorMat = this.makeEnemyArmorMat(def.accentColor, true);
    const glowMat = new THREE.MeshBasicMaterial({ color: def.color });
    const accentGlowMat = new THREE.MeshBasicMaterial({ color: def.accentColor });
    const darkMat = new THREE.MeshStandardMaterial({ color: '#141126', roughness: 0.42, metalness: 0.78 });
    const stealthMats: THREE.MeshStandardMaterial[] = [armorMat, accentArmorMat];

    switch (def.id) {
      case 'warden': {
        const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.7, 1.35, 8), armorMat);
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.14), accentGlowMat);
        eye.position.set(0, 0.25, 0.62);
        const shieldRing = new THREE.Group();
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          const shield = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.1, 0.1), accentArmorMat);
          shield.position.set(Math.sin(a) * 1.25, 0, Math.cos(a) * 1.25);
          shield.lookAt(0, 0, 0);
          const trim = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.12), glowMat);
          trim.position.set(shield.position.x, 0.54, shield.position.z);
          trim.lookAt(0, 0.54, 0);
          shieldRing.add(shield, trim);
        }
        bodyGroup.add(torso, eye, shieldRing);
        extraSpin.push(shieldRing);
        break;
      }
      case 'barrage': {
        const core = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.85, 0.9), armorMat);
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.18, 0.12), glowMat);
        visor.position.set(0, 0.16, 0.48);
        bodyGroup.add(core, visor);
        for (const side of [-1, 1]) {
          const rack = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.95, 0.65), accentArmorMat);
          rack.position.set(side * 0.96, 0.15, 0.08);
          bodyGroup.add(rack);
          for (let r = -1; r <= 1; r++) {
            const barrelGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.85, 8);
            barrelGeo.rotateX(Math.PI / 2);
            const barrel = new THREE.Mesh(barrelGeo, darkMat);
            barrel.position.set(side * 0.96, 0.15 + r * 0.24, 0.36);
            const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), accentGlowMat);
            tip.position.set(side * 0.96, 0.15 + r * 0.24, 0.78);
            bodyGroup.add(barrel, tip);
          }
        }
        break;
      }
      case 'grenadier': {
        const belly = new THREE.Mesh(new THREE.SphereGeometry(0.75, 16, 12), armorMat);
        const belt = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.12, 10, 18), accentGlowMat);
        belt.rotation.x = Math.PI / 2;
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), glowMat);
        eye.position.set(0, 0.22, 0.64);
        for (const side of [-1, 1]) {
          const mortar = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.95, 12), darkMat);
          mortar.position.set(side * 0.72, 0.56, 0.08);
          mortar.rotation.z = side * -0.45;
          mortar.rotation.x = 0.28;
          const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.04, 8, 16), glowMat);
          rim.position.set(side * 0.9, 0.96, 0.22);
          rim.rotation.x = Math.PI / 2 + 0.28;
          bodyGroup.add(mortar, rim);
        }
        bodyGroup.add(belly, belt, eye);
        extraSpin.push(belt);
        break;
      }
      case 'hydra': {
        const hub = new THREE.Mesh(new THREE.IcosahedronGeometry(0.66, 0), armorMat);
        const core = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 12), glowMat);
        core.position.z = 0.5;
        bodyGroup.add(hub, core);
        const neckRing = new THREE.Group();
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2;
          const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.95, 8), accentArmorMat);
          neck.position.set(Math.sin(a) * 0.72, Math.cos(a) * 0.52, 0.22);
          neck.rotation.z = -a;
          const head = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.62, 6), armorMat);
          head.rotation.x = Math.PI / 2;
          head.position.set(Math.sin(a) * 1.12, Math.cos(a) * 0.85, 0.52);
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), accentGlowMat);
          eye.position.set(head.position.x, head.position.y, head.position.z + 0.26);
          neckRing.add(neck, head, eye);
        }
        bodyGroup.add(neckRing);
        extraSpin.push(neckRing);
        break;
      }
      case 'twins': {
        const pair = new THREE.Group();
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1.5, 8), accentGlowMat);
        beam.rotation.z = Math.PI / 2;
        pair.add(beam);
        for (const side of [-1, 1]) {
          const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 1), side < 0 ? armorMat : accentArmorMat);
          orb.position.x = side * 0.8;
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.04, 8, 22), side < 0 ? glowMat : accentGlowMat);
          ring.position.x = side * 0.8;
          ring.rotation.y = side * 0.5;
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), side < 0 ? accentGlowMat : glowMat);
          eye.position.set(side * 0.8, 0, 0.44);
          pair.add(orb, ring, eye);
        }
        bodyGroup.add(pair);
        extraSpin.push(pair);
        break;
      }
      case 'shade': {
        const delta = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.65, 4), armorMat);
        delta.rotation.x = Math.PI / 2;
        delta.scale.set(1.3, 1, 0.48);
        const mask = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 0.12), accentGlowMat);
        mask.position.set(0, 0.1, 0.65);
        const cloakRing = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.03, 8, 4), glowMat);
        cloakRing.rotation.z = Math.PI / 4;
        bodyGroup.add(delta, mask, cloakRing);
        extraSpin.push(cloakRing);
        // Enable transparency on stealth materials
        for (const m of stealthMats) {
          m.transparent = true;
          m.opacity = 0.88;
        }
        break;
      }
      case 'hoarder': {
        const vault = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.96, 1.05), armorMat);
        const latch = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.06, 8, 16), accentGlowMat);
        latch.position.z = 0.54;
        const coinOrbit = new THREE.Group();
        const coinGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.07, 14);
        coinGeo.rotateX(Math.PI / 2);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const coin = new THREE.Mesh(coinGeo, accentGlowMat);
          coin.position.set(Math.cos(a) * 1.18, Math.sin(a) * 0.45, Math.sin(a) * 0.72);
          coinOrbit.add(coin);
        }
        bodyGroup.add(vault, latch, coinOrbit);
        extraSpin.push(coinOrbit);
        break;
      }
      case 'vulture': {
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.5, 6), armorMat);
        body.rotation.x = Math.PI / 2;
        const wingL = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.12, 0.7), armorMat);
        wingL.position.set(-0.92, 0.12, -0.08);
        wingL.rotation.z = 0.28;
        wingL.rotation.y = 0.26;
        const wingR = wingL.clone();
        wingR.position.x = 0.92;
        wingR.rotation.z = -0.28;
        wingR.rotation.y = -0.26;
        const beak = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.6, 4), accentGlowMat);
        beak.rotation.x = Math.PI / 2 + 0.35;
        beak.position.set(0, -0.08, 0.85);
        bodyGroup.add(body, wingL, wingR, beak);
        break;
      }
      case 'camper': {
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.65, 1.55, 6), armorMat);
        const scopeHead = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.42, 0.76), accentArmorMat);
        scopeHead.position.set(0, 0.78, 0.08);
        const railBarrelGeo = new THREE.CylinderGeometry(0.065, 0.08, 1.85, 10);
        railBarrelGeo.rotateX(Math.PI / 2);
        const railBarrel = new THREE.Mesh(railBarrelGeo, darkMat);
        railBarrel.position.set(0, 0.78, 0.95);
        const lens = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), accentGlowMat);
        lens.position.set(0, 0.78, 0.48);
        bodyGroup.add(tower, scopeHead, railBarrel, lens);
        break;
      }
      case 'cutlass': {
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), armorMat);
        const visor = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.12), glowMat);
        visor.position.set(0, 0.14, 0.46);
        const bladeSpinner = new THREE.Group();
        for (const side of [-1, 1]) {
          const arc = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.08, 8, 18, Math.PI * 0.72), accentGlowMat);
          arc.rotation.z = side > 0 ? -0.4 : Math.PI - 0.4;
          bladeSpinner.add(arc);
        }
        bodyGroup.add(core, visor, bladeSpinner);
        extraSpin.push(bladeSpinner);
        break;
      }
      case 'boomer': {
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.86, 20, 14), armorMat);
        const ringA = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.06, 8, 24), glowMat);
        const ringB = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.06, 8, 24), accentGlowMat);
        ringB.rotation.x = Math.PI / 2;
        const spikes = new THREE.Group();
        const spikeGeo = new THREE.ConeGeometry(0.16, 0.56, 6);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const sp = new THREE.Mesh(spikeGeo, accentGlowMat);
          sp.position.set(Math.cos(a) * 0.94, Math.sin(a) * 0.94, 0);
          sp.rotation.z = a - Math.PI / 2;
          spikes.add(sp);
        }
        bodyGroup.add(sphere, ringA, ringB, spikes);
        extraSpin.push(spikes, ringA);
        break;
      }
    }

    return { bodyGroup, extraSpin, stealthMats };
  }

  private createEnemy(
    kind: 'drone' | 'boss',
    name: string,
    hp: number,
    damage: number,
    rewardBucks: number,
    rewardXp: number,
    color: string,
    accentColor: string,
    scale: number,
    fireInterval: number,
    burstCount: number,
    hitRadius: number,
    attackPattern: EnemyEntity['attackPattern'],
    meshBuild: { bodyGroup: THREE.Group; extraSpin: THREE.Object3D[]; stealthMats: THREE.MeshStandardMaterial[] },
    opts: { azimuth?: number; elevation?: number; distance?: number; droneType?: DroneType; bossId?: BossId }
  ): string {
    const id = `${kind}_${this.entitySeq++}`;
    const root = new THREE.Group();
    meshBuild.bodyGroup.scale.setScalar(scale);
    root.add(meshBuild.bodyGroup);

    // Charging telegraph halo facing player
    const telegraphRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.68 * scale, 0.045 * scale, 8, 24),
      new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      })
    );
    telegraphRing.position.z = 0.5 * scale;
    root.add(telegraphRing);

    // Optional sniper laser beam for Camper boss
    let sniperBeam: THREE.Mesh | undefined;
    if (opts.bossId === 'camper') {
      const sGeo = new THREE.CylinderGeometry(0.02, 0.02, 1, 6);
      sGeo.rotateX(Math.PI / 2);
      sGeo.translate(0, 0, 0.5);
      sniperBeam = new THREE.Mesh(
        sGeo,
        new THREE.MeshBasicMaterial({ color: '#FF1E42', transparent: true, opacity: 0, blending: THREE.AdditiveBlending })
      );
      sniperBeam.position.set(0, 0.78 * scale, 0.5 * scale);
      root.add(sniperBeam);
    }

    // Invisible forgiving hitbox sphere for reliable raycasting on mobile
    const hitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(hitRadius, 12, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.userData = { entityId: id, targetKind: kind };
    root.add(hitMesh);

    const hpBar = this.createHpSprite(name, hp, hp, color, kind === 'boss');
    hpBar.sprite.position.set(0, 1.05 * scale + (kind === 'boss' ? 0.45 : 0.25), 0);
    root.add(hpBar.sprite);

    const az = opts.azimuth ?? (Math.random() - 0.5) * 140;
    const el = opts.elevation ?? (kind === 'boss' ? 4 + Math.random() * 10 : -4 + Math.random() * 18);
    const dist = opts.distance ?? (kind === 'boss' ? 11.5 : 8.2 + Math.random() * 3.8);

    root.position.copy(anglesToPosition(az, el, dist));
    this.entityGroup.add(root);

    const entity: EnemyEntity = {
      id,
      kind,
      droneType: opts.droneType,
      bossId: opts.bossId,
      name,
      root,
      bodyGroup: meshBuild.bodyGroup,
      hitMesh,
      telegraphRing,
      hpSprite: hpBar.sprite,
      hpCanvas: hpBar.canvas,
      hpCtx: hpBar.ctx,
      hpTexture: hpBar.texture,
      sniperBeam,
      extraSpinGroups: meshBuild.extraSpin,
      stealthMaterials: meshBuild.stealthMats,
      hp,
      maxHp: hp,
      damage,
      rewardBucks,
      rewardXp,
      color,
      accentColor,
      azimuth: az,
      elevation: el,
      distance: dist,
      baseAzimuth: az,
      baseElevation: el,
      baseDistance: dist,
      orbitSpeed: kind === 'boss' ? 0.36 : 0.55 + Math.random() * 0.45,
      bobPhase: Math.random() * Math.PI * 2,
      fireInterval,
      fireTimer: fireInterval * (0.65 + Math.random() * 0.45),
      chargeTime: opts.bossId === 'camper' ? 1.15 : 0.65,
      isCharging: false,
      burstCount,
      hitRadius,
      hasSplit: false,
      hitFlash: 0,
      scale,
      attackPattern,
    };

    this.enemies.set(id, entity);
    this.hadEnemiesInWave = true;

    if (kind === 'boss' && opts.bossId) {
      this.callbacks.onBossHpUpdate?.({
        id,
        bossId: opts.bossId,
        name,
        hp,
        maxHp: hp,
        alive: true,
      });
    }

    return id;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  public mount(container: HTMLElement, videoEl?: HTMLVideoElement | null): void {
    this.container = container;
    if (videoEl !== undefined) {
      this.videoEl = videoEl;
    }

    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.domElement.addEventListener('webglcontextlost', (ev) => {
        ev.preventDefault();
      });
      this.renderer.domElement.addEventListener('webglcontextrestored', () => {
        this.applyModeVisuals();
      });
    }

    const dom = this.renderer.domElement;
    dom.style.width = '100%';
    dom.style.height = '100%';
    dom.style.display = 'block';
    dom.style.touchAction = 'none';
    if (dom.parentElement !== container) {
      container.innerHTML = '';
      container.appendChild(dom);
    }

    this.updateSize();
    this.applyModeVisuals();

    // Events
    container.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true });
    window.addEventListener('pointerup', this.onPointerUpBound, { passive: true });
    container.addEventListener('wheel', this.onWheelBound, { passive: false });
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(() => this.updateSize());
      this.resizeObserver.observe(container);
    }

    this.lastFrameTime = performance.now();
    if (!this.rafId) {
      this.rafId = requestAnimationFrame(this.animate);
    }
  }

  public setMode(mode: EngineMode): void {
    this.mode = mode;
    this.applyModeVisuals();
  }

  public getMode(): EngineMode {
    return this.mode;
  }

  public setCameraActive(active: boolean): void {
    this.cameraActive = active;
    this.applyModeVisuals();
  }

  public setVideoElement(videoEl: HTMLVideoElement | null): void {
    this.videoEl = videoEl;
  }

  public setCallbacks(callbacks: Partial<EngineCallbacks>): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  public setLowFlashMode(enabled: boolean): void {
    this.lowFlashMode = enabled;
  }

  public setWaveMeta(wave: number): void {
    this.waveNumber = Math.max(1, Math.floor(wave));
  }

  public updateLoadout(
    weapon: WeaponDef,
    attachments?: EquippedAttachments | (AttachmentDef | undefined)[],
    skin?: CosmeticSkinDef
  ): void {
    this.currentWeapon = weapon;
    this.currentAttachments = normalizeAttachments(attachments);
    if (skin) {
      this.currentSkin = skin;
    }
    this.rebuildBlasters();
  }

  public updateLoadoutByIds(
    weaponId: string,
    equippedAttachments: EquippedAttachments = {},
    skinId?: string
  ): void {
    const weapon = getWeaponById(weaponId);
    const skin = skinId ? getSkinById(skinId) : this.currentSkin;
    this.updateLoadout(weapon, equippedAttachments, skin);
  }

  public async loadExternalWeaponGlb(url: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          if (this.disposed) {
            resolve(false);
            return;
          }
          const root = gltf.scene;
          const box = new THREE.Box3().setFromObject(root);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const scale = 0.72 / maxDim;
          root.scale.setScalar(scale);
          root.position.sub(center.multiplyScalar(scale));
          this.externalWeaponTemplate = root;
          this.rebuildBlasters();
          resolve(true);
        },
        undefined,
        () => resolve(false)
      );
    });
  }

  public clearExternalWeaponGlb(): void {
    if (this.externalWeaponTemplate) {
      this.disposeObject3D(this.externalWeaponTemplate);
      this.externalWeaponTemplate = null;
      this.rebuildBlasters();
    }
  }

  public spawnDrone(type: DroneType, opts: SpawnDroneOptions = {}): string {
    const def = DRONES[type];
    const hpMult = opts.hpMultiplier ?? 1 + (this.waveNumber - 1) * 0.14;
    const hp = Math.max(10, Math.round(opts.hp ?? def.baseHp * hpMult));
    const meshBuild = this.buildDroneMesh(def);
    return this.createEnemy(
      'drone',
      def.cnName,
      hp,
      def.damage,
      def.rewardBucks,
      def.rewardXp,
      def.color,
      def.color,
      type === 'titan' ? 1.08 : type === 'gunner' ? 0.96 : 0.88,
      def.fireInterval,
      def.burstCount,
      def.radius * 1.45,
      'drone',
      meshBuild,
      { ...opts, droneType: type }
    );
  }

  public spawnBoss(bossId: BossId, opts: SpawnBossOptions = {}): string {
    const def = getBossById(bossId);
    const hpMult = opts.hpMultiplier ?? 1 + Math.floor((this.waveNumber - 1) / 5) * 0.25;
    const hp = Math.max(100, Math.round(opts.hp ?? def.baseHp * hpMult));
    const meshBuild = this.buildBossMesh(def);
    return this.createEnemy(
      'boss',
      `${def.cnName}`,
      hp,
      def.damage,
      def.rewardBucks,
      def.rewardXp,
      def.color,
      def.accentColor,
      def.scale,
      def.fireInterval,
      def.burstCount,
      1.32 * def.scale,
      def.attackPattern,
      meshBuild,
      { ...opts, bossId }
    );
  }

  public clearEntities(): void {
    this.hadEnemiesInWave = false;
    this.enemies.forEach((e) => {
      this.entityGroup.remove(e.root);
      e.hpTexture.dispose();
      this.disposeObject3D(e.root);
    });
    this.enemies.clear();

    for (const p of this.enemyProjectiles) {
      this.vfxGroup.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.enemyProjectiles = [];

    this.pickups.forEach((pk) => {
      this.entityGroup.remove(pk.group);
      this.disposeObject3D(pk.group);
    });
    this.pickups.clear();

    for (const g of this.grenades) {
      this.vfxGroup.remove(g.mesh);
      this.disposeObject3D(g.mesh);
    }
    this.grenades = [];
  }

  public getActiveEnemyCount(): number {
    return this.enemies.size;
  }

  public getEnemyRadarBlips(): { id: string; relAz: number; isBoss: boolean }[] {
    const out: { id: string; relAz: number; isBoss: boolean }[] = [];
    this.enemies.forEach((enemy) => {
      let rel = ((enemy.azimuth - this.azimuth + 540) % 360) - 180;
      if (rel > 180) rel -= 360;
      out.push({ id: enemy.id, relAz: rel, isBoss: enemy.kind === 'boss' });
    });
    return out;
  }

  public syncRoomPlayers(players: RoomPlayerState[], localPlayerId: string): void {
    const seen = new Set<string>();
    const now = Date.now();

    for (const p of players) {
      if (p.id === localPlayerId) continue;
      seen.add(p.id);
      let marker = this.roomMarkers.get(p.id);

      if (!marker) {
        marker = this.createMultiplayerMarker(p);
        this.roomMarkers.set(p.id, marker);
        this.markersGroup.add(marker.root);
      }

      marker.targetAzimuth = p.azimuth;
      marker.targetElevation = p.elevation;
      marker.team = p.team;
      marker.alive = p.alive;
      marker.bodyGroup.visible = p.alive;
      marker.shieldRing.visible = p.alive && p.shield > 0;
      const shieldRatio = clamp(p.shield / Math.max(1, p.maxShield), 0, 1);
      marker.shieldMat.color.set(TEAM_COLORS[p.team] ?? '#00F0FF');
      marker.shieldMat.opacity = 0.25 + shieldRatio * 0.65;
      marker.shieldRing.scale.setScalar(0.8 + shieldRatio * 0.32);
      marker.blindRing.visible = p.alive && p.blindedUntil > now;
      marker.hitMesh.userData.playerAlive = p.alive;

      const tagKey = `${p.name}|${p.hp}|${p.shield}|${p.alive ? 1 : 0}|${p.team}`;
      if (marker.lastTagKey !== tagKey) {
        marker.lastTagKey = tagKey;
        this.drawPlayerMarkerLabel(marker, p);
      }
    }

    // Remove departed players
    for (const [id, marker] of this.roomMarkers.entries()) {
      if (!seen.has(id)) {
        this.markersGroup.remove(marker.root);
        marker.labelTexture.dispose();
        this.disposeObject3D(marker.root);
        this.roomMarkers.delete(id);
      }
    }
  }

  private createMultiplayerMarker(p: RoomPlayerState): MultiplayerMarker {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    const teamColor = TEAM_COLORS[p.team] ?? '#00F0FF';

    // Stylized neon visor avatar prism
    const torso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.36, 0.92, 8),
      new THREE.MeshStandardMaterial({
        color: teamColor,
        emissive: teamColor,
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.85,
        roughness: 0.25,
        metalness: 0.55,
      })
    );
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.26, 14, 12),
      new THREE.MeshStandardMaterial({ color: '#1b1536', roughness: 0.3, metalness: 0.7 })
    );
    head.position.y = 0.72;
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.12, 0.14),
      new THREE.MeshBasicMaterial({ color: teamColor })
    );
    visor.position.set(0, 0.73, 0.21);
    bodyGroup.add(torso, head, visor);
    root.add(bodyGroup);

    // Shield ring halo
    const shieldMat = new THREE.MeshBasicMaterial({
      color: teamColor,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
    });
    const shieldRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.04, 8, 28), shieldMat);
    shieldRing.position.y = 0.2;
    root.add(shieldRing);

    // Blinded ring overhead
    const blindRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.035, 8, 16),
      new THREE.MeshBasicMaterial({ color: '#FFD600' })
    );
    blindRing.rotation.x = Math.PI / 2;
    blindRing.position.y = 1.18;
    blindRing.visible = false;
    root.add(blindRing);

    // Forgiving hitbox
    const hitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.86, 10, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.position.y = 0.25;
    hitMesh.userData = { entityId: p.id, targetKind: 'player', playerAlive: p.alive };
    root.add(hitMesh);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 256;
    labelCanvas.height = 72;
    const labelCtx = labelCanvas.getContext('2d');
    const labelTexture = new THREE.CanvasTexture(labelCanvas);
    labelTexture.colorSpace = THREE.SRGBColorSpace;
    const labelSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthTest: false })
    );
    labelSprite.position.y = 1.48;
    labelSprite.scale.set(2.1, 0.58, 1);
    root.add(labelSprite);

    const marker: MultiplayerMarker = {
      id: p.id,
      root,
      bodyGroup,
      shieldRing,
      shieldMat,
      blindRing,
      hitMesh,
      labelSprite,
      labelCanvas,
      labelCtx,
      labelTexture,
      currentAzimuth: p.azimuth,
      targetAzimuth: p.azimuth,
      currentElevation: p.elevation,
      targetElevation: p.elevation,
      distance: 10,
      team: p.team,
      alive: p.alive,
      lastTagKey: '',
    };

    root.position.copy(anglesToPosition(p.azimuth, p.elevation, marker.distance));
    this.drawPlayerMarkerLabel(marker, p);
    return marker;
  }

  private drawPlayerMarkerLabel(marker: MultiplayerMarker, p: RoomPlayerState): void {
    const ctx = marker.labelCtx;
    if (!ctx) return;
    const w = marker.labelCanvas.width;
    const h = marker.labelCanvas.height;
    const teamColor = TEAM_COLORS[p.team] ?? '#00F0FF';
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(12, 10, 28, 0.8)';
    ctx.beginPath();
    ctx.roundRect(8, 6, w - 16, h - 12, 12);
    ctx.fill();
    ctx.strokeStyle = p.alive ? teamColor : '#666480';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = p.alive ? '#FFFFFF' : '#9997B5';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.alive ? p.name.slice(0, 12) : `${p.name.slice(0, 8)} 复活中`, w / 2, 28);

    // Shield bar (top) + HP bar (bottom)
    const shR = clamp(p.shield / Math.max(1, p.maxShield), 0, 1);
    const hpR = clamp(p.hp / Math.max(1, p.maxHp), 0, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(22, 38, w - 44, 7);
    ctx.fillRect(22, 49, w - 44, 9);
    ctx.fillStyle = '#00F0FF';
    ctx.fillRect(22, 38, (w - 44) * shR, 7);
    ctx.fillStyle = '#B8FF00';
    ctx.fillRect(22, 49, (w - 44) * hpR, 9);

    marker.labelTexture.needsUpdate = true;
  }

  public fireShot(
    weapon: WeaponDef,
    style: ProjectileStyle,
    damage: number,
    onTargetHit?: (info: HitTargetInfo) => void,
    opts: FireShotOptions = {}
  ): FireShotResult {
    const equippedMap = attachmentsArrayToEquipped(this.currentAttachments);
    const eff = computeEffectiveWeaponStats(weapon, equippedMap);
    const now = performance.now();

    if (!opts.ignoreHeat) {
      if (this.overheated) {
        return {
          fired: false,
          overheated: true,
          heat: this.heat,
          hits: [],
          visionConfidence: this.latestVision.confidence,
        };
      }
      const minGapMs = 1000 / Math.max(0.5, eff.fireRate);
      if (now - this.lastShotAt < minGapMs * 0.85) {
        return {
          fired: false,
          overheated: false,
          heat: this.heat,
          hits: [],
          visionConfidence: this.latestVision.confidence,
        };
      }
    }

    this.lastShotAt = now;

    if (!opts.ignoreHeat) {
      const heatAdd = opts.heatPerShot ?? eff.heatPerShot;
      this.heat = clamp(this.heat + heatAdd, 0, 100);
      if (this.heat >= 100) {
        this.overheated = true;
      }
      this.emitHeatIfChanged(true);
    }

    // Recoil kick scaled by weapon + attachments
    const recoilForce = opts.recoil ?? eff.recoil;
    this.recoilKick = Math.min(0.16, this.recoilKick + 0.055 * recoilForce + 0.018);
    this.recoilPitch = Math.min(0.24, this.recoilPitch + 0.075 * recoilForce + 0.025);
    this.recoilRoll = (Math.random() - 0.5) * 0.07 * recoilForce;

    // Exact muzzle world position
    const muzzleWorld = new THREE.Vector3(0, CAMERA_HEIGHT - 0.14, -0.5);
    if (this.viewmodelAssembly) {
      this.viewmodelAssembly.muzzleAnchor.updateWorldMatrix(true, false);
      this.viewmodelAssembly.muzzleAnchor.getWorldPosition(muzzleWorld);
    }

    const pellets = opts.pellets ?? eff.pellets ?? 1;
    const spread = opts.spread ?? eff.spread ?? 0.018;
    const range = opts.range ?? eff.range ?? 45;
    const blastRadius = opts.blastRadius ?? eff.blastRadius ?? 0;
    const color = style === 'paintball' ? weapon.paintColor || weapon.tracerColor : weapon.tracerColor;

    // Muzzle flash burst
    this.spawnParticles(muzzleWorld, color, 5, 2.2, 0.16, 0.055);

    const hits: HitTargetInfo[] = [];
    let targetPlayerId: string | undefined;

    // Build raycast targets
    const rayTargets: THREE.Object3D[] = [];
    this.enemies.forEach((e) => rayTargets.push(e.hitMesh));
    this.roomMarkers.forEach((m) => {
      if (m.alive) rayTargets.push(m.hitMesh);
    });
    this.pickups.forEach((pk) => {
      const hitChild = pk.group.getObjectByName('pickupHit');
      if (hitChild) rayTargets.push(hitChild);
    });
    for (const proj of this.enemyProjectiles) {
      rayTargets.push(proj.mesh);
    }

    for (let i = 0; i < pellets; i++) {
      const jitterX = (Math.random() - 0.5) * spread * (pellets > 1 ? 2.4 : 1.0);
      const jitterY = (Math.random() - 0.5) * spread * (pellets > 1 ? 2.4 : 1.0);
      const ndc = new THREE.Vector2(jitterX * 2.2, jitterY * 2.2);
      this.raycaster.setFromCamera(ndc, this.camera);
      this.raycaster.far = range;

      const intersects = this.raycaster.intersectObjects(rayTargets, false);
      let impactPoint = this.raycaster.ray.origin.clone().add(this.raycaster.ray.direction.clone().multiplyScalar(Math.min(range, 22)));
      let didHit = false;

      if (intersects.length > 0) {
        const hit = intersects[0];
        impactPoint = hit.point.clone();
        const obj = hit.object;
        const kind = obj.userData.targetKind as HitTargetInfo['targetKind'] | undefined;
        const entityId = obj.userData.entityId as string | undefined;
        const screenPt = this.projectToScreen(impactPoint);
        const ang = vectorToAngles(impactPoint);

        if (kind === 'pickup' && entityId) {
          this.collectPickup(entityId);
          didHit = true;
        } else if (kind === 'projectile' && obj instanceof THREE.Mesh) {
          this.destroyEnemyProjectile(obj);
          const info: HitTargetInfo = {
            targetId: 'enemy_proj',
            targetKind: 'projectile',
            damage,
            eliminated: true,
            distance: hit.distance,
            azimuth: ang.azimuth,
            elevation: ang.elevation,
            screenX: screenPt.x,
            screenY: screenPt.y,
          };
          hits.push(info);
          onTargetHit?.(info);
          this.callbacks.onHitFeedback?.(info);
          didHit = true;
        } else if (kind === 'player' && entityId) {
          targetPlayerId = entityId;
          const info: HitTargetInfo = {
            targetId: entityId,
            targetKind: 'player',
            damage,
            eliminated: false,
            distance: hit.distance,
            azimuth: ang.azimuth,
            elevation: ang.elevation,
            screenX: screenPt.x,
            screenY: screenPt.y,
          };
          hits.push(info);
          onTargetHit?.(info);
          this.callbacks.onHitFeedback?.(info);
          didHit = true;
        } else if ((kind === 'drone' || kind === 'boss') && entityId) {
          const info = this.applyDamageToEnemy(entityId, damage, impactPoint, hit.distance);
          if (info) {
            hits.push(info);
            onTargetHit?.(info);
            this.callbacks.onHitFeedback?.(info);
          }
          didHit = true;
        }
      }

      // Splash AoE damage for launcher / explosive weapons
      if (blastRadius > 0) {
        this.spawnShockwave(impactPoint, color, Math.min(3.5, blastRadius * 0.9), 0.35);
        this.enemies.forEach((enemy, eid) => {
          const dist = enemy.root.position.distanceTo(impactPoint);
          if (dist <= blastRadius && !hits.some((h) => h.targetId === eid)) {
            const splashDmg = Math.max(4, Math.round(damage * (1 - dist / (blastRadius * 1.4))));
            const info = this.applyDamageToEnemy(eid, splashDmg, enemy.root.position.clone(), dist);
            if (info) {
              hits.push(info);
              onTargetHit?.(info);
              this.callbacks.onHitFeedback?.(info);
            }
          }
        });
      }

      // Render projectile VFX
      if (style === 'laser') {
        this.spawnLaserTracer(muzzleWorld, impactPoint, color);
        if (didHit) {
          this.spawnParticles(impactPoint, color, 8, 3.8, 0.28, 0.06);
        }
      } else {
        const travel = clamp(muzzleWorld.distanceTo(impactPoint) / 48, 0.08, 0.28);
        this.spawnPaintballProjectile(muzzleWorld, impactPoint, color, travel, () => {
          this.spawnPaintSplat(impactPoint, color, didHit ? 1.15 : 0.78);
          this.spawnParticles(impactPoint, color, didHit ? 12 : 7, 4.4, 0.42, 0.075);
        });
      }
    }

    return {
      fired: true,
      overheated: this.overheated,
      heat: this.heat,
      hits,
      targetPlayerId,
      visionConfidence: this.latestVision.confidence,
    };
  }

  public triggerRemoteShot(
    azimuth: number,
    elevation: number,
    style: ProjectileStyle,
    color = '#FF2BD6',
    fromAzimuth?: number,
    fromElevation?: number
  ): void {
    const start =
      fromAzimuth !== undefined && fromElevation !== undefined
        ? anglesToPosition(fromAzimuth, fromElevation, 9.8)
        : anglesToPosition(azimuth + 12, elevation - 6, 10.2);
    const end = anglesToPosition(azimuth, elevation, 1.4);

    if (style === 'laser') {
      this.spawnLaserTracer(start, end, color);
    } else {
      this.spawnPaintballProjectile(start, end, color, 0.24, () => {
        this.spawnPaintSplat(end, color, 0.9);
        this.spawnParticles(end, color, 8, 3.5, 0.35, 0.065);
      });
    }
  }

  public spawnRemoteEffect(effect: ActiveRoomEffect): void {
    const dist = clamp(effect.distance || 6.5, 2.5, 14);
    if (effect.kind === 'frag') {
      this.throwFragGrenade(effect.azimuth, effect.elevation, dist, false);
    } else if (effect.kind === 'smoke') {
      this.deploySmoke(effect.azimuth, effect.elevation, dist, effect.durationMs || 6500);
    } else if (effect.kind === 'flashbang') {
      this.triggerFlashBang(1, this.lowFlashMode);
    }
  }

  public throwFragGrenade(azimuth: number, elevation: number, distance = 8.5, applyDamage = true): void {
    const start = new THREE.Vector3(0, CAMERA_HEIGHT - 0.15, -0.3);
    anglesToDirection(azimuth, elevation, this.tempVecA);
    const targetPos = anglesToPosition(azimuth, clamp(elevation, -12, 22), distance);

    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 14, 10),
      new THREE.MeshStandardMaterial({
        color: '#221c3f',
        roughness: 0.3,
        metalness: 0.7,
        emissive: '#FF3366',
        emissiveIntensity: 0.45,
      })
    );
    const beaconMat = new THREE.MeshBasicMaterial({ color: '#FF3366' });
    const beacon = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.025, 8, 16), beaconMat);
    mesh.add(beacon);
    mesh.position.copy(start);
    this.vfxGroup.add(mesh);

    const fuse = 1.05;
    const gravity = 11.5;
    const vel = new THREE.Vector3(
      (targetPos.x - start.x) / fuse,
      (targetPos.y - start.y + 0.5 * gravity * fuse * fuse) / fuse,
      (targetPos.z - start.z) / fuse
    );

    this.grenades.push({
      mesh,
      beaconMat,
      pos: start,
      vel,
      life: 0,
      fuse,
      targetPos,
      applyDamage,
    });
  }

  public deploySmoke(azimuth: number, elevation: number, distance = 6.2, durationMs = 6500): void {
    const center = anglesToPosition(azimuth, elevation, distance);
    const palette = ['#A855F7', '#00F0FF', '#E879F9', '#C084FC'];
    const sprites: SmokeCloud['sprites'] = [];

    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.smokeTex,
        color: palette[i % palette.length],
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      const offset = new THREE.Vector3(
        (Math.random() - 0.5) * 3.2,
        (Math.random() - 0.4) * 2.2,
        (Math.random() - 0.5) * 2.8
      );
      const drift = new THREE.Vector3((Math.random() - 0.5) * 0.45, 0.16 + Math.random() * 0.25, (Math.random() - 0.5) * 0.45);
      const baseScale = 2.6 + Math.random() * 1.9;
      sprite.position.copy(center).add(offset);
      sprite.scale.setScalar(0.5);
      this.vfxGroup.add(sprite);
      sprites.push({ sprite, mat, offset, drift, baseScale });
    }

    this.smokeClouds.push({
      sprites,
      life: 0,
      maxLife: Math.max(2, durationMs / 1000),
    });
  }

  public triggerFlashBang(intensity = 1, lowFlashMode?: boolean): void {
    const useLowFlash = lowFlashMode ?? this.lowFlashMode;
    const clampedIntensity = clamp(intensity, 0.2, 1.2);
    const opacity = useLowFlash
      ? clamp(0.36 * clampedIntensity, 0.15, 0.42)
      : clamp(0.92 * clampedIntensity, 0.4, 0.96);
    const durationMs = useLowFlash ? 1300 : 2100;

    // 3D dazzling shockwave ring straight ahead of view
    const ahead = anglesToPosition(this.azimuth, this.elevation, 3.2);
    this.spawnShockwave(ahead, useLowFlash ? '#D8B4FE' : '#FFFDE7', 3.4, useLowFlash ? 0.5 : 0.72);
    this.spawnParticles(ahead, '#FFD600', useLowFlash ? 10 : 20, 4.8, 0.55, 0.08);

    // Disrupt charging enemies inside flash cone
    this.enemies.forEach((e) => {
      e.isCharging = false;
      e.fireTimer = Math.max(e.fireTimer, 1.4);
      if (e.sniperBeam) (e.sniperBeam.material as THREE.MeshBasicMaterial).opacity = 0;
    });

    this.callbacks.onFlashEffect?.({
      opacity,
      durationMs,
      lowFlashMode: useLowFlash,
    });
  }

  public resetHeat(): void {
    this.heat = 0;
    this.overheated = false;
    this.emitHeatIfChanged(true);
  }

  public getHeatState(): { heat: number; overheated: boolean } {
    return { heat: this.heat, overheated: this.overheated };
  }

  public applyGyroSample(sample: GyroSample): void {
    if (this.mode !== 'arena') return;
    if (this.gyroZeroAlpha === null || this.gyroZeroBeta === null) {
      this.gyroZeroAlpha = sample.alpha;
      this.gyroZeroBeta = sample.beta;
    }
    this.hasGyroInput = true;
    const dAz = wrapAngleDeg(-(sample.alpha - this.gyroZeroAlpha));
    const dEl = clamp(sample.beta - this.gyroZeroBeta, -45, 45);
    this.azimuth = wrapAngleDeg(dAz + this.gyroAzimuthOffset);
    this.elevation = clamp(dEl + this.gyroElevationOffset, -45, 45);
  }

  public recenter(): void {
    this.azimuth = 0;
    this.elevation = 0;
    this.gyroZeroAlpha = null;
    this.gyroZeroBeta = null;
    this.gyroAzimuthOffset = 0;
    this.gyroElevationOffset = 0;
  }

  public setAds(active: boolean): void {
    this.adsActive = active;
  }

  public getPose(): { azimuth: number; elevation: number } {
    return {
      azimuth: Number(this.azimuth.toFixed(2)),
      elevation: Number(this.elevation.toFixed(2)),
    };
  }

  public setPose(azimuth: number, elevation: number): void {
    this.azimuth = wrapAngleDeg(azimuth);
    this.elevation = clamp(elevation, -45, 45);
  }

  public getVisionState(): VisionResult {
    return this.latestVision;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }

    if (this.container) {
      this.container.removeEventListener('pointerdown', this.onPointerDownBound);
      this.container.removeEventListener('wheel', this.onWheelBound);
    }
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.clearEntities();
    this.roomMarkers.forEach((m) => {
      this.markersGroup.remove(m.root);
      m.labelTexture.dispose();
      this.disposeObject3D(m.root);
    });
    this.roomMarkers.clear();

    this.disposeObject3D(this.arenaGroup);
    this.disposeObject3D(this.gunsmithGroup);
    this.disposeObject3D(this.viewmodelPivot);

    this.graffitiTex.dispose();
    this.droneTex.dispose();
    this.splatTex.dispose();
    this.smokeTex.dispose();
    this.glowTex.dispose();
    this.floorTex.dispose();
    this.sharedSphereGeo.dispose();
    this.sharedParticleGeo.dispose();
    this.sharedRingGeo.dispose();

    this.visionTracker.dispose();

    if (this.renderer) {
      this.renderer.dispose();
      if (this.renderer.domElement.parentElement) {
        this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
      }
      this.renderer = null;
    }
  }

  // -------------------------------------------------------------------------
  // VFX & Combat Internals
  // -------------------------------------------------------------------------

  private applyDamageToEnemy(
    enemyId: string,
    damage: number,
    hitPoint: THREE.Vector3,
    distance: number
  ): HitTargetInfo | null {
    const enemy = this.enemies.get(enemyId);
    if (!enemy) return null;

    enemy.hp = Math.max(0, enemy.hp - damage);
    enemy.hitFlash = 0.14;
    this.drawHpBar(
      enemy.hpCtx,
      enemy.hpCanvas.width,
      enemy.hpCanvas.height,
      enemy.name,
      enemy.hp,
      enemy.maxHp,
      enemy.color,
      enemy.kind === 'boss'
    );
    enemy.hpTexture.needsUpdate = true;

    const eliminated = enemy.hp <= 0;
    const screen = this.projectToScreen(hitPoint);
    const ang = vectorToAngles(hitPoint);

    if (enemy.kind === 'boss' && enemy.bossId) {
      this.callbacks.onBossHpUpdate?.({
        id: enemy.id,
        bossId: enemy.bossId,
        name: enemy.name,
        hp: enemy.hp,
        maxHp: enemy.maxHp,
        alive: !eliminated,
      });

      // Hydra splits once below 50% HP
      if (!eliminated && enemy.bossId === 'hydra' && !enemy.hasSplit && enemy.hp < enemy.maxHp * 0.5) {
        enemy.hasSplit = true;
        this.spawnDrone('scout', { azimuth: enemy.azimuth - 18, elevation: enemy.elevation + 6, distance: enemy.distance - 1 });
        this.spawnDrone('scout', { azimuth: enemy.azimuth + 18, elevation: enemy.elevation + 4, distance: enemy.distance - 1 });
      }
    }

    if (eliminated) {
      this.spawnPaintSplat(enemy.root.position, enemy.color, enemy.kind === 'boss' ? 3.2 : 1.75);
      this.spawnShockwave(enemy.root.position, enemy.accentColor, enemy.kind === 'boss' ? 4.4 : 2.1, 0.52);
      this.spawnParticles(enemy.root.position, enemy.color, enemy.kind === 'boss' ? 28 : 16, 6.2, 0.72, 0.11);
      this.spawnPickup(enemy.root.position, enemy.kind === 'boss' ? 'nbucks' : Math.random() < 0.25 ? 'cooldown' : 'nbucks', enemy.rewardBucks);

      this.entityGroup.remove(enemy.root);
      enemy.hpTexture.dispose();
      this.disposeObject3D(enemy.root);
      this.enemies.delete(enemyId);

      this.callbacks.onEnemyKilled?.({
        id: enemy.id,
        kind: enemy.kind,
        droneType: enemy.droneType,
        bossId: enemy.bossId,
        rewardBucks: enemy.rewardBucks,
        rewardXp: enemy.rewardXp,
        name: enemy.name,
      });

      if (this.hadEnemiesInWave && this.enemies.size === 0) {
        this.hadEnemiesInWave = false;
        this.callbacks.onWaveCleared?.();
      }
    }

    return {
      targetId: enemy.id,
      targetKind: enemy.kind,
      damage,
      eliminated,
      distance,
      azimuth: ang.azimuth,
      elevation: ang.elevation,
      screenX: screen.x,
      screenY: screen.y,
      hpAfter: enemy.hp,
      maxHp: enemy.maxHp,
      rewardBucks: eliminated ? enemy.rewardBucks : undefined,
      rewardXp: eliminated ? enemy.rewardXp : undefined,
      bossId: enemy.bossId,
      droneType: enemy.droneType,
    };
  }

  private spawnLaserTracer(start: THREE.Vector3, end: THREE.Vector3, colorHex: string): void {
    const group = new THREE.Group();
    const diff = new THREE.Vector3().subVectors(end, start);
    const len = Math.max(0.2, diff.length());
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);

    const outerGeo = new THREE.CylinderGeometry(0.036, 0.036, len, 8);
    outerGeo.rotateX(Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);

    const coreGeo = new THREE.CylinderGeometry(0.012, 0.012, len, 6);
    coreGeo.rotateX(Math.PI / 2);
    const coreMat = new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);

    group.add(outer, core);
    group.position.copy(mid);
    group.lookAt(end);
    this.vfxGroup.add(group);

    this.laserTracers.push({ group, life: 0, maxLife: 0.2, materials: [outerMat, coreMat] });
  }

  private spawnPaintballProjectile(
    start: THREE.Vector3,
    end: THREE.Vector3,
    colorHex: string,
    duration: number,
    onArrive?: () => void
  ): void {
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.85,
      roughness: 0.14,
      metalness: 0.1,
    });
    const mesh = new THREE.Mesh(this.sharedSphereGeo, mat);
    mesh.scale.setScalar(1.35);
    mesh.position.copy(start);
    this.vfxGroup.add(mesh);

    this.paintballs.push({
      mesh,
      start: start.clone(),
      end: end.clone(),
      t: 0,
      duration,
      arcHeight: clamp(start.distanceTo(end) * 0.06, 0.2, 1.3),
      color: colorHex,
      onArrive,
    });
  }

  private spawnPaintSplat(pos: THREE.Vector3, colorHex: string, size = 1.2): void {
    const mat = new THREE.SpriteMaterial({
      map: this.splatTex,
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.setScalar(size * 0.6);
    sprite.material.rotation = Math.random() * Math.PI * 2;
    this.vfxGroup.add(sprite);

    this.splatDecals.push({
      sprite,
      life: 0,
      maxLife: 1.45,
      baseScale: size,
    });
  }

  private spawnParticles(
    origin: THREE.Vector3,
    colorHex: string,
    count: number,
    speed: number,
    maxLife: number,
    scale: number
  ): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedParticleGeo, mat);
      mesh.position.copy(origin);
      mesh.scale.setScalar(scale * 10);
      this.vfxGroup.add(mesh);

      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.25, Math.random() - 0.5).normalize();
      this.particles.push({
        mesh,
        velocity: dir.multiplyScalar(speed * (0.4 + Math.random() * 0.75)),
        gravity: 6.5,
        life: 0,
        maxLife: maxLife * (0.65 + Math.random() * 0.5),
        spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
        startScale: scale * 11,
        endScale: 0.05,
        material: mat,
      });
    }
  }

  private spawnShockwave(pos: THREE.Vector3, colorHex: string, maxScale: number, maxLife: number): void {
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.sharedRingGeo, material);
    mesh.position.copy(pos);
    mesh.lookAt(this.camera.position);
    mesh.scale.setScalar(0.2);
    this.vfxGroup.add(mesh);
    this.shockwaves.push({ mesh, material, life: 0, maxLife, maxScale });
  }

  private spawnPickup(pos: THREE.Vector3, kind: PickupEntity['kind'], amount: number): void {
    const id = `pickup_${this.entitySeq++}`;
    const group = new THREE.Group();
    const color = kind === 'cooldown' ? '#00F0FF' : kind === 'shield' ? '#B8FF00' : '#FFD600';
    const core = new THREE.Mesh(
      kind === 'nbucks' ? new THREE.CylinderGeometry(0.26, 0.26, 0.08, 16) : new THREE.OctahedronGeometry(0.24, 0),
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.75,
        roughness: 0.2,
        metalness: 0.8,
      })
    );
    if (kind === 'nbucks') core.rotation.x = Math.PI / 2;
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.025, 8, 20),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending })
    );
    const hitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.name = 'pickupHit';
    hitMesh.userData = { entityId: id, targetKind: 'pickup' };
    group.add(core, halo, hitMesh);
    group.position.copy(pos);
    this.entityGroup.add(group);

    this.pickups.set(id, {
      id,
      kind,
      amount: kind === 'nbucks' ? Math.max(10, Math.round(amount * 0.25)) : 1,
      label: kind === 'nbucks' ? `+${Math.max(10, Math.round(amount * 0.25))} N币` : kind === 'cooldown' ? '冷却重置' : '护盾补给',
      group,
      pos: pos.clone(),
      life: 0,
      maxLife: 2.3,
      bobPhase: Math.random() * Math.PI * 2,
    });
  }

  private collectPickup(id: string): void {
    const pk = this.pickups.get(id);
    if (!pk) return;
    if (pk.kind === 'cooldown') {
      this.resetHeat();
    }
    this.spawnParticles(pk.group.position, pk.kind === 'nbucks' ? '#FFD600' : '#00F0FF', 10, 3.2, 0.38, 0.06);
    this.entityGroup.remove(pk.group);
    this.disposeObject3D(pk.group);
    this.pickups.delete(id);
    this.callbacks.onPickupCollected?.({
      id: pk.id,
      kind: pk.kind,
      amount: pk.amount,
      label: pk.label,
    });
  }

  private fireEnemyBurst(enemy: EnemyEntity): void {
    const origin = enemy.root.position.clone();
    const target = this.camera.position.clone();
    const dir = new THREE.Vector3().subVectors(target, origin).normalize();

    const count = Math.min(enemy.burstCount, enemy.kind === 'boss' ? 5 : 3);
    for (let i = 0; i < count; i++) {
      const spreadAngle = count > 1 ? ((i / (count - 1)) - 0.5) * 0.24 : 0;
      const shotDir = dir.clone();
      shotDir.x += Math.sin(spreadAngle) * 0.32;
      shotDir.y += (Math.random() - 0.5) * 0.08;
      shotDir.normalize();

      const speed = enemy.bossId === 'camper' ? 18 : enemy.kind === 'boss' ? 9.2 : 7.8;
      const mat = new THREE.MeshBasicMaterial({ color: enemy.accentColor });
      const mesh = new THREE.Mesh(this.sharedSphereGeo, mat);
      mesh.scale.setScalar(enemy.kind === 'boss' ? 2.1 : 1.55);
      mesh.position.copy(origin);
      mesh.userData = { targetKind: 'projectile', entityId: `eproj_${this.entitySeq++}` };
      this.vfxGroup.add(mesh);

      this.enemyProjectiles.push({
        id: mesh.userData.entityId,
        mesh,
        velocity: shotDir.multiplyScalar(speed),
        damage: enemy.damage,
        sourceName: enemy.name,
        isBoss: enemy.kind === 'boss',
        life: 0,
        maxLife: 4.0,
        color: enemy.accentColor,
        hitRadius: enemy.kind === 'boss' ? 0.34 : 0.24,
      });
    }
  }

  private destroyEnemyProjectile(mesh: THREE.Mesh): void {
    const idx = this.enemyProjectiles.findIndex((p) => p.mesh === mesh);
    if (idx >= 0) {
      const p = this.enemyProjectiles[idx];
      this.spawnParticles(p.mesh.position, p.color, 6, 3.0, 0.28, 0.055);
      this.vfxGroup.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
      this.enemyProjectiles.splice(idx, 1);
    }
  }

  // -------------------------------------------------------------------------
  // Animation loop
  // -------------------------------------------------------------------------

  private animate = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const dt = clamp((now - this.lastFrameTime) / 1000, 0.001, 0.05);
    this.lastFrameTime = now;
    this.elapsedSec += dt;

    if (this.mode === 'gunsmith') {
      this.updateGunsmith(dt);
    } else {
      this.updateArena(dt, now);
    }

    this.renderer?.render(this.scene, this.camera);
  };

  private updateGunsmith(dt: number): void {
    // Auto-spin turntable gently unless dragging
    if (!this.dragging) {
      this.gunsmithYaw += dt * 0.45 + this.gunsmithYawVel;
      this.gunsmithYawVel *= Math.pow(0.08, dt);
    }

    if (this.keysPressed.has('ArrowLeft') || this.keysPressed.has('KeyA')) this.gunsmithYaw -= dt * 1.8;
    if (this.keysPressed.has('ArrowRight') || this.keysPressed.has('KeyD')) this.gunsmithYaw += dt * 1.8;

    this.gunsmithTurntable.rotation.y = this.gunsmithYaw;
    this.gunsmithTurntable.rotation.x = clamp(this.gunsmithPitch, -0.55, 0.6);
    this.gunsmithTurntable.position.y = 0.06 + Math.sin(this.elapsedSec * 2.1) * 0.045;

    const targetFov = this.adsActive ? GUNSMITH_FOV - 10 : GUNSMITH_FOV;
    this.camera.fov += (targetFov - this.camera.fov) * clamp(dt * 8, 0, 1);
    this.camera.updateProjectionMatrix();

    const dist = clamp(2.85 / this.gunsmithZoom, 1.55, 4.2);
    this.camera.position.set(0, 0.42, dist);
    this.camera.lookAt(0, 0.04, 0);

    // Subtle pulsing on cell/heat bar in gunsmith mode
    if (this.gunsmithAssembly) {
      const pulse = 1.15 + Math.sin(this.elapsedSec * 4) * 0.35;
      for (const m of this.gunsmithAssembly.heatMaterials) {
        m.emissiveIntensity = pulse;
      }
      if (this.gunsmithAssembly.laserBeam) {
        (this.gunsmithAssembly.laserBeam.material as THREE.MeshBasicMaterial).opacity =
          0.38 + Math.sin(this.elapsedSec * 8) * 0.14;
      }
    }
  }

  private updateArena(dt: number, now: number): void {
    // Keyboard fallback aiming
    const turnSpeed = 82;
    if (this.keysPressed.has('ArrowLeft') || this.keysPressed.has('KeyA')) {
      this.azimuth = wrapAngleDeg(this.azimuth - turnSpeed * dt);
      if (this.hasGyroInput) this.gyroAzimuthOffset -= turnSpeed * dt;
    }
    if (this.keysPressed.has('ArrowRight') || this.keysPressed.has('KeyD')) {
      this.azimuth = wrapAngleDeg(this.azimuth + turnSpeed * dt);
      if (this.hasGyroInput) this.gyroAzimuthOffset += turnSpeed * dt;
    }
    if (this.keysPressed.has('ArrowUp') || this.keysPressed.has('KeyW')) {
      this.elevation = clamp(this.elevation + turnSpeed * 0.72 * dt, -45, 45);
      if (this.hasGyroInput) this.gyroElevationOffset += turnSpeed * 0.72 * dt;
    }
    if (this.keysPressed.has('ArrowDown') || this.keysPressed.has('KeyS')) {
      this.elevation = clamp(this.elevation - turnSpeed * 0.72 * dt, -45, 45);
      if (this.hasGyroInput) this.gyroElevationOffset -= turnSpeed * 0.72 * dt;
    }

    // Apply camera orientation
    this.camera.position.set(0, CAMERA_HEIGHT, 0);
    this.camera.rotation.y = -this.azimuth * DEG2RAD;
    this.camera.rotation.x = this.elevation * DEG2RAD;
    this.camera.rotation.z = 0;

    // ADS optic zoom interpolation
    const equippedMap = attachmentsArrayToEquipped(this.currentAttachments);
    const eff = computeEffectiveWeaponStats(this.currentWeapon, equippedMap);
    const targetFov = this.adsActive ? clamp(eff.zoomFov || 46, 26, 56) : BASE_ARENA_FOV;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * clamp(dt * 12, 0, 1);
      this.camera.updateProjectionMatrix();
    }

    // Weapon heat cooling
    if (this.heat > 0) {
      const coolRate = eff.coolingRate * (this.overheated ? 1.12 : 1.0);
      this.heat = Math.max(0, this.heat - coolRate * dt);
      if (this.overheated && this.heat <= 28) {
        this.overheated = false;
      }
      this.emitHeatIfChanged(false);
    }

    // Update blaster viewmodel animation (bob, recoil, ADS pose, overheat glow + steam!)
    this.recoilKick *= Math.pow(0.002, dt);
    this.recoilPitch *= Math.pow(0.003, dt);
    this.recoilRoll *= Math.pow(0.004, dt);

    const bobX = Math.sin(this.elapsedSec * 2.3) * (this.adsActive ? 0.004 : 0.011);
    const bobY = Math.cos(this.elapsedSec * 4.6) * (this.adsActive ? 0.003 : 0.008);
    const targetPosX = this.adsActive ? 0.04 : 0.25;
    const targetPosY = this.adsActive ? -0.175 : -0.235;
    const targetPosZ = this.adsActive ? -0.34 : -0.44;
    this.viewmodelPivot.position.set(
      THREE.MathUtils.lerp(this.viewmodelPivot.position.x, targetPosX + bobX, clamp(dt * 12, 0, 1)),
      THREE.MathUtils.lerp(this.viewmodelPivot.position.y, targetPosY + bobY, clamp(dt * 12, 0, 1)),
      THREE.MathUtils.lerp(this.viewmodelPivot.position.z, targetPosZ + this.recoilKick, clamp(dt * 16, 0, 1))
    );
    this.viewmodelPivot.rotation.set(this.recoilPitch, this.adsActive ? 0 : 0.05, this.recoilRoll);

    if (this.viewmodelAssembly) {
      const heatRatio = clamp(this.heat / 100, 0, 1);
      const hotColor = new THREE.Color('#FF2E00');
      const fallbackColor = new THREE.Color(this.currentSkin.emissiveColor || this.currentWeapon.tracerColor);
      for (const m of this.viewmodelAssembly.heatMaterials) {
        const baseColor = (m.userData.baseEmissive as THREE.Color | undefined) ?? fallbackColor;
        if (this.overheated) {
          m.emissive.set('#FF2600');
          m.emissiveIntensity = 2.4 + Math.sin(this.elapsedSec * 22) * 1.1;
        } else if (heatRatio > 0.45) {
          m.emissive.copy(baseColor).lerp(hotColor, (heatRatio - 0.45) / 0.55);
          m.emissiveIntensity = 1.2 + heatRatio * 1.6;
        } else {
          m.emissive.copy(baseColor);
          m.emissiveIntensity = 1.1 + heatRatio * 0.6;
        }
      }

      if (this.viewmodelAssembly.laserBeam) {
        (this.viewmodelAssembly.laserBeam.material as THREE.MeshBasicMaterial).opacity =
          (this.adsActive ? 0.56 : 0.34) + Math.sin(this.elapsedSec * 14) * 0.06;
      }

      // Overheat rising steam & crackling sparks
      if (this.heat > 68 || this.overheated) {
        this.steamTimer -= dt;
        if (this.steamTimer <= 0) {
          this.steamTimer = this.overheated ? 0.06 : 0.14;
          for (const vent of this.viewmodelAssembly.ventPositions) {
            vent.updateWorldMatrix(true, false);
            vent.getWorldPosition(this.tempVecA);
            this.spawnParticles(this.tempVecA, this.overheated ? '#FF5500' : '#E2E8F0', 1, 0.9, 0.36, 0.035);
          }
        }
      }
    }

    // Loft dust drift
    if (this.arenaAmbientParticles && this.arenaGroup.visible) {
      this.arenaAmbientParticles.rotation.y += dt * 0.035;
    }

    // Update enemies (orbit, bob, face player, telegraph charge, fire)
    this.enemies.forEach((enemy) => {
      enemy.bobPhase += dt * (enemy.kind === 'boss' ? 1.5 : 2.3);
      enemy.azimuth = wrapAngleDeg(
        enemy.baseAzimuth + Math.sin(this.elapsedSec * enemy.orbitSpeed + enemy.bobPhase) * (enemy.bossId === 'hoarder' ? 38 : 16)
      );
      enemy.elevation = clamp(
        enemy.baseElevation + Math.sin(this.elapsedSec * 1.1 + enemy.bobPhase) * (enemy.bossId === 'vulture' ? 14 : 6),
        -12,
        28
      );
      enemy.distance =
        enemy.baseDistance +
        (enemy.bossId === 'vulture' ? Math.sin(this.elapsedSec * 1.8 + enemy.bobPhase) * 3.0 : Math.cos(this.elapsedSec * 0.9) * 0.8);

      anglesToPosition(enemy.azimuth, enemy.elevation, enemy.distance, CAMERA_HEIGHT, this.tempVecB);
      enemy.root.position.lerp(this.tempVecB, clamp(dt * 4.5, 0, 1));
      // Visibly turn to face the player
      enemy.root.lookAt(this.camera.position);

      for (const spin of enemy.extraSpinGroups) {
        spin.rotation.z += dt * (enemy.isCharging ? 3.8 : 1.1);
      }

      if (enemy.bossId === 'shade') {
        const stealthOpacity = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this.elapsedSec * 1.4));
        for (const m of enemy.stealthMaterials) m.opacity = stealthOpacity;
      }

      if (enemy.hitFlash > 0) {
        enemy.hitFlash -= dt;
        const s = enemy.scale * (1 + enemy.hitFlash * 0.85);
        enemy.bodyGroup.scale.setScalar(s);
      } else if (enemy.bossId === 'boomer') {
        const pulse = enemy.scale * (1 + (enemy.isCharging ? 0.14 : 0.04) * Math.sin(this.elapsedSec * 9));
        enemy.bodyGroup.scale.setScalar(pulse);
      } else {
        enemy.bodyGroup.scale.setScalar(enemy.scale);
      }

      // Telegraph attack charging
      enemy.fireTimer -= dt;
      if (enemy.fireTimer <= enemy.chargeTime && enemy.fireTimer > 0) {
        enemy.isCharging = true;
        const progress = 1 - enemy.fireTimer / enemy.chargeTime;
        const tMat = enemy.telegraphRing.material as THREE.MeshBasicMaterial;
        tMat.opacity = 0.35 + progress * 0.65;
        enemy.telegraphRing.scale.setScalar(1.45 - progress * 0.72);
        enemy.telegraphRing.rotation.z += dt * 6;

        if (enemy.sniperBeam) {
          const dist = enemy.root.position.distanceTo(this.camera.position);
          enemy.sniperBeam.scale.set(1, 1, dist);
          (enemy.sniperBeam.material as THREE.MeshBasicMaterial).opacity = 0.3 + progress * 0.7;
        }
      } else if (enemy.fireTimer <= 0) {
        enemy.isCharging = false;
        enemy.fireTimer = enemy.fireInterval;
        (enemy.telegraphRing.material as THREE.MeshBasicMaterial).opacity = 0;
        if (enemy.sniperBeam) {
          (enemy.sniperBeam.material as THREE.MeshBasicMaterial).opacity = 0;
        }
        this.fireEnemyBurst(enemy);
      } else {
        (enemy.telegraphRing.material as THREE.MeshBasicMaterial).opacity = 0;
      }
    });

    // Update enemy projectiles
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const p = this.enemyProjectiles[i];
      p.life += dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      const distToPlayer = p.mesh.position.distanceTo(this.camera.position);
      if (distToPlayer < 0.75) {
        this.callbacks.onPlayerDamaged?.(p.damage, p.sourceName, p.isBoss);
        this.vfxGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.enemyProjectiles.splice(i, 1);
      } else if (p.life >= p.maxLife) {
        this.vfxGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.enemyProjectiles.splice(i, 1);
      }
    }

    // Update multiplayer markers smoothly
    this.roomMarkers.forEach((m) => {
      m.currentAzimuth = lerpAngleDeg(m.currentAzimuth, m.targetAzimuth, clamp(dt * 8, 0, 1));
      m.currentElevation = THREE.MathUtils.lerp(m.currentElevation, m.targetElevation, clamp(dt * 8, 0, 1));
      anglesToPosition(m.currentAzimuth, m.currentElevation, m.distance, CAMERA_HEIGHT, this.tempVecC);
      m.root.position.copy(this.tempVecC);
      m.root.lookAt(this.camera.position);
      m.shieldRing.rotation.z += dt * 1.4;
      if (m.blindRing.visible) m.blindRing.rotation.z += dt * 6;
    });

    // Update pickups (spin + auto magnetize so mobile AR players collect seamlessly)
    for (const [id, pk] of this.pickups.entries()) {
      pk.life += dt;
      pk.group.rotation.y += dt * 3.1;
      pk.group.position.y = pk.pos.y + Math.sin(this.elapsedSec * 4 + pk.bobPhase) * 0.14;
      if (pk.life > 1.25) {
        pk.group.position.lerp(this.camera.position, clamp(dt * 3.4, 0, 1));
      }
      if (pk.life >= pk.maxLife || pk.group.position.distanceTo(this.camera.position) < 1.1) {
        this.collectPickup(id);
      }
    }

    // Update laser tracers
    for (let i = this.laserTracers.length - 1; i >= 0; i--) {
      const tr = this.laserTracers[i];
      tr.life += dt;
      const alpha = clamp(1 - tr.life / tr.maxLife, 0, 1);
      for (const m of tr.materials) m.opacity = alpha;
      if (tr.life >= tr.maxLife) {
        this.vfxGroup.remove(tr.group);
        this.disposeObject3D(tr.group);
        this.laserTracers.splice(i, 1);
      }
    }

    // Update paintballs
    for (let i = this.paintballs.length - 1; i >= 0; i--) {
      const pb = this.paintballs[i];
      pb.t += dt / Math.max(0.05, pb.duration);
      const u = clamp(pb.t, 0, 1);
      pb.mesh.position.lerpVectors(pb.start, pb.end, u);
      pb.mesh.position.y += Math.sin(u * Math.PI) * pb.arcHeight;
      if (u >= 1) {
        pb.onArrive?.();
        this.vfxGroup.remove(pb.mesh);
        (pb.mesh.material as THREE.Material).dispose();
        this.paintballs.splice(i, 1);
      }
    }

    // Update frag grenades
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.life += dt;
      g.vel.y -= 11.5 * dt;
      g.pos.addScaledVector(g.vel, dt);
      if (g.pos.y < 0.25) {
        g.pos.y = 0.25;
        g.vel.y = Math.abs(g.vel.y) * 0.45;
        g.vel.x *= 0.72;
        g.vel.z *= 0.72;
      }
      g.mesh.position.copy(g.pos);
      g.mesh.rotation.x += dt * 7;
      g.mesh.rotation.z += dt * 5;
      g.beaconMat.color.set(Math.sin(g.life * 28) > 0 ? '#FFD600' : '#FF3366');

      if (g.life >= g.fuse) {
        this.spawnShockwave(g.pos, '#FF3366', 5.2, 0.58);
        this.spawnShockwave(g.pos, '#FFD600', 3.4, 0.42);
        this.spawnPaintSplat(g.pos, '#FF3366', 3.6);
        this.spawnParticles(g.pos, '#FF3366', 24, 6.8, 0.75, 0.12);
        this.spawnParticles(g.pos, '#FFD600', 14, 5.2, 0.6, 0.09);

        if (g.applyDamage) {
          this.enemies.forEach((enemy, eid) => {
            const dist = enemy.root.position.distanceTo(g.pos);
            if (dist < 6.5) {
              const info = this.applyDamageToEnemy(eid, Math.round(145 * (1 - dist / 9)), enemy.root.position.clone(), dist);
              if (info) this.callbacks.onHitFeedback?.(info);
            }
          });
        }

        this.vfxGroup.remove(g.mesh);
        this.disposeObject3D(g.mesh);
        this.grenades.splice(i, 1);
      }
    }

    // Update smoke clouds
    for (let i = this.smokeClouds.length - 1; i >= 0; i--) {
      const sc = this.smokeClouds[i];
      sc.life += dt;
      const u = sc.life / sc.maxLife;
      const opacity = u < 0.15 ? (u / 0.15) * 0.62 : u > 0.72 ? ((1 - u) / 0.28) * 0.62 : 0.62;
      for (const s of sc.sprites) {
        s.sprite.position.addScaledVector(s.drift, dt);
        s.mat.opacity = clamp(opacity, 0, 0.68);
        const scFactor = 0.7 + Math.min(1, u * 2.5) * 0.72;
        s.sprite.scale.setScalar(s.baseScale * scFactor);
      }
      if (sc.life >= sc.maxLife) {
        for (const s of sc.sprites) {
          this.vfxGroup.remove(s.sprite);
          s.mat.dispose();
        }
        this.smokeClouds.splice(i, 1);
      }
    }

    // Update paint splat decals
    for (let i = this.splatDecals.length - 1; i >= 0; i--) {
      const sp = this.splatDecals[i];
      sp.life += dt;
      const u = sp.life / sp.maxLife;
      sp.sprite.scale.setScalar(sp.baseScale * (0.75 + Math.min(0.45, u * 1.4)));
      sp.sprite.material.opacity = clamp(1 - Math.pow(u, 1.5), 0, 1);
      if (sp.life >= sp.maxLife) {
        this.vfxGroup.remove(sp.sprite);
        sp.sprite.material.dispose();
        this.splatDecals.splice(i, 1);
      }
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life += dt;
      const u = clamp(sw.life / sw.maxLife, 0, 1);
      sw.mesh.scale.setScalar(0.2 + u * sw.maxScale);
      sw.mesh.lookAt(this.camera.position);
      sw.material.opacity = 1 - u;
      if (u >= 1) {
        this.vfxGroup.remove(sw.mesh);
        sw.material.dispose();
        this.shockwaves.splice(i, 1);
      }
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      p.velocity.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      const u = clamp(p.life / p.maxLife, 0, 1);
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, u);
      p.mesh.scale.setScalar(sc);
      p.material.opacity = 1 - u;
      if (u >= 1) {
        this.vfxGroup.remove(p.mesh);
        p.material.dispose();
        this.particles.splice(i, 1);
      }
    }

    // Periodically run local in-browser vision tracking
    if (now - this.lastVisionEmit >= 110) {
      this.lastVisionEmit = now;
      this.latestVision = this.visionTracker.analyzeFrame(this.cameraActive ? this.videoEl : null);
      this.callbacks.onVisionUpdate?.(this.latestVision);
    }
  }

  // -------------------------------------------------------------------------
  // Events & helpers
  // -------------------------------------------------------------------------

  private applyModeVisuals(): void {
    const isGunsmith = this.mode === 'gunsmith';
    this.gunsmithGroup.visible = isGunsmith;
    this.gunsmithLights.visible = isGunsmith;

    this.arenaGroup.visible = !isGunsmith && !this.cameraActive;
    this.arenaLights.visible = !isGunsmith;
    this.entityGroup.visible = !isGunsmith;
    this.vfxGroup.visible = !isGunsmith;
    this.markersGroup.visible = !isGunsmith;
    this.viewmodelPivot.visible = !isGunsmith;

    if (this.renderer) {
      if (isGunsmith) {
        this.scene.background = new THREE.Color(0x0b1018);
        this.renderer.setClearColor(0x0b1018, 1);
        this.scene.fog = null;
      } else if (this.cameraActive) {
        this.scene.background = null;
        this.renderer.setClearColor(0x000000, 0);
        this.scene.fog = null;
      } else {
        this.scene.background = new THREE.Color(0x0b121c);
        this.renderer.setClearColor(0x0b121c, 1);
        this.scene.fog = new THREE.FogExp2('#0d1622', 0.02);
      }
    }
  }

  private emitHeatIfChanged(force: boolean): void {
    const rounded = Math.round(this.heat);
    if (force || Math.abs(rounded - this.lastReportedHeat) >= 1 || this.overheated !== this.lastReportedOverheat) {
      this.lastReportedHeat = rounded;
      this.lastReportedOverheat = this.overheated;
      this.callbacks.onAmmoHeatUpdate?.({
        heat: rounded,
        overheated: this.overheated,
        canFire: !this.overheated,
      });
    }
  }

  private projectToScreen(worldPos: THREE.Vector3): { x: number; y: number } {
    const v = worldPos.clone().project(this.camera);
    return {
      x: clamp((v.x + 1) * 0.5, 0, 1),
      y: clamp((-v.y + 1) * 0.5, 0, 1),
    };
  }

  private updateSize(): void {
    if (!this.container || !this.renderer) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private handlePointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.dragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.gunsmithYawVel = 0;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    if (this.mode === 'gunsmith') {
      this.gunsmithYaw += dx * 0.011;
      this.gunsmithPitch = clamp(this.gunsmithPitch + dy * 0.008, -0.55, 0.6);
      this.gunsmithYawVel = dx * 0.003;
    } else {
      const sens = this.adsActive ? 0.14 : 0.24;
      this.azimuth = wrapAngleDeg(this.azimuth - dx * sens);
      this.elevation = clamp(this.elevation - dy * sens * 0.85, -45, 45);
      if (this.hasGyroInput) {
        this.gyroAzimuthOffset -= dx * sens;
        this.gyroElevationOffset -= dy * sens * 0.85;
      }
    }
  }

  private handlePointerUp(): void {
    this.dragging = false;
  }

  private handleWheel(e: WheelEvent): void {
    if (this.mode !== 'gunsmith') return;
    e.preventDefault();
    this.gunsmithZoom = clamp(this.gunsmithZoom - e.deltaY * 0.0012, 0.72, 1.8);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
        e.preventDefault();
      }
    }
    this.keysPressed.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysPressed.delete(e.code);
  }

  private disposeObject3D(obj: THREE.Object3D): void {
    const sharedGeos = new Set<THREE.BufferGeometry>([
      this.sharedSphereGeo,
      this.sharedParticleGeo,
      this.sharedRingGeo,
    ]);
    const sharedTex = new Set<THREE.Texture>([
      this.graffitiTex,
      this.droneTex,
      this.splatTex,
      this.smokeTex,
      this.glowTex,
      this.floorTex,
    ]);

    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh || (child as THREE.Points).isPoints) {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry && !sharedGeos.has(mesh.geometry)) {
          mesh.geometry.dispose();
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const std = m as THREE.MeshStandardMaterial;
          if (std.map && !sharedTex.has(std.map) && !(child.userData?.keepTexture)) {
            // Leave canvas textures owned by parent maps to be explicitly disposed
          }
          m.dispose();
        }
      } else if ((child as THREE.Sprite).isSprite) {
        const sp = child as THREE.Sprite;
        sp.material.dispose();
      }
    });
  }
}
