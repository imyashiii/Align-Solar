# backend\.venv\Scripts\python.exe backend\manage.py reset_owner_access --username owner


from getpass import getpass

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from quotes.models import AccountProfile, SecurityAuditLog
from quotes.security import (
    get_or_create_owner_company,
    log_audit_event,
    revoke_user_sessions,
)

User = get_user_model()


class Command(BaseCommand):
    help = "Recover platform owner access from the server CLI, restore permissions, and revoke old sessions."

    def add_arguments(self, parser):
        parser.add_argument("--username", required=True, help="Platform owner username to recover")
        parser.add_argument("--password", help="New password (omit to enter securely interactively)")
        parser.add_argument(
            "--keep-sessions",
            action="store_true",
            help="Do not revoke existing owner sessions during recovery",
        )

    @transaction.atomic
    def handle(self, *args, **options):
        username = options["username"].strip()
        user = User.objects.filter(username=username).first()
        if user is None:
            raise CommandError(f"User '{username}' does not exist.")

        profile = getattr(user, "profile", None)
        if not user.is_superuser and (profile is None or profile.role != AccountProfile.ROLE_PLATFORM_OWNER):
            raise CommandError(f"User '{username}' is not a platform owner account.")

        password = options.get("password")
        if not password:
            password = getpass(f"New password for owner '{username}': ")
            confirm = getpass("Confirm new password: ")
            if password != confirm:
                raise CommandError("Passwords do not match.")
        if not password:
            raise CommandError("A non-empty password is required.")

        user.set_password(password)
        user.is_active = True
        user.is_superuser = True
        user.is_staff = True
        user.save()

        owner_company = get_or_create_owner_company()
        if profile is None:
            profile = AccountProfile.objects.create(
                user=user,
                role=AccountProfile.ROLE_PLATFORM_OWNER,
                company=owner_company,
                full_name="Platform Owner",
            )
        else:
            profile.role = AccountProfile.ROLE_PLATFORM_OWNER
            if profile.company_id is None:
                profile.company = owner_company
            profile.is_suspended = False
            profile.suspended_at = None
            profile.suspended_reason = ""
            profile.save()

        revoked = 0
        if not options["keep_sessions"]:
            revoked = revoke_user_sessions(
                user,
                reason="Owner access recovered via server CLI.",
                actor=user,
                actor_label="cli",
            )

        log_audit_event(
            SecurityAuditLog.EVENT_OWNER_RECOVERY,
            "Platform owner access recovered via server CLI command.",
            actor=user,
            actor_label="cli",
            target_user=user,
            target_company=profile.company,
            metadata={"revoked_sessions": revoked},
        )

        self.stdout.write(
            self.style.SUCCESS(
                f"Recovered owner access for '{username}' (revoked {revoked} session(s))."
            )
        )
