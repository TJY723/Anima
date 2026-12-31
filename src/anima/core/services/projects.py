"""Tasks belong to existing project namespaces and use the same grants as their memories."""

from __future__ import annotations

import json
from datetime import date
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PermissionDenied, PolicyViolation
from anima.core.ids import new_id
from anima.core.services.permissions import PermissionService


class TaskFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    stage: str = Field("", max_length=100)
    requirements: str = Field("", max_length=8000)
    handoff: str = Field("", max_length=8000)
    next_step: str = Field("", max_length=2000)
    progress: int = Field(0, ge=0, le=100)
    start_on: str | None = None
    due_on: str | None = None

    @field_validator("start_on", "due_on")
    @classmethod
    def check_date(cls, value: str | None) -> str | None:
        if value is not None and date.fromisoformat(value).isoformat() != value:
            raise ValueError("日期应为 YYYY-MM-DD")
        return value


class NewTask(TaskFields):
    title: str = Field(min_length=1, max_length=140)

    @model_validator(mode="after")
    def ordered_dates(self) -> NewTask:
        if self.start_on and self.due_on and self.start_on > self.due_on:
            raise ValueError("截止日期不能早于开始日期")
        return self


class TaskPatch(TaskFields):
    title: str | None = Field(None, min_length=1, max_length=140)
    revision: int = Field(ge=1, description="刚读取的当前版本，过期时请重新读取再合并")


class ProjectEdit(TaskPatch):
    project_id: str = Field(min_length=1)
    task_id: str = Field(min_length=1)


class Milestone(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=100)
    on: str | None = None

    @field_validator("on")
    @classmethod
    def valid_date(cls, value: str | None) -> str | None:
        return TaskFields.check_date(value)


class PlanEdit(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0, description="首次创建使用 0，修改时使用最新计划版本")
    steps: list[Milestone] = Field(min_length=2, max_length=12)
    current: int = Field(ge=0, description="当前阶段在 steps 中的位置，从 0 开始")

    @model_validator(mode="after")
    def check_steps(self) -> PlanEdit:
        if self.current >= len(self.steps):
            raise ValueError("当前位置超出阶段范围")
        if len({s.name for s in self.steps}) != len(self.steps):
            raise ValueError("请给每个阶段取不同的名称")
        dates = [s.on for s in self.steps if s.on]
        if dates != sorted(dates):
            raise ValueError("项目日期应按阶段先后排列")
        return self


_PLANS = (
    "SELECT v.*,CASE WHEN p.kind='user' THEN '项目主人' ELSE p.display_name END AS author"
    " FROM project_plan_versions v JOIN principals p ON p.id=v.author_id"
)


def _plan(row: Any) -> dict[str, Any]:
    data = dict(row)
    data["steps"] = json.loads(data.pop("steps_json"))
    return data


_ROWS = (
    "SELECT t.task_id AS id,t.*,CASE WHEN p.kind='user' THEN '项目主人' ELSE p.display_name END AS author"
    " FROM project_task_versions t"
    " JOIN principals p ON p.id=t.author_id"
)
_SELECT = _ROWS + " WHERE t.project_id=?"
_LATEST = (
    " AND NOT EXISTS (SELECT 1 FROM project_task_versions v WHERE v.project_id=t.project_id"
    " AND v.task_id=t.task_id AND v.revision>t.revision)"
)


class ProjectService:
    def __init__(self, db: Database, permissions: PermissionService) -> None:
        self.db = db
        self.permissions = permissions

    def _project(self, actor: str, pid: str, *, write: bool = False) -> dict[str, Any]:
        self.permissions.require(actor, pid, "write" if write else "read")
        # Older agents store their private memory in a project-kind namespace too.
        row = self.db.query_one(
            "SELECT id,title,created_at FROM namespaces WHERE id=? AND kind='project' AND owner_principal_id=?",
            (pid, self.permissions.owner_id),
        )
        if not row:
            raise NotFound("项目不存在")
        return {**dict(row), "can_write": self.permissions.can(actor, pid, "write")}

    def list_projects(self, actor: str) -> list[dict[str, Any]]:
        with self.db.tx():
            allowed = set(self.permissions.readable_namespaces(actor))
            return [
                {**dict(r), "can_write": self.permissions.can(actor, r["id"], "write")}
                for r in self.db.query(
                    "SELECT id,title,created_at FROM namespaces WHERE kind='project'"
                    " AND owner_principal_id=? ORDER BY rowid DESC",
                    (self.permissions.owner_id,),
                )
                if r["id"] in allowed
            ]

    def get(self, actor: str, pid: str) -> dict[str, Any]:
        with self.db.tx():
            project = self._project(actor, pid)
            project["plan"] = self._latest_plan(pid)
            if actor == self.permissions.owner_id:
                project["members"] = [
                    g for g in self.permissions.active_grants(namespace_id=pid) if g["principal_id"] != actor
                ]
            project["tasks"] = [
                dict(r)
                for r in self.db.query(
                    _SELECT + _LATEST + " ORDER BY t.completed_at IS NOT NULL, t.updated_at DESC, t.rowid DESC", (pid,)
                )
            ]
            return project

    def dashboard(self) -> list[dict[str, Any]]:
        """Owner view of active and archived tasks across all projects."""
        with self.db.tx():
            actor = self.permissions.owner_id
            projects = {
                r["id"]: {**dict(r), "members": [], "tasks": [], "plan": None}
                for r in self.db.query(
                    "SELECT id,title FROM namespaces WHERE kind='project' AND owner_principal_id=? ORDER BY rowid DESC",
                    (actor,),
                )
            }
            for g in self.permissions.active_grants():
                if g["namespace_id"] in projects and g["principal_id"] != actor:
                    projects[g["namespace_id"]]["members"].append(g)
            for r in self.db.query(
                _PLANS + " WHERE NOT EXISTS (SELECT 1 FROM project_plan_versions n"
                " WHERE n.project_id=v.project_id AND n.revision>v.revision)"
            ):
                if r["project_id"] in projects:
                    projects[r["project_id"]]["plan"] = _plan(r)
            for r in self.db.query(_ROWS + " WHERE 1=1" + _LATEST + " ORDER BY t.updated_at DESC,t.rowid DESC"):
                if r["project_id"] in projects:
                    projects[r["project_id"]]["tasks"].append(dict(r))
            return list(projects.values())

    def brief(self, actor: str) -> list[dict[str, Any]]:
        """What is being worked on, short enough to open every conversation with. The handoff itself is read with ``get``."""
        with self.db.tx():
            mine = {p["id"]: p for p in self.list_projects(actor)}
            found: dict[str, dict[str, Any]] = {}
            for t in self.db.query(_ROWS + " WHERE t.completed_at IS NULL" + _LATEST + " ORDER BY t.updated_at DESC,t.rowid DESC"):
                project = mine.get(t["project_id"])
                if not project or (t["project_id"] not in found and len(found) == 3):
                    continue
                tasks = found.setdefault(t["project_id"], {
                    "id": project["id"], "title": project["title"], "can_write": project["can_write"], "tasks": []})["tasks"]
                if len(tasks) < 2:
                    tasks.append({"title": t["title"], "progress": t["progress"], "next_step": t["next_step"][:200],
                                  "updated_by": " · ".join(filter(None, (t["author"], t["via"]))), "updated_at": t["updated_at"]})
            return list(found.values())

    def _latest_plan(self, pid: str) -> dict[str, Any] | None:
        row = self.db.query_one(_PLANS + " WHERE v.project_id=? ORDER BY v.revision DESC LIMIT 1", (pid,))
        return _plan(row) if row else None

    def plan_history(self, actor: str, pid: str) -> list[dict[str, Any]]:
        with self.db.tx():
            self._project(actor, pid)
            return [
                _plan(row) for row in self.db.query(_PLANS + " WHERE v.project_id=? ORDER BY v.revision DESC", (pid,))
            ]

    def save_plan(self, actor: str, pid: str, body: PlanEdit) -> dict[str, Any]:
        with self.db.tx() as c:
            self._project(actor, pid, write=True)
            if actor != self.permissions.owner_id:
                raise PermissionDenied("只有项目主人可以调整项目阶段")
            old = self._latest_plan(pid)
            if body.revision != (old["revision"] if old else 0):
                raise Conflict("项目阶段已有更新，请核对最新阶段后再修改")
            steps = [step.model_dump() for step in body.steps]
            if old and old["steps"] == steps and old["current"] == body.current:
                return old
            c.execute(
                "INSERT INTO project_plan_versions(project_id,revision,steps_json,current,author_id,updated_at)"
                " VALUES (?,?,?,?,?,?)",
                (pid, body.revision + 1, json.dumps(steps, ensure_ascii=False), body.current, actor, utcnow()),
            )
            return _plan(
                c.execute(_PLANS + " WHERE v.project_id=? AND v.revision=?", (pid, body.revision + 1)).fetchone()
            )

    def history(self, actor: str, pid: str, tid: str) -> list[dict[str, Any]]:
        with self.db.tx():
            self._project(actor, pid)
            rows = self.db.query(_SELECT + " AND t.task_id=? ORDER BY t.revision DESC", (pid, tid))
            if not rows:
                raise NotFound("任务不存在")
            return [dict(r) for r in rows]

    def save(self, actor: str, pid: str, body: NewTask | TaskPatch, tid: str | None = None,
             *, via: str = "") -> dict[str, Any]:
        # Serialize grant check, comparison and append. A second agent cannot
        # silently overwrite an update made since it read the handoff.
        with self.db.tx() as c:
            self._project(actor, pid, write=True)
            revision = 1
            completed = None
            if isinstance(body, TaskPatch):
                old = c.execute(_SELECT + " AND t.task_id=? ORDER BY t.revision DESC LIMIT 1", (pid, tid)).fetchone()
                if not old:
                    raise NotFound("任务不存在")
                if old["revision"] != body.revision:
                    raise Conflict("进度已有更新，请刷新后合并，当前输入尚未保存")
                changes = body.model_dump(exclude_unset=True, exclude={"revision", "project_id", "task_id"})
                if not changes:
                    raise PolicyViolation("请提供需要修改的任务字段")
                fields = {k: old[k] for k in NewTask.model_fields}
                try:
                    task = NewTask(**{**fields, **changes})
                except ValidationError as exc:
                    raise PolicyViolation(exc.errors()[0]["msg"]) from exc
                if task.model_dump() == fields:
                    return dict(old)
                revision = body.revision + 1
                completed = old["completed_at"]
            else:
                if actor != self.permissions.owner_id:
                    raise PermissionDenied("只有项目主人可以新建任务")
                task = body
                tid = new_id("task")
            now = utcnow()
            c.execute(
                "INSERT INTO project_task_versions(project_id,task_id,revision,title,stage,requirements,handoff,"
                " next_step,progress,start_on,due_on,completed_at,author_id,updated_at,via) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    pid,
                    tid,
                    revision,
                    task.title,
                    task.stage,
                    task.requirements,
                    task.handoff,
                    task.next_step,
                    task.progress,
                    task.start_on,
                    task.due_on,
                    (completed or now) if task.progress == 100 else None,
                    actor,
                    now,
                    via.strip()[:40],
                ),
            )
            return dict(c.execute(_SELECT + " AND t.task_id=? AND t.revision=?", (pid, tid, revision)).fetchone())
