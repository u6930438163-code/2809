import unittest
from ars360_virtual_file import create_descriptor,read_slice,MAX_CHUNK
class VirtualFileTests(unittest.TestCase):
    def test_empty_seed(self):
        d=create_descriptor(b'',10**30)
        self.assertEqual(read_slice(d,10**30-16,16),bytes(16))
    def test_one_seed(self):
        d=create_descriptor(b'B',10**30)
        self.assertEqual(read_slice(d,0,16),b'B'*16)
        self.assertEqual(read_slice(d,10**30-16,16),b'B'*16)
    def test_end_boundary(self):
        d=create_descriptor(b'X',4)
        self.assertEqual(read_slice(d,3,10),b'X')
        self.assertEqual(read_slice(d,4,10),b'')
    def test_bad_input(self):
        with self.assertRaises(ValueError): create_descriptor(b'ab',10)
        d=create_descriptor(b'A',3)
        for o,c in [(-1,1),(4,1),(0,MAX_CHUNK+1)]:
            with self.assertRaises(ValueError): read_slice(d,o,c)
if __name__=='__main__':unittest.main()
