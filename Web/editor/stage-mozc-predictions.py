#!/usr/bin/env python3
"""Derive a bounded local prefix/correction lexicon from the same Mozc source
revision used by the pinned hechima build. No user data is involved."""
import hashlib, heapq, json, re, sys, urllib.request
from pathlib import Path

REV="3f235b4eb6fcff7d14ef5f0fb8ee56de7ee4c732"
BASE=f"https://raw.githubusercontent.com/google/mozc/{REV}/"
D="src/data/dictionary_oss/"
SHAS=[
"18077adc553a7c806b8e7132aa1b088a76a091e0","a071ed32a0c5020effb8a5e53812685dafd4fcb3",
"db389435d802266ff2842c1bee5ee209b7fd2316","375d770e7580e2ee252c0f3ac05f02db4dda9ddc",
"ced2557863bf47a2e44de3e8ff98c7579d23e8b4","21318521c410943713bf0d7070b8c6ed37cddad9",
"aa19a78e7ca4038906e7d4bd4ef35e0b20c4e5f9","4b1945ace2266da167d955c4d64eb60fc75a804b",
"0122cc7da90ef6e9e771304a0d05369df59dd46a","86766b8cc97dcb85fabb15a9258e4d9129584137"]
def fetch(path,sha):
    with urllib.request.urlopen(BASE+path,timeout=90) as r:
        data=r.read(10_000_001)
    digest=hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest()
    if digest!=sha: raise RuntimeError(f"Blob mismatch {path}: {digest}")
    return data.decode("utf-8")
dest=Path(sys.argv[1]);dest.mkdir(parents=True,exist_ok=True)
license_text=fetch("LICENSE","15ef0f074d90c3856c3202a9ab1a8a349ae57570")
readme=fetch(D+"README.txt","3e6b1d878d2538388d6a201b742f46f3c7f93adb")
blocked={s.strip() for s in fetch(D+"suggestion_filter.txt","a55f71acaf5136132e24bfd933c17a54a6d859bc").splitlines() if s.strip() and not s.startswith("#")}
filters=[]
for line in fetch(D+"dictionary_filter.tsv","6d95d600517e5b5d8ece33c862bd72a211ef4755").splitlines():
    if line and not line.startswith("#"):
        key,value=line.split("\t",1);filters.append((re.compile(key),re.compile(value)))
kana=re.compile(r"[ぁ-ゖー]{2,24}")
def rows():
    for i,sha in enumerate(SHAS):
        raw=fetch(D+f"dictionary{i:02}.txt",sha)
        for line in raw.splitlines():
            parts=line.split("\t")
            if len(parts)<5:continue
            reading,_,_,cost,surface=parts[:5]
            if not kana.fullmatch(reading) or not surface or len(surface)>32 or surface in blocked:continue
            if any(k.fullmatch(reading) and v.fullmatch(surface) for k,v in filters):continue
            try:c=int(cost)
            except ValueError:continue
            yield (c,reading,surface)
        print(f"Verified prediction dictionary shard {i:02}")
# Bounded lexicon of low lexical cost. Keep the least costly distinct entries,
# not a second segmentation engine or a language model.
best=heapq.nsmallest(150_000,rows())
seen=set();counts={};out=[]
for cost,reading,surface in best:
    identity=(reading,surface)
    if identity in seen or counts.get(reading,0)>=4:continue
    seen.add(identity);counts[reading]=counts.get(reading,0)+1
    out.append([reading,surface,cost])
    if len(out)>=80_000:break
out.sort(key=lambda x:(x[0],x[2],x[1]))
if not out:raise RuntimeError("Empty prediction lexicon")
(dest/"prediction-index.json").write_text(json.dumps({"schema":"gesture-ime.mozc-lexicon.v1","revision":REV,"entries":out},ensure_ascii=False,separators=(",",":")),encoding="utf-8")
(dest/"MOZC_DICTIONARY_LICENSE.txt").write_text(license_text+"\n\n"+readme,encoding="utf-8")
print(f"Prediction lexicon: {len(out)} entries")
