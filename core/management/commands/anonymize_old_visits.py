from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from core.models import Visit


class Command(BaseCommand):
    help = "Anonymize visitor identifiers older than seven days."

    RETENTION_PERIOD = timedelta(days=7)

    def handle(self, *args, **options):
        cutoff = timezone.now() - self.RETENTION_PERIOD
        anonymized = Visit.objects.filter(
            created_at__lt=cutoff,
            ip_address__isnull=False,
        ).update(
            ip_address=None,
            user_agent="",
            session_key=None,
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"Anonymized personal identifiers in {anonymized} visit record(s)."
            )
        )
