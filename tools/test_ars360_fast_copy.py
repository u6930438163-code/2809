import os,tempfile,unittest,hashlib
from pathlib import Path
from ars360_fast_copy import fast_copy,verify_sparse

class CopyTests(unittest.TestCase):
    def test_dense_and_no_clobber(self):
        with tempfile.TemporaryDirectory() as d:
            a,b=Path(d)/'a',Path(d)/'b';a.write_bytes(os.urandom(65536))
            self.assertTrue(fast_copy(a,b)['verified']);self.assertEqual(a.read_bytes(),b.read_bytes())
            with self.assertRaises(FileExistsError):fast_copy(a,b)
    def test_cache(self):
        with tempfile.TemporaryDirectory() as d:
            a,b=Path(d)/'a',Path(d)/'b';a.write_bytes(b'verified');b.write_bytes(a.read_bytes())
            h=hashlib.sha256(a.read_bytes()).hexdigest()
            self.assertEqual(fast_copy(a,b,expected_sha256=h)['method'],'VERIFIED_CACHE_HIT')
    def test_sparse(self):
        with tempfile.TemporaryDirectory() as d:
            a,b=Path(d)/'a',Path(d)/'b'
            with a.open('wb') as f:f.write(b'A'*4096);f.seek(16*1024*1024);f.write(b'B'*4096)
            res=fast_copy(a,b);self.assertTrue(res['verified'])
            self.assertEqual(a.stat().st_size,b.stat().st_size)
            self.assertTrue(verify_sparse(a,b,a.stat().st_size))
    def test_no_self_copy(self):
        with tempfile.TemporaryDirectory() as d:
            a=Path(d)/'a';a.write_bytes(b'a')
            with self.assertRaises(ValueError):fast_copy(a,a)
if __name__=="__main__":unittest.main()
