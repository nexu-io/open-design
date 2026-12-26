# Windows 安装路径和文件保护回归

仅在全新的 GitHub 托管 windows-2025 x64 运行安装测试。每个分片独占一个 runner 和当前用户。其他机器只生成计划和 blocked 记录。入口检查平台、托管环境、现有登记、进程和目录。脚本夹具改用本次临时根、唯一登记键和独立的快捷方式目录。实包使用系统默认位置，遇到既有安装即停止该例。不要在自托管机器模仿托管环境变量。

## 运行

从仓库根运行。先合入 journey/windows。内部包使用同一份 beta.4 源码和两种夹具版本，依照 journey/windows 或 scripts/regression/package.mjs 准备 out/rehearsal/installer 和 out/rehearsal/previous。保留 identity.json、原始清单、安装和卸载 EXE、PowerShell 脚本、link.cs 或预编译的 link.dll。安装脚本由外部打包步骤生成，测试不引入打包模块依赖。

```powershell
$dir = 'apps/desktop/tests/regression/edge/windows'
node --test "$dir/edge.test.mjs"
node "$dir/run.mjs" --out evidence --shard 1/1 --commit $env:GITHUB_SHA --seed 20261226 --cases 5
node "$dir/run.mjs" --out release --shard auto --commit $env:GITHUB_SHA --cases 1000
```

auto 仅打印分片列表。按列表在不同托管机器执行相同参数，把 auto 替换为各自的 i/n。--minutes 指定目标分钟数，默认 25。各分片需要相同的 --timings 文件、--history 目录、种子和参数。按用例或动作历史耗时从大到小分配给最空闲的分片。每个进程限时 90 秒，单次尝试的进程共享 240 秒。--lane script 单跑脚本副本，--lane exe 单跑 NSIS，--leftover 单独复现保留文档后重装，--profiles 检查 8.3 和临时账号。每次使用新输出目录。

公开包使用单独的干净机器，三个用例分别使用 1/3、2/3、3/3。匿名下载与摘要校验复用 journey/windows/releases.mjs。另用 observe.ps1 检查 Authenticode、时间戳、发布者，版本由安装后清单与 package.json 核对。

```powershell
node "$dir/run.mjs" --out public --shard 1/3 --releases --commit 4044cb239262a4f4537b43b46c7cd9bc20534c19
```

## 如何读结果

- 每个分片写 expected.json、results.jsonl 和 timings.json。首次失败先落盘，再重跑一次。失败和重试分别计 attempt，底座将先失败后通过的用例标为不稳定。blocked 不会当成通过。不可构造的路径保留具体原因。
- 模拟发布者和重定向目录的脚本副本统一标 simulated。沿用 nsis-smoke.mjs 的模拟发布者约定和退出码 23，复用 journey/windows/transaction.ps1。枚举安装源中每个 Set-Phase，覆盖原目录切换到一半时的回退和再次安装。用外部原始清单检查恢复后的每个文件。运行中的客户端先用旅程夹具隔离网络。脚本副本失败的提示检查只覆盖命令行输出，不证明图形界面没有提示。
- NSIS 直接运行原包，按安装、卸载登记、清单、版本和快捷方式目标检查。界面自动化只操作所启动安装器的向导按钮。临时账号仅使用无密码、限时本地用户和 S4U 任务，无法取得真实配置文件时标 blocked。8.3 必须观察到真实别名。系统 ANSI 代码页使用 Windows PowerShell 的默认编码读取，修改控制台代码页无法模拟。
- 哨兵比较文件标识、摘要、模式、创建和修改时间。只有保留目录事务允许原目录整体迁至新的 Saved files 兄弟目录，须验证同卷同目录标识，以及原件未被副本替换。脚本夹具中的用户资料、旧应用和重定向目录是隔离样本。真实用户目录、旧版应用启动和完整的客户端使用路径另由旅程测试负责。
- 内部脚本失败按非默认维度数由小到大试验子集，只接受相同错误的最小维度组合。固定 EXE 失败保留原始输入，真实默认目录残留会使同机重试受阻，不删除现场。failures/ 保存原始及缩减输入。CI history.mjs 归档两者，后续通过 --history 读取。regressions.json 收录本轮稳定失败的最小输入，与固定用例、历史种子和新样本按 ID 去重。
- mutations.ps1 在空临时目录加载产品函数，依次破坏归属、编码、碰撞检查，前后均执行原函数。residue.ps1 是 beta.4 基线的独立最小复现，将空临时目录作为唯一参数，登记用临时文件代替。此脚本只定位原始故障，持续回归使用 --leftover。

## 分开验收固定用例和发版抽样

先以历史种子和小批次数跑固定回归。随后可用 `--samples-only --cases 1000 --seed <本次发版种子> --shard i/8` 在另外的输出目录只跑新增样本。八片的种子、历史输入和耗时表必须一致。不要只用 samples-only 替代固定回归。首次尝试和重试仍会独立运行，缩减过程中可复用同一分片已实测的相同输入。

脚本副本记录最后到达的位置，保留产品源码行号。before-setup 表示没有观察到脚本入口，需单独验证 PowerShell、包装脚本和来源路径。setup-entry 表示已进入安装脚本，add-type 表示开始加载快捷方式助手，helper-loaded 表示助手已加载，transaction 表示已调用安装事务。超长 TMP（至少 260 个字符）的脚本进程按 15 秒超时，其余进程上限为 90 秒。超时本身不能证明产品误删或损坏数据。

对于目标路径预检返回 206 的输入，先检查错误阶段、重试建议、程序目录和快捷方式目录内容、待恢复事务及卸载登记。Windows Shell 在单段 255 字符的用户路径内可能无法枚举，因此预检未写入时直接比较目录条目和登记。通过的 target-path 步骤表示拒绝原因明确且检查范围内未发现残留。确认 206、重试建议和无残留后该项通过。超长来源或临时目录导致脚本入口前失败时保留边界记录，再以同一组路径直接运行内部安装包，检查安装、文件清单、卸载和用户文件。升级回滚返回 17 时，还需确认输出明确说明已还原并建议重试，随后验证旧版、再次升级和卸载。

复查 #10197 时的历史清单有 30 条。发版抽样又缩减出 folder=long、profile=long、profile=max、tmp=max 四组，现已并入固定清单。复现当时的分片边界请使用测试分支提交 6a4f4567510d7beb4044075a1a7da2c9372cc635 及相同的历史清单。

## 策略与个人目录恢复专项

针对 #10197 的 e2916339 及后续兼容版本，在 GitHub 托管 Windows x64 准备好前述两版 NSIS 夹具后，可独立运行四片。每片使用新输出目录，将 1/4 依次换为 2/4、3/4、4/4。

```sh
node apps/desktop/tests/regression/edge/windows/followup.mjs extra-1 1/4
```

- 从 beta.nsi 读取安装和卸载共用的策略判断，向 Windows PowerShell 提供模拟的优先级列表。逐个位置覆盖第一条显式策略，检查低优先级的相反策略不改变结果，并覆盖全部未设置。不会修改机器策略。
- 对每个安装阶段和 preserved 阶段，在上次卸载保留个人文件后中断重装。另在 prepared 与 preserved 将暂存目录移动到同一临时根内，验证丢失暂存后的恢复。三轮连续重装每轮保留同名不同内容的文件，核对 saved.txt、每份 .saved.json、原始目录标识和文件内容，并在最终卸载后再次读取。
- 改动隔离副本中预期的 DLL 摘要，验证进入 Add-Type 前拒绝且没有安装残留，之后用原始夹具安装和卸载。专项均为 simulated，失败保留首测并单独重试。真实系统策略、签名包和提示框像素不在该专项证据内。

在上面的命令末尾添加 `moves`，例如 `node apps/desktop/tests/regression/edge/windows/followup.mjs moved-1 1/8 moves`，可独立重跑目录移动专项。基础矩阵共 60 项，八片无需共享状态。

- 保存前的阶段还没有本次保存目录，先完成一次保留，再在本次指定中断点移动或改名上一份记录所指的目录。
- 从 preserved 起，依据 pending 中的名称对本次保存目录执行同卷移动或同级改名，随后分别尝试同包重装、换包升级、卸载和恢复中再次中断。检查移动前后目录身份、原件属性、时间和内容，用户移动后旧路径不得重新创建，不应再次提示无效位置。
- 专项不在真实个人文档目录写文件，不改变 Windows 策略。未能创建保存目录、未在指定阶段中断或实际文件内容有变化均会失败。

在支持 savedLocation 的安装器版本上，`moves` 还会核对再次中断时的 pending 和最终收据都标为 unconfirmed。另有 12 项把陌生目录放到原保存位置，要求先返回 18 和重试建议，完整保留该目录，移开冲突后继续恢复。当前共 72 项。只补恢复和 DLL 检查时可用 `followup.mjs extra-1 1/4 recovery`，其中不含策略列表。

`run.mjs --after-entry` 仅用于有完整前次结果的增量复核，它排除脚本模式下来源目录或 TMP 为 long、max 的输入。在 #10197 上这些组合均已单独证实没到安装入口。必须按 ID 对照未筛选的前次结果，确认所有排除项确实在入口前失败且宿主与包装脚本未变，汇总保留原 SHA。发版全跑不得使用这个开关。
