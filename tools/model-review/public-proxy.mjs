import { modelConfigured } from '../../frontend/src/model-api.mjs';
import { modelRequest } from './private-bridge.mjs';

const reviewerOrigin='https://trx1435.github.io';
const dailyLimit=150;
const operations=new Set(['agent','study-plan','coach-plan']);
const json=(data,status,headers)=>Response.json(data,{status,headers});

async function claimDailyRequest(db) {
  const now=Date.now();
  const day=Math.floor(now/86400000);
  const result=await db.prepare(`INSERT INTO review_sessions(id,payload,revision,expires) VALUES(?, '{}', 1, ?)
    ON CONFLICT(id) DO UPDATE SET revision=revision+1 WHERE revision<?`)
    .bind('model-days-'+day,(day+1)*86400000,dailyLimit).run();
  return result.meta.changes===1;
}

export async function reviewModel(request,env,forward=fetch) {
  const incoming=new URL(request.url);
  const origin=request.headers.get('Origin');
  const allowed=origin===reviewerOrigin||origin===incoming.origin;
  const headers={'Cache-Control':'no-store','Vary':'Origin',
    ...(allowed&&{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'300'})};
  if (origin&&!allowed) return json({error:'请在校园评审网页中使用。'},403,headers);
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
  const operation=incoming.pathname.split('/').at(-1);
  const checking=operation==='agent'&&request.method==='GET';
  if (!operations.has(operation)||(!checking&&request.method!=='POST')) return json({error:'接口不存在。'},404,headers);
  const direct=modelConfigured(env);
  if (!direct&&(!env.CAMPUS_REVIEW_MODEL_UPSTREAM||!env.CAMPUS_REVIEW_ORIGINAL_ACCESS||!env.CAMPUS_REVIEW_BRIDGE_SECRET)) {
    return checking?json({configured:false},200,headers):json({error:'大模型服务暂未配置。'},503,headers);
  }
  let body;
  try {
    if (!checking) {
      if (!allowed||!request.headers.get('Content-Type')?.startsWith('application/json')) {
        return json({error:'请在校园评审网页中提交。'},403,headers);
      }
      const reader=request.body?.getReader();
      if (!reader) return json({error:'请求内容为空。'},400,headers);
      const decoder=new TextDecoder();
      let size=0,current='';
      while (true) {
        const {value,done}=await reader.read();
        if (done) break;
        size+=value.byteLength;
        if (size>16000) {void reader.cancel();return json({error:'输入内容过长。'},413,headers);}
        current+=decoder.decode(value,{stream:true});
      }
      body=current+decoder.decode();
      if (!await claimDailyRequest(env.DB)) return json({error:'在线评审的模型额度今日已用完，可继续使用基础校园对话和计划模板。'},429,headers);
    }
    if (direct) {
      const result=await modelRequest(new Request(request.url,{method:request.method,body}),env,operation);
      return json(await result.json(),result.status,headers);
    }
    const endpoint=new URL('/api/review-model/'+operation,env.CAMPUS_REVIEW_MODEL_UPSTREAM);
    if (endpoint.protocol!=='https:') throw Error('Invalid review model endpoint');
    const response=await forward(endpoint,{
      method:request.method,body,redirect:'error',signal:AbortSignal.timeout(16500),
      headers:{'Content-Type':'application/json','X-Campus-Review-Secret':env.CAMPUS_REVIEW_BRIDGE_SECRET,
        'OAI-Sites-Authorization':'Bearer '+env.CAMPUS_REVIEW_ORIGINAL_ACCESS}
    });
    if (response.status===200||response.status===400||response.status===413) {
      return json(await response.json(),response.status,headers);
    }
    return checking?json({configured:false},200,headers):json({error:'模型服务暂时不可用。'},502,headers);
  } catch {
    return checking?json({configured:false},200,headers):json({error:'模型服务暂时不可用。'},502,headers);
  }
}

export default {
  fetch(request,env) {
    return /^\/api\/review-model\/(?:agent|study-plan|coach-plan)$/.test(new URL(request.url).pathname)
      ?reviewModel(request,env):new Response('Campus review model service',{headers:{'Content-Type':'text/plain'}});
  }
};
