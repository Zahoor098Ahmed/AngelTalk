import request from "supertest";
import { setupTestDb, clearTestDb, teardownTestDb } from "./test-helpers";
import { Express } from "express";
import { v4 as uuidv4 } from "uuid";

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

describe("Sync Engine Integration Tests", () => {
  it("should pull empty state initially with syncedAt timestamp", async () => {
    const regRes = await request(app).post("/api/v1/auth/register").send({
      email: "syncparent@test.com",
      password: "Password123!",
      fullName: "Sync Parent",
      country: "Saudi Arabia",
      childLimit: 3,
      termsAccepted: true,
      role: "parent",
    });
    const token = regRes.body.data.accessToken;

    const pullRes = await request(app)
      .get("/api/v1/sync/pull")
      .set("Authorization", `Bearer ${token}`);

    expect(pullRes.status).toBe(200);
    expect(pullRes.body.success).toBe(true);
    expect(pullRes.body.data.syncedAt).toBeDefined();
    expect(pullRes.body.data.hasMore).toBe(false);
  });

  it("rejects personal shelf and word uploads and never returns boards in profile sync", async () => {
    // 1. Register parent & create child
    const regRes = await request(app).post("/api/v1/auth/register").send({
      email: "syncparent2@test.com",
      password: "Password123!",
      fullName: "Sync Parent 2",
      country: "Saudi Arabia",
      childLimit: 3,
      termsAccepted: true,
      role: "parent",
    });
    const token = regRes.body.data.accessToken;

    const childRes = await request(app)
      .post("/api/v1/children")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Yousef",
        age: 5,
        diagnoses: ["speech_delay"],
      });
    const childId = childRes.body.data._id;

    // 2. Push shelf mutation
    const shelfId = uuidv4();
    const wordId = uuidv4();
    const pushRes = await request(app)
      .post("/api/v1/sync/push")
      .set("Authorization", `Bearer ${token}`)
      .send({
        mutations: [
          {
            table: "shelves",
            id: shelfId,
            action: "upsert",
            clientUpdatedAt: new Date().toISOString(),
            data: {
              childId,
              name: "Food",
              icon: "food-apple",
              color: "#4CAF50",
              order: 0,
            },
          },
          {
            table: "words",
            id: wordId,
            action: "upsert",
            clientUpdatedAt: new Date().toISOString(),
            data: {
              childId,
              shelfId,
              label: "Apple",
              phrase: "I want an apple",
              color: "#E91E63",
              order: 0,
            },
          },
        ],
      });

    expect(pushRes.status).toBe(200);
    expect(pushRes.body.success).toBe(true);
    expect(pushRes.body.data.results.length).toBe(2);
    expect(pushRes.body.data.results[0].status).toBe("rejected");
    expect(pushRes.body.data.results[1].status).toBe("rejected");

    // 3. Pull sync and verify both records are returned
    const pullRes = await request(app)
      .get("/api/v1/sync/pull")
      .set("Authorization", `Bearer ${token}`);

    expect(pullRes.status).toBe(200);
    expect(pullRes.body.data.tables.shelves).toBeUndefined();
    expect(pullRes.body.data.tables.words).toBeUndefined();
  });

  it("should reject push mutations targeting another user's child", async () => {
    // Parent 1 creates child
    const res1 = await request(app).post("/api/v1/auth/register").send({
      email: "user1@test.com",
      password: "Password123!",
      fullName: "User 1",
      country: "Saudi Arabia",
      childLimit: 3,
      termsAccepted: true,
    });
    const token1 = res1.body.data.accessToken;

    const childRes = await request(app)
      .post("/api/v1/children")
      .set("Authorization", `Bearer ${token1}`)
      .send({ name: "Child 1", age: 4, diagnoses: ["general"] });
    const childId = childRes.body.data._id;

    // Parent 2 tries to push to Parent 1's child
    const res2 = await request(app).post("/api/v1/auth/register").send({
      email: "user2@test.com",
      password: "Password123!",
      fullName: "User 2",
      country: "Saudi Arabia",
      childLimit: 3,
      termsAccepted: true,
    });
    const token2 = res2.body.data.accessToken;

    const pushRes = await request(app)
      .post("/api/v1/sync/push")
      .set("Authorization", `Bearer ${token2}`)
      .send({
        mutations: [
          {
            table: "children",
            id: childId,
            action: "upsert",
            clientUpdatedAt: new Date().toISOString(),
            data: { childId, name: "Hacked Shelf" },
          },
        ],
      });

    expect(pushRes.status).toBe(200);
    expect(pushRes.body.data.results[0].status).toBe("rejected");
    expect(pushRes.body.data.results[0].reason).toContain("Unauthorized access");
  });
});


describe("Local-only personal content policy", () => {
  async function register() {
    const response = await request(app).post("/api/v1/auth/register").send({
      email: "private-board@test.com", password: "Password123!", fullName: "Private Board Parent", role: "parent", country: "Saudi Arabia", childLimit: 3, termsAccepted: true,
    });
    expect(response.status).toBe(201);
    return response.body.data.accessToken as string;
  }

  it("syncs the basic child profile without private settings, activity or board data", async () => {
    const token = await register();
    const childId = uuidv4();
    const result = await request(app).post("/api/v1/sync/push").set("Authorization", `Bearer ${token}`).send({
      mutations: [{ table: "children", id: childId, action: "UPSERT", clientUpdatedAt: new Date().toISOString(), data: {
        name: "Local Board Child", age: 5, diagnoses: ["general"],
        settings: { privateWord: "PRIVATE_WORD" }, rewards: { stars: 99 }, careLogs: [{ notes: "PRIVATE_NOTE" }],
      } }],
    });
    expect(result.status).toBe(200);
    expect(result.body.data.results[0].status).toBe("applied");
    const pull = await request(app).get("/api/v1/sync/pull").set("Authorization", `Bearer ${token}`);
    expect(Object.keys(pull.body.data.tables)).toEqual(["children"]);
    expect(pull.body.data.tables.children[0].name).toBe("Local Board Child");
    expect(pull.body.data.tables.children[0].settings).toBeUndefined();
    expect(JSON.stringify(pull.body)).not.toContain("PRIVATE_WORD");
    expect(JSON.stringify(pull.body)).not.toContain("PRIVATE_NOTE");
  });

  it("rejects all old personal-content sync tables without storing records", async () => {
    const token = await register();
    const privateTables = ["shelves", "words", "usagesummaries", "sentencelogs", "carelogs", "socialstories", "scheduletasks", "passcards", "gamesprogress"];
    const result = await request(app).post("/api/v1/sync/push").set("Authorization", `Bearer ${token}`).send({
      mutations: privateTables.map(table => ({ table, id: uuidv4(), action: "UPSERT", clientUpdatedAt: new Date().toISOString(), data: { childId: uuidv4(), label: "PRIVATE_WORD", words: ["PRIVATE_WORD"] } })),
    });
    expect(result.status).toBe(200);
    expect(result.body.data.results).toHaveLength(privateTables.length);
    expect(result.body.data.results.every((item: { status: string }) => item.status === "rejected")).toBe(true);
    const { Word } = await import("../src/models/Word");
    const { Shelf } = await import("../src/models/Shelf");
    const { SentenceLog } = await import("../src/models/SentenceLog");
    expect(await Word.countDocuments()).toBe(0);
    expect(await Shelf.countDocuments()).toBe(0);
    expect(await SentenceLog.countDocuments()).toBe(0);
  });

  it("blocks legacy direct word and sentence upload routes", async () => {
    const token = await register();
    for (const endpoint of ["/shelves/legacy/words", "/children/legacy/sentence-logs", "/children/legacy/apply-template/seed"]) {
      const response = await request(app).post(`/api/v1${endpoint}`).set("Authorization", `Bearer ${token}`).send({ label: "PRIVATE_WORD", words: ["PRIVATE_WORD"] });
      expect(response.status).toBe(410);
      expect(response.body.code).toBe("LOCAL_ONLY_CONTENT");
    }
  });
});

describe("One account on two devices", () => {
  const account = (email: string, childLimit: number) => ({
    email, password: "Password123!", fullName: "Two Devices", country: "Saudi Arabia", childLimit, termsAccepted: true, role: "parent",
  });
  const push = (token: string, children: [string, string][]) =>
    request(app).post("/api/v1/sync/push").set("Authorization", `Bearer ${token}`).send({
      mutations: children.map(([id, name]) => ({
        table: "children", id, action: "UPSERT", clientUpdatedAt: new Date().toISOString(), data: { name, age: 5, diagnoses: ["general"] },
      })),
    });
  const names = async (token: string) => {
    const res = await request(app).get("/api/v1/sync/pull").set("Authorization", `Bearer ${token}`);
    return ((res.body.data.tables.children ?? []) as { name: string }[]).map((c) => c.name).sort();
  };

  it("shows the same children on both and accepts the rest once the limit is raised", async () => {
    const laptop = (await request(app).post("/api/v1/auth/register").send(account("two@test.com", 2))).body.data.accessToken;
    const phone = (await request(app).post("/api/v1/auth/login").send({ email: "two@test.com", password: "Password123!" })).body.data.accessToken;

    const first = await push(laptop, [["c1", "Ali"], ["c2", "Sara"], ["c3", "Omar"]]);
    expect(first.body.data.results.map((r: { status: string }) => r.status)).toEqual(["applied", "applied", "rejected"]);
    // the app recognises this reason by its first words (cloudConnect.ts)
    expect(first.body.data.results[2].reason).toMatch(/^Child limit/);
    expect(await names(phone)).toEqual(["Ali", "Sara"]);

    await request(app).patch("/api/v1/auth/me/child-limit").set("Authorization", `Bearer ${phone}`).send({ childLimit: 3 }).expect(200);
    await push(laptop, [["c3", "Omar"]]);
    expect(await names(phone)).toEqual(["Ali", "Omar", "Sara"]);
  });

  it("removes a child on both devices and frees its place", async () => {
    const laptop = (await request(app).post("/api/v1/auth/register").send(account("gone@test.com", 1))).body.data.accessToken;
    const phone = (await request(app).post("/api/v1/auth/login").send({ email: "gone@test.com", password: "Password123!" })).body.data.accessToken;
    await push(laptop, [["d1", "Ali"]]);
    const remove = () =>
      request(app).post("/api/v1/sync/push").set("Authorization", `Bearer ${phone}`).send({
        mutations: [{ table: "children", id: "d1", action: "DELETE", clientUpdatedAt: new Date(Date.now() + 1000).toISOString(), data: {} }],
      });
    expect((await remove()).body.data.results[0].status).toBe("applied");
    // the other device learns it from deletedAt
    const pulled = await request(app).get("/api/v1/sync/pull").set("Authorization", `Bearer ${laptop}`);
    expect(pulled.body.data.tables.children[0]).toMatchObject({ _id: "d1", deletedAt: expect.any(String) });
    // a device that has not heard yet cannot bring it back, and removing twice is recognised by the app
    expect((await push(laptop, [["d1", "Ali"]])).body.data.results[0].reason).toMatch(/^Unauthorized access/);
    expect((await remove()).body.data.results[0].reason).toMatch(/^Unauthorized access/);
    // limit 1: the place is free again
    expect((await push(laptop, [["d2", "Sara"]])).body.data.results[0].status).toBe("applied");
  });

  it("refuses a child of another account with the reason the app relies on", async () => {
    const owner = (await request(app).post("/api/v1/auth/register").send(account("owner@test.com", 3))).body.data.accessToken;
    const other = (await request(app).post("/api/v1/auth/register").send(account("other@test.com", 3))).body.data.accessToken;
    await push(owner, [["k1", "Ali"]]);
    const res = await push(other, [["k1", "Ali"]]);
    expect(res.body.data.results[0].status).toBe("rejected");
    expect(res.body.data.results[0].reason).toMatch(/^Unauthorized access/);
    expect(await names(other)).toEqual([]);
  });
});
