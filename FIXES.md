# 覆写脚本 v2.1.3 修复与使用说明

修复版为 [`override.js`](override.js)，无注释版为 [`override.min.js`](override.min.js)。保留 `USER_CONFIG` 配置区和 `main(config, options)` 入口，使用时将完整文件粘贴到客户端的 JavaScript 覆写脚本中。

本说明记录两轮审查发现的问题及对应修复。仓库此前的主版本为 v1.5.2，升级后的行为变化见 [README](README.md)。

## v2.1.3 全仓复核修复

| 问题 | 修复与验证 |
|---|---|
| R1：顶层 tunnels 固定出口 | 删除继承的顶层 `tunnels`，原输入保持不变；覆盖全局模式及内核加载检查。 |
| R2：Provider 中存在 direct 等非代理节点 | 静态节点和 inline 载荷共用清洗；所有 Provider 合并并强制 `exclude-type`，保留用户原有排除项。内核类型排除使用不区分大小写比较。 |
| R3：节点与生成组重名 | Docker 组加入保留名称；Provider 同步强制保留名 `exclude-filter`；可配置组与内置出口或 Docker 组冲突时熔断。 |
| R4：继承选项改变熔断行为 | 包装层逐级读取自有属性，构建与回退共用已解析的失败模式、TUN 设置及 Docker 端口。 |
| R5：历史资料过期 | 更新 Provider 夹具说明及 README 文件用途表。旧脚本已移除，不再作为当前仓库内容分发。 |

Provider 原有 `exclude-filter` 保留，通过内核支持的分隔符追加保留名规则；不会覆盖用户的原过滤表达式。inline 节点清洗后为空时直接熔断。HTTP/file Provider 在运行期更新时依赖内核的类型和名称排除机制，验证覆盖了内核解析模拟更新载荷；未访问真实订阅或执行远程定时刷新。

v2.1.3 不再继承顶层 tunnel 服务。该调整是明确的兼容性变化，不会保留其本机端口或固定出口。

## v2.1.2 已修复的七项问题

| 问题 | v2.1.2 行为 |
|---|---|
| F1：继承监听器绕过规则 | 保留监听器时删除 `proxy` 和 `rule`，绑定 loopback；熔断时不继承旧监听器。 |
| F2：住宅进程 UDP 黑洞 | HTTP 或关闭 UDP 的 SOCKS5 住宅出口，对高优进程先拒绝 UDP，再仅路由 TCP；支持 UDP 的 SOCKS5 保留原有能力。 |
| F3：公网 DoT 直连例外 | `globalAll` 不再给公网 TCP/853 添加业务直连规则，同时拒绝 DIRECT 进程策略和 DIRECT 住宅跳板；熔断配置没有直连规则。 |
| F4：错误路径未熔断、部分修改输入 | 在副本上构建；所有构建异常统一按 `lockdown` / `throw` 处理；成功或失败均不修改传入配置。 |
| F5：无效端口与 CIDR | 校验 IPv4 地址段、IPv6 结构、前缀范围、端口 1–65535 及区间起止顺序，支持 IPv4 映射 IPv6。 |
| F6：STUN TCP 抢占住宅规则 | 高优目标业务规则位于通用 STUN TCP 兜底之前。 |
| F7：单出口 Docker 无美国节点可选 | 关闭住宅时 Docker 组引用主代理；启用住宅时保留原地区组和高优住宅覆盖规则。 |

同时修复了 `options.processPolicies` 数组被忽略的问题，可以通过调用参数直接设置进程策略。

## 熔断行为

默认 `switches.failClosedMode: "lockdown"`。节点锁定失败、非法开关、无效进程策略、端口冲突等构建错误，会返回一个独立的最小配置：

- 模式为 `rule`，业务规则只有 `MATCH,REJECT`。
- 清除原节点、provider、自定义监听器及控制器，不继承原配置的直连规则。
- 仅保留有效且不冲突的本机 HTTP/SOCKS/mixed 端口，以及可用的 Docker 本机入口。
- DNS 上游明确使用 `#REJECT`，避免熔断配置继续进行公网 DNS 查询。
- 策略组显示 `⛔ 配置校验失败`。如需定位错误，将 `failClosedMode` 改为 `"throw"`，客户端将收到具体异常。
- 遵循显式的 `enableTun: false`，不会因校验错误擅自开启 TUN。此时只能约束进入代理入口的流量。

`throw` 模式始终抛出异常，不修改输入。客户端收到异常后采用旧配置还是中止加载，由客户端决定；需要禁止这种回退时使用默认 `lockdown`。

## 全局模式的边界

`globalAll` 约束进入内核规则引擎的公网业务流量，仍允许配置中的私网通信。建立代理连接本身必须访问节点服务器；用于解析节点域名的内核 DNS 引导也可能直连。此次移除的是能被普通业务流量利用的公网 DoT 放行规则，不能将其解释为物理网卡上不存在任何直连包。

脚本也不能替代操作系统防火墙：未进入代理入口或 TUN 的流量、IPv6 的真实接管情况、已有连接及客户端运行时设置，需要在部署环境检查。本次没有宣称这些场景已通过抓包验证。

## 验证

无需安装 npm 依赖，Node.js 的标准库即可运行回归检查：

```powershell
node --test test/test-override.js
```

2026-12-02 v2.1.3 验证结果：47 个回归用例全部通过，19 个 Mihomo 配置加载检查全部通过；修复脚本的 `node --check` 语法检查通过。

内核配置加载检查：

```powershell
node scripts/validate-mihomo.cjs <Mihomo可执行文件路径>
```

本次使用官方 Mihomo **v1.19.34 / Windows amd64 compatible**，只运行 `-t` 配置检查，没有启动代理服务或 TUN。下载的发行包 SHA256 与 GitHub release 的 asset digest 一致：

```text
cd6738d4648cc1a5f48049a1343b697ab510889d648f045c5c780fc1ab443a79
```

配置检查包含原有 11 种模式，以及顶层 tunnel、Provider 混合类型、模拟更新载荷、全不安全载荷熔断、节点名称碰撞、保留组名熔断、继承开关和继承 Docker 端口，共 19 种情况。样例不包含真实代理凭据；模拟节点使用文档保留地址，模拟更新载荷有意包含应被内核过滤的节点。配置和检查日志位于 `.validation/runtime/`。

真实住宅代理可用性、GUI 覆写应用、DNS 出口和 IPv6 接管需要实际环境验证，不属于本次离线配置加载检查的结论。
