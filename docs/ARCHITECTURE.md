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
