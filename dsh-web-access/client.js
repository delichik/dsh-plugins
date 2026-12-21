/**
 * Browser half of the Web access bundle.
 *
 * Contributes a dedicated page to Settings. The page edits the Host row
 * `web-access` through the shared settings form, stores the optional access
 * password in DSH's credential store, and reads live listener status from the
 * owner-only `api/web-access/status` route.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-web-access',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } = React

    const NS = 'webAccess'
    const SETTINGS_ID = 'web-access'
    const ENTRY_ID = 'web-access'
    const PASSWORD_REF = 'DSH_WEB_ACCESS_PASSWORD'
    const STATUS_ROUTE = 'api/web-access/status'
    const DEFAULT_PORT = '8787'
    const DEFAULT_CONFIG = { enabled: false, scope: 'loopback', customHost: '', port: DEFAULT_PORT, passwordEnabled: false }
    const SCOPE_VALUES = ['loopback', 'lan', 'custom']
    const MIN_PASSWORD_LENGTH = 8
    const MAX_PASSWORD_LENGTH = 256

    const zh = {
      title: 'Web 访问',
      description: '为当前 DSH Web UI 提供独立的访问入口。可设置监听范围、端口以及是否启用访问密码保护，保存后立即生效。',
      statusTitle: '入口状态',
      readOnly: '当前配置为只读，无法修改。',
      refresh: '刷新状态',
      refreshing: '刷新中…',
      statusLoading: '正在读取入口状态…',
      statusUnavailableHint: '请确认插件已启用，然后刷新状态。仍可修改并保存下方设置。',
      statusStale: '状态刷新失败，下方显示的是上次读取的结果。',
      statusNotConverged: '入口状态尚未反映最新设置，下方可能仍为上次读取的结果。',
      formLoading: '正在读取设置…',
      formUnavailable: '当前无法读取 Web 访问设置。请确认插件已启用，或关闭设置页后重试。',
      phaseDisabled: '未开启',
      phaseRunning: '运行中',
      phaseBlocked: '等待设置密码',
      phaseError: '无法启动',
      phaseUnavailable: '状态不可用',
      phaseLoading: '读取中…',
      statusDisabledHint: '访问入口未开启。开启下方开关并保存后，此处将显示可复制的访问地址。',
      statusBlockedHint: '入口正在监听，但尚未设置访问密码，因此所有访问请求均会被拒绝。请在下方设置密码并保存。',
      errorInvalidBind: '自定义地址不可用：请填写一个具体的本机 IPv4 或 IPv6 地址，不得使用 0.0.0.0 或 ::。',
      errorPortInUse: '端口已被占用，请更换端口后重新保存。',
      errorPermission: '没有权限监听该地址或端口。请更换端口（建议使用 1024 以上）或检查系统权限。',
      errorBindFailed: '无法监听所选地址和端口。请检查该地址是否属于本机，以及端口是否可用。',
      errorInternal: '访问入口暂时无法启动，请稍后重试或重新加载插件。',
      errorUnknown: '访问入口启动失败，请检查监听范围和端口后重试。',
      kindLoopback: '本机',
      kindLan: '局域网',
      kindCustom: '指定地址',
      copy: '复制',
      copied: '已复制',
      copyFailed: '复制失败',
      copyAria: '复制访问地址 {url}',
      copyAnnounceCopied: '已复制访问地址 {url}。',
      copyAnnounceFailed: '复制失败，请手动选择并复制地址：{url}',
      requiresPassword: '访问此地址需要输入访问密码。',
      noPasswordOnUrl: '未启用密码：任何能够访问此地址的用户均可直接进入并控制 DSH。',
      noPasswordLoopbackNote: '未启用密码：这台电脑上的其他程序或用户也可访问此入口（开启访问密码后除外）。',
      copyHint: '请将地址发送至需要访问的设备。若已启用访问密码，访问者打开后需先输入密码。',
      enableLabel: '启用访问入口',
      enableHint: '保存后生效，关闭后将立即停止监听。不影响 DSH 桌面窗口和本地使用。',
      scopeLabel: '监听范围',
      scopeHint: '选择此入口监听的网络接口和地址。',
      scopeLoopback: '仅本机',
      scopeLoopbackHint: '仅监听 127.0.0.1，只有这台电脑可以访问。',
      scopeLan: '局域网',
      scopeLanHint: '监听全部 IPv4 网卡，同一网络中的设备可通过本机 IP 访问。',
      scopeCustom: '指定地址',
      scopeCustomHint: '仅监听一个指定的本机 IP，适用于只开放某一网络接口的场景。',
      scopeCustomCode: '一个本机 IP 地址',
      customHostLabel: '本机地址',
      customHostPlaceholder: '例如 192.168.1.20 或 ::1',
      customHostHint: '请填写这台电脑某个网络接口上的 IPv4 或 IPv6 地址。不接受 0.0.0.0、:: 或主机名。',
      customHostEmptyError: '请输入要监听的本机地址。',
      customHostInvalidError: '请输入有效的 IPv4 或 IPv6 地址，例如 192.168.1.20 或 ::1。',
      customHostWildcardError: '不得填写 0.0.0.0 或 ::；如需监听全部 IPv4 网卡，请选择「局域网」。',
      detectedLabel: '检测到的本机 IPv4 地址：',
      detectedHint: '点击地址即可填入；也可手动输入列表之外的地址。',
      detectedNone: '未检测到可用的非回环 IPv4 地址，可手动填写。',
      portLabel: '端口',
      portHint: '默认值为 8787。保存后，访问地址的格式为 http://地址:端口/。',
      portError: '端口必须为 1–65535 之间的整数。',
      lanWarning: '将监听 0.0.0.0，覆盖本机所有 IPv4 网卡（包括 Wi‑Fi、有线网络、VPN/Tailscale 和虚拟网卡）。如仅需开放一个网络，请选择「指定地址」。',
      noPasswordWarning: '未启用访问密码：任何能够连接这些地址的用户均可进入并控制 DSH。在暴露到局域网或更大范围之前，建议先设置访问密码。',
      plainHttpWarning: '此入口仅提供 HTTP，不加密网络传输：访问密码、会话 Cookie 和会话内容可能被同一网络中的其他人员获取。请仅在可信网络中使用，或通过 Tailscale / WireGuard 等加密隧道访问。',
      passwordEnableLabel: '要求访问密码',
      passwordEnableHint: '开启后，访问者需先在此入口的登录页输入密码；关闭后可直接进入 DSH。',
      passwordChecking: '正在检查访问密码状态…',
      passwordConfiguredStored: '已设置访问密码，保存于 DSH 凭据库。',
      passwordConfiguredExternal: '已设置访问密码，当前来源于环境变量或 .env 回退配置（{source}）。',
      passwordConfigured: '已设置访问密码。',
      passwordNotConfigured: '尚未设置访问密码。',
      passwordStateError: '当前无法读取访问密码状态。',
      passwordStateLoadingHint: '确认密码状态后，即可设置或修改访问密码。',
      passwordStateErrorHint: '当前无法确认是否已设置密码。请先重试读取状态，再保存密码设置。',
      retry: '重试',
      passwordKeepHint: '已设置访问密码。留空表示保持当前密码；填写新密码即可修改，修改后旧会话将立即失效。',
      passwordSetHintMissing: '开启密码保护前需先设置密码（8–256 个字符）。密码将保存到 DSH 凭据库，不会写入插件配置。',
      passwordSaveStoredHint: '新密码将保存到 DSH 凭据库，并在保存后立即生效；旧会话将立即失效。',
      passwordLabelNew: '新密码',
      passwordLabelSet: '访问密码',
      passwordPlaceholderKeep: '留空则保持当前密码',
      passwordPlaceholderSet: '至少 8 个字符',
      passwordConfirmLabel: '确认新密码',
      passwordConfirmSetLabel: '确认密码',
      passwordConfirmPlaceholder: '再次输入密码',
      showPassword: '显示密码',
      hidePassword: '隐藏密码',
      passwordTooShort: '密码长度至少为 8 个字符。',
      passwordTooLong: '密码长度不得超过 256 个字符。',
      passwordMismatch: '两次输入的密码不一致。',
      passwordRequiredMissing: '开启密码保护前，请先设置访问密码。',
      passwordSetFailed: '写入访问密码失败，设置未保存。',
      passwordDisabledConfiguredHint: '已保存的访问密码仍会保留，但当前不要求输入密码。重新开启密码保护后可直接继续使用。',
      passwordDisabledNotConfiguredHint: '未设置访问密码。开启开关后即可在此设置。',
      removePassword: '移除已保存的密码',
      removePasswordOnlyOffHint: '请先保存关闭「要求访问密码」，再移除已保存的密码。',
      removeConfirmText: '移除后，下次开启密码保护时需重新设置密码。',
      removeCancel: '取消',
      removeConfirm: '确认移除',
      removing: '正在移除…',
      passwordRemoved: '已移除保存的访问密码。',
      removeFailed: '移除访问密码失败，请重试。',
      securityNote: '此入口仅提供 HTTP，不加密网络传输：访问密码、会话 Cookie 和会话内容可能被同一网络中的其他人员获取。请仅在可信网络中使用，或通过 Tailscale / WireGuard 等加密隧道访问。能够进入此入口的用户拥有 DSH 所有者权限，可操作会话、文件和工具。',
      save: '保存',
      saving: '保存中…',
      discard: '放弃更改',
      unsaved: '有未保存的修改',
      saved: '设置已保存。',
      savedPasswordChanged: '已保存。访问密码已更新，旧会话已失效；如正通过此入口访问，请重新登录。',
      savedPasswordOnly: '已保存。访问密码已更新，旧会话已失效；如正通过此入口访问，请重新登录。',
      saveFailed: '保存失败，修改内容仍保留在页面中，请重试。',
      saveFailedPasswordActive: '设置未保存，但新密码已写入凭据库并立即生效，旧会话已失效。放弃更改不会撤回新密码；请重试保存设置，或重新设置密码。',
      saveFailedPasswordStored: '设置未保存，但新密码已写入凭据库。放弃更改不会撤回新密码；下次开启密码保护时将使用该密码。',
      formLabel: 'Web 访问设置',
    }

    const en = {
      title: 'Web access',
      description: 'Provides a separate access entry for the current DSH Web UI. Configure the listen scope and port, and choose whether to require an access password. Changes take effect after saving.',
      statusTitle: 'Entry status',
      readOnly: 'This configuration is read-only and cannot be modified.',
      refresh: 'Refresh status',
      refreshing: 'Refreshing…',
      statusLoading: 'Loading entry status…',
      statusUnavailableHint: 'Confirm that the plugin is enabled, then refresh the status. The settings below can still be edited and saved.',
      statusStale: 'Status refresh failed. The last retrieved result is shown below.',
      statusNotConverged: 'The entry status does not yet reflect the latest settings. The information below may still be from the previous read.',
      formLoading: 'Loading settings…',
      formUnavailable: 'Web access settings cannot be read at this time. Confirm that the plugin is enabled, or close this settings page and try again.',
      phaseDisabled: 'Off',
      phaseRunning: 'Running',
      phaseBlocked: 'Password required',
      phaseError: 'Unable to start',
      phaseUnavailable: 'Status unavailable',
      phaseLoading: 'Loading…',
      statusDisabledHint: 'The access entry is disabled. Enable the switch below and save. Copyable access addresses will then appear here.',
      statusBlockedHint: 'The entry is listening, but no access password has been set, so all access is refused. Set a password below and save.',
      errorInvalidBind: 'The custom address is invalid. Enter a specific local IPv4 or IPv6 address; 0.0.0.0 and :: are not permitted.',
      errorPortInUse: 'The port is already in use. Select a different port and save again.',
      errorPermission: 'Permission to listen on this address or port is denied. Select a port above 1024 or check the system permissions.',
      errorBindFailed: 'The selected address and port cannot be listened on. Check that the address belongs to this computer and that the port is available.',
      errorInternal: 'The access entry cannot be started at this time. Try again later or reload the plugin.',
      errorUnknown: 'The access entry failed to start. Check the listen scope and port, then try again.',
      kindLoopback: 'Local',
      kindLan: 'LAN',
      kindCustom: 'Custom address',
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Copy failed',
      copyAria: 'Copy access address {url}',
      copyAnnounceCopied: 'Copied access address {url}.',
      copyAnnounceFailed: 'Copy failed. Select the address and copy it manually: {url}',
      requiresPassword: 'An access password is required to visit this address.',
      noPasswordOnUrl: 'No password is required. Anyone who can reach this address can enter and control DSH.',
      noPasswordLoopbackNote: 'No password is required. Other programs or users on this computer can also open this entry unless an access password is enabled.',
      copyHint: 'Send the address to the device that needs access. If a password is enabled, visitors must enter it first.',
      enableLabel: 'Enable access entry',
      enableHint: 'Changes take effect after saving. Disabling the entry stops listening immediately. The DSH desktop window and local use are not affected.',
      scopeLabel: 'Listen scope',
      scopeHint: 'Select the network interface and address on which this entry listens.',
      scopeLoopback: 'This computer only',
      scopeLoopbackHint: 'Listens on 127.0.0.1 only. Only this computer can access the entry.',
      scopeLan: 'LAN',
      scopeLanHint: 'Listens on all IPv4 interfaces. Devices on the same network can connect through this computer’s IP address.',
      scopeCustom: 'Specific address',
      scopeCustomHint: 'Listens on one specific local IP address. Suitable when only one network interface should be exposed.',
      scopeCustomCode: 'one local IP address',
      customHostLabel: 'Local address',
      customHostPlaceholder: 'For example, 192.168.1.20 or ::1',
      customHostHint: 'Enter an IPv4 or IPv6 address assigned to a network interface on this computer. 0.0.0.0, ::, and host names are not accepted.',
      customHostEmptyError: 'Enter the local address to listen on.',
      customHostInvalidError: 'Enter a valid IPv4 or IPv6 address, for example 192.168.1.20 or ::1.',
      customHostWildcardError: '0.0.0.0 and :: cannot be used here. To listen on all IPv4 interfaces, select LAN.',
      detectedLabel: 'Detected local IPv4 addresses:',
      detectedHint: 'Select an address to fill it in, or enter an address that is not listed.',
      detectedNone: 'No usable non-loopback IPv4 address was detected. An address can be entered manually.',
      portLabel: 'Port',
      portHint: 'The default is 8787. After saving, the access address has the form http://address:port/.',
      portError: 'The port must be an integer from 1 to 65535.',
      lanWarning: 'This setting listens on 0.0.0.0 across all IPv4 interfaces, including Wi‑Fi, Ethernet, VPN/Tailscale, and virtual adapters. To expose only one network, select Specific address.',
      noPasswordWarning: 'No access password is enabled. Anyone who can reach these addresses can enter and control DSH. Set an access password before exposing the entry to a LAN or a wider network.',
      plainHttpWarning: 'This entry provides HTTP only and does not encrypt network traffic. The access password, session cookie, and session content may be observed by others on the same network. Use the entry only on a trusted network or through an encrypted tunnel such as Tailscale or WireGuard.',
      passwordEnableLabel: 'Require access password',
      passwordEnableHint: 'When enabled, visitors must enter the password on this entry’s sign-in page. When disabled, visitors can enter DSH directly.',
      passwordChecking: 'Checking access password status…',
      passwordConfiguredStored: 'An access password is set and stored in the DSH credential store.',
      passwordConfiguredExternal: 'An access password is set and currently supplied by the environment or a .env fallback ({source}).',
      passwordConfigured: 'An access password is set.',
      passwordNotConfigured: 'No access password has been set.',
      passwordStateError: 'The access password status cannot be read at this time.',
      passwordStateLoadingHint: 'The access password can be set or changed once its status has been confirmed.',
      passwordStateErrorHint: 'It cannot be confirmed whether an access password is set at this time. Retry loading the status before saving password settings.',
      retry: 'Retry',
      passwordKeepHint: 'An access password is set. Leave this field blank to keep the current password, or enter a new password to change it. Changing the password invalidates existing sessions immediately.',
      passwordSetHintMissing: 'Set a password of 8–256 characters before enabling password protection. The password is stored in the DSH credential store and is not written to the plugin configuration.',
      passwordSaveStoredHint: 'The new password is stored in the DSH credential store and takes effect immediately after saving. Existing sessions are invalidated immediately.',
      passwordLabelNew: 'New password',
      passwordLabelSet: 'Access password',
      passwordPlaceholderKeep: 'Leave blank to keep the current password',
      passwordPlaceholderSet: 'At least 8 characters',
      passwordConfirmLabel: 'Confirm new password',
      passwordConfirmSetLabel: 'Confirm password',
      passwordConfirmPlaceholder: 'Enter the password again',
      showPassword: 'Show passwords',
      hidePassword: 'Hide passwords',
      passwordTooShort: 'The password must contain at least 8 characters.',
      passwordTooLong: 'The password cannot exceed 256 characters.',
      passwordMismatch: 'The passwords entered do not match.',
      passwordRequiredMissing: 'Set an access password before enabling password protection.',
      passwordSetFailed: 'Failed to store the access password. The settings were not saved.',
      passwordDisabledConfiguredHint: 'The saved access password is retained but is not currently required. Enabling password protection again reuses it.',
      passwordDisabledNotConfiguredHint: 'No access password is set. Enable the switch to set one here.',
      removePassword: 'Remove saved password',
      removePasswordOnlyOffHint: 'Save the settings with Require access password disabled before removing the saved password.',
      removeConfirmText: 'After removal, a new password must be set the next time password protection is enabled.',
      removeCancel: 'Cancel',
      removeConfirm: 'Remove password',
      removing: 'Removing…',
      passwordRemoved: 'The saved access password has been removed.',
      removeFailed: 'Failed to remove the saved access password. Please try again.',
      securityNote: 'This entry provides HTTP only and does not encrypt network traffic. The access password, session cookie, and session content may be observed by others on the same network. Use the entry only on a trusted network or through an encrypted tunnel such as Tailscale or WireGuard. Anyone who can access this entry has DSH owner permissions and can operate sessions, files, and tools.',
      save: 'Save',
      saving: 'Saving…',
      discard: 'Discard changes',
      unsaved: 'Unsaved changes',
      saved: 'Settings saved.',
      savedPasswordChanged: 'Saved. The access password has been updated and existing sessions have been invalidated. If DSH is being accessed through this entry, sign in again.',
      savedPasswordOnly: 'Saved. The access password has been updated and existing sessions have been invalidated. If DSH is being accessed through this entry, sign in again.',
      saveFailed: 'Save failed. Your changes remain on the page; please try again.',
      saveFailedPasswordActive: 'The settings were not saved, but the new password has been written to the credential store and is already in effect. Existing sessions have been invalidated. Discarding the changes will not revoke the new password. Retry saving the settings or set the password again.',
      saveFailedPasswordStored: 'The settings were not saved, but the new password has been written to the credential store. Discarding the changes will not revoke the new password. It will be used the next time password protection is enabled.',
      formLabel: 'Web access settings',
    }

    // Follow the Settings shell's cards, dividers, controls, and focus tokens.
    const CSS = `
.dsh-wa-root {
  --dsh-wa-card-fill: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
  --dsh-wa-card-stroke: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1));
  --dsh-wa-divider: var(--dsw-alias-border-l2);
  --dsh-wa-border-strong: var(--dsw-alias-border-l2);
  --dsh-wa-field-stroke: var(--dsw-alias-border-l4, var(--dsw-alias-border-l2));
  --dsh-wa-focus: var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  --dsh-wa-field-fill: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-1));
  --dsh-wa-soft-fill: var(--dsw-alias-bg-layer-1);
  --dsh-wa-brand: var(--dsw-alias-brand-primary);
  --dsh-wa-warn: var(--dsw-alias-state-warn-primary, var(--dsw-alias-brand-primary));
  --dsh-wa-ok: var(--dsw-alias-state-success-primary, var(--dsw-alias-brand-primary));
  --dsh-wa-danger: var(--dsw-alias-state-error-primary, var(--dsw-alias-brand-primary));
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 780px;
  min-width: 0;
  padding: 8px 0;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.5;
}
.dsh-wa-root *,
.dsh-wa-root *::before,
.dsh-wa-root *::after { box-sizing: border-box; }
.dsh-wa-header { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-wa-title { margin: 0; color: var(--dsw-alias-label-primary); font-size: 18px; font-weight: 500; line-height: 28px; }
.dsh-wa-description { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.65; }
.dsh-wa-card {
  display: flex; flex-direction: column; width: 100%; min-width: 0; margin: 0; padding: 0 16px;
  border: 0.5px solid var(--dsh-wa-card-stroke); border-radius: var(--dsw-radius-xl, 14px); background: var(--dsh-wa-card-fill);
}
.dsh-wa-status { padding: 16px; gap: 12px; }
.dsh-wa-status-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
.dsh-wa-status-title { margin: 0; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 20px; }
.dsh-wa-status-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dsh-wa-pill {
  display: inline-flex; align-items: center; gap: 6px; min-height: 24px; padding: 2px 9px;
  border: 0.5px solid var(--dsh-wa-divider); border-radius: 999px; background: var(--dsh-wa-soft-fill);
  color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 500; line-height: 18px; white-space: nowrap;
}
.dsh-wa-pill-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-wa-pill[data-tone='ok'] { border-color: color-mix(in srgb, var(--dsh-wa-ok) 38%, transparent); background: color-mix(in srgb, var(--dsh-wa-ok) 10%, var(--dsh-wa-soft-fill)); }
.dsh-wa-pill[data-tone='ok'] .dsh-wa-pill-dot { background: var(--dsh-wa-ok); }
.dsh-wa-pill[data-tone='warn'] { border-color: color-mix(in srgb, var(--dsh-wa-warn) 42%, transparent); background: color-mix(in srgb, var(--dsh-wa-warn) 10%, var(--dsh-wa-soft-fill)); }
.dsh-wa-pill[data-tone='warn'] .dsh-wa-pill-dot { background: var(--dsh-wa-warn); }
.dsh-wa-pill[data-tone='danger'] { border-color: color-mix(in srgb, var(--dsh-wa-danger) 42%, transparent); background: color-mix(in srgb, var(--dsh-wa-danger) 10%, var(--dsh-wa-soft-fill)); }
.dsh-wa-pill[data-tone='danger'] .dsh-wa-pill-dot { background: var(--dsh-wa-danger); }
.dsh-wa-status-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.65; }
.dsh-wa-urls { list-style: none; display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; }
.dsh-wa-url-item { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dsh-wa-url-row {
  display: flex; align-items: center; gap: 8px; min-width: 0; padding: 7px 8px 7px 11px;
  border: 0.5px solid var(--dsh-wa-divider); border-radius: 10px; background: var(--dsh-wa-soft-fill);
}
.dsh-wa-url-main { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-width: 0; }
.dsh-wa-url-kind { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; }
.dsh-wa-url-code {
  display: block; min-width: 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; font-size: 12.5px; line-height: 1.55; user-select: all;
}
.dsh-wa-url-note { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
.dsh-wa-url-note[data-warn='true'] { color: var(--dsw-alias-label-primary); }
.dsh-wa-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.dsh-wa-section { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 16px 0; }
.dsh-wa-section + .dsh-wa-section { border-top: 0.5px solid var(--dsh-wa-divider); }
.dsh-wa-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-width: 0; }
.dsh-wa-copy { flex: 1 1 auto; min-width: 0; }
.dsh-wa-label { display: block; margin: 0; padding: 0; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 20px; }
.dsh-wa-hint { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.65; }
.dsh-wa-hint strong { font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-wa-required { color: var(--dsw-alias-label-secondary); font-weight: 400; }
.dsh-wa-switch {
  position: relative; flex: 0 0 auto; width: 36px; height: 20px; margin: 0; padding: 2px; border: 0; border-radius: 999px; corner-shape: round;
  background: var(--dsw-alias-border-l3, var(--dsh-wa-border-strong)); cursor: pointer; transition: background-color 140ms ease;
}
.dsh-wa-switch[aria-checked='true'] { background: var(--dsh-wa-brand); }
.dsh-wa-switch:disabled { cursor: not-allowed; opacity: 0.45; }
.dsh-wa-switch:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 2px; }
.dsh-wa-thumb { display: block; width: 16px; height: 16px; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-switch-thumb, var(--dsw-alias-bg-base)); transition: transform 140ms ease; }
.dsh-wa-switch[aria-checked='true'] .dsh-wa-thumb { transform: translateX(16px); background: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); }
.dsh-wa-scope-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; min-width: 0; }
.dsh-wa-scope {
  position: relative; display: flex; flex-direction: column; gap: 4px; min-width: 0; margin: 0; padding: 11px 12px 12px;
  border: 1px solid var(--dsh-wa-divider); border-radius: 11px; background: var(--dsh-wa-soft-fill); cursor: pointer;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-wa-scope:hover { border-color: var(--dsh-wa-border-strong); }
.dsh-wa-scope[data-selected='true'] { border-color: var(--dsh-wa-brand); background: color-mix(in srgb, var(--dsh-wa-brand) 7%, var(--dsh-wa-card-fill)); }
.dsh-wa-scope:focus-within { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 1px; }
.dsh-wa-scope-top { display: flex; align-items: center; gap: 7px; min-width: 0; }
.dsh-wa-radio { flex: none; width: 15px; height: 15px; margin: 0; appearance: none; -webkit-appearance: none; border: 1.5px solid var(--dsw-alias-border-l3, var(--dsh-wa-border-strong)); border-radius: 50%; background: transparent; cursor: pointer; transition: border-color 140ms ease, background-color 140ms ease; }
.dsh-wa-radio:checked { border-color: var(--dsh-wa-brand); background: var(--dsh-wa-brand); box-shadow: inset 0 0 0 3px var(--dsh-wa-card-fill); }
.dsh-wa-radio:focus-visible { outline: none; }
.dsh-wa-scope:has(.dsh-wa-radio:focus-visible) { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 1px; }
.dsh-wa-radio:disabled { cursor: not-allowed; }
.dsh-wa-scope-name { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.dsh-wa-scope-code { margin-left: auto; flex: none; padding: 0 6px; border-radius: 5px; background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; line-height: 18px; white-space: nowrap; }
.dsh-wa-scope-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.55; }
.dsh-wa-subfield { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 0.5px solid var(--dsh-wa-divider); border-radius: 11px; background: var(--dsh-wa-soft-fill); }
.dsh-wa-detected { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.dsh-wa-detected-label { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 20px; }
.dsh-wa-chip {
  appearance: none; display: inline-flex; align-items: center; gap: 5px; max-width: 100%; min-height: 24px; margin: 0; padding: 2px 8px;
  border: 0.5px solid var(--dsh-wa-divider); border-radius: 7px; background: var(--dsh-wa-card-fill); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 11.5px; line-height: 18px; cursor: pointer; transition: border-color 140ms ease, background-color 140ms ease;
}
.dsh-wa-chip:hover:not(:disabled) { border-color: var(--dsh-wa-border-strong); background: var(--dsw-alias-interactive-bg-hover, var(--dsh-wa-soft-fill)); }
.dsh-wa-chip[data-selected='true'] { border-color: var(--dsh-wa-brand); }
.dsh-wa-chip:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 2px; }
.dsh-wa-chip:disabled { cursor: not-allowed; opacity: 0.5; }
.dsh-wa-chip-iface { color: var(--dsw-alias-label-secondary); }
.dsh-wa-chip-addr { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; }
.dsh-wa-field-row { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 12px 20px; }
.dsh-wa-field { display: flex; flex-direction: column; min-width: 0; flex: 1 1 220px; }
.dsh-wa-field--port { flex: 0 1 156px; }
.dsh-wa-input {
  display: block; width: 100%; min-width: 0; height: 36px; margin: 0; padding: 6px 11px;
  border: 0.5px solid var(--dsh-wa-field-stroke); border-radius: 8px; background: var(--dsh-wa-field-fill); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; line-height: 20px; outline: none; transition: border-color 140ms ease;
}
.dsh-wa-input::placeholder { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-wa-input:hover:not(:disabled) { border-color: var(--dsh-wa-border-strong); }
.dsh-wa-input:focus { border-color: var(--dsh-wa-focus); outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 1px; }
.dsh-wa-input:disabled { opacity: 0.55; cursor: not-allowed; }
.dsh-wa-input[aria-invalid='true'] { border-color: var(--dsh-wa-danger); }
.dsh-wa-input--mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
.dsh-wa-input--port { font-variant-numeric: tabular-nums; }
.dsh-wa-password-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
.dsh-wa-password-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.dsh-wa-field-label { color: var(--dsw-alias-label-primary); font-size: 12.5px; font-weight: 500; line-height: 18px; }
.dsh-wa-password-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; margin-top: 10px; }
.dsh-wa-password-head .dsh-wa-hint { margin: 0; }
.dsh-wa-password-fields .dsh-wa-input { margin-top: 1px; }
.dsh-wa-credential { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin-top: 2px; }
.dsh-wa-credential-text { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
.dsh-wa-credential-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-wa-credential-dot[data-tone='ok'] { background: var(--dsh-wa-ok); }
.dsh-wa-credential-dot[data-tone='warn'] { background: var(--dsh-wa-warn); }
.dsh-wa-credential-dot[data-tone='danger'] { background: var(--dsh-wa-danger); }
.dsh-wa-password-area { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 0.5px solid var(--dsh-wa-divider); border-radius: 11px; background: var(--dsh-wa-soft-fill); }
.dsh-wa-password-area .dsh-wa-password-head { margin-top: 0; }
.dsh-wa-password-area .dsh-wa-password-fields { margin-top: 2px; }
.dsh-wa-error { margin: 0; color: var(--dsh-wa-danger); font-size: 12px; line-height: 1.55; }
.dsh-wa-error::before { content: ''; display: inline-block; width: 5px; height: 5px; margin-right: 6px; border-radius: 50%; background: currentColor; vertical-align: 1px; }
.dsh-wa-note {
  --dsh-wa-note-accent: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
  display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 9px 11px;
  border: 0.5px solid var(--dsh-wa-divider); border-radius: 10px; background: var(--dsh-wa-soft-fill);
  color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.65;
}
.dsh-wa-note::before { content: ''; flex: none; width: 6px; height: 6px; margin-top: 6px; border-radius: 50%; background: var(--dsh-wa-note-accent); }
.dsh-wa-note[data-tone='warn'] { --dsh-wa-note-accent: var(--dsh-wa-warn); border-color: color-mix(in srgb, var(--dsh-wa-warn) 38%, transparent); background: color-mix(in srgb, var(--dsh-wa-warn) 8%, var(--dsh-wa-card-fill)); color: var(--dsw-alias-label-primary); }
.dsh-wa-note[data-tone='danger'] { --dsh-wa-note-accent: var(--dsh-wa-danger); border-color: color-mix(in srgb, var(--dsh-wa-danger) 36%, transparent); background: color-mix(in srgb, var(--dsh-wa-danger) 7%, var(--dsh-wa-card-fill)); color: var(--dsw-alias-label-primary); }
.dsh-wa-notes { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dsh-wa-remove { display: flex; flex-direction: column; gap: 8px; padding-top: 2px; }
.dsh-wa-remove-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dsh-wa-success-inline { margin: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.6; }
.dsh-wa-success-inline::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: var(--dsh-wa-ok); vertical-align: 1px; }
.dsh-wa-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; padding: 14px 0; border-top: 0.5px solid var(--dsh-wa-divider); }
.dsh-wa-feedback { display: flex; align-items: center; gap: 6px; flex: 1 1 180px; min-width: 0; min-height: 18px; margin: 0; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.dsh-wa-feedback[data-tone]::before { content: ''; flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-secondary); }
.dsh-wa-feedback[data-tone='dirty']::before { background: var(--dsh-wa-warn); }
.dsh-wa-feedback[data-tone='saved']::before { background: var(--dsh-wa-ok); }
.dsh-wa-feedback[data-tone='failed']::before { background: var(--dsh-wa-danger); }
.dsh-wa-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-left: auto; }
.dsh-wa-button {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; min-height: 34px; margin: 0; padding: 6px 14px;
  border: 1px solid transparent; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 500; line-height: 20px; white-space: nowrap;
  cursor: pointer; transition: opacity 140ms ease, background-color 140ms ease, border-color 140ms ease;
}
.dsh-wa-button:disabled { cursor: not-allowed; opacity: 0.4; }
.dsh-wa-button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 2px; }
.dsh-wa-primary { background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary)); color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); }
.dsh-wa-secondary { background: transparent; color: var(--dsw-alias-label-primary); box-shadow: inset 0 0 0 0.5px var(--dsh-wa-border-strong); }
.dsh-wa-danger-button { background: transparent; color: var(--dsh-wa-danger); box-shadow: inset 0 0 0 0.5px color-mix(in srgb, var(--dsh-wa-danger) 45%, transparent); }
.dsh-wa-compact { min-height: 28px; padding: 3px 10px; border-radius: 7px; font-size: 12px; line-height: 18px; }
.dsh-wa-link { appearance: none; display: inline-flex; align-items: center; align-self: flex-start; margin: 0; padding: 2px 0; border: 0; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; font-weight: 500; line-height: 20px; text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 35%, transparent); text-underline-offset: 3px; cursor: pointer; }
.dsh-wa-link:hover:not(:disabled) { text-decoration-color: currentColor; }
.dsh-wa-link:disabled { cursor: not-allowed; opacity: 0.45; }
.dsh-wa-link:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 2px; border-radius: 4px; }
.dsh-wa-link--danger { color: var(--dsh-wa-danger); }
.dsh-wa-link--quiet { color: var(--dsw-alias-label-secondary); font-weight: 400; text-decoration: none; }
.dsh-wa-link--quiet:hover:not(:disabled) { color: var(--dsw-alias-label-primary); text-decoration: underline; }
.dsh-wa-text-button { appearance: none; display: inline-flex; align-items: center; gap: 4px; margin: 0; padding: 2px 4px; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 20px; cursor: pointer; }
.dsh-wa-text-button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover, var(--dsh-wa-soft-fill)); }
.dsh-wa-text-button:disabled { cursor: not-allowed; opacity: 0.45; }
.dsh-wa-text-button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsh-wa-focus); outline-offset: 1px; }
.dsh-wa-spin { display: inline-block; width: 10px; height: 10px; border: 1.5px solid color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor; border-radius: 50%; animation: dsh-wa-spin 800ms linear infinite; }
@keyframes dsh-wa-spin { to { transform: rotate(360deg); } }
.dsh-wa-security { display: flex; align-items: flex-start; gap: 8px; margin: 0 2px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.65; }
.dsh-wa-security-icon { flex: none; width: 14px; height: 14px; margin-top: 2px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.dsh-wa-notice { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.65; }
@media (hover: hover) {
  .dsh-wa-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
  .dsh-wa-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, var(--dsh-wa-soft-fill)); }
  .dsh-wa-danger-button:hover:not(:disabled) { background: color-mix(in srgb, var(--dsh-wa-danger) 8%, transparent); }
}
@media (max-width: 640px) {
  .dsh-wa-scope-grid { grid-template-columns: 1fr; }
  .dsh-wa-password-fields { grid-template-columns: 1fr; }
  .dsh-wa-card { padding: 0 14px; }
  .dsh-wa-status { padding: 14px; }
  .dsh-wa-field--port { flex-basis: 130px; }
}
@media (max-width: 520px) {
  .dsh-wa-row { align-items: flex-start; }
  .dsh-wa-feedback { flex-basis: 100%; }
  .dsh-wa-actions { width: 100%; }
  .dsh-wa-url-row { flex-wrap: wrap; }
  .dsh-wa-url-row .dsh-wa-copy { width: 100%; }
  .dsh-wa-status-tools { width: 100%; justify-content: space-between; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh-wa-switch, .dsh-wa-thumb, .dsh-wa-input, .dsh-wa-button, .dsh-wa-scope, .dsh-wa-radio, .dsh-wa-chip { transition: none; }
  .dsh-wa-spin { animation: none; }
}
`

    // Module-level staging keeps config edits (never passwords) while Settings
    // unmounts this page on navigation.
    const staged = { draft: null, passwordNotice: null }

    function delay(ms) {
      return new Promise(resolve => setTimeout(resolve, ms))
    }

    function normalizeAccepted(value) {
      const scope = SCOPE_VALUES.includes(value?.scope) ? value.scope : 'loopback'
      const portNumber = Number.isInteger(value?.port) && value.port >= 1 && value.port <= 65535 ? value.port : Number(DEFAULT_PORT)
      const customHost = typeof value?.customHost === 'string' ? value.customHost.trim() : ''
      return {
        enabled: value?.enabled === true,
        scope,
        // The Host keeps the last custom address even while another scope is
        // active. It is not part of the effective settings then, so ignore it:
        // otherwise an unchanged page would look dirty and Save would stay on.
        customHost: scope === 'custom' ? customHost : '',
        port: portNumber,
        passwordEnabled: value?.passwordEnabled === true,
      }
    }

    function acceptedToDraft(accepted) {
      return {
        enabled: accepted.enabled,
        scope: accepted.scope,
        customHost: accepted.customHost,
        port: String(accepted.port),
        passwordEnabled: accepted.passwordEnabled,
      }
    }

    function parsePort(raw) {
      const text = String(raw).trim()
      if (!/^\d+$/.test(text)) return null
      const value = Number(text)
      return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
    }

    function normalizeDraft(draft) {
      const port = parsePort(draft.port)
      return {
        enabled: draft.enabled === true,
        scope: SCOPE_VALUES.includes(draft.scope) ? draft.scope : 'loopback',
        customHost: draft.scope === 'custom' ? draft.customHost.trim() : '',
        port: port === null ? draft.port.trim() : String(port),
        passwordEnabled: draft.passwordEnabled === true,
      }
    }

    function keyOf(config) {
      return JSON.stringify([config.enabled, config.scope, config.customHost, String(config.port), config.passwordEnabled])
    }

    function validateCustomHost(raw) {
      let value = raw.trim()
      if (value.length >= 2 && value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1)
      if (value.length === 0) return 'customHostEmptyError'
      if (value.includes('%')) return 'customHostInvalidError'
      if (value.includes(':')) {
        try {
          const canonical = new URL(`http://[${value}]`).hostname
          if (!canonical.startsWith('[')) return 'customHostInvalidError'
          if (canonical === '[::]' || canonical === '[::ffff:0:0]') return 'customHostWildcardError'
          return null
        } catch {
          return 'customHostInvalidError'
        }
      }
      const parts = value.split('.')
      if (parts.length !== 4) return 'customHostInvalidError'
      for (const part of parts) {
        if (!/^(0|[1-9]\d{0,2})$/.test(part)) return 'customHostInvalidError'
        if (Number(part) > 255) return 'customHostInvalidError'
      }
      if (value === '0.0.0.0') return 'customHostWildcardError'
      return null
    }

    async function readStatus() {
      try {
        const response = await fetch(STATUS_ROUTE, {
          method: 'GET',
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        })
        if (!response.ok) return null
        const data = await response.json()
        return data !== null && typeof data === 'object' ? data : null
      } catch {
        return null
      }
    }

    function statusMatches(status, expected) {
      return status?.enabled === expected.enabled
        && status?.scope === expected.scope
        // The Host keeps the last custom address even while another scope is
        // active and echoes it in status. It only matters for the custom scope;
        // comparing it otherwise would make every save wait for a mismatch.
        && (expected.scope !== 'custom' || String(status?.customHost ?? '') === expected.customHost)
        && status?.port === Number(expected.port)
        && status?.passwordRequired === expected.passwordEnabled
    }

    function statusErrorText(t, error) {
      if (error?.code === 'invalid-bind-address') return t('errorInvalidBind')
      if (error?.code === 'bind-failed') {
        if (error.systemCode === 'EADDRINUSE') return t('errorPortInUse')
        if (error.systemCode === 'EACCES' || error.systemCode === 'EPERM') return t('errorPermission')
        return t('errorBindFailed')
      }
      if (error?.code === 'internal') return t('errorInternal')
      return t('errorUnknown')
    }

    function statusKindLabel(t, url) {
      if (url.kind === 'loopback') return t('kindLoopback')
      if (url.kind === 'lan') return url.label ? `${t('kindLan')} · ${url.label}` : t('kindLan')
      return url.label && url.label !== url.address ? `${t('kindCustom')} · ${url.label}` : t('kindCustom')
    }

    /** Accessible on/off switch matching the Settings shell. */
    function Switch({ checked, onChange, disabled, labelId, hintId }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        className: 'dsh-wa-switch',
        'aria-checked': checked,
        'aria-labelledby': labelId,
        'aria-describedby': hintId,
        disabled,
        onClick: onChange,
      }, h('span', { className: 'dsh-wa-thumb', 'aria-hidden': true }))
    }

    function LockNoteIcon() {
      return h('svg', { className: 'dsh-wa-security-icon', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('rect', { x: 3.2, y: 7.1, width: 9.6, height: 6.7, rx: 1.8, stroke: 'currentColor', strokeWidth: 1.25 }),
        h('path', { d: 'M5.4 7.1V5.4a2.6 2.6 0 0 1 5.2 0v1.7', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round' }),
        h('path', { d: 'M8 9.7v1.6', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))
    }

    /** Live listener status, access URLs, and copy controls. */
    function StatusPanel({ t, status, statusError, statusLag, statusLoading, onRefresh, copied, onCopy }) {
      const ready = status !== null && typeof status === 'object'
      const running = ready && status.phase === 'running'
      const blocked = running && status.blocked === true
      const disabled = ready && status.phase === 'disabled'
      const failed = ready && status.phase === 'error'
      let tone = 'neutral'
      let label = t('phaseUnavailable')
      let hint = t('statusUnavailableHint')
      if (statusLoading && !ready) {
        label = t('phaseLoading')
        hint = t('statusLoading')
      } else if (ready && running) {
        tone = blocked ? 'warn' : 'ok'
        label = blocked ? t('phaseBlocked') : t('phaseRunning')
        hint = ''
      } else if (disabled) {
        label = t('phaseDisabled')
        hint = t('statusDisabledHint')
      } else if (failed) {
        tone = 'danger'
        label = t('phaseError')
        hint = statusErrorText(t, status.error)
      } else if (statusError) {
        hint = t('statusUnavailableHint')
      }
      const urls = running && Array.isArray(status.urls) ? status.urls.filter(item => item && typeof item.url === 'string') : []
      const passwordRequired = ready && status.passwordRequired === true
      const scope = ready ? status.scope : 'loopback'
      return h('section', { className: 'dsh-wa-card dsh-wa-status', 'aria-labelledby': 'dsh-wa-status-title' },
        h('div', { className: 'dsh-wa-status-head' },
          h('h2', { id: 'dsh-wa-status-title', className: 'dsh-wa-status-title' }, t('statusTitle')),
          h('div', { className: 'dsh-wa-status-tools' },
            h('span', { className: 'dsh-wa-pill', 'data-tone': tone, role: 'status', 'aria-live': 'polite' },
              h('span', { className: 'dsh-wa-pill-dot', 'aria-hidden': true }),
              label),
            h('button', {
              type: 'button',
              className: 'dsh-wa-text-button',
              disabled: statusLoading,
              onClick: onRefresh,
              'aria-label': t('refresh'),
            }, statusLoading ? h('span', { className: 'dsh-wa-spin', 'aria-hidden': true }) : null,
            statusLoading ? t('refreshing') : t('refresh')))),
        hint ? h('p', { className: 'dsh-wa-status-hint', role: failed ? 'alert' : undefined }, hint) : null,
        statusError && ready ? h('p', { className: 'dsh-wa-status-hint', role: 'status' }, t('statusStale')) : null,
        statusLag && ready ? h('p', { className: 'dsh-wa-status-hint', role: 'status' }, t('statusNotConverged')) : null,
        urls.length > 0 ? h('ul', { className: 'dsh-wa-urls', 'aria-label': t('statusTitle') },
          urls.map(url => {
            const kind = statusKindLabel(t, url)
            const isCopied = copied !== null && copied.id === url.id
            return h('li', { key: url.id, className: 'dsh-wa-url-item' },
              h('div', { className: 'dsh-wa-url-row' },
                h('div', { className: 'dsh-wa-url-main' },
                  h('span', { className: 'dsh-wa-url-kind' }, kind),
                  h('code', { className: 'dsh-wa-url-code' }, url.url)),
                h('button', {
                  type: 'button',
                  className: 'dsh-wa-button dsh-wa-secondary dsh-wa-compact dsh-wa-copy',
                  onClick: () => onCopy(url.url, url.id),
                  'aria-label': t('copyAria', { url: url.url }),
                }, isCopied ? (copied.ok ? t('copied') : t('copyFailed')) : t('copy'))))
          })) : null,
        h('p', {
          className: copied !== null && !copied.ok ? 'dsh-wa-url-note' : 'dsh-wa-sr-only',
          'data-warn': copied !== null && !copied.ok ? 'true' : undefined,
          role: 'status',
          'aria-live': 'polite',
          'aria-atomic': 'true',
        }, copied === null ? '' : copied.ok ? t('copyAnnounceCopied', { url: copied.url }) : t('copyAnnounceFailed', { url: copied.url })),
        running ? h('p', { className: 'dsh-wa-url-note', 'data-warn': passwordRequired ? 'false' : 'true' },
          blocked ? t('statusBlockedHint') : passwordRequired ? t('requiresPassword')
            : scope === 'loopback' ? t('noPasswordLoopbackNote') : t('noPasswordOnUrl')) : null,
        running && urls.length > 0 && !blocked ? h('p', { className: 'dsh-wa-status-hint' }, t('copyHint')) : null)
    }

    /** Settings page component. */
    function WebAccessEditor({ t, form, credentials }) {
      const state = useSyncExternalStore(
        listener => form.subscribe(listener),
        () => form.getSnapshot(),
        () => form.getSnapshot(),
      )
      const accepted = state.status === 'ready' && state.value !== undefined ? normalizeAccepted(state.value) : null
      const acceptedKey = accepted === null ? null : keyOf(accepted)
      const [draft, setDraft] = useState(() => staged.draft !== null ? { ...staged.draft } : (accepted !== null ? acceptedToDraft(accepted) : { ...DEFAULT_CONFIG }))
      const [newPassword, setNewPassword] = useState('')
      const [confirmPassword, setConfirmPassword] = useState('')
      const [showPassword, setShowPassword] = useState(false)
      const [touchedCustom, setTouchedCustom] = useState(false)
      const [touchedPort, setTouchedPort] = useState(false)

      const [credential, setCredential] = useState({ state: 'loading', configured: false, source: null, writable: true })
      const [status, setStatus] = useState(null)
      const [statusError, setStatusError] = useState(false)
      const [statusLag, setStatusLag] = useState(false)
      const [statusLoading, setStatusLoading] = useState(true)
      const [copied, setCopied] = useState(null)

      const [saving, setSaving] = useState(false)
      const [feedback, setFeedback] = useState(null)
      const [passwordAppliedNotice, setPasswordAppliedNotice] = useState(() => staged.passwordNotice)
      const [removeConfirm, setRemoveConfirm] = useState(false)
      const [removing, setRemoving] = useState(false)
      const [removeError, setRemoveError] = useState(false)
      const [removed, setRemoved] = useState(false)

      const baseId = useId()
      const enableLabelId = `${baseId}-enable-label`
      const enableHintId = `${baseId}-enable-hint`
      const scopeLabelId = `${baseId}-scope-label`
      const scopeHintId = `${baseId}-scope-hint`
      const scopeName = `${baseId}-scope`
      const customHostId = `${baseId}-custom-host`
      const portId = `${baseId}-port`
      const pwSwitchLabelId = `${baseId}-pw-label`
      const pwSwitchHintId = `${baseId}-pw-hint`
      const newPasswordId = `${baseId}-new-password`
      const confirmPasswordId = `${baseId}-confirm-password`
      const newPasswordErrorId = `${baseId}-new-password-error`
      const confirmErrorId = `${baseId}-confirm-error`
      const feedbackId = `${baseId}-feedback`

      const mounted = useRef(true)
      const prevAcceptedKey = useRef(null)
      const draftRef = useRef(draft)
      const draftKeyRef = useRef(keyOf(normalizeDraft(draft)))
      const acceptedRef = useRef(accepted)
      const savingRef = useRef(false)
      const statusSeq = useRef(0)
      const credSeq = useRef(0)
      const copyTimer = useRef(null)

      const draftKey = keyOf(normalizeDraft(draft))
      draftRef.current = draft
      draftKeyRef.current = draftKey
      acceptedRef.current = accepted

      const loadCredential = useCallback(async () => {
        const seq = ++credSeq.current
        setCredential(current => current.state === 'ready' ? current : { ...current, state: 'loading' })
        try {
          const response = await credentials.describe([PASSWORD_REF])
          if (!mounted.current || seq !== credSeq.current) return null
          if (!response?.ok) {
            setCredential(current => ({ ...current, state: 'error' }))
            return null
          }
          const view = response.value?.[PASSWORD_REF]
          const next = {
            state: 'ready',
            configured: view?.configured === true,
            source: typeof view?.source === 'string' ? view.source : null,
            writable: view?.writable !== false,
          }
          setCredential(next)
          if (next.configured) setRemoved(false)
          return next
        } catch {
          if (mounted.current && seq === credSeq.current) setCredential(current => ({ ...current, state: 'error' }))
          return null
        }
      }, [credentials])

      const loadStatus = useCallback(async () => {
        const seq = ++statusSeq.current
        setStatusLoading(true)
        const data = await readStatus()
        if (!mounted.current || seq !== statusSeq.current) return data
        setStatusLoading(false)
        if (data !== null) { setStatus(data); setStatusError(false); setStatusLag(false) } else { setStatusError(true); setStatusLag(false) }
        return data
      }, [])

      const loadStatusUntil = useCallback(async (expected) => {
        const seq = ++statusSeq.current
        setStatusLoading(true)
        let data = null
        let matched = false
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const candidate = await readStatus()
          if (candidate !== null) {
            data = candidate
            if (statusMatches(candidate, expected)) { matched = true; break }
          }
          await delay(100 + attempt * 90)
        }
        if (!mounted.current || seq !== statusSeq.current) return data
        setStatusLoading(false)
        if (data !== null) { setStatus(data); setStatusError(false); setStatusLag(!matched) } else { setStatusError(true); setStatusLag(false) }
        return data
      }, [])

      useEffect(() => {
        mounted.current = true
        prevAcceptedKey.current = acceptedKey
        if (staged.draft === null && accepted !== null) setDraft(acceptedToDraft(accepted))
        void loadCredential()
        void loadStatus()
        const onFocus = () => {
          if (savingRef.current) return
          void loadStatus()
        }
        const onVisibility = () => {
          if (savingRef.current || document.visibilityState !== 'visible') return
          void loadStatus()
        }
        window.addEventListener('focus', onFocus)
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
          mounted.current = false
          statusSeq.current += 1
          credSeq.current += 1
          window.removeEventListener('focus', onFocus)
          document.removeEventListener('visibilitychange', onVisibility)
          if (copyTimer.current !== null) { clearTimeout(copyTimer.current); copyTimer.current = null }
        }
        // The page mounts once; later accepted changes are handled below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

      useEffect(() => {
        const previous = prevAcceptedKey.current
        if (acceptedKey === previous) return
        prevAcceptedKey.current = acceptedKey
        if (accepted === null) return
        const currentDraftKey = draftKeyRef.current
        if (previous === null) {
          if (staged.draft === null) setDraft(acceptedToDraft(accepted))
          return
        }
        if (currentDraftKey === acceptedKey) {
          // This editor's accepted write landed; save() owns the saved feedback.
          staged.draft = null
          return
        }
        if (currentDraftKey === previous) {
          staged.draft = null
          setDraft(acceptedToDraft(accepted))
          setFeedback(null)
          return
        }
        // Local edits exist against a superseded accepted value; keep them.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [acceptedKey])

      const portValue = parsePort(draft.port)
      const configDirty = acceptedKey !== null && draftKey !== acceptedKey
      const passwordEntered = newPassword.length > 0 || confirmPassword.length > 0
      const passwordDirty = draft.passwordEnabled && passwordEntered

      let customErrorKey = null
      if (draft.scope === 'custom') customErrorKey = validateCustomHost(draft.customHost)
      const portError = portValue === null ? 'portError' : null
      let passwordErrorKey = null
      if (draft.passwordEnabled) {
        const activeSource = credential.state === 'ready' || credential.state === 'error'
        if (passwordEntered) {
          if (newPassword.length > 0 && newPassword.length < MIN_PASSWORD_LENGTH) passwordErrorKey = 'passwordTooShort'
          else if (newPassword.length > MAX_PASSWORD_LENGTH) passwordErrorKey = 'passwordTooLong'
          else if (newPassword !== confirmPassword) passwordErrorKey = 'passwordMismatch'
        } else if (activeSource && credential.state === 'error') {
          passwordErrorKey = 'passwordStateError'
        } else if (activeSource && credential.state === 'ready' && !credential.configured) {
          passwordErrorKey = 'passwordRequiredMissing'
        }
      }
      const hasErrors = customErrorKey !== null || portError !== null || passwordErrorKey !== null
      const passwordBlocked = draft.passwordEnabled && credential.state !== 'ready'
      const dirty = configDirty || passwordDirty
      const writable = state.writable
      const controlsDisabled = !writable || saving
      const canRemove = credential.state === 'ready' && credential.configured && credential.writable !== false
        && accepted !== null && accepted.passwordEnabled === false && draft.passwordEnabled === false
      const saveDisabled = controlsDisabled || !dirty || hasErrors || passwordBlocked || removing

      const editDraft = (patch, options = {}) => {
        setDraft(current => {
          const next = { ...current, ...patch }
          staged.draft = next
          return next
        })
        setFeedback(null)
        if (Object.prototype.hasOwnProperty.call(patch, 'scope') && patch.scope !== 'custom') setTouchedCustom(false)
        setRemoved(false)
        if (options.passwordReset === true) {
          setNewPassword('')
          setConfirmPassword('')
          setShowPassword(false)
          setRemoveConfirm(false)
          setRemoveError(false)
        }
      }

      const editPassword = (field, value) => {
        if (field === 'new') setNewPassword(value)
        else setConfirmPassword(value)
        setFeedback(null)
        setRemoved(false)
      }

      const discard = () => {
        if (controlsDisabled || !dirty) return
        staged.draft = null
        if (accepted !== null) setDraft(acceptedToDraft(accepted))
        setNewPassword('')
        setConfirmPassword('')
        setShowPassword(false)
        setTouchedCustom(false)
        setTouchedPort(false)
        setFeedback(null)
        setRemoveConfirm(false)
        setRemoveError(false)
      }

      const copyUrl = async (url, id) => {
        if (copyTimer.current !== null) { clearTimeout(copyTimer.current); copyTimer.current = null }
        let ok = false
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(url)
            ok = true
          }
        } catch {
          ok = false
        }
        if (!mounted.current) return
        setCopied({ id, ok, url })
        copyTimer.current = setTimeout(() => {
          copyTimer.current = null
          if (mounted.current) setCopied(null)
        }, 2200)
      }

      const save = async () => {
        if (savingRef.current || !writable) return
        const snapshot = { ...draftRef.current }
        const expected = normalizeAccepted({
          enabled: snapshot.enabled,
          scope: snapshot.scope,
          customHost: snapshot.scope === 'custom' ? snapshot.customHost.trim() : '',
          port: Number(snapshot.port),
          passwordEnabled: snapshot.passwordEnabled,
        })
        const expectedDirty = acceptedRef.current === null ? false : keyOf(expected) !== keyOf(acceptedRef.current)
        const newValue = newPassword
        const writingPassword = snapshot.passwordEnabled && newValue.length > 0
        let passwordWritten = false
        savingRef.current = true
        setSaving(true)
        setFeedback(null)
        try {
          if (writingPassword) {
            let result
            try {
              result = await credentials.set(PASSWORD_REF, newValue)
            } catch (error) {
              if (mounted.current) setFeedback({ tone: 'failed', text: `${t('passwordSetFailed')} ${error instanceof Error ? error.message : ''}`.trim() })
              return
            }
            if (!result?.ok) {
              if (mounted.current) {
                const detail = result?.error?.message
                setFeedback({ tone: 'failed', text: `${t('passwordSetFailed')}${detail ? ` ${detail}` : ''}` })
              }
              return
            }
            passwordWritten = true
          }
          if (expectedDirty) {
            let saved = false
            try {
              saved = await form.mutate([
                { op: 'set', path: ['enabled'], value: expected.enabled },
                { op: 'set', path: ['scope'], value: expected.scope },
                { op: 'set', path: ['customHost'], value: expected.customHost },
                { op: 'set', path: ['port'], value: expected.port },
                { op: 'set', path: ['passwordEnabled'], value: expected.passwordEnabled },
              ], state.revision)
            } catch {
              saved = false
            }
            if (!saved) {
              if (mounted.current) {
                if (passwordWritten) {
                  // The credential write already succeeded, so this is a known
                  // change rather than a possibility. Keep the warning visible
                  // across edits, Discard and leaving Settings until a save or
                  // removal resolves it.
                  const noticeKey = acceptedRef.current?.passwordEnabled ? 'saveFailedPasswordActive' : 'saveFailedPasswordStored'
                  staged.passwordNotice = noticeKey
                  setPasswordAppliedNotice(noticeKey)
                } else {
                  setFeedback({ tone: 'failed', text: t('saveFailed') })
                }
              }
              await Promise.all([loadCredential(), loadStatus()])
              return
            }
          }
          if (!mounted.current) return
          staged.draft = null
          const canonicalDraft = acceptedToDraft(expected)
          draftRef.current = canonicalDraft
          draftKeyRef.current = keyOf(expected)
          prevAcceptedKey.current = keyOf(expected)
          setDraft(canonicalDraft)
          setNewPassword('')
          setConfirmPassword('')
          setShowPassword(false)
          setTouchedCustom(false)
          setTouchedPort(false)
          staged.passwordNotice = null
          setPasswordAppliedNotice(null)
          setRemoved(false)
          setRemoveConfirm(false)
          setRemoveError(false)
          const credentialRefresh = loadCredential()
          const statusRefresh = loadStatusUntil(expected)
          await Promise.all([credentialRefresh, statusRefresh])
          if (!mounted.current) return
          setFeedback({
            tone: 'saved',
            text: t(passwordWritten ? (expectedDirty ? 'savedPasswordChanged' : 'savedPasswordOnly') : 'saved'),
          })
        } finally {
          savingRef.current = false
          if (mounted.current) setSaving(false)
        }
      }

      const submit = event => {
        event.preventDefault()
        if (savingRef.current || !writable || !dirty || hasErrors || passwordBlocked) return
        void save()
      }

      const removePassword = async () => {
        if (removing) return
        setRemoving(true)
        setRemoveError(false)
        try {
          const result = await credentials.unset(PASSWORD_REF)
          if (!result?.ok) {
            if (mounted.current) setRemoveError(true)
            return
          }
          const refreshCredential = loadCredential()
          const refreshStatus = loadStatus()
          await Promise.all([refreshCredential, refreshStatus])
          if (!mounted.current) return
          staged.passwordNotice = null
          setPasswordAppliedNotice(null)
          setRemoved(true)
          setRemoveConfirm(false)
          setRemoveError(false)
          setFeedback(null)
        } catch {
          if (mounted.current) setRemoveError(true)
        } finally {
          if (mounted.current) setRemoving(false)
        }
      }

      const header = h('header', { className: 'dsh-wa-header' },
        h('h2', { className: 'dsh-wa-title' }, t('title')),
        h('p', { className: 'dsh-wa-description' }, t('description')))

      if (state.status === 'loading') {
        return h('div', { className: 'dsh-wa-root' },
          h('style', null, CSS),
          header,
          h('p', { className: 'dsh-wa-notice', role: 'status' }, t('formLoading')))
      }
      if (accepted === null) {
        return h('div', { className: 'dsh-wa-root' },
          h('style', null, CSS),
          header,
          h('p', { className: 'dsh-wa-notice', role: 'status' }, t('formUnavailable')))
      }

      const showCustomError = customErrorKey !== null && (touchedCustom || draft.customHost.trim().length > 0)
      const showPortError = portError !== null && (touchedPort || draft.port.length > 0)
      const showNewPasswordError = passwordEntered && (passwordErrorKey === 'passwordTooShort' || passwordErrorKey === 'passwordTooLong')
      const showConfirmError = passwordErrorKey === 'passwordMismatch' && confirmPassword.length > 0
      const showRequiredError = passwordErrorKey === 'passwordRequiredMissing'
      const feedbackTone = feedback !== null ? feedback.tone : (dirty ? 'dirty' : null)
      const feedbackText = feedback !== null ? feedback.text : (dirty ? t('unsaved') : '')
      const passwordInputsDisabled = controlsDisabled
      const describedNew = showNewPasswordError ? `${newPasswordErrorId} ${feedbackId}` : feedbackId
      const describedConfirm = showConfirmError ? `${confirmErrorId} ${feedbackId}` : feedbackId
      const credentialSource = credential.source === 'file' ? t('passwordConfiguredStored')
        : credential.source ? t('passwordConfiguredExternal', { source: credential.source }) : t('passwordConfigured')
      const passwordHint = credential.state === 'ready'
        ? (credential.configured ? t('passwordKeepHint') : t('passwordSetHintMissing'))
        : credential.state === 'error' ? t('passwordStateErrorHint') : t('passwordStateLoadingHint')
      const scopeOptions = [
        { value: 'loopback', name: t('scopeLoopback'), hint: t('scopeLoopbackHint'), code: '127.0.0.1' },
        { value: 'lan', name: t('scopeLan'), hint: t('scopeLanHint'), code: '0.0.0.0' },
        { value: 'custom', name: t('scopeCustom'), hint: t('scopeCustomHint'), code: t('scopeCustomCode') },
      ]
      const localAddresses = Array.isArray(status?.localAddresses)
        ? status.localAddresses.filter(item => item && typeof item.address === 'string')
        : []
      return h('div', { className: 'dsh-wa-root' },
        h('style', null, CSS),
        header,
        h(StatusPanel, {
          t, status, statusError, statusLag, statusLoading,
          onRefresh: () => { void loadStatus() },
          copied, onCopy: (url, id) => { void copyUrl(url, id) },
        }),
        h('form', { className: 'dsh-wa-card', 'aria-label': t('formLabel'), noValidate: true, onSubmit: submit },
          !writable ? h('div', { className: 'dsh-wa-section' }, h('p', { className: 'dsh-wa-note', role: 'status' }, t('readOnly'))) : null,

          h('div', { className: 'dsh-wa-section' },
            h('div', { className: 'dsh-wa-row' },
              h('div', { className: 'dsh-wa-copy' },
                h('span', { id: enableLabelId, className: 'dsh-wa-label' }, t('enableLabel')),
                h('p', { id: enableHintId, className: 'dsh-wa-hint' }, t('enableHint'))),
              h(Switch, {
                checked: draft.enabled,
                onChange: () => editDraft({ enabled: !draft.enabled }),
                disabled: controlsDisabled,
                labelId: enableLabelId,
                hintId: enableHintId,
              }))),

          h('div', { className: 'dsh-wa-section' },
            h('div', null,
              h('span', { id: scopeLabelId, className: 'dsh-wa-label' }, t('scopeLabel')),
              h('p', { id: scopeHintId, className: 'dsh-wa-hint' }, t('scopeHint'))),
            h('div', { className: 'dsh-wa-scope-grid', role: 'radiogroup', 'aria-labelledby': scopeLabelId, 'aria-describedby': scopeHintId },
              scopeOptions.map(option => {
                const selected = draft.scope === option.value
                return h('label', {
                  key: option.value,
                  className: 'dsh-wa-scope',
                  'data-selected': selected ? 'true' : 'false',
                },
                h('span', { className: 'dsh-wa-scope-top' },
                  h('input', {
                    type: 'radio',
                    className: 'dsh-wa-radio',
                    name: scopeName,
                    value: option.value,
                    checked: selected,
                    disabled: controlsDisabled,
                  onChange: () => editDraft({ scope: option.value }),
                  }),
                  h('span', { className: 'dsh-wa-scope-name' }, option.name),
                  h('span', { className: 'dsh-wa-scope-code' }, option.code)),
                h('span', { className: 'dsh-wa-scope-hint' }, option.hint))
              })),
            draft.scope === 'custom' ? h('div', { className: 'dsh-wa-subfield' },
              h('div', { className: 'dsh-wa-field' },
                h('label', { htmlFor: customHostId, className: 'dsh-wa-field-label' }, t('customHostLabel')),
                h('input', {
                  id: customHostId,
                  type: 'text',
                  className: 'dsh-wa-input dsh-wa-input--mono',
                  value: draft.customHost,
                  placeholder: t('customHostPlaceholder'),
                  spellCheck: false,
                  autoComplete: 'off',
                  autoCapitalize: 'none',
                  disabled: controlsDisabled,
                  'aria-invalid': showCustomError ? 'true' : undefined,
                  'aria-describedby': showCustomError ? `${customHostId}-hint ${customHostId}-error` : `${customHostId}-hint`,
                  onChange: event => editDraft({ customHost: event.target.value }),
                  onBlur: () => setTouchedCustom(true),
                }),
                h('p', { id: `${customHostId}-hint`, className: 'dsh-wa-hint' }, t('customHostHint')),
                showCustomError ? h('p', { id: `${customHostId}-error`, className: 'dsh-wa-error', role: 'alert' }, t(customErrorKey)) : null),
              localAddresses.length > 0
                ? h('div', { className: 'dsh-wa-detected' },
                    h('span', { className: 'dsh-wa-detected-label' }, t('detectedLabel')),
                    localAddresses.map(entry => h('button', {
                      key: entry.address,
                      type: 'button',
                      className: 'dsh-wa-chip',
                      'data-selected': draft.customHost.trim() === entry.address ? 'true' : 'false',
                      disabled: controlsDisabled,
                      onClick: () => editDraft({ customHost: entry.address }),
                    },
                    entry.interface ? h('span', { className: 'dsh-wa-chip-iface' }, entry.interface) : null,
                    h('span', { className: 'dsh-wa-chip-addr' }, entry.address))),
                    h('p', { className: 'dsh-wa-hint' }, t('detectedHint')))
                : h('p', { className: 'dsh-wa-hint' }, t('detectedNone'))) : null,
            h('div', { className: 'dsh-wa-field-row' },
              h('div', { className: 'dsh-wa-field dsh-wa-field--port' },
                h('label', { htmlFor: portId, className: 'dsh-wa-field-label' }, t('portLabel')),
                h('input', {
                  id: portId,
                  type: 'text',
                  inputMode: 'numeric',
                  pattern: '[0-9]*',
                  className: 'dsh-wa-input dsh-wa-input--port',
                  value: draft.port,
                  placeholder: DEFAULT_PORT,
                  autoComplete: 'off',
                  disabled: controlsDisabled,
                  'aria-invalid': showPortError ? 'true' : undefined,
                  'aria-describedby': showPortError ? `${portId}-hint ${portId}-error` : `${portId}-hint`,
                  onChange: event => editDraft({ port: event.target.value.replace(/[^\d]/g, '') }),
                  onBlur: () => setTouchedPort(true),
                }),
                h('p', { id: `${portId}-hint`, className: 'dsh-wa-hint' }, t('portHint')),
                showPortError ? h('p', { id: `${portId}-error`, className: 'dsh-wa-error', role: 'alert' }, t(portError)) : null)),
            h('div', { className: 'dsh-wa-notes' },
              draft.scope === 'lan' ? h('p', { className: 'dsh-wa-note' }, t('lanWarning')) : null,
              draft.scope !== 'loopback' && !draft.passwordEnabled ? h('p', { className: 'dsh-wa-note', 'data-tone': 'warn' }, t('noPasswordWarning')) : null,
              draft.scope !== 'loopback' && draft.enabled ? h('p', { className: 'dsh-wa-note', 'data-tone': 'warn' }, t('plainHttpWarning')) : null)),

          h('div', { className: 'dsh-wa-section' },
            h('div', { className: 'dsh-wa-row' },
              h('div', { className: 'dsh-wa-copy' },
                h('span', { id: pwSwitchLabelId, className: 'dsh-wa-label' }, t('passwordEnableLabel')),
                h('p', { id: pwSwitchHintId, className: 'dsh-wa-hint' }, t('passwordEnableHint'))),
              h(Switch, {
                checked: draft.passwordEnabled,
                onChange: () => editDraft({ passwordEnabled: !draft.passwordEnabled }, { passwordReset: draft.passwordEnabled }),
                disabled: controlsDisabled,
                labelId: pwSwitchLabelId,
                hintId: pwSwitchHintId,
              })),
            h('div', { className: 'dsh-wa-credential', role: 'status', 'aria-live': 'polite' },
              h('span', { className: 'dsh-wa-credential-dot', 'data-tone': credential.state === 'ready' ? (credential.configured ? 'ok' : 'warn') : credential.state === 'error' ? 'danger' : undefined, 'aria-hidden': true }),
              h('p', { className: 'dsh-wa-credential-text' },
                credential.state === 'loading' ? t('passwordChecking')
                  : credential.state === 'error' ? t('passwordStateError')
                    : credential.configured ? credentialSource
                      : t('passwordNotConfigured')),
              credential.state === 'error' ? h('button', { type: 'button', className: 'dsh-wa-link', onClick: () => { void loadCredential() } }, t('retry')) : null),

            draft.passwordEnabled
              ? h('div', { className: 'dsh-wa-password-area' },
                  h('p', { className: 'dsh-wa-hint' }, passwordHint),
                  h('div', { className: 'dsh-wa-password-head' },
                    h('p', { className: 'dsh-wa-hint' }, credential.configured && passwordEntered ? t('passwordSaveStoredHint') : ''),
                    h('button', {
                      type: 'button',
                      className: 'dsh-wa-link dsh-wa-link--quiet',
                      'aria-pressed': showPassword,
                      disabled: controlsDisabled,
                      onClick: () => setShowPassword(current => !current),
                    }, showPassword ? t('hidePassword') : t('showPassword'))),
                  h('div', { className: 'dsh-wa-password-fields' },
                    h('div', { className: 'dsh-wa-password-field' },
                      h('label', { htmlFor: newPasswordId, className: 'dsh-wa-field-label' }, credential.configured ? t('passwordLabelNew') : t('passwordLabelSet')),
                      h('input', {
                        id: newPasswordId,
                        type: showPassword ? 'text' : 'password',
                        className: 'dsh-wa-input',
                        value: newPassword,
                        placeholder: credential.configured ? t('passwordPlaceholderKeep') : t('passwordPlaceholderSet'),
                        autoComplete: 'new-password',
                        autoCapitalize: 'none',
                        autoCorrect: 'off',
                        spellCheck: false,
                        maxLength: MAX_PASSWORD_LENGTH,
                        disabled: passwordInputsDisabled,
                        'aria-invalid': showNewPasswordError ? 'true' : undefined,
                        'aria-describedby': describedNew,
                        onChange: event => editPassword('new', event.target.value),
                      }),
                      showNewPasswordError
                        ? h('p', { id: newPasswordErrorId, className: 'dsh-wa-error', role: 'alert' }, t(passwordErrorKey)) : null),
                    h('div', { className: 'dsh-wa-password-field' },
                      h('label', { htmlFor: confirmPasswordId, className: 'dsh-wa-field-label' }, credential.configured ? t('passwordConfirmLabel') : t('passwordConfirmSetLabel')),
                      h('input', {
                        id: confirmPasswordId,
                        type: showPassword ? 'text' : 'password',
                        className: 'dsh-wa-input',
                        value: confirmPassword,
                        placeholder: t('passwordConfirmPlaceholder'),
                        autoComplete: 'new-password',
                        autoCapitalize: 'none',
                        autoCorrect: 'off',
                        spellCheck: false,
                        maxLength: MAX_PASSWORD_LENGTH,
                        disabled: passwordInputsDisabled,
                        'aria-invalid': showConfirmError ? 'true' : undefined,
                        'aria-describedby': describedConfirm,
                        onChange: event => editPassword('confirm', event.target.value),
                      }),
                      showConfirmError
                        ? h('p', { id: confirmErrorId, className: 'dsh-wa-error', role: 'alert' }, t('passwordMismatch')) : null)),
                  showRequiredError
                    ? h('p', { className: 'dsh-wa-error', role: 'alert' }, t('passwordRequiredMissing')) : null)
              : h('div', { className: 'dsh-wa-notes' },
                  h('p', { className: 'dsh-wa-note' }, credential.state === 'ready' && credential.configured ? t('passwordDisabledConfiguredHint') : t('passwordDisabledNotConfiguredHint')),
                  credential.state === 'ready' && credential.configured && accepted.passwordEnabled ? h('p', { className: 'dsh-wa-hint' }, t('removePasswordOnlyOffHint')) : null)),

            removed && !draft.passwordEnabled && !accepted.passwordEnabled
              ? h('div', { className: 'dsh-wa-remove' }, h('p', { className: 'dsh-wa-success-inline', role: 'status' }, t('passwordRemoved')))
              : null,
            credential.state === 'ready' && credential.configured && !accepted.passwordEnabled && !draft.passwordEnabled
              ? h('div', { className: 'dsh-wa-remove' },
                  canRemove && !removeConfirm
                    ? h('button', { type: 'button', className: 'dsh-wa-link dsh-wa-link--danger', disabled: controlsDisabled || removing, onClick: () => { setRemoveConfirm(true); setRemoveError(false) } }, t('removePassword'))
                    : null,
                  canRemove && removeConfirm
                    ? h(React.Fragment, null,
                        h('p', { className: 'dsh-wa-hint' }, t('removeConfirmText')),
                        removeError ? h('p', { className: 'dsh-wa-error', role: 'alert' }, t('removeFailed')) : null,
                        h('div', { className: 'dsh-wa-remove-actions' },
                          h('button', { type: 'button', className: 'dsh-wa-button dsh-wa-secondary dsh-wa-compact', disabled: removing, onClick: () => { setRemoveConfirm(false); setRemoveError(false) } }, t('removeCancel')),
                          h('button', { type: 'button', className: 'dsh-wa-button dsh-wa-danger-button dsh-wa-compact', disabled: removing, onClick: () => { void removePassword() } }, removing ? t('removing') : t('removeConfirm'))))
                    : null)
              : null,

          passwordAppliedNotice !== null
            ? h('div', { className: 'dsh-wa-section' },
                h('p', { className: 'dsh-wa-note', 'data-tone': 'danger', role: 'alert' }, t(passwordAppliedNotice)))
            : null,

          h('div', { className: 'dsh-wa-footer' },
            h('p', {
              id: feedbackId,
              className: 'dsh-wa-feedback',
              'data-tone': feedbackTone ?? undefined,
              role: feedback?.tone === 'failed' ? 'alert' : 'status',
              'aria-live': feedback?.tone === 'failed' ? 'assertive' : 'polite',
            }, feedbackText),
            h('div', { className: 'dsh-wa-actions' },
              h('button', {
                type: 'button',
                className: 'dsh-wa-button dsh-wa-secondary',
                disabled: controlsDisabled || !dirty,
                onClick: discard,
              }, t('discard')),
              h('button', {
                type: 'submit',
                className: 'dsh-wa-button dsh-wa-primary',
                disabled: saveDisabled,
                'aria-describedby': feedbackId,
              }, saving ? t('saving') : t('save'))))),

        h('p', { className: 'dsh-wa-security' },
          h(LockNoteIcon),
          h('span', null, t('securityNote'))))
    }

    /** Compact globe glyph for the Settings navigation rail. */
    function WebAccessIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
      },
      h('circle', { cx: 12, cy: 12, r: 8.25, stroke: 'currentColor', strokeWidth: 1.65 }),
      h('path', { d: 'M3.9 12h16.2', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round' }),
      h('path', {
        d: 'M12 3.75c2.25 2.3 3.45 5.05 3.45 8.25S14.25 17.95 12 20.25C9.75 17.95 8.55 15.2 8.55 12S9.75 6.05 12 3.75Z',
        stroke: 'currentColor', strokeWidth: 1.65, strokeLinejoin: 'round',
      }))
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.credentials'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-web-access: dictionaries')
        const form = ctx.configForms.get(ENTRY_ID)
        const credentials = ctx.remote.credentials
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SETTINGS_ID,
          order: 28,
          label: () => t('title'),
          locale: NS,
        }, ({ t: translate }) => h(WebAccessEditor, { t: translate, form, credentials })))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SETTINGS_ID,
        }, WebAccessIcon))
      },
    }
  },
})
