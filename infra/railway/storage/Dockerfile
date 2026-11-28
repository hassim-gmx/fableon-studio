# Image storage for the hackathon deploy: SeaweedFS's S3 gateway behind nginx (which answers CORS
# preflights for browser uploads). HACKATHON-SHORTCUT: production uses Cloudflare R2 (see
# docs/PROGRESS.md). Data lives on a Railway volume mounted at /data.
FROM chrislusf/seaweedfs:3.97
RUN apk add --no-cache nginx gettext
COPY nginx.conf.template /etc/nginx/storyforge.conf.template
COPY start.sh /start.sh
RUN chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
