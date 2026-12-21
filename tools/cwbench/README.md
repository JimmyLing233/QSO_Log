# CW 解码评测工具

本地评测用，不进程序。所有脚本在本目录运行（`node xxx.js ...`），解码器取 `app/static/dsp.js`。

| 文件 | 用途 |
|---|---|
| `xb_world.js OUT [种子数]` | 真实世界工况：人声、风噪、音乐、回声、驻波、城市、热噪声、组合、12 种极端工况；`SEED0=11` 换种子出考试集 |
| `xb_realbed.js OUT dev\|test` | 用 `real/` 里的真实录音当背景，叠加带精确标签的合成 CW；dev 用每段前半，test 用后半 |
| `xbench/` | 对照组：开源比赛解码器 CW4I（MIT）的仿真器出题（`gen DIR 种子数 起始种子`）和解码（`dec DIR OUT`）。只在本地编译，不打包 |
| `xb_ours.js DIR OUT auto\|fixed\|fix` | 用 QSO Log 的解码器解一个目录 |
| `xb_score.js DIR 名称=结果.tsv ...` | 按场景出字符错误率、呼号正确率、空台误字 |
| `paired.js DIR a.tsv b.tsv` | 两个版本配对比较：按段的差值 + bootstrap 95% 置信区间；事先写死的判定门槛 |
| `xb_attr.js DIR auto\|fixed` | 错误归因：锁错 / 邻台混入 / 中间断错判错 / 首尾多字 |
| `xb_fer.js DIR auto\|fixed` | 观测层还是时序层：逐毫秒比较通 / 断判断和真值按键状态 |
| `acoustic.js`、`xb_noise.js` | 声学信道（外放、房间、编解码）和背景声 |
| `real/` | 用户提供的真实录音（中等干扰、高干扰），文字真值待确认后进考试集 |

## 规矩

- **调参集**：`xb_world` 种子 1–2、CW4I 仿真种子 1–3、真实背景 dev。随便跑。
- **考试集（锁定）**：`xb_world` 种子 11–12、CW4I 仿真种子 11–13、真实背景 test、确认过文字的真实录音。只在里程碑跑一次、只看汇总，不看逐条、不拿来调参。
- 判定“变好”：配对比较平均下降 ≥ 1.5 个百分点，且 95% 置信区间上界 < 0。
- 每次改动记进 `LEDGER.md`：假设 → 改了什么 → 各集增量 → 是否保留。
- 经验规则只减不增：新增一条，就要删一条或把它并进统一的模型。

## 离线单台实验

在 tools/cwbench 下运行。需要 Python 3、NumPy 和 Node.js。输入为每段 1 到 120 秒的 8 kHz 单声道 PCM16 WAV。目录内文件逐个独立解码，无需标签。样本和结果放到仓库外。

    python cw_tracks.py DIR | node cw_path.js > candidate.tsv
    node xb_score.js DIR old=old.tsv candidate=candidate.tsv ref=reference.tsv

评分需要 DIR/manifest.tsv。环境变量 CW_TOTAL=1 可合并所有组统计。生成对照题使用 SEED0=47 和 node xb_world.js DIR 1，需 ffmpeg。原版用 node xb_ours.js DIR old.tsv auto，对照用 xbench dec DIR reference.tsv。计分前检查各 TSV 文件名集合和 manifest 一致。

算法沿线性频漂轨迹搜索 320–2100 Hz 的四个候选峰，结合相位相干性、峰谷对比和点划节奏排序。只输出最优一路。按 5 ms 帧搜索点长与通断路径，未知码输出问号。没有使用呼号词典或文字补全。需整段录音，未接入网页。短报文、长停顿、非线性频漂、多个台同时出现时可能漏报或选错。输出中的时间不含进程启动、读盘和进程间传输。

## 网页双引擎自动校准

在工具页的 CW 解码中开启“双引擎自动校准”。默认关闭，选择保存在本机。实时音频由原引擎照常解码，独立 Worker 每约两秒复核一次最近 4–12 秒的音频。复核只显示当前窗口，不拼接历史。边界处的省略号表示可能没收完整。固定音调时只搜索附近约 ±15 Hz。录音文件最多复核 120 秒。录音建议在选择文件前开启开关。复核仅供参考，不改原文、呼号、复制、朗读、翻译或日志。

网页使用 cwreview.js 独立估计频漂、相位、幅度和点长。短窗口要求更高的节奏与相干性得分。未达到门槛会提示暂不判读。高速、快衰落、长字距和强邻频条件下请对照主结果。主结果的智能校正和概率解码设置保持原样。断网运行依赖浏览器已缓存相关静态文件。

运行 node tests/test_cwreview.js 可检查主引擎隔离、常规速度、静音和连续载波。将 CW_BASE 设为旧版 dsp.js 的绝对路径可跨版本比较。上述离线工具和网页使用相同的点划路径搜索，频谱和输出门槛不同。
