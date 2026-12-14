class AnimaError(Exception):
    """Base error."""


class InstanceLockedError(AnimaError):
    """The data directory is already opened by another Anima instance."""


class PermissionDenied(AnimaError):
    """The principal has no grant for the requested action."""


class PolicyViolation(AnimaError):
    """The write breaks a data rule (e.g. fiction written into the global space)."""


class NotFound(AnimaError):
    pass


class Conflict(AnimaError):
    """The requested change conflicts with another saved record."""


class ModelGatewayError(AnimaError):
    """Outbound model request failed or returned an unusable response."""


class ModelNotConfiguredError(ModelGatewayError):
    """No model provider/model is configured for the requested role."""


class BudgetExceededError(ModelGatewayError):
    """Configured daily outbound token budget has been reached."""
