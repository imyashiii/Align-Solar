import secrets

from django.db import migrations


def backfill_proposals_to_owner_company(apps, schema_editor):
    Company = apps.get_model("quotes", "Company")
    Proposal = apps.get_model("quotes", "Proposal")

    owner_company = Company.objects.filter(is_owner_company=True).first()
    if owner_company is None:
        owner_company, created = Company.objects.get_or_create(
            name="AlignSolar",
            defaults={
                "is_owner_company": True,
                "contact_name": "Platform Owner",
            },
        )
        if not created and not owner_company.is_owner_company:
            owner_company.is_owner_company = True
            owner_company.save(update_fields=["is_owner_company"])

    for proposal in Proposal.objects.all().iterator():
        updated_fields = []
        if proposal.company_id is None:
            proposal.company = owner_company
            updated_fields.append("company")
        if not proposal.share_token:
            proposal.share_token = secrets.token_urlsafe(32)
            updated_fields.append("share_token")
        if updated_fields:
            proposal.save(update_fields=updated_fields)


def reverse_backfill(apps, schema_editor):
    Proposal = apps.get_model("quotes", "Proposal")
    Proposal.objects.update(company=None)


class Migration(migrations.Migration):

    dependencies = [
        ("quotes", "0002_company_proposal_created_by_proposal_share_enabled_and_more"),
    ]

    operations = [
        migrations.RunPython(backfill_proposals_to_owner_company, reverse_backfill),
    ]
