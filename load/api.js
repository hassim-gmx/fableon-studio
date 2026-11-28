// k6 load test for the API (KICKOFF Phase 9 target: p95 under 300 ms).
// Run: k6 run -e API=https://api.example -e TOKEN=<session token> -e PROJECT=<project id> load/api.js
// Locally with AUTH_MODE=dev: -e DEV_TENANT=<tenant id> -e DEV_USER=<clerk user id> instead of TOKEN.
import http from "k6/http";
import { check, sleep } from "k6";

const API = __ENV.API || "http://localhost:4000";
const PROJECT = __ENV.PROJECT;
const headers = __ENV.TOKEN
  ? { Authorization: `Bearer ${__ENV.TOKEN}` }
  : { "x-dev-tenant-id": __ENV.DEV_TENANT, "x-dev-user-id": __ENV.DEV_USER };

export const options = {
  scenarios: {
    browse: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "1m", target: 200 },
        { duration: "3m", target: 1000 },
        { duration: "1m", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<300"],
    "http_req_duration{name:project}": ["p(95)<300"],
    "http_req_duration{name:boards}": ["p(95)<300"],
  },
};

// The reads a studio page makes; writes go through Temporal and are measured separately.
export default function () {
  const get = (path, name) => http.get(`${API}${path}`, { headers, tags: { name } });
  check(get("/v1/me", "me"), { "me 200": (r) => r.status === 200 });
  check(get(`/v1/projects?tab=all`, "projects"), { "projects 200": (r) => r.status === 200 });
  if (PROJECT) {
    check(get(`/v1/projects/${PROJECT}`, "project"), { "project 200": (r) => r.status === 200 });
    check(get(`/v1/projects/${PROJECT}/boards`, "boards"), {
      "boards 200": (r) => r.status === 200,
    });
    check(get(`/v1/projects/${PROJECT}/threads?status=open`, "threads"), {
      "threads 200": (r) => r.status === 200,
    });
  }
  check(get("/v1/notifications?limit=30", "notifications"), {
    "notifications 200": (r) => r.status === 200,
  });
  sleep(1 + Math.random() * 2);
}
