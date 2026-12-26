#!/usr/bin/env python3
"""Virtual repeated-byte file. Logical capacity is arbitrary; only bounded chunks are generated."""
import argparse
import json
from pathlib import Path

MAX_CHUNK = 1 << 20

def create_descriptor(seed_bytes, length, *, empty_fill=0):
    if len(seed_bytes)>1 or not isinstance(length,int) or length<0 or not 0<=empty_fill<=255:
        raise ValueError("Expected 0 or 1 seed byte, nonnegative length and valid fill")
    return {"schema":"ARS360.virtual-byte.v1","logical_length_bytes":str(length),
            "fill_byte": (seed_bytes[0] if seed_bytes else empty_fill),
            "source_bytes":len(seed_bytes),"storage":"symbolic_repeat"}

def read_slice(descriptor, offset, count):
    if descriptor.get("schema")!="ARS360.virtual-byte.v1":
        raise ValueError("Unsupported descriptor")
    n=int(descriptor["logical_length_bytes"]); b=descriptor["fill_byte"]
    if n<0 or not isinstance(b,int) or not 0<=b<=255 or offset<0 or count<0 or count>MAX_CHUNK or offset>n:
        raise ValueError("Invalid slice or descriptor")
    return bytes([b])*min(count,n-offset)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="action",required=True)
    make=commands.add_parser("create");make.add_argument("seed",type=Path);make.add_argument("length",type=int);make.add_argument("manifest",type=Path)
    read=commands.add_parser("read");read.add_argument("manifest",type=Path);read.add_argument("offset",type=int);read.add_argument("count",type=int);read.add_argument("output",type=Path)
    a=parser.parse_args()
    if a.action=="create":
        with a.seed.open("rb") as f: seed=f.read(2)
        d=create_descriptor(seed,a.length)
        with a.manifest.open("x",encoding="utf-8") as f: json.dump(d,f,separators=(",",":"))
    else:
        d=json.loads(a.manifest.read_text())
        data=read_slice(d,a.offset,a.count)
        with a.output.open("xb") as f: f.write(data)

if __name__=="__main__":main()
