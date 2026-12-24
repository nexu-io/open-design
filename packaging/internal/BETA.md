# Open Design Beta 与 0.27.x 并存验收

请在可还原的测试账户上分别跑 macOS（Apple Silicon、Intel）和 Windows x64。使用两份不同构建的 Beta 和一份 0.27.x。记录系统版本、构建号、安装目录和各步结果。不要记录登录凭据。

| 操作 | macOS | Windows |
| --- | --- | --- |
| 安装或升级 | 解压后运行 `Install.command`，输入 `INSTALL` | 解压后运行 `Install.cmd`，输入 `INSTALL` |
| 卸载 Beta | 退出后仅将 `~/Applications/Open Design Beta.app` 移到废纸篓 | 退出后仅删除 `%LOCALAPPDATA%\Programs\Open Design Beta`。目录安装不创建卸载登记 |
| 可选清除 Beta 数据 | 另行删除 `~/Library/Application Support/Open Design Beta`。若钥匙串中有 `Open Design Beta Safe Storage`，核实名称后只删该项 | 另行删除 `%APPDATA%\Open Design Beta`，包括该配置中的加密存储 |
| 检查进程 | 活动监视器按 Beta 名称搜索主进程和 Helper | 任务管理器“详细信息”按映像路径核对 Beta 主进程和子进程 |

卸载默认保留数据。清除前请备份，勿删不带 Beta 的目录、钥匙串项目或协议登记。旧端使用其原有卸载方式。

- [ ] **同装**。先装旧端，让它处理 `od://`。记下旧端应用与数据文件摘要、默认协议和 Windows 卸载项。关闭旧端，安装 Beta，复核摘要和登记不变。再在新账户反向安装，确认 Beta 单独安装时也不声明协议。
- [ ] **同开**。分别先开旧端、先开 Beta。确认两个窗口可操作，Beta 标题和横幅含“测试版”，任务栏或 Dock 分开。核对 Mac bundle ID 和 Windows AppUserModelID 均为 `io.open-design.desktop.beta`。分别登录测试账户，重启确认会话独立，检查 Mac 钥匙串服务名称或 Windows 各自配置下的 Local State。打开测试项目的 `od://` 链接应交给旧端。
- [ ] **升级**。旧端保持运行。Beta 运行时重装应提示先退出；退出 Beta 后安装第二份构建，确认新版本启动且 Beta 数据保留。用同名无关目录、破损安装包分别重试，确认拒绝覆盖。若替换失败，原应用应可启动；若恢复位置被占用，保留安装器提示的备份，核清冲突后再恢复。
- [ ] **先卸 Beta**。复核旧端能启动、数据可读、链接仍归旧端。重装 Beta，检查其原数据仍在。
- [ ] **先卸旧端**。确认 Beta 能重启、原会话和数据可用，未主动接管链接。再卸 Beta，核对默认保留数据。
- [ ] **退出**。每轮分别退出一端，确认另一端可操作。两端退出后核对两个安装路径下均无主进程或子进程残留。
