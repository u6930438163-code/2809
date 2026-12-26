import unittest
from ars360_digital_reasoner import analyze,query_principles
class DigitalReasonerTests(unittest.TestCase):
    def test_quettabyte_exact(self):
        r=analyze({"bytes":str(10**30),"bytes_per_second":"1000000000"})
        self.assertEqual(r["facts"]["bits"]["value"],str(8*10**30))
        self.assertEqual(r["facts"]["transfer_seconds_lower_bound"]["value"],str(10**21))
    def test_16k(self):
        r=analyze({"width":1920,"height":1080,"target_width":15360,"target_height":8640,"bits_per_pixel":24})
        self.assertEqual(r["facts"]["pixel_ratio"]["value"],"64")
        self.assertEqual(r["facts"]["target_pixels"]["value"],"132710400")
    def test_sparse(self):
        r=analyze({"bytes":"1000000000000","data_extent_bytes":"3149824"})
        self.assertEqual(r["facts"]["logical_hole_bytes"]["value"],str(10**12-3149824))
    def test_conflict(self):
        self.assertEqual(analyze({"bytes":"1","bits":"9"})["verdict"],"CONFLICT")
    def test_no_data(self):
        self.assertEqual(analyze({})["facts"],{})
        self.assertTrue(all(c["status"]=="HOLD" for c in analyze({})["checks"]))
    def test_principles_only(self):
        r=query_principles("compression")
        self.assertEqual(r["observations_used"],0)
        self.assertIn("compression",r["topics"])
        self.assertEqual(r["mode"],"PRINCIPLES_ONLY")
    def test_validation(self):
        for x in [{"bytes":-1},{"width":0},{"bytes":"2","data_extent_bytes":"3"},{"extra":1}]:
            with self.assertRaises(ValueError):analyze(x)
if __name__=="__main__":unittest.main()
