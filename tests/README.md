# 测试

```bash
sh tests/run.sh          # 全部
sh tests/run.sh quick    # 不开浏览器，几十秒跑完
```

每个测试都在临时目录里启动自己的服务器（随机端口），跑完即删，不会碰到真实数据，也不需要先停掉正在运行的 QSO Log。

| 文件 | 内容 | 需要 |
| --- | --- | --- |
| `test_refdata.py` | 呼号→国家 / 省份、波段、网格与距离 | Python 3 |
| `test_api.py` | 增删改、日志打印与数据摘要、断电检测、未登录拦截、CSRF、DNS 重绑定、路径穿越、SQL 注入、恶意图片、恶意备份包（路径穿越、压缩炸弹、假数据库）、断网补传去重、登录与改密码限流、请求体大小、连接数上限、电台联动只连内网、备份不含登录会话 | Python 3 |
| `test_mcp.py` | MCP：密钥管理、握手、全部 14 个工具、只读 / 读写权限、吊销、旧版 SSE、跨站 Origin、错误密钥限流、备份不含密钥 | Python 3 |
| `test_https.py` | 私钥加密（还原、篡改与错误钥匙拒绝、磁盘无明文、临时文件不残留、备份不含钥匙、旧明文自动加密）；网页 HTTPS：生成证书、同端口 HTTP/HTTPS、证书校验、强制跳转与例外、粘贴证书（含不匹配、过期）、即时开关；登录 90 天续期；重置密码命令；新接口的未登录拦截、CSRF、陌生主机名、私钥不外泄、通行密钥挑战值（防刷、防重放、伪造签名）、超大导入 | Python 3 |
| `test_repeaters.py` | 中继目录：内置数据、CHIRP 与普通 CSV 解析、亚音与模式写法、查找 | Python 3 |
| `test_dsp.js` | 用内置编码器生成 SSTV 全部 28 种模式（含 MMSSTV 扩展 VIS）；SSTV 发图编码器经模拟手台信道（话音带通、过载、噪声、时钟偏差）后解码、NOAA APT、气象传真（不同 LPM / IOC、时钟误差、偏调、噪声）再解码比对；噪声用固定种子，结果可重复 | Node.js 18+ |
| `test_sstv_interop.py` | SSTV 与独立的第三方实现（Rust sstv crate）双向互通：QSO Log 编码 → 第三方解码、第三方编码 → QSO Log 解码，18 种共有模式，干净信号和模拟手台信道各一遍；没有安装 `sstv` 包时自动跳过 | Python 3 + Node.js，`pip install sstv` |
| `test_aprs.js` | APRS 数据包解析：报头与路径、非压缩 / 压缩位置、位置模糊、DAO、PHG、海拔、Mic-E、对象与物品、消息与确认、公告、状态、气象、遥测、NMEA、第三方转发、坏数据不报错（以规范示例为主） | Node.js |
| `test_xss.js` | 把 HTML 片段写进所有文字字段（含导入的中继、粘贴证书的名称、通行密钥名称），逐页检查界面是否把它当成代码执行（含 CSP 拦截检测） | Node.js + Playwright |
| `test_passkey.js` | 用 Chromium 虚拟身份验证器添加通行密钥、重复添加拦截、重命名、通行密钥登录、删除；三栏改密码；网页 HTTPS 卡片 | Node.js + Playwright |
| `test_ui.js` | 浏览器走一遍：首次设置、记录通联、统计波段分组、全部工具、打印预览页数与 PDF 一致、手机各页无横向溢出、全程无脚本错误 | Node.js + Playwright |

在树莓派等性能较弱的设备上一般只跑 `quick` 就够了；浏览器测试适合在开发用的电脑上跑。
