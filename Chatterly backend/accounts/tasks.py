import os
from celery import shared_task
from django.conf import settings

from .verification import deliver_verification_code


@shared_task(
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def _celery_send_verification_code_task(
    channel, destination, code, purpose,
):
    deliver_verification_code(
        channel=channel,
        destination=destination,
        code=code,
        purpose=purpose,
    )
    return "Verification code delivery completed."


class _SmartVerificationTask:
    """
    Preserves .delay() API (and unittest.mock patching in accounts.views)
    while executing synchronously when no Celery worker is running in
    free-tier deployments.
    """

    def __call__(self, channel, destination, code, purpose):
        return _celery_send_verification_code_task(
            channel, destination, code, purpose
        )

    def delay(self, channel, destination, code, purpose):
        use_broker = (
            os.getenv("CELERY_USE_BROKER", "False").strip().lower() == "true"
            and bool(getattr(settings, "CELERY_BROKER_URL", None))
        )
        if use_broker or getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
            return _celery_send_verification_code_task.delay(
                channel=channel,
                destination=destination,
                code=code,
                purpose=purpose,
            )
        deliver_verification_code(
            channel=channel,
            destination=destination,
            code=code,
            purpose=purpose,
        )
        return None


send_verification_code_task = _SmartVerificationTask()
