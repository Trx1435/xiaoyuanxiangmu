const app = document.querySelector('#app');
const notice = document.querySelector('#toast');
const labels = { pending:'待审核', approved:'待领取', handed:'已归还', closed:'已结束', open:'进行中', lost:'失物', found:'拾物' };
const eventLabels = { lost:'新增失物', found:'新增拾物', handed:'完成归还' };
const tabs = { accounts:'身份审核', claims:'认领核验', daily:'每日台账', records:'全部登记' };
const state = { config:null, session:null, tab:'claims', day:'', event:'', selected:'', page:1, filters:{q:'',kind:'',state:''} };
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
const opt = (value,label,current) => `<option value="${esc(value)}"${value===current?' selected':''}>${label}</option>`;
const formError = '<p class="message" role="alert"></p>';
const originalLocation = id => new URL('/?location='+encodeURIComponent(id),state.config.front).href;
const visibleTime = stamp => esc(dateTime.format(new Date(stamp)));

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
    <nav class="rail" aria-label="后台菜单">${Object.entries(tabs).map(([id,name])=>
      `<button data-command="tab" data-value="${id}" ${id===state.tab?'aria-current="page"':''}>${name}</button>`).join('')}</nav>
    <main id="main" class="body" aria-live="polite"><p>正在加载原站记录…</p></main>
  </div>`;
}

function metrics(counts) {
  return `<div class="metrics card">${Object.entries({...eventLabels,accounts:'待审账号',claims:'待审认领'}).map(([key,label])=>
    `<button data-command="metric" data-value="${key}" aria-pressed="${state.tab==='daily' && state.event===key}">
      ${label}<strong>${counts[key]}</strong></button>`).join('')}</div>`;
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
  return `<form class="stack" id="review-form" data-id="${esc(row.id)}" data-claim="${isClaim}">
    ${handing ? '<p>确认领物人校园身份及物品后，记录现场交付。</p>' :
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

function renderRecords(main,data) {
  const last = Math.max(1,Math.ceil(data.total/data.pageSize));
  main.innerHTML = heading('全部登记','查询原站的正式失物、拾物和交还记录。',data.day,data.counts) + `
    <section class="card pad stack">
      <form id="filter" class="filter">
        <input class="field" name="q" aria-label="搜索物品或记录编号" placeholder="物品或记录编号" value="${esc(state.filters.q)}">
        <select class="field" name="kind" aria-label="登记类型">${opt('','全部类型',state.filters.kind)}${['lost','found'].map(key=>opt(key,labels[key],state.filters.kind)).join('')}</select>
        <select class="field" name="state" aria-label="登记状态">${opt('','全部状态',state.filters.state)}${['open','pending','approved','handed','closed'].map(key=>opt(key,labels[key],state.filters.state)).join('')}</select>
        <button type="submit" class="btn primary">筛选</button>
      </form>
      ${data.records.length ? `<div class="table-scroll"><table><thead><tr><th>物品</th><th>类型</th><th>校内地点</th><th>登记日期</th><th>状态</th><th>原站</th></tr></thead><tbody>
        ${data.records.map(row=>`<tr><td><strong>${esc(row.title)}</strong><p class="fine preserve">${esc(row.details)}</p></td><td>${badge(row.kind)}</td>
          <td>${esc(where(row.locationId))}</td><td>${visibleTime(row.createdAt)}</td><td>${badge(row.state)}</td>
          <td>${row.locationId?`<a href="${esc(originalLocation(row.locationId))}">查看地点</a>`:'未填地点'}</td></tr>`).join('')}
        </tbody></table></div>` : empty('暂时没有符合条件的记录。')}
      <div class="actions">
        ${action('上一页','page',data.page-1,'',data.page<=1?'disabled':'')}
        <span class="fine">第 ${data.page} / ${last} 页 · 共 ${data.total} 条</span>
        ${action('下一页','page',data.page+1,'',data.page>=last?'disabled':'')}
      </div>
    </section>`;
}

async function render() {
  const current = ++generation;
  if (!approvedAdmin()) return signIn();
  layout();
  const main = document.querySelector('#main');
  try {
    const filters = new URLSearchParams({ day:state.day,page:state.page,...state.filters });
    const isReview = ['accounts','claims'].includes(state.tab);
    const [ledger,review] = await Promise.all([
      request('/api/admin/ledger?'+filters),
      isReview?request('/api/account/review'):null
    ]);
    if (current!==generation) return;
    state.day = ledger.day;
    if (isReview) renderReview(main,ledger,review);
    else if (state.tab==='daily') renderDaily(main,ledger);
    else renderRecords(main,ledger);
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
      case 'tab': state.tab=value; state.event=''; state.selected=''; break;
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
    if (command==='item' && matchMedia('(max-width:640px)').matches) document.querySelector('#detail')?.scrollIntoView({block:'nearest'});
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
  const error=form.querySelector('.message');
  const buttons=form.querySelectorAll('button');
  buttons.forEach(button=>{button.disabled=true});
  if (error) error.textContent='';
  try {
    if (form.id==='login') {
      await request('/api/account/login',data);
      return await refresh();
    }
    const path='/api/account/'+(form.dataset.claim==='true'?'claim-review/':'review/')+form.dataset.id;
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
