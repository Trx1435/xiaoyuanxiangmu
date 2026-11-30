const app = document.querySelector('#app');
const notice = document.querySelector('#toast');
const labels = { pending:'待审核', approved:'待领取', handed:'已归还', closed:'已结束', open:'进行中', lost:'失物', found:'拾物', repair:'报修' };
const eventLabels = { lost:'新增失物', found:'新增拾物', repair:'新增报修', handed:'完成归还' };
const tabs = { daily:'每日台账', records:'全部登记', repairs:'报修处理', claims:'认领核验', pickups:'领取与申诉', accounts:'身份审核',
  members:'校园账号', points:'保管点管理', policy:'招领规则', changes:'操作记录' };
const simulation=document.documentElement.dataset.review==='interactive';
const operationsEnabled=!simulation||document.documentElement.dataset.demoOperations==='true';
const state = { config:null, session:null, tab:'claims', day:'', event:'', selected:'', page:1, memberQuery:'', filters:{q:'',kind:'',state:''} };
const time = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
const dateTime = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
let generation = 0;
let refreshTimer;

const esc = value => String(value ?? '').replace(/[<>&"']/g,char=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'})[char]);
const approvedAdmin = () => state.session?.account?.role==='admin' && state.session.account.status==='approved';
const where = id => id ? (state.config.locations[id] || id) : '未填写';
const empty = text => `<p>${esc(text)}</p>`;
const badge = key => `<span class="badge ${esc(key)}">${esc(labels[key] ?? key)}</span>`;
const action = (label,command,value='',extra='',attrs='') => `<button type="button" class="btn ${extra}" data-command="${command}" data-value="${esc(value)}" ${attrs}>${label}</button>`;
const link = (label,url) => `<a class="btn" href="${esc(url)}">${label}</a>`;
const opt = (value,label,current) => `<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`;
const formError = '<p class="message" role="alert"></p>';
const pointStatuses={planned:'拟设',open:'开放',paused:'暂停新收件'};
const pointTypes={teaching:'教学楼',dorm:'宿舍楼',service:'其他服务点'};
const repairStatuses={submitted:'待受理',in_progress:'处理中',resolved:'已完成',rejected:'已退回'};
const pointLabel=point=>[point.building,point.desk,point.address].filter(Boolean).join(' · ');
const originalLocation = id => new URL('/?location='+encodeURIComponent(id),state.config.front).href;
const visibleTime = stamp => esc(dateTime.format(new Date(stamp)));
const ticket = id => 'KW-'+String(id).slice(0,8).toUpperCase();

async function request(path,data) {
  const options = data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};
  const response = await fetch(path,options);
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '原站接口暂时不可用。');
  return result;
}

function flash(message) {
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(()=>{notice.hidden=true},3200);
}

function header() {
  return `<header class="head"><div class="brand">科文学院 · 潘安湖校区</div>
    <div class="actions">
      ${state.session?.account ? `<small>${esc(state.session.account.name)}</small>` : ''}
      ${link('返回原 3D 校园',state.config.front)}
      ${state.session?.account ? action('退出','logout') : ''}
    </div></header>`;
}

function signIn() {
  const { account,setupAvailable } = state.session;
  app.innerHTML = header()+`<main class="gate">
    <h1>失物招领后台</h1><p>使用原 3D 校园的同一个管理员账号。校园用户在原站注册。</p>
    ${account ? `<section class="card pad"><h2>需要管理员权限</h2>
      <p>当前校园账号为 ${esc(account.campusId)}。可以退出后使用管理员账号。</p>
      <div class="actions">${action('退出当前账号','logout')}${link('打开原站账号页',state.config.account)}</div>
    </section>` : `<form id="login" class="card pad">
      <h2>管理员登录</h2>
      <label>校园编号（10 位数字）<input class="field" name="campusId" inputmode="numeric" pattern="[0-9]{10}" minlength="10" maxlength="10" autocomplete="username" required></label>
      <label>密码（至少 6 位）<input class="field" name="password" type="password" minlength="6" maxlength="128" autocomplete="current-password" required></label>
      ${formError}<div class="actions"><button class="btn primary" type="submit">登录</button>
      ${link('打开原站账号页',state.config.account)}</div>
    </form>`}
    ${setupAvailable ? `<p class="fine">首次使用请打开原站账号页，选择「管理员初始化」。初始化后，已登录状态会在两个网址间共享。<br>初始化凭据沿用原站本机文件 <code>.data/admin-setup.token</code>。</p>` : ''}
  </main>`;
}

function layout() {
  app.innerHTML = header()+`<div class="workspace">
    <nav class="rail" aria-label="后台菜单">${Object.entries(tabs).filter(([id])=>operationsEnabled||['daily','records','claims','pickups','accounts'].includes(id)).map(([id,name])=>
      `<button data-command="tab" data-value="${id}" ${id===state.tab?'aria-current="page"':''}>${name}</button>`).join('')}</nav>
    <main id="main" class="body" aria-live="polite"><p>正在加载原站记录…</p></main>
  </div>`;
}

function metrics(counts) {
  return `<div class="metrics card">${Object.entries({...eventLabels,accounts:'待审账号',claims:'待审认领'}).map(([key,label])=>
    `<button data-command="metric" data-value="${key}" aria-pressed="${state.tab==='daily' && state.event===key}">
      ${label}<strong>${counts[key]??0}</strong></button>`).join('')}</div>`;
}

function heading(title, description, day, counts) {
  return `<div class="row">
    <div><div class="fine">校园服务 / 失物招领管理</div><h1>${title}</h1><p>${description}</p></div>
    <div class="actions">${action('刷新','refresh')}
      <label>台账日期<input class="field" type="date" id="day" value="${esc(day)}"></label>
    </div></div>${metrics(counts)}`;
}

function reviewItems(rows,isClaim) {
  return `<ol class="queue">${rows.map(row=>`<li><button data-command="item" data-value="${esc(row.id)}" aria-pressed="${row.id===state.selected}">
    <span><strong>${esc(isClaim?row.title:row.name)}</strong><br><span class="fine">${esc(isClaim?where(row.locationId):row.campusId)}</span></span>
    ${badge(row.status)}</button></li>`).join('')}</ol>`;
}

function reviewForm(row,isClaim) {
  const handing = row.status==='approved';
  const contactControl=document.documentElement.dataset.review==='interactive'?
    '<p>本次使用模拟联系方式。</p>':
    '<label>联系电话（可用注册时留下的电话）<input class="field" name="phone" type="tel" inputmode="numeric" maxlength="11" pattern="1[3-9][0-9]{9}"></label>';
  return `<form class="stack" id="review-form" data-id="${esc(row.id)}" data-claim="${isClaim}">
    ${handing ? '<p>确认领物人校园身份及物品后，记录现场交付。</p>'+contactControl :
      '<label>处理说明<textarea class="field" name="note" rows="2" maxlength="300" placeholder="退回时填写原因"></textarea></label>'}
    <label class="check"><input type="checkbox" name="confirmed">
      ${handing?'已当面核对身份和实物，并完成交付':isClaim?'已核对认领线索与拾物方特征':'已核对申请人的校园身份'}
    </label>${formError}<div class="actions">
      ${handing?'<button class="btn primary" type="submit" name="status" value="handed">确认实物归还</button>'+
        '<button class="btn negative" type="submit" name="status" value="rejected">撤销通过</button>' :
        `<button class="btn negative" type="submit" name="status" value="rejected">退回${isClaim?'认领':'申请'}</button>
        <button class="btn primary" type="submit" name="status" value="approved">通过${isClaim?'认领':'身份审核'}</button>`}
    </div></form>`;
}

function reviewDetail(row,isClaim) {
  if (!row) return empty('选择一条申请查看详情。');
  return `<div class="row"><div><h2>${esc(isClaim?row.title:row.name)}</h2>
    <p class="fine">${esc(isClaim?where(row.locationId):row.campusId)} · ${visibleTime(row.createdAt)} 提交</p></div>${badge(row.status)}</div>
    ${isClaim ? `<p>认领人 ${esc(row.claimantName)} · ${esc(row.campusId)}</p>
      ${row.custodyPoint?`<p>保管点 ${esc(pointLabel(row.custodyPoint))} · ${esc(pointStatuses[row.custodyPoint.status]??'拟设')}</p>`:''}
      <div class="compare">
        <article><h3>拾物方留存特征</h3><p class="preserve">${esc(row.custodyNote || '暂无特征，请向拾物人或服务台核对。')}</p></article>
        <article><h3>认领人提交的凭证</h3><p class="preserve">${esc(row.evidence)}</p></article>
      </div>${row.locationId?`<div>${link('在原 3D 校园看地点',originalLocation(row.locationId))}</div>`:''}` :
      '<p>核对学校名单或有效校园证件后再通过。审核结果会同步到原站账号页。</p>'}
    ${reviewForm(row,isClaim)}`;
}

function renderReview(main,ledger,data) {
  const isClaim = state.tab==='claims';
  const rows = isClaim?data.claims:data.accounts;
  if (!rows.some(row=>row.id===state.selected)) state.selected = rows[0]?.id ?? '';
  const row = rows.find(row=>row.id===state.selected);
  main.innerHTML = heading(isClaim?'认领核验工作台':'校园身份审核',
    isClaim?'比对认领材料，确认现场交付。':'处理原 3D 校园新提交的账号注册申请。',ledger.day,ledger.counts)
    + `<div class="grid">
      <section class="card pad"><h2>${isClaim?'认领队列':'注册申请'}</h2>
        ${rows.length?reviewItems(rows,isClaim):empty(isClaim?'目前没有待处理的认领。':'目前没有待审核的校园账号。')}</section>
      <section class="card pad stack" id="detail">${reviewDetail(row,isClaim)}</section>
    </div>`;
}

function renderDaily(main,data) {
  const events = data.events.filter(event=>!state.event || event.action===state.event);
  main.innerHTML = heading('每日台账','按校区时间查看登记和实际交付。',data.day,data.counts) + `<div class="day-grid">
    <aside class="card pad day-picker" aria-label="最近日期">${data.days.map(day=>action(esc(day.slice(5)),'date',day,'',day===data.day?'aria-current="date"':'')).join('')}</aside>
    <section class="card pad stack">
      <div class="row"><h2>${eventLabels[state.event] || '当天记录'}</h2>${action('全部事件','metric','')}</div>
      ${events.length ? `<ol class="timeline">${events.map(event=>`<li>
        <time class="fine">${esc(time.format(new Date(event.at)))}</time><span class="badge">${eventLabels[event.action]}</span>
        <span><strong>${esc(event.title)}</strong><br><span class="fine">${esc(where(event.locationId))}</span></span>
      </li>`).join('')}</ol>` : empty('这一天没有符合条件的记录。')}
    </section>
  </div>`;
}

function renderRecords(main,data,directory) {
  const last = Math.max(1,Math.ceil(data.total/data.pageSize));
  const repairTab=state.tab==='repairs';
  const current=data.records.find(row=>row.id===state.selected);
  const points=new Map(directory?.points.map(point=>[point.id,point]));
  main.innerHTML = heading(repairTab?'报修处理':'全部登记',repairTab?'受理登记，填写进度与处理结果。':'查询并更正失物、拾物和报修登记。',data.day,data.counts) + `
    <section class="card pad stack">
      <form id="filter" class="filter">
        <input class="field" name="q" aria-label="搜索物品或记录编号" placeholder="物品或记录编号" value="${esc(state.filters.q)}">
        ${repairTab?'':`<select class="field" name="kind" aria-label="登记类型">${opt('','全部类型',state.filters.kind)}${['lost','found','repair'].map(key=>opt(key,labels[key],state.filters.kind)).join('')}</select>`}
        <select class="field" name="state" aria-label="登记状态">${opt('','全部状态',state.filters.state)}
        ${Object.entries(repairTab?repairStatuses:{open:labels.open,pending:labels.pending,approved:labels.approved,handed:labels.handed,closed:labels.closed})
          .map(([key,label])=>opt(key,label,state.filters.state)).join('')}</select>
        <button type="submit" class="btn primary">筛选</button>
      </form>
      ${data.records.length ? `<div class="table-scroll"><table><thead><tr><th>物品</th><th>类型</th><th>校内地点</th><th>登记日期</th><th>状态</th><th>原站</th></tr></thead><tbody>
        ${data.records.map(row=>`<tr><td><strong>${esc(row.title)}</strong><p class="fine preserve">${esc(row.details)}</p><code class="fine">${esc(ticket(row.id))}</code></td><td>${badge(row.kind)}</td>
          <td>${esc(where(row.locationId))}${row.pointId?`<p class="fine">保管点 ${esc(points.has(row.pointId)?pointLabel(points.get(row.pointId)):where(row.pointId))}</p>`:''}</td><td>${visibleTime(row.createdAt)}</td><td>${row.kind==='repair'?`<span class="badge">${esc(repairStatuses[row.staffStatus]||(row.closedAt?'已结束':'待受理'))}</span>`:badge(row.state)}</td>
          <td><div class="actions">${row.locationId?`<a href="${esc(originalLocation(row.locationId))}">查看地点</a>`:'未填地点'}
            ${operationsEnabled&&(row.kind==='repair'||!row.closedAt)?action('编辑','item',row.id):''}</div></td></tr>`).join('')}
        </tbody></table></div>` : empty('暂时没有符合条件的记录。')}
      <div class="actions">
        ${action('上一页','page',data.page-1,'',data.page<=1?'disabled':'')}
        <span class="fine">第 ${data.page} / ${last} 页 · 共 ${data.total} 条</span>
        ${action('下一页','page',data.page+1,'',data.page>=last?'disabled':'')}
      </div>
    </section>${operationsEnabled&&current?recordEditor(current,directory):''}`;
}

function renderPickups(main,data,review) {
  const statuses={pending:'待处理',return_requested:'待归还',returned:'已归还',closed:'已处理'};
  const location=row=>row.pointLabel||where(row.locationId);
  main.innerHTML=heading('领取与申诉','核对领取记录，联系当事人并确认实物归还。',data.day,data.counts)+
    `<section class="card pad stack"><h2>领错申诉</h2>
    ${review.appeals.length?review.appeals.map(row=>`<article class="card pad stack">
      <strong>${esc(row.title)} · ${esc(statuses[row.status])}</strong><p>${esc(row.explanation)}</p>
      <p>领取人 ${esc(row.name)} · ${esc(row.campusId)} · ${esc(row.phone)}<br>归还位置 ${esc(location(row))}</p>
      ${row.note?`<p>${esc(row.note)}</p>`:''}
      ${['pending','return_requested'].includes(row.status)?`<form class="stack" data-appeal="true" data-id="${esc(row.id)}">
        <label>处理说明<textarea class="field" name="note" rows="2" maxlength="300" required></textarea></label>
        ${row.status==='return_requested'?'<label class="check"><input type="checkbox" name="confirmed">已收到归还实物</label>':''}
        ${formError}<div class="actions">
          ${row.status==='pending'?'<button class="btn primary" type="submit" name="status" value="return_requested">通知归还</button>':'<button class="btn primary" type="submit" name="status" value="returned">确认收到归还</button>'}
          <button class="btn" type="submit" name="status" value="closed">结束申诉</button>
        </div></form>`:''}</article>`).join(''):empty('暂无申诉。')}
    </section>
    <section class="card pad stack"><h2>最近领取记录</h2>
    ${review.receipts.length?`<div class="table-scroll"><table><thead><tr><th>物品</th><th>领取人</th><th>地点</th><th>状态</th></tr></thead><tbody>
      ${review.receipts.map(row=>`<tr><td>${esc(row.title)} <code>${esc(ticket(row.recordId))}</code></td>
      <td>${esc(row.name)} · ${esc(row.campusId)}<br>${esc(row.phone)}</td><td>${esc(location(row))}</td>
      <td>${row.returnedAt?'已归还':'已领取'} · ${visibleTime(row.pickedAt)}</td></tr>`).join('')}
      </tbody></table></div>`:empty('暂无领取记录。')}</section>`;
}

function field(name,label,value,max,required=false) {
  return `<label>${label}<input class="field" name="${name}" value="${esc(value)}" maxlength="${max}"${required?' required':''}></label>`;
}

function select(name,label,options,current) {
  return `<label>${label}<select class="field" name="${name}">${options.map(([id,title])=>opt(id,title,current)).join('')}</select></label>`;
}

function noteField(name,label,value,max,required=false) {
  return `<label>${label}<textarea class="field" name="${name}" rows="2" maxlength="${max}"${required?' required':''}>${esc(value)}</textarea></label>`;
}

function saveControls(label) {
  return `${formError}<div class="actions"><button type="submit" class="btn primary">${label}</button></div>`;
}

function recordEditor(row,directory) {
  const repair=row.kind==='repair', found=row.kind==='found';
  const places=Object.entries(state.config.locations);
  const points=directory.points.filter(point=>point.id===row.pointId||point.status!=='paused')
    .map(point=>[point.id,pointLabel(point)+'（'+pointStatuses[point.status]+'）']);
  return `<section class="card pad stack" id="detail"><h2>${repair?'处理报修':'更正登记'} · ${esc(ticket(row.id))}</h2>
    <form class="stack" data-operations="records/${esc(row.id)}">
      <input type="hidden" name="revision" value="${row.revision}">
      ${field('title','登记名称',row.title,70,true)}
      ${select('locationId','登记地点',[['','地点待确认'],...places],row.locationId)}
      ${noteField('details',repair?'故障说明':'登记说明',row.details,500)}
      ${found?select('pickupPolicy','领取分级',[['ordinary','普通物品'],['protected','贵重或重要物品']],row.pickupPolicy||'protected')+
        select('pointId','当前贵重物品保管点',[['','未指定'],...points],row.pointId)+
        '<p class="fine">待审核、待交付的认领需处理完毕才可调整分级。转移保管点前请核对实物，原认领单会显示新地点。</p>':''}
      ${repair?select('status','处理状态',Object.entries(repairStatuses),row.staffStatus||'submitted')+
        noteField('staffNote','给报修人的处理说明',row.staffNote,300):''}
      ${noteField('reason','操作原因（仅后台）','',300,true)}
      ${saveControls(repair?'保存报修进度':'保存登记更正')}
    </form></section>`;
}

function renderPoints(main,data,directory) {
  const {points,places}=directory;
  const point=points.find(entry=>entry.id===state.selected);
  const editing=state.selected==='new'||point;
  main.innerHTML=heading('保管点管理','设置可收件的点位、楼内地址、开放时间和导航终点。',data.day,data.counts)+`
    <div class="grid"><section class="card pad stack">
      <div class="row"><h2>保管点目录</h2>${action('新增保管点','item','new','primary')}</div>
      <ol class="queue">${points.map(entry=>`<li><button data-command="item" data-value="${esc(entry.id)}" aria-pressed="${entry.id===state.selected}">
        <span><strong>${esc(entry.building+' · '+entry.desk)}</strong><br><span class="fine">${esc(entry.address||'详细地址待填写')} · 待领取 ${entry.active} 件</span></span>
        <span class="badge">${esc(pointStatuses[entry.status])}</span></button></li>`).join('')}</ol>
    </section><section class="card pad stack" id="detail">
      ${editing?`<h2>${point?'编辑保管点':'新增保管点'}</h2>
        ${point?.active?`<p class="fine">这个点有 ${point.active} 件待领取的物品。暂停后仍保留这些记录，转移前请确认实物，再到「全部登记」更新保管点。</p>`:''}
        <form class="stack" data-operations="points${point?'/'+esc(point.id):''}">
          <input type="hidden" name="revision" value="${point?.revision??0}">
          ${field('desk','保管点名称',point?.desk,60,true)}
          ${select('routeId','导航终点',places.map(({id,name})=>[id,name]),point?.routeId)}
          ${field('address','详细地址（楼层、房间或值班窗口）',point?.address,140)}
          ${field('hours','开放时间',point?.hours,100)}
          ${select('type','点位类别',Object.entries(pointTypes),point?.type)}
          ${select('status','收件状态',Object.entries(pointStatuses),point?.status)}
          ${point?link('查看导航地点',originalLocation(point.routeId)):''}
          ${saveControls('保存保管点')}
        </form>`:empty('选择一个保管点查看和修改，或新增点位。')}
    </section></div>`;
}

function renderPolicy(main,data,{policy}) {
  main.innerHTML=heading('招领规则','新登记按这里的规则分级，既有认领继续按原流程处理。',data.day,data.counts)+`
    <section class="card pad stack"><form class="stack" data-operations="policy">
      <input type="hidden" name="revision" value="${policy.revision}">
      <label>贵重金额门槛（元）<input class="field" name="reviewValue" type="number" min="1" max="1000000" value="${policy.reviewValue}" required></label>
      <p class="fine">达到门槛进入人工核验。手机、钥匙、证件等重要物品继续核验。</p>
      ${noteField('extraKeywords','附加重要物品关键词（每行一项）',policy.extraKeywords.join('\n'),500)}
      ${saveControls('保存分级规则')}
    </form></section>`;
}

function renderMembers(main,data,{members}) {
  main.innerHTML=heading('校园账号','查询学生账号，停用后会退出当前会话，恢复后可重新登录。',data.day,data.counts)+`
    <section class="card pad stack">
      <form class="filter" id="member-filter">${field('q','校园编号或姓名',state.memberQuery,50)}
        <button type="submit" class="btn primary">查询</button></form>
      ${members.length?members.map(member=>`<article class="card pad stack"><strong>${esc(member.name)} · ${esc(member.campusId)}
        · ${esc(member.suspendedAt?'已停用':{approved:'已通过',pending:'待审核',rejected:'已退回'}[member.status])}</strong>
        ${member.reviewNote?`<p>${esc(member.reviewNote)}</p>`:''}
        ${member.status==='approved'?`<form class="stack" data-operations="members/${esc(member.id)}">
          <input type="hidden" name="action" value="${member.suspendedAt?'restore':'suspend'}">
          ${noteField('reason','操作原因','',300,true)}
          ${saveControls(member.suspendedAt?'恢复账号':'停用账号')}
        </form>`:''}</article>`).join(''):empty('没有匹配的校园账号。')}
    </section>`;
}

function renderChanges(main,data,{changes}) {
  main.innerHTML=heading('操作记录','查看最近的后端配置、登记更正和账号维护。',data.day,data.counts)+`
    <section class="card pad stack">${changes.length?`<div class="table-scroll"><table>
      <thead><tr><th>时间</th><th>操作</th><th>管理员</th><th>对象</th><th>说明</th></tr></thead>
      <tbody>${changes.map(change=>`<tr><td>${visibleTime(change.createdAt)}</td><td>${esc(change.action)}</td><td>${esc(change.actor)}</td>
        <td><code>${esc(change.target)}</code></td><td>${esc(change.note)}</td></tr>`).join('')}</tbody></table></div>`:empty('暂无操作记录。')}</section>`;
}

async function render() {
  const current = ++generation;
  if (!approvedAdmin()) return signIn();
  layout();
  const main = document.querySelector('#main');
  try {
    const filters = new URLSearchParams({ day:state.day,page:state.page,...state.filters });
    if (state.tab==='repairs') filters.set('kind','repair');
    const isReview = ['accounts','claims'].includes(state.tab);
    const operationPath={members:'/api/admin/members?'+new URLSearchParams({q:state.memberQuery}),changes:'/api/admin/changes'};
    const extra=isReview?'/api/account/review':state.tab==='pickups'?'/api/account/pickup-review':
      operationsEnabled&&['points','policy','records','repairs'].includes(state.tab)?'/api/admin/points':operationPath[state.tab];
    const [ledger,review] = await Promise.all([
      request('/api/admin/ledger?'+filters),
      extra?request(extra):null
    ]);
    if (current!==generation) return;
    state.day = ledger.day;
    if (isReview) renderReview(main,ledger,review);
    else if (state.tab==='pickups') renderPickups(main,ledger,review);
    else if (state.tab==='daily') renderDaily(main,ledger);
    else if (state.tab==='points') renderPoints(main,ledger,review);
    else if (state.tab==='policy') renderPolicy(main,ledger,review);
    else if (state.tab==='members') renderMembers(main,ledger,review);
    else if (state.tab==='changes') renderChanges(main,ledger,review);
    else renderRecords(main,ledger,review);
  } catch (error) {
    if (current===generation) main.innerHTML = `<p class="message" role="alert">${esc(error.message)}</p><div class="actions">${action('重新连接','refresh')}</div>`;
  }
}

async function refresh() {
  state.session = await request('/api/account/session');
  await render();
}

document.addEventListener('click',async event=>{
  const control = event.target.closest('[data-command]');
  if (!control) return;
  const {command,value} = control.dataset;
  try {
    switch (command) {
      case 'logout':
        await request('/api/account/logout',{});
        return await refresh();
      case 'refresh': return await refresh();
      case 'tab':
        state.tab=value; state.event=''; state.selected=''; state.page=1;
        state.filters={q:'',kind:'',state:''};
        break;
      case 'metric':
        state.tab=['claims','accounts'].includes(value)?value:'daily';
        state.event=state.tab==='daily'?value:'';
        state.selected='';
        break;
      case 'item': state.selected=value; break;
      case 'date': state.day=value; break;
      case 'page': state.page=Number(value); break;
    }
    await render();
    if (command==='item' && (['records','repairs'].includes(state.tab)||matchMedia('(max-width:640px)').matches)) {
      document.querySelector('#detail')?.scrollIntoView({block:'nearest'});
    }
  } catch (error) { flash(error.message); }
});

document.addEventListener('change', event=>{
  if (event.target.id!=='day' || !event.target.value) return;
  state.day=event.target.value;
  render();
});

document.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.target;
  const data=Object.fromEntries(new FormData(form,event.submitter));
  if (form.id==='filter') {
    state.filters=data;
    state.page=1;
    return render();
  }
  if (form.id==='member-filter') {
    state.memberQuery=data.q;
    return render();
  }
  const error=form.querySelector('.message');
  const buttons=form.querySelectorAll('button');
  buttons.forEach(button=>{button.disabled=true});
  if (error) error.textContent='';
  try {
    if (form.id==='login') {
      await request('/api/account/login',data);
      return await refresh();
    }
    if (form.dataset.operations) {
      const operation=form.dataset.operations;
      if (form.elements.revision) data.revision=Number(data.revision);
      if (operation==='policy') {
        data.reviewValue=Number(data.reviewValue);
        data.extraKeywords=data.extraKeywords.split(/[\n,，、]/).map(word=>word.trim()).filter(Boolean);
      }
      await request('/api/admin/'+operation,data);
      if (operation==='points') state.selected='';
      await render();
      flash('保存成功，前台将读取最新数据。');
      return;
    }
    const path='/api/account/'+(form.dataset.appeal==='true'?'pickup-appeal-review/':
      form.dataset.claim==='true'?'claim-review/':'review/')+form.dataset.id;
    data.confirmed=data.confirmed==='on';
    if (data.status==='rejected' && !data.note?.trim()) {
      if (event.submitter?.textContent==='撤销通过') data.note='值班人员撤销待领取资格。';
      else throw Error('请填写退回原因。');
    }
    await request(path,data);
    await render();
    flash(data.status==='handed'?'实物归还已记入原站与台账。':'审核结果已同步到原站。');
  } catch (problem) {
    if (error) error.textContent=problem.message;
    else flash(problem.message);
  } finally {
    buttons.forEach(button=>{button.disabled=false});
  }
});

try {
  state.config=await request('/api/admin/config');
  await refresh();
} catch (error) {
  app.innerHTML=`<main class="gate"><h1>失物招领后台</h1><p class="message" role="alert">${esc(error.message)}</p></main>`;
}
