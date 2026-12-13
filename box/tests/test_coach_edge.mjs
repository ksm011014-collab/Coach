import assert from 'node:assert/strict';
import {coachHandler} from '../supabase/functions/coach-chat/handler.mjs';

const id='00000000-0000-4000-8000-000000000013';
const requestBody={action:'reply',session_id:'00000000-0000-4000-8000-000000000801',request_id:'00000000-0000-4000-8000-000000000810',model:'test-model',language:'en',question:'How can I improve?',history:[],summary:{total_points:999999}};
const completeResponse={status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Try a controlled drill.'}]}],usage:{input_tokens:100,output_tokens:20,total_tokens:120}};
function fixture({payload=completeResponse,providerStatus=200,failUsage=false,missingKey=false,prepareError=null,role='MEMBER',timeout=false}={}) {
  const reservations=new Set(), writes=[], calls=[], diagnostics=[];
  const caller={auth:{getUser:async()=>({data:{user:{id}}})},
    from:()=>({select:()=>({eq:()=>({order:async()=>({data:[{model_id:'test-model',display_name:'Test model',is_default:true}]})})})}),
    rpc:async(name,args)=>{
      if(name==='current_account_role') return {data:role};
      if(name==='coach_prepare') {
        if(prepareError) return {error:{code:prepareError}};
        if(reservations.has(args.p_request_id)) return {data:{duplicate:true}};
        reservations.add(args.p_request_id);
        return {data:{actor_id:id,session:{started_at:100,ended_at:110,feedback_report:{version:1,status:'unavailable'}}}};
      }
      throw new Error('Unexpected caller RPC');
    }};
  const transcripts=[];
  const admin={rpc:async(name,args)=>{if(name==='coach_save_transcript'){transcripts.push(args);return {};}assert.equal(name,'coach_complete');writes.push(args);return failUsage?{error:{code:'offline'}}:{};}};
  const handler=coachHandler({createClient:(url,key)=>key==='service'?admin:caller,
    log:event=>diagnostics.push(event),
    env:name=>({SUPABASE_URL:'https://test.invalid',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'service',OPENAI_API_KEY:missingKey?'':'secret'})[name],
    timeoutMs:10,fetchImpl:async(url,options)=>{
      calls.push({url,options,body:JSON.parse(options.body)});
      if(timeout) return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('timeout')),{once:true}));
      return new Response(JSON.stringify(payload),{status:providerStatus});
    }});
  const send=(body=requestBody,auth='Bearer test')=>handler(new Request('https://test.invalid/coach-chat',{method:'POST',headers:{Authorization:auth},body:JSON.stringify(body)}));
  return {send,calls,writes,transcripts,diagnostics};
}
const normal=fixture();
const response=await normal.send();
assert.equal(response.status,200);
assert.deepEqual((await response.json()).usage,completeResponse.usage);
assert.equal(normal.calls[0].url,'https://api.openai.com/v1/responses');
assert.equal(normal.calls[0].body.store,false);
assert.equal(normal.calls[0].body.reasoning,undefined);
const briefReasoning=fixture();
await briefReasoning.send({...requestBody,model:'gpt-5-mini'});
assert.deepEqual(briefReasoning.calls[0].body.reasoning,{effort:'minimal'});
assert.deepEqual(briefReasoning.calls[0].body.text,{verbosity:'low'});
assert.equal(briefReasoning.calls[0].body.max_output_tokens,800);
assert.match(normal.calls[0].body.instructions,/English/);
assert.match(normal.calls[0].body.instructions,/duration_seconds":10/);
assert.match(normal.calls[0].body.instructions,/time WITHOUT reliable tracking/);
assert.match(normal.calls[0].body.instructions,/evaluated movements, not video frames/);
assert.match(normal.calls[0].body.instructions,/NOT accuracy and NOT a percentage/);
assert.doesNotMatch(normal.calls[0].body.instructions,/[가-힣]/);
assert.doesNotMatch(normal.calls[0].body.instructions,/999999|session_id|user_id/);
assert.equal(normal.writes[0].p_total,120);
assert.equal(normal.writes[0].p_status,'completed');
assert.equal(normal.transcripts[0].p_question,requestBody.question);
assert.equal(normal.transcripts[0].p_answer,'Try a controlled drill.');
assert.equal((await normal.send()).status,409);
assert.equal(normal.calls.length,1);
const korean=fixture();
const koreanResponse=await korean.send({...requestBody,language:'ko',english_feedback:true});
assert.equal((await koreanResponse.json()).english_feedback,undefined);
assert.match(korean.calls[0].body.instructions,/Korean/);
assert.doesNotMatch(korean.calls[0].body.instructions,/display-only/);
const splitText={text:'Try a controlled drill.',english_feedback:'I am feel tired → I feel tired'};
const splitPayload={...completeResponse,output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(splitText)}]}]};
const split=fixture({payload:splitPayload});
const splitResponse=await split.send({...requestBody,english_feedback:true});
assert.equal(splitResponse.status,200);
const splitResult=await splitResponse.json();
assert.equal(splitResult.text,splitText.text);
assert.equal(splitResult.english_feedback,splitText.english_feedback);
assert.equal(split.calls[0].body.text.format.type,'json_schema');
assert.equal(split.calls[0].body.text.format.strict,true);
assert.deepEqual(split.calls[0].body.text.format.schema.required,['text','english_feedback']);
assert.equal(split.calls[0].body.text.format.schema.additionalProperties,false);
const splitReasoning=fixture({payload:splitPayload});
assert.equal((await splitReasoning.send({...requestBody,model:'gpt-5-mini',english_feedback:true})).status,200);
assert.equal(splitReasoning.calls[0].body.text.verbosity,'low');
assert.equal(splitReasoning.calls[0].body.text.format.type,'json_schema');
assert.match(split.calls[0].body.instructions,/never include language corrections/);
assert.match(split.calls[0].body.instructions,/Ignore punctuation, capitalization and formatting errors/);
assert.match(split.calls[0].body.instructions,/vocabulary, word choice, sentence structure and grammar/);
assert.match(split.calls[0].body.instructions,/without surrounding quotation marks, commas or sentence-ending punctuation/);
assert.match(split.calls[0].body.instructions,/give one short encouraging compliment/);
assert.match(split.calls[0].body.instructions,/"Good", "Great", "Perfect" or "Awesome"/);
assert.match(split.calls[0].body.instructions,/cheerful, celebratory tone/);
assert.match(split.calls[0].body.instructions,/Do not invent a correction/);
assert.equal(split.transcripts[0].p_answer,splitText.text);
const malformed=fixture();
assert.equal((await malformed.send({...requestBody,english_feedback:true})).status,502);
assert.equal(malformed.writes[0].p_status,'failed');
assert.equal(malformed.transcripts.length,0);
assert.equal(malformed.diagnostics[0].stage,'english_feedback_format');
const rejected=fixture({providerStatus:401,payload:{error:{code:'invalid_api_key',message:'secret private question'}}});
assert.equal((await rejected.send()).status,502);
assert.deepEqual(rejected.diagnostics,[{event:'coach_failure',stage:'provider_http',provider_status:401,provider_code:'invalid_api_key'}]);
assert.doesNotMatch(JSON.stringify(rejected.diagnostics),/secret|private question/);
const nullPayload=fixture({payload:null});
assert.equal((await nullPayload.send()).status,502);
assert.equal(nullPayload.diagnostics[0].stage,'provider_invalid_payload');
const unknown=fixture({payload:{...completeResponse,usage:undefined}});
assert.equal((await unknown.send()).status,200);
assert.equal(unknown.writes[0].p_input,null);
assert.equal(unknown.writes[0].p_output,null);
const badTokens=fixture({payload:{...completeResponse,usage:{input_tokens:-1,output_tokens:'5',total_tokens:1.5}}});
await badTokens.send();
assert.equal(badTokens.writes[0].p_total,null);
const timed=fixture({timeout:true});
assert.equal((await timed.send()).status,504);
assert.equal(timed.writes[0].p_status,'unknown');
assert.equal(timed.diagnostics[0].stage,'provider_timeout');
assert.equal((await timed.send()).status,409);
assert.equal(timed.calls.length,1);
const incomplete=fixture({payload:{...completeResponse,status:'incomplete'}});
assert.equal((await incomplete.send()).status,502);
assert.equal(incomplete.writes[0].p_total,120);
const unavailable=fixture({missingKey:true});
assert.equal((await unavailable.send()).status,503);
assert.equal((await (await unavailable.send({action:'config'})).json()).available,false);
assert.equal((await (await fixture({role:'PLATFORM_ADMIN'}).send({action:'config'})).json()).available,true);
for(const [code,status] of [['42501',403],['23505',409],['P0001',429]]) {
  const denied=fixture({prepareError:code});
  assert.equal((await denied.send()).status,status);
  assert.equal(denied.calls.length,0);
}
assert.equal((await fixture().send(requestBody,'')).status,401);
assert.equal((await fixture().send({...requestBody,question:'x'.repeat(2001)})).status,400);
assert.equal((await fixture().send({...requestBody,question:'x'.repeat(33000)})).status,413);
const writeFailure=await fixture({failUsage:true}).send();
assert.equal((await writeFailure.json()).usage_recorded,false);
console.log('Coach Edge: authoritative summary, language, real usage/null, limits, duplicate reservation, timeout, failures and configuration passed (mock provider).');
