#!/usr/bin/env python3
"""Conservative fast-copy prototype: reflink, sparse extents, normal copy, verified cache."""
import argparse
import errno
import hashlib
import json
import os
import shutil
import stat
import tempfile
import time
from pathlib import Path
try:
    import fcntl
except ImportError:
    fcntl = None

FICLONE = 0x40049409  # Linux
BLOCK = 4 << 20

def data_ranges(fileobj, length):
    """Report data extents; unreported holes read as zeros on supporting filesystems."""
    if not hasattr(os,"SEEK_DATA"):
        raise OSError(errno.ENOTSUP,"SEEK_DATA unavailable")
    pos=0
    while pos<length:
        try: start=os.lseek(fileobj.fileno(),pos,os.SEEK_DATA)
        except OSError as exc:
            if exc.errno==errno.ENXIO: break
            raise
        if start>=length: break
        end=min(length,os.lseek(fileobj.fileno(),start,os.SEEK_HOLE))
        if end<=start: raise OSError(errno.EIO,"Invalid extent")
        yield start,end
        pos=end

def sparse_copy(src,dst,length):
    with open(src,"rb") as a,open(dst,"wb") as b:
        extents=list(data_ranges(a,length))
        for start,end in extents:
            a.seek(start);b.seek(start); left=end-start
            while left:
                chunk=a.read(min(BLOCK,left))
                if not chunk: raise OSError("Unexpected end of source")
                b.write(chunk);left-=len(chunk)
        b.truncate(length)

def digest(path):
    with open(path,"rb") as f: return hashlib.file_digest(f,"sha256").hexdigest()

def verify_sparse(a,b,length):
    """Exact logical comparison on sparse-capable FS: compare the union of data extents."""
    if os.stat(b).st_size!=length: return False
    with open(a,"rb") as x,open(b,"rb") as y:
        spans=sorted([*data_ranges(x,length),*data_ranges(y,length)])
        merged=[]
        for i,j in spans:
            if merged and i<=merged[-1][1]: merged[-1]=(merged[-1][0],max(j,merged[-1][1]))
            else: merged.append((i,j))
        for i,j in merged:
            x.seek(i);y.seek(i);left=j-i
            while left:
                take=min(BLOCK,left);p=x.read(take);q=y.read(take)
                if len(p)!=take or p!=q:return False
                left-=take
        return True

def fast_copy(source,destination,*,replace=False,expected_sha256=None,verify=True):
    src=Path(source).resolve(strict=True); dst=Path(destination).absolute()
    si=src.stat()
    if not stat.S_ISREG(si.st_mode) or src==dst or (dst.exists() and os.path.samefile(src,dst)):
        raise ValueError("Source must be a regular file distinct from destination")
    if expected_sha256 is not None:
        if len(expected_sha256)!=64 or any(c not in "0123456789abcdefABCDEF" for c in expected_sha256):
            raise ValueError("Expected SHA-256 must be 64 hex characters")
        expected_sha256=expected_sha256.lower()
    if dst.is_symlink(): raise ValueError("Destination symlink refused")
    if dst.exists():
        # A supplied trusted digest enables verified idempotent install/cache reuse.
        if expected_sha256 and dst.is_file() and dst.stat().st_size==si.st_size:
            start=time.perf_counter()
            if digest(dst)==expected_sha256:
                return {"method":"VERIFIED_CACHE_HIT","logical_bytes":si.st_size,"written_bytes":0,
                        "verified":True,"copy_seconds":0,"verify_seconds":time.perf_counter()-start}
        if not replace: raise FileExistsError(dst)
    dst.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".ars360-copy-",dir=dst.parent) as temp:
        stage=Path(temp)/"payload"
        start=time.perf_counter(); method="COPY"
        if fcntl is not None:
            try:
                with src.open("rb") as a,stage.open("wb") as b:fcntl.ioctl(b.fileno(),FICLONE,a.fileno())
                method="REFLINK"
            except OSError as exc:
                if exc.errno not in (errno.EXDEV,errno.EOPNOTSUPP,errno.ENOTTY,errno.EINVAL,errno.ENOSYS):
                    raise
        if method!="REFLINK":
            if getattr(si,"st_blocks",0)*512<si.st_size and hasattr(os,"SEEK_DATA"):
                try:sparse_copy(src,stage,si.st_size);method="SPARSE_EXTENTS"
                except OSError as exc:
                    if exc.errno not in (errno.ENOTSUP,errno.EINVAL,errno.ENOSYS,errno.EOPNOTSUPP):raise
                    # Do not silently materialize a huge sparse source.
                    raise OSError("Sparse-copy unavailable; refusing dense materialization") from exc
            else:shutil.copyfile(src,stage)
        copy_seconds=time.perf_counter()-start
        check=time.perf_counter()
        if verify or expected_sha256:
            if expected_sha256:
                ok=digest(src)==expected_sha256 and digest(stage)==expected_sha256
            elif method in ("SPARSE_EXTENTS","REFLINK") and getattr(si,"st_blocks",0)*512<si.st_size:
                ok=verify_sparse(src,stage,si.st_size)
            else:ok=digest(src)==digest(stage)
            if not ok: raise OSError("Integrity verification failed")
        else:ok=None
        after=src.stat()
        if (si.st_size,si.st_mtime_ns,si.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):
            raise OSError("Source changed during copy")
        verify_seconds=time.perf_counter()-check
        allocated=getattr(stage.stat(),"st_blocks",0)*512
        if replace:os.replace(stage,dst)
        else:os.link(stage,dst)
        return {"method":method,"logical_bytes":si.st_size,"source_allocated_bytes":getattr(si,"st_blocks",0)*512,
                "destination_allocated_bytes":allocated,"copy_seconds":copy_seconds,
                "verify_seconds":verify_seconds,"verified":ok,
                "warning":"Elapsed times exclude durable-device fsync; no guaranteed speedup for arbitrary dense data."}

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("source");p.add_argument("destination")
    p.add_argument("--replace",action="store_true");p.add_argument("--expected-sha256");p.add_argument("--no-verify",action="store_true")
    args=p.parse_args()
    print(json.dumps(fast_copy(args.source,args.destination,replace=args.replace,expected_sha256=args.expected_sha256,verify=not args.no_verify),indent=2))
if __name__=="__main__":main()
