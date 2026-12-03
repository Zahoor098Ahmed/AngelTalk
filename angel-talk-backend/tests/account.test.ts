import request from "supertest";
import { v4 as uuidv4 } from "uuid";
import { Express } from "express";
import { setupTestDb, clearTestDb, teardownTestDb } from "./test-helpers";
import { User } from "../src/models/User";
import { TokenService } from "../src/modules/auth/token.service";

/** Parent sign-up details, the children limit, and account deletion (Google Play requirement). */
describe("Parent account: sign-up details, children limit, delete account", () => {
  let app: Express;

  beforeAll(async () => {
    app = await setupTestDb();
  });
  afterEach(async () => {
    await clearTestDb();
  });
  afterAll(async () => {
    await teardownTestDb();
  });

  const parent = (overrides: Record<string, unknown> = {}) => ({
    email: `parent-${uuidv4()}@test.com`,
    password: "Password123!",
    fullName: "Limit Parent",
    role: "parent",
    country: "Pakistan",
    childLimit: 1,
    termsAccepted: true,
    ...overrides,
  });

  const pushChild = (token: string, name: string) =>
    request(app)
      .post("/api/v1/sync/push")
      .set("Authorization", `Bearer ${token}`)
      .send({ mutations: [{ table: "children", id: uuidv4(), action: "UPSERT", clientUpdatedAt: new Date().toISOString(), data: { name, age: 5 } }] });

  it("shows synced children under the right parent in admin and keeps the signup limit separate", async () => {
    const first = await request(app).post("/api/v1/auth/register").send(parent({ childLimit: 3 }));
    const second = await request(app).post("/api/v1/auth/register").send(parent({ childLimit: 2 }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const admin = await User.create({
      email: "admin@test.com", fullName: "Test Admin", role: "admin", passwordHash: "unused-in-test",
    });
    const adminToken = TokenService.generateAccessToken({
      id: admin._id, email: admin.email, role: admin.role, tokenVersion: admin.tokenVersion,
    });
    const adminRequest = () => request(app).get("/api/v1/admin/users")
      .query({ role: "parent" }).set("Authorization", `Bearer ${adminToken}`);
    const firstId = first.body.data.user._id;
    const secondId = second.body.data.user._id;
    const before = await adminRequest();
    expect(before.status).toBe(200);
    expect(before.body.data.users).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: firstId, childCount: 0, childLimit: 3 }),
      expect.objectContaining({ _id: secondId, childCount: 0, childLimit: 2 }),
    ]));

    const firstToken = first.body.data.accessToken;
    const secondToken = second.body.data.accessToken;
    for (const [token, name] of [[firstToken, "First Child"], [firstToken, "Second Child"], [secondToken, "Other Child"]]) {
      const sync = await pushChild(token, name);
      expect(sync.status).toBe(200);
      expect(sync.body.data.results[0].status).toBe("applied");
    }

    const after = await adminRequest();
    expect(after.body.data.users).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: firstId, childCount: 2, childLimit: 3 }),
      expect.objectContaining({ _id: secondId, childCount: 1, childLimit: 2 }),
    ]));
    const children = await request(app).get("/api/v1/admin/children").query({ ownerId: firstId })
      .set("Authorization", `Bearer ${adminToken}`);
    expect(children.status).toBe(200);
    expect(children.body.data.total).toBe(2);
    expect(children.body.data.children.map((child: { name: string; ownerId: string }) => [child.name, child.ownerId]).sort())
      .toEqual([["First Child", firstId], ["Second Child", firstId]]);
  });

  it("requires country, number of children and accepting the terms, with clear messages", async () => {
    const res = await request(app).post("/api/v1/auth/register").send({ email: "x@test.com", password: "Password123!", fullName: "No Details" });
    expect(res.status).toBe(422);
    const messages = (res.body.issues as { message: string }[]).map((i) => i.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        "Please choose your country",
        "Please choose how many children will use the app",
        "Please accept the Terms and Privacy Policy",
      ]),
    );
  });

  it("saves country and the number of children, and returns them on sign-in and /me", async () => {
    const body = parent({ childLimit: 3 });
    const reg = await request(app).post("/api/v1/auth/register").send(body);
    expect(reg.status).toBe(201);
    expect(reg.body.data.user).toMatchObject({ country: "Pakistan", childLimit: 3 });

    const login = await request(app).post("/api/v1/auth/login").send({ email: body.email, password: body.password });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toMatchObject({ country: "Pakistan", childLimit: 3 });

    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${login.body.data.accessToken}`);
    expect(me.body.data.user).toMatchObject({ country: "Pakistan", childLimit: 3, childCount: 0 });
  });

  it("refuses a child beyond the chosen number, and allows it after the parent raises the number", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send(parent({ childLimit: 1 }));
    const token = reg.body.data.accessToken as string;

    const first = await pushChild(token, "Ali");
    expect(first.body.data.results[0].status).toBe("applied");

    const second = await pushChild(token, "Sara");
    expect(second.body.data.results[0].status).toBe("rejected");
    expect(second.body.data.results[0].reason).toMatch(/Child limit reached/);

    const direct = await request(app).post("/api/v1/children").set("Authorization", `Bearer ${token}`).send({ name: "Omar", age: 6, diagnoses: ["general"] });
    expect(direct.status).toBe(403);

    const raise = await request(app).patch("/api/v1/auth/me/child-limit").set("Authorization", `Bearer ${token}`).send({ childLimit: 2 });
    expect(raise.status).toBe(200);
    expect(raise.body.data).toMatchObject({ childLimit: 2, childCount: 1 });

    const again = await pushChild(token, "Sara");
    expect(again.body.data.results[0].status).toBe("applied");
  });

  it("does not let the number go below the children already added", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send(parent({ childLimit: 2 }));
    const token = reg.body.data.accessToken as string;
    await pushChild(token, "Ali");
    await pushChild(token, "Sara");

    const lower = await request(app).patch("/api/v1/auth/me/child-limit").set("Authorization", `Bearer ${token}`).send({ childLimit: 1 });
    expect(lower.status).toBe(400);
    expect(lower.body.message).toMatch(/already have 2 children/);
  });

  it("deletes the account and its children, after which sign-in fails", async () => {
    const body = parent({ childLimit: 2 });
    const reg = await request(app).post("/api/v1/auth/register").send(body);
    const token = reg.body.data.accessToken as string;
    await pushChild(token, "Ali");

    const del = await request(app).delete("/api/v1/auth/me").set("Authorization", `Bearer ${token}`);
    expect(del.status).toBe(200);

    const login = await request(app).post("/api/v1/auth/login").send({ email: body.email, password: body.password });
    expect(login.status).toBe(401);

    // the same email can sign up again, starting with no children
    const again = await request(app).post("/api/v1/auth/register").send(body);
    expect(again.status).toBe(201);
    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${again.body.data.accessToken}`);
    expect(me.body.data.user.childCount).toBe(0);
  });
});
