# ARS-360 Media Scale & Virtual File
These independent Python CLI tools are deterministic helpers; pixel resampling uses FFmpeg, not a trained super-resolution model. The ARS-360 relation is the coordinate mapping between source and destination grids; no claim is made that missing information can be uniquely recovered.

## Media scale
Install Python 3 and FFmpeg/ffprobe. Use a new destination:
```sh
python tools/ars360_media_upscale.py image input.jpg output.png --resolution 8k --method lanczos
python tools/ars360_media_upscale.py video input.mp4 output.mkv --resolution 16k --method lanczos
python tools/ars360_media_upscale.py image input.jpg cover.jpg --resolution 8k --fit long-edge
```
Default canvas: 7680×4320 (8K UHD) or 15360×8640 (16K UHD), aspect ratio preserved with letterboxing. Long-edge mode preserves aspect ratio with even dimensions. Output PNG/JPEG for stills and lossless FFV1 in Matroska for video. Full video preserves the first picture stream and mapped audio streams where compatible; frame-limited tests omit audio. 16K FFV1 playback depends on decoder/memory. FFmpeg sample format conversion is not a guarantee of lossless conversion relative to the source. Peak RSS is Linux child process maximum, elapsed time excludes probing/metrics. Test synthetic chart: 8K source -> FHD area -> 8K nearest/bilinear/Lanczos. 16K and 8K video tests are two-frame synthetic clips, not throughput claims. No untrusted shell command interpolation; resource requirements remain large, especially video. No automatic overwrite unless explicitly requested.

## Virtual file
```sh
python tools/ars360_virtual_file.py create seed.bin 1000000000000000000000000000000 manifest.json
python tools/ars360_virtual_file.py read manifest.json 999999999999999999999999999984 16 tail.bin
```
A zero-byte source selects the declared zero-fill rule, one-byte source repeats that byte. Length and rule are additional metadata. The manifest is NOT a materialized quettabyte file; only bounded chunks (max 1 MiB per read) are calculated. There is no largest mathematical finite extent; physical file limits are filesystem-dependent.

Run 10 Python unit tests: `python -m unittest discover -s tools -p 'test_ars360_*.py' -v`.

## Fast copy and cache
```sh
python tools/ars360_fast_copy.py source.bin destination.bin
python tools/ars360_fast_copy.py artifact.bin installed.bin --expected-sha256 <trusted_sha256>
```
Tries Linux copy-on-write FICLONE when supported; uses SEEK_DATA/SEEK_HOLE to copy only allocated extents in sparse files; otherwise falls back to shutil.copyfile. Default integrity verification uses SHA-256 for dense files, exact union-of-data-extents comparison for sparse files (holes read as zero). A trusted digest enables verification and reuse of an already-installed file. This is a local artifact cache mechanism, not a package manager or automated installer. No overwrite by default. Symbolic/sparse speedups do not apply to arbitrary dense data; no claim of durable disk speed since timing excludes fsync. In the ext4 test FICLONE was not supported. The 1 TB test file contained three 1 MiB random extents and logical zeros elsewhere; an arbitrary dense 1 TB file was not tested.
Run 14 Python unit tests, including 4 fast-copy tests: `python -m unittest discover -s tools -p 'test_ars360_*.py' -v`.

## Sparse Archive and adaptive compression
```sh
python tools/ars360_sparse_archive.py compress source.bin file.zip --strategy adaptive
python tools/ars360_sparse_archive.py decompress file.zip restored.bin
```
The ZIP contains a manifest and independently checksummed extents. Holes are rebuilt using sparse writes. Adaptive strategy compares compression of a 16 KiB sample from three positions, choosing STORE (no compression) if sample ratio is >= 0.99; otherwise level-1 DEFLATE. This is a heuristic trading ratio for speed, not an optimal compressibility theorem. Limits: 8 GiB materialized extent data, 8192 entries, 4 MiB chunks; never overwrite existing outputs. A logical 1 TB sparse file and dense 1 GB/5 GB random files were tested; whole-file random compression may expand.

## Digital Reasoner: input rules and principles
```sh
python tools/ars360_digital_reasoner.py --principles compression
python tools/ars360_digital_reasoner.py '{"bytes":"1000000000000","bytes_per_second":"1000000000"}'
```
Principles-only mode queries a declared knowledge base with no observation, file read or web lookup. Analysis mode applies exact rational arithmetic with premises and provenance, flags contradictions and marks empirical claims HOLD. Limited to the explicitly defined digital rules, not a universal discovery oracle. 24 Python unit tests + 39 previous TypeScript unit tests.
