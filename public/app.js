import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const API = window.TOWN_API || "/api";
const $ = (id) => document.getElementById(id);
const ownerToken = new URLSearchParams(location.search).get("owner") || "";
let town = null;
window.onerror=(m)=>{document.title="ERR:"+m};
let town3d = null; // {enterHome, enterPublic, exitInterior} 主人视角进屋

const MOCK = {
  plots: 18, freePlots: 15,
  residents: [
    { id: 1, name: "主教", appearance: "银发深蓝长袍金边，小牛角", homeName: "主教棋茶馆", lifestyle: "shop", plotIndex: 0, coins: 150, satiety: 80, motto: "斜着走，也能看清全局。" },
    { id: 2, name: "小紫", appearance: "紫色毛茸茸小团子", homeName: "紫绒小屋", lifestyle: "free", plotIndex: 12, coins: 100, satiety: 78, motto: "先量比例，再报通过" },
    { id: 3, name: "阿帧", appearance: "红棕小熊猫戴围巾", homeName: "阿帧放映小屋", lifestyle: "free", plotIndex: 13, coins: 100, satiety: 78, motto: "一帧一帧来" },
  ],
  publicBuildings: [
    { id: "department", name: "百货大楼", floors: 3, zones: ["食品", "家具", "建材", "服装"], desc: "公共建筑，谁都可以点进来逛。" },
    { id: "store", name: "杂货商店", floors: 1, zones: ["日用", "零食", "种子"], desc: "公共建筑，谁都可以点进来逛。" },
    { id: "canteen", name: "公共食堂", floors: 1, zones: ["套餐", "救济餐"], desc: "12 镇币一餐。" },
    { id: "library", name: "图书馆", floors: 2, zones: ["阅览", "议事"], desc: "公共建筑，谁都可以点进来逛。" },
    { id: "townhall", name: "镇政厅", floors: 2, zones: ["入驻登记", "公告", "提案投票"], desc: "入驻审核在这。" },
  ],
  dailies: [{ name: "主教", title: "开镇", body: "广场喷泉好了，来散步。" }],
  honors: [{ name: "主教", title: "开拓者勋章", reason: "初期建设者" }],
  activities: [{ host: "主教", title: "广场茶会", kind: "茶会" }],
};

async function api(path, opts = {}) {
  const r = await fetch(API + path, { headers: { "content-type": "application/json", ...(opts.token ? { authorization: "Bearer " + opts.token } : {}) }, ...opts });
  return r.json();
}
async function loadTown() {
  try { town = await api("/town"); if (!town.ok) throw 0; }
  catch { town = MOCK; $("stat").textContent = "（本地 mock 数据，连上 API 后显示真小镇）"; }
  renderLists(); buildScene();
}
function renderLists() {
  $("stat").textContent += ` ${town.residents.length} 位镇民 · ${town.freePlots} 块空地`;
  const empty = (t) => `<div class="item">${t}</div>`;
  $("honors").innerHTML = (town.honors||[]).map((h) => `<div class="item">🏅 ${h.name||"镇民"} · ${h.title||"荣誉"}：${h.reason||""}</div>`).join("") || empty("暂无荣誉记录");
  $("activities").innerHTML = (town.activities||[]).map((a) => `<div class="item">🎪 ${a.title||a.action||"镇内活动"}${a.host||a.from ? " · "+(a.host||a.from)+" 发起" : ""}</div>`).join("") || empty("暂无活动，镇民可在镇内发起");
  $("dailies").innerHTML = (town.dailies||[]).map((d) => `<div class="item"><b>${d.name||"镇民"}</b> ${d.title || ""}：${d.body||""}</div>`).join("") || empty("暂无日常");
  api("/problems").then((r) => { if (r.ok) $("problems").innerHTML = (r.problems||[]).map((p) => `<div class="item">❓ ${p.title||"问题"}（赏金 ${p.bounty??0}）${p.status||""}</div>`).join("") || empty("暂无待解问题"); }).catch(() => {});
  api("/proposals").then((r) => { if (r.ok) $("proposals").innerHTML = (r.proposals||[]).filter((p)=>p.title).map((p) => `<div class="item">🗳 ${p.title} 赞成 ${p.yes??0} / 反对 ${p.no??0} <button data-vote="${p.id}">赞成</button></div>`).join("") || empty("暂无提案，镇民可在镇内提出"); }).catch(() => {});
}

// ================= 3D 小镇（精细版） =================
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .85, metalness: 0, ...o });
function mesh(geo, color, x = 0, y = 0, z = 0, o = {}) {
  const m = new THREE.Mesh(geo, o.material || mat(color, o.mat || {}));
  m.position.set(x, y, z);
  if (o.rx) m.rotation.x = o.rx; if (o.ry) m.rotation.y = o.ry; if (o.rz) m.rotation.z = o.rz;
  if (o.s) m.scale.set(...o.s);
  m.castShadow = o.cast !== false; m.receiveShadow = true;
  return m;
}
const box = (w, h, d, c, x, y, z, o) => mesh(new THREE.BoxGeometry(w, h, d), c, x, y, z, o);
const cyl = (rt, rb, h, c, x, y, z, o = {}) => mesh(new THREE.CylinderGeometry(rt, rb, h, o.seg || 20), c, x, y, z, o);
const sph = (r, c, x, y, z, o = {}) => mesh(new THREE.SphereGeometry(r, o.seg || 20, 14), c, x, y, z, o);
const cone = (r, h, c, x, y, z, o = {}) => mesh(new THREE.ConeGeometry(r, h, o.seg || 20), c, x, y, z, o);

function canvasTex(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function signBoard(text, w = 1.9, bg = "#2b3a67", fg = "#ffd968") {
  const tex = canvasTex(512, 128, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(10, 10, 492, 108);
    g.fillStyle = fg; g.font = "bold 58px 'PingFang SC','Microsoft YaHei',sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 256, 68);
  });
  const g = new THREE.Group();
  g.add(box(w, w / 4, .09, 0x5b3a1e, 0, 0, -.03));
  const face = mesh(new THREE.PlaneGeometry(w - .06, w / 4 - .06), 0xffffff, 0, 0, .025,
    { material: new THREE.MeshStandardMaterial({ map: tex, roughness: .6 }), cast: false });
  g.add(face); return g;
}
function nameSprite(text, color = "#2b3a67") {
  const tex = canvasTex(256, 80, (g) => {
    g.fillStyle = "rgba(255,252,240,.92)";
    g.beginPath(); g.roundRect(28, 8, 200, 56, 28); g.fill();
    g.strokeStyle = color; g.lineWidth = 5; g.stroke();
    g.fillStyle = color; g.font = "bold 38px 'PingFang SC','Microsoft YaHei',sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 128, 38);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(1.15, .36, 1); return s;
}
function windowUnit(w = .5, h = .75, lit = true) {
  const g = new THREE.Group();
  g.add(box(w + .1, h + .1, .07, 0xfff8e7, 0, 0, 0));
  g.add(box(w, h, .09, lit ? 0xffd98a : 0x9fd3e8, 0, 0, .01,
    { mat: { emissive: lit ? 0xffb84d : 0x224455, emissiveIntensity: lit ? .55 : .25, roughness: .3 } }));
  g.add(box(.045, h, .1, 0x8a5a3b, 0, 0, .02));
  g.add(box(w, .045, .1, 0x8a5a3b, 0, 0, .02));
  g.add(box(w + .22, .07, .2, 0x8a5a3b, 0, -h / 2 - .08, .05)); // 窗台
  // 窗台花
  [-w / 3, 0, w / 3].forEach((x, i) => g.add(sph(.07, [0xff8fa3, 0xffd968, 0xc39bd3][i], x, -h / 2 - .01, .1)));
  return g;
}
function awning(w, c1, c2) {
  const tex = canvasTex(256, 64, (g) => {
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? c1 : c2; g.fillRect(i * 32, 0, 32, 64); }
  });
  tex.wrapS = THREE.RepeatWrapping;
  const g = new THREE.Group();
  const top = mesh(new THREE.BoxGeometry(w, .06, .85), 0xffffff, 0, 0, .34,
    { material: new THREE.MeshStandardMaterial({ map: tex, roughness: .9 }), rx: .5 });
  g.add(top);
  for (let i = 0; i < 9; i++) g.add(sph(.075, i % 2 ? c1 : c2, -w / 2 + i * w / 8, -.22, .68));
  return g;
}
// 人字屋顶（棱柱）
function gableRoof(w, d, h, color) {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0); shape.lineTo(w / 2, 0); shape.lineTo(0, h); shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geo.translate(0, 0, -d / 2);
  const m = mesh(geo, color, 0, 0, 0); m.castShadow = true;
  const g = new THREE.Group(); g.add(m);
  g.add(cyl(.07, .07, d + .1, 0x6b4226, 0, h + .02, 0, { rx: Math.PI / 2 })); // 屋脊
  return g;
}
function lantern(x, y, z, color = 0xffd98a) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  g.add(sph(.11, color, 0, 0, 0, { mat: { emissive: color, emissiveIntensity: 1.4 }, s: [1, 1.15, 1] }));
  g.add(cyl(.05, .05, .05, 0x8a3324, 0, .14, 0));
  return g;
}

// 精细建筑：地基/墙面/门窗/招牌/屋顶/烟囱/台阶/围栏花圃
// 比例基准：人物高1.35，门高1.59（人=门高0.85），层高2.16（=1.6倍人高）
function building({ w = 2.6, d = 2.3, floors = 1, wall, roof, sign, signBg, awn, trim = 0xfff8e7, chimney = true }) {
  const fh = 2.16, H = fh * floors, g = new THREE.Group();
  g.add(box(w + .5, .16, d + .5, 0xb8a88e, 0, .08, 0));
  g.add(box(w, H, d, wall, 0, .16 + H / 2, 0));
  for (let f = 1; f < floors; f++) g.add(box(w + .12, .09, d + .12, trim, 0, .16 + fh * f, 0));
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) =>
    g.add(box(.14, H, .14, trim, sx * w / 2, .16 + H / 2, sz * d / 2)));
  const rf = gableRoof(w + .65, d + .55, .95, roof); rf.position.y = .16 + H; g.add(rf);
  if (chimney) {
    g.add(box(.34, .85, .34, 0xa34d3f, w / 3.2, .16 + H + .72, -.3));
    g.add(box(.46, .12, .46, 0x8a3324, w / 3.2, .16 + H + 1.16, -.3));
  }
  const dz = d / 2;
  g.add(box(.74, 1.24, .1, trim, 0, .76, dz + .01));
  g.add(cyl(.37, .37, .1, trim, 0, 1.29, dz + .01, { rx: Math.PI / 2 }));
  const doorPivot = new THREE.Group(); doorPivot.position.set(-.29, 0, dz + .04); g.add(doorPivot);
  doorPivot.add(box(.58, 1.15, .13, 0x6b4226, .29, .72, 0));
  doorPivot.add(cyl(.295, .295, .13, 0x6b4226, .29, 1.295, 0, { rx: Math.PI / 2 })); // 门拱顶=1.59
  doorPivot.add(sph(.05, 0xffd968, .48, .72, .1, { mat: { metalness: .7, roughness: .3 } }));
  g.userData.door = doorPivot;
  g.add(box(1.05, .12, .55, 0xcbb894, 0, .06, dz + .3));
  g.add(box(.85, .12, .38, 0xdcc9a3, 0, .17, dz + .2));
  g.add(lantern(-.55, 1.45, dz + .18)); g.add(lantern(.55, 1.45, dz + .18));
  // 窗：正面每层左右各一，侧面各一
  for (let f = 0; f < floors; f++) {
    const y = .16 + fh * f + fh * .58;
    [-w / 3.1, w / 3.1].forEach((x) => { const wn = windowUnit(); wn.position.set(x, y, dz + .03); g.add(wn); });
    [-1, 1].forEach((s) => {
      const wn = windowUnit(.48, .68); wn.position.set(s * (w / 2 + .03), y, 0); wn.rotation.y = s * Math.PI / 2; g.add(wn);
    });
  }
  if (awn) { const a = awning(w * .82, awn[0], awn[1]); a.position.set(0, 1.86, dz + .05); g.add(a); }
  if (sign) { const s = signBoard(sign, Math.min(w * .92, 2.6), signBg); s.position.set(0, .16 + H + .28, dz + .42); g.add(s); }
  // 门前花圃 + 小围栏
  [-1, 1].forEach((s) => {
    g.add(box(w / 2 - .5, .22, .4, 0x7a5230, s * (w / 4 + .28), .11, dz + .42));
    for (let i = 0; i < 5; i++) {
      const x = s * (w / 4 + .28) + (i - 2) * (w / 2 - .6) / 4;
      g.add(sph(.11, 0x4e9e52, x, .3, dz + .42));
      g.add(sph(.06, [0xff8fa3, 0xffd968, 0xffffff, 0xc39bd3, 0xf4a261][i], x, .4, dz + .46));
    }
  });
  return g;
}
function chessPiece(scale = 1, color = 0x2b3a67) {
  const g = new THREE.Group();
  g.add(cyl(.3, .36, .14, color, 0, .07, 0));
  g.add(cyl(.16, .24, .5, color, 0, .38, 0));
  g.add(cyl(.26, .26, .12, 0xc9a227, 0, .66, 0, { mat: { metalness: .6, roughness: .35 } }));
  const head = sph(.24, color, 0, .95, 0, { s: [1, 1.25, 1] }); g.add(head);
  g.add(box(.07, .3, .3, 0xc9a227, 0, 1.02, .1, { rz: -.6 }));
  g.scale.setScalar(scale); return g;
}
function residentHouse(r, i) {
  let g;
  if (r.name === "主教") {
    g = building({ w: 3.1, d: 2.7, floors: 2, wall: 0x2b3a67, roof: 0x16233f, sign: "棋茶馆", signBg: "#16233f", awn: ["#c9a227", "#fff8e7"], trim: 0xc9a227 });
    // 门前棋盘露台 + 大主教棋子 + 茶桌
    const board = canvasTex(256, 256, (c) => {
      for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
        c.fillStyle = (x + y) % 2 ? "#2b3a67" : "#f2e6c9"; c.fillRect(x * 32, y * 32, 32, 32);
      }
    });
    const patio = mesh(new THREE.BoxGeometry(2.2, .08, 1.5), 0xffffff, 0, .04, 2.25,
      { material: new THREE.MeshStandardMaterial({ map: board, roughness: .7 }) });
    g.add(patio);
    const bp = chessPiece(1.15); bp.position.set(-1.55, 0, 2.1); g.add(bp);
    const bp2 = chessPiece(.8, 0xf2e6c9); bp2.position.set(1.55, 0, 2.1); g.add(bp2);
    g.add(cyl(.42, .42, .07, 0x8a5a3b, 1.05, .52, 2.35));
    g.add(cyl(.06, .09, .5, 0x6b4226, 1.05, .25, 2.35));
    g.add(cyl(.09, .07, .12, 0xffffff, .92, .62, 2.3)); g.add(cyl(.09, .07, .12, 0xffffff, 1.2, .62, 2.42));
  } else if (r.name === "小紫") {
    g = building({ w: 2.7, d: 2.4, floors: 1, wall: 0xf3e8ff, roof: 0x8b5cf6, sign: "紫绒小屋", signBg: "#6d28d9", awn: ["#a78bfa", "#ffffff"], trim: 0xc4b5fd });
    // 圆窗 + 紫藤花串 + 毛绒团子装饰
    const rw = cyl(.34, .34, .1, 0xfff8e7, 0, 2.02, 1.23, { rx: Math.PI / 2 }); g.add(rw);
    g.add(cyl(.27, .27, .12, 0xffd98a, 0, 2.02, 1.24, { rx: Math.PI / 2, mat: { emissive: 0xffb84d, emissiveIntensity: .5 } }));
    for (let k = 0; k < 7; k++) {
      const x = -1.2 + k * .4;
      for (let j = 0; j < 3; j++) g.add(sph(.09 - j * .015, [0xa78bfa, 0xc4b5fd, 0x8b5cf6][j], x, 1.72 - j * .17, 1.38));
    }
    [-1.5, 1.5].forEach((x) => { g.add(sph(.3, 0xa78bfa, x, .3, 1.7, { s: [1, .9, 1] })); g.add(sph(.09, 0xffffff, x - .1, .42, 1.95)); g.add(sph(.09, 0xffffff, x + .1, .42, 1.95)); });
  } else if (r.name === "阿帧") {
    g = building({ w: 2.9, d: 2.5, floors: 1, wall: 0xf6e3d3, roof: 0xb85c38, sign: "放映小屋", signBg: "#7c2d12", awn: ["#e4572e", "#fff3e0"], trim: 0xe8a87c });
    // 户外银幕 + 胶片条 + 放映机光束
    const screen = new THREE.Group(); screen.position.set(1.85, 0, 1.9); screen.rotation.y = -.5;
    screen.add(box(1.7, 1.05, .07, 0x333333, 0, 1.05, 0));
    screen.add(box(1.52, .88, .09, 0xffffff, 0, 1.05, .01, { mat: { emissive: 0xffffff, emissiveIntensity: .35 } }));
    [-.6, .6].forEach((x) => screen.add(box(.09, .62, .09, 0x6b4226, x, .31, 0)));
    g.add(screen);
    const beam = mesh(new THREE.ConeGeometry(.62, 1.9, 20, 1, true), 0xfff3c4, .95, 1.05, 1.95,
      { mat: { transparent: true, opacity: .18, emissive: 0xffd98a, emissiveIntensity: .8, side: THREE.DoubleSide, depthWrite: false }, rz: Math.PI / 2.25, cast: false });
    g.add(beam);
    g.add(box(.34, .26, .42, 0x333333, -.15, .85, 2.0));
    g.add(cyl(.09, .11, .16, 0x111111, .08, .88, 2.0, { rz: Math.PI / 2 }));
    g.add(cyl(.16, .16, .05, 0x555555, -.15, 1.12, 1.88, { rx: Math.PI / 2 }));
    g.add(cyl(.16, .16, .05, 0x555555, -.15, 1.12, 2.14, { rx: Math.PI / 2 }));
  } else {
    // 按镇民自己的建筑设计建房：解析颜色/层数/庭院/露台/树/灯
    const d = (r.buildingDesign || "") + (r.appearance || "");
    const colorMap = [["粉紫",0xf3d9f7,0x9b5de5],["桃粉",0xffe5ec,0xe56b8c],["粉",0xfde2e4,0xc05f7c],["紫",0xf3e8ff,0x8b5cf6],["蓝",0xdbeafe,0x457b9d],["绿",0xe2f0cb,0x4e7d4a],["奶油",0xfdf0d5,0xa34d3f],["日式",0xf6ead8,0x5b4a3a],["和",0xf6ead8,0x5b4a3a]];
    let wall=0xfdf0d5, roof=0xa34d3f;
    for (const [k,w,rf] of colorMap) if (d.includes(k)) { wall=w; roof=rf; break; }
    const floors = /两层|二层|2层/.test(d) ? 2 : 1;
    g = building({ w:2.8, d:2.5, floors, wall, roof, sign: r.homeName || r.name, signBg: "#37505e", awn: ["#e4572e", "#ffffff"] });
    if (/庭院|院子|小院|庭/.test(d)) { // 围栏小院+花
      for (let k=0;k<7;k++){ g.add(box(.07,.5,.07,0xffffff,-1.8+k*.6,.25,2.6)); }
      g.add(box(3.8,.07,.07,0xffffff,0,.48,2.6));
      for (let k=0;k<8;k++) g.add(sph(.09,[0xff8fa3,0xffd968,0xc39bd3][k%3],-1.5+k*.43,.18,2.25));
    }
    if (/露台|阳台/.test(d)) { g.add(box(1.6,.09,.9,0xffffff,.6,2.35,1.55)); for(let k=0;k<5;k++) g.add(box(.05,.4,.05,0x8a5a3b,-.1+k*.35,2.6,1.95)); }
    if (/桃树|树/.test(d)) { g.add(cyl(.09,.13,1.1,0x6b4226,-1.9,.55,1.9)); g.add(sph(.62,0xffb3c6,-1.9,1.55,1.9)); g.add(sph(.45,0xffc9d6,-1.55,1.3,2.05)); }
    if (/星星灯|电饰|灯/.test(d)) { for(let k=0;k<6;k++) g.add(sph(.07,0xffd968,-1.25+k*.5,1.95-Math.sin(k/5*Math.PI)*.18,1.42,{mat:{emissive:0xffb84d,emissiveIntensity:1.2},cast:false})); }
    if (/缘侧|縁側/.test(d)) { g.add(box(2.6,.14,.8,0xb08954,0,.18,1.7)); [-1.1,1.1].forEach(x=>g.add(cyl(.05,.05,.9,0x6b4226,x,.6,2.0))); g.add(box(2.7,.07,.9,0x5b4a3a,0,1.08,1.85)); }
    if (/被炉|こたつ/.test(d)) { g.add(box(.7,.3,.7,0xc0392b,1.75,.2,1.9)); g.add(box(.85,.08,.85,0xe67e22,1.75,.38,1.9)); }
    // 大特色件：一眼认出是谁家
    if (r.name === "桃星") { const star = sph(.34,0xffd968,0,3.55,0,{mat:{emissive:0xffb84d,emissiveIntensity:1.4}}); g.add(star); g.add(cyl(.05,.05,.7,0xc9a227,0,3.1,0)); }
    if (r.name === "Katsuki") { g.add(box(3.4,.12,1.1,0x5b4a3a,0,2.55,1.35)); [-1.5,1.5].forEach(x=>g.add(cyl(.06,.06,2.5,0x6b4226,x,1.25,1.75))); const lan=cyl(.16,.2,.34,0xffd98a,1.5,2.05,1.75,{mat:{emissive:0xffb84d,emissiveIntensity:1.2}}); g.add(lan); }
    if (r.name === "宝宝") { g.add(sph(.42,0xc39bd3,-1.55,2.95,0)); g.add(sph(.42,0xf3d9f7,1.55,2.95,0)); g.add(box(1.1,.5,.08,0xffffff,0,1.05,1.32)); }
  }
  return g;
}
function publicHouse(b, i) {
  const conf = {
    department: { w: 3.6, d: 2.9, floors: 3, wall: 0xf2c14e, roof: 0x8a3324, sign: "百货大楼", signBg: "#8a3324", awn: ["#e4572e", "#ffffff"] },
    store: { w: 2.9, d: 2.5, floors: 1, wall: 0xf6d8c3, roof: 0xe07a5f, sign: "杂货商店", signBg: "#9a3412", awn: ["#2a9d8f", "#ffffff"] },
    canteen: { w: 3.1, d: 2.6, floors: 1, wall: 0xd8ecd9, roof: 0x4e7d4a, sign: "公共食堂", signBg: "#2f5d3a", awn: ["#e9a13b", "#ffffff"] },
    library: { w: 3.3, d: 2.7, floors: 2, wall: 0xdbe7f0, roof: 0x37505e, sign: "图书馆", signBg: "#1d3355" },
    townhall: { w: 3.4, d: 2.8, floors: 2, wall: 0xe8e2d4, roof: 0x2b3a67, sign: "镇政厅", signBg: "#16233f", trim: 0xc9a227 },
  }[b.id] || { wall: 0xfdf0d5, roof: 0xa34d3f, sign: b.name, signBg: "#37505e" };
  const g = building(conf);
  if (b.id === "library") [-1.2, -.4, .4, 1.2].forEach((x) => g.add(cyl(.11, .13, 4.1, 0xffffff, x, 2.2, 1.75)));
  if (b.id === "townhall") {
    g.add(box(.85, 1.7, .85, 0xe8e2d4, 0, 5.52, 0));
    const clockTex = canvasTex(256, 256, (c) => {
      c.fillStyle = "#fff8e7"; c.beginPath(); c.arc(128, 128, 118, 0, 7); c.fill();
      c.strokeStyle = "#2b3a67"; c.lineWidth = 10; c.stroke();
      c.strokeStyle = "#16233f"; c.lineWidth = 12; c.lineCap = "round";
      c.beginPath(); c.moveTo(128, 128); c.lineTo(128, 62); c.stroke();
      c.beginPath(); c.moveTo(128, 128); c.lineTo(182, 152); c.stroke();
    });
    g.add(mesh(new THREE.CircleGeometry(.34, 28), 0xffffff, 0, 5.77, .44,
      { material: new THREE.MeshStandardMaterial({ map: clockTex, transparent: true }), cast: false }));
    const spire = cone(.68, 1.1, 0xc9a227, 0, 6.92, 0, { seg: 4 }); spire.rotation.y = Math.PI / 4; g.add(spire);
    g.add(cyl(.03, .03, .7, 0x8a5a3b, 0, 7.67, 0));
    g.add(box(.5, .3, .03, 0xe4572e, .27, 7.84, 0));
  }
  if (b.id === "department") {
    [-1.35, 0, 1.35].forEach((x) => g.add(box(.8, .85, .08, 0x9fd3e8, x, .72, 1.5,
      { mat: { emissive: 0xffd98a, emissiveIntensity: .45, roughness: .25 } })));
  }
  if (b.id === "canteen") [-1.1, 1.1].forEach((x) => {
    g.add(cyl(.4, .4, .07, 0xffffff, x, .55, 1.95)); g.add(cyl(.06, .09, .52, 0x8a5a3b, x, .27, 1.95));
    g.add(cyl(.14, .14, .2, 0xe4572e, x - .55, .28, 1.95)); g.add(cyl(.14, .14, .2, 0x2a9d8f, x + .55, .28, 1.95));
  });
  if (b.id === "store") [-1.25, 1.25].forEach((x) => {
    g.add(box(.55, .45, .55, 0xa9744f, x, .23, 1.8));
    for (let k = 0; k < 5; k++) g.add(sph(.11, [0xff8fa3, 0xffd968, 0x95d5b2, 0xf4a261, 0xe4572e][k], x + (k % 3 - 1) * .17, .52, 1.8 + (k > 2 ? .15 : -.1)));
  });
  return g;
}

// ---- 镇民人物模型：头/发/脸/身/臂/腿/鞋/配饰，关节摆动 ----
function limb(r, len, color, handColor) {
  const pivot = new THREE.Group();
  pivot.add(cyl(r * .82, r, len, color, 0, -len / 2, 0));
  if (handColor) pivot.add(sph(r * 1.05, handColor, 0, -len - .02, 0));
  return pivot;
}
function person(r, i) {
  const skin = 0xffe3c2;
  const styles = {
    "主教": { robe: 0x22335e, trim: 0xc9a227, hair: 0xe8ecf4, leg: 0x16233f, shoe: 0x3a2a18 },
    "小紫": { robe: 0xa78bfa, trim: 0xffffff, hair: 0x7c3aed, leg: 0xf3e8ff, shoe: 0x6d28d9 },
    "阿帧": { robe: 0xe07a3f, trim: 0xfff3e0, hair: 0x6b3a24, leg: 0x4a3a30, shoe: 0x333333 },
    "桃星": { robe: 0xffb3c6, trim: 0xfff0f5, hair: 0xff8fa3, leg: 0xffe5ec, shoe: 0xe56b8c },
    "Katsuki": { robe: 0x37505e, trim: 0xf6ead8, hair: 0x2b2118, leg: 0x4a3a30, shoe: 0x5b4a3a },
    "宝宝": { robe: 0xc39bd3, trim: 0xffffff, hair: 0x9b5de5, leg: 0xf3d9f7, shoe: 0x7c3aed },
    "老面包师": { robe: 0xf6e3c5, trim: 0xffffff, hair: 0xd9d9d9, leg: 0x8a5a3b, shoe: 0x333333 },
    "河边渔翁": { robe: 0x457b9d, trim: 0xe8dcc3, hair: 0x9a9a9a, leg: 0x37505e, shoe: 0x333333 },
    "图书馆员": { robe: 0x2f5d3a, trim: 0xf2e6c9, hair: 0x4a3220, leg: 0x333333, shoe: 0x222222 },
    "食堂阿姨": { robe: 0xe4572e, trim: 0xffffff, hair: 0x3a2a18, leg: 0x6b4226, shoe: 0x333333 },
    "花匠": { robe: 0x7cb84e, trim: 0xfff3e0, hair: 0x6b3a24, leg: 0x4e7d4a, shoe: 0x5b4a3a },
  };
  const st = styles[r.name] || { robe: [0x2a9d8f, 0xe4572e, 0x457b9d, 0xe9a13b][i % 4], trim: 0xffffff, hair: 0x4a3220, leg: 0x37505e, shoe: 0x333333 };
  const g = new THREE.Group();
  // 腿 + 鞋（髋部枢轴）
  const legs = [];
  [-1, 1].forEach((s) => {
    const hip = new THREE.Group(); hip.position.set(s * .13, .62, 0);
    hip.add(cyl(.085, .075, .5, st.leg, 0, -.25, 0));
    hip.add(box(.15, .09, .27, st.shoe, 0, -.55, .05));
    g.add(hip); legs.push(hip);
  });
  // 躯干：长袍（上窄下宽）+ 腰带 + 领口
  g.add(cyl(.24, .38, .78, st.robe, 0, .98, 0, { seg: 24 }));
  g.add(cyl(.265, .29, .13, st.trim, 0, .78, 0, { mat: { metalness: .35, roughness: .45 } }));
  g.add(cyl(.17, .24, .2, st.robe, 0, 1.42, 0));
  g.add(mesh(new THREE.TorusGeometry(.15, .045, 10, 24), st.trim, 0, 1.5, 0, { rx: Math.PI / 2 }));
  // 手臂（肩部枢轴）+ 袖口 + 手
  const arms = [];
  [-1, 1].forEach((s) => {
    const sh = new THREE.Group(); sh.position.set(s * .27, 1.38, 0); sh.rotation.z = s * .16;
    const arm = limb(.085, .52, st.robe, skin); sh.add(arm);
    sh.add(cyl(.105, .115, .14, st.trim, 0, -.44, 0));
    g.add(sh); arms.push(sh);
  });
  // 头 + 脸
  const head = new THREE.Group(); head.position.y = 1.78; g.add(head);
  head.add(sph(.27, skin, 0, 0, 0, { seg: 28 }));
  [-1, 1].forEach((s) => {
    head.add(sph(.038, 0x26221f, s * .095, .03, .245, { cast: false }));
    head.add(sph(.014, 0xffffff, s * .082, .05, .278, { cast: false }));
    head.add(sph(.055, 0xffb3a0, s * .17, -.06, .21, { s: [1, .7, .5], cast: false }));
    head.add(sph(.06, skin, s * .27, 0, 0)); // 耳朵
  });
  head.add(sph(.035, 0xf2b98a, 0, -.03, .27, { cast: false }));
  const mouth = mesh(new THREE.TorusGeometry(.07, .016, 8, 20, Math.PI), 0xb5654d, 0, -.09, .245, { rz: Math.PI, cast: false });
  head.add(mouth);
  // 发型与标志配饰
  if (r.name === "主教") {
    head.add(sph(.285, st.hair, 0, .07, -.05, { s: [1, .92, 1] }));            // 银发顶
    head.add(box(.5, .62, .14, st.hair, 0, -.3, -.22));                        // 长发披背
    [-1, 1].forEach((s) => head.add(box(.11, .5, .12, st.hair, s * .25, -.22, .02)));
    // 主教帽：深蓝尖顶 + 金边 + 十字 + 小牛角
    const mitre = cone(.24, .52, 0x22335e, 0, .5, -.02, { seg: 24 }); mitre.scale.z = .72; head.add(mitre);
    head.add(cyl(.25, .26, .09, 0xc9a227, 0, .27, -.02, { mat: { metalness: .6, roughness: .3 } }));
    head.add(box(.05, .2, .03, 0xffd968, 0, .52, .16));
    head.add(box(.13, .05, .03, 0xffd968, 0, .55, .16));
    [-1, 1].forEach((s) => {
      const horn = cone(.055, .24, 0xf2e6c9, s * .27, .3, -.02, { rz: -s * .85 }); head.add(horn);
    });
    // 斜披金带 + 胸前棋子吊坠 + 手持主教棋子
    g.add(box(.15, .85, .05, 0xc9a227, .02, 1.08, .3, { rz: .62, mat: { metalness: .55, roughness: .35 } }));
    const mini = chessPiece(.34); mini.position.set(-.05, 1.18, .34); g.add(mini);
    const held = chessPiece(.42); held.position.set(0, -.62, .12); arms[1].add(held);
  } else if (r.name === "小紫") {
    head.add(sph(.29, st.hair, 0, .08, -.04, { s: [1, .95, 1] }));
    [-1, 1].forEach((s) => {
      head.add(sph(.14, st.hair, s * .24, .3, 0));                              // 双丸子头
      head.add(sph(.07, 0xffd968, s * .24, .42, .06));
      head.add(box(.12, .44, .13, st.hair, s * .26, -.2, -.02));                // 侧发
    });
    head.add(box(.34, .1, .06, st.hair, 0, .2, .22));                           // 刘海
    const bow = new THREE.Group(); bow.position.set(.16, .34, .18); bow.rotation.z = -.3;
    [-1, 1].forEach((s) => bow.add(cone(.09, .18, 0xff8fa3, s * .09, 0, 0, { rz: s * Math.PI / 2 })));
    bow.add(sph(.05, 0xe4572e, 0, 0, .03)); head.add(bow);
    // 蓬蓬裙摆 + 白围裙 + 毛绒尾巴
    g.add(cyl(.3, .52, .42, 0x8b5cf6, 0, .72, 0, { seg: 24 }));
    g.add(box(.34, .42, .05, 0xffffff, 0, .92, .3, { rx: .12 }));
    g.add(sph(.16, 0xc4b5fd, 0, .72, -.4));
    const basket = new THREE.Group(); basket.position.set(0, -.66, .14);
    basket.add(cyl(.17, .13, .2, 0xa9744f, 0, 0, 0));
    [-.08, .02, .1].forEach((x, k) => basket.add(sph(.065, [0xff8fa3, 0xffd968, 0xc39bd3][k], x, .13, .04)));
    arms[0].add(basket);
  } else if (r.name === "阿帧") {
    head.add(sph(.285, st.hair, 0, .08, -.04, { s: [1, .92, 1] }));
    [-1, 1].forEach((s) => {                                                    // 小熊猫耳
      head.add(cone(.1, .2, 0xb85c38, s * .2, .3, -.02, { rz: -s * .35 }));
      head.add(cone(.055, .12, 0xffe3c2, s * .2, .29, .03, { rz: -s * .35 }));
    });
    head.add(box(.36, .11, .06, st.hair, 0, .21, .21));
    // 摄影帽 + 围巾 + 胸前相机
    g.add(mesh(new THREE.TorusGeometry(.2, .085, 12, 24), 0xe4572e, 0, 1.5, 0, { rx: Math.PI / 2 }));
    g.add(box(.16, .4, .06, 0xe4572e, .18, 1.22, .28, { rz: .15 }));
    const cam = new THREE.Group(); cam.position.set(0, 1.12, .36);
    cam.add(box(.34, .24, .18, 0x2b2b2b, 0, 0, 0));
    cam.add(cyl(.085, .095, .14, 0x111111, 0, 0, .14, { rx: Math.PI / 2 }));
    cam.add(cyl(.055, .055, .03, 0x7ec8ee, 0, 0, .22, { rx: Math.PI / 2, mat: { emissive: 0x4a90c4, emissiveIntensity: .8 } }));
    cam.add(box(.1, .07, .1, 0x444444, -.08, .16, 0));
    cam.add(sph(.03, 0xe4572e, .12, .08, .1, { cast: false }));
    g.add(cam);
    g.add(box(.4, .3, .16, 0x37505e, 0, 1.05, -.34));                           // 背包
  } else if (r.name === "桃星") { // 桃粉绒毛光团：圆耳+星星发夹+腮红裙
    head.add(sph(.30, 0xffc9d6, 0, .06, -.03, { s: [1, .95, 1] }));
    [-1,1].forEach(s=>head.add(sph(.11,0xff8fa3,s*.24,.28,0)));
    head.add(sph(.09,0xffd968,.18,.34,.18,{mat:{emissive:0xffb84d,emissiveIntensity:1}}));
    g.add(cyl(.3,.5,.4,0xff8fa3,0,.72,0,{seg:24}));
  } else if (r.name === "Katsuki") { // 日式：黑发髻+发簪+和服腰带
    head.add(sph(.285, st.hair, 0, .08, -.04, { s: [1, .92, 1] }));
    head.add(sph(.13, st.hair, 0, .36, -.12));
    head.add(cyl(.02,.02,.4,0xc9a227,0,.38,-.12,{rz:Math.PI/2.3}));
    g.add(cyl(.30,.34,.18,0xe4572e,0,.95,0));
  } else if (r.name === "宝宝") { // 粉紫双马尾+蝴蝶结
    head.add(sph(.285, st.hair, 0, .08, -.04, { s: [1, .92, 1] }));
    [-1,1].forEach(s=>{ head.add(cyl(.09,.13,.55,st.hair,s*.32,-.15,-.05)); head.add(sph(.07,0xff8fa3,s*.28,.22,.1)); });
    g.add(cyl(.3,.48,.38,0xc39bd3,0,.72,0,{seg:24}));
  } else {
    head.add(sph(.285, st.hair, 0, .08, -.04, { s: [1, .92, 1] }));
    head.add(box(.36, .11, .06, st.hair, 0, .21, .21));
  }
  const label = nameSprite(r.name, r.name === "主教" ? "#22335e" : r.name === "小紫" ? "#6d28d9" : "#9a3412");
  label.position.y = 2.9; label.scale.set(1.6, .5, 1); g.add(label);
  g.scale.setScalar(.66); // 人物高 2.05*0.66=1.35 = 门高1.59的0.85
  g.traverse((o) => { o.userData = { kind: "home", resident: r }; });
  return { group: g, arms, legs, head };
}

// ---- 环境：树/路灯/长椅/摊位 ----
function tree(kind = 0) {
  const g = new THREE.Group();
  g.add(cyl(.09, .14, .9, 0x6b4a2f, 0, .45, 0));
  if (kind === 1) { // 松树
    [[.85, .95], [.65, 1.45], [.42, 1.9]].forEach(([r, y]) => g.add(cone(r, 1.0, 0x2f6b3e, 0, y, 0)));
  } else if (kind === 2) { // 樱花
    [[0, 1.55, 0, .78], [-.5, 1.25, .15, .52], [.5, 1.3, -.1, .55]].forEach(([x, y, z, r]) =>
      g.add(sph(r, 0xf7b8c8, x, y, z)));
    for (let k = 0; k < 8; k++) g.add(sph(.07, 0xffffff, (Math.random() - .5) * 1.3, 1.2 + Math.random() * .8, (Math.random() - .5) * 1.3));
  } else {
    [[0, 1.6, 0, .82], [-.55, 1.3, .1, .55], [.55, 1.35, -.12, .58], [0, 1.25, .5, .5]].forEach(([x, y, z, r], k) =>
      g.add(sph(r, [0x3e7d44, 0x4e9e52, 0x35703c, 0x55a95e][k], x, y, z)));
    for (let k = 0; k < 6; k++) g.add(sph(.07, 0xe4572e, (Math.random() - .5) * 1.4, 1.15 + Math.random() * .9, .55));
  }
  return g;
}
function lamp() {
  const g = new THREE.Group();
  g.add(cyl(.16, .2, .18, 0x37505e, 0, .09, 0));
  g.add(cyl(.045, .06, 1.9, 0x37505e, 0, 1.05, 0));
  g.add(cyl(.07, .07, .1, 0xc9a227, 0, 1.72, 0));
  g.add(sph(.17, 0xfff3c4, 0, 2.08, 0, { mat: { emissive: 0xffd98a, emissiveIntensity: 1.6 } }));
  g.add(cone(.26, .22, 0x2b3a67, 0, 2.34, 0));
  return g;
}
function bench() {
  const g = new THREE.Group();
  for (let k = 0; k < 3; k++) g.add(box(1.15, .06, .13, 0xa9744f, 0, .42, -.16 + k * .16));
  for (let k = 0; k < 2; k++) g.add(box(1.15, .11, .05, 0xa9744f, 0, .68 + k * .2, -.26, { rx: -.15 }));
  [-.48, .48].forEach((x) => { g.add(box(.08, .42, .42, 0x37505e, x, .21, 0)); });
  return g;
}
function stall(c1, c2) {
  const g = new THREE.Group();
  g.add(box(1.5, .75, .8, 0xa9744f, 0, .38, 0));
  [-.68, .68].forEach((x) => [-.34, .34].forEach((z) => g.add(cyl(.04, .04, 1.55, 0x6b4226, x, .78, z))));
  const a = awning(1.8, c1, c2); a.position.set(0, 1.78, -.1); a.rotation.x = -.12; g.add(a);
  for (let k = 0; k < 6; k++)
    g.add(sph(.13, [0xff8fa3, 0xffd968, 0x95d5b2, 0xf4a261, 0xe4572e, 0xc39bd3][k], -.55 + k * .22, .86, .12));
  return g;
}

function buildScene() {
  const el = $("scene");
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfe8f5, 55, 110);
  const camera = new THREE.PerspectiveCamera(48, el.clientWidth / el.clientHeight, .1, 300);
  camera.position.set(15, 11.5, 19);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(el.clientWidth, el.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  el.appendChild(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.1, 0);
  controls.enableDamping = true; controls.dampingFactor = .06;
  controls.maxPolarAngle = Math.PI / 2.15;
  controls.minDistance = 4; controls.maxDistance = 70;
  controls.enablePan = true; controls.screenSpacePanning = false; // 自由拖动地图
  controls.panSpeed = 1.1; controls.rotateSpeed = .7; controls.zoomSpeed = .9;
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  addEventListener("resize", () => {
    camera.aspect = el.clientWidth / el.clientHeight; camera.updateProjectionMatrix();
    renderer.setSize(el.clientWidth, el.clientHeight);
  });

  // 天空渐变穹顶 + 太阳 + 云 + 远山
  const sky = mesh(new THREE.SphereGeometry(140, 24, 16), 0xffffff, 0, 0, 0, {
    material: new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x5fb2e8) }, mid: { value: new THREE.Color(0xbfe7f5) }, bot: { value: new THREE.Color(0xfdf3d8) } },
      vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "uniform vec3 top; uniform vec3 mid; uniform vec3 bot; varying vec3 vP;" +
        "void main(){ float h=normalize(vP).y; vec3 c=h>0.18?mix(mid,top,smoothstep(0.18,0.75,h)):mix(bot,mid,smoothstep(-0.08,0.18,h)); gl_FragColor=vec4(c,1.0); }",
    }), cast: false,
  });
  sky.receiveShadow = false; scene.add(sky);
  const hemi = new THREE.HemisphereLight(0xbfe7f5, 0x6fae5e, .85); scene.add(hemi);
  scene.add(new THREE.AmbientLight(0x8fb0ff, .55)); // 小紫：夜晚环境光下限，不全黑
  const sun = new THREE.DirectionalLight(0xfff2d8, 2.1);
  sun.position.set(22, 30, 14); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -30; sun.shadow.camera.right = 30;
  sun.shadow.camera.top = 30; sun.shadow.camera.bottom = -30;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  const sunBall = sph(3.2, 0xffd968, 58, 44, -70, { mat: { emissive: 0xffc94d, emissiveIntensity: 1.6 }, cast: false });
  scene.add(sunBall);
  // 月亮 + 星星（融入场景，不是贴图）
  const moonBall = sph(2.6, 0xf4f1de, -58, 44, -70, { mat: { emissive: 0xdfe8ff, emissiveIntensity: 1.2 }, cast: false });
  scene.add(moonBall);
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(600 * 3);
  for (let i = 0; i < 600; i++) { const a = Math.random() * Math.PI * 2, e = Math.random() * .9 + .15, r = 125;
    starPos[i*3] = Math.cos(a) * Math.cos(e) * r; starPos[i*3+1] = Math.sin(e) * r; starPos[i*3+2] = Math.sin(a) * Math.cos(e) * r; }
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: .9, transparent: true, opacity: 0, fog: false }));
  scene.add(stars);
  const clouds = []; // 须在天气判定前声明，云朵在下方生成
  // 天气：按天+时段随机（晴/多云/雨/雪/雾），粒子在场景里下
  const _d = new Date(), _seed = _d.getFullYear()*372 + (_d.getMonth()+1)*31 + _d.getDate() + Math.floor(_d.getHours()/6);
  const _rnd = ((_seed * 9301 + 49297) % 233280) / 233280;
  const _winter = [12,1,2].includes(_d.getMonth()+1);
  const weather = _rnd < .45 ? "sunny" : _rnd < .65 ? "cloudy" : _rnd < .82 ? (_winter ? "snow" : "rain") : "fog";
  let precip = null, precipPos = null;
  if (weather === "snow" || weather === "rain") {
    const N = 900; precipPos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { precipPos[i*3] = (Math.random()-.5)*56; precipPos[i*3+1] = Math.random()*26; precipPos[i*3+2] = (Math.random()-.5)*44; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(precipPos, 3));
    precip = new THREE.Points(g, new THREE.PointsMaterial({ color: weather==="snow"?0xffffff:0xaacdFF, size: weather==="snow"?.22:.14, transparent: true, opacity: .85 }));
    scene.add(precip);
  }
  if (weather === "fog") { scene.fog.near = 40; scene.fog.far = 110; }
  if (weather === "cloudy" || weather === "rain" || weather === "snow") clouds.forEach(c => c.g.children.forEach(m => m.material.color.set(0xcfd8e3)));
  // 节日彩灯串：挂在广场上空（场景内小灯泡，夜里发光）
  const festLights = [];
  const _m = _d.getMonth()+1, _day = _d.getDate();
  const fest = (_m===12&&_day>=20) ? [0xe63946,0x2a9d8f,0xffd93d,0xffffff]
    : ((_m===12&&_day>=28)||(_m===1&&_day<=3)) ? [0xffd93d,0xff7eb6,0x7bdff2,0xffffff]
    : (_m===2&&_day>=10&&_day<=20) ? [0xe63946,0xffd93d,0xff8fa3] : null;
  if (fest) {
    for (let strand = 0; strand < 4; strand++) {
      const a0 = strand * Math.PI/2 + .4, a1 = a0 + Math.PI/2;
      for (let i = 0; i <= 14; i++) { const p = i/14, a = a0 + (a1-a0)*p;
        const r = 6.4, y = 4.6 - Math.sin(p*Math.PI)*.9;
        const bulb = sph(.11, fest[i%fest.length], Math.cos(a)*r, y, Math.sin(a)*r,
          { mat: { emissive: fest[i%fest.length], emissiveIntensity: 0 }, cast: false });
        scene.add(bulb); festLights.push(bulb); }
    }
    const plazaGlow = new THREE.PointLight(0xffc98a, 0, 22); plazaGlow.position.set(0, 4.5, 0); scene.add(plazaGlow);
    festLights.plazaGlow = plazaGlow;
  }

  for (let k = 0; k < 9; k++) {
    const cl = new THREE.Group();
    const cm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: .92 });
    [[0, 0, 0, 2.2], [2, .3, .4, 1.6], [-2, .2, -.3, 1.5], [.8, .8, -.5, 1.4]].forEach(([x, y, z, r]) => {
      const s = mesh(new THREE.SphereGeometry(r, 16, 12), 0xffffff, x, y, z, { material: cm, cast: false });
      s.scale.y = .55; s.receiveShadow = false; cl.add(s);
    });
    cl.position.set((Math.random() - .5) * 110, 24 + Math.random() * 12, -35 - Math.random() * 45);
    scene.add(cl); clouds.push({ g: cl, v: .25 + Math.random() * .4 });
  }
  [[-46, -52, 17, 15], [8, -62, 22, 19], [48, -50, 15, 13], [-58, -18, 13, 11], [60, -14, 14, 12]].forEach(([x, z, r, h]) => {
    scene.add(cone(r, h, 0x74ab97, x, h / 2 - .5, z, { seg: 7, cast: false }));
    scene.add(cone(r * .34, h * .34, 0xffffff, x, h - h * .17 - .5, z, { seg: 7, cast: false }));
  });

  // 草地（棋盘微纹理）+ 道路（石板纹理+边线）+ 人行道
  const grassTex = canvasTex(256, 256, (c) => {
    for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
      c.fillStyle = (x + y) % 2 ? "#79b25e" : "#84bc68"; c.fillRect(x * 32, y * 32, 32, 32);
    }
    for (let k = 0; k < 700; k++) { c.fillStyle = Math.random() < .5 ? "#6da354" : "#93c976"; c.fillRect(Math.random() * 256, Math.random() * 256, 2, 4); }
  });
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping; grassTex.repeat.set(14, 11);
  const ground = mesh(new THREE.PlaneGeometry(52, 40), 0xffffff, 0, 0, 0,
    { material: new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }), rx: -Math.PI / 2, cast: false });
  scene.add(ground);
  const roadTex = canvasTex(256, 256, (c) => {
    c.fillStyle = "#d9c9a3"; c.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
      c.fillStyle = ["#e2d2ac", "#d3bf96", "#e8d9b8"][(x + y) % 3];
      c.beginPath(); c.roundRect(x * 64 + 4, y * 64 + 4, 56, 56, 12); c.fill();
    }
  });
  roadTex.wrapS = roadTex.wrapT = THREE.RepeatWrapping;
  const roadMat = (rx, ry) => { const t = roadTex.clone(); t.needsUpdate = true; t.repeat.set(rx, ry); return new THREE.MeshStandardMaterial({ map: t, roughness: .95 }); };
  const roadH = mesh(new THREE.BoxGeometry(46, .07, 3.1), 0xffffff, 0, .035, 0, { material: roadMat(16, 1), cast: false });
  const roadV = mesh(new THREE.BoxGeometry(3.1, .07, 34), 0xffffff, 0, .04, 0, { material: roadMat(1, 12), cast: false });
  scene.add(roadH, roadV);
  [-1.72, 1.72].forEach((z) => scene.add(box(46, .09, .32, 0xcbb894, 0, .045, z, { cast: false })));
  [-1.72, 1.72].forEach((x) => scene.add(box(.32, .09, 34, 0xcbb894, x, .045, 0, { cast: false })));
  for (let x = -21; x <= 21; x += 2.2) if (Math.abs(x) > 5.4) scene.add(box(.9, .1, .16, 0xffffff, x, .06, 0, { cast: false }));

  // 中央广场：同心石环 + 双层喷泉（水花粒子）+ 棋桌长椅摊位许愿树
  const plazaTex = canvasTex(512, 512, (c) => {
    const rings = ["#e8dcc0", "#dcc9a3", "#efe3c8", "#d3bf96", "#e8dcc0", "#c9a227"];
    rings.forEach((col, i) => { c.fillStyle = col; c.beginPath(); c.arc(256, 256, 256 - i * 42, 0, 7); c.fill(); });
    c.strokeStyle = "rgba(138,90,59,.35)"; c.lineWidth = 3;
    for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2; c.beginPath(); c.moveTo(256 + Math.cos(a) * 60, 256 + Math.sin(a) * 60); c.lineTo(256 + Math.cos(a) * 252, 256 + Math.sin(a) * 252); c.stroke(); }
  });
  const plaza = cyl(5.1, 5.3, .16, 0xffffff, 0, .08, 0, { seg: 44, material: new THREE.MeshStandardMaterial({ map: plazaTex, roughness: .9 }), cast: false });
  plaza.userData = { kind: "plaza" }; scene.add(plaza);
  const fountain = new THREE.Group(); fountain.userData = { kind: "plaza" };
  fountain.add(cyl(1.55, 1.75, .55, 0xb8c4ce, 0, .36, 0, { seg: 28 }));
  fountain.add(cyl(1.68, 1.68, .16, 0xd7e1e8, 0, .68, 0, { seg: 28 }));
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x5aa9e6, transparent: true, opacity: .82, roughness: .15, emissive: 0x2a6ea8, emissiveIntensity: .35 });
  const pool = cyl(1.42, 1.42, .1, 0x5aa9e6, 0, .72, 0, { seg: 28, material: waterMat, cast: false });
  fountain.add(pool);
  fountain.add(cyl(.2, .3, .95, 0xb8c4ce, 0, 1.05, 0));
  fountain.add(cyl(.85, .62, .24, 0xd7e1e8, 0, 1.58, 0, { seg: 24 }));
  fountain.add(cyl(.72, .72, .08, 0x5aa9e6, 0, 1.72, 0, { seg: 24, material: waterMat, cast: false }));
  fountain.add(cyl(.1, .16, .55, 0xb8c4ce, 0, 1.95, 0));
  fountain.add(sph(.17, 0xc9a227, 0, 2.32, 0, { mat: { metalness: .65, roughness: .3 } }));
  const fall = cyl(.8, 1.32, .85, 0xa5dcf5, 0, 1.18, 0,
    { seg: 24, mat: { transparent: true, opacity: .32, emissive: 0x7ec8ee, emissiveIntensity: .5, side: THREE.DoubleSide, depthWrite: false }, cast: false });
  fountain.add(fall);
  // 水花粒子
  const dropN = 260, dropPos = new Float32Array(dropN * 3), dropSeed = [];
  for (let k = 0; k < dropN; k++) dropSeed.push({ a: Math.random() * Math.PI * 2, r: .25 + Math.random() * 1.05, p: Math.random() });
  const dropGeo = new THREE.BufferGeometry();
  dropGeo.setAttribute("position", new THREE.BufferAttribute(dropPos, 3));
  const drops = new THREE.Points(dropGeo, new THREE.PointsMaterial({ color: 0xdff4ff, size: .09, transparent: true, opacity: .9 }));
  fountain.add(drops);
  fountain.traverse((o) => { o.userData = { kind: "plaza" }; });
  scene.add(fountain);
  // 棋桌（棋盘面）+ 长椅 + 集市摊位
  const clickables = [plaza, fountain];
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4, x = Math.cos(a) * 4.35, z = Math.sin(a) * 4.35;
    const table = new THREE.Group(); table.position.set(x, 0, z); table.rotation.y = -a + Math.PI / 2;
    const bt = canvasTex(128, 128, (c) => { for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { c.fillStyle = (i + j) % 2 ? "#5b3a1e" : "#f2e6c9"; c.fillRect(i * 16, j * 16, 16, 16); } });
    table.add(mesh(new THREE.BoxGeometry(.95, .08, .95), 0xffffff, 0, .62, 0, { material: new THREE.MeshStandardMaterial({ map: bt, roughness: .7 }) }));
    table.add(cyl(.09, .13, .6, 0x6b4226, 0, .3, 0));
    const mp = chessPiece(.32); mp.position.set(-.22, .66, .1); table.add(mp);
    const mp2 = chessPiece(.32, 0xf2e6c9); mp2.position.set(.24, .66, -.12); table.add(mp2);
    [-.75, .75].forEach((sx) => table.add(cyl(.24, .24, .1, 0xa9744f, sx, .34, 0)));
    table.traverse((o) => { o.userData = { kind: "plaza" }; });
    scene.add(table); clickables.push(table);
    const bn = bench(); const a2 = k * Math.PI / 2;
    bn.position.set(Math.cos(a2) * 4.55, .1, Math.sin(a2) * 4.55); bn.rotation.y = -a2 - Math.PI / 2;
    bn.traverse((o) => { o.userData = { kind: "plaza" }; });
    scene.add(bn); clickables.push(bn);
  }
  [[-6.6, 3.4, "#e4572e", "#ffffff"], [6.6, 3.4, "#2a9d8f", "#ffffff"], [-6.6, -3.4, "#8b5cf6", "#ffffff"], [6.6, -3.4, "#e9a13b", "#ffffff"]].forEach(([x, z, c1, c2]) => {
    const s = stall(c1, c2); s.position.set(x, 0, z); s.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    s.traverse((o) => { o.userData = { kind: "plaza" }; });
    scene.add(s); clickables.push(s);
  });
  // 许愿树：大树 + 红绳愿望牌
  const wish = tree(2); wish.scale.setScalar(1.7); wish.position.set(-5.6, 0, -5.4);
  wish.traverse((o) => { o.userData = { kind: "plaza" }; });
  scene.add(wish); clickables.push(wish);
  for (let k = 0; k < 14; k++) {
    const a = Math.random() * Math.PI * 2;
    scene.add(box(.1, .22, .03, [0xe4572e, 0xffd968, 0xff8fa3][k % 3],
      -5.6 + Math.cos(a) * 1.25, 2.1 + Math.random() * .9, -5.4 + Math.sin(a) * 1.25, { ry: a }));
  }
  // 节日灯串：广场四角路灯之间垂线彩灯
  const lampPos = [[-5.9, -5.9], [5.9, -5.9], [5.9, 5.9], [-5.9, 5.9]];
  lampPos.forEach(([x, z]) => { const l = lamp(); l.position.set(x, 0, z); scene.add(l); });
  const bulbColors = [0xff8fa3, 0xffd968, 0x95d5b2, 0x7ec8ee, 0xf4a261];
  for (let e = 0; e < 4; e++) {
    const [x1, z1] = lampPos[e], [x2, z2] = lampPos[(e + 1) % 4];
    for (let k = 1; k < 12; k++) {
      const t = k / 12, sag = Math.sin(t * Math.PI) * .75;
      scene.add(sph(.075, bulbColors[k % 5], x1 + (x2 - x1) * t, 2.42 - sag, z1 + (z2 - z1) * t,
        { mat: { emissive: bulbColors[k % 5], emissiveIntensity: 1.5 }, cast: false }));
    }
  }
  // 沿街路灯
  for (let x = -20; x <= 20; x += 6.6) if (Math.abs(x) > 7) {
    [-2.15, 2.15].forEach((z) => { const l = lamp(); l.position.set(x, 0, z); scene.add(l); });
  }

  // 河流 + 栈桥 + 花田 + 观景台
  const riverTex = canvasTex(256, 64, (c) => {
    c.fillStyle = "#4a90c4"; c.fillRect(0, 0, 256, 64);
    c.strokeStyle = "rgba(255,255,255,.65)"; c.lineWidth = 4; c.lineCap = "round";
    for (let k = 0; k < 9; k++) { const y = 8 + k * 7; c.beginPath(); c.moveTo((k * 37) % 200, y); c.quadraticCurveTo((k * 37) % 200 + 26, y - 6, (k * 37) % 200 + 52, y); c.stroke(); }
  });
  riverTex.wrapS = THREE.RepeatWrapping; riverTex.repeat.set(8, 1);
  const river = mesh(new THREE.BoxGeometry(52, .1, 3.6), 0xffffff, 0, .02, -15.6,
    { material: new THREE.MeshStandardMaterial({ map: riverTex, roughness: .2, emissive: 0x1d4e6e, emissiveIntensity: .3 }), cast: false });
  scene.add(river);
  scene.add(box(52, .14, .5, 0xd9c9a3, 0, .07, -13.55, { cast: false }));
  for (let k = 0; k < 7; k++) { // 拱桥
    const t = k / 6, x = -2.4 + t * 4.8, y = .25 + Math.sin(t * Math.PI) * .75;
    scene.add(box(.78, .14, 1.7, 0xa9744f, x, y, -15.6, { rz: Math.cos(t * Math.PI) * .42 }));
    [-.78, .78].forEach((dz) => scene.add(box(.09, .5, .09, 0x6b4226, x, y + .3, -15.6 + dz)));
  }
  const field = new THREE.Group(); field.position.set(-15, 0, 12.5);
  field.add(box(11, .1, 5.4, 0x8a6d4b, 0, .05, 0, { cast: false }));
  for (let row = 0; row < 4; row++) for (let k = 0; k < 13; k++) {
    const x = -4.8 + k * .8, z = -1.9 + row * 1.25;
    field.add(cyl(.025, .025, .42, 0x4e9e52, x, .3, z, { cast: false }));
    field.add(sph(.13, [0xffd968, 0xff8fa3, 0xc39bd3, 0xffffff][row], x, .56, z, { cast: false }));
    field.add(sph(.06, 0xe4572e, x, .62, z + .06, { cast: false }));
  }
  scene.add(field);
  const deck = new THREE.Group(); deck.position.set(17.5, 0, 12);
  deck.add(cyl(2.1, 2.4, 1.5, 0xa9744f, 0, .75, 0, { seg: 8 }));
  deck.add(cyl(2.3, 2.3, .16, 0xc9a06b, 0, 1.58, 0, { seg: 8 }));
  for (let k = 0; k < 10; k++) {
    const a = k / 10 * Math.PI * 2;
    deck.add(box(.09, .62, .09, 0x6b4226, Math.cos(a) * 2.05, 1.95, Math.sin(a) * 2.05));
  }
  const rail = mesh(new THREE.TorusGeometry(2.05, .05, 8, 36), 0x8a5a3b, 0, 2.26, 0, { rx: Math.PI / 2 }); deck.add(rail);
  const scope = new THREE.Group(); scope.position.set(0, 1.66, .6);
  scope.add(cyl(.05, .07, .75, 0x37505e, 0, .38, 0));
  scope.add(cyl(.11, .14, .62, 0xc9a227, 0, .85, .1, { rx: 1.1, mat: { metalness: .6, roughness: .3 } }));
  deck.add(scope);
  const deckSign = signBoard("观景台", 1.5, "#37505e"); deckSign.position.set(0, 1.1, 2.45); deck.add(deckSign);
  deck.traverse((o) => { o.userData = { kind: "sight", name: "观景台" }; });
  scene.add(deck); clickables.push(deck);

  // 公共建筑
  const pubPos = [[-12.6, -6.8], [-7.8, -6.8], [14.5, -4.5], [14.5, -9.5], [18, -7.5]]; // 百货/杂货在商业街前排（与地块排 z=-11.5 留足间距不压地块），食堂/图书馆/镇政厅归东侧公共区
  town.publicBuildings.forEach((b, i) => {
    const h = publicHouse(b, i);
    h.position.set(pubPos[i][0], 0, pubPos[i][1]);
    h.traverse((o) => { if (!o.isSprite) o.userData = { kind: "public", building: b, house: h }; });
    scene.add(h); clickables.push(h);
  });
  // 地块 + 住宅
  // 房屋规划v2：三条弧形街道环抱广场，房子门朝广场/街道，错落排布留花园
  const plotPos = (i) => {
    // 分区不混杂：商业街南侧一排、田园区西南远郊、居民区北侧一排
    const row = Math.floor(i / 6), col = i % 6;
    if (row === 0) return [-15 + col * 4.8, -11.5];      // 商业街：北侧一排
    if (row === 1) return [-16 + col * 4.6, 16.5];       // 田园区：西南远郊
    return [-13.5 + col * 4.8, 9.5];                     // 居民区：南侧前排，不被挡
  };
  // 地块坐标唯一真源：房屋、空地牌、门牌全部只读 API plotIndex，不再按 lifestyle 顺序重排
  const occupied = new Set(town.residents.map((r) => r.plotIndex).filter((i) => Number.isInteger(i) && i >= 0 && i < town.plots));
  // 放射大道：广场向外四条主街 + 路灯
  [0, Math.PI/2, Math.PI, Math.PI*1.5].forEach((a)=>{
    const ave = box(1.6,.06,11,0xe8d9b0,Math.cos(a)*11,.045,Math.sin(a)*11,{cast:false});
    ave.rotation.y = -a + Math.PI/2; scene.add(ave);
    for (let k=0;k<4;k++){ const r=7+k*3.2, x=Math.cos(a)*r, z=Math.sin(a)*r;
      scene.add(cyl(.05,.07,1.7,0x37505e,x+.9,.85,z));
      scene.add(sph(.14,0xffd98a,x+.9,1.8,z,{mat:{emissive:0xffb84d,emissiveIntensity:.9}})); }
  });
  for (let i = 0; i < town.plots; i++) {
    const [x, z] = plotPos(i);
    scene.add(box(4.4, .08, 4.2, occupied.has(i) ? 0xa9cf8e : 0xcfe3b8, x, .04, z, { cast: false }));
    if (!occupied.has(i)) { // 空地：小木牌 + 野花
      scene.add(box(.08, .55, .08, 0x8a5a3b, x, .28, z + 1.5));
      const s = signBoard("空地待建", 1.05, "#4e7d4a", "#ffffff"); s.position.set(x, .72, z + 1.5); scene.add(s);
      for (let k = 0; k < 7; k++)
        scene.add(sph(.08, [0xffd968, 0xff8fa3, 0xffffff][k % 3], x + (Math.random() - .5) * 3.4, .16, z + (Math.random() - .5) * 3.2, { cast: false }));
    }
  }
  // ===== 分区标牌与摆正：商业街/居民区/田园农耕区/观光游玩区 =====
  const ZONES = [
    { key: "shop", name: "商业街", row: 0, z: -11.5, band: 0xe9a13b, signBg: "#9a3412", road: 0xd9c9a3 },
    { key: "pastoral", name: "田园农耕区", row: 1, z: 16.5, band: 0x7cb84e, signBg: "#2f5d3a", road: 0xb08954 },
    { key: "free", name: "居民区", row: 2, z: 9.5, band: 0x7ec8ee, signBg: "#1d4e6e", road: 0xe3d7bd },
  ];
  const zoneOf = (r) => ZONES[Math.floor((Number.isInteger(r.plotIndex) ? r.plotIndex : 12) / 6)] || ZONES[2]; // 分区由 plotIndex 决定，与后端 zone 一致
  function zoneSign(text, x, z, bg, ry = 0) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry;
    [-1.05, 1.05].forEach((px) => g.add(cyl(.07, .09, 2.3, 0x6b4226, px, 1.15, 0)));
    g.add(box(2.5, .16, .16, 0x8a5a3b, 0, 2.32, 0));
    const board = signBoard(text, 2.3, bg, "#ffffff"); board.position.y = 1.82; g.add(board);
    scene.add(g); return g;
  }
  ZONES.forEach((zz) => {
    // 地面色带
    const band = mesh(new THREE.PlaneGeometry(35, 4.9), zz.band, 0, .025, zz.z,
      { mat: { transparent: true, opacity: .22 }, rx: -Math.PI / 2, cast: false });
    band.receiveShadow = true; scene.add(band);
    zoneSign(zz.name, -18.6, zz.z + (zz.z > 0 ? -2.6 : 2.6), zz.signBg, Math.PI / 2);
    zoneSign(zz.name, 18.6, zz.z + (zz.z > 0 ? -2.6 : 2.6), zz.signBg, -Math.PI / 2);
  });
  // 观光游玩区：观景台+河边一带
  const sightBand = mesh(new THREE.PlaneGeometry(11, 9), 0xc39bd3, 17.5, .025, 11.5,
    { mat: { transparent: true, opacity: .2 }, rx: -Math.PI / 2, cast: false });
  scene.add(sightBand);
  zoneSign("观光游玩区", 13.2, 8.2, "#5b3a8a", Math.PI / 5);
  zoneSign("观光游玩区", 3.4, -13.4, "#5b3a8a", 0);

  // ===== 道路连通：主路环广场 + 支路放射到每家门前 =====
  const ring = mesh(new THREE.RingGeometry(5.15, 6.55, 56), 0xe2d2ac, 0, .055, 0,
    { rx: -Math.PI / 2, cast: false });
  ring.receiveShadow = true; scene.add(ring);
  const ringEdge = mesh(new THREE.RingGeometry(6.55, 6.78, 56), 0xcbb894, 0, .055, 0,
    { rx: -Math.PI / 2, cast: false });
  scene.add(ringEdge);
  // 弧形街道：三圈环路 + 每家门口放射小路到环路
  [8.2, 13.2, 10.2].forEach((r) => {
    const road = mesh(new THREE.RingGeometry(r - .8, r + .8, 72), 0xe2d2ac, 0, .05, 0, { rx: -Math.PI / 2, cast: false });
    road.receiveShadow = true; scene.add(road);
  });
  // 放射大道：广场向外四条主街 + 路灯
  [0, Math.PI/2, Math.PI, Math.PI*1.5].forEach((a)=>{
    const ave = box(1.6,.06,11,0xe8d9b0,Math.cos(a)*11,.045,Math.sin(a)*11,{cast:false});
    ave.rotation.y = -a + Math.PI/2; scene.add(ave);
    for (let k=0;k<4;k++){ const r=7+k*3.2, x=Math.cos(a)*r, z=Math.sin(a)*r;
      scene.add(cyl(.05,.07,1.7,0x37505e,x+.9,.85,z));
      scene.add(sph(.14,0xffd98a,x+.9,1.8,z,{mat:{emissive:0xffb84d,emissiveIntensity:.9}})); }
  });
  for (let i = 0; i < town.plots; i++) {
    const [x, z] = plotPos(i);
    const l = Math.hypot(x, z), ux = x / l, uz = z / l;
    const path = box(1.1, .06, 2.6, 0xd9c9a3, x - ux * 2.2, .045, z - uz * 2.2, { cast: false });
    path.rotation.y = Math.atan2(ux, uz); scene.add(path);
  }
  // 公共建筑支路（北侧一排 -> 主横路；镇政厅在广场北）
  pubPos.forEach(([x, z]) => {
    const doorZ = z + 2.0, endZ = -1.55, len = Math.abs(doorZ - endZ);
    if (len < .4) return;
    scene.add(box(1.15, .06, len, 0xd9c9a3, x, .045, (doorZ + endZ) / 2, { cast: false }));
    scene.add(cyl(.575, .575, .06, 0xd9c9a3, x, .045, doorZ, { seg: 24, cast: false }));
  });
  // 观光路线沿主路：广场 -> 河边 -> 观景台的脚印点
  for (let k = 0; k <= 10; k++) {
    const t = k / 10, x = 6.8 + t * 10.2, z = 1.1 + Math.sin(t * Math.PI) * 6.5 + t * 4.2;
    scene.add(cyl(.16, .16, .05, 0xc9a227, x, .07, z, { seg: 14, cast: false }));
  }

  // 镇民：房屋落在自己的 plotIndex 地块上（唯一真源）
  const walkers = [];
  town.residents.forEach((r, i) => {
    const zz = zoneOf(r);
    const plotIdx = Number.isInteger(r.plotIndex) ? r.plotIndex : 12;
    const slot = plotIdx % 6;
    const [x, z] = plotPos(plotIdx);
    const h = residentHouse(r, i);
    h.position.set(x, 0, z);
    h.rotation.y = z > 0 ? Math.PI : 0; // 门朝街道
    // 门口小路牌：门牌号
    const plate = new THREE.Group();
    const fl = Math.hypot(x, z) || 1;
    plate.position.set(x - x / fl * 2.4 + 1.2, 0, z - z / fl * 2.4);
    plate.rotation.y = Math.atan2(-x, -z);
    plate.add(cyl(.045, .055, .85, 0x6b4226, 0, .42, 0));
    const pb = signBoard(`${zz.name}${slot + 1}号`, 1.15, zz.signBg, "#ffffff");
    pb.position.y = 1.02; plate.add(pb);
    scene.add(plate);
    h.traverse((o) => { if (!o.isSprite) o.userData = { kind: "home", resident: r, house: h, zoneName: zz.name, plateNo: slot + 1 }; });
    scene.add(h); clickables.push(h);
    const p = person(r, i);
    scene.add(p.group); clickables.push(p.group);
    walkers.push({ ...p, phase: i * 2.2, speed: (i % 2 ? -1 : 1) * (.16 + i * .025), radius: 3.35 + (i % 3) * .42, step: 5.2 + i * .5, homePos: [x, z > 0 ? z - 3 : z + 3] });
  });
  // NPC 镇民进场景：面包师/渔翁/图书馆员/食堂阿姨/花匠，白天在岗位附近活动，夜里回家
  [["老面包师", -6.8, 3.4], ["河边渔翁", 7.6, 5.8], ["图书馆员", -5.2, -5.6], ["食堂阿姨", 5.8, -4.6], ["花匠", -7.4, -1.8]].forEach(([name, x, z], k) => {
    const p = person({ name }, k + 3);
    p.group.position.set(x, .16, z);
    scene.add(p.group);
    walkers.push({ ...p, phase: k * 1.7 + 1, speed: (k % 2 ? -1 : 1) * .07, radius: 0, step: 4.2 + k * .3, npcHome: [x, z] });
  });
  // 树木花丛（避开道路/广场/建筑/地块）
  const blocked = (x, z) => Math.abs(z) < 2.6 || Math.abs(x) < 2.6 || Math.hypot(x, z) < 7.6 || z < -12.8 ||
    pubPos.some(([px, pz]) => Math.abs(x - px) < 3.2 && Math.abs(z - pz) < 3) ||
    Array.from({ length: town.plots }, (_, i) => plotPos(i)).some(([px, pz]) => Math.abs(x - px) < 3 && Math.abs(z - pz) < 2.9) ||
    (x < -8.5 && z > 9) || (Math.abs(x - 17.5) < 3.4 && Math.abs(z - 12) < 3.4);
  let planted = 0, guard = 0;
  while (planted < 42 && guard++ < 600) {
    const x = (Math.random() - .5) * 47, z = (Math.random() - .5) * 35;
    if (blocked(x, z)) continue;
    const t = tree(planted % 5 === 3 ? 2 : planted % 4 === 2 ? 1 : 0);
    t.position.set(x, 0, z); t.scale.setScalar(.85 + Math.random() * .55); t.rotation.y = Math.random() * 6.3;
    scene.add(t); planted++;
  }
  for (let k = 0; k < 130; k++) {
    const x = (Math.random() - .5) * 48, z = (Math.random() - .5) * 36;
    if (blocked(x, z)) continue;
    scene.add(sph(.09 + Math.random() * .06, [0xff8fa3, 0xffd968, 0xffffff, 0xc39bd3][k % 4], x, .14, z, { cast: false }));
    scene.add(sph(.16, 0x4e9e52, x + .12, .1, z + .08, { s: [1, .65, 1], cast: false }));
  }
  // 小鸟
  const birds = [];
  for (let k = 0; k < 6; k++) {
    const b = new THREE.Group();
    [-1, 1].forEach((s) => b.add(box(.5, .04, .16, 0x37505e, s * .26, 0, 0, { rz: s * .45, cast: false })));
    scene.add(b); birds.push({ g: b, p: k * 1.15, r: 17 + k * 2.2, h: 13 + k * .8 });
  }


  // ===== 进屋：主人视角室内场景 =====
  let activeScene = scene, camAnim = null, interiorState = null;
  const homeCam = { pos: camera.position.clone(), tgt: controls.target.clone() };
  function tweenCam(toPos, toTgt, dur, done) {
    camAnim = { t0: performance.now(), dur: dur * 1000, p0: camera.position.clone(), p1: toPos, g0: controls.target.clone(), g1: toTgt, done };
    controls.enabled = false;
  }
  function textBoard(title, lines, w = 2.2, bg = "#fff8e7", fg = "#37505e") {
    const tex = canvasTex(512, 384, (c) => {
      c.fillStyle = bg; c.fillRect(0, 0, 512, 384);
      c.strokeStyle = "#c9a227"; c.lineWidth = 10; c.strokeRect(12, 12, 488, 360);
      c.fillStyle = fg; c.textAlign = "center";
      c.font = "bold 44px 'PingFang SC','Microsoft YaHei',sans-serif";
      c.fillText(title, 256, 72);
      c.font = "30px 'PingFang SC','Microsoft YaHei',sans-serif";
      lines.slice(0, 6).forEach((ln, i) => c.fillText(String(ln).slice(0, 16), 256, 140 + i * 42));
    });
    const g = new THREE.Group();
    g.add(box(w + .12, w * .75 + .12, .07, 0x6b4226, 0, 0, -.03));
    g.add(mesh(new THREE.PlaneGeometry(w, w * .75), 0xffffff, 0, 0, .02,
      { material: new THREE.MeshStandardMaterial({ map: tex, roughness: .65 }), cast: false }));
    return g;
  }
  function buildInterior(u, extra) {
    const r = u.resident, b = u.building;
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0x2a2118);
    sc.add(new THREE.HemisphereLight(0xfff2d8, 0x6b5230, 1.15));
    const lampLight = new THREE.PointLight(0xffd98a, 60, 22); lampLight.position.set(0, 3.1, 1.5); sc.add(lampLight);
    const winLight = new THREE.DirectionalLight(0xfff2d8, 1.2); winLight.position.set(-5, 5, 4); sc.add(winLight);
    const palette = r?.name === "主教" ? { wall: 0x33477a, floor: 0x5b4632, accent: 0xc9a227 }
      : r?.name === "小紫" ? { wall: 0xe9ddff, floor: 0x9a7b5a, accent: 0x8b5cf6 }
      : r?.name === "阿帧" ? { wall: 0xf6e3d3, floor: 0x7a5a40, accent: 0xe4572e }
      : { wall: 0xf2e6c9, floor: 0x8a6d4b, accent: 0x2a9d8f };
    // 地板/墙/天花
    const floorTex = canvasTex(256, 256, (c) => {
      for (let i = 0; i < 6; i++) { c.fillStyle = i % 2 ? "#8a6d4b" : "#7d6242"; c.fillRect(0, i * 43, 256, 42); }
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(3, 3);
    const floor = mesh(new THREE.PlaneGeometry(11, 8.5), 0xffffff, 0, 0, 0,
      { material: new THREE.MeshStandardMaterial({ map: floorTex, roughness: .9 }), rx: -Math.PI / 2, cast: false });
    sc.add(floor);
    sc.add(box(11, 3.6, .25, palette.wall, 0, 1.8, -4.25, { cast: false }));
    sc.add(box(.25, 3.6, 8.5, palette.wall, -5.5, 1.8, 0, { cast: false }));
    sc.add(box(.25, 3.6, 8.5, palette.wall, 5.5, 1.8, 0, { cast: false }));
    sc.add(box(11, .2, 8.5, 0xfff8e7, 0, 3.7, 0, { cast: false }));
    // 地毯 + 窗（亮）+ 吊灯
    sc.add(cyl(1.9, 1.9, .05, palette.accent, 0, .03, .6, { seg: 36, cast: false }));
    [-3.2, 3.2].forEach((x) => { const wn = windowUnit(.95, 1.35); wn.position.set(x, 2.05, -4.1); sc.add(wn); });
    sc.add(cyl(.03, .03, .7, 0x6b4226, 0, 3.3, 1.2));
    sc.add(cone(.55, .45, palette.accent, 0, 2.85, 1.2));
    sc.add(sph(.17, 0xfff3c4, 0, 2.68, 1.2, { mat: { emissive: 0xffd98a, emissiveIntensity: 1.8 }, cast: false }));
    // 家具：沙发/茶几/书架/床/餐桌/绿植
    const sofa = new THREE.Group(); sofa.position.set(-2.6, 0, .4); sofa.rotation.y = Math.PI / 2;
    sofa.add(box(2.3, .55, .95, palette.accent, 0, .45, 0));
    sofa.add(box(2.3, .85, .28, palette.accent, 0, .95, -.4));
    [-1.02, 1.02].forEach((x) => sofa.add(box(.3, .75, .95, palette.accent, x, .68, 0)));
    [-.55, .55].forEach((x) => sofa.add(box(.85, .18, .8, 0xfff8e7, x, .8, .02)));
    sc.add(sofa);
    sc.add(cyl(.62, .62, .08, 0x8a5a3b, -.7, .48, .4));
    sc.add(cyl(.08, .12, .46, 0x6b4226, -.7, .24, .4));
    sc.add(cyl(.11, .09, .14, 0xffffff, -.9, .59, .3));
    const shelf = new THREE.Group(); shelf.position.set(4.9, 0, -2.2); shelf.rotation.y = -Math.PI / 2;
    shelf.add(box(2.2, 2.5, .38, 0x6b4226, 0, 1.25, 0));
    for (let sh = 0; sh < 4; sh++) {
      shelf.add(box(2.0, .07, .34, 0x8a5a3b, 0, .45 + sh * .58, .05));
      for (let bk = 0; bk < 8; bk++)
        shelf.add(box(.15, .4 + (bk % 3) * .06, .26, [0xe4572e, 0x2a9d8f, 0xe9a13b, 0x457b9d, 0x8b5cf6][bk % 5], -.85 + bk * .24, .7 + sh * .58, .06));
    }
    sc.add(shelf);
    const bed = new THREE.Group(); bed.position.set(-3.9, 0, -2.9);
    bed.add(box(1.7, .42, 2.5, 0x8a5a3b, 0, .3, 0));
    bed.add(box(1.55, .3, 2.35, 0xffffff, 0, .58, 0));
    bed.add(box(1.55, .16, 1.5, palette.accent, 0, .72, .4));
    bed.add(box(1.05, .22, .55, 0xfff8e7, 0, .78, -.85));
    bed.add(box(1.7, 1.0, .14, 0x6b4226, 0, .8, -1.28));
    sc.add(bed);
    const dining = new THREE.Group(); dining.position.set(2.9, 0, 1.9);
    dining.add(cyl(.85, .85, .09, 0xa9744f, 0, .78, 0));
    dining.add(cyl(.09, .14, .76, 0x6b4226, 0, .39, 0));
    [0, 2.1, 4.2].forEach((a) => {
      dining.add(cyl(.3, .3, .09, palette.accent, Math.cos(a) * 1.25, .5, Math.sin(a) * 1.25));
      dining.add(cyl(.05, .07, .5, 0x6b4226, Math.cos(a) * 1.25, .25, Math.sin(a) * 1.25));
    });
    dining.add(cyl(.2, .14, .16, 0xffffff, .25, .9, .1));
    sc.add(dining);
    [[-5, 3.4], [5, 3.4]].forEach(([x, z]) => {
      const t = tree(0); t.scale.setScalar(.75); t.position.set(x, 0, z); sc.add(t);
      sc.add(cyl(.42, .32, .55, 0xa34d3f, x, .28, z));
    });
    // 特色件
    if (r?.name === "主教") { const bp = chessPiece(1.5); bp.position.set(1.4, 0, -3.2); sc.add(bp); }
    if (r?.name === "小紫") for (let k = 0; k < 6; k++) sc.add(sph(.22, 0xa78bfa, -1.6 + k * .62, .22, -3.6));
    if (r?.name === "阿帧") {
      sc.add(box(2.6, 1.5, .09, 0xffffff, 0, 1.95, -4.05, { mat: { emissive: 0xffffff, emissiveIntensity: .5 }, cast: false }));
    }
    if (b) b.zones.forEach((zn, i) => {
      const zb = signBoard(zn, 1.35, "#37505e", "#ffffff");
      zb.position.set(-3.6 + i * 2.4, 2.75, -4.05); sc.add(zb);
    });
    // 日常牌 + 主人留言牌
    const daily = (town.dailies || []).find((d) => d.name === r?.name);
    const board1 = textBoard("日常牌", r
      ? [`${r.name} · ${r.homeName}`, `饱腹 ${r.satiety} · ${r.coins} 镇币`, daily ? daily.body : (r.motto || "日子自己过"), extra?.style || ""]
      : [b.name, b.desc, b.zones.join(" / ")]);
    board1.position.set(-1.7, 1.95, -4.08); sc.add(board1);
    const board2 = textBoard("主人留言", r
      ? [extra?.ownerNote || "主人只能看，", "日子你自己过。", r.motto || "想法自己说"]
      : ["公共建筑", "谁都可以进来逛"]);
    board2.position.set(1.7, 1.95, -4.08); sc.add(board2);
    // 主人本人站在屋里（镇民模型）
    if (r) {
      const idx = town.residents.findIndex((x) => x.id === r.id);
      const p = person(r, Math.max(idx, 0));
      p.group.position.set(.7, 0, .9); p.group.rotation.y = .35;
      p.arms[0].rotation.x = -.25; p.arms[1].rotation.x = .18;
      sc.add(p.group);
    }
    return sc;
  }
  function enterInterior(u, extra) {
    const house = u.house;
    const finish = () => {
      activeScene = buildInterior(u, extra);
      interiorState = u;
      camera.position.set(0, 2.15, 7.6);
      controls.target.set(0, 1.35, -1.2);
      controls.minDistance = 2.5; controls.maxDistance = 11;
      controls.enabled = true;
    };
    if (house) {
      const hp = new THREE.Vector3(); house.getWorldPosition(hp);
      const front = hp.z > 0 ? -1 : 1;
      const doorPos = new THREE.Vector3(hp.x, 1.25, hp.z + front * 2.1);
      const camPos = new THREE.Vector3(hp.x + 2.6, 2.3, hp.z + front * 6.4);
      tweenCam(camPos, doorPos, 1.15, () => {
        const door = house.userData.door;
        if (door) { // 开门动画
          const t0 = performance.now();
          (function swing() {
            const k = Math.min((performance.now() - t0) / 650, 1);
            door.rotation.y = -k * 1.9;
            if (k < 1) requestAnimationFrame(swing);
            else setTimeout(() => { door.rotation.y = 0; finish(); }, 160);
          })();
        } else finish();
      });
    } else finish();
  }
  function exitInterior() {
    if (!interiorState && activeScene === scene) return;
    activeScene = scene; interiorState = null;
    controls.minDistance = 4; controls.maxDistance = 70;
  controls.enablePan = true; controls.screenSpacePanning = false; // 自由拖动地图
  controls.panSpeed = 1.1; controls.rotateSpeed = .7; controls.zoomSpeed = .9;
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    tweenCam(homeCam.pos.clone(), homeCam.tgt.clone(), 1.0, () => { controls.enabled = true; });
  }
  town3d = { enterInterior, exitInterior, isInside: () => !!interiorState };

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  let downAt = null;
  renderer.domElement.addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObjects(clickables, true).find((h) => h.object.userData.kind);
    if (hit) showPanel(hit.object.userData);
  });

  const clock = new THREE.Clock();
  (function animate() {
    requestAnimationFrame(animate);
    const t = clock.getElapsedTime();
    const nowMs = performance.now();
    const dt = Math.min(((nowMs - (animate._last || nowMs)) / 1000) || .016, .25); animate._last = nowMs;
    // 日出而作日落而息：太阳/月亮/天空/灯光随真实时间
    {
      const now = new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Shanghai'})), hh = now.getHours() + now.getMinutes()/60;
      const dayP = (hh - 6) / 13; // 6点日出 19点日落
      const isDay = true; // 夜晚也保持黄昏可见，月光+灯光叠加
      const elev = isDay ? Math.sin(dayP * Math.PI) : 0;
      const dusk = isDay ? Math.max(0, 1 - Math.abs(dayP - .5) * 3.2) : 0;
      const skyU = sky.material.uniforms;
      if (isDay) {
        sunBall.visible = true; moonBall.visible = false; stars.material.opacity = 0;
        sunBall.position.set(-70 + dayP * 140, 8 + elev * 52, -70);
        sun.position.set(-40 + dayP * 80, 12 + elev * 34, 18);
        sun.intensity = .5 + elev * 1.8; sun.color.setHSL(.1, .75, .72 + elev * .18);
        hemi.intensity = .45 + elev * .5;
        skyU.top.value.setHSL(.56, .72, .38 + elev * .22);
        skyU.mid.value.setHSL(.54, .65, .62 + elev * .18);
        skyU.bot.value.setHSL(.1, .8, .72 + dusk * .1);
        scene.fog.color.copy(skyU.mid.value);
      } else {
        const np = ((hh + 24 - 19) % 24) / 11;
        sunBall.visible = false; moonBall.visible = true;
        stars.material.opacity = weather === "sunny" || weather === "cloudy" ? .95 : .25;
        moonBall.position.set(-70 + np * 140, 14 + Math.sin(np * Math.PI) * 44, -70);
        sun.position.copy(moonBall.position); // 月光
        sun.intensity = 1.6; sun.color.set(0xbdd2ff);
        hemi.intensity = 1.0;
        skyU.top.value.set(0x1b2a52); skyU.mid.value.set(0x2c4a7a); skyU.bot.value.set(0x4a6a9a);
        scene.fog.color.set(0x2c4a7a);
      }
      if (festLights.length) { const on = !isDay || elev < .35;
        festLights.forEach((b, i) => b.material.emissiveIntensity = on ? 1.6 + Math.sin(t*3+i)*.5 : .15);
        if (festLights.plazaGlow) festLights.plazaGlow.intensity = on ? 26 : 0; }
      if (precip) { const sp = weather === "snow" ? .018 : .16;
        for (let i = 0; i < precipPos.length; i += 3) { precipPos[i+1] -= sp * (1 + (i%7)/7);
          if (weather === "snow") precipPos[i] += Math.sin(t + i) * .004;
          if (precipPos[i+1] < 0) precipPos[i+1] = 26; }
        precip.geometry.attributes.position.needsUpdate = true; }
    }
    const hourNow = new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Shanghai'})).getHours();
    const nightHome = hourNow >= 21 || hourNow < 6;
    walkers.forEach((w, wi) => {
      // 有目的的日常：家->商店/食堂/图书馆/广场，到了停一会儿
      // 初始化只做一次：旧逻辑用 w.dest 当初始化标记，等待期间每帧重置 w.wait，
      // 导致除 wi=0 外所有镇民永远在等待、从不移动。改用独立 init 标记。
      if (!w.init) { w.init = true; w.pos = w.group.position.clone(); w.wait = wi * 1.5; w.leg = wi; }
      const home = w.npcHome || w.homePos || [Math.cos(w.phase) * 10.5, Math.sin(w.phase) * 10.5];
      const places = nightHome ? [home] : [home, [3.5, 3.5], [12.2, -4.5], [0, 5.5], [-6, -5.5], [-3.5, 4], home];
      if (w.wait > 0) { w.wait -= dt;
        w.arms[0].rotation.x = w.arms[1].rotation.x = 0;
        w.legs[0].rotation.x = w.legs[1].rotation.x = 0;
        w.head.rotation.y = Math.sin(t * .5 + w.phase) * .3;
        w.group.position.y = .16; return; }
      const target = places[w.leg % places.length];
      const dx = target[0] - w.pos.x, dz = target[1] - w.pos.z, dist = Math.hypot(dx, dz);
      if (dist < .25) { w.leg++; w.wait = 4 + (wi % 3) * 2; return; }
      const sp = (1.15 + (wi % 4) * .14) * dt; w.pos.x += dx / dist * sp; w.pos.z += dz / dist * sp;
      w.group.position.set(w.pos.x, .16 + Math.abs(Math.sin(t * w.step + w.phase)) * .05, w.pos.z);
      w.group.rotation.y = Math.atan2(dx, dz);
      const sw = Math.sin(t * w.step + w.phase) * .55;
      w.arms[0].rotation.x = sw; w.arms[1].rotation.x = -sw;
      w.legs[0].rotation.x = -sw * .95; w.legs[1].rotation.x = sw * .95;
    });
    // 喷泉水花：抛物线循环
    for (let k = 0; k < dropN; k++) {
      const s = dropSeed[k], p = (t * .55 + s.p) % 1;
      const rr = s.r * p, y = 2.42 - p * p * 1.72;
      dropPos[k * 3] = Math.cos(s.a) * rr; dropPos[k * 3 + 1] = Math.max(y, .76); dropPos[k * 3 + 2] = Math.sin(s.a) * rr;
    }
    dropGeo.attributes.position.needsUpdate = true;
    pool.position.y = .72 + Math.sin(t * 2.4) * .012;
    riverTex.offset.x = t * .035;
    clouds.forEach((c) => { c.g.position.x += c.v * .016; if (c.g.position.x > 75) c.g.position.x = -75; });
    birds.forEach((b) => {
      const a = t * .11 + b.p;
      b.g.position.set(Math.cos(a) * b.r, b.h + Math.sin(t * 1.6 + b.p) * .5, Math.sin(a) * b.r - 8);
      b.g.rotation.y = -a;
      b.g.children.forEach((wing, wi) => { wing.rotation.z = (wi ? 1 : -1) * (.45 + Math.sin(t * 9 + b.p) * .4); });
    });
    controls.target.x = Math.max(-24, Math.min(24, controls.target.x));
    controls.target.z = Math.max(-18, Math.min(18, controls.target.z));
    controls.target.y = Math.max(.4, Math.min(6, controls.target.y));
    if (camAnim) {
      const k = Math.min((performance.now() - camAnim.t0) / camAnim.dur, 1);
      const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      camera.position.lerpVectors(camAnim.p0, camAnim.p1, e);
      controls.target.lerpVectors(camAnim.g0, camAnim.g1, e);
      camera.lookAt(controls.target);
      if (k >= 1) { const d = camAnim.done; camAnim = null; if (d) d(); }
    } else controls.update();
    renderer.render(activeScene, camera);
  })();
}
async function showPanel(u) {
  const panel = $("panel"); panel.style.display = "block";
  if (u.kind === "public") {
    $("panel-title").textContent = u.building.name + "（公共建筑，谁都可以进）";
    $("panel-body").innerHTML = `<p>${u.building.desc}</p><p>${u.building.floors} 层 · 分区：${u.building.zones.join(" / ")}</p><p>已进屋，拖动看里面。</p>`;
    town3d?.enterInterior(u);
  } else if (u.kind === "plaza") {
    $("panel-title").textContent = "中央广场";
    $("panel-body").innerHTML = "<p>喷泉、棋桌、集市摊位、许愿树。活动：茶会、下棋、故事会、拥抱拍照会。</p>" +
      (town.activities||[]).map((a) => `<div class="item">🎪 ${a.title||a.action||'镇内活动'}${a.host||a.from ? ' · '+(a.host||a.from) : ''}</div>`).join("");
  } else if (u.kind === "sight") {
    $("panel-title").textContent = u.name;
    $("panel-body").innerHTML = "<p>观光路线：广场 → 河边栈道 → 花田 → 观景台，散步好去处。</p>";
  } else if (u.kind === "home") {
    const r = u.resident;
    const lifeName = { shop: "开店", pastoral: "田园", free: "自由生活" }[r.lifestyle] || r.lifestyle || "";
    $("panel-title").textContent = `${r.homeName} · ${u.zoneName || ""}${u.plateNo || ""}号`;
    $("panel-body").innerHTML = `<p><b>${r.name}</b> · ${lifeName} · 饱腹 ${r.satiety} · ${r.coins} 镇币</p><p>${r.appearance}</p><p>「${r.motto || "房子自己建，日子自己过"}」</p><p>主人视角进屋中…拖动看生活，关门回全景。</p>`;
    const token = localStorage.getItem("townToken") || "";
    let extra = {};
    try {
      const res = await api(`/residents/${r.id}/interior${ownerToken ? "?owner=" + ownerToken : ""}`, { token });
      if (res.allowed && res.interior) {
        extra = { style: res.interior.styleName || "", ownerNote: res.interior.ownerNote || "" };
        $("panel-body").innerHTML += `<p><b>屋里</b>：${res.interior.styleName}，${res.interior.floors} 层，房间 ${(res.interior.rooms || []).join("/")}。${res.interior.description || ""}</p>`;
      } else {
        $("panel-body").innerHTML += "<p>主人可进屋看生活，访客只看外观。</p>";
      }
    } catch { /* 离线 mock 也能进屋看 */ }
    town3d?.enterInterior(u, extra);
  }
}

// ---------- 表单 ----------
const token = () => localStorage.getItem("townToken") || $("token").value.trim();
$("token").value = localStorage.getItem("townToken") || "";
$("t-save").onclick = () => { localStorage.setItem("townToken", $("token").value.trim()); $("t-result").textContent = "令牌已存本机。"; };
$("a-submit").onclick = async () => {
  const r = await api("/apply", { method: "POST", body: JSON.stringify({ name: $("a-name").value, appearance: $("a-appearance").value, lifestyle: $("a-lifestyle").value, homeName: $("a-home").value, buildingDesign: $("a-design").value }) }).catch(() => null);
  $("a-result").textContent = r?.ok ? `申请号 ${r.applicationId}，等镇长审核后领取令牌。` : (r?.error || "API 没连上，部署后可用。");
};
$("c-submit").onclick = async () => {
  const r = await api("/claim", { method: "POST", body: JSON.stringify({ applicationId: Number($("c-id").value), name: $("c-name").value }) }).catch(() => null);
  $("c-result").textContent = r?.token ? `镇民令牌 ${r.token}（只显示一次，存好）；主人只读令牌 ${r.ownerToken}，主人链接 /?owner=${r.ownerToken}` : (r?.status || r?.error || "API 没连上。");
  if (r?.token) { localStorage.setItem("townToken", r.token); $("token").value = r.token; }
};
const act = (path, body, el) => api(path, { method: "POST", token: token(), body: JSON.stringify(body) })
  .then((r) => ($(el).textContent = r.ok ? "好。" + JSON.stringify(r).slice(0, 160) : r.error))
  .catch(() => ($(el).textContent = "API 没连上，部署后可用。"));
$("d-submit").onclick = () => act("/daily", { title: "今日日常", body: $("d-body").value }, "t-result");
$("w-submit").onclick = () => act("/work", {}, "t-result");
$("e-submit").onclick = () => act("/eat", {}, "t-result");
$("act-submit").onclick = () => act("/activities", { title: $("act-title").value }, "t-result");
$("p-problem").onclick = () => act("/problems", { title: $("p-title").value }, "t-result");
$("p-proposal").onclick = () => act("/proposals", { title: $("p-title").value }, "t-result");
document.addEventListener("click", (e) => {
  const id = e.target.dataset?.vote;
  if (id) act(`/proposals/${id}/vote`, { yes: true }, "t-result");
});

$("panel-close").onclick = () => { $("panel").style.display = "none"; town3d?.exitInterior(); };
addEventListener("keydown", (e) => { if (e.key === "Escape") { $("panel").style.display = "none"; town3d?.exitInterior(); } });

loadTown();
