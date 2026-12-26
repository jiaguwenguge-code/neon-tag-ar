export interface GyroSample {
  /** Heading / yaw angle in degrees (0..360 or relative accumulated degrees). */
  alpha: number;
  /** Front-to-back tilt / pitch in degrees (-180..180). */
  beta: number;
  /** Left-to-right tilt / roll in degrees (-90..90). */
  gamma: number;
  /** Monotonic timestamp in ms. */
  timestamp: number;
}

export interface PlatformAdapter {
  readonly name: 'web' | 'douyin';
  readonly isMobile: boolean;
  startCamera(videoEl: HTMLVideoElement | null): Promise<boolean>;
  stopCamera(): void;
  requestGyroPermission(): Promise<boolean>;
  startGyro(cb: (sample: GyroSample) => void): void;
  stopGyro(): void;
  vibrate(pattern: number | number[]): void;
  setStorage(key: string, value: string): void;
  getStorage(key: string): string | null;
}

// ---------------------------------------------------------------------------
// Douyin Mini Game (globalThis.tt) lightweight ambient types
// ---------------------------------------------------------------------------

export interface DouyinCameraInstance {
  start?: (opts?: { success?: () => void; fail?: (err: unknown) => void }) => void;
  stop?: (opts?: { success?: () => void; fail?: (err: unknown) => void }) => void;
  destroy?: () => void;
  onCameraFrame?: (cb: (frame: { data: ArrayBuffer; width: number; height: number }) => void) => void;
}

export interface DouyinGyroscopeReading {
  /** Angular velocity around X/Y/Z axis in rad/s */
  x: number;
  y: number;
  z: number;
}

export interface DouyinFaceDetectionResult {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  origin?: { x: number; y: number };
  size?: { width: number; height: number };
  score?: number;
}

export interface DouyinFaceDetectorInstance {
  start?: (opts?: { success?: () => void; fail?: (err: unknown) => void }) => void;
  stop?: () => void;
  detectFaces?: (opts: {
    frameBuffer: ArrayBuffer;
    width: number;
    height: number;
    success?: (res: { faces?: DouyinFaceDetectionResult[] }) => void;
    fail?: (err: unknown) => void;
  }) => void;
}

export interface DouyinSocketTask {
  send: (opts: { data: string | ArrayBuffer; success?: () => void; fail?: (err: unknown) => void }) => void;
  close: (opts?: { code?: number; reason?: string }) => void;
  onOpen: (cb: () => void) => void;
  onMessage: (cb: (res: { data: string | ArrayBuffer }) => void) => void;
  onClose: (cb: (res?: { code?: number; reason?: string }) => void) => void;
  onError: (cb: (err: unknown) => void) => void;
}

export interface DouyinTT {
  createCamera?: (opts?: {
    devicePosition?: 'front' | 'back';
    flash?: 'auto' | 'on' | 'off';
    success?: () => void;
    fail?: (err: unknown) => void;
  }) => DouyinCameraInstance;
  startGyroscope?: (opts?: {
    interval?: 'game' | 'ui' | 'normal';
    success?: () => void;
    fail?: (err: unknown) => void;
  }) => void;
  stopGyroscope?: (opts?: { success?: () => void; fail?: (err: unknown) => void }) => void;
  onGyroscopeChange?: (cb: (res: DouyinGyroscopeReading) => void) => void;
  offGyroscopeChange?: (cb?: (res: DouyinGyroscopeReading) => void) => void;
  createFaceDetector?: () => DouyinFaceDetectorInstance;
  vibrateShort?: (opts?: {
    type?: 'heavy' | 'medium' | 'light';
    success?: () => void;
    fail?: (err: unknown) => void;
  }) => void;
  setStorageSync?: (key: string, data: string) => void;
  getStorageSync?: (key: string) => unknown;
  connectSocket?: (opts: {
    url: string;
    protocols?: string[];
    success?: () => void;
    fail?: (err: unknown) => void;
  }) => DouyinSocketTask;
  getSystemInfoSync?: () => { platform?: string; screenWidth?: number; screenHeight?: number };
}

function getDouyinGlobal(): DouyinTT | undefined {
  const g = globalThis as typeof globalThis & { tt?: DouyinTT };
  return g.tt;
}

export function isDouyinEnvironment(): boolean {
  const tt = getDouyinGlobal();
  return Boolean(tt && (typeof tt.createCamera === 'function' || typeof tt.getStorageSync === 'function'));
}

function detectMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|MicroMessenger|BytedanceWebview|ToutiaoMicroApp/i.test(ua)) {
    return true;
  }
  return typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
}

// ---------------------------------------------------------------------------
// Web / Mobile Browser Adapter
// ---------------------------------------------------------------------------

interface DeviceOrientationEventWithPermission extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface DeviceOrientationEventCtorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export class WebPlatformAdapter implements PlatformAdapter {
  public readonly name = 'web' as const;
  public readonly isMobile: boolean;

  private stream: MediaStream | null = null;
  private activeVideoEl: HTMLVideoElement | null = null;
  private gyroHandler: ((event: DeviceOrientationEvent) => void) | null = null;
  private memoryFallback = new Map<string, string>();

  constructor() {
    this.isMobile = detectMobile();
  }

  public async startCamera(videoEl: HTMLVideoElement | null): Promise<boolean> {
    if (!videoEl || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }

    this.stopCamera();

    const preferredConstraints: MediaStreamConstraints = {
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    };

    const fallbackConstraints: MediaStreamConstraints = {
      video: true,
      audio: false,
    };

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia(preferredConstraints);
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia(fallbackConstraints);
      } catch {
        return false;
      }
    }

    try {
      this.stream = stream;
      this.activeVideoEl = videoEl;
      videoEl.srcObject = stream;
      videoEl.playsInline = true;
      videoEl.muted = true;
      videoEl.setAttribute('playsinline', 'true');
      videoEl.setAttribute('muted', 'true');
      await videoEl.play();
      return true;
    } catch {
      this.stopCamera();
      return false;
    }
  }

  public stopCamera(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track cleanup errors
        }
      }
      this.stream = null;
    }
    if (this.activeVideoEl) {
      try {
        this.activeVideoEl.srcObject = null;
      } catch {
        // ignore video cleanup errors
      }
      this.activeVideoEl = null;
    }
  }

  public async requestGyroPermission(): Promise<boolean> {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return false;
    }

    const Ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventCtorWithPermission;
    const maybeInstance = DeviceOrientationEvent.prototype as DeviceOrientationEventWithPermission;
    const requestPermission = Ctor.requestPermission ?? maybeInstance.requestPermission;

    if (typeof requestPermission === 'function') {
      try {
        const result = await requestPermission.call(Ctor);
        return result === 'granted';
      } catch {
        return false;
      }
    }

    return true;
  }

  public startGyro(cb: (sample: GyroSample) => void): void {
    this.stopGyro();
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return;
    }

    this.gyroHandler = (event: DeviceOrientationEvent) => {
      if (event.alpha === null && event.beta === null && event.gamma === null) {
        return;
      }
      cb({
        alpha: event.alpha ?? 0,
        beta: event.beta ?? 90,
        gamma: event.gamma ?? 0,
        timestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      });
    };

    window.addEventListener('deviceorientation', this.gyroHandler, { passive: true });
  }

  public stopGyro(): void {
    if (typeof window !== 'undefined' && this.gyroHandler) {
      window.removeEventListener('deviceorientation', this.gyroHandler);
    }
    this.gyroHandler = null;
  }

  public vibrate(pattern: number | number[]): void {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return;
    }
    try {
      navigator.vibrate(pattern);
    } catch {
      // ignore haptic failure
    }
  }

  public setStorage(key: string, value: string): void {
    this.memoryFallback.set(key, value);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // private mode or quota exceeded
    }
  }

  public getStorage(key: string): string | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const val = window.localStorage.getItem(key);
        if (val !== null) return val;
      }
    } catch {
      // private mode fallback
    }
    return this.memoryFallback.get(key) ?? null;
  }
}

// ---------------------------------------------------------------------------
// Douyin Mini Game Adapter (tt.* APIs)
// ---------------------------------------------------------------------------

const RAD_TO_DEG = 180 / Math.PI;

export class DouyinPlatformAdapter implements PlatformAdapter {
  public readonly name = 'douyin' as const;
  public readonly isMobile = true;

  private readonly tt: DouyinTT;
  private camera: DouyinCameraInstance | null = null;
  private faceDetector: DouyinFaceDetectorInstance | null = null;
  private gyroListener: ((res: DouyinGyroscopeReading) => void) | null = null;
  private lastGyroAt = 0;
  private yawDeg = 0;
  private pitchDeg = 90;
  private rollDeg = 0;
  private memoryFallback = new Map<string, string>();

  constructor(ttInstance?: DouyinTT) {
    this.tt = ttInstance ?? getDouyinGlobal() ?? {};
  }

  public async startCamera(_videoEl: HTMLVideoElement | null): Promise<boolean> {
    if (typeof this.tt.createCamera !== 'function') {
      return false;
    }

    this.stopCamera();

    return new Promise<boolean>((resolve) => {
      try {
        let settled = false;
        const finish = (ok: boolean) => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };

        const camera = this.tt.createCamera!({
          devicePosition: 'back',
          flash: 'off',
          success: () => finish(true),
          fail: () => finish(false),
        });
        this.camera = camera;

        if (typeof camera?.start === 'function') {
          camera.start({
            success: () => finish(true),
            fail: () => finish(false),
          });
        } else {
          // Some Douyin SDK builds activate immediately on createCamera()
          finish(Boolean(camera));
        }
      } catch {
        resolve(false);
      }
    });
  }

  public getCameraInstance(): DouyinCameraInstance | null {
    return this.camera;
  }

  public stopCamera(): void {
    if (this.camera) {
      try {
        this.camera.stop?.();
        this.camera.destroy?.();
      } catch {
        // ignore cleanup errors
      }
      this.camera = null;
    }
  }

  public async requestGyroPermission(): Promise<boolean> {
    return typeof this.tt.startGyroscope === 'function' && typeof this.tt.onGyroscopeChange === 'function';
  }

  public startGyro(cb: (sample: GyroSample) => void): void {
    this.stopGyro();
    if (typeof this.tt.startGyroscope !== 'function' || typeof this.tt.onGyroscopeChange !== 'function') {
      return;
    }

    this.lastGyroAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.gyroListener = (res: DouyinGyroscopeReading) => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const dt = Math.min(0.1, Math.max(0, (now - this.lastGyroAt) / 1000));
      this.lastGyroAt = now;

      // Integrate angular velocity (rad/s) into approximate orientation angles
      this.yawDeg = (this.yawDeg + res.z * RAD_TO_DEG * dt + 360) % 360;
      this.pitchDeg = Math.max(0, Math.min(180, this.pitchDeg + res.x * RAD_TO_DEG * dt));
      this.rollDeg = Math.max(-90, Math.min(90, this.rollDeg + res.y * RAD_TO_DEG * dt));

      cb({
        alpha: this.yawDeg,
        beta: this.pitchDeg,
        gamma: this.rollDeg,
        timestamp: now,
      });
    };

    try {
      this.tt.onGyroscopeChange(this.gyroListener);
      this.tt.startGyroscope({ interval: 'game' });
    } catch {
      this.stopGyro();
    }
  }

  public stopGyro(): void {
    try {
      if (this.gyroListener && typeof this.tt.offGyroscopeChange === 'function') {
        this.tt.offGyroscopeChange(this.gyroListener);
      }
      this.tt.stopGyroscope?.();
    } catch {
      // ignore cleanup errors
    }
    this.gyroListener = null;
  }

  public createFaceDetector(): DouyinFaceDetectorInstance | null {
    if (this.faceDetector) return this.faceDetector;
    if (typeof this.tt.createFaceDetector !== 'function') {
      return null;
    }
    try {
      this.faceDetector = this.tt.createFaceDetector();
      this.faceDetector.start?.();
      return this.faceDetector;
    } catch {
      return null;
    }
  }

  public connectSocket(url: string, protocols?: string[]): DouyinSocketTask | null {
    if (typeof this.tt.connectSocket !== 'function') {
      return null;
    }
    try {
      return this.tt.connectSocket({ url, protocols });
    } catch {
      return null;
    }
  }

  public vibrate(pattern: number | number[]): void {
    if (typeof this.tt.vibrateShort !== 'function') {
      return;
    }
    const ms = Array.isArray(pattern) ? pattern[0] ?? 20 : pattern;
    const type: 'light' | 'medium' | 'heavy' = ms >= 80 ? 'heavy' : ms >= 35 ? 'medium' : 'light';
    try {
      this.tt.vibrateShort({ type });
    } catch {
      // ignore haptic failure
    }
  }

  public setStorage(key: string, value: string): void {
    this.memoryFallback.set(key, value);
    try {
      this.tt.setStorageSync?.(key, value);
    } catch {
      // ignore storage error
    }
  }

  public getStorage(key: string): string | null {
    try {
      if (typeof this.tt.getStorageSync === 'function') {
        const val = this.tt.getStorageSync(key);
        if (typeof val === 'string' && val.length > 0) return val;
        if (val !== undefined && val !== null && val !== '') {
          return JSON.stringify(val);
        }
      }
    } catch {
      // ignore storage error
    }
    return this.memoryFallback.get(key) ?? null;
  }
}

export function createPlatformAdapter(): PlatformAdapter {
  if (isDouyinEnvironment()) {
    return new DouyinPlatformAdapter();
  }
  return new WebPlatformAdapter();
}
