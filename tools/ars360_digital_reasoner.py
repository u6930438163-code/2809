#!/usr/bin/env python3
"""ARS-360 Digital Reasoner: forward-chaining exact digital rules, provenance and unknowns."""
import argparse,json,re
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Callable

@dataclass(frozen=True)
class Rule:
    name:str
    requires:tuple[str,...]
    target:str
    calculate:Callable
    basis:str

RULES=(
    Rule("BYTE_TO_BIT",("bytes",),"bits",lambda b:8*b,"8 bits per byte"),
    Rule("BITS_TO_BYTES",("bits",),"bytes",lambda b:b/8,"B = bit count / 8"),
    Rule("TRANSFER_TIME",("bytes","bytes_per_second"),"transfer_seconds_lower_bound",lambda b,r:b/r,"Time = bytes/rate, before overhead"),
    Rule("PIXELS",("width","height"),"pixels",lambda w,h:w*h,"Raster contains width × height pixel positions"),
    Rule("TARGET_PIXELS",("target_width","target_height"),"target_pixels",lambda w,h:w*h,"Target raster area"),
    Rule("PIXEL_RATIO",("pixels","target_pixels"),"pixel_ratio",lambda p,t:t/p,"Ratio of target and original pixel counts"),
    Rule("RASTER_BYTES",("pixels","bits_per_pixel"),"uncompressed_raster_bytes",lambda p,b:p*b/8,"Uncompressed raster payload, excludes headers/stride"),
    Rule("TARGET_RASTER_BYTES",("target_pixels","bits_per_pixel"),"target_uncompressed_bytes",lambda p,b:p*b/8,"Uncompressed target payload, excludes headers/stride"),
    Rule("FRAME_PAYLOAD",("target_uncompressed_bytes","frames"),"target_frame_payload_bytes",lambda b,n:b*n,"Uncompressed target bytes per frame × frame count"),
    Rule("HOLE_BYTES",("bytes","data_extent_bytes"),"logical_hole_bytes",lambda n,d:n-d,"Declared logical length minus data extent length"),
    Rule("SPARSE_RATIO",("bytes","data_extent_bytes"),"logical_to_extent_ratio",lambda n,d:n/d,"Ratio, not physical copy speed; defined for nonzero extent bytes"),
    Rule("ARCHIVE_RATIO",("bytes","archive_bytes"),"compression_ratio",lambda n,a:n/a,"Measured input bytes / archive bytes"),
    Rule("MEASURED_RATE",("bytes","measured_seconds"),"logical_bytes_per_second",lambda n,t:n/t,"Logical throughput; may not equal bytes physically moved"),
)
POSITIVE={"bytes_per_second","width","height","target_width","target_height","bits_per_pixel","archive_bytes","measured_seconds"}
WHOLE={"bytes","bits","width","height","target_width","target_height","bits_per_pixel","frames","data_extent_bytes","archive_bytes"}
KNOWN_INPUTS=set(WHOLE)|POSITIVE|{"data_extent_bytes","frames"}
TARGETS={r.target for r in RULES}
def number(value):
    if isinstance(value,bool) or not isinstance(value,(str,int)):
        raise ValueError("Numeric inputs must be integer or decimal strings; no binary floats")
    if len(str(value))>257 or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", str(value)):raise ValueError("Expected bounded nonnegative decimal notation")
    q=Fraction(value)
    if q<0:raise ValueError("Negative input not allowed")
    return q
def exact(q):
    return str(q.numerator) if q.denominator==1 else f"{q.numerator}/{q.denominator}"
def analyze(raw):
    if not isinstance(raw,dict):raise ValueError("Expected object")
    if set(raw)-KNOWN_INPUTS-TARGETS:raise ValueError("Unknown properties; supported: "+", ".join(sorted(KNOWN_INPUTS|TARGETS)))
    facts={k:number(v) for k,v in raw.items()}
    for k,q in facts.items():
        if k in POSITIVE and q<=0:raise ValueError(k+" must be positive")
        if k in WHOLE and q.denominator!=1:raise ValueError(k+" must be an integer")
    if "bytes" in facts and "data_extent_bytes" in facts and facts["data_extent_bytes"]>facts["bytes"]:raise ValueError("Extent bytes exceed logical length")
    provenance={k:{"status":"GIVEN","value":exact(v)} for k,v in facts.items()};conflicts=[];seen=set()
    changed=True
    while changed:
        changed=False
        for r in RULES:
            if r.name in seen or not all(k in facts for k in r.requires):continue
            seen.add(r.name)
            try: value=r.calculate(*(facts[k] for k in r.requires))
            except ZeroDivisionError:continue
            if r.target in facts:
                if facts[r.target]!=value:
                    conflicts.append({"target":r.target,"given_or_derived":exact(facts[r.target]),"rule_result":exact(value),"rule":r.name})
                continue
            facts[r.target]=value;provenance[r.target]={"status":"DERIVED","value":exact(value),"rule":r.name,"inputs":list(r.requires),"basis":r.basis};changed=True
    if "bytes" in facts and "data_extent_bytes" in facts and facts["data_extent_bytes"]>facts["bytes"]:
        conflicts.append({"target":"data_extent_bytes","rule":"EXTENT_NOT_ABOVE_LENGTH"})
    return {"facts":provenance,"verdict":"CONFLICT" if conflicts else "CONSISTENT","conflicts":conflicts,
            "unknown_targets":sorted(TARGETS-set(facts)),
            "checks":[
               {"claim":"Exact lossless compression ratio before measurement","status":"HOLD","test":"Measure an archive made with the selected codec against source length and verify reconstruction."},
               {"claim":"Native detail recovered by image upscaling","status":"HOLD","test":"Compare to an independently provided high-resolution reference."},
               {"claim":"Actual copy or installation speed","status":"HOLD","test":"Benchmark physical I/O, cache state, allocation and integrity verification."}],
            "scope":"Exact conditional rules in supported digital domains; no automatic discovery of arbitrary facts, no external code execution."}
PRINCIPLES={
 "compression": [
  {"rule":"LOSSLESS_INVERSE","statement":"D(C(x)) = x for valid inputs; C must be injective.","implication":"Verification compares restored content with original; inverse functions may have different computational costs."},
  {"rule":"COUNTING_BOUND","statement":"There are 2^n bit strings of length n and only 2^n-1 shorter strings.","implication":"No lossless compressor can make every n-bit input shorter."},
  {"rule":"STRUCTURE","statement":"A generator plus sufficient parameters can represent a structured family.","implication":"Use a known rule, sparse extent map, or verified codec; do not assume arbitrary inputs are compressible."}],
 "copy":[{"rule":"TRANSFER_BOUND","statement":"T >= N/R at maximum sustained physical throughput R.","implication":"Copying only extents or a verified descriptor avoids materializing holes or generator output, not transfer of unknown bytes."}],
 "media":[{"rule":"RASTER","statement":"P = w*h; uncompressed payload = P*b/8.","implication":"More pixels do not imply recovery of native detail."}],
 "virtual":[{"rule":"GENERATOR","statement":"For known b and N, f(i)=b for 0<=i<N.","implication":"A finite descriptor defines the entire repeated-byte virtual file. N is additional metadata."}],
 "logic":[{"rule":"CONSEQUENCE","statement":"A conclusion is entailed if every model of the premises satisfies it.","implication":"Without sufficient premises mark the claim HOLD; contradiction is not evidence."}],
}
def query_principles(topic="all"):
    if topic!="all" and topic not in PRINCIPLES:raise ValueError("Unsupported topic: "+topic)
    return {"mode":"PRINCIPLES_ONLY","observations_used":0,"topics":PRINCIPLES if topic=="all" else {topic:PRINCIPLES[topic]},
            "numeric_rules":[{"rule":r.name,"inputs":list(r.requires),"target":r.target,"basis":r.basis} for r in RULES],
            "scope":"Conditional reasoning from declared rules only; no file reading, network access or benchmark in this mode."}
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("input",nargs="?",default="{}",help="JSON object or @filename");p.add_argument("--principles",choices=("all",*PRINCIPLES.keys()));args=p.parse_args();arg=args.input
    if args.principles:
        print(json.dumps(query_principles(args.principles),indent=2));return
    raw=json.loads(Path(arg[1:]).read_text() if arg.startswith("@") else arg)
    print(json.dumps(analyze(raw),indent=2))
if __name__=="__main__":main()
