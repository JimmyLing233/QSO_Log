"""把 cn-repeater-index（MIT）导出的 repeaters.json 整理成 QSO Log 内置中继目录。

用法：python3 docs/tools/build_repeaters.py <cn-repeater-index>/web/data/repeaters.json

输出 app/data/repeaters_cn.json。整理规则：
- 频率按“我方”视角：freq_rx = 中继下行（我们接收），freq = 中继上行（我们发射）；
- 亚音统一成 88.5 / D073N 写法；模式统一成本程序的模式名（FM、DMR、C4FM、D-STAR）；
- 只保留查频需要的字段，原文、坐标等不带；原始来源（公布机构、日期、链接）逐条保留。
"""
import json
import os
import re
import sys

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "app", "data", "repeaters_cn.json")
MODE = {"DMR": "DMR", "C4FM": "C4FM", "D-STAR": "D-STAR"}


def fmt_mhz(v):
    s = "%.4f" % v
    return s[:-1] if s.endswith("0") else s


def main(src):
    d = json.load(open(src, encoding="utf-8"))
    items, sources = [], {}
    for r in d["repeaters"]:
        call = r["call"].strip().upper()
        # 原文偶有把数字 0 写成字母 O（如 BROAA），中国业余中继呼号第 3 位是数字分区
        if re.fullmatch(r"BRO[A-Z]{2,3}", call):
            call = "BR0" + call[3:]
        modes = []
        sub = MODE.get(r.get("submode") or "")
        if r["mode_class"] in ("analog", "mixed") or r.get("ctcss_hz") or r.get("dcs"):
            modes.append("FM")
        if sub:
            modes.append(sub)
        if not modes:
            modes.append("FM")
        tone = ""
        if r.get("ctcss_hz"):
            tone = "%.1f" % float(r["ctcss_hz"])
        elif r.get("dcs"):
            tone = "D%03dN" % int(r["dcs"])
        place = [x for x in (r.get("province"), r.get("city"), r.get("district")) if x]
        if len(place) > 1 and place[0] in ("北京", "上海", "天津", "重庆") and place[1].startswith(place[0]):
            place = place[:1] + place[2:]
        note = []
        if r.get("color_code") is not None:
            note.append("彩色码 %s" % r["color_code"])
        if r.get("timeslot"):
            note.append("时隙 %s" % r["timeslot"])
        m = re.search(r"彩色码\s*(\d+)", r.get("mode_raw", ""))
        if m and not note:
            note.append("彩色码 " + m.group(1))
        sources[r["source_id"]] = {"id": r["source_id"], "name": r["source_name"], "date": r["source_date"], "url": r["source_url"]}
        items.append({
            "call": call, "place": " ".join(place), "province": r.get("province") or "",
            "freq_rx": fmt_mhz(r["downlink_mhz"]), "freq": fmt_mhz(r["uplink_mhz"]),
            "offset": "%+.3f" % (r["uplink_mhz"] - r["downlink_mhz"]), "band": r.get("band") or "",
            "modes": modes, "ctcss": tone, "note": "、".join(note),
            "status": "维护中" if r.get("status") == "suspended" else "",
            "source": r["source_id"], "date": r["source_date"],
        })
    items.sort(key=lambda x: (x["province"], x["call"], float(x["freq_rx"])))
    out = {
        "about": "国内业余中继台公开信息，仅供查频参考；以当地无线电管理机构最新公示和实际参数为准。",
        "upstream": "cn-repeater-index（https://github.com/Tbe1998/cn-repeater-index，MIT 许可，Copyright (c) 2026 bei (BG5FSN)）",
        "upstream_generated": d.get("generated_at", ""),
        "sources": sorted(sources.values(), key=lambda s: s["id"]),
        "items": items,
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0, separators=(",", ":"))
        f.write("\n")
    print("写入 %s：%d 条" % (OUT, len(items)))


if __name__ == "__main__":
    main(sys.argv[1])
