# 技能管理

在「设置 → 技能管理」中安装、列出和删除用户级 skill。适用于 DSH `0.4.0-alpha.1`（插件 `1.5.0` 起，`engines.dsh` 为 `^0.4.0-alpha.1`）。用户 skill 目录的解析规则与当前 DSH 保持一致。

## 安装

在「安装 skill」里粘贴官方 `npx skills add` 命令，或只填远程来源，然后点击「安装」。例如：

```sh
npx skills add Leonxlnx/taste-skill --skill design-taste-frontend
```

- 支持官方 `skills` CLI 的远程来源：`owner/repo`、GitHub / Git 链接、`/tree/分支/目录` 等。来源里有多个 skill 时请加 `--skill 名称`。
- 下载由官方 `skills` 包（`npx skills` 的同一实现）在临时目录完成，随后校验 frontmatter 并整份复制到用户 skill 目录。命令中的 `-y`、`--copy`、`-g`、`--agent` 会被忽略，安装位置固定为用户 skill 目录。
- 不再支持本机路径或文件夹，也不再使用 GitHub API 直接下载。`--all`、`--rename`、`--exclude` 等未支持参数会被拒绝。
- 已有同名 skill 时不会覆盖。单个 skill 最多 20000 个文件、总计 256 MiB，说明文件不超过 1 MiB。

安装完成后列表会自动更新，无需刷新或重启。新 skill 可在新对话中通过 `/名称` 调用，或由模型按需加载；已打开的对话里，`/` 建议菜单可能仍显示旧列表。仅允许手动调用的 skill 也建议在新对话中使用。

## 列表与删除

「可用 skill」只显示名称和归属，不显示说明、适用条件、调用方式或指令正文，也不提供正文查看。列表包含全局可用的 skill 和用户目录中的有效 skill，用户安装的排在前面；内置、项目、共享 Agent 目录和其他来源的 skill 在此只读。

用户目录中的 skill 可删除，删除前会二次确认；目录型 skill 会删掉整个文件夹及其资源，单文件 skill 会删掉对应 `.md` 文件，均无法撤销。能否删除以用户目录中的实际文件为准，不会仅凭 DSH 全局列表里的来源标记把已安装副本当作内置项。

通过本页安装或删除后，列表会自动更新。外部文件有变动时，点「刷新」重新读取。

## 说明

- 用户 skill 默认保存在 `~/.dsh/skills`；设置 `DSH_HOME` 时为 `$DSH_HOME\skills`，空白值视为未设置，`~`、`~/`、`~\` 会展开为系统用户目录。这与 DSH 文件系统 skill 提供方的 `resolveDshHome()` 一致。
- 页面显示 `ctx.skills.snapshot()` 全局层中可用的 skill，以及 `<dshHome>/skills` 中的有效 skill；仅属于其他 Agent 预设（通过预设的自定义目录或预设作用域挂载）且不在用户目录的 skill 不在全局层中，因此不在此列出。
- 卸载本插件只移除设置页，已安装的 skill 仍保留。

## 开发与测试

Host 入口和逻辑在 `index.js`、`manager.js`、`npx.js`、`routes.js`，测试在 `test/`。依赖只有 `yaml` 和官方 `skills` 包。在本目录运行：

```powershell
node --test
```

可选的进程内集成检查见 `test/real-registry.integration.mjs`，用 DSH 的 Node 模式运行。直接执行 `node --test` 时若没有 DSH 运行时环境，该脚本会打印 `SKIP` 并正常退出；在 DSH 自带环境（已设置 `DSH_INSTALL_DIR` 与 `ELECTRON_RUN_AS_NODE=1`）中运行则挂载真实的 `dsh-skill`、`dsh-skill-filesystem` 与 Cordis 服务，并用注入的假安装步骤覆盖安装流程，不访问外网。