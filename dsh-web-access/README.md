# Web 访问

在「设置 → Web 访问」中为当前 DSH Web UI 提供独立的访问入口，可选仅本机、局域网或指定地址，并可设置访问密码。适用于 DSH `0.4.0-alpha.1`（`engines.dsh` 为 `^0.4.0-alpha.1`）。

入口使用独立端口，把 HTTP 和 WebSocket 流量转发到 DSH。它默认关闭。关闭「启用访问入口」或停用插件后，入口立即停止监听；DSH 桌面窗口和本机服务不受影响。

## 用法

1. 打开「设置 → Web 访问」，开启「启用访问入口」。
2. 选择监听范围：
   - 仅本机：只有这台电脑能访问（`127.0.0.1`）。
   - 局域网：监听全部 IPv4 网卡（`0.0.0.0`），页面会列出可用地址。
   - 指定地址：只监听一个本机 IPv4 或 IPv6 地址，不接受 `0.0.0.0`、`::` 或主机名。
3. 按需修改端口（默认 8787），并决定是否要求访问密码。开启密码后，长度须为 8–256 个字符。
4. 点击「保存」，在「入口状态」中复制访问地址，发到需要访问的设备。启用密码后，访问者需先在登录页输入密码。

保存对监听范围、端口或密码开关的修改会重启入口，所有已登录会话都会失效。仅修改或移除密码也会让旧会话失效。关闭密码保护时，已保存的密码仍会保留；在密码保护已关闭的状态下，可点「移除已保存的密码」将其删除。

## 安全与限制

- 入口只提供 HTTP，不加密传输。访问密码、会话 Cookie 和会话内容都可能被同一网络中的其他人看到。请只在可信网络中使用，或通过 Tailscale / WireGuard 等加密隧道访问。
- 能进入入口的人拥有 DSH 所有者权限，可操作会话、文件和工具。
- 入口以每次启用或重新配置时生成的私有凭据访问上游，停用或重新配置会撤销旧凭据和旧访问会话。浏览器的 DSH 登录 Cookie 不会转发到上游，上游的 `Set-Cookie` 也不会返回给入口客户端。
- 访问密码保存在 DSH 凭据库，引用名 `DSH_WEB_ACCESS_PASSWORD`，不写入插件配置。也可以在启动 DSH 前设置同名环境变量作为回退密码。
- 同一 IP 在 5 分钟内输错 10 次后会被暂时拒绝（429）。登录 Cookie 默认有效期为 7 天。访问 `http://<入口地址>/__dsh-web-access/logout` 可退出该入口的登录，不影响桌面窗口。
- 不提供 HTTPS 证书、内网穿透、DDNS 或按用户分配权限。
- 其他设备打不开时，请检查地址、网络和系统防火墙是否允许入站连接。

## 手动配置

配置保存在当前 profile 的 `web-access` 插件行，也可以在 `cordis.patch.yml` 中修改（修改后重新加载插件）：

```yaml
- id: web-access
  name: '@local/dsh-web-access'
  config:
    enabled: true
    scope: lan          # loopback | lan | custom
    customHost: ''      # scope 为 custom 时填一个本机 IP
    port: 8787
    passwordEnabled: true
```

不要把密码写在这里；请使用设置页、DSH 凭据库或 `DSH_WEB_ACCESS_PASSWORD` 环境变量。

## 开发与测试

Host 插件在 `index.js`，网关在 `gateway.js`，登录页在 `login-page.js`，设置页在 `client.js`。在本目录运行 `node --test`。

自 `1.0.1` 起适配 DSH `0.4.0-alpha.1`：Host 注入键由 `connection.authentication` 改为 `connection:authentication`，设置页注入键由 `remote.credentials` 改为 `remote:credentials`（`ctx.connection.authentication`、`ctx.remote.credentials` 等属性访问写法不变）。此前 `1.0.0` 面向 DSH `0.3.0-rc.4`。
