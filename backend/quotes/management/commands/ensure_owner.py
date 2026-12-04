import os
from getpass import getpass

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from quotes.models import AccountProfile
from quotes.security import get_or_create_owner_company

User = get_user_model()


class Command(BaseCommand):
    help = "Create or verify the permanent platform owner account (never exposed to public signup)."

    def add_arguments(self, parser):
        parser.add_argument("--username", default=os.environ.get("ALIGNSOLAR_OWNER_USERNAME", "owner"))
        parser.add_argument("--email", default=os.environ.get("ALIGNSOLAR_OWNER_EMAIL", "owner@alignsolar.local"))
        parser.add_argument("--full-name", default=os.environ.get("ALIGNSOLAR_OWNER_NAME", "Platform Owner"))
        parser.add_argument("--password", default=os.environ.get("ALIGNSOLAR_OWNER_PASSWORD"))
        parser.add_argument(
            "--if-configured",
            action="store_true",
            help="Skip creation silently if ALIGNSOLAR_OWNER_PASSWORD is not set.",
        )

    @transaction.atomic
    def handle(self, *args, **options):
        username = options["username"].strip()
        email = options["email"].strip()
        full_name = options["full_name"].strip()
        password = options["password"]

        existing = User.objects.filter(username=username).first()
        if options["if_configured"] and not password and existing is None:
            self.stdout.write("Skipping ensure_owner: ALIGNSOLAR_OWNER_PASSWORD is not set.")
            return

        owner_company = get_or_create_owner_company()

        if existing is None:
            if not password:
                password = getpass("Enter initial platform owner password: ")
                confirm = getpass("Confirm platform owner password: ")
                if password != confirm:
                    raise CommandError("Passwords do not match.")
            if not password:
                raise CommandError("Password is required to create the platform owner account.")
            user = User.objects.create_superuser(
                username=username,
                email=email,
                password=password,
            )
            created = True
        else:
            user = existing
            created = False
            user.is_superuser = True
            user.is_staff = True
            user.is_active = True
            if email and user.email != email:
                user.email = email
            if password:
                user.set_password(password)
            user.save()

        profile, _ = AccountProfile.objects.get_or_create(
            user=user,
            defaults={
                "role": AccountProfile.ROLE_PLATFORM_OWNER,
                "company": owner_company,
                "full_name": full_name,
            },
        )
        profile.role = AccountProfile.ROLE_PLATFORM_OWNER
        if profile.company_id is None:
            profile.company = owner_company
        if full_name:
            profile.full_name = full_name
        profile.is_suspended = False
        profile.suspended_at = None
        profile.suspended_reason = ""
        profile.save()

        action_label = "Created" if created else "Verified"
        self.stdout.write(
            self.style.SUCCESS(
                f"{action_label} permanent platform owner '{user.username}' (company: {owner_company.name})."
            )
        )
