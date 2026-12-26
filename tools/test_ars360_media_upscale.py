import unittest
from ars360_media_upscale import target_size, scaler_filter

class MediaScaleTests(unittest.TestCase):
    def test_exact_8k_canvas(self):
        self.assertEqual(target_size(1920,1080,"8k","canvas"),(7680,4320))
    def test_exact_16k_canvas(self):
        self.assertEqual(target_size(1920,1080,"16k","canvas"),(15360,8640))
    def test_long_edge_portrait(self):
        w,h=target_size(1055,1491,"8k","long-edge")
        self.assertEqual(h,7680); self.assertEqual(w%2,0)
        self.assertLess(abs(w/h-1055/1491),0.0002)
    def test_portrait_canvas_preserves_aspect(self):
        self.assertIn("force_original_aspect_ratio=decrease",scaler_filter(7680,4320,"lanczos","canvas"))
        self.assertIn("pad=7680:4320",scaler_filter(7680,4320,"lanczos","canvas"))
    def test_bad_dimensions(self):
        with self.assertRaises(ValueError): target_size(0,1080,"8k","canvas")
    def test_bad_method(self):
        with self.assertRaises(ValueError): scaler_filter(7680,4320,"fake","canvas")

if __name__=="__main__": unittest.main()
