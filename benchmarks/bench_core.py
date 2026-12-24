"""Standalone reproducible core benchmark for Anima (real local latency & DB footprint).

Run:
    python benchmarks/bench_core.py
    python benchmarks/bench_core.py --json
"""

from __future__ import annotations

import argparse
import json
import random
import tempfile
import time
from array import array
from pathlib import Path

from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.vectors import dot, pack_unit_vector, unpack_vector


def _database_bytes(core: Anima) -> int:
    # File size alone omits committed pages still in the WAL.
    return core.db.query_one("PRAGMA page_count")[0] * core.db.query_one("PRAGMA page_size")[0]


def run_benchmarks() -> dict[str, object]:
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        data_dir = root / "data"
        backup_zip = root / "full_backup.zip"
        restore_dir = root / "restored"

        with Anima.open(data_dir, secret_store=MemorySecretStore()) as core:
            sid = core.characters.create("BenchSoul", share_global=False)
            ns = core.characters.get(sid)["character_namespace_id"]
            topics = [
                "服务器部署 Caddy 反代",
                "海边灯塔初雪画展约定",
                "Python TypeScript 架构测试",
                "咖啡乌龙茶芒果过敏偏好",
                "小说世界观设定笔记",
            ]

            t0 = time.perf_counter()
            for i in range(1000):
                core.memories.add(
                    core.owner_id,
                    ns,
                    f"记忆样本#{i}：{topics[i % len(topics)]}，补充说明第{i}条。",
                    importance=0.5 + (i % 5) * 0.1,
                )
            insert_1k_ms = round((time.perf_counter() - t0) * 1000, 1)
            db_1k_kb = round(_database_bytes(core) / 1024, 1)

            # Warm + measure Eco recall at 1,000 memories
            core.recall.recall(sid, "服务器部署 Caddy", mode="eco")
            t1 = time.perf_counter()
            for _ in range(20):
                r1 = core.recall.recall(sid, "服务器部署 Caddy", mode="eco", include_knowledge=True, include_history=True)
            eco_1k_ms = round(((time.perf_counter() - t1) * 1000) / 20, 2)

            for i in range(1000, 5000):
                core.memories.add(
                    core.owner_id,
                    ns,
                    f"记忆样本#{i}：{topics[i % len(topics)]}，补充说明第{i}条。",
                    importance=0.5 + (i % 5) * 0.1,
                )
            db_5k_mb = round(_database_bytes(core) / (1024 * 1024), 2)

            # Warm + measure Eco recall at 5,000 memories
            core.recall.recall(sid, "服务器部署 Caddy", mode="eco")
            t2 = time.perf_counter()
            for _ in range(20):
                core.recall.recall(sid, "服务器部署 Caddy", mode="eco", include_knowledge=True, include_history=True)
            eco_5k_ms = round(((time.perf_counter() - t2) * 1000) / 20, 2)

            # Use production cosine scoring on normalized, independently generated rows.
            rng = random.Random(42)

            def sample() -> array:
                return unpack_vector(pack_unit_vector([rng.uniform(-1, 1) for _ in range(1024)]))

            q = sample()
            vecs_2k = [sample() for _ in range(2000)]
            t3 = time.perf_counter()
            _ = [dot(q, v) for v in vecs_2k]
            vec_2k_1024d_ms = round((time.perf_counter() - t3) * 1000, 2)

            vecs_10k = vecs_2k + [sample() for _ in range(8000)]
            t4 = time.perf_counter()
            _ = [dot(q, v) for v in vecs_10k]
            vec_10k_1024d_ms = round((time.perf_counter() - t4) * 1000, 2)

            tb0 = time.perf_counter()
            core.archive.export_full_backup(backup_zip)
            backup_ms = round((time.perf_counter() - tb0) * 1000, 1)

            tr0 = time.perf_counter()
            core.archive.restore_full_backup(backup_zip, restore_dir)
            restore_ms = round((time.perf_counter() - tr0) * 1000, 1)

            return {
                "insert_1k_ms": insert_1k_ms,
                "db_1k_kb": db_1k_kb,
                "eco_1k_ms": eco_1k_ms,
                "eco_tokens": r1["compiled_context"]["estimated_tokens"],
                "eco_5k_ms": eco_5k_ms,
                "db_5k_mb": db_5k_mb,
                "vec_2k_1024d_ms": vec_2k_1024d_ms,
                "vec_10k_1024d_ms": vec_10k_1024d_ms,
                "backup_5k_ms": backup_ms,
                "restore_5k_ms": restore_ms,
            }


def main() -> int:
    parser = argparse.ArgumentParser(description="Anima reproducible core benchmark")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    res = run_benchmarks()
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        for k, v in res.items():
            print(f"{k}: {v}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
