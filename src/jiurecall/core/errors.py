class JiuRecallError(Exception):
    """Base error."""


class InstanceLockedError(JiuRecallError):
    """The data directory is already opened by another JiuRecall instance."""


class PermissionDenied(JiuRecallError):
    """The principal has no grant for the requested action."""


class PolicyViolation(JiuRecallError):
    """The write breaks a data rule (e.g. fiction written into the global space)."""


class NotFound(JiuRecallError):
    pass
