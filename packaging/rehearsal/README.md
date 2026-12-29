# OpenDesign Next Test 签名演练清单

[GitHub 的手动触发规则](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)要求默认分支已有工作流。[固定分支推送](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push)可直接运行该提交的工作流，无需改动 `main`。仅原仓 `next-beta-rehearsal` 分支的非删除推送可进入作业，检出事件对应的完整提交，预检和签名均要求它已在 `origin/next` 的历史中且为首次运行。普通 PR 用假签名工具，并在 Windows 托管机上安装和卸载不含业务代码的未签名样本。

## 开跑前

- [ ] 确认 #10112、#10111 和演练代码已在 `next`。安装与卸载界面共用 `packaging/internal/icons/icon.ico`，缺失时演练报错，普通未签名样本使用 NSIS 默认图标。签名凭据按生产凭据管理，先获主人和公司所需批准。管理员限制演练分支只允许授权发布人快进推送，两个 environment 只允许该分支，禁止标签，要求指定审核人、禁止自批和绕过。每个环境的独立审核人须将运行名中 review 后的完整 40 位 `github.sha` 与获批记录、提交和下面命令打印的 SHA 逐字核对，确认 attempt 为 1，复核该提交的 public.json、工作流、依赖及签名脚本再批准。环境人工审批是本轮提交的授权依据。
- [ ] 仓库变量 `NEXT_BETA_REQUEST_SIGNING` 每次只接受精确小写的 `apple` 或 `windows`。空值、`true`、`both`、大小写不同或带空格的值都只做无环境的构建和假工具测试。预检用 `github.token` 只读核对所选环境的保护规则。未选中的平台跳过，不申请审批、不绑定环境、不注入凭据。两个平台均拒绝重跑。

| 选择值与审批环境 | 凭据来源和用途 |
| --- | --- |
| `apple` · `next-beta-apple` | 组织共用正式密钥 `APPLE_SIGNING_CERTIFICATE_BASE64` 导入 Developer ID 身份，`APPLE_SIGNING_CERTIFICATE_PASSWORD` 解锁 p12，`APPLE_ID` 和 `APPLE_APP_SPECIFIC_PASSWORD` 登录公证服务。仅在获批后的 Mac 签名步骤注入，覆盖 arm64 和 Intel。 |
| `windows` · `next-beta-certum` | 机器与基础设施负责人从原始来源单独配置环境 Secrets，告知陈哲，禁止从 OpenTV 导出。`NEXT_BETA_CERTUM_EMAIL` 登录公司 Certum EV，`NEXT_BETA_CERTUM_OTP` 提供 TOTP 种子（SHA-256、6 位、30 秒）。签名工具固定为 ssign。 |

- [ ] 发布维护人通过评审提交填写 `packaging/rehearsal/public.json`，禁止填写私钥或口令。两边都需要内测接收人提供的 `recipientCertificate`（PEM 公钥证书，换行用 JSON 转义）和 `recipientSha256`（带冒号大写指纹），管理员带外核实。机器与基础设施负责人核实所选平台的签名身份。苹果只要求 `appleTeamId`（Developer ID 所属团队的十位标识），Windows 只要求 `windowsPublisher`（Certum 证书精确 SimpleName，禁用 DN 和通配符）。未选择的平台字段可留空。签后团队或发布者与提交不符，禁止上传。
- [ ] 本仓按 concurrency 串行。仅 Windows 需要与 OpenTV 人工错峰，触发前和批准 Windows 作业前都检查在跑和排队的 Windows 打包任务。现 Certum 证书到期日为 2027-04-27，若将来启用更新且发布者变化，先规划过渡版。

获授权发布人运行以下命令，核对打印出的 SHA 与批准记录一致后才执行推送。禁止重跑或强推。失败后须复核新的 next 提交，用新推送创建新运行，重新审批。

```sh
# 仅 Windows 需要查询 OpenTV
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

只交付公开证书。管理员独立运行最后一条命令，通过另一条可信渠道与接收人逐字核对指纹，确认后才提交 public.json 供评审。CI 在签名前检查 RSA 位数、有效期、指纹，并试封装一个无敏感内容的文件，确认支持 SKI。CMS 用 `-keyid` 标识接收方，不写入颁发者 DN。

每次演练为所选平台的每个架构生成 `OpenDesign-rehearsal-<target>-1.0.0-beta.999` 和 `OpenDesign-rehearsal-<target>-1.0.0-beta.1000` 两份附件。Windows 的 `<target>` 为 `win32-x64`。分目录解密，安装 .999，用 .1000 的原始 ZIP（Mac）或 Setup（Windows）做隔离升级。两个版本均禁止正式发布。下载并解开对应平台的 Actions 附件后，在同一临时卷中执行。Windows 将 `package` 换为 `OpenDesign-Setup.exe`。解密失败立即停用输出，禁止运行未通过完整性校验的文件。

```sh
package=OpenDesign.zip
"$OPENSSL" cms -decrypt -binary -inform DER -in "$package.cms" \
  -recip recipient.pem -inkey recipient.key -out "$package"
```

验收完成或中止时，接收人按公司流程销毁临时私钥和解密副本，销毁加密临时卷的密钥并记录结果，管理员关闭请求开关，下轮通过新提交更换公钥和指纹。**收尾时不得删除或修改组织共用的四项苹果正式密钥。清理环境密钥只适用于 Certum，按审批处理。** Mac 仅清理本轮运行器上的临时钥匙串和证书副本。

## 验收与收尾

- [ ] 记录 run、提交、系统版本和附件 SHA-256。授权接收人解开 Actions ZIP，通过 OpenSSL 3 的 `cms -decrypt -binary -inform DER` 在受控机器解密，验签后再打开。通过受控浏览器下载渠道检查首次打开，确保解密后的包仍有隔离标记，不绕过 Gatekeeper 或 SmartScreen。新旧版本同装，核对名称、路径、账号、数据隔离和退出重开。卸载 Beta 后重开 0.27.x 检查数据。
- [ ] Mac 在 arm64、Intel 解压内层 ZIP，拖入 Applications，核对 `codesign --verify --deep --strict "/Applications/OpenDesign.app"`、`xcrun stapler validate "/Applications/OpenDesign.app"` 和 `spctl --assess --type execute -vv "/Applications/OpenDesign.app"`。确认预期团队和公证通过，退出后只移除测试版应用。
- [ ] Windows 原 Install.cmd / Install.ps1 缺少可签名的安装器和卸载器。登录前先用固定摘要的 NSIS 编译安装器和卸载器。登录后签应用和卸载器，按固定清单将文件附加到安装器并签整个文件。手装和自动安装共用 Setup，仅允许同一发布者的已登记 Beta 严格升版。中断后先按 apps/desktop/ACTIVATE.md 核对独立安装包并恢复。核对当前用户开始菜单和桌面的 OpenDesign 快捷方式（任一处同名被占时两处都用 OpenDesign (Desktop)，必要时加序号）、目标、AppUserModelID 及设置中的版本和静默卸载命令。锁文件后卸载应失败，解锁后重试，确认保留未知文件、外部同名项、Agent 配置与 0.27.x。用 `signtool verify /pa /all /tw` 检查安装器及 `%LOCALAPPDATA%\Programs\OpenDesign Next Test` 下每个 EXE、DLL、NODE、OCX、SYS，按签后 files.json 核对所有文件的数量、路径及 SHA-256。公司签名目标必须同一 Certum 证书及有效时间戳。可信第三方文件核对原始哈希，逐项复核时间戳警告。Electron 46.0.0-beta.7 的 d3dcompiler_47.dll 含时间戳，Linux 未能确认其 Windows 信任链。退出并运行同目录的 `Uninstall OpenDesign Next Test.exe`，确认程序目录消失、用户资料保留。
- [ ] 环境批准只适用于本次运行。任一失败即停用整轮附件，取消剩余作业，由授权维护人移除附件，确认钥匙串和 Certum 会话随托管机销毁。仅记录脱敏状态。ssign 仅时间戳失败时轮换 Certum、DigiCert、Sectigo，登录失败不重试。疑似泄露立即上报安全负责人并按审批隔离、撤销。修复后重新审批。附件保留一天，不发布、通知或写更新源。

## 已知问题与限制

- 跨仓共用 Certum 仍需人工错峰。Windows 演练仅覆盖全新安装，文件按固定顺序附加，体积大于压缩安装包。正式升级与回滚需另行验证。
- 环境 API 的只读检查与 GitHub 分配作业之间存在时间差。审批期间禁止删除或变更环境，若有更改立即取消。取消或托管机故障可能阻止清理步骤执行，须确认一次性运行器已销毁。
- 附件仍公开文件名、大小和接收人密钥标识。每轮更换证书。Mac 系统自带 LibreSSL 不适用。没有真实签名、公证、解密或首次启动证据前，不能将普通 CI 通过当作签名验收。

## Windows 11 x64 隔离升级验收

签名、私有草稿、公开和固定标签更新源各自送批。Windows 两个签名任务串行运行，每次登录前等到下一个 30 秒 TOTP 窗口。界面验收时安装 `1.0.0-beta.999`，用同轮的 `1.0.0-beta.1000` 作为升级目标。发布计划和更新清单工具均拒绝这两个版本。保留基包和目标 Setup 的审核记录、SHA-256 和时间戳。先用隔离基包，再从干净快照用本批私有草稿复验。

以下命令单独验证升级助手，目标固定为 .999，须从低于 .999 的版本开始。界面升级另行验收。

1. 使用带快照的一次性标准用户虚拟机，准备好匹配版本的代码、Node、OpenSSL、依赖和两个已验签安装包。先跑 `pnpm typecheck`。确认本地信任链可离线验证。断开所有非回环网络，整个过程不要恢复网络。安装包含事务式 Setup 的低版本 Beta，退出应用。不要使用个人资料。
2. 在 PowerShell 中将 `$base` 设为已装的完整 Beta 版本，`$setup` 指向 .999 演练 Setup，`$sha` 为审批记录中该文件的小写 SHA-256。执行以下两步。第一步只确认助手已启动。等应用重新出现后再运行第二步，保留输出。

```powershell
node apps/desktop/tests/update-windows.mjs --isolated-vm stage $base $setup $sha
node apps/desktop/tests/update-windows.mjs --isolated-vm verify $base $setup $sha
```

工具在旧版安装路径下用 Electron 的 Node 模式加载包内适配层，通过回环 HTTPS 模拟 GitHub 下载并调用现有助手。验证步骤检查已启动的程序、版本、卸载登记及独立临时目录内由旧版写入、新版读取的 SQLite 草稿。重试前恢复虚拟机快照。若退出后原目录为空，按 `apps/desktop/ACTIVATE.md` 复核独立 Setup 后再恢复。

另做原签名包交互录像和数据对照。核对内置公钥、版本、固定源和自动检查行为，用获批的隔离网络及测试清单走帮助菜单、稍后、忙闲否决、保存、退出、重启和重开草稿。测试进程的回环连接及临时签名材料只能证明演练路径。记录每次中断恢复、0.27.x 和外部同名项的复验结果。全部通过再申请公开。

## Windows beta.3 → beta.4（Dell 真机未验）

仅在获准的测试设备上使用已核验的安装包。以下步骤均未在办公室 Dell 执行。

- [ ] 保留旧 Open Design 和轻壳，记录其快捷方式、协议处理程序和资料状态。安装 beta.3，在开始菜单和桌面分别启动，核对目标与版本。
- [ ] 留一份草稿，保持 beta.3 运行时尝试升级，应提示退出。退出后运行 beta.4，核对版本、草稿、两个入口和链接唤起。重跑同版和较旧安装包，确认不会覆盖或降级。
- [ ] 在隔离测试环境中分别中断安装、升级切换和卸载。重跑安装包，如已恢复旧版本则再次升级。确认链接登记完整或缺席，外部处理程序和用户选择保持原样。
- [ ] 自定义一个快捷方式，并在测试副本中修改清单内文件、添加清单外文件。卸载后核对自定义项、用户资料和旧客户端均保留，未改动的本版文件和本版登记已清理。
