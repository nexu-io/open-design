import { BRAND, DISPLAY_NAMES } from '../../../../../packages/opentv-shared/brand.ts';
export type SettingsNavLocale = 'zh-CN' | 'en-US';

export const settingsNav = {
  'zh-CN': {
    searchPlaceholder: '搜索设置...',
    clearSearch: '清除搜索',
    noMatchingSettings: '未找到相关设置',
    noMatchingSettingsHint: '试试其他关键词，或清除搜索查看全部设置',
    nav: {
      navigationAria: '设置导航',
      sectionsAria: '设置分区',
      goBack: '返回',
      groups: {
        personal: '个人',
        modelsConnections: '模型与连接',
        preferences: '偏好设置',
        resources: '资源',
      },
      items: {
        account: '账号',
        usage: '订阅与用量',
        providers: '模型供应商',
        'local-h3': '本地视频 H3',
        openskydive: 'OpenSkydive',
        defaults: '默认 Agent 与模型',
        local: '本机 Agent',
        mcp: 'MCP · 连接 Agent',
        general: '通用',
        appearance: '外观',
        privacy: '隐私与数据',
        help: '帮助',
        about: `关于 ${BRAND.displayName}`,
      },
      keywords: {
        account: 'account login opendesign oauth profile 账号 登录',
        usage: 'subscription & usage billing plan credits cost 订阅与用量 订阅 用量 积分',
        providers: 'model providers models atlascloud fal wavespeed openai byok api key 模型供应商 供应商 模型',
        'local-h3': 'local minimax h3 video freevideo comfyui sglang h3c gpu 本地视频 H3 本地 视频 免费',
        openskydive: 'openskydive opendive voice vision dexter qwen vl mlx 语音 操控 看屏 本地模型 权限',
        defaults: 'default agent & models text image video audio 默认 Agent 与模型 默认 模型',
        local: 'local agents opendesign go codex claude antigravity agy opencode hermes cursor gemini 本机 Agent 本地 本机',
        mcp: 'mcp · connect agent server stdio http tools MCP · 连接 Agent 插件 连接',
        general: 'general language locale canvas shortcuts followups 通用 语言 画布 快捷键',
        appearance: 'appearance theme dark light system 外观 主题 深色 浅色',
        privacy: 'privacy & data telemetry diagnostics zip ffmpeg local folder 隐私与数据 隐私 数据 诊断',
        help: 'help docs feedback support community feishu 帮助 反馈 社区 飞书交流群',
        about: `about ${DISPLAY_NAMES.join(' ').toLowerCase()} version open source license 关于 ${DISPLAY_NAMES.join(' ')} 关于 版本`,
      },
    },
  },
  'en-US': {
    searchPlaceholder: 'Search settings...',
    clearSearch: 'Clear search',
    noMatchingSettings: 'No matching settings',
    noMatchingSettingsHint: 'Try another keyword or clear the search to browse all sections.',
    nav: {
      navigationAria: 'Settings navigation',
      sectionsAria: 'Settings sections',
      goBack: 'Go back',
      groups: {
        personal: 'Personal',
        modelsConnections: 'Models & connections',
        preferences: 'Preferences',
        resources: 'Resources',
      },
      items: {
        account: 'Account',
        usage: 'Subscription & usage',
        providers: 'Model providers',
        'local-h3': 'Local MiniMax H3',
        openskydive: 'OpenSkydive',
        defaults: 'Default Agent & models',
        local: 'Local Agents',
        mcp: 'MCP · Connect Agent',
        general: 'General',
        appearance: 'Appearance',
        privacy: 'Privacy & data',
        help: 'Help',
        about: `About ${BRAND.displayName}`,
      },
      keywords: {
        account: 'account login opendesign oauth profile 账号 登录',
        usage: 'subscription & usage billing plan credits cost 订阅与用量 订阅 用量 积分',
        providers: 'model providers models atlascloud fal wavespeed openai byok api key 模型供应商 供应商 模型',
        'local-h3': 'local minimax h3 video freevideo comfyui sglang h3c gpu 本地视频 H3 本地 视频 免费',
        openskydive: 'openskydive opendive voice vision dexter qwen vl mlx 语音 操控 看屏 本地模型 权限',
        defaults: 'default agent & models text image video audio 默认 Agent 与模型 默认 模型',
        local: 'local agents opendesign go codex claude antigravity agy opencode hermes cursor gemini 本机 Agent 本地 本机',
        mcp: 'mcp · connect agent server stdio http tools MCP · 连接 Agent 插件 连接',
        general: 'general language locale canvas shortcuts followups 通用 语言 画布 快捷键',
        appearance: 'appearance theme dark light system 外观 主题 深色 浅色',
        privacy: 'privacy & data telemetry diagnostics zip ffmpeg local folder 隐私与数据 隐私 数据 诊断',
        help: 'help docs feedback support community discord 帮助 反馈',
        about: `about ${DISPLAY_NAMES.join(' ').toLowerCase()} version open source license 关于 ${DISPLAY_NAMES.join(' ')} 关于 版本`,
      },
    },
  },
} as const;

// Windows uses a custom title bar without a visible native Help menu.
export function settingsNavFor(locale: SettingsNavLocale, windowsUpdates: boolean) {
  const labels = settingsNav[locale];
  if (!windowsUpdates) return labels;
  const { nav } = labels;
  return {
    ...labels,
    nav: {
      ...nav,
      items: { ...nav.items, about: locale === 'zh-CN' ? '关于与更新' : 'About & Updates' },
      keywords: { ...nav.keywords, about: nav.keywords.about + ' check for updates 检查更新 升级' },
    },
  };
}
