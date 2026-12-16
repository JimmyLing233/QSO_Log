# 安全说明

> 返回 [README](README.md) · 使用手册见 [docs/GUIDE.md](docs/GUIDE.md)

## 报告安全问题

发现安全漏洞时，请**不要**直接发公开 Issue。请在仓库的 **Security → Report a vulnerability** 里私下提交（GitHub 私密漏洞报告），写明受影响的版本、复现步骤和可能的影响。确认后会尽快修复，并在 [CHANGELOG](CHANGELOG.md) 里注明。

## 部署建议与内置保护

建议**只在内网或 VPN 中使用**，不要把端口直接映射到公网。需要在外面访问时，建议用 Tailscale、WireGuard 等 VPN；确实要放到公网上时，务必用反向代理加 HTTPS，并设置足够强的密码。

已经内置的保护：

- 密码用 PBKDF2-SHA256 加盐哈希存储；登录凭证是随机令牌，以 HttpOnly、SameSite=Strict 的 Cookie 保存，有效期 90 天，每次使用自动续期。
- 通行密钥（WebAuthn）只保存公钥，登录时校验来源、挑战值、签名和计数器，并要求验证本人（指纹、面容或设备 PIN），只“碰一下”的安全密钥不能登录；挑战值一次性、5 分钟有效，每个来源最多同时持有 20 个，刷接口挤不掉别人正在进行的登录。
- 同一来源 10 分钟内密码错误 5 次，锁定 10 分钟；所有来源合计 10 分钟内错误超过 30 次（有人在多处同时猜）时，此后每个来源只要错一次就锁定 10 分钟。没有错过的来源用正确密码照样能登录，攻击者无法借此把主人锁在外面。修改密码时验证原密码也按同样规则限流。
- 首次设置密码：从内网、本机直接打开时照常设置；经过反向代理（而且看不出真实来源，包括开了 `TRUST_PROXY` 但代理没带转发头、Nginx 默认的 HTTP/1.0 转发）、用自己的域名或公网 IP 访问、或来源是外网时，必须填写“首次设置码”——还没设密码时程序随机生成，写在服务器日志里和数据目录的 `setup-code.txt` 中，证明操作的人能看到这台服务器。也可以用 `ADMIN_PASSWORD` 环境变量直接设定密码。
- 修改密码后，其他设备上的登录自动失效；也可以在设置里一键退出所有设备。备份文件里不包含登录会话，从备份恢复后所有设备都需要重新登录。
- 防跨站请求伪造（CSRF）：校验自定义请求头和 Origin。
- 防 DNS 重绑定：只接受用 IP、`localhost`、内网主机名（如 `raspberrypi`、`nas`、`*.local`、`*.lan`）和 Tailscale 域名（`*.ts.net`）访问；用自己的域名访问时，把域名加到 `ALLOWED_HOSTS`。
- 严格的内容安全策略（CSP），页面不加载任何外部资源；防点击劫持、MIME 嗅探等安全响应头齐全。
- 所有输入都在服务器端校验，数据库查询全部参数化；CSV 导出防公式注入。
- 上传的图片只接受完整的 PNG / JPEG / WebP（按文件结构读出真实宽高，PNG 必须以结束块收尾），并检查尺寸；图片库有总数和总容量上限（`IMAGE_COUNT_MAX`、`IMAGE_TOTAL_MB`）；图片以独立的严格 CSP 返回，不能被当成网页执行。国家数据文件、ADIF 导入都有大小和条数上限。
- 从备份恢复时只解出认识的文件名（防路径穿越），拒绝压缩炸弹，并先校验数据库完整性，校验不通过不会动现有数据。
- 在线服务的账号密码只保存在服务器上，接口只返回“已设置”，不会把密码发回浏览器；外部请求有超时和大小限制。
- WSJT-X 的 UDP 端口只在开启自动记录后才处理数据，默认只接受内网来源；局域网里有不受信任的设备时，请在设置里把来源限定为运行 WSJT-X 的那台电脑的 IP；电台联动只连接内网或本机地址，只读取频率和模式、不发送控制命令，出错时不回显对方返回的内容。
- 请求大小分级限制（登录等未登录接口 16 KB、普通接口 2 MB、文件上传 32 MB），同时处理的连接数有上限，防止大量连接或慢速连接拖垮服务。带两个不一致的 `Content-Length` 或带 `Transfer-Encoding` 的请求直接拒绝（防请求走私）；未登录的公开接口不返回版本号。
- MCP 密钥只保存哈希值，分只读 / 读写权限，可设有效期和随时吊销；校验来源 Origin，连续用错密钥会被限流；每个密钥记录最近使用时间和来源 IP。
- 麦克风和定位只允许本站页面使用（用于实时解码和网格定位），摄像头完全禁用。
- 容器以非 root 用户运行，根文件系统只读，去掉了所有 Linux capabilities，并限制内存和进程数。

用 http 访问时，登录凭证以明文在网络中传输：在公共 Wi-Fi 等不可信网络里使用时，请开启内置的网页 HTTPS，或用 Tailscale、反向代理加 HTTPS。本地 CA 的私钥在数据目录的 `https/ca.key`，已加密保存：单独拿到这个文件或备份都解不开；但同时拿到整个数据目录（例如整张 SD 卡）的人仍能解开它并给内网地址签发证书，所以请和数据库一样妥善保管设备。如果你用 Nginx 或 Caddy 加了 HTTPS 反向代理，把 `docker-compose.yml` 里的 `COOKIE_SECURE` 改成 `1`，再加上 `TRUST_PROXY=1`。程序只在直接连进来的一方属于 `TRUSTED_PROXIES`（默认本机和内网网段）时才读取 `X-Forwarded-*` 头，并从 `X-Forwarded-For` 的右边往左跳过受信代理、取第一个外部地址，所以代理用“追加”方式（Nginx 的 `$proxy_add_x_forwarded_for`）也不会被客户端伪造的值骗过；代理不在本机或内网时，把它的地址加进 `TRUSTED_PROXIES`。公网部署请先用 `ADMIN_PASSWORD` 设好密码，或在服务器本机完成初始化。

Nginx 默认不会带上 `X-Forwarded-For`，还会把 `Host` 改成后端地址，QSO Log 就看不出请求是从哪来的（首次设置时会要求填设置码）。反向代理请这样写（`9001` 换成 QSO Log 的端口）：

```nginx
location / {
    proxy_pass http://127.0.0.1:9001;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    client_max_body_size 40m;
}
```

Caddy 的 `reverse_proxy` 默认就会带上这些头，不用另外设置。

在线服务（HamQTH、eQSL、LoTW）的账号密码需要明文保存在数据库里才能代为登录，因此数据库和备份文件都应妥善保管，不要发给别人；分享日志请用 ADIF / CSV 导出或打印。
