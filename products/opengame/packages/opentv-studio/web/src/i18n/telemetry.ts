import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';

export const enTelemetry = {
  usage: 'Usage statistics',
  usageHint: `Share feature usage and sampled performance data to help improve ${BRAND.displayName}.`,
  basic: 'Basic diagnostics',
  basicHint: 'Send redacted desktop crash and freeze reports. Turn off both switches to stop all telemetry.',
  locked: 'Telemetry is disabled in this environment.',
  dnt: 'Your browser’s privacy settings have paused usage statistics.',
};

export const zhTelemetry = {
  usage: '使用统计',
  usageHint: `分享功能使用情况和抽样性能数据，帮助改进 ${BRAND.displayName}。`,
  basic: '基础诊断',
  basicHint: '发送脱敏的桌面崩溃和卡顿报告。关闭这两个开关即可停止全部遥测。',
  locked: '当前环境已禁用遥测。',
  dnt: '浏览器隐私设置已暂停使用统计。',
};
