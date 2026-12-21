# 技能管理

在 DSH 的「设置 → 技能管理」里安装、查看和删除用户级 Agent Skills。适用于 DSH `0.3.0-rc.4`。

安装后的 skill 会进入 DSH 自己的用户 skill 目录（默认 `~/.dsh/skills`，设置了 `DSH_HOME` 时为 `$DSH_HOME\skills`）。文件写入或删除提交后，插件会立即通知 DSH 的技能注册表清除旧缓存，可用列表当场更新，无需重启、刷新页面或点「刷新」。新对话可直接用 `/名称` 调用或由模型按需加载。已经打开的对话中，模型会读到更新后的目录；但 DSH 自己的 `/` 建议菜单会缓存该对话的旧目录，新 skill 可能要到新开对话后才出现在 `/` 菜单里。只允许手动调用（`disable-model-invocation: true`）的新 skill 也建议在新对话里使用。

## 用法

### 安装

在「设置 → 技能管理」的「安装 skill」里填写本机绝对路径，或粘贴 GitHub 仓库链接，然后点「安装」：

- **目录型 skill**：填写包含 `SKILL.md` 的整个文件夹。插件会校验 frontmatter，然后把 `SKILL.md` 和同目录下的 `references/`、`scripts/`、其他资源一起复制到用户 skill 目录。目标文件夹名使用 frontmatter 里的 `name`，不是来源文件夹名。
- **单文件 skill**：填写一个 `.md` 文件的路径，例如 `D:\skills\quick-review.md`。插件会把它复制为 `<name>.md`。
- **GitHub 仓库**：直接粘贴公开仓库链接，例如 `https://github.com/blader/humanizer`。插件通过 GitHub API 读取仓库文件树，自动找到唯一的 skill 文件夹，只下载该文件夹里的文件，再用同一套校验、冲突保护、暂存和复制流程安装。

路径两侧的引号和开头的 `~` 会自动处理。安装只读取来源，不会移动或修改原文件。

GitHub 链接的选择规则：

- 仓库只有一个 `SKILL.md`（例如单 root skill 仓库）或只有一种规范布局时自动安装。
- 同时存在根目录 `SKILL.md` 和 `skills/<名称>/SKILL.md` 且内容相同时，把相同文件视为同一份，优先选择 `skills/<名称>/`，这样只复制该 skill 目录，而不是整个仓库。`blader/humanizer` 就属于这种布局，实际选中并下载的是 `skills/humanizer/SKILL.md`。
- 仓库包含多个不同的 skill 时，插件会列出候选并拒绝猜测。此时粘贴具体目录链接即可，例如 `https://github.com/owner/repo/tree/main/skills/name`。
- 目前只支持公开的 GitHub 仓库链接（`github.com`）；不支持私有仓库、GitLab 等其他网站、直接压缩包或 git clone。只下载选中文件夹里的仓库文件，不包含 `.git` 历史；含符号链接或 Git 子模块的远程 skill 会被拒绝。
- 远程安装需要访问 GitHub API 和 `raw.githubusercontent.com`，每个文件下载有超时，整个 skill 仍受 1000 个文件、50 MiB、说明文件 1 MiB 的限制。未登录 GitHub API 时每小时只有有限的请求次数，被限流后请稍后再试。下载文件先进入系统临时目录，安装结束或失败都会清理。

安装前会检查 `name`、`description`、YAML 语法以及 `disable-model-invocation` / `user-invocable` 的取值，规则与 DSH 的文件系统 skill 提供方一致。`name` 必须是小写字母、数字和单个连字符组成的 kebab-case。

以下情况会拒绝安装并给出原因，不会覆盖已有内容：

- 技能目录或来源里已有同名 skill；
- 用户目录已有同名条目；
- 缺少或写错 frontmatter、名称不合法；
- 文件夹里含有符号链接或不受支持的远程条目；
- 单个 skill 超过 1000 个文件、总计 50 MiB，或说明文件超过 1 MiB。

### 查看

「可用 skill」列出 DSH 当前全局目录里可用的 skill，用户安装的排在前面。每个条目显示名称、描述、来源和调用是否被关闭。点「查看」会按需读取并展开：

- 适用场景（`whenToUse`，如果有）；
- 调用方式（模型可调用、`/` 命令可调用，或两者）；
- 来源和技能文件位置；
- 当前完整的指令正文。

内置、项目、共享 Agent 目录、自定义目录等其他来源的 skill 也可以查看，但标记为只读。指令正文仅作为纯文本显示，不执行其中的代码或 Markdown。

在资源管理器、编辑器或终端里从外部增删文件后，点「刷新」重新读取即可。由本页完成的安装和删除不需要这一步：列表会立即反映已确认的文件变化，并自动重读目录与 DSH 注册表对账。这里展示的是 DSH 的全局技能目录；只属于某个 Agent 预设作用域的 skill 不在此页范围内。技能注册表报告扫描不完整时会显示提示。

### 删除

只有保存在 DSH 用户 skill 目录里的条目才有「删除」按钮。点「删除」后会在原位置显示二次确认；确认后：

- 目录型 skill：永久删除整个条目文件夹，包括 `references/`、`scripts/` 等附带资源；
- 单文件 skill：永久删除对应的 `.md` 文件。

删除不可撤销。内置 skill、项目 skill、`~/.agents/skills` 等共享目录、用户目录下的 `.system` 以及其他来源永远只读，不能从这里删除。即使用户目录里的条目是符号链接，也只移除链接本身，不会跟随到目录外。

## 说明

- 安装和删除都以 DSH 的 `ctx.skills` 注册表为准：列表、详情和删除前检查读取的是当前生效的 skill。插件只额外注册一个不提供任何 skill 的失效信号 provider，通过 DSH 公开的 `registerProvider` / `control.invalidate()` 接口，在文件提交后主动清空注册表缓存并触发 `skills/change`。随后立即读取注册表确认结果（必要时最多轮询约 5 秒），不依赖系统目录监听是否及时或是否漏掉事件。若注册表暂时仍返回旧列表或请求失败，页面会先保留已确认的安装/删除结果，并在后台自动重试对账，不要求用户点「刷新」。
- 「技能管理」是一个设置页。Host 半注册了需要 DSH 身份验证的 JSON 接口（`/api/skill-manager/catalog`、`/detail`、`/install`、`/delete`），不会另开端口或服务器。
- 插件不修改 DSH 自带文件，也不把 skill 的正文写入日志。安装/删除文件操作在 Host 内串行执行；本地安装的暂存目录位于用户 skill 目录旁边，不会出现在技能扫描范围里，失败时会清理。远程来源的同名冲突、回滚和本地校验规则完全相同。
- 卸载本插件只会移除设置页；已经安装到用户 skill 目录的 skill 会保留。

## 开发与验证

目录里包含 Host 入口、存储与校验逻辑、路由、浏览器页面、语言元数据、图标和 Node 内置测试。依赖只有 `yaml`，已锁在 `pnpm-lock.yaml`。

```powershell
# 本机安装依赖（仓库根目录的 pnpm 路径见根 README）
pnpm install --prod

# 运行自动化测试
node --test test/*.test.js
```

测试在系统临时目录中创建并清理自己的夹具，覆盖解析、安装目录型与单文件 skill、冲突/回滚、资源复制、删除保护、主动失效信号及监听器失败容错、注册表同步等待、路由验证、界面文案完整性，以及 GitHub 链接识别、文件和目录选择、远程错误/超时/限流/大小限制、临时目录清理和远程安装到本地用户目录的完整流程。远程测试使用注入的假 GitHub 响应，不访问真实仓库。

`test/real-registry.integration.mjs` 是可选的进程内集成检查：它使用当前安装的 DSH 自带 Cordis、真实 `SkillRegistry` 和 `FileSystemSkillProvider`，并特意关闭文件系统监听，证明仅靠插件的主动失效信号也能在临时用户目录中经插件注册的路由立即完成安装、列表、查看和删除。它不连接真实用户 skill 目录，也不监听端口。用 DSH 的 Node 模式运行：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& $env:DSH_NODE_EXECUTABLE test/real-registry.integration.mjs
```
