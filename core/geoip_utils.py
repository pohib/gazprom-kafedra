import logging
import os

import geoip2.database
from django.conf import settings

logger = logging.getLogger(__name__)


def get_location_from_ip(ip):
    db_path = getattr(settings, "GEOIP_PATH", None)
    if not db_path or not os.path.exists(db_path):
        logger.warning("GeoIP database file is unavailable.")
        return "Не определено", "Не определено"

    try:
        with geoip2.database.Reader(db_path) as reader:
            response = reader.city(ip)
            city = response.city.name or "Не определено"
            country = response.country.name or "Не определено"
            logger.debug("GeoIP location resolved: %s, %s", city, country)
            return city, country
    except (geoip2.errors.GeoIP2Error, OSError, ValueError) as exc:
        # Visitor IP addresses are intentionally omitted from application logs.
        logger.warning("GeoIP lookup failed (%s).", type(exc).__name__)
        return "Не определено", "Не определено"
