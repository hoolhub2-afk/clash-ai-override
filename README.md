# clash-ai-override

适用于 FlClash / Clash Verge / Clash Party（Mihomo 内核）的 JavaScript 覆写脚本，当前版本 **v2.2.2**。通过顶部 `USER_CONFIG` 维护域名、进程、节点筛选、DNS、Docker、多账号入口和可选住宅出口。

## 路由模式

- **单出口模式（默认）**：`homeport.enable: false`。主代理按美西、其他美国、加拿大、日韩、新加坡排序；Docker 复用主代理。默认国内直连、海外代理。
- **住宅出口模式**：填入自己的住宅代理信息，再设置 `homeport.enable: true`。高优域名和进程经主代理连接住宅出口；其余 Docker 流量使用日、新、加、韩地区组。
- **全局业务代理**：`switches.globalAll: true`。公网业务不使用国内直连规则，也不允许 DIRECT 进程策略或直连住宅跳板；私网、节点连接和内核 DNS 引导有各自边界，见下文。
- **多账号入口（默认开启）**：本机 `17891–17895` 分别对应 `👤 账号1–👤 账号5`。各组可单独选择节点，也可单向继承下一账号或主代理；不同入口不保证不同公网 IP，需要手动选择不同节点。

## 使用

1. 将 [`override.js`](override.js) 全文粘贴到客户端的覆写/扩展脚本中；也可以使用带版本号的同内容副本 [`override-v2.2.2.js`](override-v2.2.2.js) 或 [`override.min.js`](override.min.js) 无注释版。
2. 日常修改顶部 `USER_CONFIG`，客户端调用 `main(config)`。第二参数 `options` 用于本地测试，支持嵌套配置以及兼容的旧开关名称。
3. 默认关闭 LAN，绑定本机回环地址，空密码不下发鉴权。Docker 混合入口默认为 `127.0.0.1:7895`。
4. 需要 LAN 接入时设置 `lan.allowAccess: true`，并配置至少 8 位且不含空白、冒号或常见弱口令的密码。容器是否能访问宿主机入口取决于网络模式，不能假设容器回环地址等于宿主机。
5. 如需住宅出口，填写 `homeport.proxy.url` 或结构化代理字段。仓库不包含真实代理凭据。

## 配置入口

| 配置项 | 默认 | 作用 |
|---|---:|---|
| `switches.enableTun` | `true` | 开启 TUN 自动路由和 DNS 劫持；显式关闭时仅约束进入代理入口的流量。 |
| `switches.globalAll` | `false` | 将国内公网业务也纳入代理。 |
| `switches.failClosedMode` | `"lockdown"` | 构建错误返回拒绝配置；设为 `"throw"` 时抛出异常供排查。 |
| `homeport.enable` | `false` | 启用可选住宅出口。 |
| `homeport.relay` | `""` | 空值跟随主代理；全局模式不接受 `DIRECT`。 |
| `homeport.coverDocker` | `true` | Docker 的高优目标也经过住宅出口。 |
| `multiAccount.enable` | `true` | 创建多账号本机入口；关闭后恢复普通入口路由。 |
| `multiAccount.count` / `startPort` | `5` / `17891` | 账号数量 1–64，连续端口范围不得越界或与已有入口冲突。 |
| `multiAccount.type` | `"mixed"` | 支持 `mixed` 或 `http`。 |
| `multiAccount.inheritNext` | `true` | 各账号可继承下一账号，最后账号可继承主代理，不建立反向引用。 |
| `multiAccount.bypassRules` | `false` | 仅接受 `false`；设为 `true` 会熔断，避免绕过安全门控。 |
| `groups.docker` | `"Docker-JP-SG-CA-KR"` | Docker 策略组名称，不能与其他生成组或内置出口重名。 |
| `docker.port` | `7895` | Docker 专用 mixed 入口。 |
| `docker.hubViaProxy` | `true` | 设为 `false` 时仅在非全局模式添加 Docker Hub 直连例外。 |
| `processPolicies` | `[]` | 按进程、路径正则、协议、域名、CIDR 和端口编译规则。 |
| `lan.allowAccess` | `false` | LAN 开关，开启必须配置强密码。 |
| `pinning.proxyName` / `proxyRegex` | 空 | 可选单节点锁定，静态匹配失败时熔断。 |

## v2.2.2 多账号合并修复

基于提供的 v2.2.1 脚本合并多账号功能，但不回退 v2.1.3 的输入副本构建、熔断、类型/保留名过滤、端口/CIDR 校验和防泄漏规则。

多账号流量先经过私网规则、住宅上游防环路、IPv6/QUIC/STUN 和无 UDP 住宅目标拦截，再经过显式进程策略，最后按 `IN-PORT` 选择账号组。账号入口的公网业务不会再进入后续 Docker/国内/住宅域名路由，因此希望使用住宅出口的业务应使用普通入口或显式进程策略。安全门控优先于账号选择，部分 UDP 请求可能直接拒绝。

账号默认选择下一账号，再由最后账号跟随主代理。此处“继承”是策略组选择关系，不是将五个代理串联，也不是账号认证或应用沙箱。所有账号入口固定绑定 loopback，即使开启 LAN 也不对局域网开放。需要互不相同的出口时，请在客户端为各账号组选不同节点。

`groupNamePrefix` / `groupNameSuffix` 控制组名，`listenerNamePrefix` 控制入口名称。若原订阅已有相同端口或相同入口名，返回熔断配置，不静默替换。配置错误时，仅在账号参数仍然有效的情况下保留这些本机端口，并统一按 `MATCH,REJECT` 拒绝。

## v2.1.3 全仓复核修复

- 移除继承的顶层 `tunnels`，避免固定出口绕开业务路由。需要自定义 tunnel 的用户应另行设计受控入口，升级后原 tunnel 不再启动。
- 静态节点和 inline Provider 共用清洗逻辑；HTTP/file/inline Provider 强制合并类型排除和保留名称排除，内核在后续载荷解析时继续执行。
- 禁止节点与 Docker 组重名，禁止可配置组使用内核内置出口或 Docker 组名称。
- 正常构建与熔断回退均只读取 options 及嵌套对象的自有属性，继承属性不能改变失败模式、TUN 或 Docker 端口。
- 更新历史脚本警示、Provider 夹具说明和文件用途表。

## v2.1.2 基础修复

- 删除继承监听器的 `proxy` 和 `rule` 覆盖，确保流量进入统一规则管线。
- 无 UDP 住宅出口对高优进程先拒绝 UDP，再仅路由 TCP。
- 全局业务模式移除公网 DoT 直连例外；熔断输出只有 `MATCH,REJECT`。
- 在输入副本上构建配置，所有构建错误统一走 lockdown / throw，输入不被部分修改。
- 严格检查 IPv4/IPv6、CIDR 前缀、端口范围和区间顺序。
- 高优住宅规则先于通用 STUN TCP 兜底。
- 纯单出口模式下 Docker 使用主代理，避免只有美国节点时 Docker 空池拒绝。

详细行为和验证边界见 [`FIXES.md`](FIXES.md)。

## 从 v1.5.2 升级

v2 系列采用新的配置引擎，不保留 v1.5.2 的 AI `url-test` 自动测速组、自动派生 `<provider>_ai` 和独立 AI 地区池。主组改为 `🌐 主代理`，住宅出口按需启用，Provider 健康检查默认关闭。升级前请自行保存客户端中修改过的旧脚本。

## 安全边界

`globalAll` 约束进入内核规则引擎的公网业务。建立代理连接需要访问节点服务器，内核为解析节点域名进行的 DNS 引导也可能直连；它不代表物理网卡上没有任何直连包。保留私网直连，公网 IPv6 规则也依赖操作系统实际将流量交给内核。

默认 `lockdown` 生成最小拒绝配置，并让熔断 DNS 上游使用 `#REJECT`。`throw` 模式下客户端是否继续使用旧配置取决于客户端实现。已有连接、TUN 接管、IPv6 和实际 DNS 出口需要部署后验证。

## 测试与构建

```bash
node --test test/test-override.js
node scripts/strip-comments.js
node scripts/gen-verify-config.js
node scripts/validate-mihomo.cjs /path/to/mihomo
bash scripts/privacy-scan.sh
git diff --check
```

无需 npm 依赖，使用 Node.js 标准库。`override.min.js`、带版本号的完整副本和 `verify/*.json` 由脚本生成。构建脚本从主文件头部读取版本号，保证版本副本与 `override.js` 内容一致；无注释构建在写入前检查行为等价和去注释幂等性。内核检查脚本只运行 `mihomo -t`，不会启动代理或 TUN；默认将配置和日志保存到被忽略的 `.validation/runtime/`，也支持在可执行文件参数后指定数据目录。

v2.2.2 修复验证基线：66 个回归用例、Mihomo v1.19.34 的 29 种配置加载检查通过；构建包含 2 个夹具 × 8 种模式的行为等价检查。覆盖多账号纯 Provider、HTTP 入口、禁用继承、64 账号、端口冲突和禁用规则绕过。实际 GUI 应用、远程 Provider 刷新和代理连通性不属于离线加载检查结论。

隐私扫描默认检查工作目录和全部 Git 历史。已有历史提交不符合邮箱规则时，可使用 `bash scripts/privacy-scan.sh --since <已发布基线提交>`，仍扫描全部文件，只将提交身份检查限定为该基线之后的新增提交，不改写历史。地址白名单包含 RFC 5737 测试网段、私网/DNS 地址及路由规则使用的已知公共网络基址。

## 仓库结构

```text
override.js                   主覆写脚本和 USER_CONFIG
override-v2.2.2.js            自动生成的当前版本完整副本
override.min.js               生成的无注释版
test/test-override.js          当前版本的行为回归检查
scripts/strip-comments.js     无注释构建和行为等价检查
scripts/gen-verify-config.js  生成静态节点及 provider 样例
scripts/validate-mihomo.cjs   29 种模式的内核配置加载检查
scripts/privacy-scan.sh      推送前隐私扫描
verify/                      生成的配置及脱敏 provider 夹具
FIXES.md                     修复记录和边界
```

仓库以 v2.1.3 当前文件快照作为新的历史起点，旧脚本和旧提交不再保留在 `main` 历史中。

## 免责声明

本项目仅供学习、研究与个人使用。使用者应确保自身行为符合所在国家/地区的法律法规；软件按“现状”提供，不构成任何商业服务或技术支持承诺。
