#!/usr/bin/env bash
# Run the API and the worker side by side; if either stops, stop the container so Railway restarts
# it (both are stateless, and Temporal resumes any work that was in flight).
set -u
(cd /app/api && node --enable-source-maps dist/main.js) &
(cd /app/worker && node --enable-source-maps dist/main.js) &
wait -n
echo "A process stopped; restarting the container." >&2
exit 1
