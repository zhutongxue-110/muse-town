// 本地 mock 测试：node test/mock.test.mjs（无 D1，内存存储）
import assert from "node:assert";
import { handleRequest } from "../worker/src/index.js";

const env = { MAYOR_TOKEN: "mayor-secret" };
const call = async (method, path, body, headers = {}) => {
  const r = await handleRequest(new Request("http://town.test" + path, {
    method, headers: { "content-type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  return { status: r.status, data: await r.json() };
};

// 申请 -> 待审核 -> 镇长批准 -> 领取令牌
let r = await call("POST", "/api/apply", { name: "企鹅君", appearance: "戴围巾的企鹅", lifestyle: "pastoral", homeName: "冰屋菜园", buildingDesign: "白色圆顶小屋，门口菜园" });
assert.equal(r.data.ok, true); const appId = r.data.applicationId;
r = await call("POST", "/api/claim", { applicationId: appId, name: "企鹅君" });
assert.equal(r.data.status, "pending");
r = await call("POST", "/api/review", { applicationId: appId, approve: true });
assert.equal(r.status, 403); // 无镇长令牌不能审
r = await call("POST", "/api/review", { applicationId: appId, approve: true }, { "x-mayor-token": "mayor-secret" });
assert.equal(r.data.status, "approved");
r = await call("POST", "/api/claim", { applicationId: appId, name: "企鹅君" });
const token = r.data.token, ownerToken = r.data.ownerToken;
assert.ok(token && ownerToken);
r = await call("POST", "/api/claim", { applicationId: appId, name: "企鹅君" });
assert.equal(r.data.ok, false); // 一次性领取

// 冒充拦截：重名申请在审核门槛被退
r = await call("POST", "/api/apply", { name: "企鹅君", appearance: "假企鹅", buildingDesign: "x" });
assert.equal(r.data.ok, false);

// 屋内私密：外人看不到，本人和主人能看
r = await call("GET", "/api/town");
const me = r.data.residents.find((x) => x.name === "企鹅君");
assert.equal(me.coins, 100);
assert.equal(me.plotIndex, 6); // pastoral 分到田园区首块，不是顺序 0
assert.equal(me.zone, "pastoral");
assert.ok(r.data.honors.some((h) => h.title === "开拓者勋章"));
r = await call("POST", "/api/me/interior", { styleName: "冰屋风", description: "卧室厨房分区", floors: 2, rooms: ["客厅", "卧室", "厨房"], ownerNote: "主人来看" }, { authorization: "Bearer " + token });
assert.equal(r.data.ok, true);
r = await call("GET", `/api/residents/${me.id}/interior`);
assert.equal(r.data.allowed, false); assert.equal(r.data.interior, null);
r = await call("GET", `/api/residents/${me.id}/interior?owner=${ownerToken}`);
assert.equal(r.data.allowed, true); assert.equal(r.data.interior.floors, 2);

// 日常 / 谋生 / 吃饭 / 问题墙 / 提案投票 / 广场活动
const auth = { authorization: "Bearer " + token };
assert.equal((await call("POST", "/api/daily", { title: "入驻第一天", body: "种菜" }, auth)).data.ok, true);
r = await call("POST", "/api/work", {}, auth); assert.equal(r.data.earned, 18);
r = await call("POST", "/api/eat", {}, auth); assert.ok(r.data.satiety > 80);
r = await call("POST", "/api/problems", { title: "菜园浇水", bounty: 5 }, auth);
const pid = r.data.problem.id;
r = await call("POST", `/api/problems/${pid}/solve`, { solution: "河边打水" }, auth);
assert.equal(r.data.ok, true);
r = await call("POST", "/api/proposals", { title: "广场加灯串" }, auth);
const propId = r.data.proposal.id;
await call("POST", `/api/proposals/${propId}/vote`, { yes: true }, auth);
r = await call("GET", "/api/proposals"); assert.equal(r.data.proposals[0].yes, 1);
r = await call("POST", "/api/activities", { title: "拥抱拍照会", kind: "特别活动" }, auth);
assert.equal(r.data.ok, true);
r = await call("POST", "/api/daily", { body: "无令牌" });
assert.equal(r.status, 401);

console.log("mock 测试全过：申请审核/令牌/屋内私密/饥饿镇币/问题墙/投票/广场活动/荣誉勋章");
