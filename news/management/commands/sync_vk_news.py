from django.core.management.base import BaseCommand

from news.services import sync_vk_news


class Command(BaseCommand):
    help = "Synchronize public news from the configured VK community."

    def handle(self, *args, **options):
        synced = sync_vk_news()
        self.stdout.write(self.style.SUCCESS(f"VK synchronization completed; processed {synced} post(s)."))
