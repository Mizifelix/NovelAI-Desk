'use strict';
// This setting is global, not a property of the displayed image or conversation.
let postGenReviewSettings={enabled:false,mode:'suggest',max_retries:1,compare_previous:true};
let postReviewSaving=true;
const postReviewCards=[];
let shownReview=null;
let lastReviewedDraft=null;

function syncPostGenReviewUI(){
  const {enabled,mode,max_retries,compare_previous}=postGenReviewSettings;
  const automatic=mode==='auto_refine';
  for(const button of document.querySelectorAll('#postGenReviewToggle,#concisePostGenReviewToggle')){
    button.textContent='AI 审核 · '+(!enabled?'关':automatic?'自动'+max_retries+'次':'建议');
    button.setAttribute('aria-pressed',String(enabled));
    button.title='每张成品交给当前 AI 看图审核，消耗 AI 额度。自动重画另计生图点数。';
    button.disabled=postReviewSaving;
    button.nextElementSibling.hidden=!enabled;
  }
  for(const box of document.querySelectorAll('[data-post-gen-review]')){
    box.checked=enabled;box.disabled=postReviewSaving;
  }
  $('postGenReviewMode').value=automatic?String(max_retries):'0';
  $('postGenCompare').checked=compare_previous;
  $('postGenReviewMode').disabled=$('postGenCompare').disabled=postReviewSaving;
  if(!enabled)$('postGenReviewOptions').hidePopover();
}
async function savePostGenReview(change){
  const next={...postGenReviewSettings,...change};
  postReviewSaving=true;
  syncPostGenReviewUI();
  try{
    // Downgrading or disabling must not leave an already quoted retry armed.
    if(!next.enabled||postGenReviewSettings.mode==='auto_refine'&&(next.mode==='suggest'||next.max_retries<postGenReviewSettings.max_retries))
      await Promise.all(postReviewCards.filter(c=>c.busy).map(cancelReview));
    postGenReviewSettings=await api.save_post_gen_review_settings(next);
  }catch(error){toast('AI 审核未保存：'+error.message,true);}
  finally{postReviewSaving=false;syncPostGenReviewUI();}
}
async function bindPostGenReview(){
  const controls=$('concisePostGenReviewToggle').parentElement.cloneNode(true);
  controls.firstElementChild.id='postGenReviewToggle';
  document.querySelector('.ai-prompt-tools').append(controls);
  for(const button of [$('postGenReviewToggle'),$('concisePostGenReviewToggle')]){
    button.onclick=()=>savePostGenReview({enabled:!postGenReviewSettings.enabled});
    const gear=button.nextElementSibling;
    gear.onclick=()=>{
      const popup=$('postGenReviewOptions'),box=gear.getBoundingClientRect();
      popup.showPopover();
      popup.style.left=Math.max(4,Math.min(innerWidth-popup.offsetWidth-4,box.right-popup.offsetWidth))+'px';
      popup.style.top=(box.top>popup.offsetHeight+5?box.top-popup.offsetHeight-4:box.bottom+4)+'px';
    };
  }
  $('chatPanel').addEventListener('change',event=>{
    if(event.target.matches('[data-post-gen-review]'))void savePostGenReview({enabled:event.target.checked});
  });
  $('postGenReviewMode').onchange=event=>{
    const n=Number(event.target.value);
    return savePostGenReview(n?{mode:'auto_refine',max_retries:n}:{mode:'suggest'});
  };
  $('postGenCompare').onchange=event=>savePostGenReview({compare_previous:event.target.checked});
  postGenReviewSettings=await api.post_gen_review_settings();
  postReviewSaving=false;
  syncPostGenReviewUI();
}
function capturePostGenReview(){
  return postGenReviewSettings.enabled&&!postReviewSaving?postGenReviewSettings:null;
}
function captureFrameReview(task){
  const settings=capturePostGenReview();
  if(!settings)return null;
  const selection=task.reviewSelection||{...aiRequestSelection(),chatgpt_profile_id:chatState.active};
  return {settings,selection:clone(selection),goal:task.reviewGoal||task.job.title,
    draftRevision:task.sourceWorkspace==='draft'?ordinaryDraftRevision:null,
    compare:task.imageId??task.job.workflow?.scene.image_id??null};
}
function reviewGeneratedFrame(task,frame,id,maxCost){
  const context={...task.review,task,frame,id,maxCost};
  if(context.draftRevision!==null&&lastReviewedDraft?.revision===context.draftRevision)
    context.compare??=lastReviewedDraft.id;
  if(context.draftRevision===ordinaryDraftRevision)lastReviewedDraft={revision:context.draftRevision,id};
  task.review.compare=id;
  return runPostReview(context);
}
async function reviewSequenceFrame({view,run,prepared,task,settings}){
  const selection={pid:run.pid,model:run.model,reasoning:prepared.reasoning,workspace_id:run.workspace_id};
  await runPostReview({settings,selection,task,view,run,frame:task.job,id:task.resultIds[0],
    compare:prepared.source_id,goal:run.steps[prepared.index],maxCost:prepared.max_cost,
    referenceCost:prepared.max_cost-prepared.base_per_image});
}

function cancelTaskReviews(task){
  return Promise.all(postReviewCards.filter(c=>c.busy&&c.task===task).map(cancelReview));
}
function cancelSequenceReview(view){
  return Promise.all(postReviewCards.filter(c=>c.busy&&c.view===view).map(cancelReview));
}
async function cancelReview(card){
  card.cancelled=true;
  card.interrupt();
  renderPostReviewCard();
  if(card.reviewId)await api.cancel_post_gen_review(card.reviewId);
  if(card.generationId)await api.cancel_generation([card.generationId]);
}
function dismissReview(card){
  const index=postReviewCards.indexOf(card);
  if(index<0)return;
  postReviewCards.splice(index,1);
  shownReview=postReviewCards.find(c=>c.busy)||postReviewCards.at(-1);
  renderPostReviewCard();
}
function renderPostReviewCard(){
  const host=$('postGenReviewCard'),card=shownReview;
  host.hidden=!card;host.replaceChildren();
  if(!card)return;
  const {answer,busy}=card;
  const add=(parent,type,label,css='')=>{
    const el=document.createElement(type);
    el.className=css;el.textContent=label;
    parent.append(el);return el;
  };
  const action=(parent,label,fn,css='quiet')=>{
    const b=add(parent,'button',label,css);
    b.type='button';b.onclick=fn;return b;
  };
  const header=add(host,'div','','post-review-row');
  const badge=busy?(card.cancelled?'正在终止…':card.phase):!answer?'AI 审核':
    (answer.passed?'✓ 达标':answer.should_optimize?'⚠ 建议优化':'未达标')+' · '+answer.score+'/10';
  add(header,'strong',badge,busy?'':answer?.passed?'review-ok':'review-warning');
  const open=action(header,card.goal||'查看成品',()=>activateGalleryImage(card.id,true,false),'text-btn review-source');
  open.title='查看审核成品 · '+card.id;
  if(postReviewCards.length>1){
    action(header,(postReviewCards.indexOf(card)+1)+'/'+postReviewCards.length+' ›',()=>{
      shownReview=postReviewCards[(postReviewCards.indexOf(card)+1)%postReviewCards.length];
      renderPostReviewCard();
    }).title='下一条审核';
  }
  if(busy){
    const stop=action(header,'终止',()=>card.view?stopContinuousGeneration(card.view):cancelReview(card),'review-stop');
    stop.disabled=card.cancelled;return;
  }
  action(header,'×',()=>dismissReview(card),'text-btn review-close').ariaLabel='关闭审核';
  if(answer){
    add(host,'p',answer.verdict);
    if(answer.comparison)add(host,'p',answer.comparison,'review-comparison');
    if(!answer.passed&&answer.issues.length){
      const list=add(host,'ul','');
      for(const issue of answer.issues)add(list,'li',issue);
    }
  }
  if(card.note)add(host,'p',card.note,'review-warning');
  if(answer?.prompts){
    const actions=add(host,'div','','post-review-row');
    action(actions,'填入优化词',()=>fillReviewPrompts(card),'accent-btn').title='填入该成品的 AI 编辑版';
    action(actions,'重画 1 张',()=>runPostReview(card,true)).title='仅用优化词重画，最多 '+card.maxCost+' 点';
    action(actions,'忽略',()=>dismissReview(card),'text-btn');
  }
}

function reviewPlan(card,source){
  return planChatReplacement(card.answer.prompts,source,null,card.filter,source,source.advanced_prompts_enabled,card.goal);
}
async function fillReviewPrompts(card){
  const revision=gallerySelectionRevision;
  try{
    const source=await api.image_prompt_version_state(card.id);
    if(chatTargetContent(source)!==chatTargetContent(card.frame))throw Error('成品提示词已修改，未覆盖');
    const target={kind:'image',image_id:card.id,draft:source};
    if(!await applyChatTargetPlan(target,reviewPlan(card,source)))throw Error('成品已变化，未覆盖');
    if(revision===gallerySelectionRevision&&draftImageId!==card.id)await activateGalleryImage(card.id,true,false);
    dismissReview(card);
  }catch(error){toast('未填入优化词：'+error.message,true);}
}
function mayAutoRefine(card,retries){
  // The current preference can reduce, but never increase, the confirmed allowance.
  const current=capturePostGenReview();
  return current?.mode==='auto_refine'&&card.settings.mode==='auto_refine'&&
    retries<Math.min(card.settings.max_retries,current.max_retries);
}
async function redrawReviewedImage(card,interrupted,retries){
  const source=card.frame;
  if(source.workflow?.scene.locked||[source,...source.characters].some(o=>hasLockedCore(o,source.advanced_prompts_enabled)))
    throw Error('核心或词块已锁定，未重画');
  const plan=reviewPlan(card,source);
  if(plan.viewCleanup.skippedLocked)throw Error('核心冲突，未重画');
  // The comparison belongs only to the AI. Never copy editor references, masks
  // or pixels into a retry. The sequence scheduler owns its explicit reference.
  const frame={...plan.draft,precise_references:[],count:1,seed:crypto.getRandomValues(new Uint32Array(1))[0]};
  delete frame.request;delete frame.image_edit;delete frame.continuous_generation;
  const quote=await Promise.race([interrupted,api.quote_cost(frame,true)]);
  if(card.cancelled)return;
  const amount=quote.per_image+(card.view?card.referenceCost:0);
  if(!(amount<=card.maxCost))throw Error('超过已确认单张上限，未重画');
  if(!quote.affordable||!(quote.balance>=amount))throw Error('余额不足，未重画');
  if(!card.manual&&!mayAutoRefine(card,retries))throw Error('审核设置已变更，未重画');
  card.generationId=newPromptCoreId();
  const result=card.view
    ?await api.continuous_refine(card.run.id,card.id,frame,card.generationId)
    :await api.generate(frame,amount,card.filter,{folder:card.folder},card.generationId,card.id,null);
  card.generationId=null;
  if(result.status==='cancelled'){card.cancelled=true;return;}
  if(result.status==='insufficient')throw Error('余额不足，未重画');
  if(result.status==='approval_required')throw Error('超过已确认单张上限，未重画');
  if(result.status!=='generated'||result.ids.length!==1)throw Error('重画结果异常，已停止');
  inheritWorkspaceSendFilter(card.localFilter,result.ids);
  if(card.view)card.task.resultIds[0]=result.ids[0];
  void queueGalleryRefresh().catch(error=>toast('图库刷新失败：'+error.message,true));
  scheduleCost();
  if(card.cancelled)return;
  if(card.draftRevision===ordinaryDraftRevision&&lastReviewedDraft?.id===card.id)lastReviewedDraft.id=result.ids[0];
  card.compare??=card.id;
  card.id=result.ids[0];card.frame=frame;card.answer=null;
}
async function runPostReview(card,manual=false){
  if(!manual){
    if(!capturePostGenReview())return;
    card.filter=card.task.filter;card.localFilter=card.task.sourceLocalFilter;card.folder=card.task.folder;
    postReviewCards.push(card);
  }
  shownReview=card;
  const interrupted=new Promise(resolve=>{card.interrupt=()=>resolve({status:'cancelled'});});
  Object.assign(card,{busy:true,manual,cancelled:false,note:''});
  let retries=0;
  let lastSuggestion=null;
  try{
    while(!card.cancelled){
      if(card.answer){
        lastSuggestion={answer:card.answer,id:card.id,frame:card.frame};
        card.phase=manual?'正在重画…':'AI 重画 · '+(retries+1)+'/'+card.settings.max_retries;
        renderPostReviewCard();
        await redrawReviewedImage(card,interrupted,retries);
        retries++;
        if(card.cancelled||manual&&!capturePostGenReview())break;
      }
      card.phase='AI 正在看图审核…';
      card.reviewId=newPromptCoreId();
      renderPostReviewCard();
      const compare=postGenReviewSettings.compare_previous?card.compare:null;
      const answer=await Promise.race([interrupted,api.review_generated_image(
        card.id,card.selection,card.goal,compare,card.filter,card.reviewId)]);
      card.reviewId=null;
      if(card.cancelled||answer.status==='cancelled'){card.cancelled=true;break;}
      card.answer=answer;
      if(manual||answer.passed||answer.should_optimize!==true||!answer.prompts||!mayAutoRefine(card,retries))break;
    }
  }catch(error){
    if(!card.cancelled){
      card.note=error.message;
      if(card.view)throw error;
    }
  }finally{
    card.busy=false;card.task=card.view=card.run=card.generationId=card.reviewId=card.interrupt=null;
    if(card.cancelled)card.note='已终止';
    if(!card.answer&&card.note&&lastSuggestion)Object.assign(card,lastSuggestion);
    if(!card.answer&&!card.note)dismissReview(card);
    else renderPostReviewCard();
  }
}
