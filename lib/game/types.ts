export type VehicleId = 'pickup' | 'suv' | 'crawler' | 'baja' | 'rally';

export type GameMode = 'free_roam' | 'trail_challenge' | 'hill_climb' | 'recovery';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type CameraMode = 'chase' | 'hood' | 'interior' | 'freelook';

export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra';

export type WeatherType = 'clear' | 'overcast' | 'rain';

export type TransmissionMode = 'auto' | 'manual';

export type BiomeType = 'mountain' | 'forest' | 'desert' | 'swamp';

export type SurfaceMaterial = 'dirt' | 'mud' | 'rock' | 'grass' | 'sand' | 'water' | 'wood';

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  shortName: string;
  subtitle: string;
  category: string;
  paintColor: number;
  paintHex: string;
  accentColor: number;
  massKg: number;
  maxTorqueNm: number;
  topSpeedKmh: number;
  boostMultiplier: number;
  downforceCoeff: number;
  maxRpm: number;
  idleRpm: number;
  gearRatios: number[];
  reverseRatio: number;
  finalDrive: number;
  lowRangeMultiplier: number;
  maxSteerRad: number;
  wheelRadius: number;
  wheelWidth: number;
  trackWidth: number;
  wheelbase: number;
  cgHeight: number;
  suspensionRestLength: number;
  suspensionMaxTravel: number;
  springStiffness: number;
  damperCompression: number;
  damperRebound: number;
  antiRollStiffness: number;
  tireGripMultiplier: number;
  mudClearance: number;
  fuelCapacityL: number;
  // Display ratings 1-100
  stats: {
    torque: number;
    suspension: number;
    mudGrip: number;
    topSpeed: number;
  };
}

export interface WheelRuntimeState {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  localX: number;
  localZ: number;
  isFront: boolean;
  compression: number; // 0 (extended) to 1 (bottomed)
  suspensionLength: number;
  grounded: boolean;
  spinAngle: number;
  angularVel: number;
  steerAngle: number;
  slipRatio: number;
  surface: SurfaceMaterial;
  worldX: number;
  worldY: number;
  worldZ: number;
  sinkDepth: number;
}

export interface VehiclePhysicsState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  // Quaternion xyzw
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  // Angular velocity (world)
  wx: number;
  wy: number;
  wz: number;
  // Drivetrain & controls
  speedKmh: number;
  topSpeedRecordKmh: number;
  forwardSpeedMs: number;
  rpm: number;
  gear: number; // -1 = R, 0 = N, 1..6 = forward
  throttle: number;
  brake: number;
  steerInput: number;
  handbrake: boolean;
  boostActive: boolean;
  boostChargePct: number; // 0..100
  awd: boolean;
  lowRange: boolean;
  diffLock: boolean;
  headlights: boolean;
  brakingLights: boolean;
  fuelPct: number;
  conditionPct: number;
  chassisDamage: number;
  suspensionDamage: number;
  engineDamage: number;
  flippedTimer: number;
  isFlipped: boolean;
  inWaterDepth: number;
  dominantSurface: SurfaceMaterial;
  biome: BiomeType;
  wheels: WheelRuntimeState[];
  // Winch state
  winchActive: boolean;
  winchTargetX: number;
  winchTargetY: number;
  winchTargetZ: number;
  winchTargetType: 'anchor' | 'recovery' | 'none';
  winchLength: number;
  // Transient impulse feedback
  lastImpactMagnitude: number;
}

export interface DriverInputs {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 left, +1 right
  handbrake: boolean;
  boost: boolean;
  winchPull: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
}

export interface GameSettings {
  quality: GraphicsQuality;
  fov: number;
  transmission: TransmissionMode;
  muted: boolean;
  timeOfDay: number; // 0..24 hours
  dayNightCycle: boolean;
  weather: WeatherType;
}

export interface ModeProgress {
  mode: GameMode;
  elapsedSec: number;
  penalties: number;
  checkpointIndex: number;
  totalCheckpoints: number;
  altitudeM: number;
  targetAltitudeM: number;
  recoveryAttached: boolean;
  recoveryDistanceM: number;
  completed: boolean;
  bestTimeSec: number | null;
}

export interface HudTelemetry {
  speedKmh: number;
  topSpeedRecordKmh: number;
  vehicleTopSpeedKmh: number;
  rpm: number;
  maxRpm: number;
  gear: number;
  awd: boolean;
  lowRange: boolean;
  diffLock: boolean;
  headlights: boolean;
  handbrake: boolean;
  boostActive: boolean;
  boostChargePct: number;
  wheelCompressions: [number, number, number, number];
  winchActive: boolean;
  winchAvailable: boolean;
  winchLabel: string;
  fuelPct: number;
  conditionPct: number;
  biome: BiomeType;
  surface: SurfaceMaterial;
  cameraMode: CameraMode;
  timeOfDay: number;
  rapierReady: boolean;
  isFlipped: boolean;
  x: number;
  y: number;
  z: number;
  headingRad: number;
  modeProgress: ModeProgress;
  nextWaypoint: { x: number; z: number; label: string } | null;
  remotePlayers: RemotePlayerMinimap[];
}

export interface RemotePlayerMinimap {
  id: string;
  username: string;
  vehicleId: VehicleId;
  x: number;
  z: number;
  headingRad: number;
}

export interface PlayerNetState {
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
  timestamp: number;
}

export interface RoomPlayerSummary {
  id: string;
  username: string;
  vehicleId: VehicleId;
  isHost: boolean;
}

export interface RoomStatePayload {
  code: string;
  hostId: string;
  mode: GameMode;
  timeOfDay: number;
  weather: WeatherType;
  players: RoomPlayerSummary[];
}

export interface RunSummary {
  mode: GameMode;
  vehicleName: string;
  elapsedSec: number;
  penalties: number;
  conditionPct: number;
  bestTimeSec: number | null;
  outcomeTitle: string;
}
