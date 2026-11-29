#!/bin/sh
# Start SeaweedFS (master, volume, filer and S3 gateway) on /data, create the bucket, then serve
# nginx in front. Credentials come from S3_ACCESS_KEY and S3_SECRET_KEY, never from the image.
set -eu
: "${S3_ACCESS_KEY:?set S3_ACCESS_KEY}" "${S3_SECRET_KEY:?set S3_SECRET_KEY}" "${S3_BUCKET:?set S3_BUCKET}"
: "${ALLOWED_ORIGIN:?set ALLOWED_ORIGIN}" "${PORT:=9000}"
export PORT ALLOWED_ORIGIN
mkdir -p /data /etc/seaweedfs
cat > /etc/seaweedfs/s3.json <<JSON
{"identities":[{"name":"storyforge","credentials":[{"accessKey":"${S3_ACCESS_KEY}","secretKey":"${S3_SECRET_KEY}"}],"actions":["Admin","Read","Write","List","Tagging"]}]}
JSON
weed server -dir=/data -ip=127.0.0.1 -ip.bind=127.0.0.1 -s3 -s3.port=8333 \
  -s3.config=/etc/seaweedfs/s3.json -master.volumeSizeLimitMB=256 -volume.max=0 &
for i in $(seq 1 90); do
  wget -qO- http://127.0.0.1:9333/cluster/healthz >/dev/null 2>&1 && break
  sleep 1
done
# The filer can come up after the master; retry until the bucket is really listed.
for i in $(seq 1 60); do
  printf 's3.bucket.create -name %s\n' "$S3_BUCKET" | weed shell -master=127.0.0.1:9333 >/dev/null 2>&1 || true
  printf 's3.bucket.list\n' | weed shell -master=127.0.0.1:9333 2>/dev/null | grep -q "$S3_BUCKET" && break
  sleep 2
done
# Deleted files only give their disk space back when a volume is compacted. SeaweedFS waits for 30%
# garbage by default, which a small hosted disk can never afford, so compact at boot and then every
# 10 minutes at a 5% threshold. Compaction copies live files only; nothing live is removed.
(
  while true; do
    printf 'lock\nvolume.vacuum -garbageThreshold 0.05\nunlock\n' \
      | weed shell -master=127.0.0.1:9333 >/dev/null 2>&1 || true
    sleep 600
  done
) &
envsubst '${PORT} ${ALLOWED_ORIGIN}' < /etc/nginx/storyforge.conf.template > /etc/nginx/nginx.conf
exec nginx -g 'daemon off;'
