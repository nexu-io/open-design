import type { Locale } from "./i18n-locale-packs";

export interface RouteTdk {
  title: string;
  description: string;
  keywords: string;
}

export type RouteTdkId =
  | "default"
  | "docs"
  | "terms"
  | "privacy"
  | "reset"
  | "artifact"
  | "pricingEmbed"
  | "login"
  | "forgotPassword"
  | "register"
  | "verifyEmail"
  | "resetPassword"
  | "cliActivate"
  | "workspaceInvite"
  | "workspaceInviteContinuation"
  | "dashboard"
  | "apiKeys"
  | "team"
  | "usageRecords"
  | "billingRecords"
  | "billingOperation"
  | "settings"
  | "account"
  | "workspaceModels"
  | "usageGuide"
  | "wallet"
  | "walletRecovery";

export type RouteTdkCatalog = Record<RouteTdkId, RouteTdk>;

export const BRAND_TITLE = "OpenDesign Cloud";

export const ROUTE_TDK_BY_LOCALE: Record<Locale, RouteTdkCatalog> = {
  "en-US": {
    default: {
      title: BRAND_TITLE,
      description:
        "Manage your OpenDesign Cloud workspace, subscription plans, API keys, model usage, and billing in one place.",
      keywords:
        "OpenDesign Cloud, AI workspace, API keys, model usage, billing",
    },
    docs: {
      title: `Cloud API & Model Docs | ${BRAND_TITLE}`,
      description:
        "Learn how OpenDesign Cloud works: access multiple AI models with one API key, transparent pricing, and real token-based billing.",
      keywords:
        "OpenDesign Cloud docs, AI model API, unified API key, token billing",
    },
    terms: {
      title: `Terms of Service | ${BRAND_TITLE}`,
      description:
        "Read the Terms of Service for OpenDesign Cloud, covering service scope, account security, acceptable use, and billing rules.",
      keywords:
        "OpenDesign Cloud terms, terms of service, acceptable use, billing policy",
    },
    privacy: {
      title: `Privacy Policy | ${BRAND_TITLE}`,
      description:
        "Read the Privacy Policy for OpenDesign Cloud, covering data collection, usage metering, retention periods, and your privacy rights.",
      keywords:
        "OpenDesign Cloud privacy, privacy policy, data protection, user rights",
    },
    reset: {
      title: `Invite Friends & Earn Reset Cards | ${BRAND_TITLE}`,
      description:
        "Share OpenDesign with friends. After your friend's first eligible subscription, you each earn a reset card to refresh usage limits.",
      keywords: "OpenDesign referral, reset cards, invite friends, usage reset",
    },
    artifact: {
      title: `Shared Project | ${BRAND_TITLE}`,
      description:
        "Preview and comment on a shared project created with OpenDesign.",
      keywords:
        "OpenDesign shared project, live preview, interactive prototype, design feedback",
    },
    pricingEmbed: {
      title: `Pricing Plans | ${BRAND_TITLE}`,
      description:
        "Compare OpenDesign Cloud subscription plans, model credits, and team seat options.",
      keywords:
        "OpenDesign pricing, subscription plans, model credits, team seats",
    },
    login: {
      title: `Sign In | ${BRAND_TITLE}`,
      description:
        "Sign in to your OpenDesign Cloud account with email or a linked provider to access your workspace, plans, and API keys.",
      keywords: "OpenDesign sign in, cloud login, account access",
    },
    forgotPassword: {
      title: `Forgot Password | ${BRAND_TITLE}`,
      description:
        "Request a password reset link for your OpenDesign Cloud account.",
      keywords: "forgot password, password recovery, OpenDesign Cloud",
    },
    register: {
      title: `Create Account | ${BRAND_TITLE}`,
      description:
        "Create an OpenDesign Cloud account to start using AI design models, manage workspace credits, and generate API keys.",
      keywords: "OpenDesign sign up, create account, register",
    },
    verifyEmail: {
      title: `Verify Email | ${BRAND_TITLE}`,
      description:
        "Enter your verification code to confirm your email address and activate your OpenDesign Cloud account.",
      keywords: "verify email, email verification, OpenDesign account",
    },
    resetPassword: {
      title: `Reset Password | ${BRAND_TITLE}`,
      description:
        "Set a new password for your OpenDesign Cloud account using your password reset link.",
      keywords: "reset password, new password, OpenDesign account recovery",
    },
    cliActivate: {
      title: `Authorize CLI | ${BRAND_TITLE}`,
      description:
        "Confirm and approve device authorization to connect your local OpenDesign CLI to your cloud account.",
      keywords:
        "OpenDesign CLI, authorize device, CLI login, device activation",
    },
    workspaceInvite: {
      title: `Workspace Invitation | ${BRAND_TITLE}`,
      description:
        "Review your invitation details and join a team workspace on OpenDesign Cloud.",
      keywords: "workspace invite, join team, OpenDesign collaboration",
    },
    workspaceInviteContinuation: {
      title: `Continue Joining Workspace | ${BRAND_TITLE}`,
      description:
        "Resume your OpenDesign Cloud workspace invitation after completing sign-in.",
      keywords:
        "workspace invite continuation, join workspace, OpenDesign Cloud",
    },
    dashboard: {
      title: `Dashboard | ${BRAND_TITLE}`,
      description:
        "View your workspace plan, credit balance, reset cards, and team sharing overview in OpenDesign Cloud.",
      keywords:
        "OpenDesign dashboard, plan overview, credit balance, workspace",
    },
    apiKeys: {
      title: `API Keys | ${BRAND_TITLE}`,
      description:
        "Create, copy, and revoke API keys to connect your apps and tools to OpenDesign Cloud models.",
      keywords: "API keys, manage keys, OpenDesign Cloud API",
    },
    team: {
      title: `Team Members | ${BRAND_TITLE}`,
      description:
        "Manage workspace members, seats, pending invitations, and roles in your OpenDesign Cloud team.",
      keywords: "team members, workspace seats, invite members, roles",
    },
    usageRecords: {
      title: `Usage Records | ${BRAND_TITLE}`,
      description:
        "Review detailed model request logs, token consumption, and usage costs across your OpenDesign Cloud workspace.",
      keywords: "usage records, token consumption, model logs, cost breakdown",
    },
    billingRecords: {
      title: `Billing Records | ${BRAND_TITLE}`,
      description:
        "View subscription charges, top-ups, refunds, and transaction history for your OpenDesign Cloud workspace.",
      keywords: "billing records, invoices, payment history, transactions",
    },
    billingOperation: {
      title: `Billing Operation Status | ${BRAND_TITLE}`,
      description:
        "Check the processing status and details of a specific billing or payment operation in OpenDesign Cloud.",
      keywords: "billing operation, payment status, transaction details",
    },
    settings: {
      title: `Workspace Settings | ${BRAND_TITLE}`,
      description:
        "Update workspace details, manage payment methods and subscriptions, or configure workspace lifecycle settings.",
      keywords: "workspace settings, subscription management, billing portal",
    },
    account: {
      title: `Account Settings | ${BRAND_TITLE}`,
      description:
        "View your personal OpenDesign Cloud profile and manage account controls.",
      keywords: "account settings, user profile, OpenDesign account",
    },
    workspaceModels: {
      title: `Models & Pricing | ${BRAND_TITLE}`,
      description:
        "Browse available AI models and transparent token pricing supported in your OpenDesign Cloud workspace.",
      keywords: "AI models, model pricing, token rates, OpenDesign models",
    },
    usageGuide: {
      title: `Getting Started Guide | ${BRAND_TITLE}`,
      description:
        "Learn how OpenDesign subscriptions, model access, and credit balances work so you can start designing right away.",
      keywords:
        "OpenDesign guide, quickstart, subscription billing, model usage",
    },
    wallet: {
      title: `Wallet & Credits | ${BRAND_TITLE}`,
      description:
        "Check your OpenDesign Cloud credit balance, add funds, configure auto top-up, and redeem coupons.",
      keywords: "wallet, credit balance, top up, redeem coupon",
    },
    walletRecovery: {
      title: `Billing Recovery | ${BRAND_TITLE}`,
      description:
        "Resolve failed payments or auto top-up issues and restore your OpenDesign Cloud workspace access.",
      keywords: "billing recovery, payment failed, restore workspace",
    },
  },
  "zh-CN": {
    default: {
      title: BRAND_TITLE,
      description:
        "在 OpenDesign Cloud 统一管理你的工作区、订阅套餐、API Keys、模型用量与账单记录。",
      keywords: "OpenDesign Cloud, AI 工作区, API Keys, 模型用量, 账单管理",
    },
    docs: {
      title: `云端 API 与模型文档 | ${BRAND_TITLE}`,
      description:
        "了解 OpenDesign Cloud 统一模型服务：一个 API Key 调用多种主流模型，按真实 Token 用量透明计费。",
      keywords: "OpenDesign Cloud 文档, 模型 API, 统一 API Key, Token 计费",
    },
    terms: {
      title: `服务条款 | ${BRAND_TITLE}`,
      description:
        "查看 OpenDesign Cloud 服务条款，了解服务范围、账号凭据安全、合规要求与计费规则。",
      keywords: "OpenDesign Cloud 服务条款, 使用规范, 计费政策",
    },
    privacy: {
      title: `隐私政策 | ${BRAND_TITLE}`,
      description:
        "查看 OpenDesign Cloud 隐私政策，了解账号认证、模型网关、钱包计费、API Key 与安全审计中的个人信息处理规则。",
      keywords: "OpenDesign Cloud 隐私政策, 个人信息保护, 数据保留, 用户权利",
    },
    reset: {
      title: `邀请好友赢取重置卡 | ${BRAND_TITLE}`,
      description:
        "分享 OpenDesign 给好友，好友完成首次符合条件的订阅后，双方均可获得重置卡以刷新用量额度。",
      keywords: "OpenDesign 邀请好友, 重置卡, 邀请奖励, 额度刷新",
    },
    artifact: {
      title: `分享作品 | ${BRAND_TITLE}`,
      description: "在线预览并对他人通过 OpenDesign 分享的作品发表评论。",
      keywords: "OpenDesign 分享作品, 在线预览, 交互原型, 设计评论",
    },
    pricingEmbed: {
      title: `订阅方案与价格 | ${BRAND_TITLE}`,
      description:
        "对比 OpenDesign Cloud 个人与团队订阅方案、模型额度及席位定价。",
      keywords: "OpenDesign 价格, 订阅套餐, 模型额度, 团队席位",
    },
    login: {
      title: `登录 | ${BRAND_TITLE}`,
      description:
        "使用邮箱或第三方账号登录 OpenDesign Cloud，管理你的工作区、套餐与 API Keys。",
      keywords: "OpenDesign 登录, 云端控制台登录, 账号登录",
    },
    forgotPassword: {
      title: `忘记密码 | ${BRAND_TITLE}`,
      description: "向你的 OpenDesign Cloud 注册邮箱发送密码重置链接。",
      keywords: "忘记密码, 找回密码, OpenDesign Cloud",
    },
    register: {
      title: `注册账号 | ${BRAND_TITLE}`,
      description:
        "创建 OpenDesign Cloud 账号，开启 AI 设计模型调用、工作区额度与 API Key 管理。",
      keywords: "OpenDesign 注册, 创建账号, 新用户注册",
    },
    verifyEmail: {
      title: `验证邮箱 | ${BRAND_TITLE}`,
      description:
        "输入邮箱验证码以确认邮箱地址并激活你的 OpenDesign Cloud 账号。",
      keywords: "验证邮箱, 邮箱验证码, OpenDesign 账号激活",
    },
    resetPassword: {
      title: `重置密码 | ${BRAND_TITLE}`,
      description:
        "通过邮件中的重置链接为你的 OpenDesign Cloud 账号设置新密码。",
      keywords: "重置密码, 设置新密码, OpenDesign 账号找回",
    },
    cliActivate: {
      title: `CLI 设备授权 | ${BRAND_TITLE}`,
      description:
        "在浏览器中确认设备授权请求，将本地 OpenDesign CLI 连接到你的云端账号。",
      keywords: "OpenDesign CLI, 设备授权, CLI 登录, 命令行授权",
    },
    workspaceInvite: {
      title: `工作区邀请 | ${BRAND_TITLE}`,
      description: "查看工作区邀请详情并确认加入 OpenDesign Cloud 团队工作区。",
      keywords: "工作区邀请, 加入团队, OpenDesign 协作",
    },
    workspaceInviteContinuation: {
      title: `继续加入工作区 | ${BRAND_TITLE}`,
      description:
        "完成登录后自动恢复并继续处理你的 OpenDesign Cloud 工作区邀请。",
      keywords: "工作区邀请续接, 加入工作区, OpenDesign Cloud",
    },
    dashboard: {
      title: `控制台总览 | ${BRAND_TITLE}`,
      description:
        "查看当前 OpenDesign Cloud 工作区的订阅套餐、可用额度、重置卡与团队共享概况。",
      keywords: "OpenDesign 控制台, 套餐总览, 可用额度, 工作区",
    },
    apiKeys: {
      title: `API Keys 管理 | ${BRAND_TITLE}`,
      description:
        "创建、复制和吊销工作区 API Keys，将你的应用或工具接入 OpenDesign Cloud 模型服务。",
      keywords: "API Keys, 密钥管理, OpenDesign Cloud API",
    },
    team: {
      title: `团队成员 | ${BRAND_TITLE}`,
      description:
        "管理 OpenDesign Cloud 工作区成员、席位数量、待处理邀请与成员角色权限。",
      keywords: "团队成员, 工作区席位, 邀请成员, 角色管理",
    },
    usageRecords: {
      title: `用量明细 | ${BRAND_TITLE}`,
      description:
        "按条件筛选并查看 OpenDesign Cloud 工作区的模型调用日志、Token 消耗与费用明细。",
      keywords: "用量明细, Token 消耗, 模型调用日志, 费用明细",
    },
    billingRecords: {
      title: `账单记录 | ${BRAND_TITLE}`,
      description:
        "查看 OpenDesign Cloud 工作区的订阅扣费、充值、退款与完整交易账单流水。",
      keywords: "账单记录, 交易流水, 订阅扣费, 支付历史",
    },
    billingOperation: {
      title: `账单操作状态 | ${BRAND_TITLE}`,
      description:
        "查看 OpenDesign Cloud 中指定支付或账单操作的处理进度与详细信息。",
      keywords: "账单操作, 支付状态, 交易详情",
    },
    settings: {
      title: `工作区设置 | ${BRAND_TITLE}`,
      description:
        "更新工作区基础资料、管理付款方式与订阅门户，或配置工作区生命周期操作。",
      keywords: "工作区设置, 订阅管理, 支付方式, 账单门户",
    },
    account: {
      title: `个人账号设置 | ${BRAND_TITLE}`,
      description: "查看你的 OpenDesign Cloud 个人资料并管理账号与退出登录。",
      keywords: "账号设置, 个人资料, OpenDesign 账号",
    },
    workspaceModels: {
      title: `模型与价格 | ${BRAND_TITLE}`,
      description:
        "浏览 OpenDesign Cloud 工作区支持的 AI 模型目录及各模型公开 Token 单价。",
      keywords: "AI 模型目录, 模型价格, Token 单价, OpenDesign 模型",
    },
    usageGuide: {
      title: `使用指南 | ${BRAND_TITLE}`,
      description:
        "快速了解 OpenDesign 订阅方案、多模型调用与余额计费规则，立即开始设计。",
      keywords: "OpenDesign 使用指南, 快速上手, 订阅计费, 模型调用",
    },
    wallet: {
      title: `钱包与余额 | ${BRAND_TITLE}`,
      description:
        "查看 OpenDesign Cloud 账户余额、在线充值、配置自动充值及兑换优惠码。",
      keywords: "钱包余额, 账户充值, 自动充值, 兑换优惠码",
    },
    walletRecovery: {
      title: `账单与扣款恢复 | ${BRAND_TITLE}`,
      description:
        "处理支付失败或自动充值异常并完成补缴，快速恢复 OpenDesign Cloud 工作区使用。",
      keywords: "账单恢复, 扣款失败处理, 恢复工作区",
    },
  },
  "zh-TW": {
    default: {
      title: BRAND_TITLE,
      description:
        "在 OpenDesign Cloud 集中管理你的工作區、訂閱方案、API Keys、模型用量與帳單記錄。",
      keywords: "OpenDesign Cloud, AI 工作區, API Keys, 模型用量, 帳單管理",
    },
    docs: {
      title: `雲端 API 與模型文件 | ${BRAND_TITLE}`,
      description:
        "了解 OpenDesign Cloud 統一模型服務：單一 API Key 呼叫多種主流模型，依實際 Token 用量透明計費。",
      keywords: "OpenDesign Cloud 文件, 模型 API, 統一 API Key, Token 計費",
    },
    terms: {
      title: `服務條款 | ${BRAND_TITLE}`,
      description:
        "檢視 OpenDesign Cloud 服務條款，了解服務範圍、帳號憑證安全、合規規範與計費規則。",
      keywords: "OpenDesign Cloud 服務條款, 使用規範, 計費政策",
    },
    privacy: {
      title: `隱私政策 | ${BRAND_TITLE}`,
      description:
        "檢視 OpenDesign Cloud 隱私政策，了解帳號、模型閘道、錢包計費、API Key 與安全審計中的個人資料處理規範。",
      keywords: "OpenDesign Cloud 隱私政策, 個人資料保護, 資料保存, 使用者權利",
    },
    reset: {
      title: `邀請好友贏取重置卡 | ${BRAND_TITLE}`,
      description:
        "分享 OpenDesign 給好友，好友完成首次符合資格的訂閱後，雙方各可獲得重置卡以刷新用量額度。",
      keywords: "OpenDesign 邀請好友, 重置卡, 邀請獎勵, 額度刷新",
    },
    artifact: {
      title: `分享作品 | ${BRAND_TITLE}`,
      description: "線上預覽並對他人透過 OpenDesign 分享的作品發表評論。",
      keywords: "OpenDesign 分享作品, 線上預覽, 互動原型, 設計評論",
    },
    pricingEmbed: {
      title: `訂閱方案與價格 | ${BRAND_TITLE}`,
      description:
        "比較 OpenDesign Cloud 個人與團隊訂閱方案、模型額度與席位定價。",
      keywords: "OpenDesign 價格, 訂閱方案, 模型額度, 團隊席位",
    },
    login: {
      title: `登入 | ${BRAND_TITLE}`,
      description:
        "使用電子郵件或第三方帳號登入 OpenDesign Cloud，存取你的工作區、方案與 API Keys。",
      keywords: "OpenDesign 登入, 雲端主控台登入, 帳號登入",
    },
    forgotPassword: {
      title: `忘記密碼 | ${BRAND_TITLE}`,
      description: "寄送密碼重設連結至你的 OpenDesign Cloud 註冊信箱。",
      keywords: "忘記密碼, 找回密碼, OpenDesign Cloud",
    },
    register: {
      title: `建立帳號 | ${BRAND_TITLE}`,
      description:
        "建立 OpenDesign Cloud 帳號，開始使用 AI 設計模型、管理工作區額度與 API Keys。",
      keywords: "OpenDesign 註冊, 建立帳號, 新用戶註冊",
    },
    verifyEmail: {
      title: `驗證電子郵件 | ${BRAND_TITLE}`,
      description:
        "輸入驗證碼以確認電子郵件地址並啟用你的 OpenDesign Cloud 帳號。",
      keywords: "驗證電子郵件, 信箱驗證碼, OpenDesign 帳號啟用",
    },
    resetPassword: {
      title: `重設密碼 | ${BRAND_TITLE}`,
      description: "透過重設密碼連結為你的 OpenDesign Cloud 帳號設定新密碼。",
      keywords: "重設密碼, 設定新密碼, OpenDesign 帳號復原",
    },
    cliActivate: {
      title: `CLI 裝置授權 | ${BRAND_TITLE}`,
      description:
        "在瀏覽器中確認並核准裝置授權，將本機 OpenDesign CLI 連結至你的雲端帳號。",
      keywords: "OpenDesign CLI, 裝置授權, CLI 登入, 指令列授權",
    },
    workspaceInvite: {
      title: `工作區邀請 | ${BRAND_TITLE}`,
      description: "檢視邀請詳情並加入 OpenDesign Cloud 團隊工作區。",
      keywords: "工作區邀請, 加入團隊, OpenDesign 協作",
    },
    workspaceInviteContinuation: {
      title: `繼續加入工作區 | ${BRAND_TITLE}`,
      description: "完成登入後自動接續處理你的 OpenDesign Cloud 工作區邀請。",
      keywords: "工作區邀請續接, 加入工作區, OpenDesign Cloud",
    },
    dashboard: {
      title: `主控台總覽 | ${BRAND_TITLE}`,
      description:
        "檢視目前 OpenDesign Cloud 工作區的訂閱方案、可用額度、重置卡與團隊共享概況。",
      keywords: "OpenDesign 主控台, 方案總覽, 可用額度, 工作區",
    },
    apiKeys: {
      title: `API Keys 管理 | ${BRAND_TITLE}`,
      description:
        "建立、複製與撤銷工作區 API Keys，將你的應用與工具串接至 OpenDesign Cloud 模型。",
      keywords: "API Keys, 金鑰管理, OpenDesign Cloud API",
    },
    team: {
      title: `團隊成員 | ${BRAND_TITLE}`,
      description:
        "管理 OpenDesign Cloud 工作區成員、席位數、待處理邀請與成員角色權限。",
      keywords: "團隊成員, 工作區席位, 邀請成員, 角色管理",
    },
    usageRecords: {
      title: `使用紀錄 | ${BRAND_TITLE}`,
      description:
        "篩選並檢視 OpenDesign Cloud 工作區的模型呼叫紀錄、Token 消耗與費用明細。",
      keywords: "使用紀錄, Token 消耗, 模型紀錄, 費用明細",
    },
    billingRecords: {
      title: `帳單記錄 | ${BRAND_TITLE}`,
      description:
        "檢視 OpenDesign Cloud 工作區的訂閱扣款、儲值、退款與完整交易紀錄。",
      keywords: "帳單記錄, 交易紀錄, 訂閱扣款, 付款歷史",
    },
    billingOperation: {
      title: `帳單作業狀態 | ${BRAND_TITLE}`,
      description:
        "查詢 OpenDesign Cloud 中特定付款或帳單作業的處理進度與詳細資訊。",
      keywords: "帳單作業, 付款狀態, 交易詳情",
    },
    settings: {
      title: `工作區設定 | ${BRAND_TITLE}`,
      description:
        "更新工作區資料、管理付款方式與訂閱入口網站，或進行工作區生命週期設定。",
      keywords: "工作區設定, 訂閱管理, 付款方式, 帳單入口",
    },
    account: {
      title: `個人帳號設定 | ${BRAND_TITLE}`,
      description: "檢視你的 OpenDesign Cloud 個人檔案並管理帳號與登出選項。",
      keywords: "帳號設定, 個人檔案, OpenDesign 帳號",
    },
    workspaceModels: {
      title: `模型與價格 | ${BRAND_TITLE}`,
      description:
        "瀏覽 OpenDesign Cloud 工作區支援的 AI 模型清單與透明 Token 單價。",
      keywords: "AI 模型清單, 模型價格, Token 單價, OpenDesign 模型",
    },
    usageGuide: {
      title: `快速上手指南 | ${BRAND_TITLE}`,
      description:
        "了解 OpenDesign 訂閱方案、模型存取與餘額計費方式，立即開始設計。",
      keywords: "OpenDesign 指南, 快速上手, 訂閱計費, 模型使用",
    },
    wallet: {
      title: `錢包與餘額 | ${BRAND_TITLE}`,
      description:
        "查看 OpenDesign Cloud 餘額、線上儲值、設定自動儲值並兌換優惠碼。",
      keywords: "錢包餘額, 儲值, 自動儲值, 優惠碼兌換",
    },
    walletRecovery: {
      title: `帳單復原 | ${BRAND_TITLE}`,
      description:
        "處理付款失敗或自動儲值異常，迅速恢復 OpenDesign Cloud 工作區存取權限。",
      keywords: "帳單復原, 付款失敗處理, 恢復工作區",
    },
  },
  ja: {
    default: {
      title: BRAND_TITLE,
      description:
        "OpenDesign Cloud のワークスペース、サブスクリプション、API キー、モデル利用量、請求を一元管理できます。",
      keywords:
        "OpenDesign Cloud, AI ワークスペース, API キー, モデル利用量, 請求管理",
    },
    docs: {
      title: `Cloud API・モデルドキュメント | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud の公式ドキュメント。1 つの API キーで複数モデルを利用でき、実トークン量に応じた透明な課金を確認できます。",
      keywords:
        "OpenDesign Cloud ドキュメント, AI モデル API, 統一 API キー, トークン課金",
    },
    terms: {
      title: `利用規約 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud のサービス範囲、アカウント保護、禁止事項、請求ルールを定めた利用規約です。",
      keywords: "OpenDesign Cloud 利用規約, サービス規約, 請求ポリシー",
    },
    privacy: {
      title: `プライバシーポリシー | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud におけるアカウント認証、モデルゲートウェイ、ウォレット課金、API キーおよび監査ログの個人情報保護方針です。",
      keywords:
        "OpenDesign Cloud プライバシーポリシー, 個人情報保護, データ保持",
    },
    reset: {
      title: `友達招待でリセットカードを獲得 | ${BRAND_TITLE}`,
      description:
        "OpenDesign を友達に紹介し、対象プランへの初回登録が完了すると、双方に利用上限をリセットできるカードが付与されます。",
      keywords: "OpenDesign 招待, リセットカード, 友達紹介, 利用上限リセット",
    },
    artifact: {
      title: `共有プロジェクト | ${BRAND_TITLE}`,
      description:
        "OpenDesign で作成・共有されたプロジェクトをプレビューし、コメントできます。",
      keywords:
        "OpenDesign 共有プロジェクト, ライブプレビュー, プロトタイプ, フィードバック",
    },
    pricingEmbed: {
      title: `料金プラン | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud の個人・チーム向けサブスクリプションプラン、モデルクレジット、シート料金を比較できます。",
      keywords:
        "OpenDesign 料金, サブスクリプションプラン, モデルクレジット, チームシート",
    },
    login: {
      title: `ログイン | ${BRAND_TITLE}`,
      description:
        "メールアドレスまたは連携アカウントで OpenDesign Cloud にログインし、ワークスペースや API キーにアクセスします。",
      keywords: "OpenDesign ログイン, クラウドログイン, アカウントログイン",
    },
    forgotPassword: {
      title: `パスワードをお忘れの方 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud アカウントのパスワード再設定リンクを送信します。",
      keywords: "パスワード忘れ, パスワード再設定, OpenDesign Cloud",
    },
    register: {
      title: `アカウント作成 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud アカウントを作成し、AI デザインモデルやワークスペース残高、API キーの利用を始めましょう。",
      keywords: "OpenDesign 新規登録, アカウント作成, サインアップ",
    },
    verifyEmail: {
      title: `メールアドレス認証 | ${BRAND_TITLE}`,
      description:
        "確認コードを入力してメールアドレスを認証し、OpenDesign Cloud アカウントを有効化します。",
      keywords: "メール認証, 確認コード, OpenDesign アカウント",
    },
    resetPassword: {
      title: `パスワード再設定 | ${BRAND_TITLE}`,
      description:
        "再設定リンクから OpenDesign Cloud アカウントの新しいパスワードを設定します。",
      keywords: "パスワード再設定, 新しいパスワード, OpenDesign アカウント復旧",
    },
    cliActivate: {
      title: `CLI デバイス認証 | ${BRAND_TITLE}`,
      description:
        "ブラウザ上でデバイス認証を承認し、ローカルの OpenDesign CLI をクラウドアカウントに接続します。",
      keywords:
        "OpenDesign CLI, デバイス認証, CLI ログイン, 端末アクティベート",
    },
    workspaceInvite: {
      title: `ワークスペース招待 | ${BRAND_TITLE}`,
      description:
        "招待内容を確認し、OpenDesign Cloud のチームワークスペースに参加します。",
      keywords: "ワークスペース招待, チーム参加, OpenDesign コラボレーション",
    },
    workspaceInviteContinuation: {
      title: `ワークスペース参加を続行 | ${BRAND_TITLE}`,
      description:
        "ログイン完了後に OpenDesign Cloud ワークスペースへの参加手続きを自動で再開します。",
      keywords: "ワークスペース招待続行, ワークスペース参加, OpenDesign Cloud",
    },
    dashboard: {
      title: `ダッシュボード | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud ワークスペースの契約プラン、クレジット残高、リセットカード、チーム共有状況を確認できます。",
      keywords:
        "OpenDesign ダッシュボード, プラン概要, クレジット残高, ワークスペース",
    },
    apiKeys: {
      title: `API キー管理 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud モデルに接続するための API キーの作成、コピー、失効を行います。",
      keywords: "API キー, キー管理, OpenDesign Cloud API",
    },
    team: {
      title: `チームメンバー | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud ワークスペースのメンバー、シート数、保留中の招待、権限を管理します。",
      keywords: "チームメンバー, ワークスペースシート, メンバー招待, 権限管理",
    },
    usageRecords: {
      title: `利用履歴 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud ワークスペースのモデル呼び出し履歴、トークン消費量、利用料金の詳細を確認できます。",
      keywords: "利用履歴, トークン消費, モデルログ, 料金内訳",
    },
    billingRecords: {
      title: `請求履歴 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud ワークスペースのサブスクリプション課金、チャージ、返金などの取引履歴を確認できます。",
      keywords: "請求履歴, 領収書, 支払い履歴, 取引明細",
    },
    billingOperation: {
      title: `請求処理ステータス | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud における特定の決済・請求処理の進行状況と詳細を確認します。",
      keywords: "請求処理, 決済ステータス, 取引詳細",
    },
    settings: {
      title: `ワークスペース設定 | ${BRAND_TITLE}`,
      description:
        "ワークスペース情報の更新、支払い方法・サブスクリプション管理、ワークスペース削除などの設定を行います。",
      keywords: "ワークスペース設定, サブスクリプション管理, 請求ポータル",
    },
    account: {
      title: `アカウント設定 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud の個人プロフィール確認とアカウント操作・ログアウトを管理します。",
      keywords: "アカウント設定, プロフィール, OpenDesign アカウント",
    },
    workspaceModels: {
      title: `モデルと料金 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud ワークスペースで利用可能な AI モデル一覧と公開トークン料金を確認できます。",
      keywords: "AI モデル一覧, モデル料金, トークン単価, OpenDesign モデル",
    },
    usageGuide: {
      title: `スタートガイド | ${BRAND_TITLE}`,
      description:
        "OpenDesign のサブスクリプション、モデル利用、残高課金の仕組みをわかりやすく案内します。",
      keywords: "OpenDesign ガイド, クイックスタート, 課金ガイド, モデル利用",
    },
    wallet: {
      title: `ウォレットと残高 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud のクレジット残高確認、チャージ、自動チャージ設定、クーポン適用を行います。",
      keywords: "ウォレット, 残高確認, チャージ, クーポン引き換え",
    },
    walletRecovery: {
      title: `請求の復旧 | ${BRAND_TITLE}`,
      description:
        "決済エラーや自動チャージ失敗を解消し、OpenDesign Cloud ワークスペースの利用を復旧します。",
      keywords: "請求復旧, 決済エラー解消, ワークスペース復旧",
    },
  },
  ko: {
    default: {
      title: BRAND_TITLE,
      description:
        "OpenDesign Cloud 워크스페이스, 구독 플랜, API 키, 모델 사용량 및 결제를 한곳에서 관리하세요.",
      keywords:
        "OpenDesign Cloud, AI 워크스페이스, API 키, 모델 사용량, 결제 관리",
    },
    docs: {
      title: `클라우드 API 및 모델 문서 | ${BRAND_TITLE}`,
      description:
        "하나의 API 키로 다양한 AI 모델을 호출하고 실제 토큰 사용량 기준으로 투명하게 과금되는 OpenDesign Cloud 문서를 확인하세요.",
      keywords: "OpenDesign Cloud 문서, AI 모델 API, 통합 API 키, 토큰 과금",
    },
    terms: {
      title: `서비스 이용약관 | ${BRAND_TITLE}`,
      description:
        "서비스 범위, 계정 보안, 허용된 사용 및 결제 정책을 포함한 OpenDesign Cloud 이용약관을 확인하세요.",
      keywords: "OpenDesign Cloud 이용약관, 서비스 약관, 결제 정책",
    },
    privacy: {
      title: `개인정보 처리방침 | ${BRAND_TITLE}`,
      description:
        "계정 인증, 모델 게이트웨이, 지갑 결제, API 키 및 보안 감사에서 OpenDesign Cloud의 개인정보 처리방침을 확인하세요.",
      keywords:
        "OpenDesign Cloud 개인정보 처리방침, 개인정보 보호, 데이터 보관",
    },
    reset: {
      title: `친구 초대하고 리셋 카드 받기 | ${BRAND_TITLE}`,
      description:
        "OpenDesign을 친구에게 공유하고 친구가 첫 적격 구독을 완료하면 두 사람 모두 사용 한도를 초기화하는 리셋 카드를 받습니다.",
      keywords: "OpenDesign 초대, 리셋 카드, 친구 추천, 한도 초기화",
    },
    artifact: {
      title: `공유 프로젝트 | ${BRAND_TITLE}`,
      description:
        "OpenDesign으로 제작되어 공유된 프로젝트를 미리 보고 댓글을 남길 수 있습니다.",
      keywords:
        "OpenDesign 공유 프로젝트, 실시간 미리보기, 인터랙티브 프로토타입, 디자인 피드백",
    },
    pricingEmbed: {
      title: `요금제 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 개인 및 팀 구독 플랜, 모델 크레딧, 좌석 옵션을 비교해 보세요.",
      keywords: "OpenDesign 요금제, 구독 플랜, 모델 크레딧, 팀 좌석",
    },
    login: {
      title: `로그인 | ${BRAND_TITLE}`,
      description:
        "이메일 또는 연동 계정으로 OpenDesign Cloud에 로그인하여 워크스페이스, 플랜, API 키에 액세스하세요.",
      keywords: "OpenDesign 로그인, 클라우드 로그인, 계정 접속",
    },
    forgotPassword: {
      title: `비밀번호 찾기 | ${BRAND_TITLE}`,
      description: "OpenDesign Cloud 계정의 비밀번호 재설정 링크를 요청하세요.",
      keywords: "비밀번호 찾기, 비밀번호 복구, OpenDesign Cloud",
    },
    register: {
      title: `계정 만들기 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 계정을 만들고 AI 디자인 모델, 워크스페이스 크레딧 및 API 키를 사용해 보세요.",
      keywords: "OpenDesign 회원가입, 계정 생성, 가입",
    },
    verifyEmail: {
      title: `이메일 인증 | ${BRAND_TITLE}`,
      description:
        "인증 코드를 입력해 이메일 주소를 확인하고 OpenDesign Cloud 계정을 활성화하세요.",
      keywords: "이메일 인증, 인증 코드, OpenDesign 계정",
    },
    resetPassword: {
      title: `비밀번호 재설정 | ${BRAND_TITLE}`,
      description:
        "비밀번호 재설정 링크를 통해 OpenDesign Cloud 계정의 새 비밀번호를 설정하세요.",
      keywords: "비밀번호 재설정, 새 비밀번호, OpenDesign 계정 복구",
    },
    cliActivate: {
      title: `CLI 기기 승인 | ${BRAND_TITLE}`,
      description:
        "브라우저에서 기기 승인을 확인하여 로컬 OpenDesign CLI를 클라우드 계정에 연결하세요.",
      keywords: "OpenDesign CLI, 기기 승인, CLI 로그인, 디바이스 활성화",
    },
    workspaceInvite: {
      title: `워크스페이스 초대 | ${BRAND_TITLE}`,
      description:
        "초대 세부 정보를 확인하고 OpenDesign Cloud 팀 워크스페이스에 참여하세요.",
      keywords: "워크스페이스 초대, 팀 참여, OpenDesign 협업",
    },
    workspaceInviteContinuation: {
      title: `워크스페이스 참여 계속하기 | ${BRAND_TITLE}`,
      description:
        "로그인을 완료한 후 OpenDesign Cloud 워크스페이스 초대를 자동으로 이어서 진행합니다.",
      keywords:
        "워크스페이스 초대 계속하기, 워크스페이스 참여, OpenDesign Cloud",
    },
    dashboard: {
      title: `대시보드 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 워크스페이스의 구독 플랜, 크레딧 잔액, 리셋 카드 및 팀 공유 현황을 확인하세요.",
      keywords: "OpenDesign 대시보드, 플랜 개요, 크레딧 잔액, 워크스페이스",
    },
    apiKeys: {
      title: `API 키 | ${BRAND_TITLE}`,
      description:
        "앱과 도구를 OpenDesign Cloud 모델에 연결할 API 키를 생성, 복사 및 폐기하세요.",
      keywords: "API 키, 키 관리, OpenDesign Cloud API",
    },
    team: {
      title: `팀 멤버 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 팀의 워크스페이스 멤버, 좌석, 대기 중인 초대 및 역할을 관리하세요.",
      keywords: "팀 멤버, 워크스페이스 좌석, 멤버 초대, 역할 관리",
    },
    usageRecords: {
      title: `사용 기록 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 워크스페이스의 모델 요청 로그, 토큰 사용량 및 비용 내역을 자세히 확인하세요.",
      keywords: "사용 기록, 토큰 사용량, 모델 로그, 비용 내역",
    },
    billingRecords: {
      title: `결제 내역 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 워크스페이스의 구독 결제, 충전, 환불 및 거래 내역을 확인하세요.",
      keywords: "결제 내역, 청구서, 결제 기록, 거래 내역",
    },
    billingOperation: {
      title: `결제 작업 상태 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud에서 특정 결제 또는 청구 작업의 처리 상태와 세부 정보를 확인하세요.",
      keywords: "결제 작업, 결제 상태, 거래 세부 정보",
    },
    settings: {
      title: `워크스페이스 설정 | ${BRAND_TITLE}`,
      description:
        "워크스페이스 정보 수정, 결제 수단 및 구독 포털 관리, 워크스페이스 수명 주기 설정을 진행하세요.",
      keywords: "워크스페이스 설정, 구독 관리, 결제 포털",
    },
    account: {
      title: `계정 설정 | ${BRAND_TITLE}`,
      description:
        "개인 OpenDesign Cloud 프로필을 확인하고 계정 설정 및 로그아웃을 관리하세요.",
      keywords: "계정 설정, 사용자 프로필, OpenDesign 계정",
    },
    workspaceModels: {
      title: `모델 및 요금 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 워크스페이스에서 지원하는 AI 모델 목록과 투명한 토큰 요금을 살펴보세요.",
      keywords: "AI 모델, 모델 요금, 토큰 단가, OpenDesign 모델",
    },
    usageGuide: {
      title: `시작 가이드 | ${BRAND_TITLE}`,
      description:
        "OpenDesign 구독, 모델 사용 및 크레딧 과금 방식을 빠르게 익히고 바로 디자인을 시작하세요.",
      keywords: "OpenDesign 가이드, 빠른 시작, 구독 결제, 모델 사용",
    },
    wallet: {
      title: `지갑 및 크레딧 | ${BRAND_TITLE}`,
      description:
        "OpenDesign Cloud 크레딧 잔액 확인, 충전, 자동 충전 설정 및 쿠폰 등록을 관리하세요.",
      keywords: "지갑, 크레딧 잔액, 충전, 쿠폰 등록",
    },
    walletRecovery: {
      title: `결제 복구 | ${BRAND_TITLE}`,
      description:
        "결제 실패 또는 자동 충전 문제를 해결하고 OpenDesign Cloud 워크스페이스 액세스를 복구하세요.",
      keywords: "결제 복구, 결제 실패, 워크스페이스 복구",
    },
  },
  de: {
    default: {
      title: BRAND_TITLE,
      description:
        "Verwalte deinen OpenDesign Cloud-Workspace, Abonnements, API-Schlüssel, Modellnutzung und Abrechnung an einem Ort.",
      keywords:
        "OpenDesign Cloud, KI-Workspace, API-Schlüssel, Modellnutzung, Abrechnung",
    },
    docs: {
      title: `Cloud-API- & Modelldokumentation | ${BRAND_TITLE}`,
      description:
        "Erfahre, wie OpenDesign Cloud funktioniert: mehrere KI-Modelle mit einem API-Schlüssel, transparente Preise und echte Token-Abrechnung.",
      keywords:
        "OpenDesign Cloud Dokumentation, KI-Modell-API, API-Schlüssel, Token-Abrechnung",
    },
    terms: {
      title: `Nutzungsbedingungen | ${BRAND_TITLE}`,
      description:
        "Lies die Nutzungsbedingungen von OpenDesign Cloud zu Leistungsumfang, Kontosicherheit, zulässiger Nutzung und Abrechnung.",
      keywords:
        "OpenDesign Cloud Nutzungsbedingungen, AGB, Abrechnungsrichtlinie",
    },
    privacy: {
      title: `Datenschutzrichtlinie | ${BRAND_TITLE}`,
      description:
        "Lies die Datenschutzrichtlinie von OpenDesign Cloud zu Datenerhebung, Nutzungsabrechnung, Speicherfristen und Betroffenenrechten.",
      keywords:
        "OpenDesign Cloud Datenschutz, Datenschutzrichtlinie, Datenschutzrechte",
    },
    reset: {
      title: `Freunde einladen & Reset-Karten verdienen | ${BRAND_TITLE}`,
      description:
        "Teile OpenDesign mit Freunden. Nach dem ersten berechtigten Abo erhalten beide eine Reset-Karte zum Zurücksetzen von Nutzungslimits.",
      keywords:
        "OpenDesign Empfehlung, Reset-Karten, Freunde einladen, Limit zurücksetzen",
    },
    artifact: {
      title: `Geteiltes Projekt | ${BRAND_TITLE}`,
      description:
        "Sieh dir ein mit OpenDesign geteiltes Projekt in der Vorschau an und hinterlasse Kommentare.",
      keywords:
        "OpenDesign geteiltes Projekt, Live-Vorschau, interaktiver Prototyp, Design-Feedback",
    },
    pricingEmbed: {
      title: `Tarife & Preise | ${BRAND_TITLE}`,
      description:
        "Vergleiche OpenDesign Cloud-Abonnements, Modellguthaben und Team-Lizenzen.",
      keywords: "OpenDesign Preise, Abonnements, Modellguthaben, Team-Lizenzen",
    },
    login: {
      title: `Anmelden | ${BRAND_TITLE}`,
      description:
        "Melde dich per E-Mail oder verknüpftem Konto bei OpenDesign Cloud an, um auf Workspace, Tarife und API-Schlüssel zuzugreifen.",
      keywords: "OpenDesign Anmeldung, Cloud Login, Kontozugriff",
    },
    forgotPassword: {
      title: `Passwort vergessen | ${BRAND_TITLE}`,
      description:
        "Fordere einen Link zum Zurücksetzen deines OpenDesign Cloud-Passworts an.",
      keywords:
        "Passwort vergessen, Passwort wiederherstellen, OpenDesign Cloud",
    },
    register: {
      title: `Konto erstellen | ${BRAND_TITLE}`,
      description:
        "Erstelle ein OpenDesign Cloud-Konto für KI-Designmodelle, Workspace-Guthaben und API-Schlüssel.",
      keywords: "OpenDesign Registrierung, Konto erstellen, registrieren",
    },
    verifyEmail: {
      title: `E-Mail bestätigen | ${BRAND_TITLE}`,
      description:
        "Gib deinen Bestätigungscode ein, um deine E-Mail-Adresse zu verifizieren und dein OpenDesign Cloud-Konto zu aktivieren.",
      keywords: "E-Mail bestätigen, Verifizierung, OpenDesign Konto",
    },
    resetPassword: {
      title: `Passwort zurücksetzen | ${BRAND_TITLE}`,
      description:
        "Lege über deinen Reset-Link ein neues Passwort für dein OpenDesign Cloud-Konto fest.",
      keywords:
        "Passwort zurücksetzen, neues Passwort, OpenDesign Kontowiederherstellung",
    },
    cliActivate: {
      title: `CLI autorisieren | ${BRAND_TITLE}`,
      description:
        "Bestätige die Geräteautorisierung im Browser, um deine lokale OpenDesign CLI mit deinem Cloud-Konto zu verbinden.",
      keywords: "OpenDesign CLI, Gerät autorisieren, CLI-Anmeldung",
    },
    workspaceInvite: {
      title: `Workspace-Einladung | ${BRAND_TITLE}`,
      description:
        "Prüfe deine Einladungsdetails und tritt einem Team-Workspace in OpenDesign Cloud bei.",
      keywords:
        "Workspace-Einladung, Team beitreten, OpenDesign Zusammenarbeit",
    },
    workspaceInviteContinuation: {
      title: `Workspace-Beitritt fortsetzen | ${BRAND_TITLE}`,
      description:
        "Setze deine OpenDesign Cloud-Workspace-Einladung nach der Anmeldung automatisch fort.",
      keywords:
        "Workspace-Einladung fortsetzen, Workspace beitreten, OpenDesign Cloud",
    },
    dashboard: {
      title: `Dashboard | ${BRAND_TITLE}`,
      description:
        "Sieh dir Tarif, Guthaben, Reset-Karten und Team-Übersicht deines OpenDesign Cloud-Workspace an.",
      keywords: "OpenDesign Dashboard, Tarifübersicht, Guthaben, Workspace",
    },
    apiKeys: {
      title: `API-Schlüssel | ${BRAND_TITLE}`,
      description:
        "Erstelle, kopiere und widerrufe API-Schlüssel, um deine Apps und Tools mit OpenDesign Cloud-Modellen zu verbinden.",
      keywords: "API-Schlüssel, Schlüssel verwalten, OpenDesign Cloud API",
    },
    team: {
      title: `Teammitglieder | ${BRAND_TITLE}`,
      description:
        "Verwalte Mitglieder, Lizenzen, offene Einladungen und Rollen in deinem OpenDesign Cloud-Team.",
      keywords: "Teammitglieder, Lizenzen, Mitglieder einladen, Rollen",
    },
    usageRecords: {
      title: `Nutzungsprotokoll | ${BRAND_TITLE}`,
      description:
        "Prüfe detaillierte Modellanfragen, Token-Verbrauch und Nutzungskosten deines OpenDesign Cloud-Workspace.",
      keywords:
        "Nutzungsprotokoll, Token-Verbrauch, Modell-Logs, Kostenübersicht",
    },
    billingRecords: {
      title: `Abrechnungsverlauf | ${BRAND_TITLE}`,
      description:
        "Sieh dir Abonnementgebühren, Aufladungen, Erstattungen und Transaktionen deines OpenDesign Cloud-Workspace an.",
      keywords:
        "Abrechnungsverlauf, Rechnungen, Zahlungshistorie, Transaktionen",
    },
    billingOperation: {
      title: `Abrechnungsstatus | ${BRAND_TITLE}`,
      description:
        "Prüfe den Bearbeitungsstatus und Details eines bestimmten Zahlungs- oder Abrechnungsvorgangs in OpenDesign Cloud.",
      keywords: "Abrechnungsvorgang, Zahlungsstatus, Transaktionsdetails",
    },
    settings: {
      title: `Workspace-Einstellungen | ${BRAND_TITLE}`,
      description:
        "Aktualisiere Workspace-Daten, verwalte Zahlungsmethoden und Abos oder konfiguriere Workspace-Lebenszyklusoptionen.",
      keywords: "Workspace-Einstellungen, Abo-Verwaltung, Abrechnungsportal",
    },
    account: {
      title: `Kontoeinstellungen | ${BRAND_TITLE}`,
      description:
        "Sieh dir dein persönliches OpenDesign Cloud-Profil an und verwalte Kontooptionen.",
      keywords: "Kontoeinstellungen, Benutzerprofil, OpenDesign Konto",
    },
    workspaceModels: {
      title: `Modelle & Preise | ${BRAND_TITLE}`,
      description:
        "Entdecke verfügbare KI-Modelle und transparente Token-Preise für deinen OpenDesign Cloud-Workspace.",
      keywords: "KI-Modelle, Modellpreise, Token-Preise, OpenDesign Modelle",
    },
    usageGuide: {
      title: `Erste Schritte | ${BRAND_TITLE}`,
      description:
        "Erfahre, wie OpenDesign-Abos, Modellzugriff und Guthaben funktionieren, damit du sofort mit dem Design starten kannst.",
      keywords: "OpenDesign Anleitung, Schnellstart, Abrechnung, Modellnutzung",
    },
    wallet: {
      title: `Wallet & Guthaben | ${BRAND_TITLE}`,
      description:
        "Prüfe dein OpenDesign Cloud-Guthaben, lade Geld auf, richte automatisches Aufladen ein und löse Gutscheine ein.",
      keywords: "Wallet, Guthaben, aufladen, Gutschein einlösen",
    },
    walletRecovery: {
      title: `Zahlungswiederherstellung | ${BRAND_TITLE}`,
      description:
        "Behebe fehlgeschlagene Zahlungen oder Auto-Aufladungsprobleme und stelle deinen OpenDesign Cloud-Zugang wieder her.",
      keywords:
        "Zahlungswiederherstellung, Zahlung fehlgeschlagen, Workspace wiederherstellen",
    },
  },
  fr: {
    default: {
      title: BRAND_TITLE,
      description:
        "Gérez votre espace de travail OpenDesign Cloud, vos abonnements, vos clés API, votre consommation de modèles et votre facturation au même endroit.",
      keywords:
        "OpenDesign Cloud, espace IA, clés API, utilisation modèles, facturation",
    },
    docs: {
      title: `Documentation API et modèles | ${BRAND_TITLE}`,
      description:
        "Découvrez OpenDesign Cloud : accédez à plusieurs modèles IA avec une seule clé API, des tarifs transparents et une facturation au token réel.",
      keywords:
        "documentation OpenDesign Cloud, API modèles IA, clé API unifiée, facturation tokens",
    },
    terms: {
      title: `Conditions d'utilisation | ${BRAND_TITLE}`,
      description:
        "Consultez les conditions d'utilisation d'OpenDesign Cloud : périmètre du service, sécurité du compte, usage acceptable et facturation.",
      keywords:
        "conditions OpenDesign Cloud, conditions d'utilisation, politique de facturation",
    },
    privacy: {
      title: `Politique de confidentialité | ${BRAND_TITLE}`,
      description:
        "Consultez la politique de confidentialité d'OpenDesign Cloud concernant la collecte des données, la facturation, la conservation et vos droits.",
      keywords:
        "confidentialité OpenDesign Cloud, politique de confidentialité, protection des données",
    },
    reset: {
      title: `Invitez des amis et gagnez des cartes reset | ${BRAND_TITLE}`,
      description:
        "Partagez OpenDesign avec vos amis. Après leur premier abonnement éligible, chacun reçoit une carte reset pour réinitialiser ses limites.",
      keywords:
        "parrainage OpenDesign, cartes reset, inviter des amis, réinitialisation quota",
    },
    artifact: {
      title: `Projet partagé | ${BRAND_TITLE}`,
      description:
        "Prévisualisez et commentez un projet partagé créé avec OpenDesign.",
      keywords:
        "projet partagé OpenDesign, aperçu en direct, prototype interactif, commentaires design",
    },
    pricingEmbed: {
      title: `Offres et tarifs | ${BRAND_TITLE}`,
      description:
        "Comparez les abonnements OpenDesign Cloud, les crédits modèles et les options de sièges d'équipe.",
      keywords:
        "tarifs OpenDesign, abonnements, crédits modèles, sièges équipe",
    },
    login: {
      title: `Connexion | ${BRAND_TITLE}`,
      description:
        "Connectez-vous à votre compte OpenDesign Cloud par e-mail ou fournisseur associé pour accéder à votre espace, vos offres et vos clés API.",
      keywords: "connexion OpenDesign, connexion cloud, accès compte",
    },
    forgotPassword: {
      title: `Mot de passe oublié | ${BRAND_TITLE}`,
      description:
        "Demandez un lien de réinitialisation de mot de passe pour votre compte OpenDesign Cloud.",
      keywords:
        "mot de passe oublié, récupération mot de passe, OpenDesign Cloud",
    },
    register: {
      title: `Créer un compte | ${BRAND_TITLE}`,
      description:
        "Créez un compte OpenDesign Cloud pour utiliser les modèles de design IA, gérer vos crédits et générer des clés API.",
      keywords: "inscription OpenDesign, créer un compte, s'inscrire",
    },
    verifyEmail: {
      title: `Vérifier l'e-mail | ${BRAND_TITLE}`,
      description:
        "Saisissez votre code de vérification pour confirmer votre adresse e-mail et activer votre compte OpenDesign Cloud.",
      keywords: "vérifier e-mail, code de vérification, compte OpenDesign",
    },
    resetPassword: {
      title: `Réinitialiser le mot de passe | ${BRAND_TITLE}`,
      description:
        "Définissez un nouveau mot de passe pour votre compte OpenDesign Cloud via votre lien de réinitialisation.",
      keywords:
        "réinitialiser mot de passe, nouveau mot de passe, récupération compte",
    },
    cliActivate: {
      title: `Autoriser la CLI | ${BRAND_TITLE}`,
      description:
        "Confirmez l'autorisation de l'appareil dans votre navigateur pour connecter votre CLI OpenDesign locale à votre compte cloud.",
      keywords: "OpenDesign CLI, autoriser appareil, connexion CLI",
    },
    workspaceInvite: {
      title: `Invitation à un espace de travail | ${BRAND_TITLE}`,
      description:
        "Consultez les détails de votre invitation et rejoignez un espace de travail d'équipe sur OpenDesign Cloud.",
      keywords:
        "invitation espace de travail, rejoindre équipe, collaboration OpenDesign",
    },
    workspaceInviteContinuation: {
      title: `Poursuivre l'adhésion à l'espace | ${BRAND_TITLE}`,
      description:
        "Reprenez automatiquement votre invitation à l'espace de travail OpenDesign Cloud après votre connexion.",
      keywords:
        "reprendre invitation, rejoindre espace de travail, OpenDesign Cloud",
    },
    dashboard: {
      title: `Tableau de bord | ${BRAND_TITLE}`,
      description:
        "Consultez votre offre, votre solde de crédits, vos cartes reset et l'aperçu du partage d'équipe dans OpenDesign Cloud.",
      keywords:
        "tableau de bord OpenDesign, aperçu offre, solde crédits, espace de travail",
    },
    apiKeys: {
      title: `Clés API | ${BRAND_TITLE}`,
      description:
        "Créez, copiez et révoquez des clés API pour connecter vos applications et outils aux modèles OpenDesign Cloud.",
      keywords: "clés API, gestion des clés, OpenDesign Cloud API",
    },
    team: {
      title: `Membres de l'équipe | ${BRAND_TITLE}`,
      description:
        "Gérez les membres de l'espace de travail, les sièges, les invitations en attente et les rôles de votre équipe OpenDesign Cloud.",
      keywords:
        "membres équipe, sièges espace de travail, inviter membres, rôles",
    },
    usageRecords: {
      title: `Historique d'utilisation | ${BRAND_TITLE}`,
      description:
        "Consultez les journaux détaillés d'appels de modèles, la consommation de tokens et les coûts de votre espace OpenDesign Cloud.",
      keywords:
        "historique utilisation, consommation tokens, journaux modèles, détail des coûts",
    },
    billingRecords: {
      title: `Historique de facturation | ${BRAND_TITLE}`,
      description:
        "Consultez les paiements d'abonnement, recharges, remboursements et transactions de votre espace OpenDesign Cloud.",
      keywords: "facturation, factures, historique paiements, transactions",
    },
    billingOperation: {
      title: `Statut de facturation | ${BRAND_TITLE}`,
      description:
        "Vérifiez l'état d'avancement et les détails d'une opération de paiement ou de facturation sur OpenDesign Cloud.",
      keywords: "opération facturation, statut paiement, détails transaction",
    },
    settings: {
      title: `Paramètres de l'espace de travail | ${BRAND_TITLE}`,
      description:
        "Modifiez les informations de l'espace de travail, gérez les moyens de paiement et abonnements ou configurez le cycle de vie.",
      keywords:
        "paramètres espace de travail, gestion abonnement, portail facturation",
    },
    account: {
      title: `Paramètres du compte | ${BRAND_TITLE}`,
      description:
        "Consultez votre profil personnel OpenDesign Cloud et gérez les options de votre compte.",
      keywords: "paramètres compte, profil utilisateur, compte OpenDesign",
    },
    workspaceModels: {
      title: `Modèles et tarifs | ${BRAND_TITLE}`,
      description:
        "Parcourez les modèles IA disponibles et la tarification transparente au token dans votre espace OpenDesign Cloud.",
      keywords: "modèles IA, tarifs modèles, prix tokens, modèles OpenDesign",
    },
    usageGuide: {
      title: `Guide de démarrage | ${BRAND_TITLE}`,
      description:
        "Découvrez comment fonctionnent les abonnements, l'accès aux modèles et les crédits OpenDesign pour démarrer rapidement.",
      keywords:
        "guide OpenDesign, démarrage rapide, facturation, utilisation modèles",
    },
    wallet: {
      title: `Portefeuille et crédits | ${BRAND_TITLE}`,
      description:
        "Consultez votre solde OpenDesign Cloud, rechargez votre compte, configurez la recharge automatique et utilisez des coupons.",
      keywords: "portefeuille, solde crédits, recharge, code promo",
    },
    walletRecovery: {
      title: `Régularisation de paiement | ${BRAND_TITLE}`,
      description:
        "Résolvez les échecs de paiement ou de recharge automatique et rétablissez l'accès à votre espace OpenDesign Cloud.",
      keywords:
        "régularisation paiement, échec paiement, rétablir espace de travail",
    },
  },
  es: {
    default: {
      title: BRAND_TITLE,
      description:
        "Administra tu espacio de trabajo de OpenDesign Cloud, planes de suscripción, claves API, uso de modelos y facturación en un solo lugar.",
      keywords:
        "OpenDesign Cloud, espacio de trabajo IA, claves API, uso de modelos, facturación",
    },
    docs: {
      title: `Documentación de API y modelos | ${BRAND_TITLE}`,
      description:
        "Descubre cómo funciona OpenDesign Cloud: accede a varios modelos de IA con una sola clave API, precios transparentes y cobro por tokens reales.",
      keywords:
        "documentación OpenDesign Cloud, API modelos IA, clave API unificada, cobro por tokens",
    },
    terms: {
      title: `Términos de servicio | ${BRAND_TITLE}`,
      description:
        "Lee los Términos de servicio de OpenDesign Cloud sobre alcance del servicio, seguridad de la cuenta, uso aceptable y facturación.",
      keywords:
        "términos OpenDesign Cloud, términos de servicio, política de facturación",
    },
    privacy: {
      title: `Política de Privacidad | ${BRAND_TITLE}`,
      description:
        "Consulta la Política de Privacidad de OpenDesign Cloud sobre recopilación de datos, medición de uso, retención y derechos de privacidad.",
      keywords:
        "privacidad OpenDesign Cloud, política de privacidad, protección de datos",
    },
    reset: {
      title: `Invita amigos y gana tarjetas de reinicio | ${BRAND_TITLE}`,
      description:
        "Comparte OpenDesign con tus amigos. Tras su primera suscripción elegible, ambos obtienen una tarjeta de reinicio para renovar límites de uso.",
      keywords:
        "referidos OpenDesign, tarjetas de reinicio, invitar amigos, reiniciar límites",
    },
    artifact: {
      title: `Proyecto compartido | ${BRAND_TITLE}`,
      description:
        "Previsualiza y comenta un proyecto compartido creado con OpenDesign.",
      keywords:
        "proyecto compartido OpenDesign, vista previa, prototipo interactivo, comentarios de diseño",
    },
    pricingEmbed: {
      title: `Planes y precios | ${BRAND_TITLE}`,
      description:
        "Compara planes de suscripción, créditos de modelos y asientos de equipo de OpenDesign Cloud.",
      keywords:
        "precios OpenDesign, planes de suscripción, créditos de modelos, asientos de equipo",
    },
    login: {
      title: `Iniciar sesión | ${BRAND_TITLE}`,
      description:
        "Inicia sesión en OpenDesign Cloud con tu correo o proveedor vinculado para acceder a tu espacio de trabajo, planes y claves API.",
      keywords: "iniciar sesión OpenDesign, acceso cloud, cuenta OpenDesign",
    },
    forgotPassword: {
      title: `¿Olvidaste tu contraseña? | ${BRAND_TITLE}`,
      description:
        "Solicita un enlace de restablecimiento de contraseña para tu cuenta de OpenDesign Cloud.",
      keywords: "olvidé contraseña, recuperar contraseña, OpenDesign Cloud",
    },
    register: {
      title: `Crear cuenta | ${BRAND_TITLE}`,
      description:
        "Crea una cuenta de OpenDesign Cloud para usar modelos de diseño con IA, gestionar créditos y generar claves API.",
      keywords: "registro OpenDesign, crear cuenta, registrarse",
    },
    verifyEmail: {
      title: `Verificar correo | ${BRAND_TITLE}`,
      description:
        "Introduce tu código de verificación para confirmar tu correo electrónico y activar tu cuenta de OpenDesign Cloud.",
      keywords: "verificar correo, verificación de email, cuenta OpenDesign",
    },
    resetPassword: {
      title: `Restablecer contraseña | ${BRAND_TITLE}`,
      description:
        "Establece una nueva contraseña para tu cuenta de OpenDesign Cloud mediante tu enlace de restablecimiento.",
      keywords:
        "restablecer contraseña, nueva contraseña, recuperación de cuenta",
    },
    cliActivate: {
      title: `Autorizar CLI | ${BRAND_TITLE}`,
      description:
        "Confirma y aprueba la autorización del dispositivo para conectar tu OpenDesign CLI local a tu cuenta en la nube.",
      keywords: "OpenDesign CLI, autorizar dispositivo, inicio sesión CLI",
    },
    workspaceInvite: {
      title: `Invitación al espacio de trabajo | ${BRAND_TITLE}`,
      description:
        "Revisa los detalles de tu invitación y únete a un espacio de trabajo en equipo en OpenDesign Cloud.",
      keywords:
        "invitación espacio de trabajo, unirse al equipo, colaboración OpenDesign",
    },
    workspaceInviteContinuation: {
      title: `Continuar unión al espacio | ${BRAND_TITLE}`,
      description:
        "Retoma tu invitación al espacio de trabajo de OpenDesign Cloud tras completar el inicio de sesión.",
      keywords: "continuar invitación, unirse al espacio, OpenDesign Cloud",
    },
    dashboard: {
      title: `Panel de control | ${BRAND_TITLE}`,
      description:
        "Consulta el plan de tu espacio de trabajo, saldo de créditos, tarjetas de reinicio y resumen compartido del equipo en OpenDesign Cloud.",
      keywords:
        "panel OpenDesign, resumen de plan, saldo de créditos, espacio de trabajo",
    },
    apiKeys: {
      title: `Claves API | ${BRAND_TITLE}`,
      description:
        "Crea, copia y revoca claves API para conectar tus aplicaciones y herramientas a los modelos de OpenDesign Cloud.",
      keywords: "claves API, gestionar claves, OpenDesign Cloud API",
    },
    team: {
      title: `Miembros del equipo | ${BRAND_TITLE}`,
      description:
        "Administra miembros del espacio de trabajo, asientos, invitaciones pendientes y roles en tu equipo de OpenDesign Cloud.",
      keywords: "miembros del equipo, asientos, invitar miembros, roles",
    },
    usageRecords: {
      title: `Registros de uso | ${BRAND_TITLE}`,
      description:
        "Revisa registros detallados de solicitudes de modelos, consumo de tokens y costos de uso en tu espacio de OpenDesign Cloud.",
      keywords:
        "registros de uso, consumo de tokens, logs de modelos, detalle de costos",
    },
    billingRecords: {
      title: `Historial de facturación | ${BRAND_TITLE}`,
      description:
        "Consulta cargos de suscripción, recargas, reembolsos e historial de transacciones de tu espacio de trabajo en OpenDesign Cloud.",
      keywords: "historial de facturación, facturas, pagos, transacciones",
    },
    billingOperation: {
      title: `Estado de operación de cobro | ${BRAND_TITLE}`,
      description:
        "Consulta el estado de procesamiento y los detalles de una operación de pago o facturación en OpenDesign Cloud.",
      keywords: "operación de cobro, estado de pago, detalles de transacción",
    },
    settings: {
      title: `Configuración del espacio de trabajo | ${BRAND_TITLE}`,
      description:
        "Actualiza los datos del espacio de trabajo, gestiona métodos de pago y suscripciones o configura el ciclo de vida del espacio.",
      keywords:
        "configuración espacio de trabajo, gestión suscripción, portal de facturación",
    },
    account: {
      title: `Configuración de la cuenta | ${BRAND_TITLE}`,
      description:
        "Consulta tu perfil personal de OpenDesign Cloud y administra las opciones de tu cuenta.",
      keywords: "configuración de cuenta, perfil de usuario, cuenta OpenDesign",
    },
    workspaceModels: {
      title: `Modelos y precios | ${BRAND_TITLE}`,
      description:
        "Explora los modelos de IA disponibles y los precios transparentes por token en tu espacio de OpenDesign Cloud.",
      keywords:
        "modelos IA, precios de modelos, tarifas de tokens, modelos OpenDesign",
    },
    usageGuide: {
      title: `Guía de inicio | ${BRAND_TITLE}`,
      description:
        "Aprende cómo funcionan las suscripciones, el acceso a modelos y el saldo de créditos en OpenDesign para empezar de inmediato.",
      keywords: "guía OpenDesign, inicio rápido, facturación, uso de modelos",
    },
    wallet: {
      title: `Billetera y créditos | ${BRAND_TITLE}`,
      description:
        "Consulta tu saldo de créditos en OpenDesign Cloud, añade fondos, configura recargas automáticas y canjea cupones.",
      keywords: "billetera, saldo de créditos, recargar, canjear cupón",
    },
    walletRecovery: {
      title: `Recuperación de facturación | ${BRAND_TITLE}`,
      description:
        "Resuelve pagos fallidos o problemas de recarga automática y restablece el acceso a tu espacio de OpenDesign Cloud.",
      keywords: "recuperación de pago, pago fallido, restablecer espacio",
    },
  },
  pt: {
    default: {
      title: BRAND_TITLE,
      description:
        "Gerencie seu espaço de trabalho OpenDesign Cloud, planos de assinatura, chaves de API, uso de modelos e faturamento em um só lugar.",
      keywords:
        "OpenDesign Cloud, espaço de trabalho IA, chaves API, uso de modelos, faturamento",
    },
    docs: {
      title: `Documentação de API e modelos | ${BRAND_TITLE}`,
      description:
        "Saiba como funciona o OpenDesign Cloud: acesse vários modelos de IA com uma chave de API, preços transparentes e cobrança por tokens reais.",
      keywords:
        "documentação OpenDesign Cloud, API modelos IA, chave API unificada, cobrança por tokens",
    },
    terms: {
      title: `Termos de Serviço | ${BRAND_TITLE}`,
      description:
        "Leia os Termos de Serviço do OpenDesign Cloud sobre escopo do serviço, segurança da conta, uso aceitável e regras de cobrança.",
      keywords:
        "termos OpenDesign Cloud, termos de serviço, política de faturamento",
    },
    privacy: {
      title: `Política de Privacidade | ${BRAND_TITLE}`,
      description:
        "Leia a Política de Privacidade do OpenDesign Cloud sobre coleta de dados, medição de uso, retenção e seus direitos de privacidade.",
      keywords:
        "privacidade OpenDesign Cloud, política de privacidade, proteção de dados",
    },
    reset: {
      title: `Convide amigos e ganhe cartões de reset | ${BRAND_TITLE}`,
      description:
        "Compartilhe o OpenDesign com amigos. Após a primeira assinatura elegível, cada um ganha um cartão de reset para renovar os limites de uso.",
      keywords:
        "indicação OpenDesign, cartões de reset, convidar amigos, renovar limite",
    },
    artifact: {
      title: `Projeto compartilhado | ${BRAND_TITLE}`,
      description:
        "Visualize e comente um projeto compartilhado criado com o OpenDesign.",
      keywords:
        "projeto compartilhado OpenDesign, pré-visualização, protótipo interativo, feedback de design",
    },
    pricingEmbed: {
      title: `Planos e preços | ${BRAND_TITLE}`,
      description:
        "Compare planos de assinatura, créditos de modelos e opções de assentos de equipe no OpenDesign Cloud.",
      keywords:
        "preços OpenDesign, planos de assinatura, créditos de modelos, assentos de equipe",
    },
    login: {
      title: `Entrar | ${BRAND_TITLE}`,
      description:
        "Entre na sua conta OpenDesign Cloud com e-mail ou provedor vinculado para acessar seu espaço de trabalho, planos e chaves de API.",
      keywords: "entrar OpenDesign, login cloud, acesso à conta",
    },
    forgotPassword: {
      title: `Esqueci minha senha | ${BRAND_TITLE}`,
      description:
        "Solicite um link de redefinição de senha para sua conta OpenDesign Cloud.",
      keywords: "esqueci minha senha, recuperação de senha, OpenDesign Cloud",
    },
    register: {
      title: `Criar conta | ${BRAND_TITLE}`,
      description:
        "Crie uma conta OpenDesign Cloud para usar modelos de design com IA, gerenciar créditos e gerar chaves de API.",
      keywords: "cadastro OpenDesign, criar conta, registrar",
    },
    verifyEmail: {
      title: `Verificar e-mail | ${BRAND_TITLE}`,
      description:
        "Digite o código de verificação para confirmar seu e-mail e ativar sua conta OpenDesign Cloud.",
      keywords: "verificar e-mail, confirmação de e-mail, conta OpenDesign",
    },
    resetPassword: {
      title: `Redefinir senha | ${BRAND_TITLE}`,
      description:
        "Defina uma nova senha para sua conta OpenDesign Cloud usando o link de redefinição.",
      keywords: "redefinir senha, nova senha, recuperação de conta",
    },
    cliActivate: {
      title: `Autorizar CLI | ${BRAND_TITLE}`,
      description:
        "Confirme e aprove a autorização do dispositivo para conectar sua OpenDesign CLI local à sua conta na nuvem.",
      keywords: "OpenDesign CLI, autorizar dispositivo, login CLI",
    },
    workspaceInvite: {
      title: `Convite para espaço de trabalho | ${BRAND_TITLE}`,
      description:
        "Revise os detalhes do convite e entre em um espaço de trabalho de equipe no OpenDesign Cloud.",
      keywords:
        "convite espaço de trabalho, entrar na equipe, colaboração OpenDesign",
    },
    workspaceInviteContinuation: {
      title: `Continuar entrada no espaço | ${BRAND_TITLE}`,
      description:
        "Retome automaticamente seu convite para o espaço de trabalho OpenDesign Cloud após concluir o login.",
      keywords: "continuar convite, entrar no espaço, OpenDesign Cloud",
    },
    dashboard: {
      title: `Painel | ${BRAND_TITLE}`,
      description:
        "Veja seu plano, saldo de créditos, cartões de reset e resumo de compartilhamento da equipe no OpenDesign Cloud.",
      keywords:
        "painel OpenDesign, resumo do plano, saldo de créditos, espaço de trabalho",
    },
    apiKeys: {
      title: `Chaves de API | ${BRAND_TITLE}`,
      description:
        "Crie, copie e revogue chaves de API para conectar seus aplicativos e ferramentas aos modelos do OpenDesign Cloud.",
      keywords: "chaves de API, gerenciar chaves, OpenDesign Cloud API",
    },
    team: {
      title: `Membros da equipe | ${BRAND_TITLE}`,
      description:
        "Gerencie membros do espaço de trabalho, assentos, convites pendentes e funções na sua equipe OpenDesign Cloud.",
      keywords: "membros da equipe, assentos, convidar membros, funções",
    },
    usageRecords: {
      title: `Registros de uso | ${BRAND_TITLE}`,
      description:
        "Consulte logs detalhados de solicitações de modelos, consumo de tokens e custos no seu espaço OpenDesign Cloud.",
      keywords:
        "registros de uso, consumo de tokens, logs de modelos, detalhamento de custos",
    },
    billingRecords: {
      title: `Histórico de faturamento | ${BRAND_TITLE}`,
      description:
        "Veja cobranças de assinatura, recargas, reembolsos e histórico de transações do seu espaço OpenDesign Cloud.",
      keywords: "histórico de faturamento, faturas, pagamentos, transações",
    },
    billingOperation: {
      title: `Status da operação de cobrança | ${BRAND_TITLE}`,
      description:
        "Verifique o andamento e os detalhes de uma operação específica de pagamento ou faturamento no OpenDesign Cloud.",
      keywords:
        "operação de cobrança, status do pagamento, detalhes da transação",
    },
    settings: {
      title: `Configurações do espaço de trabalho | ${BRAND_TITLE}`,
      description:
        "Atualize os dados do espaço de trabalho, gerencie métodos de pagamento e assinaturas ou configure o ciclo de vida.",
      keywords:
        "configurações espaço de trabalho, gerenciar assinatura, portal de cobrança",
    },
    account: {
      title: `Configurações da conta | ${BRAND_TITLE}`,
      description:
        "Veja seu perfil pessoal do OpenDesign Cloud e gerencie as opções da sua conta.",
      keywords: "configurações da conta, perfil do usuário, conta OpenDesign",
    },
    workspaceModels: {
      title: `Modelos e preços | ${BRAND_TITLE}`,
      description:
        "Explore os modelos de IA disponíveis e os preços transparentes por token no seu espaço OpenDesign Cloud.",
      keywords:
        "modelos IA, preços de modelos, tarifas de tokens, modelos OpenDesign",
    },
    usageGuide: {
      title: `Guia de início | ${BRAND_TITLE}`,
      description:
        "Entenda como funcionam assinaturas, acesso a modelos e saldo de créditos no OpenDesign para começar a criar agora.",
      keywords: "guia OpenDesign, início rápido, faturamento, uso de modelos",
    },
    wallet: {
      title: `Carteira e créditos | ${BRAND_TITLE}`,
      description:
        "Consulte seu saldo no OpenDesign Cloud, adicione fundos, configure recarga automática e resgate cupons.",
      keywords: "carteira, saldo de créditos, recarga, resgatar cupom",
    },
    walletRecovery: {
      title: `Recuperação de pagamento | ${BRAND_TITLE}`,
      description:
        "Resolva falhas de pagamento ou recarga automática e restaure o acesso ao seu espaço OpenDesign Cloud.",
      keywords:
        "recuperação de pagamento, pagamento recusado, restaurar espaço",
    },
  },
  ru: {
    default: {
      title: BRAND_TITLE,
      description:
        "Управляйте рабочим пространством OpenDesign Cloud, подписками, API-ключами, расходом моделей и платежами в одном месте.",
      keywords:
        "OpenDesign Cloud, рабочее пространство ИИ, API-ключи, расход моделей, биллинг",
    },
    docs: {
      title: `Документация API и моделей | ${BRAND_TITLE}`,
      description:
        "Узнайте, как работает OpenDesign Cloud: доступ ко множеству ИИ-моделей через один API-ключ, прозрачные тарифы и оплата по реальным токенам.",
      keywords:
        "документация OpenDesign Cloud, API ИИ-моделей, единый API-ключ, оплата по токенам",
    },
    terms: {
      title: `Условия использования | ${BRAND_TITLE}`,
      description:
        "Ознакомьтесь с Условиями использования OpenDesign Cloud: описание сервиса, безопасность аккаунта, правила использования и биллинга.",
      keywords:
        "условия OpenDesign Cloud, пользовательское соглашение, политика биллинга",
    },
    privacy: {
      title: `Политика конфиденциальности | ${BRAND_TITLE}`,
      description:
        "Ознакомьтесь с Политикой конфиденциальности OpenDesign Cloud: сбор данных, учёт использования, сроки хранения и ваши права.",
      keywords:
        "конфиденциальность OpenDesign Cloud, политика конфиденциальности, защита данных",
    },
    reset: {
      title: `Приглашайте друзей и получайте карты сброса | ${BRAND_TITLE}`,
      description:
        "Поделитесь OpenDesign с друзьями. После первой подходящей подписки друга вы оба получите карту сброса лимитов использования.",
      keywords:
        "реферальная программа OpenDesign, карты сброса, пригласить друзей, сброс лимитов",
    },
    artifact: {
      title: `Общий проект | ${BRAND_TITLE}`,
      description:
        "Просматривайте и комментируйте опубликованный проект, созданный в OpenDesign.",
      keywords:
        "общий проект OpenDesign, предпросмотр, интерактивный прототип, комментарии к дизайну",
    },
    pricingEmbed: {
      title: `Тарифы и планы | ${BRAND_TITLE}`,
      description:
        "Сравните планы подписки OpenDesign Cloud, лимиты кредитов на модели и командные места.",
      keywords:
        "тарифы OpenDesign, планы подписки, кредиты моделей, командные места",
    },
    login: {
      title: `Вход | ${BRAND_TITLE}`,
      description:
        "Войдите в аккаунт OpenDesign Cloud по электронной почте или через подключённый сервис, чтобы открыть рабочее пространство, тарифы и API-ключи.",
      keywords: "вход OpenDesign, авторизация cloud, доступ к аккаунту",
    },
    forgotPassword: {
      title: `Забыли пароль | ${BRAND_TITLE}`,
      description:
        "Запросите ссылку для сброса пароля от вашего аккаунта OpenDesign Cloud.",
      keywords: "забыли пароль, восстановление пароля, OpenDesign Cloud",
    },
    register: {
      title: `Регистрация | ${BRAND_TITLE}`,
      description:
        "Создайте аккаунт OpenDesign Cloud для работы с ИИ-моделями дизайна, управления балансом и выпуска API-ключей.",
      keywords: "регистрация OpenDesign, создать аккаунт, новый аккаунт",
    },
    verifyEmail: {
      title: `Подтверждение почты | ${BRAND_TITLE}`,
      description:
        "Введите код подтверждения, чтобы подтвердить адрес электронной почты и активировать аккаунт OpenDesign Cloud.",
      keywords: "подтверждение почты, код подтверждения, аккаунт OpenDesign",
    },
    resetPassword: {
      title: `Сброс пароля | ${BRAND_TITLE}`,
      description:
        "Задайте новый пароль для вашего аккаунта OpenDesign Cloud по ссылке для сброса.",
      keywords: "сброс пароля, новый пароль, восстановление аккаунта",
    },
    cliActivate: {
      title: `Авторизация CLI | ${BRAND_TITLE}`,
      description:
        "Подтвердите авторизацию устройства в браузере, чтобы подключить локальный OpenDesign CLI к вашему облачному аккаунту.",
      keywords: "OpenDesign CLI, авторизация устройства, вход в CLI",
    },
    workspaceInvite: {
      title: `Приглашение в рабочее пространство | ${BRAND_TITLE}`,
      description:
        "Просмотрите сведения о приглашении и присоединитесь к командному рабочему пространству в OpenDesign Cloud.",
      keywords:
        "приглашение в рабочее пространство, присоединиться к команде, OpenDesign",
    },
    workspaceInviteContinuation: {
      title: `Продолжить вход в рабочее пространство | ${BRAND_TITLE}`,
      description:
        "Автоматически продолжите принятие приглашения в рабочее пространство OpenDesign Cloud после входа в систему.",
      keywords:
        "продолжение приглашения, вход в рабочее пространство, OpenDesign Cloud",
    },
    dashboard: {
      title: `Панель управления | ${BRAND_TITLE}`,
      description:
        "Просматривайте тариф рабочего пространства, баланс кредитов, карты сброса и сводку команды в OpenDesign Cloud.",
      keywords:
        "панель OpenDesign, обзор тарифа, баланс кредитов, рабочее пространство",
    },
    apiKeys: {
      title: `API-ключи | ${BRAND_TITLE}`,
      description:
        "Создавайте, копируйте и отзывайте API-ключи для подключения приложений и инструментов к моделям OpenDesign Cloud.",
      keywords: "API-ключи, управление ключами, OpenDesign Cloud API",
    },
    team: {
      title: `Участники команды | ${BRAND_TITLE}`,
      description:
        "Управляйте участниками рабочего пространства, местами, активными приглашениями и ролями команды в OpenDesign Cloud.",
      keywords: "участники команды, места, пригласить участников, роли",
    },
    usageRecords: {
      title: `История использования | ${BRAND_TITLE}`,
      description:
        "Изучайте подробные журналы запросов к моделям, расход токенов и стоимость использования в OpenDesign Cloud.",
      keywords:
        "история использования, расход токенов, логи моделей, детализация затрат",
    },
    billingRecords: {
      title: `История платежей | ${BRAND_TITLE}`,
      description:
        "Просматривайте списания по подписке, пополнения, возвраты и историю транзакций вашего рабочего пространства OpenDesign Cloud.",
      keywords: "история платежей, счета, оплата, транзакции",
    },
    billingOperation: {
      title: `Статус платёжной операции | ${BRAND_TITLE}`,
      description:
        "Проверьте статус обработки и подробности конкретной платёжной или биллинговой операции в OpenDesign Cloud.",
      keywords: "платёжная операция, статус оплаты, детали транзакции",
    },
    settings: {
      title: `Настройки рабочего пространства | ${BRAND_TITLE}`,
      description:
        "Обновляйте данные рабочего пространства, управляйте способами оплаты и подписками или настраивайте жизненный цикл пространства.",
      keywords:
        "настройки рабочего пространства, управление подпиской, платёжный портал",
    },
    account: {
      title: `Настройки аккаунта | ${BRAND_TITLE}`,
      description:
        "Просматривайте личный профиль OpenDesign Cloud и управляйте параметрами аккаунта.",
      keywords: "настройки аккаунта, профиль пользователя, аккаунт OpenDesign",
    },
    workspaceModels: {
      title: `Модели и цены | ${BRAND_TITLE}`,
      description:
        "Изучите доступные ИИ-модели и прозрачные цены за токены в вашем рабочем пространстве OpenDesign Cloud.",
      keywords: "ИИ-модели, цены моделей, стоимость токенов, модели OpenDesign",
    },
    usageGuide: {
      title: `Руководство по началу работы | ${BRAND_TITLE}`,
      description:
        "Узнайте, как работают подписки OpenDesign, доступ к моделям и списание баланса, чтобы сразу приступить к дизайну.",
      keywords:
        "руководство OpenDesign, быстрый старт, биллинг, использование моделей",
    },
    wallet: {
      title: `Кошелёк и баланс | ${BRAND_TITLE}`,
      description:
        "Проверяйте баланс кредитов OpenDesign Cloud, пополняйте счёт, настраивайте автопополнение и активируйте купоны.",
      keywords: "кошелёк, баланс кредитов, пополнение, купон",
    },
    walletRecovery: {
      title: `Восстановление оплаты | ${BRAND_TITLE}`,
      description:
        "Устраните ошибки оплаты или автопополнения и восстановите доступ к рабочему пространству OpenDesign Cloud.",
      keywords: "восстановление оплаты, ошибка платежа, восстановление доступа",
    },
  },
};
