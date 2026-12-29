# OpenDesign 与 0.27.x 并存验收

请在可还原的测试账户上分别跑 macOS（Apple Silicon、Intel）和 Windows x64。使用两份不同构建的测试版和一份 0.27.x。记录系统版本、构建号、安装目录和各步结果。不要记录登录凭据。

| 操作 | macOS | Windows |
| --- | --- | --- |
| 安装或升级 | 解压后运行 `Install.command`，输入 `INSTALL` | 解压后运行 `Install.cmd`，输入 `INSTALL` |
| 卸载测试版 | 核实 bundle ID 为 `io.open-design.desktop.next.test` 后退出，仅将 `~/Applications/OpenDesign.app` 移到废纸篓 | 核实目录内有 `next-test-files.json` 后退出，仅删除 `%LOCALAPPDATA%\Programs\OpenDesign Next Test`。目录安装不创建卸载登记 |
| 可选清除测试版数据 | 另行删除 `~/Library/Application Support/OpenDesign Next Test`。若钥匙串中有 `OpenDesign Next Test Safe Storage`，核实名称后只删该项 | 另行删除 `%APPDATA%\OpenDesign Next Test`，包括该配置中的加密存储 |
| 检查进程 | 在活动监视器核对主进程和 Helper 路径属于用户目录下的 OpenDesign.app | 任务管理器“详细信息”按映像路径核对测试版主进程和子进程 |

Windows 请先确认测试包来源可信，完整解压后运行 `Install.cmd`。启动器仅为本次 Windows PowerShell 进程设置 `-ExecutionPolicy Bypass`，执行同目录的 `Install.ps1`，不修改用户或系统策略，也不移除下载标记。公司组策略仍优先。如果 PowerShell 提示禁止运行脚本，请将窗口中的原始报错发给管理员，核查 `MachinePolicy` 和 `UserPolicy`。启动器原样返回 PowerShell 退出码，未确认安装时为 27。

轻壳也显示为 OpenDesign。不要删除 `/Applications/OpenDesign.app`、Windows 公共快捷方式或 `OpenMotion` 数据。Windows 新端只运行 `OpenDesign Next Test.exe`。卸载默认保留数据。清除前请备份，勿删旧端或轻壳的目录、钥匙串项目或协议登记。旧端使用其原有卸载方式。

- [ ] **同装**。先装旧端，让它处理 `od://`。记下旧端应用与数据文件摘要、默认协议和 Windows 卸载项。关闭旧端，安装测试版，复核摘要和登记不变。再在新账户反向安装，确认测试版单独安装时也不声明协议。
- [ ] **同开**。分别先开旧端、先开测试版。确认两个窗口可操作，测试版标题为 OpenDesign，“关于”窗口含“测试版、未签名”，页面顶部没有客户端测试版横幅，任务栏或 Dock 分开。核对 Mac bundle ID 和 Windows AppUserModelID 均为 `io.open-design.desktop.next.test`。分别登录测试账户，重启确认会话独立，检查 Mac 钥匙串服务名称或 Windows 各自配置下的 Local State。打开测试项目的 `od://` 链接应交给旧端。
- [ ] **升级**。旧端保持运行。测试版运行时重装应提示先退出；退出测试版后安装第二份构建，确认新版本启动且测试版数据保留。用同名无关目录、破损安装包分别重试，确认拒绝覆盖。若替换失败，原应用应可启动；若恢复位置被占用，保留安装器提示的备份，核清冲突后再恢复。
- [ ] **先卸测试版**。复核旧端能启动、数据可读、链接仍归旧端。重装测试版，检查其原数据仍在。
- [ ] **先卸旧端**。确认测试版能重启、原会话和数据可用，未主动接管链接。再卸测试版，核对默认保留数据。
- [ ] **退出**。每轮分别退出一端，确认另一端可操作。两端退出后核对两个安装路径下均无主进程或子进程残留。

## 仅供团队使用的云端环境菜单

公开仓库的 `next-internal` 工作流会上传可公开下载的附件。这些附件、签名演练包和公开 beta 都固定使用生产环境。打包默认写入生产配置，公开包不读取团队的环境选择。

在受控的 macOS 或 Windows 构建机上，使用仓库指定的 Node 和 pnpm，在仓库根目录用 Bash 运行以下命令。目标必须匹配当前机器，可选 `darwin-arm64`、`darwin-x64` 或 `win32-x64`。

```sh
bash packaging/internal/verify.sh darwin-arm64 --team
```

脚本完成扫描、安装和重启检查后打印 `TEAM-ONLY-` 开头的 ZIP 路径。仅在团队内分发这份 ZIP。公开 CI 拒绝此模式。开发时也可以运行 `pnpm --filter @open-design/desktop-shell start`。

在 macOS 的应用菜单或 Windows 的「文件」菜单中选「云端环境」。选择生产、测试或本地后，应用会按正常重启流程检查未保存内容和下载。取消重启会保留原选择。非生产窗口标题显示当前环境，断网或登录中仍可从同一菜单切回生产。

- 测试使用 `https://open-design.powerformer.net/studio/`，从菜单选择「登录」后在系统浏览器完成验证，再返回客户端。
- 预发暂不可用。当前预发站点无法访问，部署配置中的登录和 API 仍指向生产服务。菜单保留灰色入口，构建不包含预发地址。旧版若保存了预发选择，升级后会进入生产环境。
- 本地连接 `http://127.0.0.1:5173/`。请使用可信的本地 Studio 开发服务器。桌面端不代办本地登录。
- 各环境的账号和缓存独立。非生产环境关闭支付、桌面任务通知和生产 Agent 连接，编辑器仅可向外部浏览器发送经过筛选的本环境预览链接。更新源保持不变。
