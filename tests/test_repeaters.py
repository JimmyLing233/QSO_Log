"""中继目录：内置数据、CSV 解析（CHIRP 与普通表格）、亚音与模式统一写法。不需要启动服务器。

用法：python3 tests/test_repeaters.py
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app"))
import repeaters as RP  # noqa: E402

results = []


def check(name, cond, detail=""):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + name + (" | " + str(detail)[:200] if detail and not cond else ""))


b = RP.builtin()
check("内置目录可以读取", len(b["items"]) >= 30 and b["sources"], len(b["items"]))
bj = [x for x in b["items"] if x["call"] == "BR1BJ" and x["freq_rx"] == "438.450"]
check("内置条目按我方视角：收 = 下行，发 = 上行", bj and bj[0]["freq"] == "432.950" and bj[0]["offset"] == "-5.500" and bj[0]["ctcss"] == "88.5", bj)
check("原文 BROAA 改正为 BR0AA", any(x["call"] == "BR0AA" for x in b["items"]) and not any(x["call"] == "BROAA" for x in b["items"]))
check("DCS 写成 D073N", any(x["ctcss"] == "D073N" for x in b["items"]))
check("每条都有来源和日期", all(x["source"] and x["date"] for x in b["items"]))

check("亚音：88.5Hz", RP.norm_tone("88.5Hz") == "88.5")
check("亚音：CTCSS:67", RP.norm_tone("CTCSS:67") == "67.0")
check("亚音：DCS 023", RP.norm_tone("DCS 023") == "D023N")
check("亚音：不是标准值时留空", RP.norm_tone("88.6") == "" and RP.norm_tone("无") == "")
check("模式：NFM → FM，DV → D-STAR", RP.norm_modes("NFM") == ["FM"] and RP.norm_modes("DV") == ["D-STAR"])
check("模式：模拟/C4FM", RP.norm_modes("模拟/C4FM") == ["FM", "C4FM"])

chirp = ("Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,Mode,TStep,Skip,Comment\n"
         "1,BR1XYZ,439.460000,-,5.000000,Tone,88.5,88.5,023,NN,FM,12.50,,俱乐部\n"
         "2,DCS,438.500000,-,5.000000,DTCS,88.5,88.5,073,RN,NFM,12.50,,\n"
         "3,SPLIT,145.300000,split,144.700000,TSQL,88.5,100.0,023,NN,DV,12.50,,\n"
         "4,OFF,145.500000,off,0.000000,,88.5,88.5,023,NN,FM,12.50,,\n")
items, kind = RP.parse_csv(chirp)
check("CHIRP：识别格式并跳过只收信道", kind == "CHIRP" and len(items) == 3, (kind, len(items)))
check("CHIRP：负频差与发射亚音", items[0]["freq"] == "434.460" and items[0]["ctcss"] == "88.5" and items[0]["note"] == "俱乐部", items[0])
check("CHIRP：DCS 反相", items[1]["ctcss"] == "D073I" and items[1]["modes"] == ["FM"], items[1])
check("CHIRP：split 与 TSQL", items[2]["freq"] == "144.700" and items[2]["ctcss"] == "100.0" and items[2]["modes"] == ["D-STAR"], items[2])

plain = "﻿呼号,地区,下行频率,上行频率,亚音,模式,备注\nBR7XX,广州,439.765,430.73,82.5,FM,测试\nBR7YY,佛山,439.1,,,,\n"
items, kind = RP.parse_csv(plain)
check("普通 CSV：中文表头", kind == "CSV" and len(items) == 2 and items[0]["call"] == "BR7XX" and items[0]["freq"] == "430.730" and items[0]["place"] == "广州", items)
check("普通 CSV：没有上行时按同频", items[1]["freq"] == "439.100" and items[1]["offset"] == "+0.000", items[1])
try:
    RP.parse_csv("a,b\n1,2\n")
    check("认不出的表头给出说明", False)
except ValueError as e:
    check("认不出的表头给出说明", "表头" in str(e), e)

hits = RP.search(b["items"], "br7j")
check("查找：呼号开头匹配、不分大小写", hits and all(h["call"].startswith("BR7J") for h in hits), [h["call"] for h in hits])
check("查找：按地区", any("深圳" in h["place"] for h in RP.search(b["items"], "深圳")))
check("查找：按频率", any(h["freq_rx"] == "439.375" for h in RP.search(b["items"], "439.37")))

print("\n%d / %d 通过" % (sum(results), len(results)))
sys.exit(0 if all(results) else 1)
