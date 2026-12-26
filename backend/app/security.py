"""Password hashing, phone normalization, session tokens and login throttling."""

import hashlib
import re
import secrets
import threading
import time
from collections import defaultdict, deque

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_hasher = PasswordHasher()  # argon2id with the library's current recommended parameters

# Verified against when the phone is unknown, so both paths take the same time
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))

MIN_PASSWORD_LENGTH = 8


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def validate_new_password(password: str) -> str | None:
    """Returns an error message (Hebrew, shown to the user) or None if acceptable."""
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"הסיסמה חייבת לכלול לפחות {MIN_PASSWORD_LENGTH} תווים."
    if password.isdigit() and len(set(password)) <= 2:
        return "הסיסמה פשוטה מדי."
    return None


_PHONE_DIGITS = re.compile(r"\D")


def normalize_phone(phone: str) -> str:
    """Digits only; an international +972 prefix becomes the local leading 0."""
    digits = _PHONE_DIGITS.sub("", phone or "")
    if digits.startswith("972") and len(digits) in (11, 12):
        digits = "0" + digits[3:]
    return digits


def is_valid_israeli_phone(phone: str) -> bool:
    digits = normalize_phone(phone)
    return 9 <= len(digits) <= 10 and digits.startswith("0")


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class IpRateLimiter:
    """Sliding one-minute window of login attempts per client IP (in-process)."""

    def __init__(self) -> None:
        self._attempts: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window_seconds: float = 60.0) -> bool:
        """Records an attempt; returns False when the limit is exceeded."""
        now = time.monotonic()
        with self._lock:
            q = self._attempts[key]
            while q and now - q[0] > window_seconds:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._attempts.clear()


login_ip_limiter = IpRateLimiter()
