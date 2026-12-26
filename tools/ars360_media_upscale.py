#!/usr/bin/env python3
"""ARS-360 media scaler: geometric coordinate mapping + FFmpeg resampling.
Requires Python 3, ffmpeg and ffprobe. It does not infer unavailable original detail.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
try:
    import resource
except ImportError:
    resource = None
from pathlib import Path

TARGETS = {"8k": (7680, 4320), "16k": (15360, 8640)}
FILTERS = {"nearest": "neighbor", "bilinear": "bilinear", "bicubic": "bicubic", "lanczos": "lanczos"}


def probe(path):
    command = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
               "stream=width,height,codec_name,pix_fmt,nb_frames,avg_frame_rate:format=duration",
               "-of", "json", str(path)]
    data = json.loads(subprocess.check_output(command, text=True))
    if not data.get("streams"):
        raise ValueError("No video/image stream found")
    return data["streams"][0]


def target_size(width, height, resolution, fit):
    if width <= 0 or height <= 0:
        raise ValueError("Invalid media size")
    tw, th = TARGETS[resolution]
    if fit == "canvas":
        return tw, th
    if fit != "long-edge":
        raise ValueError("Unknown aspect-ratio policy")
    # Keep aspect ratio, with even dimensions for standard video chroma layouts.
    if width >= height:
        return tw, max(2, 2 * round(height * tw / width / 2))
    return max(2, 2 * round(width * tw / height / 2)), tw


def scaler_filter(width, height, method, fit):
    if method not in FILTERS:
        raise ValueError("Unknown scaling method")
    flag = FILTERS[method]
    if fit == "canvas":
        return (f"scale={width}:{height}:flags={flag}:force_original_aspect_ratio=decrease:"
                f"force_divisible_by=2,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1")
    return f"scale={width}:{height}:flags={flag},setsar=1"


def upscale(source, destination, *, mode, resolution, method="lanczos", fit="canvas",
            frames=None, overwrite=False, threads=2):
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise RuntimeError("Install ffmpeg and ffprobe first")
    source, destination = Path(source).resolve(), Path(destination).resolve()
    if not source.is_file() or source == destination:
        raise ValueError("Source must be a readable file distinct from destination")
    if mode not in ("image", "video"):
        raise ValueError("Unknown media mode")
    if not 1 <= threads <= 8 or frames is not None and not 1 <= frames <= 100000:
        raise ValueError("Invalid thread/frame limit")
    if destination.exists() and not overwrite:
        raise FileExistsError(destination)
    if mode == "image" and destination.suffix.lower() not in (".png", ".jpg", ".jpeg"):
        raise ValueError("Image output must be PNG or JPEG")
    if mode == "video" and destination.suffix.lower() != ".mkv":
        raise ValueError("Lossless FFV1 video output requires .mkv")
    incoming = probe(source)
    w, h = target_size(incoming["width"], incoming["height"], resolution, fit)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".ars360-", dir=destination.parent) as tmp:
        staged = Path(tmp) / destination.name
        command = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-n",
                   "-threads", str(threads), "-i", str(source), "-map", "0:v:0",
                   "-filter_threads", "1", "-vf", scaler_filter(w, h, method, fit)]
        if mode == "image":
            command += ["-frames:v", "1", "-an"]
            if destination.suffix.lower() in (".jpg", ".jpeg"):
                command += ["-c:v", "mjpeg", "-q:v", "2"]
            else:
                command += ["-c:v", "png", "-compression_level", "3"]
        else:
            # FFV1 + Matroska: lossless research output, not a promise of universal 16K playback.
            command += ["-map", "0:a?", "-c:a", "copy", "-c:v", "ffv1", "-level", "3",
                        "-slicecrc", "1", "-pix_fmt", "yuv444p"]
            if frames is not None:
                command += ["-frames:v", str(frames)]
                # A frame-limited benchmark is not an audio-preserving full clip export.
                command += ["-an"]
        command += ["-threads", str(threads), str(staged)]
        start = time.perf_counter()
        subprocess.run(command, check=True)
        elapsed = time.perf_counter() - start
        outgoing = probe(staged)
        if (outgoing["width"], outgoing["height"]) != (w, h):
            raise RuntimeError("Output dimensions failed verification")
        size = staged.stat().st_size
        if overwrite:
            staged.replace(destination)
        else:
            # Atomic no-clobber publication in the same filesystem.
            os.link(staged, destination)
    return {"input": incoming, "output": outgoing, "method": method, "fit": fit,
            "elapsed_seconds": round(elapsed, 6), "output_bytes": size,
            "pixel_ratio": w * h / (incoming["width"] * incoming["height"]),
            "peak_child_rss_kib_linux": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss if resource and sys.platform.startswith("linux") else None,
            "scope": "spatial resampling only; newly sampled pixels are estimates, not recovered facts"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("image", "video"))
    parser.add_argument("source")
    parser.add_argument("destination")
    parser.add_argument("--resolution", choices=TARGETS, required=True)
    parser.add_argument("--method", choices=FILTERS, default="lanczos")
    parser.add_argument("--fit", choices=("canvas", "long-edge"), default="canvas")
    parser.add_argument("--frames", type=int, help="Optional video frame limit for testing")
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--overwrite", action="store_true")
    args = vars(parser.parse_args())
    source, destination = args.pop("source"), args.pop("destination")
    try:
        print(json.dumps(upscale(source, destination, **args), indent=2))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f"ARS-360 upscale: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
