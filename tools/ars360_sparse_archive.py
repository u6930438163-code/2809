#!/usr/bin/env python3
"""Sparse-aware ZIP archive: metadata describes logical extent; only allocated data is encoded."""
import argparse,hashlib,json,os,tempfile,time,zipfile,zlib
from pathlib import Path
from ars360_fast_copy import data_ranges,BLOCK
MAX_DATA=8<<30
MAX_ENTRIES=8192

def choose_method(block,strategy):
    if strategy=="store":return zipfile.ZIP_STORED
    if strategy=="deflate":return zipfile.ZIP_DEFLATED
    if strategy!="adaptive":raise ValueError("Unknown compression strategy")
    # Sample distributed locations; this is a speed/ratio heuristic, not a proof of incompressibility.
    k=min(16384,len(block))
    sample=block[:k]+block[max(0,len(block)//2-k//2):len(block)//2+k//2]+block[-k:]
    return zipfile.ZIP_STORED if len(zlib.compress(sample,1))/len(sample)>=0.99 else zipfile.ZIP_DEFLATED

def compress(source, archive, *, strategy="deflate"):
    src=Path(source).resolve(strict=True); dst=Path(archive).absolute()
    if dst.exists() or dst==src:raise FileExistsError(dst)
    initial=src.stat();n=initial.st_size;entries=[];stored=0;stored_chunks=deflated_chunks=0
    start=time.perf_counter()
    with tempfile.TemporaryDirectory(dir=dst.parent,prefix=".ars360-archive-") as tmp:
        stage=Path(tmp)/"archive.zip"
        with src.open("rb") as f,zipfile.ZipFile(stage,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=1,allowZip64=True) as z:
            try: ranges=list(data_ranges(f,n))
            except OSError:
                if n>MAX_DATA:raise ValueError("Sparse detection unavailable; refusing huge dense read")
                ranges=[(0,n)]
            for a,b in ranges:
                f.seek(a);offset=a
                while offset<b:
                    block=f.read(min(BLOCK,b-offset))
                    if not block:raise OSError("Unexpected end of source")
                    if any(block):
                        stored+=len(block)
                        if stored>MAX_DATA or len(entries)>=MAX_ENTRIES:raise ValueError("Archive data budget exceeded")
                        name=f"chunk/{len(entries):05d}"
                        method=choose_method(block,strategy)
                        z.writestr(name,block,compress_type=method,compresslevel=1 if method==zipfile.ZIP_DEFLATED else None)
                        stored_chunks+=int(method==zipfile.ZIP_STORED);deflated_chunks+=int(method==zipfile.ZIP_DEFLATED)
                        entries.append({"name":name,"offset":str(offset),"length":len(block),"sha256":hashlib.sha256(block).hexdigest()})
                    offset+=len(block)
            z.writestr("manifest.json",json.dumps({"schema":"ARS360.sparse.zip.v1","logical_bytes":str(n),"entries":entries},separators=(",",":")))
        current=src.stat()
        if (initial.st_size,initial.st_mtime_ns,initial.st_ino)!=(current.st_size,current.st_mtime_ns,current.st_ino):raise OSError("Source changed during archive")
        os.link(stage,dst)
    return {"logical_bytes":n,"data_bytes":stored,"archive_bytes":dst.stat().st_size,"elapsed_seconds":time.perf_counter()-start,"entries":len(entries),"strategy":strategy,"stored_chunks":stored_chunks,"deflated_chunks":deflated_chunks}

def decompress(archive,destination):
    src=Path(archive).resolve(strict=True);dst=Path(destination).absolute()
    if dst.exists() or dst==src:raise FileExistsError(dst)
    start=time.perf_counter()
    with tempfile.TemporaryDirectory(dir=dst.parent,prefix=".ars360-restore-") as tmp:
        stage=Path(tmp)/"restored.bin"
        with zipfile.ZipFile(src) as z,stage.open("xb") as f:
            if len(z.infolist())>MAX_ENTRIES+1 or z.getinfo("manifest.json").file_size>4<<20:raise ValueError("Manifest budget exceeded")
            manifest=json.loads(z.read("manifest.json"))
            if manifest.get("schema")!="ARS360.sparse.zip.v1":raise ValueError("Unknown schema")
            n=int(manifest["logical_bytes"])
            if not 0<=n<=2**63-1:raise ValueError("Logical extent outside OS file range")
            entries=manifest["entries"]
            if not isinstance(entries,list) or len(entries)>MAX_ENTRIES:raise ValueError("Too many entries")
            pos=total=0
            for i,e in enumerate(entries):
                name,offset,length=e["name"],int(e["offset"]),e["length"]
                if name!=f"chunk/{i:05d}" or not isinstance(length,int) or not 1<=length<=BLOCK or offset<pos or offset+length>n:raise ValueError("Invalid extent")
                total+=length
                if total>MAX_DATA or z.getinfo(name).file_size!=length:raise ValueError("Data budget or size mismatch")
                data=z.read(name)
                if len(data)!=length or hashlib.sha256(data).hexdigest()!=e["sha256"]:raise ValueError("Corrupt chunk")
                f.seek(offset);f.write(data);pos=offset+length
            f.truncate(n)
        os.link(stage,dst)
    return {"logical_bytes":n,"data_bytes":total,"allocated_bytes":dst.stat().st_blocks*512,"elapsed_seconds":time.perf_counter()-start,"entries":len(entries)}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("action",choices=("compress","decompress"));p.add_argument("source");p.add_argument("destination");p.add_argument("--strategy",choices=("deflate","adaptive","store"),default="deflate")
    a=p.parse_args();print(json.dumps(compress(a.source,a.destination,strategy=a.strategy) if a.action=="compress" else decompress(a.source,a.destination),indent=2))
if __name__=="__main__":main()
