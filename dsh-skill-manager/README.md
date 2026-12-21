# 技能管理

本插件用于在 DSH 的「设置 → 技能管理」页面中安装、查看和删除用户级 Agent Skills。适用于 DSH `0.3.0-rc.4`。

安装后的 skill 将存入 DSH 自身的用户 skill 目录（默认为 `~/.dsh/skills`；设置了 `DSH_HOME` 时为 `$DSH_HOME\skills`）。文件写入或删除提交后，插件会立即通知 DSH 技能注册表清除旧缓存，可用列表随之更新，无需重启、刷新页面或手动点击「刷新」。新对话可直接通过 `/名称` 调用，或由模型按需加载。在已经打开的对话中，模型会读取更新后的目录；但 DSH 自身的 `/` 建议菜单会缓存该对话的旧目录，因此新安装的 skill 可能需待新对话创建后才会出现在 `/` 菜单中。仅允许手动调用（`disable-model-invocation: true`）的新 skill 同样建议在新对话中使用。

## 用法

### 安装

在「设置 → 技能管理」的「安装 skill」区域填写本机绝对路径，或粘贴 GitHub 仓库链接，然后点击「安装」：

- 目录型 skill：填写包含 `SKILL.md` 的文件夹路径。插件将校验 frontmatter，并将 `SKILL.md` 及同目录下的 `references/`、`scripts/` 和其他资源一并复制到用户 skill 目录。目标文件夹名称取自 frontmatter 中的 `name` 字段，而非来源文件夹名称。
- 单文件 skill：填写 `.md` 文件的路径，例如 `D:\skills\quick-review.md`。插件会将其复制为 `<name>.md`。
- GitHub 仓库：直接粘贴公开仓库链接，例如 `https://github.com/blader/humanizer`。插件通过 GitHub API 读取仓库文件树，自动查找唯一的 skill 文件夹，仅下载该文件夹内的文件，再按本地安装相同的校验、冲突保护、暂存和复制流程完成安装。

路径首尾的引号以及开头的 `~` 会被自动处理。安装操作仅读取来源，不会移动或修改原文件。

GitHub 链接的选择规则：

- 仓库仅包含一个 `SKILL.md`（例如仅含根目录 skill 的仓库）或仅有一种规范布局时，插件将自动安装。
- 若根目录的 `SKILL.md` 与 `skills/<名称>/SKILL.md` 同时存在且内容相同，插件会将相同文件视为同一份，并优先选择 `skills/<名称>/`。因此只复制该 skill 目录，而非整个仓库。`blader/humanizer` 即采用此布局，实际选中并下载的是 `skills/humanizer/SKILL.md`。
- 仓库包含多个不同的 skill 时，插件会列出候选项并拒绝自行猜测。此时请粘贴指向具体目录的链接，例如 `https://github.com/owner/repo/tree/main/skills/name`。
- 当前仅支持公开的 GitHub 仓库链接（`github.com`）；不支持私有仓库、GitLab 等其他网站、直接提供的压缩包或 `git clone`。插件仅下载所选文件夹内的仓库文件，不包含 `.git` 历史；包含符号链接或 Git 子模块的远程 skill 将被拒绝安装。
- 远程安装需要访问 GitHub API 和 `raw.githubusercontent.com`。单个文件下载设有超时，整个 skill 仍受 1000 个文件、50 MiB 以及说明文件 1 MiB 的上限约束。未登录 GitHub API 时，每小时可用的请求次数有限，触发限流后请稍后重试。下载文件首先写入系统临时目录，安装完成或失败后均会清理。

安装前，插件会校验 `name`、`description`、YAML 语法以及 `disable-model-invocation` / `user-invocable` 的取值，校验规则与 DSH 的文件系统 skill 提供方一致。`name` 必须为小写字母、数字和单个连字符组成的 kebab-case 格式。

出现以下情况时，安装将被拒绝并显示原因，已有内容不会被覆盖：

- 技能目录或来源中已存在同名 skill；
- 用户目录中已存在同名条目；
- 缺少 frontmatter，或 frontmatter 书写有误、名称不合法；
- 文件夹中包含符号链接或不受支持的远程条目；
- 单个 skill 超过 1000 个文件或总计 50 MiB，或说明文件超过 1 MiB。

### 查看

「可用 skill」列出 DSH 当前全局目录中可用的 skill，用户安装的 skill 排在前面。每个条目显示名称、描述、来源以及调用是否已关闭。点击「查看」后，插件将按需读取并展开以下内容：

- 适用场景（`whenToUse`，如有）；
- 调用方式（模型可调用、`/` 命令可调用，或两者均可）；
- 来源和技能文件位置；
- 当前完整的指令正文。

内置、项目、共享 Agent 目录、自定义目录等其他来源的 skill 也可查看，但标记为只读。指令正文仅以纯文本显示，其中的代码或 Markdown 不会被执行。

在资源管理器、编辑器或终端中从外部增删文件后，点击「刷新」重新读取即可。通过本页面完成的安装和删除无需此操作：列表会立即反映已确认的文件变化，并自动重新读取目录，与 DSH 注册表核对。此处展示的是 DSH 的全局技能目录；仅属于某个 Agent 预设作用域的 skill 不在本页面范围内。若技能注册表报告扫描不完整，页面将显示提示。

### 删除

仅保存在 DSH 用户 skill 目录中的条目提供「删除」按钮。点击「删除」后，将在原位置显示二次确认；确认后：

- 目录型 skill：永久删除整个条目文件夹，包括 `references/`、`scripts/` 等附带资源；
- 单文件 skill：永久删除对应的 `.md` 文件。

删除操作不可撤销。内置 skill、项目 skill、`~/.agents/skills` 等共享目录、用户目录下的 `.system` 以及其他来源的 skill 始终为只读，无法从此页面删除。即使用户目录中的条目是符号链接，也仅移除链接本身，不会跟随链接到目录之外。

## 说明

- 安装和删除均以 DSH 的 `ctx.skills` 注册表为准：列表、详情和删除前检查读取的都是当前生效的 skill。插件仅额外注册一个不提供任何 skill 的失效信号 provider，并通过 DSH 公开的 `registerProvider` / `control.invalidate()` 接口，在文件提交后主动清空注册表缓存并触发 `skills/change`。随后立即读取注册表以确认结果（必要时最多轮询约 5 秒），不依赖系统目录监听是否及时或是否漏掉事件。若注册表暂时仍返回旧列表或请求失败，页面会保留已确认的安装或删除结果，并在后台自动重试核对，无需用户点击「刷新」。
- 「技能管理」是一个设置页。Host 半注册了需要 DSH 身份验证的 JSON 接口（`/api/skill-manager/catalog`、`/detail`、`/install`、`/delete`），不会另开端口或服务器。
- 插件不修改 DSH 自带文件，也不会将 skill 正文写入日志。安装和删除文件的操作在 Host 内串行执行；本地安装的暂存目录位于用户 skill 目录旁边，不会出现在技能扫描范围中，失败时会被清理。远程来源的同名冲突、回滚和校验规则与本地安装完全相同。
- 卸载本插件仅会移除设置页；已安装到用户 skill 目录中的 skill 仍会保留。

## 开发与验证

本目录包含 Host 入口、存储与校验逻辑、路由、浏览器页面、语言元数据、图标以及基于 Node 内置测试运行器的测试。唯一的第三方依赖为 `yaml`，已锁定在 `pnpm-lock.yaml` 中。

```powershell
# 在本机安装依赖
pnpm install --prod

# 运行自动化测试
node --test test/*.test.js
```

测试在系统临时目录中创建并清理各自的夹具，覆盖解析、目录型与单文件 skill 的安装、冲突与回滚、资源复制、删除保护、主动失效信号及监听器失败容错、注册表同步等待、路由验证、界面文案完整性，以及 GitHub 链接识别、文件与目录选择、远程错误、超时、限流、大小限制、临时目录清理，还有从远程安装到本地用户目录的完整流程。远程测试使用注入的模拟 GitHub 响应，不访问真实仓库。

`test/real-registry.integration.mjs` 为可选的进程内集成检查。该脚本使用当前安装的 DSH 自带的 Cordis、真实的 `SkillRegistry` 和 `FileSystemSkillProvider`，并特意关闭文件系统监听，以验证仅依靠插件的主动失效信号，即可在临时用户目录中通过插件注册的路由立即完成安装、列表、查看和删除。该脚本不连接真实用户 skill 目录，也不监听端口。请使用 DSH 的 Node 模式运行：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& $env:DSH_NODE_EXECUTABLE test/real-registry.integration.mjs
```
