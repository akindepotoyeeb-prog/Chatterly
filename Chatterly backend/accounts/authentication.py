from datetime import timedelta

from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.tokens import AccessToken


class VerificationToken(AccessToken):
    token_type = "verification"
    lifetime = timedelta(hours=1)


class VerificationJWTAuthentication(JWTAuthentication):
    token_class = VerificationToken

    def get_validated_token(self, raw_token):
        try:
            return self.token_class(raw_token)
        except TokenError as error:
            raise InvalidToken({
                "detail": "Verification token is invalid or expired.",
                "code": "token_not_valid",
            }) from error
