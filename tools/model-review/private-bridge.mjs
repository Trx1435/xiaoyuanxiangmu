import { inferCampusTurn, inferCoachPlan, inferStudyPlan, modelConfigured } from '../../frontend/src/model-api.mjs';
import { validateBrief } from '../../frontend/src/planner-core.mjs';
import { readPlanRequest } from '../../frontend/src/study-plan.mjs';
import { readAgentRequest } from '../../frontend/src/agent-core.mjs';

const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

function matchesSecret(actual,expected) {
  if (!expected||actual.length!==expected.length) return false;
  let mismatch=0;
  for (let i=0;i<expected.length;i++) mismatch|=actual.charCodeAt(i)^expected.charCodeAt(i);
  return mismatch===0;
}

export async function privateModel(request,env) {
  if (!matchesSecret(request.headers.get('X-Campus-Review-Secret')??'',env.CAMPUS_REVIEW_BRIDGE_SECRET)) {
    return json({error:'无权调用此接口。'},403);
  }
  return modelRequest(request,env);
}

export async function modelRequest(request,env,operation=new URL(request.url).pathname.split('/').at(-1)) {
  if (operation==='agent'&&request.method==='GET') return json({configured:modelConfigured(env)});
  if (!['agent','study-plan','coach-plan'].includes(operation)||request.method!=='POST') return json({error:'接口不存在。'},404);
  if (!modelConfigured(env)) return json({error:'大模型服务暂未配置。'},503);
  let input;
  try {
    const raw=await request.text();
    if (raw.length>8500) return json({error:'输入内容过长。'},413);
    const body=JSON.parse(raw);
    input=operation==='agent'?readAgentRequest(body):operation==='study-plan'?readPlanRequest(body):validateBrief(body);
  } catch {
    return json({error:'请核对提交的内容。'},400);
  }
  try {
    if (operation==='agent') return json({turn:await inferCampusTurn(env,input.message,fetch,input.context)});
    if (operation==='study-plan') return json({plan:await inferStudyPlan(env,input)});
    return json({blueprint:await inferCoachPlan(env,input)});
  } catch {
    return json({error:'模型服务暂时未返回有效结果。'},502);
  }
}
