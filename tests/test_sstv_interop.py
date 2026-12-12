"""SSTV 互通测试：和独立的第三方实现（Rust sstv crate 的 Python 包）双向比对。

- QSO Log 编码 → 第三方解码：别的软件能不能解 QSO Log 发出的图
- 第三方编码 → QSO Log 解码：QSO Log 能不能解别的软件发出的图
两个方向都分别测“干净信号”和“模拟手台信道”（话音带通、过载、噪声、时钟偏差）。

需要：pip install sstv（以及 Node.js）。没有安装时自动跳过。用法：python3 tests/test_sstv_interop.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

try:
    import numpy as np
    import sstv
    from PIL import Image
except ImportError:
    print("跳过：没有安装第三方 SSTV 包（pip install sstv）")
    sys.exit(0)

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.path.join(HERE, "sstv_interop_helper.js")
MODES = {60: "SCOTTIE_1", 56: "SCOTTIE_2", 76: "SCOTTIE_DX", 44: "MARTIN_1", 40: "MARTIN_2", 8: "ROBOT_36", 12: "ROBOT_72", 55: "WRASSE_SC2_180",
         113: "PASOKON_P3", 114: "PASOKON_P5", 115: "PASOKON_P7", 93: "PD_50", 99: "PD_90", 95: "PD_120", 98: "PD_160", 96: "PD_180", 97: "PD_240", 94: "PD_290"}
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + ("  " + str(detail) if detail and not ok else ""))


def pattern(w, h):
    bars = [[255, 255, 255], [255, 255, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [255, 0, 0], [0, 0, 255], [0, 0, 0]]
    a = np.zeros((h, w, 3), np.uint8)
    for y in range(h):
        for x in range(w):
            if y < h / 3:
                c = bars[int(x / w * 8)]
            elif y < 2 * h / 3:
                g = round(x / (w - 1) * 255); c = [g, g, g]
            else:
                c = [round(x / w * 255), round((y - 2 * h / 3) / (h / 3) * 255), 128]
            a[y, x] = c
    return a


def main():
    tmp = tempfile.mkdtemp(prefix="qsolog-sstv-")
    try:
        for chan, label in (("clean", "干净信号"), ("ht", "模拟手台信道")):
            subprocess.run(["node", HELPER, "encode", tmp, chan], check=True)
            for v, name in MODES.items():
                mode = getattr(sstv.Mode, name)
                src = np.frombuffer(open(os.path.join(tmp, f"ours_{v}.rgba"), "rb").read(), np.uint8).reshape(mode.image_height, mode.image_width, 4)[:, :, :3].astype(float)
                ims = sstv.decode_from_wav(os.path.join(tmp, f"ours_{v}.wav"))
                ok = bool(ims) and ims[0].info.get("sstv_mode") == mode
                mae = float(np.abs(np.asarray(ims[0].convert("RGB").resize((mode.image_width, mode.image_height))).astype(float)[4:-4, 4:-4] - src[4:-4, 4:-4]).mean()) if ims else 999
                check(f"QSO Log 编码 → 第三方解码 {name}（{label}）", ok and mae < 40, f"识别 {ims[0].info.get('sstv_mode') if ims else None} MAE {mae:.1f}")
            for v, name in MODES.items():
                mode = getattr(sstv.Mode, name)
                sstv.encode_to_wav_file(Image.fromarray(pattern(mode.image_width, mode.image_height)), os.path.join(tmp, f"theirs_{v}.wav"), mode)
            out = json.loads(subprocess.run(["node", HELPER, "decode", tmp, chan], check=True, capture_output=True, text=True).stdout)
            for v, r in out.items():
                check(f"第三方编码 → QSO Log 解码 {r['name']}（{label}）", r["vis"] and r["mae"] < 40, f"识别 {r['vis']} MAE {r['mae']:.1f}")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("\n%d / %d 通过" % (sum(results), len(results)))
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
