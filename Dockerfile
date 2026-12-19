FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --system app \
    && useradd --system --gid app --home-dir /app --shell /usr/sbin/nologin app

WORKDIR /app

COPY requirements.txt .
RUN python -m pip install --no-cache-dir --upgrade pip \
    && python -m pip install --no-cache-dir -r requirements.txt \
    && python -m pip check

COPY --chown=app:app . .
# Windows Git checkouts may convert shell scripts to CRLF. Normalize the
# entrypoint before executing it so its shebang remains valid in Linux.
RUN sed -i 's/\r$//' /app/docker/entrypoint.sh \
    && chmod 755 /app/docker/entrypoint.sh \
    && mkdir -p /app/staticfiles /app/media /app/geoip \
    && chown -R app:app /app

# Entrypoint can initialize Render's persistent media mount as root, then
# drops privileges to the unprivileged app account. Compose overrides this
# with user: app for the VPS deployment.
USER root

EXPOSE 8000

ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["gunicorn", "myproject.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3", "--timeout", "60", "--error-logfile", "-"]
