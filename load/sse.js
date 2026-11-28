// k6 soak of live updates (KICKOFF Phase 9 target: 10k concurrent SSE connections per region).
// Each virtual user holds one event stream open for HOLD seconds, like a studio tab.
// Run: k6 run -e API=... -e PROJECT=... -e TOKEN=... -e VUS=10000 -e HOLD=300 load/sse.js
// One k6 machine holds a few thousand streams; for 10k run it from 3 to 4 machines (k6 cloud or
// distributed). Watch /readyz sseConnections per instance and Redis CPU while it runs.
import http from "k6/http";
import { check } from "k6";

const API = __ENV.API || "http://localhost:4000";
const PROJECT = __ENV.PROJECT;
const VUS = Number(__ENV.VUS || 1000);
const HOLD = Number(__ENV.HOLD || 120);
const headers = __ENV.TOKEN
  ? { Authorization: `Bearer ${__ENV.TOKEN}`, Accept: "text/event-stream" }
  : {
      "x-dev-tenant-id": __ENV.DEV_TENANT,
      "x-dev-user-id": __ENV.DEV_USER,
      Accept: "text/event-stream",
    };

export const options = {
  scenarios: {
    streams: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "2m", target: VUS },
        { duration: `${HOLD}s`, target: VUS },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    // The stream opens (200) and stays open until the timeout ends it, without errors.
    checks: ["rate>0.99"],
  },
};

export default function () {
  const res = http.get(`${API}/v1/projects/${PROJECT}/events`, {
    headers,
    timeout: `${HOLD}s`,
    tags: { name: "events" },
  });
  // A held stream ends by our timeout (status 0 after receiving data) or a clean 200.
  check(res, {
    "stream opened": (r) =>
      r.status === 200 ||
      (r.status === 0 && String(r.body).includes(": ping")) ||
      r.error_code === 1050,
  });
}
