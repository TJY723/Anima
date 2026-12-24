"""Deterministic local retrieval stress test with labelled, synthetic target records.

Usage: python benchmarks/recall_quality.py --size 10000 --repeat 3
No credentials, network, real archives, or prior user data are read.
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import tempfile
import time
from pathlib import Path

from anima import Anima
from anima.core.secrets import MemorySecretStore

# (question, single intended personal record). Keep cases independent of ranking code.
TARGETS = (
    ("下次线性代数考试是几号", "已报名下次线性代数考试，日期定在十二月六日。"),
    ("我喜欢坐高铁哪个位置", "我喜欢坐高铁时选靠窗的位置。"),
    ("之前那个画展的海报设计", "青岚画展的海报设计选择了湖蓝色。"),
    ("蓝莓", "最常买的果酱是蓝莓口味。"),
    ("要买哪家烘焙店的面包？", "每周都去风铃烘焙店买黑麦面包。"),
    ("上次的陶艺课约在几点", "周三的陶艺课约在七点半。"),
    ("我的机械键盘是什么轴", "书桌上的机械键盘是茶轴。"),
    ("书签的颜色", "书签的颜色选浅绿色。"),
    ("我说过对话先给什么", "我说过对话先给结论，再解释原因。"),
    ("小组计划的提前截止时间", "小组计划的提前截止时间定在本周五。"),
    ("那条关于夜跑路线的约定", "夜跑路线的约定改成沿河慢跑。"),
    ("高中同学的别名", "高中同学的别名是白桦。"),
    ("个人项目的银河编号", "个人项目的银河编号用 S21。"),
    ("项目开发的音频插件", "音乐项目开发的音频插件在本地离线运行。"),
    ("项目开发 乌桕", "灯塔项目开发时挑选了乌桕作标志。"),
    ("跨平台项目交接的旧任务", "跨平台项目交接的旧任务移交给第二个工具。"),
    ("谁负责项目测试的长跑", "小路负责项目测试的长跑阶段。"),
    ("本周的项目周报 vega", "本周的项目周报标题是 Vega。"),
    ("Python 工具 parquet", "Python 工具使用 Parquet 保存实验快照。"),
    ("我的 C++ 笔记", "我的 C++ 笔记使用青色便签。"),
    ("VS Code 里用的缩进", "VS Code 里用的缩进是两个空格。"),
    ("git 分支命名", "git 分支命名从类别开始。"),
    ("project status milestone sapphire", "Project status moved to milestone Sapphire last Friday."),
    ("the last project review winner", "The last project review winner was a fountain pen concept."),
    ("Which project uses TypeScript?", "The Meridian project uses TypeScript and local storage."),
    ("project id KX4827", "Project ID KX4827 stands for our offline archive."),
    ("ai ui", "The AI UI should have a quiet night theme."),
    ("search_snapshot", "The import helper is called search_snapshot."),
    ("What do I take to the pottery workshop?", "I always take a linen apron to the pottery workshop."),
    ("Bicycle rack", "Bicycle rack 8 is near the atrium."),
    ("午后喝啥", "下午通常泡一杯热茶。"),
    ("How do I commute?", "My daily trip to work is by tram."),
)
NOISE = (
    "临时项目开发日志，下次同步准备常规周报。",
    "个人项目的记录暂存，查看当前默认模板。",
    "项目测试的初始结果标注在看板上。",
    "本周的项目周报已经通过初步确认。",
    "跨平台项目交接的日程还在讨论。",
    "Python 工具复核导出文件。",
    "我喜欢坐地铁到河边，路上看看报纸。",
    "上次的课程记录补充了课堂笔记。",
    "项目开发文档已按月存档。",
    "Project status is awaiting feedback from the design team.",
    "The last project review notes cover fonts and spacing.",
    "Which project should be prepared this week?",
    "Project ID is subject to confirmation.",
    "AI tools need a second look.",
    "UI review was postponed.",
    "临时训练计划的纸质稿正在排版。",
)


def run(size: int, repeat: int) -> dict:
    if size < len(TARGETS) or repeat < 1:
        raise ValueError("Supply at least 32 memories and one repeat")
    with tempfile.TemporaryDirectory(prefix="anima-bench-") as temp:
        path = Path(temp) / "mock"
        with Anima.open(path, secret_store=MemorySecretStore()) as a:
            reader = a.agents.create("Reader", share_global=True)["id"]
            private = a.agents.create("Other")["namespace_id"]
            expected = []
            space = a.global_namespace_id
            start = time.perf_counter()
            with a.db.tx():
                for i in range(size):
                    index = i - (size - len(TARGETS)) // 2
                    if 0 <= index < len(TARGETS):
                        expected.append(a.memories.add(a.owner_id, space, TARGETS[index][1]))
                    else:
                        a.memories.add(a.owner_id, space, f"{NOISE[i % len(NOISE)]} #{100000 + i}",
                                       importance=(i % 8 + 1) / 10)
            write_time = (time.perf_counter() - start) * 1000
            a.memories.add(a.owner_id, private, "不应透露的秘密参考号 Qz841")
            a.memories.add(a.owner_id, space, "历史项目旧编号 Wt213", temporal="expired")
            a.memories.add(a.owner_id, space, "个人展签暗号 Wq173", pinned=True)

        with Anima.open(path, secret_store=MemorySecretStore()) as a:
            times, ranks = [], []
            for loop in range(repeat):
                for i, (question, _) in enumerate(TARGETS):
                    start = time.perf_counter()
                    result = a.recall_grouped(reader, question, mode="eco", limit=5,
                                              include_knowledge=False, include_history=False)
                    times.append((time.perf_counter() - start) * 1000)
                    ids = [row["id"] for row in result["memories"]]
                    rank = 1 + ids.index(expected[i]) if expected[i] in ids else 0
                    if not loop:
                        ranks.append(rank)
                    else:
                        assert ranks[i] == rank, "Results changed without a content change"

            restricted = (
                ("秘密参考号", "Qz841", "dm"), ("历史项目旧编号", "Wt213", "dm"),
                ("个人展签暗号", "Wq173", "group"), ("", "Wq173", "public"),
            )
            leaks = sum(marker in json.dumps(a.recall_grouped(reader, q, audience=aud), ensure_ascii=False)
                        for q, marker, aud in restricted)
            return {"size": size, "queries": len(TARGETS), "repeat": repeat, "hit_at_1": ranks.count(1),
                    "hit_at_5": sum(bool(n) for n in ranks),
                    "mrr_at_5": round(statistics.mean(1/n if n else 0 for n in ranks), 3),
                    "missed": [TARGETS[i][0] for i, r in enumerate(ranks) if not r],
                    "not_first": [TARGETS[i][0] for i, r in enumerate(ranks) if r > 1],
                    "boundary_checks": len(restricted), "leaks": leaks, "insert_ms": round(write_time, 1),
                    "median_ms": round(statistics.median(times), 2),
                    "p95_ms": round(sorted(times)[math.ceil(len(times) * 0.95) - 1], 2)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--size", type=int, default=10_000)
    parser.add_argument("--repeat", type=int, default=3)
    args = parser.parse_args()
    print(json.dumps(run(args.size, args.repeat), ensure_ascii=False, indent=2))
