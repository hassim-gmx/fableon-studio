# Temporal for the hackathon deploy: the single-binary server with its SQLite file on a Railway
# volume at /data. Reachable only on Railway's private network (no public domain), so it needs no
# auth of its own. HACKATHON-SHORTCUT: production uses Temporal Cloud (see docs/PROGRESS.md).
FROM temporalio/temporal:1.5.1
USER root
RUN mkdir -p /data
EXPOSE 7233
# Binds every address (IPv4 and IPv6) so the private network reaches it.
ENTRYPOINT ["temporal", "server", "start-dev", "--ip", "::", "--port", "7233", "--headless", "--db-filename", "/data/temporal.db", "--namespace", "default"]
