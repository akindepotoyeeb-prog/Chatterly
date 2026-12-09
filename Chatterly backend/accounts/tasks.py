from celery import shared_task

from .verification import deliver_verification_code


@shared_task(
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)

def send_verification_code_task(
    channel, destination, code, purpose,
):
    deliver_verification_code(
        channel=channel,
        destination=destination,
        code=code,
        purpose=purpose,
    )

    return "Verification code delivery completed."



# docker run -d  '
#     --name chatterly-redis  '
#     --restart unless-stopped '
#     -p 127.0.0.1:6379:6379 '
#     redis:7-alpine