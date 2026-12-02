"""HTTP host for the JiuRecall core: REST API + bundled WebUI (standalone mode)."""

from jiurecall.server.app import create_app

__all__ = ["create_app"]
