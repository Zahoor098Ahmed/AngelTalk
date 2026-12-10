import request from "supertest";
import { v4 as uuidv4 } from "uuid";
import { Express } from "express";
import { setupTestDb, clearTestDb, teardownTestDb } from "./test-helpers";
import { User } from "../src/models/User";
import { PasswordReset } from "../src/models/PasswordReset";
import { isMailConfigured, sendMail } from "../src/common/mailer";
import { env } from "../src/config/env";

jest.mock("../src/common/mailer", () => ({ isMailConfigured: jest.fn(() => true), sendMail: jest.fn().mockResolvedValue(undefined) }));
// these tests send more sign-in requests than one visitor is allowed
jest.mock("express-rate-limit", () => () => (_req: unknown, _res: unknown, next: () => void) => next());
const mail = sendMail as jest.Mock;

describe("Forgot password", () => {
  let app: Express;
  beforeAll(async () => {
    app = await setupTestDb();
  });
  afterEach(async () => {
    mail.mockClear();
    await clearTestDb();
  });
  afterAll(async () => {
    await teardownTestDb();
  });

  const post = (path: string, body: object) => request(app).post(`/api/v1/auth/${path}`).send(body);
  const signUp = async () => {
    const email = `reset-${uuidv4()}@test.com`;
    const res = await post("register", { email, password: "OldPass123", fullName: "Reset Parent", country: "Pakistan", childLimit: 1, termsAccepted: true });
    expect(res.status).toBe(201);
    return { email, token: res.body.data.accessToken as string, refreshToken: res.body.data.refreshToken as string };
  };
  const lastCode = () => (mail.mock.calls[mail.mock.calls.length - 1][0].text as string).match(/\b\d{6}\b/)![0];
  const wrongFor = (code: string) => (code === "000000" ? "111111" : "000000");

  it("emails a code that sets a new password once and signs out old devices", async () => {
    const { email, token, refreshToken } = await signUp();
    // the old session is in use, so the server has it cached
    expect((await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`)).status).toBe(200);

    expect((await post("forgot-password", { email: email.toUpperCase() })).status).toBe(200);
    expect(mail.mock.calls[0][0].to).toBe(email);
    const code = lastCode();
    expect(JSON.stringify(await PasswordReset.find().lean())).not.toContain(code);

    expect((await post("reset-password", { email, code, newPassword: "NewPass456" })).status).toBe(200);
    expect((await post("login", { email, password: "OldPass123" })).status).toBe(401);
    const login = await post("login", { email, password: "NewPass456" });
    expect(login.status).toBe(200);
    expect((await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${login.body.data.accessToken}`)).status).toBe(200);

    expect((await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`)).status).toBe(401);
    expect((await post("refresh", { refreshToken })).status).toBe(401);
    expect((await post("reset-password", { email, code, newPassword: "Again1234" })).status).toBe(400);
  });

  it("gives the same answer for an email without an account, and sends nothing", async () => {
    const { email } = await signUp();
    const known = await post("forgot-password", { email });
    mail.mockClear();
    const unknown = await post("forgot-password", { email: "nobody@test.com" });
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(mail).not.toHaveBeenCalled();
  });

  it("stops accepting even the right code after five wrong tries", async () => {
    const { email } = await signUp();
    await post("forgot-password", { email });
    const code = lastCode();
    await Promise.all(Array.from({ length: 5 }, () => post("reset-password", { email, code: wrongFor(code), newPassword: "NewPass456" })));
    expect((await post("reset-password", { email, code, newPassword: "NewPass456" })).status).toBe(400);
    expect((await post("login", { email, password: "OldPass123" })).status).toBe(200);
  });

  it("refuses an expired code and a weak new password", async () => {
    const { email } = await signUp();
    await post("forgot-password", { email });
    const code = lastCode();
    expect((await post("reset-password", { email, code, newPassword: "weak" })).status).toBe(422);
    await PasswordReset.updateMany({}, { codeExpiresAt: new Date(Date.now() - 1000) });
    expect((await post("reset-password", { email, code, newPassword: "NewPass456" })).status).toBe(400);
  });

  it("sends at most one email a minute and five an hour", async () => {
    const { email } = await signUp();
    await post("forgot-password", { email });
    await post("forgot-password", { email });
    expect(mail).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 7; i++) {
      await PasswordReset.updateMany({}, { lastSentAt: new Date(Date.now() - 61_000) });
      await post("forgot-password", { email });
    }
    expect(mail).toHaveBeenCalledTimes(5);
  });

  it("writes the email in Arabic for Arabic parents", async () => {
    const { email } = await signUp();
    await post("forgot-password", { email, language: "ar-SA" });
    expect(mail.mock.calls[0][0].subject).toContain("كلمة المرور");
  });

  it("returns the code only on a development server without email, never on a live one", async () => {
    const { email } = await signUp();
    expect((await post("forgot-password", { email })).body.data).toBeNull(); // email set up: never in the answer

    (isMailConfigured as jest.Mock).mockReturnValue(false);
    const nodeEnv = env.NODE_ENV;
    try {
      const dev = await post("forgot-password", { email });
      expect(dev.body.data.developmentCode).toMatch(/^\d{6}$/);
      env.NODE_ENV = "production";
      const live = await post("forgot-password", { email });
      expect(live.status).toBe(503);
      expect(JSON.stringify(live.body)).not.toMatch(/\d{6}/);
    } finally {
      env.NODE_ENV = nodeEnv;
      (isMailConfigured as jest.Mock).mockReturnValue(true);
    }
  });

  it("testing phase switch: a live server lets parents reset without the code, but not therapists or admins", async () => {
    const { email } = await signUp();
    const nodeEnv = env.NODE_ENV;
    env.NODE_ENV = "production";
    env.PASSWORD_RESET_WITHOUT_CODE = true;
    try {
      const code = (await post("forgot-password", { email })).body.data.developmentCode;
      expect((await post("reset-password", { email, code, newPassword: "NewPass456" })).status).toBe(200);
      expect((await post("login", { email, password: "NewPass456" })).status).toBe(200);
      expect(mail).not.toHaveBeenCalled();
      for (const role of ["slp", "superadmin"]) {
        await User.updateOne({ email }, { role });
        const refused = await post("forgot-password", { email });
        expect(refused.status).toBe(404);
        expect(refused.body.data?.developmentCode).toBeUndefined();
      }
    } finally {
      env.NODE_ENV = nodeEnv;
      env.PASSWORD_RESET_WITHOUT_CODE = false;
    }
  });
});
