# DSH 插件

本机自用的 DeepSeek Harness 插件，放在 `D:\workspace\dsh-plugins`。一个子目录就是一个插件，彼此独立。

| 插件 | 用途 |
| --- | --- |
| [dsh-global-prompt](./dsh-global-prompt/) | 在「设置 → 全局提示词」里写一段全局系统提示，所有会话、Agent 和子代理共用。 |
| [dsh-mcp-manager](./dsh-mcp-manager/) | 在「设置 → MCP 服务器」里添加、测试、启停和管理 MCP 服务器，为会话提供外部工具。 |
| [dsh-skill-manager](./dsh-skill-manager/) | 在「设置 → 技能管理」里从本机路径或公开 GitHub 仓库链接安装、查看和删除用户级 skill。 |
| [dsh-web-access](./dsh-web-access/) | 在「设置 → Web 访问」里给当前 DSH Web UI 开一个访问入口：可选仅本机、局域网或指定地址，并可用访问密码保护。 |

## 安装

在 DSH 的「插件」页点「添加插件」，选本地目录，填入要装的插件目录，例如：

```text
D:\workspace\dsh-plugins\dsh-global-prompt
```

命令行里装了 `dsh` 的话也可以：

```powershell
dsh plugin add D:\workspace\dsh-plugins\dsh-global-prompt
```

DSH 会把插件链接进当前 profile。更新这里的文件后，在插件页把对应插件关掉再打开，或重启 DSH 即可。卸载也在插件页操作。

## 插件列表

### dsh-global-prompt

安装后在「设置 → 全局提示词」里启用、停用和编辑提示词，点「保存」后在下一次模型请求生效，不用重启。配置保存在当前 profile，卸载插件前可以先备份提示词。详细说明见 [插件 README](./dsh-global-prompt/README.md)。

### dsh-mcp-manager

安装后在「设置 → MCP 服务器」里点「添加服务器」，可以连接远程 Streamable HTTP 端点或启动本地 stdio 命令。页面会实时显示连接状态和工具数量，支持测试连接、重启、编辑、启停和删除，不必手写 profile 配置。令牌和标记为凭据的请求头、环境变量保存在 DSH 凭据库，不写入配置文件。详细说明、安全提示和当前限制见 [插件 README](./dsh-mcp-manager/README.md)。

### dsh-skill-manager

安装后在「设置 → 技能管理」里把本机包含 `SKILL.md` 的文件夹、单个 `.md` 文件，或公开的 GitHub 仓库链接（自动选取仓库里的 skill 文件夹并下载）安装为用户级 skill，查看所有可用 skill 的说明和指令正文，并删除用户目录里的 skill。安装或删除提交后会立即通知 DSH 技能注册表刷新缓存，列表当场更新，无需手动点「刷新」。多 skill 仓库可粘贴具体的 `/tree/分支/目录` 链接。内置、项目和其他来源只读；删除前有二次确认，无法删除用户目录之外的 skill。详细说明见 [插件 README](./dsh-skill-manager/README.md)。

### dsh-web-access

安装后在「设置 → Web 访问」里选择监听范围（仅本机 / 局域网全部 IPv4 网卡 / 指定地址）、端口以及是否要求访问密码。入口由插件另开一个端口反向代理当前 DSH Web UI，DSH 自带的本地服务不变；保存关闭入口或停用插件后即停止监听。访问密码保存在 DSH 凭据库（引用名 `DSH_WEB_ACCESS_PASSWORD`），不写入插件配置。入口只提供 HTTP，请只在可信网络或加密隧道中使用。详细说明、安全限制和退出方式见 [插件 README](./dsh-web-access/README.md)。

## 新增插件

1. 在仓库根目录新建插件目录，目录名与 `package.json` 的包名对应，例如 `dsh-my-plugin` / `@local/dsh-my-plugin`。
2. 每个插件至少包含 `package.json`、`cordis.patch.yml`、`index.js` 和 `README.md`。需要浏览器界面时再加 `client.js` 及图标、语言文件。
3. 在 `package.json` 的 `engines.dsh` 写明支持的 DSH 版本。打包进 `files` 的内容应和实际运行用的文件一致。
4. 第三方依赖装在该插件自己的目录里：进入目录运行 `pnpm install --prod`。`node_modules/` 不入库，`pnpm-lock.yaml` 入库。
5. 在根 README 的插件表和「插件列表」里补上新插件。

仓库的 `.gitignore` 已忽略各插件目录下的 `node_modules/`。
