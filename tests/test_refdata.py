"""呼号识别、波段、网格等纯函数的单元测试。用法：python3 tests/test_refdata.py"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app"))
import refdata as R  # noqa: E402


class CallsignTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = R.CountryDB(tempfile.mkdtemp(prefix="qsolog-cty-"))

    def country(self, call):
        return self.db.lookup(call).get("country", "")

    def test_china_and_regions(self):
        self.assertEqual(self.country("BG1ABC"), "中国")
        self.assertEqual(self.country("BV2AA"), "中国台湾")
        self.assertEqual(self.country("VR2XX"), "中国香港")
        self.assertEqual(self.country("XX9AB"), "中国澳门")

    def test_province(self):
        self.assertEqual(R.cn_province("BG1ABC"), "北京市")
        self.assertEqual(R.cn_province("BH4XYZ"), "江苏省")
        self.assertEqual(R.cn_province("BG0ABC"), "新疆维吾尔自治区")
        self.assertEqual(R.cn_province("BG7XXX/1"), "", "异地 /数字 不按原呼号判断省份")

    def test_old_style_calls(self):
        # 老式两字母后缀呼号（BA1AA、BY1PK 等）与一字母后缀：分区、省份、CQ / ITU 分区
        cases = [("BA1AA", "北京市", "24", "44"), ("BY1PK", "北京市", "24", "44"), ("BA4DW", "上海市", "24", "44"),
                 ("BA7IO", "广东省", "24", "44"), ("BA2AA", "黑龙江省", "24", "33"), ("BA3GA", "内蒙古自治区", "23", "33"),
                 ("BA9SA", "青海省", "23", "42"), ("BA0AA", "新疆维吾尔自治区", "23", "42"), ("BA0GA", "西藏自治区", "23", "42"),
                 ("BA7YA", "海南省", "24", "44"), ("BD8GA", "重庆市", "24", "43"), ("BZ4AA", "上海市", "24", "44")]
        for call, prov, cq, itu in cases:
            info = self.db.lookup(call)
            self.assertEqual((info.get("country"), R.cn_province(call), info.get("cqz"), info.get("ituz")), ("中国", prov, cq, itu), call)

    def test_china_itu_block_gaps(self):
        # Country Files 没收录的我国 ITU 呼号段（BR 中继台等），按 BY 同一分区处理
        for call, prov in (("BR1BJ", "北京市"), ("BK1AA", "北京市"), ("BS4AA", "上海市"), ("BC0AA", "新疆维吾尔自治区"), ("BR1BJ/P", "北京市")):
            self.assertEqual(self.country(call), "中国", call)
            self.assertEqual(R.cn_province(call), prov, call)
        self.assertEqual(self.db.lookup("BC0AA").get("cqz"), "23")
        self.assertEqual(self.country("BS7H"), "黄岩岛", "BS7H 仍是单独的 DXCC 实体")
        self.assertEqual(self.country("BV9P"), "东沙群岛")
        for call in ("BM2AA", "BQ2AA", "BU2AA", "BX2AA"):
            self.assertEqual(self.country(call), "中国台湾", call)

    def test_portable_and_special(self):
        self.assertEqual(R.cn_province("BA1AA/P"), "北京市")
        self.assertEqual(R.cn_province("BA1AA/QRP"), "北京市")
        self.assertEqual(R.cn_province("BA1AA/4"), "", "在 4 区异地操作")
        self.assertEqual(R.cn_zone_hint("BA1AA/4")[0], "4")
        self.assertEqual(R.cn_province("BG4ZZZ"), "", "后缀首字母没有分配省份时不猜")
        self.assertEqual(R.cn_province("BT2008"), "", "特殊纪念呼号不按分区判断")
        self.assertEqual(self.db.lookup("BY1PK/MM"), {}, "海上移动不算国家 / 地区")

    def test_area_prefix_forms(self):
        # 异地操作的几种写法都按所在分区处理，不再按原呼号后缀判断省份
        for call in ("B3/BG7XXX", "BY3/BG7XXX", "BG7XXX/B3", "BG7XXX/3", "BG7XXX/3/P"):
            self.assertEqual(R.portable_area(call), "3", call)
            self.assertEqual(R.cn_province(call), "", call)
            self.assertEqual(R.cn_zone_hint(call), ("3", ["天津市", "内蒙古自治区", "河北省", "山西省"]), call)
            self.assertEqual(self.country(call), "中国", call)
        self.assertEqual(R.cn_province("B7/BG7XXX"), "广西壮族自治区", "本区内操作仍按后缀")
        self.assertEqual(R.cn_province("BG7XXX/P"), "广西壮族自治区")
        self.assertEqual(self.db.lookup("B0/BG7XXX").get("cqz"), "23", "按所在的 0 区取 CQ 分区")
        self.assertEqual(self.db.lookup("BG7XXX/0").get("cqz"), "23")
        self.assertEqual(self.country("VR2/BG7XXX"), "中国香港")
        self.assertEqual(self.country("3B8/BG7XXX"), "毛里求斯")
        self.assertEqual(self.db.lookup("K1ABC/6").get("cqz"), "3", "呼号/数字 按新分区取 CQ 分区")

    def test_base_call(self):
        # 主呼号：斜杠前后的前缀、后缀都是附加的
        for call, base in (("BG7XXX", "BG7XXX"), ("BG7XXX/P", "BG7XXX"), ("BG7XXX/M", "BG7XXX"), ("BG7XXX/MM", "BG7XXX"),
                           ("BG7XXX/QRP", "BG7XXX"), ("B3/BG7XXX", "BG7XXX"), ("BG7XXX/B3", "BG7XXX"), ("BG7XXX/3", "BG7XXX"),
                           ("VR2/BG7XXX/P", "BG7XXX"), ("W1AW/VE4", "W1AW"), ("VE4/W1AW", "W1AW"), ("W1AW/VE4/P", "W1AW"),
                           ("VK9X/W1AW", "W1AW"), ("W1AW/VK9X", "W1AW"), ("KH6/W1AW", "W1AW"), ("DL/G3ABC", "G3ABC"), ("3B8/BG7XXX", "BG7XXX")):
            self.assertEqual(R.base_call(call), base, call)
        p = R.call_parts("VR2/BG7XXX/QRP")
        self.assertEqual((p["base"], p["prefix"], p["suffixes"]), ("BG7XXX", "VR2", ["QRP"]))
        self.assertEqual(R.call_parts("B3/BG7XXX")["area"], "3")

    def test_suffix_location(self):
        # /P、/M、/QRP 不改变国家；/MM、/AM 不属于任何国家；W1AW/VE4 按加拿大
        self.assertEqual(self.country("BG7XXX/P"), "中国")
        self.assertEqual(self.country("BG7XXX/QRP"), "中国")
        self.assertEqual(R.cn_province("BG7XXX/QRP"), "广西壮族自治区")
        self.assertEqual(self.db.lookup("BG7XXX/MM"), {})
        self.assertEqual(self.db.lookup("BG7XXX/AM"), {})
        self.assertEqual(self.country("W1AW/VE4"), "加拿大")
        self.assertEqual(self.country("W1AW/VE4/P"), "加拿大")
        self.assertEqual(self.db.lookup("W1AW/VE4").get("cqz"), "4")

    def test_dx(self):
        self.assertEqual(self.country("JA1ABC"), "日本")
        self.assertEqual(self.country("UA9AA"), "俄罗斯（亚洲）")
        self.assertEqual(self.country("UA1AA"), "俄罗斯（欧洲）")
        self.assertEqual(self.db.lookup("KH6ZZZ").get("dxcc"), "110", "夏威夷是单独的 DXCC 实体")
        self.assertEqual(self.db.lookup("K1ABC").get("cont"), "NA")

    def test_maritime_mobile_has_no_country(self):
        self.assertEqual(self.db.lookup("DL1ABC/MM"), {})

    def test_bundled_data(self):
        self.assertEqual(self.db.source, "bundled")
        self.assertGreater(self.db.entities, 300)


class NtscTest(unittest.TestCase):
    """国家授时中心的授时台呼号落在台湾地区前缀段（BM–BQ），但台在大陆。"""
    def test_ntsc_calls(self):
        import tempfile
        db = R.CountryDB(tempfile.mkdtemp())
        for call, prov in (("BPM", "陕西省"), ("BPL", "陕西省"), ("BPC", "河南省")):
            self.assertEqual(db.lookup(call).get("country"), "中国", call)
            self.assertEqual(R.cn_province(call), prov, call)
        self.assertEqual(db.lookup("BP2AA").get("country"), "中国台湾")   # 其他 BP 呼号仍是台湾地区
        self.assertEqual(db.lookup("BV2XYZ").get("country"), "中国台湾")


class BandGridTest(unittest.TestCase):
    def test_band(self):
        self.assertEqual(R.band_from_freq(14.074), "20m")
        self.assertEqual(R.band_from_freq(145.5), "2m")
        self.assertEqual(R.band_from_freq(438.5), "70cm")
        self.assertEqual(R.band_from_freq(1.84), "160m")

    def test_grid(self):
        lat, lon = R.grid_center("OM89")
        self.assertAlmostEqual(lat, 39.5)
        self.assertAlmostEqual(lon, 117.0)
        self.assertTrue(1900 < R.distance_km("OM89", "PM95") < 2100)


if __name__ == "__main__":
    unittest.main(verbosity=1)
