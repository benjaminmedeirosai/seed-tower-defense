export const MATCH_SPEEDS = [0.5, 1, 2, 4] as const;
export const SOLO_SPEEDS = [...MATCH_SPEEDS, 8, 16] as const;
export const BARN_HEALTH_OPTIONS = [100, 150, 200, 250, 300, 350, 400, 500, 1000] as const;

export interface MatchSettings {
  barnHealth: number;
  mapId: string;
  speed: (typeof MATCH_SPEEDS)[number];
}


export const DEFAULT_MATCH_SETTINGS: MatchSettings = { speed: 1, barnHealth: 200, mapId: "crossroads" };

export interface DeviceStats {
  width: number;
  height: number;
  screenWidth: number;
  screenHeight: number;
  pixelRatio: number;
  touch: boolean;
}

export function readDeviceStats(): DeviceStats {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    pixelRatio: window.devicePixelRatio,
    touch: navigator.maxTouchPoints > 0,
  };
}

export function isPhoneViewport(device?: DeviceStats): device is DeviceStats {
  return !!device && device.touch && Math.min(device.width, device.height) <= 600;
}
