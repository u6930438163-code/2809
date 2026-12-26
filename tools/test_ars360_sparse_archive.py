import os,tempfile,unittest
from pathlib import Path
from ars360_sparse_archive import compress,decompress,choose_method
import zipfile
from ars360_fast_copy import verify_sparse
class ArchiveTests(unittest.TestCase):
    def test_roundtrip(self):
        with tempfile.TemporaryDirectory() as d:
            a,b,c=[Path(d)/x for x in ('a','b.zip','c')]
            with a.open('wb') as f:f.write(os.urandom(4096));f.seek(16<<20);f.write(b'X'*4096)
            compress(a,b);decompress(b,c);self.assertTrue(verify_sparse(a,c,a.stat().st_size))
    def test_adaptive(self):
        self.assertEqual(choose_method(os.urandom(65536),"adaptive"),zipfile.ZIP_STORED)
        self.assertEqual(choose_method(b"A"*65536,"adaptive"),zipfile.ZIP_DEFLATED)
        with tempfile.TemporaryDirectory() as d:
            a,b,c=[Path(d)/x for x in ('a','b.zip','c')]
            a.write_bytes(os.urandom(65536)+b"A"*65536)
            compress(a,b,strategy="adaptive");decompress(b,c);self.assertEqual(a.read_bytes(),c.read_bytes())
    def test_no_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            a,b=Path(d)/'a',Path(d)/'b';a.write_bytes(b'A');b.write_bytes(b'B')
            with self.assertRaises(FileExistsError):compress(a,b)
if __name__=='__main__':unittest.main()
