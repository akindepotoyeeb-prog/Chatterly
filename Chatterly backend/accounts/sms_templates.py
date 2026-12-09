
from django.utils import timezone

from .models import VerificationCode


def get_sms_message(purpose, code, expiry_minutes=10):
    messages = {
        VerificationCode.Purpose.VERIFY_EMAIL: (
            f"Welcome to Chatterly! Your email verification code is "
            f"{code}. Expires in {expiry_minutes} minutes. "
            "Do not share this code."
        ),
        VerificationCode.Purpose.VERIFY_PHONE: (
            f"Chatterly: Your phone verification code is {code}. "
            f"Expires in {expiry_minutes} minutes. Do not share it."
        ),
        VerificationCode.Purpose.CHANGE_EMAIL: (
            f"Chatterly: Use {code} to confirm your new email address. "
            f"Expires in {expiry_minutes} minutes. "
            "If you did not request this, ignore this message."
        ),
        VerificationCode.Purpose.CHANGE_PHONE: (
            f"Chatterly: Use {code} to confirm your new phone number. "
            f"Expires in {expiry_minutes} minutes. "
            "Do not share this code."
        ),
        VerificationCode.Purpose.PASSWORD_RESET: (
            f"Chatterly password reset code: {code}. "
            f"Expires in {expiry_minutes} minutes. "
            "If you did not request this, ignore this message."
        ),
    }

    return messages.get(
        purpose,
        f"Chatterly security code: {code}. "
        f"Expires in {expiry_minutes} minutes. Do not share it.",
    )
