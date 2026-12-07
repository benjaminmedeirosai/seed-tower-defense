export const MATCH_SPEEDS = [0.5, 1, 2, 4] as const;
export const SOLO_SPEEDS = [...MATCH_SPEEDS, 8, 16] as const;
export const TIMEOUT_COUNTS = [0, 1, 2, 3, 4, 5] as const;

export interface MatchSettings {
  speed: (typeof MATCH_SPEEDS)[number];
  timeouts: (typeof TIMEOUT_COUNTS)[number];
}

export const DEFAULT_MATCH_SETTINGS: MatchSettings = { speed: 1, timeouts: 2 };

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
