const assert = require("node:assert/strict");
require("../web/scripts/operations-service.js");

(async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const listeners = {};
  const host = {innerHTML:'', isConnected:true, addEventListener:(name, handler)=>{listeners[name]=handler;}, querySelectorAll:()=>[], querySelector:()=>null};
  const recordBody = {innerHTML:'',querySelectorAll:()=>[]};
  const recordDialog = {open:false,setAttribute(){},querySelector:selector=>selector==='[data-record-body]' ? recordBody : {},querySelectorAll:()=>[],addEventListener(){},showModal(){this.open=true;},close(){this.open=false;},remove(){}};
  let confirmation;
  let failOnce = true;
  const deleted = [];
  const data = {referenceDate:'2026-10-26',members:[{id:'self',name:'Member',phone:''},{id:'other',name:'Other',phone:''}],products:[],payments:[],passes:[],attendance:[],notes:[],workouts:[
    ...Array.from({length:12},(_,index)=>({id:`round-${index}`,member_id:'self',started_at:'2026-10-25T01:00:00Z',ended_at:'2026-10-25T01:01:00Z'})),
    {id:'active',member_id:'self',started_at:'2026-10-25T01:00:00Z',ended_at:null},
    {id:'other-round',member_id:'other',started_at:'2026-10-25T01:00:00Z',ended_at:'2026-10-25T01:01:00Z'},
  ]};
  const context = vm.createContext({Date,URLSearchParams,console,setInterval:()=>1,clearInterval:()=>{},
    document:{querySelector:()=>null,hidden:false,createElement:()=>recordDialog,body:{append(){}}},addEventListener:()=>{},removeEventListener:()=>{},
    t:(text,values={})=>text.replace(/\{(\w+)\}/g,(match,key)=>values[key]??match),
  });
  context.window = context;
  for (const name of ['operations-ui','operations-commerce','operations-views','operations-shell','jump-rope-stats']) vm.runInContext(fs.readFileSync(require.resolve(`../web/scripts/${name}.js`),'utf8'),context);
  const pace = new context.JumpRopeStats.PaceSeries();
  pace.update(0.2,1);
  pace.update(0.7,2);
  assert.equal(pace.update(1,2)[0].pace,120);
  assert.equal(pace.update(2,2)[1].pace,0,'Idle seconds must appear as zero pace');
  assert.equal(pace.update(2,2).length,2,'Paused time must not create samples');
  pace.update(2.5,3);
  assert.equal(pace.update(3,3)[2].pace,60);
  assert.equal(pace.update(70,3).length,60);
  const chart = context.JumpRopeStats.history([{started_at:'2026-11-27T01:00:00Z',duration_ms:60000,jump_count:120},{started_at:'2026-11-27T02:00:00Z',duration_ms:120000,jump_count:120}],'pace');
  assert.match(chart,/80.0회\/분/,'Daily pace is weighted by duration');
  context.OperationsUI = {...context.OperationsUI,modal:options=>{confirmation=options;return {addEventListener:()=>{}};}};
  const mounted = context.mountOperations({host,user:{id:'self',role:'MEMBER'},initialView:'workouts',adapter:{snapshot:async()=>data,deleteWorkout:async({id})=>{
    if(id==='round-2' && failOnce) {failOnce=false;throw new Error('temporary failure');}
    assert.ok(!deleted.includes(id),'Successful deletions must not repeat');
    deleted.push(id);
  }}});
  await mounted.refresh();
  assert.match(host.innerHTML,/줄넘기 기록 보기/);
  assert.match(host.innerHTML,/복싱 기록 보기/);
  assert.doesNotMatch(host.innerHTML,/data-workout-page|other-round/);
  const click = (action,id) => listeners.click({target:{closest:()=>({dataset:{action,id},disabled:false})}});
  await click('boxing-records','self');
  assert.equal(recordDialog.open,true);
  assert.match(recordBody.innerHTML,/data-workout-page/);
  assert.match(recordBody.innerHTML,/<th scope="col"><label class="op-workout-select-heading"><input[^>]+data-workout-page[^>]*>선택<\/label><\/th>/);
  assert.match(recordBody.innerHTML,/class="op-workout-selection-actions"/);
  assert.doesNotMatch(host.innerHTML,/현재 페이지 선택|선택 0건|전체 삭제는 조회 조건/);
  assert.doesNotMatch(host.innerHTML,/other-round/);
  assert.match(recordBody.innerHTML,/총 13건/);
  await listeners.change({target:{matches:selector=>selector==='[data-workout-select], [data-workout-page]',dataset:{workoutSelect:'round-0'},checked:true}});
  await click('workout-delete-selected');
  assert.equal(deleted.length,0,'Confirmation must precede deletion');
  assert.match(confirmation.content,/기록 1건/);
  await confirmation.save({},'selected');
  assert.deepEqual(deleted,['round-0']);
  await click('workout-select-all');
  await click('workout-delete-selected');
  assert.match(confirmation.content,/기록 11건/);
  assert.doesNotMatch(confirmation.content,/전체 삭제는 조회 조건/);
  await click('workout-delete-all');
  assert.match(confirmation.content,/기록 11건/);
  await assert.rejects(confirmation.save({},'all'),/1건 삭제 완료, 10건 남음/);
  await confirmation.save({},'all');
  assert.equal(deleted.length,12,'All matching completed pages must be deleted');
  assert.ok(!deleted.includes('active') && !deleted.includes('other-round'));
  console.log('Workout bulk deletion: confirmation, selection, all pages, own scope, active exclusion and partial retry passed');
})().catch(error=>{console.error(error);process.exitCode=1;});

(async () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const calls = [];
  const context = vm.createContext({
    URLSearchParams, Date,
    state: {user:{id:"admin",role:"PLATFORM_ADMIN"},selectedPlatformCenterId:"center-b",platformCenters:[],accounts:[],localRecordings:{},sessions:[]},
    api: async (path,options) => {
      calls.push({path,body:options?.body ? JSON.parse(options.body) : null});
      if (options) return {result:{id:"saved"}};
      if (path === "/members") return {members:[{id:"profile-b",user_id:"member-b",gym_id:"center-b"}]};
      if (path === "/sessions") return {sessions:[{id:"workout-b",user_id:"member-b",gym_id:"center-b"}]};
      return {members:[{id:"member-b",version:4}],workouts:[{id:"workout-b",member_id:"member-b"}],products:[],passes:[],attendance:[],payments:[],notes:[]};
    },
    deleteRecording:async()=>{},
  });
  vm.runInContext(fs.readFileSync(require.resolve("../web/scripts/operations-live.js"),"utf8"),context);
  const adapter = context.createLiveOperations("center-b");
  await adapter.snapshot();
  await adapter.saveMember({id:"member-b",training_level:"5"},"save-level");
  assert.equal(calls.at(-1).body.center_id,"center-b");
  assert.equal(calls.at(-1).body.input.training_level,5);
  assert.equal(calls.at(-1).body.input.version,4);
  await adapter.deleteWorkout({id:"workout-b"});
  assert.equal(calls.at(-1).path,"/sessions/workout-b");
  context.state.user={id:"different",role:"PLATFORM_ADMIN"};
  await assert.rejects(adapter.saveProduct({name:"blocked"},"stale"),/로그인 상태/);
  console.log("Platform operations adapter: scoped writes, versions, session deletion and stale actor passed");
})().catch(error=>{console.error(error);process.exitCode=1;});

(async () => {
  const values = new Map([["boxing_auth", "untouched-auth"], ["boxing_staff", "untouched-staff"], ["boxing_settings", "untouched-settings"]]);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const untouched = new Map(values);
  const disabled = BoxingOperations.create({ storage });
  await assert.rejects(disabled.snapshot(), { code: "NOT_CONNECTED" });
  await assert.rejects(disabled.saveMember({ name: "Blocked", phone: "000" }, "disabled"), { code: "NOT_CONNECTED" });
  assert.deepEqual(values, untouched);
  let actor = { id: "preview-owner", name: "샘플 관리자", role: "CENTER_OWNER" };
  const service = BoxingOperations.create({ enabled: true, storage, actor: () => actor });
  const initial = await service.snapshot();
  assert.equal(initial.referenceDate, "2026-09-18");
  assert.equal(values.has(service.key), false, "Reading seed must not persist it");
  const input = { name: "새 샘플 회원", phone: "010-0000-0100" };
  const results = await Promise.all([service.saveMember(input, "double-click"), service.saveMember(input, "double-click")]);
  assert.equal(results[0].id, results[1].id);
  assert.equal((await service.snapshot()).members.length, initial.members.length + 1);
  await assert.rejects(service.saveMember({ ...input, name: "다른 이름" }, "double-click"), { code: "CONFLICT" });
  const member = await service.saveMember({ ...input, id: results[0].id, name: "수정 이름" }, "edit");
  assert.equal(member.name, "수정 이름");
  const product = await service.saveProduct({ name: "새 횟수권", kind: "COUNT", count: 5, days: 30, price: 50000 }, "product");
  const pass = await service.assignPass({ member_id: member.id, product_id: product.id, start_on: "2026-09-18", end_on: "2026-10-18", reason: "신규" }, "assign");
  const paused = await service.changePass({ id: pass.id, action: "PAUSE", reason: "여행" }, "pause");
  assert.equal(paused.status, "PAUSED");
  const resumed = await service.changePass({ id: pass.id, action: "RESUME", reason: "복귀" }, "resume");
  assert.equal(resumed.end_on, pass.end_on, "Preview does not invent automatic pause extension policy");
  const extended = await service.changePass({ id: pass.id, action: "EXTEND", reason: "승인", end_on: "2026-10-25" }, "extend");
  assert.equal(extended.history.length, 4);
  const visitInput = { member_id: member.id, visited_on: "2026-09-18", reason: "방문" };
  const visits = await Promise.allSettled([service.markAttendance(visitInput, "visit1"), service.markAttendance(visitInput, "visit2")]);
  assert.equal(visits.filter(row => row.status === "fulfilled").length, 1);
  const visit = visits.find(row => row.status === "fulfilled").value;
  await service.cancelAttendance({ id: visit.id, reason: "오입력" }, "cancel-visit");
  assert.deepEqual((await service.snapshot()).workouts, initial.workouts, "Visits never create workout sessions");
  assert.equal((await service.snapshot()).passes.find(row => row.id === pass.id).remaining, 5, "No invented count deduction policy");
  const payment = await service.registerPayment({ member_id: member.id, product_id: product.id, amount: 50000, method: "CARD", status: "PAID", paid_on: "2026-09-18" }, "payment");
  const refund = await service.adjustPayment({ id: payment.id, action: "REFUND", amount: 10000, reason: "입력 기록", on: "2026-09-19" }, "refund");
  assert.equal(refund.status, "PARTIAL_REFUND");
  await assert.rejects(service.adjustPayment({ id: payment.id, action: "REFUND", amount: 50000, reason: "초과", on: "2026-09-19" }, "over-refund"), { code: "VALIDATION" });
  const note = await service.addNote({ member_id: member.id, content: "상담 메모" }, "note");
  assert.equal(note.author_name, actor.name);
  await service.saveCenter({ name: "수정 센터", phone: "010-0000-1000", address: "합성 주소", hours: "09:00–20:00" }, "center-edit");
  const staff = await service.saveStaff({ name: "새 직원", phone: "010-0000-2000", job: "접수", status: "ACTIVE" }, "staff-add");
  await service.saveStaff({ ...staff, status: "INACTIVE" }, "staff-retire");
  assert.equal((await service.snapshot()).center.name, "수정 센터");
  const afterPeople = storage.getItem(service.key);
  service.failNext();
  await assert.rejects(service.saveMember(input, "failed-save"), { code: "UNAVAILABLE" });
  assert.equal(storage.getItem(service.key), afterPeople);
  await assert.rejects(service.markAttendance({ ...visitInput, visited_on: "2026-02-30" }, "bad-date"), { code: "VALIDATION" });
  await assert.rejects(service.markAttendance({ ...visitInput, member_id: "real-user-id" }, "real-id"), { code: "NOT_FOUND" });
  actor = { id: "preview-coach", name: "샘플 코치", role: "COACH" };
  await assert.rejects(service.saveMember(input, "coach-create"), { code: "FORBIDDEN" });
  await assert.rejects(service.registerPayment({}, "coach-pay"), { code: "FORBIDDEN" });
  await assert.rejects(service.saveStaff({}, "coach-staff"), { code: "FORBIDDEN" });
  await assert.rejects(service.saveCenter({}, "coach-center"), { code: "FORBIDDEN" });
  await service.addNote({ member_id: member.id, content: "코치 메모" }, "coach-note");
  actor = { id: member.id, name: member.name, role: "MEMBER" };
  const own = await service.snapshot();
  assert.deepEqual(own.members.map(row => row.id), [member.id]);
  assert.ok(own.payments.every(row => row.member_id === member.id));
  assert.deepEqual(own.notes, []);
  await assert.rejects(service.saveMember(input, "member-save"), { code: "FORBIDDEN" });
  actor = { id: "preview-member-1", name: "샘플 김하나", role: "MEMBER" };
  const profile = await service.saveProfile({ id: "preview-member-2", name: "본인 변경", phone: "010-0000-3333", role: "CENTER_OWNER" }, "self-profile");
  assert.equal(profile.id, actor.id);
  assert.equal(profile.role, undefined);
  await assert.rejects(service.deleteWorkout({ id: "preview-workout-2" }, "other-workout"), { code: "FORBIDDEN" });
  await service.deleteWorkout({ id: "preview-workout-1" }, "own-workout");
  assert.ok((await service.snapshot()).workouts.every(row => row.member_id === actor.id && row.id !== "preview-workout-1"));
  actor = { id: "preview-platform", role: "PLATFORM_ADMIN" };
  await assert.rejects(service.snapshot(), { code: "FORBIDDEN" });
  actor = { id: "preview-owner", name: "샘플 관리자", role: "CENTER_OWNER" };
  await service.setReferenceDate("2026-10-01");
  assert.equal((await service.snapshot()).referenceDate, "2026-10-01");
  await service.deleteMember({ id: member.id, reason: "합성 회원 삭제" }, "delete-member");
  await assert.rejects(service.addNote({ member_id: member.id, content: "삭제 후 메모" }, "deleted-note"), { code: "CONFLICT" });
  await assert.rejects(service.assignPass({ member_id: member.id }, "deleted-pass"), { code: "CONFLICT" });
  await assert.rejects(service.registerPayment({ member_id: member.id }, "deleted-payment"), { code: "CONFLICT" });
  for (const [key, value] of untouched) assert.equal(values.get(key), value);
  values.set(service.key, "{broken");
  await assert.rejects(service.snapshot(), { code: "STORAGE" });
  assert.equal(values.get(service.key), "{broken", "Corruption is never silently overwritten");
  await service.reset();
  assert.deepEqual(values, untouched, "Reset only removes dedicated preview storage");
  console.log("Operations service: isolation, idempotency, member/product/pass/attendance/payment/note flows, failures and role boundaries passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
