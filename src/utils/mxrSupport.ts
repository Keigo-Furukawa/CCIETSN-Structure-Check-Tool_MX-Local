// SPDX-License-Identifier: Apache-2.0
export const MXR_LOCAL_STATION_MIN_FIRMWARE = 8;

export function isMXR(modelName?: string): boolean {
  return modelName?.startsWith('MXR') ?? false;
}

export function supportsMXRLocalStation(firmwareVersion?: number | string | null): boolean {
  // 未設定は既存のF/W判定と同様に扱う。
  if (firmwareVersion == null || firmwareVersion === '') return true;
  const version = Number(firmwareVersion);
  return Number.isInteger(version) && version >= MXR_LOCAL_STATION_MIN_FIRMWARE;
}
