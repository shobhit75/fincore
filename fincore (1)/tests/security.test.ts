import request from "supertest";
import { createApp } from "../apps/api/src/app.js";

const app = createApp();
const cookieValue = (response: request.Response, name: string) => {
  const cookies = response.headers["set-cookie"];
  const list = Array.isArray(cookies) ? cookies : [cookies];
  return list.find((value: string) => value.startsWith(`${name}=`))?.split(';')[0];
};

describe("FinCore Project 2 security controls", () => {
  it("returns 409 for duplicate registration", async () => {
    const email = `duplicate-${Date.now()}@fincore.test`;
    const payload = { email, password: "DemoPass123!", fullName: "Duplicate Case", phone: "+1 415 555 0111" };
    await request(app).post("/api/v1/auth/register").send(payload).expect(201);
    const response = await request(app).post("/api/v1/auth/register").send(payload).expect(409);
    expect(response.body.error.code).toBe("EMAIL_EXISTS");
  });

  it("locks after repeated wrong passwords", async () => {
    const email = `lockout-${Date.now()}@fincore.test`;
    await request(app).post("/api/v1/auth/register").send({ email, password: "DemoPass123!", fullName: "Lockout Case", phone: "+1 415 555 0122" }).expect(201);
    for (let index = 0; index < 4; index += 1) await request(app).post("/api/v1/auth/login").send({ email, password: "wrong-password" }).expect(401);
    const response = await request(app).post("/api/v1/auth/login").send({ email, password: "wrong-password" }).expect(429);
    expect(response.body.error.code).toBe("ACCOUNT_LOCKED");
  });

  it("rejects state changes without CSRF and allows them with CSRF", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: "marcus.lee@fincore.test", password: "DemoPass123!" }).expect(200);
    const cookies = login.headers["set-cookie"];
    const csrf = login.body.data.csrfToken;
    await request(app).patch("/api/v1/customers/me").set("Cookie", cookies).send({ phone: "+1 646 555 0199" }).expect(403);
    await request(app).patch("/api/v1/customers/me").set("Cookie", cookies).set("X-CSRF-Token", csrf).send({ phone: "+1 646 555 0199" }).expect(200);
  });

  it("returns 403 for an operations endpoint called by a customer", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: "marcus.lee@fincore.test", password: "DemoPass123!" }).expect(200);
    const response = await request(app).get("/api/v1/operations/investigations/ping").set("Cookie", login.headers["set-cookie"]).expect(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });

  it("returns 404 when a customer opens another customer's wallet", async () => {
    const janeLogin = await request(app).post("/api/v1/auth/login").send({ email: "jane.park@fincore.test", password: "DemoPass123!" }).expect(200);
    const janeWallets = await request(app).get("/api/v1/wallets").set("Cookie", janeLogin.headers["set-cookie"]).expect(200);
    const marcusLogin = await request(app).post("/api/v1/auth/login").send({ email: "marcus.lee@fincore.test", password: "DemoPass123!" }).expect(200);
    await request(app).get(`/api/v1/wallets/${janeWallets.body.data.items[0].id}`).set("Cookie", marcusLogin.headers["set-cookie"]).expect(404);
  });

  it("revokes a session after refresh token reuse and logout blocks requests", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: "admin@fincore.test", password: "AdminConsole#42" }).expect(200);
    const oldRefresh = cookieValue(login, "fincore_refresh");
    const firstRefresh = await request(app).post("/api/v1/auth/refresh").set("Cookie", [oldRefresh!]).expect(200);
    expect(firstRefresh.body.success).toBe(true);
    const reuse = await request(app).post("/api/v1/auth/refresh").set("Cookie", [oldRefresh!]).expect(401);
    expect(reuse.body.error.code).toBe("REFRESH_REUSE");
    const sessionLogin = await request(app).post("/api/v1/auth/login").send({ email: "ops@fincore.test", password: "OpsConsole#42" }).expect(200);
    const csrf = sessionLogin.body.data.csrfToken;
    await request(app).post("/api/v1/auth/logout").set("Cookie", sessionLogin.headers["set-cookie"]).set("X-CSRF-Token", csrf).expect(200);
    await request(app).get("/api/v1/customers/me").set("Cookie", sessionLogin.headers["set-cookie"]).expect(401);
  });

  it("accepts an MFA code once and rejects reuse", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: "admin@fincore.test", password: "AdminConsole#42" }).expect(200);
    const cookies = login.headers["set-cookie"];
    const csrf = login.body.data.csrfToken;
    const challenge = await request(app).post("/api/v1/auth/mfa/challenge").set("Cookie", cookies).set("X-CSRF-Token", csrf).send({}).expect(201);
    await request(app).post("/api/v1/auth/mfa/verify").set("Cookie", cookies).set("X-CSRF-Token", csrf).send({ challengeId: challenge.body.data.challengeId, code: challenge.body.data.simulationCode }).expect(200);
    await request(app).post("/api/v1/auth/mfa/verify").set("Cookie", cookies).set("X-CSRF-Token", csrf).send({ challengeId: challenge.body.data.challengeId, code: challenge.body.data.simulationCode }).expect(401);
  });

  it("requires MFA on new sessions after the user enrolls MFA", async () => {
    const email = `mfa-gate-${Date.now()}@fincore.test`;
    const registration = await request(app).post("/api/v1/auth/register").send({
      email, password: "DemoPass123!", fullName: "MFA Gate", phone: "+1 415 555 0133",
    }).expect(201);
    const firstCookies = registration.headers["set-cookie"];
    const firstCsrf = registration.body.data.csrfToken;
    const firstChallenge = await request(app).post("/api/v1/auth/mfa/challenge")
      .set("Cookie", firstCookies).set("X-CSRF-Token", firstCsrf).send({}).expect(201);
    await request(app).post("/api/v1/auth/mfa/verify")
      .set("Cookie", firstCookies).set("X-CSRF-Token", firstCsrf)
      .send({ challengeId: firstChallenge.body.data.challengeId, code: firstChallenge.body.data.simulationCode }).expect(200);

    const nextLogin = await request(app).post("/api/v1/auth/login")
      .send({ email, password: "DemoPass123!" }).expect(200);
    expect(nextLogin.body.data.mfaRequired).toBe(true);
    const blocked = await request(app).get("/api/v1/customers/me")
      .set("Cookie", nextLogin.headers["set-cookie"]).expect(403);
    expect(blocked.body.error.code).toBe("MFA_REQUIRED");

    const csrf = nextLogin.body.data.csrfToken;
    const nextChallenge = await request(app).post("/api/v1/auth/mfa/challenge")
      .set("Cookie", nextLogin.headers["set-cookie"]).set("X-CSRF-Token", csrf).send({}).expect(201);
    await request(app).post("/api/v1/auth/mfa/verify")
      .set("Cookie", nextLogin.headers["set-cookie"]).set("X-CSRF-Token", csrf)
      .send({ challengeId: nextChallenge.body.data.challengeId, code: nextChallenge.body.data.simulationCode }).expect(200);
    await request(app).get("/api/v1/customers/me").set("Cookie", nextLogin.headers["set-cookie"]).expect(200);
  });
});
