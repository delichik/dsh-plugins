# DSH 插件

本仓库收录若干供本机使用的 DeepSeek Harness 插件，位于 `D:\workspace\dsh-plugins`。每个子目录对应一个独立插件，各插件之间互不依赖。

| 插件 | 用途 |
| --- | --- |
| [dsh-global-prompt](./dsh-global-prompt/) | 在「设置 → 全局提示词」中维护全局系统提示词，供所有会话、Agent 和子代理共用。 |
| [dsh-mcp-manager](./dsh-mcp-manager/) | 在「设置 → MCP 服务器」中添加、测试、启停和管理 MCP 服务器，为会话提供外部工具。 |
| [dsh-skill-manager](./dsh-skill-manager/) | 在「设置 → 技能管理」中从本机路径或公开 GitHub 仓库安装、查看和删除用户级 skill。 |
| [dsh-web-access](./dsh-web-access/) | 在「设置 → Web 访问」中为当前 DSH Web UI 配置访问入口，支持仅本机、局域网或指定地址监听，并可启用访问密码保护。 |

## 安装

在 DSH 的「插件」页面选择「添加插件」，然后选择本地目录并填写待安装插件的路径，例如：

```text
D:\workspace\dsh-plugins\dsh-global-prompt
```

如已安装 `dsh` 命令行工具，也可执行：

```powershell
dsh plugin add D:\workspace\dsh-plugins\dsh-global-prompt
```

DSH 会将插件链接到当前 profile。修改本仓库中的文件后，请在插件页面禁用并重新启用相应插件，或重启 DSH。卸载操作同样在插件页面完成。

## 插件列表

### dsh-global-prompt

安装后，可在「设置 → 全局提示词」中启用、停用和编辑提示词。点击「保存」后，修改将在下一次模型请求时生效，无需重启。配置保存在当前 profile 中；卸载插件前，可先备份提示词。详细说明见 [插件 README](./dsh-global-prompt/README.md)。

### dsh-mcp-manager

安装后，可在「设置 → MCP 服务器」中点击「添加服务器」，连接远程 Streamable HTTP 端点或启动本地 stdio 命令。页面实时显示连接状态和工具数量，并支持测试连接、重启、编辑、启停和删除服务器，无需手动编写 profile 配置。令牌以及标记为凭据的请求头、环境变量均保存在 DSH 凭据库中，不写入配置文件。详细说明、安全提示和当前限制见 [插件 README](./dsh-mcp-manager/README.md)。

### dsh-skill-manager

安装后，可在「设置 → 技能管理」中将以下来源安装为用户级 skill：包含 `SKILL.md` 的本机文件夹、单个 `.md` 文件，或公开的 GitHub 仓库链接（插件将自动选取仓库中的 skill 文件夹并下载）。页面可查看所有可用 skill 的说明和指令正文，并可删除用户目录中的 skill。安装或删除完成后，插件会立即通知 DSH 技能注册表刷新缓存，列表随之更新，无需手动点击「刷新」。包含多个 skill 的仓库可粘贴指向具体目录的 `/tree/分支/目录` 链接。内置、项目及其他来源的 skill 为只读；删除前需二次确认，且无法删除用户目录之外的 skill。详细说明见 [插件 README](./dsh-skill-manager/README.md)。

### dsh-web-access

安装后，可在「设置 → Web 访问」中选择监听范围（仅本机、局域网全部 IPv4 网卡或指定地址）、端口以及是否要求访问密码。该入口由插件使用独立端口反向代理当前 DSH Web UI，DSH 自带的本地服务保持不变。保存设置并关闭入口，或停用插件后，入口将停止监听。访问密码保存在 DSH 凭据库中（引用名 `DSH_WEB_ACCESS_PASSWORD`），不写入插件配置。入口仅提供 HTTP，请仅在可信网络或加密隧道中使用。详细说明、安全限制和退出方式见 [插件 README](./dsh-web-access/README.md)。

## 新增插件

1. 在仓库根目录创建插件目录，目录名应与 `package.json` 中的包名对应，例如 `dsh-my-plugin` / `@local/dsh-my-plugin`。
2. 每个插件至少包含 `package.json`、`cordis.patch.yml`、`index.js` 和 `README.md`。如需提供浏览器界面，还应包含 `client.js`、图标和语言文件。
3. 在 `package.json` 的 `engines.dsh` 中注明支持的 DSH 版本。`files` 字段列出的打包内容应与实际运行所需文件一致。
4. 第三方依赖应安装在各插件目录内：进入该目录后运行 `pnpm install --prod`。`node_modules/` 不纳入版本控制，`pnpm-lock.yaml` 需要提交。
5. 在根目录 README 的插件表和「插件列表」中补充新插件的说明。

仓库的 `.gitignore` 已忽略各插件目录下的 `node_modules/`。
