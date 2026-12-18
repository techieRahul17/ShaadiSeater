"""Step Functions task Lambdas: one per state in infra/statemachine/solve.asl.json.

They take the workflow state as the Lambda event and return the next state.
All logic lives in ``seating.steps``; these only wire in DynamoDB.
"""

from __future__ import annotations

import os
from functools import lru_cache

from common.plans_repo import DynamoPlanRepository
from seating import steps


@lru_cache(maxsize=1)
def _repo() -> DynamoPlanRepository:
    return DynamoPlanRepository(os.environ["PLANS_TABLE"])


def validate_handler(event: dict, context: object = None) -> dict:
    return steps.validate(event, previous_loader=_repo().load_assignments)


def feasibility_handler(event: dict, context: object = None) -> dict:
    return steps.feasibility(event)


def seed_handler(event: dict, context: object = None) -> dict:
    return steps.seed(event)


def refine_handler(event: dict, context: object = None) -> dict:
    return steps.refine_try(event)


def finalize_handler(event: dict, context: object = None) -> dict:
    return steps.finalize(event, saver=_repo().save)
