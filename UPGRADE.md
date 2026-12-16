# 升级指南

把 QSO Log 升级到新版本，全程大约 5 分钟，通联记录不会丢失：数据库结构有变化时程序会在启动时自动升级，升级前还会自己再备份一次。各版本的变化见 [CHANGELOG.md](CHANGELOG.md)。

下面以 Docker 部署、程序放在 `~/qso-log` 为例（按 README 部署的就是这里），命令都在服务器上执行；装在别的目录时把路径换掉即可。

---

## 1. 先备份（一定要做）

停止服务，把整个数据目录复制一份：

```bash
cd ~/qso-log
```

```bash
docker compose down
```

```bash
cp -a data ~/qso-log-data-backup-$(date +%Y%m%d)
```

如果你改过 `docker-compose.yml`（比如端口、删过某一行），也先留一份，下一步解压会覆盖它：

```bash
cp docker-compose.yml ~/docker-compose.yml.mine
```

## 2. 取得新版本

**用 `git clone` 安装的**，在项目目录里拉取即可（`data/` 不在仓库里，不会被动到），然后直接跳到第 3 步：

```bash
cd ~/qso-log && git pull
```

如果提示本地有改动（通常是改过 `docker-compose.yml`），先执行 `git stash`，`git pull` 之后再 `git stash pop` 把自己的改动合并回来。

**用压缩包安装的**，把新版本的压缩包（下面以 `qso-log-新版本.zip` 代称，换成实际文件名）传到服务器。例如在电脑上用 `scp`（`用户名` 和 `服务器IP` 换成你的）：

```bash
scp qso-log-新版本.zip 用户名@服务器IP:~/
```

在服务器上解压覆盖。压缩包里没有 `data/` 目录，你的记录不会被动到：

```bash
cd ~ && unzip -o qso-log-新版本.zip
```

如果第 1 步备份了自己的 `docker-compose.yml`，对比一下新旧差别，把你自己的改动（例如改过的端口）照样改到新文件里：

```bash
diff ~/docker-compose.yml.mine ~/qso-log/docker-compose.yml
```

## 3. 构建并启动

```bash
cd ~/qso-log
```

```bash
docker compose up -d --build
```

基础镜像已经在本机时一般不需要再联网拉取，构建约 1 分钟。部分设备（如树莓派）会提示内核不支持内存限制，可以忽略。

## 4. 检查

看启动日志：

```bash
docker compose logs --tail 20
```

最后一行类似这样就说明启动成功（版本号是新版本的）：

```
QSO Log x.y.z 已启动：http://0.0.0.0:8080  数据目录：/data  国家数据：bundled
```

前面可能还有“数据库已升级…”“国家数据已更新…重新识别了 … 条记录”等提示，都是正常的。重新识别只更新自动识别出来的国家、分区和省份，你手动填写过的内容不会被改。

然后用浏览器打开 QSO Log，**强制刷新一次**（电脑按 `Ctrl + F5`，Mac 按 `⌘ + Shift + R`；手机把页面关掉重新打开），确保加载的是新版界面。“设置”页最下方会显示新的版本号。

## 5. 清理旧镜像（可选）

```bash
docker image prune -f
```

---

## 从 v1.8.1 升级到 v1.8.2-rc1（候选版）

`docker-compose.yml` 没有变化，按上面的步骤覆盖后 `docker compose up -d --build` 即可，数据库结构不变。升级后浏览器刷新一次（手机“添加到主屏幕”的，关掉重开一次）就会换成新版。

- CW 解码的行为有变化：固定音调（设定音调、瀑布图点选、多路解码）现在会等设定音调上出现键控信号才开始出字，开头不再丢字；自动寻找时锁在噪声、音符上会更快换走，锁错期间冒出的字会被删掉。
- 这是候选版，正式版发布前可能还会修正；遇到问题可以回到 v1.8.1（数据库兼容）。

## 从 v1.8.0 升级到 v1.8.1

`docker-compose.yml` 没有变化，按上面的步骤覆盖后 `docker compose up -d --build` 即可，数据库结构不变。升级后：

- 浏览器刷新一次（手机“添加到主屏幕”的，关掉重开一次）就会换成新版。
- **用反向代理（`TRUST_PROXY=1`）的**：现在只有直接连进来的一方在 `TRUSTED_PROXIES` 里时，才读取 `X-Forwarded-*` 头，默认是本机和内网网段。代理和 QSO Log 在同一台机器、同一个 Docker 网络或同一个局域网里（绝大多数情况）不用改；代理在别处（例如另一台公网服务器）时，把它的地址加进环境变量 `TRUSTED_PROXIES`，否则登录限流会把所有人当成同一个来源，跨站校验也可能报“跨站请求被拒绝”。
- 已经设好密码的不受“首次设置码”影响；只有全新安装、经反向代理或域名初始化时才要填（在 `docker compose logs` 里）。

## 从 v1.7 升级到 v1.8

`docker-compose.yml` 没有变化，按上面的步骤覆盖后 `docker compose up -d --build` 即可。升级后：

- 数据库会在启动时自动加一个“点名”字段，原有记录不变。
- 浏览器可能还在用旧版页面：刷新一次（手机“添加到主屏幕”的，关掉重开一次）就会换成新版。
- 新的外观选项都在“设置 → 系统 → 外观”：对比度（默认跟随系统）、色觉（默认标准）；不改就和以前一样。
- 用 HTTPS 打开时，CW 解码、SSTV / 传真实时收听、发报练习的“声音输入”可以用麦克风；HTTP 下这些照常只能用录音文件或键盘。

## 从 v1.6 升级到 v1.7

`docker-compose.yml` 没有变化，按上面的步骤覆盖后 `docker compose up -d --build` 即可。升级后：

- 已登录的设备会自动改为“保持 90 天、每次使用自动续期”，不需要重新登录。
- 网页 HTTPS 默认关闭，需要时在“设置 → 系统 → 网页 HTTPS”开启。
- 忘记密码的重置命令改为 `docker compose exec qsolog python server.py reset-password`（旧的那条命令也还能用）。

## 从 v1.5 及更早版本升级

v1.6 的 `docker-compose.yml` 有这几处变化，合并自己的改动时注意保留：

- `- "2237:2237/udp"`：WSJT-X / JTDX 自动记录用。不用这个功能，或者服务器上已有别的程序（如 GridTracker、JTAlert）占用了 UDP 2237，就删掉这一行。
- `extra_hosts: host.docker.internal:host-gateway`：让容器能连到宿主机上的 rigctld / flrig。不接电台也可以保留。
- `tmpfs` 改为 `- /tmp:size=32m`，并新增 `pids_limit: 200`：限制临时空间和进程数，属于安全加固，保留即可。

另外 v1.6 加了防 DNS 重绑定保护：用自己的域名访问时，需要在 `environment` 里加一行 `- ALLOWED_HOSTS=你的域名`（IP、内网主机名和 `*.ts.net` 不受影响）。

升级到 v1.6 后的几点变化：

- 备份文件里不再包含登录状态和 MCP 密钥。从备份恢复后，所有设备都需要重新登录。
- 想让 AI 助手读写日志，到“设置 → MCP”生成密钥，按页面上的指南配置即可（不用就不必管，不生成密钥时 MCP 不可用）。
- 首次设置密码只接受内网地址发起；已经设置过密码的不受影响。

---

## 出问题了怎么回退

1. 停止服务：

```bash
cd ~/qso-log && docker compose down
```

2. 用第 1 步的备份把数据换回来（把日期换成你备份那天的）：

```bash
mv ~/qso-log/data ~/qso-log/data-failed && cp -a ~/qso-log-data-backup-20261208 ~/qso-log/data
```

3. 把旧版本的压缩包重新解压覆盖，再执行 `docker compose up -d --build`。

旧版本可能读不了已升级的数据库，所以回退时一定要连数据一起换回备份。确认一切正常后，可以删掉 `data-failed`。

## 常见问题

**启动后网页打不开，日志里提示 UDP 2237 端口被占用？**
服务器上有别的程序在用 2237。删掉 `docker-compose.yml` 里 `- "2237:2237/udp"` 这一行，再执行 `docker compose up -d`。

**页面还是旧的样子？**
浏览器缓存了旧文件，按上面的方法强制刷新。

**提示“服务器的时间比这台设备快 / 慢…”？**
服务器系统时间不准，常见于没有电池时钟的设备（如树莓派）断网开机后。让服务器联网同步时间，或按提示里的命令手动设置。记录用的是浏览器所在设备的时间，不受影响。

**用自己的域名访问时显示 421 错误？**
见上面“从 v1.5 及更早版本升级”，把域名加到 `ALLOWED_HOSTS`。
