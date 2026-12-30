"""E5 倒伏数据集下载器：按分层抽样下载约 300 张 TIFF 并生成 subset_manifest.csv。

用法：
    python download_lodging_subset.py --workers 40 --sample 300

- 标注来自 Zenodo 3952422 的 Lodging_data.csv（CC BY 4.0）。
- 由于 Zenodo 单连接限速（约 40 KB/s），脚本用多线程 + Range 续传下载；
  只下载分层抽样子集（300/1248 张）用于课程原型，不下载全量约 2 GB 图像。
- 已验证的 TIFF 文件会跳过，大小不符或无法解码会重试。
"""
from __future__ import annotations

import argparse
import concurrent.futures
import csv
import os
import random
import time
import urllib.request
from pathlib import Path

import cv2
import numpy as np
import pandas as pd

BASE = Path(r"D:\datasets\wheat\lodging_e5")
CSV_PATH = BASE / "Lodging_data.csv"
IMG_DIR = BASE / "images"
MANIFEST = BASE / "subset_manifest.csv"
RECORD = "3952422"
URL_TMPL = f"https://zenodo.org/api/records/{RECORD}/files/plot_{{pid}}.tiff/content"


def build_manifest(sample_n: int = 300, seed: int = 42) -> pd.DataFrame:
    if MANIFEST.exists():
        df = pd.read_csv(MANIFEST)
        if len(df) == sample_n:
            return df
    df = pd.read_csv(CSV_PATH)
    df["Grade"] = df["Grade"].fillna("None")
    df["Area"] = df["Area"].fillna(0.0)
    classes = ["None", "Light", "Moderate", "Heavy"]
    counts = {"None": 90, "Light": 40, "Moderate": 85, "Heavy": 85}
    if sample_n != 300:
        counts = {"None": int(sample_n * 0.30), "Light": int(sample_n * 0.133), "Moderate": int(sample_n * 0.283)}
        counts["Heavy"] = sample_n - sum(counts.values())
    rng = random.Random(seed)
    parts = []
    for cls in classes:
        pool = sorted(df[df["Grade"] == cls]["Plot_ID"].astype(int).tolist())
        rng.shuffle(pool)
        chosen = sorted(pool[: counts[cls]])
        parts.append(df[df["Plot_ID"].isin(chosen)])
    sub = pd.concat(parts, ignore_index=True).sort_values("Plot_ID").reset_index(drop=True)
    # 按类别分层切分 70/15/15（固定随机种子）
    split_labels = []
    for cls in classes:
        ids = sub.index[sub["Grade"] == cls].tolist()
        r = random.Random(seed + 100 + classes.index(cls))
        r.shuffle(ids)
        n = len(ids)
        n_test = max(1, round(n * 0.15))
        n_val = max(1, round(n * 0.15))
        val = set(ids[:n_val])
        test = set(ids[n_val : n_val + n_test])
        for i in ids:
            split_labels.append((i, "val" if i in val else "test" if i in test else "train"))
    split_map = dict(split_labels)
    sub["split"] = [split_map[i] for i in range(len(sub))]
    sub.to_csv(MANIFEST, index=False, encoding="utf-8")
    print("manifest:", len(sub), sub["Grade"].value_counts().to_dict(), sub["split"].value_counts().to_dict(), flush=True)
    return sub


def fetch_sizes() -> dict[int, int]:
    import json

    cache = BASE / "zenodo_files.json"
    if not cache.exists():
        req = urllib.request.Request(f"https://zenodo.org/api/records/{RECORD}", headers={"User-Agent": "wheat-e5/1.0"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.loads(r.read().decode("utf-8"))
        cache.write_text(json.dumps(data), encoding="utf-8")
    else:
        data = json.loads(cache.read_text(encoding="utf-8"))
    sizes = {}
    for f in data["files"]:
        key = f["key"]
        if key.startswith("plot_") and key.endswith(".tiff"):
            sizes[int(key[5:-5])] = int(f["size"])
    return sizes


def valid_tiff(path: Path) -> bool:
    if not path.exists() or path.stat().st_size < 100000:
        return False
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    return img is not None and img.shape[0] > 100 and img.shape[1] > 300


def download_one(pid: int, expected: int, workers_tag: int = 0) -> tuple[int, bool, str]:
    out = IMG_DIR / f"plot_{pid}.tiff"
    if out.exists() and out.stat().st_size == expected and valid_tiff(out):
        return pid, True, "cached"
    out.parent.mkdir(parents=True, exist_ok=True)
    url = URL_TMPL.format(pid=pid)
    last_err = ""
    for attempt in range(6):
        try:
            have = out.stat().st_size if out.exists() else 0
            if have > expected:
                out.unlink()
                have = 0
            headers = {"User-Agent": "wheat-e5/1.0"}
            if have > 0:
                headers["Range"] = f"bytes={have}-"
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=45) as r:
                mode = "ab" if (have > 0 and getattr(r, "status", 200) == 206) else "wb"
                if mode == "wb":
                    have = 0
                with open(out, mode) as f:
                    while True:
                        chunk = r.read(1 << 15)
                        if not chunk:
                            break
                        f.write(chunk)
            if out.stat().st_size == expected and valid_tiff(out):
                return pid, True, f"ok a{attempt + 1}"
            last_err = f"size={out.stat().st_size if out.exists() else 0}/{expected}"
        except Exception as exc:  # noqa: BLE001
            last_err = repr(exc)[:160]
        time.sleep(1.5 + attempt)
    return pid, False, last_err


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=32)
    ap.add_argument("--sample", type=int, default=300)
    args = ap.parse_args()
    sub = build_manifest(args.sample)
    sizes = fetch_sizes()
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    # 复用之前测试下载到 tmp_par 或根目录的文件
    for pid in sub["Plot_ID"].astype(int):
        out = IMG_DIR / f"plot_{pid}.tiff"
        if out.exists():
            continue
        for old in (BASE / "tmp_par" / f"plot_{pid}.tiff", BASE / f"plot_{pid}.tiff"):
            if old.exists() and old.stat().st_size == sizes[pid] and valid_tiff(old):
                out.write_bytes(old.read_bytes())
                break
    todo = [int(p) for p in sub["Plot_ID"] if not ((IMG_DIR / f"plot_{p}.tiff").exists() and valid_tiff(IMG_DIR / f"plot_{p}.tiff"))]
    print(f"to_download={len(todo)} total_expected_MB={sum(sizes[p] for p in todo)/1e6:.1f}", flush=True)
    t0 = time.time()
    done = 0
    failed = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
        futures = {ex.submit(download_one, p, sizes[p]): p for p in todo}
        for fut in concurrent.futures.as_completed(futures):
            pid, ok, msg = fut.result()
            if ok:
                done += 1
            else:
                failed.append((pid, msg))
            if (done + len(failed)) % 10 == 0 or not ok:
                dt = time.time() - t0
                total_bytes = sum((IMG_DIR / f"plot_{p}.tiff").stat().st_size for p in todo if (IMG_DIR / f"plot_{p}.tiff").exists())
                print(f"progress {done}/{len(todo)} failed={len(failed)} MB={total_bytes/1e6:.1f} sec={dt:.0f} MBps={total_bytes/1e6/max(dt,0.1):.2f} last={msg}", flush=True)
    dt = time.time() - t0
    print(f"DONE ok={done + len([p for p in sub['Plot_ID'] if (IMG_DIR / f'plot_{p}.tiff').exists()])} failed={failed} sec={dt:.0f}", flush=True)
    (BASE / "download_failed.txt").write_text("\n".join(f"{p}:{m}" for p, m in failed), encoding="utf-8")


if __name__ == "__main__":
    main()
