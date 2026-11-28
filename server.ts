import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import { Server as SocketIOServer } from 'socket.io';
import { WORLD_HALF_SIZE } from './lib/game/terrain';

const production = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
if (production) Object.assign(process.env, { NODE_ENV: 'production' });
const dev = !production;
const hostname = '0.0.0.0';
const port = parseInt(process.env.PORT || '3000', 10);

type VehicleId = 'pickup' | 'suv' | 'crawler' | 'baja' | 'rally';
type GameMode = 'free_roam' | 'trail_challenge' | 'hill_climb' | 'recovery';
type WeatherType = 'clear' | 'overcast' | 'rain';

interface RoomPlayer {
  id: string;
  username: string;
  vehicleId: VehicleId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  steerAngle: number;
  wheelSpin: number;
  wheelCompressions: [number, number, number, number];
  headlights: boolean;
  brakingLights: boolean;
  speedKmh: number;
  winchActive: boolean;
  winchTarget: [number, number, number] | null;
  lastUpdateMs: number;
}

interface GameRoom {
  code: string;
  hostId: string;
  mode: GameMode;
  timeOfDay: number;
  weather: WeatherType;
  players: Map<string, RoomPlayer>;
  createdAt: number;
}

const VALID_VEHICLES: Set<string> = new Set(['pickup', 'suv', 'crawler', 'baja', 'rally']);
const VALID_MODES: Set<string> = new Set(['free_roam', 'trail_challenge', 'hill_climb', 'recovery']);
const VALID_WEATHERS: Set<string> = new Set(['clear', 'overcast', 'rain']);
const MAX_PLAYERS_PER_ROOM = 4;

const rooms = new Map<string, GameRoom>();
const socketToRoom = new Map<string, string>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return 'Driver';
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 18);
  return cleaned.length > 0 ? cleaned : 'Driver';
}

function serializeRoom(room: GameRoom) {
  return {
    code: room.code,
    hostId: room.hostId,
    mode: room.mode,
    timeOfDay: room.timeOfDay,
    weather: room.weather,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      username: p.username,
      vehicleId: p.vehicleId,
      isHost: p.id === room.hostId,
    })),
  };
}

function createDefaultPlayer(id: string, username: string, vehicleId: VehicleId, slotIndex: number): RoomPlayer {
  // Stagger multiplayer spawn slots side by side on basecamp pad so vehicles never overlap
  const offsetX = (slotIndex - 1.5) * 4.4;
  return {
    id,
    username,
    vehicleId,
    x: offsetX,
    y: 2.6,
    z: 6,
    vx: 0,
    vy: 0,
    vz: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    steerAngle: 0,
    wheelSpin: 0,
    wheelCompressions: [0.35, 0.35, 0.35, 0.35],
    headlights: false,
    brakingLights: false,
    speedKmh: 0,
    winchActive: false,
    winchTarget: null,
    lastUpdateMs: Date.now(),
  };
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(min, Math.min(max, v));
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const httpServer = createServer((req, res) => {
    const parsedUrl = parse(req.url || '/', true);
    handle(req, res, parsedUrl);
  });

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: { origin: '*' },
    transports: ['websocket', 'polling'],
  });

  // Authoritative server room cleanup & shared time-of-day tick
  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      if (room.players.size === 0 && now - room.createdAt > 15000) {
        rooms.delete(code);
        continue;
      }
      // Slowly advance shared sun time (~1 game hour per 90s)
      room.timeOfDay = (room.timeOfDay + 0.011) % 24;
    }
  }, 1000);

  io.on('connection', (socket) => {
    const leaveCurrentRoom = () => {
      const prevCode = socketToRoom.get(socket.id);
      if (!prevCode) return;
      socketToRoom.delete(socket.id);
      socket.leave(prevCode);
      const room = rooms.get(prevCode);
      if (!room) return;
      room.players.delete(socket.id);
      if (room.players.size === 0) {
        rooms.delete(prevCode);
      } else {
        if (room.hostId === socket.id) {
          const nextHost = room.players.keys().next().value;
          if (nextHost) room.hostId = nextHost;
        }
        io.to(prevCode).emit('room:updated', serializeRoom(room));
        io.to(prevCode).emit('player:left', { id: socket.id });
      }
    };

    socket.on(
      'room:create',
      (
        payload: { username?: string; vehicleId?: string; mode?: string; timeOfDay?: number; weather?: string },
        cb?: (res: { ok: boolean; room?: ReturnType<typeof serializeRoom>; error?: string }) => void
      ) => {
        leaveCurrentRoom();
        const username = sanitizeUsername(payload?.username);
        const vehicleId: VehicleId = VALID_VEHICLES.has(String(payload?.vehicleId))
          ? (payload.vehicleId as VehicleId)
          : 'pickup';
        const mode: GameMode = VALID_MODES.has(String(payload?.mode))
          ? (payload.mode as GameMode)
          : 'free_roam';
        const weather: WeatherType = VALID_WEATHERS.has(String(payload?.weather))
          ? (payload.weather as WeatherType)
          : 'clear';
        const timeOfDay = clamp(typeof payload?.timeOfDay === 'number' ? payload.timeOfDay : 15.5, 0, 24);

        const code = generateRoomCode();
        const player = createDefaultPlayer(socket.id, username, vehicleId, 0);
        const room: GameRoom = {
          code,
          hostId: socket.id,
          mode,
          timeOfDay,
          weather,
          players: new Map([[socket.id, player]]),
          createdAt: Date.now(),
        };

        rooms.set(code, room);
        socketToRoom.set(socket.id, code);
        socket.join(code);

        const serialized = serializeRoom(room);
        cb?.({ ok: true, room: serialized });
        socket.emit('room:updated', serialized);
      }
    );

    socket.on(
      'room:join',
      (
        payload: { code?: string; username?: string; vehicleId?: string },
        cb?: (res: {
          ok: boolean;
          room?: ReturnType<typeof serializeRoom>;
          playersState?: RoomPlayer[];
          error?: string;
        }) => void
      ) => {
        const rawCode = typeof payload?.code === 'string' ? payload.code.trim().toUpperCase() : '';
        if (!rawCode) {
          cb?.({ ok: false, error: 'Enter a valid 5-character room code.' });
          return;
        }
        const room = rooms.get(rawCode);
        if (!room) {
          cb?.({ ok: false, error: `Room "${rawCode}" was not found.` });
          return;
        }
        if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
          cb?.({ ok: false, error: `Room "${rawCode}" is full (max ${MAX_PLAYERS_PER_ROOM} drivers).` });
          return;
        }

        leaveCurrentRoom();
        const username = sanitizeUsername(payload?.username);
        const vehicleId: VehicleId = VALID_VEHICLES.has(String(payload?.vehicleId))
          ? (payload.vehicleId as VehicleId)
          : 'suv';

        const player = createDefaultPlayer(socket.id, username, vehicleId, room.players.size);
        room.players.set(socket.id, player);
        socketToRoom.set(socket.id, rawCode);
        socket.join(rawCode);

        const serialized = serializeRoom(room);
        const snapshot = Array.from(room.players.values());
        cb?.({ ok: true, room: serialized, playersState: snapshot });
        io.to(rawCode).emit('room:updated', serialized);
      }
    );

    socket.on('room:leave', () => {
      leaveCurrentRoom();
    });

    socket.on('player:vehicle', (payload: { vehicleId?: string }) => {
      const code = socketToRoom.get(socket.id);
      if (!code) return;
      const room = rooms.get(code);
      if (!room) return;
      const player = room.players.get(socket.id);
      if (!player) return;
      if (VALID_VEHICLES.has(String(payload?.vehicleId))) {
        player.vehicleId = payload.vehicleId as VehicleId;
        io.to(code).emit('room:updated', serializeRoom(room));
      }
    });

    socket.on('room:environment', (payload: { timeOfDay?: number; weather?: string; mode?: string }) => {
      const code = socketToRoom.get(socket.id);
      if (!code) return;
      const room = rooms.get(code);
      if (!room) return;
      if (typeof payload?.timeOfDay === 'number') {
        room.timeOfDay = clamp(payload.timeOfDay, 0, 24);
      }
      if (VALID_WEATHERS.has(String(payload?.weather))) {
        room.weather = payload.weather as WeatherType;
      }
      if (room.hostId === socket.id && VALID_MODES.has(String(payload?.mode))) {
        room.mode = payload.mode as GameMode;
      }
      io.to(code).emit('room:updated', serializeRoom(room));
    });

    // Authoritative vehicle state sync with server bounds validation
    socket.on('player:state', (raw: Partial<RoomPlayer>) => {
      const code = socketToRoom.get(socket.id);
      if (!code) return;
      const room = rooms.get(code);
      if (!room) return;
      const player = room.players.get(socket.id);
      if (!player) return;

      const now = Date.now();
      const dtSec = Math.max(0.016, (now - player.lastUpdateMs) / 1000);
      const nextX = clamp(Number(raw.x), -WORLD_HALF_SIZE, WORLD_HALF_SIZE);
      const nextY = clamp(Number(raw.y), -10, 110);
      const nextZ = clamp(Number(raw.z), -WORLD_HALF_SIZE, WORLD_HALF_SIZE);

      // Server anti-teleport sanity validation (allow large jump on vehicle recover/mode switch)
      const moved = Math.hypot(nextX - player.x, nextZ - player.z);
      const maxReasonable = Math.max(55, dtSec * 96);
      if (moved <= maxReasonable || moved > 95) {
        player.x = nextX;
        player.y = nextY;
        player.z = nextZ;
      }

      player.vx = clamp(Number(raw.vx), -90, 90);
      player.vy = clamp(Number(raw.vy), -60, 60);
      player.vz = clamp(Number(raw.vz), -90, 90);
      player.qx = clamp(Number(raw.qx), -1, 1);
      player.qy = clamp(Number(raw.qy), -1, 1);
      player.qz = clamp(Number(raw.qz), -1, 1);
      player.qw = clamp(Number(raw.qw), -1, 1);
      player.steerAngle = clamp(Number(raw.steerAngle), -0.9, 0.9);
      player.wheelSpin = Number.isFinite(Number(raw.wheelSpin)) ? Number(raw.wheelSpin) : 0;
      if (Array.isArray(raw.wheelCompressions) && raw.wheelCompressions.length === 4) {
        player.wheelCompressions = [
          clamp(Number(raw.wheelCompressions[0]), 0, 1),
          clamp(Number(raw.wheelCompressions[1]), 0, 1),
          clamp(Number(raw.wheelCompressions[2]), 0, 1),
          clamp(Number(raw.wheelCompressions[3]), 0, 1),
        ];
      }
      player.headlights = Boolean(raw.headlights);
      player.brakingLights = Boolean(raw.brakingLights);
      player.speedKmh = clamp(Number(raw.speedKmh), 0, 320);
      player.winchActive = Boolean(raw.winchActive);
      player.winchTarget =
        Array.isArray(raw.winchTarget) && raw.winchTarget.length === 3
          ? [
              clamp(Number(raw.winchTarget[0]), -WORLD_HALF_SIZE, WORLD_HALF_SIZE),
              clamp(Number(raw.winchTarget[1]), -10, 110),
              clamp(Number(raw.winchTarget[2]), -WORLD_HALF_SIZE, WORLD_HALF_SIZE),
            ]
          : null;
      player.lastUpdateMs = now;

      // Broadcast validated state delta to peers in the same room
      socket.to(code).emit('player:state', {
        id: player.id,
        username: player.username,
        vehicleId: player.vehicleId,
        x: player.x,
        y: player.y,
        z: player.z,
        vx: player.vx,
        vy: player.vy,
        vz: player.vz,
        qx: player.qx,
        qy: player.qy,
        qz: player.qz,
        qw: player.qw,
        steerAngle: player.steerAngle,
        wheelSpin: player.wheelSpin,
        wheelCompressions: player.wheelCompressions,
        headlights: player.headlights,
        brakingLights: player.brakingLights,
        speedKmh: player.speedKmh,
        winchActive: player.winchActive,
        winchTarget: player.winchTarget,
        timestamp: now,
      });
    });

    // Collision impulse relay between room vehicles
    socket.on(
      'player:collision',
      (payload: { targetId?: string; impulseX?: number; impulseZ?: number }) => {
        const code = socketToRoom.get(socket.id);
        if (!code || typeof payload?.targetId !== 'string') return;
        const room = rooms.get(code);
        if (!room || !room.players.has(payload.targetId)) return;
        io.to(payload.targetId).emit('player:collision', {
          fromId: socket.id,
          impulseX: clamp(Number(payload.impulseX), -12, 12),
          impulseZ: clamp(Number(payload.impulseZ), -12, 12),
        });
      }
    );

    socket.on('disconnect', () => {
      leaveCurrentRoom();
    });
  });

  httpServer.listen(port, hostname, () => {
    console.log(`> Ridgeline 4x4 server ready on http://${hostname}:${port}`);
  });
});
