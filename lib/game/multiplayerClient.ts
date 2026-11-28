import { io, type Socket } from 'socket.io-client';
import type {
  GameMode,
  PlayerNetState,
  RoomStatePayload,
  VehicleId,
  WeatherType,
} from './types';

export interface MultiplayerCallbacks {
  onConnectionChange: (connected: boolean) => void;
  onRoomUpdated: (room: RoomStatePayload | null) => void;
  onRemoteState: (state: PlayerNetState) => void;
  onRemoteLeft: (playerId: string) => void;
  onCollisionImpulse: (impulseX: number, impulseZ: number) => void;
}

export class MultiplayerClient {
  private socket: Socket | null = null;
  private callbacks: MultiplayerCallbacks;
  public currentRoom: RoomStatePayload | null = null;
  public localId: string | null = null;

  constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
  }

  public connect(): void {
    if (this.socket) return;
    const socket = io({
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1200,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.localId = socket.id ?? null;
      this.callbacks.onConnectionChange(true);
    });

    socket.on('disconnect', () => {
      this.callbacks.onConnectionChange(false);
    });

    socket.on('room:updated', (room: RoomStatePayload) => {
      this.currentRoom = room;
      this.callbacks.onRoomUpdated(room);
    });

    socket.on('player:state', (state: PlayerNetState) => {
      if (state.id === this.localId) return;
      this.callbacks.onRemoteState(state);
    });

    socket.on('player:left', ({ id }: { id: string }) => {
      this.callbacks.onRemoteLeft(id);
    });

    socket.on('player:collision', ({ impulseX, impulseZ }: { impulseX: number; impulseZ: number }) => {
      this.callbacks.onCollisionImpulse(impulseX, impulseZ);
    });
  }

  public createRoom(params: {
    username: string;
    vehicleId: VehicleId;
    mode: GameMode;
    timeOfDay: number;
    weather: WeatherType;
  }): Promise<{ ok: boolean; room?: RoomStatePayload; error?: string }> {
    this.connect();
    return new Promise((resolve) => {
      if (!this.socket) {
        resolve({ ok: false, error: 'Unable to initialize multiplayer connection.' });
        return;
      }
      const timeout = window.setTimeout(() => {
        resolve({ ok: false, error: 'Server timed out while creating room.' });
      }, 6000);

      this.socket.emit('room:create', params, (res: { ok: boolean; room?: RoomStatePayload; error?: string }) => {
        window.clearTimeout(timeout);
        if (res?.ok && res.room) {
          this.currentRoom = res.room;
          this.callbacks.onRoomUpdated(res.room);
        }
        resolve(res || { ok: false, error: 'Failed to create room.' });
      });
    });
  }

  public joinRoom(params: {
    code: string;
    username: string;
    vehicleId: VehicleId;
  }): Promise<{ ok: boolean; room?: RoomStatePayload; error?: string }> {
    this.connect();
    return new Promise((resolve) => {
      if (!this.socket) {
        resolve({ ok: false, error: 'Unable to initialize multiplayer connection.' });
        return;
      }
      const timeout = window.setTimeout(() => {
        resolve({ ok: false, error: 'Server timed out while joining room.' });
      }, 6000);

      this.socket.emit(
        'room:join',
        params,
        (res: {
          ok: boolean;
          room?: RoomStatePayload;
          playersState?: PlayerNetState[];
          error?: string;
        }) => {
          window.clearTimeout(timeout);
          if (res?.ok && res.room) {
            this.currentRoom = res.room;
            this.callbacks.onRoomUpdated(res.room);
            if (Array.isArray(res.playersState)) {
              for (const ps of res.playersState) {
                if (ps.id !== this.localId) {
                  this.callbacks.onRemoteState(ps);
                }
              }
            }
          }
          resolve({ ok: Boolean(res?.ok), room: res?.room, error: res?.error });
        }
      );
    });
  }

  public leaveRoom(): void {
    if (this.socket && this.currentRoom) {
      this.socket.emit('room:leave');
    }
    this.currentRoom = null;
    this.callbacks.onRoomUpdated(null);
  }

  public syncVehicle(vehicleId: VehicleId): void {
    if (this.socket && this.currentRoom) {
      this.socket.emit('player:vehicle', { vehicleId });
    }
  }

  public syncEnvironment(payload: { timeOfDay?: number; weather?: WeatherType; mode?: GameMode }): void {
    if (this.socket && this.currentRoom) {
      this.socket.emit('room:environment', payload);
    }
  }

  public sendPlayerState(state: Omit<PlayerNetState, 'id' | 'username' | 'vehicleId' | 'timestamp'>): void {
    if (this.socket && this.currentRoom && this.socket.connected) {
      this.socket.emit('player:state', state);
    }
  }

  public sendCollision(targetId: string, impulseX: number, impulseZ: number): void {
    if (this.socket && this.currentRoom && this.socket.connected) {
      this.socket.emit('player:collision', { targetId, impulseX, impulseZ });
    }
  }

  public dispose(): void {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.currentRoom = null;
  }
}
