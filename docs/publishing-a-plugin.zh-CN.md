# 发布 OpenDesign 插件

OpenDesign registry v1 复用 GitHub 作为后端。CLI 是 canonical workflow；
产品 UI 和 agent 创建流程只是包装这些命令。

## 1. 创建

```bash
od plugin scaffold --id plugin-name --title "Plugin name" --out ./plugins/community
```

脚手架只接受不带命名空间的 ID（如 `plugin-name`），并生成
`./plugins/community/plugin-name/`。公开 registry 使用
`vendor/plugin-name` 形式的完整名称。

## 2. 校验和打包

```bash
od plugin validate ./plugins/community/plugin-name
od plugin pack ./plugins/community/plugin-name
```

这个示例使用 `SKILL.md` 和 `open-design.json` 作为源码文件。
默认在插件目录旁写入 .tgz 文件；如果使用 `--out`，请指定压缩包文件名，而不是目录。

## 3. 登录

```bash
od plugin login
od plugin whoami --json
```

这两个命令包装 GitHub CLI。token 留在 `gh`，OpenDesign 不保存 GitHub
凭据。

## 4. 发布

```bash
od plugin publish plugin-name --to open-design --repo https://github.com/vendor/plugin-name
```

此命令输出 GitHub 提交链接和建议正文。打开链接检查并提交；仅运行命令不会发布插件。
生成的正文会注明目标 registry 条目的路径。

## 5. 从 registry 安装

```bash
od marketplace refresh official
od marketplace search "plugin-name" --json
od plugin install vendor/plugin-name
od plugin info vendor/plugin-name --json
```

将 `vendor/plugin-name` 换成搜索结果中的完整 registry 名称。
安装记录会保留 marketplace provenance、resolved source、manifest digest 和
archive integrity。`official` / `trusted` 来源默认安装为 trusted；`restricted`
来源仍然保持 restricted，直到用户主动授权。

## 6. Yank 版本

```bash
od plugin yank vendor/plugin-name@1.0.0 --reason "Security issue"
```

使用完整 registry 名称和确切版本。命令只输出 registry 审查链接，不会直接撤回版本。
Yank 不删除元数据和包。新安装会拒绝 yanked version；已经存在的精确 lockfile
重放可以在 integrity 匹配且 archive 仍可访问时带警告继续。
