# OpenDesign Next 桌面 Beta 发布

仅发布 GitHub 预发布版。工作流不写更新源、不改 Latest、不发通知。合入 `next` 不会发布。以下涉及生产的操作仅限发布人取得主人和公司所需批准后执行。工作流的两次人工审批也不能省略。

## 用户和支持如何校验安装包

从 **1.0.0-beta.5** 开始，发布流程为每个公开的 DMG 和 EXE 生成 GitHub 来源证明和 CycloneDX 1.6 软件清单。beta.1 到 beta.4 仍用原有摘要和系统签名校验。beta.4 发布时没有生成这些证明，不能事后补发。

从对应版本的预发布页下载你的安装包和 `SHA256SUMS`。安装前先找出文件名完全相同的那一行。Mac 运行 `shasum -a 256 FILE`，Windows PowerShell 运行 `Get-FileHash -Algorithm SHA256 FILE`。将 `FILE` 换成下载的文件名，逐位比对摘要。再用新版 GitHub CLI 检查来源和清单。下载无需登录，查询证明时 CLI 可能要求登录 GitHub。

```sh
gh attestation verify FILE -R nexu-io/open-design --signer-workflow nexu-io/open-design/.github/workflows/next-beta-proof.yml --source-ref refs/heads/next-beta-publish --deny-self-hosted-runners
gh attestation verify FILE -R nexu-io/open-design --signer-workflow nexu-io/open-design/.github/workflows/next-beta-proof.yml --source-ref refs/heads/next-beta-publish --deny-self-hosted-runners --predicate-type https://cyclonedx.org/bom --format json
```

Mac 还要通过 Gatekeeper，Windows 在文件属性中核对有效数字签名和该版本 [签名记录](../rehearsal/public.json) 中的发布者。任何一项失败或证明暂不可查，都先停止安装，保留系统保护。联系支持时只提供公开版本、文件名、摘要和失败步骤。支持人员按[精确提交校验步骤](OPERATIONS.md#public-verification)核对发布记录，检查清单里的版本、目标架构和安装包摘要。标为 `excluded` 的项目只记录构建或其他平台的输入。

## 首次启用

1. 管理员限制 `next-beta-publish` 分支只允许指定发布人快进推送，禁止强推、删除和其他写入。标签规则禁止修改和删除 `desktop-next-v*`，不限制创建，不加绕过。限制有权修改草稿的人。审批到公开期间只允许下文指定的建标签操作，禁止手工改附件、正文、环境或保护规则。
2. 管理员预先准备 `next-beta-publish-signing` 和 `next-beta-publish` 两个环境。各自设置独立审核人、禁止自批、禁止管理员绕过，选定分支策略只能有一条，类型为 branch，精确匹配 `next-beta-publish`。工作流在建草稿前读取两套保护规则，每次签名和公开时复查相应环境。不要放宽演练环境的分支规则。
3. 签名管理员核实 `packaging/rehearsal/public.json` 中所选平台的 `appleTeamId` 或 `windowsPublisher` 已通过评审。工作流从本次提交读取清单和签名身份，两个签名作业都用 `packaging/rehearsal/label.mjs` 在「关于」窗口写入「测试版 · Beta」。CI 验证文案不含 rehearsal，客户端不向页面添加测试版横幅。参考 [签名演练及验签步骤](../rehearsal/README.md)。苹果作业仅引用四个组织凭据 `APPLE_SIGNING_CERTIFICATE_BASE64`、`APPLE_SIGNING_CERTIFICATE_PASSWORD`、`APPLE_ID` 和 `APPLE_APP_SPECIFIC_PASSWORD`。Windows 作业仅引用新签名环境中的 `NEXT_BETA_CERTUM_EMAIL` 和 `NEXT_BETA_CERTUM_OTP`，由凭据管理员配置。公开环境不需要签名凭据。任何私钥、口令、登录响应和带签名的下载地址都不得进仓库或日志。
4. 公开后的证明作业只获内容读取、OIDC 和证明写入权限，复检作业只读内容和证明。仅查询证明的步骤向 CLI 提供临时令牌。GitHub 只向有推送权限的调用方展示草稿，故涉及草稿的作业使用 `contents: write`。读取环境保护规则的作业另用 `actions: read`。不使用个人令牌，不保留检出凭据。首次上线前确认仓库允许将已发布版本转回草稿，特别检查不可变发布策略。

GitHub 在[创建](https://docs.github.com/en/rest/releases/releases#create-a-release)和[更新](https://docs.github.com/en/rest/releases/releases#update-a-release) Release 时检查目标提交相对默认分支的工作流变更。内置令牌无法取得修改工作流的权限。两个请求都省略 `target_commitish`，草稿沿用默认分支，更新保留原目标。实际构建提交由正文和发布人提前创建的标签共同确认。

## 每一版

发布人通过 PR 把本目录的 `beta.json` 改成下面的形式。初始 `{}` 会在访问发布 API 前失败。只发苹果用 `["apple"]`，包含 Apple 芯片和 Intel。只发 Windows 用 `["windows"]`，生成 x64 NSIS 安装器。选择两个平台时缺任何一个都不能公开。若 Windows 尚未就绪，先用苹果单独发版，之后用新版本补发 Windows。版本必须是没有前导零的 `X.Y.Z-beta.N`，每段最多六位。安装包名、清单和 tag 都由代码生成。

```json
{"version":"1.0.0-beta.5","platforms":["apple","windows"]}
```

发布人同时审阅本目录的 `NOTES.md`，确认说明与所选安装包一致。发布说明只用英文撰写。工作流从事件提交读取说明，缺失或空白时在创建草稿前停止。正文在说明后空一行，附完整提交和运行编号。

授权发布人等清单、说明和签名相关 PR 合入 `next`，确认该提交的测试和真实签名演练结果。以下命令在仓库根目录的 Bash 会话中执行。先记录原 Latest，逐字核对完整提交、清单、签名身份和批准记录。

```bash
set -euo pipefail
repo=nexu-io/open-design
git fetch origin refs/heads/next
sha=$(git rev-parse FETCH_HEAD)
echo "$sha"
git show "$sha:packaging/release/beta.json"
notes=$(git show "$sha:packaging/release/NOTES.md" | jq -Rrs 'sub("\\s+$"; "")')
test -n "$notes"
printf '%s\n' "$notes"
git show "$sha:packaging/rehearsal/public.json" | jq '{appleTeamId, windowsPublisher}'
tag=desktop-next-v$(git show "$sha:packaging/release/beta.json" | jq -er .version)
latest=$(gh api "repos/$repo/releases/latest" --jq .id)
```

仅选择了 Windows 时需要查询 OpenTV 队列，推送前和批准签名前都要确认 Certum 签名错峰。只发苹果时跳过此步。

```bash
gh run list -R nexu-io/opentv --workflow desktop-candidate.yml --limit 10
```

仅在上述 SHA 获批且核对一致后推一次。默认分支没有该工作流，故使用专用分支。首次执行下方推送会在远端创建 `next-beta-publish` 并立即触发发布流程，无需预建分支。之后只能快进。所有作业在分配机器前拒绝重跑，检出后拒绝不在 `origin/next` 历史中的提交。

```bash
git push origin "$sha:refs/heads/next-beta-publish"
gh run list -R "$repo" --branch next-beta-publish --commit "$sha" --limit 5
```

- **草稿**。工作流先拒绝同名 tag、公开版或草稿，再预留一个空草稿给并行签名机。草稿绑定本次运行、SHA 和 tag。只有具有写权限的人能看到草稿及附件。
- **签名审批**。签名审核人在 Actions 的 Review deployments 核对完整 SHA、运行编号、attempt 1、目标平台和所选签名身份，批准 `next-beta-publish-signing`。托管机使用锁定依赖构建，临时注入清单版本，复用演练的 Developer ID、公证、装订、Gatekeeper 或 Certum、NSIS、安装与卸载检查。Mac 从已签名、公证并装订的应用生成拖拽安装 DMG。DMG 单独签名、公证、装订，执行 codesign、stapler validate 和 spctl 的 primary-signature 检查。只读挂载后核对版本、架构、逐文件摘要和符号链接。清理签名会话后向草稿直传 DMG 或 EXE。发布工作流不生成或保存更新 ZIP。
- **公开前核对**。组装作业按签名机输出的附件编号、文件名、大小和摘要逐个下载复核，上传 `SHA256SUMS`。发布审核人从运行摘要取得草稿 ID 和 SHA-256，核对下列结果、用户说明和平台验签记录。此时先不要点击环境批准。

```bash
read -r -p '本轮草稿 ID ' draft
read -r -p '本轮 Actions 运行编号 ' run
[[ $draft =~ ^[1-9][0-9]*$ && $run =~ ^[1-9][0-9]*$ ]]
body=$(printf '%s\n\nOpenDesign desktop beta · %s · run %s' "$notes" "$sha" "$run")
gh api "repos/$repo/actions/runs/$run" | jq -e --arg sha "$sha" \
  '.head_sha == $sha and .head_branch == "next-beta-publish" and .run_attempt == 1'
gh api "repos/$repo/releases/$draft" | jq -e --arg tag "$tag" --arg body "$body" \
  'select(.draft and .prerelease and .tag_name == $tag and .body == $body) |
   {tag_name,body,assets:[.assets[]|{id,name,size,digest}]}'
```

### 第二次批准后、点击公开环境批准前建标签

**取得本次公开的第二次授权后**，由指定发布人使用已获授权的 `open-design-crew` GitHub App 身份，在本次运行的 `GITHUB_SHA` 上创建轻量标签。只在已由该应用提供认证的受控会话执行，需有 Contents 和 Workflows 写权限。不得用个人身份替代，不向工作流传入应用凭据。标签会立即公开，建草稿前或签名中都不要提前创建。

```bash
[[ $tag =~ ^desktop-next-v[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+$ && $sha =~ ^[a-f0-9]{40}$ ]]
test -n "${GH_TOKEN:-}"
gh api --method POST "repos/$repo/git/refs" -f ref="refs/tags/$tag" -f sha="$sha" \
  --jq '{ref,object}'
git ls-remote --exit-code --tags origin "refs/tags/$tag" "refs/tags/$tag^{}" | \
  awk -v sha="$sha" '$1 == sha { found=1 } END { exit !found }'
```

若已存在同名标签、创建失败或指向错误，停止并拒绝本轮公开，禁止改删标签。通过新 PR 换下一个版本号，重新推送并审批。

**公开审批**。审核人独立核对远端标签所指完整 SHA 后，才在 Actions 中批准 `next-beta-publish`。工作流重新下载并核对全部文件和正文，检查标签存在且指向本次提交，附注标签先解引用。通过后按草稿 ID 仅更新 `draft=false`、`prerelease=true` 和 `make_latest="false"`，公开后复核标签和正文。

工作流自动比对公开前后的 Latest ID，若不一致会报错，此时新版本可能已经公开。发布人还需核对 Release、原 Latest、标签和实际下载。先在干净临时目录中验证校验文件与审批摘要一致，再校验安装包。macOS 可用 `shasum -a 256 -c SHA256SUMS`。实际安装仍需按演练手册验证系统签名、首次启动及与旧客户端共存。

```bash
gh api "repos/$repo/releases/tags/$tag" | jq -e --argjson id "$draft" --arg body "$body" \
  '.id == $id and .prerelease and (.draft | not) and .body == $body'
test "$(gh api "repos/$repo/releases/latest" --jq .id)" = "$latest"
git ls-remote --tags origin "refs/tags/$tag" "refs/tags/$tag^{}"
work=$(mktemp -d "${TMPDIR:-/tmp}/desktop-beta.XXXXXXXX")
gh release download "$tag" -R "$repo" --dir "$work"
cat "$work/SHA256SUMS"
(cd "$work" && sha256sum -c SHA256SUMS)
```

**公开后复检**。先核对[首次运行清单](OPERATIONS.md#first-live-run)，确认本次 `public-check` 成功后再申请更新清单审批。只发 Mac 也必须两个架构都通过。失败、取消、跳过、超时或证明不完整时，保留已公开的版本和现有更新清单，禁止重新运行、补签、换包或继续推广。工作流不会回写发布页或发送外部通知。

## 中止、重试和撤下

- macOS 托管机约 15 分钟未分配可能被取消。拒绝审批或任一作业失败时先查运行、草稿和标签状态，保留失败步骤及脱敏证据。不要点 Re-run，不要覆盖残留草稿或移动标签。通过新的清单 PR 递增 Beta 版本，用新的 `next` 提交重新推送和审批。半成品留在草稿中，按授权单独处理。若发布请求超时或发布后检查失败，先查是否已经公开。
- Certum 登录失败不得连续重试，不记录 ssign 原始报错。会话清理失败按凭据事件处理。公证拒绝时只在受控机器查对应提交的 Apple 诊断，修复后走新提交。
- **撤下需另行批准**。由有写权限的发布人核对原运行摘要中的 ID、版本和 SHA，在上述会话中将该预发布版转回草稿。以下命令保留标签和附件，工作流不会自动执行。若仓库禁止转回，停止并交管理员处理。已下载的副本无法收回，需另行通知受影响用户。

```bash
[[ $tag =~ ^desktop-next-v[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+$ ]]
gh api "repos/$repo/releases/$draft" | jq -e --arg tag "$tag" --arg body "$body" \
  '.tag_name == $tag and .body == $body and .prerelease and (.draft | not) and (.immutable != true)'
printf '%s' '{"draft":true,"prerelease":true,"make_latest":"false"}' | \
  gh api --method PATCH "repos/$repo/releases/$draft" -H 'Content-Type: application/json' --input - --jq '{id,draft,prerelease}'
gh api "repos/$repo/releases/$draft" | jq -e '.draft and .prerelease'
curl -sS -o /dev/null -w '%{http_code}\n' "https://api.github.com/repos/$repo/releases/tags/$tag"
```

最后一条从未登录视角应返回 404。同时核对原安装包链接不可再下载，且原 Latest 未改变。GitHub 未提供绑定附件集合与发布操作的原子事务，审批至发布期间必须冻结其他写入。工作流在公开前后均比对附件记录。

### 清理失败运行留下的草稿

发布人先确认运行已结束，按已审批的版本和提交查找草稿，核对正文中的运行编号和附件。已公开后撤下的版本保留，不按失败草稿处理。

```bash
gh api --paginate "repos/$repo/releases?per_page=100" | jq --arg tag "$tag" --arg sha "$sha" \
  '.[] | select(.draft and .tag_name == $tag and (.body | contains("OpenDesign desktop beta · " + $sha + " · run "))) | {id,body,assets:[.assets[].name]}'
```

**删除草稿及其附件须单独获批。** 冻结其他写入，核对没有对应标签，再按批准的草稿 ID 和运行编号执行。工作流不自动清理。

```bash
read -r -p '获批清理的草稿 ID ' stale
read -r -p '对应的失败运行编号 ' run
[[ $stale =~ ^[1-9][0-9]*$ && $run =~ ^[1-9][0-9]*$ ]]
[[ $tag =~ ^desktop-next-v[0-9]+\.[0-9]+\.[0-9]+-beta\.[0-9]+$ ]]
refs=$(git ls-remote --tags origin "refs/tags/$tag")
test -z "$refs"
gh api "repos/$repo/releases/$stale" | jq -e --arg tag "$tag" --arg sha "$sha" --arg run "$run" --arg notes "$notes" \
  '.draft and .prerelease and .tag_name == $tag and .author.login == "github-actions[bot]" and
   .body == ($notes + "\n\nOpenDesign desktop beta · " + $sha + " · run " + $run)'
gh api --method DELETE "repos/$repo/releases/$stale"
```

## 复用范围和旧版隔离

对照 [OpenTV c88fa568 的发版手册](https://github.com/nexu-io/opentv/blob/c88fa56892e81dfad7e0ec1877b14b836327971f/docs/releasing-desktop.md) 第 3 节和故障手册、`desktop-candidate.yml`、`desktop-release.yml`、`desktop-rehearsal.yml`、`release-sync.yml` 及其签名和发布脚本。

| 沿用 | 本仓调整 |
| --- | --- |
| 原生架构矩阵、锁定依赖、构建时注入版本、独立签名会话、签后验签 | 复用本仓 `packaging/rehearsal`，保留签名审批。Mac 使用系统 hdiutil 生成 OpenDesign-<版本>-darwin-arm64.dmg 和 OpenDesign-<版本>-darwin-x64.dmg。选择 Windows 时保留 OpenDesign-<版本>-win32-x64.exe。首发页仅另附 SHA256SUMS，公开后重新读取附件列表并下载全部文件核对。 |
| 严格 tag、检查同名草稿、完整文件清单、SHA-256、审批后核验、预发布不动 Latest | 使用 `desktop-next-vX.Y.Z-beta.N`，直传私有草稿。无需推版本 tag 触发，不搬自动重跑、升级演练、分批更新、R2 同步、更新元数据或发卡。 |

核查基线为 Open Design `main@9b62052db1` 的 56 个工作流和 `next@e289a1a1a6` 的 3 个工作流。两边 `push.tags`、不限制分支的 `push`、`create` 和 `release` 事件均为 **零**。全部现有 push 分支匹配规则如下，部分另有路径过滤。

| 分支 | 工作流文件（省略 .yml） |
| --- | --- |
| main | bake-plugin-previews、cache-maintenance、catalog-publish、dsh-bootstrap-publish、visual-baseline、whats-new-publish |
| release/** | bake-plugin-previews-release、notify-release-feishu |
| next | next-ci、next-internal |
| next-beta-rehearsal | next-signing |

内置 `GITHUB_TOKEN` 的 Release 操作也不会派生普通工作流。发版前若基线有变化，重新检查两个分支的事件和匹配规则。旧版 [updater/config.ts](https://github.com/nexu-io/open-design/blob/9b62052db1238c0566b7087552e494636193cb7a/apps/desktop/src/main/updater/config.ts#L117-L119) 默认从 `https://releases.open-design.ai/<channel>/latest/metadata.json` 取更新地址，可被 `OD_UPDATE_METADATA_URL` 显式覆盖。[updater.ts](https://github.com/nexu-io/open-design/blob/9b62052db1238c0566b7087552e494636193cb7a/apps/desktop/src/main/updater.ts#L823) 读取该地址，默认不查询 GitHub Releases。

## desktop-next-updates

这是独立的更新通道。以下操作均需先获主人及公司相应审批，分开审批密钥、建标签与预发布、灰度范围、替换清单和撤回。禁止开启 shell 跟踪、记录管道内容或打印下载跳转地址。只用获批的发布身份。先在仓库根目录运行 `pnpm typecheck` 构建本地工具，失败就停，不影响线上。

### 范围与版本

- 固定地址为 `https://github.com/nexu-io/open-design/releases/download/desktop-next-updates/`。每个文件只允许一次 302 到 `https://release-assets.githubusercontent.com/`。清单上限 16 KiB，包上限 1 GiB。客户端核对 Ed25519 签名、时间、目标、递增版本、长度和 SHA-256，再核对平台签名。清单返回 404 时，手动检查提示「暂无可用更新」。安装包返回 404、离线、清单过期或校验失败时，手动检查提示失败。以上情况均继续使用原版本，自动检查不弹错误。每次打开应用自动检查一次。
- Mac 隔离升级演练从 `1.0.0-beta.999` 升到 `1.0.0-beta.1000`，Windows 演练仍只打 .999。两个版本永不正式发布。每批按获批平台清单分配唯一版本，Windows 未通过时留待后续版本。发布计划和更新清单工具均拒绝演练版。Windows 验收见[隔离升级步骤](../rehearsal/README.md#windows-11-x64-隔离升级验收)。测试结束恢复隔离环境快照，不能把演练版自动降版。禁止同平台同版本换包。Mac 用 Homebrew OpenSSL 和匹配架构的 Node 跑 `PATH="$(brew --prefix openssl@3)/bin:$PATH" node apps/desktop/tests/update-mac.mjs "$OLD_ZIP" 1.0.0-beta.999 "$TEST_ZIP" 1.0.0-beta.1000`，仅影响临时目录，验证草稿和旧包恢复。
- 复核了 main@9b62052db1 和 next@6689a812a5 的 56 和 4 个工作流。上表之外增加了仅匹配 next-beta-publish 分支的同名工作流。两边都没有 release、create 或匹配本标签的 push。规则 30412919 只禁止更新、删除 desktop-next-v*，本标签创建和删除均未覆盖。保护规则与发布权限须在操作前重新确认。
- 必须是 prerelease 且 latest=false。旧客户端默认读取上文独立 metadata，main 的 apps/web/src/providers/registry.ts 经 daemon 只取 releases/latest，tools/release/src/metadata/prepare-stable.ts 枚举后排除预发布。仓外下载页若直接列举 releases 仍可看到它，发布前须由官网负责人核对过滤规则。

### 密钥保管与轮换

将尖括号占位符替换为获批的条目名与保管账号，现有钥匙串条目无需重建。仅首次或获批轮换时，由密钥保管人在 Mac 上选择未用过的服务名，使用 Homebrew OpenSSL 生成独立 Ed25519 PKCS8 PEM，经管道存入登录钥匙串。以下生成示例使用新的服务名，不覆盖旧条目。失败时停止，撤回时停用新条目，保留旧条目至迁移验收。不要单独运行任何私钥管道的前半段。

```bash
set +x
set -euo pipefail
OPENSSL="$(brew --prefix openssl@3)/bin/openssl"
export KEY_SERVICE="<new-service>" KEY_ACCOUNT="<account>"
"$OPENSSL" genpkey -algorithm Ed25519 | swift -e '
import Foundation
import Security
let pem = FileHandle.standardInput.readDataToEndOfFile()
guard !pem.isEmpty else { exit(1) }
let item: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: ProcessInfo.processInfo.environment["KEY_SERVICE"]!,
  kSecAttrAccount as String: ProcessInfo.processInfo.environment["KEY_ACCOUNT"]!,
  kSecValueData as String: pem.base64EncodedData()
]
guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { exit(1) }
'
security find-generic-password -s "$KEY_SERVICE" -a "$KEY_ACCOUNT" -w | base64 -d |
  "$OPENSSL" pkey -pubout -out replacement-public.pem
"$OPENSSL" pkey -pubin -in replacement-public.pem -outform DER | shasum -a 256
```

两人比对公钥指纹，独立 PR 替换客户端公钥和指纹断言。用旧钥签发内含新公钥的过渡版本，保留旧清单直至试点完成。随后将下面签名和续签管道的服务名、公钥文件换成新值，按相同流程签发更高版本。单清单不支持双签，错过过渡版的客户端需线下安装。切换失败时暂停清单，按各自信任的钥匙分发修复包。疑似泄露时立即撤下清单，通过独立可信渠道发新钥安装包。

### 从已公开的 DMG 制作 Mac 更新包

发布负责人在受控 Mac 上逐架构执行。使用本次获批提交中的工具和签名团队标识，DMG 摘要取自独立批准记录。脚本先校验本地快照的 SHA-256，再只读挂载，核验应用的 Developer ID、团队、标识、装订、公证、版本和架构。用 ditto 保留应用目录和资源，解压复验签名及逐文件摘要、符号链接。成功卸载后才在镜像旁生成 ZIP 并打印摘要，不覆盖旧文件，不读取密钥。若卸载失败，检查 hdiutil info 并安全卸载残留卷后再试。Windows 直接从首发页取经核验的 EXE。

```bash
set +x
set -euo pipefail
umask 077
repo=nexu-io/open-design
arch=arm64  # Intel 用 x64
target=darwin-$arch
version=1.0.0-beta.2
read -r -p '输入已批准的 DMG SHA256 ' dmg_hash
[[ $dmg_hash =~ ^[0-9a-f]{64}$ ]]
base="OpenDesign-$version-$target"
release="desktop-next-v$version"
gh api "repos/$repo/releases/tags/$release" | jq -e \
  --arg name "$base.dmg" --arg hash "sha256:$dmg_hash" \
  '.prerelease and (.draft | not) and any(.assets[]; .name == $name and .digest == $hash)'
dir=$(mktemp -d "${TMPDIR:?}/od-update.XXXXXXXX")
gh release download "$release" -R "$repo" -p "$base.dmg" -D "$dir"
node packaging/release/mac-update.mjs "$dir/$base.dmg" "$dmg_hash" "$version" "$arch"
file="$dir/$base.zip"
```

记录脚本打印的 ZIP 摘要，按更新审批流程独立核准后再签清单。留存首次获批 ZIP 供续签，重复打包可能改变归档摘要，禁止给同一版本替换文件。

```bash
read -r -p '输入已批准的 ZIP SHA256 ' APPROVED_SHA256
test "$(shasum -a 256 "$file" | cut -d ' ' -f1)" = "$APPROVED_SHA256"
```

### 签名和灰度

从 beta.5 起，签新版本的 v1 清单前必须在同一 Bash 会话中通过以下检查。运行号、版本和提交取自已独立核对的发布记录。v2 的 `next-sync` 在计划和应用时都会检查同一关口。beta.1 至 beta.4 的续签和暂停仍沿用原流程。

```bash
set -euo pipefail
gh api "repos/nexu-io/open-design/releases/tags/desktop-next-v${version:?}" | jq -e --arg stamp "OpenDesign desktop beta · ${sha:?} · run ${run:?}" \
  '.prerelease and (.draft | not) and (.body | endswith($stamp))'
gh api "repos/nexu-io/open-design/actions/runs/$run" | jq -e --arg sha "$sha" \
  '.conclusion == "success" and .head_sha == $sha and .run_attempt == 1 and .head_branch == "next-beta-publish"'
gh api "repos/nexu-io/open-design/actions/runs/$run/attempts/1/jobs?per_page=100" | jq -e \
  '[.jobs[] | select(.name == "public-check" and .conclusion == "success" and any(.steps[]; .name == "Require proofs and all public installer checks" and .conclusion == "success"))] | length == 1'
```

在 Mac 发布机用以下变量。每个平台分别执行，目标只取 darwin-arm64、darwin-x64、win32-x64，Windows 用已签名的 exe。先独立核实公证或 Authenticode、包内版本、架构和批准的摘要。输出目录必须全新。签名只生成本地副本和清单，失败时弃用该目录。公钥来自已复核构建，不能从下载端取信。

```bash
set +x
set -euo pipefail
KEY_SERVICE="<active-service>"
KEY_ACCOUNT="<account>"
repo=nexu-io/open-design
tag=desktop-next-updates
url="https://github.com/$repo/releases/download/$tag/"
# Mac 沿用上一步的 target、version、file 和 APPROVED_SHA256。
# Windows 先设置 target=win32-x64、version、file 和获批的 APPROVED_SHA256。
ext=zip
if [[ $target == win32-x64 ]]; then ext=exe; fi
out="upload-$target-$version"
tool=packaging/release/update-feed.mjs
node --input-type=module -e 'import {source} from "./apps/desktop/dist/update-source.js"; process.stdout.write(source.publicKeyPem)' > public.pem
digest="$(shasum -a 256 "$file" | cut -d ' ' -f1)"
test "$digest" = "$APPROVED_SHA256"
security find-generic-password -s "$KEY_SERVICE" -a "$KEY_ACCOUNT" -w | base64 -d |
  node packaging/release/update-feed.mjs sign "$target" "$version" public.pem "$file" 24 "$out"
```

仅首次创建，APPROVED_SHA 是获批完整提交。该命令会公开标签和预发布。创建错误时停止上传并交发布负责人撤回预发布。后续只复用它。读回确认 prerelease 为 true，latest 仍指向原正式版。

```bash
previous="$(gh api "repos/$repo/releases/latest" --jq .tag_name)"
gh release create "$tag" -R "$repo" --target "$APPROVED_SHA" --prerelease --latest=false --title "Desktop Next Updates" --notes "These files are for automatic updates. To install OpenDesign, download the installer from the separate desktop beta release."
test "$(gh release view "$tag" -R "$repo" --json isPrerelease --jq .isPrerelease)" = true
test "$(gh api "repos/$repo/releases/latest" --jq .tag_name)" = "$previous"
```

先发不可变包。公开后可被下载，未列入清单前不会触发更新。若已存在，只核对原包，不覆盖。摘要不符时停止，保留原清单。再发清单并用客户端同一下载器核验线上版本、目标、时间窗、签名、大小和批准摘要。verify 只在临时目录下载并清理，不启动安装器。失败时立即按下节撤回。

```bash
gh release upload "$tag" -R "$repo" "$out/$digest.$ext"
test "$(gh release download "$tag" -R "$repo" -p "$digest.$ext" -O - | shasum -a 256 | cut -d ' ' -f1)" = "$digest"
gh release upload "$tag" -R "$repo" "$out/$target.json" --clobber
node "$tool" verify "$target" "$version" public.pem "$url" "$digest"
```

灰度只靠分批分发启用公钥的引导包和逐平台上传清单。同平台所有已启用客户端都能收到，不能按账号或百分比分组。先限内部，再按批准名单，最后扩大分发。每轮确认重启、草稿、取消、签名和恢复正常再推进。替换清单有短暂 404 窗口，不能保证原子切换。

### 续签与撤回

发布负责人跟踪每个平台的 notAfterMs，密钥保管人按批准窗口续签。有效期为 1 到 336 小时。起点提前到签署前 10 分钟以兼容稍慢的客户端时钟，到期时间也相应提前 10 分钟，总时长不超过 14 天。到期后拒绝下载和安装，保留当前应用和草稿，续签后下次启动或手动检查恢复。是否每周续签由主人决定，下面只给手动命令。使用同一份已核实包，重新确认批准摘要，更新清单并复验，失败时撤回。

```bash
renew="renew-$target-$(date -u +%Y%m%dT%H%M%SZ)"
test "$(shasum -a 256 "$file" | cut -d ' ' -f1)" = "$digest"
security find-generic-password -s "$KEY_SERVICE" -a "$KEY_ACCOUNT" -w | base64 -d |
  node packaging/release/update-feed.mjs sign "$target" "$version" public.pem "$file" 336 "$renew"
gh release upload "$tag" -R "$repo" "$renew/$target.json" --clobber
node "$tool" verify "$target" "$version" public.pem "$url" "$digest"
```

撤回只移除受影响平台清单，不动标签、包或用户数据。发布负责人获批后执行，确认匿名请求返回 404。缓存和已下载副本可能在有效期内继续工作，通知用户选择稍后。恢复时重新上传仍有效的已审清单并执行 verify，或发布更高版本修复，不能降级。

```bash
gh release delete-asset "$tag" "$target.json" -R "$repo" --yes
test "$(curl -s -o /dev/null -w '%{http_code}' "$url$target.json")" = 404
```

如果还需撤下 ZIP，另行获批并确认所有有效清单均已停止引用该摘要，核实远端文件后再执行。此操作不会撤下首发页的 DMG。

```bash
test "$ext" = zip
test "$digest" = "$APPROVED_SHA256"
test "$(gh release download "$tag" -R "$repo" -p "$digest.zip" -O - | shasum -a 256 | cut -d ' ' -f1)" = "$digest"
gh release delete-asset "$tag" "$digest.zip" -R "$repo" --yes
test "$(curl -sS -o /dev/null -w '%{http_code}' "$url$digest.zip")" = 404
```
