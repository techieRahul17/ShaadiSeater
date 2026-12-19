"""The planner says what they want in plain words, and the assistant turns it into seating changes.

``understand`` never changes a plan. It returns checked actions, and the page sends those through
the ordinary solve workflow, so every hard rule is still verified there.
"""

from .service import understand

__all__ = ["understand"]
