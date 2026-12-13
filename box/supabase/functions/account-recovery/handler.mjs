const respond = (body,status=200) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const validEmail = value => typeof value==='string' && value.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validId = value => typeof value==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export function recoveryHandler({createClient,env,sendMail}) {
  return async request => {
    if (request.method!=='POST') return respond({error:'POST 요청만 허용됩니다.'},405);
    let body;
    try { body=await request.json(); } catch { return respond({error:'올바른 요청이 필요합니다.'},400); }
    if (!body || typeof body!=='object' || Array.isArray(body)) return respond({error:'올바른 요청이 필요합니다.'},400);
    const configured = ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','RECOVERY_SMTP_HOST','RECOVERY_SMTP_PORT','RECOVERY_SMTP_USER','RECOVERY_SMTP_PASSWORD','RECOVERY_MAIL_FROM'].every(name=>Boolean(env(name)))
      && ['465','587'].includes(env('RECOVERY_SMTP_PORT')) && validEmail(env('RECOVERY_MAIL_FROM'));
    if (body.action==='status') return respond({available:configured});
    if (!configured) return respond({error:'복구 메일 발송 준비 중입니다. 센터 관리자에게 문의해 주세요.'},503);
    const email = typeof body.email==='string' ? body.email.trim().toLowerCase() : '';
    const username = typeof body.username==='string' ? body.username.trim().toLowerCase() : '';
    if (!['request','verify'].includes(body.action) || !['find_id','reset_password'].includes(body.purpose) || !validEmail(email)) return respond({error:'이메일과 복구 항목을 확인하세요.'},400);
    if (body.action==='request' && body.purpose==='reset_password' && !/^[a-z0-9_]{4,20}$/.test(username)) return respond({error:'아이디를 확인하세요.'},400);
    if (body.action==='verify' && (!validId(body.challenge_id) || !/^\d{8}$/.test(body.code || ''))) return respond({error:'8자리 인증번호를 입력하세요.'},400);
    if (body.action==='verify' && body.purpose==='reset_password' && (typeof body.password!=='string' || body.password.length<8 || body.password.length>256 || !/[^A-Za-z0-9]/.test(body.password) || body.password!==body.password_confirm)) return respond({error:'비밀번호는 특수문자를 포함한 8~256자이며 확인 값과 일치해야 합니다.'},400);
    const admin=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
    try {
      const encoder=new TextEncoder();
      const key=await crypto.subtle.importKey('raw',encoder.encode(env('SUPABASE_SERVICE_ROLE_KEY')),{name:'HMAC',hash:'SHA-256'},false,['sign']);
      const hash=async values=>Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(JSON.stringify(values)))),byte=>byte.toString(16).padStart(2,'0')).join('');
      const emailHash=await hash(['recovery-email',email]);
      if (body.action==='request') {
        const identity=crypto.randomUUID();
        const random=new Uint32Array(1);
        do { crypto.getRandomValues(random); } while (random[0]>=4200000000);
        const code=String(random[0]%100000000).padStart(8,'0');
        const issued=await admin.rpc('account_recovery_issue',{p_id:identity,p_purpose:body.purpose,p_email:email,p_email_hash:emailHash,p_code_hash:await hash([identity,code]),p_username:username});
        if (issued.error) return respond({error:issued.error.code==='P0001'?'요청이 많습니다. 잠시 후 다시 시도하세요.':'복구 요청을 처리하지 못했습니다. 잠시 후 다시 시도하세요.'},issued.error.code==='P0001'?429:503);
        if (issued.data?.deliver) {
          try {
            await sendMail({to:email,subject:'BoxingCoach 계정 찾기 인증번호',text:`인증번호: ${code}\n\n10분 안에 입력해 주세요\n요청하지 않았다면 이 메일을 무시하세요`});
          } catch {}
        }
        return respond({challenge_id:identity,expires_in:600,message:'등록된 정보와 일치하면 인증번호를 보냅니다. 메일이 도착하지 않으면 입력 정보와 스팸함을 확인하거나 센터 관리자에게 문의해 주세요.'});
      }
      const verified=await admin.rpc('account_recovery_verify',{p_id:body.challenge_id,p_purpose:body.purpose,p_email:email,p_email_hash:emailHash,p_code_hash:await hash([body.challenge_id,body.code])});
      if (verified.error) return respond({error:'인증 서비스에 연결하지 못했습니다. 잠시 후 다시 시도하세요.'},503);
      if (!verified.data?.verified) return respond({error:'인증번호가 올바르지 않거나 만료되었습니다. 5회 실패했다면 새 인증번호를 요청하세요.'},400);
      if (body.purpose==='find_id') return respond({usernames:verified.data.accounts.map(account=>account.username)});
      const accountId=verified.data.accounts[0].id;
      const changed=await admin.auth.admin.updateUserById(accountId,{password:body.password});
      if (changed.error) return respond({error:'비밀번호를 변경하지 못했습니다. 새 인증번호를 요청해 다시 시도하세요.'},503);
      const completed=await admin.rpc('account_recovery_complete',{p_id:body.challenge_id,p_account_id:accountId});
      if (completed.error) return respond({error:'비밀번호는 변경됐지만 세션 정리가 완료되지 않았습니다. 센터 관리자에게 문의해 주세요.'},503);
      return respond({message:'비밀번호를 변경했습니다. 새 비밀번호로 로그인하세요.'});
    } catch {
      return respond({error:'복구 서비스에 연결하지 못했습니다. 잠시 후 다시 시도하세요.'},503);
    }
  };
}
