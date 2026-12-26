# Windows 安装包旅程

在仓库根目录使用干净的 GitHub 托管 `windows-2025`、英文界面、仓库指定的 Node 版本。每次运行使用独立的输出目录和 runner。安装、卸载和回滚共享一个 Windows 用户，因此只有分片 1 执行整条链，其他分片输出空文件。入口拒绝覆盖已有安装、用户目录和协议登记。每次运行最多启动一个客户端。

```powershell
$dir = 'apps/desktop/tests/regression/journey/windows'
node "$dir/run.mjs" --out evidence --commit $env:GITHUB_SHA --shard 1/1 --exe $env:OD_WINDOWS_EXE
node --test "$dir/checks.test.mjs"
```

输入是 OpenDesign Next 的 x64 NSIS 安装包。省略 `--exe` 时依次取 `OD_WINDOWS_EXE` 和 `out/rehearsal/installer/OpenDesign-Setup.exe`。外部安装包按原样运行，安装来源目录含空格和中文，安装目标由 NSIS 固定。Authenticode 返回 Valid 才使用 signed。不要传线上凭据。运行器会为该客户端的固定路径创建临时出站阻止规则，确认规则生效才启动。运行异常时若程序仍存活，规则随一次性 runner 销毁。

每个实际执行的用例在 `results.jsonl` 里有耗时、状态和相对截图路径。打开客户端时截图来自应用窗口，Windows UI Automation 读取离线页标题和重试链接。静默安装和退出时截取只读状态检查窗口，旁边同名 JSON 是登记、路径匹配、快捷方式和进程的布尔值与数量。未执行的人工项没有截图。失败或未运行返回非零，blocked 由报告门禁单独处理。重跑请保留此前的输出目录。

## 内部构建与故障注入

工作流先用 `packaging/internal/build.mjs win32-x64` 生成完整 payload，再由打包层用 `packaging/rehearsal/windows.mjs` 的 prepare 和 build 生成 unsigned fixture。接入时保留打包步骤，删除分支调试工作流。不要把替身嵌入安装器。

- `--smoke` 使用 `COMPILER` 运行原有的 `packaging/rehearsal/nsis-smoke.mjs`。在干净 runner 上用 `node apps/desktop/tests/regression/journey/windows/smoke.mjs` 也能单独复跑。诊断只记录错误行号、退出码和耗时。成功时最后一次 fixture 日志可能来自预期的文件锁失败，不能单看该日志判失败。
- `--fixture` 额外要求 `out/rehearsal/{previous,installer}` 分别包含同一份 beta.4 源码构建的 beta.3 和 beta.4 版本夹具。前者只提供旧版本号，不代表在跑历史 beta.3 源码。不能与外部 EXE 同用。原始未签名安装包禁止升级、跳过协议注册。额外路径仿照 nsis-smoke，在独立 PowerShell 进程模拟发布者，调用一次性副本里的原始安装脚本，结果全部标 simulated。升级时只拒绝已切到目标目录的新版，必须观察到故障注入标记、原清单逐文件恢复、协议仍可唤起和后续重试成功。
- 加 `--mutations` 时，只在夹具副本分别故意丢掉移除登记和创建登记操作，核对断言能抓到，再恢复脚本和登记。不会修改仓库或打包输入。
- 手动覆盖安装时先检查拒绝运行中的应用，再退出重试。未签名 EXE 的拒绝原因不能凭退出码区分，独立的版本夹具另核对运行中返回 13。Windows 无自动更新测试。

## 受阻项的人工验证

仅在有隔离的测试 Studio、浏览器登录替身和生成替身时执行。当前包把 Studio 固定到受信任 HTTPS 站点，离线页不会开放项目窗口。禁止登录正式站、替换系统证书或解除客户端安全限制。没有上述环境就保留 blocked。

1. 在系统浏览器选择测试账号 A，回跳 `opendesign-next://open`，确认回到原窗口，账号一致。链接只负责唤起，不能携带登录票据。
2. 打开项目 A，核对标题与历史。输入固定文字，提交一次，核对替身仅收到一次请求且返回内容一致。另写一段未发送文字。
3. 下载固定文件并另存到中文空格路径，逐字节核对两份文件，原文件保持不变。
4. 从“文件 → 新建窗口”打开 B，核对 A 和 B 的草稿、账号及结果。断开替身再恢复，点重试，确认草稿仍在，没有重复生成。
5. 让替身会话过期，重新经浏览器登录。检查账号切换不会串数据。运行安装器确认提示先退出，退出后覆盖安装，重开继续上次项目并核对未发送文字。
6. 用同身份的签名 beta 包重跑入口，确认卸载后协议键消失、项目设置保留，重装后系统链接可冷启动客户端。

## 汇总与重跑

`expected.json` 在分片 1 执行任何安装操作之前生成，列出所选模式的全部用例、平台、流程和底座功能编号。ID 使用 Windows 专属前缀，只在 win32-x64 生产。没有互斥组合。只把分片 1 的清单交给底座一次。使用全新的输出目录，避免覆盖首次失败。

```powershell
$report = 'apps/desktop/tests/regression/report/run.mjs'
node $report report --out summary --expected evidence/expected.json --results evidence/results.jsonl --commit $env:GITHUB_SHA
node $report gate --out summary --expected evidence/expected.json --results evidence/results.jsonl --commit $env:GITHUB_SHA
```

内部诊断运行时使用 `--fixture --mutations`。测试独立检查两种路径。第一项从中文目录运行安装器，最后一项将 TEMP 和 TMP 也设为含中文与空格的目录，以检测安装过程中临时快捷方式写入失败。最后一项失败可能留下待恢复事务，因此放在一次性 runner 末尾。正式调度时将安装包构建和执行放在同一台新 runner 上，先设置 `COMPILER` 并创建完整 payload，再由工作流中的 Node 模块调用打包层。用标准输入传入模块时须使用 `node --input-type=module -`，打包工具需要 argv[1]。

测试入口和辅助模块沿用现有可直接运行的 NSIS 及桌面 smoke 脚本格式，无需编译到产品包，不依赖应用运行时提供额外测试接口。
