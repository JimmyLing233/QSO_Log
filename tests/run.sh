#!/bin/sh
# 运行全部测试。不碰真实数据：每个测试都在临时目录里起自己的服务器。
#   sh tests/run.sh          全部
#   sh tests/run.sh quick    只跑不需要浏览器的部分
cd "$(dirname "$0")/.." || exit 1
fail=0
run() {
  echo
  echo "==== $1"
  shift
  "$@" || fail=1
}
run "呼号与参考数据" python3 tests/test_refdata.py
run "后端接口与安全" python3 tests/test_api.py
run "反向代理、首次设置、限流与输入健壮性" python3 tests/test_security.py
run "MCP 接口" python3 tests/test_mcp.py
run "网页 HTTPS 与登录续期" python3 tests/test_https.py
run "中继目录" python3 tests/test_repeaters.py
if command -v node >/dev/null 2>&1; then
  if [ "$1" = "quick" ]; then run "解码器回归（SSTV / APT / 气象传真，代表模式）" env QUICK=1 node tests/test_dsp.js
  else run "解码器回归（SSTV / APT / 气象传真，全部模式）" node tests/test_dsp.js; fi
  run "APRS 数据包解析" node tests/test_aprs.js
  run "计算工具数值" node tests/test_calc.js
  run "著名呼号、稀有实体、卫星资料" node tests/test_famous.js
  run "CW 双引擎隔离和复核" node tests/test_cwreview.js
  run "CW HSMM 与跨窗口跟踪" node tests/test_cwhsmm.js
  run "CW 变速手键" node tests/test_cw_ramp.js
  run "CW 常规工况逐字回归" node tests/test_cw_normal.js
  run "CW 智能校正" node tests/test_cwfix.js
  run "CW 解码页文字拼装（解码器 → 校正 → 显示）" node tests/test_cwview.js
  run "CW 中文拼音 / 日文和文 / 四位电码译文" node tests/test_cwlang.js
  run "发报练习（电键译码、双桨）" node tests/test_cwkey.js
  run "SSTV 与第三方实现互通（需 pip install sstv，没有时跳过）" python3 tests/test_sstv_interop.py
  if [ "$1" != "quick" ]; then
    if node -e "require('playwright')" >/dev/null 2>&1; then
      run "浏览器冒烟测试" node tests/test_ui.js
      run "前端 XSS 扫描" node tests/test_xss.js
      run "通行密钥与账号安全" node tests/test_passkey.js
    else
      echo; echo "==== 跳过浏览器测试：没有安装 Playwright（npm i -g playwright && npx playwright install chromium）"
    fi
  fi
else
  echo; echo "==== 跳过解码器和浏览器测试：没有安装 Node.js"
fi
echo
if [ $fail = 0 ]; then echo "全部通过"; else echo "有测试失败"; fi
exit $fail
