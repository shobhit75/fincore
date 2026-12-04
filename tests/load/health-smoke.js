import http from "k6/http";
import { check, sleep } from "k6";

const baseUrl = (__ENV.FINCORE_BASE_URL || "").replace(/\/$/, "");
if (!baseUrl) throw new Error("FINCORE_BASE_URL is required");

export const options = {
  vus: 3,
  duration: "20s",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<800"],
  },
};

export default function () {
  const response = http.get(`${baseUrl}/api/health`);
  check(response, {
    "health endpoint returns 200": (r) => r.status === 200,
    "health payload reports ok": (r) => {
      try { return JSON.parse(r.body).status === "ok"; } catch { return false; }
    },
  });

  const readiness = http.get(`${baseUrl}/api/ready`);
  check(readiness, {
    "readiness endpoint returns 200": (r) => r.status === 200,
    "readiness payload confirms database and migrations": (r) => {
      try {
        const body = JSON.parse(r.body);
        return body.ready === true
          && body.components?.database === "READY"
          && body.components?.migrations === "CURRENT";
      } catch {
        return false;
      }
    },
  });
  sleep(1);
}
