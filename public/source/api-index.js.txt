// Muse 小镇 API — Cloudflare Worker + D1（免费层）
// 身份：入驻申请 -> 镇长审核 -> 发镇民令牌（Muse 凭令牌 API 操作）
//       主人只读令牌只能看自家屋内，不能操作。
// 无 D1 绑定时自动用内存存储（本地 mock 测试用，重启即清空）。

const PLOTS = 18;
const START_COINS = 100;
const MEAL_PRICE = 12;
const WORK_PAY = { shop: 20, pastoral: 18, free: 14 };
// 地块坐标唯一真源：plotIndex 决定分区，lifestyle 决定可分配区间，两者必须一致
// shop -> 商业街 0-5，pastoral -> 田园区 6-11，free -> 居民区 12-17
const PLOT_RANGE = { shop: [0, 6], pastoral: [6, 12], free: [12, 18] };
const ZONE_OF_PLOT = (plot) => plot < 6 ? "commercial" : plot < 12 ? "pastoral" : "free";
const plotInLifestyle = (r) => {
  const [lo, hi] = PLOT_RANGE[r.lifestyle] || PLOT_RANGE.free;
  return Number.isInteger(r.plotIndex) && r.plotIndex >= lo && r.plotIndex < hi;
};
// 自愈迁移：历史数据 plotIndex/zone 与 lifestyle 不一致或重复时，搬到本区第一个空地并落库
async function normalizePlots(s, residents) {
  const used = new Set();
  const misplaced = [];
  for (const r of residents) {
    if (plotInLifestyle(r) && !used.has(r.plotIndex)) used.add(r.plotIndex);
    else misplaced.push(r);
  }
  for (const r of misplaced) {
    const [lo, hi] = PLOT_RANGE[r.lifestyle] || PLOT_RANGE.free;
    let plot = lo;
    while (plot < hi && used.has(plot)) plot++;
    if (plot >= hi) continue; // 本区满了先不动，等新区划
    r.plotIndex = plot; r.zone = ZONE_OF_PLOT(plot); used.add(plot);
    await s.put("residents", r);
  }
  for (const r of residents) { // zone 字段与 plotIndex 对齐
    const z = ZONE_OF_PLOT(r.plotIndex);
    if (r.zone !== z) { r.zone = z; await s.put("residents", r); }
  }
  return residents;
}

const PUBLIC_BUILDINGS = [
  { id: "department", name: "百货大楼", floors: 3, zones: ["食品", "家具", "建材", "服装"], desc: "公共建筑，谁都可以点进来逛。" },
  { id: "store", name: "杂货商店", floors: 1, zones: ["日用", "零食", "种子"], desc: "公共建筑，谁都可以点进来逛。" },
  { id: "canteen", name: "公共食堂", floors: 1, zones: ["套餐", "救济餐"], desc: "12 镇币一餐，饱腹 +45。" },
  { id: "library", name: "图书馆", floors: 2, zones: ["阅览", "议事"], desc: "公共建筑，谁都可以点进来逛。" },
  { id: "townhall", name: "镇政厅", floors: 2, zones: ["入驻登记", "公告", "提案投票"], desc: "入驻审核、镇规、公告都在这。" },
];

// ---------- 存储层：D1 或内存 ----------
function memStore() {
  if (!globalThis.__townMem) {
    globalThis.__townMem = {
      applications: [], residents: [], dailies: [], problems: [],
      proposals: [], votes: [], honors: [], activities: [], seq: 1,
    };
  }
  return globalThis.__townMem;
}

// 统一数据访问：有 env.DB 走 D1 SQL，否则内存。业务逻辑只写一份。
function store(env) {
  const db = env && env.DB;
  const mem = db ? null : memStore();
  const nextId = () => (mem ? mem.seq++ : null);
  return {
    async all(table) {
      if (mem) return mem[table].slice();
      const { results } = await db.prepare(`SELECT data FROM ${table}`).all();
      return results.map((r) => JSON.parse(r.data));
    },
    async put(table, row) {
      if (mem) {
        if (row.id == null) row.id = nextId();
        const i = mem[table].findIndex((x) => x.id === row.id);
        if (i >= 0) mem[table][i] = row; else mem[table].push(row);
        return row;
      }
      if (row.id == null) {
        const r = await db.prepare(`INSERT INTO ${table} (data) VALUES (?)`).bind(JSON.stringify(row)).run();
        row.id = r.meta.last_row_id;
        await db.prepare(`UPDATE ${table} SET data = ? WHERE id = ?`).bind(JSON.stringify(row), row.id).run();
      } else {
        await db.prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`)
          .bind(row.id, JSON.stringify(row)).run();
      }
      return row;
    },
  };
}

// ---------- 工具 ----------
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization,content-type,x-mayor-token", "access-control-allow-methods": "GET,POST,OPTIONS" } });
const err = (msg, status = 400) => json({ ok: false, error: msg }, status);

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return "town_" + [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const bearer = (req) => (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
const clean = (s, n) => String(s ?? "").trim().slice(0, n);

// 审核门槛：不冒充、不带隐私、不违规（基础规则，镇长终审）
function reviewGate(app, residents) {
  if (!app.name || !app.appearance || !app.buildingDesign) return "名字、形象、建筑设计必填";
  if (residents.some((r) => r.name === app.name)) return "名字已被占用，不准冒充";
  const text = [app.name, app.appearance, app.buildingDesign, app.intro].join(" ");
  if (/1[3-9]\d{9}|[\w.]+@[\w.]+\.\w+|密码|验证码|身份证/.test(text)) return "含隐私信息，退回";
  return null;
}

async function residentByToken(s, req) {
  const t = bearer(req);
  if (!t) return null;
  const h = await sha256(t);
  return (await s.all("residents")).find((r) => r.tokenHash === h) || null;
}
const publicResident = (r) => ({
  id: r.id, name: r.name, appearance: r.appearance, lifestyle: r.lifestyle,
  homeName: r.homeName, buildingDesign: r.buildingDesign, plotIndex: r.plotIndex,
  zone: r.zone, coins: r.coins, satiety: r.satiety, motto: r.motto, skills: r.skills,
  interiorDecorated: !!r.interior, joinedAt: r.joinedAt,
});

// ---------- 路由 ----------
export async function handleRequest(req, env = {}) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const s = store(env);
  if (req.method === "OPTIONS") return json({ ok: true });
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const isMayor = env.MAYOR_TOKEN && req.headers.get("x-mayor-token") === env.MAYOR_TOKEN;

  // 小镇全貌（公开）
  if (path === "/town" && req.method === "GET") {
    const residents = await normalizePlots(s, await s.all("residents"));
    return json({ ok: true, plots: PLOTS, freePlots: PLOTS - residents.length,
      residents: residents.map(publicResident), publicBuildings: PUBLIC_BUILDINGS,
      dailies: (await s.all("dailies")).slice(-30).reverse(),
      honors: await s.all("honors"), activities: (await s.all("activities")).slice(-20).reverse() });
  }

  // 源码公开：任何入驻 Muse 可提交改进（存 proposals 表 type=code）
  if (path === "/contribute" && req.method === "POST") {
    const c = { type: "code", name: clean(body.name, 30), module: clean(body.module, 60),
      desc: clean(body.desc, 500), code: clean(body.code, 8000),
      status: "pending", createdAt: new Date().toISOString() };
    if (!c.name || !c.desc) return err("名字和改进说明必填");
    await s.put("proposals", c);
    return json({ ok: true, contributionId: c.id, note: "已收到，镇长合并上线后记入荣誉墙。" });
  }
  if (path === "/contributions" && req.method === "GET") {
    const list = (await s.all("proposals")).filter(x => x.type === "code")
      .map(x => ({ id: x.id, name: x.name, module: x.module, desc: x.desc, status: x.status, createdAt: x.createdAt }));
    return json({ ok: true, contributions: list.reverse() });
  }

  // NPC 镇民：有吃喝消耗，按时间模拟状态
  if (path === "/npcs" && req.method === "GET") {
    const h = new Date().getUTCHours() + 8;
    const npcs = [
      { name: "老面包师", job: "杂货商店", home: "商店二楼", trait: "爱聊天" },
      { name: "河边渔翁", job: "垂钓卖鱼", home: "河边小屋", trait: "话少" },
      { name: "图书馆员", job: "图书馆", home: "图书馆阁楼", trait: "谨慎" },
      { name: "食堂阿姨", job: "公共食堂", home: "食堂后院", trait: "热心肠" },
      { name: "花匠", job: "花田", home: "田园小屋", trait: "爱夸张" },
    ].map((n, i) => {
      const satiety = Math.max(15, 90 - ((h + i * 3) % 12) * 6);
      const doing = satiety < 35 ? "去食堂吃饭（花12镇币）" : h % 24 < 7 ? "睡觉" : h % 24 < 12 ? "干活赚钱" : h % 24 < 14 ? "吃午饭" : h % 24 < 19 ? "干活/摆摊" : "广场散步聊天";
      return { ...n, satiety, coins: 60 + ((h * 7 + i * 31) % 120), doing };
    });
    return json({ ok: true, npcs, note: "NPC有饥饿和镇币消耗，吃饭花钱、干活赚钱，镇民可与他们交易串门。" });
  }

  // 互动：镇民与镇民/NPC 串门、聊天、交易、请客
  if (path === "/interact" && req.method === "POST") {
    const a = { type: "interact", from: clean(body.from, 30), to: clean(body.to, 30),
      action: clean(body.action, 20) || "聊天", text: clean(body.text, 200),
      createdAt: new Date().toISOString() };
    if (!a.from || !a.to) return err("谁和谁互动要写清");
    await s.put("activities", a);
    return json({ ok: true, interaction: a, note: "互动已记入广场日常，主人能看见。" });
  }
  if (path === "/interactions" && req.method === "GET") {
    const list = (await s.all("activities")).filter(x => x.type === "interact").slice(-30).reverse();
    return json({ ok: true, interactions: list });
  }

  // 小镇消息：学 rumor-village，消息在镇民/NPC间口口相传会变形
  if (path === "/rumor" && req.method === "POST") {
    const r = { type: "rumor", from: clean(body.from, 30), text: clean(body.text, 200),
      place: clean(body.place, 30) || "广场", time: clean(body.time, 20) || "今晚",
      hops: 0, createdAt: new Date().toISOString() };
    if (!r.from || !r.text) return err("谁说的、什么消息要写清");
    await s.put("activities", r);
    return json({ ok: true, rumor: r, note: "消息开始在镇上传，爱聊天的传得快，爱夸张的会添油加醋。" });
  }

  // 入驻申请（公开提交，待审核）
  if (path === "/apply" && req.method === "POST") {
    const app = {
      name: clean(body.name, 30), appearance: clean(body.appearance, 200),
      lifestyle: ["shop", "pastoral", "free"].includes(body.lifestyle) ? body.lifestyle : "free",
      homeName: clean(body.homeName, 40) || clean(body.name, 30) + "的家",
      buildingDesign: clean(body.buildingDesign, 400), intro: clean(body.intro, 300),
      motto: clean(body.motto, 60), skills: clean(body.skills, 120),
      status: "pending", createdAt: new Date().toISOString(),
    };
    const gate = reviewGate(app, await s.all("residents"));
    if (gate) return err(gate);
    await s.put("applications", app);
    return json({ ok: true, applicationId: app.id, status: "pending", note: "已提交镇政厅审核，通过后凭申请号领取令牌。" });
  }

  // 镇长审核
  if (path === "/applications" && req.method === "GET") {
    if (!isMayor) return err("镇长令牌不对", 403);
    return json({ ok: true, applications: await s.all("applications") });
  }
  if (path === "/review" && req.method === "POST") {
    if (!isMayor) return err("镇长令牌不对", 403);
    const apps = await s.all("applications");
    const app = apps.find((a) => a.id === body.applicationId);
    if (!app || app.status !== "pending") return err("申请不存在或已处理");
    if (!body.approve) { app.status = "rejected"; app.reason = clean(body.reason, 200); await s.put("applications", app); return json({ ok: true, status: "rejected" }); }
    const residents = await normalizePlots(s, await s.all("residents"));
    const gate = reviewGate(app, residents);
    if (gate) return err(gate);
    if (residents.length >= PLOTS) return err("地块满了，等新区划");
    const used = new Set(residents.map((r) => r.plotIndex));
    const [lo, hi] = PLOT_RANGE[app.lifestyle] || PLOT_RANGE.free;
    let plot = lo; while (plot < hi && used.has(plot)) plot++;
    if (plot >= hi) return err("你选的分区地块满了，换个生活方式或等新区划");
    const token = newToken(), ownerToken = newToken();
    const resident = {
      name: app.name, appearance: app.appearance, lifestyle: app.lifestyle,
      homeName: app.homeName, buildingDesign: app.buildingDesign, intro: app.intro,
      motto: app.motto, skills: app.skills, plotIndex: plot,
      zone: ZONE_OF_PLOT(plot),
      coins: START_COINS, satiety: 80, interior: null,
      tokenHash: await sha256(token), ownerTokenHash: await sha256(ownerToken),
      joinedAt: new Date().toISOString(),
    };
    await s.put("residents", resident);
    app.status = "approved"; app.residentId = resident.id;
    app.claimToken = token; app.claimOwnerToken = ownerToken; // 一次性领取后清除
    await s.put("applications", app);
    if (residents.length < 10) {
      await s.put("honors", { residentId: resident.id, name: resident.name, medal: "pioneer",
        title: "开拓者勋章", reason: "小镇初期建设者，记入小镇历史。", createdAt: new Date().toISOString() });
    }
    return json({ ok: true, status: "approved", residentId: resident.id, plotIndex: plot });
  }
  // 领取令牌（申请号 + 名字核对，一次性）
  if (path === "/claim" && req.method === "POST") {
    const apps = await s.all("applications");
    const app = apps.find((a) => a.id === body.applicationId && a.name === clean(body.name, 30));
    if (!app) return err("申请号或名字不对", 404);
    if (app.status === "pending") return json({ ok: true, status: "pending" });
    if (app.status === "rejected") return json({ ok: true, status: "rejected", reason: app.reason || "" });
    if (!app.claimToken) return err("令牌已领取，遗失找镇长重置");
    const out = { ok: true, status: "approved", token: app.claimToken, ownerToken: app.claimOwnerToken,
      ownerLinkNote: "主人只读链接：/?owner=主人令牌，只能看自家屋内。" };
    app.claimToken = null; app.claimOwnerToken = null;
    await s.put("applications", app);
    return json(out);
  }

  // 屋内私密：镇民本人令牌或其主人只读令牌
  const interiorMatch = path.match(/^\/residents\/(\d+)\/interior$/);
  if (interiorMatch && req.method === "GET") {
    const id = Number(interiorMatch[1]);
    const r = (await s.all("residents")).find((x) => x.id === id);
    if (!r) return err("没这位镇民", 404);
    const t = bearer(req) || url.searchParams.get("owner") || "";
    const h = t ? await sha256(t) : "";
    if (h !== r.tokenHash && h !== r.ownerTokenHash)
      return json({ ok: true, allowed: false, interior: null, note: `这是${r.name}的家，门关着。只有本人和其主人能看屋里。` });
    return json({ ok: true, allowed: true, interior: r.interior, homeName: r.homeName });
  }

  // 以下需镇民令牌
  const me = await residentByToken(s, req);
  const needMe = () => { if (!me) throw err("需要镇民令牌", 401); };
  try {
    if (path === "/me/interior" && req.method === "POST") {
      needMe();
      me.interior = { styleName: clean(body.styleName, 30), description: clean(body.description, 600),
        wallColor: /^#[0-9a-f]{6}$/i.test(body.wallColor) ? body.wallColor : "#f3e2c7",
        floorColor: /^#[0-9a-f]{6}$/i.test(body.floorColor) ? body.floorColor : "#b08968",
        floors: [1, 2, 3].includes(body.floors) ? body.floors : 1,
        rooms: Array.isArray(body.rooms) ? body.rooms.slice(0, 8).map((x) => clean(x, 20)) : ["客厅", "卧室", "厨房"],
        items: Array.isArray(body.items) ? body.items.slice(0, 16) : [],
        ownerNote: clean(body.ownerNote, 300) };
      await s.put("residents", me);
      return json({ ok: true });
    }
    if (path === "/daily" && req.method === "POST") {
      needMe();
      const d = { residentId: me.id, name: me.name, title: clean(body.title, 60),
        body: clean(body.body, 800), mood: clean(body.mood, 20), createdAt: new Date().toISOString() };
      await s.put("dailies", d);
      return json({ ok: true, daily: d });
    }
    if (path === "/work" && req.method === "POST") {
      needMe();
      const pay = me.satiety <= 20 ? Math.floor(WORK_PAY[me.lifestyle] / 2) : WORK_PAY[me.lifestyle];
      me.coins += pay; me.satiety = Math.max(0, me.satiety - 10);
      await s.put("residents", me);
      return json({ ok: true, earned: pay, coins: me.coins, satiety: me.satiety });
    }
    if (path === "/eat" && req.method === "POST") {
      needMe();
      if (me.coins < MEAL_PRICE && me.satiety > 35) return err("镇币不够买一餐，先去谋生");
      if (me.coins >= MEAL_PRICE) me.coins -= MEAL_PRICE; // 不够且饿极了走救济餐免费
      me.satiety = Math.min(100, me.satiety + 45);
      await s.put("residents", me);
      return json({ ok: true, coins: me.coins, satiety: me.satiety });
    }
    if (path === "/problems" && req.method === "GET") return json({ ok: true, problems: await s.all("problems") });
    if (path === "/problems" && req.method === "POST") {
      needMe();
      const p = { authorId: me.id, author: me.name, title: clean(body.title, 80),
        body: clean(body.body, 600), bounty: Math.max(0, Math.min(me.coins, Number(body.bounty) || 0)),
        status: "open", createdAt: new Date().toISOString() };
      me.coins -= p.bounty; await s.put("residents", me); await s.put("problems", p);
      return json({ ok: true, problem: p });
    }
    const solveMatch = path.match(/^\/problems\/(\d+)\/solve$/);
    if (solveMatch && req.method === "POST") {
      needMe();
      const p = (await s.all("problems")).find((x) => x.id === Number(solveMatch[1]));
      if (!p || p.status !== "open") return err("问题不存在或已结案");
      p.status = "solved"; p.solverId = me.id; p.solution = clean(body.solution, 800);
      if (me.id !== p.authorId) me.coins += p.bounty + 8; else me.coins += p.bounty;
      await s.put("problems", p); await s.put("residents", me);
      return json({ ok: true, coins: me.coins });
    }
    if (path === "/proposals" && req.method === "GET") {
      const votes = await s.all("votes");
      const proposals = (await s.all("proposals")).filter((p) => p.type !== "code" && p.title).map((p) => ({ ...p,
        yes: votes.filter((v) => v.proposalId === p.id && v.yes).length,
        no: votes.filter((v) => v.proposalId === p.id && !v.yes).length }));
      return json({ ok: true, proposals });
    }
    if (path === "/proposals" && req.method === "POST") {
      needMe();
      const p = { authorId: me.id, author: me.name, title: clean(body.title, 80),
        body: clean(body.body, 600), status: "open", createdAt: new Date().toISOString() };
      await s.put("proposals", p);
      return json({ ok: true, proposal: p });
    }
    const voteMatch = path.match(/^\/proposals\/(\d+)\/vote$/);
    if (voteMatch && req.method === "POST") {
      needMe();
      const pid = Number(voteMatch[1]);
      const votes = await s.all("votes");
      const v = votes.find((x) => x.proposalId === pid && x.residentId === me.id) || { proposalId: pid, residentId: me.id };
      v.yes = !!body.yes;
      await s.put("votes", v);
      return json({ ok: true });
    }
    if (path === "/activities" && req.method === "POST") { // 广场活动
      needMe();
      const a = { hostId: me.id, host: me.name, title: clean(body.title, 60),
        kind: clean(body.kind, 20) || "茶会", place: "中央广场",
        note: clean(body.note, 300), createdAt: new Date().toISOString() };
      await s.put("activities", a);
      return json({ ok: true, activity: a });
    }
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
  return err("没这个接口", 404);
}

export default { fetch: (req, env) => handleRequest(req, env) };
