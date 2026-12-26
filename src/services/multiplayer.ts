import type {
  ClientWsMessage,
  GameMode,
  PowerUpId,
  ProjectileStyle,
  RoomPlayerState,
  ServerWsMessage,
  TeamId,
} from '../types/game';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type MessageHandler = (msg: ServerWsMessage) => void;
export type ConnectionChangeHandler = (connected: boolean, status: ConnectionStatus) => void;

export interface LoadoutUpdatePayload {
  weaponId: string;
  skinId: string;
  tagCardId: string;
  tagCardUrl: string;
  projectileStyle: ProjectileStyle;
}

export interface FirePayload {
  weaponId: string;
  azimuth: number;
  elevation: number;
  damage: number;
  visionConfidence: number;
  targetId?: string;
  projectileStyle: ProjectileStyle;
}

export interface PowerUpPayload {
  powerUpId: PowerUpId;
  azimuth: number;
  elevation: number;
  distance?: number;
}

const RECONNECT_BASE_MS = 600;
const RECONNECT_MAX_MS = 10000;
const MAX_QUEUED_MESSAGES = 12;

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private url: string;
  private shouldReconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private messageHandlers = new Set<MessageHandler>();
  private connectionHandlers = new Set<ConnectionChangeHandler>();
  private pendingLobbyQueue: ClientWsMessage[] = [];
  private _clientId: string | null = null;
  private _roomCode: string | null = null;
  private _status: ConnectionStatus = 'disconnected';

  constructor(customUrl?: string) {
    if (customUrl) {
      this.url = customUrl;
    } else if (typeof window !== 'undefined') {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      this.url = `${protocol}//${window.location.host}/ws`;
    } else {
      this.url = 'ws://localhost:8080/ws';
    }
  }

  get clientId(): string | null {
    return this._clientId;
  }

  get roomCode(): string | null {
    return this._roomCode;
  }

  get status(): ConnectionStatus {
    return this._status;
  }

  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  connect(): void {
    this.shouldReconnect = true;
    this.clearReconnectTimer();

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.setStatus(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    try {
      const socket = new WebSocket(this.url);
      this.ws = socket;

      socket.addEventListener('open', () => {
        if (this.ws !== socket) return;
        this.reconnectAttempts = 0;
        this.setStatus('connected');
        this.flushQueue();
      });

      socket.addEventListener('message', (event) => {
        if (this.ws !== socket) return;
        this.handleRawMessage(event.data);
      });

      socket.addEventListener('close', () => {
        if (this.ws !== socket) return;
        this.ws = null;
        if (this.shouldReconnect) {
          this.scheduleReconnect();
        } else {
          this._roomCode = null;
          this.setStatus('disconnected');
        }
      });

      socket.addEventListener('error', () => {
        // Close event drives reconnect logic.
      });
    } catch {
      this.ws = null;
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      } else {
        this.setStatus('disconnected');
      }
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    this.pendingLobbyQueue = [];
    this._roomCode = null;

    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.close(1000, 'Client disconnected');
      } catch {
        // Ignore close errors
      }
    }
    this.setStatus('disconnected');
  }

  onMessage(handler: MessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => {
      this.messageHandlers.delete(handler);
    };
  }

  onConnectionChange(handler: ConnectionChangeHandler): () => void {
    this.connectionHandlers.add(handler);
    handler(this.isConnected, this._status);
    return () => {
      this.connectionHandlers.delete(handler);
    };
  }

  authenticate(idToken: string): boolean {
    if (!idToken) return false;
    return this.send({ type: 'auth', idToken }, true);
  }

  deauthenticate(): boolean {
    return this.send({ type: 'deauth' }, false);
  }

  listRooms(): boolean {
    return this.send({ type: 'list_rooms' }, true);
  }

  createRoom(
    mode: Exclude<GameMode, 'solo'>,
    player: Partial<RoomPlayerState> & { name: string },
    equalizedGear?: boolean,
  ): boolean {
    return this.send({ type: 'create_room', mode, equalizedGear, player }, true);
  }

  joinRoom(code: string, player: Partial<RoomPlayerState> & { name: string }): boolean {
    return this.send({ type: 'join_room', code: code.trim().toUpperCase(), player }, true);
  }

  leaveRoom(): boolean {
    this._roomCode = null;
    return this.send({ type: 'leave_room' }, false);
  }

  setReady(ready: boolean): boolean {
    return this.send({ type: 'set_ready', ready }, false);
  }

  switchTeam(team: TeamId): boolean {
    return this.send({ type: 'switch_team', team }, false);
  }

  updateLoadout(loadout: LoadoutUpdatePayload): boolean {
    return this.send(
      {
        type: 'update_loadout',
        weaponId: loadout.weaponId,
        skinId: loadout.skinId,
        tagCardId: loadout.tagCardId,
        tagCardUrl: loadout.tagCardUrl,
        projectileStyle: loadout.projectileStyle,
      },
      false,
    );
  }

  addBot(): boolean {
    return this.send({ type: 'add_bot' }, false);
  }

  removeBot(botId?: string): boolean {
    return this.send({ type: 'remove_bot', botId }, false);
  }

  startMatch(): boolean {
    return this.send({ type: 'start_match' }, false);
  }

  sendPose(azimuth: number, elevation: number): boolean {
    return this.send({ type: 'pose', azimuth, elevation }, false);
  }

  sendFire(payload: FirePayload): boolean {
    return this.send(
      {
        type: 'fire',
        weaponId: payload.weaponId,
        azimuth: payload.azimuth,
        elevation: payload.elevation,
        damage: payload.damage,
        visionConfidence: payload.visionConfidence,
        targetId: payload.targetId,
        projectileStyle: payload.projectileStyle,
      },
      false,
    );
  }

  sendPowerUp(payload: PowerUpPayload): boolean {
    return this.send(
      {
        type: 'use_powerup',
        powerUpId: payload.powerUpId,
        azimuth: payload.azimuth,
        elevation: payload.elevation,
        distance: payload.distance,
      },
      false,
    );
  }

  sendChat(text: string): boolean {
    return this.send({ type: 'chat', text }, false);
  }

  private send(msg: ClientWsMessage, queueIfConnecting: boolean): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(msg));
        return true;
      } catch {
        return false;
      }
    }

    if (queueIfConnecting && this.shouldReconnect) {
      if (this.pendingLobbyQueue.length >= MAX_QUEUED_MESSAGES) {
        this.pendingLobbyQueue.shift();
      }
      this.pendingLobbyQueue.push(msg);
      if (!this.ws) {
        this.connect();
      }
      return true;
    }

    return false;
  }

  private flushQueue(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const items = this.pendingLobbyQueue;
    this.pendingLobbyQueue = [];
    for (const msg of items) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        break;
      }
    }
  }

  private handleRawMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let parsed: ServerWsMessage;
    try {
      parsed = JSON.parse(raw) as ServerWsMessage;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
      return;
    }

    switch (parsed.type) {
      case 'welcome':
        this._clientId = parsed.clientId;
        break;
      case 'room_state':
      case 'match_started':
      case 'match_ended':
        this._roomCode = parsed.room.code;
        break;
      case 'left_room':
        this._roomCode = null;
        break;
      default:
        break;
    }

    for (const handler of this.messageHandlers) {
      handler(parsed);
    }
  }

  private setStatus(next: ConnectionStatus): void {
    this._status = next;
    const connected = next === 'connected';
    for (const handler of this.connectionHandlers) {
      handler(connected, next);
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.setStatus('reconnecting');
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldReconnect) {
        this.connect();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

export const multiplayerClient = new MultiplayerClient();
