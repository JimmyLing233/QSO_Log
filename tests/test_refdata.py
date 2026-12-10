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
