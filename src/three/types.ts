export type LiveryId = 'storm-slate' | 'arctic-freight' | 'night-ops' | 'rescue-amber';

export type CameraPresetId = 'chase' | 'nose' | 'wing' | 'ramp' | 'top';

export interface LiverySpec {
  id: LiveryId;
  label: string;
  swatch: string;
  hullColor: number;
  bellyColor: number;
  wingColor: number;
  accentColor: number;
  tailStripeColor: number;
  roughness: number;
  metalness: number;
}

export const LIVERY_SPECS: Record<LiveryId, LiverySpec> = {
  'storm-slate': {
    id: 'storm-slate',
    label: 'Storm Slate',
    swatch: '#475569',
    hullColor: 0x3b4758,
    bellyColor: 0x262f3d,
    wingColor: 0x333e4d,
    accentColor: 0xd97706,
    tailStripeColor: 0xe2e8f0,
    roughness: 0.26,
    metalness: 0.15,
  },
  'arctic-freight': {
    id: 'arctic-freight',
    label: 'Arctic Freight',
    swatch: '#cbd5e1',
    hullColor: 0xbac4d0,
    bellyColor: 0x64748b,
    wingColor: 0x9aa6b5,
    accentColor: 0xc2410c,
    tailStripeColor: 0x1e293b,
    roughness: 0.24,
    metalness: 0.15,
  },
  'night-ops': {
    id: 'night-ops',
    label: 'Night Ops',
    swatch: '#1e293b',
    hullColor: 0x1e2530,
    bellyColor: 0x12171f,
    wingColor: 0x1a202a,
    accentColor: 0x64748b,
    tailStripeColor: 0x475569,
    roughness: 0.30,
    metalness: 0.18,
  },
  'rescue-amber': {
    id: 'rescue-amber',
    label: 'Rescue Amber',
    swatch: '#d97706',
    hullColor: 0x2f3b4a,
    bellyColor: 0x1e2631,
    wingColor: 0x323d4c,
    accentColor: 0xea580c,
    tailStripeColor: 0xf59e0b,
    roughness: 0.26,
    metalness: 0.15,
  },
};

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
  chase: {
    id: 'chase',
    label: '3/4 Chase',
    position: [15.5, 5.8, 16.5],
    target: [0, 0.6, 0.4],
  },
  nose: {
    id: 'nose',
    label: 'Nose',
    position: [5.4, 2.2, 16.0],
    target: [0, 0.8, 2.5],
  },
  wing: {
    id: 'wing',
    label: 'Port Wing',
    position: [-16.8, 3.8, 4.2],
    target: [-2.0, 1.0, 0.5],
  },
  ramp: {
    id: 'ramp',
    label: 'Cargo Ramp',
    position: [6.8, 1.8, -15.8],
    target: [0, 0.3, -4.5],
  },
  top: {
    id: 'top',
    label: 'Overhead',
    position: [0.1, 22.0, -3.5],
    target: [0, 0.5, 0],
  },
};

export const SHIP_CAMERA_PRESET = {
  position: [21.2, 6.0, 22.8] as [number, number, number],
  target: [0, 1.85, -0.4] as [number, number, number],
};

export interface AircraftSceneState {
  livery: LiveryId;
  gearDown: boolean;
  rampOpen: boolean;
  landingLights: boolean;
  enginePower: number;
}
