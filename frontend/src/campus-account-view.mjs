import { showPanel } from './shell.mjs';

const $=id=>document.getElementById(id);
const statusNames={pending:'待审核',approved:'已通过',rejected:'已退回',handed:'已现场交付'};
const welcomeVisit='kewen-campus-welcome-seen';

async function accountRequest(path,body) {
  const response=await fetch('/api/account/'+path,{
    ...(body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(12000),cache:'no-store',
  });
  const data=await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error??'账号服务暂时不可用。');
  return data;
}

function node(tag,text='',className='') {
  const result=document.createElement(tag);
  result.textContent=text;
  if (className) result.className=className;
  return result;
}

function button(label,handler) {
  const result=node('button',label,'service-button');
  result.type='button';
  result.addEventListener('click',handler);
  return result;
}

export function setupCampusAccount() {
  const form=$('account-form'), status=$('account-status'), claimDialog=$('claim-dialog');
  const welcome=$('campus-welcome');
  let mode='login', claimId='', refreshId=0, currentUser=null;
  let welcomeSeen=false;
  try { welcomeSeen=sessionStorage.getItem(welcomeVisit)==='1'; } catch {}
  const message=text=>{status.textContent=text;};

  function syncHeading() {
    $('account-title').textContent=currentUser?'账号与审核':
      ({login:'登录校园账号',register:'注册校园账号',setup:'初始化管理员'})[mode];
    $('account-subtitle').textContent=!currentUser&&mode==='register'?
      '填写真实姓名和 10 位校园编号，设置至少 6 位密码。提交后由校内审核员核对身份。':
      '通过校园身份审核后，可以使用正式登记和认领。';
  }

  function syncAccount(user) {
    currentUser=user;
    const signedIn=Boolean(user);
    $('campus-header-login').hidden=signedIn;
    $('campus-header-register').hidden=signedIn;
    $('campus-header-profile').hidden=!signedIn;
    $('account-anonymous').hidden=signedIn;
    $('account-signed-in').hidden=!signedIn;
    syncHeading();
  }

  function selectMode(value) {
    mode=value;
    for (const item of document.querySelectorAll('[data-account-mode]')) {
      item.setAttribute('aria-pressed',String(item.dataset.accountMode===mode));
    }
    const creating=mode!=='login';
    form.querySelector('[data-account-name]').hidden=!creating;
    form.elements.name.disabled=!creating;
    form.elements.name.required=creating;
    form.querySelector('[data-account-token]').hidden=mode!=='setup';
    form.elements.setupToken.disabled=mode!=='setup';
    form.elements.setupToken.required=mode==='setup';
    form.elements.password.autocomplete=creating?'new-password':'current-password';
    form.querySelector('[type=submit]').textContent=mode==='setup'?'创建审核员':creating?'提交注册申请':'登录';
    syncHeading();
  }

  function fillClaimRows(container,rows) {
    container.replaceChildren();
    if (!rows.length) container.append(node('p','暂无认领申请。','service-result-status'));
    for (const claim of rows) {
      const card=node('article','','account-row');
      card.append(node('strong',claim.title+' · '+statusNames[claim.status]),
        node('p',claim.reviewNote||'已提交，等待值班人员核对线索。'));
      container.append(card);
    }
  }

  function reviewRow(container,title,details,path,handing=false,approved=false) {
    const card=node('article','','account-row');
    card.append(node('strong',title));
    for (const line of details) card.append(node('p',line));
    const label=node('label','','account-check');
    const confirmation=node('input');
    confirmation.type='checkbox';
    label.append(confirmation,handing?(approved?'已现场核对领取人身份与实物':'已核对失主线索和拾获方的私密特征'):'已核对校园卡或校内名单');
    const memo=node('textarea');
    memo.rows=2;
    memo.maxLength=300;
    memo.placeholder='审核说明（退回时必填）';
    memo.setAttribute('aria-label','审核说明');
    const actions=node('div','','study-actions');
    async function submit(value) {
      try {
        await accountRequest(path,{status:value,note:memo.value,confirmed:confirmation.checked});
        await load('已保存审核结果。');
      } catch(error) {message(error.message);}
    }
    actions.append(button(approved?'确认现场交付':'审核通过',()=>void submit(approved?'handed':'approved')),
      button('退回申请',()=>void submit('rejected')));
    card.append(label,memo,actions);
    container.append(card);
  }

  async function load(notice='') {
    const id=++refreshId;
    try {
      const session=await accountRequest('session');
      if (id!==refreshId) return;
      const user=session.account;
      syncAccount(user);
      document.querySelector('[data-account-mode="setup"]').hidden=!session.setupAvailable;
      if (!session.setupAvailable&&mode==='setup') selectMode('login');
      $('account-membership').hidden=user?.status!=='approved';
      $('account-review').hidden=user?.status!=='approved'||user.role!=='admin';
      $('account-resubmit').hidden=user?.status!=='rejected';
      if (user) {
        $('account-identity').textContent=[user.name, user.campusId, user.role==='admin'?'审核员':statusNames[user.status],user.reviewNote].filter(Boolean).join(' · ');
        $('account-resubmit').elements.name.value=user.name;
      }
      message(notice||(user?.status==='pending'?'已提交身份资料，等待校内审核员核对。':''));
      if (user?.status!=='approved') return;
      const own=await accountRequest('claims');
      if (id!==refreshId) return;
      fillClaimRows($('account-claims'),own.claims);
      if (user.role!=='admin') return;
      const review=await accountRequest('review');
      if (id!==refreshId) return;
      const applicants=$('account-applicants'), claims=$('account-claim-review');
      applicants.replaceChildren();
      claims.replaceChildren();
      if (!review.accounts.length) applicants.append(node('p','暂无身份申请。','service-result-status'));
      if (!review.claims.length) claims.append(node('p','暂无待处理认领。','service-result-status'));
      for (const applicant of review.accounts) {
        reviewRow(applicants,applicant.name+' · '+applicant.campusId,['请核对校内身份。'],'review/'+applicant.id);
      }
      for (const claim of review.claims) {
        reviewRow(claims,claim.title+' · '+statusNames[claim.status],[
          claim.claimantName+' · '+claim.campusId,
          '认领人描述 · '+claim.evidence,
          '拾获方核验特征 · '+(claim.custodyNote||'请向拾获人或保管点核对'),
        ],'claim-review/'+claim.id,true,claim.status==='approved');
      }
    } catch(error) { if(id===refreshId) message(error.message); }
  }

  function open(notice='',entryMode) {
    if (welcome.open) welcome.close();
    if (entryMode) {
      selectMode(entryMode);
      message(notice);
    }
    showPanel('account');
    if (entryMode&&!currentUser) form.elements.campusId.focus();
    void load(notice);
  }

  async function initialize(prompt) {
    const id=refreshId;
    try {
      const {account}=await accountRequest('session');
      if (id!==refreshId) return;
      syncAccount(account);
      if (!prompt||account||welcomeSeen||$('workspace').dataset.panel!=='home') return;
      welcomeSeen=true;
      try { sessionStorage.setItem(welcomeVisit,'1'); } catch {}
      welcome.showModal();
    } catch {
      // The header remains available while the account service is unreachable.
    }
  }
  $('show-account').addEventListener('click',()=>open());
  $('campus-welcome-skip').addEventListener('click',()=>welcome.close());
  for (const item of document.querySelectorAll('[data-account-entry]')) {
    const entry=item.dataset.accountEntry;
    item.addEventListener('click',()=>open('',entry==='profile'?undefined:entry));
  }
  $('account-refresh').addEventListener('click',()=>void load());
  for (const item of document.querySelectorAll('[data-account-mode]')) {
    item.addEventListener('click',()=>{selectMode(item.dataset.accountMode);message('');});
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      const data=await accountRequest(mode,Object.fromEntries(new FormData(form)));
      form.reset();
      await load(data.account.status==='pending'?'身份申请已提交。':'已登录。');
    } catch(error) {message(error.message);}
    finally {submit.disabled=false;}
  });
  $('account-resubmit').addEventListener('submit',async event=>{
    event.preventDefault();
    try {
      await accountRequest('resubmit',Object.fromEntries(new FormData(event.target)));
      await load('已重新提交身份审核。');
    } catch(error) {message(error.message);}
  });
  $('account-logout').addEventListener('click',async()=>{
    try {await accountRequest('logout',{});selectMode('login');await load('已退出登录。');}
    catch(error) {message(error.message);}
  });
  $('claim-cancel').addEventListener('click',()=>claimDialog.close());
  $('claim-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=event.target.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      await accountRequest('claims',{recordId:claimId,evidence:event.target.elements.evidence.value});
      claimDialog.close();
      open('认领申请已提交，请在这里查看审核结果。');
    } catch(error) {$('claim-status').textContent=error.message;}
    finally {submit.disabled=false;}
  });
  selectMode('login');

  async function claim(record) {
    try {
      const {account}=await accountRequest('session');
      if (account?.status!=='approved') {open('正式认领需要先完成校园身份审核。');return;}
      claimId=record.id;
      $('claim-object').textContent=record.title;
      $('claim-form').reset();
      $('claim-status').textContent='';
      if (!claimDialog.open) claimDialog.showModal();
    } catch(error) {open(error.message);}
  }
  return {open,claim,initialize};
}
