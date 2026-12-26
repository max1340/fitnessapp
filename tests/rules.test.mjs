// Правила базы (database.rules.json) против чужих запросов. Мини-исполнитель повторяет семантику Realtime Database:
// доступ, выданный выше по дереву, действует ниже; .validate проверяется у каждого непустого узла записи.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { rules } = JSON.parse(readFileSync("database.rules.json", "utf8"));
const split = path => path.split("/").filter(Boolean);
const at = (tree, path) => split(path).reduce((node, key) => node?.[key], tree) ?? null;

const snapshot = value => ({
  val: () => value ?? null,
  exists: () => value !== null && value !== undefined,
  child: path => snapshot(at(value, path)),
  hasChild: path => at(value, path) !== null,
  hasChildren: keys => (keys ? keys.every(k => at(value, k) !== null) : !!value && typeof value === "object"),
  isString: () => typeof value === "string",
  isNumber: () => typeof value === "number"
});

function put(tree, path, value) {
  const copy = structuredClone(tree), keys = split(path), last = keys.pop();
  let node = copy;
  for (const key of keys) node = node[key] ??= {};
  if (value === null) delete node[last]; else node[last] = value;
  return copy;
}

const run = (rule, scope) => typeof rule === "boolean" ? rule
  : Function(...Object.keys(scope), `return (${rule});`)(...Object.values(scope)) === true;
const next = (rule, key) => rule?.[key] ? [rule[key], {}] : (name => name ? [rule[name], { [name]: key }] : [undefined, {}])(Object.keys(rule || {}).find(k => k.startsWith("$")));

/** Проходит путь сверху вниз и сообщает, разрешил ли доступ хоть один уровень. */
function allowed(kind, path, { auth, before, after }) {
  let rule = rules, vars = {}, here = "";
  const scope = () => ({ auth, root: snapshot(before), data: snapshot(at(before, here)), newData: snapshot(at(after, here)), ...vars });
  for (const key of [null, ...split(path)]) {
    if (key !== null) { const [deeper, bound] = next(rule, key); rule = deeper; vars = { ...vars, ...bound }; here += "/" + key; }
    if (rule === undefined) return { ok: false };
    if (rule[kind] !== undefined && run(rule[kind], scope())) return { ok: true };
  }
  return { ok: false };
}

function valid(path, ctx) {
  const walk = (rule, vars, here, keys) => {
    const value = at(ctx.after, here);
    if (rule?.[".validate"] !== undefined && value !== null &&
        !run(rule[".validate"], { auth: ctx.auth, root: snapshot(ctx.before), data: snapshot(at(ctx.before, here)), newData: snapshot(value), ...vars })) return false;
    const children = keys.length ? [keys[0]] : value && typeof value === "object" ? Object.keys(value) : [];
    return children.every(key => { const [deeper, bound] = next(rule, key); return !deeper || walk(deeper, { ...vars, ...bound }, here + "/" + key, keys.slice(1)); });
  };
  return walk(rules, {}, "", split(path));
}

const user = (uid, email = uid + "@example.org") => ({ uid, token: { email } });
const boss = user("boss"), friend = user("friend"), stranger = user("stranger");
const person = who => ({ name: "Имя", email: who.token.email, t: 1 });
const base = { fitnessApp: {
  admins: { boss: true }, foodAccess: { friend: person(friend) }, foodRequests: { stranger: person(stranger) },
  people: { friend: person(friend) },
  users: { friend: { meta: { "food-1": { id: "food-1" } }, sessions: { s1: { id: "s1" } }, programs: { p1: { id: "p1" } }, exercises: { e1: { id: "e1" } } } }
} };
const read = (auth, path) => allowed(".read", "fitnessApp/" + path, { auth, before: base }).ok;
const write = (auth, path, value) => {
  const full = "fitnessApp/" + path, ctx = { auth, before: base, after: put(base, full, value) };
  return allowed(".write", full, ctx).ok && valid(full, ctx);
};

test("nothing is open from above", () => {
  for (const who of [boss, friend, stranger, null]) for (const path of ["", "users", "admins", "anything"]) {
    assert.equal(read(who, path), false, path);
    assert.equal(write(who, path || "x", { a: 1 }), false, path);
  }
});

test("nobody lets themselves in", () => {
  assert.equal(write(stranger, "foodAccess/stranger", person(stranger)), false);
  assert.equal(write(friend, "foodAccess/stranger", person(stranger)), false);
  assert.equal(write(friend, "foodAccess/friend", { ...person(friend), t: 2 }), false);
  assert.equal(write(stranger, "admins/stranger", true), false);
  assert.equal(write(boss, "admins/friend", true), false, "owners are appointed only in the console");
  assert.equal(write(boss, "foodAccess/stranger", person(stranger)), true);
  assert.equal(write(boss, "foodAccess/friend", null), true);
  assert.equal(write(friend, "foodAccess/friend", null), true, "own record goes away with the account");
  assert.equal(write(stranger, "foodAccess/friend", null), false);
});

test("a request is made only for oneself and under one's own email", () => {
  assert.equal(write(friend, "foodRequests/friend", person(friend)), true);
  assert.equal(write(stranger, "foodRequests/friend", person(stranger)), false);
  assert.equal(write(stranger, "foodRequests/stranger", person(friend)), false, "someone else's email");
  assert.equal(write(null, "foodRequests/x", person(stranger)), false);
  assert.equal(write(stranger, "foodRequests/stranger", { ...person(stranger), name: "x".repeat(81) }), false);
  assert.equal(write(stranger, "foodRequests/stranger", { ...person(stranger), role: "admin" }), false);
  assert.equal(write(boss, "foodRequests/stranger", null), true);
  assert.equal(write(boss, "foodRequests/friend", person(friend)), false);
});

test("everyone introduces only themselves", () => {
  assert.equal(write(stranger, "people/stranger", person(stranger)), true);
  assert.equal(write(friend, "people/friend", null), true, "goes away with the account");
  assert.equal(write(stranger, "people/friend", person(stranger)), false);
  assert.equal(write(stranger, "people/friend", null), false);
  assert.equal(write(stranger, "people/stranger", person(friend)), false, "someone else's email");
  assert.equal(write(stranger, "people/stranger", { ...person(stranger), open: true }), false);
  assert.equal(write(null, "people/x", person(stranger)), false);
});

test("lists of people are for the owner, everyone else sees only their own line", () => {
  for (const list of ["foodAccess", "foodRequests", "people"]) {
    assert.deepEqual([boss, friend, stranger, null].map(who => read(who, list)), [true, false, false, false], list);
    assert.equal(read(friend, `${list}/friend`), true);
    assert.equal(read(friend, `${list}/stranger`), false);
  }
  assert.equal(read(friend, "admins/friend"), true);
  assert.equal(read(friend, "admins/boss"), false);
});

test("the owner of the app sees workouts, but only to read", () => {
  for (const path of ["users/friend/sessions", "users/friend/sessions/s1"]) assert.deepEqual([friend, boss, stranger, null].map(who => read(who, path)), [true, true, false, false], path);
  for (const path of ["users", "users/friend", "users/friend/programs", "users/friend/exercises"]) assert.equal(read(boss, path), false, path);
  assert.equal(write(boss, "users/friend/sessions/s1", { id: "s1" }), false);
  assert.equal(write(boss, "users/friend/sessions/s1", null), false);
  assert.equal(write(friend, "users/friend/sessions/s1", { id: "s1" }), true);
  assert.equal(write({ uid: "nobody", token: {} }, "users/friend/sessions/s1", { id: "s1" }), false);
});

test("diaries stay private, even from the owner of the key", () => {
  assert.deepEqual([friend, boss, stranger, null].map(who => read(who, "users/friend/meta")), [true, false, false, false]);
  assert.equal(write(boss, "users/friend/meta/food-1", { id: "food-1" }), false);
  assert.equal(write(friend, "users/friend/meta/food-1", { id: "food-1" }), true);
  assert.equal(write(friend, "users/friend/meta/food-1", { id: "other" }), false);
});
