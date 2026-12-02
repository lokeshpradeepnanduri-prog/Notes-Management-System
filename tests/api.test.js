const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const http = require("node:http");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

process.env.JWT_SECRET = "test_jwt_secret_key";

const { app } = require("../App");
const User = require("../models/UserModel");
const Note = require("../models/NoteModel");
const { generateToken } = require("../middleware/AuthMiddleware");

/**
 * Dispatches an in-memory HTTP request directly through the Express app
 * without opening a TCP socket.
 */
function requestApp(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough();
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = path;

    const normalizedHeaders = {};
    for (const [key, value] of Object.entries(headers)) {
      normalizedHeaders[key.toLowerCase()] = value;
    }

    let payload = null;
    if (body !== undefined) {
      payload = Buffer.from(JSON.stringify(body), "utf8");
      normalizedHeaders["content-type"] =
        normalizedHeaders["content-type"] || "application/json";
      normalizedHeaders["content-length"] = String(payload.length);
    }
    req.headers = normalizedHeaders;

    const res = new http.ServerResponse(req);
    const chunks = [];

    res.assignSocket(socket);
    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      }
      return originalWrite(chunk, encoding, cb);
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      const headerSplit = raw.indexOf("\r\n\r\n");
      const rawBody = headerSplit !== -1 ? raw.slice(headerSplit + 4) : raw;
      let parsedBody = rawBody;
      try {
        parsedBody = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        // Keep raw string when response is not JSON
      }
      resolve({ status: res.statusCode, body: parsedBody });
      return originalEnd(chunk, encoding, cb);
    };

    res.on("error", reject);
    app.handle(req, res, reject);

    if (payload) {
      req.push(payload);
    }
    req.push(null);
  });
}

describe("Notes Management System API", () => {
  let usersStore = [];
  let notesStore = [];

  const originalUserMethods = {
    findOne: User.findOne,
    create: User.create,
    findById: User.findById,
  };

  const originalNoteMethods = {
    create: Note.create,
    find: Note.find,
    findById: Note.findById,
  };

  function makeNoteRecord(doc) {
    const record = {
      ...doc,
      save: async function save() {
        record.updatedAt = new Date();
        return record;
      },
      deleteOne: async function deleteOne() {
        notesStore = notesStore.filter(
          (n) => n._id.toString() !== record._id.toString()
        );
        return { deletedCount: 1 };
      },
    };
    return record;
  }

  function matchesQuery(item, query) {
    return Object.entries(query).every(([key, condition]) => {
      if (key === "$or") {
        return condition.some((subQuery) => matchesQuery(item, subQuery));
      }
      const value = item[key];
      if (condition instanceof RegExp) {
        return condition.test(String(value || ""));
      }
      if (condition && typeof condition === "object" && condition.$regex) {
        return condition.$regex.test(String(value || ""));
      }
      return String(value) === String(condition);
    });
  }

  before(() => {
    User.findOne = async (query) => {
      return usersStore.find((u) => matchesQuery(u, query)) || null;
    };

    User.create = async ({ name, email, password }) => {
      const existing = usersStore.find(
        (u) => u.email.toLowerCase() === email.toLowerCase()
      );
      if (existing) {
        const err = new Error("Duplicate email");
        err.code = 11000;
        throw err;
      }
      const user = {
        _id: new mongoose.Types.ObjectId(),
        name,
        email: email.toLowerCase(),
        password,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      usersStore.push(user);
      return user;
    };

    User.findById = (id) => {
      const user = usersStore.find((u) => u._id.toString() === String(id)) || null;
      return {
        select: async (fields) => {
          if (!user) return null;
          if (fields === "-password") {
            const { password, ...rest } = user;
            return rest;
          }
          return user;
        },
      };
    };

    Note.create = async ({ user, title, content, tags = [] }) => {
      const now = new Date();
      const note = makeNoteRecord({
        _id: new mongoose.Types.ObjectId(),
        user: new mongoose.Types.ObjectId(user),
        title,
        content,
        tags,
        createdAt: now,
        updatedAt: now,
      });
      notesStore.push(note);
      return note;
    };

    Note.find = (query) => {
      const matched = notesStore.filter((n) => matchesQuery(n, query));
      return {
        sort: async (sortObj) => {
          if (sortObj && sortObj.updatedAt === -1) {
            return [...matched].sort((a, b) => b.updatedAt - a.updatedAt);
          }
          return matched;
        },
      };
    };

    Note.findById = async (id) => {
      return notesStore.find((n) => n._id.toString() === String(id)) || null;
    };
  });

  after(() => {
    Object.assign(User, originalUserMethods);
    Object.assign(Note, originalNoteMethods);
  });

  beforeEach(() => {
    usersStore = [];
    notesStore = [];
  });

  it("generates a 1-hour JWT with expected payload", () => {
    const token = generateToken("12345", "Alice", "alice@example.com");
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    assert.equal(decoded.id, "12345");
    assert.equal(decoded.name, "Alice");
    assert.equal(decoded.email, "alice@example.com");
    assert.equal(decoded.exp - decoded.iat, 3600);
  });

  it("registers a new user, prevents duplicate case-insensitive emails, and hashes password", async () => {
    const missingRes = await requestApp("POST", "/register", {
      body: { name: "Alice" },
    });
    assert.equal(missingRes.status, 400);

    const createRes = await requestApp("POST", "/register", {
      body: {
        name: "Alice",
        email: "Alice@Example.com",
        password: "secret123",
      },
    });

    assert.equal(createRes.status, 201);
    assert.ok(createRes.body.token);
    assert.equal(createRes.body.user.name, "Alice");
    assert.equal(createRes.body.user.email, "alice@example.com");
    assert.equal(createRes.body.user.password, undefined);
    assert.notEqual(usersStore[0].password, "secret123");
    assert.equal(await bcrypt.compare("secret123", usersStore[0].password), true);

    const dupRes = await requestApp("POST", "/register", {
      body: {
        name: "Alice Two",
        email: "ALICE@example.com",
        password: "other",
      },
    });
    assert.equal(dupRes.status, 409);
  });

  it("logs in an existing user and rejects invalid credentials", async () => {
    await requestApp("POST", "/register", {
      body: {
        name: "Bob",
        email: "bob@example.com",
        password: "mypassword",
      },
    });

    const badPassRes = await requestApp("POST", "/login", {
      body: { email: "bob@example.com", password: "wrong" },
    });
    assert.equal(badPassRes.status, 401);

    const okRes = await requestApp("POST", "/login", {
      body: { email: "BOB@example.com", password: "mypassword" },
    });

    assert.equal(okRes.status, 200);
    assert.ok(okRes.body.token);
    assert.equal(okRes.body.user.email, "bob@example.com");
  });

  it("enforces JWT auth and isolates notes per user with full CRUD and search", async () => {
    const unauthRes = await requestApp("GET", "/details");
    assert.equal(unauthRes.status, 401);

    const regA = await requestApp("POST", "/register", {
      body: {
        name: "User A",
        email: "a@example.com",
        password: "passA",
      },
    });
    const tokenA = regA.body.token;

    const regB = await requestApp("POST", "/register", {
      body: {
        name: "User B",
        email: "b@example.com",
        password: "passB",
      },
    });
    const tokenB = regB.body.token;

    const profileRes = await requestApp("GET", "/details", {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(profileRes.status, 200);
    assert.equal(profileRes.body.user.email, "a@example.com");
    assert.equal(profileRes.body.user.password, undefined);

    const createNote1 = await requestApp("POST", "/details/notes", {
      headers: { Authorization: `Bearer ${tokenA}` },
      body: {
        title: "Grocery List",
        content: "Buy apples and coffee",
        tags: ["personal", "shopping"],
      },
    });
    assert.equal(createNote1.status, 201);
    const note1Id = createNote1.body.note._id;

    const createNote2 = await requestApp("POST", "/details/notes", {
      headers: { Authorization: `Bearer ${tokenA}` },
      body: {
        title: "Project Plan",
        content: "Finish Express API endpoints",
        tags: ["work"],
      },
    });
    assert.equal(createNote2.status, 201);

    const createNoteB = await requestApp("POST", "/details/notes", {
      headers: { Authorization: `Bearer ${tokenB}` },
      body: {
        title: "Secret Note B",
        content: "Coffee for User B only",
      },
    });
    assert.equal(createNoteB.status, 201);

    // User A sees only their own 2 notes
    const listARes = await requestApp("GET", "/details/notes", {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(listARes.status, 200);
    assert.equal(listARes.body.count, 2);

    // Search matches title/content case-insensitively only within User A's notes
    const searchARes = await requestApp("GET", "/details/notes?search=COFFEE", {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(searchARes.status, 200);
    assert.equal(searchARes.body.count, 1);
    assert.equal(searchARes.body.notes[0].title, "Grocery List");

    // User B cannot update or delete User A's note
    const forbiddenPut = await requestApp("PUT", `/details/notes/${note1Id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
      body: { title: "Hacked" },
    });
    assert.equal(forbiddenPut.status, 403);

    const forbiddenDelete = await requestApp(
      "DELETE",
      `/details/notes/${note1Id}`,
      {
        headers: { Authorization: `Bearer ${tokenB}` },
      }
    );
    assert.equal(forbiddenDelete.status, 403);

    // Invalid and nonexistent IDs return 400 and 404
    const invalidIdRes = await requestApp("PUT", "/details/notes/not-an-id", {
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { title: "Updated" },
    });
    assert.equal(invalidIdRes.status, 400);

    const missingId = new mongoose.Types.ObjectId().toString();
    const notFoundRes = await requestApp(
      "DELETE",
      `/details/notes/${missingId}`,
      {
        headers: { Authorization: `Bearer ${tokenA}` },
      }
    );
    assert.equal(notFoundRes.status, 404);

    // User A updates and deletes their own note
    const updateRes = await requestApp("PUT", `/details/notes/${note1Id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
      body: {
        title: "Updated Grocery List",
        tags: ["errands"],
      },
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.note.title, "Updated Grocery List");
    assert.deepEqual(updateRes.body.note.tags, ["errands"]);

    const deleteRes = await requestApp("DELETE", `/details/notes/${note1Id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(deleteRes.status, 200);

    const afterDeleteRes = await requestApp("GET", "/details/notes", {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(afterDeleteRes.status, 200);
    assert.equal(afterDeleteRes.body.count, 1);
  });
});
