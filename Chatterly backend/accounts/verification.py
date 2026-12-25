import secrets
import os
import requests
from datetime import timedelta, datetime

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core.mail import send_mail, EmailMultiAlternatives
from django.utils import timezone

from .models import VerificationCode

from django.template.loader import render_to_string

from .sms_templates import get_sms_message


CODE_EXPIRY_MINUTES = 10
MAX_CODE_ATTEMPTS = 5


def create_verification_code(
    user,
    purpose,
    channel,
    destination,
    target_value="",
):
    """Create a hashed, single-use verification code."""

    now = timezone.now()

    # Invalidate earlier, unused codes for the same purpose and channel.
    VerificationCode.objects.filter(
        user=user,
        purpose=purpose,
        channel=channel,
        consumed_at__isnull=True,
    ).update(consumed_at=now)

    code = f"{secrets.randbelow(1_000_000):06d}"

    VerificationCode.objects.create(
        user=user,
        purpose=purpose,
        channel=channel,
        destination=destination,
        code_hash=make_password(code),
        target_value=target_value,
        expires_at=now + timedelta(minutes=CODE_EXPIRY_MINUTES),
    )

    return code


def verify_code(user, purpose, channel, code):
    """Validate a code and consume it once it succeeds."""

    verification = (
        VerificationCode.objects.filter(
            user=user,
            purpose=purpose,
            channel=channel,
            consumed_at__isnull=True,
        )
        .order_by("-created_at")
        .first()
    )

    if verification is None:
        return None, "No active verification code was found."

    now = timezone.now()

    if verification.expires_at <= now:
        verification.consumed_at = now
        verification.save(update_fields=["consumed_at"])
        return None, "The verification code has expired."

    if verification.attempts >= MAX_CODE_ATTEMPTS:
        verification.consumed_at = now
        verification.save(update_fields=["consumed_at"])
        return None, "Too many attempts. Request a new code."

    verification.attempts += 1

    if not check_password(code, verification.code_hash):
        if verification.attempts >= MAX_CODE_ATTEMPTS:
            verification.consumed_at = now

        verification.save(update_fields=["attempts", "consumed_at"])
        return None, "The verification code is invalid."

    verification.consumed_at = now
    verification.save(update_fields=["attempts", "consumed_at"])

    return verification, None



def deliver_verification_code(channel, destination, code, purpose):
    """
    Deliver a code by email or print it to the development console for SMS.

    Replace the SMS development branch with a real SMS provider before launch.
    """
    if channel == VerificationCode.Channel.EMAIL:
        email_templates = {
            VerificationCode.Purpose.VERIFY_EMAIL: (
                "Verify your Chatterly email",
                "emails/email_verification.html",
                "Use this code to verify your email address and finish "
                "setting up your Chatterly account.",
            ),
            VerificationCode.Purpose.CHANGE_EMAIL: (
                "Confirm your new Chatterly email",
                "emails/change_email_verification.html",
                "Use this code to confirm the new email address for "
                "your Chatterly account.",
            ),
            VerificationCode.Purpose.PASSWORD_RESET: (
                "Reset your Chatterly password",
                "emails/email_password_reset_change.html",
                "Use this code to continue resetting your password.",
            ),
        }

        subject, template_name, message = email_templates.get(
            purpose,
            (
                "Your Chatterly security code",
                "emails/email_verification.html",
                "Use this code to complete your requested action.",
            ),
        )

        html_content = render_to_string(
            template_name,
            {
                "code": code,
                "expiry_minutes": CODE_EXPIRY_MINUTES,
                "current_year": datetime.now().year,
            },
        )

        text_content = (
            f"{subject}\n\n{message}\n\n"
            f"Your code is: {code}\n"
            f"It expires in {CODE_EXPIRY_MINUTES} minutes.\n\n"
            "If you did not request this, ignore this email.\n"
            "This is an automated email. Please do not reply."
        )

        brevo_api_key = os.getenv("BREVO_API_KEY", "").strip()
        if brevo_api_key:
            sender_email = (
                os.getenv("BREVO_SENDER_EMAIL", "").strip()
                or settings.DEFAULT_FROM_EMAIL
            )
            sender_name = os.getenv("BREVO_SENDER_NAME", "Chatterly").strip()
            brevo_url = "https://" + "https://brevo.com"
            response = requests.post(
                brevo_url,

                headers={
                    "api-key": brevo_api_key,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                json={
                    "sender": {"name": sender_name, "email": sender_email},
                    "to": [{"email": destination}],
                    "subject": subject,
                    "htmlContent": html_content,
                    "textContent": text_content,
                },
                timeout=15,
            )
            if not response.ok:
                print("BREVO ERROR:", response.status_code, response.text, flush=True)
         
            response.raise_for_status()
        else:
            email = EmailMultiAlternatives(
                subject=subject,
                body=text_content,
                from_email=settings.DEFAULT_FROM_EMAIL,
                to=[destination],
            )
            email.attach_alternative(html_content, "text/html")
            email.send(fail_silently=False)


    elif channel == VerificationCode.Channel.SMS:
        api_key = os.getenv("TERMII_API_KEY")
        base_url = os.getenv(
            "TERMII_BASE_URL",
            "https://api.ng.termii.com",
        ).rstrip("/")
        sender_id = os.getenv("TERMII_SENDER_ID")

        if not api_key or not sender_id:
            raise RuntimeError(
                "Termii API key and sender ID must be configured."
            )

        sms_message = get_sms_message(
            purpose=purpose,
            code=code,
            expiry_minutes=CODE_EXPIRY_MINUTES,
        )

        response = requests.post(
            f"{base_url}/api/sms/send",
            json={
                "api_key": api_key,
                "to": destination.lstrip("+"),
                "from": sender_id,
                "sms": sms_message,
                "type": "plain",
                "channel": "generic",
            },
            timeout=20,
        )

        response.raise_for_status()

    else:
        raise ValueError("Unsupported verification channel.")
