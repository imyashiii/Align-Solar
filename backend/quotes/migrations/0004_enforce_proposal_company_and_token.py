import django.db.models.deletion
from django.db import migrations, models

import quotes.models


class Migration(migrations.Migration):

    dependencies = [
        ("quotes", "0003_backfill_owner_company"),
    ]

    operations = [
        migrations.AlterField(
            model_name="proposal",
            name="company",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name="proposals",
                to="quotes.company",
            ),
        ),
        migrations.AlterField(
            model_name="proposal",
            name="share_token",
            field=models.CharField(
                default=quotes.models.generate_share_token,
                editable=False,
                max_length=64,
                unique=True,
            ),
        ),
    ]
