import type { AgentId } from '../../../../packages/opentv-shared/agent-models.ts';
export type * from '../../../../packages/opentv-shared/agent-models.ts';

export type FileFormat = 'toml' | 'json' | 'jsonc' | 'yaml';

/** 对一个配置文件里某个字段的修改。value 为 undefined 表示删除该字段。 */
export interface FieldEdit {
  path: (string | number)[];
  value: unknown | undefined;
  /** 值里含钥匙：预览和日志里打码，状态文件里不存原值 */
  secret?: boolean;
}

export interface FileEdit {
  /** 绝对路径 */
  file: string;
  format: FileFormat;
  edits: FieldEdit[];
  /** 文件含钥匙：按 0600 写（Windows 上尽力收紧） */
  private?: boolean;
}

export interface AgentContext {
  home: string;
  env: Record<string, string | undefined>;
  platform: 'darwin' | 'win32' | 'linux';
  readText(file: string): Promise<string | null>;
  exists(file: string): Promise<boolean>;
}

export interface SwitchTarget {
  /** Link 根地址，不带 /v1，例如 https://amr-link.open-design.ai */
  linkBaseUrl: string;
  apiKey: string;
  /** 选中的模型 ID（Link /v1/models 返回的 id） */
  model: string;
  /** 供 agent 模型列表使用的全部可选模型 ID */
  models: string[];
}

export interface DetectResult {
  installed: boolean;
  version?: string;
  /** 该 agent 相关的配置文件（绝对路径），不存在的也列出 */
  configFiles: string[];
  /** 不支持时的原因，例如版本过旧、组织策略覆盖 */
  unsupportedReason?: string;
  notes: string[];
}

export interface AgentAdapter {
  id: AgentId;
  displayName: string;
  detect(ctx: AgentContext): Promise<DetectResult>;
  /** 根据当前文件内容给出切换要做的修改；只描述修改，不写文件 */
  planEnable(ctx: AgentContext, target: SwitchTarget): Promise<FileEdit[]>;
  /** 切换后读回校验：字段确实是预期值 */
  verify(ctx: AgentContext, target: SwitchTarget): Promise<{ ok: boolean; problems: string[] }>;
  /** 给用户看的生效提示，例如「新开一个 Codex 会话后生效」 */
  restartHint: string;
}
