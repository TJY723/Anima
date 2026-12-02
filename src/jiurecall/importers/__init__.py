"""Chat history importers: turn exported files into neutral conversations for the core to ingest.

Parsers are pure functions (bytes in, ``ParsedFile`` out) with no database access,
so they can be unit-tested and reused by any host. ``ImportService`` in the core
decides who is who (speaker mapping) and writes raw events.
"""

from jiurecall.importers.base import FORMATS, ImportFormatError, ParsedConversation, ParsedFile, ParsedMessage, parse

__all__ = ["FORMATS", "ImportFormatError", "ParsedConversation", "ParsedFile", "ParsedMessage", "parse"]
