import assert from 'node:assert/strict';
import { registrationHandler } from '../supabase/functions/register-member/handler.mjs';

const input = {username:'testmember',password:'Synthetic!123',password_confirm:'Synthetic!123',name:'Synthetic member'};
function fixture({completed=false,lostResponse=false,denied=false,unfinished=false}={}) {
  let creations=0;
  const calls=[];
  const result={id:'synthetic-member',pass:{id:'synthetic-pass'}};
  const caller={auth:{getUser:async()=>({data:{user:{id:'synthetic-owner'}}})},rpc:async(name,body)=>{
    calls.push({name,body});
    if(denied) return {error:{code:'42501'}};
    return {data:completed?{result}:{nonce:'synthetic-nonce'}};
  }};
  const admin={auth:{admin:{createUser:async()=>{
    creations++;
    if(!unfinished) completed=true;
    if(lostResponse) throw new Error('Synthetic response loss');
    return {data:{user:{id:result.id}}};
  }}}};
  const handler=registrationHandler({createClient:(_,key)=>key==='public'?caller:admin,
    env:name=>({SUPABASE_URL:'https://synthetic.invalid',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'synthetic-secret'})[name]});
  return {handler,calls,creations:()=>creations};
}
const request=()=>new Request('https://synthetic.invalid/register',{method:'POST',headers:{Authorization:'Bearer synthetic','Content-Type':'application/json'},body:JSON.stringify({input,request_id:'stable-request'})});
for(const options of [{},{lostResponse:true},{completed:true}]) {
  const test=fixture(options);
  const response=await test.handler(request());
  assert.equal(response.status,200);
  assert.equal((await response.json()).result.pass.id,'synthetic-pass');
  assert.equal(test.creations(),options.completed?0:1);
  assert.ok(test.calls.every(call=>!JSON.stringify(call).includes(input.password)));
  assert.match(test.calls[0].body.p_secret_fingerprint,/^[a-f0-9]{64}$/);
  assert.equal((await test.handler(request())).status,200);
  assert.equal(test.creations(),options.completed?0:1);
}
const denied=fixture({denied:true});
assert.equal((await denied.handler(request())).status,403);
assert.equal(denied.creations(),0);
const unfinished=fixture({unfinished:true});
assert.equal((await unfinished.handler(request())).status,503);
const platform=fixture();
const platformRequest=new Request('https://synthetic.invalid/register',{method:'POST',headers:{Authorization:'Bearer synthetic','Content-Type':'application/json'},body:JSON.stringify({input,request_id:'platform-request',center_id:'selected-center'})});
assert.equal((await platform.handler(platformRequest)).status,200);
assert.ok(platform.calls.every(call=>call.name==='platform_registration_prepare' && call.body.p_center_id==='selected-center'));
console.log('Registration Edge orchestration: response loss recovery, duplicate suppression, authorization and pending failure passed.');

const {recoveryHandler}=await import('../supabase/functions/account-recovery/handler.mjs');
const recoverySettings={SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-secret',RECOVERY_SMTP_HOST:'smtp.example.invalid',RECOVERY_SMTP_PORT:'465',RECOVERY_SMTP_USER:'sender',RECOVERY_SMTP_PASSWORD:'synthetic',RECOVERY_MAIL_FROM:'sender@example.invalid'};
function recoveryFixture({configured=true,deliver=true,sendFails=false}={}) {
  const mails=[],writes=[],challenges=new Map();
  const admin={rpc:async(name,body)=>{
    if(name==='account_recovery_issue') {challenges.set(body.p_id,{...body,used:false});return {data:{deliver}};}
    if(name==='account_recovery_verify') {
      const item=challenges.get(body.p_id);
      if(!item || item.used || item.p_purpose!==body.p_purpose || item.p_code_hash!==body.p_code_hash || item.p_email_hash!==body.p_email_hash) return {data:{verified:false}};
      item.used=true;
      return {data:{verified:true,accounts:[{id:'member',username:'synthetic_member'}]}};
    }
    writes.push({name,body});return {data:null};
  },auth:{admin:{updateUserById:async(id,body)=>{writes.push({id,body});return {data:{}};}}}};
  const handler=recoveryHandler({createClient:()=>admin,env:name=>!configured && name==='RECOVERY_SMTP_PASSWORD'?undefined:recoverySettings[name],sendMail:async message=>{if(sendFails)throw new Error('SMTP failed');mails.push(message);}});
  const send=body=>handler(new Request('https://synthetic.invalid/recovery',{method:'POST',body:JSON.stringify(body)}));
  return {send,mails,writes};
}
assert.equal((await (await recoveryFixture({configured:false}).send({action:'status'})).json()).available,false);
assert.equal((await recoveryFixture({configured:false}).send({action:'request',purpose:'find_id',email:'member@example.invalid'})).status,503);
for(const purpose of ['find_id','reset_password']) {
  const test=recoveryFixture();
  const requested=await test.send({action:'request',purpose,email:'member@example.invalid',username:'synthetic_member'});
  const issued=await requested.json();
  assert.deepEqual(Object.keys(issued).sort(),['challenge_id','expires_in','message']);
  assert.equal(test.mails.length,1);
  const code=test.mails[0].text.match(/\d{8}/)[0];
  const verification={action:'verify',purpose,email:'member@example.invalid',challenge_id:issued.challenge_id,code,password:'Synthetic!123',password_confirm:'Synthetic!123'};
  assert.equal((await test.send({...verification,code:'invalid'})).status,400);
  assert.equal((await test.send({...verification,email:'other@example.invalid'})).status,400);
  assert.equal(test.writes.length,0);
  const verified=await test.send(verification);
  assert.equal(verified.status,200);
  if(purpose==='find_id') assert.deepEqual((await verified.json()).usernames,['synthetic_member']);
  else assert.equal(test.writes[0].body.password,'Synthetic!123');
  assert.equal((await test.send(verification)).status,400);
}
for(const options of [{deliver:false},{sendFails:true}]) {
  const test=recoveryFixture(options);
  const result=await test.send({action:'request',purpose:'find_id',email:'unknown@example.invalid'});
  assert.equal(result.status,200);
  assert.equal(test.mails.length,0);
  assert.equal((await result.json()).expires_in,600);
}
console.log('Account recovery: unavailable mail, private request responses, verified ID/reset, wrong recipient and code reuse passed');
