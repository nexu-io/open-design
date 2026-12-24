# OpenDesign Next Test 签名演练清单

[GitHub 的手动触发规则](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)要求默认分支已有工作流。[固定分支推送](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push)可直接运行该提交的工作流，无需改动 `main`。仅原仓 `next-beta-rehearsal` 分支的非删除推送可进入作业，检出的 `next` 最新提交必须与推送 SHA 一致。普通 PR 用假签名工具，并在 Windows 托管机上安装和卸载不含业务代码的未签名样本。

## 开跑前

- [ ] 确认 #10109、#10111 和演练代码已在 `next`。安装与卸载界面共用 `packaging/internal/icons/icon.ico`，缺失时演练报错，普通未签名样本使用 NSIS 默认图标。签名凭据按生产凭据管理，先获主人和公司所需批准。管理员限制演练分支只允许授权发布人快进推送，两个 environment 只允许该分支，禁止标签，要求指定审核人、禁止自批和绕过。审核人复核 SHA、工作流、依赖、签名脚本和附件接收方。
- [ ] 机器与基础设施负责人从原始来源单独配置下表，告知陈哲。禁止从 OpenTV 导出。下表全部配置为对应环境的 Secrets，禁止在组织或仓库放置同名 Secrets。工作流去掉 `NEXT_BETA_` 前缀后传给工具，避免引用旧版仓库签名密钥。

| Environment | 配置名及用途 |
| --- | --- |
| `next-beta-apple` | `NEXT_BETA_APPLE_SIGNING_CERTIFICATE_BASE64` 导入单个 Developer ID Application 身份，`NEXT_BETA_APPLE_SIGNING_CERTIFICATE_PASSWORD` 解锁 p12，`NEXT_BETA_APPLE_TEAM_ID` 核对团队并提交公证，`NEXT_BETA_APPLE_ID` 和 `NEXT_BETA_APPLE_APP_SPECIFIC_PASSWORD` 登录公证服务 |
| `next-beta-certum` | `NEXT_BETA_CERTUM_EMAIL` 登录公司 Certum EV，`NEXT_BETA_CERTUM_OTP` 提供 TOTP 种子（SHA-256、6 位、30 秒）。`WINDOWS_PUBLISHER` 填精确 SimpleName，不含 `CN=`、`*`、`?`，不得照抄 OpenTV 的 Subject 通配符或分发配置的 DN，`WINDOWS_SIGNER` 选择 ssign |
| 两个环境分别配置 | `APPROVED_SIGNING_SHA` 锁定批准的完整提交号，`BETA_RECIPIENT_SHA256` 核对带冒号的大写证书指纹，`BETA_RECIPIENT_CERT` 为获批内测接收人的 RSA 公共证书（PEM）。仓库公开，只上传 CMS 加密附件。解密私钥仅接收人保管，禁止放进 CI |

- [ ] 只用 GitHub 自带的 `github.token` 读取两套保护规则，必须明确禁止管理员绕过审批。签名作业直接读取环境 Secrets，缺项或不匹配立即失败。仓库开关 `NEXT_BETA_REQUEST_SIGNING` 仅请求审批，默认只跑无环境的构建和假工具，设为 true 后先只读核对两个环境保护规则。绿色试跑不代表已签名。
- [ ] 本仓按 concurrency 串行。与 OpenTV 没有跨仓锁，人工错开，触发前和批准 Windows 作业前都检查在跑和排队的 Windows 打包任务。现 Certum 证书到期日为 2027-04-27，若将来启用更新且发布者变化，先规划过渡版。

获授权发布人运行以下命令，核对打印出的 SHA 与批准记录一致后才执行推送。同一 SHA 已在演练分支时没有新事件，重新审批后可重跑原 run，禁止强推。

```sh
gh run list --repo nexu-io/opentv --workflow desktop-candidate.yml --limit 20
git fetch origin refs/heads/next
git rev-parse FETCH_HEAD
git push origin FETCH_HEAD:refs/heads/next-beta-rehearsal
gh run list --repo nexu-io/open-design --branch next-beta-rehearsal --limit 5
```

## 接收方与管理员核对

仅获批接收人在受控、加密且不做备份的临时卷内执行。使用 OpenSSL 3，macOS 先设 `OPENSSL="$(brew --prefix openssl@3)/bin/openssl"`。私钥口令通过交互提示输入，禁止写入命令、聊天或 CI。

```sh
umask 077
OPENSSL=${OPENSSL:-openssl}
"$OPENSSL" version
"$OPENSSL" req -new -x509 -newkey rsa:3072 -sha256 -days 2 \
  -subj /CN=open-design-beta-rehearsal -addext subjectKeyIdentifier=hash \
  -keyout recipient.key -out recipient.pem
"$OPENSSL" x509 -in recipient.pem -noout -fingerprint -sha256
```

只交付公开证书。管理员独立运行最后一条命令，通过另一条可信渠道与接收人逐字核对指纹，确认后才写入两个环境。CI 在签名前检查 RSA 位数、有效期、指纹，并试封装一个无敏感内容的文件，确认支持 SKI。CMS 用 `-keyid` 标识接收方，不写入颁发者 DN。

下载并解开对应平台的 Actions 附件后，在同一临时卷中执行。Windows 将 `package` 换为 `OpenDesign-Setup.exe`。解密失败立即停用输出，禁止运行未通过完整性校验的文件。

```sh
package=OpenDesign.zip
"$OPENSSL" cms -decrypt -binary -inform DER -in "$package.cms" \
  -recip recipient.pem -inkey recipient.key -out "$package"
```

验收完成或中止时，接收人按公司流程销毁临时私钥和解密副本，销毁加密临时卷的密钥并记录结果，管理员关闭请求开关并清空本轮批准和接收方配置。

## 验收与收尾

- [ ] 记录 run、提交、系统版本和附件 SHA-256。授权接收人解开 Actions ZIP，通过 OpenSSL 3 的 `cms -decrypt -binary -inform DER` 在受控机器解密，验签后再打开。通过受控浏览器下载渠道检查首次打开，确保解密后的包仍有隔离标记，不绕过 Gatekeeper 或 SmartScreen。新旧版本同装，核对名称、路径、账号、数据隔离和退出重开。卸载 Beta 后重开 0.27.x 检查数据。
- [ ] Mac 在 arm64、Intel 解压内层 ZIP，拖入 Applications，核对 `codesign --verify --deep --strict "/Applications/OpenDesign.app"`、`xcrun stapler validate "/Applications/OpenDesign.app"` 和 `spctl --assess --type execute -vv "/Applications/OpenDesign.app"`。确认预期团队和公证通过，退出后只移除测试版应用。
- [ ] Windows 原 Install.cmd / Install.ps1 缺少可签名的安装器和卸载器。登录前先用固定摘要的 NSIS 编译安装器和卸载器。登录后签应用和卸载器，按固定清单将文件附加到安装器并签整个文件。仅全新安装，不覆盖已有 Beta。用 `signtool verify /pa /all /tw` 检查安装器及 `%LOCALAPPDATA%\Programs\OpenDesign Next Test` 下每个 EXE、DLL、NODE、OCX、SYS，按签后 files.json 核对所有文件的数量、路径及 SHA-256。公司签名目标必须同一 Certum 证书及有效时间戳。可信第三方文件核对原始哈希，逐项复核时间戳警告。Electron 46.0.0-beta.7 的 d3dcompiler_47.dll 含时间戳，Linux 未能确认其 Windows 信任链。退出并运行同目录的 `Uninstall OpenDesign Next Test.exe`，确认程序目录消失、用户资料保留。
- [ ] 收尾时由管理员清空批准 SHA。任一失败即停用整轮附件，取消剩余作业，由授权维护人移除附件，确认钥匙串和 Certum 会话随托管机销毁。仅记录脱敏状态。ssign 仅时间戳失败时轮换 Certum、DigiCert、Sectigo，登录失败不重试。疑似泄露立即上报安全负责人并按审批隔离、撤销。修复后重新审批。附件保留一天，不发布、通知或写更新源。

## 已知问题与限制

- 跨仓共用 Certum 仍需人工错峰。Windows 演练仅覆盖全新安装，文件按固定顺序附加，体积大于压缩安装包。正式升级与回滚需另行验证。
- 环境 API 的只读检查与 GitHub 分配作业之间存在时间差。审批期间禁止删除或变更环境，若有更改立即取消。取消或托管机故障可能阻止清理步骤执行，须确认一次性运行器已销毁。
- 附件仍公开文件名、大小和接收人密钥标识。每轮更换证书。Mac 系统自带 LibreSSL 不适用。没有真实签名、公证、解密或首次启动证据前，不能将普通 CI 通过当作签名验收。
