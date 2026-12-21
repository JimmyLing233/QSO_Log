# 后端模块与回归测试

运行方式保持不变。直接部署时请整体复制 `app/`，保留其子目录。使用 Python 3.9 或以上版本运行 `python3 app/server.py`。忘记密码时仍使用 `python3 app/server.py reset-password`。Docker 入口、环境变量和数据目录见 [部署说明](GUIDE.md)。

## 在哪里改代码

| 位置 | 负责内容 |
| --- | --- |
| `app/server.py` | HTTP 服务器、连接数限制、启动和退出、密码重置命令 |
| `app/config.py` | 环境变量、目录、全局配置。国家数据库在启动时初始化，使用处读取 `config.CDB` |
| `app/api/handler.py` | 请求解析、Host 和跨站请求检查、会话、分发、响应头、静态资源 |
| `app/api/` 其他模块 | 各组 HTTP 接口。按业务拆分的方法仍绑定在同一个 Handler 实例上 |
| `app/core/` | 表结构、迁移、连接、字段、系统检查和静态资源缓存 |
| `app/security/` | 首次设置、认证、会话、通行密钥和 HTTPS |
| `app/services/` | 通联校验、导入导出、统计、奖项、备份恢复、电台联动等 |

添加接口时先检查 Handler 的分发和权限规则。同一 HTTP 方法与资源名只定义一次。MCP 工具通过 InternalHandler 复用接口，工具入口仍需校验密钥和权限。为避免在定义 Handler 时提前加载其子类，MCP 在处理请求时导入工具模块。

数据库升级前的快照由 `services/backup.py` 提供。恢复后重新初始化数据库由 `services/restore.py` 调用，避免备份依赖迁移入口。

## 测试

在仓库根目录运行。测试使用临时数据目录。应用运行只需 Python 标准库，下面的可选依赖仅用于测试。

```sh
sh tests/run.sh
sh tests/run.sh quick
python3 tests/run.py backend security
python3 tests/run.py cw radio dsp
python3 tests/run.py browser --strict
```

Windows 可用 `python tests/run.py`。不传组名时依次运行全部组。quick 跳过浏览器，DSP 只跑代表模式。缺少 Node.js、Playwright 或 SSTV 互通依赖时列出跳过项。发布检查用 `--strict` 将缺依赖视作失败。新增 `tests/test_*.py` 或 `tests/test_*.js` 时同步更新 `tests/run.py` 中的 GROUPS。

- 浏览器组需要 Node.js、Playwright 和 Chromium。可用 QSO_TEST_CHROMIUM 指定本地浏览器可执行文件。脚本默认使用调度器当前的 Python 解释器。
- SSTV 互通需要 Node.js 和 Python 包 sstv、numpy、Pillow。
- 正常退出测试在 Windows 子进程内模拟 Ctrl+C，在 POSIX 上由父进程发送 SIGTERM。两者均验证退出码和运行标记。强制终止与断电恢复另测。发布前仍需在 Linux 验证 SIGTERM 和私钥权限位 0600，Windows 的 stat 不反映 NTFS 访问控制列表。
- 浏览器实时解码会检查超过 100 毫秒的主线程任务。测量时避免同时运行耗时的 DSP 或训练任务。

## 跨平台回归

从项目根目录运行 `node tests/platform.js chrome msedge firefox webkit`。测试需要安装对应浏览器和 Playwright，环境变量 QSO_TEST_PYTHON 可指定 Python。每个引擎使用独立的本机服务和临时目录。覆盖桌面及 390、320 像素触控视口、保存与回读、七个页面的横向溢出、脚本错误和可用时的 CW Worker。Chrome 另测 Edge 18 标识触发的兼容路径。模拟不能替代 EdgeHTML 或手机真机。

Linux 环境运行 `python3 tests/run.py backend security --strict`。慢速模拟器可以设置 QSO_TEST_STARTUP_SECONDS=90，默认等待 10 秒。测试等待时间不改变服务器行为。

精简系统应保留 Python 标准库，包含 sqlite3、ssl、zipfile、zlib 和 encodings.cp437。部分发行版只提供特定编码的 pyc 文件，切勿统一删掉。可用 `python3 -c "import sqlite3, ssl, zipfile, zlib, encodings.cp437"` 检查。数据目录需允许服务用户创建、同步、重命名和删除文件。上线前在实际存储上用临时数据验证 WAL、备份恢复、权限及正常关机。低容量设备需为数据库、恢复前快照和解压文件留出空间。

### 32 位部署检查

在目标设备的项目根目录运行 `python3 tests/test_streaming.py`，检查下载分块、超过 2 GiB 的文件定位、2040 年 UTC 时间转换和 SQLite 大整数。文件定位测试不会写入 2 GiB 数据，也不验证整库恢复容量。旧系统若时间转换失败，需检查系统时间库和 Python 的时间范围。

数据库快照和 ZIP 下载按 256 KiB 分块发送。部署时仍需为快照和压缩包预留临时磁盘空间，尤其要检查临时目录是否位于内存文件系统。在隔离测试环境运行 `python3 tests/test_concurrency.py` 验证并发和恢复，再按实际数据库大小评估内存与磁盘余量。
