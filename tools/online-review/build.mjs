import { readFile,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const paths={
  campus:new URL('../../',import.meta.url),
  review:new URL('./',import.meta.url)
};
const text=(base,file)=>readFile(new URL(file,paths[base]),'utf8');
const modelEndpoint=process.env.CAMPUS_REVIEW_MODEL_ENDPOINT??'';
if (modelEndpoint) {
  const endpoint=new URL(modelEndpoint);
  if (endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash) {
    throw Error('CAMPUS_REVIEW_MODEL_ENDPOINT must be an HTTPS URL without credentials, query or fragment.');
  }
}
const result=await build({
  entryPoints:[fileURLToPath(new URL('browser-review.mjs',import.meta.url))],
  bundle:true,write:false,platform:'browser',minify:true,format:'iife',
  define:{__REVIEW_MODEL_ENDPOINT__:JSON.stringify(modelEndpoint)}
});
const insertScript=js=>'<script>'+js.replaceAll(/<\/script/ig,'<\\/script')+'</script>';
const bridge=insertScript(result.outputFiles[0].text);
const [campus,admin,css,js,landing,preview,guide]=await Promise.all([
  text('campus','frontend/dist/index.html'),text('campus','admin/web/index.html'),
  text('campus','admin/web/admin.css'),text('campus','admin/web/admin.js'),
  text('review','review-landing.html'),readFile(new URL('preview-campus.png',paths.review)),
  readFile(new URL('guide.html',import.meta.url),'utf8')
]);
const back='<a href="?view=home" style="font-size:14px;color:#1d4b38;white-space:nowrap">评审首页</a>';
const identity='<label class="review-identity">演示身份 <select id="review-identity"><option value="finder">拾获人 A</option><option value="claimant">认领人 B</option></select></label>';
const identityCss='<style>.review-identity{display:flex;align-items:center;gap:8px;margin-top:7px;color:#315848;font:600 13px/1.3 sans-serif}.review-identity select{border:1px solid #b7cbbc;border-radius:6px;background:#fffef9;color:#244637;padding:5px;font:inherit}</style>';
const campusPage=campus.replace('<html lang="zh-CN">','<html lang="zh-CN" data-review="interactive">')
  .replace('</head>',()=>bridge+identityCss+'</head>').replace('<div class="service-actions" id="service-actions" hidden>',identity+'<div class="service-actions" id="service-actions" hidden>').replace(
  '<div class="campus-account-entry" aria-label="校园账号">',
  '<div class="campus-account-entry" aria-label="校园账号">'+back);
const adminScript=js.replace('fetch(path,options)',"fetch('/admin'+path,options)")
  .replace("new URL('/?location='","new URL('?location='")
  .replace("${state.session?.account ? action('退出','logout') : ''}","${link('评审首页','?view=home')}");
const adminPage=admin.replace('<html lang="zh-CN">','<html lang="zh-CN" data-review="interactive" data-demo-operations="true">')
  .replace('<link rel="stylesheet" href="/admin.css">',()=>'<style>'+css+'</style>')
  .replace('<script src="/admin.js" type="module"></script>',()=>bridge+
    '<script type="module">'+adminScript.replaceAll(/<\/script/ig,'<\\/script')+'</script>');
for (const [label,value,expected] of [['campus',campusPage,back],['admin',adminPage,"fetch('/admin'+path,options)"]]) {
  if (!value.includes(expected)) throw new Error('Failed to prepare '+label);
}
const pack=value=>gzipSync(value,{level:9}).toString('base64');
const bootstrap=`
(() => {
  const query=new URLSearchParams(location.search), view=query.get('view');
  const campusView=view==='campus'||['study','focus','navigate','account','action','location','chat','schedule','lost-map','tracker','route-reference','pickup-points'].some(key=>query.has(key));
  if (!campusView&&view!=='admin'&&view!=='guide') return;
  const data=view==='guide'?${JSON.stringify(pack(guide))}:view==='admin'?${JSON.stringify(pack(adminPage))}:${JSON.stringify(pack(campusPage))};
  const binary=Uint8Array.from(atob(data),char=>char.charCodeAt(0));
  const stream=new Blob([binary]).stream().pipeThrough(new DecompressionStream('gzip'));
  new Response(stream).text().then(page=>{
    document.open();
    document.write(page);
    document.close();
  }).catch(()=>{ document.body.textContent='演示暂时无法打开，请使用新版浏览器重试。'; });
})();
`;
const review=landing.replace('href="/campus/"','href="?view=campus"').replace('href="/admin/"','href="?view=admin"')
  .replace('<a class="btn" href="?view=admin">打开管理后台</a>','<a class="btn" href="?lost-map=1&kind=found&demo-role=claimant">体验拾获与认领</a><a class="btn" href="?view=admin">打开管理后台</a><a class="btn" href="?study=1&example=1">试用计划工作台</a><a class="btn" href="?view=guide">使用说明</a>')
  .replace('/preview-campus.png','data:image/png;base64,'+preview.toString('base64'))
  .replace('本页启用虚构评审身份。每个浏览器有独立的模拟台账，请使用模拟资料。',
    '无需注册。校园账号、报修和认领审批均使用模拟数据，演示记录保存在当前浏览器。')
  .replace('<form method="post" action="/reset-demo"><button class="btn">重置本次演示</button></form>',
    '<button class="btn" type="button" id="reset-demo">重置模拟台账</button><span id="reset-status" role="status"></span>')
  .replace('</body>',()=>insertScript(bootstrap+
    "document.querySelector('#reset-demo').onclick=()=>{localStorage.removeItem('kewen-campus-cn-review-v1:'+location.pathname);document.querySelector('#reset-status').textContent='模拟台账已重置。';};")+'</body>');
await writeFile(new URL('frontend/dist/online-review.html',paths.campus),review);
console.log('Browser demo '+Buffer.byteLength(review)+' bytes');
