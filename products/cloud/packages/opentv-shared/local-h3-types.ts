export type LocalH3EngineKind = 'freevideo' | 'comfyui' | 'sglang' | 'tela' | 'h3c' | 'h3-ncnn' | 'cloud-fallback';

export type LocalH3RecommendationCode =
  | 'nvidia_tela_running'
  | 'nvidia_comfyui_running'
  | 'nvidia_sglang_running'
  | 'nvidia_freevideo_running'
  | 'nvidia_freevideo_recommended'
  | 'apple_tela_running'
  | 'apple_comfyui_running'
  | 'apple_sglang_running'
  | 'apple_freevideo_running'
  | 'apple_h3c_os_unsupported'
  | 'apple_h3c_ready'
  | 'apple_h3c_low_disk'
  | 'apple_h3c_recommended'
  | 'vulkan_h3ncnn_ready'
  | 'vulkan_h3ncnn_low_disk'
  | 'vulkan_h3ncnn_recommended'
  | 'running_service_detected'
  | 'hardware_below_threshold';

export interface LocalH3HardwareInfo {
  platform: 'darwin' | 'win32' | 'linux';
  arch: string;
  cpuModel?: string;
  totalRamGb: number;
  freeDiskGb: number;
  gpuVendor: 'nvidia' | 'apple' | 'amd' | 'intel' | 'unknown';
  gpuName?: string;
  vramGb?: number;
  appleSilicon: boolean;
  computeCapability?: string;
}

export interface LocalH3ServiceInfo {
  engine: Exclude<LocalH3EngineKind, 'cloud-fallback'>;
  running: boolean;
  installed: boolean;
  weightsReady?: boolean;
  cachedGb?: number;
  lowDisk?: boolean;
  endpoint?: string;
  binaryPath?: string;
  detail?: string;
}

export interface LocalH3DoctorReport {
  checkedAt: string;
  hardware: LocalH3HardwareInfo;
  services: LocalH3ServiceInfo[];
  recommendedEngine: LocalH3EngineKind;
  recommendationCode?: LocalH3RecommendationCode;
  canRunLocally: boolean;
  summary: string;
  setupCommand: string;
  startCommand: string;
  cnSetupCommand: string;
  activeEndpoint?: string;
  activeEngine?: Exclude<LocalH3EngineKind, 'cloud-fallback'>;
}
