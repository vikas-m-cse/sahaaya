const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

function harness({ user, profile, detail, signupSession = true, missingProfile = false } = {}) {
  const localStorage = new Map([["sahaaya_cached_session", JSON.stringify({ role: "admin" })]]);
  const calls = [];
  const sb = {
    auth: {
      getUser: async () => { calls.push("getUser"); return { data: { user } }; },
      signUp: async payload => {
        calls.push(["signUp", payload.options.data.role]);
        return { data: { user: { id: "user-1" }, session: signupSession ? {} : null } };
      },
      signInWithPassword: async () => ({ data: { user: { id: "user-1" } } }),
      signOut: async () => { calls.push("signOut"); return {}; }
    },
    from(table) {
      calls.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        async single() {
          return { data: table === "profiles" ? (missingProfile ? null : profile) : detail };
        },
        upsert() { throw new Error("Client must not provision identity records"); }
      };
    }
  };
  const window = {
    _supabaseClient: sb,
    location: { pathname: "/admin/", href: "https://example.test/admin/", search: "" }
  };
  const context = { window, URL, URLSearchParams, console,
    localStorage: { removeItem: k => localStorage.delete(k) } };
  vm.createContext(context);
  vm.runInContext(source("js/auth.js"), context);
  return { auth: window.SahaayaAuth, localStorage, calls, window };
}
const profile = { id: "user-1", role: "volunteer", full_name: "Test Person", email: "test@example.invalid" };

test("stale local admin persona is cleared and cannot authenticate", async () => {
  const { auth, localStorage, calls } = harness();
  assert.equal(localStorage.has("sahaaya_cached_session"), false);
  assert.equal(await auth.getSession(), null);
  assert.deepEqual(calls, ["getUser"]);
});
test("guard resolves role from server user and redirects wrong role", async () => {
  const { auth, window } = harness({ user: { id: "user-1" }, profile, detail: { id: "v" } });
  assert.equal(await auth.checkAuthGuard("admin"), null);
  assert.equal(window.location.href, "../volunteer/");
});
test("registration reads trigger-provisioned records, never writes roles", async () => {
  const { auth, calls } = harness({ profile, detail: { id: "v" } });
  const result = await auth.registerVolunteer({ name: "Test Person", email: profile.email, password: "test-only" });
  assert.equal(result.needsConfirmation, false);
  assert.equal(result.sessionUser.role, "volunteer");
  assert.deepEqual(calls, [["signUp", "volunteer"], "profiles", "volunteers"]);
});
test("email-confirmation signup waits for a session", async () => {
  const { auth, calls } = harness({ signupSession: false });
  const result = await auth.registerHome({ homeName: "Test", contactPerson: "Test Person", email: profile.email, password: "test-only" });
  assert.equal(result.needsConfirmation, true);
  assert.deepEqual(calls, [["signUp", "home"]]);
});
test("missing role-specific profile fails closed", async () => {
  const { auth, calls } = harness({ profile });
  await assert.rejects(auth.loginWithPassword("test@example.invalid", "test-only"), /profile is missing/);
  assert.ok(calls.includes("signOut"));
});
test("escape helper neutralizes markup and quoted attributes", () => {
  const ctx = vm.createContext({ SAHAAYA_CONFIG: { CATEGORIES: [] } });
  vm.runInContext(source("js/components.js"), ctx);
  const ui = vm.runInContext("SahaayaUI", ctx);
  const text = '<b title="hi">&\'text</b>';
  assert.equal(ui.escapeHtml(text), "&lt;b title=&quot;hi&quot;&gt;&amp;&#39;text&lt;/b&gt;");
  assert.equal(ui.getCategoryBadge("<test>"), '<span class="cat-pill">&lt;test&gt;</span>');
  assert.ok(ui.getStatusBadge("<test>").includes("&lt;test&gt;"));
});
test("runtime only emits password recovery for the SDK recovery event with a session", () => {
  let listener; const events = [];
  const window = { dispatchEvent(event) { events.push(event.type); } };
  const ctx = vm.createContext({ window, Event, console, createClient: () => ({ auth: {
    onAuthStateChange(fn) { listener = fn; }
  } }), env: { VITE_SUPABASE_URL: "https://example.test", VITE_SUPABASE_PUBLISHABLE_KEY: "test-only" } });
  const runtime = source("js/supabase-runtime.js").replace(/^import .*;\n/, "").replaceAll("import.meta.env", "env");
  vm.runInContext(runtime, ctx);
  listener("SIGNED_IN", {});
  listener("PASSWORD_RECOVERY", null);
  listener("PASSWORD_RECOVERY", {});
  assert.deepEqual(events, ["sahaaya:password-recovery"]);
});

test("all entry points use the bundled Supabase client rather than an external SDK script", () => {
  for (const file of ["index.html", "volunteer/index.html", "home/index.html", "admin/index.html"]) {
    const html = source(file);
    assert.match(html, /type="module" src="\/js\/supabase-runtime\.js"/);
    assert.doesNotMatch(html, /cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/);
  }
});
test("admin header displays the current authenticated account", async () => {
  let init;
  const name = { textContent: "" }, avatar = { textContent: "" };
  const stop = new Error("stop after header");
  const document = {
    addEventListener(event, handler) { if (event === "DOMContentLoaded") init = handler; },
    getElementById(id) {
      if (id === "adminName") return name;
      if (id === "adminAvatar") return avatar;
      throw stop;
    }
  };
  const SahaayaAuth = {
    async checkAuthGuard(role) {
      assert.equal(role, "admin");
      return { role, name: "Test Administrator", avatar_initials: "TA" };
    }
  };
  vm.runInNewContext(source("js/admin-portal.js"), { document, SahaayaAuth });
  await assert.rejects(init(), error => error === stop);
  assert.equal(name.textContent, "Test Administrator");
  assert.equal(avatar.textContent, "TA");
});
