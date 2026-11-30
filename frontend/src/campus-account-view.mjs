import { showPanel } from './shell.mjs';
import { byLocation } from './campus-services.mjs';
import { pickupPointLabel,pickupPointStatus } from './pickup-policy.mjs';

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

export function setupCampusAccount({openRoute}={}) {
  const form=$('account-form'), status=$('account-status'), claimDialog=$('claim-dialog');
  const pickupDialog=$('pickup-dialog'), pickupForm=$('pickup-form');
  const welcome=$('campus-welcome');
  let mode='login', claimId='', refreshId=0, currentUser=null, pickupRecord, pickupMode;
  let welcomeSeen=false;
  try { welcomeSeen=sessionStorage.getItem(welcomeVisit)==='1'; } catch {}
  const message=text=>{status.textContent=text;};

  function syncHeading() {
    $('account-title').textContent=currentUser?'个人中心':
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
    const registering=mode==='register';
    form.querySelector('[data-account-phone]').hidden=!registering;
    form.elements.phone.disabled=!registering;
    form.elements.phone.required=registering;
    $('account-verification-options').hidden=!registering;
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
      if (claim.custodyPoint&&['approved','rejected'].includes(claim.status)) {
        const point=claim.custodyPoint;
        const note=point.status==='paused'?'请联系值班人员确认领取地点 · ':claim.status==='approved'?'持校园卡到':'物品由保管点留存 · ';
        card.append(node('p',note+pickupPointLabel(point)+'（'+pickupPointStatus(point)+'）'+(point.hours?' · '+point.hours:'')));
        if (claim.status==='approved'&&point.status!=='paused'&&openRoute) card.append(button('导航到保管点',()=>openRoute({to:point.routeId??point.id})));
      }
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
    const phone=node('input');
    phone.type='tel';
    phone.inputMode='numeric';
    phone.maxLength=11;
    phone.placeholder='核对领取人联系电话';
    phone.setAttribute('aria-label','联系电话');
    async function submit(value) {
      try {
        await accountRequest(path,{status:value,note:memo.value,confirmed:confirmation.checked,...approved&&{phone:phone.value}});
        await load('已保存审核结果。');
      } catch(error) {message(error.message);}
    }
    actions.append(button(approved?'确认现场交付':'审核通过',()=>void submit(approved?'handed':'approved')),
      button('退回申请',()=>void submit('rejected')));
    card.append(label,memo);
    if (approved) card.append(phone);
    card.append(actions);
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
      const [own,picked]=await Promise.all([accountRequest('claims'),accountRequest('pickups')]);
      if (id!==refreshId) return;
      fillClaimRows($('account-claims'),own.claims);
      const activity=$('account-pickups');
      activity.replaceChildren();
      for (const receipt of picked.receipts) {
        const row=node('article','','account-row');
        const place=receipt.pointLabel??[byLocation.get(receipt.locationId)?.name,receipt.details].filter(Boolean).join(' · ');
        row.append(node('strong',receipt.title+' · '+(receipt.returnedAt?'已归还':receipt.shouldReturn?'请归还到原保管位置':'已领取')),
          node('p',place||'联系值班员确认归还位置。'));
        if (!receipt.returnedAt&&!receipt.shouldReturn) row.append(button('我拿错了',()=>pickup(receipt,'appeal')));
        activity.append(row);
      }
      for (const appeal of picked.appeals) {
        const disposition={pending:'申诉待处理',return_requested:'已通知归还',returned:'已归还实物',closed:'申诉已处理'};
        const row=node('article','','account-row');
        row.append(node('strong',appeal.title+' · '+disposition[appeal.status]),node('p',appeal.note||'等待值班员联系。'));
        activity.append(row);
      }
      if (!activity.childElementCount) activity.append(node('p','暂无领取或申诉记录。','service-result-status'));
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
          ...(claim.custodyPoint?['保管点 · '+pickupPointLabel(claim.custodyPoint)]:[]),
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
  $('pickup-cancel').addEventListener('click',()=>pickupDialog.close());
  pickupForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=$('pickup-submit'), values=Object.fromEntries(new FormData(pickupForm));
    button.disabled=true;
    try {
      const recordId=pickupRecord.recordId??pickupRecord.id;
      const appeal=pickupMode==='appeal';
      await accountRequest(appeal?'pickup-appeals':'pickup',appeal?{recordId,explanation:values.explanation}:
        {recordId,phone:values.phone,confirmed:pickupForm.elements.confirmed.checked});
      pickupDialog.close();
      open(appeal?'已提交领错情况，值班员会核对领取记录。':'已记录领取。领错时可在个人中心报告。');
    } catch(error) {$('pickup-status').textContent=error.message;}
    finally {button.disabled=false;}
  });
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
  function pickup(record,action) {
    pickupRecord=record;
    pickupMode=action;
    pickupForm.reset();
    const appeal=action==='appeal';
    $('pickup-dialog-title').textContent=appeal?'申诉领错':'确认领取';
    $('pickup-object').textContent=record.title;
    $('pickup-status').textContent='';
    $('pickup-submit').textContent=appeal?'提交说明':'确认已领取';
    const simulation=document.documentElement.dataset.review==='interactive';
    $('pickup-phone-label').hidden=appeal||simulation;
    $('pickup-confirm-label').hidden=appeal;
    $('pickup-appeal-label').hidden=!appeal;
    pickupForm.elements.phone.disabled=appeal||simulation;
    pickupForm.elements.confirmed.disabled=appeal;
    pickupForm.elements.confirmed.required=!appeal;
    pickupForm.elements.explanation.disabled=!appeal;
    pickupForm.elements.explanation.required=appeal;
    if (!pickupDialog.open) pickupDialog.showModal();
  }
  return {open,claim,pickup,initialize,accountStatus:async()=>(await accountRequest('session')).account?.status};
}
