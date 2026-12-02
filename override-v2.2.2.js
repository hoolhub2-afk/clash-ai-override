// ============================================================
// FlClash / Clash Verge / Clash Party 全配置化覆写脚本 v2.2.2
// 结构：上部 [USER_CONFIG 配置区]（维护只改这里） + 下部 [核心路由与安全引擎]（无需改动）
// 架构：
//   1. 🌐 主代理 按「美西 → 其他美国 → 加拿大 → 日韩 → 新加坡」分梯队排序，就近对接北美独享住宅代理
//   2. homeport.enable = false → 纯单一出口模式（所有非中国大陆站点走 🌐 主代理，保留防污染与防泄露）
//   3. homeport.enable = true  → 链式独享住宅模式（本机 / Docker → 🌐 主代理(美西) → 🏠住宅出口-勿选）
// v2.1.3 安全加固（含前版对抗式审查修复）：
//   - 移除顶层 tunnels，清除继承监听器的固定出口与特殊规则
//   - 无 UDP 住宅出口补齐进程拦截，住宅目标优先于 STUN TCP 兜底
//   - 全局业务禁用公网 DoT 直连例外、DIRECT 进程策略和直连住宅跳板
//   - 独立构建配置；仅读取自有选项；校验失败统一 lockdown 或 throw
//   - 校验 IPv4/IPv6 地址、CIDR 前缀、端口范围与区间顺序
//   - 静态与 Provider 节点过滤类型和保留名；单出口 Docker 复用主代理
// ============================================================

var USER_CONFIG = {
  // -------------------- 1. 策略组与节点命名 --------------------
  groups: {
    main: "🌐 主代理",
    homeportExit: "🏠住宅出口-勿选",
    docker: "Docker-JP-SG-CA-KR"
  },

  // -------------------- 2. 核心运行开关 --------------------
  switches: {
    enableTun: true,                  // 是否启用 TUN 接管全机流量
    forceRuleMode: true,              // 强制锁定为 rule 规则模式
    globalAll: false,                 // false=国内直连+海外代理；true=所有公网业务走代理（节点连接与内核 DNS 引导除外）
    blockPublicIpv6: true,            // 全局拦截客户端公网 IPv6（私网 IPv6 已在头部放行），强制回落 IPv4
    proxyIpVersion: "ipv4-prefer",    // 节点出站 IP 版本偏好："ipv4-prefer" | "ipv4" | "dual" | "ipv6-prefer" | "ipv6" | ""
    forceIpv4Destination: true,       // true=高优/显式海外域名不吃 fake-ip，内核拿真实 A 记录直拨 IPv4，杜绝节点经 IPv6 出站
    lockProviderRefresh: true,        // 拉长 HTTP Provider 刷新周期，避免运行期节点池漂移
    providerRefreshIntervalSec: 604800,
    failClosedMode: "lockdown"        // 锁定失败行为："lockdown"（输出纯 REJECT 熔断配置）| "throw"
  },

  // -------------------- 3. Homeport 独享静态住宅出口（方案 2） --------------------
  homeport: {
    enable: false,                    // 当前默认 false 开箱即用；填好下方 proxy 后改为 true 开启链式住宅出口
    coverDocker: true,                // true=Docker 端口与进程访问高优清单时也走住宅出口
    relay: "",                        // ""=自动跟随 🌐 主代理（推荐在主代理选美西节点）；"DIRECT"=直连住宅
    proxy: {
      url: "",                        // 方式 A：填写自己的 http / https / socks5 / socks5h 代理 URL；密码中的特殊字符需 URL 编码
      type: "socks5",                 // 方式 B（url 留空时生效）："http" / "https" / "socks5" / "socks5h" / "socks5s"
      server: "",
      port: 0,
      username: "",                   // IP 白名单免密代理将 username 与 password 同时留空 ""
      password: "",
      udp: false,                     // 仅 socks5 生效：默认 false 强制走 TCP/443，避免住宅代理 UDP 黑洞
      tls: false,                     // type 为 "https" 或 "socks5s" 时自动强制开启 tls: true
      sni: "",                        // 可选：TLS 代理自定义 SNI（留空默认跟随域名型 server）
      skipCertVerify: false,          // 可选：自签证书报错 x509 时再改为 true，正规证书保持 false
      fingerprint: ""                 // 可选：指定服务器证书 SHA256 指纹
    }
  },

  multiAccount: {
    enable: true,
    count: 5,
    startPort: 17891,
    type: "mixed",
    listenerNamePrefix: "acc",
    groupNamePrefix: "👤 账号",
    groupNameSuffix: "",
    inheritNext: true,
    bypassRules: false
  },

  // -------------------- 4. Docker 专用入口与进程 --------------------
  docker: {
    port: 7895,
    hubViaProxy: true,                // false 时 Docker 流量拉取 Docker Hub 镜像直连（globalAll=true 时强制走代理）
    includeWsl: false,                // true 时将 wslrelay / wslhost 纳入代理
    hubDomains: ["docker.io", "registry-1.docker.io", "production.cloudflare.docker.com"],
    processes: [
      "com.docker.backend.exe", "com.docker.backend", "com.docker.build.exe", "com.docker.dev-envs.exe",
      "vpnkit.exe", "vpnkit-bridge.exe", "com.docker.vpnkit",
      "dockerd", "containerd", "docker-proxy"
    ],
    wslProcesses: ["wslrelay.exe", "wslhost.exe"]
  },

  // -------------------- 5. 声明式进程规则表（参考 ProxyBridge） --------------------
  // 按从上到下顺序优先匹配（位于传输层防泄漏门控之后、Docker 与通用域名规则之前）。
  // 字段说明：
  //   enabled          : boolean（默认 true，设为 false 临时禁用该条）
  //   process          : string | string[]（精确进程名，如 "curl.exe"；"*" 表示不限进程）
  //   processRegex     : string（可选，正则匹配进程名，如 "^claude.*\\.exe$"）
  //   processPathRegex : string（可选，正则匹配完整可执行文件路径）
  //   protocol         : "BOTH" | "TCP" | "UDP"（默认 "BOTH"）
  //   hosts            : string[]（可选，目标域名后缀列表，如 ["anthropic.com"]）
  //   cidrs            : string[]（可选，目标 IPv4/IPv6 CIDR 列表，自动带 no-resolve）
  //   ports            : (string|number)[]（可选，单端口或区间，如 [443, "8000-8999"]）
  //   action           : "MAIN" | "HOMEPORT" | "DOCKER" | "DIRECT" | "REJECT" | "REJECT-DROP" | 有效节点名
  processPolicies: [
    // 示例 1：强制某客户端所有 UDP/443 直接拒绝（防止绕过 TCP 代理）
    // { enabled: false, process: ["chrome.exe", "msedge.exe"], protocol: "UDP", ports: [443], action: "REJECT" },
    // 示例 2：指定本机 CLI 工具访问特定域名走住宅出口
    // { enabled: false, process: "claude.exe", protocol: "TCP", hosts: ["anthropic.com", "claude.ai"], action: "HOMEPORT" },
    // 示例 3：按安装路径放行某个本地开发工具直连
    // { enabled: false, processPathRegex: "(?i)\\\\MyLocalTool\\\\.*\\.exe$", action: "DIRECT" }
  ],

  // -------------------- 6. 局域网与鉴权加固 --------------------
  lan: {
    allowAccess: false,               // 开启前必须先在下方设置 >=8 位强密码
    username: "lan",
    password: "",
    allowedIps: ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
    localOnlyIps: ["127.0.0.0/8", "::1/128"],
    skipAuthPrefixes: ["127.0.0.1/32", "::1/128"]
  },

  // -------------------- 7. 可选单节点严格锁定 --------------------
  pinning: {
    proxyName: "",
    proxyRegex: ""
  },

  // -------------------- 8. 路由域名 / 关键词 / IP / 进程清单（日常维护区） --------------------
  routing: {
    // 8.1 高优海外 / 住宅出口清单（enable=true 走 🏠住宅出口-勿选；enable=false 自动降级走 🌐 主代理）
    homeport: {
      domains: {
        claude: [
          "claude.ai", "claude.com", "clau.de", "anthropic.com",
          "claudeusercontent.com", "claudemcpcontent.com", "modelcontextprotocol.io"
        ],
        metaMuse: [
          "muse.ai", "museai.com", "meta.ai", "meta.com",
          "metaaiusercontent.com", "ecto1usercontent.com", "meta-agents-apps.workers.dev",
          "facebook.com", "facebook.net", "fbcdn.net", "fbsbx.com",
          "instagram.com", "cdninstagram.com", "oculuscdn.com"
        ],
        riskAndPayment: [
          "sentry.io", "datadoghq.com", "growthbook.io", "usefathom.com", "segment.io",
          "siftscience.com", "hcaptcha.com", "challenges.cloudflare.com",
          "intercom.io", "intercomcdn.com",
          "stripe.com", "stripe.network", "stripecdn.com", "withpersona.com"
        ],
        google: [
          "google.com", "googleapis.com", "gstatic.com", "googleusercontent.com",
          "gmail.com", "recaptcha.net", "recaptcha-cn.net",
          "gstatic.cn", "google.cn", "pki.goog", "withgoogle.com", "ggpht.com",
          "accounts.youtube.com"
        ],
        ipCheck: [
          "webshare.io", "ipinfo.io", "ping0.cc", "net.coffee"
        ]
      },
      keywords: ["anthropic", "claude", "browser-intake"],
      ipCidrs: ["160.79.104.0/21"],
      ipAsns: [399358],
      ipv6RejectCidrs: ["2607:6bc0::/48", "2607:6bc0:11::/48"],
      processes: [
        "com.anthropic.claude",
        "com.android.vending",
        "com.google.android.apps.walletnfcrel"
      ]
    },

    // 8.2 显式海外代理清单（始终优先于国内规则走 🌐 主代理；与 8.1 重叠项在引擎层自动去重）
    proxy: {
      domains: {
        hark: ["hark.com"],
        ai: [
          "claude.ai", "claude.com", "anthropic.com",
          "chatgpt.com", "openai.com", "oaistatic.com", "oaiusercontent.com",
          "gemini.google.com", "generativelanguage.googleapis.com",
          "alkalimakersuite-pa.clients6.google.com",
          "ai.google.dev", "aistudio.google.com",
          "grok.com", "x.ai",
          "manus.im", "manus.ai", "manuscdn.com", "manus.space",
          "muse.ai", "meta.ai",
          "perplexity.ai", "poe.com",
          "copilot.microsoft.com", "mistral.ai",
          "githubcopilot.com", "notebooklm.google.com", "huggingface.co",
          "pplx.ai", "character.ai", "sora.com"
        ],
        ipCheck: [
          "ipinfo.io", "ip.sb", "ifconfig.me", "icanhazip.com", "ipapi.co",
          "whoer.net", "browserleaks.com", "ping0.cc",
          "ipleak.net", "dnsleaktest.com", "dnscheck.tools"
        ]
      },
      dnsResolvers: ["cloudflare-dns.com", "dns.google"],
      dnsResolverIps: ["1.1.1.1/32", "8.8.8.8/32"]
    },

    // 8.3 国内与私网直连清单（DIRECT，仅 globalAll=false 时启用国内部分）
    direct: {
      privateSuffixes: ["local", "docker.internal"],
      domains: {
        cn: [
          "ipip.net", "baidu.com", "qq.com", "taobao.com", "tmall.com", "alicdn.com",
          "aliyun.com", "aliyuncs.com", "163.com", "126.net", "bilibili.com",
          "hdslb.com", "jd.com", "douyin.com", "weibo.com", "zhihu.com", "deepseek.com"
        ],
        cloudflareDirect: ["dash.cloudflare.com", "api.cloudflare.com"]
      },
      cnGeosites: ["cn", "tld-cn", "apple-cn", "microsoft@cn", "steam@cn", "category-games@cn"],
      cnSuffixes: ["cn"],
      cnProcesses: [
        "WeChat.exe", "Weixin.exe", "WeChatAppEx.exe", "WXWork.exe", "QQ.exe", "TIM.exe",
        "DingTalk.exe", "Feishu.exe", "Lark.exe", "WeMeetApp.exe", "wemeetapp.exe",
        "cloudmusic.exe", "QQMusic.exe", "KuGou.exe", "BaiduNetdisk.exe", "aDrive.exe",
        "Thunder.exe", "DownloadSDKServer.exe", "QQLive.exe", "QQLiveService.exe", "iQIYI.exe", "Youku.exe",
        "AliIM.exe", "AliWorkbench.exe", "WPS.exe", "wps.exe", "SunloginClient.exe", "ToDesk.exe",
        "WeChat", "WeChatAppEx", "企业微信", "QQ", "DingTalk", "Feishu", "Lark", "TencentMeeting",
        "NeteaseMusic", "QQMusic", "KuGou", "BaiduNetdisk", "aDrive", "Thunder", "ToDesk",
        "wpsoffice", "SunloginClient", "iQIYI", "Youku"
      ]
    },

    // 8.4 STUN / WebRTC：海外 UDP 端口一律 REJECT；国内 STUN 在 globalAll=false 时直连；TCP 兜底走主代理
    stun: {
      cnDomains: ["stun.qq.com", "stun.miwifi.com"],
      domains: [
        "stun.l.google.com", "stun1.l.google.com", "stun2.l.google.com", "stun3.l.google.com", "stun4.l.google.com",
        "stun.cloudflare.com", "stun.nextcloud.com", "global.stun.twilio.com", "stun.twilio.com",
        "stun.sipgate.net", "stun.ekiga.net", "stun.ideasip.com", "stun.schlund.de", "stun.stunprotocol.org",
        "stun.voiparound.com", "stun.voipbuster.com", "stun.voipstunt.com", "stun.counterpath.com", "stun.counterpath.net",
        "stun.rixtelecom.se", "stun.playstation.net", "stun.qq.com", "stun.miwifi.com"
      ],
      regex: "(^|\\.)stun[0-9]*\\.",
      ports: ["3478", "5349", "19302-19309"]
    }
  },

  // -------------------- 9. 节点地区黑名单与分梯队排序（美西优先） --------------------
  filters: {
    regionDeny: /(Hong\s*Kong|HongKong|香港|🇭🇰|(?:^|[^a-zA-Z])(HK|HKG|HKT|HKBN|PCCW)(?:$|[^a-zA-Z])|(?:^|[^a-zA-Z0-9])CN(?:$|[^a-zA-Z0-9])|深港|沪港|京港|广港|珠港|港台|深台|沪台|京台|广台|Macao|Macau|澳门|🇲🇴|China|中国|大陆|回国|内地|🇨🇳|北京|上海|广州|深圳|杭州|东莞|佛山|珠海|厦门|福州|南京|苏州|成都|重庆|武汉|长沙|郑州|西安|天津|青岛|大连|沈阳|哈尔滨|昆明|南宁|海口|三亚|乌鲁木齐|拉萨|银川|兰州|西宁|呼和浩特|太原|石家庄|济南|合肥|南昌|贵阳|长春)/i,
    providerRegionDeny: /(Hong\s*Kong|HongKong|香港|🇭🇰|(?:^|[^a-zA-Z])(HK|HKG|HKT|HKBN|PCCW)(?:$|[^a-zA-Z])|(?:^|[^a-zA-Z0-9])CN(?:$|[^a-zA-Z0-9])|深港|沪港|京港|广港|珠港|港台|深台|沪台|京台|广台|Macao|Macau|澳门|🇲🇴|大陆|回国|内地|(?:中国|China)(?:$|[\s\-_\/|]*(?:大陆|内地|移动|联通|电信|BGP|专线|直连|节点|\d+))|北京|上海|广州|深圳|杭州|东莞|佛山|珠海|厦门|福州|南京|苏州|成都|重庆|武汉|长沙|郑州|西安|天津|青岛|大连|沈阳|哈尔滨|昆明|南宁|海口|三亚|乌鲁木齐|拉萨|银川|兰州|西宁|呼和浩特|太原|石家庄|济南|合肥|南昌|贵阳|长春)/i,
    infoDeny: /(住宅出口|到期|过期|剩余|流量|官网|套餐|群|失联|重置|网址|故障|维护|expire|traffic|reset|remaining|days?\s*left|\d+(\.\d+)?\s*[tg]b\b)/i,
    taiwanMark: /(Taiwan|Taipei|Taichung|Kaohsiung|台湾|台灣|台北|台中|高雄|新北|桃园|台南|新竹|🇹🇼|(?:^|[^a-zA-Z])(TW|TWN|TPE)(?:$|[^a-zA-Z]))/i,
    regionPriorityTiers: [
      /(美西|洛杉矶|圣何塞|旧金山|西雅图|硅谷|波特兰|凤凰城|拉斯维加斯|加州|俄勒冈|Los\s*Angeles|San\s*Jose|San\s*Francisco|Seattle|Silicon\s*Valley|Portland|Phoenix|Las\s*Vegas|California|Oregon|(?:^|[^a-zA-Z])(LAX|SJC|SFO|SEA|PDX|PHX|LAS|USW|US-W)(?:$|[^a-zA-Z]))/i,
      /(United\s*States|美国|纽约|达拉斯|芝加哥|华盛顿|迈阿密|亚特兰大|丹佛|🇺🇸|(?:^|[^a-zA-Z])(US|USA|JFK|EWR|DFW|ORD|IAD|MIA)(?:$|[^a-zA-Z])|New\s*York|Dallas|Chicago|Washington|Miami|Atlanta|Denver)/i,
      /(Canada|Canadian|加拿大|🇨🇦|(?:^|[^a-zA-Z])(CA|CAN)(?:$|[^a-zA-Z])|Toronto|多伦多|Vancouver|温哥华|Montreal|蒙特利尔|Ottawa|渥太华|Calgary|卡尔加里)/i,
      /(Japan|日本|东京|大阪|京都|名古屋|福冈|札幌|横滨|🇯🇵|(?:^|[^a-zA-Z])(JP|JPN)(?:$|[^a-zA-Z])|Tokyo|Osaka|Kyoto|Nagoya|Fukuoka|Sapporo|Yokohama|Korea|韩国|首尔|釜山|仁川|🇰🇷|(?:^|[^a-zA-Z])(KR|KOR|ICN)(?:$|[^a-zA-Z])|Seoul|Busan|Incheon)/i,
      /(Singapore|新加坡|狮城|🇸🇬|(?:^|[^a-zA-Z])(SG|SGP)(?:$|[^a-zA-Z]))/i
    ]
  },

  // -------------------- 10. DNS / Sniffer / TUN / 网络底层参数 --------------------
  dns: {
    fakeIpRange: "198.18.0.1/16",
    defaultNameserver: ["tls://223.5.5.5"],
    bootstrapDotIp: "223.5.5.5/32",
    cnDoh: ["https://223.5.5.5/dns-query", "https://doh.pub/dns-query"],
    globalDoh: ["https://cloudflare-dns.com/dns-query", "https://dns.google/dns-query"],
    privatePolicyKeys: ["geosite:private", "+.lan", "+.local", "+.home.arpa"],
    cnPolicyKeys: ["geosite:cn", "geosite:tld-cn"],
    fakeIpFilter: [
      "*.lan", "*.local", "+.home.arpa", "localhost.ptlogin2.qq.com",
      "+.msftconnecttest.com", "+.msftncsi.com", "+.ntp.org", "time.*.com",
      "+.stun.*.*", "*.docker.internal",
      "captive.apple.com", "+.apple.com"
    ]
  },

  sniffer: {
    httpPorts: [80, "8080-8880"],
    tlsPorts: [443, 8443],
    quicPorts: [443, 8443]
  },

  network: {
    privateIpv4Cidrs: [
      "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12",
      "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10"
    ],
    privateIpv6Cidrs: ["::1/128", "fc00::/7", "fe80::/10"],
    tun: {
      stack: "mixed",
      dnsHijack: ["any:53", "tcp://any:53"],
      mtu: 1500,
      udpTimeout: 300
    },
    keepAlive: {
      idle: 600,
      interval: 15
    }
  },

  ruleProviders: {
    enableMeta: false,
    meta: {
      type: "http",
      behavior: "classical",
      url: "https://raw.githubusercontent.com/hoolhub2-afk/meta-rules-dat/meta/geo/geosite/classical/meta.yaml",
      path: "./providers/meta.yaml",
      interval: 86400
    }
  },

  limits: {
    maxProxyNameLength: 1024,
    maxProviderCount: 128,
    maxSourceEntryCount: 5000
  }
};

// ============================================================
// 以下为核心执行引擎（日常增删域名或修改开关无需编辑此区域）
// ============================================================

function accountPlan(settings) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)
    || typeof settings.enable !== "boolean" || typeof settings.inheritNext !== "boolean"
    || typeof settings.bypassRules !== "boolean") {
    throw new Error("安全停止: multiAccount 开关必须是布尔值。");
  }
  if (settings.bypassRules) throw new Error("安全停止: multiAccount.bypassRules 不允许绕过安全规则。");
  if (!settings.enable) return [];
  if (!Number.isInteger(settings.count) || settings.count < 1 || settings.count > 64
    || !Number.isInteger(settings.startPort) || settings.startPort < 1 || settings.startPort + settings.count - 1 > 65535) {
    throw new Error("安全停止: multiAccount 数量须为 1–64，端口范围须为 1–65535。");
  }
  if (settings.type !== "mixed" && settings.type !== "http") throw new Error("安全停止: multiAccount.type 仅支持 mixed / http。");
  if (typeof settings.listenerNamePrefix !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(settings.listenerNamePrefix)
    || typeof settings.groupNamePrefix !== "string" || typeof settings.groupNameSuffix !== "string") {
    throw new Error("安全停止: multiAccount 名称配置非法。");
  }
  var accounts = [];
  for (var index = 1; index <= settings.count; index++) {
    var name = (settings.groupNamePrefix + index + settings.groupNameSuffix).trim();
    if (!name || name.length > 1024 || /[,\r\n()`]/.test(name)) throw new Error("安全停止: multiAccount 策略组名非法。");
    accounts.push({ groupName: name, listenerName: settings.listenerNamePrefix + index, port: settings.startPort + index - 1, type: settings.type });
  }
  return accounts;
}

function buildConfig(config, options) {
  if (config === null || config === undefined) return config;
  if (typeof config !== "object" || Array.isArray(config)) {
    throw new Error("配置必须是对象。");
  }
  delete config.tunnels;

  var hasOwn = Object.prototype.hasOwnProperty;

  function deepClone(val) {
    if (val === null || typeof val !== "object" || val instanceof RegExp) return val;
    if (Array.isArray(val)) return val.map(deepClone);
    var out = {};
    Object.keys(val).forEach(function(k) { out[k] = deepClone(val[k]); });
    return out;
  }

  function deepMerge(target, patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return target;
    Object.keys(patch).forEach(function(k) {
      var pv = patch[k];
      var tv = target[k];
      if (pv && typeof pv === "object" && !Array.isArray(pv) && !(pv instanceof RegExp)
        && tv && typeof tv === "object" && !Array.isArray(tv) && !(tv instanceof RegExp)) {
        deepMerge(tv, pv);
      } else if (pv !== undefined) {
        target[k] = deepClone(pv);
      }
    });
    return target;
  }

  function assertBoolean(value, name) {
    if (typeof value !== "boolean") {
      throw new Error("安全停止: " + name + " 必须是布尔值。");
    }
    return value;
  }

  function normalizedPortForValidation(value) {
    if (value === null || value === undefined || value === "") return null;
    var n = Number(value);
    return Number.isInteger(n) ? n : null;
  }

  function isIpv4Address(value) {
    var octets = value.split(".");
    return octets.length === 4 && octets.every(function(octet) {
      return /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255;
    });
  }

  function isIpv6Address(value) {
    if (value.indexOf(":") === -1) return false;
    if (value.indexOf(".") !== -1) {
      var lastColon = value.lastIndexOf(":");
      if (!isIpv4Address(value.slice(lastColon + 1))) return false;
      value = value.slice(0, lastColon + 1) + "0:0";
    }
    var halves = value.split("::");
    if (halves.length > 2) return false;
    var groups = [];
    halves.forEach(function(half) {
      if (half) groups = groups.concat(half.split(":"));
    });
    return groups.every(function(group) { return /^[0-9a-fA-F]{1,4}$/.test(group); })
      && (halves.length === 2 ? groups.length < 8 : groups.length === 8);
  }

  function normalizeCidr(value, fieldName) {
    var parts = value.split("/");
    var isV6 = parts[0].indexOf(":") !== -1;
    var maxPrefix = isV6 ? 128 : 32;
    var validAddress = isV6 ? isIpv6Address(parts[0]) : isIpv4Address(parts[0]);
    if (parts.length > 2 || !validAddress || (parts.length === 2
      && (!/^(0|[1-9]\d{0,2})$/.test(parts[1]) || Number(parts[1]) > maxPrefix))) {
      throw new Error("安全停止: " + fieldName + " 包含非法 IP/CIDR: " + value);
    }
    return parts.length === 2 ? value : value + "/" + maxPrefix;
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function isPlaceholder(str) {
    return /^<[A-Z0-9_]+>$/.test(str) || /^CHANGE_ME/i.test(str);
  }

  function joinLogical(op, clauses) {
    if (!clauses || clauses.length === 0) return "";
    if (clauses.length === 1) return clauses[0];
    return op + ",((" + clauses.join("),(") + "))";
  }

  // 防 Mihomo 规则注入：拦截逗号、换行、及非正则字段中的括号/非法空白
  function assertSafeRuleToken(val, fieldName, allowSpace) {
    if (/[,\r\n()]/.test(val) || (!allowSpace && /\s/.test(val))) {
      throw new Error("安全停止: " + fieldName + " 包含非法字符（禁止逗号、换行、括号" + (allowSpace ? "" : "或空白") + "）: " + val);
    }
  }

  // 校验 RE2 / Mihomo 正则：禁逗号/换行、检查括号平衡、剥离 (?imsU-) 内联标志后通过 JS RegExp 编译验证
  function assertSafeMihomoRegex(pattern, fieldName) {
    if (/[,\r\n]/.test(pattern)) {
      throw new Error("安全停止: " + fieldName + " 不能包含逗号或换行符: " + pattern);
    }
    var depth = 0;
    var inClass = false;
    for (var i = 0; i < pattern.length; i++) {
      var ch = pattern.charAt(i);
      if (ch === "\\") { i++; continue; }
      if (ch === "[" && !inClass) { inClass = true; continue; }
      if (ch === "]" && inClass) { inClass = false; continue; }
      if (!inClass) {
        if (ch === "(") depth++;
        else if (ch === ")") {
          depth--;
          if (depth < 0) throw new Error("安全停止: " + fieldName + " 存在未匹配的右括号: " + pattern);
        }
      }
    }
    if (inClass || depth !== 0) {
      throw new Error("安全停止: " + fieldName + " 存在未闭合的括号或字符集: " + pattern);
    }
    var jsCompatible = pattern.replace(/^\(\?[imsU-]+\)/, "");
    try {
      new RegExp(jsCompatible);
    } catch (e) {
      throw new Error("安全停止: " + fieldName + " 正则语法非法: " + pattern);
    }
  }

  function parseProxyUrl(rawUrl) {
    var m = /^(https?|socks5h?|socks5s|socks5\+tls):\/\/(?:([^:@\/\s]+)(?::([^@\/\s]*))?@)?(\[[^\]]+\]|[^:\/\s]+)(?::(\d{1,5}))?\/?$/i.exec(rawUrl);
    if (!m) {
      throw new Error("安全停止: homeport.proxy.url 格式非法，请检查是否为 http/https/socks5(h)://[user:pass@]host:port。");
    }
    var scheme = m[1].toLowerCase();
    var decodePart = function(s) {
      if (!s) return "";
      try { return decodeURIComponent(s); } catch (e) { return s; }
    };
    var host = m[4];
    if (host.charAt(0) === "[" && host.charAt(host.length - 1) === "]") {
      host = host.slice(1, -1);
    }
    var defaultPort = scheme === "https" ? 443 : (scheme === "http" ? 80 : null);
    var port = m[5] !== undefined ? Number(m[5]) : defaultPort;
    return {
      type: scheme,
      server: host,
      port: port,
      username: decodePart(m[2]),
      password: decodePart(m[3])
    };
  }

  function uniqueList(source, lowerCase) {
    var seen = Object.create(null);
    var result = [];
    function collect(item) {
      if (Array.isArray(item)) {
        item.forEach(collect);
      } else if (item && typeof item === "object") {
        Object.keys(item).forEach(function(k) { collect(item[k]); });
      } else if (item !== null && item !== undefined) {
        var s = String(item).trim();
        if (!s) return;
        if (lowerCase) s = s.toLowerCase();
        if (!seen[s]) {
          seen[s] = true;
          result.push(s);
        }
      }
    }
    collect(source);
    return result;
  }

  function isCoveredBySuffix(domain, suffixSet) {
    if (suffixSet[domain]) return true;
    var idx = domain.indexOf(".");
    while (idx !== -1) {
      if (suffixSet[domain.slice(idx + 1)]) return true;
      idx = domain.indexOf(".", idx + 1);
    }
    return false;
  }

  function buildRules(prefix, list, target, extra) {
    var suffixTail = extra ? ("," + extra) : "";
    return list.map(function(item) {
      return prefix + "," + item + "," + target + suffixTail;
    });
  }

  // 编译 ProxyBridge 风格四维进程策略为 Mihomo 标准规则（含注入拦截、目标白名单与无 UDP 防黑洞）
  function compileProcessPolicies(policies, ctx) {
    if (!Array.isArray(policies) || policies.length === 0) return [];
    var compiled = [];

    policies.forEach(function(policy, idx) {
      var label = "processPolicies[" + idx + "]";
      if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
        throw new Error("安全停止: " + label + " 必须是对象。");
      }
      if (policy.enabled === false) return;

      var rawAction = typeof policy.action === "string" ? policy.action.trim() : "";
      var upperAction = rawAction.toUpperCase();
      var target = hasOwn.call(ctx.actionMap, upperAction) ? ctx.actionMap[upperAction] : rawAction;
      if (!target || !ctx.allowedTargets[target]) {
        throw new Error("安全停止: " + label + ".action 目标无效或不存在: " + rawAction);
      }
      if (target === "DIRECT" && !ctx.allowDirect) {
        throw new Error("安全停止: " + label + ".action 在 globalAll 模式下不能为 DIRECT。");
      }

      var rawProto = policy.protocol === undefined ? "BOTH" : String(policy.protocol).trim().toUpperCase();
      if (rawProto !== "BOTH" && rawProto !== "TCP" && rawProto !== "UDP") {
        throw new Error("安全停止: " + label + ".protocol 仅支持 BOTH / TCP / UDP。");
      }

      var baseClauses = [];

      // 1) 进程条件
      var procClauses = [];
      if (policy.process !== undefined && policy.process !== null && policy.process !== "*") {
        var procs = uniqueList(policy.process, false).filter(function(p) { return p !== "*"; });
        procs.forEach(function(p) {
          assertSafeRuleToken(p, label + ".process", true);
          procClauses.push("PROCESS-NAME," + p);
        });
      }
      if (typeof policy.processRegex === "string" && policy.processRegex.trim()) {
        var pReg = policy.processRegex.trim();
        assertSafeMihomoRegex(pReg, label + ".processRegex");
        procClauses.push("PROCESS-NAME-REGEX," + pReg);
      }
      if (typeof policy.processPathRegex === "string" && policy.processPathRegex.trim()) {
        var pathReg = policy.processPathRegex.trim();
        assertSafeMihomoRegex(pathReg, label + ".processPathRegex");
        procClauses.push("PROCESS-PATH-REGEX," + pathReg);
      }
      if (procClauses.length > 0) {
        baseClauses.push(joinLogical("OR", procClauses));
      }

      // 2) 目标条件（域名后缀 + IPv4/IPv6 CIDR）
      var destClauses = [];
      uniqueList(policy.hosts || [], true).forEach(function(h) {
        assertSafeRuleToken(h, label + ".hosts", false);
        destClauses.push("DOMAIN-SUFFIX," + h);
      });
      uniqueList(policy.cidrs || [], false).forEach(function(c) {
        assertSafeRuleToken(c, label + ".cidrs", false);
        var isV6 = c.indexOf(":") !== -1;
        var ruleType = isV6 ? "IP-CIDR6" : "IP-CIDR";
        var cidr = normalizeCidr(c, label + ".cidrs");
        destClauses.push(ruleType + "," + cidr + ",no-resolve");
      });
      if (destClauses.length > 0) {
        baseClauses.push(joinLogical("OR", destClauses));
      }

      // 3) 端口条件（单端口或区间）
      var portClauses = [];
      uniqueList(policy.ports || [], false).forEach(function(p) {
        if (!/^\d{1,5}(-\d{1,5})?$/.test(p)) {
          throw new Error("安全停止: " + label + ".ports 包含非法端口定义: " + p);
        }
        var bounds = p.split("-").map(Number);
        if (bounds[0] < 1 || bounds[0] > 65535 || (bounds.length === 2
          && (bounds[1] < bounds[0] || bounds[1] > 65535))) {
          throw new Error("安全停止: " + label + ".ports 端口必须位于 1–65535 且区间不得倒置: " + p);
        }
        portClauses.push("DST-PORT," + p);
      });
      if (portClauses.length > 0) {
        baseClauses.push(joinLogical("OR", portClauses));
      }

      if (baseClauses.length === 0 && rawProto === "BOTH") {
        throw new Error("安全停止: " + label + " 至少需指定 process / protocol / hosts / cidrs / ports 之一。");
      }

      // 4) 协议条件 + 无 UDP 住宅出口防黑洞
      var hitsNoUdpHomeport = ctx.blockHomeportUdp && target === ctx.homeportExit;
      if (hitsNoUdpHomeport && rawProto === "UDP") {
        compiled.push(joinLogical("AND", ["NETWORK,UDP"].concat(baseClauses)) + ",REJECT");
      } else if (hitsNoUdpHomeport && rawProto === "BOTH") {
        compiled.push(joinLogical("AND", ["NETWORK,UDP"].concat(baseClauses)) + ",REJECT");
        compiled.push(joinLogical("AND", ["NETWORK,TCP"].concat(baseClauses)) + "," + target);
      } else {
        var finalClauses = (rawProto === "TCP" || rawProto === "UDP")
          ? ["NETWORK," + rawProto].concat(baseClauses)
          : baseClauses;
        compiled.push(joinLogical("AND", finalClauses) + "," + target);
      }
    });

    return compiled;
  }

  var cfg = deepClone(USER_CONFIG);
  options = options && typeof options === "object" && !Array.isArray(options) ? options : {};

  var legacyMap = [
    ["ENABLE_TUN", ["switches", "enableTun"]],
    ["FORCE_RULE_MODE", ["switches", "forceRuleMode"]],
    ["GLOBAL_ALL", ["switches", "globalAll"]],
    ["BLOCK_PUBLIC_IPV6", ["switches", "blockPublicIpv6"]],
    ["PROXY_IP_VERSION", ["switches", "proxyIpVersion"]],
    ["LOCK_PROVIDER_REFRESH", ["switches", "lockProviderRefresh"]],
    ["FAIL_CLOSED_MODE", ["switches", "failClosedMode"]],
    ["ENABLE_HOMEPORT", ["homeport", "enable"]],
    ["HOMEPORT_COVER_DOCKER", ["homeport", "coverDocker"]],
    ["HOMEPORT_RELAY", ["homeport", "relay"]],
    ["HOME", ["homeport", "proxy"]],
    ["DOCKER_PORT", ["docker", "port"]],
    ["DOCKER_HUB_VIA_PROXY", ["docker", "hubViaProxy"]],
    ["INCLUDE_WSL_IN_DOCKER", ["docker", "includeWsl"]],
    ["ALLOW_LAN_ACCESS", ["lan", "allowAccess"]],
    ["PROXY_USER", ["lan", "username"]],
    ["PROXY_PASS", ["lan", "password"]],
    ["PINNED_PROXY", ["pinning", "proxyName"]],
    ["PINNED_PROXY_REGEX", ["pinning", "proxyRegex"]],
    ["RULE_PROVIDERS_META", ["ruleProviders", "enableMeta"]]
  ];
  legacyMap.forEach(function(entry) {
    var oldKey = entry[0];
    var path = entry[1];
    if (hasOwn.call(options, oldKey)) {
      cfg[path[0]][path[1]] = deepClone(options[oldKey]);
    }
  });
  Object.keys(options).forEach(function(k) {
    if (hasOwn.call(cfg, k)) {
      if (Array.isArray(cfg[k])) {
        if (!Array.isArray(options[k])) throw new Error("安全停止: " + k + " 必须是数组。");
        cfg[k] = deepClone(options[k]);
      } else {
        deepMerge(cfg[k], options[k]);
      }
    }
  });

  // ==================== 1. 基础输入与布尔开关校验 ====================
  if (hasOwn.call(config, "proxies") && config.proxies !== undefined && !Array.isArray(config.proxies)) {
    throw new Error("proxies 必须是数组。");
  }
  if (hasOwn.call(config, "proxy-providers") && config["proxy-providers"] !== undefined
    && (!config["proxy-providers"] || typeof config["proxy-providers"] !== "object" || Array.isArray(config["proxy-providers"]))) {
    throw new Error("proxy-providers 必须是对象。");
  }

  var ENABLE_TUN = assertBoolean(cfg.switches.enableTun, "switches.enableTun");
  var FORCE_RULE_MODE = assertBoolean(cfg.switches.forceRuleMode, "switches.forceRuleMode");
  var GLOBAL_ALL = assertBoolean(cfg.switches.globalAll, "switches.globalAll");
  var BLOCK_PUBLIC_IPV6 = assertBoolean(cfg.switches.blockPublicIpv6, "switches.blockPublicIpv6");
  var LOCK_PROVIDER_REFRESH = assertBoolean(cfg.switches.lockProviderRefresh, "switches.lockProviderRefresh");
  var ENABLE_HOMEPORT = assertBoolean(cfg.homeport.enable, "homeport.enable");
  var HOMEPORT_COVER_DOCKER = assertBoolean(cfg.homeport.coverDocker, "homeport.coverDocker");
  var DOCKER_HUB_VIA_PROXY = assertBoolean(cfg.docker.hubViaProxy, "docker.hubViaProxy");
  var INCLUDE_WSL_IN_DOCKER = assertBoolean(cfg.docker.includeWsl, "docker.includeWsl");
  var FORCE_IPV4_DEST = assertBoolean(cfg.switches.forceIpv4Destination, "switches.forceIpv4Destination");
  var ALLOW_LAN_ACCESS = assertBoolean(cfg.lan.allowAccess, "lan.allowAccess");
  var ENABLE_META_PROVIDER = assertBoolean(cfg.ruleProviders.enableMeta, "ruleProviders.enableMeta");

  var VALID_IP_VERSIONS = { "": true, dual: true, ipv4: true, ipv6: true, "ipv4-prefer": true, "ipv6-prefer": true };
  if (typeof cfg.switches.proxyIpVersion !== "string") {
    throw new Error("安全停止: switches.proxyIpVersion 必须是字符串。");
  }
  var PROXY_IP_VERSION = cfg.switches.proxyIpVersion.trim().toLowerCase();
  if (!VALID_IP_VERSIONS[PROXY_IP_VERSION]) {
    throw new Error("安全停止: switches.proxyIpVersion 仅支持 dual / ipv4 / ipv6 / ipv4-prefer / ipv6-prefer 或空字符串。");
  }

  var MAIN_GROUP = typeof cfg.groups.main === "string" ? cfg.groups.main.trim() : "";
  var HOMEPORT_EXIT = typeof cfg.groups.homeportExit === "string" ? cfg.groups.homeportExit.trim() : "";
  var DOCKER_GROUP = typeof cfg.groups.docker === "string" ? cfg.groups.docker.trim() : "";
  var BUILTIN_PROXY_NAMES = ["DIRECT", "REJECT", "REJECT-DROP", "PASS", "GLOBAL", "COMPATIBLE"];
  if (!MAIN_GROUP || !HOMEPORT_EXIT || !DOCKER_GROUP || MAIN_GROUP === HOMEPORT_EXIT || MAIN_GROUP === DOCKER_GROUP || HOMEPORT_EXIT === DOCKER_GROUP) {
    throw new Error("安全停止: groups.main 与 groups.homeportExit 必须是非空且互不相同的字符串。");
  }
  [MAIN_GROUP, HOMEPORT_EXIT, DOCKER_GROUP].forEach(function(name) {
    assertSafeRuleToken(name, "groups", true);
    if (name.indexOf("`") !== -1 || BUILTIN_PROXY_NAMES.indexOf(name) !== -1) {
      throw new Error("安全停止: groups 不能使用保留名称或 Provider 过滤分隔符。");
    }
  });
  var RESERVED_PROXY_NAMES = Object.create(null);
  [MAIN_GROUP, HOMEPORT_EXIT, DOCKER_GROUP].concat(BUILTIN_PROXY_NAMES)
    .forEach(function(name) { RESERVED_PROXY_NAMES[name] = true; });
  var accounts = accountPlan(cfg.multiAccount);
  accounts.forEach(function(account) {
    if (RESERVED_PROXY_NAMES[account.groupName]) throw new Error("安全停止: 多账号策略组名称冲突。");
    RESERVED_PROXY_NAMES[account.groupName] = true;
  });

  var sourceProxies = Array.isArray(config.proxies) ? config.proxies : [];
  var rawProviders = (config["proxy-providers"] && typeof config["proxy-providers"] === "object")
    ? config["proxy-providers"]
    : {};
  var rawProviderNames = Object.keys(rawProviders);
  if (rawProviderNames.length > cfg.limits.maxProviderCount
    || sourceProxies.length + rawProviderNames.length > cfg.limits.maxSourceEntryCount) {
    throw new Error("配置节点与 Provider 数量超过安全上限（最多 " + cfg.limits.maxSourceEntryCount
      + " 个条目，且 Provider 不超过 " + cfg.limits.maxProviderCount + " 个）。");
  }

  function isValidProviderConfig(provider) {
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) return false;
    if (typeof provider.type !== "string") return false;
    var type = provider.type.toLowerCase();
    if (type === "http") return typeof provider.url === "string" && !!provider.url.trim();
    if (type === "file") return typeof provider.path === "string" && !!provider.path.trim();
    if (type === "inline") return Array.isArray(provider.payload) || Array.isArray(provider.proxies);
    return false;
  }
  var baseProviderNames = rawProviderNames.filter(function(k) {
    return isValidProviderConfig(rawProviders[k]) && !/_ai$/.test(k);
  }).sort();
  var hasProviders = baseProviderNames.length > 0;

  // ==================== 2. 凭据、端口与 Homeport 参数 Fail-Closed 校验 ====================
  function isStrongPassword(pw) {
    if (typeof pw !== "string" || pw.length < 8) return false;
    if (/\s/.test(pw) || pw.indexOf(":") !== -1) return false;
    if (/CHANGE_ME|password|123456|admin|default/i.test(pw)) return false;
    return true;
  }

  var PROXY_USER = typeof cfg.lan.username === "string" ? cfg.lan.username.trim() : "";
  if (!PROXY_USER || /\s/.test(PROXY_USER) || PROXY_USER.indexOf(":") !== -1) {
    throw new Error("安全停止: lan.username 必须是 trim 后不含空格和冒号的非空字符串。");
  }
  var PROXY_PASS = cfg.lan.password;
  if (typeof PROXY_PASS !== "string") throw new Error("安全停止: lan.password 必须是字符串。");
  PROXY_PASS = PROXY_PASS.trim();
  var PASS_UNSET = (PROXY_PASS === "" || /^CHANGE_ME/i.test(PROXY_PASS));
  if (ALLOW_LAN_ACCESS && PASS_UNSET) {
    throw new Error("安全停止: 已开启局域网访问，但 lan.password 未配置或仍为占位符；请先设置随机强密码。");
  }
  if (ALLOW_LAN_ACCESS && !isStrongPassword(PROXY_PASS)) {
    throw new Error("安全停止: 开启局域网访问时，lan.password 必须是至少 8 位无空格无冒号的非弱密码。");
  }
  if (!PASS_UNSET && (/\s/.test(PROXY_PASS) || PROXY_PASS.indexOf(":") !== -1)) {
    throw new Error("安全停止: lan.password 不能包含空格或冒号。");
  }

  var DOCKER_PORT = normalizedPortForValidation(cfg.docker.port);
  if (DOCKER_PORT === null || DOCKER_PORT < 1 || DOCKER_PORT > 65535) {
    throw new Error("docker.port 必须是 1–65535 的有效端口。");
  }
  ["port", "socks-port", "redir-port", "tproxy-port", "mixed-port"].forEach(function(key) {
    if (normalizedPortForValidation(config[key]) === DOCKER_PORT) {
      throw new Error("端口 " + DOCKER_PORT + " 已被顶层 " + key + " 占用；请先调整 docker.port 或清理冲突配置。");
    }
  });
  var oldListeners = Array.isArray(config.listeners) ? config.listeners : [];
  var portConflict = oldListeners.some(function(l) {
    return l && typeof l === "object" && l.name !== "docker-in" && normalizedPortForValidation(l.port) === DOCKER_PORT;
  });
  if (portConflict) {
    throw new Error("端口 " + DOCKER_PORT + " 已被其他 listener 占用；请先调整 docker.port 或清理冲突配置。");
  }
  accounts.forEach(function(account) {
    if (account.port === DOCKER_PORT || account.listenerName === "docker-in") throw new Error("安全停止: 多账号与 Docker 入口冲突。");
    ["port", "socks-port", "redir-port", "tproxy-port", "mixed-port"].forEach(function(key) {
      if (normalizedPortForValidation(config[key]) === account.port) throw new Error("安全停止: 多账号端口与顶层入口冲突。");
    });
    if (oldListeners.some(function(listener) {
      return listener && (listener.name === account.listenerName || normalizedPortForValidation(listener.port) === account.port);
    })) throw new Error("安全停止: 多账号端口或名称与现有 listener 冲突。");
  });

  var homeType = "http";
  var homeServer = "";
  var homePort = null;
  var homeUser = "";
  var homePass = "";
  var homeUdp = false;
  var homeTls = false;
  var homeSni = "";
  var homeSkipCertVerify = false;
  var homeFingerprint = "";
  var homeIsIpLiteral = false;
  var homeRelayRaw = "";
  if (ENABLE_HOMEPORT) {
    var hp = cfg.homeport.proxy;
    if (!hp || typeof hp !== "object" || Array.isArray(hp)) {
      throw new Error("安全停止: homeport.enable 为 true 时，homeport.proxy 必须是对象。");
    }
    if (hp.url !== undefined && hp.url !== null && typeof hp.url !== "string") {
      throw new Error("安全停止: homeport.proxy.url 必须是字符串。");
    }
    var rawUrl = typeof hp.url === "string" ? hp.url.trim() : "";
    var parsedUrl = rawUrl ? parseProxyUrl(rawUrl) : null;

    var rawHomeType = parsedUrl
      ? parsedUrl.type
      : ((typeof hp.type === "string" && hp.type.trim()) ? hp.type.trim().toLowerCase() : "http");
    if (hp.tls !== undefined && typeof hp.tls !== "boolean") {
      throw new Error("安全停止: homeport.proxy.tls 必须是布尔值。");
    }
    if (rawHomeType === "http") {
      homeType = "http";
      homeTls = Boolean(hp.tls);
    } else if (rawHomeType === "https") {
      homeType = "http";
      homeTls = true;
    } else if (rawHomeType === "socks5" || rawHomeType === "socks5h") {
      homeType = "socks5";
      homeTls = Boolean(hp.tls);
    } else if (rawHomeType === "socks5s" || rawHomeType === "socks5+tls") {
      homeType = "socks5";
      homeTls = true;
    } else {
      throw new Error("安全停止: homeport.proxy.type 仅支持 \"http\"、\"https\"、\"socks5\"（含 socks5h / socks5s）。");
    }

    homeServer = parsedUrl
      ? parsedUrl.server.trim()
      : (typeof hp.server === "string" ? hp.server.trim() : "");
    if (!homeServer || isPlaceholder(homeServer) || /\s/.test(homeServer)) {
      throw new Error("安全停止: 已启用 Homeport，但 homeport.proxy.server 未填写或仍为占位符（暂不使用请将 homeport.enable 设为 false）。");
    }
    homePort = normalizedPortForValidation(parsedUrl ? parsedUrl.port : hp.port);
    if (homePort === null || homePort < 1 || homePort > 65535) {
      throw new Error("安全停止: homeport.proxy.port 必须是 1–65535 的有效端口。");
    }

    if (!parsedUrl) {
      if (hp.username !== undefined && hp.username !== null && typeof hp.username !== "string") {
        throw new Error("安全停止: homeport.proxy.username 必须是字符串。");
      }
      if (hp.password !== undefined && hp.password !== null && typeof hp.password !== "string") {
        throw new Error("安全停止: homeport.proxy.password 必须是字符串。");
      }
    }
    homeUser = parsedUrl ? parsedUrl.username.trim() : (typeof hp.username === "string" ? hp.username.trim() : "");
    homePass = parsedUrl ? parsedUrl.password.trim() : (typeof hp.password === "string" ? hp.password.trim() : "");
    if ((homeUser && isPlaceholder(homeUser)) || (homePass && isPlaceholder(homePass))) {
      throw new Error("安全停止: homeport.proxy.username 或 password 仍为占位符；若免密请同时留空 \"\"。");
    }

    if (homeType === "http" && homeTls && homeUser && /(^|\.)bringyour\.com$/i.test(homeServer)) {
      var tokenPrefix = homeUser.toLowerCase();
      if (homeServer.toLowerCase().indexOf(tokenPrefix + ".") !== 0) {
        homeServer = tokenPrefix + "." + homeServer;
      }
      homeUser = "";
      homePass = "";
    }

    if ((homeUser && !homePass) || (!homeUser && homePass)) {
      throw new Error("安全停止: homeport.proxy.username 与 password 必须同时填写或同时留空。");
    }
    if (hp.udp !== undefined && typeof hp.udp !== "boolean") {
      throw new Error("安全停止: homeport.proxy.udp 必须是布尔值。");
    }
    homeUdp = Boolean(hp.udp);

    if (hp.sni !== undefined && hp.sni !== null && typeof hp.sni !== "string") {
      throw new Error("安全停止: homeport.proxy.sni 必须是字符串。");
    }
    homeSni = typeof hp.sni === "string" ? hp.sni.trim() : "";
    if (homeSni && /\s/.test(homeSni)) {
      throw new Error("安全停止: homeport.proxy.sni 不能包含空白字符。");
    }
    var rawSkipCert = hasOwn.call(hp, "skipCertVerify") ? hp.skipCertVerify : hp["skip-cert-verify"];
    if (rawSkipCert !== undefined && typeof rawSkipCert !== "boolean") {
      throw new Error("安全停止: homeport.proxy.skipCertVerify 必须是布尔值。");
    }
    homeSkipCertVerify = Boolean(rawSkipCert);
    if (hp.fingerprint !== undefined && hp.fingerprint !== null && typeof hp.fingerprint !== "string") {
      throw new Error("安全停止: homeport.proxy.fingerprint 必须是字符串。");
    }
    homeFingerprint = typeof hp.fingerprint === "string" ? hp.fingerprint.trim() : "";
    homeIsIpLiteral = /^(\d{1,3}\.){3}\d{1,3}$/.test(homeServer) || homeServer.indexOf(":") !== -1;

    if (typeof cfg.homeport.relay !== "string") {
      throw new Error("安全停止: homeport.relay 必须是字符串。");
    }
    homeRelayRaw = cfg.homeport.relay.trim();
    if (GLOBAL_ALL && homeRelayRaw === "DIRECT") {
      throw new Error("安全停止: globalAll 模式下 homeport.relay 不能为 DIRECT。");
    }
    if (homeRelayRaw === HOMEPORT_EXIT) {
      throw new Error("安全停止: homeport.relay 不能指向住宅出口自身（会导致死循环）。");
    }
  }

  // ==================== 3. 节点清洗、分梯队排序（美西置顶）与单节点硬锁定 ====================
  var REGION_DENY = cfg.filters.regionDeny;
  var PROVIDER_REGION_DENY = cfg.filters.providerRegionDeny;
  var INFO_DENY = cfg.filters.infoDeny;
  var TAIWAN_MARK = cfg.filters.taiwanMark;
  var PRIORITY_TIERS = Array.isArray(cfg.filters.regionPriorityTiers) ? cfg.filters.regionPriorityTiers : [];

  function isDenied(name) {
    if (TAIWAN_MARK.test(name)) {
      var cleaned = name
        .replace(/(🇨🇳|中国|China)/gi, " ")
        .replace(/(?:^|[^a-zA-Z0-9])CN(?:$|[^a-zA-Z0-9])/gi, " ");
      return REGION_DENY.test(cleaned);
    }
    return REGION_DENY.test(name);
  }

  function getRegionTier(name) {
    for (var i = 0; i < PRIORITY_TIERS.length; i++) {
      if (PRIORITY_TIERS[i] instanceof RegExp && PRIORITY_TIERS[i].test(name)) {
        return i;
      }
    }
    return PRIORITY_TIERS.length;
  }

  function byName(a, b) {
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  }

  var seen = Object.create(null);
  var duplicateNames = Object.create(null);
  var unique = [];
  var BLOCKED_PROXY_TYPES = ["direct", "reject", "dns", "compatible"];

  function sanitizeProxy(proxy) {
    if (!proxy || typeof proxy.name !== "string" || !proxy.name.trim()) return null;
    var name = proxy.name.trim();
    if (name.length > cfg.limits.maxProxyNameLength || RESERVED_PROXY_NAMES[name]) return null;
    var proxyType = typeof proxy.type === "string" ? proxy.type.toLowerCase() : "";
    if (BLOCKED_PROXY_TYPES.indexOf(proxyType) !== -1 || isDenied(name) || INFO_DENY.test(name)) return null;
    var cleanProxy = Object.assign({}, proxy, { name: name });
    delete cleanProxy["dialer-proxy"];
    delete cleanProxy["interface-name"];
    delete cleanProxy["routing-mark"];
    if (PROXY_IP_VERSION) {
      cleanProxy["ip-version"] = PROXY_IP_VERSION;
    }
    return cleanProxy;
  }

  sourceProxies.forEach(function(proxy) {
    var cleanProxy = sanitizeProxy(proxy);
    if (!cleanProxy) return;
    if (seen[cleanProxy.name]) {
      duplicateNames[cleanProxy.name] = true;
      return;
    }
    seen[cleanProxy.name] = true;
    unique.push(cleanProxy);
  });

  var validProxies = unique.slice().sort(function(a, b) {
    var ta = getRegionTier(a.name);
    var tb = getRegionTier(b.name);
    if (ta !== tb) return ta - tb;
    return byName(a, b);
  });

  var pinName = typeof cfg.pinning.proxyName === "string" ? cfg.pinning.proxyName.trim() : "";
  var pinRegexStr = typeof cfg.pinning.proxyRegex === "string" ? cfg.pinning.proxyRegex.trim() : "";
  var pinActive = !!(pinName || pinRegexStr);
  var pinFailReason = null;
  var pinnedProviderOnly = false;

  if (pinActive) {
    var matched = [];
    if (pinName) {
      if (duplicateNames[pinName]) {
        pinFailReason = "订阅中存在重名锁定节点 " + pinName;
      } else {
        matched = validProxies.filter(function(p) { return p.name === pinName; });
      }
    } else {
      var pinRegex = null;
      try {
        pinRegex = new RegExp(pinRegexStr, "i");
      } catch (e) {
        pinFailReason = "pinning.proxyRegex 正则语法非法";
      }
      if (pinRegex) {
        matched = validProxies.filter(function(p) { return pinRegex.test(p.name); });
        if (matched.length === 1 && duplicateNames[matched[0].name]) {
          pinFailReason = "正则命中的节点在订阅中存在重名冲突";
        }
      }
    }

    if (!pinFailReason) {
      if (matched.length > 1) {
        pinFailReason = "锁定条件匹配到 " + matched.length + " 个节点，必须唯一匹配 1 个";
      } else if (matched.length === 1) {
        validProxies = [matched[0]];
      } else if (hasProviders && pinName && !isDenied(pinName) && !INFO_DENY.test(pinName)) {
        validProxies = [];
        pinnedProviderOnly = true;
      } else {
        pinFailReason = "未找到合规的锁定目标节点（或命中禁区）";
      }
    }
  }

  if (pinFailReason) {
    throw new Error("安全停止（单出口熔断）: " + pinFailReason);
  }

  if (rawProviderNames.length > 0) {
    if (pinActive && !pinnedProviderOnly) {
      delete config["proxy-providers"];
    } else {
      var PROVIDER_REFRESH_SEC = (function(v) {
        if (typeof v === "number" && isFinite(v) && v >= 60 && v <= 2592000 && v % 1 === 0) return v;
        throw new Error("安全停止: switches.providerRefreshIntervalSec 必须是 60–2592000 之间的整数秒。");
      })(cfg.switches.providerRefreshIntervalSec);
      var nextProviders = {};
      baseProviderNames.forEach(function(pName) {
        var pConf = rawProviders[pName];
        if (!pConf || typeof pConf !== "object") return;
        var clonedProvider = Object.assign({}, pConf, { "health-check": { enable: false } });
        if (pConf["exclude-type"] !== undefined && typeof pConf["exclude-type"] !== "string") {
          throw new Error("安全停止: Provider exclude-type 必须是字符串。");
        }
        if (pConf["exclude-filter"] !== undefined && typeof pConf["exclude-filter"] !== "string") {
          throw new Error("安全停止: Provider exclude-filter 必须是字符串。");
        }
        clonedProvider["exclude-type"] = uniqueList(
          (pConf["exclude-type"] || "").split("|").concat(BLOCKED_PROXY_TYPES), true
        ).join("|");
        var reservedNameFilter = "^(" + Object.keys(RESERVED_PROXY_NAMES).map(escapeRegex).join("|") + ")$";
        clonedProvider["exclude-filter"] = pConf["exclude-filter"]
          ? pConf["exclude-filter"] + "`" + reservedNameFilter : reservedNameFilter;
        var providerPayload = Array.isArray(pConf.payload) ? pConf.payload : pConf.proxies;
        if (Array.isArray(providerPayload)) {
          var payloadNames = Object.create(null);
          clonedProvider.payload = providerPayload.map(sanitizeProxy).filter(function(proxy) {
            if (!proxy || payloadNames[proxy.name]) return false;
            payloadNames[proxy.name] = true;
            return true;
          });
        }
        delete clonedProvider.proxies;
        if (clonedProvider.type.toLowerCase() === "inline" && (!clonedProvider.payload || clonedProvider.payload.length === 0)) {
          throw new Error("安全停止: inline Provider 没有安全可用的节点。");
        }
        if (PROXY_IP_VERSION) {
          var existingOverride = (clonedProvider.override && typeof clonedProvider.override === "object" && !Array.isArray(clonedProvider.override))
            ? clonedProvider.override
            : {};
          clonedProvider.override = Object.assign({}, existingOverride, {
            "ip-version": PROXY_IP_VERSION
          });
        }
        if (LOCK_PROVIDER_REFRESH && clonedProvider.type && clonedProvider.type.toLowerCase() === "http") {
          clonedProvider.interval = PROVIDER_REFRESH_SEC;
        }
        nextProviders[pName] = clonedProvider;
      });
      config["proxy-providers"] = nextProviders;
    }
  }

  var allNames = validProxies.map(function(p) { return p.name; });
  var useProviders = hasProviders && (!pinActive || pinnedProviderOnly);

  var homeportActive = ENABLE_HOMEPORT;
  var homeportNoUdp = homeportActive && (homeType === "http" || !homeUdp);
  var homeportTarget = homeportActive ? HOMEPORT_EXIT : MAIN_GROUP;
  var relayTarget = MAIN_GROUP;
  if (homeportActive) {
    relayTarget = homeRelayRaw || MAIN_GROUP;
    if (relayTarget !== MAIN_GROUP && relayTarget !== "DIRECT" && allNames.indexOf(relayTarget) === -1) {
      throw new Error("安全停止: homeport.relay 指定的跳板不存在或已被过滤: " + relayTarget);
    }
    var homeProxy = {
      name: HOMEPORT_EXIT,
      type: homeType,
      server: homeServer,
      port: homePort
    };
    if (PROXY_IP_VERSION) {
      homeProxy["ip-version"] = PROXY_IP_VERSION;
    }
    if (homeUser) {
      homeProxy.username = homeUser;
      homeProxy.password = homePass;
    }
    if (homeType === "socks5") {
      homeProxy.udp = homeUdp;
    }
    if (homeTls) {
      homeProxy.tls = true;
      if (homeSni) {
        homeProxy.sni = homeSni;
      } else if (!homeIsIpLiteral) {
        homeProxy.sni = homeServer;
      }
      if (homeSkipCertVerify) homeProxy["skip-cert-verify"] = true;
      if (homeFingerprint) homeProxy.fingerprint = homeFingerprint;
    }
    if (relayTarget !== "DIRECT") {
      homeProxy["dialer-proxy"] = relayTarget;
    }
    config.proxies = validProxies.concat([homeProxy]);
  } else {
    config.proxies = validProxies;
  }

  var highPriorityDomains = uniqueList(cfg.routing.homeport.domains, true);
  var highPriorityKeywords = uniqueList(cfg.routing.homeport.keywords, true);
  var highPriorityIpCidrs = uniqueList(cfg.routing.homeport.ipCidrs, false);
  var highPriorityIpAsns = uniqueList(cfg.routing.homeport.ipAsns, false);
  var highPriorityDomainSet = Object.create(null);
  highPriorityDomains.forEach(function(d) { highPriorityDomainSet[d] = true; });

  var proxyDomains = uniqueList(cfg.routing.proxy.domains, true).filter(function(d) {
    return !isCoveredBySuffix(d, highPriorityDomainSet);
  });

  // ==================== 4. 全局安全、监听器与 TUN 配置 ====================
  config.ipv6 = false;
  if (FORCE_RULE_MODE) config.mode = "rule";
  var LAN_READY = ALLOW_LAN_ACCESS && !PASS_UNSET && isStrongPassword(PROXY_PASS);
  config["allow-lan"] = LAN_READY;
  config["bind-address"] = LAN_READY ? "0.0.0.0" : "127.0.0.1";
  config["lan-allowed-ips"] = LAN_READY ? cfg.lan.allowedIps : cfg.lan.localOnlyIps;
  if (PASS_UNSET) { delete config["authentication"]; }
  else { config["authentication"] = [PROXY_USER + ":" + PROXY_PASS]; }
  config["skip-auth-prefixes"] = cfg.lan.skipAuthPrefixes;
  config["find-process-mode"] = "strict";
  config["keep-alive-idle"] = cfg.network.keepAlive.idle;
  config["keep-alive-interval"] = cfg.network.keepAlive.interval;
  config["disable-keep-alive"] = false;
  config["tcp-concurrent"] = false;
  config["unified-delay"] = true;
  config.profile = Object.assign({}, config.profile || {}, {
    "store-selected": true,
    "store-fake-ip": true
  });

  var existingListeners = oldListeners.filter(function(l) {
    return l && typeof l === "object" && l.name !== "docker-in";
  }).map(function(l) {
    var safeListener = Object.assign({}, l);
    safeListener.listen = "127.0.0.1";
    delete safeListener.users;
    delete safeListener.proxy;
    delete safeListener.rule;
    return safeListener;
  });
  var dockerRegionAllow = /(Japan|日本|东京|大阪|🇯🇵|(?:^|[^a-zA-Z])JP(?:$|[^a-zA-Z])|Singapore|新加坡|狮城|🇸🇬|(?:^|[^a-zA-Z])SG(?:$|[^a-zA-Z])|Canada|加拿大|🇨🇦|(?:^|[^a-zA-Z])CA(?:$|[^a-zA-Z])|South\s*Korea|韩国|首尔|🇰🇷|(?:^|[^a-zA-Z])KR(?:$|[^a-zA-Z]))/i;
  var dockerRegionDeny = new RegExp(REGION_DENY.source + "|" + TAIWAN_MARK.source + "|United\\s*States|美国|🇺🇸|Great\\s*Britain|United\\s*Kingdom|英国|🇬🇧", "i");

  // 不设置 proxy 字段，确保 7895 端口流量完整经过 rules 引擎
  var dockerListener = {
    name: "docker-in",
    type: "mixed",
    port: DOCKER_PORT,
    udp: true,
    listen: LAN_READY ? "0.0.0.0" : "127.0.0.1"
  };
  if (!PASS_UNSET) {
    dockerListener.users = [{ username: PROXY_USER, password: PROXY_PASS }];
  }
  config.listeners = existingListeners.concat([dockerListener]);
  accounts.forEach(function(account) {
    var listener = { name: account.listenerName, type: account.type, listen: "127.0.0.1", port: account.port };
    if (account.type === "mixed") listener.udp = true;
    config.listeners.push(listener);
  });

  config.tun = Object.assign({}, config.tun || {}, {
    enable: ENABLE_TUN,
    stack: cfg.network.tun.stack,
    "dns-hijack": cfg.network.tun.dnsHijack,
    "auto-route": true,
    "auto-detect-interface": true,
    "strict-route": true,
    mtu: cfg.network.tun.mtu,
    "udp-timeout": cfg.network.tun.udpTimeout
  });
  if (BLOCK_PUBLIC_IPV6) {
    config.tun["inet4-address"] = config.tun["inet4-address"] || ["172.19.0.1/30"];
    delete config.tun.inet4Address;
    delete config.tun.inet6Address;
    config.tun["inet6-address"] = [];
  }

  // ==================== 5. 策略组 ====================
  var providerDenyFilter = "(?i)(" + PROVIDER_REGION_DENY.source + "|" + INFO_DENY.source + ")";
  var mainGroupObj;
  if (allNames.length > 0) {
    mainGroupObj = {
      name: MAIN_GROUP,
      type: "select",
      proxies: allNames.concat(["REJECT"]),
      "empty-fallback": "REJECT"
    };
    if (useProviders) {
      mainGroupObj.use = baseProviderNames;
      mainGroupObj["exclude-filter"] = providerDenyFilter;
    }
    config["proxy-groups"] = [mainGroupObj];
  } else if (useProviders) {
    mainGroupObj = {
      name: MAIN_GROUP,
      type: "select",
      use: baseProviderNames,
      "exclude-filter": providerDenyFilter,
      "empty-fallback": "REJECT"
    };
    if (pinnedProviderOnly) {
      mainGroupObj.filter = "^" + escapeRegex(pinName) + "$";
    }
    config["proxy-groups"] = [mainGroupObj];
  } else {
    config["proxy-groups"] = [{ name: MAIN_GROUP, type: "select", proxies: ["REJECT"], "empty-fallback": "REJECT" }];
  }

  var dockerNames = allNames.filter(function(name) {
    return dockerRegionAllow.test(name) && !dockerRegionDeny.test(name);
  });
  var dockerGroup = {
    name: DOCKER_GROUP,
    type: "select",
    proxies: dockerNames.concat(["REJECT"]),
    "empty-fallback": "REJECT"
  };
  if (useProviders) {
    dockerGroup.use = baseProviderNames;
    dockerGroup.filter = pinnedProviderOnly ? "^" + escapeRegex(pinName) + "$" : "(?i)" + dockerRegionAllow.source;
    dockerGroup["exclude-filter"] = "(?i)(" + dockerRegionDeny.source + "|" + INFO_DENY.source + ")";
    if (pinnedProviderOnly && (!dockerRegionAllow.test(pinName) || dockerRegionDeny.test(pinName))) {
      delete dockerGroup.use;
    }
  }
  if (!homeportActive) {
    dockerGroup.proxies = [MAIN_GROUP];
    delete dockerGroup.use;
    delete dockerGroup.filter;
    delete dockerGroup["exclude-filter"];
  }
  config["proxy-groups"].push(dockerGroup);
  accounts.forEach(function(account, index) {
    var head = cfg.multiAccount.inheritNext
      ? (index + 1 < accounts.length ? [accounts[index + 1].groupName, MAIN_GROUP] : [MAIN_GROUP]) : [];
    var group = { name: account.groupName, type: "select", "empty-fallback": "REJECT" };
    if (allNames.length || !useProviders) group.proxies = head.concat(allNames, ["REJECT"]);
    else if (head.length) group.proxies = head;
    if (useProviders) {
      group.use = baseProviderNames;
      group["exclude-filter"] = providerDenyFilter;
      if (pinnedProviderOnly) group.filter = "^" + escapeRegex(pinName) + "$";
    }
    config["proxy-groups"].push(group);
  });

  // ==================== 6. DNS、Sniffer 与可选 Rule Provider ====================
  var dnsPolicy = { "geosite:geolocation-!cn": cfg.dns.globalDoh };
  uniqueList(cfg.dns.privatePolicyKeys, false).forEach(function(k) { dnsPolicy[k] = ["system"]; });
  if (!GLOBAL_ALL) {
    uniqueList(cfg.dns.cnPolicyKeys, false).forEach(function(k) { dnsPolicy[k] = cfg.dns.cnDoh; });
  }
  highPriorityDomains.concat(proxyDomains).forEach(function(d) {
    dnsPolicy["+." + d] = cfg.dns.globalDoh;
  });

  var fakeIpFilter = uniqueList(cfg.dns.fakeIpFilter, false);
  uniqueList(cfg.routing.stun.domains, true).forEach(function(d) {
    if (fakeIpFilter.indexOf(d) === -1) fakeIpFilter.push(d);
  });
  if (FORCE_IPV4_DEST) {
    highPriorityDomains.concat(proxyDomains).forEach(function(d) {
      var pattern = "+." + d;
      if (fakeIpFilter.indexOf(pattern) === -1) fakeIpFilter.push(pattern);
    });
  }
  if (homeportActive && !homeIsIpLiteral && fakeIpFilter.indexOf(homeServer) === -1) {
    fakeIpFilter.push(homeServer);
  }

  config.dns = {
    enable: true,
    ipv6: false,
    "prefer-h3": false,
    "use-hosts": true,
    "use-system-hosts": false,
    "enhanced-mode": "fake-ip",
    "fake-ip-range": cfg.dns.fakeIpRange,
    "fake-ip-filter": fakeIpFilter,
    "respect-rules": true,
    "default-nameserver": cfg.dns.defaultNameserver,
    "proxy-server-nameserver": cfg.dns.cnDoh,
    "direct-nameserver": cfg.dns.cnDoh,
    "direct-nameserver-follow-policy": false,
    nameserver: cfg.dns.globalDoh,
    "nameserver-policy": dnsPolicy
  };

  config.sniffer = {
    enable: true,
    "force-dns-mapping": true,
    "parse-pure-ip": true,
    "override-destination": false,
    sniff: {
      HTTP: { ports: cfg.sniffer.httpPorts, "override-destination": true },
      TLS: { ports: cfg.sniffer.tlsPorts },
      QUIC: { ports: cfg.sniffer.quicPorts }
    }
  };

  if (ENABLE_META_PROVIDER) {
    config["rule-providers"] = Object.assign({}, config["rule-providers"] || {}, {
      meta: cfg.ruleProviders.meta
    });
  }

  // ==================== 7. 配置驱动路由规则编译 ====================
  var baseHeadRules = [].concat(
    buildRules("IP-CIDR", uniqueList(cfg.network.privateIpv4Cidrs, false), "DIRECT", "no-resolve"),
    buildRules("IP-CIDR6", uniqueList(cfg.network.privateIpv6Cidrs, false), "DIRECT", "no-resolve"),
    ["GEOSITE,private,DIRECT", "GEOIP,private,DIRECT,no-resolve"],
    buildRules("DOMAIN-SUFFIX", uniqueList(cfg.routing.direct.privateSuffixes, true), "DIRECT"),
    GLOBAL_ALL ? [] : ["AND,((NETWORK,TCP),(DST-PORT,853),(IP-CIDR," + cfg.dns.bootstrapDotIp + ")),DIRECT"],
    [
      "AND,((NETWORK,TCP),(DST-PORT,853)),REJECT",
      "AND,((NETWORK,UDP),(DST-PORT,853)),REJECT"
    ]
  );

  // 严格防环路：无论上游住宅代理是域名还是 IPv4/IPv6，均在传输门控与进程规则之前放行至 relayTarget
  var homeServerBypassRules = [];
  if (homeportActive) {
    if (homeIsIpLiteral) {
      var isV6Home = homeServer.indexOf(":") !== -1;
      var homeCidr = homeServer.indexOf("/") !== -1 ? homeServer : (homeServer + (isV6Home ? "/128" : "/32"));
      homeServerBypassRules.push((isV6Home ? "IP-CIDR6," : "IP-CIDR,") + homeCidr + "," + relayTarget + ",no-resolve");
    } else {
      homeServerBypassRules.push("DOMAIN," + homeServer.toLowerCase() + "," + relayTarget);
    }
  }

  // 传输层防泄漏门控（对本机、自定义进程与 Docker 统一生效）
  var ipv6RejectRules = BLOCK_PUBLIC_IPV6
    ? ["IP-CIDR6,::/0,REJECT,no-resolve"]
    : (homeportActive
      ? buildRules("IP-CIDR6", uniqueList(cfg.routing.homeport.ipv6RejectCidrs, false), "REJECT", "no-resolve")
      : []);

  var overseasQuicRejectRules = GLOBAL_ALL
    ? ["AND,((NETWORK,UDP),(DST-PORT,443)),REJECT"]
    : ["AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((GEOSITE,cn))),(NOT,((GEOIP,cn,no-resolve)))),REJECT"];

  var allStunDomains = uniqueList(cfg.routing.stun.domains, true);
  var cnStunDomains = GLOBAL_ALL
    ? []
    : uniqueList(cfg.routing.stun.cnDomains || ["stun.qq.com", "stun.miwifi.com"], true);
  var cnStunSet = Object.create(null);
  cnStunDomains.forEach(function(d) { cnStunSet[d] = true; });
  var rejectStunDomains = allStunDomains.filter(function(d) { return !cnStunSet[d]; });

  var stunUdpRejectRules = [].concat(
    buildRules("DOMAIN-SUFFIX", cnStunDomains, "DIRECT"),
    rejectStunDomains.map(function(d) { return "AND,((NETWORK,UDP),(DOMAIN-SUFFIX," + d + ")),REJECT"; }),
    ["AND,((NETWORK,UDP),(DOMAIN-REGEX," + cfg.routing.stun.regex + ")),REJECT"],
    uniqueList(cfg.routing.stun.ports, false).map(function(portSpec) {
      return GLOBAL_ALL
        ? ("AND,((NETWORK,UDP),(DST-PORT," + portSpec + ")),REJECT")
        : ("AND,((NETWORK,UDP),(DST-PORT," + portSpec + "),(NOT,((GEOIP,cn,no-resolve)))),REJECT");
    })
  );

  var stunTcpProxyRules = [].concat(
    uniqueList(cfg.routing.stun.ports, false).map(function(portSpec) {
      return "AND,((NETWORK,TCP),(DST-PORT," + portSpec + "))," + MAIN_GROUP;
    }),
    buildRules("DOMAIN-SUFFIX", rejectStunDomains, MAIN_GROUP),
    ["DOMAIN-REGEX," + cfg.routing.stun.regex + "," + MAIN_GROUP]
  );

  // 住宅模式无 UDP 时前置拦截高优清单全部 UDP（含域名/关键词/IP-CIDR/IP-ASN），杜绝 UDP 黑洞
  var highPriorityUdpRejectRules = homeportNoUdp
    ? [].concat(
        highPriorityDomains.map(function(d) { return "AND,((NETWORK,UDP),(DOMAIN-SUFFIX," + d + ")),REJECT"; }),
        highPriorityKeywords.map(function(k) { return "AND,((NETWORK,UDP),(DOMAIN-KEYWORD," + k + ")),REJECT"; }),
        uniqueList(cfg.routing.homeport.processes, false).map(function(p) {
          assertSafeRuleToken(p, "routing.homeport.processes", true);
          return "AND,((NETWORK,UDP),(PROCESS-NAME," + p + ")),REJECT";
        }),
        highPriorityIpCidrs.map(function(c) { return "AND,((NETWORK,UDP),(IP-CIDR," + c + ",no-resolve)),REJECT"; }),
        highPriorityIpAsns.map(function(a) { return "AND,((NETWORK,UDP),(IP-ASN," + a + ",no-resolve)),REJECT"; })
      )
    : highPriorityDomains.map(function(d) { return "AND,((NETWORK,UDP),(DST-PORT,443),(DOMAIN-SUFFIX," + d + ")),REJECT"; });

  // ProxyBridge 风格声明式进程规则
  var allowedPolicyTargets = Object.create(null);
  [MAIN_GROUP, homeportTarget, DOCKER_GROUP, "DIRECT", "REJECT", "REJECT-DROP"].forEach(function(t) {
    allowedPolicyTargets[t] = true;
  });
  allNames.forEach(function(n) { allowedPolicyTargets[n] = true; });
  accounts.forEach(function(account) { allowedPolicyTargets[account.groupName] = true; });
  if (homeportActive) allowedPolicyTargets[HOMEPORT_EXIT] = true;

  var processPolicyRules = compileProcessPolicies(cfg.processPolicies, {
    actionMap: {
      MAIN: MAIN_GROUP,
      HOMEPORT: homeportTarget,
      DOCKER: DOCKER_GROUP,
      DIRECT: "DIRECT",
      REJECT: "REJECT",
      "REJECT-DROP": "REJECT-DROP"
    },
    allowedTargets: allowedPolicyTargets,
    allowDirect: !GLOBAL_ALL,
    blockHomeportUdp: homeportNoUdp,
    homeportExit: HOMEPORT_EXIT
  });

  // Docker 路由区
  var dockerProcesses = uniqueList(
    INCLUDE_WSL_IN_DOCKER ? cfg.docker.processes.concat(cfg.docker.wslProcesses) : cfg.docker.processes,
    false
  );
  var dockerProcRegex = dockerProcesses.length > 0
    ? "(?i)^(" + dockerProcesses.map(escapeRegex).join("|") + ")$"
    : "";
  var dockerMatcher = dockerProcRegex
    ? "OR,((IN-PORT," + DOCKER_PORT + "),(PROCESS-NAME-REGEX," + dockerProcRegex + "))"
    : "IN-PORT," + DOCKER_PORT;

  // 仅当非全局代理且 hubViaProxy=false 时，放行 Docker 流量直连 Docker Hub（不影响宿主机浏览器）
  var dockerHubDirectRules = (!GLOBAL_ALL && !DOCKER_HUB_VIA_PROXY)
    ? uniqueList(cfg.docker.hubDomains, true).map(function(d) {
        return "AND,((" + dockerMatcher + "),(DOMAIN-SUFFIX," + d + ")),DIRECT";
      })
    : [];

  var dockerCoverRules = [];
  if (HOMEPORT_COVER_DOCKER) {
    highPriorityDomains.forEach(function(d) {
      dockerCoverRules.push("AND,((" + dockerMatcher + "),(DOMAIN-SUFFIX," + d + "))," + homeportTarget);
    });
    highPriorityKeywords.forEach(function(k) {
      dockerCoverRules.push("AND,((" + dockerMatcher + "),(DOMAIN-KEYWORD," + k + "))," + homeportTarget);
    });
    highPriorityIpCidrs.forEach(function(c) {
      dockerCoverRules.push("AND,((" + dockerMatcher + "),(IP-CIDR," + c + ",no-resolve))," + homeportTarget);
    });
    highPriorityIpAsns.forEach(function(a) {
      dockerCoverRules.push("AND,((" + dockerMatcher + "),(IP-ASN," + a + ",no-resolve))," + homeportTarget);
    });
  }

  var dockerBlockRules = [].concat(
    ["IN-PORT," + DOCKER_PORT + "," + DOCKER_GROUP],
    buildRules("PROCESS-NAME", dockerProcesses, DOCKER_GROUP)
  );

  // 通用业务与兜底规则区
  var highPriorityRules = [].concat(
    buildRules("DOMAIN-SUFFIX", highPriorityDomains, homeportTarget),
    buildRules("DOMAIN-KEYWORD", highPriorityKeywords, homeportTarget),
    buildRules("IP-CIDR", highPriorityIpCidrs, homeportTarget, "no-resolve"),
    buildRules("IP-ASN", highPriorityIpAsns, homeportTarget, "no-resolve"),
    uniqueList(cfg.routing.homeport.processes, false).map(function(p) {
      assertSafeRuleToken(p, "routing.homeport.processes", true);
      return (homeportNoUdp ? "AND,((NETWORK,TCP),(PROCESS-NAME," + p + "))" : "PROCESS-NAME," + p) + "," + homeportTarget;
    })
  );

  var explicitProxyRules = buildRules("DOMAIN-SUFFIX", proxyDomains, MAIN_GROUP);

  var domesticDirectRules = [].concat(
    buildRules("PROCESS-NAME", uniqueList(cfg.routing.direct.cnProcesses, false), "DIRECT"),
    buildRules("GEOSITE", uniqueList(cfg.routing.direct.cnGeosites, true), "DIRECT"),
    buildRules("DOMAIN-SUFFIX", uniqueList(cfg.routing.direct.cnSuffixes, true), "DIRECT"),
    buildRules("DOMAIN-SUFFIX", uniqueList(cfg.routing.direct.domains, true), "DIRECT"),
    ["GEOIP,CN,DIRECT,no-resolve"]
  );

  var remainingUdpProxyRule = "NETWORK,UDP," + MAIN_GROUP;
  var dnsResolverRules = [].concat(
    buildRules("DOMAIN-SUFFIX", uniqueList(cfg.routing.proxy.dnsResolvers, true), MAIN_GROUP),
    buildRules("IP-CIDR", uniqueList(cfg.routing.proxy.dnsResolverIps, false), MAIN_GROUP, "no-resolve")
  );

  var tailCommonRules = [].concat(
    (config["rule-providers"] && config["rule-providers"].meta) ? ["RULE-SET,meta," + MAIN_GROUP] : [],
    GLOBAL_ALL ? [] : ["GEOSITE,geolocation-!cn," + MAIN_GROUP],
    ["MATCH," + MAIN_GROUP]
  );

  // 规则管线优先级：
  // 私网与DoT → 上游防环路 → 传输层防泄漏(IPv6/QUIC/STUN-UDP/无UDP高优) → 声明式进程策略 → Docker(Hub直连/高优覆盖/兜底) → 高优海外 → STUN-TCP → 显式海外 → 国内直连 → 其余UDP → 海外DoH → 全量兜底
  config.rules = [].concat(
    baseHeadRules,
    homeServerBypassRules,
    ipv6RejectRules,
    overseasQuicRejectRules,
    stunUdpRejectRules,
    highPriorityUdpRejectRules,
    processPolicyRules,
    accounts.map(function(account) { return "IN-PORT," + account.port + "," + account.groupName; }),
    dockerHubDirectRules,
    dockerCoverRules,
    dockerBlockRules,
    highPriorityRules,
    stunTcpProxyRules,
    explicitProxyRules,
    GLOBAL_ALL ? [] : domesticDirectRules,
    [remainingUdpProxyRule],
    dnsResolverRules,
    tailCommonRules
  );

  return config;
}

function main(config, options) {
  if (config === null || config === undefined) return config;

  function cloneValue(value) {
    if (value === null || typeof value !== "object" || value instanceof RegExp) return value;
    if (Array.isArray(value)) return value.map(cloneValue);
    var cloned = {};
    Object.keys(value).forEach(function(key) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new Error("安全停止: 配置包含保留字段。");
      }
      cloned[key] = cloneValue(value[key]);
    });
    return cloned;
  }

  function ownValue(object, key, fallback) {
    return object && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : fallback;
  }

  var failMode = USER_CONFIG.switches.failClosedMode;
  var requestedTun = USER_CONFIG.switches.enableTun;
  var dockerPort = USER_CONFIG.docker.port;
  var fallbackAccounts = [];

  try {
    var optionSource = options && typeof options === "object" && !Array.isArray(options) ? options : {};
    var optionSwitches = ownValue(optionSource, "switches", null);
    var optionDocker = ownValue(optionSource, "docker", null);
    failMode = ownValue(optionSwitches, "failClosedMode", ownValue(optionSource, "FAIL_CLOSED_MODE", failMode));
    requestedTun = ownValue(optionSwitches, "enableTun", ownValue(optionSource, "ENABLE_TUN", requestedTun));
    dockerPort = ownValue(optionDocker, "port", ownValue(optionSource, "DOCKER_PORT", dockerPort));
    var accountSettings = cloneValue(USER_CONFIG.multiAccount);
    var accountPatch = ownValue(optionSource, "multiAccount", null);
    if (accountPatch && typeof accountPatch === "object" && !Array.isArray(accountPatch)) {
      Object.keys(accountPatch).forEach(function(key) { accountSettings[key] = accountPatch[key]; });
    }
    fallbackAccounts = accountPlan(accountSettings);
    if (failMode !== "lockdown" && failMode !== "throw") {
      throw new Error("安全停止: switches.failClosedMode 仅支持 lockdown / throw。");
    }
    return buildConfig(cloneValue(config), cloneValue(optionSource));
  } catch (error) {
    if (failMode === "throw") throw error;
    var blocked = {
      mode: "rule",
      ipv6: false,
      "allow-lan": false,
      "bind-address": "127.0.0.1",
      "lan-allowed-ips": ["127.0.0.0/8", "::1/128"],
      "proxy-groups": [{ name: "⛔ 配置校验失败", type: "select", proxies: ["REJECT"] }],
      proxies: [],
      listeners: [],
      rules: ["MATCH,REJECT"],
      dns: {
        enable: true,
        ipv6: false,
        "respect-rules": true,
        "default-nameserver": ["https://1.1.1.1/dns-query#REJECT"],
        "proxy-server-nameserver": ["https://1.1.1.1/dns-query#REJECT"],
        nameserver: ["https://1.1.1.1/dns-query#REJECT"]
      },
      tun: {
        enable: requestedTun !== false,
        stack: "mixed",
        "auto-route": true,
        "auto-detect-interface": true,
        "strict-route": true,
        "dns-hijack": ["any:53", "tcp://any:53"]
      }
    };
    var occupiedPorts = Object.create(null);
    ["port", "socks-port", "mixed-port"].forEach(function(key) {
      var port = config && config[key];
      if (typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535 && !occupiedPorts[port]) {
        blocked[key] = port;
        occupiedPorts[port] = true;
      }
    });
    if (typeof dockerPort !== "number" || !Number.isInteger(dockerPort) || dockerPort < 1 || dockerPort > 65535) dockerPort = 7895;
    if (!occupiedPorts[dockerPort]) {
      blocked.listeners.push({ name: "docker-in", type: "mixed", listen: "127.0.0.1", port: dockerPort, udp: true });
      occupiedPorts[dockerPort] = true;
    }
    fallbackAccounts.forEach(function(account) {
      if (occupiedPorts[account.port]) return;
      var listener = { name: account.listenerName, type: account.type, listen: "127.0.0.1", port: account.port };
      if (account.type === "mixed") listener.udp = true;
      blocked.listeners.push(listener);
      occupiedPorts[account.port] = true;
    });
    return blocked;
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = main;
}
