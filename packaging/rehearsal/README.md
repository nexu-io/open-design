# OpenDesign Next Test 签名演练清单

[GitHub 的手动触发规则](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)要求默认分支已有工作流。[固定分支推送](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push)可直接运行该提交的工作流，无需改动 `main`。仅原仓 `next-beta-rehearsal` 分支的非删除推送可进入作业，检出的 `next` 最新提交必须与推送 SHA 一致。普通 PR 只跑假工具。

## 开跑前

- [ ] 确认 #10109 和演练代码已在 `next`。签名凭据按生产凭据管理，先获主人和公司所需批准。管理员限制演练分支只允许授权发布人快进推送，两个 environment 只允许该分支，禁止标签，要求指定审核人、禁止自批和绕过。审核人复核 SHA、工作流、依赖、签名脚本和附件接收方。
- [ ] 机器与基础设施负责人从原始来源单独配置下表，告知陈哲。禁止从 OpenTV 导出。只在对应 environment 放秘密，禁止在组织或仓库放置任何同名秘密、批准变量、发布者或接收人变量。工作流去掉 `NEXT_BETA_` 前缀后传给工具，避免引用旧版仓库签名密钥。

| Environment | 配置名及用途 |
| --- | --- |
| `next-beta-apple` | `NEXT_BETA_APPLE_SIGNING_CERTIFICATE_BASE64` 导入单个 Developer ID Application 身份，`NEXT_BETA_APPLE_SIGNING_CERTIFICATE_PASSWORD` 解锁 p12，`NEXT_BETA_APPLE_TEAM_ID` 核对团队并提交公证，`NEXT_BETA_APPLE_ID` 和 `NEXT_BETA_APPLE_APP_SPECIFIC_PASSWORD` 登录公证服务 |
| `next-beta-certum` | `NEXT_BETA_CERTUM_EMAIL` 登录公司 Certum EV，`NEXT_BETA_CERTUM_OTP` 提供 TOTP 种子（SHA-256、6 位、30 秒）。变量 `WINDOWS_PUBLISHER` 核对证书精确简单名称，`WINDOWS_SIGNER` 选择 ssign |
| 两个环境分别配置 | `BETA_RECIPIENT_CERT` 为获批内测接收人的 RSA 公共证书（PEM）。仓库公开，只上传 CMS 加密附件。解密私钥仅接收人保管，禁止放进 CI |

- [ ] 管理员在两个环境各自配置 `APPROVED_SIGNING_SHA`（完整提交号）、`BETA_RECIPIENT_SHA256`（带冒号的大写指纹）和环境秘密 `NEXT_BETA_ENV_READER`（仅本仓 Environments 只读的短期令牌）。签名作业只从指定环境的 Variables API 取值，缺项或不匹配立即失败。仓库开关 `NEXT_BETA_REQUEST_SIGNING` 仅请求审批，默认只跑无环境的构建和假工具，设为 true 后先只读核对两个环境保护规则。绿色试跑不代表已签名。
- [ ] 本仓按 concurrency 串行。与 OpenTV 没有跨仓锁，人工错开，触发前和批准 Windows 作业前都检查在跑和排队的 Windows 打包任务。现 Certum 证书到期日为 2027-04-27，若将来启用更新且发布者变化，先规划过渡版。

获授权发布人运行以下命令，核对打印出的 SHA 与批准记录一致后才执行推送。同一 SHA 已在演练分支时没有新事件，重新审批后可重跑原 run，禁止强推。

```sh
gh run list --repo nexu-io/opentv --workflow desktop-candidate.yml --limit 20
git fetch origin refs/heads/next
git rev-parse FETCH_HEAD
git push origin FETCH_HEAD:refs/heads/next-beta-rehearsal
gh run list --repo nexu-io/open-design --branch next-beta-rehearsal --limit 5
```

## 验收与收尾

- [ ] 记录 run、提交、系统版本和附件 SHA-256。授权接收人解开 Actions ZIP，通过 OpenSSL 3 的 `cms -decrypt -binary -inform DER` 在受控机器解密，验签后再打开。通过受控浏览器下载渠道检查首次打开，确保解密后的包仍有隔离标记，不绕过 Gatekeeper 或 SmartScreen。新旧版本同装，核对名称、路径、账号、数据隔离和退出重开。卸载 Beta 后重开 0.27.x 检查数据。
- [ ] Mac 在 arm64、Intel 解压内层 ZIP，拖入 Applications，核对 `codesign --verify --deep --strict "/Applications/OpenDesign.app"`、`xcrun stapler validate "/Applications/OpenDesign.app"` 和 `spctl --assess --type execute -vv "/Applications/OpenDesign.app"`。确认预期团队和公证通过，退出后只移除测试版应用。
- [ ] Windows 原 Install.cmd / Install.ps1 缺少可签名的安装器和卸载器。演练用 NSIS 生成并签卸载器，登录前编译两个 NSIS 程序，按固定清单将已签文件附加到安装器并签整个文件。仅全新安装，不覆盖已有 Beta。用 `signtool verify /pa /all /tw` 检查安装器及 `%LOCALAPPDATA%\Programs\OpenDesign Next Test` 下每个 EXE、DLL。自签目标必须同一 Certum 证书及有效时间戳。可信第三方文件核对原始哈希，逐项复核时间戳警告。Electron 46.0.0-beta.7 的 d3dcompiler_47.dll 含时间戳，Linux 未能确认其 Windows 信任链。退出并运行同目录的 `Uninstall OpenDesign Next Test.exe`，确认程序目录消失、用户资料保留。
- [ ] 收尾时由管理员清空批准 SHA。任一失败即停用整轮附件，取消剩余作业，由授权维护人移除附件，确认钥匙串和 Certum 会话随托管机销毁。仅记录脱敏状态。ssign 仅时间戳失败时轮换 Certum、DigiCert、Sectigo，登录失败不重试。疑似泄露立即上报安全负责人并按审批隔离、撤销。修复后重新审批。附件保留一天，不发布、通知或写更新源。
