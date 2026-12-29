import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';
import type {
  LocalH3DoctorReport,
  LocalH3HardwareInfo,
  LocalH3RecommendationCode,
} from '../../../../../packages/opentv-shared/types.ts';
import type { CoreLocale } from './locale.ts';

export type LocalH3Locale = 'zh-CN' | 'en-US';

export interface LocalH3SpecRow {
  key: string;
  label: string;
  minimum: string;
  recommended?: string;
}

export interface LocalH3PlatformRequirement {
  platform: 'darwin' | 'win32' | 'linux';
  tabLabel: string;
  engine: string;
  rows: LocalH3SpecRow[];
  note?: string;
}

export interface LocalH3SystemRequirementsCopy {
  title: string;
  currentBadge: string;
  expandLabel: string;
  collapseLabel: string;
  columns: {
    item: string;
    minimum: string;
    recommended: string;
  };
  platforms: LocalH3PlatformRequirement[];
  cloudNote: string;
}

const LOCAL_H3_SYSTEM_REQUIREMENTS: Record<CoreLocale, LocalH3SystemRequirementsCopy> = {
  'zh-CN': {
    title: '系统配置要求',
    currentBadge: '当前',
    expandLabel: '展开',
    collapseLabel: '收起',
    columns: {
      item: '配置项',
      minimum: '最低（可运行）',
      recommended: '推荐（流畅）',
    },
    platforms: [
      {
        platform: 'darwin',
        tabLabel: 'macOS',
        engine: '内置 Metal h3.c',
        rows: [
          { key: 'chip', label: '芯片', minimum: 'Apple Silicon（M 系列）', recommended: 'M3 / M4 / M5 Max' },
          { key: 'memory', label: '统一内存', minimum: '24 GB（SSD 流式加载）', recommended: '64 GB+（峰值 ~33–40 GB）' },
          { key: 'os', label: '系统版本', minimum: 'macOS 15+', recommended: 'macOS 15+' },
          { key: 'storage', label: '存储空间', minimum: '≥ 140 GB NVMe SSD（FL2VA 约 135 GB，支持外接 SSD）' },
          { key: 'engine', label: '推理引擎', minimum: '内置原生 Metal h3.c（无需安装外部客户端）' },
        ],
      },
      {
        platform: 'win32',
        tabLabel: 'Windows',
        engine: 'h3-ncnn-vulkan / FreeVideo / ComfyUI',
        rows: [
          { key: 'gpu', label: '显卡', minimum: '支持 Vulkan 的独显（NVIDIA / AMD / Intel Arc）', recommended: 'NVIDIA RTX 4090 / 5090 或 RX 9060 XT+' },
          { key: 'vram', label: '显存', minimum: '6 GB VRAM（h3-ncnn-vulkan 非量化 BF16）', recommended: '16–32 GB VRAM' },
          { key: 'ram', label: '系统内存', minimum: '4 GB RAM（磁盘流式加载）', recommended: '32–64 GB+ RAM' },
          { key: 'storage', label: '存储空间', minimum: '≥ 50 GB SSD（量化包）/ ≥ 140 GB（BF16）', recommended: '≥ 140 GB NVMe SSD（含流式临时空间）' },
          { key: 'engine', label: '推理引擎', minimum: 'h3-ncnn-vulkan（免 Python/CUDA）、FreeVideo 或 ComfyUI' },
        ],
      },
      {
        platform: 'linux',
        tabLabel: 'Linux / 远程',
        engine: 'h3-ncnn-vulkan / ComfyUI / SGLang',
        rows: [
          { key: 'gpu', label: '显卡', minimum: '支持 Vulkan 的 GPU（NVIDIA / AMD / Intel Arc）', recommended: '高显存单卡 / 多卡 GPU' },
          { key: 'vram', label: '显存', minimum: '6 GB VRAM（h3-ncnn-vulkan 非量化 BF16）', recommended: '24–80 GB（BF16 全精度需 2×80 GB）' },
          { key: 'ram', label: '系统内存', minimum: '4 GB RAM（磁盘流式加载）', recommended: '64–128 GB+ RAM' },
          { key: 'storage', label: '存储空间', minimum: '≥ 50 GB SSD（量化包）/ ≥ 140 GB（BF16）', recommended: '≥ 140 GB NVMe SSD' },
          { key: 'engine', label: '推理引擎', minimum: 'h3-ncnn-vulkan（Vulkan）、ComfyUI（8188）或 SGLang（30000 / 8000）' },
        ],
      },
    ],
    cloudNote:
      '低配独显（最低 4 GB 内存 + 6 GB 显存，NVIDIA / AMD / Intel Vulkan）可使用 h3-ncnn-vulkan 跑原版非量化 MiniMax H3；无独显或磁盘不足可直接使用云端 minimax/h3-developer（约 $0.015/s）。',
  },
  'en-US': {
    title: 'System Requirements',
    currentBadge: 'Current',
    expandLabel: 'Show',
    collapseLabel: 'Hide',
    columns: {
      item: 'Component',
      minimum: 'Minimum',
      recommended: 'Recommended',
    },
    platforms: [
      {
        platform: 'darwin',
        tabLabel: 'macOS',
        engine: 'Bundled Metal h3.c',
        rows: [
          { key: 'chip', label: 'Chip', minimum: 'Apple Silicon (M-series)', recommended: 'M3 / M4 / M5 Max' },
          { key: 'memory', label: 'Unified RAM', minimum: '24 GB (SSD streaming)', recommended: '64 GB+ (~33–40 GB peak)' },
          { key: 'os', label: 'OS', minimum: 'macOS 15+', recommended: 'macOS 15+' },
          { key: 'storage', label: 'Storage', minimum: '≥ 140 GB NVMe SSD (FL2VA ~135 GB, external SSD supported)' },
          { key: 'engine', label: 'Engine', minimum: 'Bundled native Metal h3.c (no external app needed)' },
        ],
      },
      {
        platform: 'win32',
        tabLabel: 'Windows',
        engine: 'h3-ncnn-vulkan / FreeVideo / ComfyUI',
        rows: [
          { key: 'gpu', label: 'GPU', minimum: 'Vulkan GPU (NVIDIA / AMD / Intel Arc)', recommended: 'NVIDIA RTX 4090 / 5090 or RX 9060 XT+' },
          { key: 'vram', label: 'VRAM', minimum: '6 GB VRAM (unquantized BF16 via h3-ncnn-vulkan)', recommended: '16–32 GB VRAM' },
          { key: 'ram', label: 'System RAM', minimum: '4 GB RAM (disk weight streaming)', recommended: '32–64 GB+ RAM' },
          { key: 'storage', label: 'Storage', minimum: '≥ 50 GB SSD (quantized) / ≥ 140 GB (BF16)', recommended: '≥ 140 GB NVMe SSD' },
          { key: 'engine', label: 'Engine', minimum: 'h3-ncnn-vulkan (no Python/CUDA), FreeVideo, or ComfyUI' },
        ],
      },
      {
        platform: 'linux',
        tabLabel: 'Linux / Remote',
        engine: 'h3-ncnn-vulkan / ComfyUI / SGLang',
        rows: [
          { key: 'gpu', label: 'GPU', minimum: 'Vulkan GPU (NVIDIA / AMD / Intel Arc)', recommended: 'High-VRAM single or multi-GPU' },
          { key: 'vram', label: 'VRAM', minimum: '6 GB VRAM (unquantized BF16 via h3-ncnn-vulkan)', recommended: '24–80 GB (full BF16 needs 2×80 GB)' },
          { key: 'ram', label: 'System RAM', minimum: '4 GB RAM (disk weight streaming)', recommended: '64–128 GB+ RAM' },
          { key: 'storage', label: 'Storage', minimum: '≥ 50 GB SSD (quantized) / ≥ 140 GB (BF16)', recommended: '≥ 140 GB NVMe SSD' },
          { key: 'engine', label: 'Engine', minimum: 'h3-ncnn-vulkan (Vulkan), ComfyUI (8188), or SGLang (30000 / 8000)' },
        ],
      },
    ],
    cloudNote:
      'Low-VRAM Vulkan GPUs (from 4 GB RAM + 6 GB VRAM across NVIDIA/AMD/Intel) can run unquantized BF16 MiniMax H3 via h3-ncnn-vulkan; without a GPU or SSD space, use cloud minimax/h3-developer (~$0.015/s).',
  },
  'ja-JP': {
    title: 'システム要件',
    currentBadge: '現在',
    expandLabel: '表示',
    collapseLabel: '折りたたむ',
    columns: {
      item: '項目',
      minimum: '最小（動作可能）',
      recommended: '推奨（快適）',
    },
    platforms: [
      {
        platform: 'darwin',
        tabLabel: 'macOS',
        engine: '内蔵 Metal h3.c',
        rows: [
          { key: 'chip', label: 'チップ', minimum: 'Apple Silicon（M シリーズ）', recommended: 'M3 / M4 / M5 Max' },
          { key: 'memory', label: 'ユニファイドメモリ', minimum: '24 GB（SSD ストリーミング）', recommended: '64 GB+（ピーク約 33–40 GB）' },
          { key: 'os', label: 'OS', minimum: 'macOS 15+', recommended: 'macOS 15+' },
          { key: 'storage', label: 'ストレージ', minimum: '140 GB 以上の NVMe SSD（FL2VA 約 135 GB・外付け SSD 対応）' },
          { key: 'engine', label: 'エンジン', minimum: '内蔵ネイティブ Metal h3.c（外部アプリ不要）' },
        ],
      },
      {
        platform: 'win32',
        tabLabel: 'Windows',
        engine: 'h3-ncnn-vulkan / FreeVideo / ComfyUI',
        rows: [
          { key: 'gpu', label: 'GPU', minimum: 'Vulkan 対応 GPU（NVIDIA / AMD / Intel Arc）', recommended: 'NVIDIA RTX 4090 / 5090 または RX 9060 XT+' },
          { key: 'vram', label: 'VRAM', minimum: '6 GB VRAM（h3-ncnn-vulkan 非量子化 BF16）', recommended: '16–32 GB VRAM' },
          { key: 'ram', label: 'システムメモリ', minimum: '4 GB RAM（ディスクストリーミング）', recommended: '32–64 GB+ RAM' },
          { key: 'storage', label: 'ストレージ', minimum: '50 GB 以上 SSD（量子化）/ 140 GB 以上（BF16）', recommended: '140 GB 以上 NVMe SSD' },
          { key: 'engine', label: 'エンジン', minimum: 'h3-ncnn-vulkan（Python/CUDA 不要）、FreeVideo または ComfyUI' },
        ],
      },
      {
        platform: 'linux',
        tabLabel: 'Linux / リモート',
        engine: 'h3-ncnn-vulkan / ComfyUI / SGLang',
        rows: [
          { key: 'gpu', label: 'GPU', minimum: 'Vulkan 対応 GPU（NVIDIA / AMD / Intel Arc）', recommended: '大容量 VRAM GPU / マルチ GPU' },
          { key: 'vram', label: 'VRAM', minimum: '6 GB VRAM（h3-ncnn-vulkan 非量子化 BF16）', recommended: '24–80 GB（BF16 フル精度は 2×80 GB）' },
          { key: 'ram', label: 'システムメモリ', minimum: '4 GB RAM（ディスクストリーミング）', recommended: '64–128 GB+ RAM' },
          { key: 'storage', label: 'ストレージ', minimum: '50 GB 以上 SSD（量子化）/ 140 GB 以上（BF16）', recommended: '140 GB 以上 NVMe SSD' },
          { key: 'engine', label: 'エンジン', minimum: 'h3-ncnn-vulkan（Vulkan）、ComfyUI（8188）または SGLang（30000 / 8000）' },
        ],
      },
    ],
    cloudNote:
      '4 GB RAM + 6 GB VRAM 以上の Vulkan GPU（NVIDIA/AMD/Intel）なら h3-ncnn-vulkan で非量子化 MiniMax H3 をローカル実行可能。非対応環境ではクラウド版 minimax/h3-developer（約 $0.015/秒）を利用できます。',
  },
  'ko-KR': {
    title: '시스템 요구 사항',
    currentBadge: '현재',
    expandLabel: '펼치기',
    collapseLabel: '접기',
    columns: {
      item: '항목',
      minimum: '최소(실행 가능)',
      recommended: '권장(원활)',
    },
    platforms: [
      {
        platform: 'darwin',
        tabLabel: 'macOS',
        engine: '내장 Metal h3.c',
        rows: [
          { key: 'chip', label: '칩', minimum: 'Apple Silicon(M 시리즈)', recommended: 'M3 / M4 / M5 Max' },
          { key: 'memory', label: '통합 메모리', minimum: '24 GB(SSD 스트리밍)', recommended: '64 GB+(피크 약 33–40 GB)' },
          { key: 'os', label: 'OS', minimum: 'macOS 15+', recommended: 'macOS 15+' },
          { key: 'storage', label: '저장 공간', minimum: '140 GB 이상 NVMe SSD(FL2VA 약 135 GB, 외장 SSD 지원)' },
          { key: 'engine', label: '추론 엔진', minimum: '내장 네이티브 Metal h3.c(외부 앱 불필요)' },
        ],
      },
      {
        platform: 'win32',
        tabLabel: 'Windows',
        engine: 'h3-ncnn-vulkan / FreeVideo / ComfyUI',
        rows: [
          { key: 'gpu', label: 'GPU', minimum: 'Vulkan 지원 GPU(NVIDIA / AMD / Intel Arc)', recommended: 'NVIDIA RTX 4090 / 5090 또는 RX 9060 XT+' },
          { key: 'vram', label: 'VRAM', minimum: '6 GB VRAM(h3-ncnn-vulkan 비양자화 BF16)', recommended: '16–32 GB VRAM' },
          { key: 'ram', label: '시스템 메모리', minimum: '4 GB RAM(디스크 가중치 스트리밍)', recommended: '32–64 GB+ RAM' },
          { key: 'storage', label: '저장 공간', minimum: '50 GB 이상 SSD(양자화) / 140 GB 이상(BF16)', recommended: '140 GB 이상 NVMe SSD' },
          { key: 'engine', label: '추론 엔진', minimum: 'h3-ncnn-vulkan(Python/CUDA 불필요), FreeVideo 또는 ComfyUI' },
        ],
      },
      {
        platform: 'linux',
        tabLabel: 'Linux / 원격',
        engine: 'h3-ncnn-vulkan / ComfyUI / SGLang',
        rows: [
          { key: 'gpu', label: 'GPU', minimum: 'Vulkan 지원 GPU(NVIDIA / AMD / Intel Arc)', recommended: '대용량 VRAM GPU / 멀티 GPU' },
          { key: 'vram', label: 'VRAM', minimum: '6 GB VRAM(h3-ncnn-vulkan 비양자화 BF16)', recommended: '24–80 GB(BF16 전체 정밀도는 2×80 GB)' },
          { key: 'ram', label: '시스템 메모리', minimum: '4 GB RAM(디스크 가중치 스트리밍)', recommended: '64–128 GB+ RAM' },
          { key: 'storage', label: '저장 공간', minimum: '50 GB 이상 SSD(양자화) / 140 GB 이상(BF16)', recommended: '140 GB 이상 NVMe SSD' },
          { key: 'engine', label: '추론 엔진', minimum: 'h3-ncnn-vulkan(Vulkan), ComfyUI(8188) 또는 SGLang(30000 / 8000)' },
        ],
      },
    ],
    cloudNote:
      '4 GB RAM + 6 GB VRAM 이상 Vulkan GPU(NVIDIA/AMD/Intel)는 h3-ncnn-vulkan으로 비양자화 BF16 MiniMax H3를 로컬 실행할 수 있으며, 미지원 환경에서는 클라우드 minimax/h3-developer(약 $0.015/초)를 사용할 수 있습니다.',
  },
};

export function getLocalH3SystemRequirementsCopy(locale?: string): LocalH3SystemRequirementsCopy {
  if (locale && locale in LOCAL_H3_SYSTEM_REQUIREMENTS) {
    return LOCAL_H3_SYSTEM_REQUIREMENTS[locale as CoreLocale];
  }
  return LOCAL_H3_SYSTEM_REQUIREMENTS['en-US'];
}

const VALID_RECOMMENDATION_CODES = new Set<LocalH3RecommendationCode>([
  'nvidia_tela_running',
  'nvidia_comfyui_running',
  'nvidia_sglang_running',
  'nvidia_freevideo_running',
  'nvidia_freevideo_recommended',
  'apple_tela_running',
  'apple_comfyui_running',
  'apple_sglang_running',
  'apple_freevideo_running',
  'apple_h3c_os_unsupported',
  'apple_h3c_ready',
  'apple_h3c_low_disk',
  'apple_h3c_recommended',
  'vulkan_h3ncnn_ready',
  'vulkan_h3ncnn_low_disk',
  'vulkan_h3ncnn_recommended',
  'running_service_detected',
  'hardware_below_threshold',
]);

function formatNvidiaName(gpuName?: string): string {
  if (!gpuName) return 'NVIDIA GPU';
  return /^nvidia\b/i.test(gpuName) ? gpuName : `NVIDIA ${gpuName}`;
}

export function resolveLocalH3RecommendationCode(
  report: LocalH3DoctorReport,
): LocalH3RecommendationCode {
  if (report.recommendationCode && VALID_RECOMMENDATION_CODES.has(report.recommendationCode)) {
    return report.recommendationCode;
  }

  const hw = report.hardware;
  const byEngine = new Map(report.services.map((s) => [s.engine, s]));
  const runningHttp = byEngine.get('tela')?.running
    ? byEngine.get('tela')
    : byEngine.get('freevideo')?.running
      ? byEngine.get('freevideo')
      : byEngine.get('comfyui')?.running
        ? byEngine.get('comfyui')
        : byEngine.get('sglang')?.running
          ? byEngine.get('sglang')
          : undefined;
  const h3cReady = byEngine.get('h3c')?.running ? byEngine.get('h3c') : undefined;
  const h3NcnnReady = byEngine.get('h3-ncnn')?.running ? byEngine.get('h3-ncnn') : undefined;
  const activeService = runningHttp ?? h3cReady ?? h3NcnnReady;

  const computeCapNum = hw.computeCapability ? Number.parseFloat(hw.computeCapability) : 0;
  const hasStrongNvidia =
    hw.gpuVendor === 'nvidia' &&
    typeof hw.vramGb === 'number' &&
    hw.vramGb >= 8 &&
    computeCapNum >= 8.0;
  const hasStrongApple = hw.appleSilicon && hw.totalRamGb >= 24;
  const hasVulkanH3Ncnn =
    hw.totalRamGb >= 4 &&
    ((hw.gpuVendor === 'nvidia' && typeof hw.vramGb === 'number' && hw.vramGb >= 4) ||
      (hw.gpuVendor === 'amd' && (hw.vramGb === undefined || hw.vramGb >= 4)) ||
      (hw.gpuVendor === 'intel' && typeof hw.vramGb === 'number' && hw.vramGb >= 4));

  if (hasStrongNvidia) {
    if (byEngine.get('tela')?.running) return 'nvidia_tela_running';
    if (byEngine.get('comfyui')?.running) return 'nvidia_comfyui_running';
    if (byEngine.get('sglang')?.running) return 'nvidia_sglang_running';
    if (byEngine.get('freevideo')?.running) return 'nvidia_freevideo_running';
    return 'nvidia_freevideo_recommended';
  }
  if (hasStrongApple) {
    if (byEngine.get('tela')?.running) return 'apple_tela_running';
    if (byEngine.get('comfyui')?.running) return 'apple_comfyui_running';
    if (byEngine.get('sglang')?.running) return 'apple_sglang_running';
    if (byEngine.get('freevideo')?.running) return 'apple_freevideo_running';
    if (byEngine.get('h3c')?.running) return 'apple_h3c_ready';
    const h3cService = byEngine.get('h3c');
    const isLowDisk = typeof h3cService?.lowDisk === 'boolean' ? h3cService.lowDisk : hw.freeDiskGb < 140;
    return isLowDisk ? 'apple_h3c_low_disk' : 'apple_h3c_recommended';
  }
  if (hasVulkanH3Ncnn) {
    if (h3NcnnReady) return 'vulkan_h3ncnn_ready';
    if (activeService) return 'running_service_detected';
    const h3NcnnService = byEngine.get('h3-ncnn');
    const isLowDisk = typeof h3NcnnService?.lowDisk === 'boolean' ? h3NcnnService.lowDisk : hw.freeDiskGb < 140;
    return isLowDisk ? 'vulkan_h3ncnn_low_disk' : 'vulkan_h3ncnn_recommended';
  }
  if (activeService || (report.canRunLocally && report.activeEngine)) {
    return 'running_service_detected';
  }
  return 'hardware_below_threshold';
}

export function formatLocalH3HardwareBadge(
  hardware: LocalH3HardwareInfo,
  locale: LocalH3Locale,
): string {
  const isZh = locale === 'zh-CN';
  if (hardware.gpuVendor === 'nvidia') {
    const vram =
      hardware.vramGb !== undefined
        ? ` · ${hardware.vramGb} GB ${isZh ? '显存' : 'VRAM'}`
        : '';
    const cap = hardware.computeCapability ? ` (SM ${hardware.computeCapability})` : '';
    return `${hardware.gpuName || 'NVIDIA GPU'}${vram}${cap}`;
  }
  if (hardware.gpuVendor === 'amd' || hardware.gpuVendor === 'intel') {
    const fallback = hardware.gpuVendor === 'amd' ? 'AMD Radeon GPU' : 'Intel GPU';
    const vram =
      hardware.vramGb !== undefined
        ? ` · ${hardware.vramGb} GB ${isZh ? '显存' : 'VRAM'}`
        : '';
    return `${hardware.gpuName || fallback}${vram} · Vulkan`;
  }
  if (hardware.appleSilicon) {
    return `${hardware.gpuName || 'Apple Silicon'} · ${hardware.totalRamGb} GB ${isZh ? '统一内存' : 'Unified RAM'}`;
  }
  return `${hardware.cpuModel || hardware.arch} · ${hardware.totalRamGb} GB ${isZh ? '内存' : 'RAM'}`;
}

export function formatLocalH3Summary(
  report: LocalH3DoctorReport,
  locale: LocalH3Locale,
): string {
  const isZh = locale === 'zh-CN';
  const hw = report.hardware;
  const code = resolveLocalH3RecommendationCode(report);

  const nvidiaName = formatNvidiaName(hw.gpuName);
  const nvidiaVram = hw.vramGb ?? '?';
  const nvidiaSm = hw.computeCapability ?? '?';
  const nvidiaDesc = isZh
    ? `${nvidiaName}（${nvidiaVram} GB 显存，SM ${nvidiaSm}）`
    : `${nvidiaName} (${nvidiaVram} GB VRAM, SM ${nvidiaSm})`;

  const appleName = hw.gpuName || 'Apple Silicon';
  const appleDesc = isZh
    ? `${appleName}（${hw.totalRamGb} GB 统一内存）`
    : `${appleName} (${hw.totalRamGb} GB unified RAM)`;

  switch (code) {
    case 'nvidia_tela_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 BYO Tela 服务（:8765）正在运行，点击「一键接入本地服务」即可使用。`
        : `${nvidiaDesc} detected with BYO Tela server running on :8765 — click Connect to use it.`;
    case 'nvidia_comfyui_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 ComfyUI 正在运行，可直接接入。`
        : `${nvidiaDesc} detected with ComfyUI already running — ready to connect.`;
    case 'nvidia_sglang_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 SGLang 服务正在运行，可直接接入。`
        : `${nvidiaDesc} detected with SGLang server already running — ready to connect.`;
    case 'nvidia_freevideo_running':
      return isZh
        ? `已检测到 ${nvidiaDesc}，本机 FreeVideo 正在运行，可直接接入。`
        : `${nvidiaDesc} detected with FreeVideo already running — ready to connect.`;
    case 'nvidia_freevideo_recommended':
      return isZh
        ? `已检测到 ${nvidiaDesc}，满足本地 MiniMax H3 运行要求，推荐使用 FreeVideo。`
        : `${nvidiaDesc} meets local MiniMax H3 requirements. FreeVideo is recommended.`;
    case 'apple_tela_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 BYO Tela 服务（:8765）正在运行，可直接接入。`
        : `${appleDesc} detected with BYO Tela server running on :8765 — ready to connect.`;
    case 'apple_comfyui_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 ComfyUI 正在运行，可直接接入。`
        : `${appleDesc} detected with ComfyUI running — ready to connect.`;
    case 'apple_sglang_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 SGLang 服务正在运行，可直接接入。`
        : `${appleDesc} detected with SGLang running — ready to connect.`;
    case 'apple_freevideo_running':
      return isZh
        ? `已检测到 ${appleDesc}，本机 FreeVideo 正在运行，可直接接入。`
        : `${appleDesc} detected with FreeVideo running — ready to connect.`;
    case 'apple_h3c_os_unsupported':
      return isZh
        ? '本地 h3.c 需要 macOS 15 或更高版本。请升级系统，或连接已启动的本地服务。'
        : 'Local h3.c requires macOS 15 or later. Upgrade macOS or connect to a running service.';
    case 'apple_h3c_ready':
      return isZh
        ? `已检测到 ${appleDesc}，原生 Metal h3.c 引擎与模型权重均已就绪，点击「一键接入本地服务」即可本地生成。`
        : `${appleDesc} with native Metal h3.c + weights ready — click Connect to generate locally.`;
    case 'apple_h3c_low_disk':
      return isZh
        ? `${appleDesc}支持原生 Metal h3.c 推理引擎。注意：MiniMax-H3 FL2VA 完整权重约需 135 GB 磁盘空间（当前剩余 ${hw.freeDiskGb} GB — 可选择外接 SSD 上的模型文件夹，或改用云端 MiniMax H3，$0.015/s）。`
        : `${appleDesc} supports native Metal h3.c. Note: MiniMax-H3 FL2VA weights require ~135 GB SSD (${hw.freeDiskGb} GB free — choose a model folder on an external SSD or cloud MiniMax H3 at $0.015/s).`;
    case 'apple_h3c_recommended':
      return isZh
        ? `${appleDesc}支持原生 Metal h3.c 推理引擎，推荐使用原生 Metal h3.c（无界面 C 命令行引擎，无需安装额外客户端）。`
        : `${appleDesc} supports native Metal h3.c. Native Metal h3.c (headless C binary, no external client app) is recommended.`;
    case 'vulkan_h3ncnn_ready': {
      const gpuDesc =
        hw.gpuVendor === 'nvidia'
          ? nvidiaDesc
          : `${hw.gpuName || (hw.gpuVendor === 'amd' ? 'AMD Radeon GPU' : 'Intel GPU')}${hw.vramGb !== undefined ? (isZh ? `（${hw.vramGb} GB 显存）` : ` (${hw.vramGb} GB VRAM)`) : ''}`;
      return isZh
        ? `已检测到 ${gpuDesc}，Vulkan 低配引擎 h3-ncnn-vulkan 与非量化 BF16 权重均已就绪，点击「一键接入本地服务」即可本地免费生成。`
        : `${gpuDesc} with portable h3-ncnn-vulkan + unquantized BF16 weights ready — click Connect to generate locally.`;
    }
    case 'vulkan_h3ncnn_low_disk': {
      const gpuDesc =
        hw.gpuVendor === 'nvidia'
          ? nvidiaDesc
          : `${hw.gpuName || (hw.gpuVendor === 'amd' ? 'AMD Radeon GPU' : 'Intel GPU')}${hw.vramGb !== undefined ? (isZh ? `（${hw.vramGb} GB 显存）` : ` (${hw.vramGb} GB VRAM)`) : ''}`;
      return isZh
        ? `${gpuDesc}支持低配 Vulkan 引擎 h3-ncnn-vulkan（4 GB 内存 + 6 GB 显存即可跑非量化 BF16，无需 Python/CUDA）。注意：权重约需 131 GB SSD（当前剩余 ${hw.freeDiskGb} GB — 可选择外接 SSD，或改用云端 MiniMax H3，$0.015/s）。`
        : `${gpuDesc} supports low-VRAM h3-ncnn-vulkan (unquantized BF16 from 4 GB RAM + 6 GB VRAM, no Python/CUDA). Note: weights require ~131 GB SSD (${hw.freeDiskGb} GB free — choose an external SSD or cloud MiniMax H3 at $0.015/s).`;
    }
    case 'vulkan_h3ncnn_recommended': {
      const gpuDesc =
        hw.gpuVendor === 'nvidia'
          ? nvidiaDesc
          : `${hw.gpuName || (hw.gpuVendor === 'amd' ? 'AMD Radeon GPU' : 'Intel GPU')}${hw.vramGb !== undefined ? (isZh ? `（${hw.vramGb} GB 显存）` : ` (${hw.vramGb} GB VRAM)`) : ''}`;
      return isZh
        ? `已检测到 ${gpuDesc}，推荐使用轻量便携引擎 h3-ncnn-vulkan（Vulkan 加速，无需 Python/CUDA，4 GB 内存 + 6 GB 显存即可运行原版非量化 BF16 MiniMax H3）。`
        : `${gpuDesc} detected — portable h3-ncnn-vulkan (Vulkan acceleration, no Python/CUDA, runs unquantized BF16 MiniMax H3 from 4 GB RAM + 6 GB VRAM) is recommended.`;
    }
    case 'running_service_detected': {
      const runningService = report.services.find((s) => s.running);
      const engine = report.activeEngine ?? runningService?.engine ?? report.recommendedEngine;
      const endpoint = report.activeEndpoint ?? runningService?.endpoint;
      return isZh
        ? `检测到正在运行的本地 ${engine} 服务${endpoint ? `（${endpoint}）` : ''}，可直接接入 ${BRAND.displayName}。`
        : `Detected running local ${engine} service${endpoint ? ` at ${endpoint}` : ''}. Ready to connect to ${BRAND.displayName}.`;
    }
    case 'hardware_below_threshold': {
      const hwDesc =
        hw.gpuVendor === 'nvidia'
          ? nvidiaDesc
          : hw.appleSilicon
            ? appleDesc
            : isZh
              ? `${hw.cpuModel || hw.arch}（${hw.totalRamGb} GB 内存，无 CUDA 显卡）`
              : `${hw.cpuModel || hw.arch} (${hw.totalRamGb} GB RAM, no CUDA GPU)`;
      return isZh
        ? `${hwDesc}暂未达到本地推荐运行门槛（需 NVIDIA >= 8 GB 显存 Compute 8.0+ 或 Apple Silicon >= 24 GB 统一内存），建议直接使用 ${BRAND.displayName} 云端 MiniMax H3（minimax/h3-developer，$0.015/s）。`
        : `${hwDesc} is below the recommended local threshold (NVIDIA >= 8GB VRAM Compute 8.0+ or Apple Silicon >= 24GB unified RAM). Use ${BRAND.displayName} cloud MiniMax H3 (minimax/h3-developer at $0.015/s) instead.`;
    }
  }
}

export interface LocalH3EngineModeCopy {
  sectionTitle: string;
  standardTabMac: string;
  standardTabOther: string;
  ncnnTab: string;
  ncnnTag: string;
  autoBadge: string;
  ncnnSummary: string;
  standardSummaryMac: string;
  standardSummaryOther: string;
  speedLabel: string;
  speedFast: string;
  speedQuality: string;
  portableMissingWeightsBadge: string;
  lowVramReadyBadge: string;
  oneClickDownloadCta: string;
}

const LOCAL_H3_ENGINE_MODE_COPY: Record<CoreLocale, LocalH3EngineModeCopy> = {
  'zh-CN': {
    sectionTitle: '推理引擎模式',
    standardTabMac: '标准 · Metal h3.c',
    standardTabOther: '标准 · FreeVideo / ComfyUI',
    ncnnTab: '低配兼容 · h3-ncnn-vulkan',
    ncnnTag: '4G 内存 + 6G 显存',
    autoBadge: '默认推荐',
    ncnnSummary:
      'Vulkan 便携引擎（磁盘权重流式加载 + 分块 VAE）：最低 4 GB 内存 + 6 GB 显存即可运行原版非量化 BF16 MiniMax H3（视频 + 立体声同步），免 Python / CUDA，支持 NVIDIA / AMD / Intel / Mac。',
    standardSummaryMac:
      '内置原生 Metal h3.c 引擎，适合 ≥ 24 GB 统一内存的 Apple Silicon；如需低内存占用或体验 Vulkan 后端，可随时切换到右侧「低配兼容 · h3-ncnn-vulkan」。',
    standardSummaryOther:
      '适合 ≥ 8 GB 显存 NVIDIA RTX 30/40/50 显卡；如为 6 GB 低配独显、AMD / Intel 显卡或不想安装 Python/ComfyUI，可切换到右侧「低配兼容 · h3-ncnn-vulkan」。',
    speedLabel: '低配速度档位',
    speedFast: '低配加速（rough-mode 2）',
    speedQuality: '标准原画（50 步 BF16）',
    portableMissingWeightsBadge: '便携引擎就绪 · 缺权重',
    lowVramReadyBadge: '低配 Vulkan · 可一键下载',
    oneClickDownloadCta: '一键下载并启用',
  },
  'en-US': {
    sectionTitle: 'Inference Engine Mode',
    standardTabMac: 'Standard · Metal h3.c',
    standardTabOther: 'Standard · FreeVideo / ComfyUI',
    ncnnTab: 'Low-VRAM · h3-ncnn-vulkan',
    ncnnTag: '4GB RAM + 6GB VRAM',
    autoBadge: 'Recommended',
    ncnnSummary:
      'Portable Vulkan engine (disk weight streaming + tiled VAE): runs unquantized BF16 MiniMax H3 (video + stereo audio) from 4 GB RAM + 6 GB VRAM with zero Python or CUDA across NVIDIA, AMD, Intel, and Mac.',
    standardSummaryMac:
      'Bundled native Metal h3.c for Apple Silicon with 24 GB+ unified RAM. Switch to Low-VRAM h3-ncnn-vulkan anytime for lower memory usage or Vulkan inference.',
    standardSummaryOther:
      'Best for 8 GB+ NVIDIA RTX 30/40/50 GPUs. Switch to Low-VRAM h3-ncnn-vulkan for 6 GB GPUs, AMD/Intel Vulkan GPUs, or zero-Python portable setup.',
    speedLabel: 'Low-VRAM Speed',
    speedFast: 'Fast (rough-mode 2)',
    speedQuality: 'Exact Quality (50-step BF16)',
    portableMissingWeightsBadge: 'Portable Engine Ready · Weights Missing',
    lowVramReadyBadge: 'Low-VRAM Vulkan · Ready to Download',
    oneClickDownloadCta: 'Download & Enable',
  },
  'ja-JP': {
    sectionTitle: '推論エンジンモード',
    standardTabMac: '標準 · Metal h3.c',
    standardTabOther: '標準 · FreeVideo / ComfyUI',
    ncnnTab: '低VRAM · h3-ncnn-vulkan',
    ncnnTag: '4GB RAM + 6GB VRAM',
    autoBadge: '推奨',
    ncnnSummary:
      'ポータブル Vulkan エンジン（ディスク重みストリーミング + タイル VAE）：最小 4 GB RAM + 6 GB VRAM で非量子化 BF16 MiniMax H3（映像＋ステレオ音声）を実行可能。Python / CUDA 不要。',
    standardSummaryMac:
      '24 GB 以上の Apple Silicon 向け内蔵 Metal h3.c。省メモリで試す場合は右の低VRAM h3-ncnn-vulkan へ切り替えられます。',
    standardSummaryOther:
      '8 GB 以上の NVIDIA RTX 30/40/50 向け。6 GB GPU・AMD/Intel GPU・Python 不要で動かしたい場合は右の h3-ncnn-vulkan を選択できます。',
    speedLabel: '生成速度モード',
    speedFast: '高速（rough-mode 2）',
    speedQuality: '標準画質（50 ステップ BF16）',
    portableMissingWeightsBadge: 'エンジン準備済・重み未取得',
    lowVramReadyBadge: '低VRAM Vulkan・ワンクリック導入可',
    oneClickDownloadCta: 'ダウンロードして有効化',
  },
  'ko-KR': {
    sectionTitle: '추론 엔진 모드',
    standardTabMac: '표준 · Metal h3.c',
    standardTabOther: '표준 · FreeVideo / ComfyUI',
    ncnnTab: '저사양 · h3-ncnn-vulkan',
    ncnnTag: '4GB RAM + 6GB VRAM',
    autoBadge: '기본 추천',
    ncnnSummary:
      '포터블 Vulkan 엔진(디스크 가중치 스트리밍 + 타일 VAE): 최소 4 GB RAM + 6 GB VRAM으로 비양자화 BF16 MiniMax H3(영상+스테레오 오디오)를 Python/CUDA 없이 실행합니다.',
    standardSummaryMac:
      '24 GB 이상 Apple Silicon용 내장 Metal h3.c입니다. 저메모리 Vulkan 실행이 필요하면 오른쪽 h3-ncnn-vulkan으로 전환할 수 있습니다.',
    standardSummaryOther:
      '8 GB 이상 NVIDIA RTX 30/40/50에 최적화되어 있습니다. 6 GB GPU, AMD/Intel GPU 또는 Python 없는 설치는 오른쪽 h3-ncnn-vulkan을 선택하세요.',
    speedLabel: '속도 프리셋',
    speedFast: '저사양 고속 (rough-mode 2)',
    speedQuality: '표준 화질 (50스텝 BF16)',
    portableMissingWeightsBadge: '포터블 엔진 준비됨 · 가중치 필요',
    lowVramReadyBadge: '저사양 Vulkan · 원클릭 다운로드',
    oneClickDownloadCta: '다운로드 및 활성화',
  },
};

export function getLocalH3EngineModeCopy(locale?: string): LocalH3EngineModeCopy {
  if (locale && locale in LOCAL_H3_ENGINE_MODE_COPY) {
    return LOCAL_H3_ENGINE_MODE_COPY[locale as CoreLocale];
  }
  return LOCAL_H3_ENGINE_MODE_COPY['en-US'];
}

export function formatLocalH3NcnnGuidance(
  locale: LocalH3Locale,
  opts: { isLowDisk: boolean; installed: boolean },
): string {
  const isZh = locale === 'zh-CN';
  if (opts.isLowDisk) {
    return isZh
      ? 'h3-ncnn-vulkan 非量化 BF16 权重约 130 GB。请预留 140 GB（含缓存与流式临时空间），或选择外接 SSD 上的模型文件夹。'
      : 'Allow ~140 GB for h3-ncnn-vulkan BF16 weights + streaming temp space, or choose a model folder on an external SSD.';
  }
  if (opts.installed) {
    return isZh
      ? 'h3-ncnn-vulkan 便携引擎已就绪。点击上方「下载权重并启用」即可在后台自动下载非量化 BF16 权重（约 130 GB，支持断点续传、国内镜像加速与 SHA-256 校验，下方实时展示进度与预计剩余时间）。'
      : 'Portable h3-ncnn-vulkan binary is ready. Click Download Weights above to fetch unquantized BF16 weights (~130 GB) with resume, SHA-256 verification, and live progress/ETA below.';
  }
  return isZh
    ? '点击上方「一键下载并启用」将自动在后台下载 h3-ncnn-vulkan 便携引擎（约 13–20 MB）与非量化 BF16 权重（约 130 GB，支持断点续传、国内镜像加速、SHA-256 校验与实时进度条），无需配置 Python 或 CUDA。'
    : 'Click Download & Enable above to automatically download the portable h3-ncnn-vulkan binary (~13–20 MB) and unquantized BF16 weights (~130 GB) in the background with resume, SHA-256 verification, and a live progress bar — no Python or CUDA required.';
}

export interface LocalH3ExternalServerCopy {
  title: string;
  badge: string;
  expandLabel: string;
  collapseLabel: string;
  description: string;
  urlLabel: string;
  urlPlaceholder: string;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  connectCta: string;
  connectingCta: string;
  connectedToast: string;
  connectFailedToast: string;
  presetTela: string;
  presetSglang: string;
  presetComfy: string;
}

const LOCAL_H3_EXTERNAL_SERVER_COPY: Record<CoreLocale, LocalH3ExternalServerCopy> = {
  'zh-CN': {
    title: '连接已有本地 / 局域网服务（BYO）',
    badge: 'Tela / SGLang / ComfyUI',
    expandLabel: '展开',
    collapseLabel: '收起',
    description:
      '如果你已在本机或局域网 GPU 主机上自行启动了 tela serve（默认 :8765）、SGLang（:30000）或 ComfyUI（:8188），可直接填写地址测试并一键接入画布（不打包外部引擎）。',
    urlLabel: '服务地址',
    urlPlaceholder: 'http://127.0.0.1:8765 或 http://192.168.x.x:8765',
    apiKeyLabel: 'API Key（可选）',
    apiKeyPlaceholder: '仅当服务端启用了 --api-key 时填写',
    connectCta: '测试并接入',
    connectingCta: '连接中...',
    connectedToast: '已连接并同步外部本地服务',
    connectFailedToast: '连接外部本地服务失败',
    presetTela: 'Tela :8765',
    presetSglang: 'SGLang :30000',
    presetComfy: 'ComfyUI :8188',
  },
  'en-US': {
    title: 'Connect Existing Local / LAN Server (BYO)',
    badge: 'Tela / SGLang / ComfyUI',
    expandLabel: 'Show',
    collapseLabel: 'Hide',
    description:
      'Already running your own tela serve (default :8765), SGLang (:30000), or ComfyUI (:8188) locally or on a LAN GPU machine? Verify and connect it directly without bundling external binaries.',
    urlLabel: 'Server URL',
    urlPlaceholder: 'http://127.0.0.1:8765 or http://192.168.x.x:8765',
    apiKeyLabel: 'API Key (optional)',
    apiKeyPlaceholder: 'Only needed if the server uses --api-key',
    connectCta: 'Test & Connect',
    connectingCta: 'Connecting...',
    connectedToast: 'Connected external local server',
    connectFailedToast: 'Failed to connect external server',
    presetTela: 'Tela :8765',
    presetSglang: 'SGLang :30000',
    presetComfy: 'ComfyUI :8188',
  },
  'ja-JP': {
    title: '既存のローカル / LAN サーバーに接続 (BYO)',
    badge: 'Tela / SGLang / ComfyUI',
    expandLabel: '表示',
    collapseLabel: '折りたたむ',
    description:
      'ローカルまたは LAN 上の GPU マシンで tela serve (:8765)・SGLang (:30000)・ComfyUI (:8188) を起動済みの場合、URL を入力して接続テスト後にワンクリックで連携できます。',
    urlLabel: 'サーバー URL',
    urlPlaceholder: 'http://127.0.0.1:8765 または http://192.168.x.x:8765',
    apiKeyLabel: 'API Key（任意）',
    apiKeyPlaceholder: '--api-key を有効にした場合のみ入力',
    connectCta: 'テストして接続',
    connectingCta: '接続中...',
    connectedToast: '外部ローカルサーバーに接続しました',
    connectFailedToast: '外部ローカルサーバーへの接続に失敗しました',
    presetTela: 'Tela :8765',
    presetSglang: 'SGLang :30000',
    presetComfy: 'ComfyUI :8188',
  },
  'ko-KR': {
    title: '기존 로컬 / LAN 서버 연결 (BYO)',
    badge: 'Tela / SGLang / ComfyUI',
    expandLabel: '펼치기',
    collapseLabel: '접기',
    description:
      '로컬 또는 LAN GPU 머신에서 이미 tela serve(:8765), SGLang(:30000), ComfyUI(:8188)를 실행 중이라면 주소를 입력해 연결 테스트 후 바로 연동할 수 있습니다.',
    urlLabel: '서버 주소',
    urlPlaceholder: 'http://127.0.0.1:8765 또는 http://192.168.x.x:8765',
    apiKeyLabel: 'API Key(선택)',
    apiKeyPlaceholder: '서버에 --api-key를 설정한 경우에만 입력',
    connectCta: '테스트 및 연결',
    connectingCta: '연결 중...',
    connectedToast: '외부 로컬 서버를 연결했습니다',
    connectFailedToast: '외부 로컬 서버 연결에 실패했습니다',
    presetTela: 'Tela :8765',
    presetSglang: 'SGLang :30000',
    presetComfy: 'ComfyUI :8188',
  },
};

export function getLocalH3ExternalServerCopy(locale?: string): LocalH3ExternalServerCopy {
  if (locale && locale in LOCAL_H3_EXTERNAL_SERVER_COPY) {
    return LOCAL_H3_EXTERNAL_SERVER_COPY[locale as CoreLocale];
  }
  return LOCAL_H3_EXTERNAL_SERVER_COPY['en-US'];
}
