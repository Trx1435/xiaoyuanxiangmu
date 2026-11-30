import { demoApi,fresh,upgradeReview } from './review-worker.mjs';

const storageKey='kewen-campus-cn-review-v1:'+location.pathname;
const roleKey=storageKey+':role';
const nativeFetch=window.fetch.bind(window);
const fromLink=new URLSearchParams(location.search).get('demo-role');
if (['finder','claimant'].includes(fromLink)) sessionStorage.setItem(roleKey,fromLink);
const role=sessionStorage.getItem(roleKey)==='finder'?'finder':'claimant';
const snapshot=()=>{
  const stored=localStorage.getItem(storageKey);
  if (!stored) return {revision:0,payload:JSON.stringify(fresh())};
  const current=JSON.parse(stored), data=JSON.parse(current.payload);
  if (data.demoVersion===4) return current;
  const baseline=fresh();
  for (const field of ['records','claims','accounts']) {
    const ids=new Set(data[field].map(row=>row.id));
    data[field].push(...baseline[field].filter(row=>!ids.has(row.id)));
  }
  return {...current,payload:JSON.stringify(upgradeReview(data))};
};
const DB={prepare(query){
  return {bind(...args){
    if (query.startsWith('SELECT payload')) return {first:async()=>snapshot()};
    if (query.startsWith('UPDATE review_sessions')) return {run:async()=>{
      const [payload,,revision]=args;
      if (snapshot().revision!==revision) return {meta:{changes:0}};
      localStorage.setItem(storageKey,JSON.stringify({payload,revision:revision+1}));
      return {meta:{changes:1}};
    }};
    throw new Error('Unknown demo state operation');
  }};
}};

window.fetch=async(input,options)=>{
  const url=new URL(input instanceof Request?input.url:input,location.href);
  if (url.origin!==location.origin||!/^\/(?:admin\/)?api\//.test(url.pathname)) return nativeFetch(input,options);
  if (__REVIEW_MODEL_ENDPOINT__&&/^\/api\/(agent|study-plan|coach-plan)$/.test(url.pathname)) {
    const endpoint=__REVIEW_MODEL_ENDPOINT__.replace(/\/$/,'')+'/'+url.pathname.split('/').at(-1);
    const request=new Request(input instanceof Request?input:url,options);
    return nativeFetch(endpoint,{method:request.method,headers:request.headers,
      body:request.body?await request.text():undefined,signal:request.signal,credentials:'omit'});
  }
  if (url.pathname==='/admin/api/admin/config') {
    const response=await demoApi(DB,new Request(url),url,role);
    const config=await response.json();
    const entrance=new URL(location.pathname,location.origin);
    config.front=entrance.href;
    config.account=entrance.href+'?account=1';
    return Response.json(config);
  }
  const request=new Request(url,options);
  const execute=()=>demoApi(DB,request,url,role);
  if (request.method==='POST'&&navigator.locks) return navigator.locks.request(storageKey,execute);
  return execute();
};

addEventListener('DOMContentLoaded',()=>{
  const switcher=document.querySelector('#review-identity');
  if (!switcher) return;
  switcher.value=role;
  switcher.addEventListener('change',()=>{
    const url=new URL(location.href);
    url.search='?lost-map=1&kind=found';
    url.searchParams.set('demo-role',switcher.value);
    location.assign(url);
  });
});
